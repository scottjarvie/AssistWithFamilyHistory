"use client";

import { useMemo, useState } from "react";
import { Search, ShieldCheck, Users, X } from "lucide-react";
import { HelpToggle, InlineFilterRows, type FilterCategory, type FilterSelection } from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { sectorPath } from "@/lib/atlas/geometry";
import {
  buildOriginsReport,
  MAX_ORIGINS_GENERATIONS,
  privacySafeLifespan,
  type OriginBucket,
  type OriginLineageFilter,
  type OriginPersonRef,
  type OriginScope,
  type SurnameCluster,
} from "@/lib/atlas/origins";
import { personHref, type AtlasViewProps } from "./AtlasParts";

type OriginGranularity = "countries" | "regions";

/**
 * Quiet archival chart palette: the four lineage inks lead, then hearsay,
 * pencil and the brand tones. Every slice and bar also carries a text label,
 * so colour is never the only signal.
 */
const ORIGIN_PALETTE = [
  "var(--line-pat-pat)",
  "var(--line-mat-pat)",
  "var(--line-pat-mat)",
  "var(--line-mat-mat)",
  "var(--hearsay)",
  "var(--pencil)",
  "var(--primary)",
  "var(--accent)",
] as const;

const ORIGIN_OPACITY = 0.82;

function originFill(index: number): string {
  return ORIGIN_PALETTE[index % ORIGIN_PALETTE.length];
}

const MAX_DONUT_SLICES = 8;

/**
 * Filter selection holds only non-default choices, so `Clear` appears only
 * when something differs from Ancestors · All lines · All generations ·
 * States & regions.
 */
export type OriginsFilterState = {
  scope: OriginScope;
  lineage: OriginLineageFilter;
  generationFilter: number | null;
  granularity: OriginGranularity;
};

export const DEFAULT_ORIGINS_FILTERS: OriginsFilterState = {
  scope: "ancestors",
  lineage: "all",
  generationFilter: null,
  granularity: "regions",
};

export function originsFilterSelection(state: OriginsFilterState): FilterSelection {
  const selection: FilterSelection = {};
  if (state.scope === "vault") selection.scope = ["vault"];
  if (state.scope === "ancestors" && state.lineage !== "all") selection.lineage = [state.lineage];
  if (state.scope === "ancestors" && state.generationFilter !== null) selection.generation = [String(state.generationFilter)];
  if (state.granularity === "countries") selection.group = ["countries"];
  return selection;
}

/**
 * Map an InlineFilterRows chip toggle back to view state. Hidden ancestor filters
 * stay preserved while in Whole vault; clicking Clear uses `onClear` to reset
 * every filter to `DEFAULT_ORIGINS_FILTERS`.
 */
export function applyOriginsFilterSelection(current: OriginsFilterState, next: FilterSelection): OriginsFilterState {
  const ancestorCategoriesVisible = current.scope === "ancestors";
  const scope: OriginScope = next.scope?.includes("vault") ? "vault" : "ancestors";
  const lineageValue = next.lineage?.[0];
  const lineage: OriginLineageFilter = ancestorCategoriesVisible
    ? lineageValue === "paternal" || lineageValue === "maternal" ? lineageValue : "all"
    : current.lineage;
  const generationValue = next.generation?.[0];
  let generationFilter = ancestorCategoriesVisible
    ? generationValue !== undefined && Number.isFinite(Number(generationValue)) ? Number(generationValue) : null
    : current.generationFilter;
  // The focus person (Gen 1) sits on neither line, so a lineage slice drops a Gen 1 filter.
  if (lineage !== "all" && generationFilter === 1) generationFilter = null;
  const granularity: OriginGranularity = next.group?.includes("countries") ? "countries" : "regions";
  return { scope, lineage, generationFilter, granularity };
}

function formatShare(share: number): string {
  const pct = share * 100;
  if (pct === 0) return "0%";
  if (pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}

function lineageBadgeText(entry: OriginPersonRef): string | null {
  const hasP = entry.lineages.includes("paternal");
  const hasM = entry.lineages.includes("maternal");
  if (hasP && hasM) return "Both lines";
  if (hasP) return "Paternal";
  if (hasM) return "Maternal";
  if (entry.lineages.includes("focus")) return "Focus";
  return null;
}

export function OriginsView({
  snapshot,
  focusId,
  selectedId,
  includeProposed = false,
  onSelect,
  onFocus,
}: AtlasViewProps) {
  const [filters, setFilters] = useState<OriginsFilterState>(DEFAULT_ORIGINS_FILTERS);
  const { scope, lineage, generationFilter, granularity } = filters;
  const [selectedOriginKey, setSelectedOriginKey] = useState<string | null>(null);
  const [selectedSurnameId, setSelectedSurnameId] = useState<string | null>(null);
  const [surnameQuery, setSurnameQuery] = useState("");
  const [variantsOnly, setVariantsOnly] = useState(false);
  const [showAllOrigins, setShowAllOrigins] = useState(false);
  const [showAllSurnames, setShowAllSurnames] = useState(false);

  const report = useMemo(
    () =>
      buildOriginsReport(snapshot, focusId, {
        scope,
        maxGenerations: MAX_ORIGINS_GENERATIONS,
        generationFilter: scope === "ancestors" ? generationFilter : null,
        lineage: scope === "ancestors" ? lineage : "all",
        includeProposed,
      }),
    [snapshot, focusId, scope, generationFilter, lineage, includeProposed],
  );

  const activeBuckets: OriginBucket[] = granularity === "countries" ? report.countries : report.regions;

  // Build donut geometry: top slices + optional "Other origins" aggregate.
  const donutSlices = useMemo(() => {
    if (!activeBuckets.length) return [];
    const top = activeBuckets.slice(0, MAX_DONUT_SLICES);
    const tail = activeBuckets.slice(MAX_DONUT_SLICES);
    const items: {
      key: string;
      label: string;
      count: number;
      share: number;
      color: string;
      opacity: number;
      isOther?: boolean;
    }[] = top.map((bucket, idx) => ({
      key: bucket.key,
      label: bucket.label,
      count: bucket.count,
      share: bucket.share,
      color: originFill(idx),
      opacity: ORIGIN_OPACITY,
    }));
    if (tail.length > 0) {
      const otherCount = tail.reduce((sum, b) => sum + b.count, 0);
      const otherShare = report.knownOriginCount > 0 ? otherCount / report.knownOriginCount : 0;
      items.push({
        key: "__other__",
        label: `Other (${tail.length})`,
        count: otherCount,
        share: otherShare,
        color: "var(--pencil-stroke)",
        opacity: 0.4,
        isOther: true,
      });
    }
    let angle = 0;
    return items.map((item) => {
      const sweep = Math.max(0.5, item.share * 360);
      const startAngle = angle;
      const endAngle = Math.min(360, angle + sweep);
      angle = endAngle;
      return { ...item, startAngle, endAngle };
    });
  }, [activeBuckets, report.knownOriginCount]);

  const originColorByKey = useMemo(() => {
    const map = new Map<string, { fill: string; opacity: number }>();
    activeBuckets.forEach((bucket, idx) => {
      map.set(bucket.key, { fill: originFill(idx), opacity: ORIGIN_OPACITY });
    });
    return map;
  }, [activeBuckets]);

  const selectedOriginBucket = useMemo(() => {
    if (!selectedOriginKey) return null;
    if (selectedOriginKey === "__unknown__") return null;
    return activeBuckets.find((b) => b.key === selectedOriginKey) ?? null;
  }, [activeBuckets, selectedOriginKey]);

  const selectedOriginPeople: OriginPersonRef[] | null =
    selectedOriginKey === "__unknown__"
      ? report.unknownOriginPeople
      : selectedOriginBucket
        ? selectedOriginBucket.people
        : null;

  const selectedOriginLabel =
    selectedOriginKey === "__unknown__"
      ? "Birthplace not recorded"
      : selectedOriginBucket
        ? selectedOriginBucket.label
        : null;

  // Surname Explorer filtering.
  const hasAnyVariants = useMemo(
    () => report.surnames.some((cluster) => cluster.variants.length > 0),
    [report.surnames],
  );

  const visibleSurnames = useMemo(() => {
    const needle = surnameQuery.trim().toLowerCase();
    return report.surnames.filter((cluster) => {
      if (variantsOnly && cluster.variants.length === 0) return false;
      if (!needle) return true;
      return (
        cluster.primaryLabel.toLowerCase().includes(needle) ||
        cluster.variants.some((v) => v.toLowerCase().includes(needle)) ||
        cluster.recordedVariants.some((v) => v.toLowerCase().includes(needle))
      );
    });
  }, [report.surnames, surnameQuery, variantsOnly]);

  const selectedSurname: SurnameCluster | null = useMemo(
    () => (selectedSurnameId ? report.surnames.find((c) => c.id === selectedSurnameId) ?? null : null),
    [report.surnames, selectedSurnameId],
  );

  const maxSurnameCount = visibleSurnames.reduce((m, c) => Math.max(m, c.count), 1);
  const maxDecadeCount = report.lifespans.birthDecades.reduce((m, d) => Math.max(m, d.count), 1);
  const maxAgeCount = report.lifespans.ageBuckets.reduce((m, b) => Math.max(m, b.count), 1);
  const maxEraAge = report.lifespans.eraAverages.reduce((m, e) => Math.max(m, e.averageAge), 1);

  const filterCategories = useMemo((): FilterCategory[] => {
    const categories: FilterCategory[] = [
      { id: "scope", label: "Scope", multiple: false, options: [{ value: "vault", label: "Whole vault" }] },
    ];
    if (scope === "ancestors") {
      categories.push({
        id: "lineage",
        label: "Lineage",
        multiple: false,
        options: [
          { value: "paternal", label: "Paternal" },
          { value: "maternal", label: "Maternal" },
        ],
      });
      categories.push({
        id: "generation",
        label: "Generation",
        multiple: false,
        options: report.generationCounts
          .filter((row) => row.count > 0 || row.generation === generationFilter)
          .map((row) => ({ value: String(row.generation), label: `Gen ${row.generation}`, count: row.count })),
      });
    }
    categories.push({ id: "group", label: "Group by", multiple: false, options: [{ value: "countries", label: "Countries" }] });
    return categories;
  }, [scope, report.generationCounts, generationFilter]);

  const filterSelection = originsFilterSelection(filters);

  const handleFilterChange = (next: FilterSelection) => {
    const updated = applyOriginsFilterSelection(filters, next);
    if (updated.scope !== scope) setSelectedSurnameId(null);
    if (updated.scope !== scope || updated.lineage !== lineage || updated.granularity !== granularity) {
      setSelectedOriginKey(null);
    }
    setFilters(updated);
  };

  const handleClearFilters = () => {
    if (scope !== DEFAULT_ORIGINS_FILTERS.scope) setSelectedSurnameId(null);
    setSelectedOriginKey(null);
    setFilters({ ...DEFAULT_ORIGINS_FILTERS });
  };

  const scopeLabel =
    scope === "vault"
      ? "Whole vault"
      : `${generationFilter !== null ? `Gen ${generationFilter}` : `Ancestors Gen 1–${report.maxGenerations}`}${lineage !== "all" ? ` · ${lineage}` : ""}`;

  return (
    <section aria-labelledby="origins-heading" className="grid gap-3">
      {/* The Atlas tab already names this view; the heading stays for screen readers only. */}
      <h2 id="origins-heading" className="sr-only">
        Origins, Surnames &amp; Lifespans
      </h2>

      {/* One compact, horizontally scrolling filter row + quiet help */}
      <div className="flex min-w-0 items-start gap-2">
        <InlineFilterRows
          label="Filters"
          categories={filterCategories}
          selected={filterSelection}
          onChange={handleFilterChange}
          onClear={handleClearFilters}
          className="min-w-0 flex-1"
        />
        <HelpToggle label="How to read Origins, Surnames & Lifespans" title="Origins, surnames & lifespans" className="mt-1 shrink-0 pointer-coarse:mt-0">
          <p>
            Birth origins across {report.knownOriginCount} recorded{" "}
            {report.knownOriginCount === 1 ? "birthplace" : "birthplaces"}
            {report.unknownOriginCount > 0 ? ` (${report.unknownOriginCount} unrecorded)` : ""}. Click any slice or bar to inspect matching ancestors.
          </p>
          <p>Surnames group recorded spelling variants together. Click a surname to list every matching ancestor.</p>
          <p>Lifespans and eras count deceased ancestors only; living and unknown-status relatives never contribute dates.</p>
        </HelpToggle>
      </div>

      {/* 1. Ancestral Origins Breakdown — leads the view, chart first */}
      <section aria-labelledby="origins-breakdown-heading" className="grid gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 id="origins-breakdown-heading" className="font-display text-lg font-semibold text-foreground">
            Ancestral Origins Breakdown
          </h3>
          <p className="figure min-w-0 text-xs text-muted-foreground">
            {report.totalPeople} {report.totalPeople === 1 ? "person" : "people"} · {scopeLabel} ·{" "}
            {report.countries.length} {report.countries.length === 1 ? "country" : "countries"} · by{" "}
            {granularity === "countries" ? "country" : "state & region"}
          </p>
        </div>

        {activeBuckets.length === 0 ? (
          <p className="border-y border-dashed border-border-subtle py-4 text-sm text-muted-foreground">
            No recorded birthplaces in this {scope === "ancestors" ? "generation & lineage slice" : "vault"} yet.
            {scope === "ancestors" && report.totalPeople <= 1 && (
              <> Switch Scope to <strong className="text-foreground">Whole vault</strong> or include proposed links to explore unlinked people.</>
            )}
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-center lg:grid-cols-[240px_minmax(0,1fr)]">
            {/* Interactive Donut Chart */}
            <div className="flex flex-col items-center">
              <svg
                viewBox="0 0 220 220"
                role="group"
                aria-label={`Ancestral origins donut chart by ${granularity}: ${activeBuckets.slice(0, 4).map((b) => `${b.label} ${formatShare(b.share)}`).join(", ")}`}
                className="h-44 w-44 max-w-full sm:h-48 sm:w-48 lg:h-52 lg:w-52"
              >
                {donutSlices.map((slice) => {
                  const selected = selectedOriginKey === slice.key;
                  const path = sectorPath(110, 110, 60, selected ? 102 : 96, slice.startAngle, slice.endAngle);
                  return (
                    <path
                      key={slice.key}
                      d={path}
                      fill={slice.color}
                      fillOpacity={selected ? 1 : slice.opacity}
                      stroke="var(--background)"
                      strokeWidth={2}
                      role={slice.isOther ? undefined : "button"}
                      tabIndex={slice.isOther ? undefined : 0}
                      aria-label={`${slice.label}: ${slice.count} (${formatShare(slice.share)})`}
                      className={slice.isOther ? undefined : "cursor-pointer transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-primary"}
                      onClick={() => {
                        if (!slice.isOther) setSelectedOriginKey(selected ? null : slice.key);
                      }}
                      onKeyDown={(event) => {
                        if (!slice.isOther && (event.key === "Enter" || event.key === " ")) {
                          event.preventDefault();
                          setSelectedOriginKey(selected ? null : slice.key);
                        }
                      }}
                    >
                      <title>{`${slice.label}: ${slice.count} (${formatShare(slice.share)})`}</title>
                    </path>
                  );
                })}
                <circle cx={110} cy={110} r={54} fill="var(--background)" />
                <text x={110} y={104} textAnchor="middle" fontSize={22} fontWeight={600} fill="var(--foreground)" className="figure">
                  {selectedOriginBucket ? formatShare(selectedOriginBucket.share) : report.knownOriginCount}
                </text>
                <text x={110} y={124} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)" className="font-sans">
                  {selectedOriginBucket
                    ? selectedOriginBucket.label.length > 15
                      ? `${selectedOriginBucket.label.slice(0, 14)}…`
                      : selectedOriginBucket.label
                    : `known ${report.knownOriginCount === 1 ? "origin" : "origins"}`}
                </text>
              </svg>
            </div>

            {/* Interactive Ranked Bars (hairline rows, no boxes) */}
            <div className="grid gap-0.5">
              {(showAllOrigins ? activeBuckets : activeBuckets.slice(0, 12)).map((bucket, idx) => {
                const fill = originFill(idx);
                const selected = selectedOriginKey === bucket.key;
                const widthPct = `${Math.max(4, Math.round(bucket.share * 100))}%`;
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedOriginKey(selected ? null : bucket.key)}
                    className={`group grid min-h-11 gap-1 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                      selected ? "bg-primary/5 ring-1 ring-primary/40" : "hover:bg-muted/60"
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                      <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                        <span
                          className="inline-block size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: fill, opacity: ORIGIN_OPACITY }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{bucket.label}</span>
                        {granularity === "regions" && bucket.country !== bucket.label && (
                          <span className="truncate text-xs font-normal text-muted-foreground">{bucket.country}</span>
                        )}
                      </span>
                      <span className="figure flex items-center gap-2 text-xs text-muted-foreground">
                        {scope === "ancestors" && lineage === "all" && (bucket.paternalCount > 0 || bucket.maternalCount > 0) && (
                          <span className="hidden text-[11px] sm:inline">
                            <span className="text-line-pat-pat">P {bucket.paternalCount}</span> ·{" "}
                            <span className="text-line-mat-mat">M {bucket.maternalCount}</span>
                          </span>
                        )}
                        <span className="font-semibold text-foreground">{bucket.count}</span>
                        <span>{formatShare(bucket.share)}</span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                        style={{ width: widthPct, backgroundColor: fill, opacity: ORIGIN_OPACITY }}
                      />
                    </div>
                  </button>
                );
              })}

              {activeBuckets.length > 12 && (
                <button
                  type="button"
                  onClick={() => setShowAllOrigins((prev) => !prev)}
                  className="inline-flex min-h-10 items-center justify-start rounded-md px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {showAllOrigins
                    ? "Show top 12 origins"
                    : `Show all ${activeBuckets.length} origins (${activeBuckets.length - 12} more)`}
                </button>
              )}

              {report.unknownOriginCount > 0 && (
                <button
                  type="button"
                  aria-pressed={selectedOriginKey === "__unknown__"}
                  onClick={() => setSelectedOriginKey(selectedOriginKey === "__unknown__" ? null : "__unknown__")}
                  className={`mt-1 flex min-h-10 items-center justify-between gap-2 rounded-md border-t border-dashed border-border-subtle px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                    selectedOriginKey === "__unknown__"
                      ? "bg-primary/5 text-foreground ring-1 ring-primary/40"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <span>Unrecorded birthplace (needs research)</span>
                  <span className="figure">{report.unknownOriginCount}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Selected Origin Ancestor List */}
        {selectedOriginPeople && selectedOriginLabel && (
          <div className="border-l-2 border-primary pl-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-foreground">
                {selectedOriginLabel}{" "}
                <span className="figure text-xs font-normal text-muted-foreground">
                  ({selectedOriginPeople.length} {selectedOriginPeople.length === 1 ? "person" : "people"})
                </span>
              </p>
              <button
                type="button"
                onClick={() => setSelectedOriginKey(null)}
                className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" /> Clear
              </button>
            </div>
            <ul className="mt-1 grid max-h-64 divide-y divide-border-subtle overflow-y-auto sm:grid-cols-2 sm:gap-x-4 sm:divide-y-0">
              {selectedOriginPeople.map((entry) => {
                const lBadge = lineageBadgeText(entry);
                const active = entry.id === selectedId;
                return (
                  <li key={entry.id} className={`flex items-center justify-between gap-2 rounded-md px-1.5 py-1.5 ${active ? "bg-primary/5" : ""}`}>
                    <button
                      type="button"
                      onClick={() => onSelect(entry.id)}
                      onDoubleClick={() => onFocus(entry.id)}
                      className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <p className="truncate text-sm font-medium text-foreground">{entry.name}</p>
                      <p className="figure truncate text-[11px] text-muted-foreground">
                        {privacySafeLifespan(entry.person)}
                        {entry.generation !== null ? ` · Gen ${entry.generation}` : ""}
                        {lBadge ? ` · ${lBadge}` : ""}
                        {entry.edgeProposed ? " · proposed" : ""}
                      </p>
                      {entry.originPlaceText && !entry.person.living && !entry.person.livingStatusUnknown && (
                        <p className="truncate text-[11px] text-muted-foreground">{entry.originPlaceText}</p>
                      )}
                    </button>
                    <SafeLink
                      href={personHref(entry.id)}
                      className="inline-flex min-h-9 shrink-0 items-center rounded-md px-2 text-xs font-medium text-primary hover:bg-muted"
                    >
                      Open →
                    </SafeLink>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Stacked Heritage Bars by Generation */}
        {scope === "ancestors" && generationFilter === null && report.byGeneration.length > 1 && (
          <div className="grid gap-2 border-t border-border-subtle pt-3">
            <p className="text-xs font-medium text-muted-foreground">
              Origin shift by generation ({granularity === "countries" ? "countries" : "states & regions"})
            </p>
            <div className="grid gap-1.5">
              {report.byGeneration.map((genRow) => {
                const slices = granularity === "countries" ? genRow.countrySlices : genRow.regionSlices;
                const denom = Math.max(1, genRow.knownPeople);
                return (
                  <div key={genRow.generation} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[12rem_minmax(0,1fr)_5rem]">
                    <span className="text-xs font-medium text-foreground">{genRow.label}</span>
                    <span className="figure text-[11px] text-muted-foreground sm:order-last sm:text-right">
                      {genRow.knownOrigins}/{genRow.knownPeople} known
                    </span>
                    <div
                      className="col-span-2 flex h-4 w-full overflow-hidden rounded-sm bg-muted/60 sm:col-span-1"
                      role="group"
                      aria-label={`${genRow.label}: ${slices.map((s) => `${s.label} ${s.count}`).join(", ")}${genRow.unknownOrigins ? `, ${genRow.unknownOrigins} unknown` : ""}`}
                    >
                      {slices.map((slice) => {
                        const swatch = originColorByKey.get(slice.key) ?? { fill: "var(--primary)", opacity: 0.55 };
                        const pct = (slice.count / denom) * 100;
                        return (
                          <button
                            key={slice.key}
                            type="button"
                            title={`${slice.label}: ${slice.count} of ${genRow.knownPeople}`}
                            onClick={() => setSelectedOriginKey(selectedOriginKey === slice.key ? null : slice.key)}
                            style={{ width: `${pct}%`, backgroundColor: swatch.fill, opacity: swatch.opacity }}
                            className="h-full border-r border-background/70 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-primary"
                            aria-label={`${genRow.label} · ${slice.label}: ${slice.count}`}
                          />
                        );
                      })}
                      {genRow.unknownOrigins > 0 && (
                        <div
                          title={`Unrecorded: ${genRow.unknownOrigins} of ${genRow.knownPeople}`}
                          style={{ width: `${(genRow.unknownOrigins / denom) * 100}%` }}
                          className="h-full bg-muted"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 2. Surname & Spelling-Variant Explorer */}
      <section aria-labelledby="surnames-heading" className="grid gap-3 border-t border-border-subtle pt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-baseline gap-x-3">
            <h3 id="surnames-heading" className="font-display text-lg font-semibold text-foreground">
              Surname &amp; Spelling-Variant Explorer
            </h3>
            <span className="figure shrink-0 whitespace-nowrap text-xs text-muted-foreground">
              {report.surnames.length} {report.surnames.length === 1 ? "cluster" : "clusters"}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <label htmlFor="surname-filter-input" className="sr-only">Filter surnames or spelling variants</label>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                id="surname-filter-input"
                type="search"
                value={surnameQuery}
                onChange={(event) => setSurnameQuery(event.target.value)}
                placeholder="Filter surnames…"
                className="min-h-10 w-44 rounded-md border border-border bg-surface-1 pl-8 pr-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary"
              />
            </div>
            {hasAnyVariants && (
              <button
                type="button"
                aria-pressed={variantsOnly}
                onClick={() => setVariantsOnly((v) => !v)}
                className={`min-h-10 rounded-full border px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary ${
                  variantsOnly
                    ? "border-annotation bg-annotation-surface text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                With spelling variants
              </button>
            )}
          </div>
        </div>

        {visibleSurnames.length === 0 ? (
          <p className="border-y border-dashed border-border-subtle py-4 text-sm text-muted-foreground">
            {report.surnames.length === 0
              ? "No recorded surnames in this scope yet."
              : "No surnames or spelling variants match that filter."}
          </p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {/* Frequency Bars */}
            <div className="grid max-h-96 content-start gap-0.5 overflow-y-auto pr-1">
              {(showAllSurnames ? visibleSurnames : visibleSurnames.slice(0, 40)).map((cluster, idx) => {
                const selected = selectedSurnameId === cluster.id;
                const widthPct = `${Math.max(8, Math.round((cluster.count / maxSurnameCount) * 100))}%`;
                const fill = originFill(idx);
                return (
                  <button
                    key={cluster.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedSurnameId(selected ? null : cluster.id)}
                    className={`grid min-h-11 gap-1 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                      selected ? "bg-primary/5 ring-1 ring-primary/40" : "hover:bg-muted/60"
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium text-foreground">{cluster.primaryLabel}</span>
                      <span className="figure flex items-center gap-2 text-xs text-muted-foreground">
                        {cluster.generations.length > 0 && (
                          <span className="text-[11px]">
                            Gen {cluster.generations[0]}
                            {cluster.generations.length > 1 ? `–${cluster.generations[cluster.generations.length - 1]}` : ""}
                          </span>
                        )}
                        <span className="font-semibold text-foreground">{cluster.count}</span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full"
                        style={{ width: widthPct, backgroundColor: fill, opacity: ORIGIN_OPACITY }}
                      />
                    </div>
                    {cluster.variants.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span className="font-mono text-[10px] text-muted-foreground">Variants:</span>
                        {cluster.variants.slice(0, 6).map((variant) => (
                          <span
                            key={variant}
                            className="rounded-full border border-accent/50 bg-annotation-surface px-1.5 py-0.5 font-mono text-[10px] text-annotation"
                          >
                            {variant}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
              {visibleSurnames.length > 40 && (
                <button
                  type="button"
                  onClick={() => setShowAllSurnames((prev) => !prev)}
                  className="inline-flex min-h-10 items-center justify-start rounded-md px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {showAllSurnames
                    ? "Show top 40 surnames"
                    : `Show all ${visibleSurnames.length} surnames (${visibleSurnames.length - 40} more)`}
                </button>
              )}
              {report.unnamedSurnameCount > 0 && (
                <p className="text-xs text-muted-foreground">
                  {report.unnamedSurnameCount} {report.unnamedSurnameCount === 1 ? "person has" : "people have"} no recorded surname.
                </p>
              )}
            </div>

            {/* Selected Surname Ancestor List */}
            <div className="border-t border-border-subtle pt-3 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
              {selectedSurname ? (
                <div className="grid gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle pb-2.5">
                    <div>
                      <h4 className="font-display text-lg font-semibold text-foreground">{selectedSurname.primaryLabel}</h4>
                      <p className="figure text-xs text-muted-foreground">
                        {selectedSurname.count} {selectedSurname.count === 1 ? "ancestor" : "ancestors"}
                        {selectedSurname.earliestYear !== null && (
                          <>
                            {" "}· deceased births {selectedSurname.earliestYear}
                            {selectedSurname.latestYear !== null && selectedSurname.latestYear !== selectedSurname.earliestYear
                              ? `–${selectedSurname.latestYear}`
                              : ""}
                          </>
                        )}
                      </p>
                      {selectedSurname.variants.length > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Grouped spellings:{" "}
                          <span className="font-mono text-foreground">{selectedSurname.variants.join(", ")}</span>
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedSurnameId(null)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-3.5" aria-hidden="true" /> Clear
                    </button>
                  </div>
                  <ul className="grid max-h-72 divide-y divide-border-subtle overflow-y-auto">
                    {selectedSurname.people.map((entry) => {
                      const active = entry.id === selectedId;
                      const lBadge = lineageBadgeText(entry);
                      return (
                        <li
                          key={entry.id}
                          className={`flex items-center justify-between gap-2 rounded-md px-1.5 py-1.5 ${active ? "bg-primary/5" : ""}`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelect(entry.id)}
                            onDoubleClick={() => onFocus(entry.id)}
                            className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            <p className="truncate text-sm font-medium text-foreground">{entry.name}</p>
                            <p className="figure truncate text-[11px] text-muted-foreground">
                              {privacySafeLifespan(entry.person)}
                              {entry.generation !== null ? ` · Gen ${entry.generation}` : ""}
                              {lBadge ? ` · ${lBadge}` : ""}
                            </p>
                            {entry.person.spellingVariants.length > 0 && (
                              <p className="truncate text-[11px] text-annotation">
                                Recorded variants: {entry.person.spellingVariants.join(", ")}
                              </p>
                            )}
                          </button>
                          <SafeLink
                            href={personHref(entry.id)}
                            className="inline-flex min-h-9 shrink-0 items-center rounded-md px-2 text-xs font-medium text-primary hover:bg-muted"
                          >
                            Open →
                          </SafeLink>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className="flex h-full min-h-24 flex-col items-center justify-center gap-2 p-3 text-center text-sm text-muted-foreground lg:min-h-40">
                  <Users className="size-5 text-muted-foreground" aria-hidden="true" />
                  <p>Select a surname bar to inspect its spelling variants and list every matching ancestor.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 3. Lifespan & Era Distribution (Strictly Deceased Only) */}
      <section aria-labelledby="lifespans-heading" className="grid gap-3 border-t border-border-subtle pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="lifespans-heading" className="font-display text-lg font-semibold text-foreground">
            Lifespan &amp; Era Distribution
          </h3>
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-evidence">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Deceased only
            {report.lifespans.excludedLivingCount > 0 && (
              <span className="figure text-[11px] font-normal text-muted-foreground">
                · {report.lifespans.excludedLivingCount} living/unknown excluded
              </span>
            )}
          </p>
        </div>

        {/* Summary KPI Strip */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          {[
            {
              label: "Average lifespan",
              value: report.lifespans.averageLifespan !== null ? `${report.lifespans.averageLifespan} yrs` : "—",
            },
            {
              label: "Median lifespan",
              value: report.lifespans.medianLifespan !== null ? `${report.lifespans.medianLifespan} yrs` : "—",
            },
            {
              label: "Age range",
              value:
                report.lifespans.minLifespan !== null && report.lifespans.maxLifespan !== null
                  ? `${report.lifespans.minLifespan}–${report.lifespans.maxLifespan} yrs`
                  : "—",
            },
            {
              label: "Complete vital spans",
              value: `${report.lifespans.knownLifespanCount} / ${report.lifespans.deceasedCount}`,
            },
          ].map((stat) => (
            <div key={stat.label} className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">{stat.label}</dt>
              <dd className="figure text-lg font-semibold text-foreground">{stat.value}</dd>
            </div>
          ))}
        </dl>

        {report.lifespans.anomalousDateCount > 0 && (
          <p className="text-xs text-annotation">
            {report.lifespans.anomalousDateCount} deceased{" "}
            {report.lifespans.anomalousDateCount === 1 ? "person has" : "people have"} an implausible birth/death span (negative or &gt;120 years) and{" "}
            {report.lifespans.anomalousDateCount === 1 ? "was" : "were"} excluded from lifespan averages.
          </p>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Birth Decades Histogram */}
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-foreground">Birth Decades (Deceased)</h4>
            {report.lifespans.birthDecades.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">No deceased birth years recorded in this scope yet.</p>
            ) : (
              <div className="mt-3 grid gap-2">
                <div
                  className="flex h-36 items-end gap-1 border-b border-border-subtle pb-1"
                  role="img"
                  aria-label={`Deceased birth decades histogram from ${report.lifespans.birthDecades[0].label} to ${report.lifespans.birthDecades[report.lifespans.birthDecades.length - 1].label}`}
                >
                  {report.lifespans.birthDecades.map((bucket) => {
                    const heightPct = bucket.count === 0 ? 0 : Math.max(8, Math.round((bucket.count / maxDecadeCount) * 100));
                    return (
                      <div key={bucket.decade} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                        {bucket.count > 0 && (
                          <span className="figure text-[10px] text-muted-foreground">{bucket.count}</span>
                        )}
                        <div
                          title={`${bucket.label}: ${bucket.count} deceased`}
                          style={{ height: `${heightPct}%` }}
                          className={`w-full rounded-t-sm ${bucket.count > 0 ? "bg-line-mat-pat/80" : "bg-transparent"}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="figure flex justify-between text-[10px] text-muted-foreground">
                  <span>{report.lifespans.birthDecades[0].label}</span>
                  {report.lifespans.birthDecades.length > 2 && (
                    <span>{report.lifespans.birthDecades[Math.floor(report.lifespans.birthDecades.length / 2)].label}</span>
                  )}
                  <span>{report.lifespans.birthDecades[report.lifespans.birthDecades.length - 1].label}</span>
                </div>
              </div>
            )}
          </div>

          {/* Ages at Death Histogram */}
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-foreground">Age at Death</h4>
            {report.lifespans.knownLifespanCount === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">Add both birth and death years on deceased ancestors to see age-at-death distribution.</p>
            ) : (
              <div className="mt-3 grid gap-2">
                <div
                  className="flex h-36 items-end gap-1.5 border-b border-border-subtle pb-1"
                  role="img"
                  aria-label={`Age at death histogram across ${report.lifespans.knownLifespanCount} deceased ancestors`}
                >
                  {report.lifespans.ageBuckets.map((bucket) => {
                    const heightPct = bucket.count === 0 ? 0 : Math.max(8, Math.round((bucket.count / maxAgeCount) * 100));
                    return (
                      <div key={bucket.id} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                        {bucket.count > 0 && (
                          <span className="figure text-[10px] text-muted-foreground">{bucket.count}</span>
                        )}
                        <div
                          title={`Age ${bucket.label}: ${bucket.count} deceased`}
                          style={{ height: `${heightPct}%` }}
                          className={`w-full rounded-t-sm ${bucket.count > 0 ? "bg-line-pat-pat/80" : "bg-muted/40"}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="figure grid grid-cols-10 gap-1 text-center text-[10px] text-muted-foreground">
                  {report.lifespans.ageBuckets.map((bucket) => (
                    <span key={bucket.id} className="truncate">{bucket.label}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Average Lifespan Across Historical Eras */}
        {report.lifespans.eraAverages.length > 0 && (
          <div className="border-t border-border-subtle pt-3">
            <h4 className="text-sm font-semibold text-foreground">Average Lifespan Across Eras</h4>
            <div className="mt-3 grid gap-2">
              {report.lifespans.eraAverages.map((era) => {
                const widthPct = `${Math.max(8, Math.round((era.averageAge / Math.max(100, maxEraAge)) * 100))}%`;
                return (
                  <div key={era.id} className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)_9.5rem] sm:items-center sm:gap-3">
                    <span className="figure text-xs text-foreground">{era.label}</span>
                    <div className="h-4 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-line-pat-mat/80"
                        style={{ width: widthPct }}
                        title={`${era.label}: average ${era.averageAge} yrs (${era.count} deceased)`}
                      />
                    </div>
                    <span className="figure text-xs text-muted-foreground sm:text-right">
                      <strong className="text-foreground">{era.averageAge} yrs</strong> · n={era.count} ({era.minAge}–{era.maxAge})
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </section>
  );
}
