"use client";

import { useMemo, useState } from "react";
import { BookOpen, Globe2, Hourglass, Search, ShieldCheck, Users, X } from "lucide-react";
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
import { personHref, Segmented, type AtlasViewProps } from "./AtlasParts";
import { categoricalSwatch } from "./palette";

type OriginGranularity = "countries" | "regions";

const SCOPE_OPTIONS: readonly { value: OriginScope; label: string }[] = [
  { value: "ancestors", label: "Ancestors (Gen 1–6)" },
  { value: "vault", label: "Whole vault" },
];

const LINEAGE_OPTIONS: readonly { value: OriginLineageFilter; label: string }[] = [
  { value: "all", label: "All lines" },
  { value: "paternal", label: "Paternal" },
  { value: "maternal", label: "Maternal" },
];

const GRANULARITY_OPTIONS: readonly { value: OriginGranularity; label: string }[] = [
  { value: "countries", label: "Countries" },
  { value: "regions", label: "States & Regions" },
];

const MAX_DONUT_SLICES = 8;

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
  const [scope, setScope] = useState<OriginScope>("ancestors");
  const [lineage, setLineage] = useState<OriginLineageFilter>("all");
  const [generationFilter, setGenerationFilter] = useState<number | null>(null);
  const [granularity, setGranularity] = useState<OriginGranularity>("regions");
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
    }[] = top.map((bucket, idx) => {
      const swatch = categoricalSwatch(idx);
      return {
        key: bucket.key,
        label: bucket.label,
        count: bucket.count,
        share: bucket.share,
        color: swatch.fill,
        opacity: Math.min(0.88, swatch.opacity + 0.34),
      };
    });
    if (tail.length > 0) {
      const otherCount = tail.reduce((sum, b) => sum + b.count, 0);
      const otherShare = report.knownOriginCount > 0 ? otherCount / report.knownOriginCount : 0;
      items.push({
        key: "__other__",
        label: `Other (${tail.length})`,
        count: otherCount,
        share: otherShare,
        color: "var(--muted-foreground)",
        opacity: 0.45,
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
      const swatch = categoricalSwatch(idx);
      map.set(bucket.key, { fill: swatch.fill, opacity: Math.min(0.85, swatch.opacity + 0.32) });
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

  return (
    <section aria-labelledby="origins-heading" className="grid gap-5">
      {/* Header & scope/lineage controls */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="origins-heading" className="font-display text-2xl font-semibold text-foreground">
            Origins, Surnames &amp; Lifespans
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">{report.totalPeople}</span>{" "}
            {report.totalPeople === 1 ? "person" : "people"} in view ·{" "}
            <span className="font-mono tabular-nums text-foreground">{report.countries.length}</span>{" "}
            {report.countries.length === 1 ? "country" : "countries"} ·{" "}
            <span className="font-mono tabular-nums text-foreground">{report.surnames.length}</span>{" "}
            {report.surnames.length === 1 ? "surname cluster" : "surname clusters"}
            {report.lifespans.averageLifespan !== null && (
              <>
                {" "}· avg deceased lifespan{" "}
                <span className="font-mono tabular-nums text-foreground">{report.lifespans.averageLifespan} yrs</span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Scope"
            value={scope}
            options={SCOPE_OPTIONS}
            onChange={(next) => {
              setScope(next);
              setSelectedOriginKey(null);
              setSelectedSurnameId(null);
            }}
          />
          {scope === "ancestors" && (
            <Segmented
              label="Lineage"
              value={lineage}
              options={LINEAGE_OPTIONS}
              onChange={(next) => {
                setLineage(next);
                if (next !== "all" && generationFilter === 1) setGenerationFilter(null);
                setSelectedOriginKey(null);
              }}
            />
          )}
        </div>
      </header>

      {/* Generation filter strip (Gen 1–6) */}
      {scope === "ancestors" && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by generation">
          <button
            type="button"
            aria-pressed={generationFilter === null}
            onClick={() => setGenerationFilter(null)}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
              generationFilter === null
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            All Gen 1–{report.maxGenerations}
          </button>
          {report.generationCounts.map((row) => {
            const active = generationFilter === row.generation;
            const disabled = row.count === 0;
            return (
              <button
                key={row.generation}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => setGenerationFilter(active ? null : row.generation)}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45 ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-foreground hover:bg-muted"
                }`}
              >
                <span>Gen {row.generation}</span>
                <span className={`font-mono text-[11px] ${active ? "text-primary-foreground/85" : "text-muted-foreground"}`}>
                  {row.count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* 1. Ancestral Origins Breakdown */}
      <section aria-labelledby="origins-breakdown-heading" className="folio-tray grid gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Globe2 className="size-5 text-primary" aria-hidden="true" />
            <div>
              <h3 id="origins-breakdown-heading" className="font-display text-xl font-semibold text-foreground">
                Ancestral Origins Breakdown
              </h3>
              <p className="text-xs text-muted-foreground">
                Birth origins across {report.knownOriginCount} recorded{" "}
                {report.knownOriginCount === 1 ? "birthplace" : "birthplaces"}
                {report.unknownOriginCount > 0 ? ` (${report.unknownOriginCount} unrecorded)` : ""}. Click any slice or bar to inspect matching ancestors.
              </p>
            </div>
          </div>
          <Segmented
            label="Group by"
            value={granularity}
            options={GRANULARITY_OPTIONS}
            onChange={(next) => {
              setGranularity(next);
              setSelectedOriginKey(null);
            }}
          />
        </div>

        {activeBuckets.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-5 text-sm text-muted-foreground">
            No recorded birthplaces in this {scope === "ancestors" ? "generation & lineage slice" : "vault"} yet.
            {scope === "ancestors" && report.totalPeople <= 1 && (
              <> Switch to <strong className="text-foreground">Whole vault</strong> or include proposed links to explore unlinked people.</>
            )}
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)] lg:items-center">
            {/* Interactive Donut Chart */}
            <div className="flex flex-col items-center">
              <svg
                viewBox="0 0 220 220"
                role="group"
                aria-label={`Ancestral origins donut chart by ${granularity}: ${activeBuckets.slice(0, 4).map((b) => `${b.label} ${formatShare(b.share)}`).join(", ")}`}
                className="h-52 w-52 max-w-full"
              >
                {donutSlices.map((slice) => {
                  const selected = selectedOriginKey === slice.key;
                  const path = sectorPath(110, 110, 60, selected ? 102 : 96, slice.startAngle, slice.endAngle);
                  return (
                    <path
                      key={slice.key}
                      d={path}
                      fill={slice.color}
                      fillOpacity={selected ? Math.min(1, slice.opacity + 0.14) : slice.opacity}
                      stroke="var(--card)"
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
                <circle cx={110} cy={110} r={54} fill="var(--card)" />
                <text x={110} y={104} textAnchor="middle" fontSize={22} fontWeight={600} fill="var(--foreground)" className="font-mono tabular-nums">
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

            {/* Interactive Ranked Bars */}
            <div className="grid gap-2">
              {(showAllOrigins ? activeBuckets : activeBuckets.slice(0, 12)).map((bucket, idx) => {
                const swatch = categoricalSwatch(idx);
                const selected = selectedOriginKey === bucket.key;
                const widthPct = `${Math.max(4, Math.round(bucket.share * 100))}%`;
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedOriginKey(selected ? null : bucket.key)}
                    className={`group grid min-h-11 gap-1 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                      selected ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/60"
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="flex items-center gap-2 font-medium text-foreground">
                        <span
                          className="inline-block size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: swatch.fill, opacity: Math.min(0.9, swatch.opacity + 0.36) }}
                          aria-hidden="true"
                        />
                        <span>{bucket.label}</span>
                        {granularity === "regions" && bucket.country !== bucket.label && (
                          <span className="text-xs font-normal text-muted-foreground">{bucket.country}</span>
                        )}
                      </span>
                      <span className="flex items-center gap-2 font-mono text-xs tabular-nums text-muted-foreground">
                        {scope === "ancestors" && lineage === "all" && (bucket.paternalCount > 0 || bucket.maternalCount > 0) && (
                          <span className="hidden sm:inline text-[11px]">
                            P:{bucket.paternalCount} · M:{bucket.maternalCount}
                          </span>
                        )}
                        <span className="font-semibold text-foreground">{bucket.count}</span>
                        <span>{formatShare(bucket.share)}</span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: widthPct,
                          backgroundColor: swatch.fill,
                          opacity: Math.min(0.9, swatch.opacity + 0.36),
                        }}
                      />
                    </div>
                  </button>
                );
              })}

              {activeBuckets.length > 12 && (
                <button
                  type="button"
                  onClick={() => setShowAllOrigins((prev) => !prev)}
                  className="inline-flex min-h-10 items-center justify-center rounded-md border border-border bg-card px-3 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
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
                  className={`flex min-h-10 items-center justify-between gap-2 rounded-md border border-dashed px-3 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                    selectedOriginKey === "__unknown__"
                      ? "border-primary bg-primary/5 text-foreground"
                      : "border-border bg-card/60 text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <span>Unrecorded birthplace (needs research)</span>
                  <span className="font-mono tabular-nums">{report.unknownOriginCount}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Stacked Heritage Bars by Generation */}
        {scope === "ancestors" && generationFilter === null && report.byGeneration.length > 1 && (
          <div className="grid gap-2 border-t border-border pt-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
              Origin shift by generation ({granularity === "countries" ? "countries" : "states & regions"})
            </p>
            <div className="grid gap-2">
              {report.byGeneration.map((genRow) => {
                const slices = granularity === "countries" ? genRow.countrySlices : genRow.regionSlices;
                const denom = Math.max(1, genRow.knownPeople);
                return (
                  <div key={genRow.generation} className="grid gap-1 sm:grid-cols-[12rem_minmax(0,1fr)_5rem] sm:items-center sm:gap-3">
                    <span className="text-xs font-medium text-foreground">{genRow.label}</span>
                    <div
                      className="flex h-5 w-full overflow-hidden rounded-md border border-border bg-muted/50"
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
                            className="h-full border-r border-card/70 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-primary"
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
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground sm:text-right">
                      {genRow.knownOrigins}/{genRow.knownPeople} known
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Selected Origin Ancestor List */}
        {selectedOriginPeople && selectedOriginLabel && (
          <div className="rounded-lg border border-primary/40 bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
              <p className="text-sm font-semibold text-foreground">
                {selectedOriginLabel}{" "}
                <span className="font-mono text-xs font-normal text-muted-foreground">
                  ({selectedOriginPeople.length} {selectedOriginPeople.length === 1 ? "person" : "people"})
                </span>
              </p>
              <button
                type="button"
                onClick={() => setSelectedOriginKey(null)}
                className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" /> Clear
              </button>
            </div>
            <ul className="mt-2 grid max-h-64 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {selectedOriginPeople.map((entry) => {
                const lBadge = lineageBadgeText(entry);
                const active = entry.id === selectedId;
                return (
                  <li key={entry.id} className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 ${active ? "border-primary bg-primary/5" : "border-border bg-card"}`}>
                    <button
                      type="button"
                      onClick={() => onSelect(entry.id)}
                      onDoubleClick={() => onFocus(entry.id)}
                      className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <p className="truncate text-sm font-medium text-foreground">{entry.name}</p>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">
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
                      className="inline-flex min-h-9 shrink-0 items-center rounded-md border border-border px-2 text-xs font-medium text-primary hover:bg-muted"
                    >
                      Open →
                    </SafeLink>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      {/* 2. Surname & Spelling-Variant Explorer */}
      <section aria-labelledby="surnames-heading" className="folio-tray grid gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <BookOpen className="size-5 text-primary" aria-hidden="true" />
            <div>
              <h3 id="surnames-heading" className="font-display text-xl font-semibold text-foreground">
                Surname &amp; Spelling-Variant Explorer
              </h3>
              <p className="text-xs text-muted-foreground">
                Surnames flowing through your tree, grouping recorded spelling variants together. Click any surname to highlight matching ancestors.
              </p>
            </div>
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
                className="min-h-10 w-44 rounded-md border border-input bg-card pl-8 pr-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary"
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
          <p className="rounded-lg border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">
            {report.surnames.length === 0
              ? "No recorded surnames in this scope yet."
              : "No surnames or spelling variants match that filter."}
          </p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {/* Frequency Bars */}
            <div className="grid max-h-96 content-start gap-2 overflow-y-auto pr-1">
              {(showAllSurnames ? visibleSurnames : visibleSurnames.slice(0, 40)).map((cluster, idx) => {
                const selected = selectedSurnameId === cluster.id;
                const widthPct = `${Math.max(8, Math.round((cluster.count / maxSurnameCount) * 100))}%`;
                const swatch = categoricalSwatch(idx);
                return (
                  <button
                    key={cluster.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedSurnameId(selected ? null : cluster.id)}
                    className={`grid min-h-11 gap-1.5 rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                      selected ? "border-primary bg-primary/5 ring-1 ring-primary/40" : "border-border bg-card hover:bg-muted/60"
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium text-foreground">{cluster.primaryLabel}</span>
                      <span className="flex items-center gap-2 font-mono text-xs tabular-nums text-muted-foreground">
                        {cluster.generations.length > 0 && (
                          <span className="text-[11px]">
                            Gen {cluster.generations[0]}
                            {cluster.generations.length > 1 ? `–${cluster.generations[cluster.generations.length - 1]}` : ""}
                          </span>
                        )}
                        <span className="font-semibold text-foreground">{cluster.count}</span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full"
                        style={{ width: widthPct, backgroundColor: swatch.fill, opacity: Math.min(0.9, swatch.opacity + 0.35) }}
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
                  className="inline-flex min-h-10 items-center justify-center rounded-md border border-border bg-card px-3 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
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
            <div className="rounded-lg border border-border bg-card p-3.5">
              {selectedSurname ? (
                <div className="grid gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-2.5">
                    <div>
                      <h4 className="font-display text-lg font-semibold text-foreground">{selectedSurname.primaryLabel}</h4>
                      <p className="font-mono text-xs text-muted-foreground">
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
                      className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-muted"
                    >
                      <X className="size-3.5" aria-hidden="true" /> Clear
                    </button>
                  </div>
                  <ul className="grid max-h-72 gap-1.5 overflow-y-auto">
                    {selectedSurname.people.map((entry) => {
                      const active = entry.id === selectedId;
                      const lBadge = lineageBadgeText(entry);
                      return (
                        <li
                          key={entry.id}
                          className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 ${
                            active ? "border-primary bg-primary/5" : "border-border bg-card"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelect(entry.id)}
                            onDoubleClick={() => onFocus(entry.id)}
                            className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            <p className="truncate text-sm font-medium text-foreground">{entry.name}</p>
                            <p className="truncate font-mono text-[11px] text-muted-foreground">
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
                            className="inline-flex min-h-9 shrink-0 items-center rounded-md border border-border px-2 text-xs font-medium text-primary hover:bg-muted"
                          >
                            Open →
                          </SafeLink>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
                  <Users className="size-5 text-muted-foreground" aria-hidden="true" />
                  <p>Select a surname bar to inspect its spelling variants and list every matching ancestor.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 3. Lifespan & Era Distribution (Strictly Deceased Only) */}
      <section aria-labelledby="lifespans-heading" className="folio-tray grid gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Hourglass className="size-5 text-primary" aria-hidden="true" />
            <div>
              <h3 id="lifespans-heading" className="font-display text-xl font-semibold text-foreground">
                Lifespan &amp; Era Distribution
              </h3>
              <p className="text-xs text-muted-foreground">
                Birth decades, ages at death and average lifespan across eras — strictly deceased ancestors only.
              </p>
            </div>
          </div>
          <p className="inline-flex items-center gap-1.5 rounded-full border border-evidence/40 bg-evidence-surface px-3 py-1 text-xs font-medium text-evidence">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Deceased only
            {report.lifespans.excludedLivingCount > 0 && (
              <span className="font-mono text-[11px]">
                · {report.lifespans.excludedLivingCount} living/unknown excluded
              </span>
            )}
          </p>
        </div>

        {/* Summary KPI Strip */}
        <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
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
            <div key={stat.label} className="rounded-lg border border-border bg-card px-3 py-2.5">
              <dt className="text-[11px] text-muted-foreground">{stat.label}</dt>
              <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-foreground">{stat.value}</dd>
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
          <div className="rounded-lg border border-border bg-card p-3.5">
            <h4 className="text-sm font-semibold text-foreground">Birth Decades (Deceased)</h4>
            {report.lifespans.birthDecades.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">No deceased birth years recorded in this scope yet.</p>
            ) : (
              <div className="mt-3 grid gap-2">
                <div
                  className="flex h-36 items-end gap-1 border-b border-border pb-1"
                  role="img"
                  aria-label={`Deceased birth decades histogram from ${report.lifespans.birthDecades[0].label} to ${report.lifespans.birthDecades[report.lifespans.birthDecades.length - 1].label}`}
                >
                  {report.lifespans.birthDecades.map((bucket) => {
                    const heightPct = bucket.count === 0 ? 0 : Math.max(8, Math.round((bucket.count / maxDecadeCount) * 100));
                    return (
                      <div key={bucket.decade} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                        {bucket.count > 0 && (
                          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{bucket.count}</span>
                        )}
                        <div
                          title={`${bucket.label}: ${bucket.count} deceased`}
                          style={{ height: `${heightPct}%` }}
                          className={`w-full rounded-t-sm ${bucket.count > 0 ? "bg-primary/75" : "bg-transparent"}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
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
          <div className="rounded-lg border border-border bg-card p-3.5">
            <h4 className="text-sm font-semibold text-foreground">Age at Death</h4>
            {report.lifespans.knownLifespanCount === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">Add both birth and death years on deceased ancestors to see age-at-death distribution.</p>
            ) : (
              <div className="mt-3 grid gap-2">
                <div
                  className="flex h-36 items-end gap-1.5 border-b border-border pb-1"
                  role="img"
                  aria-label={`Age at death histogram across ${report.lifespans.knownLifespanCount} deceased ancestors`}
                >
                  {report.lifespans.ageBuckets.map((bucket) => {
                    const heightPct = bucket.count === 0 ? 0 : Math.max(8, Math.round((bucket.count / maxAgeCount) * 100));
                    return (
                      <div key={bucket.id} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                        {bucket.count > 0 && (
                          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{bucket.count}</span>
                        )}
                        <div
                          title={`Age ${bucket.label}: ${bucket.count} deceased`}
                          style={{ height: `${heightPct}%` }}
                          className={`w-full rounded-t-sm ${bucket.count > 0 ? "bg-evidence/75" : "bg-muted/40"}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="grid grid-cols-10 gap-1 text-center font-mono text-[10px] text-muted-foreground">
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
          <div className="rounded-lg border border-border bg-card p-3.5">
            <h4 className="text-sm font-semibold text-foreground">Average Lifespan Across Eras</h4>
            <div className="mt-3 grid gap-2">
              {report.lifespans.eraAverages.map((era) => {
                const widthPct = `${Math.max(8, Math.round((era.averageAge / Math.max(100, maxEraAge)) * 100))}%`;
                return (
                  <div key={era.id} className="grid gap-1 sm:grid-cols-[8rem_minmax(0,1fr)_9.5rem] sm:items-center sm:gap-3">
                    <span className="font-mono text-xs text-foreground">{era.label}</span>
                    <div className="h-4 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-accent/80"
                        style={{ width: widthPct }}
                        title={`${era.label}: average ${era.averageAge} yrs (${era.count} deceased)`}
                      />
                    </div>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground sm:text-right">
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
