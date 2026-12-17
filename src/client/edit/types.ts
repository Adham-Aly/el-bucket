import type { CropBox, TimeRange } from "@/lib/video-edit";

/** What to render: these parts of the source, back to back, cropped to `crop`. */
export interface RenderPlan {
  /** Source time ranges to keep, in order and non-overlapping (see `keptRanges`). */
  ranges: TimeRange[];
  /** Fractions of the displayed frame, or null for the whole frame. */
  crop: CropBox | null;
}
