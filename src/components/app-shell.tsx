"use client";

import { ChevronDown, Files } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { copyText, markdownLink } from "@/client/clipboard";
import { useBucketFiles } from "@/client/use-bucket-files";
import { useUploadQueue, type UploadedEvent } from "@/client/use-upload-queue";
import type { FileNode } from "@/lib/tree";

import { DropZone } from "./drop-zone";
import { countFiles, FileTree } from "./file-tree";
import { MediaViewer } from "./media-viewer";
import { Toast, type ToastState } from "./toast";
import { UploadQueue } from "./upload-queue";

let toastId = 0;

export function AppShell() {
  const files = useBucketFiles();
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [filesOpen, setFilesOpen] = useState(false);
  const [viewing, setViewing] = useState<FileNode | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Links that finished uploading while the page couldn't write to the clipboard. */
  const pendingCopy = useRef<string | null>(null);

  const closeToast = useCallback(() => setToast(null), []);

  const copyLinks = useCallback(async (urls: string[], automatic: boolean) => {
    const text = urls.map(markdownLink).join("\n");
    const noun = urls.length === 1 ? "Link" : `${urls.length} links`;
    if (await copyText(text)) {
      pendingCopy.current = null;
      setToast({ id: ++toastId, kind: "copied", message: `${noun} copied` });
      return true;
    }
    if (automatic) {
      // Browsers only allow clipboard writes from a focused page; offer a tap, and retry on focus.
      pendingCopy.current = text;
      const retry = async () => {
        if (await copyText(text)) {
          pendingCopy.current = null;
          setToast({ id: ++toastId, kind: "copied", message: `${noun} copied` });
        }
      };
      setToast({ id: ++toastId, kind: "copy-needed", message: urls.length === 1 ? "Uploaded" : `${urls.length} uploaded`, onCopy: retry });
    }
    return false;
  }, []);

  useEffect(() => {
    const onFocus = async () => {
      const text = pendingCopy.current;
      if (!text || !(await copyText(text))) return;
      pendingCopy.current = null;
      setToast({ id: ++toastId, kind: "copied", message: text.includes("\n") ? "Links copied" : "Link copied" });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const copyFileLink = useCallback((file: FileNode) => copyLinks([file.url], false), [copyLinks]);

  const { refresh } = files;
  const onUploaded = useCallback(
    ({ stored, batchUrls }: UploadedEvent) => {
      setFresh((previous) => new Set(previous).add(stored.path));
      void copyLinks(batchUrls, true);
      // Several uploads often finish together; refresh the list once for all of them.
      clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void refresh(), 400);
    },
    [refresh, copyLinks],
  );
  const queue = useUploadQueue(onUploaded);
  const count = files.tree ? countFiles(files.tree).count : null;

  useEffect(() => {
    if (!filesOpen) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setFilesOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [filesOpen]);

  const tree = (
    <FileTree
      tree={files.tree}
      loading={files.loading}
      error={files.error}
      fresh={fresh}
      onRefresh={refresh}
      onView={setViewing}
      onCopy={copyFileLink}
    />
  );

  return (
    <div className="flex h-dvh flex-col">
      <header className="relative z-30 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface/80 px-4 backdrop-blur md:px-6">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 items-center justify-center rounded-lg bg-accent text-accent-foreground">
            <BucketMark />
          </span>
          <span className="text-[15px] font-semibold tracking-tight">el bucket</span>
        </div>
        <button
          type="button"
          onClick={() => setFilesOpen(!filesOpen)}
          aria-expanded={filesOpen}
          aria-controls="mobile-files"
          className="ml-auto flex h-9 items-center gap-2 rounded-full border border-border bg-surface pr-3 pl-3.5 text-sm font-medium transition-colors hover:bg-surface-muted md:hidden"
        >
          <Files className="size-4 text-muted" />
          Files
          {count !== null && <span className="text-muted tabular-nums">{count}</span>}
          <ChevronDown className={`size-4 text-muted transition-transform ${filesOpen ? "rotate-180" : ""}`} />
        </button>
      </header>

      {/* Mobile: the file list is a dropdown under the header, hidden until asked for. */}
      {filesOpen && (
        <div className="md:hidden">
          <div className="fixed inset-0 top-14 z-10 bg-black/30" onClick={() => setFilesOpen(false)} aria-hidden />
          <div
            id="mobile-files"
            className="fixed inset-x-0 top-14 z-20 flex max-h-[70dvh] flex-col overflow-hidden rounded-b-2xl border-b border-border bg-surface shadow-xl"
          >
            {tree}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6">
          <DropZone onFiles={queue.add} compact={queue.items.length > 0} />
          <UploadQueue
            items={queue.items}
            onCancel={queue.cancel}
            onRetry={queue.retry}
            onDismiss={queue.dismiss}
            onClearFinished={queue.clearFinished}
            onCopy={(url) => copyLinks([url], false)}
          />
        </main>
        <aside className="hidden w-80 shrink-0 border-l border-border bg-surface md:block lg:w-96" aria-label="Files in the bucket">
          {tree}
        </aside>
      </div>

      <MediaViewer file={viewing} onClose={() => setViewing(null)} onCopy={copyFileLink} />
      <Toast toast={toast} onClose={closeToast} />
    </div>
  );
}

function BucketMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 7h16l-1.6 12.2a2 2 0 0 1-2 1.8H7.6a2 2 0 0 1-2-1.8z" />
      <path d="M3 7c0-2 4-3.5 9-3.5S21 5 21 7" />
    </svg>
  );
}
