import { expect, test } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { seedGrant, type SeedGrantOptions } from "../lib/mcp/testSupport";
import { hashMcpInput } from "../lib/mcp/contract";
import { treeImportBatchSchema, type TreeImportBatch } from "../lib/mcp/treeImport";

const modules = import.meta.glob("./**/*.ts");
const owner = "user_synthetic_tree_a";
const principal = { subject: owner, issuer: "https://identity.example.test", clientId: "synthetic-mcp-client", scopes: [] };
const person = (n: number, given = `Synthetic ${n}`) => ({ fsId: `TEST-${n}`, name: { given, surname: "Fixture" } });
const parent = (n: number) => ({
  fsId: `edge-${n}`, type: "ParentChild" as const, person1FsId: person(n - 1).fsId, person2FsId: person(n).fsId,
});

async function setup(options: Partial<SeedGrantOptions> = {}) {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const grantId = await seedGrant(t, { vaultOwnerId: owner, ...options });
  const identity = { principal: { ...principal, subject: options.vaultOwnerId ?? owner, clientId: options.clientId ?? principal.clientId }, grantId };
  return {
    t, identity,
    send: (input: TreeImportBatch) => t.action(internal.treeImport.importBatch, { ...identity, input }),
    status: (importKey: string) => t.query(internal.treeImport.getImport, { ...identity, importKey }),
    async interruptAfterFirstChunk(input: TreeImportBatch) {
      const parsed = treeImportBatchSchema.parse(input);
      return t.mutation(internal.treeImport.applyBatchChunk, { ...identity, input: parsed, requestHash: await hashMcpInput(parsed) });
    },
  };
}

test("previews a mixed batch with no writes and retains separate same-name identities", async () => {
  const { t, send, status } = await setup();
  const input: TreeImportBatch = {
    importKey: "synthetic-preview",
    batchIndex: 0,
    cursor: "after-fixture-1",
    people: [person(0), person(1, "Synthetic 0"), person(2, " "), { fsId: "OTHER-2", name: { given: "", surname: "" } }],
    relationships: [parent(1), { ...parent(2), person2FsId: "OTHER-2" }, { ...parent(3), person2FsId: person(2).fsId }],
  };
  const preview = await send({ ...input, dryRun: true });
  expect(preview).toMatchObject({ dryRun: true, nextBatchIndex: 0, cursor: null });
  expect(await status(input.importKey)).toEqual({ exists: false, cursor: null, nextBatchIndex: 0, pendingRowsApplied: 0 });
  expect(await t.run(async ctx => ({
    people: await ctx.db.query("persons").collect(),
    links: await ctx.db.query("relationships").collect(),
    suggestions: await ctx.db.query("connections").collect(),
    receipts: await ctx.db.query("treeImportBatches").collect(),
    history: await ctx.db.query("agentActivity").collect(),
  }))).toEqual({ people: [], links: [], suggestions: [], receipts: [], history: [] });
  const result = await send(input);
  expect(result.results.map(({ recordId: _r, personId: _p, ...rest }) => rest)).toEqual(preview.results);
  expect(result.results.map(row => row.status)).toEqual(["created", "created", "created", "failed", "created", "failed", "failed"]);
  expect(result.results[0]).toMatchObject({ kind: "person", fsId: person(0).fsId, personId: expect.any(String), recordId: expect.any(String) });
  expect(result.results[1].suggestions).toBe(1);
  const { people, links, suggestions } = await t.run(async ctx => ({
    people: await ctx.db.query("persons").collect(),
    links: await ctx.db.query("relationships").collect(),
    suggestions: await ctx.db.query("connections").collect(),
  }));
  expect(people.every(row => row.living && row.livingStatusUnknown && row.creationProvenance?.method === "import")).toBe(true);
  expect(links[0]).toMatchObject({ person1: people[0]._id, person2: people[1]._id, reviewStatus: "proposed" });
  expect(suggestions[0]).toMatchObject({
    from: { id: people[1]._id }, to: { id: people[0]._id }, state: "proposed", relation: "possibly_same_as",
  });
});

test("holds conflicting and archived IDs and preserves manual corrections and review decisions", async () => {
  const { t, send, identity } = await setup();
  const foreign = "user_synthetic_tree_b";
  const { accepted, imported } = await t.run(async ctx => {
    const payload = { sex: "unknown" as const, living: false, researchStatus: "basic" as const, createdAt: 1, updatedAt: 1 };
    const existing = await ctx.db.insert("persons", { ...payload, vaultOwnerId: owner, ...person(0, "Owner name") });
    const other = await ctx.db.insert("persons", { ...payload, vaultOwnerId: owner, ...person(1) });
    const child = await ctx.db.insert("persons", { ...payload, vaultOwnerId: owner, ...person(2) });
    await ctx.db.insert("persons", { ...payload, vaultOwnerId: foreign, ...person(3) });
    await ctx.db.insert("persons", { ...payload, vaultOwnerId: owner, ...person(4), archivedAt: 2 });
    for (const label of ["Duplicate one", "Duplicate two"]) await ctx.db.insert("persons", { ...payload, vaultOwnerId: owner, ...person(5, label) });
    const accepted = await ctx.db.insert("relationships", {
      ...{ createdAt: 1, updatedAt: 1 }, vaultOwnerId: owner, person1: existing, person2: child, type: "ParentChild",
      childRelationType: "Adopted", reviewStatus: "accepted",
    });
    return { accepted, imported: other };
  });
  const alternate = { ...parent(2), fsId: "pair", parentSlot: "parent1" as const, person1FsId: person(0).fsId };
  const otherParent = { ...alternate, parentSlot: "parent2" as const, person1FsId: person(1).fsId };
  const reverse = { ...alternate, person1FsId: person(2).fsId, person2FsId: person(0).fsId };
  const info = await send({
    importKey: "synthetic-identities", batchIndex: 0,
    people: [person(0), person(3), person(4), person(5), person(6), person(6, "Other candidate"), person(7)],
    relationships: [{ ...alternate, childRelationType: "Biological" }, otherParent, parent(3), parent(4), parent(6)],
  });
  expect(info.results.map(row => [row.status, row.code])).toEqual([
    ["kept", "PERSON_NAME_DIFFERS"], ["created", undefined], ["failed", "ARCHIVED_PERSON"],
    ["failed", "AMBIGUOUS_PERSON_ID"], ["failed", "DUPLICATE_BATCH_ID"], ["failed", "DUPLICATE_BATCH_ID"],
    ["created", undefined], ["linked", "RELATIONSHIP_LINEAGE_DIFFERS"], ["created", undefined], ["created", undefined],
    ["failed", "UNRESOLVED_PERSON"], ["failed", "UNRESOLVED_PERSON"],
  ]);
  expect(await t.run(ctx => ctx.db.get(accepted))).toMatchObject({ reviewStatus: "accepted", childRelationType: "Adopted", familySearchId: "pair", treeImportParentSlot: "parent1" });
  const next = await send({
    importKey: "synthetic-identities", batchIndex: 1, people: [person(7, "Refreshed")],
    relationships: [reverse, { ...parent(2), fsId: "different-source", person1FsId: person(0).fsId }],
  });
  expect(next.results.map(row => [row.status, row.code])).toEqual([
    ["updated", undefined], ["failed", "RELATIONSHIP_ID_CONFLICT"], ["failed", "RELATIONSHIP_PAIR_CONFLICT"],
  ]);

  const fresh = await t.run(ctx => ctx.db.query("persons").withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", person(7).fsId)).unique());
  expect(fresh?.name.given).toBe("Refreshed");
  await expect(t.mutation(internal.mcpFamilyHistory.savePerson, {
    ...identity, operationId: "bypass-tree-identity", requestHash: "tree-identity-hash",
    input: { mode: "update", personId: fresh!._id, expectedUpdatedAt: fresh!.updatedAt, living: false },
  })).rejects.toThrow(/FORBIDDEN/);
  await t.run(ctx => ctx.db.patch(fresh!._id, { name: person(7, "Owner correction").name }));
  const kept = await send({ importKey: "synthetic-identities", batchIndex: 2, people: [person(7, "Changed upstream")] });
  expect(kept.results[0]).toMatchObject({ status: "kept", code: "PERSON_NAME_DIFFERS" });
  expect(await t.run(ctx => ctx.db.get(imported))).toMatchObject(person(1));
});

test("isolates sessions, lookups and exports by vault and refuses selected-people grants", async () => {
  const { t, send, identity } = await setup();
  const input = { importKey: "synthetic-scope", batchIndex: 0, cursor: "cursor-a", people: [person(0)] };
  await send(input);
  const restricted = await seedGrant(t, { vaultOwnerId: owner, clientId: "restricted-tree-client", boundary: { kind: "selected_people", personIds: [] } });
  const limited = { principal: { ...principal, clientId: "restricted-tree-client" }, grantId: restricted };
  await expect(t.action(internal.treeImport.importBatch, { ...limited, input: { ...input, dryRun: true } })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);
  await expect(t.query(internal.treeImport.getImport, { ...limited, importKey: input.importKey })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);
  const second = await seedGrant(t, { vaultOwnerId: owner, clientId: "second-tree-client" });
  await expect(t.query(internal.treeImport.getImport, {
    principal: { ...principal, clientId: "second-tree-client" }, grantId: second, importKey: input.importKey,
  })).rejects.toThrow(/NOT_FOUND/);
  const other = "user_synthetic_tree_b";
  const grantId = await seedGrant(t, { vaultOwnerId: other });
  const foreign = { principal: { ...principal, subject: other }, grantId };
  await expect(t.query(internal.treeImport.getImport, {
    ...foreign, grantId: identity.grantId, importKey: input.importKey,
  })).rejects.toThrow(/GRANT_REQUIRED/);
  expect(await t.query(internal.treeImport.getImport, { ...foreign, importKey: input.importKey })).toMatchObject({ exists: false });
  await t.action(internal.treeImport.importBatch, { ...foreign, input: { ...input, cursor: "cursor-b" } });

  for (const table of ["treeImports", "treeImportBatches", "persons"]) {
    const result = await t.withIdentity({ subject: owner }).action(api.yourData.exportPage, { vaultOwnerId: owner, table, cursor: null });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ vaultOwnerId: owner });
    expect(JSON.stringify(result)).not.toContain("cursor-b");
  }
});

test("concurrent retries commit each chunk and its completion once", async () => {
  const { t, send, status } = await setup();
  const input = {
    importKey: "concurrent-synthetic-tree", batchIndex: 0, cursor: "after-concurrent-batch",
    people: Array.from({ length: 34 }, (_, index) => person(index)),
  };
  const [first, second] = await Promise.all([send(input), send(input)]);
  expect(first.results).toEqual(second.results);
  expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
  expect(await status(input.importKey)).toMatchObject({ nextBatchIndex: 1, cursor: input.cursor });
  expect(await t.run(async ctx => ({
    people: (await ctx.db.query("persons").collect()).length,
    activity: (await ctx.db.query("agentActivity").collect()).length,
  }))).toEqual({ people: 34, activity: 1 });
});

test.runIf(process.env.AWF_TEST_TREE_IMPORT_5K === "1")("5,000 synthetic people plus links survive interruption, replay and conflicts", { timeout: 600_000 }, async () => {
  const { t, send, status, interruptAfterFirstChunk } = await setup();
  const importKey = "synthetic-5000-tree";
  const create = (batchIndex: number): TreeImportBatch => {
    const first = batchIndex * 250;
    const people = Array.from({ length: 250 }, (_, i) => person(first + i));
    const relationships = people.map((_, i) => first + i).filter(n => n > 0).map(parent);
    return { importKey, batchIndex, cursor: `next-${first + 250}`, people, relationships };
  };
  await expect(send(create(1))).rejects.toThrow(/Expected batch index 0/);
  const first = create(0);
  expect((await interruptAfterFirstChunk(first)).done).toBe(false);
  expect(await status(importKey)).toEqual({ exists: true, nextBatchIndex: 0, cursor: null, pendingRowsApplied: 32 });
  await expect(send({ ...first, cursor: "changed" })).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);
  const result = await send(first);
  expect(result.results).toHaveLength(499);
  expect(result.results.every(row => row.status === "created")).toBe(true);
  for (let index = 1; index < 20; index++) {
    const batch = create(index);
    const result = await send(batch);
    expect(result.results).toHaveLength(500);
    expect(result.results.every(row => row.status === "created")).toBe(true);
    if (index === 9) {
      const replay = await send(batch);
      expect(replay).toEqual({ ...result, replayed: true });
    }
  }
  const old = await send(first);
  expect(old).toEqual({ ...result, nextBatchIndex: 20, cursor: "next-5000", replayed: true });
  const conflict = await send({
    importKey, batchIndex: 20, cursor: "checked-conflicts",
    people: [person(5000, person(0).name.given), person(18), person(18, "Competing name")],
    relationships: [{ ...parent(5), person2FsId: person(6).fsId }],
  });
  expect(conflict.results.map(row => [row.status, row.code])).toEqual([
    ["created", undefined], ["failed", "DUPLICATE_BATCH_ID"], ["failed", "DUPLICATE_BATCH_ID"], ["failed", "RELATIONSHIP_ID_CONFLICT"],
  ]);
  expect(conflict.results[0].suggestions).toBe(1);
  expect(await t.run(async ctx => ({
    people: (await ctx.db.query("persons").collect()).length,
    relationships: (await ctx.db.query("relationships").collect()).length,
    receipts: (await ctx.db.query("treeImportBatches").collect()).length,
    activity: (await ctx.db.query("agentActivity").collect()).length,
  }))).toEqual({ people: 5001, relationships: 4999, receipts: 21, activity: 21 });
});

test("imports a rich graph, preserves original wording and replays across batches", async () => {
  const { t, send } = await setup();
  const eventKey = "census-page-7";
  const input: TreeImportBatch = {
    importKey: "rich-tree", batchIndex: 0,
    people: [{ ...person(1), sex: "female", living: false, death: { date: "1962" },
      birth: { date: "ABT 1888", place: "Invented Township" },
      spellingVariants: [{ variant: "Fiksture" }], proofLevel: "audited",
      proofAuditNote: "Cross-checked 1920 census transcription and 1962 death date.", model: "Self-reported fixture" }],
    events: [{ importKey: eventKey, personFsId: person(1).fsId, type: "census", date: "1920", role: "primary" }],
    sources: [{
      fsId: "RECORD:SYNTHETIC-7", importKey: "census-7", type: "census", title: "Invented census",
      citations: [{ importKey: "page-7", personFsId: person(1).fsId, eventImportKey: eventKey, page: "Sheet 7" }],
      sourceContents: [{ importKey: "transcription", kind: "transcription", text: "  Exact text\n", madeBy: "indexer" }],
      sourceFacts: [{ importKey: "claim-1", citationImportKey: "page-7", personFsId: person(1).fsId, factType: "census_residence",
        label: "Residence", value: "Invented Township", evidenceValuation: "primary_derivative", whyLeading: "Reads consistently across both columns." }],
    }],
  };
  const preview = await send({ ...input, dryRun: true });
  expect(preview.results.map(row => row.status)).toEqual(["created", "created", "created"]);
  const saved = await send(input);
  expect(saved.results.map(row => row.status)).toEqual(["created", "created", "created"]);
  expect(await send(input)).toEqual({ ...saved, replayed: true });
  const next = await send({ ...input, batchIndex: 1, sources: [input.sources![0]] });
  expect(next.results.map(row => row.status)).toEqual(["unchanged", "unchanged", "unchanged"]);
  const data = await t.run(async ctx => ({
    people: await ctx.db.query("persons").collect(),
    events: await ctx.db.query("events").collect(),
    roles: await ctx.db.query("personEvents").collect(),
    sources: await ctx.db.query("sources").collect(),
    facts: await ctx.db.query("sourceFacts").collect(),
    original: await ctx.db.query("sourceContents").collect(),
    links: await ctx.db.query("citationLinks").collect(),
  }));
  expect(data.people[0]).toMatchObject({ living: false, sex: "female", birth: { date: { original: "ABT 1888", year: 1888 } },
    proofLevel: "audited", proofProvenance: { actorKind: "ai", model: "Self-reported fixture", whyLeading: "Cross-checked 1920 census transcription and 1962 death date." },
    creationProvenance: { actorId: principal.clientId, actorKind: "chosen_ai" } });
  expect(data.events).toHaveLength(1);
  expect(data.roles).toMatchObject([{ personId: data.people[0]._id, eventId: data.events[0]._id }]);
  expect(data.sources).toHaveLength(1);
  expect(data.original).toMatchObject([{ text: "  Exact text\n", madeBy: { kind: "indexer" } }]);
  expect(data.facts).toMatchObject([{ status: "candidate", proofLevel: "harvested", evidenceValuation: "primary_derivative",
    auditTrail: [{ level: "harvested", actorKind: "ai" }] }]);
  expect(data.links.map(row => row.targetType).sort()).toEqual(["event", "person"]);
});

test("rejects age-based death, human proof rungs, and oversized nested imports", () => {
  const base = { importKey: "bad-input", batchIndex: 0 };
  expect(treeImportBatchSchema.safeParse({ ...base, people: [{ ...person(6), living: false, birth: { date: "1780" } }] }).success).toBe(false);
  expect(treeImportBatchSchema.safeParse({ ...base, people: [{ ...person(6), proofLevel: "accepted" }] }).success).toBe(false);
  expect(treeImportBatchSchema.safeParse({ ...base, people: [{ ...person(6), proofLevel: "audited" }] }).success).toBe(false);
  expect(treeImportBatchSchema.safeParse({ ...base, people: [{ ...person(6), proofLevel: "harvested", proofAuditNote: "Should be rejected on harvested" }] }).success).toBe(false);
  expect(treeImportBatchSchema.safeParse({
    ...base,
    people: Array.from({ length: 499 }, (_, index) => person(index)),
    sources: [{ importKey: "source", title: "Sample", citations: [{ importKey: "cite" }] }],
  }).success).toBe(false);
  expect(treeImportBatchSchema.safeParse({
    ...base,
    sources: [{ importKey: "source", title: "Sample", sourceContents: [{ importKey: "blank-text", kind: "indexed_text", text: " \t\n " }] }],
  }).success).toBe(false);
  expect(treeImportBatchSchema.safeParse({
    ...base,
    sources: [{ importKey: "source", title: "Sample", sourceContents: [{ importKey: "blank-with-fields", kind: "indexed_text", text: " \t\n ", fields: [{ label: "Name", value: "Test" }] }] }],
  }).success).toBe(false);
  expect(treeImportBatchSchema.safeParse({
    ...base,
    sources: [{ importKey: "source", title: "Sample", sourceContents: [{ importKey: "valid-verbatim", kind: "indexed_text", text: "  1871 BARGERY, MARY JANE\n" }] }],
  }).success).toBe(true);
});

test("imports GEDCOM 5.5.1 in one call or out-of-order parts via MCP with grant isolation and replay safety", async () => {
  const { t, identity } = await setup();
  const sampleGedcom = [
    "0 HEAD",
    "1 GEDC",
    "2 VERS 5.5.1",
    "1 CHAR UTF-8",
    "0 @I1@ INDI",
    "1 NAME Clara /Mercer/",
    "1 SEX F",
    "1 BIRT",
    "2 DATE 1890",
    "2 PLAC Logan, Utah",
    "1 DEAT",
    "2 DATE 1965",
    "0 @I2@ INDI",
    "1 NAME Henry /Mercer/",
    "1 SEX M",
    "1 BIRT",
    "2 DATE 1860",
    "1 DEAT",
    "2 DATE 1930",
    "0 @F1@ FAM",
    "1 HUSB @I2@",
    "1 CHIL @I1@",
    "0 TRLR",
  ].join("\n");

  const runGedcom = (input: Record<string, unknown>, customGrant = identity.grantId, customPrincipal = identity.principal) =>
    t.action(internal.treeImport.importGedcom, { principal: customPrincipal, grantId: customGrant, input });

  // Single-call import creates people + vital events + proposed ParentChild relationship attributed to chosen_ai.
  const single = await runGedcom({ importKey: "ged-single", text: sampleGedcom });
  expect(single).toMatchObject({
    status: "imported",
    importKey: "ged-single",
    version: "5.5.1",
    added: { person: 2, relationship: 1, event: 4, source: 0 },
    skipped: 0,
    nextRecommendedTool: "family_history_get_gap_radar",
  });
  const people = await t.run(ctx => ctx.db.query("persons").collect());
  expect(people).toHaveLength(2);
  expect(people.every(p => p.creationProvenance?.actorKind === "chosen_ai" && p.creationProvenance?.method === "import")).toBe(true);
  const rels = await t.run(ctx => ctx.db.query("relationships").collect());
  expect(rels).toHaveLength(1);
  expect(rels[0]).toMatchObject({ type: "ParentChild", reviewStatus: "proposed" });

  // Replay-safe: re-importing the same GEDCOM adds zero duplicates.
  const replay = await runGedcom({ importKey: "ged-single-replay", text: sampleGedcom });
  expect(replay).toMatchObject({ status: "imported", added: { person: 0, relationship: 0, event: 0, source: 0 } });

  // Multi-part out-of-order import: send part 2, then part 0, then part 1 -> imports and cleans up staged parts.
  const cut1 = Math.floor(sampleGedcom.length / 3);
  const cut2 = Math.floor((sampleGedcom.length * 2) / 3);
  const parts = [sampleGedcom.slice(0, cut1), sampleGedcom.slice(cut1, cut2), sampleGedcom.slice(cut2)];
  const p2 = await runGedcom({ importKey: "ged-multi", partIndex: 2, totalParts: 3, text: parts[2] });
  expect(p2).toEqual({ status: "part_stored", importKey: "ged-multi", partIndex: 2, totalParts: 3, receivedParts: [2], missingParts: [0, 1] });

  // Different grant cannot touch an active importKey.
  const otherGrant = await seedGrant(t, { vaultOwnerId: owner, clientId: "other-ai" });
  await expect(runGedcom({ importKey: "ged-multi", partIndex: 0, totalParts: 3, text: parts[0] }, otherGrant, { ...principal, clientId: "other-ai" })).rejects.toThrow(/NOT_FOUND/);

  // Mismatched totalParts is rejected.
  await expect(runGedcom({ importKey: "ged-multi", partIndex: 0, totalParts: 2, text: parts[0] })).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);

  // Re-sending part 2 with identical bytes is idempotent; modified bytes conflict.
  expect(await runGedcom({ importKey: "ged-multi", partIndex: 2, totalParts: 3, text: parts[2] })).toEqual(p2);
  await expect(runGedcom({ importKey: "ged-multi", partIndex: 2, totalParts: 3, text: `${parts[2]} ` })).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);

  const p0 = await runGedcom({ importKey: "ged-multi", partIndex: 0, totalParts: 3, text: parts[0] });
  expect(p0).toEqual({ status: "part_stored", importKey: "ged-multi", partIndex: 0, totalParts: 3, receivedParts: [0, 2], missingParts: [1] });
  // Only one scheduled cleanup job is created for the importKey across multiple staged parts.
  const scheduledAfterParts = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
  expect(scheduledAfterParts.filter(job => job.name.includes("cleanupExpiredGedcomParts") && JSON.stringify(job.args).includes("ged-multi"))).toHaveLength(1);

  const p1 = await runGedcom({ importKey: "ged-multi", partIndex: 1, totalParts: 3, text: parts[1] });
  expect(p1).toMatchObject({ status: "imported", replayed: false, importKey: "ged-multi", version: "5.5.1" });
  expect(await t.run(ctx => ctx.db.query("gedcomUploadParts").collect())).toHaveLength(0);

  // Retrying the final part (or any earlier part) of a completed multi-part GEDCOM returns the completed receipt (not a fresh part_stored).
  expect(await runGedcom({ importKey: "ged-multi", partIndex: 1, totalParts: 3, text: parts[1] })).toEqual({ ...p1, replayed: true });
  expect(await runGedcom({ importKey: "ged-multi", partIndex: 0, totalParts: 3, text: parts[0] })).toEqual({ ...p1, replayed: true });
  // Reusing a completed importKey with different payload is rejected.
  await expect(runGedcom({ importKey: "ged-multi", partIndex: 1, totalParts: 3, text: `${parts[1]}\n` })).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);

  // Active importing lock blocks concurrent re-entry with STALE_VERSION (same payload) or IDEMPOTENCY_CONFLICT (different payload).
  await t.run(async ctx => {
    const row = await ctx.db.query("gedcomImports").withIndex("by_owner_key", q => q.eq("vaultOwnerId", owner).eq("importKey", "ged-multi")).unique();
    await ctx.db.patch(row!._id, { state: "importing", expiresAt: Date.now() + 60_000 });
  });
  await expect(runGedcom({ importKey: "ged-multi", partIndex: 1, totalParts: 3, text: parts[1] })).rejects.toThrow(/STALE_VERSION/);
  await expect(runGedcom({ importKey: "ged-multi", partIndex: 1, totalParts: 3, text: `${parts[1]}x` })).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);

  // Selected-people grant is refused for whole-workspace GEDCOM import.
  const narrowGrant = await seedGrant(t, { vaultOwnerId: owner, clientId: "narrow-ai", boundary: { kind: "selected_people", personIds: [String(people[0]._id)] } });
  await expect(runGedcom({ importKey: "ged-narrow", text: sampleGedcom }, narrowGrant, { ...principal, clientId: "narrow-ai" })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

  // Corrupt multi-part GEDCOM returns VALIDATION_ERROR and cleans up staged parts.
  await runGedcom({ importKey: "ged-bad", partIndex: 0, totalParts: 2, text: "0 HEAD\n" });
  await expect(runGedcom({ importKey: "ged-bad", partIndex: 1, totalParts: 2, text: "GARBAGE" })).rejects.toThrow(/VALIDATION_ERROR/);
  expect(await t.run(ctx => ctx.db.query("gedcomUploadParts").collect())).toHaveLength(0);
});

test("enforces 3 MiB combined GEDCOM cap, bounded active staging per grant, and zero partial writes on usage-limit refusals", async () => {
  const { t, identity } = await setup();
  const runGedcom = (input: Record<string, unknown>) =>
    t.action(internal.treeImport.importGedcom, { principal: identity.principal, grantId: identity.grantId, input });

  // 1. Combined 3 MiB ceiling: 15 * 200,000 B = 3,000,000 B; 16th part of 145,729 B exceeds 3,145,728 B and is rejected.
  const chunk200k = "A".repeat(200_000);
  for (let i = 0; i < 15; i++) {
    const res = await runGedcom({ importKey: "ged-3mib", partIndex: i, totalParts: 16, text: chunk200k });
    expect(res).toMatchObject({ status: "part_stored", partIndex: i, totalParts: 16 });
  }
  await expect(
    runGedcom({ importKey: "ged-3mib", partIndex: 15, totalParts: 16, text: "B".repeat(145_729) }),
  ).rejects.toThrow(/3 MiB/);

  // 2. Bounded active staging per grant: 4 active sessions allowed (ged-3mib + 3 more); 5th fails.
  for (let k = 1; k <= 3; k++) {
    await runGedcom({ importKey: `ged-active-${k}`, partIndex: 0, totalParts: 2, text: "0 HEAD\n" });
  }
  await expect(
    runGedcom({ importKey: "ged-active-overflow", partIndex: 0, totalParts: 2, text: "0 HEAD\n" }),
  ).rejects.toThrow(/Too many active GEDCOM uploads/);

  // Clear staged sessions before testing usage-limit preflight.
  await t.run(async ctx => {
    for (const row of await ctx.db.query("gedcomUploadParts").collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query("gedcomImports").collect()) await ctx.db.delete(row._id);
  });

  // 3. Usage limits enforcement="on" with mcpBatchMaxItems=1:
  //    a) GEDCOM with source+citation (indivisible 2-item chunk) fails preflight with REQUEST_TOO_LARGE and writes ZERO rows!
  await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", {
      key: "site",
      enforcement: "on",
      mcpBatchMaxItems: 1,
      backfillCompletedAt: 1,
      updatedAt: 0,
      updatedBy: "synthetic-admin",
    });
  });
  const gedcomWithSource = [
    "0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8",
    "0 @I1@ INDI", "1 NAME Arthur /Pendleton/", "1 SEX M", "1 BIRT", "2 DATE 1880", "1 DEAT", "2 DATE 1940",
    "1 SOUR @S1@", "2 PAGE p. 12",
    "0 @S1@ SOUR", "1 TITL 1900 Census",
    "0 TRLR",
  ].join("\n");
  await expect(runGedcom({ importKey: "ged-preflight-refuse", text: gedcomWithSource })).rejects.toThrow(/REQUEST_TOO_LARGE/);
  expect(await t.run(ctx => ctx.db.query("persons").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("sources").collect())).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("events").collect())).toHaveLength(0);

  //    b) GEDCOM with people + vital events adapts to maxItems=1 and imports cleanly!
  const gedcomPeopleOnly = [
    "0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8",
    "0 @I1@ INDI", "1 NAME Arthur /Pendleton/", "1 SEX M", "1 BIRT", "2 DATE 1880", "1 DEAT", "2 DATE 1940",
    "0 @I2@ INDI", "1 NAME Mabel /Pendleton/", "1 SEX F", "1 BIRT", "2 DATE 1882", "1 DEAT", "2 DATE 1945",
    "0 @F1@ FAM", "1 HUSB @I1@", "1 WIFE @I2@",
    "0 TRLR",
  ].join("\n");
  const adapted = await runGedcom({ importKey: "ged-adapt-1", text: gedcomPeopleOnly });
  expect(adapted).toMatchObject({ status: "imported", added: { person: 2, relationship: 1, event: 4, source: 0 } });

  //    c) Tight mcpBatchMaxBytes=120 refuses preflight with REQUEST_TOO_LARGE and writes ZERO new people!
  await t.run(async ctx => {
    const settings = await ctx.db.query("usageLimitSettings").first();
    await ctx.db.patch(settings!._id, { mcpBatchMaxItems: 32, mcpBatchMaxBytes: 120 });
  });
  const gedcomBytesFail = [
    "0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8",
    "0 @I9@ INDI", "1 NAME Beatrice /Pendleton/", "1 SEX F", "1 BIRT", "2 DATE 1899", "1 DEAT", "2 DATE 1970",
    "0 TRLR",
  ].join("\n");
  await expect(runGedcom({ importKey: "ged-bytes-refuse", text: gedcomBytesFail })).rejects.toThrow(/REQUEST_TOO_LARGE/);
  expect(await t.run(ctx => ctx.db.query("persons").collect())).toHaveLength(2);

  //    d) Tight 330-byte cap accepts a source titled "Census" with 100 ASCII chars of transcription (omits empty citations[]).
  await t.run(async ctx => {
    const settings = await ctx.db.query("usageLimitSettings").first();
    await ctx.db.patch(settings!._id, { mcpBatchMaxItems: 32, mcpBatchMaxBytes: 330 });
  });
  const gedcomTightSource = [
    "0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8",
    "0 @S1@ SOUR", "1 TITL Census", `1 TEXT ${"x".repeat(100)}`,
    "0 TRLR",
  ].join("\n");
  const tightResult = await runGedcom({ importKey: "ged-tight-source", text: gedcomTightSource });
  expect(tightResult).toMatchObject({ status: "imported", added: { source: 1 } });

  // 4. Repeated invalid GEDCOMs leave ZERO pending cleanup jobs and ZERO leaked sessions.
  await expect(runGedcom({ importKey: "ged-bad-repeat", text: "NOT A GEDCOM" })).rejects.toThrow(/VALIDATION_ERROR/);
  await expect(runGedcom({ importKey: "ged-bad-repeat", text: "STILL NOT A GEDCOM" })).rejects.toThrow(/VALIDATION_ERROR/);
  const pendingBadJobs = await t.run(async ctx => {
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    return jobs.filter(j => j.state.kind === "pending" && JSON.stringify(j.args).includes("ged-bad-repeat"));
  });
  expect(pendingBadJobs).toHaveLength(0);
  expect(await t.run(ctx => ctx.db.query("gedcomImports").withIndex("by_owner_key", q => q.eq("vaultOwnerId", owner).eq("importKey", "ged-bad-repeat")).unique())).toBeNull();

  // 5. Lease extension near expiry replaces the single cleanup job; stale/expired worker cannot clobber replacement upload.
  await t.run(async ctx => {
    const settings = await ctx.db.query("usageLimitSettings").first();
    await ctx.db.patch(settings!._id, { mcpBatchMaxItems: 32, mcpBatchMaxBytes: 1_000 });
  });
  await runGedcom({ importKey: "ged-fence", partIndex: 0, totalParts: 2, text: "0 HEAD\n1 GEDC\n2 VERS 5.5.1\n" });
  const priorLease = Date.now() + 5_000;
  const oldSession = await t.run(async ctx => {
    const row = await ctx.db.query("gedcomImports").withIndex("by_owner_key", q => q.eq("vaultOwnerId", owner).eq("importKey", "ged-fence")).unique();
    // Simulate near-expiry staging -> final part extends lease and reschedules cleanup uniquely.
    await ctx.db.patch(row!._id, { expiresAt: priorLease });
    return row!._id;
  });
  const claimedExtended = await t.mutation(internal.treeImport.claimOrStageGedcom, {
    principal: identity.principal, grantId: identity.grantId, importKey: "ged-fence",
    partIndex: 1, totalParts: 2, text: "0 @I5@ INDI\n1 NAME Owen /Lane/\n0 TRLR", textHash: "hash-p1", byteLength: 36,
  });
  expect(claimedExtended.action).toBe("import");
  if (claimedExtended.action !== "import") throw new Error("expected import");
  const pendingFenceJobs = await t.run(async ctx => {
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    return jobs.filter(j => j.state.kind === "pending" && JSON.stringify(j.args).includes("ged-fence"));
  });
  expect(pendingFenceJobs).toHaveLength(1);

  // Chunk write with mismatched importKey or mismatched fileKey is rejected with STALE_VERSION.
  await expect(t.mutation(internal.treeImport.applyGedcomChunk, {
    vaultOwnerId: owner,
    fileKey: claimedExtended.fileKey,
    input: { people: [{ fsId: "GED-WRONG", name: { given: "Wrong", surname: "Key" }, sex: "unknown", living: true }] },
    mcp: { principal: identity.principal, grantId: identity.grantId, sessionId: oldSession, importKey: "other-import-key" },
  })).rejects.toThrow(/STALE_VERSION/);
  await expect(t.mutation(internal.treeImport.applyGedcomChunk, {
    vaultOwnerId: owner,
    fileKey: "ged-wrong-file-hash",
    input: { people: [{ fsId: "GED-WRONG", name: { given: "Wrong", surname: "File" }, sex: "unknown", living: true }] },
    mcp: { principal: identity.principal, grantId: identity.grantId, sessionId: oldSession, importKey: "ged-fence" },
  })).rejects.toThrow(/STALE_VERSION/);

  // Lower live usageLimitSettings mid-flight to 1 byte: admitted chunk for oldSession STILL commits under its snapshotted admittedLimits!
  await t.run(async ctx => {
    const settings = await ctx.db.query("usageLimitSettings").first();
    await ctx.db.patch(settings!._id, { mcpBatchMaxBytes: 1 });
  });
  const admittedOutcomes = await t.mutation(internal.treeImport.applyGedcomChunk, {
    vaultOwnerId: owner,
    fileKey: claimedExtended.fileKey,
    input: { people: [{ fsId: "GED-5", name: { given: "Owen", surname: "Lane" }, sex: "unknown", living: true }] },
    mcp: { principal: identity.principal, grantId: identity.grantId, sessionId: oldSession, importKey: "ged-fence" },
  });
  expect(admittedOutcomes).toEqual([{ kind: "person", status: "created" }]);

  // Stale cleanup callback with priorLease does NOT delete the session or strand its replacement job,
  // even after the extended lease expires; matching expectedExpiresAt purges both session and pending job.
  const expiredCurrentLease = Date.now() - 1_000;
  await t.run(async ctx => {
    await ctx.db.patch(oldSession, { expiresAt: expiredCurrentLease });
  });
  await t.mutation(internal.treeImport.cleanupExpiredGedcomParts, {
    vaultOwnerId: owner, sessionId: oldSession, importKey: "ged-fence", expectedExpiresAt: priorLease,
  });
  expect(await t.run(ctx => ctx.db.get(oldSession))).not.toBeNull();
  // Now run cleanup with the current lease -> purges session and cancels tracked job cleanly.
  await t.mutation(internal.treeImport.cleanupExpiredGedcomParts, {
    vaultOwnerId: owner, sessionId: oldSession, importKey: "ged-fence", expectedExpiresAt: expiredCurrentLease,
  });
  expect(await t.run(ctx => ctx.db.get(oldSession))).toBeNull();
  const pendingAfterCleanup = await t.run(async ctx => {
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    return jobs.filter(j => j.state.kind === "pending" && JSON.stringify(j.args).includes("ged-fence"));
  });
  expect(pendingAfterCleanup).toHaveLength(0);

  // Start a replacement upload under the same importKey, and verify oldSession's worker cannot touch it.
  await t.run(async ctx => {
    const settings = await ctx.db.query("usageLimitSettings").first();
    await ctx.db.patch(settings!._id, { mcpBatchMaxBytes: 100_000 });
  });
  const replacement = await runGedcom({ importKey: "ged-fence", partIndex: 0, totalParts: 2, text: "0 HEAD\n" });
  expect(replacement).toMatchObject({ status: "part_stored", receivedParts: [0], missingParts: [1] });
  // Stale worker's fail/complete/chunk must NOT delete replacement's staged part or write rows.
  await t.mutation(internal.treeImport.failGedcomImport, {
    vaultOwnerId: owner, grantId: identity.grantId as Id<"mcpGrants">, sessionId: oldSession, importKey: "ged-fence",
  });
  await expect(t.mutation(internal.treeImport.applyGedcomChunk, {
    vaultOwnerId: owner,
    fileKey: claimedExtended.fileKey,
    input: { people: [{ fsId: "GED-6", name: { given: "Stale", surname: "Write" }, sex: "unknown", living: true }] },
    mcp: { principal: identity.principal, grantId: identity.grantId, sessionId: oldSession, importKey: "ged-fence" },
  })).rejects.toThrow(/STALE_VERSION/);
  await expect(t.mutation(internal.treeImport.completeGedcomImport, {
    principal: identity.principal, grantId: identity.grantId, sessionId: oldSession, importKey: "ged-fence",
    fileKey: claimedExtended.fileKey,
    result: { version: "5.5.1", ignoredReferences: 0, shortenedFields: 0, added: { person: 0, relationship: 0, event: 0, source: 0 }, skipped: 0, existing: 0 },
  })).rejects.toThrow(/STALE_VERSION/);
  const replacementSession = await t.run(ctx => ctx.db.query("gedcomImports").withIndex("by_owner_key", q => q.eq("vaultOwnerId", owner).eq("importKey", "ged-fence")).unique());
  expect(replacementSession).not.toBeNull();
  expect(replacementSession!._id).not.toBe(oldSession);
  const replacementParts = await t.run(ctx => ctx.db.query("gedcomUploadParts").withIndex("by_session", q => q.eq("sessionId", replacementSession!._id)).collect());
  expect(replacementParts).toHaveLength(1);

  // 6. Under enforcement="warn" with 1-byte cap, over-cap MCP GEDCOM succeeds AND logs a usageLimitEvents warning!
  await t.run(async ctx => {
    const settings = await ctx.db.query("usageLimitSettings").first();
    await ctx.db.patch(settings!._id, { enforcement: "warn", mcpBatchMaxItems: 32, mcpBatchMaxBytes: 1 });
  });
  const warnGedcom = [
    "0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8",
    "0 @I11@ INDI", "1 NAME Nora /Warn/", "1 SEX F", "1 BIRT", "2 DATE 1901", "1 DEAT", "2 DATE 1980",
    "0 TRLR",
  ].join("\n");
  const warnResult = await runGedcom({ importKey: "ged-warn-log", text: warnGedcom });
  expect(warnResult).toMatchObject({ status: "imported", added: { person: 1 } });
  const warnEvents = await t.run(ctx => ctx.db.query("usageLimitEvents").collect());
  expect(warnEvents.some(e => e.mode === "warn" && e.source === "gedcom_import" && e.limit === "mcpBatchMaxBytes")).toBe(true);
});

test("import_tree_batch validates explicit placeId (rejects foreign/archived) and guards placeholder placeId enrichment", async () => {
  const { t, send } = await setup();
  const [ownedPlace, archivedPlace, foreignPlace, secondPlace] = await t.run(async ctx => [
    await ctx.db.insert("places", { vaultOwnerId: owner, name: "Boston", fullName: "Boston, Suffolk, Massachusetts", type: "city", createdAt: 1, updatedAt: 1 }),
    await ctx.db.insert("places", { vaultOwnerId: owner, name: "Archived", fullName: "Archived Town", type: "city", archivedAt: 2, createdAt: 1, updatedAt: 1 }),
    await ctx.db.insert("places", { vaultOwnerId: "other-owner", name: "Foreign", fullName: "Foreign Town", type: "city", createdAt: 1, updatedAt: 1 }),
    await ctx.db.insert("places", { vaultOwnerId: owner, name: "London", fullName: "London, England", type: "city", createdAt: 1, updatedAt: 1 }),
  ]);

  const batch0 = await send({
    importKey: "place-guards",
    batchIndex: 0,
    people: [
      { ...person(1), birth: { date: "1880", place: "Boston, Suffolk, Massachusetts", placeId: String(ownedPlace) } },
      { ...person(2), birth: { date: "1882", placeId: String(foreignPlace) } },
      { ...person(3), death: { date: "1940", placeId: String(archivedPlace) } },
      { ...person(4), birth: { date: "1885", place: "Unmatched Hamlet" } },
      { ...person(5), birth: { date: "1887", place: "London" } },
    ],
    events: [
      { importKey: "ev-good", personFsId: person(1).fsId, type: "residence", placeId: String(ownedPlace) },
      { importKey: "ev-bad", personFsId: person(1).fsId, type: "residence", placeId: String(foreignPlace) },
    ],
  });
  expect(batch0.results.map(r => [r.kind, r.status, r.code])).toEqual([
    ["person", "created", undefined],
    ["person", "failed", "UNRESOLVED_PLACE"],
    ["person", "failed", "UNRESOLVED_PLACE"],
    ["person", "created", undefined],
    ["person", "created", undefined],
    ["event", "created", undefined],
    ["event", "failed", "UNRESOLVED_PLACE"],
  ]);
  const p1 = await t.run(ctx => ctx.db.get(batch0.results[0].personId as Id<"persons">));
  expect(p1?.birth?.place).toEqual({ original: "Boston, Suffolk, Massachusetts", placeId: ownedPlace });

  // Trying to enrich Unmatched Hamlet with a different place text + London placeId must NOT bind London to Unmatched Hamlet.
  const batch1 = await send({
    importKey: "place-guards",
    batchIndex: 1,
    people: [
      { ...person(4), birth: { place: "London, England", placeId: String(secondPlace) } },
    ],
  });
  expect(batch1.results[0].status).toBe("unchanged");
  const p4 = await t.run(ctx => ctx.db.get(batch0.results[3].personId as Id<"persons">));
  expect(p4?.birth?.place).toEqual({ original: "Unmatched Hamlet" });

  // ID-only update on Unmatched Hamlet must NOT bind London, whereas ID-only update on matching "London" DOES bind London.
  const batch2 = await send({
    importKey: "place-guards",
    batchIndex: 2,
    people: [
      { ...person(4), birth: { placeId: String(secondPlace) } },
      { ...person(5), birth: { placeId: String(secondPlace) } },
    ],
  });
  expect(batch2.results.map(r => r.status)).toEqual(["unchanged", "updated"]);
  const [p4AfterIdOnly, p5AfterIdOnly] = await t.run(async ctx => [
    await ctx.db.get(batch0.results[3].personId as Id<"persons">),
    await ctx.db.get(batch0.results[4].personId as Id<"persons">),
  ]);
  expect(p4AfterIdOnly?.birth?.place).toEqual({ original: "Unmatched Hamlet" });
  expect(p5AfterIdOnly?.birth?.place).toEqual({ original: "London", placeId: secondPlace });

  // ID-only death place without death date, place text, or deceasedEvidenceNote must be rejected when marking deceased.
  await expect(send({
    importKey: "place-guards",
    batchIndex: 3,
    people: [
      { fsId: "NO-EVID-1", name: { given: "Mystery", surname: "Person" }, living: false, death: { placeId: String(secondPlace) } },
    ],
  })).rejects.toThrow(/explicit death date\/place text or deceasedEvidenceNote/i);

  // First row with TWO explicit vital placeIds resolves BOTH cleanly.
  const batch3 = await send({
    importKey: "place-guards-dual-vital",
    batchIndex: 0,
    people: [
      {
        fsId: "DUAL-PLACE-1",
        name: { given: "Dual", surname: "Vital" },
        living: false,
        birth: { date: "1875", placeId: String(ownedPlace) },
        death: { date: "1940", place: "London, England", placeId: String(secondPlace) },
      },
    ],
  });
  expect(batch3.results[0].status).toBe("created");
  const dualPerson = await t.run(ctx => ctx.db.get(batch3.results[0].personId as Id<"persons">));
  expect(dualPerson?.birth?.place).toEqual({ original: "Boston, Suffolk, Massachusetts", placeId: ownedPlace });
  expect(dualPerson?.death?.place).toEqual({ original: "London, England", placeId: secondPlace });

  // Existing events without a place gain placeId on resubmit (same participant -> updated) and when adding a second participant (-> linked).
  const evBatch0 = await send({
    importKey: "event-place-enrich",
    batchIndex: 0,
    events: [
      { importKey: "ev-res-1", personFsId: person(1).fsId, type: "residence" },
      { importKey: "ev-res-2", personFsId: person(1).fsId, type: "residence" },
      { importKey: "ev-res-unmatched", personFsId: person(1).fsId, type: "residence", place: "Unmatched Hamlet" },
    ],
  });
  expect(evBatch0.results.map(r => r.status)).toEqual(["created", "created", "created"]);
  const evBatch1 = await send({
    importKey: "event-place-enrich",
    batchIndex: 1,
    events: [
      { importKey: "ev-res-1", personFsId: person(1).fsId, type: "residence", placeId: String(secondPlace) },
      { importKey: "ev-res-2", personFsId: person(4).fsId, type: "residence", placeId: String(ownedPlace) },
      { importKey: "ev-res-unmatched", personFsId: person(1).fsId, type: "residence", placeId: String(secondPlace) },
    ],
  });
  expect(evBatch1.results.map(r => r.status)).toEqual(["updated", "linked", "unchanged"]);
  const [ev1Doc, ev2Doc, evUnmatchedDoc] = await t.run(async ctx => [
    await ctx.db.query("events").withIndex("by_owner_import_key", q => q.eq("vaultOwnerId", owner).eq("importKey", "ev-res-1")).unique(),
    await ctx.db.query("events").withIndex("by_owner_import_key", q => q.eq("vaultOwnerId", owner).eq("importKey", "ev-res-2")).unique(),
    await ctx.db.query("events").withIndex("by_owner_import_key", q => q.eq("vaultOwnerId", owner).eq("importKey", "ev-res-unmatched")).unique(),
  ]);
  expect(ev1Doc?.place).toEqual({ original: "London, England", placeId: secondPlace });
  expect(ev2Doc?.place).toEqual({ original: "Boston, Suffolk, Massachusetts", placeId: ownedPlace });
  expect(evUnmatchedDoc?.place).toEqual({ original: "Unmatched Hamlet" });

  // A stored event with a blank whitespace-only place object is preserved verbatim (never treated as missing).
  const blankEvId = await t.run(async ctx => {
    const eid = await ctx.db.insert("events", {
      vaultOwnerId: owner, importKey: "ev-res-blank", type: "residence",
      place: { original: "   " }, proofLevel: "harvested", createdAt: 1, updatedAt: 1,
    });
    await ctx.db.insert("personEvents", {
      vaultOwnerId: owner, personId: batch0.results[0].personId as Id<"persons">, eventId: eid, role: "primary", createdAt: 1,
    });
    return eid;
  });
  const blankDry = await send({
    importKey: "event-place-enrich",
    batchIndex: 2,
    dryRun: true,
    events: [{ importKey: "ev-res-blank", personFsId: person(1).fsId, type: "residence", placeId: String(ownedPlace) }],
  });
  expect(blankDry.results[0].status).toBe("unchanged");
  const blankWrite = await send({
    importKey: "event-place-enrich",
    batchIndex: 2,
    events: [{ importKey: "ev-res-blank", personFsId: person(1).fsId, type: "residence", placeId: String(ownedPlace) }],
  });
  expect(blankWrite.results[0].status).toBe("unchanged");
  expect((await t.run(ctx => ctx.db.get(blankEvId)))?.place).toEqual({ original: "   " });

  // Pre-release batch receipt stored without recordId still hydrates personId + recordId on replay.
  await t.run(async ctx => {
    const receipts = await ctx.db.query("treeImportBatches").collect();
    const target = receipts.find(r => r.batchIndex === 0 && r.outcomes.length === 1 && r.outcomes[0].status === "created" && r.outcomes[0].recordId === batch3.results[0].personId);
    expect(target).toBeTruthy();
    await ctx.db.patch(target!._id, { outcomes: [{ status: "created" }] });
  });
  const replayedLegacy = await send({
    importKey: "place-guards-dual-vital",
    batchIndex: 0,
    people: [
      {
        fsId: "DUAL-PLACE-1",
        name: { given: "Dual", surname: "Vital" },
        living: false,
        birth: { date: "1875", placeId: String(ownedPlace) },
        death: { date: "1940", place: "London, England", placeId: String(secondPlace) },
      },
    ],
  });
  expect(replayedLegacy.replayed).toBe(true);
  expect(replayedLegacy.results[0]).toMatchObject({
    kind: "person",
    status: "created",
    fsId: "DUAL-PLACE-1",
    recordId: batch3.results[0].personId,
    personId: batch3.results[0].personId,
  });
});

test("chunked dryRun and weighted placeId chunks stay under Convex 16 MiB read limits with 550 KB places and GEDCOM imports", async () => {
  const { t, identity, send } = await setup();
  const bigDescription = "D".repeat(550_000);
  const placeIds: Id<"places">[] = [];
  for (let i = 0; i < 36; i++) {
    placeIds.push(await t.run(async ctx => ctx.db.insert("places", {
      vaultOwnerId: owner, name: `Big-${i}`, fullName: `Big-${i}, Region`,
      description: bigDescription, type: "city", createdAt: 1, updatedAt: 1,
    })));
  }

  // 18 people x 2 distinct 550 KB placeIds = 19.8 MiB total; chunked dryRun and write stay well under 16 MiB per transaction.
  const people18 = Array.from({ length: 18 }, (_, i) => ({
    fsId: `BIG-ID-${i}`,
    name: { given: `Big${i}`, surname: "Place" },
    living: false,
    birth: { date: "1880", placeId: String(placeIds[i * 2]) },
    death: { date: "1950", place: `Big-${i * 2 + 1}, Region`, placeId: String(placeIds[i * 2 + 1]) },
  }));
  const dryRes = await send({ importKey: "big-place-ids", batchIndex: 0, dryRun: true, people: people18 });
  expect(dryRes.results).toHaveLength(18);
  expect(dryRes.results.every(r => r.status === "created")).toBe(true);

  const writeRes = await send({ importKey: "big-place-ids", batchIndex: 0, people: people18 });
  expect(writeRes.results).toHaveLength(18);
  expect(writeRes.results.every(r => r.status === "created" && Boolean(r.personId))).toBe(true);

  // 32-person GEDCOM referencing 32 distinct 550 KB place names does zero place-table scans and imports cleanly.
  const gedLines = ["0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8"];
  for (let i = 0; i < 32; i++) {
    gedLines.push(
      `0 @I${i}@ INDI`,
      `1 NAME Ged${i} /Place/`,
      "1 SEX M",
      "1 BIRT", "2 DATE 1885", `2 PLAC Big-${i}, Region`,
      "1 DEAT", "2 DATE 1955",
    );
  }
  gedLines.push("0 TRLR");
  const gedRes = await t.action(internal.treeImport.importGedcom, {
    principal: identity.principal, grantId: identity.grantId, input: { importKey: "ged-32-big-places", text: gedLines.join("\n") },
  });
  expect(gedRes).toMatchObject({ status: "imported", added: { person: 32 } });

  // 7 existing 900 KB people + 7 existing 900 KB events + 5 distinct 900 KB placeIds succeed in both dryRun and write.
  const huge = "H".repeat(900_000);
  const bigPlaceIds: Id<"places">[] = [];
  for (let i = 0; i < 5; i++) {
    bigPlaceIds.push(await t.run(async ctx => ctx.db.insert("places", {
      vaultOwnerId: owner, name: `Heavy-${i}`, fullName: `Heavy-${i}, State`,
      description: huge, type: "city", createdAt: 1, updatedAt: 1,
    })));
  }
  for (let i = 0; i < 7; i++) {
    await t.run(async ctx => {
      const pid = await ctx.db.insert("persons", {
        vaultOwnerId: owner, fsId: `HEAVY-P-${i}`, name: { given: `Heavy${i}`, surname: "Doc" },
        sex: "male", living: false, death: { date: { original: "1940", year: 1940 } },
        notes: huge, researchStatus: "basic", createdAt: 1, updatedAt: 1,
      });
      const eid = await ctx.db.insert("events", {
        vaultOwnerId: owner, importKey: `heavy-ev-${i}`, type: "residence",
        notes: huge, proofLevel: "harvested", createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("personEvents", { vaultOwnerId: owner, personId: pid, eventId: eid, role: "primary", createdAt: 1 });
    });
  }
  const heavyEvents = Array.from({ length: 7 }, (_, i) => ({
    importKey: `heavy-ev-${i}`,
    personFsId: `HEAVY-P-${i}`,
    type: "residence" as const,
    ...(i < 5 ? { placeId: String(bigPlaceIds[i]) } : {}),
  }));
  const heavyDry = await send({ importKey: "heavy-ev-batch", batchIndex: 0, dryRun: true, events: heavyEvents });
  expect(heavyDry.results.map(r => r.status)).toEqual(["updated", "updated", "updated", "updated", "updated", "unchanged", "unchanged"]);
  const heavyWrite = await send({ importKey: "heavy-ev-batch", batchIndex: 0, events: heavyEvents });
  expect(heavyWrite.results.map(r => r.status)).toEqual(["updated", "updated", "updated", "updated", "updated", "unchanged", "unchanged"]);

  // 45 distinct ID-only event rows referencing a place with a 400 KB fullName keep preview carry compact (<16 MiB return limit).
  const giantNamePlaceId = await t.run(async ctx => ctx.db.insert("places", {
    vaultOwnerId: owner, name: "Giant", fullName: "G".repeat(400_000), type: "city", createdAt: 1, updatedAt: 1,
  }));
  const giantPreview = await send({
    importKey: "giant-fullname-preview",
    batchIndex: 0,
    dryRun: true,
    events: Array.from({ length: 45 }, (_, i) => ({
      importKey: `giant-ev-${i}`,
      personFsId: "HEAVY-P-0",
      type: "residence" as const,
      placeId: String(giantNamePlaceId),
    })),
  });
  expect(giantPreview.results).toHaveLength(45);
  expect(giantPreview.results.every(r => r.status === "created")).toBe(true);
});

test("replaying a 500-person legacy receipt with ~48 KB per person hydrates all 500 personIds without hitting 16 MiB", async () => {
  const { t, send } = await setup();
  // Import 500 people in one valid batch, then enlarge each person to ~48 KB and strip recordId from the stored receipt.
  const people500 = Array.from({ length: 500 }, (_, i) => ({
    fsId: `LEG-${i}`,
    name: { given: `Legacy${i}`, surname: "Hydrate" },
    living: false,
    death: { date: "1940" },
  }));
  const initial = await send({ importKey: "legacy-500-replay", batchIndex: 0, people: people500 });
  expect(initial.results).toHaveLength(500);
  const expectedIds = initial.results.map(r => r.personId!);
  expect(expectedIds.every(Boolean)).toBe(true);

  const fatAltNames = Array.from({ length: 24 }, (_, k) => ({
    given: "G".repeat(100),
    surname: "S".repeat(100),
    type: `alt-${k}-${"T".repeat(400)}`,
  }));
  const fatVariants = Array.from({ length: 24 }, (_, k) => ({
    variant: `V${k}-${"X".repeat(490)}`,
    note: "N".repeat(490),
  }));
  const fatNotes = "Z".repeat(4_000);
  for (let start = 0; start < 500; start += 50) {
    await t.run(async ctx => {
      for (let i = start; i < Math.min(start + 50, 500); i++) {
        await ctx.db.patch(expectedIds[i] as Id<"persons">, {
          alternateNames: fatAltNames,
          spellingVariants: fatVariants,
          notes: fatNotes,
        });
      }
    });
  }
  await t.run(async ctx => {
    const receipts = await ctx.db.query("treeImportBatches").collect();
    const target = receipts.find(r => r.outcomes.length === 500);
    expect(target).toBeTruthy();
    await ctx.db.patch(target!._id, {
      outcomes: target!.outcomes.map(o => ({ status: o.status })),
    });
  });

  const replayed = await send({ importKey: "legacy-500-replay", batchIndex: 0, people: people500 });
  expect(replayed.replayed).toBe(true);
  expect(replayed.results).toHaveLength(500);
  expect(replayed.results.map(r => r.personId)).toEqual(expectedIds);
  expect(replayed.results.map(r => r.recordId)).toEqual(expectedIds);
});

test("source metadata collisions are explicit by import key or FamilySearch ID and keep old values", async () => {
  const { t, send } = await setup();
  const source = { importKey: "fs-rec:fixture", fsId: "synthetic-record", title: "Original source", notes: "Original notes" };
  const first = await send({ importKey: "metadata-collision", batchIndex: 0, sources: [source] });
  expect(first.results[0]).toMatchObject({ status: "created" });

  const collision: TreeImportBatch = {
    importKey: "metadata-collision", batchIndex: 1,
    sources: [
      { importKey: source.importKey, title: "Conflicting title" },
      { fsId: source.fsId, title: source.title, notes: "Different notes" },
    ],
  };
  // The two keys are separate inputs that resolve to the same existing source.
  for (const [index, row] of collision.sources!.entries()) {
    const input = { ...collision, batchIndex: index + 1, sources: [row] };
    for (const result of [await send({ ...input, dryRun: true }), await send(input), await send(input)]) {
      expect(result.results[0]).toMatchObject({ status: "failed", code: "SOURCE_METADATA_DIFFERS", recordId: first.results[0].recordId });
    }
  }
  expect(await t.run(ctx => ctx.db.query("sources").collect())).toMatchObject([source]);
  expect(await send({ ...collision, batchIndex: 3, sources: [{ importKey: source.importKey, title: source.title }] }))
    .toMatchObject({ results: [{ status: "unchanged" }] });
});

test("tree import reports live storage pressure on preview, apply and replay", async () => {
  const { t, send } = await setup();
  const { emptyCounters } = await import("./lib/usageLimits/core");
  await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", { key: "site", enforcement: "on", backfillCompletedAt: 1,
      planStoredBytes: { free: 100 }, updatedAt: 1, updatedBy: "synthetic" });
    await ctx.db.insert("usageCounters", { ...emptyCounters(Date.now()), ownerId: owner,
      storedBytes: 75, ready: true, revision: 1, updatedAt: 1 });
  });
  const input = { importKey: "storage-warning", batchIndex: 0, people: [person(0)] };
  expect(await send({ ...input, dryRun: true })).toMatchObject({
    storageWarning: { level: "warning", percentUsed: 75, usedBytes: 75, limitBytes: 100, remainingBytes: 25, plan: "free" },
  });
  expect(await send(input)).toMatchObject({ storageWarning: { level: "warning" } });
  await t.run(async ctx => {
    const row = (await ctx.db.query("usageCounters").first())!;
    await ctx.db.patch(row._id, { storedBytes: 89, reservedBytes: 1 });
  });
  expect(await send(input)).toMatchObject({
    replayed: true, storageWarning: { level: "critical", percentUsed: 90, usedBytes: 90, limitBytes: 100, remainingBytes: 10, plan: "free" },
  });
});

test("assesses living family edges against same-batch evidence and later competing edges", async () => {
  const { t, send, interruptAfterFirstChunk, status } = await setup();
  const input: TreeImportBatch = {
    importKey: "sourced-family-fixture", batchIndex: 0,
    people: Array.from({ length: 11 }, (_, index) => ({ ...person(index), living: true })),
    relationships: [
      parent(1),
      { ...parent(3), childRelationType: "Step", confidenceScore: 6 },
      { ...parent(5), childRelationType: "Adopted", confidenceScore: 9 },
      { fsId: "couple-7", type: "Couple", person1FsId: person(6).fsId, person2FsId: person(7).fsId, confidenceScore: 7 },
      { ...parent(10), fsId: "competing-8", person1FsId: person(8).fsId, parentSlot: "parent1" },
      { ...parent(10), fsId: "competing-9", parentSlot: "parent1" },
    ],
    events: Array.from({ length: 32 }, (_, index) => ({
      importKey: `event-${index}`, personFsId: person(0).fsId, type: "census",
    })),
    sources: [{
      importKey: "household-register", type: "census", title: "Synthetic register",
      citations: Array.from({ length: 11 }, (_, index) => ({
        importKey: `row-${index}`, personFsId: person(index).fsId, confidenceScore: 9,
      })),
    }],
  };
  expect(await interruptAfterFirstChunk(input)).toMatchObject({ done: false });
  expect((await status(input.importKey)).pendingRowsApplied).toBe(32);
  expect(await t.run(ctx => ctx.db.query("sources").collect())).toEqual([]);
  expect(await t.run(ctx => ctx.db.query("evidenceDecisions")
    .filter(q => q.eq(q.field("kind"), "relationship")).collect())).toEqual([]);

  const result = await send(input);
  expect(result.results.every(row => row.status === "created")).toBe(true);
  expect(await send(input)).toEqual({ ...result, replayed: true });
  const { edges, events, open } = await t.run(async ctx => ({
    edges: await ctx.db.query("relationships").collect(),
    events: await ctx.db.query("evidenceDecisionEvents").collect(),
    open: await ctx.db.query("evidenceDecisions").withIndex("by_owner_state", q =>
      q.eq("vaultOwnerId", owner).eq("state", "open")).filter(q => q.eq(q.field("kind"), "relationship")).collect(),
  }));
  expect(edges.map(edge => [edge.familySearchId, edge.reviewStatus])).toEqual([
    ["edge-1", "ai_accepted"], ["edge-3", "proposed"], ["edge-5", "proposed"], ["couple-7", "ai_accepted"],
    ["competing-8", "proposed"], ["competing-9", "proposed"],
  ]);
  expect(edges[0].childRelationType).toBeUndefined();
  expect(events).toHaveLength(2);
  for (const event of events) expect(event).toMatchObject({
    action: "auto_accepted", confidenceScore: 7, evidenceIds: expect.arrayContaining([expect.any(String)]),
  });
  expect(open.map(row => row.reason).sort()).toEqual(["conflict", "conflict", "low_confidence", "privacy"]);
  expect(open.filter(row => row.reason === "conflict").map(row => row.competingIds)).toEqual([[edges[5]._id], [edges[4]._id]]);
});

test("harvests name inference and PID hints without replacing existing notes", async () => {
  const { t, send, identity } = await setup();
  const importKey = "harvest-inferred-name";
  const fsId = "INFERRED-1";
  const name = { given: "", surname: "Bargery", inferred: true };
  await send({ importKey, batchIndex: 0, people: [{
    fsId, name, alternateNames: [{ ...name, type: "BirthName" }],
    duplicateCandidatePids: ["candidate-1", { fsId: "candidate-1", note: "Original wording" }],
  }] });
  await send({ importKey, batchIndex: 1, people: [{
    fsId, name: { ...name, inferred: false },
    duplicateCandidatePids: [{ fsId: "Candidate-1", note: "Replacement" }, "candidate_2"],
  }] });
  const stored = await t.run(ctx => ctx.db.query("persons").withIndex("by_owner_fsId",
    q => q.eq("vaultOwnerId", owner).eq("fsId", fsId)).unique());
  expect(stored).toMatchObject({
    name: { ...name, inferred: false },
    alternateNames: [{ ...name, type: "BirthName" }],
    duplicateCandidatePids: [{ fsId: "CANDIDATE-1", note: "Original wording" }, { fsId: "CANDIDATE_2" }],
    treeImportNameHash: await hashMcpInput({ given: "", surname: "Bargery" }),
  });
  const summary = await t.query(internal.mcpFamilyHistory.getPersonSummary, {
    principal: identity.principal, personIdentifier: fsId,
  });
  expect(summary?.person.duplicateCandidatePids).toEqual([{ fsId: "CANDIDATE-1" }, { fsId: "CANDIDATE_2" }]);
});

test("harvest reuses ARKs across imports and keeps one source for repeated URLs in a batch", async () => {
  const { t, send } = await setup();
  const first = await send({ importKey: "harvest-source-identity", batchIndex: 0, sources: [
    {
      importKey: "source-first", title: "Synthetic online tree", type: "online_tree",
      url: "https://www.familysearch.org/ark:/61903/1:1:TEST-001?lang=en",
      sourceContents: [{ importKey: "first-text", kind: "transcription", text: "Exact wording", madeBy: { kind: "person", name: "  Sample editor " } }],
    },
    {
      importKey: "source-duplicate", title: "Synthetic online tree", type: "online_tree",
      url: "https://familysearch.org/ark:/61903/1:1:TEST-001?gclid=tracking",
    },
  ] });
  expect(first.results.map(({ status, code }) => [status, code])).toEqual([
    ["created", undefined], ["failed", "DUPLICATE_BATCH_SOURCE"],
  ]);
  const second = await send({ importKey: "harvest-source-identity", batchIndex: 1, sources: [
    { importKey: "alternate-source-key", title: "Synthetic online tree", url: "http://familysearch.org/ark:/61903/1:1:test-001" },
  ] });
  expect(second.results[0].recordId).toBe(first.results[0].recordId);
  const [sources, contents] = await t.run(ctx => Promise.all([
    ctx.db.query("sources").collect(), ctx.db.query("sourceContents").collect(),
  ]));
  expect(sources).toHaveLength(1);
  expect(sources[0]).toMatchObject({ type: "online_tree", arkKey: "ark:/61903/1:1:test-001" });
  expect(contents[0].madeBy).toEqual({ kind: "person", name: "Sample editor" });
});

test("MCP summary treats death without a recorded date as distinct from unknown living status", async () => {
  const { t, send, identity } = await setup();
  await send({ importKey: "known-deceased-without-date", batchIndex: 0, people: [{
    fsId: "KNOWN-DECEASED", name: { given: "", surname: "Fixture", inferred: true }, living: false,
    deceasedEvidenceNote: "Synthetic obituary establishes that this person died.",
    birth: { date: "1852" }, death: { place: "Synthetic parish" },
  }, person(3)] });
  const query = (personIdentifier: string) => t.query(internal.mcpFamilyHistory.getPersonSummary, {
    principal: identity.principal, personIdentifier,
  });
  expect((await query("KNOWN-DECEASED"))?.person).toMatchObject({
    name: { given: "", surname: "Fixture", inferred: true },
    deathDateUnknown: true, lifespanLabel: "1852 · deceased, date unknown",
    deceasedEvidenceNote: "Synthetic obituary establishes that this person died.",
  });
  expect((await query(person(3).fsId))?.person).not.toHaveProperty("deathDateUnknown");
});

test("harvest keeps distinct FamilySearch source IDs separate when they share a collection URL", async () => {
  const { t, send } = await setup();
  const collectionUrl = "https://www.familysearch.org/search/collection/1417683";
  const batch0 = await send({ importKey: "harvest-shared-collection", batchIndex: 0, sources: [
    { fsId: "FSA-111", title: "1900 US Census", type: "census", url: collectionUrl },
  ] });
  const batch1 = await send({ importKey: "harvest-shared-collection", batchIndex: 1, sources: [
    { fsId: "FSB-222", title: "1900 US Census", type: "census", url: collectionUrl },
    { fsId: "FSC-333", title: "1900 US Census (household 2)", type: "census", url: `${collectionUrl}?lang=en` },
  ] });
  expect(batch0.results.map(r => [r.status, r.code])).toEqual([["created", undefined]]);
  expect(batch1.results.map(r => [r.status, r.code])).toEqual([
    ["created", undefined],
    ["created", undefined],
  ]);
  expect(new Set([batch0.results[0].recordId, batch1.results[0].recordId, batch1.results[1].recordId]).size).toBe(3);
  const sources = await t.run(ctx => ctx.db.query("sources").collect());
  expect(sources.map(row => row.fsId).sort()).toEqual(["FSA-111", "FSB-222", "FSC-333"]);
});

test.each([0, 75, 90])("tree batches always include compact storage and warn at %d percent", async usedBytes => {
  const { t, send } = await setup();
  await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", {
      key: "site", enforcement: "on", planStoredBytes: { free: 100 }, backfillCompletedAt: 1, updatedAt: 1, updatedBy: "fixture",
    });
    await ctx.db.insert("usageCounters", {
      ownerId: owner, storedBytes: usedBytes, reservedBytes: 0, inFlight: 0, hourKey: "", hourUploads: 0,
      dayKey: "", dayUploads: 0, dayUploadBytes: 0, dayDownloadBytes: 0, ready: true, revision: 0, updatedAt: 0,
    });
  });
  const result = await send({ importKey: "storage-warning-test", batchIndex: 0, dryRun: true, people: [person(0)] });
  expect(result.storage).toEqual({ ready: true, plan: "free", usedBytes, capBytes: 100, remainingBytes: 100 - usedBytes, percentUsed: usedBytes });
  if (usedBytes === 0) expect(result.storageWarning).toBeUndefined();
  else expect(result.storageWarning).toMatchObject({ level: usedBytes === 90 ? "critical" : "warning", percentUsed: usedBytes });
});

test("AI tree dates, re-import, owner protection, batch refusal and correction history", async () => {
  const {t,send,identity} = await setup();
  const deceased = {...person(42), living:false, birth:{date:"14 September 1823",place:"Synthetic parish"},death:{date:"1909"}};
  const input = {importKey:"vital-date-test",batchIndex:0,people:[deceased,{...person(43),living:true}]};
  await send(input);
  const [row,living] = await t.run(ctx=>ctx.db.query("persons").collect());
  expect(row.birth?.date).toMatchObject({year:1823,month:9,day:14,formal:"+1823-09-14"});
  await t.run(ctx=>ctx.db.patch(row._id,{birth:{...row.birth,date:{original:"14 September 1823"}}}));
  await send({...input,batchIndex:1,people:[{...deceased,birth:{date:"1824"}}]});
  const current = (await t.run(ctx=>ctx.db.get(row._id)))!;
  expect(current.birth?.date).toMatchObject({year:1823,month:9,day:14});
  const save = (id:typeof row._id,at:number,key:string) => t.mutation(internal.mcpFamilyHistory.savePerson,{
    ...identity,operationId:key,requestHash:key,input:{mode:"update",personId:id,expectedUpdatedAt:at,birth:{date:{original:"January 1824"}}}
  });
  await save(row._id,current.updatedAt,"correct-imported-vital");
  const updated = (await t.run(ctx=>ctx.db.get(row._id)))!;
  expect(updated.birth).toMatchObject({date:{year:1824,month:1,formal:"+1824-01"},place:{original:"Synthetic parish"}});
  expect(await t.run(ctx=>ctx.db.query("personHistory").order("desc").first())).toMatchObject({source:"mcp",grantId:identity.grantId,fields:["birth"]});
  await expect(save(living._id,living.updatedAt,"protect-living-person")).rejects.toThrow(/FORBIDDEN/);
  const batch = await t.mutation(internal.mcpFamilyHistory.saveRecords,{...identity,operationId:"batch-living-import",requestHash:"hash-living-import",
    input:{summary:"Synthetic check",people:[{mode:"update",personId:living._id,expectedUpdatedAt:living.updatedAt,sex:"female"}]}});
  expect(batch.results.people[0].reason).toMatch(/^FORBIDDEN:/);
  await t.run(ctx=>ctx.db.insert("personHistory",{vaultOwnerId:owner,personId:row._id,sequence:3,at:Date.now(),operation:"edit",source:"website",fields:["birth"]}));
  await expect(save(row._id,updated.updatedAt,"protect-owner-correction")).rejects.toThrow(/FORBIDDEN/);
});

test("date backfill previews before applying and is idempotent within one owner",async()=>{
  const {t}=await setup();
  const ids=await t.run(async ctx=>Promise.all([owner,"other"].map(vaultOwnerId=>ctx.db.insert("persons",{
    vaultOwnerId,...person(80),sex:"unknown",living:false,researchStatus:"basic",birth:{date:{original:"about 1820"}},createdAt:1,updatedAt:1
  }))));
  const run=(apply=false)=>t.mutation(internal.treeImport.backfillVitalDates,{vaultOwnerId:owner,cursor:null,apply});
  expect(await run()).toMatchObject({eligible:1,changed:0});
  expect((await t.run(ctx=>ctx.db.get(ids[0])))?.birth?.date?.year).toBeUndefined();
  expect(await run(true)).toMatchObject({changed:1});
  expect(await run(true)).toMatchObject({changed:0});
  expect((await t.run(ctx=>ctx.db.get(ids[1])))?.birth?.date?.year).toBeUndefined();
});

test("wrapped batch errors preserve forbidden without echoing the wrapper",async()=>{
  const {failureOf}=await import("./mcpFamilyHistory");
  const failure=failureOf(new Error(String.raw`Uncaught MCP_FAMILY_HISTORY_ERROR:{\"code\":\"FORBIDDEN\",\"message\":\"private\"} at child`),0);
  expect(failure.reason).toMatch(/^FORBIDDEN:/);
  expect(failure.reason).not.toContain("private");
});

test("a parish register import suggests a correction without changing the supplied type",async()=>{
  const {send,t}=await setup();
  const result=await send({importKey:"source-hint-check",batchIndex:0,sources:[
    {importKey:"synthetic-parish",title:"Synthetic Parish Registers, 1800-1900",type:"land"}
  ]});
  expect(result.results[0]).toMatchObject({status:"created",suggestedSourceType:"church_record"});
  expect((await t.run(ctx=>ctx.db.query("sources").first()))?.type).toBe("land");
});
