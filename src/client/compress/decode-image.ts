import type LibRawType from "libraw-wasm";

import { UnsupportedInputError } from "./errors";

const HEIF_EXTENSIONS = new Set(["heic", "heif", "hif", "heics", "heifs"]);
const TIFF_EXTENSIONS = new Set(["tif", "tiff"]);
const RAW_EXTENSIONS = new Set([
  "dng", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "orf",
  "rw2", "pef", "srw", "x3f", "3fr", "iiq", "erf", "kdc", "mrw", "rwl", "raw",
]);

/**
 * Decodes any whitelisted still image into an ImageBitmap, upright (EXIF
 * orientation applied). The browser's own decoder is tried first; HEIC, TIFF
 * and camera RAW fall back to WebAssembly decoders that load only when needed.
 */
export async function decodeImage(file: File, extension: string): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (nativeError) {
    try {
      if (HEIF_EXTENSIONS.has(extension)) return await decodeHeif(file);
      if (TIFF_EXTENSIONS.has(extension)) return await decodeTiff(file);
      if (RAW_EXTENSIONS.has(extension)) return await decodeRaw(file);
    } catch (fallbackError) {
      throw new UnsupportedInputError(`This browser can't decode the .${extension} image`, { cause: fallbackError });
    }
    throw new UnsupportedInputError(`This browser can't decode the .${extension} image`, { cause: nativeError });
  }
}

async function decodeHeif(file: File): Promise<ImageBitmap> {
  const { heicTo } = await import("heic-to/next");
  return heicTo({ blob: file, type: "bitmap", options: { imageOrientation: "from-image" } });
}

async function decodeTiff(file: File): Promise<ImageBitmap> {
  const UTIF = (await import("utif2")).default;
  const buffer = await file.arrayBuffer();
  const pages = UTIF.decode(buffer);
  if (!pages.length) throw new Error("TIFF has no images");
  // Multi-page TIFFs: keep the largest page, which is the main image (others are usually thumbnails).
  for (const page of pages) UTIF.decodeImage(buffer, page);
  const main = pages.reduce((best, page) => (page.width * page.height > best.width * best.height ? page : best));
  const rgba = UTIF.toRGBA8(main);
  return createImageBitmap(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), main.width, main.height));
}

async function decodeRaw(file: File): Promise<ImageBitmap> {
  if (!globalThis.crossOriginIsolated) throw new Error("RAW decoding needs a cross-origin isolated page");
  // Served from public/vendor (see scripts/copy-vendor.mjs): bundlers can't process its self-importing workers.
  const vendorUrl = "/vendor/libraw/index.js";
  const LibRaw: typeof LibRawType = (await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ vendorUrl)).default;
  const raw = new LibRaw();
  try {
    await raw.open(new Uint8Array(await file.arrayBuffer()), { useCameraWb: true, outputBps: 8, userQual: 3 });
    const decoded = await raw.imageData();
    if (!decoded) throw new Error("LibRaw returned no image");
    const { width, height, colors, bits, data } = decoded;
    const pixels = bits === 16 ? Uint8Array.from(data as Uint16Array, (v) => v >> 8) : (data as Uint8Array);
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0, j = 0; i < width * height; i++, j += colors) {
      const o = i * 4;
      rgba[o] = pixels[j];
      rgba[o + 1] = pixels[colors >= 3 ? j + 1 : j];
      rgba[o + 2] = pixels[colors >= 3 ? j + 2 : j];
      rgba[o + 3] = 255;
    }
    return await createImageBitmap(new ImageData(rgba, width, height));
  } finally {
    raw.dispose();
  }
}
