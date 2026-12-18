"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Heart, Users } from "lucide-react";
import { HelpToggle, IconTip, TRUST_STATUS_LABELS, TrustGlyph, type TrustStatus } from "@/components/design";
import { buildDescendancyTree, buildPedigreeTree, type DescendancyNode } from "@/lib/atlas/family";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
import type { AtlasPerson } from "@/lib/atlas/types";
import { Segmented, compactLifespan, linkScopeLabel, type AtlasViewProps } from "./AtlasParts";
import { hasConflict, treeTrust } from "./palette";
import { TreeKeyStrip, treeLegend } from "./PedigreeView";

const GENERATION_OPTIONS = [2, 3, 4, 5, 6].map((value) => ({ value, label: String(value) }));

function collectIds(node: DescendancyNode | null, out: Set<string> = new Set()): Set<string> {
  if (!node) return out;
  if (node.families.some((family) => family.children.length)) out.add(node.person.id);
  for (const family of node.families) for (const child of family.children) collectIds(child, out);
  return out;
}

/** "1 child" / "5 children": the accessible name behind the compact count. */
export function childCountLabel(count: number): string {
  return `${count} ${count === 1 ? "child" : "children"}`;
}

/** Compact child count: a number and a quiet children glyph, with the full words for assistive tech and a tip. */
function ChildCount({ count }: { count: number }) {
  const label = childCountLabel(count);
  return (
    <IconTip label={label}>
      <span role="img" aria-label={label} data-child-count={count} className="inline-flex items-center gap-0.5 rounded px-1 font-mono text-xs tabular-nums text-muted-foreground">
        <span aria-hidden="true">{count}</span>
        <Users className="size-3.5" aria-hidden="true" />
      </span>
    </IconTip>
  );
}

function trustStatus(person: AtlasPerson, proposed: boolean): TrustStatus {
  if (hasConflict(person)) return "conflict";
  return treeTrust(person, proposed) === "ink" ? "sourced" : "unsourced";
}

/** One quiet Ink & Pencil mark beside a name instead of a proof pill. */
function TrustNote({ person, proposed }: { person: AtlasPerson; proposed: boolean }) {
  const status = trustStatus(person, proposed);
  const label = [proposed ? "Proposed relationship, pending review" : null, status === "conflict" || !proposed ? TRUST_STATUS_LABELS[status] : null].filter(Boolean).join(" · ");
  return (
    <IconTip label={label}>
      <span role="img" aria-label={label} data-trust-mark={status} className="inline-flex size-5 items-center justify-center">
        <TrustGlyph status={status} />
      </span>
    </IconTip>
  );
}

type TreeActions = Pick<AtlasViewProps, "selectedId" | "onSelect" | "onFocus"> & { onMore?: () => void };

function PersonLine({ node, selectedId, onSelect, onFocus, onMore }: { node: DescendancyNode } & TreeActions) {
  const selected = node.person.id === selectedId;
  const pencil = treeTrust(node.person, node.edgeProposed) === "pencil";
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onSelect(node.person.id)}
        onDoubleClick={() => onFocus(node.person.id)}
        aria-pressed={selected}
        data-trust={pencil ? "pencil" : "ink"}
        className={`min-h-11 rounded-md px-2 text-left font-medium focus-visible:outline-2 focus-visible:outline-primary ${selected ? "bg-secondary text-foreground ring-1 ring-primary" : "text-foreground hover:bg-muted"}`}
      >
        <span className={node.edgeProposed ? "underline decoration-annotation decoration-dashed decoration-2 underline-offset-4" : pencil ? "underline decoration-pencil-stroke decoration-dashed decoration-1 underline-offset-4" : undefined}>{personName(node.person)}</span>
        <span className="ml-2 font-mono text-[13px] font-normal text-muted-foreground">{lifespanLabel(node.person)}</span>
        {node.edgeProposed && <span className="sr-only"> · proposed relationship</span>}
      </button>
      <TrustNote person={node.person} proposed={Boolean(node.edgeProposed)} />
      {node.cyclic && <span className="text-xs text-destructive">Cycle stopped</span>}
      {!node.cyclic && node.repeated && <span className="text-xs text-muted-foreground">Appears in another branch</span>}
      {node.truncated &&
        (onMore ? (
          <button type="button" onClick={onMore} className="min-h-11 rounded-md px-2 text-sm font-medium text-annotation underline-offset-4 hover:bg-muted hover:underline focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-9">
            More descendants: show one more generation
          </button>
        ) : (
          <span className="text-sm text-annotation">More descendants beyond 6 generations; recentre on this person to continue</span>
        ))}
    </span>
  );
}

function Branch({ node, expanded, toggle, ...props }: { node: DescendancyNode; expanded: Set<string>; toggle: (id: string) => void } & TreeActions) {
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
              <div key={family.spouse?.id ?? `unknown-${i}`} className={`ml-2 mt-1 border-l pl-3 ${family.spouseProposed ? "border-dashed border-pencil-stroke" : "border-border"}`}>
                <p className="flex flex-wrap items-center gap-2 text-[15px] text-muted-foreground">
                  <Heart className="size-3.5 text-annotation" aria-hidden="true" />
                  {family.spouse ? (
                    <button type="button" onClick={() => props.onSelect(family.spouse!.id)} className="inline-flex min-h-11 items-center gap-1 rounded px-1 text-left text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-9">
                      <span className={family.spouseProposed ? "underline decoration-annotation decoration-dashed decoration-2 underline-offset-4" : undefined}>{personName(family.spouse)}</span>{" "}
                      <span className="font-mono text-[13px] text-muted-foreground">{lifespanLabel(family.spouse)}</span>
                      {family.spouseProposed && <span className="sr-only"> · proposed relationship</span>}
                    </button>
                  ) : (
                    <span>Other parent not recorded</span>
                  )}
                  {family.marriageYear && <span className="font-mono text-xs">m. {family.marriageYear}</span>}
                  {family.spouse && hasConflict(family.spouse) && (
                    <IconTip label="Competing claims on this person">
                      <span role="img" aria-label="Competing claims" data-conflict-mark="" className="inline-flex size-5 items-center justify-center">
                        <TrustGlyph status="conflict" />
                      </span>
                    </IconTip>
                  )}
                  {family.spouseProposed && (
                    <IconTip label="Proposed relationship, pending review">
                      <span role="img" aria-label="Proposed relationship, pending review" data-trust-mark="unsourced" className="inline-flex size-5 items-center justify-center">
                        <TrustGlyph status="unsourced" />
                      </span>
                    </IconTip>
                  )}
                  <ChildCount count={family.children.length} />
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
    <section aria-labelledby="descendancy-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <h2 id="descendancy-heading" className="sr-only">Descendancy</h2>
      <div data-tree-controls="descendancy" className="flex flex-wrap items-center gap-2">
        <Segmented label="Generations" value={generations} options={GENERATION_OPTIONS} onChange={setGenerations} />
        <label htmlFor="descendancy-anchor" className="sr-only">Start from</label>
        <select
          id="descendancy-anchor"
          value={anchorId}
          onChange={(event) => setAnchorChoice(event.target.value)}
          className="min-h-11 min-w-0 max-w-full flex-1 rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary sm:max-w-xs sm:flex-none"
        >
          {ancestors.map((node) => (
            <option key={node.ahnentafel} value={node.person!.id}>
              {node.generation === 0 ? "Focus · " : `Generation ${node.generation + 1} · `}
              {personName(node.person)} ({compactLifespan(node.person!)})
            </option>
          ))}
        </select>
        <p data-count-scope={includeProposed ? "proposed" : "accepted"} className="text-xs text-muted-foreground">
          <span className="font-mono tabular-nums text-foreground">{tree.totalDescendants}</span> {tree.totalDescendants === 1 ? "descendant" : "descendants"} · {linkScopeLabel(includeProposed)}
        </p>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => setExpanded({ key, ids: new Set(allIds) })} className="min-h-11 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11">Expand all</button>
          <button type="button" onClick={() => setExpanded({ key, ids: new Set() })} className="min-h-11 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11">Collapse all</button>
          <HelpToggle label="How to read the descendancy" title="Reading the descendancy" legend={treeLegend()}>
            <p>Descendants are grouped under each spouse, in birth order. Use Start from to begin at an ancestor.</p>
            <p>Click a name to inspect; double-click to recentre the Atlas on them.</p>
          </HelpToggle>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border-subtle bg-card p-2">
        {tree.root ? (
          <ul className="grid min-w-[520px] gap-1 text-base">
            <Branch
              node={tree.root}
              expanded={expanded}
              toggle={toggle}
              selectedId={selectedId}
              onSelect={onSelect}
              onFocus={onFocus}
              onMore={generations < 6 ? () => setGenerations(generations + 1) : undefined}
            />
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Choose a person to see their descendants.</p>
        )}
        {tree.root && tree.totalDescendants === 0 && (
          <p className="mt-2 px-3 text-sm text-muted-foreground">
            No children are recorded for {personName(tree.root.person)}
            {includeProposed ? "" : " through accepted links"} yet.{" "}
            {includeProposed ? "Try starting from an ancestor above." : "Proposed links are hidden; turn on Proposed at the top to include them, or start from an ancestor above."}
          </p>
        )}
      </div>
      <TreeKeyStrip includeProposed={includeProposed} />
    </section>
  );
}
