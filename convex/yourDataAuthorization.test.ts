import { beforeEach, afterEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const OWNER = "user_export_owner";
afterEach(() => vi.unstubAllEnvs());

for (const mode of ["enforce", "shadow", undefined]) {
  describe(`your data authorization in ${mode ?? "unset"} mode`, () => {
    for (const caller of [undefined, "user_other_owner", OWNER]) {
      test(`${caller ?? "anonymous"} can read only their own vault`, async () => {
        vi.stubEnv("TRUST_BOUNDARY_MODE", mode);
        const t = convexTest(schema, modules);
        await t.run(async (ctx) => {
          await ctx.db.insert("persons", {
            vaultOwnerId: OWNER, name: { given: "Private", surname: "Fixture" },
            sex: "unknown", living: true, researchStatus: "not_started", createdAt: 1, updatedAt: 1,
          });
        });
        const client = caller ? t.withIdentity({ subject: caller }) : t;
        const reads = [
          () => client.action(api.yourData.exportPage, { vaultOwnerId: OWNER, table: "persons", cursor: null }),
          () => client.action(api.yourData.getYourStats, { vaultOwnerId: OWNER }),
          () => client.action(api.yourData.getPersonStorageStats, { vaultOwnerId: OWNER }),
          () => client.action(api.yourData.getLibraryShelves, { vaultOwnerId: OWNER }),
        ];
        for (const read of reads) {
          if (caller === OWNER) {
            await expect(read()).resolves.toBeDefined();
          } else {
            await expect(read()).rejects.toThrow(/Trust boundary denied|website person session required/);
          }
        }
        if (caller === OWNER) {
          const page = await reads[0]();
          expect(page).toMatchObject({ rows: [expect.objectContaining({ vaultOwnerId: OWNER })], cursor: null });
        }
      });
    }
  });
}

test("recent AI saves include the newest activity beyond the cap", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (let i = 0; i < 1001; i++) {
      await ctx.db.insert("agentActivity", {
        vaultOwnerId: OWNER, requestId: `fixture-${i}`, principalKind: "mcp",
        route: "fixture", method: "POST", outcome: "ok", statusCode: 200,
        createdAt: i === 1000 ? Date.now() : 1,
      });
    }
  });
  await expect(t.withIdentity({ subject: OWNER }).action(api.yourData.getYourStats, { vaultOwnerId: OWNER }))
    .resolves.toMatchObject({ ai: { savesLast30Days: 1, savesCapped: true } });
});

// Explicit website JWT issuer for synthetic person identities; never an auth bypass.
beforeEach(()=>vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN","https://convex.test"));

test("instructions are owner-only, exportable, and visible in the connected workspace brief", async () => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ subject: OWNER });
  const input = {
    vaultOwnerId: OWNER, homePersonFsId: "kwcj-rn4", instructionsMarkdown: "Prefer images of civil registers.", citationStyle: "Full citations",
    priorityLines: ["Line A", "Line B"], storyVoice: "Plain English", expectedUpdatedAt: null,
  };
  await expect(t.withIdentity({ subject: "other" }).mutation(api.yourData.saveVaultInstructions, input))
    .rejects.toThrow(/Trust boundary denied|vault owner/);
  const saved = await owner.mutation(api.yourData.saveVaultInstructions, input);
  expect(saved).toMatchObject({ ok: true });
  await expect(owner.mutation(api.yourData.saveVaultInstructions, input)).resolves.toMatchObject({ ok: false });
  await expect(owner.action(api.yourData.getLibraryShelves, { vaultOwnerId: OWNER }))
    .resolves.toMatchObject({ instructions: { homePersonFsId: "KWCJ-RN4", citationStyle: "Full citations" } });
  await expect(owner.action(api.yourData.exportPage, { vaultOwnerId: OWNER, table: "vaultInstructions", cursor: null }))
    .resolves.toMatchObject({ rows: [{ homePersonFsId: "KWCJ-RN4", instructionsMarkdown: input.instructionsMarkdown }] });
  await expect(t.query(internal.mcpFamilyHistory.getBrief, {
    principal: { subject: OWNER, issuer: "https://synthetic.example", clientId: "test-client", scopes: [] },
  })).resolves.toMatchObject({
    homePerson: { fsId: "KWCJ-RN4", vaultPersonId: null },
    vaultInstructions: { homePersonFsId: "KWCJ-RN4", priorityLines: ["Line A", "Line B"], storyVoice: "Plain English" },
  });
  // Omitting homePersonFsId preserves the existing value; empty string clears it.
  if (!saved.ok) throw new Error("expected ok");
  const preserved = await owner.mutation(api.yourData.saveVaultInstructions, {
    vaultOwnerId: OWNER, instructionsMarkdown: input.instructionsMarkdown, citationStyle: input.citationStyle,
    priorityLines: input.priorityLines, storyVoice: input.storyVoice, expectedUpdatedAt: saved.updatedAt,
  });
  expect(preserved).toMatchObject({ ok: true });
  await expect(owner.action(api.yourData.getLibraryShelves, { vaultOwnerId: OWNER }))
    .resolves.toMatchObject({ instructions: { homePersonFsId: "KWCJ-RN4" } });
  if (!preserved.ok) throw new Error("expected ok");
  const cleared = await owner.mutation(api.yourData.saveVaultInstructions, {
    vaultOwnerId: OWNER, homePersonFsId: "", instructionsMarkdown: input.instructionsMarkdown, citationStyle: input.citationStyle,
    priorityLines: input.priorityLines, storyVoice: input.storyVoice, expectedUpdatedAt: preserved.updatedAt,
  });
  expect(cleared).toMatchObject({ ok: true });
  const afterClear = await owner.action(api.yourData.getLibraryShelves, { vaultOwnerId: OWNER });
  expect(afterClear.instructions?.homePersonFsId).toBeUndefined();
});

test("footprint uses numeric counters and the configured storage cap", async () => {
  const t = convexTest(schema, modules);
  await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", {
      key: "site", planStoredBytes: { free: 9_000_000_000 }, backfillCompletedAt: 1,
      updatedAt: 1, updatedBy: "synthetic", enforcement: "on",
    });
    await ctx.db.insert("usageCounters", {
      ownerId: OWNER, storedBytes: 2_000_000_000, reservedBytes: 500, inFlight: 1, ready: true, revision: 0,
      hourKey: "", dayKey: "", hourUploads: 0, dayUploads: 0, dayUploadBytes: 0, dayDownloadBytes: 0, updatedAt: 1,
    });
    await ctx.db.insert("searchBuildState", { table: "vaultCounts:v4", complete: true, cursor: null });
    await ctx.db.insert("vaultCounterShards", { vaultOwnerId: OWNER, table: "media", shard: 1, counts: { active: 5 }, revision: 1 });
    await ctx.db.insert("vaultCounterShards", { vaultOwnerId: OWNER, table: "persons", shard: 1, counts: { active: 1 }, revision: 1 });
    await ctx.db.insert("persons", {
      vaultOwnerId: OWNER, name: { given: "Private", surname: "Fixture" },
      sex: "unknown", living: true, researchStatus: "not_started", createdAt: 1, updatedAt: 1,
    });
  });
  await expect(t.withIdentity({ subject: OWNER }).action(api.yourData.getYourStats, { vaultOwnerId: OWNER }))
    .resolves.toMatchObject({ storage: {
      mediaCount: 5, storedBytes: 2_000_000_000, capBytes: 9_000_000_000,
      estimatedMonthlyB2Usd: 0.012, averageBytesPerPerson: 2_000_000_000,
    } });
});
