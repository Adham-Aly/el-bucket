"use client";

import { Check, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";

export interface ExportedEdit {
  /** The video that was edited, which is still in the bucket. */
  original: { path: string; name: string };
  /** File name of the new copy. */
  savedName: string;
}

interface KeepOriginalPromptProps {
  exported: ExportedEdit | null;
  onKeep: () => void;
  onDelete: () => void;
}

/**
 * Asked after every export: keep the pre-edit video, or delete it now that the
 * edited copy is saved. Escape or a click outside keeps it, the safe choice.
 */
export function KeepOriginalPrompt({ exported, onKeep, onDelete }: KeepOriginalPromptProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (exported && !element.open) element.showModal();
    if (!exported && element.open) element.close();
  }, [exported]);

  return (
    <dialog
      ref={dialog}
      onClose={onKeep}
      onCancel={onKeep}
      onClick={(event) => event.target === event.currentTarget && onKeep()}
      className="m-auto max-h-none max-w-none overflow-visible bg-transparent p-0 text-foreground backdrop:bg-black/60 backdrop:backdrop-blur-sm open:flex"
      aria-labelledby="keep-original-title"
    >
      {exported && (
        <div className="flex w-[min(calc(100vw-2rem),420px)] flex-col gap-5 rounded-2xl bg-surface p-5 shadow-2xl shadow-black/40 ring-1 ring-white/10">
          <div className="flex gap-3.5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-success/12 text-success">
              <Check className="size-5" strokeWidth={2.25} aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <h2 id="keep-original-title" className="text-[15px] font-semibold">
                Saved as a new video
              </h2>
              <p className="mt-1 text-sm text-muted">
                <span className="font-medium break-all text-foreground">{exported.savedName}</span> is in the bucket. Keep the
                original <span className="font-medium break-all text-foreground">{exported.original.name}</span> too?
              </p>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onDelete}
              className="flex h-10 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium text-danger ring-1 ring-danger/30 transition-colors outline-none ring-inset hover:bg-danger/10 focus-visible:ring-2 focus-visible:ring-danger/50"
            >
              <Trash2 className="size-4" aria-hidden />
              Delete original
            </button>
            <button
              type="button"
              onClick={onKeep}
              autoFocus
              className="flex h-10 items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              Keep original
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
