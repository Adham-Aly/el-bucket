"use client";

import {
  CircleAlert,
  CopyPlus,
  Crop,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SquareSplitHorizontal,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isAbortError } from "@/client/compress/errors";
import { downloadBlob, renderEdit } from "@/client/edit";
import { uploadToBucket, type StoredObject } from "@/client/upload";
import { useBusyGuards } from "@/client/use-busy-guards";
import { formatBytes } from "@/lib/format";
import type { FileNode } from "@/lib/tree";
import {
  applyAspect,
  ASPECT_PRESETS,
  canSplitAt,
  cropPixels,
  editedName,
  formatTimecode,
  hasEdits,
  hasTimelineEdits,
  initialEdit,
  keptRanges,
  nextKeptTime,
  normalizeCrop,
  presetRatio,
  resultTime,
  segmentAt,
  splitAt,
  toggleRemoved,
  totalDuration,
  type EditState,
} from "@/lib/video-edit";

import { CropOverlay } from "./crop-overlay";
import { Timeline } from "./timeline";

export interface SavedEdit {
  original: FileNode;
  stored: StoredObject;
}

interface VideoEditorProps {
  file: FileNode | null;
  onClose: () => void;
  onSaved: (saved: SavedEdit) => void;
}

/**
 * A modal editor over the page: trim either end, cut parts out of the middle
 * and crop, then save the result as a new file. The original is never changed.
 * Closes with the ✕, Escape or a click outside, except while saving.
 */
export function VideoEditor({ file, onClose, onSaved }: VideoEditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);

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
      onCancel={(event) => {
        event.preventDefault();
        if (!busy.current) onClose();
      }}
      onClick={(event) => event.target === event.currentTarget && !busy.current && onClose()}
      className="m-auto max-h-none max-w-none overflow-visible bg-transparent p-0 text-foreground backdrop:bg-black/75 backdrop:backdrop-blur-sm open:flex"
      aria-label={file ? `Edit ${file.name}` : "Edit video"}
    >
      {file && <EditorCard key={file.path} file={file} busyRef={busy} onClose={onClose} onSaved={onSaved} />}
    </dialog>
  );
}

type SourceState =
  | { status: "loading"; progress: number | null }
  | { status: "ready"; blob: Blob; url: string }
  | { status: "failed"; message: string };

type Job =
  | { phase: "idle" }
  | { phase: "rendering"; progress: number | null; detail: string | null }
  | { phase: "uploading"; progress: number }
  | { phase: "failed"; message: string };

type Tool = "trim" | "crop";

interface Meta {
  width: number;
  height: number;
}

function EditorCard({
  file,
  busyRef,
  onClose,
  onSaved,
}: {
  file: FileNode;
  busyRef: React.RefObject<boolean>;
  onClose: () => void;
  onSaved: (saved: SavedEdit) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState<SourceState>({ status: "loading", progress: null });
  const [playable, setPlayable] = useState(true);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [tool, setTool] = useState<Tool>("trim");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [job, setJob] = useState<Job>({ phase: "idle" });
  const job$ = useRef<AbortController | null>(null);

  const busy = job.phase === "rendering" || job.phase === "uploading";
  useBusyGuards(busy);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy, busyRef]);

  // The whole file is fetched once: scrubbing a local copy is instant, and the export needs it anyway.
  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    downloadBlob(file.url, (progress) => setSource({ status: "loading", progress }), controller.signal).then(
      (blob) => {
        url = URL.createObjectURL(blob);
        setSource({ status: "ready", blob, url });
      },
      (error) => {
        if (controller.signal.aborted) return;
        console.error(`Loading ${file.name} for editing failed`, error);
        setSource({ status: "failed", message: "The video couldn’t be loaded." });
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.url, file.name]);

  useEffect(() => () => job$.current?.abort(), []);

  const ranges = useMemo(() => (edit ? keptRanges(edit) : []), [edit]);
  const keptTotal = totalDuration(ranges);
  const rangesRef = useRef(ranges);
  useEffect(() => {
    rangesRef.current = ranges;
  }, [ranges]);

  // While playing, follow the video and jump over everything that's cut out.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const element = video.current;
      if (!element) return;
      const kept = rangesRef.current;
      const now = element.currentTime;
      const next = nextKeptTime(kept, now);
      if (next === null) {
        element.pause();
        const end = kept.at(-1)?.end ?? now;
        if (Math.abs(end - now) > 0.05) element.currentTime = end;
        setTime(end);
        return;
      }
      if (next > now + 0.02) element.currentTime = next;
      setTime(next > now ? next : now);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const seek = useCallback((t: number) => {
    const element = video.current;
    if (!element) return;
    element.currentTime = t;
    setTime(t);
  }, []);

  const togglePlay = useCallback(() => {
    const element = video.current;
    if (!element || !rangesRef.current.length) return;
    if (!element.paused) return element.pause();
    const kept = rangesRef.current;
    const next = nextKeptTime(kept, element.currentTime) ?? kept[0].start;
    if (Math.abs(next - element.currentTime) > 0.01) element.currentTime = next;
    void element.play().catch(() => setPlaying(false));
  }, []);

  const split = useCallback(() => {
    setEdit((current) => (current ? { ...current, segments: splitAt(current.segments, video.current?.currentTime ?? 0) } : current));
  }, []);

  const toggleActive = useCallback(() => {
    setEdit((current) => {
      if (!current || current.segments.length < 2) return current;
      const segment = segmentAt(current.segments, video.current?.currentTime ?? 0);
      return { ...current, segments: toggleRemoved(current.segments, segment.id) };
    });
  }, []);

  const frameAspect = meta ? meta.width / meta.height : 16 / 9;
  const ready = source.status === "ready" && playable && edit !== null && meta !== null;
  const locked = !ready || busy;

  // Keyboard: Space plays, S splits, Delete removes the part under the playhead.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (locked || event.metaKey || event.ctrlKey || event.altKey) return;
    // Space on a focused button presses that button.
    const onControl = !!(event.target as HTMLElement).closest("button, a, input");
    if ((event.key === " " && !onControl) || event.key === "k") {
      event.preventDefault();
      togglePlay();
    } else if ((event.key === "s" || event.key === "S") && tool === "trim") {
      event.preventDefault();
      split();
    } else if ((event.key === "Delete" || event.key === "Backspace") && tool === "trim") {
      event.preventDefault();
      toggleActive();
    }
  };

  const save = async () => {
    if (source.status !== "ready" || !edit || !ranges.length) return;
    video.current?.pause();
    const controller = new AbortController();
    job$.current = controller;
    setJob({ phase: "rendering", progress: null, detail: "Getting ready" });
    try {
      const blob = await renderEdit(
        source.blob,
        file.name,
        { ranges, crop: edit.crop },
        ({ progress, detail }) => setJob({ phase: "rendering", progress: progress ?? null, detail: detail ?? null }),
        controller.signal,
      );
      setJob({ phase: "uploading", progress: 0 });
      const stored = await uploadToBucket(blob, editedName(file.name), (progress) => setJob({ phase: "uploading", progress }), controller.signal);
      busyRef.current = false;
      onSaved({ original: file, stored });
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        setJob({ phase: "idle" });
      } else {
        console.error(`Saving an edit of ${file.name} failed`, error);
        setJob({ phase: "failed", message: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      if (job$.current === controller) job$.current = null;
    }
  };

  const close = () => {
    job$.current?.abort();
    onClose();
  };

  const crop = edit?.crop ?? null;
  const pixels = meta ? cropPixels(crop, meta.width, meta.height) : null;
  const sizeLabel = pixels ? `${pixels.width} × ${pixels.height}` : "";
  const ratio = edit ? presetRatio(edit.aspect, frameAspect) : null;
  const activeSegment = edit && edit.segments.length > 1 ? segmentAt(edit.segments, time) : null;
  const subtitle = [formatBytes(file.size), edit ? formatTimecode(edit.duration) : null].filter(Boolean).join(" · ");

  return (
    <div
      onKeyDown={onKeyDown}
      className="flex h-[min(calc(100dvh-2rem),880px)] w-[min(calc(100vw-2rem),1100px)] flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl shadow-black/40 ring-1 ring-white/10"
    >
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-border py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={file.name}>
            {file.name}
          </p>
          <p className="text-xs text-muted tabular-nums">Editing · {subtitle}</p>
        </div>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          title="Close"
          autoFocus
          className="flex size-9 items-center justify-center rounded-full text-muted transition-colors outline-none hover:bg-surface-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          <X className="size-[18px]" />
        </button>
      </div>

      {/* Stage */}
      <Stage meta={meta}>
        {(size) => (
          <>
            {source.status === "ready" && (
              <div className="relative" style={size ?? { width: 0, height: 0 }}>
                <video
                  ref={video}
                  src={source.url}
                  playsInline
                  preload="auto"
                  onLoadedMetadata={(event) => {
                    const element = event.currentTarget;
                    if (!Number.isFinite(element.duration) || !element.videoWidth) return setPlayable(false);
                    setMeta({ width: element.videoWidth, height: element.videoHeight });
                    setEdit((current) => current ?? initialEdit(element.duration));
                  }}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  onSeeked={(event) => !playing && setTime(event.currentTarget.currentTime)}
                  onError={() => setPlayable(false)}
                  onClick={tool === "trim" && ready && !busy ? togglePlay : undefined}
                  className={`absolute inset-0 size-full ${tool === "trim" && ready && !busy ? "cursor-pointer" : ""}`}
                />
                {ready && edit && (
                  <CropOverlay
                    crop={crop}
                    ratio={ratio === null ? null : ratio / frameAspect}
                    interactive={tool === "crop" && !busy}
                    label={sizeLabel}
                    onChange={(box) => setEdit((current) => (current ? { ...current, crop: normalizeCrop(box) } : current))}
                  />
                )}
              </div>
            )}
            {source.status === "loading" && <LoadingVideo progress={source.progress} />}
            {(source.status === "failed" || !playable) && (
              <div className="flex flex-col items-center gap-3 px-6 text-center text-sm text-white/70">
                <CircleAlert className="size-6 text-white/50" aria-hidden />
                <p>
                  {source.status === "failed" ? source.message : "This browser can’t play this video, so it can’t be edited here."}
                </p>
                <a href={file.url} target="_blank" rel="noreferrer" className="font-medium text-white underline-offset-4 hover:underline">
                  Open it in a new tab
                </a>
              </div>
            )}
            {source.status === "ready" && playable && !meta && <LoaderCircle className="absolute size-6 animate-spin text-white/60" aria-label="Loading" />}
          </>
        )}
      </Stage>

      {/* Controls */}
      <div className="flex flex-col gap-3 border-t border-border px-3 pt-3 pb-3 sm:px-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={togglePlay}
            disabled={locked}
            aria-label={playing ? "Pause" : "Play"}
            title={playing ? "Pause (Space)" : "Play (Space)"}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity outline-none hover:opacity-85 focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-40"
          >
            {playing ? <Pause className="size-4" fill="currentColor" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
          </button>
          <p className="min-w-0 text-sm tabular-nums">
            <span className="font-medium">{formatTimecode(resultTime(ranges, time))}</span>
            <span className="text-muted"> / {formatTimecode(keptTotal)}</span>
          </p>
          <div className="ml-auto flex shrink-0 rounded-full bg-surface-muted p-0.5" role="tablist" aria-label="Tool">
            <ToolTab icon={Scissors} label="Trim" active={tool === "trim"} disabled={locked} onClick={() => setTool("trim")} />
            <ToolTab icon={Crop} label="Crop" active={tool === "crop"} disabled={locked} onClick={() => setTool("crop")} />
          </div>
        </div>

        {edit ? (
          <Timeline
            edit={edit}
            time={time}
            source={source.status === "ready" ? source.blob : null}
            frameAspect={frameAspect}
            disabled={locked}
            onSeek={seek}
            onChange={setEdit}
          />
        ) : (
          <div className="mx-[14px] h-[52px] animate-pulse rounded-md bg-surface-muted" />
        )}

        <div className="flex min-h-9 items-center gap-2">
          {tool === "trim" ? (
            <>
              <Pill
                onClick={split}
                disabled={locked || !edit || !canSplitAt(edit.segments, time)}
                title="Split at the playhead (S)"
              >
                <SquareSplitHorizontal className="size-4" aria-hidden />
                Split
              </Pill>
              <Pill onClick={toggleActive} disabled={locked || !activeSegment} title="Remove or restore the part under the playhead (Delete)">
                {activeSegment?.removed ? <Undo2 className="size-4" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
                {activeSegment?.removed ? "Restore part" : "Remove part"}
              </Pill>
              <p className="ml-auto hidden truncate text-xs text-muted sm:block">
                {edit && !activeSegment ? "Drag the ends to trim. Split to cut out a part." : edit && hasTimelineEdits(edit) ? `Original ${formatTimecode(edit.duration)}` : ""}
              </p>
            </>
          ) : (
            <>
              <div className="-my-1 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none]" role="radiogroup" aria-label="Aspect ratio">
                {ASPECT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={edit?.aspect === preset.id}
                    disabled={locked}
                    onClick={() => setEdit((current) => (current ? applyAspect(current, preset.id, frameAspect) : current))}
                    className={`h-8 shrink-0 rounded-full px-3 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-40 ${
                      edit?.aspect === preset.id ? "bg-foreground text-background" : "text-muted hover:bg-surface-muted hover:text-foreground"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <Pill
                onClick={() => setEdit((current) => (current ? { ...current, crop: null, aspect: "free" } : current))}
                disabled={locked || (!crop && edit?.aspect === "free")}
                title="Reset the crop"
                label="Reset crop"
              >
                <RotateCcw className="size-4" aria-hidden />
                <span className="hidden sm:inline">Reset crop</span>
              </Pill>
            </>
          )}
        </div>
      </div>

      {/* Footer */}
      <Footer
        job={job}
        canSave={ready && !!edit && hasEdits(edit) && ranges.length > 0}
        canReset={ready && !!edit && hasEdits(edit)}
        nothingKept={!!edit && ranges.length === 0}
        onReset={() => {
          if (!edit) return;
          setEdit(initialEdit(edit.duration));
        }}
        onSave={save}
        onCancel={() => job$.current?.abort()}
        onDismissError={() => setJob({ phase: "idle" })}
      />
    </div>
  );
}

/** The black area the video sits in, sized so the video (and the crop box over it) fills it exactly. */
function Stage({ meta, children }: { meta: Meta | null; children: (size: { width: number; height: number } | null) => React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setArea({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  let size: { width: number; height: number } | null = null;
  if (meta && area && area.width > 0 && area.height > 0) {
    const scale = Math.min(area.width / meta.width, area.height / meta.height);
    size = { width: Math.floor(meta.width * scale), height: Math.floor(meta.height * scale) };
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-black p-4 sm:p-5">
      <div ref={box} className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center">
        {children(size)}
      </div>
    </div>
  );
}

function LoadingVideo({ progress }: { progress: number | null }) {
  return (
    <div className="flex w-48 flex-col items-center gap-3 text-sm text-white/70">
      <LoaderCircle className="size-6 animate-spin text-white/60" aria-hidden />
      <p className="tabular-nums">Loading video{progress !== null ? ` · ${Math.round(progress * 100)}%` : ""}</p>
      <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
        {progress === null ? (
          <div className="progress-indeterminate h-full w-2/5 bg-white/70" />
        ) : (
          <div className="h-full bg-white/70 transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
        )}
      </div>
    </div>
  );
}

function Footer({
  job,
  canSave,
  canReset,
  nothingKept,
  onReset,
  onSave,
  onCancel,
  onDismissError,
}: {
  job: Job;
  canSave: boolean;
  canReset: boolean;
  nothingKept: boolean;
  onReset: () => void;
  onSave: () => void;
  onCancel: () => void;
  onDismissError: () => void;
}) {
  if (job.phase === "rendering" || job.phase === "uploading") {
    // Rendering is the bulk of the work; the upload is the last stretch.
    const fraction = job.phase === "uploading" ? 0.9 + job.progress * 0.1 : job.progress === null ? null : job.progress * 0.9;
    const label = job.phase === "uploading" ? "Uploading" : (job.detail ?? "Rendering");
    return (
      <div className="relative flex items-center gap-3 border-t border-border px-4 py-3">
        <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-surface-muted" aria-hidden>
          {fraction === null ? (
            <div className="progress-indeterminate h-full w-2/5 bg-accent" />
          ) : (
            <div className="h-full bg-accent transition-[width] duration-300 ease-out" style={{ width: `${Math.max(2, fraction * 100)}%` }} />
          )}
        </div>
        <LoaderCircle className="size-4 shrink-0 animate-spin text-accent" aria-hidden />
        <p className="min-w-0 flex-1 truncate text-sm" role="status">
          <span className="font-medium">{label}</span>
          {fraction !== null && <span className="text-muted tabular-nums"> · {Math.round(fraction * 100)}%</span>}
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="flex h-9 shrink-0 items-center rounded-full px-4 text-sm font-medium text-muted ring-1 ring-border transition-colors outline-none ring-inset hover:bg-surface-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 border-t border-border px-3 py-3 sm:px-4">
      {job.phase === "failed" ? (
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-danger" role="alert">
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          <span className="truncate" title={job.message}>
            {job.message}
          </span>
          <button type="button" onClick={onDismissError} aria-label="Dismiss" className="ml-1 shrink-0 rounded-full p-1 text-muted hover:bg-surface-muted hover:text-foreground">
            <X className="size-3.5" />
          </button>
        </p>
      ) : canReset ? (
        <Pill onClick={onReset} title="Undo every change">
          <RotateCcw className="size-4" aria-hidden />
          Start over
        </Pill>
      ) : (
        <p className="hidden min-w-0 flex-1 truncate text-xs text-muted sm:block">
          {nothingKept ? "Everything is cut out. Restore a part to save." : "Saves a new copy. The original stays as it is."}
        </p>
      )}
      <button
        type="button"
        onClick={onSave}
        disabled={!canSave}
        className="ml-auto flex h-9 shrink-0 items-center gap-2 rounded-full bg-accent pr-4 pl-3.5 text-sm font-medium text-accent-foreground transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-40"
      >
        <CopyPlus className="size-4" aria-hidden />
        {job.phase === "failed" ? "Try again" : "Save as copy"}
      </button>
    </div>
  );
}

function ToolTab({
  icon: Icon,
  label,
  active,
  disabled,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-40 ${
        active ? "bg-surface text-foreground shadow-sm ring-1 ring-black/5" : "text-muted hover:text-foreground"
      }`}
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  );
}

function Pill({
  onClick,
  disabled,
  title,
  label,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  /** Accessible name, for pills whose text is hidden on small screens. */
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={label}
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium ring-1 ring-border transition-colors outline-none ring-inset hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent/40 disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
}
