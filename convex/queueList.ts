import { getDocumentSize, v } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { internal } from "./_generated/api";
import { internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { queueIdentity, suggestionWithinPeople } from "../lib/queue/identity";
import { QUEUE_LIMITS, QUEUE_STATES, queueExpiryDeadline, queueExpiryTransition } from "../lib/queue/contract";
import { queueConditionLabel } from "../lib/queue/presentation";
import { startOfQueueWeekUTC } from "../lib/queue/viewFilters";
import { countFacets, listCursor, LIST_SCAN, matchesFacets, openList, orderRows, scanList, staleListCursor, type FacetCounts, type ListRow, type ListSummary } from "../lib/collections/serverList";
import { sortKey } from "../lib/collections/nameOrder";
import { readListPage } from "./listOrders";
import { listReady } from "./listCounters";
import { matchesVaultOwner } from "./vaultCore";

type QueueItem = Doc<"queueItems">;
export const queueStateValidator = v.union(v.literal("needs_you"), v.literal("working"), v.literal("waiting_for_your_ai"), v.literal("done"));
export const queuePriorityValidator = v.union(v.literal("high"), v.literal("normal"), v.literal("low"));
const queueSort = v.union(v.literal("title"), v.literal("state"), v.literal("condition"), v.literal("priority"), v.literal("actor"), v.literal("updated"));
/** Every filter a Queue list accepts. The server applies each one to the whole Queue. */
export const queueFilterArgs = {
  state: v.optional(queueStateValidator),
  priority: v.optional(queuePriorityValidator),
  suggestions: v.optional(v.boolean()),
  archived: v.optional(v.boolean()),
  suggestionCredentialId: v.optional(v.string()),
  suggestionPersonIds: v.optional(v.array(v.string())),
  actionable: v.optional(v.boolean()),
  readyOnly: v.optional(v.boolean()),
  q: v.optional(v.string()),
  condition: v.optional(v.string()),
  actor: v.optional(v.string()),
  doneThisWeek: v.optional(v.boolean()),
};
export const queueOrderArgs = { sort: v.optional(queueSort), descending: v.optional(v.boolean()) };
export type QueueFilterValues = {
  state?: typeof queueStateValidator.type; priority?: typeof queuePriorityValidator.type;
  suggestions?: boolean; archived?: boolean; suggestionCredentialId?: string; suggestionPersonIds?: string[];
  actionable?: boolean; readyOnly?: boolean; q?: string; condition?: string; actor?: string; doneThisWeek?: boolean;
};
type QueueOrder = { sort?: typeof queueSort.type; descending?: boolean };
/** `now` decides expiry. `readyAt` decides cooldowns, and stays fixed while one list is paged. */
type QueueClock = { now: number; readyAt: number };
const clockArgs = { now: v.number(), readyAt: v.number() };

// ---------------------------------------------------------------------------
// Buckets: the fields a person filters by, joined into one key. An item stores
// its key, and the owner's counter holds how many items carry each key, so any
// combination of filters has an exact total without reading the items.
// ---------------------------------------------------------------------------
const BUCKET_FIELDS = ["archived", "suggestion", "state", "input", "priority", "condition", "actor"] as const;
type Bucket = Record<typeof BUCKET_FIELDS[number], string>;
export function queueBucket(item: QueueItem) {
  const current = queueIdentity(item);
  const value: Bucket = {
    archived: item.archivedAt === undefined ? "0" : "1", suggestion: item.suggestionStatus ?? "none", state: current.state,
    input: current.needsInput ? "1" : "0", priority: item.priority, condition: item.condition, actor: item.activeActorKind ?? "none",
  };
  return BUCKET_FIELDS.map(field => value[field]).join("|");
}
const parseBucket = (key: string) => {
  const parts = key.split("|");
  return Object.fromEntries(BUCKET_FIELDS.map((field, i) => [field, parts[i]])) as Bucket;
};
/** The counter's next buckets after one item changes. `before` and `after` are stored keys. */
export function moveQueueBucket(buckets: Record<string, number> | undefined, before: string | undefined, after: string | undefined) {
  const next = { ...buckets };
  if (before === after) return next;
  if (before !== undefined) next[before] = (next[before] ?? 0) - 1;
  if (after !== undefined) next[after] = (next[after] ?? 0) + 1;
  if (Object.values(next).some(n => n < 0)) throw new Error("Invalid Queue list counter; source transaction rolled back");
  for (const [key, n] of Object.entries(next)) if (!n) delete next[key];
  return next;
}
/** Guest adoption re-tags a counter beside the destination's own. Two counters would fail every Queue read. */
export async function mergeQueueCounters(ctx: Pick<MutationCtx, "db">, owner: string, movedCounters: number) {
  const [first, ...rest] = await ctx.db.query("queueCounters").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).take(16);
  if (!first) return;
  // Items that arrived without their own counter are in nobody's totals.
  if (!movedCounters) { await ctx.db.patch(first._id, { ready: false, bucketsReady: false }); return; }
  const merged = { ...first };
  for (const row of rest) {
    for (const key of ["openSuggestions", "needsInput", "totalRecords", "waiting", "working", "answered"] as const) merged[key] += row[key];
    merged.ready &&= row.ready;
    merged.bucketsReady = !!merged.bucketsReady && !!row.bucketsReady;
    merged.buckets = { ...merged.buckets };
    for (const [key, n] of Object.entries(row.buckets ?? {})) merged.buckets[key] = (merged.buckets[key] ?? 0) + n;
    await ctx.db.delete(row._id);
  }
  if (rest.length) await ctx.db.replace(first._id, merged);
}

// ---------------------------------------------------------------------------
// Expiry: a handoff lapses at a moment, but the write that records it lands a
// little later. Lists read every item as it stands right now, so a lapsed
// handoff is filtered, counted, ordered and shown as expired straight away.
// ---------------------------------------------------------------------------
/** Keep an item's deadline row current, so one small index range shows every handoff that lapsed unrecorded. */
export async function syncQueueDeadline(ctx: Pick<MutationCtx, "db">, queueItemId: Id<"queueItems">, item: QueueItem | null) {
  const at = item ? queueExpiryDeadline(queueIdentity(item)) : undefined;
  const old = await ctx.db.query("queueDeadlines").withIndex("by_item", q => q.eq("queueItemId", queueItemId)).unique();
  if (!item || at === undefined) { if (old) await ctx.db.delete(old._id); return; }
  const value = { queueItemId, vaultOwnerId: item.vaultOwnerId, at };
  if (!old) await ctx.db.insert("queueDeadlines", value);
  else if (old.at !== at || old.vaultOwnerId !== item.vaultOwnerId) await ctx.db.replace(old._id, value);
}
export function queueItemNow<T extends QueueItem>(item: T, now: number): { item: T; expired: boolean } {
  const transition = queueExpiryTransition(queueIdentity(item), now);
  if (!transition) return { item, expired: false };
  return { expired: true, item: {
    ...item, state: transition.state, condition: transition.condition, requiredAction: transition.requiredAction,
    needsInput: { question: transition.requiredAction, raisedAt: now, actorId: "queue-expiry" },
    activeActorKind: undefined, activeActorId: undefined, activeCredentialId: undefined, leaseExpiresAt: undefined, nextStep: undefined,
  } };
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------
/** Which part of the Queue is listed at all: open work, suggestions, the archive, or flagged items. */
function inScope(bucket: Bucket, filters: QueueFilterValues) {
  const flagged = filters.state === "needs_you";
  if ((bucket.archived === "1") !== (flagged ? false : !!filters.archived)) return false;
  if (filters.actionable && bucket.input === "1") return false;
  if (flagged) return bucket.input === "1";
  if (filters.suggestions) return bucket.suggestion === "open" || (!!filters.archived && ["dismissed", "withdrawn"].includes(bucket.suggestion));
  return !!filters.archived || bucket.suggestion !== "open";
}
const choices = (filters: QueueFilterValues) => ({
  state: filters.state === "needs_you" ? undefined : filters.state, priority: filters.priority, condition: filters.condition,
  actor: filters.actor, week: filters.doneThisWeek ? "1" : undefined,
});
const bucketFacets = (bucket: Bucket, thisWeek = false): NonNullable<ListRow["facets"]> => ({
  state: [bucket.state], priority: [bucket.priority], condition: [bucket.condition],
  actor: [bucket.actor, ...(bucket.actor === "chosen_ai" || bucket.actor === "first_party_ai" ? ["ai"] : [])],
  week: thisWeek ? ["1"] : [],
});
type CountedRow = { bucket: Bucket; facets: NonNullable<ListRow["facets"]>; count?: number };
/** State options always count open work in the chosen view, even while the flagged list is showing. */
function queueFacets(rows: CountedRow[], filters: QueueFilterValues): FacetCounts {
  const selected = choices(filters);
  return {
    ...countFacets(rows.filter(row => inScope(row.bucket, filters)), ["priority", "condition", "actor"], selected),
    ...countFacets(rows.filter(row => inScope(row.bucket, { ...filters, state: undefined })), ["state"], { ...selected, state: undefined, week: undefined }),
  };
}
/** Filters a bucket key cannot answer. These need the item itself. */
const needsItems = (filters: QueueFilterValues) => !!filters.q?.trim() || !!filters.doneThisWeek || !!filters.readyOnly ||
  filters.suggestionCredentialId !== undefined || filters.suggestionPersonIds !== undefined;
function itemMatches(item: QueueItem, filters: QueueFilterValues, readyAt: number) {
  if (filters.suggestionCredentialId !== undefined && item.raisedByCredentialId !== filters.suggestionCredentialId) return false;
  if (!suggestionWithinPeople(item, filters.suggestionPersonIds)) return false;
  if (filters.readyOnly && item.condition === "retry_scheduled" && item.nextRetryAt !== undefined && item.nextRetryAt > readyAt) return false;
  const needle = filters.q?.trim().toLowerCase();
  return !needle || `${item.summary} ${item.directive} ${item.requestedOutcome || ""}`.toLowerCase().includes(needle);
}
function finishedThisWeek(item: QueueItem, now: number) {
  const closedAt = item.completedAt ?? item.canceledAt, week = startOfQueueWeekUTC(now);
  return queueIdentity(item).state === "done" && typeof closedAt === "number" && closedAt >= week && closedAt < week + 7 * 86_400_000;
}
/** Every listed item is checked again here, against the live record, before it leaves the server. */
function stillListed(item: QueueItem | null, owner: string, filters: QueueFilterValues, { now, readyAt }: QueueClock): item is QueueItem {
  if (!item || !matchesVaultOwner(item.vaultOwnerId, owner) || !itemMatches(item, filters, readyAt)) return false;
  const bucket = parseBucket(queueBucket(item));
  return inScope(bucket, filters) && matchesFacets(bucketFacets(bucket, finishedThisWeek(item, now)), choices(filters));
}
function queueSortValue(item: QueueItem, key: NonNullable<QueueOrder["sort"]>): string | number {
  switch (key) {
    case "title": return sortKey(item.summary);
    case "state": return (QUEUE_STATES as readonly string[]).indexOf(queueIdentity(item).state);
    case "condition": return sortKey(queueConditionLabel(item.condition));
    case "priority": return ["high", "normal", "low"].indexOf(item.priority);
    case "actor": return item.activeActorKind ?? "";
    case "updated": return item.updatedAt;
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------
export const queueContextTables = { person: "persons", relationship: "relationships", place: "places", event: "events", source: "sources", citation: "citations", media: "media", context_item: "contextItems", research_task: "researchTasks", research_check: "researchChecks", story: "stories", import_run: "importRuns", provisional_relative: "provisionalRelatives" } as const;
export async function queueForPerson(ctx: Pick<QueryCtx, "db">, item: QueueItem, includeTitle = true, spend?: (row: Record<string, unknown>) => void) {
  const projected = queueIdentity(item);
  if (!item.fromRecord) return projected;
  const table = queueContextTables[item.fromRecord.kind as keyof typeof queueContextTables];
  if (!table) return { ...projected, fromRecord: undefined };
  const id = ctx.db.normalizeId(table, item.fromRecord.refId);
  const row = id ? await ctx.db.get(id) : null;
  if (row) spend?.(row);
  if (!row || !("vaultOwnerId" in row) || !matchesVaultOwner(row.vaultOwnerId, item.vaultOwnerId)) return { ...projected, fromRecord: undefined };
  if (!includeTitle) return projected; // Queue references never grant record-content reads.
  const data = row as unknown as { title?: string; label?: string; name?: string | { given?: string; surname?: string } };
  const name = typeof data.name === "string" ? data.name : [data.name?.given, data.name?.surname].filter(Boolean).join(" ");
  return { ...projected, fromRecordTitle: data.title || data.label || name || item.fromRecord.kind.replaceAll("_", " ") };
}
const counterFor = (ctx: Pick<QueryCtx, "db">, owner: string) =>
  ctx.db.query("queueCounters").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).unique();
type QueueCounter = Doc<"queueCounters">;
/** True once every item of this owner has been given its bucket and its deadline. */
const listsBuilt = async (ctx: Pick<QueryCtx, "db">, counter: QueueCounter) =>
  counter.bucketsReady !== false && (!!counter.bucketsReady || await listReady(ctx, "queue"));
const LAPSED_LIMIT = 8_000;
/** Handoffs that lapsed without a recorded write yet. Each one needs the person now. Null when they cannot all be read. */
async function lapsedCount(ctx: Pick<QueryCtx, "db">, owner: string, counter: QueueCounter, now: number) {
  if (await listsBuilt(ctx, counter)) {
    const lapsed = (await ctx.db.query("queueDeadlines").withIndex("by_owner", q => q.eq("vaultOwnerId", owner).lte("at", now)).take(LAPSED_LIMIT + 1)).length;
    return lapsed > LAPSED_LIMIT ? null : lapsed;
  }
  // Until then the items themselves answer, when they fit one bounded read.
  const items = await ctx.db.query("queueItems").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).paginate({ cursor: null, numItems: LIST_SCAN.pageRows, maximumBytesRead: LIST_SCAN.pageBytes });
  return items.isDone ? items.page.filter(item => queueItemNow(item, now).expired).length : null;
}
/** AWL-0016: person-private suggestions share the Queue but are never actionable. */
export async function readQueueCounts(ctx: Pick<QueryCtx, "db">, owner: string, now: number) {
  const counter = await counterFor(ctx, owner), unavailable = { available: false, suggestions: null, needsInput: null };
  if (counter) {
    const lapsed = counter.ready ? await lapsedCount(ctx, owner, counter, now) : null;
    return lapsed === null ? unavailable : { available: true, suggestions: counter.openSuggestions, needsInput: counter.needsInput + lapsed };
  }
  const item = await ctx.db.query("queueItems").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).first();
  return item ? unavailable : { available: true, suggestions: 0, needsInput: 0 };
}
export const counts = internalQuery({ args: { vaultOwnerId: v.string(), now: v.number() }, handler: (ctx, args) => readQueueCounts(ctx, args.vaultOwnerId, args.now) });
/** The owner's exact buckets, or null while any item may be uncounted. */
async function readyBuckets(ctx: Pick<QueryCtx, "db">, owner: string) {
  const counter = await counterFor(ctx, owner);
  if (!counter || !await listsBuilt(ctx, counter)) return null;
  return Object.entries(counter.buckets ?? {}).map(([key, count]): CountedRow & { key: string; count: number } => {
    const bucket = parseBucket(key);
    return { key, count, bucket, facets: bucketFacets(bucket) };
  });
}
/** Bytes one page may read before it stops early. Convex refuses a transaction past 16 MiB. Eight more
 * records can follow a check: Queue items stay well under 0.2 MB, and any other record under 1 MiB. */
export const QUEUE_READ = { items: 4_000_000, total: 7_000_000, buckets: 200 };
const pageArgs = { vaultOwnerId: v.string(), ...queueFilterArgs, originTitles: v.optional(v.boolean()), ...clockArgs };
type QueuePageRows = { page: QueueItem[]; counts?: Awaited<ReturnType<typeof readQueueCounts>> };
const positionOf = (item: QueueItem) => ({ id: String(item._id), at: [-item.updatedAt, -item._creationTime] });
function browseAnchor(value: string | null) {
  try {
    const row = JSON.parse(value ?? "null");
    if (typeof row?.id === "string" && Array.isArray(row.at) && row.at.length === 2 && row.at.every(Number.isFinite))
      return row as ReturnType<typeof positionOf>;
  } catch { /* stale cursor */ }
  throw staleListCursor();
}
const newestFirst = (a: QueueItem, b: QueueItem) => b.updatedAt - a.updatedAt || b._creationTime - a._creationTime || (a._id < b._id ? -1 : 1);
async function inGroups<T>(rows: T[], work: (row: T) => Promise<void>, keepGoing: () => boolean) {
  for (let i = 0; i < rows.length; i += 8) {
    if (!keepGoing()) return false;
    await Promise.all(rows.slice(i, i + 8).map(work));
  }
  return true;
}

/** One bucket, newest first, a few items at a time. */
function bucketStream(ctx: Pick<QueryCtx, "db">, owner: string, key: string, after: { id: string; at: (string | number)[] } | null, spend: (row: QueueItem) => void) {
  let from = after && { updatedAt: -Number(after.at[0]), created: -Number(after.at[1]) }, tied = true;
  const seen = new Set<string>();
  const stream = {
    items: [] as QueueItem[], done: false,
    async fill(count: number) {
      while (!stream.items.length && !stream.done) {
        const at = from, sameMoment = tied, base = ctx.db.query("queueItems");
        // Items saved in the same millisecond continue by creation time, then everything older.
        const rows = await (!at ? base.withIndex("by_owner_bucket_updated", q => q.eq("vaultOwnerId", owner).eq("listBucket", key))
          : sameMoment ? base.withIndex("by_owner_bucket_updated", q => q.eq("vaultOwnerId", owner).eq("listBucket", key).eq("updatedAt", at.updatedAt).lte("_creationTime", at.created))
            : base.withIndex("by_owner_bucket_updated", q => q.eq("vaultOwnerId", owner).eq("listBucket", key).lt("updatedAt", at.updatedAt))).order("desc").take(count);
        rows.forEach(spend);
        stream.items = rows.filter(item => !seen.has(item._id) && !(after && item.updatedAt === -Number(after.at[0]) && item._creationTime === -Number(after.at[1]) && item._id <= after.id)).sort(newestFirst);
        for (const item of rows) seen.add(item._id);
        const last = rows.at(-1);
        if (at && sameMoment && rows.length < count) tied = false;
        // Every row read was already listed: look further along the same moment.
        else if (at && sameMoment && !stream.items.length) count *= 2;
        else if (rows.length < count || !last) stream.done = true;
        else { from = { updatedAt: last.updatedAt, created: last._creationTime }; tied = true; }
      }
    },
  };
  return stream;
}

/** The newest-first page merged straight from the bucket index, with exact totals from the counter.
 * Otherwise it returns the buckets worth scanning; null means the whole Queue. */
export const browse = internalQuery({
  args: { ...pageArgs, ...queueOrderArgs, includeCounts: v.optional(v.boolean()), facets: v.optional(v.boolean()), cursor: v.union(v.string(), v.null()), limit: v.number() },
  handler: async (ctx, args): Promise<{ scan: string[] | null } | QueuePageRows & ListSummary & { facets?: FacetCounts }> => {
    const owner = args.vaultOwnerId, scope = queueScope(args), position = openList(args.cursor, scope);
    const after = position ? browseAnchor(position.start) : null;
    const buckets = await readyBuckets(ctx, owner);
    // A lapsed handoff still sits under its old bucket, so neither the index nor the counter can answer.
    if (!buckets || await ctx.db.query("queueDeadlines").withIndex("by_owner", q => q.eq("vaultOwnerId", owner).lte("at", args.now)).first()) return { scan: null };
    const limit = Math.max(1, Math.min(args.limit, QUEUE_LIMITS.itemPage));
    const matching = buckets.filter(row => inScope(row.bucket, args) && matchesFacets(row.facets, { ...choices(args), week: undefined }));
    const held = (rows: typeof buckets) => rows.reduce((sum, row) => sum + row.count, 0);
    const wanted = args.facets ? buckets.filter(row => inScope(row.bucket, args) || inScope(row.bucket, { ...args, state: undefined })) : matching;
    const everything = held(buckets) <= LIST_SCAN.maxRows;
    // Many small buckets are cheaper to read as one range than one transaction each. A choice of
    // buckets too large for one request is read in parts, which needs a single range.
    const scan = held(wanted) > LIST_SCAN.maxRows || (everything && wanted.length > 1 && held(buckets) <= 4 * held(wanted)) ? null : wanted.map(row => row.key);
    if (needsItems(args) || args.sort || args.descending || matching.length > QUEUE_READ.buckets) return { scan };

    let bytes = 0;
    const spend = (row: Record<string, unknown>) => { bytes += getDocumentSize(row as never); };
    const streams = matching.map(({ key }) => bucketStream(ctx, owner, key, after, spend));
    if (!await inGroups(streams, stream => stream.fill(1), () => bytes < QUEUE_READ.items)) return { scan };
    const picked: QueueItem[] = [];
    let more = false;
    for (;;) {
      const next = streams.filter(stream => stream.items.length).sort((a, b) => newestFirst(a.items[0], b.items[0]))[0];
      if (!next) break;
      if (picked.length === limit) { more = true; break; }
      picked.push(next.items.shift()!);
      if (next.items.length || next.done) continue;
      if (bytes >= QUEUE_READ.items) { more = true; break; }
      await next.fill(8);
    }
    const page: QueueItem[] = [];
    for (let i = 0; i < picked.length && (!i || bytes < QUEUE_READ.total); i += 8)
      page.push(...await Promise.all(picked.slice(i, i + 8).map(item => queueForPerson(ctx, item, !!args.originTitles, spend))));
    more ||= page.length < picked.length;
    return {
      page, nextCursor: more ? listCursor(scope, { mode: "browse", start: JSON.stringify(positionOf(picked[page.length - 1])), saved: null, matched: (position?.matched ?? 0) + page.length, read: held(matching) }) : null, total: held(matching), totalIsExact: true,
      ...(args.facets ? { facets: queueFacets(buckets, args) } : {}),
      ...(args.includeCounts ? { counts: await readQueueCounts(ctx, owner, args.now) } : {}),
    };
  },
});
/** One bounded index page, reduced to what filtering, counting and ordering need. */
export const scan = internalQuery({
  args: { vaultOwnerId: v.string(), ...queueFilterArgs, sort: v.optional(queueSort), reverse: v.optional(v.boolean()), ...clockArgs, bucket: v.optional(v.string()), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const base = ctx.db.query("queueItems");
    const indexed = args.bucket !== undefined
      ? base.withIndex("by_owner_bucket_updated", q => q.eq("vaultOwnerId", args.vaultOwnerId).eq("listBucket", args.bucket))
      : base.withIndex("by_owner_updated", q => q.eq("vaultOwnerId", args.vaultOwnerId));
    // Keep exclusions on the database range, including the alternate bucket
    // path. The flagged view may also need non-flagged rows for state facets.
    const visible = args.state === "needs_you" ? indexed : indexed.filter(q => {
      const archived = q.neq(q.field("archivedAt"), undefined);
      if (args.archived) return archived;
      const suggestion = q.eq(q.field("suggestionStatus"), "open");
      return q.and(q.not(archived), args.suggestions ? suggestion : q.not(suggestion));
    });
    const result = await visible.order(args.reverse ? "asc" : "desc").paginate({ cursor: args.cursor, numItems: LIST_SCAN.pageRows, maximumBytesRead: LIST_SCAN.pageBytes });
    const current = result.page.map(saved => queueItemNow(saved, args.now));
    return {
      bytes: result.page.reduce((n, row) => n + getDocumentSize(row), 0), scanned: result.page.length, continueCursor: result.continueCursor, isDone: result.isDone,
      expired: current.filter(row => row.expired).map(({ item }) => item._id),
      rows: current.filter(({ item }) => itemMatches(item, args, args.readyAt)).map(({ item }) => ({
        ...positionOf(item), bucket: queueBucket(item),
        ...(args.doneThisWeek ? { thisWeek: finishedThisWeek(item, args.now) } : {}), ...(args.sort ? { sort: queueSortValue(item, args.sort) } : {}),
      })),
    };
  },
});
/** The chosen page, read again by ID with every filter and the owner rechecked. `rest` did not fit this transaction. */
export const rows = internalQuery({
  args: { ...pageArgs, ids: v.array(v.string()) },
  handler: async (ctx, args): Promise<{ page: QueueItem[]; rest: string[]; expired: Id<"queueItems">[]; removed: number }> => {
    const ids = args.ids.slice(0, QUEUE_LIMITS.itemPage), page: QueueItem[] = [], expired: Id<"queueItems">[] = [];
    let removed = 0;
    let bytes = 0, read = 0;
    const spend = (row: Record<string, unknown>) => { bytes += getDocumentSize(row as never); };
    for (; read < ids.length && bytes < QUEUE_READ.items; read += 4) page.push(...(await Promise.all(ids.slice(read, read + 4).map(async value => {
      const id = ctx.db.normalizeId("queueItems", value), saved = id && await ctx.db.get(id);
      if (saved) spend(saved);
      if (!saved || !matchesVaultOwner(saved.vaultOwnerId, args.vaultOwnerId)) { removed++; return []; }
      const { item, expired: lapsed } = queueItemNow(saved, args.now);
      if (lapsed) expired.push(saved._id);
      if (!!args.archived !== (item.archivedAt !== undefined)) removed++;
      return stillListed(item, args.vaultOwnerId, args, args) ? [await queueForPerson(ctx, item, !!args.originTitles, spend)] : [];
    }))).flat());
    return { page, rest: ids.slice(read), expired, removed };
  },
});
/** Which of these named items are listed, without their text. `rest` did not fit this transaction. */
export const named = internalQuery({
  args: { vaultOwnerId: v.string(), ...queueFilterArgs, ...clockArgs, ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const items: { id: string; created: number; listed: boolean; expired: boolean; foreign: boolean }[] = [];
    let bytes = 0, read = 0;
    for (; read < Math.min(args.ids.length, 1_000) && bytes < QUEUE_READ.items; read += 8) items.push(...(await Promise.all(args.ids.slice(read, read + 8).map(async value => {
      const id = ctx.db.normalizeId("queueItems", value), saved = id && await ctx.db.get(id);
      if (!saved) return [];
      bytes += getDocumentSize(saved as never);
      const foreign = !matchesVaultOwner(saved.vaultOwnerId, args.vaultOwnerId), { item, expired } = queueItemNow(saved, args.now);
      return [{ id: value, created: saved._creationTime, foreign, expired: expired && !foreign, listed: stillListed(item, args.vaultOwnerId, args, args) }];
    }))).flat());
    return { items, rest: args.ids.slice(read) };
  },
});
type QueueRowArgs = QueueFilterValues & QueueClock & { vaultOwnerId: string };
export async function readNamedQueueItems(ctx: Pick<ActionCtx, "runQuery">, { originTitles, ids, ...args }: QueueRowArgs & { originTitles?: boolean; ids: string[] }) {
  void originTitles;
  const items: FunctionReturnType<typeof internal.queueList.named>["items"] = [];
  for (let rest = ids; rest.length;) {
    const chunk: FunctionReturnType<typeof internal.queueList.named> = await ctx.runQuery(internal.queueList.named, { ...args, ids: rest });
    items.push(...chunk.items); rest = chunk.rest;
  }
  return items;
}
/** These items in this order, as they stand now, minus any the filters no longer list. */
export async function readQueueItems(ctx: Pick<ActionCtx, "runQuery">, args: QueueRowArgs & { originTitles?: boolean }, ids: string[]) {
  const page: QueueItem[] = [];
  for (let rest = ids; rest.length;) {
    const chunk: FunctionReturnType<typeof internal.queueList.rows> = await ctx.runQuery(internal.queueList.rows, { ...args, ids: rest });
    page.push(...chunk.page); rest = chunk.rest;
  }
  return page;
}

const queueScope = (args: QueueFilterValues & QueueOrder & { vaultOwnerId: string }) => ["queue", args.vaultOwnerId, args.state, args.priority,
  !!args.suggestions, !!args.archived, args.suggestionCredentialId, args.suggestionPersonIds && [...args.suggestionPersonIds].sort(), !!args.actionable, !!args.readyOnly,
  args.q?.trim().toLowerCase() || undefined, args.condition, args.actor, !!args.doneThisWeek, args.sort, !!args.descending];
/** `expired` names lapsed handoffs this read noticed. The list already shows them as expired; the caller records it. */
export type QueueList = QueuePageRows & ListSummary & { facets?: FacetCounts; expired: Doc<"queueItems">["_id"][] };
export const QUEUE_EXPIRY_BATCH = 25;
/** Filter, search, sort and count the whole Queue. `vaultOwnerId` must already be authorized. */
export async function readQueueList(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, args: QueueFilterValues & QueueOrder & QueueClock & {
  vaultOwnerId: string; cursor: string | null; limit: number;
  originTitles?: boolean; includeCounts?: boolean; /** Filter option counts, for the person's own page only. */ facets?: boolean;
}): Promise<QueueList> {
  const { cursor, limit: asked, facets: wantsFacets, originTitles, includeCounts, sort, descending, ...filters } = args;
  const limit = Math.max(1, Math.min(asked, QUEUE_LIMITS.itemPage)), scope = queueScope(args), from = openList(cursor, scope);
  const { vaultOwnerId, now } = args;
  // A list that opened from a scan must stay on its saved order, even if
  // recording the last expiry made the bucket index usable again.
  const browse = from?.mode === "browse";
  const browsed = !from || browse ? await ctx.runQuery(internal.queueList.browse, args) : null;
  if (browsed && !("scan" in browsed)) return { ...browsed, expired: [] };
  // A scan may need several parts just to reach the last item already shown.
  // Keep its frozen sort key separate from the database cursor in `start`.
  const anchored = "queue-after:";
  const after = browse ? browseAnchor(from.start)
    : from?.mode.startsWith(anchored) ? browseAnchor(from.mode.slice(anchored.length)) : null;
  const expired = new Set<Id<"queueItems">>();
  type Saved = { id: string; bucket: string };
  const list = await readListPage<Saved, QueueItem>(ctx, {
    vaultOwnerId, scope, limit, mode: "queue",
    position: browse ? { ...from, mode: anchored + from.start, start: null, read: from.matched } : from,
    open: async start => {
      const read = (bucket?: string) => (cursor: string | null) => ctx.runQuery(internal.queueList.scan, {
        ...filters, sort, reverse: !sort && !!descending, bucket, cursor,
      });
      // A partial bucket walk cannot resume on a different index. Use one
      // owner range whenever a selected bucket reaches a byte or row limit.
      const buckets = browsed?.scan;
      const parts = buckets && buckets.length <= QUEUE_READ.buckets ? await Promise.all(buckets.map(key => scanList(read(key)))) : null;
      const scans = parts && parts.every(part => part.next === null) ? parts : [await scanList(read(), start)];
      const pages = scans.flatMap(scan => scan.pages);
      for (const page of pages) for (const id of page.expired) expired.add(id);
      const found = new Map(pages.flatMap(page => page.rows).map(row => [row.id, row]));
      const counted = [...found.values()].map(row => {
        const bucket = parseBucket(row.bucket);
        return { ...row, bucket, key: row.bucket, facets: bucketFacets(bucket, row.thisWeek) };
      });
      const matching = counted.filter(row => inScope(row.bucket, args) && matchesFacets(row.facets, choices(args)));
      // The bucket streams need a common stored order. If a handoff lapsed
      // since an indexed browse, continue after its frozen timestamp and id.
      const compare = (a: ReturnType<typeof positionOf>, b: ReturnType<typeof positionOf>) =>
        a.at[0] - b.at[0] || a.at[1] - b.at[1] || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
      const ordered = sort ? orderRows(matching, { sorted: true, descending: !!descending })
        : matching.sort((a, b) => (descending ? -1 : 1) * compare(a, b));
      const rows = ordered.filter(row => !after || compare(row, after) > 0).map(row => ({ id: row.id, bucket: row.key }));
      return { rows, scanned: rows.length, next: scans[0]?.next ?? null, facets: wantsFacets ? queueFacets(counted, args) : undefined };
    },
    show: async (saved, facets) => {
      const chunk = await ctx.runQuery(internal.queueList.rows, { ...filters, originTitles, ids: saved.map(row => row.id) });
      for (const id of chunk.expired) expired.add(id);
      const checked = saved.length - chunk.rest.length;
      if (wantsFacets) {
        for (const old of saved.slice(0, checked)) {
          const item = chunk.page.find(row => row._id === old.id);
          const current = item && queueBucket(item);
          if (current === old.bucket) continue;
          for (const [key, delta] of [[old.bucket, -1], [current, 1]] as const) {
            if (!key) continue;
            const bucket = parseBucket(key);
            const changes = queueFacets([{ bucket, facets: bucketFacets(bucket, !!args.doneThisWeek) }], args);
            for (const [name, values] of Object.entries(changes)) for (const value of Object.keys(values)) {
              const group = facets[name] ??= {};
              group[value] = Math.max(0, (group[value] ?? 0) + delta);
            }
          }
        }
      }
      return { checked, page: chunk.page, removed: chunk.removed };
    },
  });
  const counts = includeCounts ? await ctx.runQuery(internal.queueList.counts, { vaultOwnerId, now }) : undefined;
  return { ...list, ...(counts ? { counts } : {}), facets: wantsFacets ? list.facets : undefined, expired: [...expired] };
}
