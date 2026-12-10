import { v } from "convex/values";
// The backfill writes search fields directly to avoid refreshing unrelated vault projections.
import { internalMutation, internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { SEARCH_TABLES, SEARCH_TEXT_REVISIONS, searchFields, type SearchTable } from "./searchWrites";

function progressKey(table: SearchTable) {
  const revision = SEARCH_TEXT_REVISIONS[table];
  return revision === undefined ? table : `${table}:text-v${revision}`;
}

export const step = internalMutation({
  args: { table: v.union(...SEARCH_TABLES.map(t => v.literal(t))) },
  handler: async (ctx, { table }) => {
    const key = progressKey(table);
    const state = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", key)).unique();
    if (state?.complete) return true;
    const page = await ctx.db.query(table).paginate({
      cursor: state?.cursor ?? null, numItems: 200, maximumBytesRead: 1_000_000,
    });
    for (const row of page.page) {
      const fields = searchFields(table, row);
      if (row.searchText !== fields.searchText || (table === "persons" && (!("nameGivenKey" in row) || row.nameGivenKey !== fields.nameGivenKey))) await ctx.db.patch(row._id, fields);
    }
    const value = { table: key, cursor: page.continueCursor, complete: page.isDone };
    if (state) await ctx.db.patch(state._id, value);
    else await ctx.db.insert("searchBuildState", value);
    // Existing tables keep their index-ready marker during the rebuild.
    if (page.isDone && key !== table) {
      const ready = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", table)).unique();
      if (!ready?.complete) {
        const completed = { table, cursor: page.continueCursor, complete: true };
        if (ready) await ctx.db.patch(ready._id, completed);
        else await ctx.db.insert("searchBuildState", completed);
      }
    }
    return page.isDone;
  },
});
/** Restartable, internal, and writes only derived search text and progress. */
export const run = internalAction({
  args: { revisedOnly: v.optional(v.boolean()) },
  handler: async (ctx, { revisedOnly }): Promise<{ complete: boolean }> => {
    const deadline = Date.now() + 2 * 60 * 1000;
    for (const table of SEARCH_TABLES) {
      if (revisedOnly && SEARCH_TEXT_REVISIONS[table] === undefined) continue;
      // Bound an action; rerun to resume if an exceptionally large vault needs more.
      for (let i = 0; i < 10000; i++) {
        if (Date.now() >= deadline) return { complete: false };
        const done: boolean = await ctx.runMutation(internal.searchBackfill.step, { table });
        if (done) break;
        if (i === 9999) return { complete: false };
      }
    }
    return { complete: true };
  },
});

export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    const tables = await Promise.all(SEARCH_TABLES.map(async table => {
      const state = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", progressKey(table))).unique();
      return { table, complete: state?.complete === true };
    }));
    return { complete: tables.every(t => t.complete), tables };
  },
});
