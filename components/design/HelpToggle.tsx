"use client";

import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { IconTip } from "./IconTip";
import { FloatingPanel } from "./FloatingPanel";
import { useDismiss } from "./useDismiss";

export type HelpLegendItem = { mark: ReactNode; label: string };

export type HelpToggleProps = {
  /** Accessible name of the `?` button, e.g. "How to read the fan chart". */
  label?: string;
  /** Heading shown at the top of the panel. */
  title?: string;
  /** Short help prose. Keep it to a few lines. */
  children?: ReactNode;
  /** Optional key: each mark (swatch, glyph, trust mark) with its meaning. */
  legend?: HelpLegendItem[];
  /** `anchored` floats the panel under the button; `inline` pushes content down. */
  placement?: "anchored" | "inline";
  align?: "start" | "end";
  defaultOpen?: boolean;
  className?: string;
};

/**
 * A quiet `?` that reveals compact help and a legend, closed by default, so
 * instructional prose never clutters a chart or page.
 */
export function HelpToggle({ label = "Help", title, children, legend, placement = "anchored", align = "end", defaultOpen = false, className }: HelpToggleProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open && placement === "anchored", close, root, trigger, panel);

  const panelBody = (
    <>
      {title ? <p className="mb-1 font-semibold text-foreground">{title}</p> : null}
      {children ? <div className="space-y-1.5 text-muted-foreground">{children}</div> : null}
      {legend?.length ? (
        <ul aria-label="Legend" className={cn("grid gap-1.5", children || title ? "mt-3 border-t border-border-subtle pt-3" : "")}>
          {legend.map(item => (
            <li key={item.label} className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-flex w-5 shrink-0 justify-center">{item.mark}</span>
              <span className="text-foreground">{item.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  return (
    <div ref={root} className={cn(placement === "anchored" ? "relative inline-flex" : "flex flex-col items-start", className)}>
      <IconTip label={label} side="bottom" suppressed={open}>
        <button
          ref={trigger}
          type="button"
          aria-label={label}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(value => !value)}
          className={cn(
            "inline-flex size-7 items-center justify-center rounded-full border border-border text-xs font-semibold text-muted-foreground transition-colors duration-150 outline-none hover:border-border-strong hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:size-11",
            open && "border-primary bg-primary text-primary-foreground hover:text-primary-foreground",
          )}
        >
          <span aria-hidden="true">?</span>
        </button>
      </IconTip>
      {placement === "anchored" ? (
        <FloatingPanel
          id={panelId}
          open={open}
          role="region"
          ariaLabel={title ?? label}
          triggerRef={trigger}
          panelRef={panel}
          align={align}
          className="w-[min(20rem,calc(100vw-1rem))]"
        >
          {panelBody}
        </FloatingPanel>
      ) : (
        <div
          id={panelId}
          role="region"
          aria-label={title ?? label}
          hidden={!open}
          className="mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md"
        >
          {panelBody}
        </div>
      )}
    </div>
  );
}
