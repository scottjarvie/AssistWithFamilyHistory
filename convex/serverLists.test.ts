import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import schema from "./schema";
import { applyExplorerChanges, type ExplorerChange } from "./peopleExplorer";
import { withSearchWrites } from "./searchWrites";
import { projectPlaceRow } from "../lib/vault/collectionRows";

/**
 * Parity: the server-sorted list is compared with the full scan it replaced. The expected
 * rows are read whole from the source tables, then filtered and sorted with the
 * rules the pages used to run in the browser.
 */
const modules = import.meta.glob("./**/*.ts");
const owner = "user_syntheticLists", other = "user_syntheticNeighbor";
const scope = { vaultOwnerId: owner };
const at = (i: number) => 1_700_000_000_000 + i * 60_000;
const pick = <T,>(values: readonly T[], i: number) => values[(i * 7 + Math.floor(i / 3)) % values.length];

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 12, 12)); vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce"); vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://convex.test"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

type Cost = { transactions: number; queries: number; rows: number; largest: number };
/** Runs under Convex's real transaction limits and counts what each internal query reads. */
function setup() {
  const cost: Cost = { transactions: 0, queries: 0, rows: 0, largest: 0 };
  const metered = (load: () => Promise<unknown>) => async () => Object.fromEntries(Object.entries(await load() as Record<string, unknown>).map(([name, value]) => {
    if (typeof value !== "function" || !("isQuery" in value) || !("isInternal" in value)) return [name, value];
    return [name, new Proxy(value, { get(target, key) {
      const own = Reflect.get(target, key);
      if (key !== "_handler") return own;
      return async (ctx: QueryCtx, args: unknown) => {
        const result = await (own as (ctx: QueryCtx, args: unknown) => Promise<unknown>)(ctx, args);
        const used = await ctx.meta.getTransactionMetrics();
        cost.transactions++; cost.queries += used.databaseQueries.used; cost.rows += used.documentsRead.used;
        cost.largest = Math.max(cost.largest, used.databaseQueries.used);
        return result;
      };
    } })];
  }));
  const lists = ["placePages"];
  const t = convexTest({ schema, transactionLimits: true, modules: { ...modules, ...Object.fromEntries(lists.map(name => [`./${name}.ts`, metered(modules[`./${name}.ts`])])) } });
  const measure = async <T,>(read: () => Promise<T>) => {
    Object.assign(cost, { transactions: 0, queries: 0, rows: 0, largest: 0 });
    return { result: await read(), cost: { ...cost } };
  };
  return { t, measure, user: t.withIdentity({ subject: owner }), stranger: t.withIdentity({ subject: other }) };
}
type Fixture = ReturnType<typeof setup>;
type Test = Fixture["t"];
const settle = (t: Test) => t.finishAllScheduledFunctions(() => vi.runAllTimers());
/** The same tracked writer every real mutation uses. */
async function write(t: Test, change: (db: MutationCtx["db"]) => Promise<unknown>) {
  await t.run(async ctx => {
    const changes: ExplorerChange[] = [];
    await change(withSearchWrites(ctx, changes).db);
    await applyExplorerChanges(ctx, changes);
  });
  await settle(t);
}
async function buildProjections(t: Test) {
  while (!await t.mutation(internal.peopleExplorer.backfillStep, {})) { /* resume */ }
  while (!await t.mutation(internal.peopleExplorer.projectionStep, {})) { /* resume */ }
  while (!await t.mutation(internal.vaultCounts.backfillStep, {})) { /* resume */ }
}

type Page<Row> = { page: Row[]; nextCursor: string | null; continueCursor: string; isDone: boolean; total: number; totalIsExact: boolean };
/** Follow nextCursor to the end. Every page must repeat the same exact total. */
async function readAll<Result extends Page<unknown>>(read: (cursor: string | null) => Promise<Result>, limit: number) {
  const rows: Result["page"] = [];
  const first = await read(null);
  for (let result = first, pages = 1; ; pages++) {
    expect(result.page.length).toBeLessThanOrEqual(limit);
    expect([result.total, result.totalIsExact]).toEqual([first.total, true]);
    expect([result.isDone, result.continueCursor]).toEqual([result.nextCursor === null, result.nextCursor ?? ""]);
    rows.push(...result.page);
    if (result.nextCursor === null || pages > 100) break;
    result = await read(result.nextCursor);
  }
  expect(rows).toHaveLength(first.total);
  return { rows, first };
}
/** The comparison the pages used on loaded rows, including its tie break. */
function oldSort<Row>(rows: Row[], id: (row: Row) => string, value: ((row: Row) => string | number) | undefined, descending = false) {
  if (!value) return descending ? [...rows].reverse() : rows;
  return [...rows].sort((a, b) => {
    const left = value(a), right = value(b);
    const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true });
    return (descending ? -order : order) || (id(a) < id(b) ? -1 : 1);
  });
}
const STALE = /list changed while you were reading/;

const given = ["Åsa", "Abel", "éloise", "Eli", "Person 2", "Person 10", "Zed", "abel", "O'Brien", "Mary-Ann"];
async function seedVault(t: Test, size: number) {
  return t.run(async ({ db }) => {
    const base = { ...scope, createdAt: 1 }, places: Id<"places">[] = [];
    for (let i = 0; i < size; i++) {
      const placeId = await db.insert("places", { ...base, name: `Town ${i}`, fullName: `${pick(given, i)} Town ${i}, ${pick(["Leeds", "Whitby", "York"], i)}`, type: pick(["parish", "city", "county"] as const, i), updatedAt: at(i) });
      places.push(placeId);
      for (let n = 0; n < i % 4; n++) {
        await db.insert("events", { ...base, updatedAt: 1, type: "census", place: { original: "Town", placeId: places[i % 13] } });
        const sourceId = await db.insert("sources", { ...base, updatedAt: 1, title: "Invented register", type: "other" });
        const citationId = await db.insert("citations", { ...base, updatedAt: 1, sourceId, confidence: "high", isEvidence: true });
        await db.insert("citationLinks", { ...scope, citationId, targetType: "place", targetId: String(placeId), createdAt: 1 });
      }
    }
    // An archived record and another vault's record match every search but must never appear or be counted.
    for (const vaultOwnerId of [owner, other])
      await db.insert("places", { vaultOwnerId, createdAt: 1, updatedAt: at(9999), ...(vaultOwnerId === owner ? { archivedAt: 1 } : {}), name: "Hidden", fullName: "Hidden Town, Leeds", type: "city" });
    return { places };
  });
}

describe("Places", () => {
  const sorts = ["name", "kind", "events", "citations", "media"] as const;
  const cases: { search?: string; sort?: typeof sorts[number]; descending?: boolean }[] = [
    {}, { descending: true }, { search: "LEEDS" }, { search: " town 1" }, { search: "nowhere" }, { search: "york", sort: "events", descending: true },
    ...sorts.flatMap(sort => [{ sort }, { sort, descending: true }]),
  ];
  async function parity({ t, user }: Fixture) {
    const [places, events, links] = await t.run(({ db }) => Promise.all([db.query("places").collect(), db.query("events").collect(), db.query("citationLinks").collect()]));
    const records = places.filter(p => p.vaultOwnerId === owner && p.archivedAt === undefined);
    const everywhere = records.map(p => projectPlaceRow({ _id: p._id, name: p.name, fullName: p.fullName, type: p.type, stats: {
      events: events.filter(e => e.place?.placeId === p._id).length, citations: links.filter(l => l.targetId === p._id).length, media: 0,
    } }));
    const names = new Map(records.map(p => [String(p._id), `${p.name} ${p.fullName}`.toLowerCase()]));
    for (const args of cases) {
      const needle = args.search?.trim().toLowerCase(), { sort } = args;
      const matching = everywhere.filter(p => !needle || names.get(p.id)!.includes(needle));
      const { rows, first } = await readAll(cursor => user.action(api.vaultReads.getPlacesPage, { ...scope, ...args, cursor }), 50);
      expect(rows.map(projectPlaceRow), JSON.stringify(args)).toEqual(oldSort(matching, p => p.id, sort && (p => p[sort]), args.descending));
      expect(first.collectionTotal).toBe(everywhere.length);
    }
  }
  test("every search and sort matches the full scan before and after the counters exist", async () => {
    const fixture = setup(), { t, user, stranger, measure } = fixture;
    const { places } = await seedVault(t, 120);
    await parity(fixture);
    await buildProjections(t);
    await parity(fixture);
    const browse = await measure(() => user.action(api.vaultReads.getPlacesPage, { ...scope, cursor: null }));
    const search = await measure(() => user.action(api.vaultReads.getPlacesPage, { ...scope, cursor: null, search: "leeds", sort: "events" }));
    console.info("server lists: places", { browse: browse.cost, search: search.cost });
    expect(browse.cost.transactions).toBe(1);
    await write(t, db => db.patch(places[2], { archivedAt: 5 }));
    await write(t, db => db.delete(places[100]));
    await parity(fixture);
    await write(t, db => db.patch(places[2], { archivedAt: undefined, fullName: "Moved to Leeds" }));
    await parity(fixture);
    const sorted = await user.action(api.vaultReads.getPlacesPage, { ...scope, cursor: null, sort: "name" });
    await expect(user.action(api.vaultReads.getPlacesPage, { ...scope, cursor: sorted.nextCursor })).rejects.toThrow(STALE);
    await expect(stranger.action(api.vaultReads.getPlacesPage, { ...scope, cursor: null, search: "leeds" })).rejects.toThrow();
  }, 300_000);
});
