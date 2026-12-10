"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, Crosshair, FileSearch, Minus, ShieldCheck } from "lucide-react";
import { HelpToggle, InlineFilterRows, type FilterCategory, type FilterSelection } from "@/components/design";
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
import { personHref, type AtlasViewProps } from "./AtlasParts";

type RowFilter = "all" | "needs_work" | "conflicts";
type OverlapFilter = "all" | "overlapped";

export const DEFAULT_COVERAGE_GENERATIONS = 4;

/** Coverage filters as InlineFilterRows categories; only non-default choices are ever selected. */
export const COVERAGE_FILTER_CATEGORIES: FilterCategory[] = [
  {
    id: "generations",
    label: "Generations",
    multiple: false,
    options: [
      { value: "3", label: "Gen 1–3" },
      { value: "5", label: "Gen 1–5" },
      { value: "6", label: "Gen 1–6" },
    ],
  },
  {
    id: "lineage",
    label: "Lineage",
    multiple: false,
    options: [
      { value: "paternal", label: "Paternal" },
      { value: "maternal", label: "Maternal" },
    ],
  },
  {
    id: "show",
    label: "Show",
    multiple: false,
    options: [
      { value: "needs_work", label: "Needs work" },
      { value: "conflicts", label: "Conflicts" },
    ],
  },
];

export type CoverageFilterState = { maxGenerations: number; lineage: OriginLineageFilter; rowFilter: RowFilter };

export function coverageFilterSelection(state: CoverageFilterState): FilterSelection {
  const selection: FilterSelection = {};
  if (state.maxGenerations !== DEFAULT_COVERAGE_GENERATIONS) selection.generations = [String(state.maxGenerations)];
  if (state.lineage !== "all") selection.lineage = [state.lineage];
  if (state.rowFilter !== "all") selection.show = [state.rowFilter];
  return selection;
}

export function applyCoverageFilterSelection(next: FilterSelection): CoverageFilterState {
  const generations = Number(next.generations?.[0]);
  const lineageValue = next.lineage?.[0];
  const showValue = next.show?.[0];
  return {
    maxGenerations: generations >= 3 && generations <= 6 ? generations : DEFAULT_COVERAGE_GENERATIONS,
    lineage: lineageValue === "paternal" || lineageValue === "maternal" ? lineageValue : "all",
    rowFilter: showValue === "needs_work" || showValue === "conflicts" ? showValue : "all",
  };
}

/** Ink & Pencil trust colours: ink/evidence proves, pencil records, red pencil flags conflicts. */
const CELL_STYLES: Record<CoverageCellStatus, string> = {
  verified: "border-evidence bg-evidence-surface text-evidence hover:ring-1 hover:ring-evidence",
  recorded: "border-pencil-stroke bg-surface-1 text-pencil hover:ring-1 hover:ring-pencil-stroke",
  missing: "border-dashed border-edge bg-transparent text-muted-foreground hover:bg-muted/60",
  conflict: "border-red-pencil bg-red-pencil-surface text-red-pencil hover:ring-1 hover:ring-red-pencil",
  exempt: "border-transparent bg-transparent text-muted-foreground",
};

const STATUS_BADGE_STYLES: Record<CoverageCellStatus, string> = {
  verified: "text-evidence",
  recorded: "text-pencil",
  missing: "text-muted-foreground",
  conflict: "text-red-pencil",
  exempt: "text-muted-foreground",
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
  const [maxGenerations, setMaxGenerations] = useState<number>(DEFAULT_COVERAGE_GENERATIONS);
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

  const handleFilterChange = (next: FilterSelection) => {
    const updated = applyCoverageFilterSelection(next);
    // Changing generations or lineage rebuilds the grid, so cell and anchor picks reset (as before).
    if (updated.maxGenerations !== maxGenerations || updated.lineage !== lineage) {
      setMaxGenerations(updated.maxGenerations);
      setLineage(updated.lineage);
      setLocalResetEpoch((v) => v + 1);
    }
    setRowFilter(updated.rowFilter);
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
    <section aria-labelledby="coverage-heading" className="grid gap-3">
      {/* The Atlas tab already says Coverage & Overlap; the heading stays for screen readers only. */}
      <h2 id="coverage-heading" className="sr-only">
        Research Coverage &amp; Overlap
      </h2>

      {/* One compact filter row + quiet help */}
      <div className="flex min-w-0 items-start gap-2">
        <InlineFilterRows
          label="Filters"
          categories={COVERAGE_FILTER_CATEGORIES}
          selected={coverageFilterSelection({ maxGenerations, lineage, rowFilter })}
          onChange={handleFilterChange}
          className="min-w-0 flex-1"
        />
        <HelpToggle
          label="How to read Coverage & Overlap"
          title="Coverage & overlap"
          className="mt-1 shrink-0 pointer-coarse:mt-0"
          legend={[
            { mark: <span className="text-evidence"><CellGlyph status="verified" /></span>, label: "Verified — cited or accepted evidence (or a catalogued place link for Places)" },
            { mark: <span className="text-pencil"><CellGlyph status="recorded" /></span>, label: "Recorded — entered, not yet verified" },
            { mark: <span className="text-muted-foreground"><CellGlyph status="missing" /></span>, label: "Missing — nothing recorded yet" },
            { mark: <span className="text-red-pencil"><CellGlyph status="conflict" /></span>, label: "Conflict — sources disagree" },
          ]}
        >
          <p>The heat grid checks eight evidence facets for each ancestor. Click any cell to open that ancestor&apos;s dossier and jump straight to their Research or Sources tab.</p>
          <p>Who Could Have Met? lines up deceased lifespans against one anchor ancestor and historical eras. Living relatives never contribute dates.</p>
        </HelpToggle>
      </div>

      {/* 1. Ancestor Proof & Evidence Heat Grid — leads the view */}
      <section aria-labelledby="heatgrid-heading" className="grid gap-2.5">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 id="heatgrid-heading" className="font-display text-lg font-semibold text-foreground">
            Ancestor Proof &amp; Evidence Heat Grid
          </h3>
          <p className="figure min-w-0 text-xs text-muted-foreground">
            {matrix.totals.people} {matrix.totals.people === 1 ? "ancestor" : "ancestors"} · Gen 1–{maxGenerations} ·{" "}
            <span className="text-evidence">{matrix.totals.verifiedPct}% verified</span> · {matrix.totals.coveredPct}% recorded or verified
            {matrix.totals.conflict > 0 && (
              <>
                {" "}· <span className="text-red-pencil">{matrix.totals.conflict} {matrix.totals.conflict === 1 ? "conflict" : "conflicts"}</span>
              </>
            )}
          </p>
        </div>

        {/* Quiet status key with counts — glyph + word, no pills */}
        <ul aria-label="Coverage status counts" className="figure flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {(["verified", "recorded", "missing", "conflict"] as const).map((status) => (
            <li key={status} className={`inline-flex items-center gap-1 ${STATUS_BADGE_STYLES[status]}`}>
              <CellGlyph status={status} />
              <span>{COVERAGE_STATUS_LABELS[status]}</span>
              <span className="text-muted-foreground">{matrix.totals[status]}</span>
            </li>
          ))}
          {matrix.totals.exempt > 0 && (
            <li className="inline-flex items-center gap-1 text-muted-foreground">
              <CellGlyph status="exempt" />
              <span>Living · N/A</span>
              <span>{matrix.totals.exempt}</span>
            </li>
          )}
        </ul>

        {/* Selected Cell Inspector Strip */}
        {inspectedSelection && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-l-2 border-primary py-1 pl-3"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-foreground">{inspectedSelection.row.name}</span>
                <span className="text-xs text-muted-foreground">
                  {COVERAGE_FACETS.find((f) => f.id === inspectedSelection.cell.facet)?.label}
                </span>
                <span className={`inline-flex items-center gap-1 text-xs font-medium ${STATUS_BADGE_STYLES[inspectedSelection.cell.status]}`}>
                  <CellGlyph status={inspectedSelection.cell.status} />
                  {COVERAGE_STATUS_LABELS[inspectedSelection.cell.status]}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{inspectedSelection.cell.detail}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <SafeLink
                href={personHref(inspectedSelection.row.person.id)}
                className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-muted pointer-fine:min-h-9"
              >
                Open dossier →
              </SafeLink>
              <SafeLink
                href={`${personHref(inspectedSelection.row.person.id)}#record-section-research`}
                className="inline-flex min-h-11 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 pointer-fine:min-h-9"
              >
                <FileSearch className="size-3.5" aria-hidden="true" />
                Research tab
              </SafeLink>
              <SafeLink
                href={`${personHref(inspectedSelection.row.person.id)}#record-section-sources`}
                className="inline-flex min-h-11 items-center rounded-md px-3 text-xs font-medium text-primary hover:bg-muted pointer-fine:min-h-9"
              >
                Sources tab
              </SafeLink>
              {inspectedSelection.row.person.id !== focusId && (
                <button
                  type="button"
                  onClick={() => onFocus(inspectedSelection.row.person.id)}
                  className="inline-flex min-h-11 items-center gap-1 rounded-md px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground pointer-fine:min-h-9"
                >
                  <Crosshair className="size-3.5" aria-hidden="true" /> Recentre
                </button>
              )}
            </div>
          </div>
        )}

        {/* Heat Grid Table — names stay pinned while the facets scroll sideways on phones */}
        {visibleGroups.length === 0 ? (
          <p className="border-y border-dashed border-border-subtle py-4 text-sm text-muted-foreground">
            {matrix.rows.length === 0
              ? "No ancestors in this lineage slice yet. Switch lineage or include proposed links to inspect more lines."
              : rowFilter === "conflicts"
                ? "No open facet conflicts in these generations."
                : "Every applicable facet in these generations is verified."}
          </p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full min-w-[560px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border-subtle">
                  <th scope="col" className="sticky left-0 z-10 w-40 bg-background px-2 py-2 text-xs font-semibold text-foreground sm:w-56">
                    Ancestor
                  </th>
                  {COVERAGE_FACETS.map((facet) => {
                    const sum = matrix.facetSummaries.find((s) => s.facet === facet.id);
                    const applicable = sum ? sum.verified + sum.recorded + sum.missing + sum.conflict : 0;
                    const vPct = applicable > 0 && sum ? (sum.verified / applicable) * 100 : 0;
                    const rPct = applicable > 0 && sum ? (sum.recorded / applicable) * 100 : 0;
                    const cPct = applicable > 0 && sum ? (sum.conflict / applicable) * 100 : 0;
                    return (
                      <th key={facet.id} scope="col" className="px-1 py-2 text-center text-[11px] font-semibold text-foreground">
                        <span className="block">{facet.shortLabel}</span>
                        <span
                          className="mx-auto mt-1 flex h-1 w-10 overflow-hidden rounded-full bg-muted"
                          title={
                            sum
                              ? `${facet.label}: ${sum.verified} verified, ${sum.recorded} recorded, ${sum.missing} missing, ${sum.conflict} conflict`
                              : facet.label
                          }
                        >
                          {vPct > 0 && <span className="h-full bg-evidence" style={{ width: `${vPct}%` }} />}
                          {rPct > 0 && <span className="h-full bg-pencil-stroke" style={{ width: `${rPct}%` }} />}
                          {cPct > 0 && <span className="h-full bg-red-pencil" style={{ width: `${cPct}%` }} />}
                        </span>
                      </th>
                    );
                  })}
                  <th scope="col" className="w-16 px-2 py-2 text-right text-[11px] font-semibold text-muted-foreground">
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
      <section aria-labelledby="overlap-heading" className="grid gap-2.5 border-t border-border-subtle pt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <h3 id="overlap-heading" className="font-display text-lg font-semibold text-foreground">
              Who Could Have Met? — Generational Overlap
            </h3>
            <p className="figure text-xs text-muted-foreground">
              Compared with <strong className="font-medium text-foreground">{overlap.anchor?.name ?? "the selected anchor"}</strong> ·{" "}
              {overlap.overlappedCount} could have met
            </p>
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
                  className="min-h-11 max-w-[14rem] rounded-md border border-border bg-surface-1 px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-10"
                >
                  {overlap.anchorCandidates.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      {cand.name} (Gen {cand.generation} · {cand.lifespan})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div role="group" aria-label="Overlap filter" className="inline-flex items-center gap-1">
              {(
                [
                  { value: "all" as const, label: `All (${overlap.rows.length})` },
                  { value: "overlapped" as const, label: `Could meet (${overlap.overlappedCount})` },
                ]
              ).map((option) => {
                const active = overlapFilter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setOverlapFilter(option.value)}
                    className={`figure inline-flex min-h-11 items-center rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-8 ${
                      active ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Privacy & completeness note — one quiet line, always in view */}
        {(overlap.excludedLivingCount > 0 || overlap.anchorFallbackFromLiving || overlap.undatedDeceasedCount > 0) && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="mt-px size-3.5 shrink-0 text-evidence" aria-hidden="true" />
            <span className="min-w-0">
              {overlap.anchorFallbackFromLiving && overlap.anchor && (
                <>
                  Living relatives&apos; dates stay private, so this lens is anchored on{" "}
                  <strong className="font-medium text-foreground">{overlap.anchor.name}</strong>.{" "}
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
            </span>
          </p>
        )}

        {/* Historical era markers — quiet text, not pills */}
        {overlap.eras.length > 0 && (
          <p className="figure text-[11px] text-muted-foreground" aria-label="Historical era markers">
            <span className="font-medium text-foreground">Eras:</span>{" "}
            {overlap.eras.map((era, idx) => (
              <span key={era.id}>
                {idx > 0 ? " · " : ""}
                <span className={era.kind === "vault" ? "text-evidence" : undefined}>
                  {era.shortLabel} ({era.startYear === era.endYear ? era.startYear : `${era.startYear}–${era.endYear}`})
                </span>
              </span>
            ))}
          </p>
        )}

        {!overlap.anchor || visibleOverlapRows.length === 0 ? (
          <p className="border-y border-dashed border-border-subtle py-4 text-sm text-muted-foreground">
            No dated deceased ancestors are available in this slice yet. Add birth or death years to deceased ancestors to see who could have met.
          </p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <div className="min-w-[680px] py-1">
              {/* Year Axis + Era Markers Header */}
              <div className="grid grid-cols-[12.5rem_minmax(0,1fr)_13rem] items-end gap-3 border-b border-border-subtle pb-2">
                <span className="text-[11px] text-muted-foreground">Ancestor</span>
                <div className="relative h-6">
                  {overlap.ticks.map((year) => (
                    <span
                      key={year}
                      className="figure absolute bottom-0 -translate-x-1/2 text-[10px] text-muted-foreground"
                      style={{ left: pct(year) }}
                    >
                      {year}
                    </span>
                  ))}
                </div>
                <span className="text-right text-[11px] text-muted-foreground">Overlap window</span>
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
                          className="min-h-11 min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <p className="truncate text-xs font-semibold text-foreground">
                            {row.name}
                            {row.edgeProposed && <span className="ml-1 text-[10px] font-normal text-hearsay">· prop</span>}
                          </p>
                          <p className="figure truncate text-[10px] text-muted-foreground">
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
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary pointer-fine:size-8"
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
                          <p className="figure truncate text-[10px] text-muted-foreground">{row.anchorAgeRange}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="mt-3 text-[11px] text-muted-foreground">
                Solid bars use recorded birth and death years; dashed borders show spans estimated from a single recorded vital year.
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
      <tr className="border-b border-border-subtle">
        <th colSpan={COVERAGE_FACETS.length + 2} scope="colgroup" className="px-2 pb-1 pt-3">
          <div className="sticky left-0 flex w-fit max-w-[calc(100vw-3rem)] flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
            <span className="font-semibold text-foreground">{label}</span>
            <span className="figure text-[11px] font-normal text-muted-foreground">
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
            className={`border-b border-border-subtle transition-colors ${isSelectedRow ? "bg-primary/[0.04]" : "hover:bg-muted/30"}`}
          >
            <th scope="row" className="sticky left-0 z-10 bg-background px-2 py-1.5 font-normal">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectPerson(row.person.id)}
                  onDoubleClick={() => onFocusPerson(row.person.id)}
                  className="min-h-11 min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span className="block truncate text-sm font-medium text-foreground">{row.name}</span>
                  <span className="figure block truncate text-[11px] text-muted-foreground">
                    {privacySafeLifespan(row.person)}
                    {lTag ? ` · ${lTag}` : ""}
                    {row.edgeProposed ? <span className="text-hearsay"> · proposed</span> : null}
                  </span>
                </button>
              </div>
            </th>
            {COVERAGE_FACETS.map((facet) => {
              const cell = row.cells[facet.id];
              const isActive = activeCell?.personId === row.person.id && activeCell.facet === facet.id;
              return (
                <td key={facet.id} className="p-0.5 text-center">
                  <button
                    type="button"
                    onClick={() => onSelectCell(row.person.id, facet.id)}
                    title={`${row.name} · ${facet.label}: ${COVERAGE_STATUS_LABELS[cell.status]} — ${cell.detail}`}
                    aria-label={`${row.name}, ${facet.label}: ${COVERAGE_STATUS_LABELS[cell.status]}. ${cell.detail}`}
                    aria-pressed={isActive}
                    className={`mx-auto inline-flex min-h-11 w-full min-w-11 items-center justify-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-10 pointer-fine:min-w-10 ${CELL_STYLES[cell.status]} ${isActive ? "ring-2 ring-primary ring-offset-1 ring-offset-card" : ""}`}
                  >
                    <CellGlyph status={cell.status} />
                  </button>
                </td>
              );
            })}
            <td className="figure px-2 py-1.5 text-right text-xs text-muted-foreground">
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
