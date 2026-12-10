import { ChevronRight } from "lucide-react";
import {
  summarizeCaptureCompleteness,
  type CaptureCoverage,
  type SourceOriginalAvailability,
} from "@/lib/vault/captureCompleteness";

/**
 * One quiet line at rest ("Capture partial · 12 of 15 sources"), with the
 * chevron right beside the summary. Opening it shows every segment and note.
 */
export function CaptureCompletenessBanner({
  importedSources,
  importedMemories,
  coverage,
  sourceAvailabilities,
}: {
  importedSources: number;
  importedMemories: number;
  coverage?: CaptureCoverage;
  sourceAvailabilities?: readonly (SourceOriginalAvailability | undefined)[];
}) {
  const summary = summarizeCaptureCompleteness({
    importedSources,
    importedMemories,
    coverage,
    sourceAvailabilities,
  });

  if (summary.status === "untracked") return null;

  const isComplete = summary.status === "complete";
  const [lead, ...rest] = summary.segments;
  const hasDetail = rest.length > 0 || Boolean(summary.note);
  return (
    <section aria-label="Capture completeness" className="px-4 pt-3 sm:px-8 sm:pt-4">
      <details className="group border-b border-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className={isComplete ? "font-semibold text-evidence" : "font-semibold text-annotation"}>
              {isComplete ? "Capture complete" : "Capture partial"}
            </span>
            {lead ? <span className="figure text-muted-foreground"> · {lead}</span> : null}
            {hasDetail ? <span className="sr-only">. Show capture details</span> : null}
          </span>
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
          />
        </summary>
        <div className="pb-3">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground">
            {summary.segments.map((segment) => (
              <li key={segment} className="figure">{segment}</li>
            ))}
          </ul>
          {summary.note ? (
            <p className="mt-2 max-w-prose text-xs leading-5 text-muted-foreground">{summary.note}</p>
          ) : null}
        </div>
      </details>
    </section>
  );
}
