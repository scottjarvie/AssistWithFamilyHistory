/**
 * App Loading State
 *
 * Purpose: Route-level loading skeleton shown while any /app route's
 * server component is streaming. Mirrors the de-boxed archival workspace
 * rhythm: a headline, a short lede, a hairline rule, then open rows of
 * content instead of a grid of boxed cards.
 *
 * Notes:
 * - Pure presentational skeleton; no data access.
 * - Uses a motion-safe pulse on surface/border tokens only, so it follows the
 *   archival palette in light and dark themes.
 */

import { WORKSPACE_LOADING_LABEL } from "@/components/vault/WorkspaceStateCard";
import { cn } from "@/lib/utils";

function Bar({ className }: { className?: string }) {
  return <div className={cn("rounded-sm bg-surface-2", className)} />;
}

export default function AppLoading() {
  return (
    <>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {WORKSPACE_LOADING_LABEL}
      </p>
      <div className="motion-safe:animate-pulse px-4 py-6 sm:p-8" aria-hidden="true">
        {/* Headline + lede */}
        <div className="max-w-3xl space-y-3">
          <Bar className="h-3 w-24" />
          <Bar className="h-8 w-64 max-w-full" />
          <Bar className="h-4 w-[28rem] max-w-full" />
        </div>

        {/* Hairline rule */}
        <div className="mt-6 border-t border-border-subtle" />

        {/* Open summary rhythm: label + figure, no boxes */}
        <div className="mt-6 grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="space-y-2">
              <Bar className="h-3 w-20" />
              <Bar className="h-6 w-12" />
            </div>
          ))}
        </div>

        {/* List rows separated by hairlines (list-heavy routes) */}
        <div className="mt-8 border-t border-border-subtle">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="flex items-center gap-4 border-b border-border-subtle py-4"
            >
              <Bar className="h-9 w-9 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Bar className={index % 2 === 0 ? "h-4 w-2/3" : "h-4 w-1/2"} />
                <Bar className="h-3 w-1/3" />
              </div>
              <Bar className="hidden h-3 w-16 sm:block" />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
