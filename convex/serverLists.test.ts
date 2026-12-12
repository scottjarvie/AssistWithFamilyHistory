import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import schema from "./schema";
import { applyExplorerChanges, type ExplorerChange } from "./peopleExplorer";
import { queueBucket } from "./queueList";
import { withSearchWrites } from "./searchWrites";
import { projectPeopleCollectionRow } from "../lib/vault/peopleCollection";
import { projectPlaceRow, projectStoryRow, type StoryCollectionRow } from "../lib/vault/collectionRows";
import { QUEUE_STATES } from "../lib/queue/contract";
import { queueIdentity } from "../lib/queue/identity";
import { queueConditionLabel, type QueueItemRecord } from "../lib/queue/presentation";
import { normalizeQueueFilters, queueMatchesView, type QueueFilterInput } from "../lib/queue/viewFilters";
import { websiteQueueListArgs } from "../lib/queue/websiteReads";

/**
 * Parity: every list is compared with the full scan it replaced. The expected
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
  const lists = ["peopleExplorer", "placePages", "storyList", "queueList", "vault", "queue"];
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
async function buildLists(t: Test) {
  while (!await t.mutation(internal.listReads.step, {})) { /* resume */ }
  await settle(t);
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
const tally = (values: string[]) => values.reduce<Record<string, number>>((counts, value) => ({ ...counts, [value]: (counts[value] ?? 0) + 1 }), {});
const STALE = /list changed while you were reading/;

const given = ["Åsa", "Abel", "éloise", "Eli", "Person 2", "Person 10", "Zed", "abel", "O'Brien", "Mary-Ann"];
const states = ["not_started", "basic", "in_progress", "thorough", "complete"] as const;
async function seedVault(t: Test, size: number) {
  return t.run(async ({ db }) => {
    const base = { ...scope, createdAt: 1 }, people: Id<"persons">[] = [], places: Id<"places">[] = [], stories: Id<"stories">[] = [];
    for (let i = 0; i < size; i++) {
      const placeId = await db.insert("places", { ...base, name: `Town ${i}`, fullName: `${pick(given, i)} Town ${i}, ${pick(["Leeds", "Whitby", "York"], i)}`, type: pick(["parish", "city", "county"] as const, i), updatedAt: at(i) });
      places.push(placeId);
      const year = 1700 + i * 3 % 90;
      const personId = await db.insert("persons", { ...base, updatedAt: at(i), name: { given: `${pick(given, i)} ${i % 20}`, surname: pick(["Finch", "Reed"], i) }, sex: "unknown", living: i % 9 === 0, researchStatus: pick(states, i),
        ...(i % 5 ? { birth: { date: { year, original: String(year) }, place: { original: "Town", placeId: places[i % 11] } } } : {}) });
      people.push(personId);
      for (let n = 0; n < i % 4; n++) {
        const eventId = await db.insert("events", { ...base, updatedAt: 1, type: "census", place: { original: "Town", placeId: places[i % 13] } });
        await db.insert("personEvents", { ...scope, personId, eventId, role: "primary", createdAt: 1 });
        const sourceId = await db.insert("sources", { ...base, updatedAt: 1, title: "Invented register", type: "other" });
        const citationId = await db.insert("citations", { ...base, updatedAt: 1, sourceId, confidence: "high", isEvidence: true });
        await db.insert("citationLinks", { ...scope, citationId, targetType: n ? "place" : "person", targetId: String(n ? placeId : personId), createdAt: 1 });
      }
      stories.push(await db.insert("stories", { ...base, title: `${pick(["Harvest", "Voyage", "harvest home"], i)} ${i}`, content: i % 8 ? "Synthetic" : "The LIGHTHOUSE keeper", type: pick(["biography", "anecdote"] as const, i),
        status: pick(["draft", "review", "published"] as const, i), citationIds: [], generatedBy: "human", updatedAt: at(i % 50), ...(i % 10 ? { personId: people[i % Math.min(people.length, 12)] } : {}) }));
    }
    // An archived record and another vault's record match every search but must never appear or be counted.
    for (const vaultOwnerId of [owner, other]) {
      const hidden = { vaultOwnerId, createdAt: 1, updatedAt: at(9999), ...(vaultOwnerId === owner ? { archivedAt: 1 } : {}) };
      await db.insert("persons", { ...hidden, name: { given: "Abel Hidden", surname: "Finch" }, sex: "unknown", living: false, researchStatus: "basic" });
      await db.insert("places", { ...hidden, name: "Hidden", fullName: "Hidden Town, Leeds", type: "city" });
      await db.insert("stories", { ...hidden, title: "Hidden harvest", content: "lighthouse", type: "biography", status: "draft", citationIds: [], generatedBy: "human" });
    }
    return { people, places, stories };
  });
}

describe("People", () => {
  type Row = ReturnType<typeof projectPeopleCollectionRow>;
  const sorts = {
    name: p => p.displayName, lifespan: p => p.birth?.date?.year || 0, state: p => states.indexOf(p.researchStatus as typeof states[number]),
    sources: p => p.stats.sources, imports: p => p.stats.imports, memories: p => p.stats.memories, documents: p => p.stats.documents, stories: p => p.stats.stories, lastImport: p => p.latestImport?.importedAt || 0,
  } satisfies Record<string, (row: Row) => string | number>;
  type Case = { search?: string; researchStatus?: typeof states[number]; sort?: keyof typeof sorts; descending?: boolean };
  const cases: Case[] = [
    {}, { descending: true }, { researchStatus: "thorough" }, { search: "ABEL" }, { search: "  finch " }, { search: "nothing like this" },
    { search: "reed", researchStatus: "basic", sort: "lifespan", descending: true },
    ...(Object.keys(sorts) as (keyof typeof sorts)[]).flatMap(sort => [{ sort }, { sort, descending: true }]),
  ];
  const few = cases.slice(0, 7);
  async function parity({ t, user }: Fixture, chosen = cases) {
    for (const args of chosen) {
      // The original read: every person, searched by name, ID, dates and places in memory.
      const searched = (await t.query(internal.vault.getPeopleExplorer, { ...scope, search: args.search })).map(projectPeopleCollectionRow);
      const expected = oldSort(searched.filter(p => !args.researchStatus || p.researchStatus === args.researchStatus), p => String(p._id), args.sort && sorts[args.sort], args.descending);
      const { rows, first } = await readAll(cursor => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, ...args, cursor }), 50);
      expect(rows.map(p => p.displayName), JSON.stringify(args)).toEqual(expected.map(p => p.displayName));
      expect(rows, JSON.stringify(args)).toEqual(expected);
      expect(first.facets.status).toEqual(tally(searched.map(p => p.researchStatus)));
    }
  }
  test("every search, filter and sort matches the full scan before, during and after the backfill", async () => {
    const fixture = setup(), { t, user, stranger, measure } = fixture;
    const { people } = await seedVault(t, 130);
    await parity(fixture, few);
    await buildProjections(t);
    await parity(fixture);
    while (!(await t.query(internal.listReads.status, {})).peopleWork) await t.mutation(internal.listReads.step, {});
    await t.mutation(internal.listReads.step, {});
    expect((await t.query(internal.listReads.status, {})).people).toBe(false);
    await parity(fixture, few);
    await buildLists(t);
    const browse = await measure(() => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor: null }));
    const search = await measure(() => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor: null, search: "abel", sort: "name" }));
    console.info("server lists: people", { browse: browse.cost, search: search.cost });
    expect(browse.cost).toMatchObject({ transactions: 1, queries: 6 });
    expect(browse.cost.rows).toBeLessThanOrEqual(51 + 2 + 32);
    await parity(fixture, few);

    const sorted = await user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor: null, sort: "name" });
    for (const args of [{ sort: "lifespan" }, {}, { sort: "name", search: "abel" }] satisfies Case[])
      await expect(user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, ...args, cursor: sorted.nextCursor })).rejects.toThrow(STALE);
    await expect(stranger.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor: null, search: "abel" })).rejects.toThrow();
    const theirs = await stranger.action(api.vaultReads.getPeopleExplorerPage, { vaultOwnerId: other, cursor: null, search: "finch" });
    expect(theirs.page.map(p => p.displayName)).toEqual(["Abel Hidden Finch"]);

    // Every kind of write that can change the count.
    await write(t, db => db.patch(people[3], { archivedAt: 5 }));
    await write(t, db => db.patch(people[4], { researchStatus: "complete", updatedAt: at(500) }));
    await write(t, db => db.delete(people[5]));
    await write(t, db => db.insert("persons", { ...scope, name: { given: "Added", surname: "Reed" }, sex: "unknown", living: true, researchStatus: "basic", createdAt: 1, updatedAt: at(600) }));
    await parity(fixture, few);
    await write(t, db => db.patch(people[3], { archivedAt: undefined }));
    await parity(fixture, few);
  }, 300_000);

  test("adopting a guest vault moves its totals", async () => {
    const { t, user } = setup(), guest = "guest_syntheticLists";
    vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
    await t.run(async ({ db }) => {
      for (let i = 0; i < 60; i++) await db.insert("persons", { vaultOwnerId: guest, name: { given: `Invented ${i}`, surname: "Finch" }, sex: "unknown", living: false, researchStatus: pick(states, i), createdAt: i, updatedAt: at(i) });
    });
    await buildProjections(t);
    await buildLists(t);
    // One person was still waiting for a refresh. That debt moves too, and no total is exact until it is paid.
    await t.run(async ({ db }) => { await db.insert("peopleExplorerPending", { personId: (await db.query("persons").first())!._id, vaultOwnerId: guest }); });
    await user.mutation(api.vaultMigration.migrateGuestVault, { fromVaultOwnerId: guest, toVaultOwnerId: owner });
    const waiting = () => t.run(async ({ db }) => (await db.query("peopleExplorerPending").collect()).map(row => row.vaultOwnerId));
    expect(await waiting()).toEqual([owner]);
    expect(await user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor: null })).toMatchObject({ totalIsExact: false, incomplete: "updating" });
    await settle(t);
    expect(await waiting()).toEqual([]);
    const { first } = await readAll(cursor => user.action(api.vaultReads.getPeopleExplorerPage, { ...scope, cursor }), 50);
    expect(first).toMatchObject({ total: 60, totalIsExact: true });
    expect(await t.run(ctx => ctx.db.query("listCounterShards").withIndex("by_owner_list_shard", q => q.eq("vaultOwnerId", guest)).collect())).toEqual([]);
  }, 120_000);
});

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

describe("Stories", () => {
  const sorts = ["title", "person", "kind", "status", "sources", "places", "context", "ready", "warnings"] as const;
  const workflows = ["needs_genealogy_evidence", "needs_context_research", "ready_to_draft", "ready_to_review", "published"] as const;
  type Case = { q?: string; status?: "draft" | "review" | "published"; workflow?: typeof workflows[number]; sort?: typeof sorts[number]; descending?: boolean };
  const few: Case[] = [{}, { q: "HARVEST" }, { q: "lighthouse", status: "draft" }, { status: "published" }, ...workflows.map(workflow => ({ workflow }))];
  const all: Case[] = [...few, { descending: true }, { q: "abel" }, { q: "nothing like this" }, { q: "voyage", sort: "ready", descending: true }, ...sorts.flatMap(sort => [{ sort }, { sort, descending: true }])];
  async function parity({ t, user }: Fixture, cases: Case[]) {
    // Each story's own evidence read, newest first: what the page showed once every story had been loaded.
    const records = await t.run(ctx => ctx.db.query("stories").withIndex("by_owner_updated", q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined)).order("desc").collect());
    const everything: StoryCollectionRow[] = [];
    for (const story of records) everything.push(projectStoryRow((await t.query(internal.vault.getStoryIndexRow, { ...scope, storyId: story._id }))!));
    // Reversing the stored order used to reverse its ties too. Both directions are newest or oldest first.
    const updated = new Map(records.map(story => [String(story._id), story.updatedAt]));
    for (const args of cases) {
      const needle = args.q?.trim().toLowerCase(), { sort } = args;
      const searched = everything.filter(row => !needle || `${row.title} ${row.person} ${row.content}`.toLowerCase().includes(needle));
      const matching = searched.filter(row => (!args.status || row.status === args.status) && (!args.workflow || row.workflow === args.workflow));
      const { rows, first } = await readAll(cursor => user.action(api.vaultReads.getStoriesIndex, { ...scope, ...args, cursor }), 10);
      const expected = oldSort(matching, row => row.id, sort && (row => row[sort]), args.descending), shown = rows.map(projectStoryRow);
      if (sort || !args.descending) expect(shown, JSON.stringify(args)).toEqual(expected);
      else expect(shown.map(row => updated.get(row.id))).toEqual(expected.map(row => updated.get(row.id)));
      expect(first.collectionTotal).toBe(everything.length);
      expect(first.facets.status).toEqual(tally(searched.filter(row => !args.workflow || row.workflow === args.workflow).map(row => row.status)));
      expect(first.facets.workflow).toEqual(tally(searched.filter(row => !args.status || row.status === args.status).map(row => row.workflow)));
    }
  }
  test("every search, filter and sort matches the full scan before and after the backfill", async () => {
    const fixture = setup(), { t, user, stranger, measure } = fixture;
    const { stories, people } = await seedVault(t, 45);
    await parity(fixture, few);
    await buildProjections(t);
    await parity(fixture, all);
    await buildLists(t);
    expect(await t.query(internal.listReads.status, {})).toEqual({ search: true, peopleWork: true, people: true, stories: true, queue: true });
    const browse = await measure(() => user.action(api.vaultReads.getStoriesIndex, scope));
    const search = await measure(() => user.action(api.vaultReads.getStoriesIndex, { ...scope, q: "harvest", workflow: "needs_genealogy_evidence", sort: "title" }));
    console.info("server lists: stories", { browse: browse.cost, search: search.cost });
    await parity(fixture, all);
    await write(t, db => db.patch(stories[1], { status: "published", title: "Renamed harvest" }));
    await write(t, db => db.patch(stories[2], { archivedAt: 5 }));
    await write(t, db => db.delete(stories[3]));
    await write(t, db => db.patch(people[1], { name: { given: "Renamed", surname: "Abelson" } }));
    await parity(fixture, [...few, { q: "abelson" }]);
    await write(t, db => db.patch(stories[2], { archivedAt: undefined }));
    await parity(fixture, few);
    await expect(stranger.action(api.vaultReads.getStoriesIndex, { ...scope, q: "harvest" })).rejects.toThrow();
    const rows = await t.run(ctx => ctx.db.query("storyListRows").collect());
    expect(rows.filter(row => row.vaultOwnerId === owner)).toHaveLength(44);
  }, 300_000);
});

describe("Queue", () => {
  type Item = Doc<"queueItems">;
  async function seedQueue({ t, user }: Fixture, size: number) {
    const { item } = await user.mutation(api.queue.createQueueItem, { ...scope, directive: "Template", idempotencyKey: "template" });
    await t.run(async ({ db }) => {
      const { _id, _creationTime, counterIncluded, listBucket, ...fields } = (await db.get(item._id))!;
      void _id; void _creationTime; void counterIncluded; void listBucket;
      for (let i = 0; i < size; i++) {
        const state = pick(["waiting_for_your_ai", "working", "done", "needs_you"] as const, i);
        await db.insert("queueItems", {
          ...fields, vaultOwnerId: i % 17 ? owner : other, summary: `${pick(given, i)} task ${i}`,
          directive: i % 6 ? "Read the register" : "Find the LIGHTHOUSE log", requestedOutcome: i % 4 ? undefined : "A short summary",
          state, priority: pick(["high", "normal", "low"] as const, i + 1), updatedAt: at(i % 40),
          condition: state === "done" ? pick(["completed", "canceled"] as const, i) : state === "working" ? "active" : pick(["ready", "retry_scheduled"] as const, i),
          ...(state === "working" ? { activeActorKind: pick(["user", "chosen_ai", "first_party_ai"] as const, i), activeActorId: "synthetic" } : {}),
          ...(state === "done" ? { completedAt: Date.now() - (i % 3) * 5 * 86_400_000 } : {}),
          ...(state === "needs_you" ? { requiredAction: "Which parish?" } : i % 5 === 0 ? { needsInput: { question: "Which page?", raisedAt: 1, actorId: "synthetic" } } : {}),
          ...(i % 8 === 0 ? { addedBy: "ai_suggestion" as const, suggestionStatus: pick(["open", "accepted", "dismissed", "withdrawn"] as const, i / 8) } : {}),
          ...(i % 7 === 0 ? { archivedAt: at(i) } : {}),
        });
      }
    });
  }
  const sorts = {
    title: i => i.summary, state: i => (QUEUE_STATES as readonly string[]).indexOf(i.state), condition: i => queueConditionLabel(i.condition),
    priority: i => ["high", "normal", "low"].indexOf(i.priority), actor: i => i.activeActorKind || "", updated: i => i.updatedAt,
  } satisfies Record<string, (item: QueueItemRecord) => string | number>;
  type Case = QueueFilterInput & { sort?: keyof typeof sorts; descending?: boolean };
  const cases: Case[] = [
    {}, { descending: true }, ...["needs_you", "waiting_for_your_ai", "working", "done"].map(state => ({ state })),
    { archived: "true" }, { suggestions: "true" }, { suggestions: "true", archived: "true" }, { priority: "high" }, { condition: "retry_scheduled" },
    { actor: "ai" }, { actor: "user", priority: "low" }, { view: "done-week" }, { q: "LIGHTHOUSE" }, { q: "short summary", state: "done" }, { q: "no such handoff" },
    { q: "task 1", priority: "normal", sort: "title", descending: true },
    ...(Object.keys(sorts) as (keyof typeof sorts)[]).flatMap(sort => [{ sort }, { sort, descending: true }]),
  ];
  /** The old server rule for which part of the Queue is listed, then the old browser filters. */
  function oldList(items: Item[], input: QueueFilterInput) {
    const filters = normalizeQueueFilters(input), flagged = filters.state === "needs_you";
    return items.filter(item => {
      if (item.vaultOwnerId !== owner || (item.archivedAt !== undefined) !== (flagged ? false : !!filters.archived)) return false;
      if (flagged) return true;
      if (filters.suggestions) return item.suggestionStatus === "open" || (!!filters.archived && ["dismissed", "withdrawn"].includes(item.suggestionStatus ?? ""));
      return !!filters.archived || item.suggestionStatus !== "open";
    }).sort((a, b) => b.updatedAt - a.updatedAt || b._creationTime - a._creationTime)
      .map(item => queueIdentity(item) as unknown as QueueItemRecord).filter(item => queueMatchesView(item, filters, Date.now()));
  }
  const few = cases.slice(0, 18);
  async function parity({ t, user }: Fixture, chosen = cases) {
    const items = await t.run(ctx => ctx.db.query("queueItems").collect());
    for (const { sort, descending, ...input } of chosen) {
      const filters = normalizeQueueFilters(input), name = JSON.stringify({ ...input, sort, descending });
      const { rows, first } = await readAll(cursor => user.action(api.queue.listQueueItems, websiteQueueListArgs(owner, filters, { numItems: 25, cursor }, { sort, descending })), 25);
      const expected = oldSort(oldList(items, input), item => item._id, sort && sorts[sort], descending);
      if (sort || !descending) expect(rows.map(item => item._id), name).toEqual(expected.map(item => item._id));
      else expect(rows.map(item => item.updatedAt), name).toEqual(expected.map(item => item.updatedAt));
      if (!filters.view) expect(first.facets!.priority, name).toEqual(tally(oldList(items, { ...input, priority: "" }).map(item => item.priority)));
      const openWork = { suggestions: input.suggestions, archived: input.archived, q: input.q, priority: input.priority, condition: input.condition, actor: input.actor };
      expect(first.facets!.state, name).toEqual(tally(oldList(items, openWork).map(item => item.state)));
    }
  }
  /** The stored totals must equal a recount of the stored items. */
  async function recount(t: Test) {
    const [counters, items] = await t.run(({ db }) => Promise.all([db.query("queueCounters").collect(), db.query("queueItems").collect()]));
    for (const counter of counters) {
      const owned = items.filter(item => item.vaultOwnerId === counter.vaultOwnerId);
      expect(counter.buckets).toEqual(tally(owned.map(queueBucket)));
      expect(owned.every(item => item.listBucket === queueBucket(item))).toBe(true);
    }
  }
  test("every filter, search and sort matches the full scan before, during and after the backfill", async () => {
    const fixture = setup(), { t, user, stranger, measure } = fixture;
    await seedQueue(fixture, 240);
    // A counter saved before buckets existed.
    await t.run(async ({ db }) => { for (const counter of await db.query("queueCounters").collect()) await db.patch(counter._id, { bucketsReady: undefined }); });
    await parity(fixture);
    while (!(await t.query(internal.listReads.status, {})).stories) await t.mutation(internal.listReads.step, {});
    await t.mutation(internal.listReads.step, {});
    expect((await t.query(internal.listReads.status, {})).queue).toBe(false);
    // Live work between two backfill pages.
    const { item } = await user.mutation(api.queue.createQueueItem, { ...scope, directive: "Saved mid-backfill", idempotencyKey: "mid" });
    await parity(fixture, few);
    await buildLists(t);
    await recount(t);
    const args = { ...scope, paginationOpts: { numItems: 25, cursor: null } };
    const browse = await measure(() => user.action(api.queue.listQueueItems, args));
    const search = await measure(() => user.action(api.queue.listQueueItems, { ...args, q: "lighthouse", sort: "title" }));
    console.info("server lists: queue", { browse: browse.cost, search: search.cost });
    expect(browse.cost.transactions).toBe(1);
    await parity(fixture);

    const change = (action: "archive" | "restore", expectedVersion: number) =>
      user.mutation(api.queue.reviewQueueItem, { ...scope, queueItemId: item._id, expectedVersion, idempotencyKey: action, action });
    const archived = await change("archive", item.version);
    await recount(t);
    await parity(fixture, few);
    await change("restore", archived.item.version);
    await recount(t);
    await user.action(api.queue.deleteQueueItem, { ...scope, queueItemId: item._id, confirmation: "delete_queue_item_and_history" });
    await settle(t);
    await recount(t);
    await parity(fixture, few);

    const page = await user.action(api.queue.listQueueItems, args);
    await expect(user.action(api.queue.listQueueItems, { ...args, priority: "high", paginationOpts: { numItems: 25, cursor: page.nextCursor } })).rejects.toThrow(/cursor/i);
    await expect(stranger.action(api.queue.listQueueItems, { ...args, q: "lighthouse" })).rejects.toThrow();
    const theirs = await stranger.action(api.queue.listQueueItems, { ...args, vaultOwnerId: other });
    expect(theirs.page.length).toBeGreaterThan(0);
    expect(theirs.page.every(row => row.vaultOwnerId === other)).toBe(true);
  }, 300_000);

  test("adopting a guest vault merges both Queues into one exact total", async () => {
    vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
    const { t, user } = setup(), guest = "guest_syntheticQueue";
    await user.mutation(api.queue.createQueueItem, { ...scope, directive: "Already mine", idempotencyKey: "mine" });
    const { item } = await user.mutation(api.queue.createQueueItem, { ...scope, directive: "From the guest", idempotencyKey: "guest" });
    await t.run(async ({ db }) => {
      const { _id, _creationTime, ...fields } = (await db.query("queueCounters").first())!;
      void _creationTime;
      const single = { totalRecords: 1, waiting: 1, buckets: { [queueBucket((await db.get(item._id))!)]: 1 } };
      await db.patch(_id, single);
      await db.insert("queueCounters", { ...fields, ...single, vaultOwnerId: guest });
      await db.patch(item._id, { vaultOwnerId: guest });
    });
    await user.mutation(api.vaultMigration.migrateGuestVault, { fromVaultOwnerId: guest, toVaultOwnerId: owner });
    await settle(t);
    await recount(t);
    expect(await user.action(api.queue.listQueueItems, { ...scope, paginationOpts: { numItems: 25, cursor: null } })).toMatchObject({ total: 2, totalIsExact: true, isDone: true });
  }, 120_000);
});
