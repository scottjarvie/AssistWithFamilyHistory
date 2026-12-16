"use client";

import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { resolvePortalContainer } from "./portalContainer";

const VIEWPORT_MARGIN = 8;
const PANEL_GAP = 6;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const emptySubscribe = () => () => {};

export type FloatingPanelProps = {
  id: string;
  open: boolean;
  role: "dialog" | "region";
  ariaLabel: string;
  triggerRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
};

/**
 * Collision-aware portaled floating panel so popovers never clip inside
 * `overflow-hidden` stages or overflow narrow viewports. When `role="dialog"`,
 * moves keyboard focus into the panel on open (preferring the first focusable
 * control and falling back to the panel itself).
 */
export function FloatingPanel({
  id,
  open,
  role,
  ariaLabel,
  triggerRef,
  panelRef,
  align = "start",
  className,
  children,
}: FloatingPanelProps) {
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const getPortalTarget = useCallback(
    () => (open ? resolvePortalContainer(triggerRef.current) : null),
    [open, triggerRef],
  );
  const portalTarget = useSyncExternalStore(emptySubscribe, getPortalTarget, () => null);

  useLayoutEffect(() => {
    if (!open || !mounted) return;
    const position = () => {
      const trigger = triggerRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const triggerRect = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const maxWidth = Math.max(160, vw - VIEWPORT_MARGIN * 2);
      panel.style.maxWidth = `${maxWidth}px`;
      panel.style.maxHeight = "";
      const panelRect = panel.getBoundingClientRect();
      const width = Math.min(panelRect.width || maxWidth, maxWidth);
      const height = panelRect.height || 120;

      const preferredLeft = align === "end" ? triggerRect.right - width : triggerRect.left;
      const maxLeft = Math.max(VIEWPORT_MARGIN, Math.floor(vw - Math.ceil(width) - VIEWPORT_MARGIN));
      const left = Math.min(Math.max(Math.floor(preferredLeft), VIEWPORT_MARGIN), maxLeft);

      const maxViewportHeight = Math.max(120, Math.floor(vh - VIEWPORT_MARGIN * 2));
      const spaceBelow = Math.min(
        maxViewportHeight,
        vh - Math.max(triggerRect.bottom, VIEWPORT_MARGIN - PANEL_GAP) - PANEL_GAP - VIEWPORT_MARGIN,
      );
      const spaceAbove = Math.min(
        maxViewportHeight,
        Math.min(triggerRect.top, vh - VIEWPORT_MARGIN + PANEL_GAP) - PANEL_GAP - VIEWPORT_MARGIN,
      );
      const openAbove = spaceBelow < height && spaceAbove > spaceBelow;
      const availableHeight = Math.max(
        120,
        Math.min(maxViewportHeight, Math.floor(openAbove ? spaceAbove : spaceBelow)),
      );
      const clampedHeight = Math.min(height, availableHeight);
      const rawTop = openAbove
        ? triggerRect.top - clampedHeight - PANEL_GAP
        : triggerRect.bottom + PANEL_GAP;
      const maxTop = Math.max(VIEWPORT_MARGIN, Math.floor(vh - Math.ceil(clampedHeight) - VIEWPORT_MARGIN));
      const top = Math.min(Math.max(Math.floor(rawTop), VIEWPORT_MARGIN), maxTop);

      panel.style.top = `${top}px`;
      panel.style.left = `${left}px`;
      panel.style.maxHeight = `${availableHeight}px`;
    };

    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, mounted, align, triggerRef, panelRef]);

  useEffect(() => {
    if (!open || !mounted || role !== "dialog") return;
    const panel = panelRef.current;
    if (!panel) return;
    const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE);
    if (firstFocusable) {
      firstFocusable.focus({ preventScroll: true });
    } else {
      panel.focus({ preventScroll: true });
    }
  }, [open, mounted, role, panelRef]);

  const sharedProps = {
    id,
    role,
    "aria-label": ariaLabel,
    tabIndex: role === "dialog" ? -1 : undefined,
    hidden: !open,
    className: cn(
      mounted && open ? "fixed z-50 block" : cn("absolute top-full z-40 mt-1.5 block", align === "end" ? "right-0" : "left-0"),
      "overflow-y-auto rounded-lg border border-border bg-popover p-3 text-left text-sm text-popover-foreground shadow-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
      className,
    ),
  };

  if (mounted && open) {
    return createPortal(
      <div
        ref={(node) => { panelRef.current = node; }}
        {...sharedProps}
      >
        {children}
      </div>,
      portalTarget ?? document.body,
    );
  }
  return (
    <span
      ref={(node) => { panelRef.current = node; }}
      {...sharedProps}
    >
      {children}
    </span>
  );
}
