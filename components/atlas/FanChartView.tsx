"use client";

import { useMemo, useRef, useState } from "react";
import { HelpToggle, TrustGlyph } from "@/components/design";
import {
  LIVING_REDACTED_SWATCH,
  buildFanChartExportSvg,
  buildFanExportLegend,
  chartExportFilename,
  countLivingInPeople,
  downloadSvgFile,
  isEvidenceSensitiveFanLens,
  isPrivacyGatedPerson,
  printSvgMarkup,
  resolveExportColor,
} from "@/lib/atlas/chartExport";
import { buildFanChartArcs, FAN_LENSES, PROOF_STATE_LABELS, type FanArc, type FanLens } from "@/lib/atlas/family";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
import { sectorLabel, sectorPath } from "@/lib/atlas/geometry";
import { evaluateYearLens, yearLensPersonPhrase } from "@/lib/atlas/yearLens";
import { ChartOptions, Segmented, compactLifespan, linkScopeLabel, type AtlasViewProps } from "./AtlasParts";
import {
  CHART_PRINT_CSS,
  HEIRLOOM_PROVENANCE,
  ChartExportControls,
  buildHeirloomPosterSvg,
  heirloomFilename,
  heirloomKeyEntries,
  heirloomSubtitle,
  heirloomTitle,
} from "./ChartExportControls";
import { LINEAGE_BRANCHES, hasConflict, lensSwatch, lineageOf, lineageSwatch, treeStroke, treeTrust, type Swatch } from "./palette";
import { fitAspectRatio, treeLegend } from "./PedigreeView";
import { ZoomPanSvg } from "./ZoomPanSvg";

const GENERATION_OPTIONS = [3, 4, 5, 6].map((value) => ({ value, label: String(value) }));
const SPAN_OPTIONS = [
  { value: 180 as const, label: "Half" },
  { value: 360 as const, label: "Full" },
];
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Average glyph width as a share of font size (sans / mono), used to fit labels to their wedge. */
const SANS_CH = 0.58;
const MONO_CH = 0.62;

/** Radial label for rings 3+: "J. Surname" when it fits the ring depth, else the surname, clipped to fit. */
function arcLabel(arc: FanArc, fontSize: number): string {
  const person = arc.person;
  if (!person) return "";
  if (arc.generation <= 1) return clip(personName(person), 18);
  const max = Math.max(3, Math.floor((arc.outerRadius - arc.innerRadius - 6) / (fontSize * SANS_CH)));
  const initialled = `${person.given.charAt(0)}. ${person.surname}`.trim();
  if (arc.generation <= 3 && person.given && person.surname && initialled.length <= max) return initialled;
  return clip(person.surname || person.given, max);
}

/** Is (x, y) inside this annular sector? Angles: 0 at twelve o'clock, clockwise. */
function insideArc(arc: FanArc, cx: number, cy: number, x: number, y: number): boolean {
  const r = Math.hypot(x - cx, y - cy);
  if (r < arc.innerRadius || r > arc.outerRadius) return false;
  if (arc.endAngle - arc.startAngle >= 359.99) return true;
  const angle = (Math.atan2(x - cx, cy - y) * 180) / Math.PI;
  return angle >= arc.startAngle - 0.01 && angle <= arc.endAngle + 0.01;
}

/**
 * One horizontal label line fitted to the wedge: centred in the free run of the
 * sector at height `y` and clipped to what fits, so names never spill into the
 * neighbouring wedge or past the ring.
 */
function fitLine(arc: FanArc, cx: number, cy: number, x0: number, y: number, text: string | string[], fontSize: number, charWidth = SANS_CH) {
  if (!insideArc(arc, cx, cy, x0, y)) return null;
  let left = x0;
  let right = x0;
  while (left > x0 - 2 * arc.outerRadius && insideArc(arc, cx, cy, left - 1, y)) left -= 1;
  while (right < x0 + 2 * arc.outerRadius && insideArc(arc, cx, cy, right + 1, y)) right += 1;
  const max = Math.floor((right - left - 8) / (fontSize * charWidth));
  if (max < 3) return null;
  // Prefer the first wording that fits whole; clip the last one only as a fallback.
  const options = Array.isArray(text) ? text : [text];
  const whole = options.find((option) => option.length <= max);
  return { x: Math.round((left + right) / 2), text: whole ?? clip(options[options.length - 1], max) };
}

/** Name + years for the focus disc and the parents' ring, each line fitted to its wedge. */
function FittedLabel({ arc, cx, cy, x0, y0, fontSize }: { arc: FanArc; cx: number; cy: number; x0: number; y0: number; fontSize: number }) {
  const person = arc.person!;
  const given = person.given || "Unnamed";
  const lines = [
    { text: given, dy: -15, size: fontSize, mono: false },
    { text: person.surname, dy: 0, size: fontSize, mono: false },
    { text: [compactLifespan(person), person.birthYear !== null ? `b. ${person.birthYear}` : compactLifespan(person)], dy: 14, size: 10, mono: true },
  ];
  return (
    <text textAnchor="middle" fontWeight={600} fill="var(--foreground)" className="pointer-events-none font-sans">
      {lines.map((line, i) => {
        const fitted = line.text.length ? fitLine(arc, cx, cy, x0, y0 + line.dy, line.text, line.size, line.mono ? MONO_CH : SANS_CH) : null;
        if (!fitted) return null;
        return (
          <tspan key={i} x={fitted.x} y={y0 + line.dy} fontSize={line.size} fontWeight={line.mono ? 400 : undefined} fill={line.mono ? "var(--muted-foreground)" : undefined} className={line.mono ? "font-mono" : undefined}>
            {fitted.text}
          </tspan>
        );
      })}
    </text>
  );
}

/** On screen, the Generations lens tints each wedge by its grandparental line. */
function screenSwatch(arc: FanArc, lens: FanLens, legendIndex: Map<string, number>): Swatch {
  if (lens === "generation" && arc.person) {
    const lineage = lineageSwatch(arc.ahnentafel, arc.generation);
    if (lineage) return lineage;
  }
  return lensSwatch(arc.lens.key, legendIndex.get(arc.lens.key) ?? 0);
}

function arcTitle(arc: FanArc): string {
  const person = arc.person;
  if (!person) return "";
  const trust = treeTrust(person, arc.edgeProposed);
  return [
    `${personName(person)}, ${lifespanLabel(person)}`,
    arc.lens.label,
    lineageOf(arc.ahnentafel)?.label ?? null,
    trust === "pencil" && !arc.edgeProposed ? "not sourced yet" : null,
    arc.edgeProposed ? "proposed relationship" : null,
    hasConflict(person) ? "competing claims" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function FanChartView({
  snapshot,
  focusId,
  selectedId,
  includeProposed = false,
  onSelect,
  onFocus,
  lensYear = null,
}: AtlasViewProps & { lensYear?: number | null }) {
  // Until someone picks, show only the rings the data reaches (plus one ring of open slots).
  const [chosenGenerations, setGenerations] = useState<number | null>(null);
  const [span, setSpan] = useState<180 | 360>(180);
  const [lens, setLens] = useState<FanLens>("generation");
  const [redactLiving, setRedactLiving] = useState(true);
  const [hovered, setHovered] = useState<number | null>(null);
  const lensRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const autoGenerations = useMemo(() => {
    const probe = buildFanChartArcs(snapshot, focusId, 6, { span, includeProposed });
    const deepest = probe.arcs.reduce((max, arc) => (arc.person ? Math.max(max, arc.generation) : max), 0);
    return Math.min(5, Math.max(3, deepest + 2));
  }, [snapshot, focusId, span, includeProposed]);
  const generations = chosenGenerations ?? autoGenerations;
  const fan = useMemo(() => buildFanChartArcs(snapshot, focusId, generations, { lens, span, includeProposed }), [snapshot, focusId, generations, lens, span, includeProposed]);
  const legendIndex = useMemo(() => new Map(fan.legend.map((entry, i) => [entry.key, i])), [fan.legend]);
  const radius = fan.radius;
  const margin = 12;
  const cx = radius + margin;
  const cy = radius + margin;
  const width = radius * 2 + margin * 2;
  const height = span === 180 ? radius + margin * 2 + 8 : width;
  // A little floor under the half fan keeps the zoom badge off the outermost wedges.
  const stageBox = { x: 0, y: 0, width, height: span === 180 ? height + 20 : height };
  const aspectRatio = fitAspectRatio(stageBox.width, stageBox.height);
  const inspected = fan.arcs.find((arc) => arc.ahnentafel === hovered) ?? fan.arcs.find((arc) => arc.person?.id === selectedId) ?? fan.arcs[0];
  const lensLabel = FAN_LENSES.find((row) => row.id === lens)?.label ?? "Generations";
  const focusPerson = snapshot.people.find((row) => row.id === focusId);
  const livingCount = useMemo(() => countLivingInPeople(fan.arcs.map((arc) => arc.person)), [fan.arcs]);
  const focusRedacted = redactLiving && isPrivacyGatedPerson(focusPerson);
  const printTitle = focusPerson && !focusRedacted ? `Fan Chart of ${personName(focusPerson)}` : "Ancestor Fan Chart";
  const printLegend = useMemo(
    () => buildFanExportLegend(fan, { redactLiving, lens, lensSwatch }),
    [fan, redactLiving, lens],
  );
  const printLegendIndex = useMemo(() => new Map(printLegend.map((entry, i) => [entry.key, i])), [printLegend]);
  /** Generations lens: focus and parents keep the generation key; everyone beyond is grouped by lineage. */
  const screenLegend = useMemo(() => {
    const rows = fan.legend.map((entry, i) => ({ key: entry.key, label: entry.label, count: entry.count, swatch: lensSwatch(entry.key, i) }));
    if (lens !== "generation") return rows;
    const lineageCounts = new Map<string, number>();
    for (const arc of fan.arcs) {
      const line = arc.person ? lineageOf(arc.ahnentafel) : null;
      if (line) lineageCounts.set(line.key, (lineageCounts.get(line.key) ?? 0) + 1);
    }
    const lines = LINEAGE_BRANCHES.filter((line) => lineageCounts.has(line.key)).map((line) => ({
      key: `line-${line.key}`,
      label: line.label,
      count: lineageCounts.get(line.key) ?? 0,
      swatch: { fill: line.cssVar, opacity: 0.5 } as Swatch,
    }));
    return [...rows.filter((row) => row.key === "gen-0" || row.key === "gen-1"), ...lines, ...rows.filter((row) => row.key === "empty")];
  }, [fan, lens]);
  /** Outline key: proposed links and unsourced people are drawn differently, with counts. */
  const outlineCounts = useMemo(() => {
    let proposed = 0;
    let unsourced = 0;
    for (const arc of fan.arcs) {
      if (!arc.person) continue;
      if (arc.edgeProposed) proposed += 1;
      else if (treeTrust(arc.person) === "pencil") unsourced += 1;
    }
    return { proposed, unsourced };
  }, [fan.arcs]);

  const yearLens = useMemo(() => (lensYear === null ? null : evaluateYearLens(snapshot, lensYear, focusId)), [snapshot, lensYear, focusId]);

  const buildCurrentSvg = () =>
    buildFanChartExportSvg(fan, {
      redactLiving,
      lens,
      lensLabel,
      includeProposed,
      legendIndex,
      lensSwatch,
    });

  const handleDownloadSvg = () => {
    downloadSvgFile(buildCurrentSvg(), chartExportFilename("fan", focusPerson, redactLiving));
  };

  const handlePrint = () => {
    printSvgMarkup(buildCurrentSvg(), printTitle, { redactLiving });
  };

  const posterTitle = heirloomTitle(focusPerson, redactLiving, "Family Fan Chart");
  const buildPosterSvg = () =>
    buildHeirloomPosterSvg(buildCurrentSvg(), {
      title: posterTitle,
      subtitle: heirloomSubtitle({
        generations: fan.generations,
        chartLabel: "Fan chart",
        people: fan.arcs.map((arc) => arc.person),
        redactLiving,
        includeProposed,
      }),
      keyEntries: heirloomKeyEntries({ lineage: lens === "generation", livingRedacted: redactLiving && livingCount > 0 }),
    });
  const heirloom = {
    onDownload: () => downloadSvgFile(buildPosterSvg(), heirloomFilename("fan", focusPerson, redactLiving)),
    onPrint: () => {
      printSvgMarkup(buildPosterSvg(), posterTitle, { redactLiving });
    },
  };

  return (
    <section aria-labelledby="fan-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <style>{CHART_PRINT_CSS}</style>
      <h2 id="fan-heading" className="sr-only">Fan Chart</h2>
      <div data-tree-controls="fan" className="flex flex-wrap items-center gap-2 print:hidden">
        <Segmented label="Generations" value={generations} options={GENERATION_OPTIONS} onChange={setGenerations} />
        <ChartOptions>
        <Segmented label="Shape" value={span} options={SPAN_OPTIONS} onChange={setSpan} />
        <div className="flex items-center gap-2 sm:ml-auto">
          <ChartExportControls
            chartLabel="Fan Chart"
            redactLiving={redactLiving}
            livingCount={livingCount}
            onToggleRedactLiving={() => setRedactLiving((prev) => !prev)}
            onDownloadSvg={handleDownloadSvg}
            onPrint={handlePrint}
            heirloom={heirloom}
          />
          <HelpToggle label="How to read the fan chart" title="Reading the fan chart" legend={treeLegend({ lineage: lens === "generation" })}>
            <p>Father&apos;s side on the left, mother&apos;s on the right; each ring is one generation further back.</p>
            <p>Hover or focus to inspect, click to open the dossier, double-click or Shift+Enter to recentre.</p>
          </HelpToggle>
        </div>
      <div role="radiogroup" aria-label="Colour lens" data-fan-lens-strip="" className="-mx-1 flex basis-full gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] print:hidden">
        {FAN_LENSES.map((option, idx) => (
          <button
            key={option.id}
            ref={(el) => { lensRefs.current[idx] = el; }}
            type="button"
            role="radio"
            aria-checked={lens === option.id}
            tabIndex={lens === option.id ? 0 : -1}
            onClick={() => setLens(option.id)}
            onKeyDown={(event) => {
              let next = -1;
              if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (idx + 1) % FAN_LENSES.length;
              else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (idx - 1 + FAN_LENSES.length) % FAN_LENSES.length;
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = FAN_LENSES.length - 1;
              if (next === -1) return;
              event.preventDefault();
              setLens(FAN_LENSES[next].id);
              lensRefs.current[next]?.focus();
            }}
            className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11 ${
              lens === option.id ? "border-primary bg-primary text-primary-foreground" : "border-border-subtle bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
        </ChartOptions>
      </div>
      {/* The chart gets the full width until very wide screens; inspector and legend sit under it. */}
      <div className="grid gap-3 2xl:grid-cols-[minmax(0,1fr)_240px] print:hidden">
        <ZoomPanSvg
          key={`${focusId}:${generations}:${span}:${includeProposed ? 1 : 0}`}
          initialViewBox={stageBox}
          aspectRatio={aspectRatio}
          label={`Fan chart of ${personName(focusPerson)} coloured by ${lensLabel}`}
          controls="bar"
        >
          {() => (
            <g>
              {fan.arcs.map((arc) => {
                const swatch = screenSwatch(arc, lens, legendIndex);
                const path = sectorPath(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
                const active = arc.person && (arc.person.id === selectedId || arc.ahnentafel === hovered);
                const label = sectorLabel(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
                const fontSize = arc.generation <= 1 ? 13 : arc.generation <= 3 ? 11 : 9;
                const showLabel = arc.person && (arc.generation <= 1 || label.arcLength > fontSize * 1.3);
                const text = arcLabel(arc, fontSize);
                const trust = treeTrust(arc.person, arc.edgeProposed);
                const outline = treeStroke(arc.person, arc.edgeProposed);
                const conflict = hasConflict(arc.person);
                const markSize = arc.generation <= 2 ? 14 : 10;
                const markAt = conflict ? sectorLabel(cx, cy, Math.max(arc.innerRadius, arc.outerRadius - markSize - 4), arc.outerRadius - 2, arc.startAngle, arc.endAngle) : null;
                const lensAlive = yearLens && arc.person ? yearLens.aliveIds.has(arc.person.id) : null;
                const title = arcTitle(arc) + (yearLens && arc.person ? ` · ${yearLensPersonPhrase(arc.person, yearLens.year, Boolean(lensAlive))}` : "");
                const lensDim = yearLens !== null && lensAlive !== true;
                return (
                  <g
                    key={arc.ahnentafel}
                    data-year-lens={yearLens && arc.person ? (lensAlive ? "alive" : "dim") : undefined}
                    opacity={lensDim ? 0.35 : undefined}
                    role={arc.person ? "button" : undefined}
                    tabIndex={arc.person ? 0 : undefined}
                    aria-label={arc.person ? title : undefined}
                    aria-hidden={arc.person ? undefined : true}
                    data-trust={arc.person ? trust : undefined}
                    className={[
                      arc.person ? "cursor-pointer outline-none [&:focus-visible>path]:stroke-[3px]" : null,
                      lensDim ? "opacity-35 transition-opacity motion-reduce:transition-none" : null,
                    ].filter(Boolean).join(" ") || undefined}
                    onPointerEnter={() => setHovered(arc.ahnentafel)}
                    onPointerLeave={() => setHovered((value) => (value === arc.ahnentafel ? null : value))}
                    onFocus={() => setHovered(arc.ahnentafel)}
                    onClick={() => arc.person && onSelect(arc.person.id)}
                    onDoubleClick={() => arc.person && onFocus(arc.person.id)}
                    onKeyDown={(event) => {
                      if (arc.person && (event.key === "Enter" || event.key === " ")) {
                        event.preventDefault();
                        if (event.shiftKey) onFocus(arc.person.id);
                        else onSelect(arc.person.id);
                      }
                    }}
                  >
                    {arc.person && <title>{title}</title>}
                    <path d={path} fill="var(--card)" stroke="none" />
                    <path
                      d={path}
                      fill={swatch.fill}
                      fillOpacity={swatch.opacity}
                      stroke={active || lensAlive ? "var(--foreground)" : arc.person ? outline.stroke : "var(--pencil-stroke)"}
                      strokeOpacity={active || lensAlive ? 1 : arc.person ? (trust === "ink" ? 0.6 : 1) : 0.5}
                      strokeWidth={active ? 2 : lensAlive ? 1.6 : trust === "ink" ? 0.85 : 1}
                      strokeDasharray={arc.person && arc.edgeProposed ? outline.dasharray : swatch.dashed || trust === "pencil" ? "3 3" : undefined}
                      data-link={arc.person && arc.edgeProposed ? "proposed" : undefined}
                    />
                    {showLabel && (
                      arc.generation === 0 ? (
                        <FittedLabel arc={arc} cx={cx} cy={cy} x0={cx} y0={span === 180 ? cy - 26 : cy} fontSize={13} />
                      ) : arc.generation === 1 ? (
                        <FittedLabel arc={arc} cx={cx} cy={cy} x0={label.x} y0={label.y} fontSize={12} />
                      ) : (
                        <text
                          transform={`translate(${label.x} ${label.y}) rotate(${label.rotation})`}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={fontSize}
                          fill="var(--foreground)"
                          className="pointer-events-none font-sans"
                        >
                          {text}
                        </text>
                      )
                    )}
                    {markAt && (
                      <g transform={`translate(${markAt.x - markSize / 2} ${markAt.y - markSize / 2}) scale(${markSize / 16})`} data-conflict-mark="" className="pointer-events-none">
                        <circle cx={8} cy={8} r={8} fill="var(--card)" opacity={0.85} />
                        <TrustGlyph status="conflict" />
                      </g>
                    )}
                  </g>
                );
              })}
            </g>
          )}
        </ZoomPanSvg>
        <div className="grid content-start items-start gap-3 sm:grid-cols-2 2xl:grid-cols-1">
          <div className="folio-tray p-3" aria-live="polite">
            <p className="font-mono text-[11px] text-muted-foreground">{hovered !== null && inspected?.ahnentafel === hovered ? "Pointing at" : "Selected"}</p>
            {inspected?.person ? (
              <div className="mt-1">
                <p className="font-display text-xl font-semibold text-foreground">{personName(inspected.person)}</p>
                <p className="font-mono text-xs text-muted-foreground">{lifespanLabel(inspected.person)} · generation {inspected.generation + 1}</p>
                <p className="mt-2 text-sm text-foreground">{inspected.lens.label}</p>
                {inspected.edgeProposed && (
                  <p className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] text-pencil">
                    <TrustGlyph status="unsourced" className="size-3.5" />
                    Proposed relationship, pending review
                  </p>
                )}
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  {hasConflict(inspected.person) && <TrustGlyph status="conflict" className="size-3.5" />}
                  {PROOF_STATE_LABELS[inspected.person.proofState]} · {inspected.person.sourceCount} sources
                </p>
                {inspected.person.birthPlaceName && <p className="mt-1 text-xs text-muted-foreground">Born {inspected.person.birthPlaceName}</p>}
              </div>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">Not recorded in this vault yet.</p>
            )}
          </div>
          <div className="folio-tray p-3">
            <p className="font-mono text-[11px] text-muted-foreground">Legend · {lensLabel}</p>
            <ul className="mt-2 grid gap-1.5">
              {screenLegend.map((entry) => {
                const swatch = entry.swatch;
                return (
                  <li key={entry.key} className="flex items-center gap-2 text-sm">
                    <svg width="18" height="14" aria-hidden="true" className="shrink-0">
                      <rect x="0.5" y="0.5" width="17" height="13" rx="3" fill="var(--card)" stroke="var(--border)" />
                      <rect x="0.5" y="0.5" width="17" height="13" rx="3" fill={swatch.fill} fillOpacity={swatch.opacity} stroke={swatch.dashed ? "var(--pencil-stroke)" : "var(--border)"} strokeDasharray={swatch.dashed ? "3 2" : undefined} />
                    </svg>
                    <span className="min-w-0 flex-1 truncate text-foreground">{entry.label}</span>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">{entry.count}</span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 font-mono text-[11px] text-muted-foreground">Outlines · {linkScopeLabel(includeProposed)}</p>
            <ul className="mt-1.5 grid gap-1.5 text-sm">
              <li className="flex items-center gap-2">
                <svg width="18" height="14" aria-hidden="true" className="shrink-0"><rect x="1" y="1" width="16" height="12" rx="3" fill="none" stroke="var(--pencil-stroke)" strokeDasharray="3 3" /></svg>
                <span className="min-w-0 flex-1 text-foreground">Not sourced yet</span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">{outlineCounts.unsourced}</span>
              </li>
              {includeProposed && (
                <li className="flex items-center gap-2">
                  <svg width="18" height="14" aria-hidden="true" className="shrink-0"><rect x="1" y="1" width="16" height="12" rx="3" fill="none" stroke="var(--annotation)" strokeWidth="1.5" strokeDasharray="6 2" /></svg>
                  <span className="min-w-0 flex-1 text-annotation">✎ Proposed link, pending review</span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">{outlineCounts.proposed}</span>
                </li>
              )}
            </ul>
          </div>
        </div>
      </div>
      <div className="atlas-print-chart hidden print:block" aria-hidden="true" data-heirloom-frame="" data-provenance={HEIRLOOM_PROVENANCE}>
        <div className="mb-3 border-b border-foreground/40 pb-2">
          <h3 className="font-display text-2xl font-semibold text-foreground">{printTitle}</h3>
          <p className="atlas-print-muted font-mono text-xs text-muted-foreground">
            {fan.generations} generations · Lens: {lensLabel}
            {includeProposed ? " · includes proposed links" : ""}
            {redactLiving && livingCount > 0 ? " · living people redacted" : ""}
          </p>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="atlas-print-chart-svg mx-auto block h-auto w-full">
          {fan.arcs.map((arc) => {
            const redacted = redactLiving && isPrivacyGatedPerson(arc.person);
            const swatch =
              redacted && isEvidenceSensitiveFanLens(lens)
                ? LIVING_REDACTED_SWATCH
                : lensSwatch(arc.lens.key, printLegendIndex.get(arc.lens.key) ?? legendIndex.get(arc.lens.key) ?? 0);
            const path = sectorPath(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
            const label = sectorLabel(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
            const fontSize = arc.generation <= 1 ? 13 : arc.generation <= 3 ? 10.5 : 8.5;
            const showLabel = arc.person && (arc.generation <= 1 || label.arcLength > fontSize * 1.3);
            const text = redacted ? "Living" : arcLabel(arc, fontSize);
            return (
              <g key={`print-${arc.ahnentafel}`}>
                <path d={path} fill="#fdf9f0" stroke="none" />
                <path
                  d={path}
                  fill={resolveExportColor(swatch.fill)}
                  fillOpacity={swatch.opacity}
                  stroke={arc.edgeProposed ? "#91502e" : "#d7cfbf"}
                  strokeWidth={arc.edgeProposed ? 1.5 : 1}
                  strokeDasharray={swatch.dashed || arc.edgeProposed ? "3 3" : undefined}
                />
                {showLabel && (
                  arc.generation === 0 ? (
                    redacted ? (
                      <text x={cx} y={span === 180 ? cy - 28 : cy} textAnchor="middle" fontSize={13} fontWeight={600} fill="#1d212a" className="font-sans">
                        Living
                      </text>
                    ) : (
                      <text x={cx} y={span === 180 ? cy - 40 : cy - 12} textAnchor="middle" fontSize={13} fontWeight={600} fill="#1d212a" className="font-sans">
                        <tspan x={cx}>{clip(arc.person!.given || "Unnamed", 14)}</tspan>
                        <tspan x={cx} dy={16}>{clip(arc.person!.surname, 14)}</tspan>
                        <tspan x={cx} dy={15} fontSize={10} fill="#5f665f" className="font-mono">{lifespanLabel(arc.person!)}</tspan>
                      </text>
                    )
                  ) : arc.generation === 1 ? (
                    redacted ? (
                      <text x={label.x} y={label.y + 4} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill="#1d212a" className="font-sans">
                        Living
                      </text>
                    ) : (
                      <text x={label.x} y={label.y} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill="#1d212a" className="font-sans">
                        <tspan x={label.x}>{text}</tspan>
                        <tspan x={label.x} dy={14} fontSize={10} fill="#5f665f" className="font-mono">{lifespanLabel(arc.person!)}</tspan>
                      </text>
                    )
                  ) : (
                    <text
                      transform={`translate(${label.x} ${label.y}) rotate(${label.rotation})`}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={fontSize}
                      fill="#1d212a"
                      className="font-sans"
                    >
                      {text}
                    </text>
                  )
                )}
              </g>
            );
          })}
        </svg>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-border pt-2 text-xs">
          {printLegend.map((entry) => (
            <span key={`print-legend-${entry.key}`} className="inline-flex items-center gap-1.5 text-foreground">
              <svg width="14" height="10" aria-hidden="true" className="shrink-0">
                <rect x="0.5" y="0.5" width="13" height="9" rx="2" fill="#fdf9f0" stroke="#d7cfbf" />
                <rect x="0.5" y="0.5" width="13" height="9" rx="2" fill={resolveExportColor(entry.swatch.fill)} fillOpacity={entry.swatch.opacity} stroke="#d7cfbf" strokeDasharray={entry.swatch.dashed ? "3 2" : undefined} />
              </svg>
              <span>{entry.label}</span>
              <span className="atlas-print-muted font-mono text-muted-foreground">({entry.count})</span>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
