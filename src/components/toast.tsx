"use client";

import { Check, Copy, X } from "lucide-react";
import { useEffect } from "react";

export type ToastState =
  | { id: number; kind: "copied"; message: string }
  /** Copying needs a focused page or a tap; this asks for the tap. */
  | { id: number; kind: "copy-needed"; message: string; onCopy: () => void };

export function Toast({ toast, onClose }: { toast: ToastState | null; onClose: () => void }) {
  useEffect(() => {
    if (toast?.kind !== "copied") return;
    const timer = setTimeout(onClose, 2600);
    return () => clearTimeout(timer);
  }, [toast, onClose]);

  if (!toast) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div
        key={toast.id}
        role="status"
        className="pointer-events-auto flex max-w-full items-center gap-3 rounded-full bg-foreground py-2 pr-2 pl-4 text-sm text-background shadow-lg shadow-black/20 toast-in"
      >
        {toast.kind === "copied" ? (
          <>
            <Check className="size-4 shrink-0" aria-hidden />
            <span className="truncate pr-2">{toast.message}</span>
          </>
        ) : (
          <>
            <span className="truncate">{toast.message}</span>
            <button
              type="button"
              onClick={toast.onCopy}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-background/15 px-3 font-medium transition-colors hover:bg-background/25"
            >
              <Copy className="size-3.5" aria-hidden />
              Copy link
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Dismiss"
              className="flex size-8 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-background/15"
            >
              <X className="size-4" aria-hidden />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
