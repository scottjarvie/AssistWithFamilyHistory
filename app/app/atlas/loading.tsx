/**
 * Visual Atlas Loading State
 *
 * Purpose: Paints the Atlas shell the instant `/app/atlas` is requested, while
 * the server reads the vault snapshot. It mirrors the real layout so nothing
 * jumps when the chart arrives: a one-line title row, the sideways lens strip,
 * the Focus chip, then a hairline chart stage with a quiet fan/pedigree sketch.
 *
 * Notes:
 * - Pure presentational skeleton; no data access.
 * - Surface and border tokens only, so it follows light and dark themes.
 * - The pulse is motion-safe; screen readers hear one polite status line.
 */

import { cn } from "@/lib/utils";

const ATLAS_LOADING_LABEL = "Loading Visual Atlas…";

function Bar({ className }: { className?: string }) {
  return <div className={cn("rounded-sm bg-surface-2", className)} />;
}

export default function AtlasLoading() {
  return (
    <>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {ATLAS_LOADING_LABEL}
      </p>
      <div data-atlas-skeleton="" aria-hidden="true" className="grid gap-3 px-4 pb-6 pt-3 motion-safe:animate-pulse sm:px-6 sm:pt-5 lg:px-8">
        {/* Row 1: title + quiet controls */}
        <div className="flex min-h-11 items-center justify-between gap-2 md:min-h-9">
          <Bar className="h-7 w-40" />
          <div className="flex items-center gap-1.5">
            <Bar className="h-7 w-20 rounded-full" />
            <Bar className="size-7 rounded-full" />
          </div>
        </div>

        {/* Row 2: lens strip */}
        <div className="flex gap-1 overflow-hidden rounded-lg bg-surface-2/60 p-0.5">
          {Array.from({ length: 6 }).map((_, index) => (
            <Bar key={index} className={cn("h-10 shrink-0 rounded-md md:h-8", index === 0 ? "w-28 bg-card" : "w-24")} />
          ))}
        </div>

        {/* Row 3: Focus chip */}
        <Bar className="h-11 w-64 max-w-full rounded-full md:h-9" />

        {/* Chart stage with a faint fan / pedigree sketch */}
        <div className="grid min-h-[min(420px,60vh)] place-items-center rounded-lg border border-border-subtle bg-card/40 p-4">
          <svg viewBox="0 0 320 200" className="h-auto w-full max-w-md text-border-subtle" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M40 180 A120 120 0 0 1 280 180" />
            <path d="M80 180 A80 80 0 0 1 240 180" />
            <path d="M120 180 A40 40 0 0 1 200 180" />
            <path d="M160 180 L160 60 M160 180 L75 95 M160 180 L245 95 M160 180 L45 140 M160 180 L275 140" strokeDasharray="4 4" />
            <rect x="135" y="170" width="50" height="20" rx="4" className="fill-surface-2" stroke="none" />
          </svg>
        </div>
      </div>
    </>
  );
}
