// @vitest-environment node
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { twoSecondWav } from "../features/aiUpload/audioFixture";
import { POST } from "../app/api/media/upload/route";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const vaultOwnerId = "user_browser_dedupe_fixture", issuer = "https://website.example.test";
const getClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex/server", () => ({
  getAuthedConvexClient: getClient,
  isConvexConfigured: () => true,
  getConvexRuntimeIssue: (error: Error) => ({ title: error?.message, description: "Synthetic error", statusCode: 500 }),
}));
vi.mock("@/lib/vault/server", () => ({ getVaultAccessContext: async () => ({ vaultOwnerId }) }));

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function uploadRequest(bytes: Uint8Array, mimeType: string, operationId: string, personId?: string) {
  const form = new FormData();
  form.append("file", new File([Uint8Array.from(bytes).buffer], "fixture", { type: mimeType }));
  form.append("title", `Upload ${operationId}`);
  if (personId) form.append("personIds", personId);
  return new NextRequest("https://site.example.test/api/media/upload", {
    method: "POST", body: form, headers: { "idempotency-key": operationId },
  });
}

test.each([
  ["image/png", new Uint8Array([137, 80, 78, 71])],
  ["application/pdf", new TextEncoder().encode("%PDF-synthetic")],
  ["text/plain", new TextEncoder().encode("Plain-text synthetic document")],
  ["audio/wav", twoSecondWav()],
  ["video/mp4", new TextEncoder().encode("Synthetic video bytes")],
] as const)("website upload keeps one physical %s and two private records at the quota cap", async (mimeType, bytes) => {
  const t = convexTest(schema, modules);
  const client = t.withIdentity({ subject: vaultOwnerId, issuer });
  getClient.mockResolvedValue(client);
  const [firstPerson, secondPerson] = await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", { key: "site", enforcement: "on", planStoredBytes: { free: bytes.length },
      backfillCompletedAt: 1, updatedAt: 1, updatedBy: "synthetic" });
    const fixture = { vaultOwnerId, sex: "unknown" as const, living: false, researchStatus: "basic" as const, createdAt: 1, updatedAt: 1 };
    return [
      await ctx.db.insert("persons", { ...fixture, name: { given: "First", surname: "Fixture" } }),
      await ctx.db.insert("persons", { ...fixture, name: { given: "Second", surname: "Fixture" } }),
    ];
  });
  const put = vi.fn(async (_url: string, init: RequestInit) => {
    const storageId = await t.run(ctx => ctx.storage.store(new Blob([init.body as ArrayBuffer], { type: mimeType })));
    return Response.json({ storageId });
  });
  vi.stubGlobal("fetch", put);

  const first = await POST(uploadRequest(bytes, mimeType, "first", firstPerson));
  expect(await first.json()).toMatchObject({ success: true, created: true });
  const second = await POST(uploadRequest(bytes, mimeType, "second", secondPerson));
  const secondBody = await second.json();
  expect(secondBody).toMatchObject({ success: true, created: true, deduplicated: true, savedBytes: bytes.length });
  expect(await (await POST(uploadRequest(bytes, mimeType, "second", secondPerson))).json())
    .toMatchObject({ success: true, created: false, mediaId: secondBody.mediaId });
  expect(put).toHaveBeenCalledTimes(1);

  const result = await t.run(async ctx => ({
    files: await ctx.db.system.query("_storage").collect(),
    rows: await ctx.db.query("media").collect(),
    reservations: await ctx.db.query("uploadReservations").collect(),
    reads: await ctx.db.query("personStorageRows").collect(),
  }));
  expect(result.files).toHaveLength(1);
  expect(result.reservations).toHaveLength(1);
  expect(result.rows).toHaveLength(2);
  const storageSha256 = createHash("sha256").update(bytes).digest("hex");
  expect(result.rows[0]).toMatchObject({ storageSha256, personIds: [firstPerson] });
  expect(result.rows[1]).toMatchObject({ storageSha256, storageId: result.rows[0].storageId, sharedBlobOfMediaId: result.rows[0]._id,
    personIds: [secondPerson], reviewStatus: "unreviewed", privacyLevel: "private", aiUseAllowed: false });
  expect(result.reads.map(row => row.allocatedBytes)).toEqual([bytes.length / 2, bytes.length / 2]);
  expect(await t.query(internal.usageLimits.dryRunPage, { ownerId: vaultOwnerId, table: "media", cursor: null }))
    .toMatchObject({ bytes: bytes.length });
  expect(await client.action(api.usageLimits.ownerStorage, {})).toMatchObject({ usedBytes: bytes.length });
});

test("checksum spoofing and cross-vault claims cannot attach a shared blob", async () => {
  const t = convexTest(schema, modules);
  const client = t.withIdentity({ subject: vaultOwnerId, issuer });
  const storageId = await t.run(ctx => ctx.storage.store(new Blob(["original"])));
  const args = { vaultOwnerId, storageId, mimeType: "text/plain", sizeBytes: 8, type: "document" as const, title: "Synthetic" };
  await expect(client.mutation(api.vaultMutations.attachMediaFile, { ...args, storageSha256: "0".repeat(64) }))
    .rejects.toThrow(/checksum/);
  const otherOwner = "user_outside_upload_fixture";
  const outside = t.withIdentity({ subject: otherOwner, issuer });
  const canonical = await outside.mutation(api.vaultMutations.attachMediaFile, { ...args, vaultOwnerId: otherOwner });
  const sha256 = createHash("sha256").update("original").digest("hex");
  const started = await client.mutation(api.vaultMutations.startMediaUpload, {
    vaultOwnerId, operationId: "foreign", sizeBytes: 8, mimeType: "text/plain", sha256,
  });
  expect(started).not.toHaveProperty("deduplicated");
  await expect(client.mutation(api.vaultMutations.attachMediaFile, {
    ...args, operationId: "foreign", deduplicatedFromMediaId: canonical.mediaId, storageSha256: sha256,
  })).rejects.toThrow(/reference_owner_mismatch/);
});

test("concurrent website reservations converge on one physical file when they attach", async () => {
  const t = convexTest(schema, modules);
  const client = t.withIdentity({ subject: vaultOwnerId, issuer });
  const mimeType = "text/plain", sha256 = createHash("sha256").update("fixture").digest("hex");
  const operations = ["concurrent-a", "concurrent-b"];
  const staged = [];
  for (const operationId of operations) {
    expect(await client.mutation(api.vaultMutations.startMediaUpload, {
      vaultOwnerId, operationId, attemptId: operationId, mimeType, sha256, sizeBytes: 7,
    })).toMatchObject({ created: true });
    const storageId = await t.run(ctx => ctx.storage.store(new Blob(["fixture"], { type: mimeType })));
    await client.mutation(api.vaultMutations.stageMediaUpload, { vaultOwnerId, operationId, attemptId: operationId, storageId });
    staged.push({ operationId, storageId });
  }
  const results = await Promise.all(staged.map(item => client.mutation(api.vaultMutations.attachMediaFile, {
    ...item, vaultOwnerId, mimeType, sizeBytes: 7, type: "document", title: "Synthetic", storageSha256: sha256,
  })));
  expect(results.filter(result => "deduplicated" in result && result.deduplicated)).toHaveLength(1);
  expect(await t.run(ctx => ctx.db.system.query("_storage").collect())).toHaveLength(1);
});
