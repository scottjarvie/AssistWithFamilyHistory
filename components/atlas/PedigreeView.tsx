"use client";

import { useMemo, useState } from "react";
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
import { Segmented, type AtlasViewProps } from "./AtlasParts";
import { CHART_PRINT_CSS, ChartExportControls } from "./ChartExportControls";
import { ZoomPanSvg } from "./ZoomPanSvg";

const NODE_WIDTH = 200;
const NODE_HEIGHT = 60;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const GENERATION_OPTIONS = [3, 4, 5, 6].map((value) => ({ value, label: String(value) }));

export function PedigreeView({ snapshot, focusId, selectedId, includeProposed = false, onSelect, onFocus }: AtlasViewProps) {
  const [generations, setGenerations] = useState(4);
  const [redactLiving, setRedactLiving] = useState(true);
  const tree = useMemo(() => buildPedigreeTree(snapshot, focusId, generations, { includeProposed }), [snapshot, focusId, generations, includeProposed]);
  const layout = useMemo(() => layoutPedigree(tree, { nodeWidth: NODE_WIDTH, nodeHeight: NODE_HEIGHT }), [tree]);
  const pad = 24;
  // Extra right margin keeps the zoom buttons clear of the outermost generation.
  const viewBox = { x: -pad, y: -pad, width: layout.width + pad * 2 + 56, height: layout.height + pad * 2 };
  const printViewBox = { x: -pad, y: -pad, width: layout.width + pad * 2, height: layout.height + pad * 2 };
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

  return (
    <section aria-labelledby="pedigree-heading" className="grid gap-3">
      <style>{CHART_PRINT_CSS}</style>
      <header className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div>
          <h2 id="pedigree-heading" className="font-display text-2xl font-semibold text-foreground">Pedigree</h2>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">{Math.max(0, known)}</span> recorded ancestors across {tree.generations} generations. Click to inspect; double-click or use Recentre to move the tree.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Generations" value={generations} options={GENERATION_OPTIONS} onChange={setGenerations} />
          <ChartExportControls
            chartLabel="Pedigree chart"
            redactLiving={redactLiving}
            livingCount={livingCount}
            onToggleRedactLiving={() => setRedactLiving((prev) => !prev)}
            onDownloadSvg={handleDownloadSvg}
            onPrint={handlePrint}
          />
        </div>
      </header>
      <div className="print:hidden">
        <ZoomPanSvg key={`${focusId}:${generations}:${includeProposed ? 1 : 0}`} initialViewBox={viewBox} label={`Pedigree of ${personName(focusPerson)}`}>
        {() => (
          <g>
            {layout.links.map(({ from, to }) => {
              const x1 = from.x + NODE_WIDTH;
              const y1 = from.y + NODE_HEIGHT / 2;
              const x2 = to.x;
              const y2 = to.y + NODE_HEIGHT / 2;
              const mid = (x1 + x2) / 2;
              return (
                <path
                  key={`${from.ahnentafel}-${to.ahnentafel}`}
                  d={`M${x1} ${y1}H${mid}V${y2}H${x2}`}
                  fill="none"
                  stroke={to.edgeProposed ? "var(--annotation)" : "var(--border)"}
                  strokeWidth={to.edgeProposed ? 1.75 : 1.5}
                  strokeDasharray={!to.person || to.edgeProposed ? "4 4" : undefined}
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
                    <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={8} fill="transparent" stroke="var(--muted-foreground)" strokeOpacity={0.38} strokeDasharray="5 4" />
                    <text x={14} y={NODE_HEIGHT / 2 + 4} fontSize={12} fill="var(--muted-foreground)" className="font-sans">
                      {node.ahnentafel % 2 === 0 ? "Father" : "Mother"} not recorded
                    </text>
                  </g>
                );
              }
              return (
                <g
                  key={node.ahnentafel}
                  transform={`translate(${node.x} ${node.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${personName(person)}, ${lifespanLabel(person)}${node.edgeProposed ? ", proposed relationship" : ""}${node.repeated ? ", appears more than once" : ""}`}
                  aria-pressed={Boolean(selected)}
                  className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-[3px]"
                  onClick={() => activate(node, false)}
                  onDoubleClick={() => activate(node, true)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      activate(node, event.shiftKey);
                    }
                  }}
                >
                  <rect
                    width={NODE_WIDTH}
                    height={NODE_HEIGHT}
                    rx={8}
                    fill={isFocus ? "var(--secondary)" : "var(--card)"}
                    stroke={selected ? "var(--primary)" : node.edgeProposed ? "var(--annotation)" : isFocus ? "var(--accent)" : "var(--border)"}
                    strokeWidth={selected ? 2.5 : 1.25}
                    strokeDasharray={node.edgeProposed ? "5 3" : undefined}
                  />
                  <rect width={4} height={NODE_HEIGHT - 16} x={8} y={8} rx={2} fill={person.sex === "male" ? "var(--primary)" : person.sex === "female" ? "var(--annotation)" : "var(--muted-foreground)"} opacity={0.75} />
                  <text x={20} y={25} fontSize={14} fontWeight={600} fill="var(--foreground)" className="font-sans">
                    {clip(personName(person), 22)}
                  </text>
                  <text x={20} y={44} fontSize={11} fill="var(--muted-foreground)" className="font-mono">
                    {lifespanLabel(person)}
                    {person.sourceCount ? ` · ${person.sourceCount} src` : " · no sources"}
                    {node.edgeProposed ? " · proposed" : ""}
                    {node.repeated ? " · repeat" : ""}
                  </text>
                  {person.conflictCount > 0 && <circle cx={NODE_WIDTH - 14} cy={14} r={5} fill="var(--destructive)"><title>Conflicting claims</title></circle>}
                </g>
              );
            })}
          </g>
        )}
      </ZoomPanSvg>
      </div>
      <div className="atlas-print-chart hidden print:block" aria-hidden="true">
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
              return (
                <path
                  key={`print-${from.ahnentafel}-${to.ahnentafel}`}
                  d={`M${x1} ${y1}H${mid}V${y2}H${x2}`}
                  fill="none"
                  stroke={to.edgeProposed ? "#91502e" : "#d7cfbf"}
                  strokeWidth={to.edgeProposed ? 1.75 : 1.5}
                  strokeDasharray={!to.person || to.edgeProposed ? "4 4" : undefined}
                />
              );
            })}
            {layout.nodes.map((node) => {
              const person = node.person;
              const isFocus = node.ahnentafel === 1;
              if (!person) {
                return (
                  <g key={`print-${node.ahnentafel}`} transform={`translate(${node.x} ${node.y})`}>
                    <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={8} fill="none" stroke="#5f665f" strokeOpacity={0.38} strokeDasharray="5 4" />
                    <text x={14} y={NODE_HEIGHT / 2 + 4} fontSize={12} fill="#5f665f" className="font-sans">
                      {node.ahnentafel % 2 === 0 ? "Father" : "Mother"} not recorded
                    </text>
                  </g>
                );
              }
              const redacted = redactLiving && isPrivacyGatedPerson(person);
              return (
                <g key={`print-${node.ahnentafel}`} transform={`translate(${node.x} ${node.y})`}>
                  <rect
                    width={NODE_WIDTH}
                    height={NODE_HEIGHT}
                    rx={8}
                    fill={isFocus ? "#e7ddc7" : "#fdf9f0"}
                    stroke={node.edgeProposed ? "#91502e" : isFocus ? "#c57d39" : "#d7cfbf"}
                    strokeWidth={1.25}
                    strokeDasharray={node.edgeProposed ? "5 3" : undefined}
                  />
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
                  {!redacted && person.conflictCount > 0 && <circle cx={NODE_WIDTH - 14} cy={14} r={5} fill="#be4a2f" />}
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
                {tree.nodes.filter((node) => node.generation === generation && node.person).map((node) => (
                  <li key={node.ahnentafel}>
                    <button type="button" onClick={() => onSelect(node.person!.id)} onDoubleClick={() => onFocus(node.person!.id)} className={`min-h-11 rounded-md border px-3 text-left text-sm ${node.person!.id === selectedId ? "border-primary bg-secondary" : "border-border bg-card"}`}>
                      {personName(node.person)} <span className="font-mono text-[11px] text-muted-foreground">{lifespanLabel(node.person!)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
      <p className="text-xs text-muted-foreground print:hidden">
        Bars mark recorded sex (teal male, rust female, grey unknown) and the red dot marks conflicting claims; each also appears in the dossier text. Keyboard: Tab to a person, Enter to inspect, Shift+Enter to recentre.
      </p>
    </section>
  );
}
