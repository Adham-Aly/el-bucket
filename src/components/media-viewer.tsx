"use client";

import { Check, Copy, ExternalLink, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { formatBytes } from "@/lib/format";
import { classify } from "@/lib/media-types";
import type { FileNode } from "@/lib/tree";

interface MediaViewerProps {
  file: FileNode | null;
  onClose: () => void;
  onCopy: (file: FileNode) => Promise<boolean>;
}

export function fileKind(file: FileNode) {
  if (file.mime.startsWith("video/")) return "video";
  if (file.mime.startsWith("image/")) return "image";
  return classify(file.name, "")?.kind ?? null;
}

/**
 * A modal popover over the page that plays the video or shows the image.
 * Closes with the ✕, Escape, or a click anywhere outside the media card.
 */
export function MediaViewer({ file, onClose, onCopy }: MediaViewerProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (file && !element.open) element.showModal();
    if (!file && element.open) element.close();
  }, [file]);

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onCancel={onClose}
      // A click that lands on the <dialog> itself (not its content) is a click on the backdrop.
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className="m-auto max-h-none max-w-none overflow-visible bg-transparent p-0 text-foreground backdrop:bg-black/75 backdrop:backdrop-blur-sm open:flex"
      aria-label={file ? `Preview of ${file.name}` : "Preview"}
    >
      {file && <ViewerCard key={file.path} file={file} onClose={onClose} onCopy={onCopy} />}
    </dialog>
  );
}

function ViewerCard({ file, onClose, onCopy }: { file: FileNode; onClose: () => void; onCopy: (file: FileNode) => Promise<boolean> }) {
  const kind = fileKind(file);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <div className="flex max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),1100px)] flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl shadow-black/40 ring-1 ring-white/10">
      <div className="flex items-center gap-3 border-b border-border py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={file.name}>
            {file.name}
          </p>
          <p className="text-xs text-muted tabular-nums">{formatBytes(file.size)}</p>
        </div>
        <div className="flex items-center gap-0.5">
          <HeaderButton
            label={copied ? "Copied" : "Copy link"}
            onClick={async () => setCopied(await onCopy(file))}
          >
            {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
          </HeaderButton>
          <a
            href={file.url}
            target="_blank"
            rel="noreferrer"
            aria-label="Open in new tab"
            title="Open in new tab"
            className="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <ExternalLink className="size-4" />
          </a>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          <HeaderButton label="Close" onClick={onClose} autoFocus>
            <X className="size-[18px]" />
          </HeaderButton>
        </div>
      </div>

      <div className="relative flex min-h-48 flex-1 items-center justify-center overflow-hidden bg-black">
        {state === "loading" && (
          <LoaderCircle className="absolute size-6 animate-spin text-white/60" aria-label="Loading" />
        )}
        {state === "failed" ? (
          <div className="flex flex-col items-center gap-3 px-6 py-16 text-center text-sm text-white/70">
            <p>This browser can&rsquo;t preview this {kind ?? "file"}.</p>
            <a href={file.url} target="_blank" rel="noreferrer" className="font-medium text-white underline-offset-4 hover:underline">
              Open it in a new tab
            </a>
          </div>
        ) : kind === "video" ? (
          <video
            src={file.url}
            controls
            autoPlay
            playsInline
            crossOrigin="anonymous"
            onLoadedData={() => setState("ready")}
            onError={() => setState("failed")}
            className="max-h-[calc(100dvh-7rem)] w-full object-contain"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- arbitrary remote media, shown as-is
          <img
            src={file.url}
            alt={file.name}
            crossOrigin="anonymous"
            onLoad={() => setState("ready")}
            onError={() => setState("failed")}
            className={`max-h-[calc(100dvh-7rem)] max-w-full object-contain transition-opacity duration-200 ${state === "ready" ? "opacity-100" : "opacity-0"}`}
          />
        )}
      </div>
    </div>
  );
}

function HeaderButton({
  label,
  onClick,
  children,
  autoFocus,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  autoFocus?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      autoFocus={autoFocus}
      className="flex size-9 items-center justify-center rounded-full text-muted transition-colors outline-none hover:bg-surface-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent/40"
    >
      {children}
    </button>
  );
}
