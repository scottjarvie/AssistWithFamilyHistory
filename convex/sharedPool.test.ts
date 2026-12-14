// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import sharp from "sharp";
import { NextRequest } from "next/server";
import { GET as readWebsiteFile } from "../app/api/media/[mediaId]/file/route";
import { CONVEX_THUMBNAIL_MAX_BYTES } from "../lib/media/cardPreview";
import { EvidenceB2Store, sha256Hex } from "../lib/media/evidenceB2";
import { privateEvidenceObjectKey, sharedPoolEvidenceObjectKey } from "../lib/media/evidenceStandard";
import { seedGrant } from "../lib/mcp/testSupport";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { withSearchWrites } from "./searchWrites";

const modules = import.meta.glob("./**/*.ts");
const issuer = "https://identity.example.test";
const bucket = "synthetic-pool-private";
const website = vi.hoisted(() => ({ action: vi.fn(), owner: "user_pool_fixture_A" }));
vi.mock("@/lib/convex/server", () => ({
  getAuthedConvexClient: async () => website, isConvexConfigured: () => true,
  getConvexRuntimeIssue: (error: unknown) => ({ title: String(error), statusCode: 500 }),
}));
vi.mock("@/lib/vault/server", () => ({ getVaultAccessContext: async () => ({ vaultOwnerId: website.owner }) }));

const setup = () => convexTest({ schema, modules, transactionLimits: true });
type Test = ReturnType<typeof setup>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "development");
  vi.stubEnv("CONVEX_SITE_URL", "https://backend.example.test");
  for (const role of ["PRIVATE", "PUBLIC"]) {
    for (const [key, value] of Object.entries({
      ENDPOINT: "https://b2.example.test", REGION: "synthetic", BUCKET: role === "PRIVATE" ? bucket : "synthetic-pool-public",
      KEY_ID: `fixture-key-${role}`, APPLICATION_KEY: `fixture-secret-${role}`,
    })) vi.stubEnv(`B2_${role}_${key}`, value);
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  website.action.mockReset();
});

function fakeProvider() {
  const versions = new Map<string, { key: string; version: string; bytes: Uint8Array; contentType: string; at: number }>();
  let sequence = 0;
  const get = (key: string, version?: string) => {
    const object = version ? versions.get(version) : [...versions.values()].reverse().find(object => object.key === key);
    if (!object || object.key !== key) throw new Error("Missing synthetic object version.");
    return object;
  };
  const write = (key: string, bytes: Uint8Array, contentType: string) => {
    const version = `provider-version-${++sequence}`;
    versions.set(version, { key, version, bytes, contentType, at: Date.now() });
    return version;
  };
  vi.spyOn(EvidenceB2Store.prototype, "head").mockImplementation(async (key, version) => {
    const object = get(key, version);
    return { versionId: object.version, sizeBytes: object.bytes.length, contentType: object.contentType };
  });
  const read = vi.spyOn(EvidenceB2Store.prototype, "read").mockImplementation(async (key, version) => get(key, version).bytes);
  const digest = vi.spyOn(EvidenceB2Store.prototype, "digest").mockImplementation(async (key, version, onChunk) => {
    const { bytes } = get(key, version);
    onChunk?.(bytes);
    return { sha256: sha256Hex(bytes), sizeBytes: bytes.length, head: bytes.subarray(0, 4096) };
  });
  const put = vi.spyOn(EvidenceB2Store.prototype, "put").mockImplementation(async ({ objectKey, bytes, contentType }) => ({
    versionId: write(objectKey, bytes, contentType), sha256: sha256Hex(bytes),
  }));
  const remove = vi.spyOn(EvidenceB2Store.prototype, "deleteVersion").mockImplementation(async (key, version) => {
    if (versions.get(version)?.key === key) versions.delete(version);
  });
  vi.spyOn(EvidenceB2Store.prototype, "deleteAllVersions").mockImplementation(async key => {
    for (const object of versions.values()) if (object.key === key) await remove(key, object.version);
  });
  vi.spyOn(EvidenceB2Store.prototype, "deleteVersionsExcept").mockImplementation(async (key, keep) => {
    for (const object of versions.values()) if (object.key === key && object.version !== keep) await remove(key, object.version);
  });
  vi.spyOn(EvidenceB2Store.prototype, "versionPage").mockImplementation(async prefix => ({
    versions: [...versions.values()].filter(object => object.key.startsWith(prefix)).map(object => ({
      objectKey: object.key, versionId: object.version, writtenAt: object.at, sizeBytes: object.bytes.length,
    })),
    next: null,
  }));
  vi.spyOn(EvidenceB2Store.prototype, "createMultipart").mockImplementation(async ({ objectKey }) => `${objectKey}-parts`);
  vi.spyOn(EvidenceB2Store.prototype, "completeMultipart").mockResolvedValue(undefined);
  vi.spyOn(EvidenceB2Store.prototype, "signUploadPart").mockResolvedValue("https://b2.example.test/put-part-fixture");
  const copy = vi.spyOn(EvidenceB2Store.prototype, "copyVerifiedVersion").mockImplementation(async (source, version, target, contentType) => ({
    versionId: write(target, get(source, version).bytes, contentType), sourceVersionConfirmed: true,
  }));
  vi.spyOn(EvidenceB2Store.prototype, "signPut").mockResolvedValue("https://b2.example.test/put-fixture");
  vi.spyOn(EvidenceB2Store.prototype, "signGet").mockImplementation(async (key, version) => {
    get(key, version);
    return `https://b2.example.test/${key}?versionId=${version}`;
  });
  return { versions, read, digest, put, remove, write, copy };
}

async function vault(t: Test, label: string) {
  const owner = `user_pool_fixture_${label}`;
  const principal = { issuer, subject: owner, clientId: `pool-fixture-${label}`, scopes: [] };
  const grantId = await seedGrant(t, { vaultOwnerId: owner, clientId: principal.clientId,
    scopes: ["family_history:evidence:write", "family_history:evidence:read"] });
  const { personId, sourceId } = await t.run(async ctx => {
    const base = { vaultOwnerId: owner, updatedAt: 1, createdAt: 1 };
    const personId = await ctx.db.insert("persons", { ...base, name: { given: label, surname: "Fixture" },
      sex: "unknown", living: false, researchStatus: "basic" });
    const sourceId = await ctx.db.insert("sources", { ...base, title: `${label} private source`, type: "vital_record" });
    return { personId, sourceId };
  });
  return { owner, principal, grantId, personId, sourceId, label, client: t.withIdentity({ subject: owner, issuer }) };
}
type Vault = Awaited<ReturnType<typeof vault>>;

async function start(t: Test, user: Vault, bytes: Uint8Array, contentType: string, mode: "vault_original" | "external_original" = "vault_original", suffix = "") {
  const operationId = `upload-synthetic-${user.label}${suffix}`;
  const args = { principal: user.principal, grantId: user.grantId, operationId, requestHash: operationId };
  const result = await t.action(internal.mediaEvidenceStorage.beginMcpEvidenceUpload, {
    ...args, input: {
      personId: user.personId, sourceId: user.sourceId, title: `${user.label} private title`,
      description: `${user.label} private description`, fileName: "fixture", contentType, sizeBytes: bytes.length,
      sha256: sha256Hex(bytes), storageMode: mode, externalLocalHint: `private/${user.label}/fixture`,
      fileModifiedTime: user.label === "A" ? "2024-01-01T00:00:00.000Z" : "2025-01-01T00:00:00.000Z",
    },
  });
  expect(result).toMatchObject({ status: "pending_upload", storageMode: mode, replayed: false });
  if (!("uploadRef" in result) || !("upload" in result)) throw new Error("Upload was not authorized.");
  const { uploadRef, upload } = result;
  const objectKey = privateEvidenceObjectKey("development", uploadRef, "original");
  return {
    objectKey, uploadRef, result,
    finish: () => t.action(internal.mediaEvidenceStorage.finishMcpEvidenceUpload, { ...args, input: { uploadRef } }),
    transfer: async (provider: ReturnType<typeof fakeProvider>, payload = bytes) => {
      const version = provider.write(objectKey, payload, contentType);
      if ("parts" in upload) {
        for (const part of upload.parts) {
          const relayToken = new URL(part.url).pathname.split("/").at(-2)!;
          await t.mutation(internal.mediaEvidenceControl.relayAuthorization, { uploadRef, relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)), partNumber: part.partNumber });
          await t.mutation(internal.mediaEvidenceControl.recordMcpEvidencePart, {
            uploadRef, partNumber: part.partNumber, sizeBytes: part.sizeBytes, etag: `"fixture-${part.partNumber}"`,
            relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
            sha256: sha256Hex(payload.subarray(part.offset, part.offset + part.sizeBytes)),
          });
        }
      } else {
        const relayToken = new URL(upload.url).pathname.split("/").at(-1)!;
        await t.mutation(internal.mediaEvidenceControl.relayAuthorization, { uploadRef, relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)) });
        await t.mutation(internal.mediaEvidenceControl.settleEvidencePut, {
          uploadRef, relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)), succeeded: true, uncertain: false,
        });
      }
      return version;
    },
  };
}

const pools = (t: Test) => t.run(ctx => ctx.db.query("sharedPoolBlobs").collect());
const readMedia = (t: Test, id: Id<"media">) => t.run(ctx => ctx.db.get(id));
const runAdoption = async (t: Test) => {
  await vi.advanceTimersByTimeAsync(1);
  await t.finishInProgressScheduledFunctions();
};
const usage = (t: Test, owner: string) => t.run(async ctx =>
  (await ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", owner)).unique())?.storedBytes);
const mediaIdOf = (result: Awaited<ReturnType<Awaited<ReturnType<typeof start>>["finish"]>>) => {
  if (!("mediaId" in result)) throw new Error("Expected a committed synthetic upload.");
  return result.mediaId as Id<"media">;
};

async function readOwnerMedia(t: Test, user: Vault, mediaId: Id<"media">) {
  const owner = { vaultOwnerId: user.owner };
  const person = { ...owner, personIdentifier: user.personId };
  const [overview, workspace, list, exported, pack, story, place] = await Promise.all([
    user.client.action(api.vaultReads.getPersonOverview, person),
    user.client.action(api.vaultReads.getPersonWorkspace, person),
    t.query(internal.media.listForPerson, { personId: user.personId }),
    user.client.action(api.yourData.exportPage, { ...owner, table: "media", cursor: null }),
    user.client.action(api.vaultReads.getContextPack, person),
    t.run(async ctx => (await ctx.db.query("stories").withIndex("by_person", q => q.eq("personId", user.personId)).first())!),
    t.run(async ctx => (await ctx.db.query("places").withIndex("by_owner", q => q.eq("vaultOwnerId", user.owner)).first())!),
  ]);
  const [review, location] = await Promise.all([
    user.client.action(api.vaultReads.getStoryReview, { ...owner, storyId: story._id }),
    t.query(internal.vault.getPlaceWorkspace, { ...owner, placeId: place._id }),
  ]);
  const rows = [overview?.media, workspace?.media, list, exported.rows, pack?.structured.memories, review?.media, location?.media];
  for (const page of rows) {
    expect(page).toEqual([expect.objectContaining({ _id: mediaId })]);
    expect(JSON.stringify(page)).not.toMatch(/"(sharedPoolBlobId|objectKey|versionId|bucketName|bucketClass|verifiedAt|replacedB2Files|previousB2Objects)"|shared-pool/);
  }
  return { overview, workspace, rows };
}

async function prepareOwnerReads(t: Test, user: Vault, mediaId: Id<"media">) {
  await t.run(async ctx => {
    const owner = { vaultOwnerId: user.owner, createdAt: 1, updatedAt: 1 };
    await ctx.db.insert("places", { ...owner, name: "private title", fullName: "Invented Parish", type: "parish" });
    await ctx.db.insert("stories", { ...owner, personId: user.personId, type: "biography", title: "Invented story",
      content: "Invented narrative", citationIds: [], status: "draft", generatedBy: "human" });
    await ctx.db.patch(mediaId, { reviewStatus: "reviewed", privacyLevel: "family_review", aiUseAllowed: true, rightsStatus: "owned" });
  });
}

test("owner media payloads stay byte-identical across peer adoption and match an independent upload", async () => {
  const { t, provider, a, b, bytes, contentType } = await fixture("image");
  const first = await start(t, a, bytes, contentType);
  await first.transfer(provider);
  const aId = mediaIdOf(await first.finish());
  await prepareOwnerReads(t, a, aId);
  const before = await readOwnerMedia(t, a, aId);
  const original = (await readMedia(t, aId))!.b2Original!;

  await vi.advanceTimersByTimeAsync(1_000);
  const bUploadTime = Date.now();
  const second = await start(t, b, bytes, contentType);
  await second.transfer(provider);
  const bId = mediaIdOf(await second.finish());
  await runAdoption(t);
  expect((await readMedia(t, aId))?.b2Original).toMatchObject({
    objectKey: sharedPoolEvidenceObjectKey("development", sha256Hex(bytes), "original"),
    verifiedAt: original.verifiedAt,
  });
  expect((await readMedia(t, bId))?.b2Original?.verifiedAt).not.toBe(original.verifiedAt);
  expect(JSON.stringify(await readOwnerMedia(t, a, aId))).toBe(JSON.stringify(before));
  await prepareOwnerReads(t, b, bId);
  const pooled = await readOwnerMedia(t, b, bId);

  vi.setSystemTime(bUploadTime);
  const independent = await fixture("image");
  const single = await start(independent.t, independent.b, bytes, contentType);
  await single.transfer(independent.provider);
  const singleId = mediaIdOf(await single.finish());
  await prepareOwnerReads(independent.t, independent.b, singleId);
  const unpooled = await readOwnerMedia(independent.t, independent.b, singleId);
  const withoutUploadIdentity = (rows: typeof pooled.rows) => JSON.stringify(rows, (key, value) =>
    ["_id", "_creationTime", "uploadSessionRef"].includes(key) ? undefined : value);
  expect(withoutUploadIdentity(pooled.rows)).toBe(withoutUploadIdentity(unpooled.rows));
});

test("finish reports identical quota refusal and storage whether a peer holds the scan or not", async () => {
  async function refuse(peerHoldsFile: boolean) {
    const { t, provider, a, c, bytes, contentType } = await fixture("image");
    await t.run(async ctx => {
      await ctx.db.insert("usageLimitSettings", {
        key: "site", enforcement: "on", backfillCompletedAt: 1, updatedAt: 1, updatedBy: "synthetic",
      });
      await ctx.db.insert("usageLimitOverrides", {
        ownerId: c.owner, storedBytesPerUser: bytes.length + 10, reason: "Synthetic fixture",
        updatedAt: 1, updatedBy: "synthetic",
      });
    });
    if (peerHoldsFile) {
      const peer = await start(t, a, bytes, contentType);
      await peer.transfer(provider);
      mediaIdOf(await peer.finish());
    }
    const refused = await start(t, c, bytes, contentType);
    await refused.transfer(provider);
    const result = await refused.finish();
    if (!("uploadRefusal" in result)) throw new Error("Expected a quota refusal.");
    expect(result.uploadRefusal.code).toBe("USAGE_LIMIT_REACHED");
    expect(result.storage).toMatchObject({ usedBytes: bytes.length, remainingBytes: 10 });
    const deletions = await t.run(ctx => ctx.db.query("mediaObjectDeletions").withIndex("by_owner", q => q.eq("vaultOwnerId", c.owner)).collect());
    expect(deletions).toHaveLength(peerHoldsFile ? 3 : 2);
    expect(deletions.every(job => job.unbilled)).toBe(true);
    await runDeletions(t);
    await t.action(internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: refused.uploadRef });
    expect([...provider.versions.values()].map(object => object.key)).toHaveLength(peerHoldsFile ? 3 : 0);
    expect(await usage(t, c.owner)).toBe(0);
    return { uploadRefusal: result.uploadRefusal, storage: result.storage };
  }

  const unpooled = await refuse(false);
  expect(await refuse(true)).toEqual(unpooled);
});

test("the internal query and website route serve bounded thumbnails and keep full-file reads", async () => {
  const { t, provider, a, bytes, contentType } = await fixture("image");
  const upload = await start(t, a, bytes, contentType);
  await upload.transfer(provider);
  const rendered = mediaIdOf(await upload.finish());
  const { b2Original, b2Renditions } = (await readMedia(t, rendered))!;
  const convexImages = [CONVEX_THUMBNAIL_MAX_BYTES, CONVEX_THUMBNAIL_MAX_BYTES + 1]
    .map(size => new Blob([new Uint8Array(size)], { type: contentType }));
  const [small, large, originalOnly] = await t.run(async ctx => {
    const base = {
      vaultOwnerId: a.owner, title: "Synthetic image", type: "photo" as const, personIds: [a.personId],
      mimeType: contentType, mediaState: "ready" as const, createdAt: 1, updatedAt: 1,
    };
    const [small, large] = await Promise.all(convexImages.map(file => ctx.storage.store(file)));
    return Promise.all([
      ctx.db.insert("media", { ...base, storageId: small }),
      // The stored object's length must override stale row metadata.
      ctx.db.insert("media", { ...base, storageId: large, sizeBytes: bytes.length }),
      ctx.db.insert("media", { ...base, b2Original }),
    ]);
  });
  const resolve = (mediaId: Id<"media">, rendition?: "tiny") =>
    t.query(internal.vault.getOwnedMediaFile, { vaultOwnerId: a.owner, mediaId, rendition });
  expect(await resolve(large, "tiny")).toBeNull();
  expect(await resolve(originalOnly, "tiny")).toBeNull();
  expect(await resolve(small, "tiny")).toMatchObject({ sizeBytes: CONVEX_THUMBNAIL_MAX_BYTES });
  expect(await resolve(rendered, "tiny")).toMatchObject({ b2: b2Renditions!.tiny });
  expect(await resolve(originalOnly)).toMatchObject({ b2: b2Original });

  website.action.mockImplementation((ref, args) => a.client.action(ref, args));
  const convexFiles = await Promise.all([resolve(small), resolve(large)]);
  const convexBlobs = new Map(convexFiles.map((file, index) => [file?.url, convexImages[index]]));
  const fetch = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname.startsWith("/website-evidence-file/")) {
      const upstream = await t.action(internal.mediaEvidenceStorage.resolveWebsiteEvidenceFile, { token: url.pathname.split("/").at(-1)! });
      const versionId = new URL(upstream!.url).searchParams.get("versionId")!;
      return new Response(new Uint8Array(provider.versions.get(versionId)!.bytes));
    }
    const blob = convexBlobs.get(input);
    if (!blob) throw new Error("Unexpected Convex storage URL.");
    return new Response(blob);
  });
  vi.stubGlobal("fetch", fetch);
  const read = (id: Id<"media">, rendition?: string) => readWebsiteFile(
    new NextRequest(`https://site.example.test/api/media/${id}/file${rendition ? `?rendition=${rendition}` : ""}`),
    { params: Promise.resolve({ mediaId: id }) },
  );
  for (const id of [large, originalOnly]) expect((await read(id, "tiny")).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
  const smallThumb = await read(small, "tiny");
  expect(smallThumb.status).toBe(200);
  expect((await smallThumb.arrayBuffer()).byteLength).toBe(CONVEX_THUMBNAIL_MAX_BYTES);
  const b2Thumb = await read(rendered, "tiny");
  expect(b2Thumb.status).toBe(200);
  expect(new Uint8Array(await b2Thumb.arrayBuffer())).toEqual(provider.versions.get(b2Renditions!.tiny.versionId)!.bytes);
  const fullConvex = await read(large);
  expect(fullConvex.status).toBe(200);
  expect((await fullConvex.arrayBuffer()).byteLength).toBe(CONVEX_THUMBNAIL_MAX_BYTES + 1);
  for (const rendition of [undefined, "medium", "original"]) {
    const fullB2 = await read(originalOnly, rendition);
    expect(fullB2.status).toBe(200);
    expect(new Uint8Array(await fullB2.arrayBuffer())).toEqual(bytes);
  }
});

async function runDeletions(t: Test) {
  const jobs = await t.run(ctx => ctx.db.query("mediaObjectDeletions").collect());
  for (const job of jobs) await t.action(internal.storageCleanup.retryObjectDeletion, { deletionId: job._id });
}

async function fixture(variant: "image" | "pdf") {
  const t = setup();
  const provider = fakeProvider();
  const a = await vault(t, "A"), b = await vault(t, "B"), c = await vault(t, "C");
  await t.run(ctx => ctx.db.insert("searchBuildState", { table: "personStorageRows", complete: true, cursor: null }));
  const bytes = variant === "image"
    ? new Uint8Array(await sharp({ create: { width: 280, height: 130, channels: 3, background: "#c3bbaa" } }).png().toBuffer())
    : new TextEncoder().encode("%PDF-1.7\n% synthetic fixture\n%%EOF");
  return { t, provider, a, b, c, bytes, contentType: variant === "image" ? "image/png" : "application/pdf" };
}

test.each(["image", "pdf"] as const)("verified %s pooling stays silent and protects shared versions across vaults", async variant => {
  const { t, provider, a, b, c, bytes, contentType } = await fixture(variant);
  const first = await start(t, a, bytes, contentType);
  const firstVersion = await first.transfer(provider);
  const firstResponse = await first.finish();
  const aId = mediaIdOf(firstResponse);
  expect(await pools(t)).toEqual([]);
  expect((await readMedia(t, aId))?.b2Original?.objectKey).toBe(first.objectKey);

  const initialAFile = await a.client.action(api.vaultReads.getOwnedMediaFile, { vaultOwnerId: a.owner, mediaId: aId });
  const removedToken = initialAFile!.url.split("/").at(-1)!;

  const second = await start(t, b, bytes, contentType);
  expect(Object.keys(second.result).sort()).toEqual(Object.keys(first.result).sort());
  await expect(second.finish()).rejects.toThrow("UPLOAD_INCOMPLETE");
  expect(await pools(t)).toEqual([]);
  const secondVersion = await second.transfer(provider);
  provider.read.mockClear();
  provider.digest.mockClear();
  const secondResponse = await second.finish();
  const bId = mediaIdOf(secondResponse);
  const responseShape = (result: typeof firstResponse, user: Vault) => {
    if (!("mediaId" in result) || !result.readBack.verified) throw new Error("Missing verified receipt.");
    expect(result.readBack).toMatchObject({ mediaId: result.mediaId, personIds: [user.personId], sourceId: user.sourceId });
    return {
      ...result, mediaId: "fixture", uploadRef: "fixture",
      readBack: { ...result.readBack, mediaId: "fixture", personIds: ["fixture"], sourceId: "fixture" },
    };
  };
  expect(responseShape(secondResponse, b)).toEqual(responseShape(firstResponse, a));
  expect(JSON.stringify(secondResponse)).not.toMatch(/pooled|shared-pool|savedBytes|A private/);
  expect([...provider.read.mock.calls, ...provider.digest.mock.calls].map(([key]) => key))
    .toEqual(expect.arrayContaining([second.objectKey]));
  expect([...provider.read.mock.calls, ...provider.digest.mock.calls].every(([key]) => key === second.objectKey)).toBe(true);
  expect(provider.versions.has(secondVersion)).toBe(false);

  const [pool] = await pools(t);
  const key = sharedPoolEvidenceObjectKey("development", sha256Hex(bytes), "original");
  expect(pool.b2Original?.objectKey).toBe(key);
  expect((await readMedia(t, bId))).toMatchObject({
    sharedPoolBlobId: pool._id, vaultOwnerId: b.owner, title: "B private title", description: "B private description",
    sourceId: b.sourceId, personIds: [b.personId], privacyLevel: "private", reviewStatus: "unreviewed", aiUseAllowed: false,
    metadataProposal: { temporal: { fileModifiedTime: "2025-01-01T00:00:00.000Z" } },
  });

  const third = await start(t, c, bytes, contentType);
  const thirdVersion = await third.transfer(provider);
  provider.put.mockClear();
  const cId = mediaIdOf(await third.finish());
  expect(provider.put).not.toHaveBeenCalled();
  expect(provider.versions.has(thirdVersion)).toBe(false);
  await runAdoption(t);
  expect((await readMedia(t, aId))?.b2Original?.objectKey).toBe(key);
  expect((await pools(t))[0]).toMatchObject({ refCount: 3, ownerCount: 3 });
  const old = await t.run(ctx => ctx.db.query("mediaObjectDeletions").collect());
  expect(old.some(job => job.object.versionId === firstVersion && job.unbilled)).toBe(true);
  await runDeletions(t);
  expect(provider.versions.has(firstVersion)).toBe(false);
  const logicalBytes = pool.sizeBytes + (pool.b2Renditions?.tiny.sizeBytes ?? 0) + (pool.b2Renditions?.medium.sizeBytes ?? 0);
  expect(await Promise.all([a, b, c].map(user => usage(t, user.owner)))).toEqual([logicalBytes, logicalBytes, logicalBytes]);
  for (let step = 0; step < 7; step++) {
    if ((await t.mutation(internal.usageLimits.recomputeStep, { ownerId: b.owner })).done) break;
  }
  expect(await usage(t, b.owner)).toBe(logicalBytes);

  const auditedKeys: string[] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: { rows: { key?: string }[]; nextCursor: string | null } =
      await t.query(internal.storageCheck.manifestPage, { cursor, limit: 1 });
    auditedKeys.push(...page.rows.flatMap(row => row.key ? [row.key] : []));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  expect(auditedKeys.sort()).toEqual([...provider.versions.values()].map(object => object.key).sort());
  const protectedOriginal = () => t.query(internal.mediaEvidenceControl.hasProtectedObjectVersion, {
    bucketName: bucket, objectKey: key, versionId: pool.b2Original!.versionId,
  });
  const ownerDelete = (user: Vault, mediaId: Id<"media">) => user.client.action(api.yourData.deleteOwnerMedia, { vaultOwnerId: user.owner, mediaId });
  await expect(t.action(internal.mediaEvidenceStorage.resolveWebsiteEvidenceFile, { token: removedToken }))
    .resolves.toMatchObject({ url: expect.stringContaining("/shared-pool/") });
  expect(await ownerDelete(a, aId)).toMatchObject({ freedBytes: logicalBytes, deletionPending: false, sharedStillRetained: false });
  expect(await usage(t, a.owner)).toBe(0);
  await expect(t.action(internal.mediaEvidenceStorage.resolveWebsiteEvidenceFile, { token: removedToken })).resolves.toBeNull();
  expect(await protectedOriginal()).toBe(true);
  expect(await b.client.action(api.vaultReads.getOwnedMediaFile, { vaultOwnerId: b.owner, mediaId: cId })).toBeNull();
  const ownFile = await b.client.action(api.vaultReads.getOwnedMediaFile, { vaultOwnerId: b.owner, mediaId: bId });
  expect(ownFile?.url).toMatch(/^https:\/\/backend\.example\.test\/website-evidence-file\/[A-Za-z0-9_-]+$/);
  expect(ownFile?.url).not.toContain(pool.sha256);
  await expect(t.action(internal.mediaEvidenceStorage.resolveWebsiteEvidenceFile, {
    token: ownFile!.url.split("/").at(-1)!,
  })).resolves.toMatchObject({ url: expect.stringContaining("/shared-pool/") });

  if (variant === "image") {
    expect(await b.client.action(api.yourData.trimMediaOriginal, { vaultOwnerId: b.owner, mediaId: bId }))
      .toMatchObject({ freedBytes: bytes.length, sharedStillRetained: false, deletionPending: false });
    expect(await usage(t, b.owner)).toBe(logicalBytes - bytes.length);
    expect(await protectedOriginal()).toBe(true);
    expect(await t.query(internal.adminRollups.pooledStoragePage, { cursor: null })).toMatchObject({
      pooledBlobCount: 1, pooledSavedBytes: logicalBytes - bytes.length,
    });
    await runDeletions(t);
    expect(provider.versions.has(pool.b2Original!.versionId)).toBe(true);
  }
  await ownerDelete(c, cId);
  await runDeletions(t);
  expect(await protectedOriginal()).toBe(variant === "pdf");
  expect(provider.versions.has(pool.b2Original!.versionId)).toBe(variant === "pdf");
  await ownerDelete(b, bId);
  await runDeletions(t);
  expect(await pools(t)).toEqual([]);
  expect(provider.versions.size).toBe(0);
  expect(await usage(t, b.owner)).toBe(0);
});

test("external image hints stay private, and retained replacement history pins versions after all active rows leave", async () => {
  const { t, provider, a, b, c, bytes, contentType } = await fixture("image");
  const first = await start(t, a, bytes, contentType, "external_original");
  await first.transfer(provider);
  const aId = mediaIdOf(await first.finish());
  const second = await start(t, b, bytes, contentType, "external_original");
  await second.transfer(provider);
  const bId = mediaIdOf(await second.finish());
  await runAdoption(t);
  expect((await pools(t))[0]).toMatchObject({ refCount: 2, ownerCount: 2, originalOwnerCount: 0 });
  expect((await readMedia(t, bId))?.externalOriginal).toMatchObject({
    localHint: "private/B/fixture", checksumSource: "server_verified",
  });
  const third = await start(t, c, bytes, contentType);
  await third.transfer(provider);
  provider.put.mockClear();
  const cId = mediaIdOf(await third.finish());
  expect(provider.put.mock.calls.map(([object]) => object.objectKey)).toEqual([
    sharedPoolEvidenceObjectKey("development", sha256Hex(bytes), "original"),
  ]);
  const original = (await readMedia(t, cId))!.b2Original!;
  await t.run(async ctx => {
    const db = withSearchWrites(ctx).db;
    const row = (await db.get(cId))!;
    await db.patch(cId, { b2Original: undefined, b2Renditions: undefined, mediaState: undefined,
      replacedB2Files: [{ replacedAt: Date.now(), original: row.b2Original, renditions: row.b2Renditions }] });
  });
  for (const [user, mediaId] of [[a, aId], [b, bId], [c, cId]] as const) {
    await user.client.action(api.yourData.deleteOwnerMedia, { vaultOwnerId: user.owner, mediaId });
  }
  await runDeletions(t);
  expect(provider.versions.has(original.versionId)).toBe(true);
  expect((await pools(t))[0]).toMatchObject({ refCount: 0, ownerCount: 0 });
  expect(await usage(t, c.owner)).toBeGreaterThan(bytes.length);

  await t.run(ctx => withSearchWrites(ctx).db.patch(cId, { replacedB2Files: undefined }));
  await runDeletions(t);
  expect(await pools(t)).toEqual([]);
  expect(provider.versions.size).toBe(0);
});

test("a submitted hash without matching bytes cannot create or reference a shared pool", async () => {
  const { t, provider, a, b, bytes, contentType } = await fixture("pdf");
  const first = await start(t, a, bytes, contentType);
  await first.transfer(provider);
  await first.finish();
  const second = await start(t, b, bytes, contentType);
  const forged = Uint8Array.from(bytes);
  forged[forged.length - 2] ^= 1;
  await second.transfer(provider, forged);
  await expect(second.finish()).rejects.toThrow(/SHA-256/);
  expect(await pools(t)).toEqual([]);
  expect(await usage(t, b.owner)).toBe(0);
  expect(await t.run(ctx => ctx.db.query("media").collect())).toHaveLength(1);
});

test("concurrent promotions commit one canonical provider version and retire losing writes", async () => {
  const { t, provider, a, b, c, bytes, contentType } = await fixture("pdf");
  const first = await start(t, a, bytes, contentType);
  await first.transfer(provider);
  await first.finish();
  const second = await start(t, b, bytes, contentType);
  const third = await start(t, c, bytes, contentType);
  await second.transfer(provider);
  await third.transfer(provider);
  const normalPut = provider.put.getMockImplementation()!;
  let writers = 0;
  let release!: () => void;
  const rendezvous = new Promise<void>(resolve => { release = resolve; });
  provider.put.mockImplementation(async input => {
    if (input.objectKey.includes("/shared-pool/")) {
      writers++;
      if (writers === 2) release();
      await rendezvous;
    }
    return normalPut(input);
  });
  const [bId, cId] = (await Promise.all([second.finish(), third.finish()])).map(mediaIdOf);
  const [pool] = await pools(t);
  expect(writers).toBe(2);
  expect((await readMedia(t, bId))?.b2Original).toEqual(pool.b2Original);
  expect((await readMedia(t, cId))?.b2Original).toEqual(pool.b2Original);
  await runAdoption(t);
  await runDeletions(t);
  expect([...provider.versions.keys()]).toEqual([pool.b2Original!.versionId]);
  expect(await Promise.all([a, b, c].map(user => usage(t, user.owner)))).toEqual([bytes.length, bytes.length, bytes.length]);
});

test("the durable stage receipt retries a failed cleanup and a timed sweep reclaims an uncertain pool write", async () => {
  const { t, provider, a, b, c, bytes, contentType } = await fixture("pdf");
  const first = await start(t, a, bytes, contentType);
  await first.transfer(provider);
  await first.finish();
  const second = await start(t, b, bytes, contentType);
  await second.transfer(provider);
  const abandonedKey = sharedPoolEvidenceObjectKey("development", sha256Hex(bytes), "original");
  let abandonedVersion = "";
  provider.put.mockImplementationOnce(async input => {
    abandonedVersion = provider.write(input.objectKey, input.bytes, input.contentType);
    throw new Error("Synthetic provider response lost.");
  });
  const bId = mediaIdOf(await second.finish());
  expect((await readMedia(t, bId))?.b2Original?.objectKey).toBe(second.objectKey);
  expect((await pools(t)).length).toBe(0);

  const third = await start(t, c, bytes, contentType);
  const temporaryVersion = await third.transfer(provider);
  provider.remove.mockRejectedValueOnce(new Error("Synthetic provider delete failed."));
  const cId = mediaIdOf(await third.finish());
  expect(provider.versions.has(temporaryVersion)).toBe(true);
  expect((await t.query(internal.mediaEvidenceControl.sessionForCleanup, { uploadRef: third.uploadRef }))?.session.stagedOriginalVersionId)
    .toBe(temporaryVersion);
  await t.action(internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: third.uploadRef });
  expect(provider.versions.has(temporaryVersion)).toBe(false);
  await runAdoption(t);
  expect(provider.versions.get(abandonedVersion)?.key).toBe(abandonedKey);
  await t.action(internal.mediaEvidenceStorage.sweepUnattachedPoolVersions, {
    sha256: sha256Hex(bytes), owner: b.owner, cutoff: Date.now() + 1,
  });
  await runDeletions(t);
  expect(provider.versions.has(abandonedVersion)).toBe(false);
  expect(provider.versions.has((await readMedia(t, cId))!.b2Original!.versionId)).toBe(true);
  expect(await usage(t, b.owner)).toBe(bytes.length);
});

test("hourly cleanup recovers exhausted object deletes and unfinished pool scans after a provider outage", async () => {
  const { t, provider, a, b, bytes, contentType } = await fixture("pdf");
  const upload = await start(t, a, bytes, contentType);
  const originalVersion = await upload.transfer(provider);
  const mediaId = mediaIdOf(await upload.finish());
  const healthyDelete = provider.remove.getMockImplementation()!;
  provider.remove.mockRejectedValue(new Error("Synthetic provider outage."));
  await expect(a.client.action(api.yourData.deleteOwnerMedia, { vaultOwnerId: a.owner, mediaId }))
    .resolves.toMatchObject({ deletionPending: true });
  const deletion = (await t.run(ctx => ctx.db.query("mediaObjectDeletions").first()))!;
  await t.action(internal.storageCleanup.retryObjectDeletion, { deletionId: deletion._id, attempt: 8 });
  expect(await usage(t, a.owner)).toBe(bytes.length);

  const sha256 = sha256Hex(bytes);
  const abandonedVersion = provider.write(sharedPoolEvidenceObjectKey("development", sha256, "original"), bytes, contentType);
  await t.mutation(internal.sharedPool.scheduleVersionSweep, { sha256, owner: b.owner });
  const sweep = (await t.run(ctx => ctx.db.query("poolVersionSweeps").first()))!;
  vi.mocked(EvidenceB2Store.prototype.versionPage).mockRejectedValueOnce(new Error("Synthetic listing outage."));
  await t.action(internal.mediaEvidenceStorage.sweepUnattachedPoolVersions, {
    sha256, owner: b.owner, cutoff: sweep.cutoff, sweepId: sweep._id, attempt: 7,
  });
  expect(await t.run(ctx => ctx.db.get(sweep._id))).not.toBeNull();
  expect(provider.versions.has(abandonedVersion)).toBe(true);

  provider.remove.mockImplementation(healthyDelete);
  vi.setSystemTime(sweep.retryAt + 1);
  await t.action(internal.storageCleanup.redriveObjectDeletions, {});
  expect(provider.versions.has(originalVersion)).toBe(false);
  expect(await usage(t, a.owner)).toBe(0);
  await runAdoption(t);
  expect(await t.run(ctx => ctx.db.get(sweep._id))).toBeNull();
  await runDeletions(t);
  expect(provider.versions.has(abandonedVersion)).toBe(false);
});

test("large multipart originals are promoted from the uploader's pinned version without a full read", async () => {
  const { t, provider, a, b, contentType } = await fixture("pdf");
  const bytes = new Uint8Array(20 * 1024 * 1024 + 1);
  bytes.set(new TextEncoder().encode("%PDF-1.7\n% synthetic file\n"));
  const first = await start(t, a, bytes, contentType);
  await first.transfer(provider);
  await first.finish();
  const second = await start(t, b, bytes, contentType);
  const stagedVersion = await second.transfer(provider);
  provider.read.mockClear();
  provider.digest.mockClear();
  const bId = mediaIdOf(await second.finish());
  expect(provider.read).not.toHaveBeenCalled();
  expect(provider.digest.mock.calls.map(([key]) => key)).toEqual([second.objectKey]);
  expect(provider.copy).toHaveBeenCalledExactlyOnceWith(second.objectKey, stagedVersion,
    sharedPoolEvidenceObjectKey("development", sha256Hex(bytes), "original"), contentType);
  expect((await readMedia(t, bId))?.b2Original).toMatchObject({ sha256: sha256Hex(bytes), sizeBytes: bytes.length });
});

test("simultaneous first finishes recheck after verification and converge to one shared image", async () => {
  const { t, provider, a, b, bytes, contentType } = await fixture("image");
  const first = await start(t, a, bytes, contentType);
  const second = await start(t, b, bytes, contentType);
  await first.transfer(provider);
  await second.transfer(provider);
  const normalPut = provider.put.getMockImplementation()!;
  const uniqueWriters = new Set<string>();
  let startTogether!: () => void;
  const rendezvous = new Promise<void>(resolve => { startTogether = resolve; });
  provider.put.mockImplementation(async input => {
    if (input.objectKey.includes("/family-evidence/")) {
      uniqueWriters.add(input.objectKey.split("/").at(-2)!);
      if (uniqueWriters.size === 2) startTogether();
      await rendezvous;
    }
    return normalPut(input);
  });
  const [aId, bId] = (await Promise.all([first.finish(), second.finish()])).map(mediaIdOf);
  await runAdoption(t);
  await runDeletions(t);
  const [pool] = await pools(t);
  expect(pool).toMatchObject({ ownerCount: 2, refCount: 2 });
  expect((await readMedia(t, aId))?.sharedPoolBlobId).toBe(pool._id);
  expect((await readMedia(t, bId))?.sharedPoolBlobId).toBe(pool._id);
  expect([...provider.versions.keys()].sort()).toEqual(
    [pool.b2Original!.versionId, pool.b2Renditions!.tiny.versionId, pool.b2Renditions!.medium.versionId].sort(),
  );
});

test("peer adoption moves a within-vault alias group without doubling its logical charge", async () => {
  const { t, provider, a, b, bytes, contentType } = await fixture("pdf");
  const first = await start(t, a, bytes, contentType);
  const firstVersion = await first.transfer(provider);
  const aId = mediaIdOf(await first.finish());
  const alias = await t.run(async ctx => {
    const db = withSearchWrites(ctx).db;
    const row = (await db.get(aId))!;
    return db.insert("media", {
      vaultOwnerId: a.owner, type: "document", title: "Same owner's linked fixture", personIds: [a.personId],
      mediaState: "ready", b2Original: row.b2Original, sharedBlobOfMediaId: aId,
      createdAt: Date.now(), updatedAt: Date.now(),
    });
  });
  const second = await start(t, b, bytes, contentType);
  await second.transfer(provider);
  await second.finish();
  await runAdoption(t);
  await runDeletions(t);
  const [pool] = await pools(t);
  expect(pool).toMatchObject({ refCount: 3, ownerCount: 2, originalOwnerCount: 2 });
  expect((await readMedia(t, alias))?.b2Original).toEqual(pool.b2Original);
  expect(provider.versions.has(firstVersion)).toBe(false);
  expect(await usage(t, a.owner)).toBe(bytes.length);
});
