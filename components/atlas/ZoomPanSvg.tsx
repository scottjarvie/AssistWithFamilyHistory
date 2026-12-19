"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Maximize2, Minus, Plus } from "lucide-react";

export type ViewBox = { x: number; y: number; width: number; height: number };
export type ScreenPoint = { x: number; y: number };
export type ScreenRect = { left: number; top: number; width: number; height: number };

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 12;

/** Inertia keeps gliding while the pointer was moving faster than this (px per ms). */
const INERTIA_MIN_SPEED = 0.05;
/** Per-16ms velocity decay for momentum panning. */
const INERTIA_DECAY = 0.92;
const DRAG_THRESHOLD_PX = 4;

/**
 * Map a screen point to SVG user space for a `preserveAspectRatio="xMidYMid meet"`
 * canvas. Pure (no DOM), so gestures compute from the latest viewBox even when
 * React has not re-rendered between pointer events.
 */
export function clientToSvgPoint(viewBox: ViewBox, rect: ScreenRect, point: ScreenPoint): ScreenPoint {
  if (rect.width <= 0 || rect.height <= 0) return { x: viewBox.x + viewBox.width / 2, y: viewBox.y + viewBox.height / 2 };
  const scale = Math.max(viewBox.width / rect.width, viewBox.height / rect.height);
  const padX = (rect.width - viewBox.width / scale) / 2;
  const padY = (rect.height - viewBox.height / scale) / 2;
  return {
    x: viewBox.x + (point.x - rect.left - padX) * scale,
    y: viewBox.y + (point.y - rect.top - padY) * scale,
  };
}

/** Clamp a zoom factor so the resulting zoom stays within MIN_ZOOM..MAX_ZOOM. */
export function clampZoomFactor(current: ViewBox, baseWidth: number, factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  const currentZoom = baseWidth / current.width;
  const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, currentZoom * factor));
  return nextZoom / currentZoom;
}

/**
 * Zoom by `factor` and pan in one step: the SVG point that sat under the old
 * pinch midpoint (`from`, in SVG units) ends up under the new midpoint (`to`,
 * also in SVG units under the old viewBox). `factor = 1` is a pure pan and
 * `from = to` is a pure zoom around that point.
 */
export function pinchViewBox(current: ViewBox, from: ScreenPoint, to: ScreenPoint, factor: number): ViewBox {
  return {
    x: from.x - (to.x - current.x) / factor,
    y: from.y - (to.y - current.y) / factor,
    width: current.width / factor,
    height: current.height / factor,
  };
}

/** One frame of momentum: returns the decayed velocity, or null once it has settled. */
export function inertiaStep(velocity: ScreenPoint, elapsedMs: number): ScreenPoint | null {
  const decay = Math.pow(INERTIA_DECAY, Math.max(0, elapsedMs) / 16);
  const next = { x: velocity.x * decay, y: velocity.y * decay };
  return Math.hypot(next.x, next.y) < INERTIA_MIN_SPEED / 2 ? null : next;
}

type Gesture = {
  /** Screen positions of every active pointer. */
  pointers: Map<number, ScreenPoint>;
  /** Where the current single-pointer drag started, for the drag threshold. */
  origin: ScreenPoint | null;
  moved: boolean;
  pinching: boolean;
  velocity: ScreenPoint;
  lastMoveAt: number;
};

function prefersReducedMotion() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const CONTROL =
  "grid size-9 place-items-center rounded-md border border-edge bg-card/95 text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary max-md:size-11 pointer-coarse:size-11";

/**
 * An SVG canvas with a real gesture engine: one-finger or mouse drag pans with
 * gentle momentum, two fingers pinch-zoom and pan around their midpoint, and a
 * trackpad pinch (ctrl/⌘ + wheel) zooms around the cursor. Plain wheel scrolling
 * stays with the page until the chart is engaged with a press. Zoom works on the
 * viewBox, so children receive the current zoom factor and can keep marks a
 * constant on-screen size. Remount with a new `key` to jump to a preset.
 *
 * Height: pass `aspectRatio` (keeps that ratio), `height` (fixed CSS height), or
 * neither to fit the drawing's own proportions between a small floor and a
 * viewport-relative ceiling, so wide charts leave no dead vertical void.
 */
export function ZoomPanSvg({
  initialViewBox,
  label,
  className = "",
  height,
  aspectRatio,
  children,
  toolbar,
  controls = "overlay",
}: {
  initialViewBox: ViewBox;
  label: string;
  className?: string;
  /** Fixed CSS height. Omit to fit the drawing's proportions. */
  height?: string;
  /** When set, the canvas keeps this width/height ratio instead of a fixed height. */
  aspectRatio?: number;
  children: (zoom: number) => ReactNode;
  toolbar?: ReactNode;
  /** "overlay" floats the zoom buttons over the canvas (maps); "bar" gives them their own strip so they never cover chart nodes. */
  controls?: "overlay" | "bar";
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [viewBox, setViewBoxState] = useState<ViewBox>(initialViewBox);
  const viewBoxRef = useRef<ViewBox>(initialViewBox);
  const gesture = useRef<Gesture>({ pointers: new Map(), origin: null, moved: false, pinching: false, velocity: { x: 0, y: 0 }, lastMoveAt: 0 });
  const inertiaFrame = useRef<number | null>(null);
  const engaged = useRef(false);
  const baseWidth = initialViewBox.width;
  const zoom = baseWidth / viewBox.width;

  const commit = useCallback((next: ViewBox) => {
    viewBoxRef.current = next;
    setViewBoxState(next);
  }, []);

  const stopInertia = useCallback(() => {
    if (inertiaFrame.current !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(inertiaFrame.current);
    inertiaFrame.current = null;
  }, []);

  const rect = useCallback((): ScreenRect | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const box = svg.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  }, []);

  /** Zoom by `factor` (clamped) and move the content from screen point `from` to `to`. */
  const transform = useCallback((from: ScreenPoint | null, to: ScreenPoint | null, factor: number) => {
    const current = viewBoxRef.current;
    const box = rect();
    const clamped = clampZoomFactor(current, baseWidth, factor);
    if (!box || !from || !to) {
      const center = { x: current.x + current.width / 2, y: current.y + current.height / 2 };
      if (clamped !== 1) commit(pinchViewBox(current, center, center, clamped));
      return;
    }
    const fromSvg = clientToSvgPoint(current, box, from);
    const toSvg = clientToSvgPoint(current, box, to);
    if (clamped === 1 && fromSvg.x === toSvg.x && fromSvg.y === toSvg.y) return;
    commit(pinchViewBox(current, fromSvg, toSvg, clamped));
  }, [baseWidth, commit, rect]);

  const zoomBy = useCallback((factor: number) => {
    stopInertia();
    transform(null, null, factor);
  }, [stopInertia, transform]);

  const fit = useCallback(() => {
    stopInertia();
    commit(initialViewBox);
  }, [commit, initialViewBox, stopInertia]);

  const startInertia = useCallback((velocity: ScreenPoint) => {
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") return;
    if (Math.hypot(velocity.x, velocity.y) < INERTIA_MIN_SPEED) return;
    let v = velocity;
    let last = performance.now();
    const tick = (now: number) => {
      const elapsed = Math.min(64, Math.max(0, now - last));
      last = now;
      const box = rect();
      if (box) {
        const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        transform(center, { x: center.x + v.x * elapsed, y: center.y + v.y * elapsed }, 1);
      }
      const next = inertiaStep(v, elapsed);
      if (!next) {
        inertiaFrame.current = null;
        return;
      }
      v = next;
      inertiaFrame.current = requestAnimationFrame(tick);
    };
    inertiaFrame.current = requestAnimationFrame(tick);
  }, [rect, transform]);

  useEffect(() => stopInertia, [stopInertia]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      const pinch = event.ctrlKey || event.metaKey;
      // Plain wheel scrolling belongs to the page until the chart is engaged.
      if (!pinch && !engaged.current) return;
      event.preventDefault();
      stopInertia();
      const point = { x: event.clientX, y: event.clientY };
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1;
      if (!pinch && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        transform(point, { x: point.x - event.deltaX * unit, y: point.y }, 1);
        return;
      }
      const sensitivity = pinch ? 0.01 : 0.0025;
      const factor = Math.min(2, Math.max(0.5, Math.exp(-event.deltaY * unit * sensitivity)));
      transform(point, point, factor);
    };
    const disengage = () => {
      engaged.current = false;
      const state = gesture.current;
      for (const id of [...state.pointers.keys()]) {
        let captured = false;
        try {
          captured = svg.hasPointerCapture(id);
        } catch {
          captured = false;
        }
        if (!captured) state.pointers.delete(id);
      }
      if (state.pointers.size === 0) {
        state.origin = null;
        state.moved = false;
        state.pinching = false;
        state.velocity = { x: 0, y: 0 };
      }
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("pointerleave", disengage);
    return () => {
      svg.removeEventListener("wheel", onWheel);
      svg.removeEventListener("pointerleave", disengage);
    };
  }, [stopInertia, transform]);

  const capture = (target: SVGSVGElement, pointerId: number) => {
    try {
      if (!target.hasPointerCapture(pointerId)) target.setPointerCapture(pointerId);
    } catch {
      // The pointer may already be gone; nothing to capture.
    }
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    stopInertia();
    engaged.current = true;
    const state = gesture.current;
    state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    state.velocity = { x: 0, y: 0 };
    state.lastMoveAt = event.timeStamp;
    if (state.pointers.size >= 2) {
      // A second finger turns the gesture into pinch-zoom + pan; capture every finger.
      state.pinching = true;
      state.moved = true;
      for (const id of state.pointers.keys()) capture(event.currentTarget, id);
    } else {
      state.origin = { x: event.clientX, y: event.clientY };
      state.moved = false;
      state.pinching = false;
    }
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const state = gesture.current;
    const previous = state.pointers.get(event.pointerId);
    if (!previous) return;
    if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
      endPointer(event, true);
      return;
    }
    const next = { x: event.clientX, y: event.clientY };

    if (state.pointers.size >= 2) {
      const [a, b] = [...state.pointers.entries()].slice(0, 2);
      const before = { a: a[1], b: b[1] };
      state.pointers.set(event.pointerId, next);
      const after = { a: state.pointers.get(a[0])!, b: state.pointers.get(b[0])! };
      const distBefore = Math.hypot(before.a.x - before.b.x, before.a.y - before.b.y);
      const distAfter = Math.hypot(after.a.x - after.b.x, after.a.y - after.b.y);
      const midBefore = { x: (before.a.x + before.b.x) / 2, y: (before.a.y + before.b.y) / 2 };
      const midAfter = { x: (after.a.x + after.b.x) / 2, y: (after.a.y + after.b.y) / 2 };
      transform(midBefore, midAfter, distBefore > 0 && distAfter > 0 ? distAfter / distBefore : 1);
      return;
    }

    if (!state.moved) {
      const origin = state.origin ?? previous;
      if (Math.hypot(next.x - origin.x, next.y - origin.y) < DRAG_THRESHOLD_PX) return;
      // Capture only once it is a real drag, so a plain tap still reaches the node underneath.
      capture(event.currentTarget, event.pointerId);
      state.moved = true;
    }
    state.pointers.set(event.pointerId, next);
    const elapsed = Math.max(1, event.timeStamp - state.lastMoveAt);
    const instant = { x: (next.x - previous.x) / elapsed, y: (next.y - previous.y) / elapsed };
    state.velocity = { x: state.velocity.x * 0.6 + instant.x * 0.4, y: state.velocity.y * 0.6 + instant.y * 0.4 };
    state.lastMoveAt = event.timeStamp;
    transform(previous, next, 1);
  };

  const endPointer = (event: ReactPointerEvent<SVGSVGElement>, cancelled: boolean) => {
    const state = gesture.current;
    if (!state.pointers.has(event.pointerId)) return;
    state.pointers.delete(event.pointerId);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Already released.
    }
    if (state.pointers.size === 1) {
      // Pinch → one finger left: keep panning from where it is now, without a jump.
      const [remaining] = state.pointers.values();
      state.origin = remaining;
      state.velocity = { x: 0, y: 0 };
      state.lastMoveAt = event.timeStamp;
      return;
    }
    if (state.pointers.size > 0) return;
    const wasPanning = state.moved && !state.pinching;
    const idleMs = event.timeStamp - state.lastMoveAt;
    const velocity = state.velocity;
    state.origin = null;
    state.pinching = false;
    state.velocity = { x: 0, y: 0 };
    if (!cancelled && wasPanning && idleMs < 80) startInertia(velocity);
  };

  const sizeStyle: CSSProperties = aspectRatio
    ? { aspectRatio: String(aspectRatio), maxHeight: "72vh" }
    : height
      ? { height }
      : {
          aspectRatio: String(Math.max(0.5, Math.min(3, initialViewBox.width / Math.max(1, initialViewBox.height)))),
          minHeight: "min(240px, 50vh)",
          maxHeight: "clamp(360px, 70vh, 760px)",
        };

  return (
    <div className={`relative overflow-hidden rounded-lg border border-border-subtle bg-card ${className}`}>
      <div
        data-zoom-controls={controls}
        className={
          controls === "bar"
            ? "flex items-center justify-end gap-1 border-b border-border-subtle px-1.5 py-1 print:hidden"
            : "absolute right-2 top-2 z-10 flex flex-col items-center gap-0.5 rounded-lg border border-border-subtle bg-card/90 p-0.5 shadow-sm backdrop-blur-sm print:hidden"
        }
      >
        {controls === "bar" && (
          <p data-zoom-badge="" className="mr-auto px-1 font-mono text-[11px] tabular-nums text-muted-foreground">
            Zoom {Math.round(zoom * 100)}%
          </p>
        )}
        <button type="button" onClick={() => zoomBy(1.3)} aria-label="Zoom in" className={CONTROL}>
          <Plus className="size-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => zoomBy(1 / 1.3)} aria-label="Zoom out" className={CONTROL}>
          <Minus className="size-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={fit} aria-label="Fit to view" className={CONTROL}>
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
        className="block min-h-[180px] w-full cursor-grab touch-none select-none active:cursor-grabbing"
        style={sizeStyle}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endPointer(event, false)}
        onPointerCancel={(event) => endPointer(event, true)}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) endPointer(event, true);
        }}
      >
        {children(zoom)}
      </svg>
      {controls === "overlay" && <p
        data-zoom-badge=""
        className="pointer-events-none absolute bottom-2 left-2 rounded-sm bg-card/80 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground print:hidden"
      >
        <span className="sr-only">Zoom </span>
        {Math.round(zoom * 100)}%
      </p>}
    </div>
  );
}
