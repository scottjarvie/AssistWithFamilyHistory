import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { filterByVaultOwner, findPersonByIdentifier, matchesVaultOwner, scopedReadsReady } from "../vaultCore";

export type VaultSnapshot = {
  people: Doc<"persons">[];
  relationships: Doc<"relationships">[];
  events: Doc<"events">[];
  personEvents: Doc<"personEvents">[];
  places: Doc<"places">[];
  sources: Doc<"sources">[];
  citations: Doc<"citations">[];
  citationLinks: Doc<"citationLinks">[];
  sourceFacts: Doc<"sourceFacts">[];
  media: Doc<"media">[];
  contextItems: Doc<"contextItems">[];
  importRuns: Doc<"importRuns">[];
  researchTasks: Doc<"researchTasks">[];
  researchLog: Doc<"researchLog">[];
  documents: Doc<"documents">[];
  stories: Doc<"stories">[];
  storyReviewEvents: Doc<"storyReviewEvents">[];
  historicalContext: Doc<"historicalContext">[];
  researchChecks: Doc<"researchChecks">[];
  provisionalRelatives: Doc<"provisionalRelatives">[];
};

// Exported for the GEN-92 parity test (scripts/test-person-snapshot-parity.ts),
// which deep-equals the full-snapshot assembly against the per-person loader.
export async function getVaultSnapshot(ctx: QueryCtx, vaultOwnerId: string): Promise<VaultSnapshot> {
  const owned = <T extends { vaultOwnerId?: string; archivedAt?: number }>(rows: T[]) => filterByVaultOwner(rows, vaultOwnerId).filter(row => row.archivedAt === undefined);

  // GEN-70: use by_owner indexes instead of full-table scans. All 20 tables
  // queried below have a `by_owner` index defined in convex/schema.ts. The
  // `owned()` JS filter at the return is now defense-in-depth (should be
  // redundant after the index) — kept because correctness is cheap and the
  // predicate also normalizes the `vaultOwnerId` cookie path.
  const byOwner = <T extends string>(table: T) =>
    ctx.db
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .query(table as any)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .withIndex("by_owner" as any, (q: any) => q.eq("vaultOwnerId", vaultOwnerId))
      .collect();

  const [
    people,
    relationships,
    events,
    personEvents,
    places,
    sources,
    citations,
    citationLinks,
    sourceFacts,
    media,
    contextItems,
    importRuns,
    researchTasks,
    researchLog,
    documents,
    stories,
    storyReviewEvents,
    historicalContext,
    researchChecks,
    provisionalRelatives,
  ] = await Promise.all([
    byOwner("persons"),
    byOwner("relationships"),
    byOwner("events"),
    byOwner("personEvents"),
    byOwner("places"),
    byOwner("sources"),
    byOwner("citations"),
    byOwner("citationLinks"),
    byOwner("sourceFacts"),
    byOwner("media"),
    byOwner("contextItems"),
    byOwner("importRuns"),
    byOwner("researchTasks"),
    byOwner("researchLog"),
    byOwner("documents"),
    byOwner("stories"),
    byOwner("storyReviewEvents"),
    byOwner("historicalContext"),
    byOwner("researchChecks"),
    byOwner("provisionalRelatives"),
  ]);

  return {
    people: owned(people),
    relationships: owned(relationships),
    events: owned(events),
    personEvents: owned(personEvents),
    places: owned(places),
    sources: owned(sources),
    citations: owned(citations),
    citationLinks: owned(citationLinks),
    sourceFacts: owned(sourceFacts),
    media: owned(media),
    contextItems: owned(contextItems),
    importRuns: owned(importRuns),
    researchTasks: owned(researchTasks),
    researchLog: owned(researchLog),
    documents: owned(documents),
    stories: owned(stories),
    storyReviewEvents: owned(storyReviewEvents),
    historicalContext: owned(historicalContext),
    researchChecks: owned(researchChecks),
    provisionalRelatives: owned(provisionalRelatives),
  };
}

// GEN-93: snapshot consumers used to re-filter the full snapshot arrays once
// per person, making buildPeopleRows O(people * total-rows). We pre-bucket each
// array by the personId/key it is filtered on into Maps a single time, then the
// per-person helpers do O(1) Map lookups. Output is byte-identical to the prior
// per-scan logic — these Maps preserve insertion order (matching Array.filter
// order) and the id lookup Maps replace .find() with the same first-match.
export type SnapshotIndex = {
  placeById: Map<string, Doc<"places">>;
  importRunOrder: Map<Doc<"importRuns">, number>;
  // events keyed by event _id (replaces snapshot.events.find in personEvents map)
  eventById: Map<string, Doc<"events">>;
  // personEvents grouped by personId
  personEventsByPerson: Map<string, Doc<"personEvents">[]>;
  // relationships grouped by each participating personId (person1 or person2)
  relationshipsByPerson: Map<string, Doc<"relationships">[]>;
  // media grouped by each personId in personIds[]
  mediaByPerson: Map<string, Doc<"media">[]>;
  // contextItems grouped by each personId in personIds[]
  contextItemsByPerson: Map<string, Doc<"contextItems">[]>;
  // sourceFacts grouped by personId
  sourceFactsByPerson: Map<string, Doc<"sourceFacts">[]>;
  // stories grouped by personId
  storiesByPerson: Map<string, Doc<"stories">[]>;
  // documents grouped by document.personId (which matches person.fsId || _id)
  documentsByPersonKey: Map<string, Doc<"documents">[]>;
  // importRuns grouped by run.personId
  importRunsByPersonId: Map<string, Doc<"importRuns">[]>;
  // importRuns grouped by run.personFsId
  importRunsByPersonFsId: Map<string, Doc<"importRuns">[]>;
  // researchChecks grouped by personId
  researchChecksByPerson: Map<string, Doc<"researchChecks">[]>;
  // provisionalRelatives grouped by anchorPersonId
  provisionalByAnchor: Map<string, Doc<"provisionalRelatives">[]>;
  // citationLinks grouped by targetId (covers both person and event targets)
  citationLinksByTarget: Map<string, Doc<"citationLinks">[]>;
  // original index of each citationLink in snapshot.citationLinks, so collected
  // links can be re-sorted into the single-pass filter order (byte-identical).
  citationLinkOrder: Map<Doc<"citationLinks">, number>;
  // citations keyed by _id (replaces snapshot.citations.find)
  citationById: Map<string, Doc<"citations">>;
  // sources keyed by _id (replaces snapshot.sources.find)
  sourceById: Map<string, Doc<"sources">>;
};

function pushToMap<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

// Exported for the GEN-92FU-COV parity test (the test reproduces the exact
// getContextCoverage pipeline on both the scoped and full snapshots).
export function buildSnapshotIndex(snapshot: VaultSnapshot): SnapshotIndex {
  const eventById = new Map<string, Doc<"events">>();
  for (const event of snapshot.events) eventById.set(String(event._id), event);

  const personEventsByPerson = new Map<string, Doc<"personEvents">[]>();
  for (const link of snapshot.personEvents) {
    pushToMap(personEventsByPerson, String(link.personId), link);
  }

  const relationshipsByPerson = new Map<string, Doc<"relationships">[]>();
  for (const relationship of snapshot.relationships) {
    pushToMap(relationshipsByPerson, String(relationship.person1), relationship);
    // Avoid double-adding a self-relationship to the same bucket.
    if (relationship.person2 !== relationship.person1) {
      pushToMap(relationshipsByPerson, String(relationship.person2), relationship);
    }
  }

  const mediaByPerson = new Map<string, Doc<"media">[]>();
  for (const item of snapshot.media) {
    const seen = new Set<string>();
    for (const personId of item.personIds) {
      const key = String(personId);
      if (seen.has(key)) continue;
      seen.add(key);
      pushToMap(mediaByPerson, key, item);
    }
  }

  const contextItemsByPerson = new Map<string, Doc<"contextItems">[]>();
  for (const item of snapshot.contextItems) {
    const seen = new Set<string>();
    for (const personId of item.personIds) {
      const key = String(personId);
      if (seen.has(key)) continue;
      seen.add(key);
      pushToMap(contextItemsByPerson, key, item);
    }
  }

  const sourceFactsByPerson = new Map<string, Doc<"sourceFacts">[]>();
  for (const item of snapshot.sourceFacts) {
    pushToMap(sourceFactsByPerson, String(item.personId), item);
  }

  const storiesByPerson = new Map<string, Doc<"stories">[]>();
  for (const story of snapshot.stories) {
    if (story.personId) pushToMap(storiesByPerson, String(story.personId), story);
  }

  const documentsByPersonKey = new Map<string, Doc<"documents">[]>();
  for (const document of snapshot.documents) {
    pushToMap(documentsByPersonKey, String(document.personId), document);
  }

  const importRunsByPersonId = new Map<string, Doc<"importRuns">[]>();
  const importRunsByPersonFsId = new Map<string, Doc<"importRuns">[]>();
  for (const run of snapshot.importRuns) {
    if (run.personId) pushToMap(importRunsByPersonId, String(run.personId), run);
    if (run.personFsId) pushToMap(importRunsByPersonFsId, String(run.personFsId), run);
  }

  const researchChecksByPerson = new Map<string, Doc<"researchChecks">[]>();
  for (const check of snapshot.researchChecks) {
    pushToMap(researchChecksByPerson, String(check.personId), check);
  }

  const provisionalByAnchor = new Map<string, Doc<"provisionalRelatives">[]>();
  for (const relative of snapshot.provisionalRelatives) {
    pushToMap(provisionalByAnchor, String(relative.anchorPersonId), relative);
  }

  const citationLinksByTarget = new Map<string, Doc<"citationLinks">[]>();
  const citationLinkOrder = new Map<Doc<"citationLinks">, number>();
  for (let i = 0; i < snapshot.citationLinks.length; i++) {
    const link = snapshot.citationLinks[i];
    pushToMap(citationLinksByTarget, String(link.targetId), link);
    citationLinkOrder.set(link, i);
  }

  const citationById = new Map<string, Doc<"citations">>();
  for (const citation of snapshot.citations) citationById.set(String(citation._id), citation);

  const sourceById = new Map<string, Doc<"sources">>();
  for (const source of snapshot.sources) sourceById.set(String(source._id), source);

  return {
    placeById: new Map(snapshot.places.map(place => [String(place._id), place])),
    importRunOrder: new Map(snapshot.importRuns.map((run, position) => [run, position])),
    eventById,
    personEventsByPerson,
    relationshipsByPerson,
    mediaByPerson,
    contextItemsByPerson,
    sourceFactsByPerson,
    storiesByPerson,
    documentsByPersonKey,
    importRunsByPersonId,
    importRunsByPersonFsId,
    researchChecksByPerson,
    provisionalByAnchor,
    citationLinksByTarget,
    citationLinkOrder,
    citationById,
    sourceById,
  };
}

// GEN-92: order each table the way `withIndex("by_owner").collect()` would —
// ascending `_creationTime` (the by_owner index is [vaultOwnerId, _creationTime]
// and all rows share the same owner). Several assembly steps are order-sensitive
// on equal timestamps (stable sortByTimestampDesc, citationLinkOrder, the
// per-person bucket Maps), so matching this order is what guarantees the scoped
// snapshot yields byte-identical output to the full snapshot.
function byCreationTime<T extends { _creationTime: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a._creationTime - b._creationTime);
}

// GEN-92: load ONLY the rows a single-person workspace consumes, instead of the
// whole vault (getVaultSnapshot collects all ~20 owner tables). Returns a
// VaultSnapshot whose arrays are restricted to this person's related rows but
// ordered identically to the full snapshot, so assemblePersonWorkspaceFromSnapshot
// produces the same output. Media/context memberships are gated by v5;
// historical context reads only referenced places and place-less entries.
// Per-person fan-out remains proportional to that person’s referenced graph.
export async function loadPersonScopedSnapshot(
  ctx: QueryCtx,
  vaultOwnerId: string,
  personIdentifier: string,
  publicOnly = false,
  forceMemberships = false
): Promise<VaultSnapshot | null> {
  const owned = <T extends { vaultOwnerId?: string; archivedAt?: number }>(rows: T[]) =>
    filterByVaultOwner(rows, vaultOwnerId).filter(row => row.archivedAt === undefined);

  const person = await findPersonByIdentifier(ctx, vaultOwnerId, personIdentifier);
  if (!person) return null;

  const personId = person._id;
  const personIdStr = String(personId);
  const personKey = person.fsId || personIdStr; // documents.personId convention

  // Relationships where this person is person1 or person2 (by_person* indexes).
  const [relAsPerson1, relAsPerson2] = await Promise.all([
    ctx.db
      .query("relationships")
      .withIndex("by_person1", (q) => q.eq("person1", personId))
      .collect(),
    ctx.db
      .query("relationships")
      .withIndex("by_person2", (q) => q.eq("person2", personId))
      .collect(),
  ]);
  const relationshipSet = new Map<string, Doc<"relationships">>();
  for (const rel of [...relAsPerson1, ...relAsPerson2]) {
    if (matchesVaultOwner(rel.vaultOwnerId, vaultOwnerId)) relationshipSet.set(String(rel._id), rel);
  }
  const relationships = owned(Array.from(relationshipSet.values()));

  // personEvents for this person, then the referenced events by id.
  const personEvents = owned(
    await ctx.db
      .query("personEvents")
      .withIndex("by_person", (q) => q.eq("personId", personId))
      .collect()
  );
  const eventIds = Array.from(new Set(personEvents.map((link) => String(link.eventId))));
  const events = owned(
    (
      await Promise.all(
        eventIds.map((id) => {
          const eid = ctx.db.normalizeId("events", id);
          return eid ? ctx.db.get(eid) : Promise.resolve(null);
        })
      )
    ).filter(Boolean) as Doc<"events">[]
  );

  // citationLinks: this person (by_target person) + each related event (by_target event).
  const eventLinkResults = await Promise.all(
    events.map((event) =>
      ctx.db
        .query("citationLinks")
        .withIndex("by_target", (q) =>
          q.eq("targetType", "event").eq("targetId", String(event._id))
        )
        .collect()
    )
  );
  const personLinks = await ctx.db
    .query("citationLinks")
    .withIndex("by_target", (q) =>
      q.eq("targetType", "person").eq("targetId", personIdStr)
    )
    .collect();
  const linkSet = new Set<Doc<"citationLinks">>();
  for (const link of [personLinks, ...eventLinkResults].flat()) {
    if (matchesVaultOwner(link.vaultOwnerId, vaultOwnerId)) linkSet.add(link);
  }
  const citationLinks = owned(Array.from(linkSet));

  // citations referenced by those links, then their sources.
  const citationIds = Array.from(new Set(citationLinks.map((link) => String(link.citationId))));
  const citations = owned(
    (
      await Promise.all(
        citationIds.map((id) => {
          const cid = ctx.db.normalizeId("citations", id);
          return cid ? ctx.db.get(cid) : Promise.resolve(null);
        })
      )
    ).filter(Boolean) as Doc<"citations">[]
  );
  const sourceIds = Array.from(new Set(citations.map((citation) => String(citation.sourceId))));
  const sources = owned(
    (
      await Promise.all(
        sourceIds.map((id) => {
          const sid = ctx.db.normalizeId("sources", id);
          return sid ? ctx.db.get(sid) : Promise.resolve(null);
        })
      )
    ).filter(Boolean) as Doc<"sources">[]
  );

  // places resolved by id from the person's birth/death + the related events
  // (getPersonPlaces only ever looks these up).
  const placeIds = new Set<string>();
  if (person.birth?.place?.placeId) placeIds.add(String(person.birth.place.placeId));
  if (person.death?.place?.placeId) placeIds.add(String(person.death.place.placeId));
  for (const event of events) {
    if (event.place?.placeId) placeIds.add(String(event.place.placeId));
  }
  const places = owned(
    (
      await Promise.all(
        Array.from(placeIds).map((id) => {
          const pid = ctx.db.normalizeId("places", id);
          return pid ? ctx.db.get(pid) : Promise.resolve(null);
        })
      )
    ).filter(Boolean) as Doc<"places">[]
  );

  // Per-person index-narrowed tables.
  const [
    sourceFacts,
    stories,
    documents,
    importRunsByPerson,
    importRunsByFsId,
    researchTasks,
    researchLogByPerson,
    researchChecks,
    provisionalRelatives,
  ] = await Promise.all([
    publicOnly ? [] : ctx.db
      .query("sourceFacts")
      .withIndex("by_person", (q) => q.eq("personId", personId))
      .collect(),
    publicOnly ? [] : ctx.db
      .query("stories")
      .withIndex("by_person", (q) => q.eq("personId", personId))
      .collect(),
    publicOnly ? [] : ctx.db
      .query("documents")
      .withIndex("by_owner_personId", (q) => q.eq("vaultOwnerId", vaultOwnerId).eq("personId", personKey))
      .collect(),
    publicOnly ? [] : ctx.db
      .query("importRuns")
      .withIndex("by_person", (q) => q.eq("personId", personId))
      .collect(),
    !publicOnly && person.fsId
      ? ctx.db
          .query("importRuns")
          .withIndex("by_owner_person_fsId", (q) => q.eq("vaultOwnerId", vaultOwnerId).eq("personFsId", person.fsId as string))
          .collect()
      : Promise.resolve([] as Doc<"importRuns">[]),
    publicOnly ? [] : ctx.db
      .query("researchTasks")
      .withIndex("by_person", (q) => q.eq("personId", personId))
      .collect(),
    publicOnly ? [] : ctx.db
      .query("researchLog")
      .withIndex("by_owner_entity_order", (q) => q.eq("vaultOwnerId", vaultOwnerId).eq("archivedAt", undefined).eq("entityType", "person").eq("entityId", personId))
      .collect(),
    publicOnly ? [] : ctx.db
      .query("researchChecks")
      .withIndex("by_person", (q) => q.eq("personId", personId))
      .collect(),
    publicOnly ? [] : ctx.db
      .query("provisionalRelatives")
      .withIndex("by_anchor", (q) => q.eq("anchorPersonId", personId))
      .collect(),
  ]);

  const importRunSet = new Map<string, Doc<"importRuns">>();
  for (const run of [...importRunsByPerson, ...importRunsByFsId]) {
    if (matchesVaultOwner(run.vaultOwnerId, vaultOwnerId)) importRunSet.set(String(run._id), run);
  }
  const importRuns = owned(Array.from(importRunSet.values()));

  // Ordinary indexes cannot index array elements. The v5 backfill visits
  // media/contextItems and central source writers maintain reverse memberships.
  const ready = forceMemberships || await scopedReadsReady(ctx);
  const [allMedia, allContextItems, historicalByPlace] = await Promise.all([
    ready
      ? ctx.db.query("mediaPeople").withIndex("by_person", q => q.eq("personId", personId)).collect()
          .then(links => Promise.all(links.map(link => ctx.db.get(link.mediaId))))
      : ctx.db.query("media").withIndex("by_owner", q => q.eq("vaultOwnerId", vaultOwnerId)).collect(),
    publicOnly ? [] as (Doc<"contextItems"> | null)[] : ready
      ? ctx.db.query("contextItemPeople").withIndex("by_person", q => q.eq("personId", personId)).collect()
          .then(links => Promise.all(links.map(link => ctx.db.get(link.contextItemId))))
      : ctx.db.query("contextItems").withIndex("by_owner", q => q.eq("vaultOwnerId", vaultOwnerId)).collect(),
    // Place-less entries apply to every person, with the existing year/privacy
    // gates still applied by buildContextCoverage. No metadata backfill needed.
    Promise.all([undefined, ...places.map(p => p._id)].map(placeId =>
      ctx.db.query("historicalContext").withIndex("by_owner_place_order", q =>
        q.eq("vaultOwnerId", vaultOwnerId).eq("archivedAt", undefined).eq("placeId", placeId)).collect())),
  ]);
  const media = owned(allMedia.filter((row): row is Doc<"media"> => row !== null))
    .filter(item => item.personIds.includes(personId));
  const contextItems = owned(allContextItems.filter((row): row is Doc<"contextItems"> => row !== null))
    .filter(item => item.personIds.includes(personId));
  const historicalContext = owned(historicalByPlace.flat());

  // Related people: the relationship counterparts (relatedPeople + relationship
  // mapping look these up via snapshot.people.find). Include the target person.
  const relatedPersonIds = new Set<string>();
  for (const rel of relationships) {
    const otherId = rel.person1 === personId ? rel.person2 : rel.person1;
    relatedPersonIds.add(String(otherId));
  }
  relatedPersonIds.delete(personIdStr);
  const relatedPeopleDocs = (
    await Promise.all(
      Array.from(relatedPersonIds).map((id) => {
        const pid = ctx.db.normalizeId("persons", id);
        return pid ? ctx.db.get(pid) : Promise.resolve(null);
      })
    )
  ).filter(
    (doc): doc is Doc<"persons"> => doc !== null && doc.archivedAt === undefined && matchesVaultOwner(doc.vaultOwnerId, vaultOwnerId)
  );
  const people = byCreationTime([person, ...relatedPeopleDocs]);

  return {
    people,
    relationships: byCreationTime(relationships),
    events: byCreationTime(events),
    personEvents: byCreationTime(personEvents),
    places: byCreationTime(places),
    sources: byCreationTime(sources),
    citations: byCreationTime(citations),
    citationLinks: byCreationTime(citationLinks),
    sourceFacts: byCreationTime(owned(sourceFacts)),
    media: byCreationTime(media),
    contextItems: byCreationTime(contextItems),
    importRuns: byCreationTime(importRuns),
    researchTasks: byCreationTime(owned(researchTasks)),
    researchLog: byCreationTime(owned(researchLogByPerson)),
    documents: byCreationTime(owned(documents)),
    stories: byCreationTime(owned(stories)),
    // storyReviewEvents is unused by the person workspace assembly (only the
    // story bundle reads it). Keep empty to preserve the snapshot shape.
    storyReviewEvents: [],
    historicalContext: byCreationTime(historicalContext),
    researchChecks: byCreationTime(owned(researchChecks)),
    provisionalRelatives: byCreationTime(owned(provisionalRelatives)),
  };
}

// GEN-92FU-COV: story-scoped loader for getStoryReview/buildStoryBundle.
// buildStoryBundle reads ONLY: (1) the story itself, (2) its person and that
// person's full operations pipeline (events, places, sources, media,
// historicalContext coverage, etc.), (3) relatedStories — OTHER stories of the
// SAME person, and (4) this story's storyReviewEvents (by_story). Everything in
// (2)+(3) is exactly what loadPersonScopedSnapshot already gathers for the
// person (it collects all of the person's stories via by_person, so
// relatedStories is covered). The only thing the person-scoped snapshot omits
// is storyReviewEvents (it sets []), so we overlay just this story's review
// events via the by_story index. A story with no personId has no person scope:
// we still need the bare story row present so snapshot.stories.find resolves it
// (buildStoryBundle then treats person as null and emits empty operations).
export async function loadStoryScopedSnapshot(
  ctx: QueryCtx,
  vaultOwnerId: string,
  storyId: Id<"stories">,
  purpose: "review" | "index" | "public" = "review"
): Promise<VaultSnapshot | null> {
  const story = await ctx.db.get(storyId);
  if (!story || story.archivedAt !== undefined || !matchesVaultOwner(story.vaultOwnerId, vaultOwnerId)) return null;

  // storyReviewEvents for THIS story, owner-filtered (GEN-70 defense-in-depth),
  // ordered ascending _creationTime to match the full snapshot's by_owner order
  // before the bundle re-sorts with sortByTimestampDesc.
  const reviewEvents = byCreationTime(
    filterByVaultOwner(
      purpose === "review" ? await ctx.db
        .query("storyReviewEvents")
        .withIndex("by_story", (q) => q.eq("storyId", storyId))
        .collect() : [],
      vaultOwnerId
    )
  );

  // Person-scoped snapshot supplies the person, operations, and relatedStories.
  // A person-less story gets a minimal snapshot carrying just the story row.
  let base: VaultSnapshot;
  if (story.personId) {
    const personScoped = await loadPersonScopedSnapshot(
      ctx,
      vaultOwnerId,
      String(story.personId),
      purpose === "public"
    );
    // If the person can't be resolved (orphaned personId), fall back to the
    // minimal snapshot so the story is still reviewable.
    base = personScoped ?? makeEmptyVaultSnapshot();
  } else {
    base = makeEmptyVaultSnapshot();
  }

  // Ensure the story itself is present (it always is for a person-linked story
  // — by_person collects it — but be defensive for orphaned/person-less rows).
  const stories = base.stories.some((entry) => entry._id === story._id)
    ? base.stories
    : byCreationTime([...base.stories, story]);

  return {
    ...base,
    stories,
    storyReviewEvents: reviewEvents,
  };
}

function makeEmptyVaultSnapshot(): VaultSnapshot {
  return {
    people: [],
    relationships: [],
    events: [],
    personEvents: [],
    places: [],
    sources: [],
    citations: [],
    citationLinks: [],
    sourceFacts: [],
    media: [],
    contextItems: [],
    importRuns: [],
    researchTasks: [],
    researchLog: [],
    documents: [],
    stories: [],
    storyReviewEvents: [],
    historicalContext: [],
    researchChecks: [],
    provisionalRelatives: [],
  };
}
