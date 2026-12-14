import { decodeImage } from "./decode-image";
import { CompressionError, throwIfAborted } from "./errors";
import type { CompressionResult, ProgressCallback } from "./types";

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function createCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: AnyCanvas) {
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) throw new CompressionError("Could not create a drawing surface");
  return ctx;
}

/** Frees the canvas's backing store right away instead of waiting for GC (matters on iOS). */
function release(canvas: AnyCanvas) {
  canvas.width = 0;
  canvas.height = 0;
}

async function toBlob(canvas: AnyCanvas, type: string, quality?: number): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new CompressionError("Encoding the image failed"))), type, quality),
  );
}

/**
 * Browsers cap canvas size (iOS Safari at ~16.7 megapixels). An oversized
 * canvas fails silently, so draw a pixel in its far corner and read it back.
 */
function canvasFits(width: number, height: number): boolean {
  let canvas: AnyCanvas | undefined;
  try {
    canvas = createCanvas(width, height);
    const ctx = context2d(canvas);
    ctx.fillStyle = "#fff";
    ctx.fillRect(width - 1, height - 1, 1, 1);
    return ctx.getImageData(width - 1, height - 1, 1, 1).data[3] === 255;
  } catch {
    return false;
  } finally {
    if (canvas) release(canvas);
  }
}

function largestDrawableScale(width: number, height: number): number {
  let scale = 1;
  while (!canvasFits(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))) {
    scale *= 0.9;
    if (width * scale < 16) throw new CompressionError("The image is too large for this browser to process");
  }
  return scale;
}

function hasTransparency(bitmap: ImageBitmap): boolean {
  const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = createCanvas(width, height);
  try {
    const ctx = context2d(canvas);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
  } finally {
    release(canvas);
  }
}

async function canEncode(type: string): Promise<boolean> {
  const canvas = createCanvas(2, 2);
  try {
    // Browsers that can't encode a type silently fall back to PNG.
    return (await toBlob(canvas, type, 0.9)).type === type;
  } catch {
    return false;
  } finally {
    release(canvas);
  }
}

/** Formats that can carry transparency are kept that way; everything else becomes JPEG. */
async function chooseOutput(bitmap: ImageBitmap, extension: string) {
  const opaqueSource = ["jpg", "jpeg", "jpe", "jfif", "pjpeg", "pjp"].includes(extension);
  if (opaqueSource || !hasTransparency(bitmap)) return { type: "image/jpeg", extension: "jpg", lossy: true };
  if (await canEncode("image/webp")) return { type: "image/webp", extension: "webp", lossy: true };
  return { type: "image/png", extension: "png", lossy: false };
}

/** Lowest quality the search will use before it starts reducing resolution instead. */
const QUALITY_FLOOR = 0.8;

/**
 * Re-encodes an image to the largest size that is still ≤ `target`. Quality is
 * lowered first (binary search over the encoder's quality setting at full
 * resolution); only if even the quality floor doesn't fit is the resolution
 * reduced, again by binary search, so the result lands just under the target.
 */
export async function compressImage(
  file: File,
  extension: string,
  target: number,
  onProgress: ProgressCallback,
  signal: AbortSignal,
): Promise<CompressionResult> {
  onProgress({ detail: "Decoding image" });
  const bitmap = await decodeImage(file, extension);
  throwIfAborted(signal);

  try {
    const output = await chooseOutput(bitmap, extension);
    const maxScale = largestDrawableScale(bitmap.width, bitmap.height);
    const maxSteps = 18;
    let steps = 0;
    let best: Blob | null = null;

    const encodeAt = async (scale: number, quality: number) => {
      throwIfAborted(signal);
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      onProgress({
        progress: Math.min(0.99, steps / maxSteps),
        detail: `Trying ${width}×${height}${output.lossy ? ` at ${Math.round(quality * 100)}% quality` : ""}`,
      });
      const canvas = createCanvas(width, height);
      try {
        const ctx = context2d(canvas);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        if (output.type === "image/jpeg") {
          // JPEG has no alpha; composite onto white rather than black.
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(bitmap, 0, 0, width, height);
        const blob = await toBlob(canvas, output.type, output.lossy ? quality : undefined);
        steps++;
        if (blob.size <= target && (!best || blob.size > best.size)) best = blob;
        return blob;
      } finally {
        release(canvas);
      }
    };

    const done = (): CompressionResult => {
      if (!best) throw new CompressionError("Could not compress the image under 50 MB");
      return { blob: best, extension: output.extension };
    };

    if (output.lossy) {
      // 1. Full resolution, highest quality.
      if ((await encodeAt(maxScale, 1)).size <= target) return done();
      // 2. Full resolution, binary search on quality. Encoders only honor whole
      //    percentages, so search over those: at most five more encodes.
      if ((await encodeAt(maxScale, QUALITY_FLOOR)).size <= target) {
        let low = Math.round(QUALITY_FLOOR * 100);
        let high = 100;
        while (high - low > 1) {
          const mid = Math.floor((low + high) / 2);
          if ((await encodeAt(maxScale, mid / 100)).size <= target) low = mid;
          else high = mid;
        }
        return done();
      }
    }

    // 3. Binary search on resolution (at the quality floor for lossy formats).
    const quality = QUALITY_FLOOR;
    const fullSize = output.lossy ? null : (await encodeAt(maxScale, quality)).size;
    if (fullSize !== null && fullSize <= target) return done();
    let low = 0;
    let high = maxScale;
    // File size grows roughly with pixel count, so start from that estimate.
    let guess = maxScale * Math.sqrt(target / (fullSize ?? file.size)) * 0.98;
    for (let i = 0; i < 12 && high - low > 0.001; i++) {
      const size = (await encodeAt(guess, quality)).size;
      if (size <= target) {
        low = guess;
        if (size >= target * 0.995) break;
      } else {
        high = guess;
      }
      guess = low === 0 ? high * 0.85 : (low + high) / 2;
    }
    return done();
  } finally {
    bitmap.close();
  }
}
