"use client";

import { Ban, Check, CircleAlert, Copy, File as FileIcon, Film, ImageIcon, RotateCw, X } from "lucide-react";
import { useEffect, useState } from "react";

import { isActive, type UploadItem } from "@/client/use-upload-queue";
import { formatBytes } from "@/lib/format";

interface UploadQueueProps {
  items: UploadItem[];
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
  onClearFinished: () => void;
  onCopy: (url: string) => Promise<boolean>;
}

export function UploadQueue({ items, onCancel, onRetry, onDismiss, onClearFinished, onCopy }: UploadQueueProps) {
  if (!items.length) return null;
  const active = items.filter(isActive).length;
  const finished = items.length - active;

  return (
    <section aria-label="Uploads" className="flex min-h-0 flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-sm font-medium">
          {active ? `Uploading ${active} of ${items.length}` : `${items.length} ${items.length === 1 ? "upload" : "uploads"}`}
        </h2>
        {finished > 0 && (
          <button
            type="button"
            onClick={onClearFinished}
            className="rounded-md px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            Clear finished
          </button>
        )}
      </div>
      <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto pb-1">
        {items.map((item) => (
          <QueueRow key={item.id} item={item} onCancel={onCancel} onRetry={onRetry} onDismiss={onDismiss} onCopy={onCopy} />
        ))}
      </ul>
    </section>
  );
}

function QueueRow({
  item,
  onCancel,
  onRetry,
  onDismiss,
  onCopy,
}: {
  item: UploadItem;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
  onCopy: (url: string) => Promise<boolean>;
}) {
  const active = isActive(item);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const progress = item.progress;

  return (
    <li className="relative flex items-center gap-3 overflow-hidden rounded-2xl border border-border bg-surface p-2.5 pr-2">
      <Thumbnail item={item} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={item.file.name}>
          {item.file.name}
        </p>
        <StatusLine item={item} />
      </div>
      {active ? (
        <IconButton label="Cancel" onClick={() => onCancel(item.id)}>
          <X className="size-4" />
        </IconButton>
      ) : (
        <div className="flex items-center">
          {item.status === "done" && item.url && (
            <IconButton label={copied ? "Link copied" : "Copy link"} onClick={async () => setCopied(await onCopy(item.url!))}>
              {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
            </IconButton>
          )}
          {(item.status === "error" || item.status === "canceled") && (
            <IconButton label="Retry" onClick={() => onRetry(item.id)}>
              <RotateCw className="size-4" />
            </IconButton>
          )}
          <IconButton label="Dismiss" onClick={() => onDismiss(item.id)}>
            <X className="size-4" />
          </IconButton>
        </div>
      )}
      {active && (
        <div className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-surface-muted" aria-hidden>
          {progress === null ? (
            <div className="progress-indeterminate h-full w-2/5 bg-accent" />
          ) : (
            <div
              className="h-full bg-accent transition-[width] duration-300 ease-out"
              style={{ width: `${Math.max(2, progress * 100)}%` }}
            />
          )}
        </div>
      )}
    </li>
  );
}

function StatusLine({ item }: { item: UploadItem }) {
  const original = formatBytes(item.file.size);
  const percent = item.progress === null ? "" : ` · ${Math.round(item.progress * 100)}%`;
  let text: React.ReactNode;
  let tone = "text-muted";

  switch (item.status) {
    case "rejected":
      tone = "text-danger";
      text = (
        <>
          <Ban className="size-3.5 shrink-0" aria-hidden /> Not an image or video
        </>
      );
      break;
    case "preparing":
      text = original;
      break;
    case "compressing":
      text = `Compressing${percent}${item.detail ? ` · ${item.detail}` : ""}`;
      break;
    case "uploading":
      text = `Uploading${percent} · ${formatBytes(item.uploadedSize ?? item.file.size)}${
        item.uploadedSize !== null && item.uploadedSize !== item.file.size ? ` (was ${original})` : ""
      }`;
      break;
    case "done":
      tone = "text-success";
      text = (
        <>
          <Check className="size-3.5 shrink-0" aria-hidden />
          Uploaded · {formatBytes(item.uploadedSize ?? item.file.size)}
          {item.uploadedSize !== null && item.uploadedSize !== item.file.size && (
            <span className="text-muted">compressed from {original}</span>
          )}
        </>
      );
      break;
    case "error":
      tone = "text-danger";
      text = (
        <>
          <CircleAlert className="size-3.5 shrink-0" aria-hidden /> {item.error}
        </>
      );
      break;
    case "canceled":
      text = "Canceled";
      break;
  }

  return (
    <p className={`mt-0.5 flex min-w-0 items-center gap-1 text-xs ${tone}`}>
      <span className="flex min-w-0 items-center gap-1 truncate" title={typeof text === "string" ? text : undefined}>
        {text}
      </span>
    </p>
  );
}

/** Small preview for images the browser can show; a type icon otherwise. */
function Thumbnail({ item }: { item: UploadItem }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const previewable = item.kind === "image" && item.file.size < 25 * 1024 * 1024;

  useEffect(() => {
    if (!previewable) return;
    const objectUrl = URL.createObjectURL(item.file);
    // Object URLs need cleanup, so they live in an effect rather than in render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [item.file, previewable]);

  const Icon = item.kind === "video" ? Film : item.kind === "image" ? ImageIcon : FileIcon;
  return (
    <div
      className={`flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl ${
        item.kind === "video" ? "bg-video/10 text-video" : item.kind === "image" ? "bg-image/10 text-image" : "bg-surface-muted text-muted"
      }`}
    >
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- local object URL, nothing to optimize
        <img src={url} alt="" className="size-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <Icon className="size-5" strokeWidth={1.75} aria-hidden />
      )}
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}
