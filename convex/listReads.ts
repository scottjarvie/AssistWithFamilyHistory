import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { LIST_BUILDS, type ListBuild } from "./listCounters";
import { countExplorerRow, FAILURES_PER_READ, markPersonPending } from "./peopleExplorer";
import { countQueueItem } from "./queue";
import { SEARCH_TABLES } from "./searchWrites";
import { syncStoryRow } from "./storyList";

/**
 * Fills the list read models for rows saved before they existed. Every normal
 * write already maintains them, each row records that it was counted, and the
 * cursor commits with its page: stopping, repeating or racing a live edit is safe.
 * Lists count from source rows until their own build completes.
 *
 * The AI search index comes first. Without it a search only sees each table's
 * newest records, so this rollout is not finished until search is complete too.
 */
const BUILDS = Object.keys(LIST_BUILDS) as ListBuild[];
const buildState = (ctx: Pick<MutationCtx, "db">, list: ListBuild) =>
  ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", LIST_BUILDS[list])).unique();

async function fillPage(ctx: MutationCtx, list: ListBuild, cursor: string | null) {
  const page = { cursor, numItems: 25, maximumBytesRead: 1_000_000 };
  if (list === "peopleWork") {
    // Marking a failure reads its person, and that record can be almost 1 MiB.
    const result = await ctx.db.query("peopleExplorerFailures").paginate({ ...page, numItems: FAILURES_PER_READ });
    for (const failure of result.page) await markPersonPending(ctx, failure.personId);
    return result;
  }
  if (list === "people") {
    const result = await ctx.db.query("peopleExplorerRows").paginate(page);
    for (const row of result.page) await countExplorerRow(ctx, row);
    return result;
  }
  if (list === "queue") {
    const result = await ctx.db.query("queueItems").paginate(page);
    for (const item of result.page) await countQueueItem(ctx, item);
    return result;
  }
  const result = await ctx.db.query("stories").paginate(page);
  const people = new Set<NonNullable<typeof result.page[number]["personId"]>>();
  for (const story of result.page) {
    await syncStoryRow(ctx, story._id, story);
    const row = await ctx.db.query("storyListRows").withIndex("by_story", q => q.eq("storyId", story._id)).unique();
    if (row?.personId && !row.facts) people.add(row.personId);
  }
  // A person without current story facts is refreshed in their own transaction.
  for (const personId of people) await ctx.scheduler.runAfter(0, internal.peopleExplorer.refreshScheduled, { personId });
  return result;
}

async function searchReady(ctx: { db: QueryCtx["db"] }) {
  for (const table of SEARCH_TABLES) {
    if (!(await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", table)).unique())?.complete) return table;
  }
  return true;
}
/** One bounded page of the first unfinished part. True once search and every list are built. */
export const step = internalMutation({ args: {}, handler: async (ctx): Promise<boolean> => {
  const search = await searchReady(ctx);
  if (search !== true) {
    await ctx.runMutation(internal.searchBackfill.step, { table: search });
    return false;
  }
  for (const list of BUILDS) {
    const state = await buildState(ctx, list);
    if (state?.complete) continue;
    const result = await fillPage(ctx, list, state?.cursor ?? null);
    const value = { table: LIST_BUILDS[list], cursor: result.isDone ? null : result.continueCursor, complete: result.isDone };
    if (state) await ctx.db.replace(state._id, value); else await ctx.db.insert("searchBuildState", value);
    return result.isDone && list === BUILDS.at(-1);
  }
  return true;
} });
/** Run until it returns complete: true. Each run stops itself after 90 seconds. */
export const backfill = internalAction({ args: {}, handler: async (ctx): Promise<{ complete: boolean }> => {
  const until = Date.now() + 90_000;
  do { if (await ctx.runMutation(internal.listReads.step, {})) return { complete: true }; } while (Date.now() < until);
  return { complete: false };
} });
export const status = internalQuery({ args: {}, handler: async (ctx): Promise<Record<ListBuild | "search", boolean>> => {
  const states = await Promise.all(BUILDS.map(async list => [list, !!(await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", LIST_BUILDS[list])).unique())?.complete] as const));
  return { search: await searchReady(ctx) === true, ...Object.fromEntries(states) as Record<ListBuild, boolean> };
} });
