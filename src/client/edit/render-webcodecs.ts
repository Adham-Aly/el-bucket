import type { AudioSample, ConversionAudioOptions, ConversionVideoOptions, VideoSample } from "mediabunny";

import { TARGET_BYTES } from "@/lib/config";
import { cropPixels, totalDuration } from "@/lib/video-edit";

import { CompressionError, throwIfAborted, UnsupportedInputError } from "../compress/errors";
import type { ProgressCallback } from "../compress/types";
import { BitrateSearch, VIDEO_PASSES } from "../compress/video-budget";
import { chooseEncoding } from "../compress/video-webcodecs";
import type { RenderPlan } from "./types";

const AUDIO_BITRATE = 160_000;

/** A kept range on the conversion's timeline, and how far its media moves back to close the gaps before it. */
interface Placement {
  start: number;
  end: number;
  shift: number;
}

/**
 * Renders an edit with the browser's own encoders (WebCodecs, via Mediabunny):
 * the kept ranges back to back, cropped, as H.264 (or HEVC for HEVC sources)
 * + AAC in MP4.
 *
 * One Mediabunny conversion covers the span from the first kept moment to the
 * last. Its per-frame `process` hooks drop the video frames and audio samples
 * that fall in removed parts and move everything after a gap back by the
 * removed length, so both tracks are cut at the same instants and stay in sync.
 * Audio samples that straddle a cut are split at the exact sample.
 *
 * The video is encoded at a generous bitrate for its (cropped) size. When that
 * would not fit the 50 MB limit, the bitrate is set to fill the budget instead
 * and corrected pass by pass like the compressor does.
 *
 * Throws {@link UnsupportedInputError} when this browser can't decode or encode
 * the video, so the caller can fall back to FFmpeg.
 */
export async function renderWithWebCodecs(
  source: Blob,
  plan: RenderPlan,
  onProgress: ProgressCallback,
  signal: AbortSignal,
): Promise<Blob> {
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") {
    throw new UnsupportedInputError("WebCodecs is not available");
  }
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(source), formats: mb.ALL_FORMATS });

  try {
    onProgress({ detail: "Reading video" });
    const videoTrack = await input.getPrimaryVideoTrack().catch((cause) => {
      throw new UnsupportedInputError("Unreadable container", { cause });
    });
    if (!videoTrack || !(await videoTrack.canDecode())) throw new UnsupportedInputError("Video codec can't be decoded");
    const audioTrack = await input.getPrimaryAudioTrack();
    if (audioTrack && !(await audioTrack.canDecode())) throw new UnsupportedInputError("Audio codec can't be decoded");
    const videoStats = await videoTrack.computePacketStats();
    throwIfAborted(signal);

    // The editor's times count from the first frame, like the <video> element's do.
    const origin = Math.max(0, await input.getFirstTimestamp(audioTrack ? [videoTrack, audioTrack] : [videoTrack]));
    const ranges = plan.ranges.map((range) => ({ start: range.start + origin, end: range.end + origin }));
    if (!ranges.length) throw new CompressionError("Nothing is left to export");
    const trim = { start: ranges[0].start, end: ranges[ranges.length - 1].end };
    const duration = totalDuration(ranges);

    // Inside `process`, timestamps are already relative to the trim start.
    let elapsed = 0;
    const placements: Placement[] = ranges.map((range) => {
      const start = range.start - trim.start;
      const placement = { start, end: range.end - trim.start, shift: start - elapsed };
      elapsed += range.end - range.start;
      return placement;
    });

    const placeVideo = (sample: VideoSample): VideoSample | null => {
      // A frame belongs to the range that holds most of it.
      const middle = sample.timestamp + sample.duration / 2;
      const range = placements.find((p) => middle >= p.start && middle < p.end);
      if (!range) return null;
      const start = Math.max(sample.timestamp, range.start);
      const end = Math.min(sample.timestamp + sample.duration, range.end);
      sample.setTimestamp(start - range.shift);
      sample.setDuration(Math.max(0, end - start));
      return sample;
    };

    const placeAudio = (sample: AudioSample): AudioSample[] | null => {
      const { timestamp, sampleRate, numberOfFrames } = sample;
      const pieces: AudioSample[] = [];
      for (const range of placements) {
        const first = Math.max(0, Math.round((range.start - timestamp) * sampleRate));
        const last = Math.min(numberOfFrames, Math.round((range.end - timestamp) * sampleRate));
        if (last <= first) continue;
        const piece = first === 0 && last === numberOfFrames ? sample : sample.trim(first, last);
        piece.setTimestamp(timestamp + first / sampleRate - range.shift);
        pieces.push(piece);
      }
      return pieces.length ? pieces : null;
    };

    const frameWidth = videoTrack.displayWidth;
    const frameHeight = videoTrack.displayHeight;
    const crop = cropPixels(plan.crop, frameWidth, frameHeight);
    const cropped = crop.width !== frameWidth || crop.height !== frameHeight;
    const fps = videoStats.averagePacketRate || 30;

    const audioCodec = audioTrack
      ? await mb.getFirstEncodableAudioCodec(["aac", "opus"], {
          numberOfChannels: Math.min(2, audioTrack.numberOfChannels),
          sampleRate: audioTrack.sampleRate,
        })
      : null;
    if (audioTrack && !audioCodec) throw new UnsupportedInputError("No audio encoder available");
    const audioBitrate = audioCodec === "opus" ? 128_000 : AUDIO_BITRATE;
    const audio: ConversionAudioOptions | undefined = audioTrack
      ? {
          codec: audioCodec!,
          quality: new mb.Quality({ bitrate: audioBitrate }),
          numberOfChannels: Math.min(2, audioTrack.numberOfChannels),
          forceTranscode: true,
          process: placeAudio,
        }
      : undefined;

    // MP4 index tables cost roughly 16 bytes per packet, plus headers.
    const packets = duration * (fps + (audioTrack ? audioTrack.sampleRate / 1024 : 0));
    const overhead = 64 * 1024 + 16 * packets;
    const audioBytes = audioTrack ? (audioBitrate * duration) / 8 : 0;
    const budgetBitrate = (((TARGET_BYTES - overhead - audioBytes) * 8) / duration) * 0.97;
    if (budgetBitrate < 40_000) {
      throw new CompressionError("This edit is too long to fit in 50 MB at any watchable quality");
    }
    const good = goodBitrate(crop.width, crop.height, fps, videoStats.averageBitrate * ((crop.width * crop.height) / (frameWidth * frameHeight)));
    let bitrate = Math.min(good, budgetBitrate);
    let limited = bitrate < good;
    const encoding = await chooseEncoding(mb, videoTrack.codec, crop.width, crop.height, fps, bitrate);

    const render = async (videoBitrate: number, label: string): Promise<Blob> => {
      throwIfAborted(signal);
      const output = new mb.Output({
        format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
        target: new mb.BufferTarget(),
      });
      const video: ConversionVideoOptions = {
        codec: encoding.codec,
        quality: new mb.Quality({ bitrate: Math.round(videoBitrate) }),
        forceTranscode: true,
        process: placeVideo,
        ...(cropped ? { crop } : {}),
        ...(encoding.resized ? { width: encoding.width, height: encoding.height, fit: "fill" as const } : {}),
      };
      const conversion = await mb.Conversion.init({ input, output, tracks: "primary", trim, video, audio, showWarnings: false });
      const lost = conversion.discardedTracks.filter((d) => d.track.isVideoTrack() || (audioTrack && d.track === audioTrack));
      if (!conversion.isValid || lost.length) {
        throw new UnsupportedInputError(`Can't render this video here (${lost.map((d) => d.reason).join(", ")})`);
      }
      conversion.onProgress = (progress) => onProgress({ progress, detail: label });
      const cancel = () => void conversion.cancel();
      signal.addEventListener("abort", cancel, { once: true });
      try {
        await conversion.execute();
      } catch (error) {
        throwIfAborted(signal);
        throw error;
      } finally {
        signal.removeEventListener("abort", cancel);
      }
      throwIfAborted(signal);
      return new Blob([output.target.buffer!], { type: "video/mp4" });
    };

    const search = new BitrateSearch(TARGET_BYTES, audioBytes + overhead);
    let best: Blob | null = null;
    for (let pass = 1; pass <= VIDEO_PASSES; pass++) {
      const size = `${encoding.width}×${encoding.height}`;
      const blob = await render(bitrate, pass === 1 ? `Rendering ${size}` : `Fitting under 50 MB (pass ${pass})`);
      if (blob.size <= TARGET_BYTES) {
        // At the full-quality bitrate anything that fits is final; under the cap, aim for the top of the budget.
        if (!limited || search.closeEnough(blob.size)) return blob;
        if (!best || blob.size > best.size) best = blob;
      } else {
        limited = true;
      }
      const next = search.next(bitrate, blob.size);
      if (next === null || Math.min(next, good) === bitrate) break;
      bitrate = Math.min(next, good);
    }
    if (!best) throw new CompressionError("Could not get the edited video under 50 MB");
    return best;
  } finally {
    input.dispose();
  }
}

/**
 * A bitrate at which re-encoding is visually transparent: about 8 Mbps for
 * 1080p30 H.264, scaled with frame size and rate, nudged toward the source's
 * own bitrate for the same area (a high-bitrate source keeps more detail).
 */
function goodBitrate(width: number, height: number, fps: number, sourceBitrate: number): number {
  const reference = 8_000_000 * Math.pow((width * height) / (1920 * 1080), 0.95) * Math.sqrt(Math.max(fps, 1) / 30);
  const wanted = sourceBitrate > 0 ? sourceBitrate * 1.2 : reference;
  return Math.min(reference * 1.5, Math.max(reference * 0.75, wanted));
}
