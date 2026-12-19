"use client";

import { useMemo, useState } from "react";
import { HelpToggle, TrustGlyph, type HelpLegendItem } from "@/components/design";
import {
  buildPedigreeExportSvg,
  chartExportFilename,
  countLivingInPeople,
  downloadSvgFile,
  isPrivacyGatedPerson,
  printSvgMarkup,
} from "@/lib/atlas/chartExport";
import { buildPedigreeTree, layoutPedigree, type PedigreeLayoutNode } from "@/lib/atlas/family";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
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
import { LINEAGE_BRANCHES, hasConflict, lineageOf, treeStroke, treeTrust, trustStroke } from "./palette";
import { ZoomPanSvg } from "./ZoomPanSvg";

const NODE_WIDTH = 200;
const NODE_HEIGHT = 60;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const GENERATION_OPTIONS = [3, 4, 5, 6].map((value) => ({ value, label: String(value) }));

/** Keep the stage between a tall phone column and a wide desktop strip, so it never leaves a dead void. */
export function fitAspectRatio(width: number, height: number, min = 0.55, max = 3): number {
  if (!(width > 0) || !(height > 0)) return 1;
  return Math.round(Math.min(max, Math.max(min, width / height)) * 1000) / 1000;
}

/** Ink & Pencil key shared by the three tree views; lineage hues are optional. */
export function treeLegend({ lineage = false }: { lineage?: boolean } = {}): HelpLegendItem[] {
  const items: HelpLegendItem[] = [
    {
      mark: <svg viewBox="0 0 20 4" className="h-1 w-5 text-ink"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="2" /></svg>,
      label: "Solid ink: sourced or accepted",
    },
    {
      mark: <svg viewBox="0 0 20 4" className="h-1 w-5 text-pencil-stroke"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3" /></svg>,
      label: "Grey dashed pencil: person not sourced yet",
    },
    {
      mark: <svg viewBox="0 0 20 4" className="h-1 w-5 text-annotation"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="2" strokeDasharray="8 3" /></svg>,
      label: "Rust long dash ✎: proposed link, pending review",
    },
    { mark: <TrustGlyph status="conflict" />, label: "Red pencil ≠: sources disagree" },
  ];
  if (lineage) {
    for (const line of LINEAGE_BRANCHES) {
      items.push({
        mark: <svg viewBox="0 0 20 8" className="h-2 w-5"><rect width="20" height="8" rx="2" fill={line.cssVar} /></svg>,
        label: line.label,
      });
    }
  }
  return items;
}

/** Characters of 12px mono that fit the detail line of a pedigree card. */
const DETAIL_LINE_CHARS = 23;

/**
 * Detail line for a pedigree card: years and sources shorten to fit, but the
 * proposed pencil and the repeat marker are always kept whole.
 */
export function pedigreeDetailLine(
  person: Parameters<typeof compactLifespan>[0] & { sourceCount: number },
  flags: { proposed: boolean; repeated: boolean },
): string {
  const suffix = `${flags.proposed ? " ✎" : ""}${flags.repeated ? " · repeat" : ""}`;
  const budget = DETAIL_LINE_CHARS - suffix.length;
  const years = compactLifespan(person);
  const sources = person.sourceCount ? `${person.sourceCount} src` : "no sources";
  const shortSources = person.sourceCount ? `${person.sourceCount} src` : "no src";
  const core = [`${years} · ${sources}`, `${years} · ${shortSources}`, years].find((text) => text.length <= budget) ?? clip(years, budget);
  return `${core}${suffix}`;
}

/** Always-visible key under a tree: what solid, grey-dashed and rust-dashed mean here. */
export function TreeKeyStrip({ includeProposed }: { includeProposed: boolean }) {
  const item = "inline-flex items-center gap-1.5";
  return (
    <ul aria-label="Line key" data-tree-key="" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground print:hidden">
      <li className={item}><svg viewBox="0 0 20 4" className="h-1 w-5 text-ink" aria-hidden="true"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="2" /></svg>Sourced or accepted</li>
      <li className={item}><svg viewBox="0 0 20 4" className="h-1 w-5 text-pencil-stroke" aria-hidden="true"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3" /></svg>Not sourced yet</li>
      {includeProposed && (
        <li className={`${item} text-annotation`}><svg viewBox="0 0 20 4" className="h-1 w-5" aria-hidden="true"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="2" strokeDasharray="8 3" /></svg>✎ Proposed link, pending review</li>
      )}
    </ul>
  );
}

function nodeTitle(name: string, lifespan: string, flags: { proposed: boolean; pencil: boolean; conflict: boolean; lineage: string | null; repeated: boolean }) {
  return [
    `${name}, ${lifespan}`,
    flags.lineage,
    flags.pencil && !flags.proposed ? "not sourced yet" : null,
    flags.proposed ? "proposed relationship" : null,
    flags.conflict ? "competing claims" : null,
    flags.repeated ? "appears more than once" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function PedigreeView({ snapshot, focusId, selectedId, includeProposed = false, onSelect, onFocus }: AtlasViewProps) {
  const [generations, setGenerations] = useState(4);
  const [redactLiving, setRedactLiving] = useState(true);
  const tree = useMemo(() => buildPedigreeTree(snapshot, focusId, generations, { includeProposed }), [snapshot, focusId, generations, includeProposed]);
  const layout = useMemo(() => layoutPedigree(tree, { nodeWidth: NODE_WIDTH, nodeHeight: NODE_HEIGHT, columnGap: 32 }), [tree]);
  const pad = 16;
  // Zoom controls sit in a bar above the chart, so no margin is reserved for them.
  const viewBox = { x: -pad, y: -pad, width: layout.width + pad * 2, height: layout.height + pad * 2 };
  const printViewBox = { x: -pad, y: -pad, width: layout.width + pad * 2, height: layout.height + pad * 2 };
  const aspectRatio = fitAspectRatio(viewBox.width, viewBox.height);
  const known = tree.knownByGeneration.reduce((sum, value) => sum + value, 0) - 1;
  const focusPerson = snapshot.people.find((row) => row.id === focusId);
  const livingCount = useMemo(() => countLivingInPeople(layout.nodes.map((node) => node.person)), [layout.nodes]);
  const focusRedacted = redactLiving && isPrivacyGatedPerson(focusPerson);
  const printTitle = focusPerson && !focusRedacted ? `Pedigree of ${personName(focusPerson)}` : "Ancestor Pedigree";

  const activate = (node: PedigreeLayoutNode, recentre: boolean) => {
    if (!node.person) return;
    if (recentre) onFocus(node.person.id);
    else onSelect(node.person.id);
  };

  const buildCurrentSvg = () =>
    buildPedigreeExportSvg(tree, layout, {
      redactLiving,
      includeProposed,
      nodeWidth: NODE_WIDTH,
      nodeHeight: NODE_HEIGHT,
    });

  const handleDownloadSvg = () => {
    downloadSvgFile(buildCurrentSvg(), chartExportFilename("pedigree", focusPerson, redactLiving));
  };

  const handlePrint = () => {
    printSvgMarkup(buildCurrentSvg(), printTitle, { redactLiving });
  };

  const posterTitle = heirloomTitle(focusPerson, redactLiving, "Family Pedigree");
  const buildPosterSvg = () =>
    buildHeirloomPosterSvg(buildCurrentSvg(), {
      title: posterTitle,
      subtitle: heirloomSubtitle({
        generations: tree.generations,
        chartLabel: "Pedigree",
        people: layout.nodes.map((node) => node.person),
        redactLiving,
        includeProposed,
      }),
      keyEntries: heirloomKeyEntries({ lineage: true, livingRedacted: redactLiving && livingCount > 0 }),
    });
  const heirloom = {
    onDownload: () => downloadSvgFile(buildPosterSvg(), heirloomFilename("pedigree", focusPerson, redactLiving)),
    onPrint: () => {
      printSvgMarkup(buildPosterSvg(), posterTitle, { redactLiving });
    },
  };

  return (
    <section aria-labelledby="pedigree-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <style>{CHART_PRINT_CSS}</style>
      <h2 id="pedigree-heading" className="sr-only">Pedigree</h2>
      <div data-tree-controls="pedigree" className="flex flex-wrap items-center gap-2 print:hidden">
        <Segmented label="Generations" value={generations} options={GENERATION_OPTIONS} onChange={setGenerations} />
        <ChartOptions>
        <div className="flex items-center gap-2 sm:ml-auto">
          <ChartExportControls
            chartLabel="Pedigree chart"
            redactLiving={redactLiving}
            livingCount={livingCount}
            onToggleRedactLiving={() => setRedactLiving((prev) => !prev)}
            onDownloadSvg={handleDownloadSvg}
            onPrint={handlePrint}
            heirloom={heirloom}
          />
          <HelpToggle label="How to read the pedigree" title="Reading the pedigree" legend={treeLegend({ lineage: true })}>
            <p>Each person&apos;s father sits above their mother. Click to inspect; double-click or Shift+Enter to recentre.</p>
            <p>The left bar marks recorded sex (teal male, rust female, grey unknown). The coloured cap marks which grandparent&apos;s line a person belongs to.</p>
          </HelpToggle>
        </div>
        </ChartOptions>
      </div>
      <div className="grid gap-1.5 print:hidden">
        <ZoomPanSvg
          key={`${focusId}:${generations}:${includeProposed ? 1 : 0}`}
          initialViewBox={viewBox}
          aspectRatio={aspectRatio}
          label={`Pedigree of ${personName(focusPerson)}`}
          controls="bar"
        >
          {() => (
            <g>
              {layout.links.map(({ from, to }) => {
                const x1 = from.x + NODE_WIDTH;
                const y1 = from.y + NODE_HEIGHT / 2;
                const x2 = to.x;
                const y2 = to.y + NODE_HEIGHT / 2;
                const mid = (x1 + x2) / 2;
                const line = treeStroke(to.person, to.edgeProposed);
                return (
                  <path
                    key={`${from.ahnentafel}-${to.ahnentafel}`}
                    d={`M${x1} ${y1}H${mid}V${y2}H${x2}`}
                    fill="none"
                    data-trust={line.kind}
                    data-link={to.edgeProposed && to.person ? "proposed" : undefined}
                    stroke={line.stroke}
                    strokeOpacity={to.person ? 1 : 0.5}
                    strokeWidth={line.strokeWidth}
                    strokeDasharray={line.dasharray}
                  />
                );
              })}
              {layout.nodes.map((node) => {
                const person = node.person;
                const selected = person && person.id === selectedId;
                const isFocus = node.ahnentafel === 1;
                if (!person) {
                  return (
                    <g key={node.ahnentafel} transform={`translate(${node.x} ${node.y})`} aria-hidden="true">
                      <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={8} fill="transparent" stroke="var(--pencil-stroke)" strokeOpacity={0.5} strokeDasharray="4 3" />
                      <text x={14} y={NODE_HEIGHT / 2 + 5} fontSize={14} fill="var(--muted-foreground)" className="font-sans">
                        {node.ahnentafel % 2 === 0 ? "Father" : "Mother"} not recorded
                      </text>
                    </g>
                  );
                }
                const trust = treeTrust(person, node.edgeProposed);
                const outline = treeStroke(person, node.edgeProposed);
                const conflict = hasConflict(person);
                const line = lineageOf(node.ahnentafel);
                const title = nodeTitle(personName(person), lifespanLabel(person), {
                  proposed: Boolean(node.edgeProposed),
                  pencil: trust === "pencil",
                  conflict,
                  lineage: line?.label ?? null,
                  repeated: Boolean(node.repeated),
                });
                return (
                  <g
                    key={node.ahnentafel}
                    transform={`translate(${node.x} ${node.y})`}
                    role="button"
                    tabIndex={0}
                    aria-label={title}
                    aria-pressed={Boolean(selected)}
                    data-trust={trust}
                    data-lineage={line?.key}
                    className="cursor-pointer outline-none [&:focus-visible>rect:first-of-type]:stroke-[3px]"
                    onClick={() => activate(node, false)}
                    onDoubleClick={() => activate(node, true)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        activate(node, event.shiftKey);
                      }
                    }}
                  >
                    <title>{title}</title>
                    <rect
                      width={NODE_WIDTH}
                      height={NODE_HEIGHT}
                      rx={8}
                      fill={isFocus ? "var(--secondary)" : "var(--card)"}
                      stroke={selected ? "var(--primary)" : outline.stroke}
                      strokeWidth={selected ? 2.5 : outline.strokeWidth}
                      strokeDasharray={outline.dasharray}
                    />
                    {line && <rect x={16} y={-1.25} width={NODE_WIDTH - 32} height={2.5} rx={1.25} fill={line.cssVar} aria-hidden="true" />}
                    <rect width={4} height={NODE_HEIGHT - 16} x={8} y={8} rx={2} fill={person.sex === "male" ? "var(--primary)" : person.sex === "female" ? "var(--annotation)" : "var(--muted-foreground)"} opacity={0.75} />
                    <text x={20} y={26} fontSize={15} fontWeight={600} fill="var(--foreground)" className="font-sans">
                      {clip(personName(person), conflict ? 16 : 18)}
                    </text>
                    {/* Short years keep the detail line inside the card; the full lifespan is in the title and dossier. */}
                    <text x={20} y={46} fontSize={12} fill="var(--muted-foreground)" className="font-mono">
                      {pedigreeDetailLine(person, { proposed: Boolean(node.edgeProposed), repeated: Boolean(node.repeated) })}
                    </text>
                    {conflict && (
                      <g transform={`translate(${NODE_WIDTH - 22} 6)`} data-conflict-mark="">
                        <TrustGlyph status="conflict" />
                      </g>
                    )}
                  </g>
                );
              })}
            </g>
          )}
        </ZoomPanSvg>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p data-count-scope={includeProposed ? "proposed" : "accepted"} className="text-xs text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">{Math.max(0, known)}</span> {known === 1 ? "ancestor" : "ancestors"} shown · {linkScopeLabel(includeProposed)}
          </p>
          <TreeKeyStrip includeProposed={includeProposed} />
        </div>
      </div>
      <div className="atlas-print-chart hidden print:block" aria-hidden="true" data-heirloom-frame="" data-provenance={HEIRLOOM_PROVENANCE}>
        <div className="mb-3 border-b border-foreground/40 pb-2">
          <h3 className="font-display text-2xl font-semibold text-foreground">{printTitle}</h3>
          <p className="atlas-print-muted font-mono text-xs text-muted-foreground">
            {tree.generations} generations{includeProposed ? " · includes proposed links" : ""}
            {redactLiving && livingCount > 0 ? " · living people redacted" : ""}
          </p>
        </div>
        <svg viewBox={`${printViewBox.x} ${printViewBox.y} ${printViewBox.width} ${printViewBox.height}`} className="atlas-print-chart-svg block h-auto w-full">
          <g>
            {layout.links.map(({ from, to }) => {
              const x1 = from.x + NODE_WIDTH;
              const y1 = from.y + NODE_HEIGHT / 2;
              const x2 = to.x;
              const y2 = to.y + NODE_HEIGHT / 2;
              const mid = (x1 + x2) / 2;
              const toRedacted = redactLiving && isPrivacyGatedPerson(to.person);
              const linkTrust = toRedacted
                ? (to.edgeProposed ? "pencil" : "ink")
                : treeTrust(to.person, to.edgeProposed);
              const line = trustStroke(linkTrust, { forExport: true });
              return (
                <path
                  key={`print-${from.ahnentafel}-${to.ahnentafel}`}
                  d={`M${x1} ${y1}H${mid}V${y2}H${x2}`}
                  fill="none"
                  stroke={line.stroke}
                  strokeOpacity={to.person ? 1 : 0.5}
                  strokeWidth={line.strokeWidth}
                  strokeDasharray={line.dasharray}
                />
              );
            })}
            {layout.nodes.map((node) => {
              const person = node.person;
              const isFocus = node.ahnentafel === 1;
              if (!person) {
                return (
                  <g key={`print-${node.ahnentafel}`} transform={`translate(${node.x} ${node.y})`}>
                    <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={8} fill="none" stroke="#74766f" strokeOpacity={0.5} strokeDasharray="4 3" />
                    <text x={14} y={NODE_HEIGHT / 2 + 4} fontSize={12} fill="#5f665f" className="font-sans">
                      {node.ahnentafel % 2 === 0 ? "Father" : "Mother"} not recorded
                    </text>
                  </g>
                );
              }
              const redacted = redactLiving && isPrivacyGatedPerson(person);
              const cardTrust = redacted
                ? (node.edgeProposed ? "pencil" : "ink")
                : treeTrust(person, node.edgeProposed);
              const outline = trustStroke(cardTrust, { forExport: true });
              const line = lineageOf(node.ahnentafel);
              return (
                <g key={`print-${node.ahnentafel}`} transform={`translate(${node.x} ${node.y})`}>
                  <rect
                    width={NODE_WIDTH}
                    height={NODE_HEIGHT}
                    rx={8}
                    fill={isFocus ? "#e7ddc7" : "#fdf9f0"}
                    stroke={outline.stroke}
                    strokeWidth={outline.strokeWidth}
                    strokeDasharray={outline.dasharray}
                  />
                  {line && <rect x={16} y={-1.25} width={NODE_WIDTH - 32} height={2.5} rx={1.25} fill={line.hex} />}
                  <rect
                    width={4}
                    height={NODE_HEIGHT - 16}
                    x={8}
                    y={8}
                    rx={2}
                    fill={redacted ? "#5f665f" : person.sex === "male" ? "#234d5e" : person.sex === "female" ? "#91502e" : "#5f665f"}
                    opacity={0.78}
                  />
                  <text x={20} y={25} fontSize={14} fontWeight={600} fill="#1d212a" className="font-sans">
                    {redacted ? "Living" : clip(personName(person), 22)}
                  </text>
                  <text x={20} y={44} fontSize={11} fill="#5f665f" className="font-mono">
                    {redacted
                      ? `Private${node.edgeProposed ? " · proposed" : ""}`
                      : `${lifespanLabel(person)}${person.sourceCount ? ` · ${person.sourceCount} src` : " · no sources"}${node.edgeProposed ? " · proposed" : ""}${node.repeated ? " · repeat" : ""}`}
                  </text>
                  {!redacted && hasConflict(person) && (
                    <text x={NODE_WIDTH - 14} y={20} textAnchor="middle" fontSize={14} fontWeight={700} fill="#a8322a" className="font-mono">≠</text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="md:hidden print:hidden">
        <h3 className="text-sm font-medium text-foreground">Ancestors by generation</h3>
        <ol className="mt-1 grid gap-2">
          {tree.knownByGeneration.map((count, generation) => count > 0 && (
            <li key={generation}>
              <p className="font-mono text-[11px] text-muted-foreground">{generation === 0 ? "Focus" : generation === 1 ? "Parents" : generation === 2 ? "Grandparents" : `Generation ${generation + 1}`} · {count}</p>
              <ul className="mt-1 flex flex-wrap gap-1">
                {tree.nodes.filter((node) => node.generation === generation && node.person).map((node) => {
                  const pencil = treeTrust(node.person, node.edgeProposed) === "pencil";
                  return (
                    <li key={node.ahnentafel}>
                      <button
                        type="button"
                        onClick={() => onSelect(node.person!.id)}
                        onDoubleClick={() => onFocus(node.person!.id)}
                        className={`min-h-11 rounded-md border px-3 text-left text-sm ${node.person!.id === selectedId ? "border-primary bg-secondary" : node.edgeProposed ? "border-dashed border-annotation/70 bg-card" : pencil ? "border-dashed border-pencil-stroke bg-card" : "border-ink/60 bg-card"}`}
                      >
                        {personName(node.person)} <span className="font-mono text-[11px] text-muted-foreground">{compactLifespan(node.person!)}</span>
                        {node.edgeProposed && <span aria-hidden="true" className="ml-1 text-annotation">✎</span>}
                        {node.edgeProposed && <span className="sr-only"> · proposed relationship</span>}
                        {hasConflict(node.person) && (
                          <>
                            <span aria-hidden="true" className="ml-1 font-mono font-semibold text-red-pencil">≠</span>
                            <span className="sr-only"> · competing claims</span>
                          </>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
