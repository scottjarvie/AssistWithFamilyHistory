import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ChartStageProps = {
  /** Accessible name of the stage, e.g. "Fan chart for Mary Ann Smith". */
  label: string;
  /** The chart itself. It fills the stage and stays interactive under the floating slots. */
  children: ReactNode;
  /** Floating top-left slot, usually the Focus chip (who the chart centres on). */
  focus?: ReactNode;
  /** Floating top-right slot for compact controls (zoom, lens, export, help). */
  controls?: ReactNode;
  /** Optional floating bottom bar, e.g. the Year Lens. */
  bottomBar?: ReactNode;
  /** `hairline` draws a quiet 1px frame; `none` lets the chart sit on the page. */
  frame?: "hairline" | "none";
  className?: string;
};

const FLOAT = "pointer-events-auto max-w-full rounded-lg border border-border-subtle bg-card/90 shadow-sm backdrop-blur-sm supports-[backdrop-filter]:bg-card/80";

/** Calm, frameless (or hairline) stage for Visual Atlas charts with floating slots. */
export function ChartStage({ label, children, focus, controls, bottomBar, frame = "hairline", className }: ChartStageProps) {
  return (
    <section
      aria-label={label}
      className={cn(
        "relative isolate min-w-0 rounded-lg",
        frame === "hairline" ? "border border-border-subtle bg-card/40" : "bg-transparent",
        className,
      )}
    >
      <div className="min-w-0 overflow-hidden rounded-lg">{children}</div>
      {focus || controls ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 p-2 sm:p-3">
          {focus ? <div data-chart-slot="focus" className={cn(FLOAT, "min-w-0 px-2.5 py-1.5")}>{focus}</div> : <span />}
          {controls ? <div data-chart-slot="controls" className={cn(FLOAT, "flex shrink-0 items-center gap-0.5 p-0.5")}>{controls}</div> : null}
        </div>
      ) : null}
      {bottomBar ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-2 sm:p-3">
          <div data-chart-slot="bottom" className={cn(FLOAT, "w-full max-w-2xl px-3 py-2")}>{bottomBar}</div>
        </div>
      ) : null}
    </section>
  );
}
