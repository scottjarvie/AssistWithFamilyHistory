import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { listCursor, staleListCursor, type FacetCounts, type ListPosition, type ListSummary } from "../lib/collections/serverList";

/**
 * The order of a list somebody is reading, saved when it is opened so each later
 * page is one small read. It holds record ids and counts, never names or text:
 * every record is loaded again, with its ownership and archive checks, when its
 * page is shown. A saved order belongs to one vault and deletes itself.
 */
export const LIST_ORDER = { keepMs: 6 * 60 * 60 * 1000, pieceRows: 500, pieceChars: 200_000, batchChars: 2_000_000 };
/** A page stops after this many rows that turned out to be gone, and continues through its cursor. */
const ROWS_CHECKED = 400;

const piece = v.object({ at: v.number(), rows: v.string() });
export const save = internalMutation({ args: { vaultOwnerId: v.string(), key: v.string(), pieces: v.array(piece) }, handler: async (ctx, { vaultOwnerId, key, pieces }) => {
  for (const { at, rows } of pieces) await ctx.db.insert("listOrders", { vaultOwnerId, key, at, rows });
  if (pieces.some(({ at }) => at === 0)) await ctx.scheduler.runAfter(LIST_ORDER.keepMs, internal.listOrders.drop, { key });
} });
/** The piece that holds row `at`. */
export const read = internalQuery({ args: { vaultOwnerId: v.string(), key: v.string(), at: v.number() }, handler: async (ctx, { vaultOwnerId, key, at }) => {
  const found = await ctx.db.query("listOrders").withIndex("by_key", q => q.eq("key", key).lte("at", at)).order("desc").first();
  return found && found.vaultOwnerId === vaultOwnerId ? { at: found.at, rows: found.rows } : null;
} });
export const drop = internalMutation({ args: { key: v.string() }, handler: async (ctx, { key }) => {
  const pieces = await ctx.db.query("listOrders").withIndex("by_key", q => q.eq("key", key)).take(20);
  for (const row of pieces) await ctx.db.delete(row._id);
  if (pieces.length === 20) await ctx.scheduler.runAfter(0, internal.listOrders.drop, { key });
} });

type Ctx = Pick<ActionCtx, "runQuery" | "runMutation">;
async function saveOrder(ctx: Ctx, vaultOwnerId: string, rows: unknown[]) {
  const key = crypto.randomUUID(), pieces: { at: number; rows: string }[] = [];
  let at = 0, texts: string[] = [], chars = 0;
  const close = () => { if (texts.length) pieces.push({ at, rows: `[${texts.join(",")}]` }); at += texts.length; texts = []; chars = 0; };
  for (const row of rows) {
    const text = JSON.stringify(row);
    if (texts.length >= LIST_ORDER.pieceRows || chars + text.length > LIST_ORDER.pieceChars) close();
    texts.push(text); chars += text.length;
  }
  close();
  for (let from = 0; from < pieces.length;) {
    let to = from, size = 0;
    while (to < pieces.length && (to === from || size + pieces[to].rows.length <= LIST_ORDER.batchChars)) size += pieces[to++].rows.length;
    await ctx.runMutation(internal.listOrders.save, { vaultOwnerId, key, pieces: pieces.slice(from, to) });
    from = to;
  }
  return key;
}

/** What opening one part of a list found: its matches in their final order. */
export type OpenedList<Saved> = { rows: Saved[]; scanned: number; next: string | null; facets?: FacetCounts; updating?: boolean };
/**
 * One page of an ordered list. `open` reads and orders the collection and runs only
 * when a list, or the next part of a very large one, is opened. `show` loads rows
 * again by id. It may stop early, and says how many it checked; a row it leaves out
 * is taken off the matched total, and a row no longer in the collection (`removed`)
 * is also taken off the collection total.
 */
export async function readListPage<Saved, Shown>(ctx: Ctx, { vaultOwnerId, scope, position, mode, limit, open, show }: {
  /** Already authorized and normalized. */ vaultOwnerId: string;
  scope: unknown; position: ListPosition | null; mode: string; limit: number;
  open: (start: string | null) => Promise<OpenedList<Saved>>;
  show: (rows: Saved[], facets: FacetCounts) => Promise<{ page: Shown[]; checked: number; removed?: number }>;
}): Promise<ListSummary & { page: Shown[]; collectionTotal: number; facets: FacetCounts }> {
  const from = position ?? { start: null, saved: null, matched: 0, read: 0, mode };
  const facets = from.facets ?? {};
  let updating = from.updating;
  let rows: Saved[] = [], rowsAt = 0, { saved, matched, read } = from;
  if (!saved) {
    const opened = await open(from.start);
    updating ||= opened.updating;
    for (const [name, values] of Object.entries(opened.facets ?? {})) {
      const group = facets[name] ??= {};
      for (const [key, n] of Object.entries(values)) group[key] = (group[key] ?? 0) + n;
    }
    rows = opened.rows; matched += rows.length; read += opened.scanned;
    saved = { key: "", at: 0, size: rows.length, next: opened.next };
  }
  let { key, at } = saved;
  const { size, next } = saved, page: Shown[] = [], stop = at + ROWS_CHECKED;
  while (page.length < limit && at < size && at < stop) {
    if (at >= rowsAt + rows.length || at < rowsAt) {
      const found = await ctx.runQuery(internal.listOrders.read, { vaultOwnerId, key, at });
      if (!found) throw staleListCursor();
      rows = JSON.parse(found.rows) as Saved[]; rowsAt = found.at;
      if (at >= rowsAt + rows.length) throw staleListCursor();
    }
    const batch = rows.slice(at - rowsAt, at - rowsAt + Math.min(stop - at, limit - page.length)), shown = await show(batch, facets);
    if (shown.checked < 1 || shown.checked > batch.length || shown.page.length > shown.checked) throw staleListCursor();
    page.push(...shown.page); at += shown.checked;
    matched = Math.max(0, matched - (shown.checked - shown.page.length));
    read = Math.max(matched, read - (shown.removed ?? 0));
  }
  if (at < size && !key) key = await saveOrder(ctx, vaultOwnerId, rows);
  // A collection read in parts was never counted or ordered at one moment, even at its end.
  const checkedLimit = at >= stop && at < size && page.length < limit;
  const incomplete = from.start !== null || next !== null || checkedLimit ? "limit" as const : updating ? "updating" as const : undefined;
  const nextCursor = at < size ? listCursor(scope, { ...from, facets, updating, saved: { key, at, size, next }, matched, read })
    : next === null ? null : listCursor(scope, { start: next, facets, updating, saved: null, matched, read, mode: from.mode });
  return { page, facets, nextCursor, total: matched, totalIsExact: !incomplete, ...(incomplete ? { incomplete, refineRequired: incomplete === "limit" } : {}), collectionTotal: read };
}
