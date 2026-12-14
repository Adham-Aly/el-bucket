/** The Supabase Storage bucket every upload lands in. */
export const BUCKET = "ignore-this-do-not-open-or-look-at-this";

const MIB = 1024 * 1024;

/**
 * Largest object the Supabase project accepts, in bytes. Measured against the
 * live project: 52,428,800 bytes uploads, 52,428,801 bytes is rejected with 413.
 */
export const MAX_UPLOAD_BYTES = 50 * MIB;

/** Size that files over {@link MAX_UPLOAD_BYTES} are compressed down to (49.9 MiB). */
export const TARGET_BYTES = Math.floor(49.9 * MIB);
