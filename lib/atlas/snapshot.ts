/**
 * Server-boundary projections for the Visual Atlas.
 *
 * Every projection copies named fields only. Raw documents, notes, storage
 * ids, provider/image URLs, citation bodies and free-text reasons are omitted.
 * Only bounded claim quotes for known deceased subjects enter the snapshot. These functions are pure so the regression tests
 * can prove what can and cannot leave the server.
 */
import { getConvexSize, type Value } from "convex/values";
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
  AtlasProofLevel,
  AtlasProofState,
  AtlasRecordKind,
  AtlasRelationship,
  AtlasSnapshot,
  AtlasSource,
  AtlasTable,
  AtlasTableLimit,
} from "./types";
import { ATLAS_CAPS, ATLAS_MAX_ARRAY_LENGTH, ATLAS_MAX_SNAPSHOT_BYTES, ATLAS_PROOF_LEVELS } from "./types";

type DateLike =
  | {
      original?: string;
      formal?: string;
      year?: number;
      month?: number;
      day?: number;
      approximate?: boolean;
      range?: boolean;
    }
  | undefined;
type PlaceRefLike = { original?: string; placeId?: string } | undefined;
type FactLike = { date?: DateLike; place?: PlaceRefLike } | undefined;

export type PersonInput = {
  _id: string;
  fsId?: string;
  name: { given: string; surname: string; inferred?: boolean };
  alternateNames?: { given: string; surname: string }[];
  spellingVariants?: { variant: string; note?: string }[];
  duplicateCandidatePids?: { fsId: string; note?: string }[];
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

export const MIN_ATLAS_YEAR = -5000;
export const MAX_ATLAS_YEAR = 2200;

const yearOf = (value: number | undefined | null): number | null => {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= MIN_ATLAS_YEAR && value <= MAX_ATLAS_YEAR ? value : null;
};

/** Read a four-digit integer year out of free text such as "abt 1843" or "1843-02-01"; rejects decimals like "1843.5". */
export function yearFromText(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.match(/(?:^|[^\d.])(\d{4})(?!\d|\.\d)/);
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1000 && year <= MAX_ATLAS_YEAR ? year : null;
}

/** Resolve a structured date's year; an invalid explicit numeric year never falls back to free text. */
function resolveDateYear(date: DateLike): number | null {
  if (!date) return null;
  if (date.year !== undefined) return yearOf(date.year);
  return yearFromText(date.original);
}

/** True when structured metadata marks a date as approximate or a range. */
function isImpreciseDate(date: DateLike): boolean {
  if (!date) return false;
  if (date.approximate === true || date.range === true) return true;
  if (typeof date.formal === "string") {
    const formal = date.formal.trim();
    if (formal.startsWith("A") || formal.includes("/")) return true;
  }
  return false;
}

/** True when an endDate carries any recorded date value, even without a parseable year. */
function hasRecordedDate(date: DateLike): boolean {
  if (!date) return false;
  return (
    resolveDateYear(date) !== null ||
    Boolean(clip(date.original, 60)) ||
    Boolean(clip(date.formal, 60)) ||
    date.month !== undefined ||
    date.day !== undefined
  );
}

const PROOF_LEVEL_SET = new Set<string>(ATLAS_PROOF_LEVELS);

/** Read only an exact recorded Proof Ladder rung; unrecognized or padded strings return null. */
function readProofLevel(row: unknown): AtlasProofLevel | null {
  if (!row || typeof row !== "object") return null;
  const value = (row as { proofLevel?: unknown }).proofLevel;
  if (typeof value !== "string") return null;
  return PROOF_LEVEL_SET.has(value) ? (value as AtlasProofLevel) : null;
}

/** Copy only bounded, deduplicated spelling-variant labels; never copy free-text notes. */
function projectSpellingVariants(entries: { variant: string; note?: string }[] | undefined): string[] {
  if (!entries?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of entries) {
    const label = clip(row?.variant, 120);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= 12) break;
  }
  return out;
}

export function projectPersonBase(person: PersonInput): AtlasPersonBase {
  const birthYear = resolveDateYear(person.birth?.date);
  const deathYear = resolveDateYear(person.death?.date);
  return {
    id: String(person._id),
    fsId: clip(person.fsId, 24),
    given: clip(person.name.given, 120) ?? "",
    surname: clip(person.name.surname, 120) ?? "",
    ...(person.name.inferred === true ? { nameInferred: true as const } : {}),
    ...(!person.living && !person.livingStatusUnknown && person.duplicateCandidatePids?.length ? {
      duplicateCandidatePids: person.duplicateCandidatePids.slice(0, 30).map(({ fsId, note }) => ({
        fsId, ...(note ? { note: note.slice(0, 500) } : {}),
      })),
    } : {}),
    alternateNames: (person.alternateNames ?? [])
      .slice(0, 6)
      .map((name) => `${name.given} ${name.surname}`.trim())
      .filter(Boolean)
      .map((name) => clip(name, 120) as string),
    spellingVariants: projectSpellingVariants(person.spellingVariants),
    sex: person.sex,
    living: person.living || person.livingStatusUnknown === true,
    livingStatusUnknown: person.livingStatusUnknown === true,
    birthYear,
    birthDate: clip(person.birth?.date?.original, 60),
    ...(isImpreciseDate(person.birth?.date) ? { birthDateImprecise: true as const } : {}),
    birthPlaceName: clip(person.birth?.place?.original, 160),
    birthPlaceId: person.birth?.place?.placeId ? String(person.birth.place.placeId) : null,
    deathYear,
    deathDate: clip(person.death?.date?.original, 60),
    ...(isImpreciseDate(person.death?.date) ? { deathDateImprecise: true as const } : {}),
    deathPlaceName: clip(person.death?.place?.original, 160),
    deathPlaceId: person.death?.place?.placeId ? String(person.death.place.placeId) : null,
    researchStatus: person.researchStatus,
    proofLevel: readProofLevel(person),
    evidenceStatus: person.creationProvenance?.evidenceStatus ?? null,
  };
}

export type RelationshipInput = {
  confidenceScore?: number;
  confidenceBasis?: string;
  _id: string;
  type: AtlasRelationship["type"];
  person1: string;
  person2: string;
  childRelationType?: string;
  reviewStatus?: "proposed" | "accepted" | "ai_accepted" | "rejected";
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
    ...(row.confidenceScore !== undefined ? { confidenceScore: row.confidenceScore } : {}),
    ...(row.confidenceBasis ? { confidenceBasis: row.confidenceBasis } : {}),
    facts: (row.facts ?? []).slice(0, 6).map((fact) => ({
      type: clip(fact.type, 40) ?? "Fact",
      year: resolveDateYear(fact.date),
      date: clip(fact.date?.original, 60),
      ...(isImpreciseDate(fact.date) ? { dateImprecise: true as const } : {}),
      placeId: fact.place?.placeId ? String(fact.place.placeId) : null,
      placeName: clip(fact.place?.original, 160),
    })),
  };
}

const EVENT_LABELS = new Map<string, string>([
  ["land_record", "Land record"],
  ["religious_ordinance", "Religious ordinance"],
  ["religious_membership", "Religious membership"],
]);

export function eventTypeLabel(type: string, customType?: string | null): string {
  if (type === "custom" && customType) return clip(customType, 40) ?? "Event";
  return EVENT_LABELS.get(type) ?? `${type.charAt(0).toUpperCase()}${type.slice(1).replaceAll("_", " ")}`;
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
    year: resolveDateYear(row.date),
    date: clip(row.date?.original, 60),
    ...(isImpreciseDate(row.date) || hasRecordedDate(row.endDate) ? { dateImprecise: true as const } : {}),
    endYear: resolveDateYear(row.endDate),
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
  confidenceScore?: number;
  confidenceBasis?: string;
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
  ...(row.confidenceScore !== undefined ? { confidenceScore: row.confidenceScore } : {}),
  ...(row.confidenceBasis ? { confidenceBasis: row.confidenceBasis } : {}),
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
  confidenceScore?: number;
  confidenceBasis?: string;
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
  originalText?: string;
  informationKind?: AtlasClaim["informationKind"];
};

export function claimExcerpt(originalText: string | undefined, person: {
  living: boolean;
  livingStatusUnknown?: boolean;
}) {
  return person.living === false && !person.livingStatusUnknown && originalText ? originalText.slice(0, 800) : undefined;
}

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
  ...(row.confidenceScore !== undefined ? { confidenceScore: row.confidenceScore } : {}),
  ...(row.confidenceBasis ? { confidenceBasis: row.confidenceBasis } : {}),
  status: row.status,
  originalText: row.originalText ? row.originalText.slice(0, 800) : undefined,
  informationKind: row.informationKind,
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
  const start = yearOf(row.timePeriod.startYear);
  const end = yearOf(row.timePeriod.endYear);
  if (start === null || end === null) return null;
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

/**
 * Derive person-level Proof Ladder status strictly from recorded vault state.
 * Open conflicts always stay visible; `audited` and `proof_ready` are never
 * fabricated unless explicitly recorded in `proofLevel`.
 */
export function deriveProofState(input: {
  proofLevel: AtlasProofLevel | null;
  researchStatus?: string;
  evidenceStatus: "unsourced" | "source_linked" | null;
  accepted: number;
  candidate: number;
  conflict: number;
  knownConflict?: boolean;
  knownCandidateOnly?: boolean;
  linkedSources: number;
}): AtlasProofState {
  // Open conflicts (including conflicts seen before byte-trimming) always stay visible.
  if (input.conflict > 0 || input.knownConflict) return "conflicted";
  // Audited (Rung 2) explicitly sits before acceptance on the four-rung ladder and matches Gap Radar.
  if (input.proofLevel === "audited") return "audited";
  // Candidate-only claims (including before byte-trimming) never promote to accepted or proof_ready.
  if ((input.candidate > 0 || input.knownCandidateOnly) && input.accepted === 0) return "harvested";
  const hasEvidence = input.accepted > 0 || input.linkedSources > 0 || input.evidenceStatus === "source_linked";
  if (input.proofLevel === "proof_ready" || input.proofLevel === "accepted") {
    return hasEvidence ? input.proofLevel : "unsourced";
  }
  if (input.proofLevel === "harvested") return "harvested";
  if (input.accepted > 0) return "accepted";
  if (input.linkedSources > 0 || input.evidenceStatus === "source_linked") return "harvested";
  return "unsourced";
}

type Page<T> = { rows: T[]; continueCursor: string; isDone: boolean };

/**
 * Read bounded pages until the table is done or the cap is reached. When the
 * cap is hit exactly, continue scanning empty (archived-only) pages up to
 * `maxCalls` before deciding whether more active rows exist.
 */
export async function collectPages<T>(
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
  cap: number,
  maxCalls = 250,
): Promise<{ rows: T[]; capped: boolean; scanIncomplete: boolean }> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let calls = 0; calls < maxCalls; calls++) {
    const page: Page<T> = await fetchPage(cursor);
    if (rows.length < cap) {
      rows.push(...page.rows);
      if (rows.length > cap) return { rows: rows.slice(0, cap), capped: true, scanIncomplete: false };
    } else if (page.rows.length > 0) {
      // Already at cap and confirmed at least one active row beyond it.
      return { rows, capped: true, scanIncomplete: false };
    }
    if (page.isDone) return { rows, capped: false, scanIncomplete: false };
    if (page.continueCursor === cursor) break;
    cursor = page.continueCursor;
  }
  return { rows: rows.slice(0, cap), capped: true, scanIncomplete: true };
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

export type AtlasTableMeta = {
  capped?: boolean;
  scanIncomplete?: boolean;
  byteTrimmed?: boolean;
};

const TRIM_ORDER: AtlasTable[] = [
  "connections",
  "historicalContext",
  "sourceFacts",
  "citationLinks",
  "citations",
  "sources",
  "personEvents",
  "events",
  "places",
  "relationships",
  "persons",
];

function normalizeMeta(input: Partial<Record<AtlasTable, boolean | AtlasTableMeta>>): Record<AtlasTable, AtlasTableMeta> {
  const out = {} as Record<AtlasTable, AtlasTableMeta>;
  for (const table of Object.keys(ATLAS_CAPS) as AtlasTable[]) {
    const raw = input[table];
    if (typeof raw === "boolean") out[table] = { capped: raw };
    else out[table] = { ...(raw ?? {}) };
  }
  return out;
}

function assembleCore(
  slices: AtlasSlices,
  meta: Record<AtlasTable, AtlasTableMeta>,
  generatedAt: number,
  knownConflicts: ReadonlySet<string> = new Set(),
  knownCandidateOnly: ReadonlySet<string> = new Set(),
  preservedOmittedEvents: ReadonlySet<string> = new Set(),
  preservedOmittedRelationships: ReadonlySet<string> = new Set(),
): AtlasSnapshot {
  const personIds = new Set(slices.persons.map((person) => person.id));
  const placeIds = new Set(slices.places.map((place) => place.id));
  const places: AtlasPlace[] = slices.places.map((place) => ({
    ...place,
    parentId: place.parentId && placeIds.has(place.parentId) ? place.parentId : null,
  }));
  const eventsWithOmittedPerson = new Set<string>(preservedOmittedEvents);
  const relationshipsWithOmittedPerson = new Set<string>(preservedOmittedRelationships);
  for (const row of slices.personEvents) {
    if (!personIds.has(row.personId)) eventsWithOmittedPerson.add(row.eventId);
  }
  for (const row of slices.connections) {
    if (row.fromKind === "person" && row.toKind === "event" && !personIds.has(row.fromId)) {
      eventsWithOmittedPerson.add(row.toId);
    } else if (row.fromKind === "event" && row.toKind === "person" && !personIds.has(row.toId)) {
      eventsWithOmittedPerson.add(row.fromId);
    } else if (row.fromKind === "person" && row.toKind === "relationship" && !personIds.has(row.fromId)) {
      relationshipsWithOmittedPerson.add(row.toId);
    } else if (row.fromKind === "relationship" && row.toKind === "person" && !personIds.has(row.toId)) {
      relationshipsWithOmittedPerson.add(row.fromId);
    }
  }

  const events: AtlasEvent[] = slices.events.map((event) => ({
    ...event,
    placeId: event.placeId && placeIds.has(event.placeId) ? event.placeId : null,
    ...(eventsWithOmittedPerson.has(event.id) ? { hasOmittedParticipant: true as const } : {}),
  }));
  const eventIds = new Set(events.map((event) => event.id));
  const sources: AtlasSource[] = slices.sources.map((source) => ({
    ...source,
    recordPlaceId: source.recordPlaceId && placeIds.has(source.recordPlaceId) ? source.recordPlaceId : null,
  }));
  const sourceIds = new Set(sources.map((source) => source.id));
  const relationships: AtlasRelationship[] = slices.relationships
    .filter((row) => personIds.has(row.person1) && personIds.has(row.person2) && row.person1 !== row.person2)
    .map((row) => ({
      ...row,
      ...(relationshipsWithOmittedPerson.has(row.id) ? { hasOmittedParticipant: true as const } : {}),
      facts: row.facts.slice(0, 6).map((fact) => ({
        ...fact,
        placeId: fact.placeId && placeIds.has(fact.placeId) ? fact.placeId : null,
      })),
    }));
  const relationshipIds = new Set(relationships.map((row) => row.id));
  const personEvents = slices.personEvents.filter((row) => personIds.has(row.personId) && eventIds.has(row.eventId));
  const rawCitations = slices.citations.filter((row) => sourceIds.has(row.sourceId));
  const citationIds = new Set(rawCitations.map((row) => row.id));
  const citations: AtlasCitation[] = rawCitations.map((row) => ({
    ...row,
    conflictsWith: row.conflictsWith.filter((id) => citationIds.has(id)).slice(0, 20),
  }));
  const citationById = new Map(citations.map((row) => [row.id, row]));

  const hasTarget = (type: AtlasCitationLink["targetType"], id: string) => {
    switch (type) {
      case "person": return personIds.has(id);
      case "relationship": return relationshipIds.has(id);
      case "event": return eventIds.has(id);
      case "place": return placeIds.has(id);
    }
  };
  const citationLinks = slices.citationLinks.filter(
    (row) => citationById.has(row.citationId) && hasTarget(row.targetType, row.targetId),
  );
  const peopleById = new Map(slices.persons.map(person => [person.id, person]));
  const claims = slices.sourceFacts.flatMap(({ originalText, ...row }) => {
    const person = peopleById.get(row.personId);
    const citation = citationById.get(row.citationId);
    if (!person || !sourceIds.has(row.sourceId) || !citation) return [];
    const excerpt = citation.sourceId === row.sourceId ? claimExcerpt(originalText, person) : undefined;
    return [excerpt === undefined ? row : { ...row, originalText: excerpt }];
  });
  const claimIds = new Set(claims.map((row) => row.id));

  const hasRecord = (kind: AtlasRecordKind, id: string) => {
    switch (kind) {
      case "person": return personIds.has(id);
      case "relationship": return relationshipIds.has(id);
      case "event": return eventIds.has(id);
      case "place": return placeIds.has(id);
      case "source": return sourceIds.has(id);
      case "citation": return citationIds.has(id);
      case "claim": return claimIds.has(id);
    }
  };
  const connections = slices.connections.filter(
    (row) => hasRecord(row.fromKind, row.fromId) && hasRecord(row.toKind, row.toId),
  );
  const contexts: AtlasContext[] = slices.historicalContext.map((context) => ({
    ...context,
    placeId: context.placeId && placeIds.has(context.placeId) ? context.placeId : null,
  }));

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
      alternateNames: person.alternateNames.slice(0, 6),
      spellingVariants: (person.spellingVariants ?? []).slice(0, 12),
      birthPlaceId: person.birthPlaceId && placeIds.has(person.birthPlaceId) ? person.birthPlaceId : null,
      deathPlaceId: person.deathPlaceId && placeIds.has(person.deathPlaceId) ? person.deathPlaceId : null,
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
        knownConflict: knownConflicts.has(person.id),
        knownCandidateOnly: knownCandidateOnly.has(person.id),
        linkedSources: sourceCount,
      }),
    };
  });

  const counts: Record<AtlasTable, number> = {
    persons: people.length,
    relationships: relationships.length,
    events: events.length,
    personEvents: personEvents.length,
    places: places.length,
    sources: sources.length,
    citations: citations.length,
    citationLinks: citationLinks.length,
    sourceFacts: claims.length,
    connections: connections.length,
    historicalContext: contexts.length,
  };
  const limits = Object.fromEntries(
    (Object.keys(counts) as AtlasTable[]).map((table) => {
      const m = meta[table];
      const limit: AtlasTableLimit = {
        loaded: counts[table],
        cap: ATLAS_CAPS[table],
        capped: m.capped === true || m.scanIncomplete === true || m.byteTrimmed === true,
      };
      if (m.scanIncomplete) limit.scanIncomplete = true;
      if (m.byteTrimmed) limit.byteTrimmed = true;
      return [table, limit];
    }),
  ) as Record<AtlasTable, AtlasTableLimit>;

  return {
    generatedAt,
    people,
    relationships,
    events,
    personEvents,
    places,
    sources,
    citations,
    citationLinks,
    claims,
    connections,
    contexts,
    capped: Object.values(limits).some((limit) => limit.capped),
    limits,
  };
}

/** Exact Convex Value byte size of an assembled Atlas snapshot. */
export function atlasSnapshotByteSize(snapshot: AtlasSnapshot): number {
  return getConvexSize(snapshot as unknown as Value);
}

const ASSEMBLED_FIELD: Record<AtlasTable, keyof AtlasSnapshot> = {
  persons: "people",
  relationships: "relationships",
  events: "events",
  personEvents: "personEvents",
  places: "places",
  sources: "sources",
  citations: "citations",
  citationLinks: "citationLinks",
  sourceFacts: "claims",
  connections: "connections",
  historicalContext: "contexts",
};

/**
 * Join the per-table slices into one snapshot: drop links whose ends were not
 * loaded or were archived, derive each person's counts, and enforce both
 * Convex's 8,192 array-element limit and a hard Convex value byte ceiling so
 * oversized vaults degrade gracefully instead of failing at the return boundary.
 */
const clampHardLimit = (value: number | undefined, hardMax: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(hardMax, Math.max(1, Math.trunc(value))) : hardMax;

export function assembleAtlasSnapshot(
  slices: AtlasSlices,
  cappedTables: Partial<Record<AtlasTable, boolean | AtlasTableMeta>>,
  generatedAt: number,
  options: { maxBytes?: number; maxArrayLength?: number } = {},
): AtlasSnapshot {
  const maxBytes = clampHardLimit(options.maxBytes, ATLAS_MAX_SNAPSHOT_BYTES);
  const maxArrayLength = clampHardLimit(options.maxArrayLength, ATLAS_MAX_ARRAY_LENGTH);
  const meta = normalizeMeta(cappedTables);
  const working: AtlasSlices = { ...slices };

  // Snapshot open conflicts and candidate-only people before any array or byte trimming so
  // trimming never promotes a conflicted or candidate-only person to Accepted or Proof ready.
  const preTrim = assembleCore(working, meta, generatedAt);
  const knownConflicts = new Set<string>();
  const preAccepted = new Set<string>();
  const preCandidates = new Set<string>();
  for (const claim of preTrim.claims) {
    if (claim.status === "conflict") knownConflicts.add(claim.personId);
    else if (claim.status === "accepted") preAccepted.add(claim.personId);
    else if (claim.status === "candidate") preCandidates.add(claim.personId);
  }
  const knownCandidateOnly = new Set<string>(
    [...preCandidates].filter((id) => !preAccepted.has(id)),
  );
  const preservedOmittedEvents = new Set<string>(
    preTrim.events.filter((event) => event.hasOmittedParticipant).map((event) => event.id),
  );
  const preservedOmittedRelationships = new Set<string>(
    preTrim.relationships.filter((rel) => rel.hasOmittedParticipant).map((rel) => rel.id),
  );

  // Enforce Convex's per-array element cap on every table (even for direct callers).
  let arrayCapped = false;
  for (const table of Object.keys(ATLAS_CAPS) as AtlasTable[]) {
    const cap = Math.min(ATLAS_CAPS[table], maxArrayLength);
    if (working[table].length > cap) {
      if (table === "sourceFacts") {
        // Keep conflict claims ahead of other claims when capping.
        const conflicts = working.sourceFacts.filter((row) => row.status === "conflict");
        const rest = working.sourceFacts.filter((row) => row.status !== "conflict");
        working.sourceFacts = [...conflicts, ...rest].slice(0, cap);
      } else {
        working[table] = working[table].slice(0, cap) as never;
      }
      meta[table] = { ...meta[table], capped: true };
      arrayCapped = true;
    }
  }

  let snapshot = arrayCapped
    ? assembleCore(working, meta, generatedAt, knownConflicts, knownCandidateOnly, preservedOmittedEvents, preservedOmittedRelationships)
    : preTrim;
  let size = atlasSnapshotByteSize(snapshot);
  if (size <= maxBytes) return snapshot;

  const initialLoaded: Record<AtlasTable, number> = Object.fromEntries(
    (Object.keys(snapshot.limits) as AtlasTable[]).map((table) => [table, snapshot.limits[table].loaded]),
  ) as Record<AtlasTable, number>;

  // When trimming claims for bytes, keep conflict claims first so open conflicts survive longest.
  if (working.sourceFacts.length > 0) {
    const conflicts = working.sourceFacts.filter((row) => row.status === "conflict");
    const rest = working.sourceFacts.filter((row) => row.status !== "conflict");
    working.sourceFacts = [...conflicts, ...rest];
  }

  for (const table of TRIM_ORDER) {
    if (size <= maxBytes) break;
    const rows = working[table];
    const assembledRows = snapshot[ASSEMBLED_FIELD[table]] as unknown[];
    // Skip tables with no visible assembled rows so dangling-only inputs are never marked byteTrimmed.
    if (!rows.length || !assembledRows.length) continue;

    const beforeVisible = snapshot.limits[table].loaded;
    const tableBytes = getConvexSize(assembledRows as unknown as Value);
    const excess = size - maxBytes;

    if (tableBytes <= excess) {
      working[table] = [] as never;
    } else {
      // Binary-search the largest prefix of `working[table]` that fits `maxBytes`.
      let low = 0;
      let high = rows.length - 1;
      let best = 0;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidateSlices = { ...working, [table]: rows.slice(0, mid) } as AtlasSlices;
        const candidateMeta = { ...meta, [table]: { ...meta[table], capped: true, byteTrimmed: true } };
        const candidate = assembleCore(
          candidateSlices,
          candidateMeta,
          generatedAt,
          knownConflicts,
          knownCandidateOnly,
          preservedOmittedEvents,
          preservedOmittedRelationships,
        );
        if (atlasSnapshotByteSize(candidate) <= maxBytes) {
          best = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      working[table] = rows.slice(0, best) as never;
    }
    const trial = assembleCore(
      working,
      meta,
      generatedAt,
      knownConflicts,
      knownCandidateOnly,
      preservedOmittedEvents,
      preservedOmittedRelationships,
    );
    if (trial.limits[table].loaded < beforeVisible) {
      meta[table] = { ...meta[table], capped: true, byteTrimmed: true };
    }
    for (const dep of Object.keys(trial.limits) as AtlasTable[]) {
      if (trial.limits[dep].loaded < initialLoaded[dep] && !meta[dep].byteTrimmed) {
        meta[dep] = { ...meta[dep], capped: true, byteTrimmed: true };
      }
    }
    snapshot = assembleCore(
      working,
      meta,
      generatedAt,
      knownConflicts,
      knownCandidateOnly,
      preservedOmittedEvents,
      preservedOmittedRelationships,
    );
    size = atlasSnapshotByteSize(snapshot);
  }
  return snapshot;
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
