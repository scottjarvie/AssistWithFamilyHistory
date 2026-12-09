/**
 * Server-boundary projections for the Visual Atlas.
 *
 * Every projection copies named fields only. Raw documents, notes, storage
 * ids, provider/image URLs, extracted text and free-text reasons are never
 * read into the Atlas DTO. These functions are pure so the regression tests
 * can prove what can and cannot leave the server.
 */
import type {
  AtlasCitation,
  AtlasCitationLink,
  AtlasClaim,
  AtlasConnection,
  AtlasContext,
  AtlasEvent,
  AtlasPerson,
  AtlasPersonEvent,
  AtlasPlace,
  AtlasProofState,
  AtlasRecordKind,
  AtlasRelationship,
  AtlasSnapshot,
  AtlasSource,
  AtlasTable,
  AtlasTableLimit,
} from "./types";
import { ATLAS_CAPS } from "./types";

type DateLike = { original?: string; year?: number } | undefined;
type PlaceRefLike = { original?: string; placeId?: string } | undefined;
type FactLike = { date?: DateLike; place?: PlaceRefLike } | undefined;

export type PersonInput = {
  _id: string;
  fsId?: string;
  name: { given: string; surname: string };
  alternateNames?: { given: string; surname: string }[];
  sex: "male" | "female" | "unknown";
  living: boolean;
  livingStatusUnknown?: true;
  birth?: FactLike;
  death?: FactLike;
  researchStatus: string;
  creationProvenance?: { evidenceStatus?: "unsourced" | "source_linked" };
  archivedAt?: number;
};

/** The person row as it leaves its page query: no derived counts yet. */
export type AtlasPersonBase = Omit<AtlasPerson, "sourceCount" | "claimCount" | "conflictCount" | "proofState"> & {
  evidenceStatus: "unsourced" | "source_linked" | null;
};

const clip = (value: string | undefined | null, max: number): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
};

const yearOf = (value: number | undefined | null): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;

/** Read a four-digit year out of free text such as "abt 1843" or "1843-02-01". */
export function yearFromText(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.match(/(?:^|[^\d])(\d{4})(?!\d)/);
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1000 && year <= 2200 ? year : null;
}

/** An explicit proof level a later schema may add; only short strings pass. */
function readProofLevel(row: unknown): string | null {
  if (!row || typeof row !== "object") return null;
  const value = (row as { proofLevel?: unknown }).proofLevel;
  return typeof value === "string" ? clip(value, 40) : null;
}

export function projectPersonBase(person: PersonInput): AtlasPersonBase {
  const birthYear = yearOf(person.birth?.date?.year) ?? yearFromText(person.birth?.date?.original);
  const deathYear = yearOf(person.death?.date?.year) ?? yearFromText(person.death?.date?.original);
  return {
    id: String(person._id),
    fsId: clip(person.fsId, 24),
    given: clip(person.name.given, 120) ?? "",
    surname: clip(person.name.surname, 120) ?? "",
    alternateNames: (person.alternateNames ?? [])
      .slice(0, 6)
      .map((name) => `${name.given} ${name.surname}`.trim())
      .filter(Boolean)
      .map((name) => clip(name, 120) as string),
    sex: person.sex,
    living: person.living || person.livingStatusUnknown === true,
    birthYear,
    birthDate: clip(person.birth?.date?.original, 60),
    birthPlaceName: clip(person.birth?.place?.original, 160),
    birthPlaceId: person.birth?.place?.placeId ? String(person.birth.place.placeId) : null,
    deathYear,
    deathDate: clip(person.death?.date?.original, 60),
    deathPlaceName: clip(person.death?.place?.original, 160),
    deathPlaceId: person.death?.place?.placeId ? String(person.death.place.placeId) : null,
    researchStatus: person.researchStatus,
    proofLevel: readProofLevel(person),
    evidenceStatus: person.creationProvenance?.evidenceStatus ?? null,
  };
}

export type RelationshipInput = {
  _id: string;
  type: AtlasRelationship["type"];
  person1: string;
  person2: string;
  childRelationType?: string;
  reviewStatus?: "proposed" | "accepted" | "rejected";
  facts?: { type: string; date?: DateLike; place?: PlaceRefLike }[];
  archivedAt?: number;
};

export function projectRelationship(row: RelationshipInput): AtlasRelationship | null {
  if (row.archivedAt !== undefined || row.reviewStatus === "rejected") return null;
  return {
    id: String(row._id),
    type: row.type,
    person1: String(row.person1),
    person2: String(row.person2),
    childRelationType: clip(row.childRelationType, 24),
    reviewStatus: row.reviewStatus ?? null,
    facts: (row.facts ?? []).slice(0, 6).map((fact) => ({
      type: clip(fact.type, 40) ?? "Fact",
      year: yearOf(fact.date?.year) ?? yearFromText(fact.date?.original),
      date: clip(fact.date?.original, 60),
      placeId: fact.place?.placeId ? String(fact.place.placeId) : null,
      placeName: clip(fact.place?.original, 160),
    })),
  };
}

const EVENT_LABELS: Record<string, string> = {
  land_record: "Land record",
  religious_ordinance: "Religious ordinance",
  religious_membership: "Religious membership",
};

export function eventTypeLabel(type: string, customType?: string | null): string {
  if (type === "custom" && customType) return clip(customType, 40) ?? "Event";
  return EVENT_LABELS[type] ?? `${type.charAt(0).toUpperCase()}${type.slice(1).replaceAll("_", " ")}`;
}

export type EventInput = {
  _id: string;
  type: string;
  customType?: string;
  date?: DateLike;
  endDate?: DateLike;
  place?: PlaceRefLike;
  description?: string;
  archivedAt?: number;
};

export function projectEvent(row: EventInput): AtlasEvent | null {
  if (row.archivedAt !== undefined) return null;
  return {
    id: String(row._id),
    type: row.type,
    label: eventTypeLabel(row.type, row.customType),
    year: yearOf(row.date?.year) ?? yearFromText(row.date?.original),
    date: clip(row.date?.original, 60),
    endYear: yearOf(row.endDate?.year) ?? yearFromText(row.endDate?.original),
    placeId: row.place?.placeId ? String(row.place.placeId) : null,
    placeName: clip(row.place?.original, 160),
    description: clip(row.description, 200),
  };
}

export type PersonEventInput = { personId: string; eventId: string; role: AtlasPersonEvent["role"] };

export const projectPersonEvent = (row: PersonEventInput): AtlasPersonEvent => ({
  personId: String(row.personId),
  eventId: String(row.eventId),
  role: row.role,
});

export type PlaceInput = {
  _id: string;
  name: string;
  fullName: string;
  type: string;
  latitude?: number;
  longitude?: number;
  parentId?: string;
  archivedAt?: number;
};

const coordinate = (value: number | undefined, limit: number) =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit ? value : null;

export function projectPlace(row: PlaceInput): AtlasPlace | null {
  if (row.archivedAt !== undefined) return null;
  const latitude = coordinate(row.latitude, 90);
  const longitude = coordinate(row.longitude, 180);
  const geocoded = latitude !== null && longitude !== null;
  return {
    id: String(row._id),
    name: clip(row.name, 120) ?? "Unnamed place",
    fullName: clip(row.fullName, 240) ?? clip(row.name, 120) ?? "Unnamed place",
    type: row.type,
    latitude: geocoded ? latitude : null,
    longitude: geocoded ? longitude : null,
    parentId: row.parentId ? String(row.parentId) : null,
  };
}

export type SourceInput = {
  _id: string;
  title: string;
  type: string;
  repository?: string;
  recordDate?: string;
  recordPlace?: PlaceRefLike;
  coverage?: { temporal?: { startYear?: number; endYear?: number } };
  archivedAt?: number;
};

export function projectSource(row: SourceInput): AtlasSource | null {
  if (row.archivedAt !== undefined) return null;
  return {
    id: String(row._id),
    title: clip(row.title, 200) ?? "Untitled source",
    type: row.type,
    repository: clip(row.repository, 120),
    recordDate: clip(row.recordDate, 60),
    recordYear: yearFromText(row.recordDate),
    startYear: yearOf(row.coverage?.temporal?.startYear),
    endYear: yearOf(row.coverage?.temporal?.endYear),
    recordPlaceId: row.recordPlace?.placeId ? String(row.recordPlace.placeId) : null,
  };
}

export type CitationInput = {
  _id: string;
  sourceId: string;
  page?: string;
  confidence: AtlasCitation["confidence"];
  isEvidence: boolean;
  conflictsWith?: string[];
};

export const projectCitation = (row: CitationInput): AtlasCitation => ({
  id: String(row._id),
  sourceId: String(row.sourceId),
  page: clip(row.page, 80),
  confidence: row.confidence,
  isEvidence: row.isEvidence,
  conflictsWith: (row.conflictsWith ?? []).slice(0, 20).map(String),
});

export type CitationLinkInput = { citationId: string; targetType: AtlasCitationLink["targetType"]; targetId: string };

export const projectCitationLink = (row: CitationLinkInput): AtlasCitationLink => ({
  citationId: String(row.citationId),
  targetType: row.targetType,
  targetId: String(row.targetId),
});

export type ClaimInput = {
  _id: string;
  personId: string;
  sourceId: string;
  citationId: string;
  factType: string;
  label: string;
  value: string;
  date?: string;
  place?: string;
  confidence: AtlasClaim["confidence"];
  status: AtlasClaim["status"];
};

export const projectClaim = (row: ClaimInput): AtlasClaim => ({
  id: String(row._id),
  personId: String(row.personId),
  sourceId: String(row.sourceId),
  citationId: String(row.citationId),
  factType: row.factType,
  label: clip(row.label, 80) ?? row.factType,
  value: clip(row.value, 200) ?? "",
  date: clip(row.date, 60),
  year: yearFromText(row.date),
  place: clip(row.place, 160),
  confidence: row.confidence,
  status: row.status,
});

const ATLAS_RECORD_KINDS = new Set<AtlasRecordKind>(["person", "relationship", "event", "place", "source", "citation", "claim"]);

export type ConnectionInput = {
  _id: string;
  from: { kind: string; id: string };
  to: { kind: string; id: string };
  relation: string;
  state: "proposed" | "accepted" | "rejected";
};

/** Connections between Atlas records only; rejected links and media/story ends stay out. */
export function projectConnection(row: ConnectionInput): AtlasConnection | null {
  if (row.state === "rejected") return null;
  if (!ATLAS_RECORD_KINDS.has(row.from.kind as AtlasRecordKind) || !ATLAS_RECORD_KINDS.has(row.to.kind as AtlasRecordKind)) return null;
  return {
    id: String(row._id),
    fromKind: row.from.kind as AtlasRecordKind,
    fromId: String(row.from.id),
    toKind: row.to.kind as AtlasRecordKind,
    toId: String(row.to.id),
    relation: row.relation,
    state: row.state,
  };
}

export type ContextInput = {
  _id: string;
  title: string;
  topic: string;
  timePeriod: { startYear: number; endYear: number };
  placeId?: string;
  reviewStatus?: string;
  archivedAt?: number;
};

export function projectContext(row: ContextInput): AtlasContext | null {
  if (row.archivedAt !== undefined || row.reviewStatus === "rejected" || row.reviewStatus === "redacted") return null;
  const start = Math.trunc(row.timePeriod.startYear);
  const end = Math.trunc(row.timePeriod.endYear);
  return {
    id: String(row._id),
    title: clip(row.title, 140) ?? "Historical context",
    topic: row.topic,
    startYear: Math.min(start, end),
    endYear: Math.max(start, end),
    placeId: row.placeId ? String(row.placeId) : null,
    reviewStatus: row.reviewStatus ?? null,
  };
}

/** Map an explicitly recorded proof level onto the Atlas states; unknown words fall through. */
function proofStateFromLevel(level: string | null): AtlasProofState | null {
  if (!level) return null;
  const normalized = level.toLowerCase();
  if (/disprov|conflict|contradict/.test(normalized)) return "conflicted";
  if (/prov|conclusive|gps|proof/.test(normalized)) return "proven";
  if (/probab|strong|well/.test(normalized)) return "well_sourced";
  if (/possib|candidate|hypothe|tentative/.test(normalized)) return "candidate";
  if (/unsourced|none|unknown/.test(normalized)) return "unsourced";
  return null;
}

export function deriveProofState(input: {
  proofLevel: string | null;
  researchStatus: string;
  evidenceStatus: "unsourced" | "source_linked" | null;
  accepted: number;
  candidate: number;
  conflict: number;
  linkedSources: number;
}): AtlasProofState {
  const recorded = proofStateFromLevel(input.proofLevel);
  if (recorded) return recorded;
  if (input.conflict > 0) return "conflicted";
  const sourced = input.accepted > 0 || input.linkedSources > 0 || input.evidenceStatus === "source_linked";
  if (sourced && input.accepted > 0 && (input.researchStatus === "thorough" || input.researchStatus === "complete")) return "well_sourced";
  if (sourced) return "sourced";
  if (input.candidate > 0) return "candidate";
  return "unsourced";
}

type Page<T> = { rows: T[]; continueCursor: string; isDone: boolean };

/**
 * Read bounded pages until the table is done or the cap is reached. The
 * `capped` flag is true only when more rows existed beyond the cap.
 */
export async function collectPages<T>(
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
  cap: number,
  maxCalls = 200,
): Promise<{ rows: T[]; capped: boolean }> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let calls = 0; calls < maxCalls; calls++) {
    const page: Page<T> = await fetchPage(cursor);
    rows.push(...page.rows);
    if (rows.length > cap) return { rows: rows.slice(0, cap), capped: true };
    if (page.isDone) return { rows, capped: false };
    if (rows.length === cap) {
      // Exactly at the cap: one more look tells whether anything remains.
      const next: Page<T> = await fetchPage(page.continueCursor);
      return { rows, capped: next.rows.length > 0 || !next.isDone };
    }
    if (page.continueCursor === cursor) break;
    cursor = page.continueCursor;
  }
  return { rows: rows.slice(0, cap), capped: true };
}

export type AtlasSlices = {
  persons: AtlasPersonBase[];
  relationships: AtlasRelationship[];
  events: AtlasEvent[];
  personEvents: AtlasPersonEvent[];
  places: AtlasPlace[];
  sources: AtlasSource[];
  citations: AtlasCitation[];
  citationLinks: AtlasCitationLink[];
  sourceFacts: AtlasClaim[];
  connections: AtlasConnection[];
  historicalContext: AtlasContext[];
};

/**
 * Join the per-table slices into one snapshot: drop links whose ends were not
 * loaded, then derive each person's source, claim and conflict counts.
 */
export function assembleAtlasSnapshot(
  slices: AtlasSlices,
  cappedTables: Partial<Record<AtlasTable, boolean>>,
  generatedAt: number,
): AtlasSnapshot {
  const personIds = new Set(slices.persons.map((person) => person.id));
  const eventIds = new Set(slices.events.map((event) => event.id));
  const sourceIds = new Set(slices.sources.map((source) => source.id));
  const relationships = slices.relationships.filter(
    (row) => personIds.has(row.person1) && personIds.has(row.person2) && row.person1 !== row.person2,
  );
  const personEvents = slices.personEvents.filter((row) => personIds.has(row.personId) && eventIds.has(row.eventId));
  const citations = slices.citations.filter((row) => sourceIds.has(row.sourceId));
  const citationById = new Map(citations.map((row) => [row.id, row]));
  const citationLinks = slices.citationLinks.filter((row) => citationById.has(row.citationId));
  const claims = slices.sourceFacts.filter((row) => personIds.has(row.personId) && sourceIds.has(row.sourceId));

  const sourcesByPerson = new Map<string, Set<string>>();
  const addSource = (personId: string, sourceId: string) => {
    let set = sourcesByPerson.get(personId);
    if (!set) sourcesByPerson.set(personId, (set = new Set()));
    set.add(sourceId);
  };
  const linkedSources = new Map<string, Set<string>>();
  for (const link of citationLinks) {
    const citation = citationById.get(link.citationId)!;
    let set = linkedSources.get(`${link.targetType}:${link.targetId}`);
    if (!set) linkedSources.set(`${link.targetType}:${link.targetId}`, (set = new Set()));
    set.add(citation.sourceId);
  }
  for (const personId of personIds) {
    for (const sourceId of linkedSources.get(`person:${personId}`) ?? []) addSource(personId, sourceId);
  }
  for (const row of personEvents) {
    if (row.role !== "primary") continue;
    for (const sourceId of linkedSources.get(`event:${row.eventId}`) ?? []) addSource(row.personId, sourceId);
  }
  const claimStats = new Map<string, { accepted: number; candidate: number; conflict: number; total: number }>();
  for (const claim of claims) {
    const stats = claimStats.get(claim.personId) ?? { accepted: 0, candidate: 0, conflict: 0, total: 0 };
    if (claim.status === "rejected") {
      claimStats.set(claim.personId, stats);
      continue;
    }
    stats.total += 1;
    if (claim.status === "accepted") stats.accepted += 1;
    if (claim.status === "candidate") stats.candidate += 1;
    if (claim.status === "conflict") stats.conflict += 1;
    claimStats.set(claim.personId, stats);
    addSource(claim.personId, claim.sourceId);
  }

  const people: AtlasPerson[] = slices.persons.map(({ evidenceStatus, ...person }) => {
    const stats = claimStats.get(person.id) ?? { accepted: 0, candidate: 0, conflict: 0, total: 0 };
    const sourceCount = sourcesByPerson.get(person.id)?.size ?? 0;
    return {
      ...person,
      sourceCount,
      claimCount: stats.total,
      conflictCount: stats.conflict,
      proofState: deriveProofState({
        proofLevel: person.proofLevel,
        researchStatus: person.researchStatus,
        evidenceStatus,
        accepted: stats.accepted,
        candidate: stats.candidate,
        conflict: stats.conflict,
        linkedSources: sourceCount,
      }),
    };
  });

  const counts: Record<AtlasTable, number> = {
    persons: people.length,
    relationships: relationships.length,
    events: slices.events.length,
    personEvents: personEvents.length,
    places: slices.places.length,
    sources: slices.sources.length,
    citations: citations.length,
    citationLinks: citationLinks.length,
    sourceFacts: claims.length,
    connections: slices.connections.length,
    historicalContext: slices.historicalContext.length,
  };
  const limits = Object.fromEntries(
    (Object.keys(counts) as AtlasTable[]).map((table) => [
      table,
      { loaded: counts[table], cap: ATLAS_CAPS[table], capped: cappedTables[table] === true },
    ]),
  ) as Record<AtlasTable, AtlasTableLimit>;

  return {
    generatedAt,
    people,
    relationships,
    events: slices.events,
    personEvents,
    places: slices.places,
    sources: slices.sources,
    citations,
    citationLinks,
    claims,
    connections: slices.connections,
    contexts: slices.historicalContext,
    capped: Object.values(limits).some((limit) => limit.capped),
    limits,
  };
}

/** The empty snapshot, used for honest empty states and tests. */
export function emptyAtlasSnapshot(generatedAt = 0): AtlasSnapshot {
  return assembleAtlasSnapshot(
    {
      persons: [], relationships: [], events: [], personEvents: [], places: [], sources: [],
      citations: [], citationLinks: [], sourceFacts: [], connections: [], historicalContext: [],
    },
    {},
    generatedAt,
  );
}
