/// <reference types="vite/client" />
import { expect, test } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { withSearchWrites } from "./searchWrites";
const modules = import.meta.glob("./**/*.ts");
const principal = { issuer: "https://synthetic.example", subject: "user_search_synthetic", clientId: "synthetic", scopes: ["family_history:read"] };

function syntheticPerson(given: string) {
  return {
    vaultOwnerId: principal.subject,
    name: { given, surname: "Synthetic" },
    sex: "unknown" as const,
    living: false,
    researchStatus: "basic" as const,
    createdAt: 1,
    updatedAt: 1,
  };
}

test("a full recent window signals uncertainty with one or zero matches", async () => {
  const t = convexTest(schema, modules);
  const oldest = await t.run(async ctx => {
    const id = await ctx.db.insert("persons", syntheticPerson("Rareancestor"));
    for (let i = 0; i < 250; i++) await ctx.db.insert("persons", syntheticPerson("Common"));
    return id;
  });
  const search = (query: string) => t.query(internal.mcpFamilyHistory.search, { principal, query, kinds: ["person"] });
  expect(await search("Rareancestor")).toMatchObject({
    results: [{ id: oldest }],
    truncated: true,
    coverage: {
      visitedKinds: [{ kind: "person", source: "recent_window", windowReached: true, matchesOmitted: false }],
      unvisitedKinds: [],
      replyCapReached: false,
    },
  });
  await t.run(ctx => ctx.db.insert("persons", syntheticPerson("Common")));
  expect(await search("Rareancestor")).toMatchObject({
    results: [], truncated: true,
    coverage: { visitedKinds: [{ kind: "person", windowReached: true }], replyCapReached: false },
  });
  while (!await t.mutation(internal.searchBackfill.step, { table: "persons" })) { /* page through migration */ }
  expect(await search("Rareancestor")).toMatchObject({
    results: [{ id: oldest }], truncated: false,
    coverage: { visitedKinds: [{ kind: "person", source: "text_index" }], replyCapReached: false },
  });
  expect((await search("")).coverage).toMatchObject({
    visitedKinds: [{ kind: "person", source: "recent_window", windowReached: true, matchesOmitted: true }],
  });
});

test("every requested kind is read in parallel, so a reply cap never hides an unvisited kind", async () => {
  const t = convexTest(schema, modules);
  const first = await t.run(ctx => ctx.db.insert("persons", syntheticPerson("Common")));
  const search = (cursor?: string) => t.query(internal.mcpFamilyHistory.search, {
    principal, query: "Common", kinds: ["topic", "place", "source", "person"], limit: 1, ...(cursor ? { cursor } : {}),
  });
  const emptyWindow = { source: "recent_window", windowReached: false, matchesOmitted: false };
  expect(await search()).toMatchObject({
    results: [{ kind: "person", id: first }], truncated: false, nextCursor: null, totalCount: 1, totalCountExact: true,
    coverage: {
      visitedKinds: [
        { kind: "person", ...emptyWindow },
        { kind: "source", ...emptyWindow },
        { kind: "place", ...emptyWindow },
        { kind: "topic", ...emptyWindow },
      ],
      unvisitedKinds: [],
      replyCapReached: true,
    },
  });
  const newest = await t.run(ctx => ctx.db.insert("persons", syntheticPerson("Common")));
  const page = await search();
  expect(page).toMatchObject({ results: [{ kind: "person", id: newest }], truncated: true, totalCount: null, totalCountAtLeast: 2 });
  expect(page.nextCursor).toEqual(expect.any(String));
  expect(await search(page.nextCursor!)).toMatchObject({ results: [{ kind: "person", id: first }], nextCursor: null, totalCountExact: true });
  await t.mutation(internal.searchBackfill.step, { table: "persons" });
  const indexed = await search();
  expect(indexed.results).toHaveLength(1);
  expect(indexed.truncated).toBe(true);
  expect(indexed.coverage).toEqual({
    status: "reported",
    visitedKinds: [
      { kind: "person", source: "text_index" },
      { kind: "source", ...emptyWindow },
      { kind: "place", ...emptyWindow },
      { kind: "topic", ...emptyWindow },
    ],
    unvisitedKinds: [], replyCapReached: true,
  });
});

test("migration gates old-row search; indexed names, aliases and tags survive edits without cross-owner or archived hits", async () => {
 const t = convexTest(schema, modules);
 const id = await t.run(async ctx => {
  const db = withSearchWrites(ctx).db;
  const row = { vaultOwnerId: principal.subject, name: { given: "Rareancestor", surname: "Synthetic" }, alternateNames: [{ type: "alias", given: "Oldalias", surname: "Synthetic" }], tags: ["researchtag"], sex: "unknown" as const, living: false, researchStatus: "basic" as const, createdAt: 1, updatedAt: 1 };
  const id = await ctx.db.insert("persons", row); // legacy row without derived fields
  await db.insert("persons", { ...row, vaultOwnerId: "user_other_synthetic" });
  await db.insert("persons", { ...row, archivedAt: 1 });
  for (let i=0;i<300;i++) await db.insert("persons", { ...row, name: { given: "Common", surname: `Synthetic${i}` }, alternateNames: [], tags: [] });
  return id;
 });
 const search = (query: string) => t.query(internal.mcpFamilyHistory.search, { principal, query, kinds: ["person"] });
 expect((await search("Rareancestor")).results).toHaveLength(0);
 while (!await t.mutation(internal.searchBackfill.step, { table: "persons" })) { /* page through migration */ }
 for (const query of ["Rareancestor", "Oldalias", "researchtag"]) expect((await search(query)).results.map(r=>r.id)).toEqual([id]);
 await t.run(ctx => withSearchWrites(ctx).db.patch(id, { name: { given: "Changedancestor", surname: "Synthetic" }, alternateNames: [], tags: [] }));
 expect((await search("Rareancestor")).results).toHaveLength(0);
 expect((await search("Changedancestor")).results.map(r=>r.id)).toEqual([id]);
 expect((await search("researchtag")).results).toHaveLength(0);
 const authenticated = t.withIdentity({ subject: principal.subject, issuer: principal.issuer });
 const duplicate = await authenticated.mutation(api.vaultMutations.upsertPerson, { vaultOwnerId: principal.subject, name: { given: " CHANGEDANCESTOR ", surname: "Synthetic" }, sex: "unknown", living: false });
 expect(duplicate).toMatchObject({ personId: id, created: false });
 const sourceInput = { vaultOwnerId: principal.subject, title: "Synthetic source", type: "census" as const, url: "https://synthetic.example/source" };
 const source = await authenticated.mutation(api.vaultMutations.upsertSource, sourceInput);
 expect(await authenticated.mutation(api.vaultMutations.upsertSource, sourceInput)).toMatchObject({ sourceId: source.sourceId, created: false });
 await t.mutation(internal.searchBackfill.step, { table: "sources" });
 expect((await t.query(internal.mcpFamilyHistory.search, { principal, query: "Synthetic", kinds: ["source"] })).results.map(r=>r.id)).toEqual([source.sourceId]);
 await t.run(ctx => withSearchWrites(ctx).db.patch("persons", id, { name: { given: "Thirdstyle", surname: "Synthetic" } }));
 expect((await search("Thirdstyle")).results.map(r=>r.id)).toEqual([id]);
 await expect(search("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen")).rejects.toThrow(/16 terms/);
 expect((await search("Common")).results).toHaveLength(25);
 const restricted = await t.query(internal.mcpFamilyHistory.search, { principal, query: "Thirdstyle", personIds: [id] });
 expect(restricted.results.map(r=>r.id)).toEqual([id]);
 expect((await t.query(internal.mcpFamilyHistory.search, { principal, query: "Common", personIds: [id] })).results).toHaveLength(0);
 expect((await t.query(internal.mcpFamilyHistory.search, { principal, query: "Common", personIds: [] })).results).toHaveLength(0);
});

test("spelling variants and research text survive a completed legacy search index", async () => {
  const t = convexTest(schema, modules);
  const [personId, taskId, findingId] = await t.run(async ctx => {
    const db = withSearchWrites(ctx).db;
    const personId = await ctx.db.insert("persons", {
      ...syntheticPerson("Canonical"),
      alternateNames: [{ given: "Aliasgiven", surname: "Aliassurname", type: "married" }],
      spellingVariants: [{ variant: "Variantname" }],
      searchText: "Canonical Synthetic Aliasgiven Aliassurname",
    });
    const taskId = await db.insert("researchTasks", {
      vaultOwnerId: principal.subject, type: "record_search", title: "Search task", description: "Taskdescription",
      notes: "Tasknotes", suggestedSources: ["Parisharchive"], status: "todo", priority: "medium", aiSuggested: true, createdAt: 1, updatedAt: 1,
    });
    const findingId = await db.insert("researchLog", {
      vaultOwnerId: principal.subject, entityType: "person", entityId: personId, activityType: "other",
      status: "done", summary: "Finding summary", details: "Findingdetails", createdAt: 1, updatedAt: 1,
      negativeSearch: { searchedTarget: "Archivecatalog", queryUsed: "Recordidentifier", resultKind: "not_found" },
    });
    await ctx.db.patch(taskId, { searchText: "Search task Taskdescription Tasknotes" });
    await ctx.db.patch(findingId, { searchText: "Finding summary Findingdetails" });
    for (const table of ["persons", "researchTasks", "researchLog"]) {
      await ctx.db.insert("searchBuildState", { table, cursor: "finished", complete: true });
    }
    await ctx.db.insert("searchBuildState", { table: "mediaPeople", cursor: "finished", complete: true });
    return [personId, taskId, findingId];
  });

  const readProjections = () => t.run(async ({ db }) => ({
    counters: await db.query("vaultCounterShards").collect(),
    explorer: await db.query("peopleExplorerRows").collect(),
    scores: await db.query("personScores").collect(),
    jobs: await db.system.query("_scheduled_functions").collect(),
  }));
  const before = await readProjections();
  for (const table of ["persons", "researchTasks", "researchLog"] as const) {
    while (!await t.mutation(internal.searchBackfill.step, { table })) { /* page through rebuild */ }
  }
  expect(await readProjections()).toEqual(before);
  for (const [query, id] of [
    ["Variantname", personId], ["Aliassurname", personId], ["Taskdescription", taskId], ["Tasknotes", taskId],
    ["Parisharchive", taskId], ["Findingdetails", findingId], ["Archivecatalog", findingId], ["Recordidentifier", findingId],
  ]) {
    expect(await t.query(internal.mcpFamilyHistory.search, { principal, query }), query).toMatchObject({
      results: [{ id }], nextCursor: null, totalCount: 1,
    });
  }
  expect(await t.query(internal.mcpFamilyHistory.search, {
    principal, query: "Variantname", personIds: [personId], kinds: ["person", "research_finding"],
  })).toMatchObject({ results: [{ id: personId, kind: "person" }] });
});

test("indexed multi-word search requires all words and keeps the last prefix", async () => {
  const t = convexTest(schema, modules);
  const newest = await t.run(async ctx => {
    for (let i = 0; i < 48; i++) await ctx.db.insert("persons", syntheticPerson(i % 2 ? "Panorama Sunrise Mountain" : "Sunrise Utah"));
    return ctx.db.insert("persons", syntheticPerson("Utah Mountain Sunrise Panorama"));
  });
  while (!await t.mutation(internal.searchBackfill.step, { table: "persons" })) { /* resume */ }
  expect(await t.query(internal.mcpFamilyHistory.search, { principal, query: "panorama sunrise mountain uta", kinds: ["person"] }))
    .toMatchObject({ results: [{ id: newest }], totalCount: 1, totalCountExact: true, refineRequired: false });
});
