"use client";

import { useId } from "react";
import { Hourglass, X } from "lucide-react";
import type { YearLensBounds } from "@/lib/atlas/yearLens";

const CONTROL =
  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md border border-edge bg-card px-2 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 md:min-w-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11";

/**
 * Quiet archival bottom bar for the shared Year Lens. Off by default: a single
 * compact pill with no extra height. When on: the year in display figures, a
 * range scrubber, ±10 year steps, Clear, and a one-line live summary.
 */
export function YearLensBar({
  bounds,
  year,
  summary,
  onChange,
}: {
  bounds: YearLensBounds | null;
  year: number | null;
  summary: string | null;
  onChange: (year: number | null) => void;
}) {
  const summaryId = useId();
  if (!bounds) return null;
  if (year === null) {
    return (
      <div data-year-lens="off" className="flex min-w-0 print:hidden">
        <button
          type="button"
          aria-pressed={false}
          onClick={() => onChange(bounds.defaultYear)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-edge bg-card px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:min-h-8 pointer-coarse:min-h-11"
        >
          <Hourglass className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Year Lens</span>
        </button>
      </div>
    );
  }
  const step = (delta: number) => onChange(Math.min(bounds.maxYear, Math.max(bounds.minYear, year + delta)));
  return (
    <div
      role="group"
      aria-label="Year Lens"
      data-year-lens="on"
      className="grid w-full min-w-0 max-w-2xl gap-1 rounded-lg border border-edge bg-card px-2 py-1.5 print:hidden"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="w-[3.25rem] shrink-0 text-center font-display text-xl font-semibold leading-none tabular-nums text-foreground" aria-hidden="true">
          {year}
        </span>
        <button type="button" aria-label="Back 10 years" disabled={year <= bounds.minYear} onClick={() => step(-10)} className={CONTROL}>
          <span aria-hidden="true" className="font-mono tabular-nums">−10</span>
        </button>
        <input
          type="range"
          min={bounds.minYear}
          max={bounds.maxYear}
          step={1}
          value={year}
          aria-label="Year Lens"
          aria-valuetext={summary ?? String(year)}
          aria-describedby={summaryId}
          onChange={(event) => {
            const next = Number(event.currentTarget.value);
            if (Number.isInteger(next)) onChange(next);
          }}
          className="h-11 min-w-0 flex-1 cursor-pointer accent-primary md:h-9 pointer-coarse:h-11"
        />
        <button type="button" aria-label="Forward 10 years" disabled={year >= bounds.maxYear} onClick={() => step(10)} className={CONTROL}>
          <span aria-hidden="true" className="font-mono tabular-nums">+10</span>
        </button>
        <button type="button" aria-label="Clear Year Lens" onClick={() => onChange(null)} className={CONTROL}>
          <X className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Clear</span>
        </button>
      </div>
      <p id={summaryId} aria-live="polite" className="min-w-0 truncate px-1 font-mono text-[11px] tabular-nums text-muted-foreground">
        {summary}
      </p>
    </div>
  );
}
