"use client";

import { useEffect, useRef, useState } from "react";

import { loadFilmstrip, type Thumbnail } from "@/client/edit/filmstrip";
import { clamp, formatTimecode, moveCut, segmentAt, setInPoint, setOutPoint, type EditState } from "@/lib/video-edit";

/** Width of the trim handles on either end, in CSS pixels. */
const HANDLE = 14;
/** Height of the filmstrip, in CSS pixels. */
const STRIP_HEIGHT = 52;

interface TimelineProps {
  edit: EditState;
  /** Playhead position, in source seconds. */
  time: number;
  /** The video, for the filmstrip; null while it is still loading. */
  source: Blob | null;
  /** Width over height of the video frame. */
  frameAspect: number;
  disabled?: boolean;
  onSeek: (time: number) => void;
  onChange: (edit: EditState) => void;
}

type Drag =
  | { kind: "scrub" }
  | { kind: "in" | "out"; from: number; x: number }
  | { kind: "cut"; index: number; from: number; x: number };

/**
 * The editor's timeline: a filmstrip with the playhead, trim handles at both
 * ends, cut markers between parts, and removed parts hatched out. Tap or drag
 * anywhere to scrub; drag a handle or a cut to move it. Works with mouse,
 * touch and pen (pointer events), and the handles take arrow keys.
 */
export function Timeline({ edit, time, source, frameAspect, disabled, onSeek, onChange }: TimelineProps) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const latest = useRef(edit);
  useEffect(() => {
    latest.current = edit;
  }, [edit]);

  const { duration, inPoint, outPoint, segments } = edit;
  const pct = (t: number) => `${(clamp(t, 0, duration) / duration) * 100}%`;
  const span = (start: number, end: number) => ({ left: pct(start), width: `${((end - start) / duration) * 100}%` });
  const under = segments.length > 1 ? segmentAt(segments, time) : null;
  // The part under the playhead, as far as it isn't trimmed off.
  const active =
    under && Math.min(under.end, outPoint) > Math.max(under.start, inPoint)
      ? { start: Math.max(under.start, inPoint), end: Math.min(under.end, outPoint) }
      : null;

  const timeAt = (clientX: number) => {
    const rect = track.current!.getBoundingClientRect();
    return clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
  };
  const shifted = (from: number, x0: number, clientX: number) => {
    const width = track.current!.getBoundingClientRect().width;
    return from + ((clientX - x0) / width) * duration;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || (event.pointerType === "mouse" && event.button !== 0)) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-drag]");
    const kind = target?.dataset.drag;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    if (kind === "in" || kind === "out") {
      drag.current = { kind, from: kind === "in" ? inPoint : outPoint, x: event.clientX };
      onSeek(kind === "in" ? inPoint : outPoint);
    } else if (kind === "cut") {
      const index = Number(target!.dataset.index);
      drag.current = { kind, index, from: segments[index].end, x: event.clientX };
      onSeek(segments[index].end);
    } else {
      drag.current = { kind: "scrub" };
      onSeek(timeAt(event.clientX));
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const edit = latest.current;
    if (current.kind === "scrub") {
      onSeek(timeAt(event.clientX));
    } else if (current.kind === "cut") {
      const segments = moveCut(edit.segments, current.index, shifted(current.from, current.x, event.clientX));
      onChange({ ...edit, segments });
      onSeek(segments[current.index].end);
    } else {
      const t = shifted(current.from, current.x, event.clientX);
      const next = current.kind === "in" ? setInPoint(edit, t) : setOutPoint(edit, t);
      onChange(next);
      onSeek(current.kind === "in" ? next.inPoint : next.outPoint);
    }
  };

  const endDrag = () => {
    drag.current = null;
  };

  const nudge = (kind: "in" | "out" | "cut", index: number) => (event: React.KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step || disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = step * (event.shiftKey ? 1 : 0.1);
    if (kind === "cut") {
      const next = moveCut(edit.segments, index, edit.segments[index].end + delta);
      onChange({ ...edit, segments: next });
      onSeek(next[index].end);
    } else if (kind === "in") {
      const next = setInPoint(edit, inPoint + delta);
      onChange(next);
      onSeek(next.inPoint);
    } else {
      const next = setOutPoint(edit, outPoint + delta);
      onChange(next);
      onSeek(next.outPoint);
    }
  };

  return (
    <div
      className={`relative touch-none select-none ${disabled ? "pointer-events-none opacity-60" : "cursor-pointer"}`}
      style={{ paddingInline: HANDLE }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      <div ref={track} className="relative" style={{ height: STRIP_HEIGHT }}>
        <Filmstrip source={source} frameAspect={frameAspect} />

        {/* Trimmed-off ends */}
        <div className="absolute inset-y-0 left-0 rounded-l-md bg-black/65" style={{ width: pct(inPoint) }} />
        <div className="absolute inset-y-0 right-0 rounded-r-md bg-black/65" style={{ left: pct(outPoint) }} />

        {/* Removed parts */}
        {segments.map((segment) => {
          const start = Math.max(segment.start, inPoint);
          const end = Math.min(segment.end, outPoint);
          return segment.removed && end > start ? (
            <div key={segment.id} className="removed-hatch absolute inset-y-0" style={span(start, end)} />
          ) : null;
        })}

        {/* The part under the playhead, which Remove / Restore acts on */}
        {active && (
          <div
            className="pointer-events-none absolute inset-y-[3px] rounded-[3px] ring-2 ring-white/90 ring-inset"
            style={span(active.start, active.end)}
          />
        )}

        {/* Frame around what's kept, with a handle at each end */}
        <div className="pointer-events-none absolute inset-y-0 border-y-[3px] border-accent" style={span(inPoint, outPoint)} />
        <TrimHandle side="in" at={pct(inPoint)} time={inPoint} duration={duration} onKeyDown={nudge("in", 0)} />
        <TrimHandle side="out" at={pct(outPoint)} time={outPoint} duration={duration} onKeyDown={nudge("out", 0)} />

        {/* Cuts between parts */}
        {segments.slice(0, -1).map((segment, index) => (
          <div
            key={segment.id}
            data-drag="cut"
            data-index={index}
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={`Cut ${index + 1}`}
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={segment.end}
            aria-valuetext={formatTimecode(segment.end)}
            onKeyDown={nudge("cut", index)}
            className="group/cut absolute inset-y-0 z-10 flex w-7 -translate-x-1/2 cursor-ew-resize items-center justify-center outline-none"
            style={{ left: pct(segment.end) }}
          >
            <span className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.3)]" />
            <span className="relative h-6 w-2 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.4)] ring-1 ring-black/15 transition-transform group-hover/cut:scale-110 group-focus-visible/cut:ring-2 group-focus-visible/cut:ring-accent" />
          </div>
        ))}

        {/* Playhead */}
        <div
          className="pointer-events-none absolute -top-2 -bottom-2 z-20 w-0.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_1px_4px_rgb(0_0_0/0.35)]"
          style={{ left: pct(time) }}
        >
          <span className="absolute -top-1 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)]" />
        </div>
      </div>
    </div>
  );
}

function TrimHandle({
  side,
  at,
  time,
  duration,
  onKeyDown,
}: {
  side: "in" | "out";
  at: string;
  time: number;
  duration: number;
  onKeyDown: (event: React.KeyboardEvent) => void;
}) {
  return (
    <div
      data-drag={side}
      role="slider"
      tabIndex={0}
      aria-label={side === "in" ? "Trim start" : "Trim end"}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={time}
      aria-valuetext={formatTimecode(time)}
      onKeyDown={onKeyDown}
      className={`absolute inset-y-0 z-10 flex cursor-ew-resize items-center justify-center bg-accent outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
        side === "in" ? "rounded-l-md" : "rounded-r-md"
      } before:absolute before:inset-y-0 before:-inset-x-2 before:content-['']`}
      style={{ width: HANDLE, left: side === "in" ? `calc(${at} - ${HANDLE}px)` : at }}
    >
      <span className="h-5 w-[3px] rounded-full bg-accent-foreground/85" />
    </div>
  );
}

/** Evenly spaced frames across the timeline, decoded in the browser and drawn onto one canvas. */
function Filmstrip({ source, frameAspect }: { source: Blob | null; frameAspect: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frames = useRef<(Thumbnail | undefined)[]>([]);
  const [width, setWidth] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "none">("loading");
  const tileWidth = STRIP_HEIGHT * (frameAspect || 16 / 9);
  const count = width ? clamp(Math.ceil(width / tileWidth), 3, 60) : 0;

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const draw = () => {
    const element = canvas.current;
    if (!element || !width) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * scale);
    const h = Math.round(STRIP_HEIGHT * scale);
    if (element.width !== w || element.height !== h) {
      element.width = w;
      element.height = h;
    }
    const context = element.getContext("2d")!;
    context.clearRect(0, 0, w, h);
    const list = frames.current;
    const tile = w / list.length;
    list.forEach((frame, i) => {
      if (!frame) return;
      // Cover-fit each frame into its tile.
      const sourceAspect = frame.width / frame.height;
      const tileAspect = tile / h;
      let sw = frame.width;
      let sh = frame.height;
      if (sourceAspect > tileAspect) sw = frame.height * tileAspect;
      else sh = frame.width / tileAspect;
      context.drawImage(frame, (frame.width - sw) / 2, (frame.height - sh) / 2, sw, sh, Math.floor(i * tile), 0, Math.ceil(tile), h);
    });
  };
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
    draw();
  });

  useEffect(() => {
    if (!source || !count) return;
    const controller = new AbortController();
    // Wait for the width to settle before decoding (dialogs animate in, windows get resized).
    const timer = setTimeout(() => {
      frames.current = new Array(count).fill(undefined);
      const height = STRIP_HEIGHT * Math.min(2, window.devicePixelRatio || 1);
      void loadFilmstrip(
        source,
        count,
        height,
        (index, frame) => {
          frames.current[index] = frame;
          setState("ready");
          drawRef.current();
        },
        controller.signal,
      ).then((ok) => !ok && !controller.signal.aborted && setState("none"));
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, count]);

  return (
    <div ref={box} className={`absolute inset-0 overflow-hidden rounded-md bg-surface-muted ${state === "loading" ? "animate-pulse" : ""}`}>
      <canvas ref={canvas} className="size-full" aria-hidden />
    </div>
  );
}
