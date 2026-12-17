import { MAX_UPLOAD_BYTES, TARGET_BYTES } from "@/lib/config";
import { extensionOf, type ClassifiedFile } from "@/lib/media-types";

import { CompressionError, isAbortError, UnsupportedInputError } from "./errors";
import type { ProgressCallback } from "./types";

export { CompressionError } from "./errors";
export type { CompressionProgress } from "./types";

export interface PreparedFile {
  blob: Blob;
  name: string;
  compressed: boolean;
}

/** Reads the first bytes to tell animated PNG/WebP apart from still ones. */
async function isAnimated(file: File, extension: string): Promise<boolean> {
  if (extension === "gif" || extension === "apng") return true;
  if (extension !== "png" && extension !== "webp") return false;
  const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  const marker = extension === "png" ? "acTL" : "ANIM";
  const codes = [...marker].map((c) => c.charCodeAt(0));
  for (let i = 0; i < head.length - 4; i++) {
    if (head[i] === codes[0] && head[i + 1] === codes[1] && head[i + 2] === codes[2] && head[i + 3] === codes[3]) return true;
  }
  return false;
}

/** Only one compression runs at a time: each one can use most of the device's memory and encoder. */
let compressionLock: Promise<unknown> = Promise.resolve();
let compressionsQueued = 0;

/**
 * Returns the file unchanged when it fits the bucket's 50 MB limit; otherwise
 * compresses it to just under 49.9 MB, as little as possible.
 */
export async function prepareForUpload(
  file: File,
  classified: ClassifiedFile,
  onProgress: ProgressCallback,
  signal: AbortSignal,
): Promise<PreparedFile> {
  if (file.size <= MAX_UPLOAD_BYTES) return { blob: file, name: classified.name, compressed: false };

  const previous = compressionLock;
  let release!: () => void;
  compressionLock = new Promise<void>((resolve) => (release = resolve));
  if (compressionsQueued++ > 0) onProgress({ detail: "Waiting for the previous file to finish compressing" });
  try {
    await previous;
    signal.throwIfAborted();
    const { blob, extension } = await compress(file, classified, onProgress, signal);
    const stem = classified.name.slice(0, classified.name.length - (extensionOf(classified.name).length + 1)) || "upload";
    return { blob, name: `${stem}.${extension}`, compressed: true };
  } finally {
    compressionsQueued--;
    release();
  }
}

async function compress(file: File, classified: ClassifiedFile, onProgress: ProgressCallback, signal: AbortSignal) {
  const { kind, extension } = classified;

  if (kind === "video") {
    try {
      const { compressVideoWithWebCodecs } = await import("./video-webcodecs");
      return await compressVideoWithWebCodecs(file, TARGET_BYTES, onProgress, signal);
    } catch (error) {
      // A canceled Mediabunny conversion throws its own error type, so check the signal too.
      if (signal.aborted || isAbortError(error) || error instanceof CompressionError) throw error;
      // The browser couldn't read or encode it natively; FFmpeg handles nearly everything.
      console.info("Falling back to FFmpeg:", error);
    }
    const { compressVideoWithFfmpeg } = await import("./video-ffmpeg");
    return compressVideoWithFfmpeg(file, TARGET_BYTES, onProgress, signal);
  }

  if (extension === "svg") throw new CompressionError("SVG files over 50 MB can't be compressed");
  if (await isAnimated(file, extension)) {
    if (extension === "webp") throw new CompressionError("Animated WebP files over 50 MB can't be compressed");
    // Animated GIF/PNG: frames would be lost as a still image, so it becomes an MP4 video instead.
    const { compressVideoWithFfmpeg } = await import("./video-ffmpeg");
    return compressVideoWithFfmpeg(file, TARGET_BYTES, onProgress, signal);
  }

  try {
    const { compressImage } = await import("./image");
    return await compressImage(file, extension, TARGET_BYTES, onProgress, signal);
  } catch (error) {
    if (error instanceof UnsupportedInputError) throw new CompressionError(error.message, { cause: error });
    throw error;
  }
}
