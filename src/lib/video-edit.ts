/**
 * The video editor's model, as plain data and pure functions. Times are in
 * seconds from the start of the source video; crop boxes are fractions (0–1)
 * of the displayed frame, so they don't depend on how big it is drawn.
 */

import { extensionOf } from "./media-types";

export interface TimeRange {
  start: number;
  end: number;
}

/** One piece of the timeline. Segments are contiguous and together cover the whole video. */
export interface Segment extends TimeRange {
  id: number;
  removed: boolean;
}

/** A crop rectangle as fractions of the displayed frame. */
export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AspectPreset = "free" | "original" | "1:1" | "9:16" | "16:9";

export const ASPECT_PRESETS: { id: AspectPreset; label: string }[] = [
  { id: "free", label: "Free" },
  { id: "original", label: "Original" },
  { id: "1:1", label: "1:1" },
  { id: "9:16", label: "9:16" },
  { id: "16:9", label: "16:9" },
];

export interface EditState {
  duration: number;
  /** Everything before the in point and after the out point is trimmed away. */
  inPoint: number;
  outPoint: number;
  segments: Segment[];
  /** Null keeps the whole frame. */
  crop: CropBox | null;
  aspect: AspectPreset;
}

/** No piece of the timeline can be shorter than this (a frame or two at most frame rates). */
export const MIN_SPAN = 0.1;
/** The crop box can't be made smaller than this fraction of the frame on either side. */
export const MIN_CROP = 0.08;

const FULL_FRAME: CropBox = { x: 0, y: 0, width: 1, height: 1 };

let nextSegmentId = 1;

export function initialEdit(duration: number): EditState {
  return {
    duration,
    inPoint: 0,
    outPoint: duration,
    segments: [{ id: nextSegmentId++, start: 0, end: duration, removed: false }],
    crop: null,
    aspect: "free",
  };
}

/** The parts of the source that end up in the result, in order, with adjacent parts merged. */
export function keptRanges(edit: EditState): TimeRange[] {
  const ranges: TimeRange[] = [];
  for (const segment of edit.segments) {
    if (segment.removed) continue;
    const start = Math.max(segment.start, edit.inPoint);
    const end = Math.min(segment.end, edit.outPoint);
    if (end - start < 1e-3) continue;
    const last = ranges.at(-1);
    if (last && start - last.end < 1e-6) last.end = end;
    else ranges.push({ start, end });
  }
  return ranges;
}

export function totalDuration(ranges: TimeRange[]): number {
  return ranges.reduce((sum, range) => sum + (range.end - range.start), 0);
}

/**
 * Where playback should be for source time `t`: `t` itself when it is kept,
 * otherwise the start of the next kept range, or null past the last one.
 */
export function nextKeptTime(ranges: TimeRange[], t: number): number | null {
  for (const range of ranges) {
    if (t < range.start) return range.start;
    if (t < range.end - 0.01) return t;
  }
  return null;
}

/** Position within the result for source time `t` (removed parts count as zero length). */
export function resultTime(ranges: TimeRange[], t: number): number {
  let elapsed = 0;
  for (const range of ranges) {
    if (t <= range.start) break;
    elapsed += Math.min(t, range.end) - range.start;
  }
  return elapsed;
}

export function segmentAt(segments: Segment[], t: number): Segment {
  return segments.find((segment) => t < segment.end) ?? segments[segments.length - 1];
}

/** Splits the segment under `t` in two. Returns the same array when `t` is too close to an edge. */
export function splitAt(segments: Segment[], t: number): Segment[] {
  const index = segments.findIndex((segment) => t > segment.start + MIN_SPAN && t < segment.end - MIN_SPAN);
  if (index === -1) return segments;
  const segment = segments[index];
  return [
    ...segments.slice(0, index),
    { ...segment, end: t },
    { id: nextSegmentId++, start: t, end: segment.end, removed: segment.removed },
    ...segments.slice(index + 1),
  ];
}

export function canSplitAt(segments: Segment[], t: number): boolean {
  return splitAt(segments, t) !== segments;
}

/** Moves the cut between segment `index` and the next one, keeping both at least {@link MIN_SPAN} long. */
export function moveCut(segments: Segment[], index: number, t: number): Segment[] {
  const left = segments[index];
  const right = segments[index + 1];
  if (!left || !right) return segments;
  const at = clamp(t, left.start + MIN_SPAN, right.end - MIN_SPAN);
  return segments.map((segment, i) => (i === index ? { ...segment, end: at } : i === index + 1 ? { ...segment, start: at } : segment));
}

export function toggleRemoved(segments: Segment[], id: number): Segment[] {
  return segments.map((segment) => (segment.id === id ? { ...segment, removed: !segment.removed } : segment));
}

export function setInPoint(edit: EditState, t: number): EditState {
  return { ...edit, inPoint: clamp(t, 0, edit.outPoint - MIN_SPAN) };
}

export function setOutPoint(edit: EditState, t: number): EditState {
  return { ...edit, outPoint: clamp(t, edit.inPoint + MIN_SPAN, edit.duration) };
}

export function hasTimelineEdits(edit: EditState): boolean {
  return edit.inPoint > 0 || edit.outPoint < edit.duration || edit.segments.some((segment) => segment.removed);
}

export function hasEdits(edit: EditState): boolean {
  return hasTimelineEdits(edit) || edit.crop !== null;
}

/** Width over height of a preset, in pixels, for a frame of the given aspect ratio. */
export function presetRatio(preset: AspectPreset, frameAspect: number): number | null {
  switch (preset) {
    case "free":
      return null;
    case "original":
      return frameAspect;
    case "1:1":
      return 1;
    case "9:16":
      return 9 / 16;
    case "16:9":
      return 16 / 9;
  }
}

/**
 * The largest box of pixel aspect `ratio` that fits the frame, centered on
 * `around` (or the frame's center) and pushed back inside the frame.
 */
export function boxWithRatio(ratio: number, frameAspect: number, around: CropBox | null): CropBox {
  // In fractions of the frame, width / height = ratio / frameAspect.
  const relative = ratio / frameAspect;
  const width = relative <= 1 ? relative : 1;
  const height = relative <= 1 ? 1 : 1 / relative;
  const center = around ? { x: around.x + around.width / 2, y: around.y + around.height / 2 } : { x: 0.5, y: 0.5 };
  return {
    width,
    height,
    x: clamp(center.x - width / 2, 0, 1 - width),
    y: clamp(center.y - height / 2, 0, 1 - height),
  };
}

export function applyAspect(edit: EditState, preset: AspectPreset, frameAspect: number): EditState {
  const ratio = presetRatio(preset, frameAspect);
  if (ratio === null) return { ...edit, aspect: preset };
  const crop = boxWithRatio(ratio, frameAspect, edit.crop);
  return { ...edit, aspect: preset, crop: isFullFrame(crop) ? null : crop };
}

export function isFullFrame(box: CropBox): boolean {
  return box.x < 1e-4 && box.y < 1e-4 && box.width > 1 - 1e-4 && box.height > 1 - 1e-4;
}

export function normalizeCrop(box: CropBox): CropBox | null {
  return isFullFrame(box) ? null : box;
}

export function cropOrFull(crop: CropBox | null): CropBox {
  return crop ?? FULL_FRAME;
}

export type CropHandle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/**
 * The crop box after dragging `handle` by (`dx`, `dy`) fractions of the frame,
 * starting from `start`. With a `ratio` (width / height, in fractions of the
 * frame) the box keeps its shape, anchored at the opposite corner or edge.
 */
export function dragCrop(start: CropBox, handle: CropHandle, dx: number, dy: number, ratio: number | null): CropBox {
  if (handle === "move") {
    return { ...start, x: clamp(start.x + dx, 0, 1 - start.width), y: clamp(start.y + dy, 0, 1 - start.height) };
  }
  const hx = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
  const hy = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  if (hx < 0) left = clamp(left + dx, 0, right - MIN_CROP);
  if (hx > 0) right = clamp(right + dx, left + MIN_CROP, 1);
  if (hy < 0) top = clamp(top + dy, 0, bottom - MIN_CROP);
  if (hy > 0) bottom = clamp(bottom + dy, top + MIN_CROP, 1);
  if (ratio === null) return { x: left, y: top, width: right - left, height: bottom - top };

  // Locked shape: follow whichever side moved further, then fit back inside the frame.
  let width = right - left;
  let height = bottom - top;
  if (hx === 0) width = height * ratio;
  else if (hy === 0) height = width / ratio;
  else if (width / height > ratio) height = width / ratio;
  else width = height * ratio;
  const anchorX = hx < 0 ? right : hx > 0 ? left : start.x + start.width / 2;
  const anchorY = hy < 0 ? bottom : hy > 0 ? top : start.y + start.height / 2;
  const roomX = hx < 0 ? anchorX : hx > 0 ? 1 - anchorX : 2 * Math.min(anchorX, 1 - anchorX);
  const roomY = hy < 0 ? anchorY : hy > 0 ? 1 - anchorY : 2 * Math.min(anchorY, 1 - anchorY);
  const shrink = Math.min(1, roomX / width, roomY / height);
  width *= shrink;
  height *= shrink;
  const grow = Math.max(1, MIN_CROP / width, MIN_CROP / height);
  width = Math.min(1, width * grow);
  height = Math.min(1, height * grow);
  const x = hx < 0 ? anchorX - width : hx > 0 ? anchorX : anchorX - width / 2;
  const y = hy < 0 ? anchorY - height : hy > 0 ? anchorY : anchorY - height / 2;
  return { x: clamp(x, 0, 1 - width), y: clamp(y, 0, 1 - height), width, height };
}

/**
 * The crop in whole pixels for a `frameWidth` × `frameHeight` frame. Width and
 * height are always even (H.264 and most encoders require it), so a full-frame
 * crop of an odd-sized video trims its last row or column.
 */
export function cropPixels(crop: CropBox | null, frameWidth: number, frameHeight: number) {
  const box = cropOrFull(crop);
  const even = (n: number, max: number) => Math.max(2, Math.min(max - (max % 2), 2 * Math.round(n / 2)));
  const width = even(box.width * frameWidth, frameWidth);
  const height = even(box.height * frameHeight, frameHeight);
  const left = clamp(Math.round(box.x * frameWidth), 0, frameWidth - width);
  const top = clamp(Math.round(box.y * frameHeight), 0, frameHeight - height);
  return { left, top, width, height };
}

/**
 * Name for an edited copy: `clip.mov` → `clip (edited).mp4`. Editing an edit
 * gives the same base name again; the server then picks `clip (edited) (1).mp4`.
 */
export function editedName(name: string): string {
  const extension = extensionOf(name);
  const stem = (extension ? name.slice(0, -(extension.length + 1)) : name).replace(/ \(edited\)(?: \(\d+\))?$/, "");
  return `${stem || "video"} (edited).mp4`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** `75.4` → `1:15.4`. */
export function formatTimecode(seconds: number, precise = true): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const secondsText = precise ? rest.toFixed(1).padStart(4, "0") : String(Math.floor(rest)).padStart(2, "0");
  // toFixed can round 59.96 up to "60.0".
  if (secondsText.startsWith("60")) return formatTimecode(Math.ceil(safe), precise);
  return `${minutes}:${secondsText}`;
}
