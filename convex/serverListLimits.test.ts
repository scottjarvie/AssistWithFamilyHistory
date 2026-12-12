import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import schema from "./schema";
import { LIST_SCAN } from "../lib/collections/serverList";
import { projectPeopleCollectionRow } from "../lib/vault/peopleCollection";

/**
 * Lists at and past their read limits, under Convex's enforced transaction
 * limits: a page must be right, or say that it is not whole.
 */
const modules = import.meta.glob("./**/*.ts");
const owner = "user_syntheticLimits", other = "user_syntheticNextDoor";
const scope = { vaultOwnerId: owner };
const at = (i: number) => 1_700_000_000_000 + i * 60_000;
const MiB16 = 16 * 1024 * 1024;

const defaults = { ...LIST_SCAN };
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 12, 12)); vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce"); vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://convex.test"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); Object.assign(LIST_SCAN, defaults); });

/** `largest.bytes` is the most any one list query read. */
function setup() {
  const largest = { bytes: 0 };
  const metered = (load: () => Promise<unknown>) => async () => Object.fromEntries(Object.entries(await load() as Record<string, unknown>).map(([name, value]) => {
    if (typeof value !== "function" || !("isQuery" in value) || !("isInternal" in value)) return [name, value];
    return [name, new Proxy(value, { get(target, key) {
      const own = Reflect.get(target, key);
      if (key !== "_handler") return own;
      return async (ctx: QueryCtx, args: unknown) => {
        const result = await (own as (ctx: QueryCtx, args: unknown) => Promise<unknown>)(ctx, args);
        largest.bytes = Math.max(largest.bytes, (await ctx.meta.getTransactionMetrics()).bytesRead.used);
        return result;
      };
    } })];
  }));
  const lists = ["peopleRecords", "placePages"];
  const t = convexTest({ schema, transactionLimits: true, modules: { ...modules, ...Object.fromEntries(lists.map(name => [`./${name}.ts`, metered(modules[`./${name}.ts`])])) } });
  return { t, largest, user: t.withIdentity({ subject: owner }) };
}
type Fixture = ReturnType<typeof setup>;
type Test = Fixture["t"];
type User = Fixture["user"];
async function build(t: Test) {
  while (!await t.mutation(internal.vaultCounts.backfillStep, {})) { /* resume */ }
}
async function inBatches(t: Test, size: number, batch: number, each: (db: MutationCtx["db"], i: number) => Promise<unknown>) {
  for (let start = 0; start < size; start += batch)
    await t.run(async ctx => { for (let i = start; i < Math.min(size, start + batch); i++) await each(ctx.db, i); });
}
type Page = { page: unknown[]; nextCursor: string | null; total: number; totalIsExact: boolean; incomplete?: string };
async function readAll<Result extends Page>(read: (cursor: string | null) => Promise<Result>) {
  const pages = [await read(null)];
  while (pages.at(-1)!.nextCursor !== null) {
    if (pages.length > 400) throw new Error("This list never ends");
    pages.push(await read(pages.at(-1)!.nextCursor));
  }
  return { pages, rows: pages.flatMap(page => page.page) as Result["page"] };
}
const person = (name: string, i: number) => ({ ...scope, name: { given: name, surname: "Finch" }, sex: "unknown" as const, living: false, researchStatus: "basic" as const, createdAt: 1, updatedAt: at(i) });
const story = (title: string, i: number) => ({ ...scope, title, content: "Synthetic", type: "biography" as const, status: "draft" as const, citationIds: [], generatedBy: "human" as const, createdAt: 1, updatedAt: at(i) });

describe("Places sorted by a count use every counter shard", () => {
  async function seed(count: number, shards: number) {
    const fixture = setup(), { t } = fixture;
    await build(t);
    const ids: Id<"places">[] = [];
    await inBatches(t, count, 50, async (db, i) => {
      const placeId = await db.insert("places", { ...scope, name: `Town ${i}`, fullName: `Town ${i}`, type: "city", createdAt: 1, updatedAt: 1 });
      ids.push(placeId);
      // The last place has 500, the first 100 and every other place one, so a partial count misorders them.
      const total = i === count - 1 ? 500 : i === 0 ? 100 : 1;
      for (let shard = 0; shard < shards; shard++) {
        const n = Math.floor(total / shards) + (shard < total % shards ? 1 : 0);
        await db.insert("placeCounterShards", { ...scope, placeId, shard, counts: { events: n, citations: n, media: n } });
      }
    });
    return { ...fixture, ids };
  }
  test("500 events come before 100, and the same for citations and media", async () => {
    const { user, ids } = await seed(130, 32);
    LIST_SCAN.pageRows = 40;
    for (const sort of ["events", "citations", "media"] as const) {
      const { pages, rows } = await readAll(cursor => user.action(api.vaultReads.getPlacesPage, { ...scope, sort, descending: true, cursor }));
      expect(rows.slice(0, 2).map(row => [row._id, row.stats[sort]])).toEqual([[ids.at(-1), 500], [ids[0], 100]]);
      expect(rows).toHaveLength(130);
      expect(pages.every(page => page.total === 130 && page.totalIsExact && !page.incomplete)).toBe(true);
    }
  }, 300_000);

  test("one place past the read limit stops the list claiming a whole order or total", async () => {
    const { user, ids } = await seed(13, 2);
    const read = () => readAll(cursor => user.action(api.vaultReads.getPlacesPage, { ...scope, sort: "events", descending: true, cursor }));
    Object.assign(LIST_SCAN, { pageRows: 4, maxRows: 14 });
    const within = await read();
    expect(within.pages[0]).toMatchObject({ total: 13, totalIsExact: true, collectionTotal: 13 });
    expect(within.rows[0]._id).toBe(ids.at(-1));
    LIST_SCAN.maxRows = 12;
    const past = await read();
    expect(past.pages.every(page => !page.totalIsExact && page.incomplete === "limit")).toBe(true);
    expect(past.pages[0]).toMatchObject({ total: 12, collectionTotal: 12 });
    expect(past.pages.at(-1)).toMatchObject({ total: 13, collectionTotal: 13, nextCursor: null });
    expect(new Set(past.rows.map(row => row._id)).size).toBe(13);
  }, 120_000);
});
test("a Places search past the read limit continues instead of hiding its match", async () => {
  const { t, user } = setup();
  await t.run(async ({ db }) => {
    for (let i = 0; i < 30; i++) // The match is the last place read.
      await db.insert("places", { ...scope, name: i === 29 ? "Needle" : `Town ${i}`, fullName: "Town", type: "city", createdAt: 1, updatedAt: 1 });
  });
  await build(t);
  Object.assign(LIST_SCAN, { maxRows: 12, pageRows: 6 });
  const places = (args: object) => readAll(cursor => user.action(api.vaultReads.getPlacesPage, { ...scope, ...args, cursor }));
  const found = await places({ search: "needle" });
  expect(found.pages[0]).toMatchObject({ page: [], total: 0, totalIsExact: false, incomplete: "limit", nextCursor: expect.any(String) });
  expect(found.rows).toHaveLength(1);
  for (const { pages, rows } of [await places({ sort: "name" }), await places({ descending: true })]) {
    expect(new Set(rows.map(row => row._id)).size).toBe(30);
    expect(pages.every(page => page.incomplete === "limit" && !page.totalIsExact)).toBe(true);
    expect(pages.at(-1)!.total).toBe(30);
  }
  expect((await places({})).pages[0]).toMatchObject({ total: 30, totalIsExact: true }); // A browse needs no scan.
}, 120_000);

describe("People before the projection exists", () => {
  async function all(user: User, args: object) {
    const rows = [];
    for (let cursor: string | null = null; ;) {
      const page: Awaited<ReturnType<typeof read>> = await read(user, args, cursor);
      rows.push(...page.page);
      if (page.isDone) return rows;
      cursor = page.continueCursor;
    }
  }
  const read = (user: User, args: object, cursor: string | null) => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, ...args, cursor });

  test("300 story drafts of 60,000 characters do not stop People opening", async () => {
    const { t, user, largest } = setup(), people: Id<"persons">[] = [];
    await t.run(async ({ db }) => { for (let i = 0; i < 60; i++) people.push(await db.insert("persons", person(`Person ${i}`, i))); });
    await inBatches(t, 300, 50, (db, i) => db.insert("stories", { ...story(`Draft ${i}`, i), personId: people[i % 60], content: "d".repeat(60_000) }));
    // What this list used to read in one transaction.
    await expect(t.query(internal.vault.getPeopleExplorer, scope)).rejects.toThrow();
    for (const [args, expected] of [[{}, 60], [{ search: "person 5" }, 11], [{ researchStatus: "basic" }, 60], [{ researchStatus: "complete" }, 0]] as const) {
      const rows = await all(user, args);
      expect(rows).toHaveLength(expected);
      expect(rows.every(row => row.stats.stories === 5)).toBe(true);
    }
    console.info("people from records, largest transaction in bytes", largest.bytes);
    expect(largest.bytes).toBeLessThan(MiB16 / 2);
  }, 300_000);

  test("rows built from records equal the original read: every count, place, import and date", async () => {
    const { t, user } = setup();
    await t.run(async ({ db }) => {
      const base = { ...scope, createdAt: 1, updatedAt: 1 };
      const place = (name: string, rest = {}) => db.insert("places", { ...base, name, fullName: `${name}, England`, type: "city", ...rest });
      const leeds = await place("Leeds"), york = await place("York"), gone = await place("Gone", { archivedAt: 1 });
      const abel = await db.insert("persons", { ...person("Abel", 5), fsId: "ABCD-123", birth: { date: { original: "about 1790", year: 1790 }, place: { original: "Leeds", placeId: leeds } }, death: { date: { original: "spring 1850" }, place: { original: "Gone", placeId: gone } } });
      await db.insert("persons", { ...person("Zed", 5), livingStatusUnknown: true }); // Same moment as Abel: creation order settles it.
      const neighbor = await db.insert("persons", { ...person("Neighbor", 9), vaultOwnerId: other });
      const event = { ...base, type: "census" as const, place: { original: "York", placeId: york } };
      const seen = await db.insert("events", event), hidden = await db.insert("events", { ...event, archivedAt: 1 });
      for (const eventId of [seen, hidden]) await db.insert("personEvents", { ...scope, personId: abel, eventId, role: "primary", createdAt: 1 });
      const source = await db.insert("sources", { ...base, title: "Register", type: "other" }), dropped = await db.insert("sources", { ...base, title: "Dropped", type: "other", archivedAt: 1 });
      for (const [sourceId, targetType, targetId] of [[source, "person", abel], [source, "event", seen], [dropped, "person", abel], [source, "event", hidden], [source, "place", leeds]] as const) {
        const citationId = await db.insert("citations", { ...base, sourceId, confidence: "high", isEvidence: true });
        await db.insert("citationLinks", { ...scope, citationId, targetType, targetId: String(targetId), createdAt: 1 });
      }
      await db.insert("documents", { ...base, personId: "ABCD-123", type: "PS", title: "Sheet", contentMarkdown: "", contentText: "" });
      await db.insert("stories", { ...story("Mine", 1), personId: abel });
      await db.insert("stories", { ...story("Theirs", 1), vaultOwnerId: other, personId: neighbor });
    });
    const original = async (search?: string) => (await t.query(internal.vault.getPeopleExplorer, { ...scope, search })).map(projectPeopleCollectionRow);
    const before = await original();
    expect(before.map(row => row.displayName)).toEqual(["Abel Finch", "Zed Finch"]);
    expect(before[0].stats).toMatchObject({ sources: 1, documents: 1, stories: 1 });
    expect(await all(user, {})).toEqual(before);
    for (const search of ["york", "leeds", "ABCD-123", "spring 1850", "gone", "neighbor"])
      expect(await all(user, { search }), search).toEqual(await original(search));
  }, 60_000);

  test("no source table is ever cut short, so the only match past a full scan page is found", async () => {
    const { t, user } = setup();
    Object.assign(LIST_SCAN, { maxRows: 12, pageRows: 6 });
    await t.run(async ({ db }) => { for (let i = 0; i < 13; i++) await db.insert("persons", person(i === 12 ? "Needle" : `Person ${i}`, 0)); });
    const page = await read(user, { search: "needle" }, null);
    expect(page.page.map(row => row.displayName)).toEqual(["Needle Finch"]);
    expect(page.isDone).toBe(true);
    expect(await all(user, {})).toHaveLength(13);
  });
});
