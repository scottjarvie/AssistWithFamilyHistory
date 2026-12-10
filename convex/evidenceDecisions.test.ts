import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { evaluateAutoAccept, type AutoAcceptInput } from "../lib/vault/autoAccept";
import { confidenceBand, confidenceDetails, effectiveConfidence } from "../lib/vault/confidence";
import { seedGrant } from "../lib/mcp/testSupport";
import { api, internal } from "./_generated/api";
import { assessClaim } from "./lib/evidenceDecisions";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const owner = "user_evidence_decisions";
const websiteIssuer = "https://convex.test";
beforeEach(() => vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", websiteIssuer));
afterEach(() => vi.unstubAllEnvs());
const principal = { subject: owner, issuer: "https://identity.example.test", clientId: "synthetic-mcp-client", scopes: [] };
const base = { vaultOwnerId: owner, createdAt: 1, updatedAt: 1 };

test("recognizes both numeric and legacy confidence and keeps every safety gate independent", () => {
  expect([1, 3, 4, 7, 8, 10].map(confidenceBand)).toEqual(["low", "low", "medium", "medium", "high", "high"]);
  expect((["very_low", "low", "medium", "high", "very_high"] as const).map(confidence =>
    effectiveConfidence({ confidence }))).toEqual([1, 2, 6, 9, 10]);
  for (const score of [0, 7.1, 11, NaN, Infinity]) expect(() => confidenceDetails({ confidenceScore: score })).toThrow();
  expect(() => confidenceDetails({ confidenceBasis: "a".repeat(301) })).toThrow();

  const eligible: AutoAcceptInput = { kind: "claim", confidenceScore: 7, hasLinkedEvidence: true };
  expect(evaluateAutoAccept(eligible)).toEqual({ accepted: true });
  expect(evaluateAutoAccept({ ...eligible, confidenceScore: undefined, corroborated: true })).toEqual({ accepted: true });
  expect(evaluateAutoAccept({ ...eligible, hasLinkedEvidence: false, verifiedPrimaryEvidence: true })).toEqual({ accepted: true });
  for (const [changes, reason] of [
    [{ confidenceScore: 6, corroborated: true }, "low_confidence"],
    [{ hasLinkedEvidence: false }, "missing_evidence"],
    [{ conflict: true }, "conflict"],
    [{ livingOrUnknown: true }, "living_person"],
    [{ privacyRisk: true }, "privacy"],
    [{ humanOverride: true }, "human_override"],
    [{ kind: "duplicate" }, "duplicate"],
    [{ kind: "publishing" }, "publishing"],
  ] as const) expect(evaluateAutoAccept({ ...eligible, ...changes })).toEqual({ accepted: false, reason });
});

async function setup() {
  const t = convexTest(schema, modules);
  const grantId = await seedGrant(t, { vaultOwnerId: owner });
  const personId = await t.run(ctx => ctx.db.insert("persons", {
    ...base, name: { given: "Invented", surname: "Person" }, living: false, sex: "unknown", researchStatus: "basic",
  }));
  const website = t.withIdentity({ subject: owner, issuer: websiteIssuer });
  const list = (view: "open" | "ledger" | "resolved") => website.mutation(api.queue.listEvidenceDecisions, {
    vaultOwnerId: owner, view, paginationOpts: { numItems: 10, cursor: null },
  });
  const save = (key: string, value: string, confidenceScore = 8) => t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
    principal, grantId, operationId: `operation-${key}`, requestHash: key,
    input: {
      source: { mode: "create", createKey: `source-${key}`, type: "vital_record", title: `Source ${key}` },
      citation: { mode: "create", createKey: `citation-${key}`, confidenceScore },
      facts: [{ personId, factKey: `claim-${key}`, factType: "birth", label: "Birth year", value, confidenceScore, confidenceBasis: "Transcribed from the register." }],
    },
  });
  const radar = () => t.query(internal.mcpFamilyHistory.getGapRadar, { principal, grantId, personId });
  return { t, personId, grantId, website, list, save, radar };
}

test("an accepted MCP claim clears Gap Radar, stays in the ledger, and can be undone only by the vault owner", async () => {
  const { t, personId, website, list, save, radar } = await setup();
  await save("register", "1880");
  await save("register", "1880");
  expect((await radar()).facets).toMatchObject({ birth: "ok" });
  expect((await list("open")).page).toHaveLength(0);
  const [decision] = (await list("ledger")).page;
  expect(decision).toMatchObject({ canUndo: true, history: [{ action: "auto_accepted", confidenceScore: 8 }] });

  const undo = { vaultOwnerId: owner, decisionId: decision.id };
  await expect(t.withIdentity({ subject: "user_other", issuer: websiteIssuer }).mutation(api.queue.undoAutoAccept, undo)).rejects.toThrow();
  await expect(t.withIdentity({ subject: "user_other", issuer: websiteIssuer }).mutation(api.queue.undoAutoAccept, { ...undo, vaultOwnerId: "user_other" })).rejects.toThrow();
  await expect(t.withIdentity({ subject: owner, issuer: websiteIssuer, client_id: "synthetic-client" }).mutation(api.queue.undoAutoAccept, undo)).rejects.toThrow();
  await website.mutation(api.queue.undoAutoAccept, undo);
  await website.mutation(api.queue.undoAutoAccept, undo);
  expect((await radar()).facets).toMatchObject({ birth: "unverified" });
  expect((await list("open")).page).toMatchObject([{ reason: "undone", canUndo: false }]);
  expect((await list("ledger")).page[0].history.map(row => row.action)).toEqual(["undone", "auto_accepted"]);
  expect(await t.run(ctx => ctx.db.query("sourceFacts").withIndex("by_person", q => q.eq("personId", personId)).unique()))
    .toMatchObject({ status: "candidate", humanEditedAt: expect.any(Number), confidenceBasis: "Transcribed from the register." });
  await save("same-after-undo", "1880");
  expect((await list("open")).page.map(row => row.reason)).toContain("human_override");
});

test("competing records stay human-gated, show both sources, and record the chosen conclusion", async () => {
  const { list, save, radar, website, t } = await setup();
  await save("original", "1880");
  await save("competing", "1881", 10);
  expect((await radar()).facets).toMatchObject({ birth: "contested" });
  const [conflict] = (await list("open")).page;
  expect(conflict).toMatchObject({ kind: "claim", reason: "conflict", choices: [
    { title: "Birth year · 1881", sources: [{ title: "Source competing" }] },
    { title: "Birth year · 1880", sources: [{ title: "Source original" }] },
  ] });
  const choiceId = conflict.choices[1].id;
  const args = { vaultOwnerId: owner, action: "accept" as const, decisionId: conflict.id,
    choiceId, versions: conflict.choices.map(({ id, updatedAt }) => ({ id, updatedAt })) };
  await expect(website.mutation(api.queue.resolveEvidenceDecision, { ...args, expectedUpdatedAt: -1 })).rejects.toThrow("decision changed");
  await website.mutation(api.queue.resolveEvidenceDecision, { ...args, expectedUpdatedAt: conflict.updatedAt });
  expect((await radar()).facets).toMatchObject({ birth: "ok" });
  expect((await list("open")).page).toHaveLength(0);
  expect((await list("resolved")).page[0].history[0]).toMatchObject({ action: "resolved", targetId: choiceId });
  expect((await t.run(ctx => ctx.db.query("sourceFacts").collect())).map(row => row.status)).toEqual(["accepted", "rejected"]);
  expect((await list("ledger")).page[0].canUndo).toBe(false);
});

test("archived evidence and living subjects cannot pass automatic acceptance", async () => {
  const { t, personId, list } = await setup();
  await t.run(async ctx => {
    for (const [title, archivedAt] of [["Retired record", 1], ["Active record", undefined]] as const) {
      const sourceId = await ctx.db.insert("sources", { ...base, title, archivedAt, type: "vital_record" });
      const citationId = await ctx.db.insert("citations", { ...base, sourceId, confidence: "high", isEvidence: true });
      const id = await ctx.db.insert("sourceFacts", { ...base, sourceId, citationId, personId,
        factType: archivedAt ? "birth" : "death", importKey: title, label: title, value: "Invented value",
        confidence: "high", confidenceScore: 9, status: "candidate" });
      if (!archivedAt) await ctx.db.patch(personId, { living: true });
      await assessClaim(ctx, owner, (await ctx.db.get(id))!, { confidenceScore: 9 });
    }
  });
  expect((await list("ledger")).page).toHaveLength(0);
  expect((await list("open")).page.map(row => row.reason).sort()).toEqual(["living_person", "missing_evidence"]);
});

test("relationship approval needs linked evidence and the matching lineage stays separate from an alternative", async () => {
  const { t, personId, website, list, grantId, radar } = await setup();
  const { relativeId, citationId } = await t.run(async ctx => {
    const relativeId = await ctx.db.insert("persons", {
      ...base, name: { given: "Synthetic", surname: "Parent" }, living: false, sex: "female", researchStatus: "basic",
    });
    const sourceId = await ctx.db.insert("sources", { ...base, title: "Synthetic household record", type: "vital_record" });
    const citationId = await ctx.db.insert("citations", { ...base, sourceId, confidence: "high", isEvidence: true });
    return { relativeId, citationId };
  });
  const saveRelationship = (key: string, childRelationType: "Biological" | "Step") =>
    t.mutation(internal.mcpFamilyHistory.saveRelationship, {
      principal, grantId, operationId: `relationship-${key}`, requestHash: key,
      input: { mode: "create", createKey: key, type: "ParentChild", person1: relativeId, person2: personId,
        childRelationType, confidenceScore: 10, citationIds: [citationId] },
    });
  await saveRelationship("biological-parent", "Biological");
  expect((await list("ledger")).page).toMatchObject([{ kind: "relationship", canUndo: true }]);
  await saveRelationship("step-parent", "Step");
  const [conflict] = (await list("open")).page;
  expect(conflict).toMatchObject({
    reason: "conflict", choices: [{ detail: "Step parent–child relationship" }, { detail: "Biological parent–child relationship" }],
  });
  expect((await radar()).facets).toMatchObject({ parents: "contested" });
  const [biological, step] = await t.run(ctx => ctx.db.query("relationships").collect());
  expect([biological.reviewStatus, step.reviewStatus]).toEqual(["ai_accepted", "proposed"]);
  await t.run(ctx => ctx.db.patch(biological._id, { archivedAt: Date.now() }));
  const resolve = (decision: typeof conflict) => website.mutation(api.queue.resolveEvidenceDecision, {
    vaultOwnerId: owner, action: "accept", decisionId: decision.id, expectedUpdatedAt: decision.updatedAt,
    choiceId: step._id, versions: decision.choices.map(({ id, updatedAt }) => ({ id, updatedAt })),
  });
  await expect(resolve(conflict)).rejects.toThrow("An option changed");
  const [refreshed] = (await list("open")).page;
  expect(refreshed.choices.map(row => row.id)).toEqual([step._id]);
  await resolve(refreshed);
  expect(await t.run(ctx => ctx.db.get(step._id))).toMatchObject({ reviewStatus: "accepted" });
  expect(await t.run(ctx => ctx.db.get(biological._id))).toMatchObject({ reviewStatus: "ai_accepted", archivedAt: expect.any(Number) });
});

test("a selected-people grant cannot attach an opaque citation from elsewhere in the vault", async () => {
  const { t, personId } = await setup();
  const { otherId, citationId } = await t.run(async ctx => {
    const otherId = await ctx.db.insert("persons", {
      ...base, name: { given: "Second", surname: "Synthetic" }, living: false, sex: "unknown", researchStatus: "basic",
    });
    const sourceId = await ctx.db.insert("sources", { ...base, title: "Unrelated private record", type: "vital_record" });
    const citationId = await ctx.db.insert("citations", { ...base, sourceId, confidence: "high", isEvidence: true });
    return { otherId, citationId };
  });
  const clientId = "synthetic-selected-client";
  const grantId = await seedGrant(t, { vaultOwnerId: owner, clientId,
    boundary: { kind: "selected_people", personIds: [personId, otherId] } });
  const relationship = { mode: "create", createKey: "restricted-edge", type: "Couple",
    person1: personId, person2: otherId, citationIds: [citationId], confidenceScore: 8 };
  await expect(t.mutation(internal.mcpFamilyHistory.saveRelationship, {
    principal: { ...principal, clientId }, grantId, operationId: "restricted-cite", requestHash: "restricted-cite",
    input: relationship,
  })).rejects.toThrow("OUTSIDE_GRANT_BOUNDARY");
  await expect(t.mutation(internal.mcpFamilyHistory.saveRecords, {
    principal: { ...principal, clientId }, grantId, operationId: "restricted-cite-batch", requestHash: "restricted-cite-batch",
    input: { summary: "Synthetic restricted batch", relationships: [relationship] },
  })).rejects.toThrow("OUTSIDE_GRANT_BOUNDARY");
  expect(await t.run(ctx => ctx.db.query("relationships").collect())).toEqual([]);
});

test("proposed living-person identity changes remain private and leave the current record in place", async () => {
  const { t, list, grantId } = await setup();
  const initial = await t.mutation(internal.mcpFamilyHistory.savePerson, {
    principal, grantId, operationId: "living-add", requestHash: "living-add",
    input: { mode: "create", createKey: "living-add", name: { given: "Synthetic", surname: "Living" },
      living: true, sex: "unknown", researchStatus: "basic" },
  });
  const change = await t.mutation(internal.mcpFamilyHistory.savePerson, {
    principal, grantId, operationId: "living-change", requestHash: "living-change",
    input: { mode: "update", personId: initial.person.id, expectedUpdatedAt: initial.person.updatedAt, living: false },
  });
  expect(change.person).toMatchObject({ reviewRequired: true });
  expect(await t.run(ctx => ctx.db.get(initial.person.id))).toMatchObject({ living: true });
  expect((await list("open")).page).toMatchObject([{ kind: "living_person", proposedChange: "Living status: deceased" }]);
});

test("rejected evidence stays in human review when resubmitted under new AI keys", async () => {
  const { t, personId, grantId, website, list, save } = await setup();
  await save("first-year", "1880", 4);
  const { relativeId, citationId } = await t.run(async ctx => ({
    relativeId: await ctx.db.insert("persons", {
      ...base, name: { given: "Synthetic", surname: "Spouse" }, sex: "unknown", living: false, researchStatus: "basic",
    }),
    citationId: (await ctx.db.query("citations").unique())!._id,
  }));
  const savePair = (key: string, score: number, reversed = false) => t.mutation(internal.mcpFamilyHistory.saveRelationship, {
    principal, grantId, operationId: key, requestHash: key,
    input: { mode: "create", createKey: key, type: "Couple", person1: reversed ? personId : relativeId,
      person2: reversed ? relativeId : personId, confidenceScore: score, citationIds: [citationId] },
  });
  await savePair("initial-couple", 4);
  for (const decision of (await list("open")).page) {
    await website.mutation(api.queue.resolveEvidenceDecision, {
      vaultOwnerId: owner, action: "reject", decisionId: decision.id, expectedUpdatedAt: decision.updatedAt,
      versions: decision.choices.map(({ id, updatedAt }) => ({ id, updatedAt })),
    });
  }
  await save("second-year", "1880");
  await savePair("retry-couple", 9, true);
  expect((await list("ledger")).page).toEqual([]);
  expect((await list("open")).page.map(row => [row.kind, row.reason]).sort()).toEqual([
    ["claim", "human_override"], ["relationship", "human_override"],
  ]);
});
