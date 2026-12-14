export type MediaKind = "image" | "video";

interface MediaType {
  kind: MediaKind;
  mime: string;
}

const image = (mime: string): MediaType => ({ kind: "image", mime });
const video = (mime: string): MediaType => ({ kind: "video", mime });

/**
 * The whitelist: every file extension the app accepts, with the MIME type it
 * is stored as. Nothing outside this table can be uploaded.
 */
const BY_EXTENSION: Record<string, MediaType> = {
  // Everyday raster formats
  jpg: image("image/jpeg"),
  jpeg: image("image/jpeg"),
  jpe: image("image/jpeg"),
  jfif: image("image/jpeg"),
  pjpeg: image("image/jpeg"),
  pjp: image("image/jpeg"),
  png: image("image/png"),
  apng: image("image/apng"),
  gif: image("image/gif"),
  webp: image("image/webp"),
  avif: image("image/avif"),
  bmp: image("image/bmp"),
  dib: image("image/bmp"),
  ico: image("image/x-icon"),
  cur: image("image/x-icon"),
  tif: image("image/tiff"),
  tiff: image("image/tiff"),
  svg: image("image/svg+xml"),
  // Apple / HEIF family
  heic: image("image/heic"),
  heics: image("image/heic-sequence"),
  heif: image("image/heif"),
  heifs: image("image/heif-sequence"),
  hif: image("image/heif"),
  // Newer and niche codecs
  jxl: image("image/jxl"),
  jp2: image("image/jp2"),
  j2k: image("image/jp2"),
  jpf: image("image/jpx"),
  jpx: image("image/jpx"),
  jpm: image("image/jpm"),
  // Camera RAW
  dng: image("image/x-adobe-dng"),
  cr2: image("image/x-canon-cr2"),
  cr3: image("image/x-canon-cr3"),
  crw: image("image/x-canon-crw"),
  nef: image("image/x-nikon-nef"),
  nrw: image("image/x-nikon-nrw"),
  arw: image("image/x-sony-arw"),
  srf: image("image/x-sony-srf"),
  sr2: image("image/x-sony-sr2"),
  raf: image("image/x-fuji-raf"),
  orf: image("image/x-olympus-orf"),
  rw2: image("image/x-panasonic-rw2"),
  pef: image("image/x-pentax-pef"),
  srw: image("image/x-samsung-srw"),
  x3f: image("image/x-sigma-x3f"),
  "3fr": image("image/x-hasselblad-3fr"),
  iiq: image("image/x-phaseone-iiq"),
  erf: image("image/x-epson-erf"),
  kdc: image("image/x-kodak-kdc"),
  mrw: image("image/x-minolta-mrw"),
  rwl: image("image/x-leica-rwl"),
  raw: image("image/x-panasonic-raw"),

  // Video
  mp4: video("video/mp4"),
  m4v: video("video/x-m4v"),
  mov: video("video/quicktime"),
  qt: video("video/quicktime"),
  webm: video("video/webm"),
  mkv: video("video/x-matroska"),
  avi: video("video/x-msvideo"),
  wmv: video("video/x-ms-wmv"),
  asf: video("video/x-ms-asf"),
  flv: video("video/x-flv"),
  f4v: video("video/x-f4v"),
  mpg: video("video/mpeg"),
  mpeg: video("video/mpeg"),
  mpe: video("video/mpeg"),
  m1v: video("video/mpeg"),
  m2v: video("video/mpeg"),
  ts: video("video/mp2t"),
  mts: video("video/mp2t"),
  m2ts: video("video/mp2t"),
  m2t: video("video/mp2t"),
  "3gp": video("video/3gpp"),
  "3g2": video("video/3gpp2"),
  ogv: video("video/ogg"),
  vob: video("video/dvd"),
  mxf: video("application/mxf"),
  dv: video("video/x-dv"),
  divx: video("video/x-msvideo"),
  rm: video("application/vnd.rn-realmedia"),
  rmvb: video("application/vnd.rn-realmedia-vbr"),
};

/** Canonical extension for each MIME type, for files that arrive without one. */
const EXTENSION_BY_MIME: Record<string, string> = {};
for (const [ext, { mime }] of Object.entries(BY_EXTENSION)) {
  EXTENSION_BY_MIME[mime] ??= ext;
}
// Common aliases browsers and phones report.
Object.assign(EXTENSION_BY_MIME, {
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/x-png": "png",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/x-ms-bmp": "bmp",
  "image/vnd.microsoft.icon": "ico",
  "image/dng": "dng",
  "video/mp4": "mp4",
  "video/avi": "avi",
  "video/msvideo": "avi",
  "video/matroska": "mkv",
  "video/x-mpeg": "mpg",
  "video/mpg": "mpg",
  "video/x-quicktime": "mov",
});

export interface ClassifiedFile {
  kind: MediaKind;
  /** Lower-case extension without the dot. */
  extension: string;
  mime: string;
  /** The file name, with an extension appended if it arrived without one. */
  name: string;
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * Decides whether a file is on the whitelist, by extension first (phones and
 * desktops often report no MIME type for HEIC, MKV, RAW and similar), then by
 * the reported MIME type for files that arrive without an extension.
 */
export function classify(name: string, reportedMime: string): ClassifiedFile | null {
  const extension = extensionOf(name);
  const byExtension = BY_EXTENSION[extension];
  if (byExtension) return { ...byExtension, extension, name };
  if (extension) return null;

  const mime = reportedMime.toLowerCase().split(";")[0].trim();
  const fallbackExtension = EXTENSION_BY_MIME[mime];
  if (!fallbackExtension) return null;
  const type = BY_EXTENSION[fallbackExtension];
  return { ...type, extension: fallbackExtension, name: `${name}.${fallbackExtension}` };
}

/** Value for `<input accept>`: lets phones offer the photo library and desktops filter by type. */
export const ACCEPT_ATTRIBUTE = [
  "image/*",
  "video/*",
  ...Object.keys(BY_EXTENSION).map((ext) => `.${ext}`),
].join(",");

export const ALLOWED_EXTENSIONS = Object.keys(BY_EXTENSION);
