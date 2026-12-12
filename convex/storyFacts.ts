/* eslint-disable @typescript-eslint/no-explicit-any */
import { getDocumentSize, v, type Infer } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { internal } from "./_generated/api";
import { internalQuery, type ActionCtx, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { buildSnapshotIndex, buildStoryIndexRow, type VaultSnapshot } from "./vault";
import { matchesVaultOwner, scopedReadsReady, sourceNotesForChecks } from "./vaultCore";

/**
 * The records behind a story's workflow, sources, places and warnings, for
 * people whose saved scores cannot answer yet. One person can have hundreds of
 * long drafts, so nothing here is read in one go: each step is one record or
 * one short index range, a query runs steps until its byte budget is spent, and
 * the caller carries on with the steps that are left. Only the fields the
 * original calculation uses leave the query, never a draft or a document's text.
 */
const step = v.object({ read: v.string(), key: v.string(), after: v.optional(v.number()), order: v.optional(v.number()), later: v.optional(v.boolean()) });
type Step = Infer<typeof step>;
type Table = { [K in keyof VaultSnapshot]: VaultSnapshot[K][number] };
type Row = { table: keyof VaultSnapshot; row: any };

/** Convex refuses a transaction past 16 MiB. At most eight more records, each under 1 MiB, follow a check. */
export const STORY_FACTS = { bytes: 6_000_000, rows: 8, steps: 800 };

const FIELDS: { [K in keyof VaultSnapshot]?: (keyof Table[K])[] } = {
  people: ["fsId", "name", "sex", "living", "livingStatusUnknown", "birth", "death"],
  relationships: ["person1", "person2", "type"], personEvents: ["personId", "eventId"], events: ["type", "place"],
  citationLinks: ["citationId", "targetType", "targetId", "field"], citations: ["sourceId"], sources: ["title", "type"],
  places: ["name", "fullName", "type"], media: ["personIds", "reviewStatus", "privacyLevel", "rightsStatus"],
  documents: ["personId", "type"], stories: ["personId", "type", "status"], importRuns: ["personId", "personFsId", "importedAt"],
  provisionalRelatives: ["anchorPersonId", "mergeState"],
  historicalContext: ["placeId", "timePeriod", "topic", "privacyLevel", "reviewStatus", "aiUseAllowed", "createdAt", "updatedAt"],
  researchChecks: ["personId", "checkKey", "status", "applicability", "lastReviewedAt", "completionSource", "summary", "notes", "updatedAt"],
};
function compact(table: keyof VaultSnapshot, row: any) {
  const kept = Object.fromEntries(["_id", "_creationTime", ...FIELDS[table]!].flatMap(field => row[field] === undefined ? [] : [[field, row[field]]]));
  if (table === "sources") kept.notes = sourceNotesForChecks(row.notes);
  if (table === "importRuns") kept.warnings = row.warnings.length ? ["warning"] : []; // Only whether there were any.
  return kept;
}
/** One person, event, citation, source, place or media record, and what it leads to. */
const RECORDS: Record<string, { source: string; table: keyof VaultSnapshot; next?: (row: any, media: "media" | "ownerMedia") => Step[] }> = {
  person: { source: "persons", table: "people", next: (row: Doc<"persons">, media) => {
    const id = String(row._id), key = (read: string, value: string) => ({ read, key: value });
    return [
      ...["relationships1", "relationships2", "personEvents", "researchChecks", "provisionalRelatives", "stories", "importRuns"].map(read => key(read, id)),
      key("links", `person:${id}`), key("documents", row.fsId || id), key("context", ""),
      key(media, media === "media" ? id : ""),
      ...(row.fsId ? [key("importRunsByFsId", row.fsId)] : []),
      ...[row.birth?.place?.placeId, row.death?.place?.placeId].flatMap(place => place ? [key("place", String(place))] : []),
    ];
  } },
  event: { source: "events", table: "events", next: (row: Doc<"events">) => [{ read: "links", key: `event:${row._id}` }, ...(row.place?.placeId ? [{ read: "place", key: String(row.place.placeId) }] : [])] },
  citation: { source: "citations", table: "citations", next: (row: Doc<"citations">) => [{ read: "source", key: String(row.sourceId) }] },
  source: { source: "sources", table: "sources" },
  place: { source: "places", table: "places", next: (row: Doc<"places">) => [{ read: "context", key: String(row._id) }] },
  mediaItem: { source: "media", table: "media" },
};
/** One short index range per step, continued by creation time. */
const RANGES: Record<string, { source: string; table?: keyof VaultSnapshot; index: string; match: (q: any, key: string, owner: string) => any; next?: (row: any) => Step[] }> = {
  relationships1: { source: "relationships", table: "relationships", index: "by_person1", match: (q, key) => q.eq("person1", key) },
  relationships2: { source: "relationships", table: "relationships", index: "by_person2", match: (q, key) => q.eq("person2", key) },
  personEvents: { source: "personEvents", table: "personEvents", index: "by_person", match: (q, key) => q.eq("personId", key), next: row => [{ read: "event", key: String(row.eventId) }] },
  links: { source: "citationLinks", table: "citationLinks", index: "by_target", match: (q, key) => q.eq("targetType", key.slice(0, key.indexOf(":"))).eq("targetId", key.slice(key.indexOf(":") + 1)), next: row => [{ read: "citation", key: String(row.citationId) }] },
  documents: { source: "documents", table: "documents", index: "by_owner_personId", match: (q, key, owner) => q.eq("vaultOwnerId", owner).eq("personId", key) },
  importRuns: { source: "importRuns", table: "importRuns", index: "by_person", match: (q, key) => q.eq("personId", key) },
  importRunsByFsId: { source: "importRuns", table: "importRuns", index: "by_owner_person_fsId", match: (q, key, owner) => q.eq("vaultOwnerId", owner).eq("personFsId", key) },
  researchChecks: { source: "researchChecks", table: "researchChecks", index: "by_person", match: (q, key) => q.eq("personId", key) },
  provisionalRelatives: { source: "provisionalRelatives", table: "provisionalRelatives", index: "by_anchor", match: (q, key) => q.eq("anchorPersonId", key) },
  stories: { source: "stories", table: "stories", index: "by_person", match: (q, key) => q.eq("personId", key) },
  media: { source: "mediaPeople", index: "by_person", match: (q, key) => q.eq("personId", key), next: row => [{ read: "mediaItem", key: String(row.mediaId) }] },
  // Until each photo's people are indexed, every photo in the vault has to be checked.
  ownerMedia: { source: "media", table: "media", index: "by_owner", match: (q, _key, owner) => q.eq("vaultOwnerId", owner) },
};

export const read = internalQuery({
  args: { vaultOwnerId: v.string(), steps: v.array(step) },
  handler: async (ctx, { vaultOwnerId, steps }): Promise<{ rows: Row[]; found: Step[]; rest: Step[] }> => {
    const media = await scopedReadsReady(ctx) ? "media" : "ownerMedia", rows: Row[] = [], found: Step[] = [];
    let bytes = 0, done = 0;
    const visible = (row: any) => row.archivedAt === undefined && matchesVaultOwner(row.vaultOwnerId, vaultOwnerId);
    const load = async (db: any, { read, key, after, order, later }: Step) => {
      const record = RECORDS[read];
      if (record) {
        const id = db.normalizeId(record.source, key), row = id && await db.get(id);
        if (!row) return;
        bytes += getDocumentSize(row);
        if (!visible(row)) return;
        rows.push({ table: record.table, row: compact(record.table, row) });
        found.push(...record.next?.(row, media) ?? []);
        return;
      }
      if (read === "context") return loadContext(db, { read, key, after, order, later });
      const range = RANGES[read];
      if (!range) throw new Error("Unknown story fact read");
      const page: any[] = await db.query(range.source).withIndex(range.index, (q: any) => {
        const matched = range.match(q, key, vaultOwnerId);
        return after === undefined ? matched : matched.gt("_creationTime", after);
      }).take(STORY_FACTS.rows);
      for (const row of page) {
        bytes += getDocumentSize(row);
        // A photo membership has no owner of its own. The photo it names is checked when it is read.
        if (range.table && !visible(row)) continue;
        if (range.table) rows.push({ table: range.table, row: compact(range.table, row) });
        found.push(...range.next?.(row) ?? []);
      }
      if (page.length === STORY_FACTS.rows) found.push({ read, key, after: page.at(-1)._creationTime });
    };
    /** This index orders by an optional date, so equal dates continue by creation time and then later dates follow. */
    const loadContext = async (db: any, { read, key, after, order, later }: Step) => {
      const placeId = key ? db.normalizeId("places", key) : undefined;
      const page: any[] = await db.query("historicalContext").withIndex("by_owner_place_order", (q: any) => {
        const place = q.eq("vaultOwnerId", vaultOwnerId).eq("archivedAt", undefined).eq("placeId", placeId);
        return later ? place.gt("browseOrderTime", order) : after === undefined ? place : place.eq("browseOrderTime", order).gt("_creationTime", after);
      }).take(STORY_FACTS.rows);
      for (const row of page) {
        bytes += getDocumentSize(row);
        if (visible(row)) rows.push({ table: "historicalContext", row: compact("historicalContext", row) });
      }
      const last = page.at(-1), at = (value?: number) => value === undefined ? {} : { order: value };
      if (page.length === STORY_FACTS.rows) found.push({ read, key, after: last._creationTime, ...at(last.browseOrderTime) });
      else if (after !== undefined && !later) found.push({ read, key, later: true, ...at(order) });
    };
    while (done < Math.min(steps.length, STORY_FACTS.steps) && bytes < STORY_FACTS.bytes) {
      // Single records are read together; a range is already up to eight of them.
      let next = done + 1;
      if (RECORDS[steps[done].read]) while (next < steps.length && next - done < 8 && RECORDS[steps[next].read]) next++;
      await Promise.all(steps.slice(done, next).map(item => load(ctx.db, item)));
      done = next;
    }
    return { rows, found, rest: steps.slice(done) };
  },
});

const stepKey = ({ read, key, after, order, later }: Step) => JSON.stringify([read, key, after, order, later]);
const STEPS_PER_READ = 400, READS_AT_ONCE = 6;
/** Every record the Stories list needs about these people. The result answers for any story of theirs. */
export async function loadStoryPeople(ctx: Pick<ActionCtx, "runQuery">, vaultOwnerId: string, personIds: string[]) {
  const pools = new Map<string, Map<string, any>>(), seen = new Set<string>();
  let pending: Step[] = [];
  const add = (steps: Step[]) => { for (const item of steps) if (!seen.has(stepKey(item))) { seen.add(stepKey(item)); pending.push(item); } };
  add(personIds.map(key => ({ read: "person", key })));
  while (pending.length) {
    const now = pending.slice(0, STEPS_PER_READ * READS_AT_ONCE), rest = pending.slice(now.length), chunks: Step[][] = [];
    for (let i = 0; i < now.length; i += STEPS_PER_READ) chunks.push(now.slice(i, i + STEPS_PER_READ));
    const results: FunctionReturnType<typeof internal.storyFacts.read>[] = await Promise.all(chunks.map(steps => ctx.runQuery(internal.storyFacts.read, { vaultOwnerId, steps })));
    pending = [...results.flatMap(result => result.rest), ...rest];
    for (const { rows, found } of results) {
      for (const { table, row } of rows) {
        if (!pools.has(table)) pools.set(table, new Map());
        pools.get(table)!.set(row._id, row);
      }
      add(found);
    }
  }
  // The calculation expects the vault's creation order, whichever step found a record first.
  const snapshot = Object.fromEntries((["people", "relationships", "events", "personEvents", "places", "sources", "citations", "citationLinks", "sourceFacts", "media", "contextItems", "importRuns", "researchTasks", "researchLog", "documents", "stories", "storyReviewEvents", "historicalContext", "researchChecks", "provisionalRelatives"] as const)
    .map(table => [table, [...pools.get(table)?.values() ?? []].sort((a, b) => a._creationTime - b._creationTime)])) as unknown as VaultSnapshot;
  const index = buildSnapshotIndex(snapshot);
  return (story: Doc<"stories">) => buildStoryIndexRow(snapshot, story, index);
}
