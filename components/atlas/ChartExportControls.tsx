"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Download, EyeOff, Frame, Printer, ShieldCheck } from "lucide-react";
import { IconAction, IconTip } from "@/components/design";
import { escapeXml, isPrivacyGatedPerson } from "@/lib/atlas/chartExport";
import { personName } from "@/lib/atlas/graph";
import type { AtlasPerson } from "@/lib/atlas/types";
import { LINEAGE_BRANCHES } from "./palette";

/** Quiet provenance line on every heirloom poster and framed printout. */
export const HEIRLOOM_PROVENANCE = "Assist With Family History · Private family archive";

const POSTER = {
  parchment: "#f7f3e8",
  ink: "#1d212a",
  muted: "#5f665f",
  pencil: "#74766f",
  inkLine: "#1c2633",
  hairline: "#8a8273",
} as const;

export type HeirloomKeyEntry = { label: string; color: string; kind: "line" | "dashed" | "swatch" };

/**
 * Poster title. Never names a privacy-gated (living or unknown-status) focus
 * person while living people are hidden: the generic fallback is used instead.
 */
export function heirloomTitle(focusPerson: AtlasPerson | null | undefined, redactLiving: boolean, fallback: string): string {
  if (!focusPerson || (redactLiving && isPrivacyGatedPerson(focusPerson))) return fallback;
  const name = personName(focusPerson).trim();
  return name ? `Ancestry of ${name}` : fallback;
}

/**
 * "4 generations · 1802–1931 · Pedigree". The year span only reads people who
 * may appear in the export, so hidden living people never widen it.
 */
export function heirloomSubtitle({
  generations,
  chartLabel,
  people,
  redactLiving,
  includeProposed = false,
}: {
  generations: number;
  chartLabel: string;
  people: readonly (AtlasPerson | null | undefined)[];
  redactLiving: boolean;
  includeProposed?: boolean;
}): string {
  let min: number | null = null;
  let max: number | null = null;
  let hidden = 0;
  const seen = new Set<string>();
  for (const person of people) {
    if (!person || seen.has(person.id)) continue;
    seen.add(person.id);
    if (redactLiving && isPrivacyGatedPerson(person)) {
      hidden += 1;
      continue;
    }
    for (const year of [person.birthYear, person.deathYear]) {
      if (year === null) continue;
      min = min === null ? year : Math.min(min, year);
      max = max === null ? year : Math.max(max, year);
    }
  }
  return [
    `${generations} ${generations === 1 ? "generation" : "generations"}`,
    min !== null && max !== null ? (min === max ? String(min) : `${min}–${max}`) : null,
    chartLabel,
    includeProposed ? "includes proposed links" : null,
    hidden > 0 ? "living people shown as “Living”" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Compact Ink & Pencil key, plus the four grandparental lines when the chart is tinted by lineage. */
export function heirloomKeyEntries({ lineage = false, livingRedacted = false }: { lineage?: boolean; livingRedacted?: boolean } = {}): HeirloomKeyEntry[] {
  const entries: HeirloomKeyEntry[] = [
    { label: "Ink: sourced", color: POSTER.inkLine, kind: "line" },
    { label: "Pencil: unsourced or proposed", color: POSTER.pencil, kind: "dashed" },
  ];
  if (lineage) for (const line of LINEAGE_BRANCHES) entries.push({ label: line.label, color: line.hex, kind: "swatch" });
  if (livingRedacted) entries.push({ label: "Living (private)", color: "#e7ddc7", kind: "swatch" });
  return entries;
}

export function heirloomFilename(kind: "pedigree" | "fan", focusPerson: AtlasPerson | null | undefined, redactLiving: boolean): string {
  const suffix = kind === "pedigree" ? "pedigree-poster.svg" : "fan-chart-poster.svg";
  if (!focusPerson || (redactLiving && isPrivacyGatedPerson(focusPerson))) return `heirloom-${suffix}`;
  const slug = personName(focusPerson).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return slug ? `${slug}-${suffix}` : `heirloom-${suffix}`;
}

function readSize(openTag: string, attr: "width" | "height"): number | null {
  const match = openTag.match(new RegExp(`\\s${attr}="([0-9.]+)"`));
  const value = match ? Number(match[1]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Frame-ready archival poster: the chart SVG (already privacy-redacted by its
 * own builder) centred on parchment with generous margins, a fine double
 * hairline frame, a serif family title, a subtitle, a compact key and a quiet
 * provenance footer. Pure and deterministic.
 */
export function buildHeirloomPosterSvg(
  chartSvg: string,
  options: { title: string; subtitle?: string; keyEntries?: readonly HeirloomKeyEntry[]; provenance?: string },
): string {
  const start = chartSvg.indexOf("<svg");
  const openEnd = start >= 0 ? chartSvg.indexOf(">", start) : -1;
  const closeAt = chartSvg.lastIndexOf("</svg>");
  if (start < 0 || openEnd < 0 || closeAt < openEnd) throw new Error("Heirloom poster needs an SVG chart");
  const openTag = chartSvg.slice(start, openEnd + 1);
  const inner = chartSvg.slice(openEnd + 1, closeAt);
  const chartWidth = readSize(openTag, "width") ?? 800;
  const chartHeight = readSize(openTag, "height") ?? 600;
  const viewBox = openTag.match(/\sviewBox="([^"]+)"/)?.[1] ?? `0 0 ${chartWidth} ${chartHeight}`;

  const margin = Math.round(Math.max(72, Math.min(160, Math.max(chartWidth, chartHeight) * 0.09)));
  const width = Math.round(Math.max(chartWidth + margin * 2, 720));
  const keyEntries = options.keyEntries ?? [];
  const keyGap = 22;
  const keyRows: { entry: HeirloomKeyEntry; x: number }[][] = [];
  let row: { entry: HeirloomKeyEntry; x: number }[] = [];
  let rowWidth = 0;
  const keyMax = width - margin * 2;
  for (const entry of keyEntries) {
    const w = 26 + entry.label.length * 6.4;
    if (row.length && rowWidth + keyGap + w > keyMax) {
      keyRows.push(row);
      row = [];
      rowWidth = 0;
    }
    row.push({ entry, x: rowWidth + (row.length ? keyGap : 0) });
    rowWidth += (row.length > 1 ? keyGap : 0) + w;
  }
  if (row.length) keyRows.push(row);

  const titleY = margin + 30;
  const subtitleY = titleY + 30;
  const ruleY = subtitleY + 18;
  const chartY = ruleY + 26;
  const chartX = Math.round((width - chartWidth) / 2);
  const keyTop = chartY + chartHeight + 30;
  const keyHeight = keyRows.length * 22;
  const footerY = keyTop + keyHeight + (keyRows.length ? 26 : 0) + 18;
  const height = Math.round(footerY + margin * 0.7);
  const cx = width / 2;

  const keyMarkup = keyRows
    .map((cells, rowIndex) => {
      const total = cells.reduce((sum, cell) => Math.max(sum, cell.x + 26 + cell.entry.label.length * 6.4), 0);
      const left = cx - total / 2;
      const y = keyTop + rowIndex * 22;
      return cells
        .map(({ entry, x }) => {
          const at = left + x;
          const mark =
            entry.kind === "swatch"
              ? `<rect x="${at.toFixed(1)}" y="${y - 9}" width="18" height="11" rx="2" fill="${entry.color}" fill-opacity="0.55" stroke="${POSTER.hairline}" stroke-width="0.6"/>`
              : `<line x1="${at.toFixed(1)}" y1="${y - 3.5}" x2="${(at + 18).toFixed(1)}" y2="${y - 3.5}" stroke="${entry.color}" stroke-width="2"${entry.kind === "dashed" ? ' stroke-dasharray="4 3"' : ""}/>`;
          return `${mark}<text x="${(at + 26).toFixed(1)}" y="${y}" font-family="'Source Sans 3', 'Helvetica Neue', Arial, sans-serif" font-size="11.5" fill="${POSTER.ink}">${escapeXml(entry.label)}</text>`;
        })
        .join("");
    })
    .join("\n  ");

  const serif = "Newsreader, 'Iowan Old Style', Georgia, 'Times New Roman', serif";
  const sans = "'Source Sans 3', 'Helvetica Neue', Arial, sans-serif";
  const provenance = options.provenance ?? HEIRLOOM_PROVENANCE;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" data-heirloom-poster="">
  <title>${escapeXml(options.title)}</title>
  <rect x="0" y="0" width="${width}" height="${height}" fill="${POSTER.parchment}"/>
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" fill="none" stroke="${POSTER.ink}" stroke-width="1.1"/>
  <rect x="30" y="30" width="${width - 60}" height="${height - 60}" fill="none" stroke="${POSTER.hairline}" stroke-width="0.5"/>
  <text x="${cx}" y="${titleY}" text-anchor="middle" font-family="${serif}" font-size="32" font-weight="600" fill="${POSTER.ink}">${escapeXml(options.title)}</text>
  ${options.subtitle ? `<text x="${cx}" y="${subtitleY}" text-anchor="middle" font-family="${sans}" font-size="13" letter-spacing="0.4" fill="${POSTER.muted}">${escapeXml(options.subtitle)}</text>` : ""}
  <line x1="${cx - 60}" y1="${ruleY}" x2="${cx + 60}" y2="${ruleY}" stroke="${POSTER.hairline}" stroke-width="0.6"/>
  <svg x="${chartX}" y="${chartY}" width="${chartWidth}" height="${chartHeight}" viewBox="${escapeXml(viewBox)}">${inner}</svg>
  ${keyMarkup}
  <text x="${cx}" y="${footerY}" text-anchor="middle" font-family="${serif}" font-style="italic" font-size="11.5" fill="${POSTER.muted}">${escapeXml(provenance)}</text>
</svg>`;
}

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
  heirloom,
}: {
  chartLabel: string;
  redactLiving: boolean;
  livingCount: number;
  onToggleRedactLiving: () => void;
  onDownloadSvg: () => void;
  onPrint: () => void;
  /** Heirloom poster actions, tucked into one Export popover so the strip stays compact. */
  heirloom?: { onDownload: () => void; onPrint: () => void };
}) {
  const explainId = useId();
  const posterPanelId = useId();
  const [posterOpen, setPosterOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const posterTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!posterOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        const activeWasInside = Boolean(document.activeElement && wrapperRef.current.contains(document.activeElement));
        const clickedFocusable = Boolean(
          (event.target as Element | null)?.closest?.(
            "a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex='-1'])",
          ),
        );
        setPosterOpen(false);
        if (activeWasInside && !clickedFocusable) {
          const restore = () => {
            if (posterTriggerRef.current?.isConnected && (!document.activeElement || document.activeElement === document.body)) {
              posterTriggerRef.current.focus();
            }
          };
          window.addEventListener("pointerup", restore, { once: true, capture: true });
          requestAnimationFrame(restore);
        }
      }
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setPosterOpen(false);
        posterTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [posterOpen]);

  const runPoster = (action: () => void) => {
    setPosterOpen(false);
    action();
    posterTriggerRef.current?.focus();
  };
  const privacyLabel = redactLiving ? "Living hidden in export" : "Living shown in export";
  return (
    <div
      ref={wrapperRef}
      role="group"
      aria-label={`Export ${chartLabel}`}
      className="relative inline-flex max-w-full items-center gap-1 rounded-lg border border-edge bg-card p-0.5 print:hidden"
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
      {heirloom ? (
        <>
          <IconTip label="Export and heirloom poster" hideFromMd>
            <button
              ref={posterTriggerRef}
              type="button"
              aria-label="Export and heirloom poster"
              aria-expanded={posterOpen}
              aria-controls={posterPanelId}
              onClick={() => setPosterOpen((open) => !open)}
              className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md border border-edge px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 md:min-w-9 pointer-coarse:min-h-11 ${
                posterOpen ? "bg-secondary text-foreground" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <Download className="size-4 shrink-0" aria-hidden="true" />
              <span className="sr-only md:not-sr-only md:whitespace-nowrap">Export</span>
              <ChevronDown className={`size-3.5 shrink-0 transition-transform ${posterOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
          </IconTip>
          <div
            id={posterPanelId}
            role="group"
            aria-label="Export and heirloom poster"
            hidden={!posterOpen}
            data-heirloom-menu=""
            className="absolute right-0 top-full z-30 mt-1 grid w-72 max-w-[calc(100vw-2rem)] gap-1.5 rounded-lg border border-edge bg-card p-2 text-left shadow-lg"
          >
            <button
              type="button"
              aria-label="Download SVG"
              onClick={() => runPoster(onDownloadSvg)}
              className="inline-flex min-h-11 w-full items-center gap-2 rounded-md border border-edge bg-card px-3 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
            >
              <Download className="size-4 shrink-0" aria-hidden="true" />
              <span>Download SVG</span>
            </button>
            <button
              type="button"
              aria-label="Print"
              onClick={() => runPoster(onPrint)}
              className="inline-flex min-h-11 w-full items-center gap-2 rounded-md border border-edge bg-card px-3 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
            >
              <Printer className="size-4 shrink-0" aria-hidden="true" />
              <span>Print</span>
            </button>
            <div className="mt-1 border-t border-border-subtle pt-2">
              <p className="px-1 font-display text-base font-semibold text-foreground">Heirloom poster</p>
              <p className="px-1 text-xs text-muted-foreground">
                Parchment margins, a double frame, title, key and provenance line.{" "}
                {redactLiving ? "Living people stay hidden as “Living”." : "Living people are included: keep this copy private."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => runPoster(heirloom.onDownload)}
              className="inline-flex min-h-11 w-full items-center gap-2 rounded-md border border-edge bg-card px-3 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
            >
              <Frame className="size-4 shrink-0" aria-hidden="true" />
              <span>Download Heirloom SVG</span>
            </button>
            <button
              type="button"
              onClick={() => runPoster(heirloom.onPrint)}
              className="inline-flex min-h-11 w-full items-center gap-2 rounded-md border border-edge bg-card px-3 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
            >
              <Printer className="size-4 shrink-0" aria-hidden="true" />
              <span>Print Heirloom Poster</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <IconAction icon={<Download />} label="Download SVG" shortLabel="SVG" onClick={onDownloadSvg} className="border border-edge bg-card" />
          <IconAction icon={<Printer />} label="Print" onClick={onPrint} className="border border-edge bg-card" />
        </>
      )}
    </div>
  );
}
