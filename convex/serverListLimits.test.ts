import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import schema from "./schema";
import { STORY_LIMITS, syncStoryRow } from "./storyList";
import { LIST_SCAN } from "../lib/collections/serverList";
import { projectPeopleCollectionRow } from "../lib/vault/peopleCollection";

/**
 * Lists at and past their read limits, and lists read while work is still
 * pending. Every case is a failure an audit reproduced, run under Convex's
 * enforced transaction limits: a page must be right, or say that it is not whole.
 */
const modules = import.meta.glob("./**/*.ts");
const owner = "user_syntheticLimits", other = "user_syntheticNextDoor";
const scope = { vaultOwnerId: owner };
const at = (i: number) => 1_700_000_000_000 + i * 60_000;
const MiB16 = 16 * 1024 * 1024;

const defaults = { scan: { ...LIST_SCAN }, story: { ...STORY_LIMITS } };
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 12, 12)); vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce"); vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://convex.test"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); Object.assign(LIST_SCAN, defaults.scan); Object.assign(STORY_LIMITS, defaults.story); });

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
  const lists = ["queueList", "peopleRecords", "peopleExplorer", "storyList", "storyFacts", "placePages"];
  const t = convexTest({ schema, transactionLimits: true, modules: { ...modules, ...Object.fromEntries(lists.map(name => [`./${name}.ts`, metered(modules[`./${name}.ts`])])) } });
  return { t, largest, user: t.withIdentity({ subject: owner }) };
}
type Fixture = ReturnType<typeof setup>;
type Test = Fixture["t"];
type User = Fixture["user"];
const settle = (t: Test) => t.finishAllScheduledFunctions(() => vi.runAllTimers());
async function build(t: Test) {
  while (!await t.mutation(internal.peopleExplorer.backfillStep, {})) { /* resume */ }
  while (!await t.mutation(internal.peopleExplorer.projectionStep, {})) { /* resume */ }
  while (!await t.mutation(internal.vaultCounts.backfillStep, {})) { /* resume */ }
  while (!await t.mutation(internal.listReads.step, {})) { /* resume */ }
}
async function inBatches(t: Test, size: number, batch: number, each: (db: MutationCtx["db"], i: number, ctx: MutationCtx) => Promise<unknown>) {
  for (let start = 0; start < size; start += batch)
    await t.run(async ctx => { for (let i = start; i < Math.min(size, start + batch); i++) await each(ctx.db, i, ctx); });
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
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
const person = (name: string, i: number) => ({ ...scope, name: { given: name, surname: "Finch" }, sex: "unknown" as const, living: false, researchStatus: "basic" as const, createdAt: 1, updatedAt: at(i) });
const story = (title: string, i: number) => ({ ...scope, title, content: "Synthetic", type: "biography" as const, status: "draft" as const, citationIds: [], generatedBy: "human" as const, createdAt: 1, updatedAt: at(i) });

describe("Queue reads stay inside the byte limit", () => {
  async function template({ t, user }: Fixture) {
    const { item } = await user.mutation(api.queue.createQueueItem, { ...scope, directive: "Template", idempotencyKey: "template" });
    const { _id, _creationTime, counterIncluded, listBucket, ...fields } = (await t.run(ctx => ctx.db.get(item._id)))!;
    void _creationTime; void counterIncluded; void listBucket;
    await t.run(ctx => ctx.db.delete(_id));
    return fields;
  }
  /** Items inserted directly are in nobody's totals until the backfill runs. */
  const uncount = (t: Test) => t.run(async ({ db }) => { for (const counter of await db.query("queueCounters").collect()) await db.patch(counter._id, { bucketsReady: undefined, buckets: {} }); });

  test("seven buckets of 51 large suggestions page to the end, first page and later pages alike", async () => {
    const fixture = setup(), { t, user, largest } = fixture, fields = await template(fixture);
    const kinds = [
      ...["ready", "failed", "disconnected", "expired"].map(condition => ({ state: "waiting_for_your_ai", condition })),
      ...["high", "normal", "low"].map(priority => ({ state: "done", condition: "completed", priority })),
    ] as Partial<Doc<"queueItems">>[];
    await inBatches(t, 7 * 51, 100, (db, i) => db.insert("queueItems", {
      ...fields, ...kinds[i % 7], summary: `Suggestion ${i}`, updatedAt: at(i % 120),
      addedBy: "ai_suggestion", suggestionStatus: "accepted", suggestionEvidence: Array.from({ length: 12 }, () => "e".repeat(4_000)),
    }));
    await uncount(t);
    await build(t);
    const counter = (await t.run(ctx => ctx.db.query("queueCounters").first()))!;
    expect(Object.values(counter.buckets!)).toEqual(Array.from({ length: 7 }, () => 51));
    // One page from each bucket, as the list used to read it, does not fit a transaction.
    await expect(t.run(async ({ db }) => { for (const bucket of Object.keys(counter.buckets!)) await db.query("queueItems").withIndex("by_owner_bucket_updated", q => q.eq("vaultOwnerId", owner).eq("listBucket", bucket)).take(51); })).rejects.toThrow();

    const { pages, rows } = await readAll(cursor => user.action(api.queue.listQueueItems, { ...scope, paginationOpts: { numItems: 50, cursor } }));
    expect(rows).toHaveLength(357);
    expect(new Set(rows.map(row => row._id)).size).toBe(357);
    expect(rows.map(row => row.updatedAt)).toEqual(rows.map(row => row.updatedAt).sort((a, b) => b - a));
    expect(pages.every(page => page.total === 357 && page.totalIsExact)).toBe(true);
    expect(pages.map(page => page.page.length)).toEqual([50, 50, 50, 50, 50, 50, 50, 7]);
    console.info("queue browse, largest transaction in bytes", largest.bytes);
    expect(largest.bytes).toBeLessThan(MiB16 / 2);
    // A search and a sort read the same large items another way.
    for (const order of [{ sort: "title" as const }, { q: "suggestion", descending: true }])
      expect((await readAll(cursor => user.action(api.queue.listQueueItems, { ...scope, ...order, paginationOpts: { numItems: 50, cursor } }))).rows).toHaveLength(357);
    expect(largest.bytes).toBeLessThan(MiB16 / 2);
  }, 300_000);

  test("a connection limited to 357 large suggestions is split by size, in exact order", async () => {
    const fixture = setup(), { t, largest } = fixture, fields = await template(fixture), ids: string[] = [];
    await inBatches(t, 357, 50, async (db, i) => {
      ids.push(await db.insert("queueItems", {
        ...fields, summary: `Suggestion ${i}`, updatedAt: at(i % 7), addedBy: "ai_suggestion", suggestionStatus: "open", raisedByCredentialId: "grant-synthetic",
        suggestionEvidence: Array.from({ length: 20 }, () => "証".repeat(800)),
      }));
    });
    // What this list used to do: every named item in one transaction.
    await expect(t.run(async ({ db }) => { for (const id of ids) await db.get(id as Id<"queueItems">); })).rejects.toThrow();
    const principal = { ownerId: owner, actorId: "oauth-chosen-ai", actorKind: "chosen_ai" as const, scopes: ["queue:read"], credentialId: "grant-synthetic" };
    const list = (numItems: number, cursor: string | null) => t.action(internal.queue.agentListQueueItems, { principal, suggestions: true, queueItemIds: ids, paginationOpts: { numItems, cursor } });
    const rows: string[] = [];
    let cursor: string | null = null;
    for (const size of [1, 1, 1, ...Array.from({ length: 8 }, () => 50)]) {
      const page: Awaited<ReturnType<typeof list>> = await list(size, cursor);
      expect(page).toMatchObject({ total: 357, totalIsExact: true });
      expect(page.page.length).toBe(Math.min(size, 357 - rows.length));
      rows.push(...page.page.map(item => item._id));
      cursor = page.nextCursor;
    }
    expect(cursor).toBeNull();
    expect(rows).toEqual([...ids].reverse());
    console.info("named queue list, largest transaction in bytes", largest.bytes);
    expect(largest.bytes).toBeLessThan(MiB16 / 2);
  }, 600_000);

  test("records named beside each item count toward the same limit", async () => {
    const fixture = setup(), { t, user, largest } = fixture, fields = await template(fixture);
    await inBatches(t, 40, 5, async db => {
      const refId = await db.insert("stories", { ...story("Origin", 1), content: "c".repeat(600_000) });
      await db.insert("queueItems", { ...fields, fromRecord: { kind: "story", refId } });
    });
    await uncount(t);
    for (const ready of [false, true]) {
      if (ready) await build(t);
      const { rows, pages } = await readAll(cursor => user.action(api.queue.listQueueItems, { ...scope, paginationOpts: { numItems: 50, cursor } }));
      expect(rows).toHaveLength(40);
      expect(new Set(rows.map(row => row._id)).size).toBe(40);
      expect(rows.filter(row => (row as { fromRecordTitle?: string }).fromRecordTitle === "Origin")).toHaveLength(40);
      expect(pages.every(page => page.total === 40 && page.totalIsExact)).toBe(true);
      expect(largest.bytes).toBeLessThan(MiB16);
    }
  }, 300_000);
});

describe("People totals account for pending work", () => {
  const read = (user: User, args = {}) => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor: null, ...args });
  const gedcom = (count: number) => ["0 HEAD", "1 GEDC", "2 VERS 7.0", ...Array.from({ length: count }, (_, i) => [`0 @P${i}@ INDI`, `1 NAME Person ${i} /Finch/`, "1 DEAT Y"]).flat(), "0 TRLR"].join("\n");
  const UPDATING = { totalIsExact: false, incomplete: "updating" };

  test("a finished import is not called exact until its last person is projected", async () => {
    const { t, user } = setup();
    await build(t);
    expect(await user.action(api.gedcomImport.importGedcom, { ...scope, text: gedcom(32) })).toMatchObject({ added: { person: 32 } });
    const projected = await t.run(async ({ db }) => (await db.query("peopleExplorerRows").collect()).length);
    expect(projected).toBeLessThan(32); // The rest is still scheduled.
    for (const args of [{}, { researchStatus: "not_started" as const }, { search: "finch" }, { sort: "name" as const }, { descending: true }]) {
      const page = await read(user, args);
      expect(page, JSON.stringify(args)).toMatchObject(UPDATING);
      expect(page.total).toBeLessThanOrEqual(projected);
    }
    await settle(t);
    const done = await read(user);
    expect(done).toMatchObject({ total: 32, totalIsExact: true });
    expect(done.incomplete).toBeUndefined();
    expect(sum(done.facets.status)).toBe(32);
    expect(await read(user, { search: "finch", sort: "name" })).toMatchObject({ total: 32, totalIsExact: true });
    expect(await t.run(ctx => ctx.db.query("peopleExplorerPending").collect())).toEqual([]);
  }, 120_000);

  test("a failed refresh keeps the total inexact until it is repaired, in that tree only", async () => {
    const { t, user } = setup();
    const first = await t.run(async ({ db }) => {
      const id = await db.insert("persons", person("Abel", 1));
      await db.insert("persons", person("Zed", 2));
      await db.insert("persons", { ...person("Neighbor", 3), vaultOwnerId: other });
      return id;
    });
    await build(t);
    const whole = { total: 2, totalIsExact: true };
    expect(await read(user)).toMatchObject(whole);

    await t.mutation(internal.peopleExplorer.recordFailure, { personId: first, retry: true });
    for (const args of [{}, { search: "finch" }, { sort: "name" as const }]) expect(await read(user, args)).toMatchObject(UPDATING);
    const theirs = await t.withIdentity({ subject: other }).action(api.vaultReads.getPeopleExplorerPage, { vaultOwnerId: other, cursor: null });
    expect(theirs).toMatchObject({ total: 1, totalIsExact: true });
    const repair = () => t.mutation(internal.peopleExplorer.refreshPeople, { personIds: [first] });
    await repair();
    expect(await read(user)).toMatchObject(UPDATING); // Scheduled is not finished.
    await settle(t);
    expect(await read(user)).toMatchObject(whole);

    // Discovery of who is affected can fail too.
    const job = { kind: "owner" as const, id: owner, owner };
    await t.mutation(internal.peopleExplorer.recordDependencyFailure, job);
    expect(await read(user)).toMatchObject(UPDATING);
    await t.mutation(internal.peopleExplorer.retryDependency, job);
    expect(await read(user)).toMatchObject(UPDATING);
    await settle(t);
    expect(await read(user)).toMatchObject(whole);

    // A failure recorded before markers existed: inexact during the backfill, and still after it.
    await t.run(async ({ db }) => {
      for (const state of await db.query("searchBuildState").collect()) if (state.table.startsWith("listReads:people")) await db.delete(state._id);
      await db.insert("peopleExplorerFailures", { personId: first, reason: "Synthetic", failedAt: 1, retryAttempt: 1, retryPending: false });
    });
    expect(await read(user)).toMatchObject(UPDATING);
    while (!await t.mutation(internal.listReads.step, {})) { /* resume */ }
    expect(await read(user)).toMatchObject(UPDATING);
    await repair();
    await settle(t);
    expect(await read(user)).toMatchObject(whole);
  }, 120_000);
});

describe("People totals during the rollout", () => {
  const read = (user: User, args = {}) => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor: null, ...args });
  const theirs = (t: Test, args = {}) => t.withIdentity({ subject: other }).action(api.vaultReads.getPeopleExplorerPage, { vaultOwnerId: other, cursor: null, ...args });
  const UPDATING = { totalIsExact: false, incomplete: "updating" };
  /** The projection that is already live, with none of the list totals built. */
  async function seed() {
    const fixture = setup(), { t } = fixture;
    const [first] = await t.run(async ({ db }) => [await db.insert("persons", person("Abel", 1)), await db.insert("persons", person("Zed", 2)), await db.insert("persons", { ...person("Neighbor", 3), vaultOwnerId: other })]);
    while (!await t.mutation(internal.peopleExplorer.backfillStep, {})) { /* resume */ }
    while (!await t.mutation(internal.peopleExplorer.projectionStep, {})) { /* resume */ }
    return { ...fixture, first };
  }
  test("a failed refresh in one tree leaves another tree exact at every step", async () => {
    const { t, user, first } = await seed();
    const check = async () => {
      for (const args of [{}, { search: "finch" }, { sort: "name" as const }]) {
        expect(await read(user, args)).toMatchObject(UPDATING);
        expect(await theirs(t, args)).toMatchObject({ total: 1, totalIsExact: true });
        expect((await theirs(t, args)).incomplete).toBeUndefined();
      }
    };
    expect(await read(user)).toMatchObject({ total: 2, totalIsExact: true });
    await t.mutation(internal.peopleExplorer.recordFailure, { personId: first, retry: true });
    await check();
    let steps = 0;
    while (!await t.mutation(internal.listReads.step, {})) if (++steps % 8 === 0) await check();
    await check();
  }, 120_000);

  test("a failure saved before trees were recorded is traced to its own tree", async () => {
    const { t, user, first } = await seed();
    await t.run(({ db }) => db.insert("peopleExplorerFailures", { personId: first, reason: "Synthetic", failedAt: 1, retryAttempt: 1, retryPending: false }));
    expect(await read(user)).toMatchObject(UPDATING);
    expect(await theirs(t)).toMatchObject({ total: 1, totalIsExact: true });
  }, 120_000);

  test("25 old failures with 900 KB notes are marked a few at a time, and repeats change nothing", async () => {
    const { t, user, largest } = setup(), people: Id<"persons">[] = [];
    await inBatches(t, 25, 5, async (db, i) => { people.push(await db.insert("persons", { ...person(`Person ${i}`, i), notes: "n".repeat(900_000) })); });
    await t.run(async ({ db }) => {
      await db.insert("persons", { ...person("Neighbor", 3), vaultOwnerId: other });
      for (const personId of people) await db.insert("peopleExplorerFailures", { personId, reason: "Synthetic", failedAt: 1, retryAttempt: 1, retryPending: false });
      for (const table of ["mediaPeople", "peopleExplorerRows"]) await db.insert("searchBuildState", { table, cursor: null, complete: true });
    });
    // Every person a batch of 25 names does not fit one transaction.
    await expect(t.run(async ({ db }) => { for (const id of people) await db.get(id); })).rejects.toThrow();
    expect(await theirs(t)).toMatchObject({ totalIsExact: true }); // Tracing them is bounded as well.
    const state = () => t.run(async ({ db }) => ({
      pending: (await db.query("peopleExplorerPending").collect()).map(row => row.personId).sort(),
      build: await db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "listReads:peopleWork:v1")).unique(),
    }));
    const progress: number[] = [];
    for (let guard = 0; !(await state()).build?.complete; guard++) {
      expect(guard).toBeLessThan(200);
      await t.mutation(internal.listReads.step, {});
      progress.push((await state()).pending.length);
    }
    expect([...new Set(progress)].filter(Boolean)).toEqual([8, 16, 24, 25]);
    // An interrupted run starts over without counting or marking anyone twice.
    await t.run(async ({ db }) => { await db.delete((await db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "listReads:peopleWork:v1")).unique())!._id); });
    while (!await t.mutation(internal.listReads.step, {})) { /* resume */ }
    expect((await state()).pending).toEqual([...people].sort());
    expect(await read(user)).toMatchObject(UPDATING);
    // Asking for all of them again is split the same way.
    await t.mutation(internal.peopleExplorer.refreshPeople, { personIds: people });
    expect((await state()).pending).toHaveLength(25);
    expect(largest.bytes).toBeLessThan(MiB16);
  }, 600_000);
});

describe("AI search is part of the same rollout", () => {
  test("once the list backfill finishes, the oldest of 252 people is found on the first call", async () => {
    const { t } = setup();
    await inBatches(t, 252, 126, (db, i) => db.insert("persons", person(i ? `Person${i}` : "Rareancestor", i)));
    const principal = { issuer: "https://synthetic.example", subject: owner, clientId: "synthetic", scopes: ["family_history:read"] };
    const search = () => t.query(internal.mcpFamilyHistory.search, { principal, query: "Rareancestor", kinds: ["person"] });
    expect(await search()).toMatchObject({ results: [], totalCountExact: false, truncated: true });
    expect((await t.query(internal.listReads.status, {})).search).toBe(false);
    while (!await t.mutation(internal.listReads.step, {})) { /* resume */ }
    expect(Object.values(await t.query(internal.listReads.status, {})).every(Boolean)).toBe(true);
    expect(await search()).toMatchObject({ results: [{ kind: "person" }], totalCount: 1, totalCountExact: true, nextCursor: null, truncated: false });
  }, 120_000);
});

describe("Stories are ordered by facts the server really has", () => {
  async function awaiting(count: number) {
    const fixture = setup(), { t } = fixture;
    await build(t);
    await inBatches(t, count, 50, async (db, i, ctx) => {
      // The list is newest first, so the two people who prove the order are the last it reaches.
      const personId = await db.insert("persons", person(i === 0 ? "Adam" : i === 1 ? "Zed" : `Person ${String(i).padStart(3, "0")}`, i));
      const id = await db.insert("stories", { ...story(`Story ${i}`, i), personId });
      await syncStoryRow(ctx, id, await db.get(id));
    });
    expect(await t.run(async ({ db }) => (await db.query("storyListRows").collect()).filter(row => row.facts).length)).toBe(0);
    return fixture;
  }
  const list = (user: User, args: object) => readAll(cursor => user.action(api.vaultReads.getStoriesIndex, { ...scope, ...args, cursor }));
  const names = (rows: Awaited<ReturnType<typeof list>>["rows"]) => rows.map(row => (row as { person: { displayName: string } }).person.displayName);

  test("101 people awaiting facts are all resolved before sorting and counting", async () => {
    const { user } = await awaiting(101);
    const up = await list(user, { sort: "person" }), down = await list(user, { sort: "person", descending: true });
    expect([names(up.rows)[0], names(up.rows).at(-1)]).toEqual(["Adam Finch", "Zed Finch"]);
    expect([names(down.rows)[0], names(down.rows).at(-1)]).toEqual(["Zed Finch", "Adam Finch"]);
    for (const { pages, rows } of [up, down]) {
      expect(rows).toHaveLength(101);
      expect(pages[0]).toMatchObject({ total: 101, totalIsExact: true });
      expect(sum(pages[0].facets.workflow)).toBe(101);
    }
    const workflow = Object.keys(up.pages[0].facets.workflow)[0];
    expect((await list(user, { workflow })).pages[0]).toMatchObject({ total: up.pages[0].facets.workflow[workflow], totalIsExact: true });
    const plain = await user.action(api.vaultReads.getStoriesIndex, scope);
    expect(plain).toMatchObject({ total: 101, totalIsExact: true, facets: { status: { draft: 101 }, workflow: { [workflow]: 101 } } });
  }, 300_000);

  test("one person's 300 drafts of 60,000 characters do not stop any order, page or count", async () => {
    const { t, user, largest } = await awaiting(101);
    const oldest = (await t.run(async ({ db }) => (await db.query("persons").collect()).find(row => row.name.given === "Adam")))!;
    await inBatches(t, 299, 50, async (db, i, ctx) => {
      const id = await db.insert("stories", { ...story(`Draft ${i}`, -1 - i), personId: oldest._id, content: "d".repeat(60_000) });
      await syncStoryRow(ctx, id, await db.get(id));
    });
    // What these facts used to read in one transaction.
    await expect(t.run(ctx => ctx.db.query("stories").withIndex("by_person", q => q.eq("personId", oldest._id)).collect())).rejects.toThrow();
    for (const args of [{}, { sort: "person" }, { sort: "person", descending: true }]) {
      const { pages, rows } = await list(user, args);
      expect(rows, JSON.stringify(args)).toHaveLength(400);
      expect(new Set(rows.map(row => (row as { _id: string })._id)).size).toBe(400);
      expect(pages.every(page => page.total === 400 && page.totalIsExact && sum(page.facets.workflow) === 400)).toBe(true);
      const shown = names(rows), adams = shown.filter(name => name === "Adam Finch");
      expect(adams).toHaveLength(300);
      if ("sort" in args) expect(shown).toEqual([...shown].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0) * ("descending" in args ? -1 : 1)));
    }
    console.info("story facts, largest transaction in bytes", largest.bytes);
    expect(largest.bytes).toBeLessThan(MiB16);
  }, 900_000);

  test("past that limit every part is ordered, flagged, and reaches the rest", async () => {
    STORY_LIMITS.people = 8;
    const { user } = await awaiting(21);
    const { pages, rows } = await list(user, { sort: "person" });
    expect(rows).toHaveLength(21);
    expect(new Set(names(rows)).size).toBe(21);
    expect(pages.every(page => !page.totalIsExact && page.incomplete === "limit")).toBe(true);
    expect(sum(pages[0].facets.workflow)).toBe(pages[0].total);
    expect(pages.at(-1)!.total).toBe(21);
  }, 120_000);
});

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

describe("Lapsed Queue handoffs are expired before anything is counted", () => {
  const principal = { ownerId: owner, actorId: "oauth-chosen-ai", actorKind: "chosen_ai" as const, scopes: ["queue:read", "queue:claim", "queue:update", "queue:complete"], credentialId: "grant-synthetic" };
  const items = (t: Test) => t.run(ctx => ctx.db.query("queueItems").collect());
  /** `lapses(i)` items reach their handoff deadline; the scheduled write that records it has not run. */
  async function seed(count: number, lapses: (i: number) => boolean, spread = 0) {
    const fixture = setup(), { t, user } = fixture, ids: Id<"queueItems">[] = [], deadline = Date.now() + 90_000;
    for (let i = 0; i < count; i++) {
      const { item } = await user.mutation(api.queue.createQueueItem, { ...scope, directive: `Handoff ${i}`, idempotencyKey: `item-${i}`, chosenAiId: principal.actorId, ...(lapses(i) ? { handoffExpiresAt: deadline + (i % 10) * spread } : {}) });
      ids.push(item._id);
      vi.setSystemTime(Date.now() + 10);
    }
    vi.setSystemTime(deadline + 1);
    expect((await items(t)).every(item => item.condition === "ready")).toBe(true);
    return { ...fixture, ids };
  }
  const forAi = (t: Test, args: object = {}, numItems = 1) => readAll(cursor => t.action(internal.queue.agentListQueueItems, { principal, ...args, paginationOpts: { numItems, cursor } }));
  const forPerson = (user: User, args: object = {}, numItems = 25) => readAll(cursor => user.action(api.queue.listQueueItems, { ...scope, ...args, paginationOpts: { numItems, cursor } }));

  test("three lapsed handoffs are nobody's actionable work", async () => {
    const { t, user, ids } = await seed(3, () => true);
    for (const args of [{}, { queueItemIds: ids }]) {
      const { pages } = await forAi(t, args);
      expect(pages).toHaveLength(1);
      expect(pages[0]).toMatchObject({ page: [], total: 0, totalIsExact: true, nextCursor: null, isDone: true });
    }
    const flagged = await forAi(t, { state: "needs_you" });
    expect(flagged.rows.map(row => row.condition)).toEqual(["expired", "expired", "expired"]);
    expect(flagged.pages.map(page => page.total)).toEqual([3, 3, 3]);
    expect((await items(t)).every(item => item.condition === "ready")).toBe(true); // An AI read writes nothing.

    const ready = (await forPerson(user, { condition: "ready" })).pages[0];
    expect(ready).toMatchObject({ page: [], total: 0, totalIsExact: true });
    expect(ready.facets!.condition.ready ?? 0).toBe(0);
    expect(ready.counts).toMatchObject({ needsInput: 3 });
    const expired = (await forPerson(user, { condition: "expired" })).pages[0];
    expect(expired).toMatchObject({ total: 3, totalIsExact: true, facets: { condition: { expired: 3 } } });
    // The person is shown the version the recorded expiry left behind, ready to act on.
    const saved = new Map((await items(t)).map(item => [item._id, item.version]));
    expect(expired.page.map(item => saved.get(item._id))).toEqual(expired.page.map(item => item.version));
  }, 120_000);

  test("101 lapsed handoffs page 25 at a time without moving, while time passes and more lapse", async () => {
    const { t, user, ids } = await seed(101, i => i % 3 !== 0, 50);
    const lapsed = ids.filter((_, i) => i % 3 !== 0).length;
    expect(lapsed).toBe(67);
    vi.setSystemTime(Date.now() + 1);
    const badge = async () => (await user.mutation(api.queue.queueCounts, scope)).needsInput;
    const due = () => t.run(async ({ db }) => (await db.query("queueDeadlines").collect()).filter(row => row.at <= Date.now()).length);
    const flagged = async () => (await items(t)).filter(item => item.needsInput).length + await due();
    const order = [...ids].reverse();
    let cursor: string | null = null;
    const rows: string[] = [];
    do {
      expect(await badge()).toBe(await flagged());
      const page = await user.action(api.queue.listQueueItems, { ...scope, paginationOpts: { numItems: 25, cursor } });
      expect(page).toMatchObject({ total: 101, totalIsExact: true, counts: { needsInput: await flagged() } });
      rows.push(...page.page.map(item => item._id));
      cursor = page.nextCursor;
      vi.setSystemTime(Date.now() + 20); // More deadlines pass between pages.
      // The last item of the list is recorded while the person is still above it.
      if (rows.length === 25) await t.mutation(internal.queue.reconcileQueueItemExpiry, { vaultOwnerId: owner, queueItemId: order.at(-2)! });
    } while (cursor);
    expect(rows).toEqual(order);
    vi.setSystemTime(Date.now() + 10_000);
    expect(await badge()).toBe(67);
    // The same walk over only what needs the person.
    const waiting = await forPerson(user, { state: "needs_you" });
    expect(waiting.rows.map(row => row._id)).toEqual(order.filter(id => ids.indexOf(id) % 3 !== 0));
    expect(waiting.pages.every(page => page.total === 67 && page.totalIsExact)).toBe(true);
  }, 300_000);

  test("101 handoffs all past their deadline are 101 distinct rows with the right badge", async () => {
    const { t, user, ids } = await seed(101, () => true);
    for (const state of ["needs_you", undefined] as const) {
      const rows: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await user.action(api.queue.listQueueItems, { ...scope, state, paginationOpts: { numItems: 25, cursor } });
        expect(page).toMatchObject({ total: 101, totalIsExact: true, counts: { available: true, needsInput: 101 } });
        expect(await user.mutation(api.queue.queueCounts, scope)).toMatchObject({ needsInput: 101 });
        rows.push(...page.page.map(item => item._id));
        // What the person sees is the version that is saved.
        const saved = new Map((await items(t)).map(item => [item._id, item.version]));
        expect(page.page.map(item => item.version)).toEqual(page.page.map(item => saved.get(item._id)));
        cursor = page.nextCursor;
        vi.setSystemTime(Date.now() + 1_000);
      } while (cursor);
      expect(rows).toEqual([...ids].reverse());
    }
    expect(await t.run(ctx => ctx.db.query("queueDeadlines").collect())).toEqual([]);
  }, 300_000);

  test("lapsed handoffs beyond the first page never shorten, pad or recount a later one", async () => {
    // The newest 20 of 60 are all live, so the first page alone looks healthy.
    const lapses = (i: number) => i < 40 && i % 2 === 0;
    const { t, user, ids } = await seed(60, lapses);
    const live = ids.filter((_, i) => !lapses(i)).reverse();
    for (const [args, size] of [[{}, 1], [{}, 7], [{ queueItemIds: ids }, 7], [{ readyOnly: true }, 7], [{ state: "waiting_for_your_ai" }, 7]] as const) {
      const { pages, rows } = await forAi(t, args, size);
      expect(rows.map(row => row._id), JSON.stringify(args)).toEqual(live);
      expect(pages.every(page => page.total === 40 && page.totalIsExact)).toBe(true);
      expect(pages.slice(0, -1).every(page => page.page.length === size)).toBe(true);
    }
    for (const sort of [undefined, "condition", "title"] as const) {
      const { pages, rows } = await forPerson(user, { condition: "ready", sort });
      expect(rows).toHaveLength(40);
      expect(new Set(rows.map(row => row._id))).toEqual(new Set(live));
      expect(pages.every(page => page.total === 40 && page.totalIsExact)).toBe(true);
      expect(pages[0].facets!.condition).toEqual({ ready: 40, expired: 20 });
    }
    // None of those pages showed a lapsed handoff, so recording them was only scheduled.
    await settle(t);
    // Once recorded, the counter answers alone again and agrees.
    expect((await t.run(ctx => ctx.db.query("queueCounters").first()))!.needsInput).toBe(20);
    expect((await forPerson(user)).pages[0]).toMatchObject({ total: 60, totalIsExact: true });
  }, 300_000);
});

describe("A search past the read limit continues instead of hiding matches", () => {
  test("the only match among 4,001 stories is found, and an unfinished search is not an empty one", async () => {
    const { t, user } = setup();
    await build(t);
    const size = STORY_LIMITS.bodies + 1;
    expect(size).toBe(4_001);
    await inBatches(t, size, 500, async (db, i, ctx) => {
      const id = await db.insert("stories", { ...story(`Story ${i}`, i), content: i ? "Synthetic" : "The lighthouse keeper" }); // Oldest, so read last.
      await syncStoryRow(ctx, id, await db.get(id));
    });
    const read = (q: string) => readAll(cursor => user.action(api.vaultReads.getStoriesIndex, { ...scope, q, cursor }));
    const { pages, rows } = await read("lighthouse");
    expect(pages[0]).toMatchObject({ page: [], total: 0, totalIsExact: false, incomplete: "limit", isDone: false, nextCursor: expect.any(String) });
    expect(rows.map(row => (row as { title: string }).title)).toEqual(["Story 0"]);
    expect(pages.at(-1)).toMatchObject({ total: 1, isDone: true, nextCursor: null, collectionTotal: size });
    // Only a search that read everything may end with nothing.
    const none = await read("no such words");
    expect(none.pages[0]).toMatchObject({ isDone: false, incomplete: "limit" });
    expect(none.pages.at(-1)).toMatchObject({ page: [], total: 0, isDone: true });
  }, 600_000);

  test("People, Places and the Queue resume past the shared row limit", async () => {
    const { t, user } = setup();
    await t.run(async ({ db }) => {
      for (let i = 0; i < 30; i++) {
        await db.insert("persons", person(i ? `Person ${i}` : "Needle", i)); // Oldest, so read last.
        await db.insert("places", { ...scope, name: i === 29 ? "Needle" : `Town ${i}`, fullName: "Town", type: "city", createdAt: 1, updatedAt: 1 });
      }
    });
    for (let i = 0; i < 30; i++) {
      await user.mutation(api.queue.createQueueItem, { ...scope, directive: i ? `Handoff ${i}` : "Needle", idempotencyKey: `item-${i}` });
      vi.setSystemTime(Date.now() + 10);
    }
    await build(t);
    Object.assign(LIST_SCAN, { maxRows: 12, pageRows: 6 });
    const people = (args: object) => readAll(cursor => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, ...args, cursor }));
    const places = (args: object) => readAll(cursor => user.action(api.vaultReads.getPlacesPage, { ...scope, ...args, cursor }));
    const queue = (args: object) => readAll(cursor => user.action(api.queue.listQueueItems, { ...scope, ...args, paginationOpts: { numItems: 5, cursor } }));
    type Read = { pages: Page[]; rows: { _id: string }[] };
    for (const [found, sorted, reversed] of [
      [await people({ search: "needle" }), await people({ sort: "name" }), await people({ descending: true })],
      [await places({ search: "needle" }), await places({ sort: "name" }), await places({ descending: true })],
      [await queue({ q: "needle" }), await queue({ sort: "title" }), await queue({ descending: true })],
    ] as Read[][]) {
      expect(found.pages[0]).toMatchObject({ page: [], total: 0, totalIsExact: false, incomplete: "limit", nextCursor: expect.any(String) });
      expect(found.rows).toHaveLength(1);
      for (const { pages, rows } of [sorted, reversed]) {
        expect(rows).toHaveLength(30);
        expect(new Set(rows.map(row => row._id)).size).toBe(30);
        expect(pages.every(page => page.incomplete === "limit" && !page.totalIsExact)).toBe(true);
        expect(pages.at(-1)!.total).toBe(30);
      }
    }
    // Reversing the stored order has no sort to lose, so it stays right across parts.
    const oldest = (await queue({ descending: true })).rows.map(row => row.updatedAt);
    expect(oldest).toEqual([...oldest].sort((a, b) => a - b));
    // A browse never needs that scan: its totals come from the counters.
    for (const browse of [await people({}), await places({}), await queue({})] as Read[]) {
      expect(browse.rows).toHaveLength(30);
      expect(browse.pages[0]).toMatchObject({ total: 30, totalIsExact: true });
    }
  }, 300_000);
});

describe("People before the projection exists", () => {
  const all = (user: User, args: object) => readAll(cursor => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, ...args, cursor }));

  test("a tree past the source limit says so, and its cursor reaches the only match", async () => {
    const { t, user } = setup();
    await t.run(async ({ db }) => {
      for (let i = 1; i <= 13; i++) {
        const personId = await db.insert("persons", person(i === 13 ? "Needle" : `Person ${i}`, i));
        for (let n = 0; n < 2; n++) await db.insert("stories", { ...story("Synthetic", 1), personId }); // More stories than the limit too.
      }
    });
    Object.assign(LIST_SCAN, { maxRows: 12, pageRows: 6 });
    const { pages, rows } = await all(user, { search: "needle" });
    expect(pages[0]).toMatchObject({ page: [], total: 0, totalIsExact: false, incomplete: "limit", isDone: false, nextCursor: expect.any(String), continueCursor: expect.stringMatching(/./) });
    expect(rows.map(row => row.displayName)).toEqual(["Needle Finch"]);
    expect(pages.at(-1)).toMatchObject({ total: 1, isDone: true, nextCursor: null });
    for (const page of pages) expect(page.isDone).toBe(page.nextCursor === null);
    const whole = await all(user, {});
    expect(new Set(whole.rows.map(row => row._id)).size).toBe(13);
    expect(whole.rows.every(row => row.stats.stories === 2)).toBe(true);
    expect(whole.pages.every(page => !page.totalIsExact)).toBe(true);
  }, 120_000);

  test("300 story drafts of 60,000 characters do not stop People opening", async () => {
    const { t, user, largest } = setup(), people: Id<"persons">[] = [];
    await t.run(async ({ db }) => { for (let i = 0; i < 60; i++) people.push(await db.insert("persons", person(`Person ${i}`, i))); });
    await inBatches(t, 300, 50, (db, i) => db.insert("stories", { ...story(`Draft ${i}`, i), personId: people[i % 60], content: "d".repeat(60_000) }));
    // What this list used to read in one transaction.
    await expect(t.query(internal.vault.getPeopleExplorer, scope)).rejects.toThrow();
    for (const [args, expected] of [[{}, 60], [{ search: "person 5", sort: "name" }, 11], [{ researchStatus: "basic", sort: "stories", descending: true }, 60]] as const) {
      const { pages, rows } = await all(user, args);
      expect(rows).toHaveLength(expected);
      expect(pages.every(page => page.total === expected && page.totalIsExact)).toBe(true);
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
    expect((await all(user, {})).rows).toEqual(before);
    for (const search of ["york", "leeds", "ABCD-123", "spring 1850", "gone", "neighbor"])
      expect((await all(user, { search })).rows, search).toEqual(await original(search));
  }, 60_000);
});
