import {refreshPersonScore, refreshProvisionalScore, removeScore} from "./personScores";
import type { PeopleExplorerPayload } from "../lib/vault/peopleExplorerValidator";
import { readPeopleFromRecords } from "./peopleRecords";
import { getDocumentSize, v, type Infer } from "convex/values";
import { internalQuery, internalMutation, internalAction, type ActionCtx, type QueryCtx, type MutationCtx } from "./_generated/server";
import { isListCursor, openList, orderRows, scanList, countFacets, LIST_SCAN, staleListCursor, type FacetCounts, type ListRow, type ListSummary } from "../lib/collections/serverList";
import { sortKey } from "../lib/collections/nameOrder";
import { readListPage } from "./listOrders";
import { listCounts, listReady, moveListCount } from "./listCounters";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { formatPersonName, normalizeVaultOwnerId, matchesVaultOwner, sortByTimestampDesc } from "./vaultCore";

/** Array membership needs a reverse table; ordinary Convex indexes cannot index array elements. */
export async function syncMediaPeople(ctx: {db: MutationCtx["db"]}, mediaId: Doc<"media">["_id"]) {
  const media = await ctx.db.get(mediaId);
  const old = await ctx.db.query("mediaPeople").withIndex("by_media", q => q.eq("mediaId", mediaId)).collect();
  const wanted = new Set(media?.personIds ?? []);
  for (const link of old) {
    if (wanted.delete(link.personId)) continue;
    await ctx.db.delete(link._id);
  }
  for (const personId of wanted) await ctx.db.insert("mediaPeople", {personId, mediaId});
}

const status = v.optional(v.union(v.literal("not_started"), v.literal("basic"), v.literal("in_progress"), v.literal("thorough"), v.literal("complete")));
const peopleSort = v.optional(v.union(v.literal("name"), v.literal("lifespan"), v.literal("state"), v.literal("sources"), v.literal("imports"), v.literal("memories"), v.literal("documents"), v.literal("stories"), v.literal("lastImport")));
export const pageArgs = {vaultOwnerId: v.string(), search: v.optional(v.string()), researchStatus: status, sort: peopleSort, descending: v.optional(v.boolean()), cursor: v.union(v.string(), v.null())};

export type PeoplePageArgs = {vaultOwnerId: string; cursor: string | null; search?: string; researchStatus?: Infer<typeof status>; sort?: Infer<typeof peopleSort>; descending?: boolean};
const PEOPLE_PAGE = 50;
const RESEARCH_STATES = ["not_started", "basic", "in_progress", "thorough", "complete"];
function peopleSortValue(person: PeopleExplorerPayload, key: NonNullable<PeoplePageArgs["sort"]>): string | number {
  switch (key) {
    case "name": return sortKey(person.displayName);
    case "lifespan": return person.birth?.date?.year || 0;
    case "state": return RESEARCH_STATES.indexOf(person.researchStatus);
    case "lastImport": return person.latestImport?.importedAt || 0;
    default: return person.stats[key];
  }
}
const searchNeedle = (args: {search?: string}) => args.search?.trim().toLowerCase() || undefined;
const peopleOptions = (args: PeoplePageArgs) => {
  const scope = ["people", normalizeVaultOwnerId(args.vaultOwnerId), searchNeedle(args), args.researchStatus, args.sort, !!args.descending];
  return {facetKeys: ["status"], selected: {status: args.researchStatus}, limit: PEOPLE_PAGE, order: {sorted: !!args.sort, descending: !!args.descending}, scope};
};

async function placesForPerson(ctx: Pick<QueryCtx, "db">, person: Doc<"persons">) {
  const owner = normalizeVaultOwnerId(person.vaultOwnerId);
  const visible = <T extends {vaultOwnerId?: string; archivedAt?: number}>(row: T | null): row is T => !!row && matchesVaultOwner(row.vaultOwnerId, owner) && row.archivedAt === undefined;
  const links = (await ctx.db.query("personEvents").withIndex("by_person", q => q.eq("personId", person._id)).collect()).filter(visible);
  const events = (await Promise.all(links.map(link => ctx.db.get(link.eventId)))).filter(visible);
  const ids = [...new Set([person.birth?.place?.placeId, person.death?.place?.placeId, ...events.map(e => e.place?.placeId)].filter(id => id !== undefined))];
  const places = (await Promise.all(ids.map(id => ctx.db.get(id)))).filter(visible);
  return {events, keyPlaces: places.slice(0, 2).map(p => p.fullName || p.name)};
}

/** Lexical key for updated-descending, creation-ascending order, including ties. */
export const personOrderKey = (person: Doc<"persons">) =>
  `${(Number.MAX_SAFE_INTEGER - person.updatedAt).toFixed(3).padStart(24, "0")}:${person._creationTime.toFixed(6).padStart(24, "0")}:${person._id}`;
/** What a search looks through, before the person's places. */
export const personText = (person: Doc<"persons">) =>
  [formatPersonName(person), person.fsId || "", String(person._id), person.birth?.date?.original || "", person.death?.date?.original || ""].join(" ");
/** The fields of a People row that come from the person record itself. */
export const personFields = (person: Doc<"persons">) => ({
  _id: String(person._id), routeId: person.fsId || String(person._id), displayName: formatPersonName(person), living: person.living, livingStatusUnknown: person.livingStatusUnknown, researchStatus: person.researchStatus,
  birth: person.birth ? {date: {year: person.birth.date?.year}} : undefined,
  death: person.death ? {date: {
    year: person.death.date?.year,
    ...(person.death.date?.original?.trim() ? { recorded: true as const } : {}),
  }} : undefined,
  creationProvenance: person.creationProvenance ? {evidenceStatus: person.creationProvenance.evidenceStatus} : undefined,
});
async function rowForPerson(ctx: Pick<QueryCtx, "db">, person: Doc<"persons">, events: Doc<"events">[], legacyMedia: Doc<"media">[] | null) {
  const owner = normalizeVaultOwnerId(person.vaultOwnerId);
  const visible = <T extends {vaultOwnerId?: string; archivedAt?: number}>(row: T | null): row is T => !!row && matchesVaultOwner(row.vaultOwnerId, owner) && row.archivedAt === undefined;
  const [personLinks, eventLinks, documents, stories, importsById, importsByFsId, media] = await Promise.all([
    ctx.db.query("citationLinks").withIndex("by_target", q => q.eq("targetType", "person").eq("targetId", String(person._id))).collect(),
    Promise.all(events.map(e => ctx.db.query("citationLinks").withIndex("by_target", q => q.eq("targetType", "event").eq("targetId", String(e._id))).collect())),
    ctx.db.query("documents").withIndex("by_owner_personId", q => q.eq("vaultOwnerId", owner).eq("personId", person.fsId || String(person._id))).collect(),
    ctx.db.query("stories").withIndex("by_person", q => q.eq("personId", person._id)).collect(),
    ctx.db.query("importRuns").withIndex("by_person", q => q.eq("personId", person._id)).collect(),
    person.fsId ? ctx.db.query("importRuns").withIndex("by_owner_person_fsId", q => q.eq("vaultOwnerId", owner).eq("personFsId", person.fsId!)).collect() : [],
    legacyMedia === null
      ? ctx.db.query("mediaPeople").withIndex("by_person", q => q.eq("personId", person._id)).collect().then(links => Promise.all(links.map(link => ctx.db.get(link.mediaId))))
      : legacyMedia,
  ]);
  const citationIds = [...new Set([...personLinks, ...eventLinks.flat()].filter(visible).map(l => l.citationId))];
  const citations = (await Promise.all(citationIds.map(id => ctx.db.get(id)))).filter(visible);
  const sources = (await Promise.all([...new Set(citations.map(c => c.sourceId))].map(id => ctx.db.get(id)))).filter(visible);
  const imports = sortByTimestampDesc([...new Map([...importsById, ...importsByFsId].filter(visible).map(r => [String(r._id), r])).values()].sort((a,b) => a._creationTime - b._creationTime));
  return {
    ...personFields(person),
    stats: {sources: sources.length, memories: media.filter(m => m !== null && visible(m) && m.personIds.includes(person._id)).length, documents: documents.filter(visible).length, stories: stories.filter(visible).length, imports: imports.length},
    latestImport: imports[0] ? {importedAt: imports[0].importedAt} : null,
  };
}

export type PeoplePageResult = ListSummary & {page: PeopleExplorerPayload[]; continueCursor: string; isDone: boolean; facets: FacetCounts};
/** Work that could still add, change or remove a row of this tree's projection. Includes failed work. */
async function projectionPending(ctx: Pick<QueryCtx, "db">, owner: string) {
  return !!await ctx.db.query("peopleExplorerPending").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).first()
    || !!await ctx.db.query("peopleExplorerDependencyFailures").withIndex("by_job_owner", q => q.eq("job.owner", owner)).first();
}
/** Which trees a person's refresh can change: the one they are in, and the one an old row still sits in. */
async function treesOf(ctx: Pick<QueryCtx, "db">, personId: Doc<"persons">["_id"]) {
  const person = await ctx.db.get(personId);
  const row = await ctx.db.query("peopleExplorerRows").withIndex("by_person", q => q.eq("personId", personId)).unique();
  const trees = [...new Set([...(person ? [normalizeVaultOwnerId(person.vaultOwnerId)] : []), ...(row ? [row.vaultOwnerId] : [])])];
  return {trees, bytes: person ? getDocumentSize(person) : 0};
}
/** A failure names a person, and a person record can be almost 1 MiB, so a page stays small. */
export const FAILURES_PER_READ = 8, FAILURE_READS = 100;
/** Failures recorded before the pending marker existed name no tree. Until the list backfill has
 * marked them, each one is traced to its tree, so another tree's failure never touches this one. */
export const legacyFailures = internalQuery({args: {vaultOwnerId: v.string(), cursor: v.union(v.string(), v.null())}, handler: async (ctx, args) => {
  const result = await ctx.db.query("peopleExplorerFailures").paginate({cursor: args.cursor, numItems: FAILURES_PER_READ});
  const trees = await Promise.all(result.page.map(failure => treesOf(ctx, failure.personId)));
  return {found: trees.some(entry => entry.trees.includes(args.vaultOwnerId)), continueCursor: result.continueCursor, isDone: result.isDone};
}});
async function hasLegacyFailure(ctx: Pick<ActionCtx, "runQuery">, vaultOwnerId: string) {
  let cursor: string | null = null;
  for (let read = 0; read < FAILURE_READS; read++) {
    const page: {found: boolean; continueCursor: string; isDone: boolean} = await ctx.runQuery(internal.peopleExplorer.legacyFailures, {vaultOwnerId, cursor});
    if (page.found || page.isDone) return page.found;
    cursor = page.continueCursor;
  }
  return true; // Too many to check now, so the total is not called exact.
}
/** Remember that a person's row cannot be trusted until `rebuildOne` succeeds. Returns the size of the record it read. */
export async function markPersonPending(ctx: {db: MutationCtx["db"]}, personId: Doc<"persons">["_id"]) {
  // A deleted person still has a row to remove from the tree they were in.
  const {trees: [vaultOwnerId], bytes} = await treesOf(ctx, personId);
  if (!vaultOwnerId) return bytes;
  const old = await ctx.db.query("peopleExplorerPending").withIndex("by_person", q => q.eq("personId", personId)).unique();
  if (!old) await ctx.db.insert("peopleExplorerPending", {personId, vaultOwnerId});
  else if (old.vaultOwnerId !== vaultOwnerId) await ctx.db.patch(old._id, {vaultOwnerId});
  return bytes;
}
/** Drop the marker, or move it with a person who changed trees while their refresh is still owed. */
async function settlePersonPending(ctx: {db: MutationCtx["db"]}, personId: Doc<"persons">["_id"], movedTo?: string) {
  const old = await ctx.db.query("peopleExplorerPending").withIndex("by_person", q => q.eq("personId", personId)).unique();
  if (!old) return;
  if (movedTo) await ctx.db.patch(old._id, {vaultOwnerId: movedTo}); else await ctx.db.delete(old._id);
}

type ExplorerRow = Doc<"peopleExplorerRows">;
const countedAs = (row: ExplorerRow | null) => row?.listBucket ? {vaultOwnerId: row.vaultOwnerId, bucket: row.listBucket} : null;
async function removeExplorerRow(ctx: {db: MutationCtx["db"]}, row: ExplorerRow) {
  await moveListCount(ctx, row.personId, countedAs(row), null);
  await ctx.db.delete(row._id);
}
/** Count a row written before the totals existed. Safe to repeat. */
export async function countExplorerRow(ctx: {db: MutationCtx["db"]}, row: ExplorerRow) {
  await moveListCount(ctx, row.personId, countedAs(row), {vaultOwnerId: row.vaultOwnerId, bucket: row.researchStatus});
  if (row.listBucket !== row.researchStatus) await ctx.db.patch(row._id, {listBucket: row.researchStatus});
}
/** Projection refresh happens once per affected person at the end of a central mutation. */
export async function refreshPerson(ctx: {db: MutationCtx["db"]}, personId: Doc<"persons">["_id"]) {
  await refreshPersonScore(ctx,personId);
  const old = await ctx.db.query("peopleExplorerRows").withIndex("by_person", q => q.eq("personId", personId)).unique();
  const person = await ctx.db.get(personId);
  if (!person || person.archivedAt !== undefined) {
    if (old) await removeExplorerRow(ctx, old);
    return;
  }
  const {events, keyPlaces} = await placesForPerson(ctx, person);
  const payload = await rowForPerson(ctx, person, events, null);
  const value = {personId, vaultOwnerId: normalizeVaultOwnerId(person.vaultOwnerId), researchStatus: person.researchStatus, orderKey: personOrderKey(person), payload, listBucket: person.researchStatus,
    text: [personText(person), ...keyPlaces].join(" ").toLowerCase()};
  await moveListCount(ctx, personId, countedAs(old), {vaultOwnerId: value.vaultOwnerId, bucket: value.listBucket});
  if (old) await ctx.db.replace(old._id, value); else await ctx.db.insert("peopleExplorerRows", value);
}

/** The unsearched list in its stored order: one index page, plus totals from the
 * list counter. `browse` is null when the caller must scan, and `counts` is null
 * while the counter is still being built. */
export const page = internalQuery({args: pageArgs, handler: async (ctx, args): Promise<{built: false} | {built: true; pending: boolean; unmarked: boolean; browse: {page: PeopleExplorerPayload[]; nextCursor: string | null; counts: Record<string, number> | null} | null}> => {
  // Membership and person projections must BOTH be complete before any row is used.
  if (!(await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerRows")).unique())?.complete) return {built: false};
  const owner = normalizeVaultOwnerId(args.vaultOwnerId), listsReady = await listReady(ctx, "people"), pending = await projectionPending(ctx, owner);
  // Marking comes first in the rollout, so finished totals mean every failure is marked.
  const unmarked = !pending && !listsReady && !await listReady(ctx, "peopleWork") && !!await ctx.db.query("peopleExplorerFailures").first();
  if (isListCursor(args.cursor) || searchNeedle(args) || args.sort || args.descending) return {built: true, pending, unmarked, browse: null};
  // Both prefixes predate the list totals; a page open during a deploy keeps its place.
  if (args.cursor && !/^p:[sl]:/.test(args.cursor)) throw staleListCursor();
  const after = args.cursor?.slice(4) ?? "";
  const base = ctx.db.query("peopleExplorerRows");
  const rows = await (args.researchStatus
    ? base.withIndex("by_owner_status_order", q => q.eq("vaultOwnerId", owner).eq("researchStatus", args.researchStatus!).gt("orderKey", after))
    : base.withIndex("by_owner_order", q => q.eq("vaultOwnerId", owner).gt("orderKey", after))).take(PEOPLE_PAGE + 1);
  const shown = rows.slice(0, PEOPLE_PAGE);
  return {built: true, pending, unmarked, browse: {page: shown.map(row => row.payload), nextCursor: rows.length > PEOPLE_PAGE ? `p:s:${shown.at(-1)!.orderKey}` : null,
    counts: listsReady ? await listCounts(ctx, owner) : null}};
}});
/** One bounded index page of the People projection, reduced to what ordering and counting need. */
export const scan = internalQuery({args: {vaultOwnerId: v.string(), needle: v.optional(v.string()), sort: peopleSort, reverse: v.optional(v.boolean()), cursor: v.union(v.string(), v.null())}, handler: async (ctx, args) => {
  const result = await ctx.db.query("peopleExplorerRows").withIndex("by_owner_order", q => q.eq("vaultOwnerId", normalizeVaultOwnerId(args.vaultOwnerId))).order(args.reverse ? "desc" : "asc")
    .paginate({cursor: args.cursor, numItems: LIST_SCAN.pageRows, maximumBytesRead: LIST_SCAN.pageBytes});
  return {bytes: result.page.reduce((n, row) => n + getDocumentSize(row), 0), scanned: result.page.length, continueCursor: result.continueCursor, isDone: result.isDone,
    rows: result.page.flatMap((row): ListRow[] => !args.needle || row.text.includes(args.needle)
      ? [{id: String(row.personId), facets: {status: [row.researchStatus]}, ...(args.sort ? {sort: peopleSortValue(row.payload, args.sort)} : {})}] : [])};
}});
/** The chosen page, read again by ID. Ownership is checked here, not trusted from the scan. */
export const rows = internalQuery({args: {vaultOwnerId: v.string(), ids: v.array(v.string())}, handler: async (ctx, args): Promise<PeopleExplorerPayload[]> => {
  const owner = normalizeVaultOwnerId(args.vaultOwnerId);
  const found = await Promise.all(args.ids.slice(0, PEOPLE_PAGE).map(async value => {
    const personId = ctx.db.normalizeId("persons", value);
    return personId && ctx.db.query("peopleExplorerRows").withIndex("by_person", q => q.eq("personId", personId)).unique();
  }));
  return found.flatMap(row => row && row.vaultOwnerId === owner ? [row.payload] : []);
}});
type SavedPerson = {id: string; status: string; counts?: Pick<PeopleExplorerPayload, "stats" | "latestImport">};
/** People, searched, filtered and sorted across the whole tree. Keep the same source through a rollout. */
export async function readPeoplePage(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, args: PeoplePageArgs): Promise<PeoplePageResult> {
  const vaultOwnerId = normalizeVaultOwnerId(args.vaultOwnerId), needle = searchNeedle(args), options = peopleOptions(args);
  const position = isListCursor(args.cursor) ? openList(args.cursor, options.scope) : null;
  if (args.cursor && !position && (needle || args.sort || args.descending)) throw staleListCursor();
  const state = position?.mode === "records" ? null : await ctx.runQuery(internal.peopleExplorer.page, args);
  if (!state?.built && args.cursor && position?.mode !== "records") throw staleListCursor();
  const pending = !!state?.built && (state.pending || (state.unmarked && await hasLegacyFailure(ctx, vaultOwnerId)));
  const browse = state?.built ? state.browse : null;
  if (browse?.counts) {
    const buckets = Object.entries(browse.counts).filter(([, n]) => n > 0).map(([value, count]) => ({facets: {status: [value]}, count}));
    const total = buckets.reduce((sum, row) => sum + (!args.researchStatus || row.facets.status[0] === args.researchStatus ? row.count : 0), 0);
    return {page: browse.page, nextCursor: browse.nextCursor, continueCursor: browse.nextCursor ?? "", isDone: !browse.nextCursor,
      total, totalIsExact: !pending, ...(pending ? {incomplete: "updating" as const} : {}), facets: countFacets(buckets, ["status"], options.selected)};
  }
  const open = async (start: string | null) => {
    if (state?.built) {
      const scan = await scanList(cursor => ctx.runQuery(internal.peopleExplorer.scan, {vaultOwnerId, needle, sort: args.sort, reverse: !args.sort && args.descending, cursor}), start);
      const rows = scan.pages.flatMap(page => page.rows);
      return {scanned: scan.scanned, next: scan.next, updating: pending, facets: countFacets(rows, ["status"], options.selected),
        rows: orderRows(rows.filter(row => !args.researchStatus || row.facets!.status.includes(args.researchStatus)), options.order)
          .map(row => ({id: row.id, status: row.facets!.status[0]}))};
    }
    const {people, scan} = await readPeopleFromRecords(ctx, vaultOwnerId, start);
    const rows = people.filter(({text}) => !needle || text.includes(needle)).map(({payload, orderKey}) => ({
      id: payload._id, sort: args.sort ? peopleSortValue(payload, args.sort) : orderKey,
      facets: {status: [payload.researchStatus]}, counts: {stats: payload.stats, latestImport: payload.latestImport},
    }));
    return {scanned: people.length, next: scan.next, facets: countFacets(rows, ["status"], options.selected),
      rows: orderRows(rows.filter(row => !args.researchStatus || row.facets.status.includes(args.researchStatus)), {sorted: true, descending: !!args.descending})
        .map(({id, counts, facets}) => ({id, counts, status: facets.status[0]}))};
  };
  // During the counter backfill an index browse still uses its own keyset cursor.
  if (browse) {
    const summary = await open(null);
    const incomplete = summary.next ? "limit" : pending ? "updating" : undefined;
    return {page: browse.page, nextCursor: browse.nextCursor, total: summary.rows.length, totalIsExact: !incomplete, incomplete, refineRequired: !!summary.next,
      facets: summary.facets, continueCursor: browse.nextCursor ?? "", isDone: !browse.nextCursor};
  }
  const result = await readListPage<SavedPerson, PeopleExplorerPayload>(ctx, {
    vaultOwnerId, scope: options.scope, position, mode: state?.built ? "projection" : "records", limit: PEOPLE_PAGE, open,
    show: async (saved, facets) => {
      // Source records also catch changes while a projection refresh is queued.
      const ids = saved.map(row => row.id);
      const current = await ctx.runQuery(internal.peopleRecords.people, {vaultOwnerId, ids, needle, researchStatus: args.researchStatus});
      const counts = new Map(saved.map(row => [row.id, row.counts]));
      if (state?.built) {
        const projected = await ctx.runQuery(internal.peopleExplorer.rows, {vaultOwnerId, ids: current.page.map(row => row._id)});
        for (const { _id, stats, latestImport } of projected) counts.set(_id, {stats, latestImport});
      }
      const page = current.page.flatMap(row => {
        const value = counts.get(row._id);
        return value ? [{...row, ...value}] : [];
      });
      for (const row of saved.slice(0, current.checked)) {
        const status = page.find(person => person._id === row.id)?.researchStatus;
        if (status === row.status) continue;
        facets.status[row.status] = Math.max(0, (facets.status[row.status] ?? 0) - 1);
        if (status) facets.status[status] = (facets.status[status] ?? 0) + 1;
      }
      return {...current, page};
    },
  });
  return {...result, ...(pending && !result.incomplete ? {totalIsExact: false, incomplete: "updating" as const} : {}),
    continueCursor: result.nextCursor ?? "", isDone: !result.nextCursor};
}

export const backfillStep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const state = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "mediaPeople")).unique();
    if (state?.complete) return true;
    const rows = await ctx.db.query("media").paginate({cursor: state?.cursor ?? null, numItems: 100, maximumBytesRead: 500_000});
    for (const media of rows.page) await syncMediaPeople(ctx, media._id);
    const value = {table: "mediaPeople", cursor: rows.continueCursor, complete: rows.isDone};
    if (state) await ctx.db.patch(state._id, value); else await ctx.db.insert("searchBuildState", value);
    return rows.isDone;
  },
});

/* eslint-disable @typescript-eslint/no-explicit-any */
export type ExplorerChange = {table: string; before: any; after: any};
export const EXPLORER_TABLES = ["persons", "personEvents", "events", "places", "citationLinks", "citations", "sources", "media", "documents", "stories", "importRuns", "relationships", "researchChecks", "researchTasks", "historicalContext", "provisionalRelatives"];
const RELEVANT: Record<string, string[]> = {
  places: ["name", "fullName", "archivedAt", "vaultOwnerId"], sources: ["title", "type", "notes", "archivedAt", "vaultOwnerId"],
  citations: ["sourceId", "archivedAt", "vaultOwnerId"], events: ["type", "place.placeId", "archivedAt", "vaultOwnerId"],
  media: ["personIds", "archivedAt", "vaultOwnerId", "privacyLevel", "reviewStatus", "rightsStatus"], documents: ["personId", "type", "archivedAt", "vaultOwnerId"],
  stories: ["personId", "type", "status", "archivedAt", "vaultOwnerId"],
  importRuns: ["personId", "personFsId", "warnings", "importedAt", "archivedAt", "vaultOwnerId"],
};
export function affectsExplorer(change: ExplorerChange): boolean {
  if (!change.before || !change.after) return true;
  const fields = RELEVANT[change.table];
  if (!fields) return true;
  const field = (row: any, key: string) => key.split(".").reduce((value, part) => value?.[part], row);
  return fields.some(key => JSON.stringify(field(change.before, key)) !== JSON.stringify(field(change.after, key)));
}
class DeferredProjection extends Error {}
/** Never spend the source mutation's entire read budget on an optional projection. */
function budgetDb(db: MutationCtx["db"], limit = 75): MutationCtx["db"] {
  let operations = 0, rows = 0, bytes = 0;
  let pending: Promise<unknown> = Promise.resolve();
  const run = <T>(read: () => Promise<T>): Promise<T> => {
    const result = pending.then(async () => {
      if (++operations > limit || bytes > 2_000_000) throw new DeferredProjection();
      const value = await read();
      bytes += new TextEncoder().encode(JSON.stringify(value) ?? "").length;
      return value;
    });
    pending = result.then(() => undefined, () => undefined);
    return result;
  };
  const query = (value: any): any => new Proxy(value, {get(target, key) {
    if (key === "collect") return async () => {
      const result = await run(() => target.take(2)) as any[]; rows += result.length;
      if (result.length > 1 || rows > 250) throw new DeferredProjection();
      return result;
    };
    const method = Reflect.get(target, key);
    if (typeof method !== "function") return method;
    if (key === "unique" || key === "first") return (...args: any[]) => {return run(() => method.apply(target, args));};
    return (...args: any[]) => query(method.apply(target, args));
  }});
  return new Proxy(db, {get(target, key) {
    if (key === "query") return (...args: any[]) => query((target.query as any)(...args));
    if (key === "get") return (...args: any[]) => {return run(() => (target.get as any)(...args));};
    const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value;
  }});
}

export const jobArgs = {kind: v.union(v.literal("owner"), v.literal("personKey"), v.literal("event"), v.literal("citation"), v.literal("source"), v.literal("place"), v.literal("provisional"), v.literal("provisionalRow"),v.literal("batch")), provisionals:v.optional(v.boolean()), id: v.string(), owner: v.optional(v.string()), stage: v.optional(v.number()), cursor: v.optional(v.union(v.string(), v.null()))};
type DependencyJob = {kind: "owner" | "personKey" | "event" | "citation" | "source" | "place" | "provisional" | "provisionalRow" | "batch"; provisionals?:boolean; id: string; owner?: string; stage?: number; cursor?: string | null};
async function scheduleJob(ctx: MutationCtx, job: DependencyJob) {
  const key = dependencyKey(job);
  const old = await dependencyFailure(ctx, job);
  const value = {key, job, state: "pending" as const, recordedAt: Date.now(), reason: "Dependency page scheduled; retry if its action stops without completing"};
  if (old) await ctx.db.replace(old._id, value); else await ctx.db.insert("peopleExplorerDependencyFailures", value);
  await ctx.scheduler.runAfter(0, internal.peopleExplorer.dependencyScheduled, job);
}
async function schedulePerson(ctx: MutationCtx, personId: Doc<"persons">["_id"]) {
  if (!ctx.db.normalizeId("persons", personId)) return 0;
  // Hand off from the pending owner job atomically. A delayed or failed
  // refresh must keep this person's stories on the exact snapshot path.
  const score = await ctx.db.query("personScoreRows").withIndex("by_record", q => q.eq("recordId", personId)).unique();
  if (score?.storyIndexMeta) {
    await ctx.db.patch(score._id, {storyIndexMeta: undefined});
  }
  const bytes = await markPersonPending(ctx, personId);
  await ctx.scheduler.runAfter(0, internal.peopleExplorer.refreshScheduled, {personId});
  return bytes;
}
/** Person records can be almost 1 MiB each, so a large group continues in another job at `stage`. */
async function schedulePeople(ctx: MutationCtx, job: Omit<DependencyJob, "id" | "kind">, personIds: Doc<"persons">["_id"][]) {
  let at = job.stage ?? 0;
  for (let bytes = 0; at < personIds.length && bytes < 6_000_000; at++) bytes += await schedulePerson(ctx, personIds[at]);
  if (at < personIds.length) await scheduleJob(ctx, {...job, kind: "batch", id: JSON.stringify({personIds}), stage: at});
}

/** Paged dependency discovery. Every hop uses one bounded range; child jobs are transactional. */
function dependencyKey(job: DependencyJob) {
  return JSON.stringify([job.kind, job.id, job.owner ?? null, job.stage ?? 0, job.cursor ?? null, job.provisionals ?? false]);
}
/** Pending jobs from the prior deployment still carry the old key. Only
 * consume their row when its stored job has the same provisional semantics. */
async function dependencyFailure(ctx: Pick<QueryCtx, "db">, job: DependencyJob) {
  const current = await ctx.db.query("peopleExplorerDependencyFailures").withIndex("by_key", q => q.eq("key", dependencyKey(job))).unique();
  if (current) return current;
  const legacyKey = JSON.stringify([job.kind, job.id, job.owner ?? null, job.stage ?? 0, job.cursor ?? null]);
  const legacy = await ctx.db.query("peopleExplorerDependencyFailures").withIndex("by_key", q => q.eq("key", legacyKey)).unique();
  return legacy && !!legacy.job.provisionals === !!job.provisionals ? legacy : null;
}
async function hasProjectionFailures(ctx: Pick<QueryCtx, "db">) {
  return !!await ctx.db.query("peopleExplorerFailures").first() || !!await ctx.db.query("peopleExplorerDependencyFailures").first();
}
async function releaseProjectionGate(ctx: MutationCtx) {
  // A repaired skipped row can release the migration gate, but never before traversal finishes.
  const state = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerRows")).unique();
  if (!state || state.complete) return;
  const traversal = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerTraversal")).unique();
  if (traversal?.complete && !await hasProjectionFailures(ctx)) await ctx.db.patch(state._id, {complete: true});
}
export const recordDependencyFailure = internalMutation({args: jobArgs, handler: async (ctx, job) => {
  const key = dependencyKey(job);
  const old = await dependencyFailure(ctx, job);
  const value = {key, job, state: "failed" as const, recordedAt: Date.now(), reason: "Dependency discovery failed; inspect execution log and retry this job"};
  if (old) await ctx.db.replace(old._id, value); else await ctx.db.insert("peopleExplorerDependencyFailures", value);
}});
export const dependencyScheduled = internalAction({args: jobArgs, handler: async (ctx, job): Promise<boolean> => {
  try {await ctx.runMutation(internal.peopleExplorer.dependencyPage, job); return true;}
  catch {await ctx.runMutation(internal.peopleExplorer.recordDependencyFailure, job); return false;}
}});
export const dependencyFailures = internalQuery({args: {cursor: v.union(v.string(), v.null())}, handler: (ctx, {cursor}) => ctx.db.query("peopleExplorerDependencyFailures").paginate({cursor, numItems: 25})});
export const retryDependency = internalMutation({args: jobArgs, handler: async (ctx, job) => {await scheduleJob(ctx, job);}});

/** Batch scheduling avoids Convex's 1,000 scheduled-function limit in the source transaction.
 * Isolated person actions still record failures; failed people do not stop later repairs. */
export const refreshBatch = internalMutation({args: {personIds: v.array(v.id("persons"))}, handler: async (ctx, {personIds}) => {
  if (personIds.length > 100) throw new Error("Refresh at most 100 people per batch");
  await schedulePeople(ctx, {}, personIds);
}});

export const dependencyPage = internalMutation({args: jobArgs, handler: async (ctx, job) => {
  const failed = await dependencyFailure(ctx, job);
  if (failed) await ctx.db.delete(failed._id);
  const stage = job.stage ?? 0;
  let range: any;
  if(job.kind === "batch") {
    const batch = JSON.parse(job.id) as DependencyJob[] | {personIds: Doc<"persons">["_id"][]};
    if (Array.isArray(batch)) {
      if (batch.length > 25) throw new Error("Too many dependency jobs");
      for (const child of batch) await scheduleJob(ctx, child);
    } else {
      if (batch.personIds.length > 100) throw new Error("Too many people");
      await schedulePeople(ctx, job, batch.personIds);
    }
    await releaseProjectionGate(ctx);return;
  }
  if(job.kind === "provisionalRow") {
    await refreshProvisionalScore(ctx, ctx.db.normalizeId("provisionalRelatives",job.id)!);
    await releaseProjectionGate(ctx); return;
  }
  if(job.kind === "provisional") range=ctx.db.query("provisionalRelatives").withIndex("by_anchor",q=>q.eq("anchorPersonId",ctx.db.normalizeId("persons",job.id)!));
  else if (job.kind === "owner") range = ctx.db.query("persons").withIndex("by_owner", q => q.eq("vaultOwnerId", job.id));
  else if (job.kind === "personKey") range = ctx.db.query("persons").withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", job.owner).eq("fsId", job.id));
  else if (job.kind === "event") range = ctx.db.query("personEvents").withIndex("by_event", q => q.eq("eventId", ctx.db.normalizeId("events", job.id)!));
  else if (job.kind === "citation") range = ctx.db.query("citationLinks").withIndex("by_citation", q => q.eq("citationId", ctx.db.normalizeId("citations", job.id)!));
  else if (job.kind === "source") range = ctx.db.query("citations").withIndex("by_source", q => q.eq("sourceId", ctx.db.normalizeId("sources", job.id)!));
  else if (job.kind === "place") {
    const id = ctx.db.normalizeId("places", job.id)!;
    if (stage === 0) range = ctx.db.query("persons").withIndex("by_birth_place", q => q.eq("vaultOwnerId", job.owner).eq("birth.place.placeId", id));
    else if (stage === 1) range = ctx.db.query("persons").withIndex("by_death_place", q => q.eq("vaultOwnerId", job.owner).eq("death.place.placeId", id));
    else range = ctx.db.query("events").withIndex("by_place", q => q.eq("place.placeId", id));
  } else throw new Error("Unknown explorer dependency job");
  const result = await range.paginate({cursor: job.cursor ?? null, numItems: job.kind === "event" || job.kind === "citation" ? 8 : 25, maximumBytesRead: 100_000}); // Those two name people who are read next.
  for (const row of result.page) {
    if(job.kind === "provisional") await scheduleJob(ctx,{kind:"provisionalRow",id:String(row._id)});
    else if (job.kind === "source") await scheduleJob(ctx, {kind: "citation", id: String(row._id), owner: job.owner});
    else if (job.kind === "citation") {
      if (row.targetType === "event") await scheduleJob(ctx, {kind: "event", id: row.targetId, owner: job.owner});
      else if (row.targetType === "person") await schedulePerson(ctx, row.targetId);
    } else if (job.kind === "place" && stage === 2) await scheduleJob(ctx, {kind: "event", id: String(row._id), owner: job.owner});
    else {
      if (job.kind === "owner") {
        const score = await ctx.db.query("personScoreRows").withIndex("by_record", q => q.eq("recordId", String(row._id))).unique();
        if (score && score.vaultOwnerId !== row.vaultOwnerId) await removeScore(ctx, String(row._id));
      }
      await schedulePerson(ctx, job.kind === "event" ? row.personId : row._id);if(job.kind==="owner"&&job.provisionals)await scheduleJob(ctx,{kind:"provisional",id:String(row._id)});}
  }
  if (!result.isDone) await scheduleJob(ctx, {...job, cursor: result.continueCursor});
  else if (job.kind === "place" && stage < 2) await scheduleJob(ctx, {...job, stage: stage + 1, cursor: null});
  await releaseProjectionGate(ctx);
}});

export const rebuildOne = internalMutation({args: {personId: v.id("persons")}, handler: async (ctx, {personId}) => {
  await refreshPerson(ctx, personId);
  const failed = await ctx.db.query("peopleExplorerFailures").withIndex("by_person", q => q.eq("personId", personId)).unique();
  if (failed) await ctx.db.delete(failed._id);
  await settlePersonPending(ctx, personId);
  await releaseProjectionGate(ctx);
}});
export const recordFailure = internalMutation({args: {personId: v.id("persons"), retry: v.optional(v.boolean())}, handler: async (ctx, {personId, retry}) => {
  const old = await ctx.db.query("peopleExplorerFailures").withIndex("by_person", q => q.eq("personId", personId)).unique();
  const value = {personId, reason: retry ? "Projection refresh and automatic retry failed; inspect the execution log and retry with refreshPeople" : "Projection refresh failed; one automatic retry scheduled", failedAt: Date.now(), retryAttempt: retry ? 1 : 0, retryPending: !retry};
  if (old) await ctx.db.replace(old._id, value); else await ctx.db.insert("peopleExplorerFailures", value);
  await markPersonPending(ctx, personId);
  if (!retry) await ctx.scheduler.runAfter(250, internal.peopleExplorer.refreshScheduled, {personId, retry: true});
  console.warn("People Explorer projection refresh failed", {personId, retry: !!retry});
}});
/** An action isolates limit failures from source edits and from the migration cursor transaction. */
export const refreshScheduled = internalAction({args: {personId: v.id("persons"), retry: v.optional(v.boolean())}, handler: async (ctx, {personId, retry}): Promise<boolean> => {
  try {await ctx.runMutation(internal.peopleExplorer.rebuildOne, {personId}); return true;}
  catch {await ctx.runMutation(internal.peopleExplorer.recordFailure, {personId, ...(retry ? {retry} : {})}); return false;}
}});
export const refreshPeople = internalMutation({args: {personIds: v.array(v.id("persons"))}, handler: async (ctx, {personIds}) => {
  if (personIds.length > 100) throw new Error("Repair at most 100 people per call");
  await schedulePeople(ctx, {}, [...new Set(personIds)]);
  return {scheduled: new Set(personIds).size};
}});
export const failures = internalQuery({args: {cursor: v.union(v.string(), v.null())}, handler: (ctx, {cursor}) => ctx.db.query("peopleExplorerFailures").paginate({cursor, numItems: 100})});

export const projectionStep = internalMutation({args: {}, handler: async ctx => {
  const mediaReady = (await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "mediaPeople")).unique())?.complete;
  if (!mediaReady) throw new Error("Run media membership backfill first");
  const state = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerRows")).unique();
  if (state?.complete) return true;
  const result = await ctx.db.query("persons").paginate({cursor: state?.cursor ?? null, numItems: 5, maximumBytesRead: 100_000});
  for (const person of result.page) await refreshPerson(ctx, person._id);
  const value = {table: "peopleExplorerRows", cursor: result.continueCursor, complete: result.isDone && !await hasProjectionFailures(ctx)};
  if (state) await ctx.db.patch(state._id, value); else await ctx.db.insert("searchBuildState", value);
  return value.complete;
}});
export const nextBackfillPerson = internalQuery({args: {}, handler: async ctx => {
  const state = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerRows")).unique();
  const traversal = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerTraversal")).unique();
  if (state?.complete || traversal?.complete) return null;
  const result = await ctx.db.query("persons").paginate({cursor: state?.cursor ?? null, numItems: 1, maximumBytesRead: 100_000});
  return {personId: result.page[0]?._id, expectedCursor: state?.cursor ?? null, cursor: result.continueCursor, done: result.isDone};
}});
export const advanceBackfill = internalMutation({args: {expectedCursor: v.union(v.string(), v.null()), cursor: v.string(), done: v.boolean()}, handler: async (ctx, args) => {
  const state = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerRows")).unique();
  if ((state?.cursor ?? null) !== args.expectedCursor || state?.complete) return;
  const complete = args.done && !await hasProjectionFailures(ctx);
  const value = {table: "peopleExplorerRows", cursor: args.cursor, complete};
  if (state) await ctx.db.patch(state._id, value); else await ctx.db.insert("searchBuildState", value);
  if (args.done) {
    const traversal = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "peopleExplorerTraversal")).unique();
    const value = {table: "peopleExplorerTraversal", cursor: args.cursor, complete: true};
    if (traversal) await ctx.db.patch(traversal._id, value); else await ctx.db.insert("searchBuildState", value);
  }
}});
export const backfill = internalAction({args: {skipErrors: v.optional(v.boolean())}, handler: async (ctx, args): Promise<{complete: boolean; traversalComplete: boolean}> => {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && !await ctx.runMutation(internal.peopleExplorer.backfillStep, {})) { /* membership */ }
  while (Date.now() < deadline) {
    const next = await ctx.runQuery(internal.peopleExplorer.nextBackfillPerson, {});
    if (!next) break;
    if (next.personId) {
      const ok = await ctx.runAction(internal.peopleExplorer.refreshScheduled, {personId: next.personId});
      if (!ok && !args.skipErrors) throw new Error("Projection failed; inspect failures, repair it, or rerun backfill with skipErrors:true");
    }
    await ctx.runMutation(internal.peopleExplorer.advanceBackfill, {expectedCursor: next.expectedCursor, cursor: next.cursor, done: next.done});
  }
  const status = await ctx.runQuery(internal.peopleExplorer.backfillStatus, {});
  return {complete: status.complete, traversalComplete: status.traversalComplete};
}});
export const backfillStatus = internalQuery({args: {}, handler: async ctx => {
  const state = async (table: string) => (await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", table)).unique())?.complete ?? false;
  const mediaComplete = await state("mediaPeople"), peopleComplete = await state("peopleExplorerRows");
  return {complete: mediaComplete && peopleComplete, mediaComplete, peopleComplete, traversalComplete: peopleComplete || await state("peopleExplorerTraversal"), hasFailures: !!await hasProjectionFailures(ctx)};
}});

/** Guest evidence can affect existing people even when no person is moved.
 * Use the migration counts because deferred writes only track people and media. */
export async function scheduleAdoptedVault(ctx: MutationCtx, owner: string, perTable: Record<string, number>) {
  if (!EXPLORER_TABLES.some(table => perTable[table] > 0)) return;
  const ready = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "mediaPeople")).unique();
  if (ready?.complete) await scheduleJob(ctx, {kind: "owner", id: owner, owner, provisionals: true});
}

export async function applyExplorerChanges(ctx: MutationCtx, changes: ExplorerChange[], defer = false) {
  changes = changes.filter(affectsExplorer);
  if (!changes.length) return;
  const ready = (await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "mediaPeople")).unique())?.complete;
  if (!ready) return; // The subsequent complete backfill includes these writes.
  // Ownership changes must not leave a private display row in its former tree.
  for (const change of changes) if (change.table === "persons" && change.before && (!change.after || change.after.archivedAt !== undefined || change.before.vaultOwnerId !== change.after.vaultOwnerId)) {
    const row = await ctx.db.query("peopleExplorerRows").withIndex("by_person", q => q.eq("personId", change.before._id)).unique();
    // Guest adoption already queues a paged owner job. Removing every score
    // here adds three ranges/person and can exhaust the source retag mutation.
    // Other owner changes/archive/deletes retain synchronous removal.
    if (defer && change.before.vaultOwnerId?.startsWith("guest_") && change.after?.vaultOwnerId?.startsWith("user_")) {
      if (row) await ctx.db.delete(row._id); // migrateGuestVault clears the guest's list totals once.
    } else {
      if (row) await removeExplorerRow(ctx, row);
      await removeScore(ctx,String(change.before._id));
      if (!change.after || change.before.vaultOwnerId !== change.after.vaultOwnerId) await settlePersonPending(ctx, change.before._id, change.after && normalizeVaultOwnerId(change.after.vaultOwnerId));
    }
  }
  // A changed research state moves counts at once, even when the rest of the refresh has to wait.
  for (const {table, before, after} of changes) if (table === "persons" && before && after && after.archivedAt === undefined && before.researchStatus !== after.researchStatus && before.vaultOwnerId === after.vaultOwnerId) {
    const row = await ctx.db.query("peopleExplorerRows").withIndex("by_person", q => q.eq("personId", after._id)).unique();
    if (!row || row.researchStatus === after.researchStatus) continue;
    const listBucket = row.listBucket && after.researchStatus;
    await moveListCount(ctx, row.personId, countedAs(row), listBucket ? {vaultOwnerId: row.vaultOwnerId, bucket: listBucket} : null);
    await ctx.db.patch(row._id, {researchStatus: after.researchStatus, payload: {...row.payload, researchStatus: after.researchStatus}, ...(listBucket ? {listBucket} : {})});
  }
  if (defer) return; // Guest adoption queues one destination rebuild from its table counts.
  const extraJobs=new Map<string,DependencyJob>();
  const queueExtra=(job:DependencyJob)=>{extraJobs.set(dependencyKey(job),job);};
  for(const change of changes) for(const row of [change.before,change.after]) if(row) {
    if((change.table==="persons"&&change.before&&(!change.after||["fsId","archivedAt","vaultOwnerId"].some(k=>change.before[k]!==change.after[k])))||(change.table==="stories"&&row.personId&&(!change.before||!change.after||["personId","archivedAt","vaultOwnerId"].some(k=>change.before[k]!==change.after[k])))) queueExtra({kind:"provisional",id:String(change.table==="persons"?row._id:row.personId)});
    if(change.table==="provisionalRelatives"&&change.before&&(!change.after||change.before.vaultOwnerId!==change.after.vaultOwnerId||change.after.mergeState!=="provisional"))await removeScore(ctx,String(change.before._id));
    if(change.table==="provisionalRelatives") queueExtra({kind:"provisionalRow",id:String(row._id)});
    if (change.table === "historicalContext") {
      const owner = normalizeVaultOwnerId(row.vaultOwnerId);
      queueExtra(row.placeId ? {kind: "place", id: String(row.placeId), owner} : {kind: "owner", id: owner, owner});
    }
  }
  // Keep context discovery visible to the story reader from the first batch
  // through the last page. Provisional-only jobs don't affect the story index.
  const batches = new Map<string | undefined, DependencyJob[]>();
  for (const job of extraJobs.values()) {
    const jobs = batches.get(job.owner) ?? [];
    jobs.push(job);
    batches.set(job.owner, jobs);
  }
  for (const [owner, jobs] of batches) {
    for (let i = 0; i < jobs.length; i += 25)
      await scheduleJob(ctx, {kind: "batch", owner, id: JSON.stringify(jobs.slice(i, i + 25))});
  }
  const sourceCtx = ctx;
  ctx = {...ctx, db: budgetDb(ctx.db, 1000)};
  const ids = new Set<Doc<"persons">["_id"]>();
  const person = (id: any) => {if (id) {const key = ctx.db.normalizeId("persons", id); if (key) ids.add(key);}};
  const event = async (id: any) => {
    for (const link of await ctx.db.query("personEvents").withIndex("by_event", q => q.eq("eventId", id)).collect()) person(link.personId);
  };
  const link = async (row: any) => {
    if (row.targetType === "person") person(row.targetId);
    if (row.targetType === "event") {const id = ctx.db.normalizeId("events", row.targetId); if (id) await event(id);}
  };
  const citation = async (id: any) => {
    for (const row of await ctx.db.query("citationLinks").withIndex("by_citation", q => q.eq("citationId", id)).collect()) await link(row);
  };
  const personKey = async (row: any, key: string) => {
    const direct = ctx.db.normalizeId("persons", key); if (direct) person(direct);
    const owner = normalizeVaultOwnerId(row.vaultOwnerId);
    for (const p of await ctx.db.query("persons").withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", key)).collect()) person(p._id);
  };
  const deferred = new Map<string, DependencyJob>();
  const queue = (job: DependencyJob) => deferred.set(JSON.stringify(job), job);
  const queueChange = (change: ExplorerChange) => {
    for (const row of [change.before, change.after]) if (row) {
      const owner = normalizeVaultOwnerId(row.vaultOwnerId);
      if (change.table === "persons") person(row._id);
      else if (["personEvents","stories","researchChecks","researchTasks"].includes(change.table)) person(row.personId);
      else if(change.table==="relationships"){person(row.person1);person(row.person2);}
      else if(change.table==="provisionalRelatives")person(row.anchorPersonId);
      else if(change.table==="historicalContext")continue;
      else if (change.table === "media") for (const id of row.personIds) person(id);
      else if (change.table === "documents") {person(row.personId); queue({kind: "personKey", id: row.personId, owner});}
      else if (change.table === "importRuns") {person(row.personId); queue({kind: "personKey", id: row.personFsId, owner});}
      else if (change.table === "citationLinks") {
        if (row.targetType === "person") person(row.targetId);
        else if (row.targetType === "event") queue({kind: "event", id: row.targetId, owner});
      } else queue({kind: ({places: "place", sources: "source", citations: "citation", events: "event"} as Record<string,DependencyJob["kind"]>)[change.table], id: String(row._id), owner});
    }
  };
  for (const change of changes) {try {for (const row of [change.before, change.after]) {
    if (!row) continue;
    switch (change.table) {
      case "persons": person(row._id); break;
      case "personEvents": case "stories": case "researchChecks": case "researchTasks": person(row.personId); break;
      case "relationships": person(row.person1);person(row.person2);break;
      case "provisionalRelatives": person(row.anchorPersonId);break;
      case "historicalContext": break;
      case "media": for (const id of row.personIds) person(id); break;
      case "documents": await personKey(row, row.personId); break;
      case "importRuns": person(row.personId); await personKey(row, row.personFsId); break;
      case "events": await event(row._id); break;
      case "citationLinks": await link(row); break;
      case "citations": await citation(row._id); break;
      case "sources":
        for (const c of await ctx.db.query("citations").withIndex("by_source", q => q.eq("sourceId", row._id)).collect()) await citation(c._id);
        break;
      case "places":
        for (const p of await ctx.db.query("persons").withIndex("by_birth_place", q => q.eq("vaultOwnerId", normalizeVaultOwnerId(row.vaultOwnerId)).eq("birth.place.placeId", row._id)).collect()) person(p._id);
        for (const p of await ctx.db.query("persons").withIndex("by_death_place", q => q.eq("vaultOwnerId", normalizeVaultOwnerId(row.vaultOwnerId)).eq("death.place.placeId", row._id)).collect()) person(p._id);
        for (const e of await ctx.db.query("events").withIndex("by_place", q => q.eq("place.placeId", row._id)).collect()) await event(e._id);
        break;
    }
  }
  } catch {queueChange(change);}}
  for (const job of deferred.values()) await scheduleJob(sourceCtx, job);
  const pending: Doc<"persons">["_id"][] = [];
  let refreshed = 0;
  for (const id of ids) {
    if (refreshed >= 25) {pending.push(id); continue;}
    refreshed++;
    try {await refreshPerson(ctx, id);}
    catch {pending.push(id);}
  }
  if (pending.length) {
    // A batch can contain hundreds of people. Avoid a range read per ID
    // inside the source transaction, which has already spent its inline budget.
    const owners = new Set(changes.flatMap(change => [change.before, change.after]
      .filter(Boolean).map(row => normalizeVaultOwnerId(row.vaultOwnerId))));
    for (const owner of owners) {
      for (let i = 0; i < pending.length; i += 100)
        await scheduleJob(sourceCtx, {kind: "batch", owner, id: JSON.stringify({personIds: pending.slice(i, i + 100)})});
    }
  }
}
