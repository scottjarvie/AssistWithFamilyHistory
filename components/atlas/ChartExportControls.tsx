"use client";

import { useId } from "react";
import { Download, EyeOff, Printer, ShieldCheck } from "lucide-react";
import { IconAction, IconTip } from "@/components/design";

export const CHART_PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  .atlas-print-chart, .atlas-print-chart * { visibility: visible !important; }
  .atlas-print-chart {
    display: block !important;
    position: absolute;
    inset: 0 auto auto 0;
    width: 100%;
    border: 0 !important;
    box-shadow: none !important;
    background: #fff !important;
    color: #1d212a !important;
    padding: 0 !important;
  }
  .atlas-print-chart h3,
  .atlas-print-chart span {
    color: #1d212a !important;
  }
  .atlas-print-chart p,
  .atlas-print-chart .atlas-print-muted {
    color: #5f665f !important;
  }
  .atlas-print-chart svg.atlas-print-chart-svg {
    width: 100% !important;
    height: auto !important;
    max-height: 92vh !important;
  }
}`;

/**
 * One tight icon-first strip: export privacy, SVG download and print. Living
 * people are hidden in exports by default; the privacy toggle keeps its full
 * state in its accessible name ("Living hidden in export") and a short visible
 * word, so nothing about what leaves the vault is hidden from anyone.
 */
export function ChartExportControls({
  chartLabel,
  redactLiving,
  livingCount,
  onToggleRedactLiving,
  onDownloadSvg,
  onPrint,
}: {
  chartLabel: string;
  redactLiving: boolean;
  livingCount: number;
  onToggleRedactLiving: () => void;
  onDownloadSvg: () => void;
  onPrint: () => void;
}) {
  const explainId = useId();
  const privacyLabel = redactLiving ? "Living hidden in export" : "Living shown in export";
  return (
    <div
      role="group"
      aria-label={`Export ${chartLabel}`}
      className="inline-flex items-center gap-1 rounded-lg border border-edge bg-card p-0.5 print:hidden"
    >
      <IconTip label={privacyLabel}>
        <button
          type="button"
          aria-pressed={redactLiving}
          aria-label={livingCount > 0 ? `${privacyLabel} (${livingCount} living)` : privacyLabel}
          aria-describedby={explainId}
          onClick={onToggleRedactLiving}
          className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 md:min-w-9 pointer-coarse:min-h-11 ${
            redactLiving
              ? "text-evidence hover:bg-evidence-surface"
              : "border border-dashed border-annotation/70 bg-annotation-surface text-annotation"
          }`}
        >
          {redactLiving ? (
            <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <EyeOff className="size-4 shrink-0" aria-hidden="true" />
          )}
          <span aria-hidden="true">{redactLiving ? "Hidden" : "Shown"}</span>
          {livingCount > 0 && <span aria-hidden="true" className="font-mono text-[11px] tabular-nums">{livingCount}</span>}
        </button>
      </IconTip>
      <span id={explainId} className="sr-only">
        {redactLiving
          ? "Living people are redacted as “Living” in SVG exports and printouts. Press to include living details for a private copy."
          : "SVG exports and printouts currently include living people. Press to redact them."}
      </span>
      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border-subtle" />
      <IconAction icon={<Download />} label="Download SVG" shortLabel="SVG" onClick={onDownloadSvg} className="border border-edge bg-card" />
      <IconAction icon={<Printer />} label="Print" onClick={onPrint} className="border border-edge bg-card" />
    </div>
  );
}
