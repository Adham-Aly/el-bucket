export interface CompressionProgress {
  /** 0–1 when the engine can tell, otherwise undefined (indeterminate). */
  progress?: number;
  /** A short human-readable description of the current step. */
  detail?: string;
}

export type ProgressCallback = (progress: CompressionProgress) => void;

export interface CompressionResult {
  blob: Blob;
  /** Extension the output should be saved with (the container or format can change). */
  extension: string;
}
