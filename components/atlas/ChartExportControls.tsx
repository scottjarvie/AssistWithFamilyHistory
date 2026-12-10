"use client";

import { Download, EyeOff, Printer, ShieldCheck } from "lucide-react";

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
  return (
    <div className="flex flex-wrap items-center gap-1.5 print:hidden">
      <button
        type="button"
        aria-pressed={redactLiving}
        onClick={onToggleRedactLiving}
        title={
          redactLiving
            ? "Living people are redacted as “Living” in SVG exports and printouts. Click to include living details for a private copy."
            : "SVG exports and printouts currently include living people. Click to redact living people."
        }
        className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
          redactLiving
            ? "border-evidence/50 bg-evidence-surface text-evidence"
            : "border-annotation/60 bg-annotation-surface text-annotation"
        }`}
      >
        {redactLiving ? (
          <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <EyeOff className="size-4 shrink-0" aria-hidden="true" />
        )}
        <span>{redactLiving ? "Living hidden in export" : "Living shown in export"}</span>
        {livingCount > 0 && <span className="font-mono text-[11px]">{livingCount}</span>}
      </button>
      <button
        type="button"
        onClick={onDownloadSvg}
        title={`Download ${chartLabel} as a standalone SVG file`}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Download className="size-4 shrink-0" aria-hidden="true" />
        <span>Download SVG</span>
      </button>
      <button
        type="button"
        onClick={onPrint}
        title={`Print ${chartLabel}`}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Printer className="size-4 shrink-0" aria-hidden="true" />
        <span>Print</span>
      </button>
    </div>
  );
}
