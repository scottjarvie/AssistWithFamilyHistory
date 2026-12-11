import { deceasedDateUnknownLabel } from "../vault/lifespan";
/**
 * Shared, memoized indexes over one Atlas snapshot. Every view builder reads
 * through these maps, so a 1,500 person vault is indexed once per snapshot.
 */
import type {
  AtlasCitation,
  AtlasClaim,
  AtlasEvent,
  AtlasPerson,
  AtlasPersonEvent,
  AtlasPlace,
  AtlasRelationshipFact,
  AtlasSnapshot,
  AtlasSource,
} from "./types";

export type SpouseLink = { spouseId: string; relationshipId: string; facts: AtlasRelationshipFact[]; proposed: boolean };
export type PersonEventLink = { event: AtlasEvent; role: AtlasPersonEvent["role"] };

export type AtlasIndex = {
  includeProposed: boolean;
  people: Map<string, AtlasPerson>;
  parents: Map<string, string[]>;
  children: Map<string, string[]>;
  spouses: Map<string, SpouseLink[]>;
  proposedParents: Map<string, string[]>;
  proposedChildren: Map<string, string[]>;
  proposedSpouses: Map<string, SpouseLink[]>;
  parentChildRelationship: Map<string, string>;
  /** Parent>Child keys backed by an explicitly accepted relationship. */
  parentChildAccepted: Set<string>;
  /** Parent>Child keys in `parents`/`children` that come from a proposed relationship. */
  parentChildProposed: Set<string>;
  events: Map<string, AtlasEvent>;
  eventsByPerson: Map<string, PersonEventLink[]>;
  peopleByEvent: Map<string, { personId: string; role: AtlasPersonEvent["role"] }[]>;
  places: Map<string, AtlasPlace>;
  placeChildren: Map<string, string[]>;
  sources: Map<string, AtlasSource>;
  citations: Map<string, AtlasCitation>;
  citationsBySource: Map<string, AtlasCitation[]>;
  citationIdsByTarget: Map<string, string[]>;
  claimsByPerson: Map<string, AtlasClaim[]>;
  claimsBySource: Map<string, AtlasClaim[]>;
};

const establishedCache = new WeakMap<AtlasSnapshot, AtlasIndex>();
const withProposedCache = new WeakMap<AtlasSnapshot, AtlasIndex>();

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export const targetKey = (type: string, id: string) => `${type}:${id}`;

export function indexAtlas(snapshot: AtlasSnapshot, includeProposed = false): AtlasIndex {
  const bucket = includeProposed ? withProposedCache : establishedCache;
  const cached = bucket.get(snapshot);
  if (cached) return cached;
  const people = new Map(snapshot.people.map((person) => [person.id, person]));
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  const spouses = new Map<string, SpouseLink[]>();
  const proposedParents = new Map<string, string[]>();
  const proposedChildren = new Map<string, string[]>();
  const proposedSpouses = new Map<string, SpouseLink[]>();
  const parentChildRelationship = new Map<string, string>();
  const parentChildAccepted = new Set<string>();
  const parentChildProposed = new Set<string>();
  const addEstablished = (row: AtlasSnapshot["relationships"][number], accepted: boolean) => {
    if (row.type === "ParentChild") {
      const key = `${row.person1}>${row.person2}`;
      if (accepted) parentChildAccepted.add(key);
      const existing = parents.get(row.person2) ?? [];
      if (existing.includes(row.person1)) return;
      push(parents, row.person2, row.person1);
      push(children, row.person1, row.person2);
      parentChildRelationship.set(key, row.id);
    } else if (row.type === "Couple") {
      if ((spouses.get(row.person1) ?? []).some((link) => link.spouseId === row.person2)) return;
      push(spouses, row.person1, { spouseId: row.person2, relationshipId: row.id, facts: row.facts, proposed: false });
      push(spouses, row.person2, { spouseId: row.person1, relationshipId: row.id, facts: row.facts, proposed: false });
    }
  };
  // Pass 1a: index explicitly accepted relationships first so they always take precedence.
  for (const row of snapshot.relationships) {
    if (row.reviewStatus === "accepted") addEstablished(row, true);
  }
  // AI-accepted links are established. A human-confirmed link wins when both exist.
  for (const row of snapshot.relationships) {
    if (row.reviewStatus === "ai_accepted") addEstablished(row, false);
  }
  // Index legacy unreviewed relationships after explicit decisions.
  for (const row of snapshot.relationships) {
    if (row.reviewStatus === null) addEstablished(row, false);
  }
  // Pass 2: always index proposed edges separately; when opted in, also add them to traversal marked proposed.
  for (const row of snapshot.relationships) {
    if (row.reviewStatus !== "proposed") continue;
    if (row.type === "ParentChild") {
      if (!(proposedParents.get(row.person2) ?? []).includes(row.person1)) {
        push(proposedParents, row.person2, row.person1);
        push(proposedChildren, row.person1, row.person2);
      }
      if (includeProposed && !(parents.get(row.person2) ?? []).includes(row.person1)) {
        push(parents, row.person2, row.person1);
        push(children, row.person1, row.person2);
        parentChildRelationship.set(`${row.person1}>${row.person2}`, row.id);
        parentChildProposed.add(`${row.person1}>${row.person2}`);
      }
    } else if (row.type === "Couple") {
      if (!(proposedSpouses.get(row.person1) ?? []).some((link) => link.spouseId === row.person2)) {
        push(proposedSpouses, row.person1, { spouseId: row.person2, relationshipId: row.id, facts: row.facts, proposed: true });
        push(proposedSpouses, row.person2, { spouseId: row.person1, relationshipId: row.id, facts: row.facts, proposed: true });
      }
      if (includeProposed && !(spouses.get(row.person1) ?? []).some((link) => link.spouseId === row.person2)) {
        push(spouses, row.person1, { spouseId: row.person2, relationshipId: row.id, facts: row.facts, proposed: true });
        push(spouses, row.person2, { spouseId: row.person1, relationshipId: row.id, facts: row.facts, proposed: true });
      }
    }
  }
  const events = new Map(snapshot.events.map((event) => [event.id, event]));
  const eventsByPerson = new Map<string, PersonEventLink[]>();
  const peopleByEvent = new Map<string, { personId: string; role: AtlasPersonEvent["role"] }[]>();
  for (const row of snapshot.personEvents) {
    const event = events.get(row.eventId);
    if (!event) continue;
    push(eventsByPerson, row.personId, { event, role: row.role });
    push(peopleByEvent, row.eventId, { personId: row.personId, role: row.role });
  }
  const places = new Map(snapshot.places.map((place) => [place.id, place]));
  const placeChildren = new Map<string, string[]>();
  for (const place of snapshot.places) if (place.parentId) push(placeChildren, place.parentId, place.id);
  const sources = new Map(snapshot.sources.map((source) => [source.id, source]));
  const citations = new Map(snapshot.citations.map((citation) => [citation.id, citation]));
  const citationsBySource = new Map<string, AtlasCitation[]>();
  for (const citation of snapshot.citations) push(citationsBySource, citation.sourceId, citation);
  const citationIdsByTarget = new Map<string, string[]>();
  for (const link of snapshot.citationLinks) push(citationIdsByTarget, targetKey(link.targetType, link.targetId), link.citationId);
  const claimsByPerson = new Map<string, AtlasClaim[]>();
  const claimsBySource = new Map<string, AtlasClaim[]>();
  for (const claim of snapshot.claims) {
    push(claimsByPerson, claim.personId, claim);
    push(claimsBySource, claim.sourceId, claim);
  }
  const index: AtlasIndex = {
    includeProposed, people, parents, children, spouses, proposedParents, proposedChildren, proposedSpouses,
    parentChildRelationship, parentChildAccepted, parentChildProposed, events, eventsByPerson, peopleByEvent,
    places, placeChildren, sources, citations, citationsBySource, citationIdsByTarget, claimsByPerson, claimsBySource,
  };
  bucket.set(snapshot, index);
  return index;
}

export function personName(person: Pick<AtlasPerson, "given" | "surname"> | null | undefined): string {
  if (!person) return "Unknown person";
  const name = `${person.given} ${person.surname}`.trim();
  return name || "Unnamed person";
}

export function lifespanLabel(
  person: Pick<AtlasPerson, "birthYear" | "deathYear" | "living"> & Partial<Pick<AtlasPerson, "livingStatusUnknown" | "deathDate">>,
): string {
  const birth = person.birthYear ?? "?";
  if (person.livingStatusUnknown) {
    if (person.deathYear !== null) return `${birth}–${person.deathYear} · status unknown`;
    return person.birthYear ? `b. ${birth} · status unknown` : "Living status unknown";
  }
  if (person.living) {
    if (person.deathYear !== null) return `${birth}–${person.deathYear} (living flag conflict)`;
    return person.birthYear ? `b. ${birth}` : "Living";
  }
  if (person.deathYear === null && !person.deathDate) return deceasedDateUnknownLabel(person.birthYear);
  const death = person.deathYear ?? person.deathDate ?? "?";
  return `${birth}–${death}`;
}

export function proposedRelativesOf(
  index: AtlasIndex,
  personId: string,
): { parents: AtlasPerson[]; spouses: AtlasPerson[]; children: AtlasPerson[] } {
  const mapPeople = (ids: string[]) =>
    ids
      .map((id) => index.people.get(id))
      .filter((person): person is AtlasPerson => Boolean(person))
      .sort(compareByBirth);
  return {
    parents: mapPeople(index.proposedParents.get(personId) ?? []),
    spouses: mapPeople((index.proposedSpouses.get(personId) ?? []).map((link) => link.spouseId)),
    children: mapPeople(index.proposedChildren.get(personId) ?? []),
  };
}

const compareNullableYear = (a: number | null, b: number | null) =>
  (a ?? Number.POSITIVE_INFINITY) - (b ?? Number.POSITIVE_INFINITY);

/** Birth order, then name, then id: deterministic everywhere. */
export function compareByBirth(a: AtlasPerson, b: AtlasPerson): number {
  return compareNullableYear(a.birthYear, b.birthYear) || personName(a).localeCompare(personName(b)) || a.id.localeCompare(b.id);
}

/** Father first, then mother, then parents of unrecorded sex; established edges outrank proposed, and accepted outranks legacy. */
export function orderedParents(index: AtlasIndex, personId: string): { father: AtlasPerson | null; mother: AtlasPerson | null; others: AtlasPerson[] } {
  const established: AtlasPerson[] = [];
  const proposed: AtlasPerson[] = [];
  for (const id of index.parents.get(personId) ?? []) {
    const person = index.people.get(id);
    if (!person) continue;
    const key = `${id}>${personId}`;
    if (index.parentChildProposed.has(key)) proposed.push(person);
    else established.push(person);
  }
  const byId = (a: AtlasPerson, b: AtlasPerson) => a.id.localeCompare(b.id);
  established.sort(
    (a, b) =>
      (index.parentChildAccepted.has(`${a.id}>${personId}`) ? 0 : 1) -
        (index.parentChildAccepted.has(`${b.id}>${personId}`) ? 0 : 1) ||
      byId(a, b),
  );
  proposed.sort(byId);

  const slots: { father: AtlasPerson | null; mother: AtlasPerson | null; others: AtlasPerson[] } = {
    father: null,
    mother: null,
    others: [],
  };
  const fillTier = (tier: AtlasPerson[], blockCrossSexProposed: { fatherMale: boolean; motherFemale: boolean } | null) => {
    const remaining = [...tier];
    if (!slots.father) {
      const idx = remaining.findIndex((person) => person.sex === "male");
      if (idx >= 0) slots.father = remaining.splice(idx, 1)[0]!;
    }
    if (!slots.mother) {
      const idx = remaining.findIndex((person) => person.sex === "female");
      if (idx >= 0) slots.mother = remaining.splice(idx, 1)[0]!;
    }
    if (!slots.father && remaining.length) {
      const idx = blockCrossSexProposed?.motherFemale
        ? remaining.findIndex((person) => person.sex !== "female")
        : 0;
      if (idx >= 0) slots.father = remaining.splice(idx, 1)[0]!;
    }
    if (!slots.mother && remaining.length) {
      const idx = blockCrossSexProposed?.fatherMale
        ? remaining.findIndex((person) => person.sex !== "male")
        : 0;
      if (idx >= 0) slots.mother = remaining.splice(idx, 1)[0]!;
    }
    slots.others.push(...remaining);
  };
  fillTier(established, null);
  fillTier(proposed, { fatherMale: slots.father?.sex === "male", motherFemale: slots.mother?.sex === "female" });
  return slots;
}

export function childrenOf(index: AtlasIndex, personId: string): AtlasPerson[] {
  return (index.children.get(personId) ?? [])
    .map((id) => index.people.get(id))
    .filter((person): person is AtlasPerson => Boolean(person))
    .sort(compareByBirth);
}

export function siblingsOf(index: AtlasIndex, personId: string): AtlasPerson[] {
  const seen = new Set<string>([personId]);
  const result: AtlasPerson[] = [];
  for (const parentId of index.parents.get(personId) ?? []) {
    for (const child of childrenOf(index, parentId)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      result.push(child);
    }
  }
  return result.sort(compareByBirth);
}

export function spousesOf(index: AtlasIndex, personId: string): { person: AtlasPerson; link: SpouseLink }[] {
  return (index.spouses.get(personId) ?? [])
    .map((link) => ({ person: index.people.get(link.spouseId), link }))
    .filter((row): row is { person: AtlasPerson; link: SpouseLink } => Boolean(row.person))
    .sort((a, b) => compareNullableYear(marriageYear(a.link), marriageYear(b.link)) || compareByBirth(a.person, b.person));
}

export function marriageYear(link: SpouseLink | null | undefined): number | null {
  if (!link) return null;
  const fact = link.facts.find((row) => /marri/i.test(row.type)) ?? link.facts[0];
  return fact?.year ?? null;
}

/** Immediate family around a focus person: parents, spouses, siblings and children. */
export function immediateFamilyIds(index: AtlasIndex, personId: string): string[] {
  const ids = new Set<string>([personId]);
  for (const id of index.parents.get(personId) ?? []) ids.add(id);
  for (const { person } of spousesOf(index, personId)) ids.add(person.id);
  for (const person of siblingsOf(index, personId)) ids.add(person.id);
  for (const person of childrenOf(index, personId)) ids.add(person.id);
  return [...ids].filter((id) => index.people.has(id));
}

/** Search by name, alternate name or FamilySearch ID; exact FS ID wins. */
export function searchPeople(snapshot: AtlasSnapshot, query: string, limit = 12): AtlasPerson[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const tokens = needle.split(/\s+/);
  const scored: { person: AtlasPerson; score: number }[] = [];
  for (const person of snapshot.people) {
    const fsId = person.fsId?.toLowerCase() ?? "";
    if (fsId && fsId === needle) {
      scored.push({ person, score: 0 });
      continue;
    }
    const haystack = [personName(person), ...person.alternateNames, ...(person.spellingVariants ?? []), fsId].join(" ").toLowerCase();
    if (!tokens.every((token) => haystack.includes(token))) continue;
    const name = personName(person).toLowerCase();
    scored.push({ person, score: name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : 3 });
  }
  return scored
    .sort((a, b) => a.score - b.score || compareByBirth(a.person, b.person))
    .slice(0, limit)
    .map((row) => row.person);
}

function ancestorCount(index: AtlasIndex, personId: string, depth: number): number {
  let frontier = [personId];
  let count = 0;
  for (let generation = 0; generation < depth && frontier.length; generation++) {
    const next: string[] = [];
    for (const id of frontier) for (const parent of index.parents.get(id) ?? []) next.push(parent);
    count += next.length;
    frontier = next;
  }
  return count;
}

/**
 * A sensible starting focus: the youngest-generation person with the deepest
 * recorded ancestry (a likely home person). Falls back to the first person.
 */
export function defaultFocusPersonId(snapshot: AtlasSnapshot, includeProposed = false): string | null {
  if (!snapshot.people.length) return null;
  const index = indexAtlas(snapshot, includeProposed);
  let best: { id: string; score: number } | null = null;
  for (const person of snapshot.people) {
    if (!(index.parents.get(person.id) ?? []).length) continue;
    const score = ancestorCount(index, person.id, 5) * 10 - (index.children.get(person.id)?.length ?? 0);
    if (!best || score > best.score || (score === best.score && person.id < best.id)) best = { id: person.id, score };
  }
  return best?.id ?? [...snapshot.people].sort(compareByBirth)[0].id;
}

/** A person id or FamilySearch ID from the URL, else a sensible default. */
export function resolveInitialPerson(snapshot: AtlasSnapshot, requested: string | null, includeProposed = false): string | null {
  if (requested) {
    if (indexAtlas(snapshot, includeProposed).people.has(requested)) return requested;
    const byFsId = snapshot.people.find((person) => person.fsId && person.fsId.toLowerCase() === requested.toLowerCase());
    if (byFsId) return byFsId.id;
  }
  return defaultFocusPersonId(snapshot, includeProposed);
}

export function placeLabel(index: AtlasIndex, placeId: string | null, fallback: string | null): string | null {
  if (placeId) {
    const place = index.places.get(placeId);
    if (place) return place.fullName;
  }
  return fallback;
}

/** Distinct source ids supporting a person: claims, person citations and primary-event citations. */
export function sourceIdsForPerson(index: AtlasIndex, personId: string): Set<string> {
  const ids = new Set<string>();
  for (const claim of index.claimsByPerson.get(personId) ?? []) if (claim.status !== "rejected") ids.add(claim.sourceId);
  const addCitations = (key: string) => {
    for (const citationId of index.citationIdsByTarget.get(key) ?? []) {
      const citation = index.citations.get(citationId);
      if (citation) ids.add(citation.sourceId);
    }
  };
  addCitations(targetKey("person", personId));
  for (const link of index.eventsByPerson.get(personId) ?? []) if (link.role === "primary") addCitations(targetKey("event", link.event.id));
  return ids;
}
