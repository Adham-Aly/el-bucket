/** Shared rate-control math for both video engines. */

/** Maximum full encodes per video before settling for the best result under the limit. */
export const VIDEO_PASSES = 5;

/**
 * Finds the video bitrate whose output lands just under the target size.
 * Encoders never hit a requested bitrate exactly, so each pass's real size
 * corrects the next pass's bitrate (secant step), kept inside the bracket of
 * bitrates already known to fit and known to overshoot.
 */
export class BitrateSearch {
  private fits = 0;
  private overshoots = Infinity;

  constructor(
    private readonly target: number,
    private readonly nonVideoBytes: number,
  ) {}

  /** True when this size is accepted and no further pass is needed (top 4% of the budget). */
  closeEnough(size: number): boolean {
    return size <= this.target && size >= this.target * 0.96;
  }

  /** Records a pass and returns the next bitrate to try, or null to stop. */
  next(bitrate: number, size: number): number | null {
    if (size <= this.target) this.fits = Math.max(this.fits, bitrate);
    else this.overshoots = Math.min(this.overshoots, bitrate);

    const achievedVideo = Math.max(1, size - this.nonVideoBytes);
    const wantedVideo = this.target - this.nonVideoBytes;
    const margin = size <= this.target ? 0.985 : 0.97;
    let next = bitrate * (wantedVideo / achievedVideo) * margin;

    const bracketed = this.fits > 0 && Number.isFinite(this.overshoots);
    // Stop once the bracket is too narrow to matter.
    if (bracketed && this.overshoots - this.fits < this.fits * 0.01) return null;
    if (next <= this.fits) {
      // The estimate says "go lower" but lower already fits: nothing to gain unless bracketed.
      if (!bracketed) return null;
      next = (this.fits + this.overshoots) / 2;
    } else if (next >= this.overshoots) {
      next = this.fits > 0 ? (this.fits + this.overshoots) / 2 : this.overshoots * 0.9;
    }
    return next;
  }
}

/**
 * Below this many bits per pixel per frame, compression artifacts dominate
 * and a smaller, cleaner picture looks better than a full-size blocky one.
 */
export function minimumBitsPerPixel(codec: string): number {
  switch (codec) {
    case "avc":
    case "h264":
      return 0.06;
    case "av1":
      return 0.03;
    default: // hevc, vp9
      return 0.04;
  }
}

export function evenDimensions(width: number, height: number, scale: number) {
  const shortSide = Math.min(width, height);
  // Never shrink below 240p on the short side.
  const clamped = Math.min(1, Math.max(scale, Math.min(1, 240 / shortSide)));
  const even = (n: number) => Math.max(2, 2 * Math.round((n * clamped) / 2));
  return { width: even(width), height: even(height) };
}
