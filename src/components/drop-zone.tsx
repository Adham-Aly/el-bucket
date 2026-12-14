"use client";

import { CloudUpload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { filesFromDataTransfer, isFileDrag } from "@/client/collect-files";
import { ACCEPT_ATTRIBUTE } from "@/lib/media-types";

interface DropZoneProps {
  onFiles: (files: File[]) => void;
  compact: boolean;
}

/**
 * The main target. Files can be dropped anywhere on the page (the zone lights
 * up while dragging), picked with the button (the phone's photo library or
 * camera on mobile), or pasted.
 */
export function DropZone({ onFiles, compact }: DropZoneProps) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const onFilesRef = useRef(onFiles);
  useEffect(() => {
    onFilesRef.current = onFiles;
  }, [onFiles]);

  useEffect(() => {
    // dragenter/dragleave fire for every child element; count them to know when the drag really left.
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = "copy";
    };
    const leave = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = async (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      // Without this the browser navigates away to show the dropped file.
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const files = await filesFromDataTransfer(event.dataTransfer!);
      if (files.length) onFilesRef.current(files);
    };
    const paste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length) {
        event.preventDefault();
        onFilesRef.current(files);
      }
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={() => input.current?.click()}
      data-dragging={dragging || undefined}
      className={`group relative flex w-full flex-1 flex-col items-center justify-center gap-5 rounded-3xl border-2 border-dashed px-6 text-center transition-[background-color,border-color,min-height] duration-200 outline-none focus-visible:ring-4 focus-visible:ring-accent/25 ${
        compact ? "min-h-56 py-10" : "min-h-[min(60dvh,520px)] py-14"
      } ${
        dragging
          ? "border-accent bg-accent-soft"
          : "border-border-strong bg-surface hover:border-accent/60 hover:bg-accent-soft/40"
      }`}
    >
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT_ATTRIBUTE}
        className="hidden"
        data-testid="file-input"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      <span
        className={`flex size-16 items-center justify-center rounded-2xl transition-colors duration-200 ${
          dragging ? "bg-accent text-accent-foreground" : "bg-accent-soft text-accent"
        }`}
      >
        <CloudUpload className="size-8" strokeWidth={1.75} aria-hidden />
      </span>
      <span className="flex flex-col gap-1.5">
        <span className="text-lg font-semibold tracking-tight sm:text-xl">
          {dragging ? (
            "Drop to upload"
          ) : (
            <>
              <span className="sm:hidden">Tap to add photos & videos</span>
              <span className="hidden sm:inline">Drop photos & videos here</span>
            </>
          )}
        </span>
        <span className="text-sm text-muted">
          <span className="sm:hidden">From your camera roll, camera, or files</span>
          <span className="hidden sm:inline">Drag from Finder, Explorer, or your downloads, or paste</span>
        </span>
      </span>
      <span className="inline-flex h-10 items-center rounded-full bg-foreground px-5 text-sm font-medium text-background transition-opacity group-hover:opacity-90">
        Choose files
      </span>
      <span className="max-w-sm text-xs leading-relaxed text-muted">
        Images and videos only. Anything over 50 MB is compressed just enough to fit.
      </span>
    </button>
  );
}
