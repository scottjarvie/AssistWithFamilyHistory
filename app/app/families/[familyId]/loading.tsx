/**
 * Family Group Sheet Loading State
 *
 * Purpose: Calm route-level loading skeleton while `/app/families/[familyId]`
 * reads the authorized vault snapshot. Mirrors the printable sheet layout
 * using archival surface and border tokens only.
 */

import { cn } from "@/lib/utils";

const FAMILY_SHEET_LOADING_LABEL = "Loading Family Group Sheet…";

function Bar({ className }: { className?: string }) {
  return <div className={cn("rounded-sm bg-surface-2", className)} />;
}

export default function FamilySheetLoading() {
  return (
    <>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {FAMILY_SHEET_LOADING_LABEL}
      </p>
      <div
        data-family-sheet-skeleton=""
        aria-hidden="true"
        className="mx-auto max-w-4xl px-4 pb-10 pt-4 motion-safe:animate-pulse sm:px-6 sm:pt-6"
      >
        {/* Top action bar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <Bar className="h-9 w-32 rounded-md" />
            <Bar className="h-4 w-28" />
          </div>
          <div className="flex items-center gap-2">
            <Bar className="h-9 w-40 rounded-md" />
            <Bar className="h-9 w-28 rounded-md" />
          </div>
        </div>

        {/* Archival sheet container */}
        <div className="rounded-lg border border-border-subtle bg-card p-5 sm:p-8">
          {/* Header */}
          <div className="space-y-2.5 border-b border-border pb-4">
            <Bar className="h-3 w-28" />
            <Bar className="h-8 w-64 max-w-full" />
            <Bar className="h-3 w-48 max-w-full" />
          </div>

          {/* Parents row */}
          <div className="mt-6 space-y-3">
            <Bar className="h-5 w-24" />
            <div className="grid gap-3 sm:grid-cols-2">
              {Array.from({ length: 2 }).map((_, index) => (
                <div key={index} className="space-y-2 rounded-md border border-border-subtle p-3.5">
                  <Bar className="h-3 w-16" />
                  <Bar className="h-6 w-40" />
                  <Bar className="h-3.5 w-3/4" />
                  <Bar className="h-3.5 w-2/3" />
                </div>
              ))}
            </div>
          </div>

          {/* Principal & children table lines */}
          <div className="mt-6 space-y-3">
            <Bar className="h-5 w-36" />
            <div className="space-y-2 rounded-md border border-border-subtle p-4">
              <Bar className="h-4 w-44" />
              <div className="mt-3 border-t border-border-subtle">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between gap-4 border-b border-border-subtle py-3 last:border-b-0"
                  >
                    <Bar className="h-4 w-1/3" />
                    <Bar className="h-3.5 w-16" />
                    <Bar className="hidden h-3.5 w-1/4 sm:block" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Family citations hairline */}
          <div className="mt-6 space-y-2.5 border-t border-border-subtle pt-4">
            <Bar className="h-5 w-48" />
            <Bar className="h-3.5 w-3/4" />
            <Bar className="h-3.5 w-2/3" />
          </div>
        </div>
      </div>
    </>
  );
}
