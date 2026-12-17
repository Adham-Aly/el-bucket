# el bucket

A single-page Next.js app for dropping photos and videos into a Supabase Storage bucket. No accounts, no auth: anyone with the URL can upload.

- **Upload** from a phone's camera roll or camera, from the file picker, by dragging files (or whole folders) anywhere onto the page, or by pasting.
- **Images and videos only**: the whitelist is in [`src/lib/media-types.ts`](src/lib/media-types.ts). It covers JPEG, PNG, GIF, WebP, AVIF, HEIC/HEIF, TIFF, JPEG XL, JPEG 2000 and camera RAW, plus MP4, MOV, WebM, MKV, AVI, WMV, FLV, MPEG, MPEG-TS, 3GP and more.
- **Files over 50 MB are compressed in the browser** to just under 49.9 MB, as lightly as possible (details below).
- **File tree** of everything in the bucket: a sidebar on desktop, a dropdown on mobile. Each entry has copy, view, edit (videos only) and delete buttons. Copy puts `[⠀](url)` on the clipboard; the link text is U+2800 BRAILLE PATTERN BLANK. View opens the image or video in a popover. Delete removes the file from the bucket right away, with no confirmation.
- When an upload finishes, its link is copied in the same format automatically. If several files went up together, all of their links are copied, one per line.
- **Video editor** (the scissors button): trim either end, cut parts out of the middle, and crop, then save the result as a new video. Details below.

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

The bucket name is set in [`src/lib/config.ts`](src/lib/config.ts). The browser never sees a Supabase key. The server lists the bucket, deletes single files (`DELETE /api/files` with `{ "path" }`; only an existing file's exact key is accepted, never a folder, prefix or pattern), and issues one-time signed upload URLs. The browser uploads straight to Supabase with them, which avoids Vercel's request-body limit.

## The video editor

The editor is a popover over the page. It loads the whole video once, so scrubbing is instant, and shows it with a filmstrip timeline.

- **Trim**: drag the handles at either end of the timeline.
- **Cut from the middle**: put the playhead somewhere and press **Split** (or `S`) to cut the timeline into parts. **Remove part** (or `Delete`) cuts out the part under the playhead, and pressing it again restores it. Cuts can be dragged. Playback skips removed parts, so the preview plays like the result will.
- **Crop**: drag the box or its corners and edges. Aspect presets: Free, Original, 1:1, 9:16, 16:9. Output dimensions are always even.
- Works with mouse, touch and keyboard (Space plays, arrow keys move a focused handle).

**Save as copy** never touches the original. It renders a new MP4 in the browser and uploads it as `name (edited).mp4`; if that name is taken, the next free one (`name (edited) (1).mp4`…) is used. Editing an edited video works the same way. When the upload is done, the new link is copied and the new row is highlighted, and the app asks whether to keep or delete the original.

How rendering works ([`src/client/edit`](src/client/edit)):
- **WebCodecs first** (Mediabunny). One conversion covers the span from the first kept moment to the last. Per-frame hooks drop the video frames and audio samples in removed parts and shift everything after a gap back by the removed length, so audio and video are cut at the same instants. Audio is split at the exact sample. The crop is applied by the conversion.
- **FFmpeg fallback** for videos the browser can't decode or encode: `trim`/`atrim` per kept part, `concat`, then `crop`, encoded as H.264 + AAC.
- **Quality**: the video is encoded at a generous bitrate for its cropped size (about 8 Mbps for 1080p30, more for high-bitrate sources), at full resolution. If that won't fit in 50 MB, the bitrate is aimed at the 49.9 MB budget and corrected pass by pass, as in compression below.

Public URLs carry a `?v=` version tag. Supabase's CDN keeps serving a deleted object for about a minute, so without it a name reused right after a delete could serve the old file.

## How compression works

Supabase rejects objects over 52,428,800 bytes, so anything larger is compressed to at most 49.9 MiB, losing as little as possible:

**Videos.** Encoding runs on the device's own hardware encoders via WebCodecs ([Mediabunny](https://mediabunny.dev)). Steps are tried from least to most destructive:
1. Remux into MP4 without re-encoding (drops extra tracks).
2. Re-encode only the audio, keeping every video frame untouched.
3. Re-encode the video at the bitrate that fills the budget. After each pass the real output size corrects the bitrate, until the file lands in the top 4% under the limit. Resolution only drops when the bitrate is too low for the frame size to look good.

Formats the browser can't decode natively (AVI/MPEG-4 Part 2, WMV, FLV, ProRes…) fall back to FFmpeg compiled to WebAssembly (H.264, same size-correcting bitrate loop). Its ~30 MB core is fetched from jsDelivr the first time it's needed.

**Images.** The image is decoded (HEIC, TIFF and RAW have WebAssembly fallbacks), then binary-searched to the highest encoder quality that fits at full resolution. Resolution is reduced only when quality 80% still doesn't fit. Transparency is kept: WebP or PNG instead of JPEG. Animated GIF/APNG become MP4.

The page is cross-origin isolated (COOP/COEP headers in `next.config.ts`), because the RAW decoder needs SharedArrayBuffer.
