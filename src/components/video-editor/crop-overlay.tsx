"use client";

import { useRef } from "react";

import { cropOrFull, dragCrop, type CropBox, type CropHandle } from "@/lib/video-edit";

interface CropOverlayProps {
  crop: CropBox | null;
  /** Locked width / height in fractions of the frame, or null for a free shape. */
  ratio: number | null;
  /** When false, only the dimmed outside is shown (a preview of the crop). */
  interactive: boolean;
  /** Output size in pixels, shown on the box while cropping. */
  label: string;
  onChange: (box: CropBox) => void;
}

const CORNERS: { handle: CropHandle; className: string }[] = [
  { handle: "nw", className: "top-0 left-0 cursor-nwse-resize" },
  { handle: "ne", className: "top-0 right-0 cursor-nesw-resize" },
  { handle: "sw", className: "bottom-0 left-0 cursor-nesw-resize" },
  { handle: "se", className: "right-0 bottom-0 cursor-nwse-resize" },
];

const EDGES: { handle: CropHandle; className: string; bar: string }[] = [
  { handle: "n", className: "top-0 left-1/2 h-8 w-10 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize", bar: "h-[3px] w-6" },
  { handle: "s", className: "bottom-0 left-1/2 h-8 w-10 -translate-x-1/2 translate-y-1/2 cursor-ns-resize", bar: "h-[3px] w-6" },
  { handle: "w", className: "top-1/2 left-0 h-10 w-8 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize", bar: "h-6 w-[3px]" },
  { handle: "e", className: "top-1/2 right-0 h-10 w-8 translate-x-1/2 -translate-y-1/2 cursor-ew-resize", bar: "h-6 w-[3px]" },
];

/**
 * A crop rectangle drawn over the video. Drag inside it to move it, drag a
 * corner or an edge to resize it (keeping its shape when an aspect ratio is
 * locked). Everything outside is dimmed.
 */
export function CropOverlay({ crop, ratio, interactive, label, onChange }: CropOverlayProps) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ handle: CropHandle; start: CropBox; x: number; y: number } | null>(null);
  const box = cropOrFull(crop);

  if (!interactive && !crop) return null;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const handle = (event.target as HTMLElement).closest<HTMLElement>("[data-handle]")?.dataset.handle as CropHandle | undefined;
    if (!handle) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { handle, start: box, x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    const rect = frame.current?.getBoundingClientRect();
    if (!current || !rect) return;
    const dx = (event.clientX - current.x) / rect.width;
    const dy = (event.clientY - current.y) / rect.height;
    onChange(dragCrop(current.start, current.handle, dx, dy, ratio));
  };

  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div
      ref={frame}
      className={`absolute inset-0 select-none ${interactive ? "touch-none" : "pointer-events-none"}`}
      onPointerDown={interactive ? onPointerDown : undefined}
      onPointerMove={interactive ? onPointerMove : undefined}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      <div
        className="absolute shadow-[0_0_0_100vmax_rgb(0_0_0/0.6)] outline outline-1 -outline-offset-1 outline-white/80"
        style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
      >
        {interactive && (
          <>
            {/* Rule-of-thirds guides */}
            <div className="pointer-events-none absolute inset-0" aria-hidden>
              <span className="absolute inset-y-0 left-1/3 w-px bg-white/35" />
              <span className="absolute inset-y-0 left-2/3 w-px bg-white/35" />
              <span className="absolute inset-x-0 top-1/3 h-px bg-white/35" />
              <span className="absolute inset-x-0 top-2/3 h-px bg-white/35" />
            </div>
            <div data-handle="move" className="absolute inset-0 cursor-move" />
            <span className="pointer-events-none absolute top-3.5 left-1/2 -translate-x-1/2 rounded-full whitespace-nowrap bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums backdrop-blur-sm">
              {label}
            </span>
            {EDGES.map(({ handle, className, bar }) => (
              <div key={handle} data-handle={handle} className={`absolute flex items-center justify-center ${className}`}>
                <span className={`rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.25)] ${bar}`} />
              </div>
            ))}
            {CORNERS.map(({ handle, className }) => (
              <div key={handle} data-handle={handle} className={`absolute size-0 ${className}`}>
                <CornerBracket handle={handle} />
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** An L-shaped bracket on a corner of the box, with a generous touch target around it. */
function CornerBracket({ handle }: { handle: CropHandle }) {
  const flipX = handle.includes("e") ? -1 : 1;
  const flipY = handle.includes("s") ? -1 : 1;
  return (
    <span
      className="absolute -top-4 -left-4 block size-8"
      style={{ transform: `scale(${flipX}, ${flipY})` }}
      data-handle={handle}
    >
      <span className="pointer-events-none absolute top-[14.5px] left-[14.5px] h-[3px] w-[18px] rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.25)]" />
      <span className="pointer-events-none absolute top-[14.5px] left-[14.5px] h-[18px] w-[3px] rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.25)]" />
    </span>
  );
}
