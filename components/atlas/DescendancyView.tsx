"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Heart } from "lucide-react";
import { buildDescendancyTree, buildPedigreeTree, type DescendancyNode } from "@/lib/atlas/family";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
import { ProofBadge, Segmented, type AtlasViewProps } from "./AtlasParts";

const GENERATION_OPTIONS = [2, 3, 4, 5, 6].map((value) => ({ value, label: String(value) }));

function collectIds(node: DescendancyNode | null, out: Set<string> = new Set()): Set<string> {
  if (!node) return out;
  if (node.families.some((family) => family.children.length)) out.add(node.person.id);
  for (const family of node.families) for (const child of family.children) collectIds(child, out);
  return out;
}

function PersonLine({ node, selectedId, onSelect, onFocus }: { node: DescendancyNode } & Pick<AtlasViewProps, "selectedId" | "onSelect" | "onFocus">) {
  const selected = node.person.id === selectedId;
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onSelect(node.person.id)}
        onDoubleClick={() => onFocus(node.person.id)}
        aria-pressed={selected}
        className={`min-h-11 rounded-md px-2 text-left font-medium focus-visible:outline-2 focus-visible:outline-primary ${selected ? "bg-secondary text-foreground ring-1 ring-primary" : "text-foreground hover:bg-muted"}`}
      >
        {personName(node.person)}
        <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{lifespanLabel(node.person)}</span>
      </button>
      <ProofBadge state={node.person.proofState} />
      {node.edgeProposed && <span className="rounded-full border border-dashed border-annotation/70 bg-annotation-surface px-2 py-0.5 font-mono text-[11px] text-annotation">Proposed</span>}
      {node.cyclic && <span className="text-xs text-destructive">Cycle stopped</span>}
      {!node.cyclic && node.repeated && <span className="text-xs text-muted-foreground">Appears in another branch</span>}
      {node.truncated && <span className="text-xs text-annotation">More descendants beyond this view</span>}
    </span>
  );
}

function Branch({ node, expanded, toggle, ...props }: { node: DescendancyNode; expanded: Set<string>; toggle: (id: string) => void } & Pick<AtlasViewProps, "selectedId" | "onSelect" | "onFocus">) {
  const hasChildren = node.families.some((family) => family.children.length);
  const open = expanded.has(node.person.id);
  const childCount = node.families.reduce((sum, family) => sum + family.children.length, 0);
  return (
    <li className="relative">
      <div className="flex items-start gap-1">
        {hasChildren ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Collapse" : "Expand"} ${personName(node.person)}'s ${childCount} children`}
            onClick={() => toggle(node.person.id)}
            className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
          >
            {open ? <ChevronDown className="size-4" aria-hidden="true" /> : <ChevronRight className="size-4" aria-hidden="true" />}
          </button>
        ) : (
          <span className="size-11 shrink-0" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <PersonLine node={node} {...props} />
          {node.families.map((family, i) => (
            (family.spouse || family.children.length > 0) && (
              <div key={family.spouse?.id ?? `unknown-${i}`} className="ml-2 mt-1 border-l border-border pl-3">
                <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <Heart className="size-3.5 text-annotation" aria-hidden="true" />
                  {family.spouse ? (
                    <button type="button" onClick={() => props.onSelect(family.spouse!.id)} className="min-h-9 rounded px-1 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
                      {personName(family.spouse)} <span className="font-mono text-xs text-muted-foreground">{lifespanLabel(family.spouse)}</span>
                    </button>
                  ) : (
                    <span>Other parent not recorded</span>
                  )}
                  {family.marriageYear && <span className="font-mono text-xs">m. {family.marriageYear}</span>}
                  {family.spouseProposed && <span className="rounded-full border border-dashed border-annotation/70 bg-annotation-surface px-2 py-0.5 font-mono text-[10px] text-annotation">Proposed</span>}
                  <span className="font-mono text-xs">{family.children.length} {family.children.length === 1 ? "child" : "children"}</span>
                </p>
                {open && family.children.length > 0 && (
                  <ul className="mt-1 grid gap-1">
                    {family.children.map((child) => (
                      <Branch key={child.person.id} node={child} expanded={expanded} toggle={toggle} {...props} />
                    ))}
                  </ul>
                )}
              </div>
            )
          ))}
        </div>
      </div>
    </li>
  );
}

export function DescendancyView({ snapshot, focusId, selectedId, includeProposed = false, onSelect, onFocus }: AtlasViewProps) {
  const [generations, setGenerations] = useState(4);
  const ancestors = useMemo(
    () => buildPedigreeTree(snapshot, focusId, 4, { includeProposed }).nodes.filter((node) => node.person && !node.repeated),
    [snapshot, focusId, includeProposed],
  );
  const [anchorChoice, setAnchorChoice] = useState<string | null>(null);
  const anchorId = anchorChoice && ancestors.some((node) => node.person?.id === anchorChoice) ? anchorChoice : focusId;
  const tree = useMemo(() => buildDescendancyTree(snapshot, anchorId, generations, { includeProposed }), [snapshot, anchorId, generations, includeProposed]);
  const allIds = useMemo(() => collectIds(tree.root), [tree]);
  const [expandedState, setExpanded] = useState<{ key: string; ids: Set<string> } | null>(null);
  const key = `${anchorId}:${generations}`;
  const expanded = expandedState?.key === key ? expandedState.ids : new Set(tree.root ? [tree.root.person.id, ...tree.root.families.flatMap((family) => family.children.map((child) => child.person.id))] : []);
  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded({ key, ids: next });
  };

  return (
    <section aria-labelledby="descendancy-heading" className="grid gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="descendancy-heading" className="font-display text-2xl font-semibold text-foreground">Descendancy</h2>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">{tree.totalDescendants}</span> recorded descendants within {generations} generations, grouped by each spouse and in birth order.
          </p>
        </div>
        <Segmented label="Generations" value={generations} options={GENERATION_OPTIONS} onChange={setGenerations} />
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="descendancy-anchor" className="text-sm text-muted-foreground">Start from</label>
        <select
          id="descendancy-anchor"
          value={anchorId}
          onChange={(event) => setAnchorChoice(event.target.value)}
          className="min-h-11 max-w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        >
          {ancestors.map((node) => (
            <option key={node.ahnentafel} value={node.person!.id}>
              {node.generation === 0 ? "Focus · " : `Generation ${node.generation + 1} · `}
              {personName(node.person)} ({lifespanLabel(node.person!)})
            </option>
          ))}
        </select>
        <button type="button" onClick={() => setExpanded({ key, ids: new Set(allIds) })} className="min-h-11 rounded-md border border-border px-3 text-sm text-foreground hover:bg-muted">Expand all</button>
        <button type="button" onClick={() => setExpanded({ key, ids: new Set() })} className="min-h-11 rounded-md border border-border px-3 text-sm text-foreground hover:bg-muted">Collapse all</button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border bg-card p-3">
        {tree.root ? (
          <ul className="grid min-w-[520px] gap-1">
            <Branch node={tree.root} expanded={expanded} toggle={toggle} selectedId={selectedId} onSelect={onSelect} onFocus={onFocus} />
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Choose a person to see their descendants.</p>
        )}
        {tree.root && tree.totalDescendants === 0 && (
          <p className="mt-2 px-3 text-sm text-muted-foreground">No children are recorded for {personName(tree.root.person)} yet. Try starting from an ancestor above.</p>
        )}
      </div>
    </section>
  );
}
