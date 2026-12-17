export type Thumbnail = HTMLCanvasElement | OffscreenCanvas;

/**
 * Decodes `count` evenly spaced frames of a video for the editor's timeline,
 * each `height` pixels tall, and hands them over as they arrive. Resolves
 * false when this browser can't decode the video (the timeline then simply
 * has no pictures).
 */
export async function loadFilmstrip(
  source: Blob,
  count: number,
  height: number,
  onFrame: (index: number, frame: Thumbnail) => void,
  signal: AbortSignal,
): Promise<boolean> {
  if (typeof VideoDecoder === "undefined") return false;
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(source), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return false;
    const start = Math.max(0, await track.getFirstTimestamp());
    const duration = (await track.computeDuration()) - start;
    if (!(duration > 0)) return false;
    const sink = new mb.CanvasSink(track, { height: Math.round(height) });
    const times = Array.from({ length: count }, (_, i) => start + ((i + 0.5) / count) * duration);
    let index = 0;
    for await (const wrapped of sink.canvasesAtTimestamps(times)) {
      if (signal.aborted) return true;
      if (wrapped) onFrame(index, wrapped.canvas);
      index++;
    }
    return true;
  } catch (error) {
    if (!signal.aborted) console.info("No filmstrip for this video:", error);
    return false;
  } finally {
    input.dispose();
  }
}
