import { Badge } from "@/components/ui/badge";
import {
  summarizeCaptureCompleteness,
  type CaptureCoverage,
  type SourceOriginalAvailability,
} from "@/lib/vault/captureCompleteness";

export function CaptureCompletenessBanner({
  importedSources,
  importedMemories,
  totalVaultSources,
  totalVaultMemories,
  coverage,
  sourceAvailabilities,
}: {
  importedSources: number;
  importedMemories: number;
  totalVaultSources?: number;
  totalVaultMemories?: number;
  coverage?: CaptureCoverage;
  sourceAvailabilities?: readonly (SourceOriginalAvailability | undefined)[];
}) {
  const summary = summarizeCaptureCompleteness({
    importedSources,
    importedMemories,
    totalVaultSources,
    totalVaultMemories,
    coverage,
    sourceAvailabilities,
  });

  if (summary.status === "untracked") return null;

  const isComplete = summary.status === "complete";
  return (
    <section
      aria-label="Capture completeness"
      className="px-4 pt-4 sm:px-8 sm:pt-6"
    >
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-3 text-sm">
        <Badge
          variant="outline"
          className={
            isComplete
              ? "border-evidence/30 bg-evidence-surface text-evidence"
              : "border-annotation/40 bg-annotation-surface text-annotation"
          }
        >
          {isComplete ? "Capture complete" : "Capture partial"}
        </Badge>
        {summary.segments.map((segment) => (
          <span
            key={segment}
            className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-foreground"
          >
            {segment}
          </span>
        ))}
        {summary.note ? (
          <p className="w-full pt-1 text-xs leading-5 text-muted-foreground">
            {summary.note}
          </p>
        ) : null}
      </div>
    </section>
  );
}
