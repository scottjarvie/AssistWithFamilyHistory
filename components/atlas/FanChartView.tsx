"use client";

import { useMemo, useRef, useState } from "react";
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
import { Segmented, type AtlasViewProps } from "./AtlasParts";
import { CHART_PRINT_CSS, ChartExportControls } from "./ChartExportControls";
import { lensSwatch } from "./palette";

const GENERATION_OPTIONS = [3, 4, 5, 6].map((value) => ({ value, label: String(value) }));
const SPAN_OPTIONS = [
  { value: 180 as const, label: "Half" },
  { value: 360 as const, label: "Full" },
];
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function arcLabel(arc: FanArc): string {
  const person = arc.person;
  if (!person) return "";
  if (arc.generation <= 1) return clip(personName(person), 18);
  if (arc.generation <= 3) return clip(`${person.given.charAt(0)}. ${person.surname}`.trim(), 12);
  return clip(person.surname || person.given, 9);
}

export function FanChartView({ snapshot, focusId, selectedId, includeProposed = false, onSelect, onFocus }: AtlasViewProps) {
  const [generations, setGenerations] = useState(5);
  const [span, setSpan] = useState<180 | 360>(180);
  const [lens, setLens] = useState<FanLens>("generation");
  const [redactLiving, setRedactLiving] = useState(true);
  const [hovered, setHovered] = useState<number | null>(null);
  const lensRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const fan = useMemo(() => buildFanChartArcs(snapshot, focusId, generations, { lens, span, includeProposed }), [snapshot, focusId, generations, lens, span, includeProposed]);
  const legendIndex = useMemo(() => new Map(fan.legend.map((entry, i) => [entry.key, i])), [fan.legend]);
  const radius = fan.radius;
  const margin = 12;
  const cx = radius + margin;
  const cy = radius + margin;
  const width = radius * 2 + margin * 2;
  const height = span === 180 ? radius + margin * 2 + 8 : width;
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

  return (
    <section aria-labelledby="fan-heading" className="grid gap-3">
      <style>{CHART_PRINT_CSS}</style>
      <header className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div>
          <h2 id="fan-heading" className="font-display text-2xl font-semibold text-foreground">Fan Chart</h2>
          <p className="text-sm text-muted-foreground">Paternal line on the left, maternal on the right. Hover to inspect, click to open the dossier, double-click to recentre.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Generations" value={generations} options={GENERATION_OPTIONS} onChange={setGenerations} />
          <Segmented label="Shape" value={span} options={SPAN_OPTIONS} onChange={setSpan} />
          <ChartExportControls
            chartLabel="Fan Chart"
            redactLiving={redactLiving}
            livingCount={livingCount}
            onToggleRedactLiving={() => setRedactLiving((prev) => !prev)}
            onDownloadSvg={handleDownloadSvg}
            onPrint={handlePrint}
          />
        </div>
      </header>
      <div role="radiogroup" aria-label="Colour lens" className="flex flex-wrap gap-2 print:hidden">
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
            className={`min-h-11 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary ${
              lens === option.id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px] print:hidden">
        <div className="rounded-lg border border-border bg-card p-2">
          <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`Fan chart coloured by ${FAN_LENSES.find((row) => row.id === lens)?.label}`} className="mx-auto block h-auto w-full max-w-[900px]">
            {fan.arcs.map((arc) => {
              const swatch = lensSwatch(arc.lens.key, legendIndex.get(arc.lens.key) ?? 0);
              const path = sectorPath(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
              const active = arc.person && (arc.person.id === selectedId || arc.ahnentafel === hovered);
              const label = sectorLabel(cx, cy, arc.innerRadius, arc.outerRadius, arc.startAngle, arc.endAngle);
              const fontSize = arc.generation <= 1 ? 13 : arc.generation <= 3 ? 10.5 : 8.5;
              const showLabel = arc.person && (arc.generation <= 1 || label.arcLength > fontSize * 1.3);
              const text = arcLabel(arc);
              return (
                <g
                  key={arc.ahnentafel}
                  role={arc.person ? "button" : undefined}
                  tabIndex={arc.person ? 0 : undefined}
                  aria-label={arc.person ? `${personName(arc.person)}, ${lifespanLabel(arc.person)}, ${arc.lens.label}${arc.edgeProposed ? ", proposed relationship" : ""}` : undefined}
                  aria-hidden={arc.person ? undefined : true}
                  className={arc.person ? "cursor-pointer outline-none [&:focus-visible>path]:stroke-[3px]" : undefined}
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
                  <path d={path} fill="var(--card)" stroke="none" />
                  <path
                    d={path}
                    fill={swatch.fill}
                    fillOpacity={swatch.opacity}
                    stroke={active ? "var(--foreground)" : arc.edgeProposed ? "var(--annotation)" : "var(--border)"}
                    strokeWidth={active ? 2 : arc.edgeProposed ? 1.5 : 1}
                    strokeDasharray={swatch.dashed || arc.edgeProposed ? "3 3" : undefined}
                  />
                  {showLabel && (
                    arc.generation === 0 ? (
                      <text x={cx} y={span === 180 ? cy - 40 : cy - 12} textAnchor="middle" fontSize={13} fontWeight={600} fill="var(--foreground)" className="pointer-events-none font-sans">
                        <tspan x={cx}>{clip(arc.person!.given || "Unnamed", 14)}</tspan>
                        <tspan x={cx} dy={16}>{clip(arc.person!.surname, 14)}</tspan>
                        <tspan x={cx} dy={15} fontSize={10} fill="var(--muted-foreground)" className="font-mono">{lifespanLabel(arc.person!)}</tspan>
                      </text>
                    ) : arc.generation === 1 ? (
                      <text x={label.x} y={label.y} textAnchor="middle" fontSize={fontSize} fontWeight={600} fill="var(--foreground)" className="pointer-events-none font-sans">
                        <tspan x={label.x}>{text}</tspan>
                        <tspan x={label.x} dy={14} fontSize={10} fill="var(--muted-foreground)" className="font-mono">{lifespanLabel(arc.person!)}</tspan>
                      </text>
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
                </g>
              );
            })}
          </svg>
        </div>
        <div className="grid content-start gap-3">
          <div className="folio-tray p-3" aria-live="polite">
            <p className="font-mono text-[11px] text-muted-foreground">Inspector</p>
            {inspected?.person ? (
              <div className="mt-1">
                <p className="font-display text-xl font-semibold text-foreground">{personName(inspected.person)}</p>
                <p className="font-mono text-xs text-muted-foreground">{lifespanLabel(inspected.person)} · generation {inspected.generation + 1}</p>
                <p className="mt-2 text-sm text-foreground">{inspected.lens.label}</p>
                {inspected.edgeProposed && <p className="mt-1 font-mono text-[11px] text-annotation">Proposed relationship (pending review)</p>}
                <p className="text-xs text-muted-foreground">{PROOF_STATE_LABELS[inspected.person.proofState]} · {inspected.person.sourceCount} sources</p>
                {inspected.person.birthPlaceName && <p className="mt-1 text-xs text-muted-foreground">Born {inspected.person.birthPlaceName}</p>}
              </div>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">Not recorded in this vault yet.</p>
            )}
          </div>
          <div className="folio-tray p-3">
            <p className="font-mono text-[11px] text-muted-foreground">Legend · {FAN_LENSES.find((row) => row.id === lens)?.label}</p>
            <ul className="mt-2 grid gap-1.5">
              {fan.legend.map((entry, i) => {
                const swatch = lensSwatch(entry.key, i);
                return (
                  <li key={entry.key} className="flex items-center gap-2 text-sm">
                    <svg width="18" height="14" aria-hidden="true" className="shrink-0">
                      <rect x="0.5" y="0.5" width="17" height="13" rx="3" fill="var(--card)" stroke="var(--border)" />
                      <rect x="0.5" y="0.5" width="17" height="13" rx="3" fill={swatch.fill} fillOpacity={swatch.opacity} stroke="var(--border)" strokeDasharray={swatch.dashed ? "3 2" : undefined} />
                    </svg>
                    <span className="min-w-0 flex-1 truncate text-foreground">{entry.label}</span>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">{entry.count}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
      <div className="atlas-print-chart hidden print:block" aria-hidden="true">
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
            const text = redacted ? "Living" : arcLabel(arc);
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
