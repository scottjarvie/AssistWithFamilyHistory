/**
 * Explorer Lab builders: Evidence X-Ray, FAN-Club Web, Detective Board and
 * Place Time-Machine. Each reads only the projected snapshot.
 */
import {
  childrenOf,
  compareByBirth,
  indexAtlas,
  personName,
  siblingsOf,
  spousesOf,
  type AtlasIndex,
} from "./graph";
import { personGaps } from "./family";
import type { AtlasCitation, AtlasClaim, AtlasContext, AtlasEvent, AtlasPerson, AtlasSnapshot, AtlasSource } from "./types";

/* ------------------------------------------------------------------ X-Ray */

export type XRaySourceRow = {
  source: AtlasSource;
  citationCount: number;
  claimCount: number;
  conflictCount: number;
  personCount: number;
};

export type XRayTarget = { type: string; id: string; label: string };

export type CompetingClaims = { personId: string; personName: string; factType: string; claims: (AtlasClaim & { sourceTitle: string })[] };

export type EvidenceXRay = {
  sources: XRaySourceRow[];
  evidenceIncomplete: boolean;
  selected: {
    source: AtlasSource;
    citations: { citation: AtlasCitation; targets: XRayTarget[] }[];
    people: { person: AtlasPerson; claims: AtlasClaim[] }[];
    claimsByStatus: Record<AtlasClaim["status"], number>;
    competing: CompetingClaims[];
  } | null;
};

const normalizeValue = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function targetLabel(index: AtlasIndex, type: string, id: string): string {
  if (type === "person") return personName(index.people.get(id));
  if (type === "event") {
    const event = index.events.get(id);
    if (!event) return "Event";
    const who = (index.peopleByEvent.get(id) ?? []).find((row) => row.role === "primary");
    return `${event.label}${event.year ? ` ${event.year}` : ""}${who ? ` · ${personName(index.people.get(who.personId))}` : ""}`;
  }
  if (type === "place") return index.places.get(id)?.fullName ?? "Place";
  return "Relationship";
}

/** Sources ranked by open conflict and claim volume; one selected source opened in full. */
export function buildEvidenceXRay(snapshot: AtlasSnapshot, sourceId?: string | null): EvidenceXRay {
  const index = indexAtlas(snapshot);
  const targetsByCitation = new Map<string, XRayTarget[]>();
  for (const link of snapshot.citationLinks) {
    const list = targetsByCitation.get(link.citationId) ?? [];
    list.push({ type: link.targetType, id: link.targetId, label: targetLabel(index, link.targetType, link.targetId) });
    targetsByCitation.set(link.citationId, list);
  }
  const peopleBySource = new Map<string, Set<string>>();
  const addPerson = (source: string, person: string) => {
    const set = peopleBySource.get(source) ?? new Set<string>();
    set.add(person);
    peopleBySource.set(source, set);
  };
  for (const claim of snapshot.claims) addPerson(claim.sourceId, claim.personId);
  for (const citation of snapshot.citations) {
    for (const target of targetsByCitation.get(citation.id) ?? []) {
      if (target.type === "person" && index.people.has(target.id)) addPerson(citation.sourceId, target.id);
      if (target.type === "event") for (const row of index.peopleByEvent.get(target.id) ?? []) addPerson(citation.sourceId, row.personId);
    }
  }
  const sources: XRaySourceRow[] = snapshot.sources
    .map((source) => {
      const claims = index.claimsBySource.get(source.id) ?? [];
      return {
        source,
        citationCount: (index.citationsBySource.get(source.id) ?? []).length,
        claimCount: claims.length,
        conflictCount: claims.filter((claim) => claim.status === "conflict").length,
        personCount: peopleBySource.get(source.id)?.size ?? 0,
      };
    })
    .sort((a, b) => b.conflictCount - a.conflictCount || b.claimCount - a.claimCount || b.citationCount - a.citationCount || a.source.title.localeCompare(b.source.title));
  const evidenceIncomplete =
    snapshot.limits.persons.capped ||
    snapshot.limits.relationships.capped ||
    snapshot.limits.events.capped ||
    snapshot.limits.personEvents.capped ||
    snapshot.limits.places.capped ||
    snapshot.limits.sources.capped ||
    snapshot.limits.citations.capped ||
    snapshot.limits.citationLinks.capped ||
    snapshot.limits.sourceFacts.capped;
  const chosen = (sourceId && index.sources.get(sourceId)) || sources[0]?.source || null;
  if (!chosen) return { sources, evidenceIncomplete, selected: null };
  const claims = index.claimsBySource.get(chosen.id) ?? [];
  const byPerson = new Map<string, AtlasClaim[]>();
  for (const claim of claims) byPerson.set(claim.personId, [...(byPerson.get(claim.personId) ?? []), claim]);
  for (const id of peopleBySource.get(chosen.id) ?? []) if (!byPerson.has(id)) byPerson.set(id, []);
  const people = [...byPerson.entries()]
    .map(([id, list]) => ({ person: index.people.get(id), claims: list }))
    .filter((row): row is { person: AtlasPerson; claims: AtlasClaim[] } => Boolean(row.person))
    .sort((a, b) => compareByBirth(a.person, b.person));
  const claimsByStatus: Record<AtlasClaim["status"], number> = { accepted: 0, ai_accepted: 0, candidate: 0, conflict: 0, rejected: 0 };
  for (const claim of claims) claimsByStatus[claim.status] += 1;
  const competing: CompetingClaims[] = [];
  const seen = new Set<string>();
  for (const claim of claims) {
    const key = `${claim.personId}|${claim.factType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const related = (index.claimsByPerson.get(claim.personId) ?? []).filter((row) => row.factType === claim.factType && row.status !== "rejected");
    const values = new Set(related.map((row) => normalizeValue(`${row.value} ${row.date ?? ""} ${row.place ?? ""}`)));
    if (values.size < 2 && !related.some((row) => row.status === "conflict")) continue;
    competing.push({
      personId: claim.personId,
      personName: personName(index.people.get(claim.personId)),
      factType: claim.factType,
      claims: related.map((row) => ({ ...row, sourceTitle: index.sources.get(row.sourceId)?.title ?? "Unlisted source" })),
    });
  }
  return {
    sources,
    evidenceIncomplete,
    selected: {
      source: chosen,
      citations: (index.citationsBySource.get(chosen.id) ?? []).map((citation) => ({ citation, targets: targetsByCitation.get(citation.id) ?? [] })),
      people,
      claimsByStatus,
      competing,
    },
  };
}

/* --------------------------------------------------------------- FAN club */

export type FanClubRing = "family" | "friend" | "associate" | "neighbor";

export const FAN_CLUB_RINGS: { id: FanClubRing; label: string; description: string }[] = [
  { id: "family", label: "Family", description: "Parents, spouses, siblings and children" },
  { id: "friend", label: "Friends", description: "People linked to the focus person by a recorded connection" },
  { id: "associate", label: "Associates", description: "Witnesses and participants on shared events" },
  { id: "neighbor", label: "Neighbours", description: "People at the same places in overlapping years" },
];

export type FanClubNode = {
  person: AtlasPerson;
  ring: FanClubRing;
  reasons: string[];
  weight: number;
  angle: number;
  radius: number;
};

export type FanClubNetwork = {
  focus: AtlasPerson | null;
  nodes: FanClubNode[];
  counts: Record<FanClubRing, number>;
  truncated: boolean;
};

const MAX_FAN_CLUB = 48;
const NEIGHBOR_WINDOW = 10;

function placeYears(index: AtlasIndex, person: AtlasPerson): Map<string, number[]> {
  const result = new Map<string, number[]>();
  const add = (placeId: string | null, year: number | null) => {
    if (!placeId || year === null) return;
    result.set(placeId, [...(result.get(placeId) ?? []), year]);
  };
  add(person.birthPlaceId, person.birthYear);
  add(person.deathPlaceId, person.deathYear);
  for (const link of index.eventsByPerson.get(person.id) ?? []) add(link.event.placeId, link.event.year);
  return result;
}

/** Friends, Associates and Neighbours around one person, laid out as a radial cluster. */
export function buildFanClubNetwork(
  snapshot: AtlasSnapshot,
  focusPersonId: string | null,
  options: { includeProposed?: boolean } = {},
): FanClubNetwork {
  const index = indexAtlas(snapshot, options.includeProposed === true);
  const counts: Record<FanClubRing, number> = { family: 0, friend: 0, associate: 0, neighbor: 0 };
  const focus = focusPersonId ? index.people.get(focusPersonId) ?? null : null;
  if (!focus) return { focus: null, nodes: [], counts, truncated: false };
  const found = new Map<string, { ring: FanClubRing; reasons: Set<string>; weight: number }>();
  const rank: Record<FanClubRing, number> = { family: 0, friend: 1, associate: 2, neighbor: 3 };
  const add = (personId: string, ring: FanClubRing, reason: string, weight: number) => {
    if (personId === focus.id || !index.people.has(personId)) return;
    const row = found.get(personId);
    if (!row) {
      found.set(personId, { ring, reasons: new Set([reason]), weight });
      return;
    }
    row.reasons.add(reason);
    row.weight += weight;
    if (rank[ring] < rank[row.ring]) row.ring = ring;
  };
  for (const id of index.parents.get(focus.id) ?? []) add(id, "family", "Parent", 3);
  for (const { person } of spousesOf(index, focus.id)) add(person.id, "family", "Spouse", 3);
  for (const person of siblingsOf(index, focus.id)) add(person.id, "family", "Sibling", 2);
  for (const person of childrenOf(index, focus.id)) add(person.id, "family", "Child", 2);
  for (const connection of snapshot.connections) {
    if (connection.relation === "possibly_same_as" || connection.relation === "spelling_variant") continue;
    if (connection.fromKind === "person" && connection.toKind === "person") {
      const other = connection.fromId === focus.id ? connection.toId : connection.toId === focus.id ? connection.fromId : null;
      if (other) add(other, "friend", `Connection: ${connection.relation.replaceAll("_", " ")}${connection.state === "proposed" ? " (proposed)" : ""}`, 2);
    }
  }
  for (const link of index.eventsByPerson.get(focus.id) ?? []) {
    for (const row of index.peopleByEvent.get(link.event.id) ?? []) {
      if (row.personId === focus.id) continue;
      const role = row.role === "primary" ? "participant" : row.role;
      add(row.personId, "associate", `${link.event.label}${link.event.year ? ` ${link.event.year}` : ""} · ${role}`, 2);
    }
  }
  const focusPlaces = placeYears(index, focus);
  if (focusPlaces.size) {
    for (const person of snapshot.people) {
      if (person.id === focus.id) continue;
      for (const [placeId, years] of placeYears(index, person)) {
        const focusYears = focusPlaces.get(placeId);
        if (!focusYears) continue;
        const overlap = years.some((year) => focusYears.some((focusYear) => Math.abs(year - focusYear) <= NEIGHBOR_WINDOW));
        if (overlap) {
          add(person.id, "neighbor", `${index.places.get(placeId)?.name ?? "Same place"} · ${Math.min(...years)}`, 1);
          break;
        }
      }
    }
  }
  const rows = [...found.entries()]
    .map(([id, row]) => ({ person: index.people.get(id)!, ring: row.ring, reasons: [...row.reasons].sort(), weight: row.weight }))
    .sort((a, b) => rank[a.ring] - rank[b.ring] || b.weight - a.weight || compareByBirth(a.person, b.person));
  const truncated = rows.length > MAX_FAN_CLUB;
  const kept = rows.slice(0, MAX_FAN_CLUB);
  for (const row of kept) counts[row.ring] += 1;
  // Sectors: family on top, then friends, associates and neighbours clockwise.
  const sectors: FanClubRing[] = ["family", "friend", "associate", "neighbor"];
  const present = sectors.filter((ring) => counts[ring] > 0);
  const sectorWidth = present.length ? 360 / present.length : 360;
  const nodes: FanClubNode[] = [];
  present.forEach((ring, sectorIndex) => {
    const members = kept.filter((row) => row.ring === ring);
    const start = -90 + sectorIndex * sectorWidth;
    members.forEach((row, i) => {
      const angle = start + ((i + 0.5) / members.length) * sectorWidth;
      const baseRadius = ring === "family" ? 0.42 : ring === "friend" ? 0.6 : ring === "associate" ? 0.72 : 0.86;
      nodes.push({ ...row, angle, radius: baseRadius + (i % 2) * 0.07 });
    });
  });
  return { focus, nodes, counts, truncated };
}

/* ---------------------------------------------------------- Detective board */

export type ConflictCase = { personId: string; person: AtlasPerson; factType: string; claims: (AtlasClaim & { sourceTitle: string })[] };
export type DuplicateCase = { a: AtlasPerson; b: AtlasPerson; reason: string; connectionId: string | null; state: "proposed" | "accepted" | "suggested" };
export type MissingCase = { person: AtlasPerson; gaps: string[]; priority: number };

export type DetectiveBoard = {
  conflicts: ConflictCase[];
  duplicates: DuplicateCase[];
  candidatePids: { person: AtlasPerson; fsId: string; note?: string }[];
  missing: MissingCase[];
  totals: { conflicts: number; duplicates: number; candidatePids: number; missing: number };
};

const CENSUS_FROM = 1790;
const CENSUS_TO = 1950;

export function buildDetectiveBoard(snapshot: AtlasSnapshot, options: { limit?: number; includeProposed?: boolean } = {}): DetectiveBoard {
  const index = indexAtlas(snapshot, options.includeProposed === true);
  const limit = options.limit ?? 60;
  const conflictGroups = new Map<string, ConflictCase>();
  for (const claim of snapshot.claims) {
    if (claim.status !== "conflict") continue;
    const person = index.people.get(claim.personId);
    if (!person) continue;
    const key = `${claim.personId}|${claim.factType}`;
    if (conflictGroups.has(key)) continue;
    const related = (index.claimsByPerson.get(claim.personId) ?? []).filter((row) => row.factType === claim.factType && row.status !== "rejected");
    conflictGroups.set(key, {
      personId: claim.personId,
      person,
      factType: claim.factType,
      claims: related.map((row) => ({ ...row, sourceTitle: index.sources.get(row.sourceId)?.title ?? "Unlisted source" })),
    });
  }
  const conflicts = [...conflictGroups.values()].sort((a, b) => b.claims.length - a.claims.length || compareByBirth(a.person, b.person));

  const duplicates: DuplicateCase[] = [];
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const listed = new Set<string>();
  for (const connection of snapshot.connections) {
    if (connection.relation !== "possibly_same_as" || connection.fromKind !== "person" || connection.toKind !== "person") continue;
    const a = index.people.get(connection.fromId);
    const b = index.people.get(connection.toId);
    if (!a || !b || a.id === b.id) continue;
    const key = pairKey(a.id, b.id);
    if (listed.has(key)) continue;
    listed.add(key);
    duplicates.push({ a, b, reason: "Recorded as possibly the same person", connectionId: connection.id, state: connection.state });
  }
  const related = new Set<string>();
  for (const row of snapshot.relationships) related.add(pairKey(row.person1, row.person2));
  const byName = new Map<string, AtlasPerson[]>();
  for (const person of snapshot.people) {
    if (person.birthYear === null || !person.given || !person.surname) continue;
    const key = `${person.given.toLowerCase().split(/\s+/)[0]}|${person.surname.toLowerCase()}`;
    byName.set(key, [...(byName.get(key) ?? []), person]);
  }
  for (const group of byName.values()) {
    if (group.length < 2 || group.length > 12) continue;
    const sorted = [...group].sort(compareByBirth);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        if (Math.abs((a.birthYear as number) - (b.birthYear as number)) > 2) continue;
        const key = pairKey(a.id, b.id);
        if (listed.has(key) || related.has(key)) continue;
        listed.add(key);
        duplicates.push({ a, b, reason: `Same name, births ${a.birthYear} and ${b.birthYear}`, connectionId: null, state: "suggested" });
      }
    }
  }

  const missing: MissingCase[] = [];
  for (const person of snapshot.people) {
    if (person.living) continue;
    const gaps = personGaps(index, person);
    const lived = person.birthYear !== null ? [person.birthYear, person.deathYear ?? person.birthYear + 60] : null;
    if (lived && lived[1] >= CENSUS_FROM && lived[0] <= CENSUS_TO) {
      const hasCensus =
        (index.claimsByPerson.get(person.id) ?? []).some((claim) => claim.factType === "census_residence" && claim.status !== "rejected") ||
        (index.eventsByPerson.get(person.id) ?? []).some((link) => link.event.type === "census");
      if (!hasCensus) gaps.push("Census");
    }
    if (!gaps.length) continue;
    const priority = gaps.reduce((sum, gap) => sum + (gap === "Sources" ? 3 : gap === "Birth date" || gap === "Parents" ? 2 : 1), 0);
    missing.push({ person, gaps, priority });
  }
  missing.sort((a, b) => b.priority - a.priority || compareByBirth(a.person, b.person));
  const candidatePids = snapshot.people.flatMap(person => person.living || person.livingStatusUnknown ? [] :
    (person.duplicateCandidatePids ?? []).map(candidate => ({ person, ...candidate })));
  return {
    candidatePids: candidatePids.slice(0, limit),
    conflicts: conflicts.slice(0, limit),
    duplicates: duplicates.slice(0, limit),
    missing: missing.slice(0, limit),
    totals: { conflicts: conflicts.length, duplicates: duplicates.length, candidatePids: candidatePids.length, missing: missing.length },
  };
}

/* ------------------------------------------------------ Place time-machine */

export type PlaceOption = {
  placeId: string;
  name: string;
  catalogued: boolean;
  activity: number;
  firstYear: number | null;
  lastYear: number | null;
};

const TEXT_PLACE_PREFIX = "text:";

function textPlaceKey(name: string | null | undefined): { key: string; label: string } | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  return { key: `${TEXT_PLACE_PREFIX}${trimmed.toLowerCase()}`, label: trimmed };
}

/** Places with dated activity (catalogued places plus unlinked text places), busiest first. */
export function placeOptions(snapshot: AtlasSnapshot): PlaceOption[] {
  const index = indexAtlas(snapshot);
  const stats = new Map<string, { name: string; catalogued: boolean; activity: number; years: number[] }>();
  const add = (placeId: string | null, fallbackName: string | null, year: number | null) => {
    if (placeId && index.places.has(placeId)) {
      const row = stats.get(placeId) ?? { name: index.places.get(placeId)!.fullName, catalogued: true, activity: 0, years: [] };
      row.activity += 1;
      if (year !== null) row.years.push(year);
      stats.set(placeId, row);
      return;
    }
    const text = textPlaceKey(fallbackName);
    if (!text) return;
    const row = stats.get(text.key) ?? { name: text.label, catalogued: false, activity: 0, years: [] };
    row.activity += 1;
    if (year !== null) row.years.push(year);
    stats.set(text.key, row);
  };
  for (const person of snapshot.people) {
    add(person.birthPlaceId, person.birthPlaceName, person.birthYear);
    add(person.deathPlaceId, person.deathPlaceName, person.deathYear);
  }
  for (const event of snapshot.events) add(event.placeId, event.placeName, event.year);
  for (const context of snapshot.contexts) add(context.placeId, null, context.startYear);
  return [...stats.entries()]
    .map(([placeId, row]) => ({
      placeId,
      name: row.name,
      catalogued: row.catalogued,
      activity: row.activity,
      firstYear: row.years.length ? Math.min(...row.years) : null,
      lastYear: row.years.length ? Math.max(...row.years) : null,
    }))
    .sort((a, b) => Number(b.catalogued) - Number(a.catalogued) || b.activity - a.activity || a.name.localeCompare(b.name));
}

export type PlaceTimeMachine = {
  place: { id: string; name: string; catalogued: boolean } | null;
  includedPlaceIds: string[];
  window: { start: number; end: number };
  range: { minYear: number; maxYear: number } | null;
  decades: { decade: number; count: number }[];
  people: { person: AtlasPerson; touches: string[] }[];
  events: { event: AtlasEvent; people: AtlasPerson[] }[];
  contexts: AtlasContext[];
};

function descendantPlaces(index: AtlasIndex, placeId: string): Set<string> {
  const result = new Set<string>([placeId]);
  const queue = [placeId];
  while (queue.length && result.size < 500) {
    const next = queue.shift()!;
    for (const child of index.placeChildren.get(next) ?? []) {
      if (result.has(child)) continue;
      result.add(child);
      queue.push(child);
    }
  }
  return result;
}

export type DecadeBucket = {
  startDecade: number;
  endYear: number;
  count: number;
  label: string;
};

export const MAX_HISTOGRAM_BARS = 60;

/**
 * Group sparse decade counts into at most `maxBars` evenly-spaced buckets so
 * wide or historical date spans never allocate unbounded DOM nodes.
 */
export function buildDecadeHistogramBuckets(
  decades: readonly { decade: number; count: number }[],
  minDecade: number,
  maxDecade: number,
  maxBars = MAX_HISTOGRAM_BARS,
): DecadeBucket[] {
  if (!Number.isFinite(minDecade) || !Number.isFinite(maxDecade)) return [];
  const lo = Math.min(minDecade, maxDecade);
  const hi = Math.max(minDecade, maxDecade);
  const totalDecades = Math.max(1, Math.floor((hi - lo) / 10) + 1);
  const clampedMax = Math.max(1, Math.trunc(maxBars));
  const decadesPerBar = Math.max(1, Math.ceil(totalDecades / clampedMax));
  const barCount = Math.min(clampedMax, Math.ceil(totalDecades / decadesPerBar));
  const buckets: DecadeBucket[] = Array.from({ length: barCount }, (_, i) => {
    const startDecade = lo + i * decadesPerBar * 10;
    const endYear = startDecade + decadesPerBar * 10 - 1;
    return {
      startDecade,
      endYear,
      count: 0,
      label: decadesPerBar === 1 ? `${startDecade}s` : `${startDecade}–${endYear}`,
    };
  });
  for (const row of decades) {
    if (row.decade < lo || row.decade > hi) continue;
    const idx = Math.min(buckets.length - 1, Math.floor((row.decade - lo) / (decadesPerBar * 10)));
    if (idx >= 0) buckets[idx].count += row.count;
  }
  return buckets;
}

/** Everyone, every event and every context note touching a place (catalogued or text-matched) in a window. */
export function buildPlaceTimeMachine(snapshot: AtlasSnapshot, placeId: string | null, decadeStart: number, decadeEnd: number): PlaceTimeMachine {
  const index = indexAtlas(snapshot);
  const start = Math.min(decadeStart, decadeEnd);
  const end = Math.max(decadeStart, decadeEnd) + 9;
  const empty: PlaceTimeMachine = { place: null, includedPlaceIds: [], window: { start, end }, range: null, decades: [], people: [], events: [], contexts: [] };
  if (!placeId) return empty;
  const isTextPlace = placeId.startsWith(TEXT_PLACE_PREFIX);
  const cataloguedPlace = isTextPlace ? undefined : index.places.get(placeId);
  if (!isTextPlace && !cataloguedPlace) return empty;
  const textNeedle = isTextPlace ? placeId.slice(TEXT_PLACE_PREFIX.length) : null;
  const included = cataloguedPlace ? descendantPlaces(index, cataloguedPlace.id) : new Set<string>();
  let resolvedTextName: string | null = null;
  const matchesPlace = (rowPlaceId: string | null, rowPlaceName: string | null) => {
    if (cataloguedPlace) return Boolean(rowPlaceId && included.has(rowPlaceId));
    if (rowPlaceId && index.places.has(rowPlaceId)) return false;
    const text = textPlaceKey(rowPlaceName);
    if (text && text.key === placeId) {
      if (!resolvedTextName) resolvedTextName = text.label;
      return true;
    }
    return false;
  };
  const years: number[] = [];
  const histogram = new Map<number, number>();
  const tally = (year: number | null) => {
    if (year === null) return;
    years.push(year);
    const decade = Math.floor(year / 10) * 10;
    histogram.set(decade, (histogram.get(decade) ?? 0) + 1);
  };
  const within = (from: number | null, to: number | null) => from !== null && (to ?? from) >= start && from <= end;
  const touches = new Map<string, Set<string>>();
  const touch = (personId: string, label: string) => {
    const set = touches.get(personId) ?? new Set<string>();
    set.add(label);
    touches.set(personId, set);
  };
  for (const person of snapshot.people) {
    if (matchesPlace(person.birthPlaceId, person.birthPlaceName)) {
      tally(person.birthYear);
      if (within(person.birthYear, null)) touch(person.id, `Born ${person.birthYear}`);
    }
    if (matchesPlace(person.deathPlaceId, person.deathPlaceName)) {
      tally(person.deathYear);
      if (within(person.deathYear, null)) touch(person.id, `Died ${person.deathYear}`);
    }
  }
  const events: PlaceTimeMachine["events"] = [];
  for (const event of snapshot.events) {
    if (!matchesPlace(event.placeId, event.placeName)) continue;
    tally(event.year);
    if (!within(event.year, event.endYear)) continue;
    const people = (index.peopleByEvent.get(event.id) ?? [])
      .map((row) => index.people.get(row.personId))
      .filter((person): person is AtlasPerson => Boolean(person));
    for (const person of people) touch(person.id, `${event.label} ${event.year}`);
    events.push({ event, people });
  }
  events.sort((a, b) => (a.event.year ?? 0) - (b.event.year ?? 0) || a.event.label.localeCompare(b.event.label));
  const contexts = cataloguedPlace
    ? snapshot.contexts
      .filter((context) => context.placeId && included.has(context.placeId))
      .filter((context) => {
        tally(context.startYear);
        return context.endYear >= start && context.startYear <= end;
      })
      .sort((a, b) => a.startYear - b.startYear || a.title.localeCompare(b.title))
    : [];
  const people = [...touches.entries()]
    .map(([id, labels]) => ({ person: index.people.get(id)!, touches: [...labels].sort() }))
    .sort((a, b) => compareByBirth(a.person, b.person));
  const decades = [...histogram.entries()].map(([decade, count]) => ({ decade, count })).sort((a, b) => a.decade - b.decade);
  if (isTextPlace && !resolvedTextName && !people.length && !events.length && !years.length) return empty;
  return {
    place: cataloguedPlace
      ? { id: cataloguedPlace.id, name: cataloguedPlace.fullName, catalogued: true }
      : { id: placeId, name: resolvedTextName ?? textNeedle ?? "Place", catalogued: false },
    includedPlaceIds: [...included],
    window: { start, end },
    range: years.length ? { minYear: Math.min(...years), maxYear: Math.max(...years) } : null,
    decades,
    people,
    events,
    contexts,
  };
}
