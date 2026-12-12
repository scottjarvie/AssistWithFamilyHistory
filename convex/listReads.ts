import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { LIST_BUILDS, type ListBuild } from "./listCounters";
import { countExplorerRow, markPersonPending } from "./peopleExplorer";
import { countQueueItem } from "./queue";
import { syncStoryRow } from "./storyList";

/**
 * Fills the list read models for rows saved before they existed. Every normal
 * write already maintains them, each row records that it was counted, and the
 * cursor commits with its page: stopping, repeating or racing a live edit is safe.
 * Lists count from source rows until their own build completes.
 */
const BUILDS = Object.keys(LIST_BUILDS) as ListBuild[];
const buildState = (ctx: Pick<MutationCtx, "db">, list: ListBuild) =>
  ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", LIST_BUILDS[list])).unique();

async function fillPage(ctx: MutationCtx, list: ListBuild, cursor: string | null) {
  const page = { cursor, numItems: 25, maximumBytesRead: 1_000_000 };
  if (list === "peopleWork") {
    const result = await ctx.db.query("peopleExplorerFailures").paginate(page);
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

/** One bounded page of the first unfinished list. True once every list is built. */
export const step = internalMutation({ args: {}, handler: async (ctx): Promise<boolean> => {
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
export const status = internalQuery({ args: {}, handler: async (ctx): Promise<Record<ListBuild, boolean>> => {
  const states = await Promise.all(BUILDS.map(async list => [list, !!(await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", LIST_BUILDS[list])).unique())?.complete] as const));
  return Object.fromEntries(states) as Record<ListBuild, boolean>;
} });
