import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import schema from "./schema";
import { readPlacePage } from "./placePages";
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

/** `largest.bytes` is the most any one list query read. `read` counts the documents all of them read. */
function setup() {
  const largest = { bytes: 0 }, read = { documents: 0 };
  const metered = (load: () => Promise<unknown>) => async () => Object.fromEntries(Object.entries(await load() as Record<string, unknown>).map(([name, value]) => {
    if (typeof value !== "function" || !("isQuery" in value) || !("isInternal" in value)) return [name, value];
    return [name, new Proxy(value, { get(target, key) {
      const own = Reflect.get(target, key);
      if (key !== "_handler") return own;
      return async (ctx: QueryCtx, args: unknown) => {
        const result = await (own as (ctx: QueryCtx, args: unknown) => Promise<unknown>)(ctx, args);
        const used = await ctx.meta.getTransactionMetrics();
        largest.bytes = Math.max(largest.bytes, used.bytesRead.used); read.documents += used.documentsRead.used;
        return result;
      };
    } })];
  }));
  const lists = ["peopleRecords", "placePages", "peopleExplorer", "listOrders"];
  const t = convexTest({ schema, transactionLimits: true, modules: { ...modules, ...Object.fromEntries(lists.map(name => [`./${name}.ts`, metered(modules[`./${name}.ts`])])) } });
  /** The result, with how many documents it took. */
  const documents = async <T,>(run: () => Promise<T>) => { read.documents = 0; const result = await run(); return { result, documents: read.documents }; };
  return { t, largest, documents, user: t.withIdentity({ subject: owner }) };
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

const town = (name: string, rest = {}) => ({ ...scope, name, fullName: name, type: "city" as const, createdAt: 1, updatedAt: 1, ...rest });
const photo = (title: string, rest = {}) => ({ ...scope, title, type: "photo" as const, personIds: [], createdAt: 1, updatedAt: 1, ...rest });
type PlacesArgs = { search?: string; sort?: "name" | "kind" | "events" | "citations" | "media"; descending?: boolean };
const placesPage = (user: User, args: PlacesArgs, cursor: string | null) => user.action(api.vaultReads.getPlacesPage, { ...scope, ...args, cursor });
const peoplePage = (user: User, cursor: string | null, args = {}) => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, ...args, cursor });
const STALE = /list changed while you were reading/;

describe("Places with large records stay inside the byte limit", () => {
  test("60 places with 350 KB notes can be searched, sorted and read to the end", async () => {
    const { t, user, largest } = setup();
    await build(t);
    await inBatches(t, 60, 10, (db, i) => db.insert("places", town(`Town ${i}`, { notes: "n".repeat(350_000) })));
    for (const args of [{ search: "town" }, { sort: "name" }, { descending: true }, { sort: "events" }, {}] as PlacesArgs[]) {
      const { pages, rows } = await readAll(cursor => placesPage(user, args, cursor));
      expect(new Set(rows.map(row => row._id)).size, JSON.stringify(args)).toBe(60);
      expect(pages[0].mediaMode).toBe("explicit");
      // Nothing maintained counts for rows a test inserts, so the browse total is not checked here.
      if (Object.keys(args).length) expect(pages.every(page => page.total === 60 && page.totalIsExact)).toBe(true);
    }
    console.info("places with large notes, largest transaction in bytes", largest.bytes);
    expect(largest.bytes).toBeLessThan(MiB16 / 2);
  }, 300_000);

  test("before the counters, 300 media with 60 KB transcripts do not stop any order", async () => {
    const { t, user, largest } = setup();
    await t.run(async ({ db }) => { for (const name of ["Leeds", "York", "Whitby"]) await db.insert("places", town(name)); });
    await inBatches(t, 300, 50, (db, i) => db.insert("media", photo(i % 3 ? "View of York" : "Leeds and York", { transcript: "w".repeat(60_000) })));
    for (const args of [{ search: "e" }, { sort: "media", descending: true }, { sort: "name" }, {}] as PlacesArgs[]) {
      const { rows, pages } = await readAll(cursor => placesPage(user, args, cursor));
      const media = Object.fromEntries(rows.map(row => [row.name, row.stats.media]));
      expect(media, JSON.stringify(args)).toEqual(args.search ? { Leeds: 100 } : { Leeds: 100, York: 300, Whitby: 0 });
      expect(pages.every(page => page.totalIsExact && page.mediaMode === "mentions")).toBe(true);
      if (args.sort === "media") expect(rows.map(row => row.name)).toEqual(["York", "Leeds", "Whitby"]);
    }
    console.info("places before counters, largest transaction in bytes", largest.bytes);
    expect(largest.bytes).toBeLessThan(MiB16 / 2);
  }, 300_000);
});

describe("Later pages do a small, fixed amount of work", () => {
  test("5,000 places: page one reads them all, every later page only its own", async () => {
    const { t, user, documents } = setup();
    await build(t);
    await inBatches(t, 5_000, 1_000, (db, i) => db.insert("places", town(`Town ${i}`)));
    for (const args of [{ sort: "name" }, { search: "town" }] as PlacesArgs[]) {
      const first = await documents(() => placesPage(user, args, null));
      const second = await documents(() => placesPage(user, args, first.result.nextCursor));
      const third = await documents(() => placesPage(user, args, second.result.nextCursor));
      console.info("5,000 places, documents read by pages 1, 2 and 3", args, first.documents, second.documents, third.documents);
      expect(first.documents).toBeGreaterThanOrEqual(5_000);
      expect(Math.max(second.documents, third.documents)).toBeLessThan(120);
      expect([first, second, third].map(({ result }) => [result.page.length, result.total, result.totalIsExact])).toEqual(Array(3).fill([50, 5_000, true]));
      expect(new Set([first, second, third].flatMap(({ result }) => result.page.map(row => row._id))).size).toBe(150);
    }
  }, 600_000);

  test("5,000 people before the projection: the same", async () => {
    const { t, user, documents } = setup();
    await inBatches(t, 5_000, 1_000, (db, i) => db.insert("persons", person(`Person ${i}`, i)));
    const first = await documents(() => peoplePage(user, null));
    const second = await documents(() => peoplePage(user, first.result.continueCursor));
    console.info("5,000 people, documents read by pages 1 and 2", first.documents, second.documents);
    expect(first.documents).toBeGreaterThanOrEqual(5_000);
    expect(second.documents).toBeLessThan(120);
    expect([...first.result.page, ...second.result.page].map(row => row.displayName)).toEqual(Array.from({ length: 100 }, (_, i) => `Person ${4_999 - i} Finch`));
  }, 600_000);
});

describe("An edit between two pages never hides or repeats a place", () => {
  test("in a vault read in parts, archiving a shown match leaves every other match reachable", async () => {
    const { t, user } = setup();
    Object.assign(LIST_SCAN, { maxRows: 100, pageRows: 25 });
    await build(t);
    const ids: Id<"places">[] = [];
    // 60 matches in the first part, then a long stretch without any, then Albany.
    await inBatches(t, 130, 130, async (db, i) => ids.push(await db.insert("places", town(i === 129 ? "Match Albany" : i < 60 ? `Match ${i}` : `Other ${i}`))));
    for (const sort of [undefined, "name"] as const) {
      const first = await placesPage(user, { search: "match", sort }, null);
      expect(first).toMatchObject({ total: 60, totalIsExact: false, incomplete: "limit" });
      const shown = first.page[10]._id;
      await t.run(({ db }) => db.patch(shown, { archivedAt: 1 }));
      const rest = await readAll(cursor => placesPage(user, { search: "match", sort }, cursor ?? first.nextCursor));
      const seen = [...first.page, ...rest.rows].map(row => row._id);
      expect(seen).toHaveLength(61);
      expect(new Set(seen)).toEqual(new Set([...ids.slice(0, 60), ids[129]]));
      expect(rest.rows.at(-1)!.name).toBe("Match Albany");
      expect(rest.pages.at(-1)).toMatchObject({ total: 61, totalIsExact: false });
      await t.run(({ db }) => db.patch(shown, { archivedAt: undefined }));
    }
  }, 120_000);

  test("a match archived or renamed while the page is being made leaves the rows and the total agreeing", async () => {
    const { t } = setup();
    await build(t);
    const [only] = await t.run(async ({ db }) => [await db.insert("places", town("Albany")), await db.insert("places", town("York"))]);
    for (const change of [{ archivedAt: 1 }, { archivedAt: undefined, name: "Renamed", fullName: "Renamed" }]) {
      const runQuery = async (reference: never, args: never) => {
        if (getFunctionName(reference) === "placePages:rows") await t.run(({ db }) => db.patch(only, change));
        return t.query(reference, args);
      };
      const page = await readPlacePage({ runQuery: runQuery as never, runMutation: t.mutation as never }, { ...scope, search: "albany", cursor: null });
      expect(page).toMatchObject({ page: [], nextCursor: null, total: 0, collectionTotal: change.archivedAt ? 1 : 2, totalIsExact: true });
      await t.run(({ db }) => db.patch(only, { archivedAt: undefined, name: "Albany", fullName: "Albany" }));
    }
  });

  test("a match archived before its page is taken off the total, and the pages still meet", async () => {
    const { t, user } = setup();
    await build(t);
    const ids: Id<"places">[] = [];
    await inBatches(t, 120, 120, async (db, i) => ids.push(await db.insert("places", town(`Town ${i}`))));
    const first = await placesPage(user, { sort: "name" }, null);
    await t.run(async ({ db }) => { for (const i of [3, 60, 61]) await db.patch(ids[i], { archivedAt: 1 }); await db.insert("places", town("Town 0 added")); });
    const rest = await readAll(cursor => placesPage(user, { sort: "name" }, cursor ?? first.nextCursor));
    expect([...first.page, ...rest.rows].map(row => row._id)).toEqual(ids.filter((_, i) => i !== 60 && i !== 61));
    expect(rest.pages.at(-1)).toMatchObject({ total: 118, collectionTotal: 118, totalIsExact: true });
  });

  test("archiving, deleting or moving an unseen place updates both totals, while renaming out of a search preserves collectionTotal", async () => {
    const unfiltered = setup();
    await build(unfiltered.t);
    const ids: Id<"places">[] = [];
    await inBatches(unfiltered.t, 51, 51, async (db, i) => ids.push(await db.insert("places", town(`Place ${String(i).padStart(2, "0")}`))));
    const first = await placesPage(unfiltered.user, { sort: "name" }, null);
    expect(first).toMatchObject({ total: 51, collectionTotal: 51, totalIsExact: true });
    expect(first.page).toHaveLength(50);
    await unfiltered.t.run(({ db }) => db.patch(ids[50], { archivedAt: 1 }));
    expect(await placesPage(unfiltered.user, { sort: "name" }, first.nextCursor))
      .toMatchObject({ page: [], total: 50, collectionTotal: 50, totalIsExact: true, nextCursor: null });
    await unfiltered.t.run(({ db }) => db.patch(ids[50], { archivedAt: undefined, vaultOwnerId: other }));
    expect(await placesPage(unfiltered.user, { sort: "name" }, first.nextCursor))
      .toMatchObject({ page: [], total: 50, collectionTotal: 50, totalIsExact: true, nextCursor: null });
    await unfiltered.t.run(({ db }) => db.delete(ids[50]));
    expect(await placesPage(unfiltered.user, { sort: "name" }, first.nextCursor))
      .toMatchObject({ page: [], total: 50, collectionTotal: 50, totalIsExact: true, nextCursor: null });

    const filtered = setup();
    await build(filtered.t);
    const matchIds: Id<"places">[] = [];
    await filtered.t.run(async ({ db }) => {
      for (let i = 0; i < 51; i++) matchIds.push(await db.insert("places", town(`Match ${String(i).padStart(2, "0")}`)));
      await db.insert("places", town("Other"));
    });
    const searchedFirst = await placesPage(filtered.user, { search: "match", sort: "name" }, null);
    expect(searchedFirst).toMatchObject({ total: 51, collectionTotal: 52, totalIsExact: true });
    expect(searchedFirst.page).toHaveLength(50);
    await filtered.t.run(({ db }) => db.patch(matchIds[50], { name: "Renamed", fullName: "Renamed" }));
    expect(await placesPage(filtered.user, { search: "match", sort: "name" }, searchedFirst.nextCursor))
      .toMatchObject({ page: [], total: 50, collectionTotal: 52, totalIsExact: true, nextCursor: null });
    await filtered.t.run(({ db }) => db.patch(matchIds[50], { archivedAt: 1 }));
    expect(await placesPage(filtered.user, { search: "match", sort: "name" }, searchedFirst.nextCursor))
      .toMatchObject({ page: [], total: 50, collectionTotal: 51, totalIsExact: true, nextCursor: null });
  });
});

describe("An edit or a finished projection between two pages of People", () => {
  async function fifty1() {
    const fixture = setup(), ids: Id<"persons">[] = [];
    await fixture.t.run(async ({ db }) => { for (let i = 0; i < 51; i++) ids.push(await db.insert("persons", person(`Person ${50 - i}`, 50 - i))); });
    return { ...fixture, ids };
  }
  test("archiving a person already shown does not hide person 51", async () => {
    const { t, user, ids } = await fifty1();
    const first = await peoplePage(user, null);
    expect(first.page.map(row => row._id)).toEqual(ids.slice(0, 50));
    await t.run(({ db }) => db.patch(ids[0], { archivedAt: 1 }));
    expect(await peoplePage(user, first.continueCursor)).toMatchObject({ page: [{ _id: ids[50] }], isDone: true });
  });
  test("the projection finishing does not repeat the first page", async () => {
    const { t, user, ids } = await fifty1();
    const first = await peoplePage(user, null);
    while (!await t.mutation(internal.peopleExplorer.backfillStep, {})) { /* resume */ }
    while (!await t.mutation(internal.peopleExplorer.projectionStep, {})) { /* resume */ }
    const second = await peoplePage(user, first.continueCursor);
    expect(second).toMatchObject({ page: [{ _id: ids[50] }], isDone: true });
    // A list opened now uses the projection, and a row-counting cursor from an older release is refused.
    const fresh = await peoplePage(user, null);
    expect(fresh.continueCursor).toMatch(/^p:/);
    expect((await peoplePage(user, fresh.continueCursor)).page.map(row => row._id)).toEqual([ids[50]]);
    await expect(peoplePage(user, "s:50")).rejects.toThrow(STALE);
  });
  test("an older cursor is refused before the projection too, and a changed person is shown as they are now", async () => {
    const { t, user, ids } = await fifty1();
    await expect(peoplePage(user, "s:50")).rejects.toThrow(STALE);
    const first = await peoplePage(user, null, { researchStatus: "basic" });
    await t.run(({ db }) => db.patch(ids[50], { name: { given: "Renamed", surname: "Finch" } }));
    expect((await peoplePage(user, first.continueCursor, { researchStatus: "basic" })).page[0].displayName).toBe("Renamed Finch");
    await t.run(({ db }) => db.patch(ids[50], { researchStatus: "complete" }));
    expect(await peoplePage(user, first.continueCursor, { researchStatus: "basic" })).toMatchObject({ page: [], isDone: true });
  });
  test("a person renamed out of a search before page 2 disappears without skipping later matches, including joined place matches", async () => {
    const { t, user } = setup();
    const { ids, matchTown, eventTown } = await t.run(async ({ db }) => {
      const matchTown = await db.insert("places", town("Matchfield", { fullName: "Matchfield, England" }));
      const eventTown = await db.insert("places", town("Matchport", { fullName: "Matchport, England" }));
      const ids: Id<"persons">[] = [];
      for (let i = 0; i < 52; i++) ids.push(await db.insert("persons", person(`Match ${i}`, 100 - i)));
      const byBirthPlace = await db.insert("persons", {
        ...person("Quiet Birth", 48),
        birth: { place: { original: "Matchfield", placeId: matchTown } },
      });
      const byEventPlace = await db.insert("persons", person("Quiet Event", 47));
      const eventId = await db.insert("events", {
        ...scope, type: "census", place: { original: "Matchport", placeId: eventTown }, createdAt: 1, updatedAt: 1,
      });
      await db.insert("personEvents", { ...scope, personId: byEventPlace, eventId, role: "primary", createdAt: 1 });
      ids.push(byBirthPlace, byEventPlace);
      return { ids, matchTown, eventTown };
    });
    const first = await peoplePage(user, null, { search: "match" });
    expect(first.page.map(row => row._id)).toEqual(ids.slice(0, 50));
    expect(first.isDone).toBe(false);
    await t.run(({ db }) => db.patch(ids[50], { name: { given: "Renamed", surname: "Finch" } }));
    const second = await peoplePage(user, first.continueCursor, { search: "match" });
    expect(second.isDone).toBe(true);
    expect(second.page.map(row => row._id)).toEqual([ids[51], ids[52], ids[53]]);
    await t.run(async ({ db }) => {
      await db.patch(matchTown, { name: "Bristol", fullName: "Bristol, England" });
      await db.patch(eventTown, { archivedAt: 1 });
    });
    const afterPlaceEdit = await peoplePage(user, first.continueCursor, { search: "match" });
    expect(afterPlaceEdit.isDone).toBe(true);
    expect(afterPlaceEdit.page.map(row => row._id)).toEqual([ids[51]]);
    await t.run(({ db }) => db.patch(ids[51], { name: { given: "Renamed Too", surname: "Finch" } }));
    expect(await peoplePage(user, first.continueCursor, { search: "match" })).toMatchObject({ page: [], isDone: true });
  });
});

test("a list keeps one meaning for media counts when the counters finish halfway", async () => {
  const { t, user } = setup();
  const ids: Id<"places">[] = [];
  await t.run(async ({ db }) => {
    for (let i = 0; i < 51; i++) ids.push(await db.insert("places", town("Ashford")));
    await db.insert("media", photo("A view of Ashford"));
  });
  const first = await placesPage(user, { sort: "media" }, null);
  await build(t);
  const second = await placesPage(user, { sort: "media" }, first.nextCursor);
  expect([first.page.length, second.page.length, second.nextCursor]).toEqual([50, 1, null]);
  expect([...first.page, ...second.page].map(row => row._id)).toEqual(ids);
  for (const page of [first, second]) {
    expect(page).toMatchObject({ mediaMode: "mentions", total: 51, totalIsExact: true });
    expect(page.page.every(row => row.stats.media === 1)).toBe(true);
  }
  const fresh = await placesPage(user, { sort: "media" }, null);
  expect(fresh.mediaMode).toBe("explicit");
  expect(fresh.page.every(row => row.stats.media === 0)).toBe(true);
});

test("a saved order is private to its vault, holds no names, and deletes itself", async () => {
  const { t, user } = setup();
  await build(t);
  await inBatches(t, 1_200, 400, (db, i) => db.insert("places", town(`Private Town ${i}`)));
  const first = await placesPage(user, { search: "private" }, null);
  const saved = await t.run(({ db }) => db.query("listOrders").collect());
  expect(saved.map(row => row.at)).toEqual([0, 500, 1_000]);
  expect(JSON.stringify(saved)).not.toMatch(/private town/i);
  const { key } = saved[0];
  expect(await t.query(internal.listOrders.read, { ...scope, key, at: 700 })).toMatchObject({ at: 500 });
  expect(await t.query(internal.listOrders.read, { vaultOwnerId: other, key, at: 700 })).toBeNull();
  await expect(t.withIdentity({ subject: other }).action(api.vaultReads.getPlacesPage, { vaultOwnerId: other, search: "private", cursor: first.nextCursor })).rejects.toThrow(STALE);
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  expect(await t.run(({ db }) => db.query("listOrders").collect())).toEqual([]);
  await expect(placesPage(user, { search: "private" }, first.nextCursor)).rejects.toThrow(STALE);
});

test("Nordic names keep the places they always had in the alphabet", async () => {
  const { t, user } = setup();
  await build(t);
  const names = ["Zürich", "Østfold", "Berlin", "Ærø", "Paris", "Århus", "Oslo", "Łódź", "London", "Ward 10", "Ward 9"];
  await t.run(async ({ db }) => { for (const name of names) await db.insert("places", town(name)); });
  const { rows } = await readAll(cursor => placesPage(user, { sort: "name" }, cursor));
  expect(rows.map(row => row.name)).toEqual([...names].sort((a, b) => a.localeCompare(b, "en", { numeric: true })));
  expect(rows.map(row => row.name)).toEqual(["Ærø", "Århus", "Berlin", "Łódź", "London", "Oslo", "Østfold", "Paris", "Ward 9", "Ward 10", "Zürich"]);
});
