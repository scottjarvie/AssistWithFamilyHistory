/**
 * Family-structure builders: pedigree, fan chart, descendancy and the family
 * group sheet. Pure and deterministic; generation limits bound every walk, so
 * pedigree collapse or bad cyclic data can never loop.
 */
import {
  childrenOf,
  indexAtlas,
  marriageYear,
  orderedParents,
  personName,
  placeLabel,
  proposedRelativesOf,
  siblingsOf,
  spousesOf,
  targetKey,
  type AtlasIndex,
} from "./graph";
import type { AtlasCitation, AtlasEvent, AtlasPerson, AtlasProofState, AtlasSnapshot } from "./types";

export const MAX_PEDIGREE_GENERATIONS = 8;
export const MAX_FAN_GENERATIONS = 6;
export const MAX_DESCENDANCY_GENERATIONS = 8;

const clampGenerations = (value: number, max: number) =>
  Math.max(1, Math.min(max, Number.isFinite(value) ? Math.trunc(value) : 4));

export type PedigreeNode = {
  /** Ahnentafel number: root 1, father 2n, mother 2n+1. */
  ahnentafel: number;
  generation: number;
  /** Position within its generation, 0 .. 2^generation - 1. */
  slot: number;
  person: AtlasPerson | null;
  /** True when this person also appears in a lower-numbered slot (pedigree collapse). */
  repeated: boolean;
  /** True when the person is their own recorded ancestor; the line stops here. */
  cyclic: boolean;
  /** True when the parent link leading to this slot is a proposed relationship. */
  edgeProposed: boolean;
};

export type PedigreeTree = {
  rootId: string | null;
  generations: number;
  nodes: PedigreeNode[];
  /** Known people per generation, index = generation. */
  knownByGeneration: number[];
  /** Highest generation holding at least one known person. */
  deepestGeneration: number;
};

/** The ancestor tree as Ahnentafel slots, empty slots included so gaps are visible. */
export function buildPedigreeTree(
  snapshot: AtlasSnapshot,
  rootPersonId: string | null,
  maxGenerations = 4,
  options: { includeProposed?: boolean } = {},
): PedigreeTree {
  const generations = clampGenerations(maxGenerations, MAX_PEDIGREE_GENERATIONS);
  const index = indexAtlas(snapshot, options.includeProposed === true);
  const root = rootPersonId ? index.people.get(rootPersonId) ?? null : null;
  const nodes: PedigreeNode[] = [];
  const knownByGeneration = Array.from({ length: generations }, () => 0);
  if (!root) return { rootId: null, generations, nodes, knownByGeneration, deepestGeneration: -1 };
  const seen = new Set<string>();
  const people = new Map<number, AtlasPerson | null>([[1, root]]);
  const proposedSlots = new Set<number>();
  let deepestGeneration = 0;
  for (let generation = 0; generation < generations; generation++) {
    const first = 2 ** generation;
    for (let slot = 0; slot < first; slot++) {
      const ahnentafel = first + slot;
      const person = people.get(ahnentafel) ?? null;
      const repeated = person ? seen.has(person.id) : false;
      let cyclic = false;
      for (let k = Math.floor(ahnentafel / 2); person && k >= 1 && !cyclic; k = Math.floor(k / 2)) {
        if (people.get(k)?.id === person.id) cyclic = true;
      }
      if (person) {
        seen.add(person.id);
        knownByGeneration[generation] += 1;
        deepestGeneration = Math.max(deepestGeneration, generation);
      }
      nodes.push({ ahnentafel, generation, slot, person, repeated, cyclic, edgeProposed: proposedSlots.has(ahnentafel) });
      // Pedigree collapse repeats the shared line in each slot; only a true cycle stops.
      if (person && !cyclic && generation + 1 < generations) {
        const { father, mother } = orderedParents(index, person.id);
        people.set(ahnentafel * 2, father);
        people.set(ahnentafel * 2 + 1, mother);
        if (father && index.parentChildProposed.has(`${father.id}>${person.id}`)) proposedSlots.add(ahnentafel * 2);
        if (mother && index.parentChildProposed.has(`${mother.id}>${person.id}`)) proposedSlots.add(ahnentafel * 2 + 1);
      }
    }
  }
  return { rootId: root.id, generations, nodes, knownByGeneration, deepestGeneration };
}

export type PedigreeLayoutNode = PedigreeNode & { x: number; y: number };

/**
 * Left-to-right layout: generation picks the column, slot picks the row band.
 * Only generations up to the deepest known one are laid out, so the canvas
 * stays proportional to real data.
 */
export function layoutPedigree(
  tree: PedigreeTree,
  options: { nodeWidth?: number; nodeHeight?: number; columnGap?: number; rowGap?: number } = {},
): { nodes: PedigreeLayoutNode[]; width: number; height: number; links: { from: PedigreeLayoutNode; to: PedigreeLayoutNode }[] } {
  const nodeWidth = options.nodeWidth ?? 200;
  const nodeHeight = options.nodeHeight ?? 64;
  const columnGap = options.columnGap ?? 56;
  const rowGap = options.rowGap ?? 12;
  const shown = Math.max(1, Math.min(tree.generations, tree.deepestGeneration + 2));
  const lastGeneration = shown - 1;
  const rows = 2 ** lastGeneration;
  const height = Math.max(nodeHeight, rows * (nodeHeight + rowGap) - rowGap);
  const width = shown * nodeWidth + (shown - 1) * columnGap;
  const nodes = tree.nodes
    .filter((node) => node.generation <= lastGeneration)
    .map((node) => {
      const band = height / 2 ** node.generation;
      return { ...node, x: node.generation * (nodeWidth + columnGap), y: band * node.slot + band / 2 - nodeHeight / 2 };
    });
  const byNumber = new Map(nodes.map((node) => [node.ahnentafel, node]));
  const links: { from: PedigreeLayoutNode; to: PedigreeLayoutNode }[] = [];
  for (const node of nodes) {
    if (node.ahnentafel === 1) continue;
    const child = byNumber.get(Math.floor(node.ahnentafel / 2));
    if (child && child.person && !child.cyclic) links.push({ from: child, to: node });
  }
  return { nodes, width, height, links };
}

export type FanLens = "generation" | "birthRegion" | "sourceDepth" | "proofStatus" | "gapHeatmap";

export const FAN_LENSES: { id: FanLens; label: string }[] = [
  { id: "generation", label: "Generations" },
  { id: "birthRegion", label: "Birth region" },
  { id: "sourceDepth", label: "Source depth" },
  { id: "proofStatus", label: "Proof status" },
  { id: "gapHeatmap", label: "Missing gaps heatmap" },
];

export const PROOF_STATE_LABELS: Record<AtlasProofState, string> = {
  proof_ready: "Proof ready",
  accepted: "Accepted",
  audited: "Audited",
  harvested: "Harvested",
  conflicted: "Conflicted",
  unsourced: "Unsourced",
};

const PROOF_ORDER: AtlasProofState[] = ["proof_ready", "accepted", "audited", "harvested", "conflicted", "unsourced"];

const COUNTRY_ALIASES = new Map<string, string>([
  ["usa", "United States"],
  ["us", "United States"],
  ["u.s.a.", "United States"],
  ["united states of america", "United States"],
  ["united states", "United States"],
  ["uk", "United Kingdom"],
  ["great britain", "United Kingdom"],
  ["england, united kingdom", "England"],
]);

/** The country-level region of a free-text or catalogued place name. */
export function regionOfPlaceName(name: string | null | undefined): string | null {
  if (!name) return null;
  const parts = name.split(",").map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  const last = parts[parts.length - 1];
  const alias = COUNTRY_ALIASES.get(last.toLowerCase());
  return alias ?? last;
}

/** Missing-evidence findings used by the gap heatmap and the Detective Board. */
export function personGaps(index: AtlasIndex, person: AtlasPerson): string[] {
  const gaps: string[] = [];
  if (person.birthYear === null) gaps.push("Birth date");
  if (!person.birthPlaceId && !person.birthPlaceName) gaps.push("Birth place");
  if (!person.living && person.deathYear === null) gaps.push("Death date");
  if (!(index.parents.get(person.id) ?? []).length) gaps.push("Parents");
  if (person.sourceCount === 0) gaps.push("Sources");
  return gaps;
}

export type LensClass = { key: string; label: string; order: number };

export function classifyFanLens(
  snapshot: AtlasSnapshot,
  person: AtlasPerson | null,
  lens: FanLens,
  generation: number,
  includeProposed = false,
): LensClass {
  if (!person) return { key: "empty", label: "Unknown ancestor", order: 99 };
  switch (lens) {
    case "generation":
      return { key: `gen-${generation}`, label: generation === 0 ? "Focus person" : `Generation ${generation + 1}`, order: generation };
    case "birthRegion": {
      const index = indexAtlas(snapshot, includeProposed);
      const name = placeLabel(index, person.birthPlaceId, person.birthPlaceName);
      const region = regionOfPlaceName(name);
      return region ? { key: `region-${region.toLowerCase()}`, label: region, order: 10 } : { key: "region-unknown", label: "Birth place unknown", order: 98 };
    }
    case "sourceDepth": {
      const count = person.sourceCount;
      if (count === 0) return { key: "sources-0", label: "No sources", order: 0 };
      if (count === 1) return { key: "sources-1", label: "1 source", order: 1 };
      if (count <= 3) return { key: "sources-2", label: "2–3 sources", order: 2 };
      return { key: "sources-4", label: "4+ sources", order: 3 };
    }
    case "proofStatus":
      return { key: `proof-${person.proofState}`, label: PROOF_STATE_LABELS[person.proofState], order: PROOF_ORDER.indexOf(person.proofState) };
    case "gapHeatmap": {
      const gaps = personGaps(indexAtlas(snapshot, includeProposed), person).length;
      if (gaps === 0) return { key: "gaps-0", label: "No open gaps", order: 0 };
      if (gaps === 1) return { key: "gaps-1", label: "1 gap", order: 1 };
      if (gaps === 2) return { key: "gaps-2", label: "2 gaps", order: 2 };
      return { key: "gaps-3", label: "3+ gaps", order: 3 };
    }
  }
}

export type FanArc = {
  ahnentafel: number;
  generation: number;
  slot: number;
  person: AtlasPerson | null;
  edgeProposed: boolean;
  startAngle: number;
  endAngle: number;
  innerRadius: number;
  outerRadius: number;
  lens: LensClass;
};

export type FanChart = {
  rootId: string | null;
  generations: number;
  span: 180 | 360;
  arcs: FanArc[];
  legend: (LensClass & { count: number })[];
  radius: number;
};

/**
 * Fan chart geometry in degrees, 0 at twelve o'clock and clockwise. The root
 * is a centre disc; generation g splits the span into 2^g equal arcs with the
 * paternal line on the left.
 */
export function buildFanChartArcs(
  snapshot: AtlasSnapshot,
  rootPersonId: string | null,
  maxGenerations = 5,
  options: { lens?: FanLens; span?: 180 | 360; centerRadius?: number; ringWidth?: number; includeProposed?: boolean } = {},
): FanChart {
  const generations = clampGenerations(maxGenerations, MAX_FAN_GENERATIONS);
  const lens = options.lens ?? "generation";
  const span = options.span ?? 180;
  const centerRadius = options.centerRadius ?? 70;
  const ringWidth = options.ringWidth ?? 62;
  const includeProposed = options.includeProposed === true;
  const tree = buildPedigreeTree(snapshot, rootPersonId, generations, { includeProposed });
  const start = -span / 2;
  const arcs: FanArc[] = tree.nodes.map((node) => {
    const slots = 2 ** node.generation;
    const width = span / slots;
    const innerRadius = node.generation === 0 ? 0 : centerRadius + (node.generation - 1) * ringWidth;
    return {
      ahnentafel: node.ahnentafel,
      generation: node.generation,
      slot: node.slot,
      person: node.person,
      edgeProposed: node.edgeProposed,
      startAngle: node.generation === 0 ? start : start + node.slot * width,
      endAngle: node.generation === 0 ? start + span : start + (node.slot + 1) * width,
      innerRadius,
      outerRadius: node.generation === 0 ? centerRadius : innerRadius + ringWidth,
      lens: classifyFanLens(snapshot, node.person, lens, node.generation, includeProposed),
    };
  });
  const legendMap = new Map<string, LensClass & { count: number }>();
  for (const arc of arcs) {
    const entry = legendMap.get(arc.lens.key);
    if (entry) entry.count += 1;
    else legendMap.set(arc.lens.key, { ...arc.lens, count: 1 });
  }
  const legend = [...legendMap.values()].sort((a, b) => a.order - b.order || b.count - a.count || a.label.localeCompare(b.label));
  return {
    rootId: tree.rootId,
    generations,
    span,
    arcs: tree.rootId ? arcs : [],
    legend: tree.rootId ? legend : [],
    radius: centerRadius + (generations - 1) * ringWidth,
  };
}

export type DescendancyFamily = {
  spouse: AtlasPerson | null;
  relationshipId: string | null;
  spouseProposed: boolean;
  marriageYear: number | null;
  children: DescendancyNode[];
};

export type DescendancyNode = {
  person: AtlasPerson;
  generation: number;
  families: DescendancyFamily[];
  /** True when children exist beyond the generation limit. */
  truncated: boolean;
  /** True when this person already appears in another (or shallower) branch. */
  repeated: boolean;
  /** True when this person is an ancestor on the active path (cycle). */
  cyclic: boolean;
  /** True when the parent-child link leading to this node is proposed. */
  edgeProposed: boolean;
};

export type DescendancyTree = {
  root: DescendancyNode | null;
  generations: number;
  totalDescendants: number;
  deepestGeneration: number;
};

/**
 * Anchor → spouses → children in birth order, repeated for each generation.
 *
 * Computes shortest generation depth per reachable person via BFS first so a
 * shared descendant reached at the generation limit on one branch can still
 * expand when reached via a shallower path; tracks cycles strictly per path
 * and counts unique descendants excluding the anchor.
 */
export function buildDescendancyTree(
  snapshot: AtlasSnapshot,
  anchorPersonId: string | null,
  maxGenerations = 4,
  options: { includeProposed?: boolean } = {},
): DescendancyTree {
  const generations = clampGenerations(maxGenerations, MAX_DESCENDANCY_GENERATIONS);
  const index = indexAtlas(snapshot, options.includeProposed === true);
  const anchor = anchorPersonId ? index.people.get(anchorPersonId) ?? null : null;
  if (!anchor) return { root: null, generations, totalDescendants: 0, deepestGeneration: -1 };

  // Pass 1: shortest non-cyclic depth from anchor up to `generations - 1`.
  const minGeneration = new Map<string, number>([[anchor.id, 0]]);
  const queue: { id: string; generation: number }[] = [{ id: anchor.id, generation: 0 }];
  while (queue.length) {
    const current = queue.shift()!;
    if (current.generation + 1 >= generations) continue;
    for (const child of childrenOf(index, current.id)) {
      if (minGeneration.has(child.id)) continue;
      minGeneration.set(child.id, current.generation + 1);
      queue.push({ id: child.id, generation: current.generation + 1 });
    }
  }

  const expanded = new Set<string>();
  const uniqueDescendants = new Set<string>();
  let deepest = 0;

  const visit = (person: AtlasPerson, generation: number, ancestorsOnPath: Set<string>, edgeProposed: boolean): DescendancyNode => {
    const cyclic = ancestorsOnPath.has(person.id);
    if (cyclic) {
      return { person, generation, families: [], truncated: false, repeated: true, cyclic: true, edgeProposed };
    }
    if (generation > 0 && person.id !== anchor.id) uniqueDescendants.add(person.id);
    deepest = Math.max(deepest, generation);
    const kids = childrenOf(index, person.id);
    const shallowest = minGeneration.get(person.id) ?? generation;
    const repeated = expanded.has(person.id) || generation > shallowest;
    if (repeated || generation + 1 >= generations) {
      const nextPath = new Set(ancestorsOnPath);
      nextPath.add(person.id);
      const hasUnseenKids = kids.some((child) => !nextPath.has(child.id));
      return { person, generation, families: [], truncated: !repeated && hasUnseenKids, repeated, cyclic: false, edgeProposed };
    }
    expanded.add(person.id);
    const nextPath = new Set(ancestorsOnPath);
    nextPath.add(person.id);
    const spouseList = spousesOf(index, person.id);
    const families: DescendancyFamily[] = spouseList.map(({ person: spouse, link }) => ({
      spouse,
      relationshipId: link.relationshipId,
      spouseProposed: link.proposed,
      marriageYear: marriageYear(link) ?? sharedMarriageEvent(index, person.id, spouse.id)?.year ?? null,
      children: [],
    }));
    const unknown: DescendancyFamily = { spouse: null, relationshipId: null, spouseProposed: false, marriageYear: null, children: [] };
    for (const child of kids) {
      const childProposed = index.parentChildProposed.has(`${person.id}>${child.id}`);
      const otherParents = (index.parents.get(child.id) ?? []).filter((id) => id !== person.id);
      const matchingFamilies = families.filter((row) => row.spouse && otherParents.includes(row.spouse.id));
      const family =
        matchingFamilies.find((row) => !index.parentChildProposed.has(`${row.spouse!.id}>${child.id}`)) ??
        matchingFamilies[0];
      if (family && family.spouse) {
        const coParentProposed = index.parentChildProposed.has(`${family.spouse.id}>${child.id}`);
        if (family.relationshipId === null && !coParentProposed) family.spouseProposed = false;
        family.children.push(visit(child, generation + 1, nextPath, childProposed || coParentProposed));
      } else {
        const otherId =
          otherParents.find((id) => index.people.has(id) && !index.parentChildProposed.has(`${id}>${child.id}`)) ??
          otherParents.find((id) => index.people.has(id));
        if (otherId) {
          const coParentProposed = index.parentChildProposed.has(`${otherId}>${child.id}`);
          const created: DescendancyFamily = {
            spouse: index.people.get(otherId)!,
            relationshipId: null,
            spouseProposed: coParentProposed,
            marriageYear: null,
            children: [visit(child, generation + 1, nextPath, childProposed || coParentProposed)],
          };
          families.push(created);
        } else unknown.children.push(visit(child, generation + 1, nextPath, childProposed));
      }
    }
    if (unknown.children.length) families.push(unknown);
    return { person, generation, families, truncated: false, repeated: false, cyclic: false, edgeProposed };
  };
  const root = visit(anchor, 0, new Set<string>(), false);
  return { root, generations, totalDescendants: uniqueDescendants.size, deepestGeneration: deepest };
}

export type SheetCitation = {
  citation: AtlasCitation;
  sourceTitle: string;
  sourceType: string;
  supports: string[];
};

export type SheetPerson = {
  person: AtlasPerson;
  birthPlace: string | null;
  deathPlace: string | null;
};

export type FamilyGroupSheet = {
  focus: SheetPerson | null;
  includesProposed: boolean;
  parents: (SheetPerson & { role: "Father" | "Mother" | "Parent"; proposed: boolean })[];
  siblings: AtlasPerson[];
  families: {
    spouse: SheetPerson | null;
    spouseProposed: boolean;
    marriage: { year: number | null; date: string | null; place: string | null } | null;
    children: (SheetPerson & { spouseCount: number; proposed: boolean })[];
  }[];
  proposedRelatives: { parents: AtlasPerson[]; spouses: AtlasPerson[]; children: AtlasPerson[] };
  events: AtlasEvent[];
  citations: SheetCitation[];
};

const sheetPerson = (index: AtlasIndex, person: AtlasPerson): SheetPerson => ({
  person,
  birthPlace: placeLabel(index, person.birthPlaceId, person.birthPlaceName),
  deathPlace: placeLabel(index, person.deathPlaceId, person.deathPlaceName),
});

const parentRole = (person: AtlasPerson): "Father" | "Mother" | "Parent" =>
  person.sex === "male" ? "Father" : person.sex === "female" ? "Mother" : "Parent";

/** Find a shared primary marriage event when the relationship record itself has no embedded marriage fact. */
function sharedMarriageEvent(index: AtlasIndex, personA: string, personB: string): AtlasEvent | null {
  const matches: AtlasEvent[] = [];
  for (const link of index.eventsByPerson.get(personA) ?? []) {
    if (link.role !== "primary" || link.event.type !== "marriage") continue;
    if ((index.peopleByEvent.get(link.event.id) ?? []).some((row) => row.personId === personB && row.role === "primary")) {
      matches.push(link.event);
    }
  }
  if (!matches.length) return null;
  matches.sort((a, b) => (a.year ?? Number.POSITIVE_INFINITY) - (b.year ?? Number.POSITIVE_INFINITY) || a.id.localeCompare(b.id));
  return matches[0] ?? null;
}

/** One archival sheet: parents, each marriage, every child in birth order and the citations behind them. */
export function buildFamilyGroupSheet(
  snapshot: AtlasSnapshot,
  focusPersonId: string | null,
  options: { includeProposed?: boolean } = {},
): FamilyGroupSheet {
  const includeProposed = options.includeProposed === true;
  const index = indexAtlas(snapshot, includeProposed);
  const focus = focusPersonId ? index.people.get(focusPersonId) ?? null : null;
  if (!focus) {
    return {
      focus: null,
      includesProposed: includeProposed,
      parents: [],
      siblings: [],
      families: [],
      proposedRelatives: { parents: [], spouses: [], children: [] },
      events: [],
      citations: [],
    };
  }
  const { father, mother, others } = orderedParents(index, focus.id);
  const parents = [father, mother, ...others]
    .filter((person): person is AtlasPerson => Boolean(person))
    .map((person) => ({
      ...sheetPerson(index, person),
      role: parentRole(person),
      proposed: index.parentChildProposed.has(`${person.id}>${focus.id}`),
    }));
  const kids = childrenOf(index, focus.id);
  const spouseEntries = spousesOf(index, focus.id);
  const childrenBySpouse = new Map<string, { child: AtlasPerson; coParentProposed: boolean }[]>();
  const placed = new Set<string>();
  for (const child of kids) {
    const childParents = index.parents.get(child.id) ?? [];
    const matchingSpouses = spouseEntries.filter(({ person: spouse }) => childParents.includes(spouse.id));
    if (!matchingSpouses.length) continue;
    const establishedMatches = matchingSpouses.filter(
      ({ person: spouse }) => !index.parentChildProposed.has(`${spouse.id}>${child.id}`),
    );
    const chosen = establishedMatches.length ? establishedMatches : matchingSpouses;
    for (const { person: spouse } of chosen) {
      const list = childrenBySpouse.get(spouse.id) ?? [];
      list.push({ child, coParentProposed: index.parentChildProposed.has(`${spouse.id}>${child.id}`) });
      childrenBySpouse.set(spouse.id, list);
    }
    placed.add(child.id);
  }
  const families: FamilyGroupSheet["families"] = spouseEntries.map(({ person: spouse, link }) => {
    const fact = link.facts.find((row) => /marri/i.test(row.type)) ?? link.facts[0] ?? null;
    const sharedEvent = fact ? null : sharedMarriageEvent(index, focus.id, spouse.id);
    const spouseChildren = childrenBySpouse.get(spouse.id) ?? [];
    return {
      spouse: sheetPerson(index, spouse),
      spouseProposed: link.proposed,
      marriage: fact
        ? { year: fact.year, date: fact.date, place: placeLabel(index, fact.placeId, fact.placeName) }
        : sharedEvent
          ? { year: sharedEvent.year, date: sharedEvent.date, place: placeLabel(index, sharedEvent.placeId, sharedEvent.placeName) }
          : null,
      children: spouseChildren.map(({ child, coParentProposed }) => ({
        ...sheetPerson(index, child),
        spouseCount: (index.spouses.get(child.id) ?? []).length,
        proposed: index.parentChildProposed.has(`${focus.id}>${child.id}`) || coParentProposed,
      })),
    };
  });
  const remaining = kids.filter((child) => !placed.has(child.id));
  if (remaining.length) {
    families.push({
      spouse: null,
      spouseProposed: false,
      marriage: null,
      children: remaining.map((child) => ({
        ...sheetPerson(index, child),
        spouseCount: (index.spouses.get(child.id) ?? []).length,
        proposed: index.parentChildProposed.has(`${focus.id}>${child.id}`),
      })),
    });
  }
  const events = (index.eventsByPerson.get(focus.id) ?? [])
    .filter((link) => link.role === "primary")
    .map((link) => link.event)
    .sort((a, b) => (a.year ?? 99999) - (b.year ?? 99999) || a.label.localeCompare(b.label));

  const supports = new Map<string, Set<string>>();
  const note = (citationId: string, label: string) => {
    const set = supports.get(citationId) ?? new Set<string>();
    set.add(label);
    supports.set(citationId, set);
  };
  const members: AtlasPerson[] = [focus, ...parents.map((row) => row.person), ...families.flatMap((family) => [
    ...(family.spouse ? [family.spouse.person] : []),
    ...family.children.map((child) => child.person),
  ])];
  for (const member of members) {
    for (const citationId of index.citationIdsByTarget.get(targetKey("person", member.id)) ?? []) note(citationId, personName(member));
    for (const link of index.eventsByPerson.get(member.id) ?? []) {
      if (link.role !== "primary") continue;
      for (const citationId of index.citationIdsByTarget.get(targetKey("event", link.event.id)) ?? []) note(citationId, `${link.event.label} · ${personName(member)}`);
    }
    for (const claim of index.claimsByPerson.get(member.id) ?? []) if (claim.status !== "rejected") note(claim.citationId, `${claim.label} · ${personName(member)}`);
  }
  for (const { link } of spousesOf(index, focus.id)) {
    for (const citationId of index.citationIdsByTarget.get(targetKey("relationship", link.relationshipId)) ?? []) note(citationId, "Marriage");
  }
  const citations: SheetCitation[] = [...supports.entries()]
    .map(([citationId, labels]) => {
      const citation = index.citations.get(citationId);
      if (!citation) return null;
      const source = index.sources.get(citation.sourceId);
      return { citation, sourceTitle: source?.title ?? "Unlisted source", sourceType: source?.type ?? "other", supports: [...labels].sort() };
    })
    .filter((row): row is SheetCitation => row !== null)
    .sort((a, b) => a.sourceTitle.localeCompare(b.sourceTitle) || a.citation.id.localeCompare(b.citation.id));
  return {
    focus: sheetPerson(index, focus),
    includesProposed: includeProposed,
    parents,
    siblings: siblingsOf(index, focus.id),
    families,
    proposedRelatives: includeProposed ? { parents: [], spouses: [], children: [] } : proposedRelativesOf(index, focus.id),
    events,
    citations,
  };
}
