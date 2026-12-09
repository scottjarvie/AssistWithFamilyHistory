"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minus, Plus } from "lucide-react";

export type ViewBox = { x: number; y: number; width: number; height: number };

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 12;

/**
 * An SVG canvas with wheel and drag zoom/pan plus 44px buttons. Zoom works on
 * the viewBox, so children receive the current zoom factor and can keep marks
 * a constant on-screen size. Remount with a new `key` to jump to a preset.
 */
export function ZoomPanSvg({
  initialViewBox,
  label,
  className = "",
  height = "clamp(360px, 62vh, 720px)",
  aspectRatio,
  children,
  toolbar,
}: {
  initialViewBox: ViewBox;
  label: string;
  className?: string;
  height?: string;
  /** When set, the canvas keeps this width/height ratio instead of a fixed height. */
  aspectRatio?: number;
  children: (zoom: number) => ReactNode;
  toolbar?: ReactNode;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const [viewBox, setViewBox] = useState<ViewBox>(initialViewBox);
  const zoom = initialViewBox.width / viewBox.width;

  const zoomAround = useCallback((factor: number, focus?: { x: number; y: number }) => {
    setViewBox((current) => {
      const nextZoom = initialViewBox.width / (current.width / factor);
      if (nextZoom < MIN_ZOOM || nextZoom > MAX_ZOOM) return current;
      const cx = focus?.x ?? current.x + current.width / 2;
      const cy = focus?.y ?? current.y + current.height / 2;
      const width = current.width / factor;
      const height = current.height / factor;
      return { x: cx - ((cx - current.x) / current.width) * width, y: cy - ((cy - current.y) / current.height) * height, width, height };
    });
  }, [initialViewBox.width]);

  const toSvgPoint = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      event.preventDefault();
      const focus = toSvgPoint(event.clientX, event.clientY) ?? undefined;
      zoomAround(event.deltaY < 0 ? 1.15 : 1 / 1.15, focus);
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [toSvgPoint, zoomAround]);

  return (
    <div className={`relative overflow-hidden rounded-lg border border-border bg-card ${className}`}>
      <div className="absolute right-2 top-2 z-10 flex flex-col gap-1 print:hidden">
        <button type="button" onClick={() => zoomAround(1.3)} aria-label="Zoom in" className="grid size-11 place-items-center rounded-md border border-border bg-card/95 text-foreground shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
          <Plus className="size-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => zoomAround(1 / 1.3)} aria-label="Zoom out" className="grid size-11 place-items-center rounded-md border border-border bg-card/95 text-foreground shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
          <Minus className="size-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => setViewBox(initialViewBox)} aria-label="Fit to view" className="grid size-11 place-items-center rounded-md border border-border bg-card/95 text-foreground shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
          <Maximize2 className="size-4" aria-hidden="true" />
        </button>
        {toolbar}
      </div>
      <svg
        ref={svgRef}
        role="group"
        aria-label={label}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
        preserveAspectRatio="xMidYMid meet"
        className="block w-full cursor-grab touch-none select-none active:cursor-grabbing"
        style={aspectRatio ? { aspectRatio: String(aspectRatio), maxHeight: "72vh" } : { height }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        }}
        onPointerMove={(event) => {
          const state = drag.current;
          if (!state || state.pointerId !== event.pointerId) return;
          const from = toSvgPoint(state.x, state.y);
          const to = toSvgPoint(event.clientX, event.clientY);
          if (!from || !to) return;
          if (!state.moved && Math.hypot(event.clientX - state.x, event.clientY - state.y) < 4) return;
          if (!state.moved) event.currentTarget.setPointerCapture(event.pointerId);
          state.moved = true;
          state.x = event.clientX;
          state.y = event.clientY;
          setViewBox((current) => ({ ...current, x: current.x - (to.x - from.x), y: current.y - (to.y - from.y) }));
        }}
        onPointerUp={(event) => {
          if (drag.current?.moved) event.currentTarget.releasePointerCapture(event.pointerId);
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {children(zoom)}
      </svg>
      <p className="pointer-events-none absolute bottom-2 left-3 font-mono text-[11px] text-muted-foreground print:hidden">
        {Math.round(zoom * 100)}% · drag to pan · scroll or buttons to zoom
      </p>
    </div>
  );
}
