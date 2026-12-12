import { afterEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { internalQuery, type QueryCtx, type MutationCtx } from "./_generated/server";
import schema from "./schema";
import { STALE_AGE } from "./personScoreModel";

const modules = import.meta.glob("./**/*.ts");
const owner = "user_storyBenchmark";
const other = "user_otherVault";
const scope = {vaultOwnerId: owner};
const base = {...scope, createdAt: 1, updatedAt: 1};
const report = {...scope, timePeriod: {startYear: 1800, endYear: 1900}, topic: "other" as const,
  title: "Industrial era", content: "Invented report", sources: []};
const story = {...base, title: "Invented story", content: "Synthetic", type: "biography" as const,
  status: "draft" as const, citationIds: [], generatedBy: "human" as const};

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

function benchmark() {
  let legacy = false;
  const counts = {transactions: 0, queries: 0, rows: 0};
  async function measure(ctx: QueryCtx) {
    const metrics = await ctx.meta.getTransactionMetrics();
    counts.transactions++;
    counts.queries += metrics.databaseQueries.used;
    counts.rows += metrics.documentsRead.used;
  }
  const t = convexTest({schema, transactionLimits: true, modules: {...modules, "./vault.ts": async () => {
    const real = await import("./vault");
    return {...real,
      getStoriesIndex: internalQuery({
        args: {vaultOwnerId: v.string(), cursor: v.optional(v.union(v.string(), v.null()))},
        handler: async (ctx, args) => {
          // Replay the original pager without charging the baseline for projection lookups.
          if (legacy) {
            const result = await ctx.db.query("stories").withIndex("by_owner_updated", q =>
              q.eq("vaultOwnerId", args.vaultOwnerId).eq("archivedAt", undefined)).order("desc")
              .paginate({cursor: args.cursor ?? null, numItems: 10, maximumRowsRead: 10, maximumBytesRead: 250_000});
            await measure(ctx);
            return {...result, page: result.page.map(row => ({storyId: row._id}))};
          }
          const result = await real.getStoriesIndex._handler(ctx, args);
          await measure(ctx);
          return result;
        },
      }),
      getStoryIndexRow: internalQuery({
        args: {vaultOwnerId: v.string(), storyId: v.id("stories")},
        handler: async (ctx, args) => {
          const result = await real.getStoryIndexRow._handler(ctx, args);
          await measure(ctx);
          return result;
        },
      }),
    };
  }}});
  const user = t.withIdentity({subject: owner});
  async function read(original = false) {
    legacy = original;
    counts.transactions = counts.queries = counts.rows = 0;
    const result = await user.action(api.vaultReads.getStoriesIndex, scope);
    return {result, cost: {...counts}};
  }
  async function parity(transactions = 1) {
    const before = await read(true);
    const after = await read();
    expect(JSON.stringify(after.result)).toBe(JSON.stringify(before.result));
    expect(after.cost.transactions).toBe(transactions);
    return after;
  }
  return {t, user, read, parity};
}

async function seed(t: ReturnType<typeof benchmark>["t"], people: number) {
  const ids = await t.run(async ({db}) => {
    const peopleIds = [];
    const media = [];
    const stories = [];
    for (let i = 0; i < people; i++) {
      const placeId = await db.insert("places", {...base, name: "Town", fullName: "Town, Region", type: "city"});
      const personId = await db.insert("persons", {...base, fsId: "SYNTH-" + i, name: {given: "Invented", surname: String(i)},
        living: false, sex: "unknown", researchStatus: "basic", birth: {date: {year: 1820, original: "1820"}}});
      peopleIds.push(personId);
      await db.insert("historicalContext", {...base, ...report, placeId});
      media.push(await db.insert("media", {...base, title: "Portrait", type: "photo", personIds: [personId, personId]}));
      await db.insert("researchChecks", {...base, personId, checkKey: "relationships", status: "needs_review",
        applicability: "required", summary: "Verify the household", completionSource: "user", confidence: 1,
        lastReviewedAt: Date.now() - STALE_AGE + 1});
      for (let n = 0; n < 5; n++) {
        const eventId = await db.insert("events", {...base, type: "census", place: {original: "Town", placeId}});
        await db.insert("personEvents", {...scope, personId, eventId, role: "primary", createdAt: 1});
        const sourceId = await db.insert("sources", {...base, title: "Invented register", type: "other"});
        const citationId = await db.insert("citations", {...base, sourceId, confidence: "high", isEvidence: true});
        await db.insert("citationLinks", {...scope, citationId, targetType: "event", targetId: eventId, createdAt: 1});
      }
    }
    for (let i = 0; i < 10; i++) stories.push(await db.insert("stories", {...story, personId: peopleIds[i % people],
      title: "Story " + i, status: i < people ? "draft" : "review", updatedAt: i + 1}));
    await db.insert("stories", {...story, updatedAt: 60, archivedAt: 0});
    await db.insert("stories", {...story, updatedAt: 70, vaultOwnerId: other});
    return {peopleIds, media, stories};
  });
  while (!await t.mutation(internal.vaultCounts.backfillStep, {})) { /* membership and scores */ }
  return ids;
}

test.each([8, 10])("10 stories / %i people: exact page, bounded reads and projection maintenance", async people => {
  vi.useFakeTimers();
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  const {t, user, read, parity} = benchmark();
  const ids = await seed(t, people);
  const before = await read(true);
  const after = await read();
  console.info("stories", {people, legacy: before.cost, projected: after.cost});
  expect(before.cost.transactions).toBe(11);
  expect(before.cost.rows).toBeGreaterThan(200);
  expect(after.cost).toEqual({transactions: 1, queries: people + 2, rows: 10 + people});
  expect(before.cost.queries).toBeGreaterThanOrEqual(15 * after.cost.queries);
  expect(before.cost.rows).toBeGreaterThanOrEqual(15 * after.cost.rows);
  expect(JSON.stringify(after.result)).toBe(JSON.stringify(before.result));
  expect(after.result.page.map(r => r._id)).toEqual([...ids.stories].reverse());
  if (people === 10) return;

  const score = await t.run(({db}) => db.query("personScoreRows").withIndex("by_record",
    q => q.eq("recordId", ids.peopleIds[0])).unique());
  await t.run(({db}) => db.patch(score!._id, {storyIndexMeta: undefined}));
  await parity(3); // two stories for the one unbackfilled person
  const step = internal.personScores.backfillStoryIndex;
  let page = await t.mutation(step, scope);
  await parity();
  const totals = await t.query(internal.personScores.totals, scope);
  await t.mutation(step, scope); // replay a committed step
  while (!page.isDone) page = await t.mutation(step, {...scope, cursor: page.continueCursor});
  expect(await t.query(internal.personScores.totals, scope)).toEqual(totals);
  vi.setSystemTime(Date.now() + 2);
  expect((await parity()).result.page[0].readiness?.staleChecksCount).toBe(1);
  expect(after.result.page[0].readiness?.staleChecksCount).toBe(0);

  const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers());
  await user.mutation(api.vaultMutations.reviewMedia, {...scope, mediaId: ids.media[0],
    reviewStatus: "reviewed", privacyLevel: "public_source", rightsStatus: "public_domain", aiUseAllowed: false});
  await parity(11); // queued discovery must not expose the previous media warning
  await settle();
  const reviewed = (await parity()).result.page.filter(r => r.person?._id === ids.peopleIds[0]);
  expect(reviewed.map(r => r.publishWarnings.some(w => w.key === "story_review"))).toEqual([false, true]);
  expect(reviewed.some(r => r.publishWarnings.some(w => w.key === "media_privacy_review"))).toBe(false);
  await user.mutation(api.vaultMutations.updateStoryStatus, {...scope, storyId: ids.stories[0], status: "review"});
  await settle();
  expect((await parity()).result.page[0].publishWarnings.some(w => w.key === "story_review")).toBe(false);
  await user.mutation(api.vaultMutations.upsertHistoricalContext, report);
  await parity(11);
  await settle();
  expect((await parity()).result.page.every(r => r.contextReportCount === 2)).toBe(true);
  await t.run(({db}) => db.patch(score!._id, {vaultOwnerId: other}));
  await parity(3);
  await expect(t.withIdentity({subject: other}).action(api.vaultReads.getStoriesIndex, scope)).rejects.toThrow(/owner_mismatch/);
});

test("context upserts and slug backfill read only the selected owner's indexed candidates", async () => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  const ranges: {table: string; index: string; ids: string[]}[] = [];
  // Observe rows before the mutation can filter them in JS. Refuse an unindexed
  // collect even if it would return the correct record after filtering.
  function trace(ctx: MutationCtx) {
    const db = new Proxy(ctx.db, {get(target, key) {
      if (key === "query") return (table: Parameters<typeof target.query>[0]) => {
        if (table !== "historicalContext" && table !== "stories") return target.query(table);
        const query = target.query(table);
        return {withIndex(...args: Parameters<typeof query.withIndex>) {
          const range = query.withIndex(...args);
          return {async collect() {
            const rows = await range.collect();
            ranges.push({table, index: args[0], ids: rows.map(r => r._id)});
            expect(rows.every(r => r.vaultOwnerId === owner)).toBe(true);
            return rows;
          }};
        }};
      };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    }});
    return {...ctx, db};
  }
  const t = convexTest(schema, {...modules, "./vaultMutations.ts": async () => {
    const real = await import("./vaultMutations");
    const instrument = (fn: typeof real.upsertHistoricalContext | typeof real.backfillStoryPublicSlugs) =>
      ({...fn, _handler: (ctx: MutationCtx, args: never) => fn._handler(trace(ctx), args)});
    return {...real, upsertHistoricalContext: instrument(real.upsertHistoricalContext),
      backfillStoryPublicSlugs: instrument(real.backfillStoryPublicSlugs)};
  }});
  const ids = await t.run(async ({db}) => {
    const placeId = await db.insert("places", {...base, name: "Parish", fullName: "Parish", type: "parish"});
    for (let i = 0; i < 30; i++) {
      await db.insert("historicalContext", {...base, ...report, vaultOwnerId: other, placeId: i % 2 ? placeId : undefined});
    }
    await db.insert("historicalContext", {...base, ...report, archivedAt: 0});
    await db.insert("stories", {...story, vaultOwnerId: other});
    const local = await db.insert("historicalContext", {...base, ...report, placeId});
    const global = await db.insert("historicalContext", {...base, ...report});
    return {placeId, local, global, story: await db.insert("stories", story)};
  });
  const user = t.withIdentity({subject: owner});
  for (const [placeId, id] of [[undefined, ids.global], [ids.placeId, ids.local]] as const) {
    const result = await user.mutation(api.vaultMutations.upsertHistoricalContext,
      {...report, title: " INDUSTRIAL ERA ", content: "Updated", placeId});
    expect(result).toEqual({historicalContextId: id, created: false});
    expect(ranges.pop()).toEqual({table: "historicalContext", index: "by_owner_place_order", ids: [id]});
  }
  expect(await user.mutation(api.vaultMutations.backfillStoryPublicSlugs, scope)).toEqual({checked: 1, updated: 1});
  expect(ranges).toEqual([{table: "stories", index: "by_owner", ids: [ids.story]}]);
});

test.each([false, true])("guest context adoption refreshes existing stories, with guest person = %s", async withPerson => {
  vi.useFakeTimers();
  vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
  const {t, user, parity} = benchmark();
  const guest = "guest_inventedStory";
  await t.run(async ({db}) => {
    const person = {...base, name: {given: "Invented", surname: "Ancestor"}, living: false,
      sex: "unknown" as const, researchStatus: "basic" as const};
    const personId = await db.insert("persons", person);
    await db.insert("stories", {...story, personId});
    if (withPerson) await db.insert("persons", {...person, vaultOwnerId: guest});
    await db.insert("historicalContext", {...base, ...report, vaultOwnerId: guest});
  });
  while (!await t.mutation(internal.vaultCounts.backfillStep, {})) { /* membership and scores */ }
  expect((await parity()).result.page[0].contextReportCount).toBe(0);
  await user.mutation(api.vaultMigration.migrateGuestVault, {fromVaultOwnerId: guest, toVaultOwnerId: owner});
  const pending = await parity(2);
  expect(pending.result.page[0].contextReportCount).toBe(1);
  expect(pending.result.page[0].publishWarnings.some(w => w.key === "historical_context")).toBe(false);
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  expect((await parity()).result).toEqual(pending.result);
});
