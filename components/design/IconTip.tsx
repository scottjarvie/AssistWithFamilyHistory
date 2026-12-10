import type { ReactNode } from "react";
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
 * Hover and keyboard-focus tooltip for compact icon controls. Pure CSS, so it
 * works in server components. The tip is `aria-hidden`: the child control must
 * carry the real accessible name (aria-label or visible text).
 */
export function IconTip({ label, children, side = "top", hideFromMd = false, className }: IconTipProps) {
  return (
    <span className={cn("group/icontip relative inline-flex", className)}>
      {children}
      <span
        aria-hidden="true"
        data-icon-tip=""
        className={cn(
          "pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs font-medium leading-none text-background opacity-0 shadow-sm transition-opacity duration-150 motion-reduce:transition-none",
          "group-hover/icontip:opacity-100 group-has-[:focus-visible]/icontip:opacity-100",
          side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
          hideFromMd && "md:hidden",
        )}
      >
        {label}
      </span>
    </span>
  );
}
