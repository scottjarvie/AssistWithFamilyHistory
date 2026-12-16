"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { resolvePortalContainer } from "./portalContainer";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export type IconTipProps = {
  /** The tip text. It repeats the control's accessible name for sighted pointer and keyboard users. */
  label: string;
  /** One compact control (button or link) that already carries its own accessible name. */
  children: ReactNode;
  side?: "top" | "bottom";
  /** Hide the tip from the `md` breakpoint up, where the control shows its own words. */
  hideFromMd?: boolean;
  /** Suppress the tip while a companion popover/dialog is open (and keep it closed on Escape focus return until blur/leave). */
  suppressed?: boolean;
  className?: string;
};

/**
 * Hover and keyboard-focus tooltip for compact icon controls. Meets WCAG 1.4.13
 * (hoverable across the gap, persistent while hovered/focused, dismissible via
 * Escape without moving focus). Closed tips stay hidden so off-edge controls
 * never widen the document, and open tips clamp inside the viewport margins.
 * The tip is `aria-hidden`: the child control must carry the real accessible name.
 */
export function IconTip({ label, children, side = "top", hideFromMd = false, suppressed = false, className }: IconTipProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hoverDismissed, setHoverDismissed] = useState(false);
  const [focusDismissed, setFocusDismissed] = useState(false);
  const [prevSuppressed, setPrevSuppressed] = useState(suppressed);
  const suppressedRef = useRef(suppressed);
  const tipRef = useRef<HTMLSpanElement>(null);
  const [portal, setPortal] = useState<Element | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clearHold = () => clearTimeout(hold.current);
  useEffect(() => clearHold, []);

  if (suppressed !== prevSuppressed) {
    setPrevSuppressed(suppressed);
    if (suppressed) {
      setHoverDismissed(true);
      setFocusDismissed(true);
    }
  }

  useIsomorphicLayoutEffect(() => {
    suppressedRef.current = suppressed;
  }, [suppressed]);

  const open = !suppressed && ((hovered && !hoverDismissed) || (focused && !focusDismissed));

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setHoverDismissed(true);
      setFocusDismissed(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useIsomorphicLayoutEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    if (!open) {
      el.style.removeProperty("--tip-shift-x");
      return;
    }
    const clamp = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const { width, height } = el.getBoundingClientRect();
      const above = rect.top - height - 6;
      const below = rect.bottom + 6;
      const y = side === "top" ? (above < 8 ? below : above) : below + height > innerHeight - 8 ? above : below;
      const x = Math.max(8, Math.min(innerWidth - width - 8, rect.left + (rect.width - width) / 2));
      el.style.left = x + "px";
      el.style.top = Math.max(8, Math.min(innerHeight - height - 8, y)) + "px";
    };
    clamp();
    window.addEventListener("resize", clamp);
    window.addEventListener("scroll", clamp, true);
    return () => {
      window.removeEventListener("resize", clamp);
      window.removeEventListener("scroll", clamp, true);
    };
  }, [open, label, side]);

  const tip = (
    <span
      ref={tipRef}
      aria-hidden="true"
      data-icon-tip=""
      data-state={open ? "open" : "closed"}
      style={{ transform: "translateX(var(--tip-shift-x, 0px))" }}
      className={cn(
        "fixed z-50 w-max max-w-[calc(100vw-1rem)] whitespace-normal rounded-md bg-foreground px-2 py-1 text-xs font-medium leading-snug text-background shadow-sm transition-opacity duration-150 motion-reduce:transition-none after:absolute after:inset-x-0 after:h-2 after:content-['']",
        side === "top" ? "after:top-full" : "after:bottom-full",
        open ? "pointer-events-auto opacity-100" : "hidden pointer-events-none opacity-0",
        hideFromMd && "md:hidden",
      )}
    >
      {label}
    </span>
  );
  return (
    <span
      ref={anchor}
      onPointerDown={(e) => {
        setPortal(resolvePortalContainer(e.currentTarget));
        clearHold();
        if (e.pointerType !== "mouse")
          hold.current = setTimeout(() => {
            if (!suppressedRef.current) {
              setHoverDismissed(false);
              setHovered(true);
            }
          }, 400);
      }}
      onPointerUp={() => {
        clearHold();
        hold.current = setTimeout(() => setHovered(false), 1200);
      }}
      onPointerCancel={() => {
        clearHold();
        setHovered(false);
      }}
      className={cn("relative inline-flex", className)}
      onMouseEnter={(event) => {
        setPortal(resolvePortalContainer(event.currentTarget));
        setHovered(true);
        if (!suppressedRef.current) setHoverDismissed(false);
      }}
      onMouseLeave={() => {
        setHovered(false);
        setHoverDismissed(false);
      }}
      onFocusCapture={(event) => {
        setPortal(resolvePortalContainer(event.currentTarget));
        const target = event.target as HTMLElement | null;
        if (suppressedRef.current) {
          setFocused(true);
          setFocusDismissed(true);
          return;
        }
        if (!target || target.matches(":focus-visible")) {
          setFocused(true);
          setFocusDismissed(false);
        }
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
          setFocusDismissed(false);
        }
      }}
    >
      {children}
      {open ? createPortal(tip, portal ?? document.body) : tip}
    </span>
  );
}
