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

test("private living family edges can be accepted and undone without accepting living claims", async () => {
  const { t, personId, grantId, list, save, website } = await setup();
  const relativeId = await t.run(async ctx => {
    await ctx.db.patch(personId, { living: true });
    return ctx.db.insert("persons", { ...base, name: { given: "Living", surname: "Parent" },
      living: true, sex: "male", researchStatus: "basic" });
  });
  await save("living-record", "1940");
  const citation = await t.run(ctx => ctx.db.query("citations").unique());
  await t.mutation(internal.mcpFamilyHistory.saveRelationship, {
    principal, grantId, operationId: "living-parent", requestHash: "living-parent",
    input: { mode: "create", createKey: "living-parent", type: "ParentChild", person1: relativeId, person2: personId,
      confidenceScore: 8, citationIds: [citation!._id] },
  });
  expect((await list("open")).page).toMatchObject([{ kind: "claim", reason: "living_person" }]);
  const [accepted] = (await list("ledger")).page;
  expect(accepted).toMatchObject({ kind: "relationship", canUndo: true, history: [{ action: "auto_accepted" }] });
  expect(await t.run(ctx => ctx.db.query("relationships").unique())).toMatchObject({
    reviewStatus: "ai_accepted", privateEvidenceReview: true,
  });
  await website.mutation(api.queue.undoAutoAccept, { vaultOwnerId: owner, decisionId: accepted.id });
  expect(await t.run(ctx => ctx.db.query("relationships").unique())).toMatchObject({ reviewStatus: "proposed" });
});

test("owner promotion paginates sourced family links, skips unsafe options and supports version-checked undo", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const website = t.withIdentity({ subject: owner, issuer: websiteIssuer });
  const args = { vaultOwnerId: owner };
  const ids = await t.run(async ctx => {
    const familyMember = (given: string) => ctx.db.insert("persons", {
      ...base, name: { given, surname: "Fixture" }, living: true, sex: "unknown", researchStatus: "basic",
    });
    const sourceId = await ctx.db.insert("sources", { ...base, title: "Fixture", type: "vital_record" });
    const citationId = await ctx.db.insert("citations", { ...base, sourceId, confidence: "medium", isEvidence: true });
    const link = (targetType: "person" | "relationship", targetId: string) =>
      ctx.db.insert("citationLinks", { vaultOwnerId: owner, targetType, targetId, citationId, createdAt: 1 });
    const edge = (person1: Awaited<ReturnType<typeof familyMember>>, person2: Awaited<ReturnType<typeof familyMember>>) =>
      ({ ...base, person1, person2, type: "ParentChild" as const, reviewStatus: "proposed" as const });
    const eligible = [];
    for (let i = 0; i < 9; i++) {
      const a = await familyMember("Parent");
      const b = await familyMember("Child");
      const id = await ctx.db.insert("relationships", edge(a, b));
      if (i === 0) {
        await link("person", a);
        await link("person", b);
      } else {
        await link("relationship", id);
      }
      eligible.push(id);
    }
    const excluded = [];
    for (const changes of [
      {}, { confidenceScore: 6 }, { childRelationType: "Adopted" as const }, { humanEditedAt: 9 },
      { treeImportConflictAlternative: true as const }, { archivedAt: 1 },
    ]) {
      const id = await ctx.db.insert("relationships", { ...edge(await familyMember("Parent"), await familyMember("Child")), ...changes });
      excluded.push(id);
      if (Object.keys(changes).length) await link("relationship", id);
    }
    const child = await familyMember("Child with competing parents");
    for (let i = 0; i < 2; i++) {
      const id = await ctx.db.insert("relationships", {
        ...edge(await familyMember("Competing parent"), child), treeImportParentSlot: "parent1",
      });
      await link("relationship", id);
      excluded.push(id);
    }
    return { eligible, excluded };
  });

  for (const mode of ["shadow", "enforce"]) {
    vi.stubEnv("TRUST_BOUNDARY_MODE", mode);
    const foreign = t.withIdentity({ subject: "user_foreign", issuer: websiteIssuer });
    const oauth = t.withIdentity({ subject: owner, issuer: websiteIssuer, client_id: "an-oauth-client" });
    await expect(t.mutation(api.queue.promoteSourcedProposedRelationships, args)).rejects.toThrow(/website person/);
    await expect(foreign.mutation(api.queue.promoteSourcedProposedRelationships, args)).rejects.toThrow(/owner_mismatch/);
    await expect(oauth.mutation(api.queue.promoteSourcedProposedRelationships, args)).rejects.toThrow(/website person/);
    await expect(foreign.action(api.atlasReads.getPromotableProposedRelationshipPage, args)).rejects.toThrow(/owner_mismatch/);
  }

  const preview = await website.action(api.atlasReads.getPromotableProposedRelationshipPage, args);
  expect(preview).toMatchObject({ promotableProposedCount: 8, hasMore: true });
  const first = await website.mutation(api.queue.promoteSourcedProposedRelationships, args);
  expect(first).toMatchObject({ promotedCount: 8, hasMore: true });
  const second = await website.mutation(api.queue.promoteSourcedProposedRelationships, {
    ...args, cursor: first.nextCursor,
  });
  expect(second).toMatchObject({ promotedCount: 1, skippedConflictCount: 3, skippedUnsourcedCount: 1, skippedReviewCount: 3, hasMore: false });
  await t.run(async ctx => {
    for (const id of ids.eligible) expect(await ctx.db.get(id)).toMatchObject({ reviewStatus: "accepted", privateEvidenceReview: true });
    for (const id of ids.excluded) expect(await ctx.db.get(id)).toMatchObject({ reviewStatus: "proposed" });
    const events = await ctx.db.query("evidenceDecisionEvents").collect();
    expect(events).toHaveLength(9);
    expect(events.every(event => event.reason === "owner_batch_accepted" && event.evidenceIds.length >= 2)).toBe(true);
    const edge = (await ctx.db.get(ids.eligible[0]))!;
    await ctx.db.patch(edge._id, { updatedAt: edge.updatedAt + 1 });
  });

  const undo = { ...args, decisionIds: first.promotionDecisionIds };
  await expect(t.withIdentity({ subject: "user_foreign", issuer: websiteIssuer })
    .mutation(api.queue.undoSourcedRelationshipPromotions, undo)).rejects.toThrow(/owner_mismatch/);
  expect(await website.mutation(api.queue.undoSourcedRelationshipPromotions, undo)).toEqual({ undoneCount: 7 });
  expect(await website.mutation(api.queue.undoSourcedRelationshipPromotions, undo)).toEqual({ undoneCount: 0 });
  expect(await website.mutation(api.queue.promoteSourcedProposedRelationships, args)).toMatchObject({ promotedCount: 0 });
  expect(await t.run(ctx => ctx.db.get(ids.eligible[0]))).toMatchObject({ reviewStatus: "accepted" });
  expect(await t.run(ctx => ctx.db.get(ids.eligible[1]))).toMatchObject({ reviewStatus: "proposed" });
});

test("disjoint person citations and low-confidence citations never auto-accept or batch-promote", async () => {
  const { t, grantId, website, list } = await setup();
  const seeded = await t.run(async ctx => {
    const mkPerson = (given: string) => ctx.db.insert("persons", {
      ...base, name: { given, surname: "Audit" }, living: false, sex: "unknown", researchStatus: "basic",
    });
    const mkSource = (title: string) => ctx.db.insert("sources", { ...base, title, type: "vital_record" });
    const mkCitation = (
      sourceId: Awaited<ReturnType<typeof mkSource>>,
      confidence: "very_low" | "low" | "medium" | "high",
      confidenceScore?: number,
    ) => ctx.db.insert("citations", { ...base, sourceId, confidence, confidenceScore, isEvidence: true });
    const link = (targetType: "person" | "relationship", targetId: string, citationId: Awaited<ReturnType<typeof mkCitation>>) =>
      ctx.db.insert("citationLinks", { vaultOwnerId: owner, targetType, targetId, citationId, createdAt: 1 });

    // Case 1: Disjoint person citations (two unrelated high-confidence sources on A and B).
    const pA = await mkPerson("DisjointA");
    const pB = await mkPerson("DisjointB");
    await link("person", pA, await mkCitation(await mkSource("Draft card A"), "high", 9));
    await link("person", pB, await mkCitation(await mkSource("City directory B"), "high", 9));

    // Case 2: Two direct very_low / low citations from two different sources, omitted edge.confidenceScore.
    const pC = await mkPerson("LowDirectA");
    const pD = await mkPerson("LowDirectB");
    const lowDirect1 = await mkCitation(await mkSource("Weak index 1"), "very_low", 1);
    const lowDirect2 = await mkCitation(await mkSource("Weak index 2"), "low", 2);

    // Case 3: Shared source with asymmetric confidence (first=9, second=2) plus an unrelated high-confidence citation on first.
    const pE = await mkPerson("AsymA");
    const pF = await mkPerson("AsymB");
    const sharedSource = await mkSource("Shared register");
    await link("person", pE, await mkCitation(sharedSource, "high", 9));
    await link("person", pE, await mkCitation(await mkSource("Unrelated strong source"), "high", 10));
    await link("person", pF, await mkCitation(sharedSource, "low", 2));

    // Case 4: Shared source where both people cite at medium+ (9 and 8) -> MUST still auto-accept!
    const pG = await mkPerson("SharedGoodA");
    const pH = await mkPerson("SharedGoodB");
    const goodShared = await mkSource("Strong shared census");
    await link("person", pG, await mkCitation(goodShared, "high", 9));
    await link("person", pH, await mkCitation(goodShared, "high", 8));

    // Foreign owner decision to verify reference_owner_mismatch on undoSourcedRelationshipPromotions.
    const foreignP1 = await ctx.db.insert("persons", {
      vaultOwnerId: "user_foreign", name: { given: "Foreign", surname: "One" },
      living: false, sex: "unknown", researchStatus: "basic", createdAt: 1, updatedAt: 1,
    });
    const foreignP2 = await ctx.db.insert("persons", {
      vaultOwnerId: "user_foreign", name: { given: "Foreign", surname: "Two" },
      living: false, sex: "unknown", researchStatus: "basic", createdAt: 1, updatedAt: 1,
    });
    const foreignEdgeId = await ctx.db.insert("relationships", {
      vaultOwnerId: "user_foreign", person1: foreignP1, person2: foreignP2, type: "ParentChild",
      reviewStatus: "accepted", createdAt: 1, updatedAt: 1,
    });
    const foreignDecisionId = await ctx.db.insert("evidenceDecisions", {
      vaultOwnerId: "user_foreign", kind: "relationship", targetId: foreignEdgeId,
      state: "resolved", reason: "owner_batch_accepted", competingIds: [], updatedAt: 1,
    });

    return { pA, pB, pC, pD, lowDirect1, lowDirect2, pE, pF, pG, pH, foreignDecisionId };
  });

  const saveEdge = (key: string, person1: typeof seeded.pA, person2: typeof seeded.pA, citationIds?: typeof seeded.lowDirect1[]) =>
    t.mutation(internal.mcpFamilyHistory.saveRelationship, {
      principal, grantId, operationId: key, requestHash: key,
      input: { mode: "create", createKey: key, type: "ParentChild", person1, person2, ...(citationIds ? { citationIds } : {}) },
    });

  const disjoint = await saveEdge("disjoint-edge", seeded.pA, seeded.pB);
  const lowDirect = await saveEdge("low-direct-edge", seeded.pC, seeded.pD, [seeded.lowDirect1, seeded.lowDirect2]);
  const asymShared = await saveEdge("asym-shared-edge", seeded.pE, seeded.pF);
  const goodShared = await saveEdge("good-shared-edge", seeded.pG, seeded.pH);

  // Only the strong shared-source edge may auto-accept.
  const rows = await t.run(async ctx => ({
    disjoint: await ctx.db.get(disjoint.relationship.id),
    lowDirect: await ctx.db.get(lowDirect.relationship.id),
    asymShared: await ctx.db.get(asymShared.relationship.id),
    goodShared: await ctx.db.get(goodShared.relationship.id),
  }));
  expect(rows.disjoint?.reviewStatus).toBe("proposed");
  expect(rows.lowDirect?.reviewStatus).toBe("proposed");
  expect(rows.asymShared?.reviewStatus).toBe("proposed");
  expect(rows.goodShared?.reviewStatus).toBe("ai_accepted");

  const openDecisions = await t.run(ctx =>
    ctx.db.query("evidenceDecisions").withIndex("by_owner_state", q =>
      q.eq("vaultOwnerId", owner).eq("state", "open")).collect(),
  );
  const openReasons = Object.fromEntries(openDecisions.map(row => [row.targetId, row.reason]));
  expect(openReasons[disjoint.relationship.id]).toBe("missing_evidence");
  expect(openReasons[lowDirect.relationship.id]).toBe("low_confidence");
  expect(openReasons[asymShared.relationship.id]).toBe("low_confidence");
  expect((await list("open")).page).toHaveLength(3);

  // Owner batch promotion must also refuse disjoint and low-confidence relationships.
  const promoted = await website.mutation(api.queue.promoteSourcedProposedRelationships, { vaultOwnerId: owner });
  expect(promoted).toMatchObject({
    promotedCount: 0,
    skippedConflictCount: 0,
    skippedUnsourcedCount: 1,
    skippedReviewCount: 2,
    hasMore: false,
  });

  // Passing a foreign decisionId with the caller's own vaultOwnerId must fail with reference_owner_mismatch.
  for (const mode of ["shadow", "enforce"]) {
    vi.stubEnv("TRUST_BOUNDARY_MODE", mode);
    await expect(website.mutation(api.queue.undoSourcedRelationshipPromotions, {
      vaultOwnerId: owner, decisionIds: [seeded.foreignDecisionId],
    })).rejects.toThrow(/reference_owner_mismatch/);
  }
});
