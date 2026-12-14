import type { FFmpeg } from "@ffmpeg/ffmpeg";
import type * as FFmpegModule from "@ffmpeg/ffmpeg";

import { CompressionError, throwIfAborted } from "./errors";
import { BitrateSearch, evenDimensions, minimumBitsPerPixel, VIDEO_PASSES } from "./video-budget";
import type { CompressionResult, ProgressCallback } from "./types";

const CORE_VERSION = "0.12.10";

let coreUrls: Promise<{ coreURL: string; wasmURL: string }> | undefined;

/**
 * FFmpeg's WebAssembly core (~30 MB) is fetched from a CDN only the first time
 * a file needs it. This is the single-threaded build on purpose: the
 * multi-threaded @ffmpeg/core-mt deadlocks as soon as libx264 starts encoding.
 */
function loadCoreUrls() {
  coreUrls ??= (async () => {
    const { toBlobURL } = await import("@ffmpeg/util");
    const base = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`;
    const [coreURL, wasmURL] = await Promise.all([
      toBlobURL(`${base}/ffmpeg-core.js`, "text/javascript"),
      toBlobURL(`${base}/ffmpeg-core.wasm`, "application/wasm"),
    ]);
    return { coreURL, wasmURL };
  })().catch((error) => {
    coreUrls = undefined;
    throw error;
  });
  return coreUrls;
}

interface Probe {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

function parseProbe(log: string): Probe {
  const duration = log.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const video = log.match(/Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})/);
  if (!duration || !video) throw new CompressionError("Couldn't read this video's format");
  const seconds = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  let width = Number(video[1]);
  let height = Number(video[2]);
  // FFmpeg auto-rotates, so size decisions use the displayed orientation.
  const rotation = log.match(/rotation of (-?\d+(?:\.\d+)?) degrees/);
  if (rotation && Math.abs(Number(rotation[1])) % 180 === 90) [width, height] = [height, width];
  const fpsMatch = log.match(/Video:[^\n]*?(\d+(?:\.\d+)?) fps/) ?? log.match(/Video:[^\n]*?(\d+(?:\.\d+)?) tbr/);
  return {
    duration: seconds,
    width,
    height,
    fps: fpsMatch ? Number(fpsMatch[1]) : 30,
    hasAudio: /Stream #[^\n]*Audio:/.test(log),
  };
}

/**
 * The fallback engine: FFmpeg compiled to WebAssembly. Slower than the
 * browser's hardware encoders but reads nearly any container and codec (AVI,
 * WMV, FLV, MPEG-2, ProRes, animated GIF…). Encodes H.264 + AAC in MP4 with
 * average-bitrate rate control, then corrects the bitrate until the file lands just
 * under `target`.
 */
export async function compressVideoWithFfmpeg(
  file: File,
  target: number,
  onProgress: ProgressCallback,
  signal: AbortSignal,
): Promise<CompressionResult> {
  onProgress({ detail: "Loading the video encoder (one-time download)" });
  // Served from public/vendor (see scripts/copy-vendor.mjs): Turbopack can't bundle its worker.
  const vendorUrl = "/vendor/ffmpeg/index.js";
  const { FFmpeg, FFFSType }: typeof FFmpegModule = await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ vendorUrl);
  const urls = await loadCoreUrls();
  throwIfAborted(signal);

  const ffmpeg: FFmpeg = new FFmpeg();
  const kill = () => ffmpeg.terminate();
  signal.addEventListener("abort", kill, { once: true });

  let log = "";
  ffmpeg.on("log", ({ message }) => {
    log += `${message}\n`;
  });

  try {
    await ffmpeg.load(urls);
    // WORKERFS reads the file in place instead of copying gigabytes into WebAssembly memory.
    await ffmpeg.createDir("/in");
    await ffmpeg.mount(FFFSType.WORKERFS, { files: [file] }, "/in");
    const inputPath = `/in/${file.name}`;

    onProgress({ detail: "Reading video" });
    log = "";
    // Decode a single frame to nowhere: the header log describes the streams. (A bare
    // `-i` exits with an error, which leaves the WebAssembly instance unusable.)
    await ffmpeg.exec(["-hide_banner", "-i", inputPath, "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"]);
    const probe = parseProbe(log);
    throwIfAborted(signal);

    const overhead = 64 * 1024 + 16 * probe.duration * (probe.fps + 47);
    const budget = target - overhead;
    const totalBitrate = (budget * 8) / probe.duration;
    const audioBitrate = probe.hasAudio ? Math.round(Math.min(192_000, Math.max(64_000, totalBitrate * 0.1))) : 0;
    const audioBytes = (audioBitrate * probe.duration) / 8;
    let videoBitrate = (((budget - audioBytes) * 8) / probe.duration) * 0.97;
    if (videoBitrate < 40_000) {
      throw new CompressionError("This video is too long to fit in 50 MB at any watchable quality");
    }

    const bitsPerPixel = videoBitrate / (probe.width * probe.height * probe.fps);
    const floor = minimumBitsPerPixel("avc");
    const dims = evenDimensions(probe.width, probe.height, bitsPerPixel < floor ? Math.sqrt(bitsPerPixel / floor) : 1);

    const search = new BitrateSearch(target, audioBytes + overhead);
    let best: Blob | null = null;

    // Report progress from FFmpeg's "time=" log lines.
    let label = "";
    ffmpeg.on("log", ({ message }) => {
      const time = message.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (!time) return;
      const seconds = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]);
      onProgress({ progress: Math.min(1, seconds / probe.duration), detail: label });
    });

    for (let pass = 1; pass <= VIDEO_PASSES; pass++) {
      const kbps = Math.max(1, Math.round(videoBitrate / 1000));
      label = `Re-encoding video at ${dims.width}×${dims.height}, ${(videoBitrate / 1e6).toFixed(2)} Mbps${pass > 1 ? ` (pass ${pass})` : ""}`;
      log = "";
      // Single-pass ABR: x264's two-pass stats file isn't finalized under WebAssembly
      // ("Incomplete MB-tree stats file"), and the size-correcting loop gives the precision.
      await run(ffmpeg, [
        "-hide_banner", "-y", "-i", inputPath,
        "-map", "0:v:0",
        "-vf", `scale=${dims.width}:${dims.height}:flags=lanczos,format=yuv420p`,
        "-c:v", "libx264", "-preset", "veryfast",
        "-b:v", `${kbps}k`, "-maxrate", `${Math.round(kbps * 1.5)}k`, "-bufsize", `${kbps * 2}k`,
        ...(probe.hasAudio ? ["-map", "0:a:0?", "-c:a", "aac", "-b:a", `${Math.round(audioBitrate / 1000)}k`, "-ac", "2"] : []),
        "-movflags", "+faststart",
        "/out.mp4",
      ], () => log);

      const data = (await ffmpeg.readFile("/out.mp4")) as Uint8Array;
      await ffmpeg.deleteFile("/out.mp4");
      const blob = new Blob([data.slice().buffer], { type: "video/mp4" });
      if (blob.size <= target && (!best || blob.size > best.size)) best = blob;
      if (search.closeEnough(blob.size)) break;
      const next = search.next(videoBitrate, blob.size);
      if (next === null) break;
      videoBitrate = next;
    }

    if (!best) throw new CompressionError("Could not get the video under 50 MB");
    return { blob: best, extension: "mp4" };
  } catch (error) {
    throwIfAborted(signal);
    throw error;
  } finally {
    signal.removeEventListener("abort", kill);
    ffmpeg.terminate();
  }
}

async function run(ffmpeg: FFmpeg, args: string[], log: () => string) {
  const code = await ffmpeg.exec(args);
  if (code !== 0) {
    console.error(`FFmpeg exited with ${code}:\n${log().split("\n").slice(-15).join("\n")}`);
    throw new CompressionError("The video encoder failed on this file");
  }
}
