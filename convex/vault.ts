import { isKnownDeceased, evidenceThumbnail } from "./lib/evidenceDecisions";
import { deceasedDateUnknownLabel, qualifiedYear } from "../lib/vault/lifespan";
import { claimExcerpt } from "../lib/atlas/snapshot";
import { staleCount } from "./personScoreModel";
import { countsReady } from "./vaultCounts";
import { readDashboard, dashboardFromSnapshot, withFirstAiSetup, type DashboardSummary } from "./dashboard";
import {buildAuditRecordPage} from "../lib/audit/records";
import {auditMetrics} from "../lib/audit/contract";
import { v } from "convex/values";
import { internalQuery, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { buildStoryPublicSlug } from "../lib/stories/slug";
import { canonicalJson } from "../lib/mcp/contract";
import { PERSON_STORY_PAGE_SIZE } from "../lib/records/personStories";
import { redactPublicText } from "../lib/privacy/publicTextRedaction";
import { buildContextPack } from "./contextPackBuilder";
import { sanitizeMediaForClient } from "../lib/media/sanitizeMedia";
import { CONVEX_THUMBNAIL_MAX_BYTES } from "../lib/media/cardPreview";
import {
  buildOperationSummary,
  findPersonByIdentifier,
  formatPersonName,
  inferResearchChecks,
  matchesVaultOwner,
  normalizeVaultOwnerId,
  sortByTimestampDesc,
} from "./vaultCore";
import {
  buildSnapshotIndex,
  getVaultSnapshot,
  loadPersonScopedSnapshot,
  loadStoryScopedSnapshot,
  type SnapshotIndex,
  type VaultSnapshot,
} from "./lib/vaultSnapshot";

export { buildSnapshotIndex, getVaultSnapshot, loadPersonScopedSnapshot, loadStoryScopedSnapshot };
export type { VaultSnapshot };

type VaultSnapshotTable = Exclude<(typeof FIRST_START_EMPTY_TABLES)[number], "queueItems">;

/** Legacy counts may predate the projections. Read only the tables in use. */
export async function activeOwnerRows<Table extends VaultSnapshotTable>(
  ctx: QueryCtx, table: Table, owner: string,
): Promise<Doc<Table>[]> {
  const rows = await ctx.db.query<VaultSnapshotTable>(table)
    .withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).collect();
  // The query was widened for the shared index signature, but still reads only table.
  return rows.filter(row => !("archivedAt" in row) || row.archivedAt === undefined) as unknown as Doc<Table>[];
}

const vaultCollator = new Intl.Collator();

const storyWorkflowValidator = v.union(
  v.literal("needs_genealogy_evidence"),
  v.literal("needs_context_research"),
  v.literal("ready_to_draft"),
  v.literal("ready_to_review"),
  v.literal("published")
);

export function getPersonByIdentifier(snapshot: VaultSnapshot, personIdentifier: string) {
  return (
    snapshot.people.find(
      (person) => person.fsId === personIdentifier || String(person._id) === personIdentifier
    ) ?? null
  );
}

export function getPersonLifespan(
  person: Pick<Doc<"persons">, "living" | "livingStatusUnknown" | "birth" | "death"> | null,
  yearsOnly = false,
) {
  if (!person) return "Unknown lifespan";
  if (person.living === false && !person.livingStatusUnknown && !person.death?.date?.original?.trim() && person.death?.date?.year == null) {
    return deceasedDateUnknownLabel(person.birth?.date?.year ?? qualifiedYear(person.birth?.date?.original));
  }
  const birth = person.birth?.date?.year ?? (yearsOnly ? undefined : person.birth?.date?.original) ?? "?";
  const death = person.death?.date?.year ?? (yearsOnly ? undefined : person.death?.date?.original) ?? "?";
  return `${birth} to ${death}`;
}

function getPersonPlaces(person: Doc<"persons">, events: Doc<"events">[], placeById: SnapshotIndex["placeById"]) {
  const placeMap = new Map<string, Doc<"places">>();

  const addPlaceId = (placeId: Id<"places"> | undefined) => {
    if (!placeId) return;
    const place = placeById.get(String(placeId));
    if (place) placeMap.set(String(place._id), place);
  };

  addPlaceId(person.birth?.place?.placeId);
  addPlaceId(person.death?.place?.placeId);
  for (const event of events) {
    addPlaceId(event.place?.placeId);
  }

  return Array.from(placeMap.values());
}

function getPersonSourceRecords(
  index: SnapshotIndex,
  person: Doc<"persons">,
  events: Doc<"events">[]
) {
  // GEN-93: reconstruct the exact ordering of the prior full-array filter.
  // The original scanned snapshot.citationLinks in order and kept any link
  // whose target was this person (person links) or one of this person's events
  // (event links). We gather the same links from the per-target bucket map and
  // re-sort the collected links by their original snapshot.citationLinks index
  // (precomputed once in index.citationLinkOrder) so the output is
  // byte-identical to the single-pass filter.
  const personIdStr = String(person._id);
  const eventIds = new Set(events.map((event) => String(event._id)));

  const candidateLinks: Doc<"citationLinks">[] = [];
  const personLinks = index.citationLinksByTarget.get(personIdStr) ?? [];
  for (const link of personLinks) {
    if (link.targetType === "person") candidateLinks.push(link);
  }
  for (const eventId of eventIds) {
    const eventLinks = index.citationLinksByTarget.get(eventId) ?? [];
    for (const link of eventLinks) {
      if (link.targetType === "event") candidateLinks.push(link);
    }
  }
  // Restore original snapshot.citationLinks ordering for byte-identical output.
  candidateLinks.sort(
    (a, b) => (index.citationLinkOrder.get(a) ?? 0) - (index.citationLinkOrder.get(b) ?? 0)
  );
  const relevantLinks = candidateLinks;

  const citations = relevantLinks
    .map((link) => {
      const citation = index.citationById.get(String(link.citationId));
      if (!citation) return null;
      const source = index.sourceById.get(String(citation.sourceId));
      return source
        ? {
            ...citation,
            source,
            field: link.field,
          }
        : null;
    })
    .filter(Boolean) as Array<Doc<"citations"> & { source: Doc<"sources">; field?: string }>;

  const sourceMap = new Map<string, { source: Doc<"sources">; citations: typeof citations }>();
  for (const citation of citations) {
    const key = String(citation.source._id);
    const existing = sourceMap.get(key);
    if (existing) {
      existing.citations.push(citation);
    } else {
      sourceMap.set(key, { source: citation.source, citations: [citation] });
    }
  }

  return {
    citations,
    groupedSources: Array.from(sourceMap.values()),
  };
}

export function buildPersonOperations(
  snapshot: VaultSnapshot,
  index: SnapshotIndex,
  person: Doc<"persons">
) {
  // GEN-93: all per-person scans below now read from the pre-bucketed Maps in
  // `index` (built once per snapshot) instead of re-filtering the full arrays.
  const personIdStr = String(person._id);
  const personEvents = (index.personEventsByPerson.get(personIdStr) ?? [])
    .map((link) => index.eventById.get(String(link.eventId)))
    .filter(Boolean) as Doc<"events">[];
  const personRelationships = index.relationshipsByPerson.get(personIdStr) ?? [];
  const personMedia = index.mediaByPerson.get(personIdStr) ?? [];
  const personContextItems = index.contextItemsByPerson.get(personIdStr) ?? [];
  const personSourceFacts = index.sourceFactsByPerson.get(personIdStr) ?? [];
  const personStories = index.storiesByPerson.get(personIdStr) ?? [];
  const personPlaces = getPersonPlaces(person, personEvents, index.placeById);
  const personDocuments = index.documentsByPersonKey.get(person.fsId || personIdStr) ?? [];
  // Original union: run.personId === person._id || run.personFsId === person.fsId.
  // Reconstruct from both buckets, dedup, and restore snapshot.importRuns order
  // before sortByTimestampDesc (which is stable, so input order is preserved
  // for equal timestamps — must match the original filter ordering exactly).
  const importRunsSet = new Set<Doc<"importRuns">>();
  for (const run of index.importRunsByPersonId.get(personIdStr) ?? []) {
    importRunsSet.add(run);
  }
  if (person.fsId) {
    for (const run of index.importRunsByPersonFsId.get(person.fsId) ?? []) {
      importRunsSet.add(run);
    }
  }
  const personImportRuns = sortByTimestampDesc(
    [...importRunsSet].map(run => index.importRunOrder.get(run)!)
      .sort((a, b) => a - b)
      .map(position => snapshot.importRuns[position])
  );
  const personChecks = index.researchChecksByPerson.get(personIdStr) ?? [];
  const personProvisional = (index.provisionalByAnchor.get(personIdStr) ?? []).filter(
    (relative) => relative.mergeState === "provisional"
  );
  const personSources = getPersonSourceRecords(index, person, personEvents).groupedSources.map(
    (entry) => entry.source
  );

  const resolvedChecks = inferResearchChecks({
    person,
    sources: personSources,
    events: personEvents,
    relationships: personRelationships,
    media: personMedia,
    documents: personDocuments,
    stories: personStories,
    places: personPlaces,
    importRuns: personImportRuns,
    provisionalRelatives: personProvisional,
    existingChecks: personChecks,
  });
  const summary = buildOperationSummary(
    resolvedChecks.map((check) => ({
      checkKey: check.checkKey,
      status: check.status,
      applicability: check.applicability,
      lastReviewedAt: check.lastReviewedAt,
      summary: "summary" in check ? check.summary : undefined,
    }))
  );

  return {
    checks: resolvedChecks,
    summary,
    relatedEvents: personEvents,
    relatedRelationships: personRelationships,
    relatedMedia: personMedia,
    relatedContextItems: personContextItems,
    relatedSourceFacts: personSourceFacts,
    relatedStories: personStories,
    relatedPlaces: personPlaces,
    relatedDocuments: personDocuments,
    relatedImportRuns: personImportRuns,
    provisionalRelatives: personProvisional,
    relatedSources: personSources,
  };
}

function overlapsPersonYears(
  entry: Doc<"historicalContext">,
  person: Doc<"persons">
) {
  const birthYear = person.birth?.date?.year;
  const deathYear = person.death?.date?.year;
  if (!birthYear && !deathYear) return true;

  const startYear = birthYear ?? deathYear ?? entry.timePeriod.startYear;
  const endYear = deathYear ?? birthYear ?? entry.timePeriod.endYear;

  return entry.timePeriod.endYear >= startYear && entry.timePeriod.startYear <= endYear;
}

// AI-export gate: only research packs explicitly reviewed, non-private, and
// flagged for AI use may flow into the context-pack export consumed by
// Story Writer and other AI surfaces. This is *not* a visibility gate — the
// human reviewer needs to see the unreviewed and private rows to act on them.
export function isContextPackEligibleHistoricalContext(entry: Doc<"historicalContext">) {
  const privacyLevel = entry.privacyLevel ?? "private";
  const reviewStatus = entry.reviewStatus ?? "unreviewed";

  return (
    entry.aiUseAllowed === true &&
    (reviewStatus === "reviewed" || reviewStatus === "redacted") &&
    privacyLevel !== "private"
  );
}

// Public-publish gate: stricter than AI eligibility. A row may be allowed for
// AI use inside the vault (e.g. family_review) but still must not appear on a
// public story page until it carries an explicit publish-candidate or
// public-source privacy level and a reviewed status.
export function isPublishablePublicHistoricalContext(entry: Doc<"historicalContext">) {
  const privacyLevel = entry.privacyLevel ?? "private";
  const reviewStatus = entry.reviewStatus ?? "unreviewed";

  return (
    (privacyLevel === "publish_candidate" || privacyLevel === "public_source") &&
    (reviewStatus === "reviewed" || reviewStatus === "redacted")
  );
}

// Exported for the GEN-92FU-COV parity test
// (scripts/test-context-coverage-parity.ts), which deep-equals the scoped-loader
// coverage output against the full-snapshot output for getContextCoverage.
export function buildContextCoverage(
  snapshot: VaultSnapshot,
  person: Doc<"persons">,
  operations: ReturnType<typeof buildPersonOperations>
) {
  const placeIds = new Set(operations.relatedPlaces.map((place) => String(place._id)));
  // `entries` is the full set of context the human reviewer needs to see for
  // this person. AI-eligibility and public-publish gates are derived below
  // and applied only at their respective boundaries.
  const entries = sortByTimestampDesc(
    snapshot.historicalContext.filter((entry) => {
      if (!overlapsPersonYears(entry, person)) return false;
      return !entry.placeId || placeIds.has(String(entry.placeId));
    })
  );
  const aiEligibleEntries = entries.filter(isContextPackEligibleHistoricalContext);
  const publishableEntries = entries.filter(isPublishablePublicHistoricalContext);
  const placeIdsWithContext = new Set(
    entries
      .filter((entry) => entry.placeId)
      .map((entry) => String(entry.placeId))
  );
  // GEN-72: AI surfaces need a stricter "missing places" — coverage from
  // the AI-eligible subset only, not from any-context-exists. A place with
  // only unreviewed/private context should count as missing from the AI's
  // perspective because that's what the AI actually receives.
  const aiPlaceIdsWithContext = new Set(
    aiEligibleEntries
      .filter((entry) => entry.placeId)
      .map((entry) => String(entry.placeId))
  );
  const missingPlaces = operations.relatedPlaces.filter(
    (place) => !placeIdsWithContext.has(String(place._id))
  );
  const aiMissingPlaces = operations.relatedPlaces.filter(
    (place) => !aiPlaceIdsWithContext.has(String(place._id))
  );
  const topics = Array.from(new Set(entries.map((entry) => entry.topic)));

  return {
    entries,
    count: entries.length,
    aiEligibleEntries,
    aiEligibleCount: aiEligibleEntries.length,
    publishableEntries,
    publishableCount: publishableEntries.length,
    topics,
    relatedPlaceCount: operations.relatedPlaces.length,
    placeCountWithContext: placeIdsWithContext.size,
    aiPlaceCountWithContext: aiPlaceIdsWithContext.size,
    missingPlaces: missingPlaces.map((place) => ({
      _id: place._id,
      name: place.fullName || place.name,
      type: place.type,
    })),
    aiMissingPlaces: aiMissingPlaces.map((place) => ({
      _id: place._id,
      name: place.fullName || place.name,
      type: place.type,
    })),
    status:
      entries.length === 0
        ? "missing"
        : missingPlaces.length > 0
          ? "partial"
          : "covered",
  };
}

function buildPublishWarnings(params: {
  checks: {checkKey: string; status: string; summary?: string}[];
  contextReportCount: number;
  missingPlacesCount: number;
  sourceCount: number;
  unreviewedMediaCount: number;
  storyStatus?: Doc<"stories">["status"];
}) {
  const requiredKeys = new Set([
    "biography",
    "timeline",
    "relationships",
    "birth_record",
    "death_record",
  ]);
  const recommendedKeys = new Set(["memories", "place_context"]);
  const warnings = [];

  if (params.sourceCount === 0) {
    warnings.push({
      key: "sources",
      label: "No linked source evidence",
      status: "missing",
      detail: "This story has no grouped source evidence attached through the person timeline yet.",
    });
  }

  for (const check of params.checks) {
    const actionable = check.status === "missing" || check.status === "needs_review";
    if (!actionable) continue;
    if (!requiredKeys.has(check.checkKey) && !recommendedKeys.has(check.checkKey)) continue;

    warnings.push({
      key: check.checkKey,
      label: check.checkKey.replace(/_/g, " "),
      status: check.status,
      detail: check.summary || "This readiness check still needs research attention.",
    });
  }

  if (params.contextReportCount === 0) {
    warnings.push({
      key: "historical_context",
      label: "Historical context reports",
      status: "missing",
      detail: "No place, era, church, building, news, or locality context report is linked to this person's known places and years.",
    });
  } else if (params.missingPlacesCount > 0) {
    warnings.push({
      key: "historical_context",
      label: "Partial place context",
      status: "in_progress",
      detail: `${params.missingPlacesCount} linked place${params.missingPlacesCount === 1 ? "" : "s"} still lack context reports.`,
    });
  }

  if (params.storyStatus === "draft") {
    warnings.push({
      key: "story_review",
      label: "Internal review",
      status: "needs_review",
      detail: "This story is still marked as a draft. Move it to review before publishing if possible.",
    });
  }

  const {unreviewedMediaCount} = params;
  if (unreviewedMediaCount > 0) {
    warnings.push({
      key: "media_privacy_review",
      label: "Media privacy and rights review",
      status: "needs_review",
      detail: `${unreviewedMediaCount} linked memor${unreviewedMediaCount === 1 ? "y" : "ies"} or media item${unreviewedMediaCount === 1 ? "" : "s"} are private, unreviewed, or rights-restricted and will not appear publicly.`,
    });
  }

  return warnings;
}

// GEN-72: AI gate for media. `isPublicStoryMedia` is intentionally stricter
// (requires `rightsStatus` to be known-non-restricted) because it controls
// what renders on a public story page. The AI gate is comparable in privacy
// posture but does not require rights clearance — the AI is the owner's own
// model. Both require `aiUseAllowed === true`.
export function isContextPackEligibleMedia(item: Doc<"media">) {
  const reviewStatus = item.reviewStatus ?? "unreviewed";
  const privacyLevel = item.privacyLevel ?? "private";
  return (
    item.aiUseAllowed === true &&
    (reviewStatus === "reviewed" || reviewStatus === "redacted") &&
    privacyLevel !== "private"
  );
}

export function isPublicStoryMedia(item: Doc<"media">) {
  const reviewStatus = item.reviewStatus ?? "unreviewed";
  const privacyLevel = item.privacyLevel ?? "private";
  const rightsStatus = item.rightsStatus ?? "unknown";

  return (
    reviewStatus === "reviewed" &&
    (privacyLevel === "publish_candidate" || privacyLevel === "public_source") &&
    rightsStatus !== "restricted" &&
    rightsStatus !== "unknown"
  );
}

// GEN-71: contextItems schema requires `aiUseAllowed: v.boolean()` (non-optional).
// The earlier gate ignored it, silently bypassing the user's explicit AI opt-out
// for loose context. Now mirrors the historicalContext AI gate shape.
export function isContextPackEligibleContextItem(item: Doc<"contextItems">) {
  const reviewed = item.reviewStatus === "reviewed" || item.reviewStatus === "redacted";
  const notPrivate = item.privacyLevel !== "private";
  return item.aiUseAllowed === true && reviewed && notPrivate;
}

function getStoryWorkflowStatus(params: {
  operations: ReturnType<typeof buildPersonOperations>;
  contextCoverage: ReturnType<typeof buildContextCoverage>;
}) {
  const publishedStory = params.operations.relatedStories.some((story) => story.status === "published");
  if (publishedStory) return "published" as const;

  const missingCritical = params.operations.summary.criticalMissing.filter(
    (key) => key !== "biography"
  );
  const hasDraftOrReview = params.operations.relatedStories.some(
    (story) => story.status === "draft" || story.status === "review"
  );

  if (missingCritical.length > 0 || params.operations.relatedSources.length === 0) {
    return "needs_genealogy_evidence" as const;
  }
  if (params.contextCoverage.count === 0) {
    return "needs_context_research" as const;
  }
  if (hasDraftOrReview) {
    return "ready_to_review" as const;
  }
  return "ready_to_draft" as const;
}

/** Bind approval to the scoped records and any evidence explicitly cited by the story. */
export async function hashStoryReviewContent(
  ctx: QueryCtx,
  owner: string,
  snapshot: VaultSnapshot,
  story: Doc<"stories">,
): Promise<string> {
  async function owned<Table extends TableNames>(
    table: Table,
    ids: readonly string[],
  ) {
    const rows = await Promise.all([...new Set(ids)].map(async (id) => {
      const normalized = ctx.db.normalizeId(table, id);
      return normalized ? ctx.db.get(normalized) : null;
    }));
    return rows.filter((row) => row && "vaultOwnerId" in row && matchesVaultOwner(row.vaultOwnerId, owner));
  }

  const [directRelationships, directFacts, directContexts] = await Promise.all([
    owned("relationships", story.relationshipId ? [story.relationshipId] : []),
    owned("sourceFacts", story.sourceFactIds ?? []),
    owned("historicalContext", story.contextPackIds ?? []),
  ]);
  const relationships = new Map(snapshot.relationships.map(row => [row._id, row]));
  for (const row of directRelationships) if (row) relationships.set(row._id, row);
  const related = [...relationships.values()];
  const [linkedPeople, extraCitationLinks] = await Promise.all([
    owned("persons", related.flatMap(row => [row.person1, row.person2])
      .filter(id => !snapshot.people.some(row => row._id === id))),
    Promise.all([
      ...related.map(row => ({ type: "relationship" as const, id: row._id })),
      ...snapshot.places.map(row => ({ type: "place" as const, id: row._id })),
    ].map(({ type, id }) => ctx.db.query("citationLinks")
      .withIndex("by_target", q => q.eq("targetType", type).eq("targetId", id)).collect())),
  ]);
  const citationLinks = extraCitationLinks.flat().filter(row => matchesVaultOwner(row.vaultOwnerId, owner));
  const citations = await owned("citations", [
    ...story.citationIds,
    ...citationLinks.map(row => row.citationId),
    ...[...snapshot.sourceFacts, ...directFacts].flatMap(row => row?.citationId ? [row.citationId] : []),
  ]);
  const sources = await owned("sources", [
    ...citations.flatMap(row => row ? [row.sourceId] : []),
    ...[...snapshot.sourceFacts, ...directFacts].flatMap(row => row?.sourceId ? [row.sourceId] : []),
  ]);
  const records = [
    ...snapshot.people, ...linkedPeople, ...related, ...snapshot.events, ...snapshot.personEvents,
    ...snapshot.places, ...snapshot.citationLinks, ...citationLinks, ...snapshot.citations, ...citations,
    ...snapshot.sources, ...sources, ...snapshot.sourceFacts, ...directFacts, ...snapshot.media,
    ...snapshot.historicalContext, ...directContexts, ...snapshot.provisionalRelatives,
  ];
  const uniqueRecords = new Map(records.flatMap(row => row ? [[String(row._id), row] as const] : []));
  const content = canonicalJson({
    version: 1,
    story: {
      title: story.title,
      content: story.content,
      type: story.type,
      tags: story.tags ?? [],
      personId: story.personId ?? null,
      relationshipId: story.relationshipId ?? null,
      citationIds: story.citationIds,
      sourceFactIds: story.sourceFactIds ?? [],
      contextPackIds: story.contextPackIds ?? [],
    },
    records: [...uniqueRecords.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row),
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

// Exported for the GEN-92FU-COV parity test, which deep-equals the
// story-scoped-loader bundle against the full-snapshot bundle.
export function buildStoryBundle(
  snapshot: VaultSnapshot,
  story: Doc<"stories">,
  options: { publicView?: boolean } = {}
) {
  const person = story.personId
    ? snapshot.people.find((entry) => entry._id === story.personId) ?? null
    : null;
  const publicSlug = story.publicSlug ?? buildStoryPublicSlug({
    storyId: String(story._id),
    title: story.title,
    personName: person ? formatPersonName(person) : undefined,
  });
  const index = buildSnapshotIndex(snapshot);
  const operations = person ? buildPersonOperations(snapshot, index, person) : null;
  const sourceRecords = person && operations
    ? getPersonSourceRecords(index, person, operations.relatedEvents)
    : { citations: [], groupedSources: [] };
  const contextCoverage = person && operations
    ? buildContextCoverage(snapshot, person, operations)
    : null;
  const researchChecks = operations?.checks ?? [];

  return {
    story: {
      ...story,
      publicSlug,
      publicIndexing: story.publicIndexing ?? "noindex",
    },
    person: person
      ? {
          ...person,
          displayName: formatPersonName(person),
          routeId: person.fsId || String(person._id),
          lifespan: getPersonLifespan(person),
        }
      : null,
    readiness: operations?.summary ?? null,
    researchChecks,
    contextCoverage,
    publishWarnings: buildPublishWarnings({
      checks: researchChecks,
      contextReportCount: contextCoverage?.count ?? 0,
      missingPlacesCount: contextCoverage?.missingPlaces.length ?? 0,
      sourceCount: sourceRecords.groupedSources.length,
      unreviewedMediaCount: operations?.relatedMedia.filter(item => !isPublicStoryMedia(item)).length ?? 0,
      storyStatus: story.status,
    }),
    evidence: sourceRecords.groupedSources.slice(0, 8).map((entry) => ({
      source: entry.source,
      citations: entry.citations.slice(0, 3),
    })),
    events: (operations?.relatedEvents ?? [])
      .slice()
      .sort((a, b) => (a.date?.year ?? 0) - (b.date?.year ?? 0))
      .slice(0, 8),
    places: (operations?.relatedPlaces ?? []).slice(0, 8),
    media: sortByTimestampDesc(
      options.publicView
        ? (operations?.relatedMedia ?? []).filter(isPublicStoryMedia)
        : (operations?.relatedMedia ?? [])
    ).slice(0, 6).map(sanitizeMediaForClient),
    relationships: operations?.relatedRelationships.map((relationship) => {
      if (!person || (options.publicView && (relationship.reviewStatus === "proposed" || relationship.reviewStatus === "ai_accepted" || relationship.reviewStatus === "rejected" || relationship.privateEvidenceReview))) return null;
      const relatedId = relationship.person1 === person._id ? relationship.person2 : relationship.person1;
      const relatedPerson = snapshot.people.find((entry) => entry._id === relatedId);
      return relatedPerson
        ? {
            ...relationship,
            relatedPerson,
            relatedName: formatPersonName(relatedPerson),
          }
        : null;
    }).filter(Boolean) ?? [],
    provisionalRelatives: sortByTimestampDesc(operations?.provisionalRelatives ?? []),
    reviewHistory: sortByTimestampDesc(
      snapshot.storyReviewEvents.filter((entry) => entry.storyId === story._id)
    ).slice(0, 12),
    // Story review (internal) sees every entry that overlaps this person so
    // the reviewer can act on unreviewed/private rows. Public story pages get
    // a stricter publish gate so family_review or unreviewed packs never leak
    // to readers.
    historicalContext: options.publicView
      ? contextCoverage?.publishableEntries.slice(0, 8) ?? []
      : contextCoverage?.entries.slice(0, 8) ?? [],
    relatedStories: person
      ? sortByTimestampDesc(
          snapshot.stories.filter(
            (entry) => entry.personId === person._id && entry._id !== story._id
          )
        ).slice(0, 6)
      : [],
  };
}

/** Story work the connector may read, without human review metadata. */
export function storyWorkForAi(story: Doc<"stories">) {
  return {
    _id: story._id,
    title: story.title,
    content: story.content,
    type: story.type,
    status: story.status,
    generatedBy: story.generatedBy,
    citationIds: story.citationIds,
    updatedAt: story.updatedAt,
  };
}

/** A draft and the approved material needed to work on it through MCP. */
export function buildAiStoryContext(snapshot: VaultSnapshot, story: Doc<"stories">, person: Doc<"persons"> | null) {
  const operations = person ? buildPersonOperations(snapshot, buildSnapshotIndex(snapshot), person) : null;
  const context = person && operations ? buildContextCoverage(snapshot, person, operations) : null;
  const citationIds = new Set(snapshot.citations.map(citation => citation._id));
  return {
    story: {
      ...storyWorkForAi(story),
      citationIds: story.citationIds.filter(id => citationIds.has(id)),
    },
    person: person ? {
      _id: person._id,
      displayName: formatPersonName(person),
      lifespan: getPersonLifespan(person),
    } : null,
    media: sortByTimestampDesc((operations?.relatedMedia ?? []).filter(item =>
      item.reviewStatus === "reviewed" && item.aiUseAllowed === true && item.rightsStatus !== "restricted",
    )).slice(0, 6).map(item => ({ _id: item._id, title: item.title, type: item.type })),
    historicalContext: (context?.aiEligibleEntries ?? []).slice(0, 8).map(entry => ({
      _id: entry._id,
      title: entry.title,
      topic: entry.topic,
      content: entry.content,
      timePeriod: entry.timePeriod,
    })),
  };
}

// Public story DTO — explicit allowlist of fields safe to return to an
// unauthenticated client over the public Convex query surface
// (`getPublishedStory`, `getPublishedStoryByIdentifier`).
//
// Do NOT add `contextCoverage`, `readiness`, `researchChecks`,
// `publishWarnings`, `provisionalRelatives`, `reviewHistory`, full source
// citation bodies, or full `relatedPerson` Docs to this shape. Those are
// reviewer-facing internal data. If a future public surface needs more,
// add a narrowly-scoped field here with a comment explaining why it's safe.
export function buildPublicStoryBundle(
  snapshot: VaultSnapshot,
  story: Doc<"stories">,
  publicText: typeof redactPublicText = redactPublicText
) {
  const person = story.personId
    ? snapshot.people.find((entry) => entry._id === story.personId) ?? null
    : null;
  const publicSlug = story.publicSlug ?? buildStoryPublicSlug({
    storyId: String(story._id),
    title: story.title,
    personName: person ? formatPersonName(person) : undefined,
  });
  const index = buildSnapshotIndex(snapshot);
  const operations = person ? buildPersonOperations(snapshot, index, person) : null;
  const sourceRecords = person && operations
    ? getPersonSourceRecords(index, person, operations.relatedEvents)
    : { citations: [], groupedSources: [] };
  const contextCoverage = person && operations
    ? buildContextCoverage(snapshot, person, operations)
    : null;

  return {
    publicationSafety: {
      published: story.status === "published",
      redactionApplied: true,
      redactionVersion: "public-text-v1" as const,
    },
    // Story — title, content, status, slug, indexing only. NOT internal
    // workflow fields like `publishWarnings`, `lastReviewerNote`, etc.
    story: {
      _id: story._id,
      title: publicText(story.title),
      content: publicText(story.content),
      status: story.status,
      publicSlug,
      publicIndexing: story.publicIndexing ?? "noindex" as const,
    },
    // Person — display projection only. NOT `living`, `birth`/`death` notes,
    // tags, or research notes.
    person: person
      ? {
          _id: person._id,
          displayName: publicText(formatPersonName(person)),
          lifespan: publicText(getPersonLifespan(person)),
        }
      : null,
    // Evidence — source title + citation count only. NOT raw citation text,
    // confidence scores, page numbers, or repository links.
    evidence: sourceRecords.groupedSources.slice(0, 8).map((entry) => ({
      source: {
        _id: entry.source._id,
        title: publicText(entry.source.title),
      },
      citations: entry.citations.slice(0, 3).map((citation) => ({
        _id: citation._id,
      })),
    })),
    // Events — type + date only, capped at 8. NOT notes, citationIds,
    // or full place objects.
    events: (operations?.relatedEvents ?? [])
      .slice()
      .sort((a, b) => (a.date?.year ?? 0) - (b.date?.year ?? 0))
      .slice(0, 8)
      .map((event) => ({
        _id: event._id,
        type: event.type,
        date: event.date
          ? {
              original: publicText(event.date.original),
              year: event.date.year,
            }
          : undefined,
        endDate: event.endDate
          ? {
              original: publicText(event.endDate.original),
              year: event.endDate.year,
            }
          : undefined,
      })),
    // Places — display fields only. NOT temporal descriptions, parent IDs,
    // FamilySearch IDs, or notes.
    places: (operations?.relatedPlaces ?? [])
      .filter((place) => place.type !== "address")
      .slice(0, 8)
      .map((place) => ({
      _id: place._id,
      fullName: publicText(place.fullName),
      name: publicText(place.name),
      type: place.type,
    })),
    // Media — public-gated subset, title only. NOT URLs, descriptions,
    // FamilySearch URLs, attribution metadata, or privacy fields.
    media: sortByTimestampDesc(
      (operations?.relatedMedia ?? []).filter(isPublicStoryMedia)
    ).slice(0, 6).map((item) => ({
      _id: item._id,
      title: publicText(item.title),
    })),
    // Relationships — `relatedName` only, no full `relatedPerson` Doc.
    // The public page only needs the display string.
    relationships: (operations?.relatedRelationships ?? []).map((relationship) => {
      if (!person || relationship.reviewStatus === "proposed" || relationship.reviewStatus === "ai_accepted" || relationship.reviewStatus === "rejected" || relationship.privateEvidenceReview) return null;
      const relatedId = relationship.person1 === person._id ? relationship.person2 : relationship.person1;
      const relatedPerson = snapshot.people.find((entry) => entry._id === relatedId);
      return relatedPerson && !relatedPerson.living
        ? {
            _id: relationship._id,
            type: relationship.type,
            relatedName: publicText(formatPersonName(relatedPerson)),
          }
        : null;
    }).filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    // Historical context — strict public gate (publishableEntries), display
    // fields only. NOT review/privacy/AI flags, full categoryBlocks, or
    // sources arrays.
    historicalContext: (contextCoverage?.publishableEntries ?? []).slice(0, 8).map((entry) => ({
      _id: entry._id,
      title: publicText(entry.title),
      topic: publicText(entry.topic),
      timePeriod: entry.timePeriod,
      content: publicText(entry.content),
    })),
  };
}

export function buildPeopleRows(snapshot: VaultSnapshot) {
  // GEN-93: build the per-person bucket index ONCE for the whole snapshot, then
  // reuse it across every person row. Previously each row re-filtered every
  // snapshot array, making this O(people * total-rows).
  const index = buildSnapshotIndex(snapshot);
  const openTasksByPerson = new Map<Id<"persons">, number>();
  for (const task of snapshot.researchTasks) {
    if (task.personId && task.status !== "done") {
      openTasksByPerson.set(task.personId, (openTasksByPerson.get(task.personId) ?? 0) + 1);
    }
  }
  return snapshot.people.map((person) => {
    const operations = buildPersonOperations(snapshot, index, person);
    const contextCoverage = buildContextCoverage(snapshot, person, operations);
    const storyWorkflow = getStoryWorkflowStatus({ operations, contextCoverage });
    const latestImport = operations.relatedImportRuns[0] ?? null;
    const hasStory = operations.relatedStories.length > 0;
    const keyPlaces = operations.relatedPlaces.slice(0, 2).map((place) => place.fullName || place.name);

    return {
      ...person,
      displayName: formatPersonName(person),
      routeId: person.fsId || String(person._id),
      stats: {
        sources: operations.relatedSources.length,
        memories: operations.relatedMedia.length,
        documents: operations.relatedDocuments.length,
        stories: operations.relatedStories.length,
        tasks: openTasksByPerson.get(person._id) ?? 0,
        imports: operations.relatedImportRuns.length,
        provisionalRelatives: operations.provisionalRelatives.length,
        contextReports: contextCoverage.count,
      },
      operations: {
        completionPercent: operations.summary.completionPercent,
        requiredMissingCount: operations.summary.requiredMissingCount,
        recommendedMissingCount: operations.summary.recommendedMissingCount,
        staleChecksCount: operations.summary.staleChecksCount,
        criticalMissing: operations.summary.criticalMissing,
        nextActions: operations.summary.nextActions,
      },
      latestImport,
      keyPlaces,
      hasStory,
      contextCoverage,
      storyWorkflow,
      storyReadinessScore:
        (operations.summary.requiredMissingCount === 0 ? 100 : operations.summary.completionPercent) +
        (hasStory ? 20 : 0) +
        (contextCoverage.count > 0 ? 10 : 0),
      lastTouched:
        latestImport?.importedAt ??
        person.updatedAt ??
        person.createdAt,
      researchChecks: operations.checks,
    };
  });
}

// GEN-92: the assembly body, decoupled from how the snapshot was loaded. It
// reads ONLY person-relevant subsets of each snapshot array (per-person Map
// lookups in buildPersonOperations, `.filter(... === person._id)` for tasks/
// log, `snapshot.people.find(relatedId)` for relationship counterparts). That
// is what makes the per-person loader (loadPersonScopedSnapshot) safe: a
// snapshot containing exactly this person's related rows produces byte-identical
// output to the full snapshot, as long as each array is in the same order the
// `by_owner` index would return (ascending `_creationTime`). The parity test
// (scripts/test-person-snapshot-parity.ts) proves this for both paths.
export function assemblePersonWorkspaceFromSnapshot(
  snapshot: VaultSnapshot,
  personIdentifier: string
) {
  const person = getPersonByIdentifier(snapshot, personIdentifier);
  if (!person) return null;

  const index = buildSnapshotIndex(snapshot);
  const operations = buildPersonOperations(snapshot, index, person);
  const contextCoverage = buildContextCoverage(snapshot, person, operations);
  const sourceRecords = getPersonSourceRecords(index, person, operations.relatedEvents);
  const relatedPeople = new Map<string, Doc<"persons">>();

  for (const relationship of operations.relatedRelationships) {
    const relatedId = relationship.person1 === person._id ? relationship.person2 : relationship.person1;
    const related = snapshot.people.find((entry) => entry._id === relatedId);
    if (related) relatedPeople.set(String(related._id), related);
  }

  return {
    person: {
      ...person,
      displayName: formatPersonName(person),
      routeId: person.fsId || String(person._id),
    },
    documents: sortByTimestampDesc(operations.relatedDocuments),
    stories: sortByTimestampDesc(operations.relatedStories),
    researchTasks: sortByTimestampDesc(
      snapshot.researchTasks.filter((task) => task.personId === person._id)
    ),
    researchLog: sortByTimestampDesc(
      snapshot.researchLog.filter(
        (entry) => entry.entityType === "person" && String(entry.entityId) === String(person._id)
      )
    ),
    importRuns: operations.relatedImportRuns,
    sources: sourceRecords.groupedSources,
    sourceFacts: sortByTimestampDesc(operations.relatedSourceFacts).map(fact => ({
      ...fact,
      originalText: claimExcerpt(fact.originalText, person),
    })),
    citations: sourceRecords.citations,
    events: operations.relatedEvents,
    timeline: [...operations.relatedEvents].sort(
      (a, b) => (a.date?.year ?? 0) - (b.date?.year ?? 0)
    ),
    relationships: operations.relatedRelationships.map((relationship) => {
      const relatedId = relationship.person1 === person._id ? relationship.person2 : relationship.person1;
      const relatedPerson = snapshot.people.find((entry) => entry._id === relatedId);
      return relatedPerson
        ? {
            ...relationship,
            relatedPerson,
            relatedName: formatPersonName(relatedPerson),
          }
        : null;
    }).filter(Boolean),
    media: sortByTimestampDesc(operations.relatedMedia),
    contextItems: sortByTimestampDesc(operations.relatedContextItems),
    places: operations.relatedPlaces,
    contextCoverage,
    provisionalRelatives: sortByTimestampDesc(operations.provisionalRelatives),
    researchChecks: operations.checks,
    operations: operations.summary,
    stats: {
      sources: operations.relatedSources.length,
      citations: sourceRecords.citations.length,
      events: operations.relatedEvents.length,
      memories: operations.relatedMedia.length,
      stories: operations.relatedStories.length,
      documents: operations.relatedDocuments.length,
      places: operations.relatedPlaces.length,
      imports: operations.relatedImportRuns.length,
      provisionalRelatives: operations.provisionalRelatives.length,
      contextReports: contextCoverage.count,
    },
    relatedPeople: Array.from(relatedPeople.values()),
  };
}

// GEN-92: per-person assembly entry point used by the single-person consumers.
async function assemblePersonWorkspaceScoped(
  ctx: QueryCtx,
  vaultOwnerId: string,
  personIdentifier: string
) {
  const snapshot = await loadPersonScopedSnapshot(ctx, vaultOwnerId, personIdentifier);
  if (!snapshot) return null;
  const workspace = assemblePersonWorkspaceFromSnapshot(snapshot, personIdentifier);
  if (!workspace) return null;
  const person = workspace.person;
  const variants = (await Promise.all([
    ctx.db.query("connections").withIndex("by_from_to",
      q => q.eq("from.kind", "person").eq("from.id", person._id).eq("to.kind", "person"))
      .filter(q => q.and(q.eq(q.field("vaultOwnerId"), vaultOwnerId), q.eq(q.field("relation"), "spelling_variant"), q.neq(q.field("state"), "rejected"))).take(30),
    ctx.db.query("connections").withIndex("by_to_from",
      q => q.eq("to.kind", "person").eq("to.id", person._id).eq("from.kind", "person"))
      .filter(q => q.and(q.eq(q.field("vaultOwnerId"), vaultOwnerId), q.eq(q.field("relation"), "spelling_variant"), q.neq(q.field("state"), "rejected"))).take(30),
  ])).flat();
  const variantIds = new Set(variants.map(row => row.from.id === person._id ? row.to.id : row.from.id));
  const spellingVariantPeople = !person.living && !person.livingStatusUnknown
    ? (await Promise.all([...variantIds].map(raw => {
        const id = ctx.db.normalizeId("persons", raw);
        return id ? ctx.db.get(id) : null;
      }))).flatMap(related => related && isKnownDeceased(related, vaultOwnerId)
        ? [{ id: String(related._id), name: formatPersonName(related), routeId: related.fsId || String(related._id) }]
        : [])
    : [];
  return { ...workspace, spellingVariantPeople };
}

export const getPeopleExplorer = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    search: v.optional(v.string()),
    researchStatus: v.optional(
      v.union(
        v.literal("not_started"),
        v.literal("basic"),
        v.literal("in_progress"),
        v.literal("thorough"),
        v.literal("complete")
      )
    ),
    limit: v.optional(v.number()),
  },
  handler: readLegacyPeopleExplorer,
});

export async function readLegacyPeopleExplorer(ctx: QueryCtx, args: {vaultOwnerId: string; search?: string; researchStatus?: Doc<"persons">["researchStatus"]; limit?: number}) {
    const snapshot = await getVaultSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId));
    const search = args.search?.trim().toLowerCase();

    const rows = buildPeopleRows(snapshot).filter((person) => {
      if (args.researchStatus && person.researchStatus !== args.researchStatus) return false;
      if (!search) return true;
      return [
        person.displayName,
        person.fsId || "",
        String(person._id),
        person.birth?.date?.original || "",
        person.death?.date?.original || "",
        ...person.keyPlaces,
      ]
        .join(" ")
        .toLowerCase()
        .includes(search);
    });

    const sorted = rows.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    return args.limit ? sorted.slice(0, args.limit) : sorted;
  }

export const getPersonWorkspace = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    personIdentifier: v.string(),
    documentsMetadataOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // GEN-92: per-person loader — fetches only this person's related rows.
    const workspace = await assemblePersonWorkspaceScoped(
      ctx,
      normalizeVaultOwnerId(args.vaultOwnerId),
      args.personIdentifier
    );
    if (!workspace) return null;
    return {
      ...workspace,
      media: workspace.media.map(sanitizeMediaForClient),
      documents: args.documentsMetadataOnly
        ? workspace.documents.map(doc => ({ ...doc, contentMarkdown: "", contentText: "" }))
        : workspace.documents,
    };
  },
});

// Website-only projection. The full workspace is also used by MCP, so never
// attach private index entries to the shared snapshot or its source objects.
async function sourceIndexDetails(ctx: QueryCtx, owner: string, sourceId: Id<"sources">) {
  const contents = ctx.db.query("sourceContents").withIndex("by_source", q => q.eq("sourceId", sourceId))
    .order("desc").filter(q => q.and(q.eq(q.field("vaultOwnerId"), owner), q.eq(q.field("kind"), "indexed_fields")));
  for await (const content of contents) {
    // A derived extract must not bypass its original media review.
    if (content.fromMediaId || content.importKey?.startsWith("media-text:")) continue;
    const fields = (content.fields ?? []).flatMap(({label, value}) => {
      const key = label.trim().replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_ -]+/g, " ");
      if (!/^(?:(?:event|birth|death|marriage|baptism|burial|christening|residence|record) )?(?:type|date|place|location|year)$|^(?:event|father|mother|parents?|spouse|husband|wife)(?:['’]s)?(?: name)?$/i.test(key) || !value.trim()) return [];
      const clean = value.trim();
      return [{label:key, value:clean.length > 240 ? clean.slice(0,239) + "…" : clean}];
    });
    if (fields.length) return fields.slice(0, 12);
  }
  return [];
}

export const getPersonOverview = internalQuery({
  args: { vaultOwnerId: v.string(), personIdentifier: v.string() },
  handler: async (ctx, args) => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    const workspace = await assemblePersonWorkspaceScoped(ctx, owner, args.personIdentifier);
    if (!workspace) return null;
    const { person, stats, operations, importRuns, researchLog, researchChecks,
      contextCoverage, sources, sourceFacts, timeline, relationships, provisionalRelatives, spellingVariantPeople,
      places, media, researchTasks, contextItems, stories, documents } = workspace;
    const latestUpdate = (rows: { updatedAt: number }[]) => rows.reduce(
      (latest, row) => Number.isFinite(row.updatedAt) ? Math.max(latest, row.updatedAt) : latest, 0
    ) || undefined;
    // Convex reads complete rows. Keep only the metadata the website needs
    // for these two tabs, and reuse the workspace's exact order and readiness.
    return {
      person, stats, operations, importRuns, researchLog, researchChecks,
      sources: !isKnownDeceased(person, owner) ? sources : await Promise.all(sources.map(async entry => {
        const indexed = await sourceIndexDetails(ctx, owner, entry.source._id);
        return indexed.length ? {...entry, indexed} : entry;
      })),
      contextCoverage, sourceFacts, timeline, relationships, provisionalRelatives, spellingVariantPeople,
      places, researchTasks,
      // The scoped loader has already checked owner and person membership.
      media: media.map(sanitizeMediaForClient).map(({ personIds, ...card }) => {
        void personIds;
        return card;
      }),
      contextItems: contextItems.map((item) => ({
        _id: item._id,
        title: item.title,
        itemType: item.itemType,
        evidenceRole: item.evidenceRole,
        content: item.content,
        sourceLabel: item.sourceLabel,
        privacyLevel: item.privacyLevel,
        reviewStatus: item.reviewStatus,
        aiUseAllowed: item.aiUseAllowed,
        updatedAt: item.updatedAt,
      })),
      storyTab: { ids: stories.map(story => story._id), updatedAt: latestUpdate(stories) },
      documentTab: { count: documents.length, updatedAt: latestUpdate(documents) },
    };
  },
});

export const getPersonStoryPage = internalQuery({
  args: { vaultOwnerId: v.string(), personId: v.id("persons"), storyIds: v.array(v.id("stories")) },
  handler: async (ctx, { vaultOwnerId, personId, storyIds }) => {
    if (storyIds.length === 0 || storyIds.length > PERSON_STORY_PAGE_SIZE) throw new Error("Invalid story page size");
    const owner = normalizeVaultOwnerId(vaultOwnerId);
    const person = await ctx.db.get(personId);
    if (!person || person.archivedAt !== undefined || !matchesVaultOwner(person.vaultOwnerId, owner)) return null;
    const stories = await Promise.all(storyIds.map(id => ctx.db.get(id)));
    const page = [];
    for (const story of stories) {
      if (!story || story.archivedAt !== undefined || story.personId !== personId || !matchesVaultOwner(story.vaultOwnerId, owner)) return null;
      const { _id, title, type, status, content, publicSlug } = story;
      page.push({ _id, title, type, status, content, publicSlug });
    }
    return page;
  },
});

/**
 * Resolve a stored media file for its owner, as a short-lived signed URL the
 * *server* uses to stream the bytes.
 *
 * The signed URL never reaches a browser or a model: `/api/media/[mediaId]/file`
 * fetches it server-side and streams the result under the person's own session,
 * and the MCP transport reads the object directly. That keeps a raw storage
 * link on the never-exposed list while still letting the vault serve the scan
 * it holds.
 */
export const getOwnedMediaFile = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    mediaId: v.string(),
    rendition: v.optional(v.union(v.literal("tiny"), v.literal("medium"), v.literal("original"))),
    cleanedThumbnail: v.optional(v.literal(true)),
  },
  handler: async (ctx, args) => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    const id = ctx.db.normalizeId("media", args.mediaId);
    const row = id ? await ctx.db.get(id) : null;
    // One shape for "no such item" and "someone else's item" — a media route
    // must never work as an existence oracle for another person's vault.
    if (!row || row.archivedAt !== undefined || !matchesVaultOwner(row.vaultOwnerId, owner)) return null;
    if (args.cleanedThumbnail) {
      const tiny = await evidenceThumbnail(ctx, row);
      return tiny ? { b2: tiny, mimeType: tiny.contentType, title: row.title, sizeBytes: tiny.sizeBytes } : null;
    }
    if (args.rendition === "original") {
      if (row.mediaState === "ready" && row.b2Original) {
        return { b2: row.b2Original, mimeType: row.b2Original.contentType, title: row.title, sizeBytes: row.b2Original.sizeBytes };
      }
      if (row.mediaState === "ready" && (row.b2Renditions || row.externalOriginal || row.trimmedOriginal)) {
        return null;
      }
    } else {
      if (row.mediaState === "ready" && row.b2Renditions?.medium) {
        const rendition = args.rendition === "tiny" ? row.b2Renditions.tiny ?? row.b2Renditions.medium
          : row.b2Renditions.medium;
        return {
          b2: rendition,
          mimeType: rendition.contentType,
          title: row.title,
          sizeBytes: rendition.sizeBytes,
        };
      }
      if (row.mediaState === "ready" && row.b2Original && !row.b2Renditions) {
        if (args.rendition === "tiny") return null;
        return { b2: row.b2Original, mimeType: row.b2Original.contentType, title: row.title, sizeBytes: row.b2Original.sizeBytes };
      }
    }
    if (!row.storageId) return null;
    const sizeBytes = args.rendition === "tiny"
      ? (await ctx.db.system.get(row.storageId))?.size ?? row.sizeBytes ?? null
      : row.sizeBytes ?? null;
    if (args.rendition === "tiny" && (sizeBytes === null || sizeBytes > CONVEX_THUMBNAIL_MAX_BYTES)) return null;
    const url = await ctx.storage.getUrl(row.storageId);
    if (!url) return null;
    return {
      url,
      mimeType: row.mimeType ?? "application/octet-stream",
      title: row.title,
      sizeBytes,
    };
  },
});

/** Share every story-specific field and warning between projected and legacy rows. */
function storyIndexRow(story: Doc<"stories">, data: {
  person: Pick<NonNullable<Doc<"personScoreRows">["readiness"]>, "_id" | "displayName" | "routeId" | "lifespan"> | null;
  readiness: ReturnType<typeof buildOperationSummary> | null;
  storyWorkflow: string;
  placeCount: number;
  memoryCount: number;
} & Omit<Parameters<typeof buildPublishWarnings>[0], "storyStatus">) {
  return {
    ...story,
    publicSlug: story.publicSlug ?? buildStoryPublicSlug({
      storyId: String(story._id), title: story.title, personName: data.person?.displayName,
    }),
    publicIndexing: story.publicIndexing ?? "noindex",
    person: data.person,
    readiness: data.readiness,
    storyWorkflow: data.storyWorkflow,
    publishWarnings: buildPublishWarnings({...data, storyStatus: story.status}),
    evidenceCount: data.sourceCount,
    placeCount: data.placeCount,
    memoryCount: data.memoryCount,
    contextReportCount: data.contextReportCount,
  };
}

export function buildStoryIndexRow(snapshot: VaultSnapshot, story: Doc<"stories">, index = buildSnapshotIndex(snapshot)) {
  const person = story.personId ? snapshot.people.find(entry => entry._id === story.personId) : null;
  const operations = person ? buildPersonOperations(snapshot, index, person) : null;
  const coverage = person && operations ? buildContextCoverage(snapshot, person, operations) : null;
  return storyIndexRow(story, {
    person: person ? {
      _id: person._id, displayName: formatPersonName(person),
      routeId: person.fsId || String(person._id), lifespan: getPersonLifespan(person),
    } : null,
    readiness: operations?.summary ?? null,
    storyWorkflow: operations && coverage
      ? getStoryWorkflowStatus({ operations, contextCoverage: coverage }) : "needs_genealogy_evidence",
    checks: operations?.checks ?? [],
    sourceCount: operations?.relatedSources.length ?? 0,
    placeCount: operations?.relatedPlaces.length ?? 0,
    memoryCount: operations?.relatedMedia.length ?? 0,
    contextReportCount: coverage?.count ?? 0,
    missingPlacesCount: coverage?.missingPlaces.length ?? 0,
    unreviewedMediaCount: operations?.relatedMedia.filter(item => !isPublicStoryMedia(item)).length ?? 0,
  });
}

export function projectedStoryIndexRow(story: Doc<"stories">, score?: Doc<"personScoreRows">) {
  const meta = score?.storyIndexMeta;
  if (!meta || !score.readiness || score.rowType !== "person" ||
      score.vaultOwnerId !== story.vaultOwnerId || score.readiness._id !== story.personId)
    return {storyId: story._id};

  const {_id, displayName, routeId, lifespan} = score.readiness;
  const op = score.operation;
  return storyIndexRow(story, {
    person: {_id, displayName, routeId, lifespan},
    readiness: {
      completionPercent: op.completionPercent,
      applicableCount: op.researchChecks.filter(check => check.applicability !== "not_applicable").length,
      requiredMissingCount: score.counts.required,
      recommendedMissingCount: score.counts.recommended,
      staleChecksCount: staleCount(score.reviews, Date.now()),
      criticalMissing: op.missingCritical,
      nextActions: op.nextActions,
    },
    storyWorkflow: op.storyWorkflow,
    checks: op.researchChecks.map(check => ({...check, summary: meta.checkSummaries[check.checkKey]})),
    sourceCount: op.sourceCount,
    placeCount: meta.placeCount,
    memoryCount: op.memoryCount,
    contextReportCount: op.contextReportCount,
    missingPlacesCount: meta.missingPlacesCount,
    unreviewedMediaCount: meta.unreviewedMediaCount,
  });
}

/** During guest adoption the old owner can still have a score pending removal.
 * Dependency discovery hands off to per-person invalidation before clearing its last job. */
export async function ownerJobPending(ctx: Pick<QueryCtx, "db">, owner: string) {
  return owner.startsWith("guest_") || !!await ctx.db.query("peopleExplorerDependencyFailures")
    .withIndex("by_job_owner", q => q.eq("job.owner", owner)).first();
}

export const STORY_PAGE = 10;
export const getStoriesIndex = internalQuery({
  args: {
    vaultOwnerId: v.string(), cursor: v.optional(v.union(v.string(), v.null())),
    /** A page already chosen by storyList.ts, in order. Ownership is checked again here. */
    storyIds: v.optional(v.array(v.id("stories"))),
  },
  handler: async (ctx, args) => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    const result = args.storyIds ? {
      isDone: true, continueCursor: "",
      page: (await Promise.all(args.storyIds.slice(0, STORY_PAGE).map(id => ctx.db.get(id))))
        .filter((story): story is Doc<"stories"> => !!story && story.archivedAt === undefined && normalizeVaultOwnerId(story.vaultOwnerId) === owner),
    } : await ctx.db.query("stories").withIndex("by_owner_updated", q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined)).order("desc")
      .paginate({cursor: args.cursor ?? null, numItems: STORY_PAGE, maximumRowsRead: STORY_PAGE, maximumBytesRead: 250_000});
    const pending = await ownerJobPending(ctx, owner);
    const ids = new Set(result.page.flatMap(story => story.personId && !pending ? [story.personId] : []));
    const scores = new Map(await Promise.all([...ids].map(async id => {
      // A saved search must not use a former name or workflow while its score is being refreshed.
      const refreshing = args.storyIds && await ctx.db.query("peopleExplorerPending").withIndex("by_person", q => q.eq("personId", id)).first();
      return [id, refreshing ? null : await ctx.db.query("personScoreRows").withIndex("by_record", q => q.eq("recordId", id)).unique()] as const;
    })));
    return {...result, page: result.page.map(story =>
      projectedStoryIndexRow(story, story.personId ? scores.get(story.personId) ?? undefined : undefined))};
  },
});
export const getStoryIndexRow = internalQuery({
  args: {vaultOwnerId: v.string(), storyId: v.id("stories")},
  handler: async (ctx, args) => {
    const snapshot = await loadStoryScopedSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId), args.storyId, "index");
    const story = snapshot?.stories.find(row => row._id === args.storyId);
    return snapshot && story ? buildStoryIndexRow(snapshot, story) : null;
  },
});

export const getStoryReview = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    storyId: v.id("stories"),
  },
  handler: async (ctx, args) => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    const snapshot = await loadStoryScopedSnapshot(ctx, owner, args.storyId);
    if (!snapshot) return null;
    const story = snapshot.stories.find((entry) => entry._id === args.storyId);
    if (!story) return null;
    return {
      ...buildStoryBundle(snapshot, story),
      reviewContentHash: await hashStoryReviewContent(ctx, owner, snapshot, story),
    };
  },
});

/** Preserve getVaultSnapshot's exact stored-owner exclusion on this anonymous
 * surface. Scoped private loaders also support legacy local-owner records. */
async function getPublicStoryPerson(ctx: QueryCtx, story: Doc<"stories">) {
  const person = story.personId ? await ctx.db.get(story.personId) : null;
  if (!person || !story.vaultOwnerId || person.vaultOwnerId !== story.vaultOwnerId ||
      person.archivedAt !== undefined || person.living) return null;
  return person;
}

async function loadPublicStorySnapshot(ctx: QueryCtx, story: Doc<"stories">): Promise<VaultSnapshot | null> {
  if (!await getPublicStoryPerson(ctx, story)) return null;
  const owner = normalizeVaultOwnerId(story.vaultOwnerId);
  const snapshot = await loadStoryScopedSnapshot(ctx, owner, story._id, "public");
  if (!snapshot) return null;
  return Object.fromEntries((Object.keys(snapshot) as (keyof VaultSnapshot)[])
    .map(key => [key, snapshot[key].filter(row => row.vaultOwnerId === owner)])) as VaultSnapshot;
}

export const getPublishedStory = query({
  args: {
    storyId: v.id("stories"),
  },
  handler: async (ctx, args) => {
    const story = await ctx.db.get(args.storyId);
    if (!story || story.status !== "published" || story.archivedAt !== undefined || !story.vaultOwnerId) return null;

    const snapshot = await loadPublicStorySnapshot(ctx, story);
    if (!snapshot) return null;
    const ownedStory = snapshot.stories.find((entry) => entry._id === story._id);
    const person = ownedStory
      ? snapshot.people.find((entry) => entry._id === ownedStory.personId)
      : null;
    if (!ownedStory || !person || person.living) return null;
    // GEN-77: use buildPublicStoryBundle (explicit field allowlist) instead
    // of the older internal bundle, which only gated 2 of 12 fields and
    // returned reviewer-only data on the public query response.
    return buildPublicStoryBundle(snapshot, ownedStory);
  },
});

export const getPublishedStoryByIdentifier = query({
  args: {
    storyIdentifier: v.string(),
  },
  handler: async (ctx, args) => {
    const identifier = args.storyIdentifier.trim();
    if (!identifier) return null;

    const slugMatch = await ctx.db
      .query("stories")
      .withIndex("by_public_slug", (q) => q.eq("publicSlug", identifier))
      .first();
    const normalizedStoryId = ctx.db.normalizeId("stories", identifier);
    const idMatch = normalizedStoryId ? await ctx.db.get(normalizedStoryId) : null;
    const candidate = slugMatch ?? idMatch;
    if (!candidate || candidate.status !== "published" || candidate.archivedAt !== undefined || !candidate.vaultOwnerId) return null;

    const snapshot = await loadPublicStorySnapshot(ctx, candidate);
    if (!snapshot) return null;
    const ownedStory = snapshot.stories.find((entry) => entry._id === candidate._id);
    const person = ownedStory
      ? snapshot.people.find((entry) => entry._id === ownedStory.personId)
      : null;
    if (!ownedStory || !person || person.living) return null;

    // GEN-77: public DTO with explicit field allowlist.
    const bundle = buildPublicStoryBundle(snapshot, ownedStory);
    if (
      identifier !== String(ownedStory._id) &&
      identifier !== bundle.story.publicSlug
    ) {
      return null;
    }

    return bundle;
  },
});

/** Only canonical URLs already opted into public search indexing. */
export const listIndexableStorySlugs = query({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const result = await ctx.db.query("stories")
      .withIndex("by_public_indexing", q => q
        .eq("status", "published").eq("publicIndexing", "index").eq("archivedAt", undefined))
      .paginate({ cursor, numItems: 100, maximumRowsRead: 100, maximumBytesRead: 1_000_000 });
    const slugs = await Promise.all(result.page.map(async story => {
      const slug = story.publicSlug;
      if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !await getPublicStoryPerson(ctx, story)) return null;
      const firstBySlug = await ctx.db.query("stories")
        .withIndex("by_public_slug", q => q.eq("publicSlug", slug)).first();
      return firstBySlug?._id === story._id ? slug : null;
    }));
    return {
      slugs: slugs.filter((slug): slug is string => slug !== null),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

export const getPersonResearchChecks = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    personIdentifier: v.string(),
  },
  handler: async (ctx, args) => {
    // GEN-92: per-person loader — fetches only this person's related rows.
    const workspace = await assemblePersonWorkspaceScoped(
      ctx,
      normalizeVaultOwnerId(args.vaultOwnerId),
      args.personIdentifier
    );
    return workspace?.researchChecks ?? [];
  },
});

export const getProvisionalRelatives = internalQuery({
  args: {vaultOwnerId: v.string(), personIdentifier: v.optional(v.string()), cursor: v.optional(v.union(v.string(), v.null()))},
  handler: async (ctx, args) => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    const person = args.personIdentifier ? await findPersonByIdentifier(ctx, owner, args.personIdentifier) : null;
    if (args.personIdentifier && !person) return {page: [], isDone: true, continueCursor: ""};
    const query = person
      ? ctx.db.query("provisionalRelatives").withIndex("by_owner_anchor_updated", q => q.eq("vaultOwnerId", owner).eq("anchorPersonId", person._id))
      : ctx.db.query("provisionalRelatives").withIndex("by_owner_updated", q => q.eq("vaultOwnerId", owner));
    return query.order("desc").paginate({cursor: args.cursor ?? null, numItems: 50, maximumRowsRead: 50, maximumBytesRead: 250_000});
  },
});

export const getOperationsQueue = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    search: v.optional(v.string()),
    rowType: v.optional(v.union(v.literal("person"), v.literal("provisional"))),
    missingCheck: v.optional(v.string()),
    storyStatus: v.optional(v.union(v.literal("has_story"), v.literal("no_story"))),
    storyWorkflow: v.optional(storyWorkflowValidator),
    staleOnly: v.optional(v.boolean()),
    sortBy: v.optional(
      v.union(
        v.literal("missingCritical"),
        v.literal("completion"),
        v.literal("lastTouched"),
        v.literal("sourceCount"),
        v.literal("storyReadiness"),
        v.literal("newestImport")
      )
    ),
    sortDirection: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const snapshot = await getVaultSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId));
    const peopleRows = buildPeopleRows(snapshot).map((row) => ({
      rowType: "person" as const,
      id: row.routeId,
      personIdentifier: row.routeId,
      displayName: row.displayName,
      relationshipHint: undefined,
      lifespan: getPersonLifespan(row, true),
      keyPlaces: row.keyPlaces,
      completionPercent: row.operations.completionPercent,
      sourceCount: row.stats.sources,
      memoryCount: row.stats.memories,
      documentCount: row.stats.documents,
      storyCount: row.stats.stories,
      openTaskCount: row.stats.tasks,
      contextReportCount: row.stats.contextReports,
      storyWorkflow: row.storyWorkflow,
      latestImportAt: row.latestImport?.importedAt ?? null,
      lastTouched: row.lastTouched,
      missingCritical: row.operations.criticalMissing,
      nextActions: row.operations.nextActions,
      staleChecksCount: row.operations.staleChecksCount,
      researchChecks: row.researchChecks,
      storyReadinessScore:
        (row.operations.requiredMissingCount === 0 ? 100 : row.operations.completionPercent) +
        (row.hasStory ? 20 : 0),
      anchorPersonIdentifier: row.routeId,
      badge: row.researchStatus,
    }));

    const peopleById = new Map(snapshot.people.map(person => [person._id, person]));
    const storyCounts = new Map<Id<"persons">, number>();
    for (const story of snapshot.stories) {
      if (story.personId) {
        storyCounts.set(story.personId, (storyCounts.get(story.personId) ?? 0) + 1);
      }
    }
    const provisionalRows = snapshot.provisionalRelatives
      .filter((relative) => relative.mergeState === "provisional")
      .map((relative) => {
        const anchor = peopleById.get(relative.anchorPersonId);
        const sourceStoryCount = anchor
          ? (storyCounts.get(anchor._id) ?? 0)
          : 0;
        return {
          rowType: "provisional" as const,
          id: String(relative._id),
          personIdentifier: null,
          displayName: relative.displayName,
          relationshipHint: relative.relationshipHint,
          lifespan:
            relative.possibleBirthYear || relative.possibleDeathYear
              ? `${relative.possibleBirthYear || "?"} to ${relative.possibleDeathYear || "?"}`
              : "Undated",
          keyPlaces: relative.possiblePlaces || [],
          completionPercent: 0,
          sourceCount: relative.evidenceCount,
          memoryCount: 0,
          documentCount: 0,
          storyCount: sourceStoryCount,
          openTaskCount: 0,
          contextReportCount: 0,
          storyWorkflow: "needs_genealogy_evidence" as const,
          latestImportAt: null,
          lastTouched: relative.updatedAt,
          missingCritical: ["identity_review", "relationships"],
          nextActions: [
            `Review ${relative.displayName} and decide whether to promote or merge.`,
          ],
          staleChecksCount: 0,
          researchChecks: [],
          storyReadinessScore: 0,
          anchorPersonIdentifier: anchor?.fsId || String(relative.anchorPersonId),
          badge: relative.relationshipHint || "provisional",
        };
      });

    let rows = [...peopleRows, ...provisionalRows];
    const search = args.search?.trim().toLowerCase();

    rows = rows.filter((row) => {
      if (args.rowType && row.rowType !== args.rowType) return false;
      if (args.storyStatus === "has_story" && row.storyCount === 0) return false;
      if (args.storyStatus === "no_story" && row.storyCount > 0) return false;
      if (args.storyWorkflow && row.storyWorkflow !== args.storyWorkflow) return false;
      if (args.staleOnly && row.staleChecksCount === 0) return false;
      if (args.missingCheck && !row.missingCritical.includes(args.missingCheck)) return false;
      if (!search) return true;
      return [row.displayName, row.relationshipHint || "", ...row.keyPlaces, row.lifespan]
        .join(" ")
        .toLowerCase()
        .includes(search);
    });

    const direction = args.sortDirection === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      let primary = 0;
      switch (args.sortBy) {
        case "completion":
          primary = direction * (a.completionPercent - b.completionPercent);
          break;
        case "sourceCount":
          primary = direction * (a.sourceCount - b.sourceCount);
          break;
        case "storyReadiness":
          primary = direction * (a.storyReadinessScore - b.storyReadinessScore);
          break;
        case "newestImport":
          primary = direction * ((a.latestImportAt ?? 0) - (b.latestImportAt ?? 0));
          break;
        case "lastTouched":
          primary = direction * ((a.lastTouched ?? 0) - (b.lastTouched ?? 0));
          break;
        case "missingCritical":
        default:
          primary = direction * (a.missingCritical.length - b.missingCritical.length);
      }

      if (primary !== 0) return primary;
      return vaultCollator.compare(`${a.rowType}:${a.displayName}:${a.id}`, `${b.rowType}:${b.displayName}:${b.id}`);
    });

    const visibleRows = args.limit ? rows.slice(0, args.limit) : rows;
    const personRows = visibleRows.filter((row) => row.rowType === "person");
    const averageCompletion =
      personRows.length === 0
        ? 0
        : Math.round(
            personRows.reduce((total, row) => total + row.completionPercent, 0) / personRows.length
          );

    return {
      summary: {
        visibleRows: visibleRows.length,
        provisionalRows: visibleRows.filter((row) => row.rowType === "provisional").length,
        missingRequired: visibleRows.reduce((total, row) => total + row.missingCritical.length, 0),
        missingRecommended: personRows.reduce(
          (total, row) =>
            total +
            row.researchChecks.filter(
              (check) =>
                check.applicability === "recommended" &&
                (check.status === "missing" || check.status === "needs_review")
            ).length,
          0
        ),
        staleChecks: visibleRows.reduce((total, row) => total + row.staleChecksCount, 0),
        averageCompletion,
      },
      rows: visibleRows,
    };
  },
});

export const getOperationsSummary = internalQuery({
  args: {
    vaultOwnerId: v.string(),
  },
  handler: async (ctx, args) => {
    const snapshot = await getVaultSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId));
    const rows = buildPeopleRows(snapshot);
    return {
      people: rows.length,
      provisional: snapshot.provisionalRelatives.filter((relative) => relative.mergeState === "provisional").length,
      avgCompletion:
        rows.length === 0
          ? 0
          : Math.round(rows.reduce((total, row) => total + row.operations.completionPercent, 0) / rows.length),
      missingRequired: rows.reduce((total, row) => total + row.operations.requiredMissingCount, 0),
      staleChecks: rows.reduce((total, row) => total + row.operations.staleChecksCount, 0),
    };
  },
});

export const getVaultAudit = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    metric: v.optional(v.union(...auditMetrics.map(metric => v.literal(metric)))),
    offset: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const snapshot = await getVaultSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId));
    const peopleRows = buildPeopleRows(snapshot);
    const storyWorkflowCounts = peopleRows.reduce<Record<string, number>>((totals, row) => {
      totals[row.storyWorkflow] = (totals[row.storyWorkflow] || 0) + 1;
      return totals;
    }, {});
    const peopleWithoutContext = peopleRows.filter((row) => row.contextCoverage.count === 0);
    const peopleWithoutSources = peopleRows.filter((row) => row.stats.sources === 0);
    const peopleWithoutStories = peopleRows.filter((row) => row.stats.stories === 0);

    return {
      records: args.metric ? buildAuditRecordPage(snapshot, peopleRows, args.vaultOwnerId, args.metric, args.offset) : null,
      counts: {
        people: snapshot.people.length,
        relationships: snapshot.relationships.length,
        events: snapshot.events.length,
        places: snapshot.places.length,
        sources: snapshot.sources.length,
        citations: snapshot.citations.length,
        media: snapshot.media.length,
        documents: snapshot.documents.length,
        historicalContext: snapshot.historicalContext.length,
        researchChecks: snapshot.researchChecks.length,
        researchTasks: snapshot.researchTasks.length,
        researchLog: snapshot.researchLog.length,
        stories: snapshot.stories.length,
        publishedStories: snapshot.stories.filter((story) => story.status === "published").length,
      },
      storyWorkflowCounts,
      gaps: {
        peopleWithoutSources: peopleWithoutSources.length,
        peopleWithoutContext: peopleWithoutContext.length,
        peopleWithoutStories: peopleWithoutStories.length,
        openResearchTasks: snapshot.researchTasks.filter((task) => task.status !== "done").length,
        placesWithoutContext: snapshot.places.filter(
          (place) => !snapshot.historicalContext.some((entry) => entry.placeId === place._id)
        ).length,
      },
      priorityPeople: peopleRows
        .filter((row) => row.storyWorkflow !== "published")
        .sort((a, b) => b.storyReadinessScore - a.storyReadinessScore)
        .slice(0, 8)
        .map((row) => ({
          _id: row._id,
          displayName: row.displayName,
          routeId: row.routeId,
          storyWorkflow: row.storyWorkflow,
          completionPercent: row.operations.completionPercent,
          sourceCount: row.stats.sources,
          contextReportCount: row.stats.contextReports,
          storyCount: row.stats.stories,
          nextActions: row.operations.nextActions,
        })),
      recentContext: sortByTimestampDesc(snapshot.historicalContext).slice(0, 8),
    };
  },
});

export const getContextCoverage = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    personIdentifier: v.string(),
  },
  handler: async (ctx, args) => {
    // GEN-92FU-COV: per-person loader. getContextCoverage runs exactly the same
    // three-step pipeline (buildSnapshotIndex -> buildPersonOperations ->
    // buildContextCoverage) that assemblePersonWorkspaceFromSnapshot runs
    // internally to produce its `contextCoverage` field. Since that workspace
    // path is already proven byte-identical on the scoped snapshot
    // (scripts/test-person-snapshot-parity.ts) and the coverage result depends
    // only on this person's related rows (relatedPlaces + the owner-wide
    // historicalContext, both of which the scoped loader preserves), reading the
    // scoped snapshot here is behavior-identical to the full snapshot.
    // scripts/test-context-coverage-parity.ts deep-equals the two paths.
    const snapshot = await loadPersonScopedSnapshot(
      ctx,
      normalizeVaultOwnerId(args.vaultOwnerId),
      args.personIdentifier
    );
    if (!snapshot) return null;
    const person = getPersonByIdentifier(snapshot, args.personIdentifier);
    if (!person) return null;
    const index = buildSnapshotIndex(snapshot);
    const operations = buildPersonOperations(snapshot, index, person);
    return buildContextCoverage(snapshot, person, operations);
  },
});

export const getStoryReadinessCandidates = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    storyWorkflow: v.optional(storyWorkflowValidator),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const snapshot = await getVaultSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId));
    const rows = buildPeopleRows(snapshot)
      .filter((row) => !args.storyWorkflow || row.storyWorkflow === args.storyWorkflow)
      .sort((a, b) => b.storyReadinessScore - a.storyReadinessScore)
      .map((row) => ({
        _id: row._id,
        displayName: row.displayName,
        routeId: row.routeId,
        lifespan: getPersonLifespan(row),
        storyWorkflow: row.storyWorkflow,
        completionPercent: row.operations.completionPercent,
        sourceCount: row.stats.sources,
        contextReportCount: row.stats.contextReports,
        storyCount: row.stats.stories,
        nextActions: row.operations.nextActions,
      }));

    return args.limit ? rows.slice(0, args.limit) : rows;
  },
});

export const getPlacesExplorer = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const snapshot = await getVaultSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId));
    const search = args.search?.trim().toLowerCase();
    const rows = snapshot.places.filter((place) => {
      if (!search) return true;
      return `${place.name} ${place.fullName}`.toLowerCase().includes(search);
    }).map((place) => ({
      ...place,
      stats: {
        events: snapshot.events.filter((event) => event.place?.placeId === place._id).length,
        citations: snapshot.citationLinks.filter(
          (link) => link.targetType === "place" && link.targetId === String(place._id)
        ).length,
        media: snapshot.media.filter(
          (item) => item.description?.includes(place.name) || item.title.includes(place.name)
        ).length,
      },
    }));

    return args.limit ? rows.slice(0, args.limit) : rows;
  },
});

export const getPlaceWorkspace = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    placeId: v.id("places"),
  },
  handler: readLegacyPlaceWorkspace,
});
export async function readLegacyPlaceWorkspace(ctx:QueryCtx,args:{vaultOwnerId:string;placeId:Id<"places">}) {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    const place = await ctx.db.get(args.placeId);
    if (!place || place.vaultOwnerId !== owner || place.archivedAt !== undefined) return null;

    const [events, personEvents, persons, citations, media, context, log, tasks] = await Promise.all([
      ctx.db.query("events").withIndex("by_owner_place", q =>
        q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("place.placeId", place._id)
      ).collect(),
      activeOwnerRows(ctx, "personEvents", owner),
      activeOwnerRows(ctx, "persons", owner),
      ctx.db.query("citationLinks").withIndex("by_owner_target", q =>
        q.eq("vaultOwnerId", owner).eq("targetType", "place").eq("targetId", String(place._id))
      ).collect(),
      activeOwnerRows(ctx, "media", owner),
      activeOwnerRows(ctx, "historicalContext", owner),
      activeOwnerRows(ctx, "researchLog", owner),
      activeOwnerRows(ctx, "researchTasks", owner),
    ]);
    const eventIds = new Set(events.map(event => event._id));
    const linkedPersonIds = new Set(personEvents.filter(link => eventIds.has(link.eventId)).map(link => link.personId));

    const people = persons
      .filter(person => linkedPersonIds.has(person._id) ||
        person.birth?.place?.placeId === place._id || person.death?.place?.placeId === place._id)
      .map(person => ({ ...person, routeId: person.fsId || String(person._id) }));

    const activeOwned = <T extends { vaultOwnerId?: string; archivedAt?: number }>(row: T | null): row is T =>
      !!row && row.vaultOwnerId === owner && row.archivedAt === undefined;
    const citationRows = await Promise.all([...new Set(citations.map(link => link.citationId))].map(id => ctx.db.get(id)));
    const citationById = new Map(citationRows.filter(activeOwned).map(row => [row._id, row]));
    const sourceRows = await Promise.all([...new Set([...citationById.values()].map(row => row.sourceId))].map(id => ctx.db.get(id)));
    const sourceById = new Map(sourceRows.filter(activeOwned).map(row => [row._id, row]));
    const sources = citations.flatMap(link => {
      const citation = citationById.get(link.citationId);
      const source = citation && sourceById.get(citation.sourceId);
      return source ? [source] : [];
    });
    const placeName = place.name.toLowerCase();

    return {
      place,
      events,
      people,
      sources,
      citations,
      contextEntries: sortByTimestampDesc(
        context.filter((entry) => entry.placeId === args.placeId)
      ),
      media: media.filter(
        (item) => item.description?.includes(place.name) || item.title.includes(place.name)
      ).map(sanitizeMediaForClient),
      researchLog: sortByTimestampDesc(
        log.filter(
          (entry) => entry.entityType === "place" && String(entry.entityId) === String(args.placeId)
        )
      ),
      openTasks: sortByTimestampDesc(
        tasks.filter(
          (task) => task.status !== "done" && (task.description || "").toLowerCase().includes(placeName)
        )
      ),
    };
}

/**
 * Whether this owner's workspace is genuinely empty, so the two-person private
 * first start may be offered. At most one indexed `.first()` per owner table;
 * populated person graphs stop after one read. Only pass an owned snapshot
 * already loaded by this query in the same transaction (the dashboard).
 */
export async function isFirstStartEligible(
  ctx: QueryCtx,
  vaultOwnerId: string,
  ownedSnapshot?: VaultSnapshot,
): Promise<boolean> {
  const firstOwned = (table: string) =>
    ctx.db
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .query(table as any)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .withIndex("by_owner" as any, (q: any) => q.eq("vaultOwnerId", vaultOwnerId))
      .first();
  // Dashboard already loaded this owner's graph in the same query transaction.
  // Reuse it instead of fetching those 20 tables again just to test emptiness.
  if (ownedSnapshot) {
    if (Object.values(ownedSnapshot).some((rows) => rows.length > 0)) return false;
    return (await firstOwned("queueItems")) === null;
  }

  // Most existing workspaces have people. Avoid fetching even the first
  // document/story body in those families; empty graphs still check every table.
  if (await firstOwned("persons")) return false;
  const rows = await Promise.all(FIRST_START_EMPTY_TABLES.filter((table) => table !== "persons").map(firstOwned));
  return rows.every((row) => row === null);
}

/** Every owner table that, holding anything at all, means the workspace has begun. */
export const FIRST_START_EMPTY_TABLES = [
  "persons",
  "relationships",
  "events",
  "personEvents",
  "places",
  "sources",
  "citations",
  "citationLinks",
  "sourceFacts",
  "media",
  "contextItems",
  "importRuns",
  "researchTasks",
  "researchLog",
  "documents",
  "stories",
  "storyReviewEvents",
  "historicalContext",
  "researchChecks",
  "provisionalRelatives",
  "queueItems",
] as const;

export const getFirstStartEligibility = internalQuery({
  args: {
    vaultOwnerId: v.string(),
  },
  handler: async (ctx, args) => ({
    firstStartEligible: await isFirstStartEligible(ctx, normalizeVaultOwnerId(args.vaultOwnerId)),
  }),
});

export const getDashboardSummary = internalQuery({
  args: {
    vaultOwnerId: v.string(),
  },
  handler: async (ctx, args): Promise<DashboardSummary & { firstAiSetupEligible: boolean }> => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    if (await countsReady(ctx)) return withFirstAiSetup(ctx, owner, await readDashboard(ctx, owner));
    const tables = ["persons", "places", "stories", "documents", "importRuns", "researchTasks", "provisionalRelatives"] as const;
    const [people, places, stories, documents, importRuns, researchTasks, provisionalRelatives] = await Promise.all([
      activeOwnerRows(ctx, "persons", owner),
      activeOwnerRows(ctx, "places", owner),
      activeOwnerRows(ctx, "stories", owner),
      activeOwnerRows(ctx, "documents", owner),
      activeOwnerRows(ctx, "importRuns", owner),
      activeOwnerRows(ctx, "researchTasks", owner),
      activeOwnerRows(ctx, "provisionalRelatives", owner),
    ]);
    const snapshot = { people, places, stories, documents, importRuns, researchTasks, provisionalRelatives };
    let firstStartEligible = false;
    if (Object.values(snapshot).every(rows => rows.length === 0)) {
      const checked = new Set<string>(tables);
      const other = await Promise.all(FIRST_START_EMPTY_TABLES.filter(table => !checked.has(table)).map(table => {
        const query = ctx.db.query(table).withIndex("by_owner", q => q.eq("vaultOwnerId", owner));
        return table === "queueItems" ? query.first() : query.filter(q => q.eq(q.field("archivedAt"), undefined)).first();
      }));
      firstStartEligible = other.every(row => row === null);
    }
    return withFirstAiSetup(ctx, owner, dashboardFromSnapshot(snapshot, firstStartEligible));
  },
});

export const getResearchOverview = internalQuery({
  args: {
    vaultOwnerId: v.string(),
  },
  handler: async (ctx, args) => {
    const snapshot = await getVaultSnapshot(ctx, normalizeVaultOwnerId(args.vaultOwnerId));
    const personById = new Map(snapshot.people.map((person) => [String(person._id), person]));

    return {
      tasks: sortByTimestampDesc(snapshot.researchTasks).map((task) => ({
        ...task,
        person: task.personId ? personById.get(String(task.personId)) ?? null : null,
      })),
      logEntries: sortByTimestampDesc(snapshot.researchLog).map((entry) => ({
        ...entry,
        person:
          entry.entityType === "person" && entry.entityId !== undefined
            ? personById.get(String(entry.entityId)) ?? null
            : null,
      })),
    };
  },
});

export const getContextPack = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    personIdentifier: v.string(),
  },
  handler: async (ctx, args) => {
    // GEN-92: per-person loader — fetches only this person's related rows.
    const workspace = await assemblePersonWorkspaceScoped(
      ctx,
      normalizeVaultOwnerId(args.vaultOwnerId),
      args.personIdentifier
    );
    if (!workspace) return null;

    // The extracted builder owns the structured export, including the
    // reviewedContextItems projection gated by isContextPackEligibleContextItem.
    return buildContextPack(workspace, {
      isContextPackEligibleMedia,
      isContextPackEligibleContextItem,
      isPublicStoryMedia,
    });
  },
});
