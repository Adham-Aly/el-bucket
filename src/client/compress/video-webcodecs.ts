import type { ConversionAudioOptions, ConversionVideoOptions, VideoCodec } from "mediabunny";

import { CompressionError, throwIfAborted, UnsupportedInputError } from "./errors";
import { BitrateSearch, evenDimensions, minimumBitsPerPixel, VIDEO_PASSES } from "./video-budget";
import type { CompressionResult, ProgressCallback } from "./types";

/**
 * Brings a video under `target` bytes with the browser's own (usually
 * hardware) encoders via WebCodecs and Mediabunny. It tries the least
 * destructive option first:
 *
 *  1. Remux: copy audio and video untouched into MP4, dropping extra tracks.
 *  2. Re-encode only the audio, keeping every video frame bit-for-bit.
 *  3. Re-encode the video at the bitrate that fills the budget exactly,
 *     correcting the bitrate pass by pass until the file lands just under.
 *
 * Throws {@link UnsupportedInputError} when this browser can't read or encode
 * the file, so the caller can fall back to FFmpeg.
 */
export async function compressVideoWithWebCodecs(
  file: File,
  target: number,
  onProgress: ProgressCallback,
  signal: AbortSignal,
): Promise<CompressionResult> {
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") {
    throw new UnsupportedInputError("WebCodecs is not available");
  }
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });

  try {
    onProgress({ detail: "Reading video" });
    const videoTrack = await input.getPrimaryVideoTrack().catch((cause) => {
      throw new UnsupportedInputError("Unreadable container", { cause });
    });
    if (!videoTrack || !(await videoTrack.canDecode())) throw new UnsupportedInputError("Video codec can't be decoded");
    const audioTrack = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    if (!(duration > 0)) throw new UnsupportedInputError("Unknown duration");
    const videoStats = await videoTrack.computePacketStats();
    const audioStats = audioTrack ? await audioTrack.computePacketStats() : null;
    throwIfAborted(signal);

    const format = new mb.Mp4OutputFormat();
    const mp4VideoCodecs: string[] = format.getSupportedVideoCodecs();
    const mp4AudioCodecs: string[] = format.getSupportedAudioCodecs();
    const fps = videoStats.averagePacketRate || 30;
    // MP4 index tables cost roughly 16 bytes per packet, plus headers.
    const overhead = 64 * 1024 + 16 * (videoStats.packetCount + (audioStats?.packetCount ?? 0));
    const budget = target - overhead;
    const bytesAt = (bitrate: number) => (bitrate * duration) / 8;

    const convert = async (
      video: ConversionVideoOptions,
      audio: ConversionAudioOptions | undefined,
      label: string,
    ): Promise<Blob> => {
      throwIfAborted(signal);
      const output = new mb.Output({
        format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
        target: new mb.BufferTarget(),
      });
      const conversion = await mb.Conversion.init({ input, output, tracks: "primary", video, audio, showWarnings: false });
      const lost = conversion.discardedTracks.filter((d) => d.track.isVideoTrack() || (audioTrack && d.track === audioTrack));
      if (!conversion.isValid || lost.length) {
        throw new UnsupportedInputError(`Can't convert this video here (${lost.map((d) => d.reason).join(", ")})`);
      }
      conversion.onProgress = (progress) => onProgress({ progress, detail: label });
      const cancel = () => void conversion.cancel();
      signal.addEventListener("abort", cancel, { once: true });
      try {
        await conversion.execute();
      } finally {
        signal.removeEventListener("abort", cancel);
      }
      throwIfAborted(signal);
      return new Blob([output.target.buffer!], { type: "video/mp4" });
    };
    const result = (blob: Blob): CompressionResult => ({ blob, extension: "mp4" });

    const videoCopyable = videoTrack.codec !== null && mp4VideoCodecs.includes(videoTrack.codec);
    const audioCopyable =
      !!audioTrack && audioTrack.codec !== null && mp4AudioCodecs.includes(audioTrack.codec) && audioStats!.averageBitrate <= 320_000;
    const audioEncoder = audioTrack
      ? await mb.getFirstEncodableAudioCodec(["aac", "opus"], {
          numberOfChannels: Math.min(2, audioTrack.numberOfChannels),
          sampleRate: audioTrack.sampleRate,
        })
      : null;
    const transcodeAudio = (bitrate: number): ConversionAudioOptions => {
      if (!audioEncoder) throw new UnsupportedInputError("No audio encoder available");
      return {
        codec: audioEncoder,
        quality: new mb.Quality({ bitrate: Math.round(bitrate) }),
        numberOfChannels: Math.min(2, audioTrack!.numberOfChannels),
        forceTranscode: true,
      };
    };

    // 1. Lossless remux.
    if (videoCopyable && (!audioTrack || audioCopyable)) {
      const estimate = bytesAt(videoStats.averageBitrate) + (audioStats ? bytesAt(audioStats.averageBitrate) : 0);
      if (estimate <= budget) {
        const blob = await convert({}, audioTrack ? {} : undefined, "Repackaging without re-encoding");
        if (blob.size <= target) return result(blob);
      }
    }

    // 2. Keep the video stream, re-encode only the audio.
    if (videoCopyable && audioTrack && audioEncoder) {
      const room = ((budget - bytesAt(videoStats.averageBitrate)) * 8) / duration;
      const bitrate = Math.min(256_000, room, audioStats!.averageBitrate || Infinity);
      if (bitrate >= 64_000) {
        const blob = await convert({}, transcodeAudio(bitrate), "Re-encoding audio only");
        if (blob.size <= target) return result(blob);
      }
    }

    // 3. Re-encode the video to fill the budget.
    const totalBitrate = (budget * 8) / duration;
    const audioCap = Math.min(192_000, Math.max(64_000, totalBitrate * 0.1));
    let audioOptions: ConversionAudioOptions | undefined;
    let audioBytes = 0;
    if (audioTrack) {
      if (audioCopyable && audioStats!.averageBitrate <= audioCap * 1.25) {
        audioOptions = {};
        audioBytes = bytesAt(audioStats!.averageBitrate);
      } else {
        audioOptions = transcodeAudio(audioCap);
        audioBytes = bytesAt(audioCap);
      }
    }
    let videoBitrate = (((budget - audioBytes) * 8) / duration) * 0.97;
    if (videoBitrate < 40_000) {
      throw new CompressionError("This video is too long to fit in 50 MB at any watchable quality");
    }

    const plan = await chooseEncoding(mb, videoTrack.codec, videoTrack.displayWidth, videoTrack.displayHeight, fps, videoBitrate);
    const search = new BitrateSearch(target, audioBytes + overhead);
    let best: Blob | null = null;

    for (let pass = 1; pass <= VIDEO_PASSES; pass++) {
      const label = `Re-encoding video at ${plan.width}×${plan.height}, ${(videoBitrate / 1e6).toFixed(2)} Mbps${pass > 1 ? ` (pass ${pass})` : ""}`;
      const blob = await convert(
        {
          codec: plan.codec,
          quality: new mb.Quality({ bitrate: Math.round(videoBitrate) }),
          forceTranscode: true,
          ...(plan.resized ? { width: plan.width, height: plan.height, fit: "fill" as const } : {}),
        },
        audioOptions,
        label,
      );
      if (blob.size <= target && (!best || blob.size > best.size)) best = blob;
      if (search.closeEnough(blob.size)) break;
      const next = search.next(videoBitrate, blob.size);
      if (next === null) break;
      videoBitrate = next;
    }

    if (!best) throw new CompressionError("Could not get the video under 50 MB");
    return result(best);
  } finally {
    input.dispose();
  }
}

/** Picks the codec and the largest resolution that still gets enough bits per pixel at this bitrate. */
export async function chooseEncoding(
  mb: typeof import("mediabunny"),
  sourceCodec: VideoCodec | null,
  width: number,
  height: number,
  fps: number,
  bitrate: number,
) {
  // Keep HEVC sources (iPhone footage) in HEVC; otherwise favor H.264 for compatibility.
  const order: VideoCodec[] = sourceCodec === "hevc" ? ["hevc", "avc", "vp9", "av1"] : ["avc", "hevc", "vp9", "av1"];
  for (const codec of order) {
    const bitsPerPixel = bitrate / (width * height * fps);
    const floor = minimumBitsPerPixel(codec);
    let scale = bitsPerPixel < floor ? Math.sqrt(bitsPerPixel / floor) : 1;
    // Hardware encoders have maximum frame sizes; step down until one accepts.
    for (let attempt = 0; attempt < 6; attempt++) {
      const dims = evenDimensions(width, height, scale);
      const quality = new mb.Quality({ bitrate: Math.round(bitrate) });
      if (await mb.canEncodeVideo(codec, { ...dims, quality })) {
        return { codec, ...dims, resized: scale < 1 };
      }
      scale *= 0.75;
    }
  }
  throw new UnsupportedInputError("No video encoder available in this browser");
}
