import { extensionOf } from "@/lib/media-types";

import { CompressionError, isAbortError } from "../compress/errors";
import type { ProgressCallback } from "../compress/types";
import type { RenderPlan } from "./types";

export type { RenderPlan } from "./types";

/**
 * Renders an edit of `source` into a new MP4 that fits the bucket's limit. The
 * browser's own encoders are tried first; videos they can't handle go through
 * FFmpeg. The source itself is never touched.
 */
export async function renderEdit(
  source: Blob,
  fileName: string,
  plan: RenderPlan,
  onProgress: ProgressCallback,
  signal: AbortSignal,
): Promise<Blob> {
  try {
    const { renderWithWebCodecs } = await import("./render-webcodecs");
    return await renderWithWebCodecs(source, plan, onProgress, signal);
  } catch (error) {
    if (signal.aborted || isAbortError(error) || error instanceof CompressionError) throw error;
    console.info("Rendering with FFmpeg instead:", error);
  }
  const { renderWithFfmpeg } = await import("./render-ffmpeg");
  // FFmpeg mounts the file under its name; keep the extension so it can tell the container.
  const extension = extensionOf(fileName);
  const file = new File([source], `source${extension ? `.${extension}` : ""}`, { type: source.type });
  return renderWithFfmpeg(file, plan, onProgress, signal);
}

/** Downloads a file with progress (0–1, or null when the size is unknown). */
export async function downloadBlob(url: string, onProgress: (fraction: number | null) => void, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(url, { mode: "cors", signal });
  if (!response.ok || !response.body) throw new Error(`Could not load the video (${response.status})`);
  const total = Number(response.headers.get("Content-Length")) || 0;
  const type = response.headers.get("Content-Type") ?? "";
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  onProgress(total ? 0 : null);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (total) onProgress(Math.min(1, received / total));
  }
  return new Blob(chunks, { type });
}
