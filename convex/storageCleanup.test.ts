// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import sharp from "sharp";
import { EvidenceB2Store, sha256Hex } from "../lib/media/evidenceB2";
import { seedGrant } from "../lib/mcp/testSupport";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const owner = "user_owner_synthetic", outsider = "user_outside_synthetic", issuer = "https://website.example.test";
const bucket = "synthetic-private";
const principal = { subject: owner, issuer, clientId: "test-ai", scopes: [] };
const ownerArgs = { vaultOwnerId: owner };
const setup = () => convexTest({ schema, modules, transactionLimits: true });
const person = (t: ReturnType<typeof setup>) => t.withIdentity({ subject: owner, issuer });

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "development");
  vi.stubEnv("CONVEX_SITE_URL", "https://backend.example.test");
  for (const [name, value] of Object.entries({ ENDPOINT: "https://b2.example.test", REGION: "synthetic",
    BUCKET: bucket, KEY_ID: "invented-key", APPLICATION_KEY: "invented-secret" })) vi.stubEnv(`B2_PRIVATE_${name}`, value);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const syntheticImage = async () => new Uint8Array(await sharp({
  create: { width: 150, height: 100, channels: 3, background: "#ab9876" },
}).jpeg().toBuffer());
type ObjectFile = NonNullable<Doc<"media">["b2Original"]>;

function fakeB2() {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string; versionId: string }>();
  const head = vi.spyOn(EvidenceB2Store.prototype, "head").mockImplementation(async (key, versionId) => {
    const object = objects.get(key);
    if (!object || versionId !== object.versionId) throw new Error("Missing synthetic version");
    return { contentType: object.contentType, versionId: object.versionId, sizeBytes: object.bytes.length };
  });
  vi.spyOn(EvidenceB2Store.prototype, "read").mockImplementation(async (key, versionId) => {
    await head(key, versionId);
    return objects.get(key)!.bytes;
  });
  const deleteVersion = vi.spyOn(EvidenceB2Store.prototype, "deleteVersion").mockImplementation(async (key, versionId) => {
    if (objects.get(key)?.versionId === versionId) objects.delete(key);
  });
  vi.spyOn(EvidenceB2Store.prototype, "signGet").mockImplementation(async (key, versionId) => {
    await head(key, versionId);
    return `https://evidence.example.test/${key}`;
  });
  const put = vi.spyOn(EvidenceB2Store.prototype, "put").mockImplementation(async ({ objectKey, bytes, contentType }) => {
    objects.set(objectKey, { bytes, contentType, versionId: "new-v1" });
    return { versionId: "new-v1", sha256: sha256Hex(bytes) };
  });
  function add(key: string, bytes: Uint8Array, contentType: string, sourceSha256?: string): ObjectFile {
    objects.set(key, { bytes, contentType, versionId: "fixture-v1" });
    return { objectKey: key, versionId: "fixture-v1", sizeBytes: bytes.length, sha256: sha256Hex(bytes), metadataClean: !!sourceSha256,
      contentType, sourceSha256, bucketClass: "private", bucketName: bucket, verifiedAt: "2026-01-01T00:00:00Z" };
  }
  return { add, deleteVersion, put, objects };
}

function seedPerson(ctx: MutationCtx, given: string) {
  return ctx.db.insert("persons", { ...ownerArgs, name: { given, surname: "Fixture" }, createdAt: 1,
    updatedAt: 1, sex: "unknown", living: false, researchStatus: "basic" });
}

function seedMedia(ctx: MutationCtx, fields: Partial<Doc<"media">> = {}) {
  return ctx.db.insert("media", { ...ownerArgs, title: "Synthetic scan", createdAt: 1, updatedAt: 1,
    type: "photo", mimeType: "image/jpeg", personIds: [], ...fields });
}

async function prepare(t: ReturnType<typeof setup>) {
  for (let step = 0; step < 20; step++) {
    if ((await t.mutation(internal.personStorage.backfillPersonStorageRows, {})).done) break;
    if (step === 19) throw new Error("Synthetic reference backfill did not finish");
  }
  for (let step = 0; step < 20; step++) {
    if ((await t.mutation(internal.usageLimits.recomputeStep, { ownerId: owner })).done) return;
  }
  throw new Error("Synthetic recount did not finish");
}

const storedBytes = (t: ReturnType<typeof setup>) => t.run(async ctx =>
  (await ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", owner)).unique())?.storedBytes);

test("lists owner media by indexed size and date with filters and bounded cursors", async () => {
  const t = setup();
  const [large, recent, external] = await t.run(async ctx => {
    const ancestor = await seedPerson(ctx, "Linked");
    const large = await seedMedia(ctx, { personIds: [ancestor], sizeBytes: 700, storageId: await ctx.storage.store(new Blob(["a".repeat(700)])) });
    const recent = await seedMedia(ctx, { createdAt: 10, sizeBytes: 7, type: "document", mimeType: "application/pdf", storageId: await ctx.storage.store(new Blob(["fixture"])) });
    const external = await seedMedia(ctx, { sizeBytes: 200, externalOriginal: { locationKind: "archive_url", sizeBytes: 200,
      contentType: "image/jpeg", sha256: "b".repeat(64), checksumSource: "client_declared", verifiedAt: "2026-01-01T00:00:00Z",
      canonicalUrl: "https://archive.example.test/scan" } });
    await seedMedia(ctx, { vaultOwnerId: outsider, sizeBytes: 999, createdAt: 999 });
    await seedMedia(ctx, { archivedAt: 1, sizeBytes: 999 });
    return [large, recent, external];
  });
  const client = person(t);
  const page = await client.action(api.yourData.listOwnerStorageMedia, { ...ownerArgs, limit: 1 });
  expect(page).toMatchObject({ totalWithOriginals: 2, rows: [{ mediaId: large, originalBytes: 700, convexBytes: 700,
    hasVaultOriginal: true, canTrimOriginal: true, personLinks: [{ displayName: "Linked Fixture" }] }] });
  expect(await client.action(api.yourData.listOwnerStorageMedia, { ...ownerArgs, limit: 1, cursor: page.nextCursor }))
    .toMatchObject({ rows: [{ mediaId: external }] });
  expect(await client.action(api.yourData.listOwnerStorageMedia, { ...ownerArgs, sort: "recent", filter: "with_originals" }))
    .toMatchObject({ rows: [{ mediaId: recent, canTrimOriginal: false }, { mediaId: large }], nextCursor: null });
  expect(await client.action(api.yourData.listOwnerStorageMedia, { ...ownerArgs, filter: "external_only" }))
    .toMatchObject({ rows: [{ mediaId: external, externalOriginalBytes: 200, hasVaultOriginal: false }], nextCursor: null });
});

test("Manage Originals caps the count and only previews small Convex images", async () => {
  const t = setup();
  const { large, small } = await t.run(async ctx => {
    const smallId = await ctx.storage.store(new Blob(["a".repeat(42)], { type: "image/jpeg" }));
    const largeId = await ctx.storage.store(new Blob([new Uint8Array(256 * 1024 + 1)], { type: "image/jpeg" }));
    const large = await seedMedia(ctx, { sizeBytes: 256 * 1024 + 1, storageId: largeId });
    const small = await seedMedia(ctx, { sizeBytes: 42, storageId: smallId });
    for (let index = 0; index < 100; index++) await seedMedia(ctx, { sizeBytes: 1, storageId: smallId });
    return { large, small };
  });
  const page = await person(t).action(api.yourData.listOwnerStorageMedia, { ...ownerArgs, limit: 2, filter: "with_originals" });
  expect(page).toMatchObject({ totalWithOriginals: 100, totalWithOriginalsCapped: true,
    rows: [{ mediaId: large, previewUrl: null }, { mediaId: small, previewUrl: `/api/media/${small}/file?rendition=tiny` }] });
});

test.each(["enforce", "shadow", "off"])("all storage-management actions require this vault's website owner in %s mode", async mode => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", mode);
  const t = setup();
  const mediaId = await t.run(ctx => seedMedia(ctx));
  const target = { ...ownerArgs, mediaId };
  const callers = [t, t.withIdentity({ subject: outsider, issuer }), t.withIdentity({ subject: owner, issuer, client_id: "ai" })];
  for (const client of callers) {
    await expect(client.action(api.yourData.listOwnerStorageMedia, ownerArgs)).rejects.toThrow(/owner_mismatch|website person session required/);
    await expect(client.action(api.yourData.trimMediaOriginal, target)).rejects.toThrow(/owner_mismatch|website person session required/);
    await expect(client.action(api.yourData.deleteOwnerMedia, target)).rejects.toThrow(/owner_mismatch|website person session required/);
    await expect(client.action(api.storageCleanup.previewCleanup, ownerArgs)).rejects.toThrow(/owner_mismatch|website person session required/);
    await expect(client.action(api.storageCleanup.runCleanupStep, ownerArgs)).rejects.toThrow(/owner_mismatch|website person session required/);
  }
  await expect(person(t).action(api.yourData.deleteOwnerMedia, { vaultOwnerId: owner, mediaId:
    await t.run(ctx => seedMedia(ctx, { vaultOwnerId: outsider })) })).rejects.toThrow(/reference_owner_mismatch/);
});

test("trimming preserves owner and approved AI image delivery, including when an original is shared", async () => {
  const t = setup();
  const b2 = fakeB2();
  const jpeg = await syntheticImage();
  const webp = new Uint8Array(await sharp(jpeg).webp().toBuffer());
  const original = b2.add("original", jpeg, "image/jpeg");
  const tiny = b2.add("tiny", webp, "image/webp", original.sha256);
  const medium = b2.add("medium", webp, "image/webp", original.sha256);
  const { first, second, ancestor } = await t.run(async ctx => {
    const ancestor = await seedPerson(ctx, "Linked");
    const metadata = { sizeBytes: original.sizeBytes, mediaState: "ready" as const, b2Original: original, b2Renditions: { tiny, medium } };
    const first = await seedMedia(ctx, { ...metadata, personIds: [ancestor], reviewStatus: "reviewed", aiUseAllowed: true,
      privacyLevel: "family_review", rightsStatus: "owned", recordedVia: { actorKind: "person" } });
    const second = await seedMedia(ctx, { ...metadata, sharedBlobOfMediaId: first });
    return { first, second, ancestor };
  });
  const grantId = await seedGrant(t, { vaultOwnerId: owner, issuer, clientId: principal.clientId, scopes: ["family_history:evidence:read"] });
  await prepare(t);
  const client = person(t);
  const list = await client.action(api.yourData.listOwnerStorageMedia, ownerArgs);
  expect(list.rows[0]).toMatchObject({ isSharedBlob: true, sharedPeerCount: 1, canTrimOriginal: true });
  expect(await client.action(api.yourData.trimMediaOriginal, { ...ownerArgs, mediaId: first }))
    .toMatchObject({ freedBytes: 0, sharedStillRetained: true });
  expect(b2.deleteVersion).not.toHaveBeenCalled();
  const row = await t.run(ctx => ctx.db.get(first));
  expect(row?.trimmedOriginal).toMatchObject({ sha256: original.sha256, sizeBytes: original.sizeBytes });
  expect(row?.b2Original).toBeUndefined();
  expect(await client.action(api.vaultReads.getOwnedMediaFile, { ...ownerArgs, mediaId: first }))
    .toMatchObject({ mimeType: "image/webp", url: expect.stringMatching(/^https:\/\/backend\.example\.test\/website-evidence-file\/[A-Za-z0-9_-]+$/) });
  const evidence = await t.query(internal.mcpEvidence.getEvidenceBatch, {
    principal, grantId, items: [{ id: String(first), kind: "media" }],
  });
  expect(JSON.stringify(evidence)).toContain("medium");
  expect(await client.action(api.yourData.getPersonStorageStats, ownerArgs)).toMatchObject({
    rows: [{ personId: ancestor, originalBytes: 0, viewingCopyBytes: tiny.sizeBytes + medium.sizeBytes }],
  });
  expect(await client.action(api.yourData.trimMediaOriginal, { ...ownerArgs, mediaId: second }))
    .toMatchObject({ freedBytes: original.sizeBytes, sharedStillRetained: false });
  expect(b2.deleteVersion.mock.calls).toEqual([[original.objectKey, original.versionId]]);
  expect(await storedBytes(t)).toBe(tiny.sizeBytes + medium.sizeBytes);
  await expect(client.action(api.yourData.trimMediaOriginal, { ...ownerArgs, mediaId: first })).rejects.toThrow(/already been removed/);
});

test("deleting a row preserves replacement history and processes provider failure durably", async () => {
  const t = setup();
  const b2 = fakeB2();
  const jpeg = await syntheticImage();
  const original = b2.add("original", jpeg, "image/jpeg");
  const tiny = b2.add("tiny", jpeg, "image/jpeg", original.sha256);
  const medium = b2.add("medium", jpeg, "image/jpeg", original.sha256);
  const first = await t.run(async ctx => {
    const ancestor = await seedPerson(ctx, "Linked");
    const first = await seedMedia(ctx, { personIds: [ancestor], mediaState: "ready", b2Original: original, b2Renditions: { tiny, medium } });
    await seedMedia(ctx, { vaultOwnerId: outsider, archivedAt: 2, replacedB2Files: [{ original, replacedAt: 1 }] });
    return first;
  });
  await prepare(t);
  b2.deleteVersion.mockRejectedValueOnce(new Error("Temporary outage"));
  expect(await person(t).action(api.yourData.deleteOwnerMedia, { ...ownerArgs, mediaId: first }))
    .toMatchObject({ freedBytes: jpeg.length, sharedStillRetained: true, deletionPending: true });
  expect(b2.objects.has("original")).toBe(true);
  expect(await person(t).action(api.vaultReads.getOwnedMediaFile, { ...ownerArgs, mediaId: first })).toBeNull();
  expect(await person(t).action(api.yourData.getPersonStorageStats, ownerArgs)).toMatchObject({ rows: [] });
  const job = await t.run(ctx => ctx.db.query("mediaObjectDeletions").unique());
  expect(job).not.toBeNull();
  expect(await storedBytes(t)).toBe(jpeg.length * 2);
  await t.action(internal.storageCleanup.retryObjectDeletion, { deletionId: job!._id });
  await t.action(internal.storageCleanup.retryObjectDeletion, { deletionId: job!._id });
  expect(await storedBytes(t)).toBe(jpeg.length);
  expect(b2.objects.has("original")).toBe(true);
});

test("cleanup drops shared large copies, converts pairs to WebP and relinks byte-identical originals", async () => {
  const t = setup();
  const b2 = fakeB2();
  const jpeg = await syntheticImage();
  const a = b2.add("original-a", jpeg, "image/jpeg");
  const b = b2.add("original-b", jpeg, "image/jpeg");
  const tiny = b2.add("tiny-legacy", jpeg, "image/jpeg", a.sha256);
  const medium = b2.add("medium-legacy", jpeg, "image/jpeg", a.sha256);
  const large = b2.add("large-legacy", jpeg, "image/jpeg", a.sha256);
  const [first, second, third] = await t.run(async ctx => {
    const copies = { tiny, medium, large };
    const first = await seedMedia(ctx, { mediaState: "ready", b2Original: a, b2Renditions: copies });
    const second = await seedMedia(ctx, { mediaState: "ready", b2Original: b, b2Renditions: copies, title: "Other title",
      reviewStatus: "unreviewed", privacyLevel: "private", aiUseAllowed: false, personIds: [await seedPerson(ctx, "Second")] });
    const third = await seedMedia(ctx, { mediaState: "ready", b2Original: a, b2Renditions: copies, sharedBlobOfMediaId: first });
    return [first, second, third];
  });
  await prepare(t);
  const client = person(t);
  expect(await client.action(api.storageCleanup.previewCleanup, ownerArgs)).toMatchObject({
    unusedLargeCopies: { count: 1, bytes: jpeg.length },
    legacyJpegCopies: { count: 2, currentBytes: jpeg.length * 2 },
    duplicateBlobs: { uniqueGroups: 1, duplicateRowCount: 1, reclaimableBytes: jpeg.length },
    originalsDeleted: 0,
  });
  let cursor: string | null = null;
  const before = await storedBytes(t);
  let reclaimed = 0;
  for (let step = 0; step < 10; step++) {
    const page = await client.action(api.storageCleanup.runCleanupStep, { ...ownerArgs, cursor });
    expect(page.processed).toBeLessThanOrEqual(8);
    expect(page.skipped).toBe(0);
    reclaimed += page.reclaimed.totalBytes;
    cursor = page.nextCursor;
    if (!page.hasMore) break;
  }
  expect(cursor).toBeNull();
  expect(reclaimed).toBe(before! - (await storedBytes(t))!);
  expect(b2.put).toHaveBeenCalledTimes(2);
  expect(b2.objects.has(a.objectKey)).toBe(true);
  expect(b2.objects.has(b.objectKey)).toBe(false);
  expect([...b2.objects.values()].filter(value => value.contentType === "image/webp")).toHaveLength(2);
  const rows = await t.run(ctx => Promise.all([first, second, third].map(id => ctx.db.get(id))));
  expect(rows[1]).toMatchObject({ b2Original: { objectKey: a.objectKey, sha256: a.sha256 }, sharedBlobOfMediaId: first, title: "Other title",
    reviewStatus: "unreviewed", privacyLevel: "private", aiUseAllowed: false });
  for (const row of rows) {
    expect(row?.b2Renditions).toMatchObject({ tiny: { contentType: "image/webp", metadataClean: true }, medium: { contentType: "image/webp" } });
    expect(row?.b2Renditions?.large).toBeUndefined();
  }
  expect(await t.run(ctx => ctx.db.query("mediaDeduplicationReceipts").unique())).toMatchObject({ kind: "cleanup", savedBytes: jpeg.length });
});

test("cleanup keeps B2 originals and copies when storage configuration is absent", async () => {
  const t = setup();
  const b2 = fakeB2();
  const jpeg = await syntheticImage();
  const original = b2.add("original", jpeg, "image/jpeg");
  const copy = b2.add("copy", jpeg, "image/jpeg", original.sha256);
  await t.run(ctx => seedMedia(ctx, { mediaState: "ready", b2Original: original, b2Renditions: { tiny: copy, medium: copy, large: copy } }));
  await prepare(t);
  vi.stubEnv("B2_PRIVATE_BUCKET", undefined);
  expect(await person(t).action(api.storageCleanup.runCleanupStep, { ...ownerArgs, tasks: { dropLarge: false, dedupeDuplicates: false } }))
    .toMatchObject({ b2Unavailable: true, reclaimed: { totalBytes: 0 }, hasMore: false });
  expect(b2.deleteVersion).not.toHaveBeenCalled();
  expect(b2.objects.has("original")).toBe(true);
});

test("cleanup indexes and reuses legacy Convex files, then delete frees only the final shared blob", async () => {
  const t = setup();
  const { first, second, fileA, fileB } = await t.run(async ctx => {
    const fileA = await ctx.storage.store(new Blob(["same"], { type: "application/pdf" }));
    const fileB = await ctx.storage.store(new Blob(["same"], { type: "application/pdf" }));
    const document = { type: "document" as const, mimeType: "application/pdf", sizeBytes: 4 };
    const first = await seedMedia(ctx, { ...document, storageId: fileA, personIds: [await seedPerson(ctx, "A")] });
    const second = await seedMedia(ctx, { ...document, storageId: fileB, personIds: [await seedPerson(ctx, "B")] });
    return { first, second, fileA, fileB };
  });
  await prepare(t);
  const client = person(t);
  await expect(client.action(api.yourData.trimMediaOriginal, { ...ownerArgs, mediaId: first })).rejects.toThrow(/image/);
  const tasks = { dropLarge: false, convertWebp: false, dedupeDuplicates: true };
  const page = await client.action(api.storageCleanup.runCleanupStep, { ...ownerArgs, tasks });
  const end = await client.action(api.storageCleanup.runCleanupStep, { ...ownerArgs, tasks, cursor: page.nextCursor });
  expect(end).toMatchObject({ hasMore: false, reclaimed: { duplicateBytes: 4 }, counts: { duplicatesLinked: 1 } });
  expect(await t.run(ctx => ctx.db.system.get(fileB))).toBeNull();
  expect(await client.action(api.yourData.getPersonStorageStats, ownerArgs)).toMatchObject({
    rows: [{ allocatedBytes: 2 }, { allocatedBytes: 2 }], summary: { convexBytes: 4 },
  });
  expect(await client.action(api.yourData.deleteOwnerMedia, { ...ownerArgs, mediaId: first }))
    .toMatchObject({ freedBytes: 0, sharedStillRetained: true });
  expect(await client.action(api.yourData.deleteOwnerMedia, { ...ownerArgs, mediaId: second }))
    .toMatchObject({ freedBytes: 4, sharedStillRetained: false });
  expect(await t.run(ctx => ctx.db.system.get(fileA))).toBeNull();
  expect(await storedBytes(t)).toBe(0);
});

test("Convex image trimming generates WebP before dropping the original", async () => {
  const t = setup();
  const b2 = fakeB2(), jpeg = await syntheticImage();
  const id = await t.run(ctx => ctx.storage.store(new Blob([Uint8Array.from(jpeg).buffer], { type: "image/jpeg" })));
  const mediaId: Id<"media"> = await t.run(ctx => seedMedia(ctx, { storageId: id }));
  await prepare(t);
  expect(await person(t).action(api.yourData.trimMediaOriginal, { ...ownerArgs, mediaId }))
    .toMatchObject({ freedBytes: jpeg.length });
  expect(b2.put).toHaveBeenCalledTimes(2);
  expect(await t.run(ctx => ctx.db.system.get(id))).toBeNull();
  expect(await person(t).action(api.vaultReads.getOwnedMediaFile, { ...ownerArgs, mediaId })).toMatchObject({ mimeType: "image/webp" });
});

test("large alias groups reuse one WebP pair across bounded cleanup pages", async () => {
  const t = setup();
  const b2 = fakeB2(), jpeg = await syntheticImage();
  const original = b2.add("shared-original", jpeg, "image/jpeg");
  const tiny = b2.add("shared-tiny", jpeg, "image/jpeg", original.sha256);
  const medium = b2.add("shared-medium", jpeg, "image/jpeg", original.sha256);
  await t.run(async ctx => {
    for (let index = 0; index < 15; index++) {
      await seedMedia(ctx, { title: `Shared scan ${index}`, b2Original: original,
        b2Renditions: { tiny, medium }, mediaState: "ready" });
    }
  });
  await prepare(t);
  const tasks = { dropLarge: false, convertWebp: true, dedupeDuplicates: false };
  const client = person(t);
  const first = await client.action(api.storageCleanup.runCleanupStep, { ...ownerArgs, tasks });
  expect(first).toMatchObject({ counts: { webpConverted: 11 }, hasMore: true });
  expect(b2.objects.has(medium.objectKey)).toBe(true);
  const second = await client.action(api.storageCleanup.runCleanupStep, { ...ownerArgs, tasks, cursor: first.nextCursor });
  expect(second).toMatchObject({ counts: { webpConverted: 4 }, hasMore: false });
  expect(b2.put).toHaveBeenCalledTimes(2);
  expect(b2.objects.has(medium.objectKey)).toBe(false);
  expect(b2.objects.has(original.objectKey)).toBe(true);
});

test("destructive B2 operations wait for the pre-existing reference backfill", async () => {
  const t = setup(), b2 = fakeB2(), jpeg = await syntheticImage();
  const original = b2.add("original", jpeg, "image/jpeg");
  const tiny = b2.add("tiny", jpeg, "image/jpeg", original.sha256);
  const medium = b2.add("medium", jpeg, "image/jpeg", original.sha256);
  const mediaId = await t.run(ctx => seedMedia(ctx, { b2Original: original, b2Renditions: { tiny, medium }, mediaState: "ready" }));
  await expect(person(t).action(api.yourData.trimMediaOriginal, { ...ownerArgs, mediaId })).rejects.toThrow(/references are still being prepared/);
  expect(b2.deleteVersion).not.toHaveBeenCalled();
});
