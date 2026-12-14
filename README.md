# el bucket

A single-page Next.js app for dropping photos and videos into a Supabase Storage bucket. No accounts, no auth: anyone with the URL can upload.

- **Upload** from a phone's camera roll or camera, from the file picker, by dragging files (or whole folders) anywhere onto the page, or by pasting.
- **Images and videos only**: the whitelist is in [`src/lib/media-types.ts`](src/lib/media-types.ts). It covers JPEG, PNG, GIF, WebP, AVIF, HEIC/HEIF, TIFF, JPEG XL, JPEG 2000 and camera RAW, plus MP4, MOV, WebM, MKV, AVI, WMV, FLV, MPEG, MPEG-TS, 3GP and more.
- **Files over 50 MB are compressed in the browser** to just under 49.9 MB, as lightly as possible (details below).
- **File tree** of everything in the bucket: a sidebar on desktop, a dropdown on mobile. Each entry has a copy button and a view button. Copy puts `[⠀](url)` on the clipboard; the link text is U+2800 BRAILLE PATTERN BLANK. View opens the image or video in a popover.
- When an upload finishes, its link is copied in the same format automatically. If several files went up together, all of their links are copied, one per line.

## Setup

```bash
cp .env.example .env.local   # then fill in the two values
npm install
npm run dev
```

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SECRET_KEY` | The project's secret key (`sb_secret_…`). Server-only. |

On Vercel, add the same two variables under **Project → Settings → Environment Variables**.

The bucket name is set in [`src/lib/config.ts`](src/lib/config.ts). The browser never sees a Supabase key. The server lists the bucket and issues one-time signed upload URLs, and the browser uploads straight to Supabase with them, which avoids Vercel's request-body limit.

## How compression works

Supabase rejects objects over 52,428,800 bytes, so anything larger is compressed to at most 49.9 MiB, losing as little as possible:

**Videos.** Encoding runs on the device's own hardware encoders via WebCodecs ([Mediabunny](https://mediabunny.dev)). Steps are tried from least to most destructive:
1. Remux into MP4 without re-encoding (drops extra tracks).
2. Re-encode only the audio, keeping every video frame untouched.
3. Re-encode the video at the bitrate that fills the budget. After each pass the real output size corrects the bitrate, until the file lands in the top 4% under the limit. Resolution only drops when the bitrate is too low for the frame size to look good.

Formats the browser can't decode natively (AVI/MPEG-4 Part 2, WMV, FLV, ProRes…) fall back to FFmpeg compiled to WebAssembly (H.264, same size-correcting bitrate loop). Its ~30 MB core is fetched from jsDelivr the first time it's needed.

**Images.** The image is decoded (HEIC, TIFF and RAW have WebAssembly fallbacks), then binary-searched to the highest encoder quality that fits at full resolution. Resolution is reduced only when quality 80% still doesn't fit. Transparency is kept: WebP or PNG instead of JPEG. Animated GIF/APNG become MP4.

The page is cross-origin isolated (COOP/COEP headers in `next.config.ts`), because the RAW decoder needs SharedArrayBuffer.
