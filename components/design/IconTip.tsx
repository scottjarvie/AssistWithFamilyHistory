"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type IconTipProps = {
  /** The tip text. It repeats the control's accessible name for sighted pointer and keyboard users. */
  label: string;
  /** One compact control (button or link) that already carries its own accessible name. */
  children: ReactNode;
  side?: "top" | "bottom";
  /** Hide the tip from the `md` breakpoint up, where the control shows its own words. */
  hideFromMd?: boolean;
  className?: string;
};

/**
 * Hover and keyboard-focus tooltip for compact icon controls. Meets WCAG 1.4.13
 * (hoverable across the gap, persistent while hovered/focused, dismissible via
 * Escape without moving focus). The tip is `aria-hidden`: the child control must
 * carry the real accessible name.
 */
export function IconTip({ label, children, side = "top", hideFromMd = false, className }: IconTipProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = (hovered || focused) && !dismissed;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setDismissed(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <span
      className={cn("relative inline-flex", className)}
      onMouseEnter={() => {
        setHovered(true);
        setDismissed(false);
      }}
      onMouseLeave={() => {
        setHovered(false);
        setDismissed(false);
      }}
      onFocusCapture={(event) => {
        const target = event.target as HTMLElement | null;
        if (!target || target.matches(":focus-visible")) {
          setFocused(true);
          setDismissed(false);
        }
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
          setDismissed(false);
        }
      }}
    >
      {children}
      <span
        aria-hidden="true"
        data-icon-tip=""
        data-state={open ? "open" : "closed"}
        className={cn(
          "absolute left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs font-medium leading-none text-background shadow-sm transition-opacity duration-150 motion-reduce:transition-none after:absolute after:inset-x-0 after:h-2 after:content-['']",
          side === "top" ? "bottom-full mb-1.5 after:top-full" : "top-full mt-1.5 after:bottom-full",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
          hideFromMd && "md:hidden",
        )}
      >
        {label}
      </span>
    </span>
  );
}
