/**
 * Admin Command Center security and data tests.
 *
 * 1. Signed out: every admin query refuses ADMIN_FORBIDDEN.
 * 2. Signed in, not admin: every admin query refuses; viewerStatus is exactly { isAdmin: false }.
 * 3. Deleted admin account: refused.
 * 4. Active admin: real numbers, masked keys, no private content.
 * 5. Static: findUnguardedExports finds nothing in any admin Convex file.
 * Plus: the rollup reads counters (never the big research tables) and every query stays fast.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { findUnguardedExports, isAdminForbidden } from "./lib/adminCommandCenter/convexGuard";
import { proPassAccountHash } from "./lib/proPassAccess";
import { eventRows, isAccountOwner } from "./adminRollups";

const modules = import.meta.glob("./**/*.ts");
const issuer = "https://identity.example.test";
const admin = "user_synthetic_admin_0001";
const member = "user_synthetic_member_0002";
const T0 = Date.UTC(2026, 11, 10, 15, 30, 0);
const PRIVATE = "Great-grandmother Synthetic Private Note";
const RAW_KEY_TAIL = "9f2a7c";

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", admin);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const setup = () => convexTest(schema, modules);
type T = ReturnType<typeof setup>;
const as = (t: T, subject: string) => t.withIdentity({ subject, issuer });

const ADMIN_QUERIES = [
  ["shell", api.adminCommandCenter.shell],
  ["overview", api.adminCommandCenter.overview],
  ["rosterAccountIds", api.adminCommandCenter.rosterAccountIds],
  ["users", api.adminCommandCenter.users],
  ["storageBreakdown", api.adminCommandCenter.storageBreakdown],
  ["usage", api.adminCommandCenter.usage],
  ["ai", api.adminCommandCenter.ai],
  ["health", api.adminCommandCenter.health],
  ["siteNumbers", api.adminCommandCenter.siteNumbers],
] as const;

async function expectForbidden(run: () => Promise<unknown>) {
  let caught: unknown = null;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught, "the call must be refused").not.toBeNull();
  expect(isAdminForbidden(caught)).toBe(true);
  expect(String((caught as { data?: { message?: string } }).data?.message ?? (caught as Error).message)).toContain("Not available");
}

/** A small vault for `owner`: counters, storage, one AI grant with an API key, activity and a private-titled upload. */
async function seed(t: T, owner: string) {
  await t.run(async (ctx) => {
    for (const [table, n] of [["persons", 120], ["sources", 40], ["citations", 75], ["events", 210], ["stories", 3]] as const) {
      await ctx.db.insert("vaultCounterShards", { vaultOwnerId: owner, table, shard: 0, counts: { active: n, ...(table === "stories" ? { "status:published": 1 } : {}) }, revision: 1 });
    }
    await ctx.db.insert("vaultCounts", { vaultOwnerId: owner, table: "persons", counts: { active: 5 }, revision: 1 });
    await ctx.db.insert("usageCounters", { ownerId: owner, storedBytes: 5_000_000, reservedBytes: 0, inFlight: 0, hourKey: "", hourUploads: 0, dayKey: "", dayUploads: 0, dayUploadBytes: 0, dayDownloadBytes: 0, ready: true, revision: 1, updatedAt: T0 - 60_000 });
    const grantId = await ctx.db.insert("mcpGrants", {
      vaultOwnerId: owner, clientId: "client-synthetic", issuer, label: PRIVATE, observedClientName: "Claude", clientProvenance: "manual",
      scopes: [], boundary: { kind: "whole_workspace" }, status: "active", requestedAt: T0 - 86_400_000, consentedAt: T0 - 86_400_000, lastUsedAt: T0 - 120_000, useCount: 3, updatedAt: T0 - 120_000,
    } as never);
    await ctx.db.insert("apiKeys", { vaultOwnerId: owner, keyId: `awfh_live_${RAW_KEY_TAIL}`, hashedSecret: "0".repeat(64), label: PRIVATE, scopes: [], tier: "standard", status: "active", createdAt: T0 - 1000 });
    for (let i = 0; i < 3; i += 1) {
      await ctx.db.insert("agentActivity", { vaultOwnerId: owner, requestId: `req-${owner}-${i}`, principalKind: "mcp", route: "/mcp", method: "tools/call", scope: "family_history_save_person", outcome: i === 2 ? "error" : "ok", statusCode: i === 2 ? 500 : 200, createdAt: T0 - 1000 * i, detail: PRIVATE, grantId, clientId: "client-synthetic" });
    }
    await ctx.db.insert("mediaUploadSessions", {
      vaultOwnerId: owner, ref: `ref-${owner}`, sourceKind: "person", state: "failed", operationId: "op", requestHash: "h", title: PRIVATE, fileName: `${PRIVATE}.jpg`,
      personIds: [], declaredContentType: "image/jpeg", declaredSizeBytes: 2048, expectedSha256: "0".repeat(64), objectKey: "k", relayTokenHash: "h",
      createdAt: T0 - 5000, expiresAt: T0 + 5000, failedAt: T0 - 4000, failureCode: "checksum_mismatch",
    } as never);
  });
}

describe("refusals", () => {
  test("signed out: every admin query refuses ADMIN_FORBIDDEN; viewerStatus is only { isAdmin: false }", async () => {
    const t = setup();
    await seed(t, admin);
    for (const [, ref] of ADMIN_QUERIES) await expectForbidden(() => t.query(ref, {}));
    expect(await t.query(api.adminCommandCenter.viewerStatus, {})).toStrictEqual({ isAdmin: false });
  });

  test("signed in but not admin: refused; viewerStatus has zero extra fields", async () => {
    const t = setup();
    await seed(t, admin);
    await seed(t, member);
    for (const [, ref] of ADMIN_QUERIES) await expectForbidden(() => as(t, member).query(ref, {}));
    const status = await as(t, member).query(api.adminCommandCenter.viewerStatus, {});
    expect(status).toStrictEqual({ isAdmin: false });
    expect(Object.keys(status)).toEqual(["isAdmin"]);
  });

  test("an AI/OAuth identity is never the admin, even with the admin's subject", async () => {
    const t = setup();
    const oauth = t.withIdentity({ subject: admin, issuer, client_id: "client-synthetic" } as never);
    for (const [, ref] of ADMIN_QUERIES) await expectForbidden(() => oauth.query(ref, {}));
    expect(await oauth.query(api.adminCommandCenter.viewerStatus, {})).toStrictEqual({ isAdmin: false });
  });

  test("a deleted admin account is refused while its token still works", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("proPassDeletedAccounts", { userIdHash: await proPassAccountHash(admin), deletedAt: T0 - 1 });
    });
    for (const [, ref] of ADMIN_QUERIES) await expectForbidden(() => as(t, admin).query(ref, {}));
    expect(await as(t, admin).query(api.adminCommandCenter.viewerStatus, {})).toStrictEqual({ isAdmin: false });
  });

  test("no admin configured: everyone is refused", async () => {
    vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", "");
    const t = setup();
    for (const [, ref] of ADMIN_QUERIES) await expectForbidden(() => as(t, admin).query(ref, {}));
  });
});

describe("the admin sees real numbers, masked keys and no private content", () => {
  test("rollup then every view", async () => {
    const t = setup();
    await seed(t, admin);
    await seed(t, member);
    await seed(t, "guest_preview_vault");
    await t.action(internal.adminRollups.run, {});
    const a = as(t, admin);

    expect(await a.query(api.adminCommandCenter.viewerStatus, {})).toStrictEqual({ isAdmin: true });

    const overview = await a.query(api.adminCommandCenter.overview, {});
    const hero = (key: string) => overview.heroes.find((h) => h.key === key)?.value;
    expect(hero("accounts")).toBe(2); // guest vaults are not accounts
    expect(hero("records")).toBe(2 * (125 + 40 + 75 + 210 + 3));
    expect(hero("aiCalls")).toBe(9);
    expect(overview.roster.count).toBe(1);
    expect(overview.roster.status).toBe("ok");
    expect(overview.roster.admins[0].id).not.toContain("synthetic_admin");

    const { users } = await a.query(api.adminCommandCenter.users, {});
    expect(users.map((u) => u.plan).sort()).toEqual(["admin", "free"]);
    const memberRow = users.find((u) => u.id === member)!;
    expect(memberRow).toMatchObject({ email: null, recordCount: 453, storedBytes: 5_000_000, aiConnections: 2 });
    expect(memberRow.recordCounts).toMatchObject({ persons: 125, sources: 40 });
    expect(memberRow.quotaBytes).toBeGreaterThan(0);

    const usage = await a.query(api.adminCommandCenter.usage, {});
    expect(usage.storage.b2Bytes + usage.storage.convexBytes).toBe(10_000_000);
    expect(usage.measured).toEqual({ storage: true, week: false, month: false });
    expect(usage.recordsByType.find((r) => r.type === "persons")?.total).toBe(250);
    expect(usage.failingUploads).toHaveLength(3);
    expect(usage.failingUploads[0]).toMatchObject({ fileKind: "image/jpeg", bytes: 2048, state: "failed", reason: "checksum_mismatch" });

    const aiData = await a.query(api.adminCommandCenter.ai, {});
    expect(aiData.totals.calls24h).toBe(9);
    expect(aiData.totals.calls7d).toBe(9);
    expect(aiData.totals.errorRate7d).toBeCloseTo(3 / 9);
    expect(aiData.byTool[0]).toMatchObject({ tool: "family_history_save_person", calls: 9, errors: 3 });
    expect(aiData.byClient[0]).toMatchObject({ client: "Claude", calls: 9 });
    expect(aiData.keys.length).toBe(6);
    for (const key of aiData.keys) expect(key.label).not.toContain(PRIVATE);

    const healthData = await a.query(api.adminCommandCenter.health, {});
    expect(healthData.crons[0]).toMatchObject({ lastStatus: "ok" });

    const site = await a.query(api.adminCommandCenter.siteNumbers, {});
    expect(site.extras.length).toBeGreaterThanOrEqual(10);
    expect(site.extras.find((e) => e.key === "people")?.value).toBe(250);
    expect(site.extras.find((e) => e.key === "stories")?.hint).toBe("2 published");
    expect(site.toolCalls).toEqual({ family_history_save_person: 9 });

    // Nothing a person wrote, no raw key, no email, anywhere in any payload.
    const everything = JSON.stringify([overview, users, usage, aiData, healthData, site]);
    expect(everything).not.toContain(PRIVATE);
    expect(everything).not.toContain("@");
    expect(everything).not.toContain("hashedSecret");
    expect(everything).not.toContain("0".repeat(64));
  });

  test("usage preserves measured zeroes and skips missing days, and Users keeps unknown storage distinct", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("adminDaily", { metric: "uploads", day: "2026-12-10", value: 0 });
      await ctx.db.insert("adminDaily", { metric: "uploads", day: "2026-10-01", value: 2 });
      await ctx.db.insert("adminDaily", { metric: "account", day: "2026-12-10", subject: member, value: 3 });
    });
    const a = as(t, admin);
    const usage = await a.query(api.adminCommandCenter.usage, {});
    expect(usage.measured).toEqual({ storage: false, week: false, month: false });
    expect(usage.daily.find((series) => series.metric === "uploads")?.points).toEqual([
      { day: "2026-10-01", value: 2 },
      { day: "2026-12-10", value: 0 },
    ]);
    const { users } = await a.query(api.adminCommandCenter.users, {});
    expect(users[0]).toMatchObject({ recordCount: 3, storedBytes: Number.NaN, lastSeenAt: null });
  });

  test("fleet storage returns only anonymous labels and established numeric metrics", async () => {
    const t = setup();
    const person = await t.run(async ctx => {
      const base = { vaultOwnerId: member, createdAt: 1, updatedAt: 1 };
      const personId = await ctx.db.insert("persons", {
        ...base, name: { given: PRIVATE, surname: "synthetic@example.test" },
        sex: "unknown", living: false, researchStatus: "basic",
      });
      const storageId = await ctx.storage.store(new Blob(["x".repeat(400)]));
      await ctx.db.insert("media", { ...base, title: PRIVATE, description: "Private notes", type: "scan", storageId, personIds: [personId] });
      const grantId = await ctx.db.insert("mcpGrants", {
        vaultOwnerId: member, issuer, clientId: "fixture", label: "Fixture", clientProvenance: "manual",
        scopes: [], boundary: { kind: "whole_workspace" }, status: "active", requestedAt: 1, useCount: 0, updatedAt: 1,
      });
      const media = (await ctx.db.query("media").first())!;
      await ctx.db.insert("mediaDeduplicationReceipts", {
        vaultOwnerId: member, grantId, operationId: "fixture", requestHash: "fixture", mediaId: media._id,
        linkedPersonIds: [personId], savedBytes: 75,
      });
      const sha256 = "d".repeat(64);
      const pooled = {
        bucketClass: "private" as const, bucketName: "synthetic-private-bucket", sha256,
        objectKey: `private/v1/development/shared-pool/${sha256}/original`, versionId: "private-provider-version",
        sizeBytes: 250, contentType: "application/pdf", verifiedAt: "2026-01-01T00:00:00Z", metadataClean: false,
      };
      await ctx.db.insert("sharedPoolBlobs", {
        sha256, sizeBytes: pooled.sizeBytes, contentType: pooled.contentType, b2Original: pooled,
        createdAt: 1, updatedAt: 1, refCount: 3, ownerCount: 2,
        originalOwnerCount: 2, tinyOwnerCount: 0, mediumOwnerCount: 0,
      });
      return personId;
    });
    for (let step = 0; step < 5; step++) {
      if ((await t.mutation(internal.personStorage.backfillPersonStorageRows, {})).done) break;
    }
    await t.action(internal.adminRollups.run, {});
    const result = await as(t, admin).query(api.adminCommandCenter.storageBreakdown, {});
    const summary = { convexBytes: 400, peopleWithMedia: 1, dedupeSavedBytes: 75, avgAllocatedBytesPerPerson: 400,
      p95AllocatedBytesPerPerson: 400, maxAllocatedBytesPerPerson: 400 };
    expect(result).toMatchObject({
      peopleReady: true, fleet: { ...summary, pooledBlobCount: 1, pooledSavedBytes: 250 }, accounts: [{ ...summary, accountLabel: "Account …0002" }],
      topPeople: [{ accountLabel: "Account …0002", personLabel: `Person …${person.slice(-4)}`, allocatedBytes: 400, fileCount: 1 }],
    });
    expect(result.accounts[0]).not.toHaveProperty("pooledSavedBytes");
    for (const secret of [PRIVATE, "synthetic@example.test", "Private notes", member, person,
      "d".repeat(64), "shared-pool", "private-provider-version", "synthetic-private-bucket"]) {
      expect(JSON.stringify(result)).not.toContain(secret);
    }
  });

  test("two configured admins with matching masked suffixes remain distinct", async () => {
    vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", `${admin},user_synthetic_second_0001`);
    const t = setup();
    const overview = await as(t, admin).query(api.adminCommandCenter.overview, {});
    expect(overview.roster).toMatchObject({ count: 2, status: "multiple", message: "2 admins" });
    expect(new Set(overview.roster.admins.map(({ id }) => id)).size).toBe(2);
    expect(JSON.stringify(overview.roster)).not.toContain("synthetic");
  });
});

describe("rollups and speed", () => {
  test("the rollup never reads the large research tables", () => {
    const source = readFileSync("convex/adminRollups.ts", "utf8");
    for (const table of ["persons", "citations", "events", "sourceFacts", "relationships"]) {
      expect(source, table).not.toMatch(new RegExp(`query\\(\\s*"${table}"`));
    }
    const queries = readFileSync("convex/adminCommandCenter.ts", "utf8");
    for (const table of ["persons", "citations", "events", "sourceFacts", "relationships"]) {
      expect(queries, table).not.toMatch(new RegExp(`query\\(\\s*"${table}"`));
    }
  });

  test("eventRows sums calls, errors, tools and clients per day", () => {
    const at = T0;
    const rows = eventRows([
      { t: "agentActivity", at, kind: "ok", sub: "tool_a", grant: "g1" },
      { t: "agentActivity", at, kind: "error", sub: "tool_a", grant: "g1" },
      { t: "agentActivity", at, kind: "rate_limited", sub: "tool_b" },
      { t: "mediaUploadSessions", at, failed: true },
      { t: "usageCounters", at },
    ], "2026-12-10", { g1: "Claude" });
    const get = (metric: string, subject = "") => rows.find((r) => r.metric === metric && r.subject === subject)?.value;
    expect(get("ai.calls")).toBe(3);
    expect(get("ai.errors")).toBe(1);
    expect(get("ai.refusals")).toBe(1);
    expect(get("ai.tool", "tool_a")).toBe(2);
    expect(get("ai.client", "Claude")).toBe(2);
    expect(get("ratelimit", "tool_b")).toBe(1);
    expect(get("uploads.failed")).toBe(1);
    expect(get("signups")).toBe(1);
    expect(isAccountOwner("guest_x")).toBe(false);
  });

  test("every admin query answers in under 300 ms over a year of rollups for 40 accounts", async () => {
    const t = setup();
    const owners = Array.from({ length: 40 }, (_, i) => `user_synthetic_bench_${String(i).padStart(4, "0")}`);
    await t.run(async (ctx) => {
      const day = (offset: number) => new Date(T0 - offset * 86_400_000).toISOString().slice(0, 10);
      for (let d = 0; d < 365; d += 1) {
        for (const metric of ["ai.calls", "ai.errors", "ai.refusals", "uploads", "signups", "errors", "accounts", "storage.bytes", "records.total"]) {
          await ctx.db.insert("adminDaily", { metric, day: day(d), subject: "", value: 100 + d });
        }
      }
      for (let d = 0; d < 30; d += 1) {
        for (let tool = 0; tool < 20; tool += 1) await ctx.db.insert("adminDaily", { metric: "ai.tool", day: day(d), subject: `family_history_tool_${tool}`, value: tool });
      }
      for (const owner of owners) await ctx.db.insert("adminDaily", { metric: "account", day: day(0), subject: owner, value: 1000, detail: { storedBytes: 1e6, aiConnections: 1 } });
    });
    const a = as(t, admin);
    for (const [name, ref] of ADMIN_QUERIES) {
      await a.query(ref, {}); // warm the in-memory engine
      const started = performance.now();
      await a.query(ref, {});
      const ms = performance.now() - started;
      expect(ms, `${name} took ${ms.toFixed(1)} ms`).toBeLessThan(300);
      console.log(`admin query ${name}: ${ms.toFixed(1)} ms`);
    }
  });
});

describe("static guard", () => {
  test("every admin Convex function calls requireAdmin first", () => {
    for (const file of ["convex/adminCommandCenter.ts", "convex/adminRollups.ts"]) {
      expect(findUnguardedExports(readFileSync(file, "utf8"), "requireAdmin"), file).toEqual([]);
    }
  });

  test("the rollup module exports internal functions only", () => {
    const source = readFileSync("convex/adminRollups.ts", "utf8");
    expect(source).not.toMatch(/=\s*(query|mutation|action|httpAction)\s*\(/);
    expect(findUnguardedExports(source, "requireAdmin", { includeInternal: false })).toEqual([]);
  });

  test("nothing in the admin backend writes outside adminDaily", () => {
    const queries = readFileSync("convex/adminCommandCenter.ts", "utf8");
    expect(queries).not.toMatch(/ctx\.db\.(insert|patch|replace|delete)\b/);
    expect(queries).not.toMatch(/\b(mutation|internalMutation|action)\s*\(/);
    const rollups = readFileSync("convex/adminRollups.ts", "utf8");
    for (const match of rollups.matchAll(/ctx\.db\.(insert|patch|replace|delete)\(\s*("?[A-Za-z_.]+"?)/g)) {
      expect(["\"adminDaily\"", "existing._id", "row._id"]).toContain(match[2]);
    }
  });
});
