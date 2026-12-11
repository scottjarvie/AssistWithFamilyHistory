import { afterEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { seedGrant } from "../lib/mcp/testSupport";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { withSearchWrites } from "./searchWrites";

const modules = import.meta.glob("./**/*.ts");
const vaultOwnerId = "user_projection_fixture";
const issuer = "https://website.example.test";
const principal = { issuer: "https://identity.example.test", subject: vaultOwnerId, clientId: "projection-connector", scopes: [] };
afterEach(() => vi.unstubAllEnvs());

test("backfills existing files, pages owner names, and splits a shared scan again on archive and restore", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  const t = convexTest({ schema, modules, transactionLimits: true });
  const grantId = await seedGrant(t, { vaultOwnerId, clientId: principal.clientId });
  const { older, younger } = await t.run(async ctx => {
    const base = { vaultOwnerId, createdAt: 1, updatedAt: 1 };
    const details = { ...base, sex: "unknown" as const, living: false, researchStatus: "basic" as const };
    const older = await ctx.db.insert("persons", { ...details, name: { given: "Older", surname: "Fixture" } });
    const younger = await ctx.db.insert("persons", { ...details, name: { given: "Younger", surname: "Fixture" } });
    const storageId = await ctx.storage.store(new Blob(["o".repeat(100)]));
    const independent = await ctx.storage.store(new Blob(["i".repeat(9)]));
    await ctx.db.insert("media", { ...base, type: "photo", title: "Shared scan", storageId, personIds: [older, younger] });
    await ctx.db.insert("media", { ...base, type: "photo", title: "Independent scan", storageId: independent, personIds: [younger] });
    return { older, younger };
  });
  const client = t.withIdentity({ subject: vaultOwnerId, issuer });
  const stats = (args: { cursor?: string | null; sort?: "files" } = {}) =>
    client.action(api.yourData.getPersonStorageStats, { vaultOwnerId, limit: 1, ...args });
  expect(await stats()).toMatchObject({ preparing: true, totalCount: 0 });
  let done = false;
  for (let step = 0; step < 10 && !done; step++) done = (await t.mutation(internal.personStorage.backfillPersonStorageRows, {})).done;
  expect(done).toBe(true);
  const first = await stats();
  expect(first).toMatchObject({ preparing: false, totalCount: 2, summary: { peopleWithMedia: 2, allocatedBytes: 109, totalFiles: 3 },
    rows: [{ displayName: "Younger Fixture", personId: younger, allocatedBytes: 59, fileCount: 2, sharedFileCount: 1 }] });
  expect(first.nextCursor).toEqual(expect.any(String));
  expect(await stats({ cursor: first.nextCursor })).toMatchObject({ totalCount: 2, nextCursor: null,
    rows: [{ displayName: "Older Fixture", personId: older, allocatedBytes: 50, sharedFileCount: 1 }] });
  expect((await stats({ sort: "files" })).rows[0].personId).toBe(younger);
  await t.mutation(internal.mcpFamilyHistory.archiveRecord, {
    principal, grantId, operationId: "projection-archive-older", requestHash: "projection-archive-older",
    input: { kind: "person", id: older, action: "archive", expectedUpdatedAt: 1 },
  });
  expect(await stats()).toMatchObject({ totalCount: 1, summary: { allocatedBytes: 109 },
    rows: [{ personId: younger, allocatedBytes: 109, sharedFileCount: 0 }] });
  const archived = await t.run(ctx => ctx.db.get(older));
  await client.mutation(api.mcpFamilyHistory.restoreArchivedRecord, {
    vaultOwnerId, table: "persons", id: older, expectedUpdatedAt: archived!.updatedAt,
  });
  expect(await stats()).toMatchObject({ summary: first.summary, totalCount: 2,
    rows: [{ personId: younger, allocatedBytes: 59, sharedFileCount: 1 }] });
});

test("counts the same physical viewing copies once when one linked media row has its original trimmed", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const { person, first } = await t.run(async ctx => {
    const db = withSearchWrites(ctx).db;
    const base = { vaultOwnerId, createdAt: 1, updatedAt: 1 };
    const person = await db.insert("persons", { ...base, name: { given: "Pool", surname: "Fixture" },
      sex: "unknown", living: false, researchStatus: "basic" });
    const object = (slot: string, sizeBytes: number) => ({
      bucketClass: "private" as const, bucketName: "fixture-bucket", objectKey: `fixture/${slot}`,
      versionId: "fixture-version", sha256: "a".repeat(64), contentType: slot === "original" ? "image/jpeg" : "image/webp",
      sizeBytes, metadataClean: slot !== "original", verifiedAt: "2026-01-01T00:00:00Z",
    });
    const file = { ...base, type: "photo" as const, title: "Synthetic shared image", mediaState: "ready" as const,
      personIds: [person], b2Original: object("original", 1000),
      b2Renditions: { tiny: object("tiny", 100), medium: object("medium", 250) } };
    const first = await db.insert("media", file);
    await db.insert("media", { ...file, sharedBlobOfMediaId: first });
    return { person, first };
  });
  for (let step = 0; step < 10; step++) {
    if ((await t.mutation(internal.personStorage.backfillPersonStorageRows, {})).done) break;
  }
  const read = () => t.run(ctx => ctx.db.query("personStorageRows").withIndex("by_person", q => q.eq("personId", person)).unique());
  expect(await read()).toMatchObject({ fileCount: 2, originalBytes: 1000, viewingCopyBytes: 350, allocatedBytes: 1350 });
  await t.run(ctx => withSearchWrites(ctx).db.patch(first, { b2Original: undefined }));
  await t.mutation(internal.personStorage.refreshMedia, { mediaIds: [first] });
  expect(await read()).toMatchObject({ fileCount: 2, originalBytes: 1000, viewingCopyBytes: 350, allocatedBytes: 1350 });
});
