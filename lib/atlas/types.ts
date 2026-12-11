/**
 * Visual Atlas snapshot: the minimal, read-only, server-projected shape every
 * Atlas view is built from. Each field is on an explicit allowlist. Raw Convex
 * documents, private notes, storage ids and provider URLs are omitted. Claim
 * excerpts are bounded and pass a deceased-subject check. See `lib/atlas/snapshot.ts` for the projections.
 */

export type AtlasSex = "male" | "female" | "unknown";

/**
 * Recorded four-rung Proof Ladder levels matching the Site Guide and vault schema.
 */
export const ATLAS_PROOF_LEVELS = ["harvested", "audited", "accepted", "proof_ready"] as const;
export type AtlasProofLevel = (typeof ATLAS_PROOF_LEVELS)[number];

/**
 * How well a person's identity is supported, aligned to the four-rung Proof Ladder.
 * Open conflicts always remain visible; `audited` and `proof_ready` appear only
 * when explicitly recorded on the person record.
 */
export type AtlasProofState =
  | "proof_ready"
  | "accepted"
  | "audited"
  | "harvested"
  | "conflicted"
  | "unsourced";

export type AtlasPerson = {
  id: string;
  fsId: string | null;
  given: string;
  surname: string;
  nameInferred?: true;
  duplicateCandidatePids?: { fsId: string; note?: string }[];
  alternateNames: string[];
  spellingVariants: string[];
  sex: AtlasSex;
  /** True for living people and for people whose living status is unknown. */
  living: boolean;
  /** True when the vault marked living status unknown (privacy-gated, displayed honestly). */
  livingStatusUnknown: boolean;
  birthYear: number | null;
  birthDate: string | null;
  birthDateImprecise?: true;
  birthPlaceName: string | null;
  birthPlaceId: string | null;
  deathYear: number | null;
  deathDate: string | null;
  deathDateImprecise?: true;
  deathPlaceName: string | null;
  deathPlaceId: string | null;
  researchStatus: string;
  sourceCount: number;
  claimCount: number;
  conflictCount: number;
  proofState: AtlasProofState;
  /** An explicitly recorded Proof Ladder rung, when the vault stores one. */
  proofLevel: AtlasProofLevel | null;
};

export type AtlasRelationshipFact = {
  type: string;
  year: number | null;
  date: string | null;
  dateImprecise?: true;
  placeId: string | null;
  placeName: string | null;
};

export type AtlasRelationship = {
  confidenceScore?: number;
  confidenceBasis?: string;
  id: string;
  type: "Couple" | "ParentChild" | "Godparent" | "Guardian" | "Other";
  /** Parent or first spouse. */
  person1: string;
  /** Child or second spouse. */
  person2: string;
  childRelationType: string | null;
  reviewStatus: "proposed" | "accepted" | "ai_accepted" | null;
  hasOmittedParticipant?: true;
  facts: AtlasRelationshipFact[];
};

export type AtlasEvent = {
  id: string;
  type: string;
  label: string;
  year: number | null;
  date: string | null;
  dateImprecise?: true;
  hasOmittedParticipant?: true;
  endYear: number | null;
  placeId: string | null;
  placeName: string | null;
  description: string | null;
};

export type AtlasPersonEvent = {
  personId: string;
  eventId: string;
  role: "primary" | "witness" | "officiant" | "family" | "other";
};

export type AtlasPlace = {
  id: string;
  name: string;
  fullName: string;
  type: string;
  latitude: number | null;
  longitude: number | null;
  parentId: string | null;
};

export type AtlasSource = {
  id: string;
  title: string;
  type: string;
  repository: string | null;
  recordDate: string | null;
  recordYear: number | null;
  startYear: number | null;
  endYear: number | null;
  recordPlaceId: string | null;
};

export type AtlasCitation = {
  confidenceScore?: number;
  confidenceBasis?: string;
  id: string;
  sourceId: string;
  page: string | null;
  confidence: "very_high" | "high" | "medium" | "low" | "very_low";
  isEvidence: boolean;
  conflictsWith: string[];
};

export type AtlasCitationLink = {
  citationId: string;
  targetType: "person" | "relationship" | "event" | "place";
  targetId: string;
};

export type AtlasClaimStatus = "candidate" | "accepted" | "ai_accepted" | "conflict" | "rejected";

export type AtlasInformationKind = "primary" | "secondary" | "family_lore" | "undetermined";

export type AtlasClaim = {
  originalText?: string;
  informationKind?: AtlasInformationKind;
  confidenceScore?: number;
  confidenceBasis?: string;
  id: string;
  personId: string;
  sourceId: string;
  citationId: string;
  factType: string;
  label: string;
  value: string;
  date: string | null;
  year: number | null;
  place: string | null;
  confidence: "high" | "medium" | "low";
  status: AtlasClaimStatus;
};

export type AtlasRecordKind =
  | "person"
  | "relationship"
  | "event"
  | "place"
  | "source"
  | "citation"
  | "claim";

export type AtlasConnection = {
  id: string;
  fromKind: AtlasRecordKind;
  fromId: string;
  toKind: AtlasRecordKind;
  toId: string;
  relation: string;
  state: "proposed" | "accepted";
};

export type AtlasContext = {
  id: string;
  title: string;
  topic: string;
  startYear: number;
  endYear: number;
  placeId: string | null;
  reviewStatus: string | null;
};

export const ATLAS_TABLES = [
  "persons",
  "relationships",
  "events",
  "personEvents",
  "places",
  "sources",
  "citations",
  "citationLinks",
  "sourceFacts",
  "connections",
  "historicalContext",
] as const;

export type AtlasTable = (typeof ATLAS_TABLES)[number];

export type AtlasTableLimit = {
  loaded: number;
  cap: number;
  capped: boolean;
  /** True when paging stopped before scanning to the end of the table. */
  scanIncomplete?: boolean;
  /** True when rows were trimmed to keep the snapshot inside Convex's action return limit. */
  byteTrimmed?: boolean;
};

export type AtlasSnapshot = {
  generatedAt: number;
  people: AtlasPerson[];
  relationships: AtlasRelationship[];
  events: AtlasEvent[];
  personEvents: AtlasPersonEvent[];
  places: AtlasPlace[];
  sources: AtlasSource[];
  citations: AtlasCitation[];
  citationLinks: AtlasCitationLink[];
  claims: AtlasClaim[];
  connections: AtlasConnection[];
  contexts: AtlasContext[];
  /** True when any table reached the Atlas cap; views say so honestly. */
  capped: boolean;
  limits: Record<AtlasTable, AtlasTableLimit>;
};

/** Max elements allowed in any returned snapshot array (strictly under Convex's 8,192 array element limit). */
export const ATLAS_MAX_ARRAY_LENGTH = 8000;

/** Per-table Atlas caps. Every table stays safely under Convex's 8,192-element array limit. */
export const ATLAS_CAPS: Record<AtlasTable, number> = {
  persons: 1500,
  relationships: 6000,
  events: 7500,
  personEvents: 8000,
  places: 4000,
  sources: 4000,
  citations: 6000,
  citationLinks: 8000,
  sourceFacts: 7500,
  connections: 4000,
  historicalContext: 600,
};

/** Max raw bytes read per paginated internal query (well under Convex's 16 MiB transaction limit). */
export const ATLAS_MAX_QUERY_BYTES_READ = 4 * 1024 * 1024;

/** Max Convex value size for the assembled snapshot (well under Convex's 16 MiB action return limit). */
export const ATLAS_MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024;

/** Rows requested per bounded internal query page. */
export const ATLAS_PAGE_SIZES: Record<AtlasTable, number> = {
  persons: 300,
  relationships: 1000,
  events: 500,
  personEvents: 1000,
  places: 500,
  sources: 400,
  citations: 800,
  citationLinks: 1000,
  sourceFacts: 500,
  connections: 800,
  historicalContext: 200,
};

/** Small-vault raw row limits, including archived rows and dangling references. */
export const ATLAS_FAST_CAPS: Record<AtlasTable, number> = {
  persons: 300,
  relationships: 400,
  events: 600,
  personEvents: 800,
  places: 300,
  sources: 400,
  citations: 500,
  citationLinks: 800,
  sourceFacts: 800,
  connections: 300,
  historicalContext: 150,
};

/** Leave headroom for a maximum-size document and database accounting overhead. */
export const ATLAS_MAX_FAST_READ_BYTES = 8 * 1024 * 1024;
export const ATLAS_MAX_FAST_PROJECTED_BYTES = 4 * 1024 * 1024;
