import { TARGET_BYTES } from "@/lib/config";
import { cropPixels, totalDuration, type TimeRange } from "@/lib/video-edit";

import { CompressionError } from "../compress/errors";
import type { ProgressCallback } from "../compress/types";
import { BitrateSearch, evenDimensions, minimumBitsPerPixel, VIDEO_PASSES } from "../compress/video-budget";
import { withFfmpeg, x264Args } from "../compress/video-ffmpeg";
import type { RenderPlan } from "./types";

const AUDIO_KBPS = 160;

/**
 * Renders an edit with FFmpeg (WebAssembly), for videos the browser's own
 * decoders can't handle. Each kept range is cut out with `trim`/`atrim`, the
 * pieces are joined with `concat` (which keeps audio and video in step), then
 * cropped and encoded as H.264 + AAC in MP4.
 *
 * The first pass uses constant quality (CRF 20). If that comes out over the
 * limit, the bitrate is set to fill the budget and corrected pass by pass.
 */
export function renderWithFfmpeg(file: File, plan: RenderPlan, onProgress: ProgressCallback, signal: AbortSignal): Promise<Blob> {
  return withFfmpeg(file, onProgress, signal, async ({ inputPath, probe, run, take }) => {
    if (!plan.ranges.length) throw new CompressionError("Nothing is left to export");
    const duration = totalDuration(plan.ranges);
    const crop = cropPixels(plan.crop, probe.width, probe.height);

    const encode = async (videoArgs: string[], size: { width: number; height: number }, label: string) => {
      await run(
        [
          "-hide_banner", "-y", "-i", inputPath,
          "-filter_complex", filterGraph(plan.ranges, crop, size, probe.hasAudio),
          "-map", "[vout]",
          ...videoArgs,
          ...(probe.hasAudio ? ["-map", "[aout]", "-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`, "-ac", "2"] : []),
          "-movflags", "+faststart",
          "/out.mp4",
        ],
        label,
        duration,
      );
      return take("/out.mp4", "video/mp4");
    };

    const full = { width: crop.width, height: crop.height };
    const first = await encode(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"], full, `Rendering ${crop.width}×${crop.height}`);
    if (first.size <= TARGET_BYTES) return first;

    // Too big at full quality: aim the bitrate at the budget instead.
    const overhead = 64 * 1024 + 16 * duration * (probe.fps + 47);
    const audioBytes = probe.hasAudio ? (AUDIO_KBPS * 1000 * duration) / 8 : 0;
    let videoBitrate = (((TARGET_BYTES - overhead - audioBytes) * 8) / duration) * 0.97;
    if (videoBitrate < 40_000) throw new CompressionError("This edit is too long to fit in 50 MB at any watchable quality");
    const bitsPerPixel = videoBitrate / (crop.width * crop.height * probe.fps);
    const floor = minimumBitsPerPixel("avc");
    const size = evenDimensions(crop.width, crop.height, bitsPerPixel < floor ? Math.sqrt(bitsPerPixel / floor) : 1);

    const search = new BitrateSearch(TARGET_BYTES, audioBytes + overhead);
    let best: Blob | null = null;
    for (let pass = 2; pass <= VIDEO_PASSES + 1; pass++) {
      const kbps = Math.max(1, Math.round(videoBitrate / 1000));
      const blob = await encode(x264Args(kbps), size, `Fitting under 50 MB (pass ${pass})`);
      if (blob.size <= TARGET_BYTES && (!best || blob.size > best.size)) best = blob;
      if (search.closeEnough(blob.size)) break;
      const next = search.next(videoBitrate, blob.size);
      if (next === null) break;
      videoBitrate = next;
    }
    if (!best) throw new CompressionError("Could not get the edited video under 50 MB");
    return best;
  });
}

/**
 * `[0:v]trim → setpts` (and `atrim → asetpts`) per kept range, `concat` to
 * join them, then crop, scale and convert to the pixel format every player
 * accepts. Outputs are labeled `[vout]` and `[aout]`.
 */
function filterGraph(
  ranges: TimeRange[],
  crop: { left: number; top: number; width: number; height: number },
  size: { width: number; height: number },
  audio: boolean,
): string {
  const seconds = (t: number) => t.toFixed(3);
  const single = ranges.length === 1;
  const chains: string[] = [];
  ranges.forEach(({ start, end }, i) => {
    const bounds = `start=${seconds(start)}:end=${seconds(end)}`;
    chains.push(`[0:v:0]trim=${bounds},setpts=PTS-STARTPTS[${single ? "vcat" : `v${i}`}]`);
    if (audio) chains.push(`[0:a:0]atrim=${bounds},asetpts=PTS-STARTPTS[${single ? "aout" : `a${i}`}]`);
  });
  if (!single) {
    const inputs = ranges.map((_, i) => `[v${i}]${audio ? `[a${i}]` : ""}`).join("");
    chains.push(`${inputs}concat=n=${ranges.length}:v=1:a=${audio ? 1 : 0}[vcat]${audio ? "[aout]" : ""}`);
  }
  const scale = size.width !== crop.width || size.height !== crop.height ? `,scale=${size.width}:${size.height}:flags=lanczos` : "";
  chains.push(`[vcat]crop=${crop.width}:${crop.height}:${crop.left}:${crop.top}${scale},setsar=1,format=yuv420p[vout]`);
  return chains.join(";");
}
