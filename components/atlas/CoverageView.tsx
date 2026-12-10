"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, Clock, Crosshair, FileSearch, Grid3X3, Minus, ShieldCheck, Sparkles } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import {
  buildCoverageMatrix,
  buildGenerationalOverlap,
  COVERAGE_FACETS,
  COVERAGE_STATUS_LABELS,
  type CoverageCell,
  type CoverageCellStatus,
  type CoverageFacetId,
  type CoverageRow,
} from "@/lib/atlas/coverage";
import { privacySafeLifespan, type OriginLineageFilter } from "@/lib/atlas/origins";
import { personHref, Segmented, type AtlasViewProps } from "./AtlasParts";

type RowFilter = "all" | "needs_work" | "conflicts";
type OverlapFilter = "all" | "overlapped";

const GENERATION_OPTIONS = [
  { value: 3, label: "Gen 1–3" },
  { value: 4, label: "Gen 1–4" },
  { value: 5, label: "Gen 1–5" },
  { value: 6, label: "Gen 1–6" },
] as const;

const LINEAGE_OPTIONS: readonly { value: OriginLineageFilter; label: string }[] = [
  { value: "all", label: "All lines" },
  { value: "paternal", label: "Paternal" },
  { value: "maternal", label: "Maternal" },
];

const ROW_FILTER_OPTIONS: readonly { value: RowFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "needs_work", label: "Needs work" },
  { value: "conflicts", label: "Conflicts" },
];

const CELL_STYLES: Record<CoverageCellStatus, string> = {
  verified: "border-evidence/50 bg-evidence-surface text-evidence hover:ring-1 hover:ring-evidence",
  recorded: "border-accent/55 bg-annotation-surface text-annotation hover:ring-1 hover:ring-accent",
  missing: "border-border bg-muted/70 text-muted-foreground hover:bg-muted",
  conflict: "border-destructive/60 bg-destructive/15 text-destructive hover:ring-1 hover:ring-destructive",
  exempt: "border-dashed border-border/70 bg-card/50 text-muted-foreground/70",
};

const STATUS_BADGE_STYLES: Record<CoverageCellStatus, string> = {
  verified: "border-evidence/50 bg-evidence-surface text-evidence",
  recorded: "border-accent/55 bg-annotation-surface text-annotation",
  missing: "border-border bg-muted text-muted-foreground",
  conflict: "border-destructive/60 bg-destructive/15 text-destructive",
  exempt: "border-dashed border-border bg-card text-muted-foreground",
};

function CellGlyph({ status }: { status: CoverageCellStatus }) {
  switch (status) {
    case "verified":
      return <Check className="size-3.5" aria-hidden="true" />;
    case "recorded":
      return <span className="size-2 rounded-full bg-current" aria-hidden="true" />;
    case "conflict":
      return <AlertTriangle className="size-3.5" aria-hidden="true" />;
    case "missing":
      return <Minus className="size-3.5" aria-hidden="true" />;
    case "exempt":
      return <span className="font-mono text-[10px]" aria-hidden="true">·</span>;
  }
}

function lineageShort(lineages: CoverageRow["lineages"]): string | null {
  const hasP = lineages.includes("paternal");
  const hasM = lineages.includes("maternal");
  if (hasP && hasM) return "P+M";
  if (hasP) return "P";
  if (hasM) return "M";
  return null;
}

export function CoverageView({
  snapshot,
  focusId,
  selectedId,
  includeProposed = false,
  selectionEpoch = 0,
  onSelect,
  onFocus,
}: AtlasViewProps) {
  const [maxGenerations, setMaxGenerations] = useState<number>(4);
  const [lineage, setLineage] = useState<OriginLineageFilter>("all");
  const [rowFilter, setRowFilter] = useState<RowFilter>("all");
  const [localResetEpoch, setLocalResetEpoch] = useState<number>(0);
  const filterKey = `${focusId}|${includeProposed ? "1" : "0"}|${selectionEpoch}|${localResetEpoch}`;
  const [activeCellState, setActiveCellState] = useState<{ key: string; personId: string; facet: CoverageFacetId } | null>(null);
  const activeCell = activeCellState && activeCellState.key === filterKey ? activeCellState : null;
  const setActiveCell = (next: { personId: string; facet: CoverageFacetId } | null) =>
    setActiveCellState(next ? { key: filterKey, ...next } : null);
  const [overlapAnchorState, setOverlapAnchorState] = useState<{ key: string; anchorId: string } | null>(null);
  const overlapAnchorId = overlapAnchorState && overlapAnchorState.key === filterKey ? overlapAnchorState.anchorId : null;
  const setOverlapAnchorId = (anchorId: string | null) =>
    setOverlapAnchorState(anchorId ? { key: filterKey, anchorId } : null);
  const [overlapFilter, setOverlapFilter] = useState<OverlapFilter>("all");

  const handleGenerationsChange = (next: number) => {
    setMaxGenerations(next);
    setLocalResetEpoch((v) => v + 1);
  };

  const handleLineageChange = (next: OriginLineageFilter) => {
    setLineage(next);
    setLocalResetEpoch((v) => v + 1);
  };

  const matrix = useMemo(
    () => buildCoverageMatrix(snapshot, focusId, { maxGenerations, lineage, includeProposed }),
    [snapshot, focusId, maxGenerations, lineage, includeProposed],
  );

  // If the user explicitly clicked "Compare from here" or picked an anchor, keep it while valid; otherwise follow focus/selected deceased ancestor.
  const effectiveAnchorId = overlapAnchorId ?? focusId;

  const overlap = useMemo(
    () =>
      buildGenerationalOverlap(snapshot, focusId, {
        anchorPersonId: effectiveAnchorId,
        maxGenerations,
        lineage,
        includeProposed,
      }),
    [snapshot, focusId, effectiveAnchorId, maxGenerations, lineage, includeProposed],
  );

  const visibleGroups = useMemo(() => {
    if (rowFilter === "all") return matrix.groups;
    return matrix.groups
      .map((group) => ({
        ...group,
        rows: group.rows.filter((row) =>
          rowFilter === "conflicts"
            ? row.conflictCount > 0
            : row.missingCount > 0 || row.conflictCount > 0 || row.recordedCount > 0,
        ),
      }))
      .filter((group) => group.rows.length > 0);
  }, [matrix.groups, rowFilter]);

  const inspectedSelection = useMemo((): { row: CoverageRow; cell: CoverageCell } | null => {
    if (!activeCell) return null;
    const row = matrix.rows.find((r) => r.person.id === activeCell.personId);
    if (!row) return null;
    return { row, cell: row.cells[activeCell.facet] };
  }, [matrix.rows, activeCell]);

  const visibleOverlapRows = useMemo(
    () =>
      overlapFilter === "overlapped"
        ? overlap.rows.filter((row) => row.isAnchor || row.overlapped)
        : overlap.rows,
    [overlap.rows, overlapFilter],
  );

  const span = Math.max(1, overlap.timelineEnd - overlap.timelineStart);
  const pct = (year: number) => `${(((year - overlap.timelineStart) / span) * 100).toFixed(3)}%`;
  const widthPct = (from: number, to: number) => `${((Math.max(1, to - from) / span) * 100).toFixed(3)}%`;

  return (
    <section aria-labelledby="coverage-heading" className="grid gap-5">
      {/* Header & Controls */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="coverage-heading" className="font-display text-2xl font-semibold text-foreground">
            Research Coverage &amp; Overlap
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">{matrix.totals.people}</span>{" "}
            {matrix.totals.people === 1 ? "ancestor" : "ancestors"} across 8 evidence facets ·{" "}
            <span className="font-mono tabular-nums text-evidence">{matrix.totals.verifiedPct}%</span> verified ·{" "}
            <span className="font-mono tabular-nums text-foreground">{matrix.totals.coveredPct}%</span> recorded or verified
            {matrix.totals.conflict > 0 && (
              <>
                {" "}· <span className="font-mono tabular-nums text-destructive">{matrix.totals.conflict}</span>{" "}
                {matrix.totals.conflict === 1 ? "conflict" : "conflicts"}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Generations" value={maxGenerations} options={GENERATION_OPTIONS} onChange={handleGenerationsChange} />
          <Segmented label="Lineage" value={lineage} options={LINEAGE_OPTIONS} onChange={handleLineageChange} />
        </div>
      </header>

      {/* 1. Ancestor Proof & Evidence Heat Grid */}
      <section aria-labelledby="heatgrid-heading" className="folio-tray grid gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Grid3X3 className="size-5 text-primary" aria-hidden="true" />
            <div>
              <h3 id="heatgrid-heading" className="font-display text-xl font-semibold text-foreground">
                Ancestor Proof &amp; Evidence Heat Grid
              </h3>
              <p className="text-xs text-muted-foreground">
                Click any cell to open that ancestor&apos;s dossier and jump straight to their Research or Sources tab.
              </p>
            </div>
          </div>
          <Segmented label="Show" value={rowFilter} options={ROW_FILTER_OPTIONS} onChange={setRowFilter} />
        </div>

        {/* Status Legend Ribbon */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(["verified", "recorded", "missing", "conflict"] as const).map((status) => (
            <span
              key={status}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${STATUS_BADGE_STYLES[status]}`}
            >
              <CellGlyph status={status} />
              <span>{COVERAGE_STATUS_LABELS[status]}</span>
              <span className="font-mono text-[11px] tabular-nums">{matrix.totals[status]}</span>
            </span>
          ))}
          {matrix.totals.exempt > 0 && (
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${STATUS_BADGE_STYLES.exempt}`}>
              <CellGlyph status="exempt" />
              <span>Living · N/A</span>
              <span className="font-mono text-[11px] tabular-nums">{matrix.totals.exempt}</span>
            </span>
          )}
        </div>

        {/* Selected Cell Inspector Strip */}
        {inspectedSelection && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-card px-3.5 py-3"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">{inspectedSelection.row.name}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {COVERAGE_FACETS.find((f) => f.id === inspectedSelection.cell.facet)?.label}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE_STYLES[inspectedSelection.cell.status]}`}
                >
                  <CellGlyph status={inspectedSelection.cell.status} />
                  {COVERAGE_STATUS_LABELS[inspectedSelection.cell.status]}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{inspectedSelection.cell.detail}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SafeLink
                href={personHref(inspectedSelection.row.person.id)}
                className="inline-flex min-h-10 items-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                Open dossier →
              </SafeLink>
              <SafeLink
                href={`${personHref(inspectedSelection.row.person.id)}#record-section-research`}
                className="inline-flex min-h-10 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                <FileSearch className="size-3.5" aria-hidden="true" />
                Research tab
              </SafeLink>
              <SafeLink
                href={`${personHref(inspectedSelection.row.person.id)}#record-section-sources`}
                className="inline-flex min-h-10 items-center rounded-md border border-border bg-card px-3 text-xs font-medium text-primary hover:bg-muted"
              >
                Sources tab
              </SafeLink>
              {inspectedSelection.row.person.id !== focusId && (
                <button
                  type="button"
                  onClick={() => onFocus(inspectedSelection.row.person.id)}
                  className="inline-flex min-h-10 items-center gap-1 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Crosshair className="size-3.5" aria-hidden="true" /> Recentre
                </button>
              )}
            </div>
          </div>
        )}

        {/* Heat Grid Table */}
        {visibleGroups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-5 text-sm text-muted-foreground">
            {matrix.rows.length === 0
              ? "No ancestors in this lineage slice yet. Switch lineage or include proposed links to inspect more lines."
              : rowFilter === "conflicts"
                ? "No open facet conflicts in these generations."
                : "Every applicable facet in these generations is verified."}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th scope="col" className="w-56 px-3 py-2.5 text-xs font-semibold text-foreground">
                    Ancestor
                  </th>
                  {COVERAGE_FACETS.map((facet) => {
                    const sum = matrix.facetSummaries.find((s) => s.facet === facet.id);
                    const applicable = sum ? sum.verified + sum.recorded + sum.missing + sum.conflict : 0;
                    const vPct = applicable > 0 && sum ? (sum.verified / applicable) * 100 : 0;
                    const rPct = applicable > 0 && sum ? (sum.recorded / applicable) * 100 : 0;
                    const cPct = applicable > 0 && sum ? (sum.conflict / applicable) * 100 : 0;
                    return (
                      <th key={facet.id} scope="col" className="px-1.5 py-2 text-center text-[11px] font-semibold text-foreground">
                        <span className="block">{facet.shortLabel}</span>
                        <span
                          className="mx-auto mt-1 flex h-1.5 w-11 overflow-hidden rounded-full bg-muted"
                          title={
                            sum
                              ? `${facet.label}: ${sum.verified} verified, ${sum.recorded} recorded, ${sum.missing} missing, ${sum.conflict} conflict`
                              : facet.label
                          }
                        >
                          {vPct > 0 && <span className="h-full bg-evidence" style={{ width: `${vPct}%` }} />}
                          {rPct > 0 && <span className="h-full bg-accent" style={{ width: `${rPct}%` }} />}
                          {cPct > 0 && <span className="h-full bg-destructive" style={{ width: `${cPct}%` }} />}
                        </span>
                      </th>
                    );
                  })}
                  <th scope="col" className="w-20 px-2.5 py-2 text-right text-[11px] font-semibold text-muted-foreground">
                    Verified
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleGroups.map((group) => (
                  <FragmentGroup
                    key={group.generation}
                    label={group.label}
                    verifiedPct={group.verifiedPct}
                    coveredPct={group.coveredPct}
                    rows={group.rows}
                    selectedId={selectedId}
                    activeCell={activeCell}
                    onSelectCell={(personId, facet) => {
                      setActiveCell({ personId, facet });
                      onSelect(personId);
                    }}
                    onSelectPerson={(personId) => onSelect(personId)}
                    onFocusPerson={(personId) => onFocus(personId)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2. "Who Could Have Met?" Generational Overlap Lens */}
      <section aria-labelledby="overlap-heading" className="folio-tray grid gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="size-5 text-primary" aria-hidden="true" />
            <div>
              <h3 id="overlap-heading" className="font-display text-xl font-semibold text-foreground">
                Who Could Have Met? — Generational Overlap
              </h3>
              <p className="text-xs text-muted-foreground">
                Parallel lifespans showing which deceased ancestors lived at the same time as{" "}
                <strong className="text-foreground">{overlap.anchor?.name ?? "the selected anchor"}</strong> alongside historical eras.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {overlap.anchorCandidates.length > 1 && (
              <div className="flex items-center gap-1.5">
                <label htmlFor="overlap-anchor-select" className="text-xs font-medium text-muted-foreground">
                  Compare with
                </label>
                <select
                  id="overlap-anchor-select"
                  value={overlap.anchor?.person.id ?? ""}
                  onChange={(event) => setOverlapAnchorId(event.target.value || null)}
                  className="min-h-10 rounded-md border border-input bg-card px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {overlap.anchorCandidates.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      {cand.name} (Gen {cand.generation} · {cand.lifespan})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <Segmented
              label="Filter"
              value={overlapFilter}
              options={[
                { value: "all" as const, label: `All (${overlap.rows.length})` },
                { value: "overlapped" as const, label: `Could meet (${overlap.overlappedCount})` },
              ]}
              onChange={setOverlapFilter}
            />
          </div>
        </div>

        {/* Privacy & completeness banner */}
        {(overlap.excludedLivingCount > 0 || overlap.anchorFallbackFromLiving || overlap.undatedDeceasedCount > 0) && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card/70 px-3 py-2 text-xs text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-evidence" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              {overlap.anchorFallbackFromLiving && overlap.anchor && (
                <>
                  Living relatives&apos; dates stay private, so this lens is anchored on{" "}
                  <strong className="text-foreground">{overlap.anchor.name}</strong>.{" "}
                </>
              )}
              {overlap.excludedLivingCount > 0 && (
                <>
                  {overlap.excludedLivingCount} living or unknown-status{" "}
                  {overlap.excludedLivingCount === 1 ? "relative is" : "relatives are"} excluded.{" "}
                </>
              )}
              {overlap.undatedDeceasedCount > 0 && (
                <>
                  {overlap.undatedDeceasedCount} deceased{" "}
                  {overlap.undatedDeceasedCount === 1 ? "ancestor has" : "ancestors have"} no recorded dates yet.
                </>
              )}
            </p>
          </div>
        )}

        {/* Historical Era Chips Legend */}
        {overlap.eras.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]" aria-label="Historical era markers">
            <span className="inline-flex items-center gap-1 font-mono text-muted-foreground">
              <Sparkles className="size-3" aria-hidden="true" /> Eras:
            </span>
            {overlap.eras.map((era) => (
              <span
                key={era.id}
                className={`rounded-full border px-2 py-0.5 font-mono ${
                  era.kind === "vault"
                    ? "border-evidence/40 bg-evidence-surface text-evidence"
                    : "border-border bg-muted/60 text-muted-foreground"
                }`}
              >
                {era.shortLabel} ({era.startYear === era.endYear ? era.startYear : `${era.startYear}–${era.endYear}`})
              </span>
            ))}
          </div>
        )}

        {!overlap.anchor || visibleOverlapRows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-5 text-sm text-muted-foreground">
            No dated deceased ancestors are available in this slice yet. Add birth or death years to deceased ancestors to see who could have met.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <div className="min-w-[680px] p-3.5">
              {/* Year Axis + Era Markers Header */}
              <div className="grid grid-cols-[12.5rem_minmax(0,1fr)_13rem] items-end gap-3 border-b border-border pb-2">
                <span className="font-mono text-[11px] text-muted-foreground">Ancestor</span>
                <div className="relative h-6">
                  {overlap.ticks.map((year) => (
                    <span
                      key={year}
                      className="absolute bottom-0 -translate-x-1/2 font-mono text-[10px] text-muted-foreground"
                      style={{ left: pct(year) }}
                    >
                      {year}
                    </span>
                  ))}
                </div>
                <span className="text-right font-mono text-[11px] text-muted-foreground">Overlap window</span>
              </div>

              {/* Parallel Lifespan Strips */}
              <div className="relative mt-2 grid gap-1.5">
                {/* Vertical Era Bands & Anchor Highlight Column */}
                <div
                  className="pointer-events-none absolute inset-y-0 left-[13.25rem] right-[13.75rem]"
                  aria-hidden="true"
                >
                  {overlap.ticks.map((year) => (
                    <span
                      key={year}
                      className="absolute inset-y-0 border-l border-border/50"
                      style={{ left: pct(year) }}
                    />
                  ))}
                  {overlap.eras.map((era) => (
                    <span
                      key={era.id}
                      title={`${era.label} (${era.startYear === era.endYear ? era.startYear : `${era.startYear}–${era.endYear}`})`}
                      className={`absolute inset-y-0 ${
                        era.kind === "vault" ? "bg-evidence/10" : "bg-foreground/[0.04]"
                      }`}
                      style={{
                        left: pct(era.drawStartYear),
                        width: widthPct(era.drawStartYear, Math.max(era.drawStartYear + 1, era.drawEndYear)),
                      }}
                    />
                  ))}
                  {/* Highlight anchor lifespan column */}
                  <span
                    className="absolute inset-y-0 border-x border-primary/35 bg-primary/[0.06]"
                    style={{
                      left: pct(overlap.anchor.startYear),
                      width: widthPct(overlap.anchor.startYear, overlap.anchor.endYear),
                    }}
                  />
                </div>

                {visibleOverlapRows.map((row) => {
                  const selected = row.person.id === selectedId;
                  return (
                    <div
                      key={row.person.id}
                      className={`relative grid grid-cols-[12.5rem_minmax(0,1fr)_13rem] items-center gap-3 rounded-md px-1.5 py-1.5 transition-colors ${
                        row.isAnchor
                          ? "bg-primary/10 ring-1 ring-primary/40"
                          : selected
                            ? "bg-muted/70 ring-1 ring-border"
                            : "hover:bg-muted/40"
                      }`}
                    >
                      {/* Left: Name & quick anchor */}
                      <div className="flex min-w-0 items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => onSelect(row.person.id)}
                          onDoubleClick={() => onFocus(row.person.id)}
                          className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <p className="truncate text-xs font-semibold text-foreground">
                            {row.name}
                            {row.edgeProposed && <span className="ml-1 font-mono text-[10px] font-normal text-annotation">· prop</span>}
                          </p>
                          <p className="truncate font-mono text-[10px] text-muted-foreground">
                            Gen {row.generation} · {row.startYear}
                            {row.startEstimated ? "?" : ""}–{row.endYear}
                            {row.endEstimated ? "?" : ""}
                          </p>
                        </button>
                        {!row.isAnchor && (
                          <button
                            type="button"
                            title={`Compare everyone against ${row.name}`}
                            aria-label={`Anchor overlap lens on ${row.name}`}
                            onClick={() => {
                              setOverlapAnchorId(row.person.id);
                              onSelect(row.person.id);
                            }}
                            className="inline-flex size-7 shrink-0 items-center justify-center rounded border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            <Crosshair className="size-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {/* Middle: Lifespan Strip & Highlighted Overlap Segment */}
                      <div className="relative h-6">
                        <div
                          title={`${row.name}: ${row.startYear}–${row.endYear} · ${row.overlapSummary}`}
                          className={`absolute top-1/2 h-3.5 -translate-y-1/2 rounded-full border ${
                            row.isAnchor
                              ? "border-primary bg-primary/70"
                              : row.overlapped
                                ? "border-border bg-muted-foreground/30"
                                : "border-border/80 bg-muted-foreground/15"
                          } ${row.startEstimated || row.endEstimated ? "border-dashed" : ""}`}
                          style={{
                            left: pct(row.startYear),
                            width: widthPct(row.startYear, row.endYear),
                          }}
                        />
                        {!row.isAnchor && row.overlapped && row.overlapStart !== null && row.overlapEnd !== null && (
                          <div
                            title={`Overlapped ${row.overlapStart}–${row.overlapEnd}`}
                            className="absolute top-1/2 h-3.5 -translate-y-1/2 rounded-full bg-evidence/85"
                            style={{
                              left: pct(row.overlapStart),
                              width: widthPct(row.overlapStart, Math.max(row.overlapStart + 1, row.overlapEnd)),
                            }}
                          />
                        )}
                      </div>

                      {/* Right: Storytelling Overlap Summary */}
                      <div className="min-w-0 text-right">
                        <p
                          className={`truncate text-[11px] font-medium ${
                            row.isAnchor
                              ? "text-primary"
                              : row.overlapped
                                ? "text-evidence"
                                : "text-muted-foreground"
                          }`}
                        >
                          {row.overlapSummary}
                        </p>
                        {row.anchorAgeRange && (
                          <p className="truncate font-mono text-[10px] text-muted-foreground">{row.anchorAgeRange}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="mt-3 text-[11px] text-muted-foreground">
                Solid bars use recorded birth/death years; dashed borders show spans estimated from a single recorded vital or dated events.
              </p>
            </div>
          </div>
        )}
      </section>
    </section>
  );
}

function FragmentGroup({
  label,
  verifiedPct,
  coveredPct,
  rows,
  selectedId,
  activeCell,
  onSelectCell,
  onSelectPerson,
  onFocusPerson,
}: {
  label: string;
  verifiedPct: number;
  coveredPct: number;
  rows: CoverageRow[];
  selectedId: string | null;
  activeCell: { personId: string; facet: CoverageFacetId } | null;
  onSelectCell: (personId: string, facet: CoverageFacetId) => void;
  onSelectPerson: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
}) {
  return (
    <>
      <tr className="border-y border-border bg-muted/35">
        <th colSpan={COVERAGE_FACETS.length + 2} scope="colgroup" className="px-3 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-semibold text-foreground">{label}</span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {rows.length} {rows.length === 1 ? "person" : "people"} · {verifiedPct}% verified · {coveredPct}% covered
            </span>
          </div>
        </th>
      </tr>
      {rows.map((row) => {
        const isSelectedRow = row.person.id === selectedId;
        const lTag = lineageShort(row.lineages);
        return (
          <tr
            key={row.person.id}
            className={`border-b border-border/70 transition-colors ${isSelectedRow ? "bg-primary/[0.04]" : "hover:bg-muted/30"}`}
          >
            <th scope="row" className="px-3 py-2 font-normal">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectPerson(row.person.id)}
                  onDoubleClick={() => onFocusPerson(row.person.id)}
                  className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span className="block truncate text-sm font-medium text-foreground">{row.name}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {privacySafeLifespan(row.person)}
                    {lTag ? ` · ${lTag}` : ""}
                    {row.edgeProposed ? " · proposed" : ""}
                  </span>
                </button>
              </div>
            </th>
            {COVERAGE_FACETS.map((facet) => {
              const cell = row.cells[facet.id];
              const isActive = activeCell?.personId === row.person.id && activeCell.facet === facet.id;
              return (
                <td key={facet.id} className="p-1 text-center">
                  <button
                    type="button"
                    onClick={() => onSelectCell(row.person.id, facet.id)}
                    title={`${row.name} · ${facet.label}: ${COVERAGE_STATUS_LABELS[cell.status]} — ${cell.detail}`}
                    aria-label={`${row.name}, ${facet.label}: ${COVERAGE_STATUS_LABELS[cell.status]}. ${cell.detail}`}
                    aria-pressed={isActive}
                    className={`mx-auto inline-flex min-h-10 w-full min-w-10 items-center justify-center rounded-md border transition-all focus-visible:outline-2 focus-visible:outline-primary ${CELL_STYLES[cell.status]} ${isActive ? "ring-2 ring-primary ring-offset-1 ring-offset-card" : ""}`}
                  >
                    <CellGlyph status={cell.status} />
                  </button>
                </td>
              );
            })}
            <td className="px-2.5 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
              <span className={row.verifiedPct >= 75 ? "font-semibold text-evidence" : "text-foreground"}>
                {row.verifiedPct}%
              </span>
            </td>
          </tr>
        );
      })}
    </>
  );
}
