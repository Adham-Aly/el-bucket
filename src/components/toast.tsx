"use client";

import { Check, CircleAlert, Copy, Trash2, X } from "lucide-react";
import { useEffect, useRef } from "react";

export type ToastState =
  | { id: number; kind: "copied"; message: string }
  | { id: number; kind: "deleted"; message: string }
  | { id: number; kind: "error"; message: string }
  /** Copying needs a focused page or a tap; this asks for the tap. */
  | { id: number; kind: "copy-needed"; message: string; onCopy: () => void };

const ICONS = { copied: Check, deleted: Trash2, error: CircleAlert };

export function Toast({ toast, onClose }: { toast: ToastState | null; onClose: () => void }) {
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!toast || toast.kind === "copy-needed") return;
    const timer = setTimeout(onClose, toast.kind === "error" ? 5000 : 2600);
    return () => clearTimeout(timer);
  }, [toast, onClose]);

  // The toast lives in the top layer so it shows above open dialogs. Re-showing it
  // for each new toast moves it above any dialog opened since.
  useEffect(() => {
    const element = layer.current;
    if (!element || !toast) return;
    if (element.matches(":popover-open")) element.hidePopover();
    element.showPopover();
    return () => {
      if (element.matches(":popover-open")) element.hidePopover();
    };
  }, [toast]);

  if (!toast) return null;
  const Icon = toast.kind === "copy-needed" ? null : ICONS[toast.kind];

  return (
    <div
      ref={layer}
      popover="manual"
      className="pointer-events-none inset-auto right-0 bottom-0 left-0 m-0 flex pt-0 w-full justify-center overflow-visible border-0 bg-transparent px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div
        key={toast.id}
        role={toast.kind === "error" ? "alert" : "status"}
        className="pointer-events-auto flex max-w-full items-center gap-3 rounded-full bg-foreground py-2 pr-2 pl-4 text-sm text-background shadow-lg shadow-black/20 toast-in"
      >
        {Icon ? (
          <>
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="truncate pr-2">{toast.message}</span>
          </>
        ) : (
          <>
            <span className="truncate">{toast.message}</span>
            <button
              type="button"
              onClick={toast.kind === "copy-needed" ? toast.onCopy : undefined}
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
