"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { resolvePortalContainer } from "@/components/design/portalContainer";

type Props = {
  children: ReactNode;
  tip: string;
  className: string;
  label?: string;
  pressed?: boolean;
  onClick?: () => void;
  "data-relative-time"?: "";
};

// Keep a timestamp out of a dialog's initial focus search, but in its tab order
// once the dialog has opened. No changes to the dialog's own focus management.
function deferDialogFocus(button: HTMLButtonElement | null) {
  if (!button?.closest('dialog, [role="dialog"], [role="alertdialog"]')) return;
  button.tabIndex = -1;
  const frame = requestAnimationFrame(() => button.removeAttribute("tabindex"));
  return () => cancelAnimationFrame(frame);
}

export function TooltipButton({ children, tip, className, label, pressed, onClick, ...props }: Props) {
  const id = useId();
  const popup = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const box = popup.current;
    if (!anchor || !box) return;
    function position() {
      if (!anchor || !box) return;
      const rect = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = box;
      const left = rect.left + (rect.width - width) / 2;
      const top = rect.top >= height + 16 ? rect.top - height - 8 : rect.bottom + 8;
      box.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + "px";
      box.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + "px";
    }
    function outside(event: Event) {
      if (!(event.target instanceof Node) || !anchor?.contains(event.target)) setAnchor(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setAnchor(null);
      }
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("popstate", outside);
    window.addEventListener("scroll", position, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("popstate", outside);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [anchor, tip]);

  return (
    <>
      <button
        {...props}
        ref={props["data-relative-time"] !== undefined ? deferDialogFocus : undefined}
        type="button"
        className={className}
        aria-label={label}
        aria-pressed={pressed}
        aria-describedby={anchor && !label ? id : undefined}
        onPointerEnter={event => { if (event.pointerType === "mouse") setAnchor(event.currentTarget); }}
        onPointerLeave={event => { if (event.pointerType === "mouse") setAnchor(null); }}
        onFocus={event => setAnchor(event.currentTarget)}
        onBlur={() => setAnchor(null)}
        onClick={event => {
          setAnchor(event.currentTarget);
          onClick?.();
        }}
      >
        {children}
      </button>
      {anchor && createPortal(
        <span ref={popup} id={id} role="tooltip"
          className="pointer-events-none fixed z-[100] w-max max-w-[calc(100vw-1rem)] rounded-md bg-foreground px-3 py-2 text-center text-xs text-background shadow-md [overflow-wrap:anywhere]">
          {tip}
        </span>,
        resolvePortalContainer(anchor),
      )}
    </>
  );
}
