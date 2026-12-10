"use client";

import { useEffect, type RefObject } from "react";

/**
 * While `open`, close on Escape (returning focus to the trigger) and on a
 * pointer press outside `root`. Shared by the design popovers so they all
 * dismiss the same way.
 */
export function useDismiss(
  open: boolean,
  close: () => void,
  root: RefObject<HTMLElement | null>,
  trigger?: RefObject<HTMLElement | null>,
  panel?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      const inRoot = root.current?.contains(event.target) ?? false;
      const inPanel = panel?.current?.contains(event.target) ?? false;
      if (!inRoot && !inPanel) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      trigger?.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close, root, trigger, panel]);
}
