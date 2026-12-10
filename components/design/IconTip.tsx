import type { ReactNode } from "react";

/**
 * A hover and keyboard-focus tooltip for compact icon controls. The control
 * itself must carry the full accessible name; the tip only repeats it for
 * sighted pointer and keyboard users, so it stays hidden from assistive tech.
 */
export function IconTip({ tip, children, align = "center", className = "" }: { tip: string; children: ReactNode; align?: "start" | "center" | "end"; className?: string }) {
  const position = align === "start" ? "left-0" : align === "end" ? "right-0" : "left-1/2 -translate-x-1/2";
  return (
    <span className={`group/tip relative inline-flex ${className}`}>
      {children}
      <span aria-hidden="true" className={`pointer-events-none absolute bottom-full z-30 mb-1.5 hidden w-max max-w-56 rounded-md bg-foreground px-2 py-1 text-left text-xs leading-4 text-background shadow-md pointer-fine:group-hover/tip:block group-has-[:focus-visible]/tip:block ${position}`}>{tip}</span>
    </span>
  );
}
