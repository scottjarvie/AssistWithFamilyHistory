// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import sharp from "sharp";
import { NextRequest } from "next/server";
import { POST as beginRoute } from "../app/api/media/upload/begin/route";
import { POST as finishRoute } from "../app/api/media/upload/finish/route";
import { GET as readWebsiteFile } from "../app/api/media/[mediaId]/file/route";
import { twoSecondWav } from "../features/aiUpload/audioFixture";
import {
  IncrementalSha256,
  inferUploadMimeType,
  resolveUploadMimeType,
  uploadVaultMediaFile,
} from "../lib/media/browserUploadClient";
import { EvidenceB2Store, sha256Hex } from "../lib/media/evidenceB2";
import {
  hasEmbeddedImageMetadata,
  inspectWebmTracks,
  privateEvidenceObjectKey,
  sniffWebsiteExtraFile,
} from "../lib/media/evidenceStandard";
import { mediaViewerDescriptor, sanitizeDownloadFilename } from "../lib/media/viewerContract";
import { allowedUploadCorsOrigin } from "./httpRoutes/evidenceUpload";
import { reserveOperation } from "./usageLimits";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const issuer = "https://identity.example.test";
const bucket = "synthetic-browser-b2-private";
const website = vi.hoisted(() => ({
  action: vi.fn(),
  owner: "user_browser_b2_A",
}));

vi.mock("@/lib/convex/server", () => ({
  getAuthedConvexClient: async () => website,
  isConvexConfigured: () => true,
  getConvexRuntimeIssue: (error: unknown) => ({ title: String(error), description: "Synthetic", statusCode: 500 }),
}));
vi.mock("@/lib/vault/server", () => ({
  getVaultAccessContext: async () => ({ vaultOwnerId: website.owner }),
}));

const setup = () => convexTest({ schema, modules, transactionLimits: true });
type Test = ReturnType<typeof setup>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "development");
  expect(allowedUploadCorsOrigin("http://localhost:3444")).toBe("http://localhost:3444");
  expect(allowedUploadCorsOrigin("http://localhost:9999")).toBeNull();
  vi.stubEnv("CONVEX_SITE_URL", "https://backend.example.test");
  for (const role of ["PRIVATE", "PUBLIC"]) {
    for (const [key, value] of Object.entries({
      ENDPOINT: "https://b2.example.test",
      REGION: "synthetic",
      BUCKET: role === "PRIVATE" ? bucket : "synthetic-browser-b2-public",
      KEY_ID: `fixture-key-${role}`,
      APPLICATION_KEY: `fixture-secret-${role}`,
    })) {
      vi.stubEnv(`B2_${role}_${key}`, value);
    }
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  website.action.mockReset();
  website.owner = "user_browser_b2_A";
});

function fakeProvider() {
  const versions = new Map<string, { key: string; version: string; bytes: Uint8Array; contentType: string; at: number }>();
  const multipartParts = new Map<string, Map<number, Uint8Array>>();
  let sequence = 0;
  const get = (key: string, version?: string) => {
    const obj = version ? versions.get(version) : [...versions.values()].reverse().find(v => v.key === key);
    if (!obj || obj.key !== key) throw new Error(`Missing synthetic object version for ${key}`);
    return obj;
  };
  const write = (key: string, bytes: Uint8Array, contentType: string) => {
    const version = `browser-b2-v${++sequence}`;
    versions.set(version, { key, version, bytes, contentType, at: Date.now() });
    return version;
  };
  vi.spyOn(EvidenceB2Store.prototype, "head").mockImplementation(async (key, version) => {
    const obj = get(key, version);
    return { versionId: obj.version, sizeBytes: obj.bytes.length, contentType: obj.contentType };
  });
  vi.spyOn(EvidenceB2Store.prototype, "read").mockImplementation(async (key, version) => get(key, version).bytes);
  vi.spyOn(EvidenceB2Store.prototype, "readRange").mockImplementation(async (key, version, offset, length) =>
    get(key, version).bytes.subarray(offset, offset + length));
  vi.spyOn(EvidenceB2Store.prototype, "digest").mockImplementation(async (key, version, onChunk) => {
    const { bytes } = get(key, version);
    onChunk?.(bytes);
    return { sha256: sha256Hex(bytes), sizeBytes: bytes.length, head: bytes.subarray(0, 64 * 1024) };
  });
  vi.spyOn(EvidenceB2Store.prototype, "put").mockImplementation(async ({ objectKey, bytes, contentType }) => ({
    versionId: write(objectKey, bytes, contentType),
    sha256: sha256Hex(bytes),
  }));
  const remove = vi.spyOn(EvidenceB2Store.prototype, "deleteVersion").mockImplementation(async (key, version) => {
    if (versions.get(version)?.key === key) versions.delete(version);
  });
  vi.spyOn(EvidenceB2Store.prototype, "deleteAllVersions").mockImplementation(async key => {
    for (const obj of [...versions.values()]) if (obj.key === key) await remove(key, obj.version);
  });
  vi.spyOn(EvidenceB2Store.prototype, "deleteVersionsExcept").mockImplementation(async (key, keep) => {
    for (const obj of [...versions.values()]) if (obj.key === key && obj.version !== keep) await remove(key, obj.version);
  });
  vi.spyOn(EvidenceB2Store.prototype, "versionPage").mockImplementation(async prefix => ({
    versions: [...versions.values()]
      .filter(obj => obj.key.startsWith(prefix))
      .map(obj => ({ objectKey: obj.key, versionId: obj.version, writtenAt: obj.at, sizeBytes: obj.bytes.length })),
    next: null,
  }));
  vi.spyOn(EvidenceB2Store.prototype, "createMultipart").mockImplementation(async ({ objectKey }) => {
    const id = `${objectKey}-mp-${++sequence}`;
    multipartParts.set(id, new Map());
    return id;
  });
  vi.spyOn(EvidenceB2Store.prototype, "abortMultipart").mockImplementation(async (_key, uploadId) => {
    multipartParts.delete(uploadId);
  });
  vi.spyOn(EvidenceB2Store.prototype, "completeMultipart").mockImplementation(async ({ objectKey, uploadId, parts }) => {
    const recorded = multipartParts.get(uploadId);
    if (!recorded) {
      const error = new Error("The specified multipart upload does not exist.");
      error.name = "NoSuchUpload";
      throw error;
    }
    const chunks = [...parts].sort((a, b) => a.partNumber - b.partNumber).map(p => recorded.get(p.partNumber)!);
    const total = chunks.reduce((n, c) => n + c.byteLength, 0);
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { joined.set(c, offset); offset += c.byteLength; }
    write(objectKey, joined, "application/pdf");
    multipartParts.delete(uploadId);
  });
  vi.spyOn(EvidenceB2Store.prototype, "signUploadPart").mockImplementation(async ({ uploadId, partNumber }) =>
    `https://b2.example.test/multipart/${encodeURIComponent(uploadId)}/${partNumber}`);
  vi.spyOn(EvidenceB2Store.prototype, "signPut").mockImplementation(async ({ objectKey }) =>
    `https://b2.example.test/single/${encodeURIComponent(objectKey)}`);
  vi.spyOn(EvidenceB2Store.prototype, "copyVerifiedVersion").mockImplementation(async (source, version, target, contentType) => ({
    versionId: write(target, get(source, version).bytes, contentType),
    sourceVersionConfirmed: true,
  }));
  vi.spyOn(EvidenceB2Store.prototype, "signGet").mockImplementation(async (key, version) => {
    get(key, version);
    return `https://b2.example.test/get/${encodeURIComponent(key)}?versionId=${encodeURIComponent(version)}`;
  });
  return { versions, multipartParts, write, get };
}

async function seedOwner(t: Test, label: string) {
  const owner = `user_browser_b2_${label}`;
  const personId = await t.run(async ctx => {
    const ready = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "personStorageRows")).unique();
    if (!ready) await ctx.db.insert("searchBuildState", { table: "personStorageRows", cursor: null, complete: true });
    return ctx.db.insert("persons", {
      vaultOwnerId: owner,
      name: { given: label, surname: "Fixture" },
      sex: "unknown",
      living: false,
      researchStatus: "basic",
      createdAt: 1,
      updatedAt: 1,
    });
  });
  return { owner, personId, client: t.withIdentity({ subject: owner, issuer }) };
}

async function makeJpegWithExif(color: { r: number; g: number; b: number }) {
  const buf = await sharp({
    create: { width: 420, height: 280, channels: 3, background: color },
  })
    .withMetadata({
      exif: {
        IFD0: { Make: "SyntheticCam" },
        IFD2: { DateTimeOriginal: "1974:06:15 10:30:00" },
        IFD3: {
          GPSLatitudeRef: "N",
          GPSLatitude: "40/1 45/1 39/1",
          GPSLongitudeRef: "W",
          GPSLongitude: "111/1 53/1 28/1",
        },
      },
    })
    .jpeg({ quality: 88 })
    .toBuffer();
  return new Uint8Array(buf);
}

async function relayBrowserPut(
  t: Test,
  provider: ReturnType<typeof fakeProvider>,
  uploadUrl: string,
  bytes: Uint8Array,
  contentType: string,
  origin = "https://assistwithfamilyhistory.com",
) {
  const originalFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://b2.example.test/single/")) {
      const objectKey = decodeURIComponent(url.slice("https://b2.example.test/single/".length));
      const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array(init?.body as ArrayBuffer);
      provider.write(objectKey, body, contentType);
      return new Response(null, { status: 200 });
    }
    if (url.startsWith("https://b2.example.test/multipart/")) {
      const [encodedUploadId, partStr] = url.slice("https://b2.example.test/multipart/".length).split("/");
      const uploadId = decodeURIComponent(encodedUploadId);
      const partNum = Number(partStr);
      const bucketParts = provider.multipartParts.get(uploadId);
      if (!bucketParts) {
        return new Response("NoSuchUpload", { status: 404 });
      }
      const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array(init?.body as ArrayBuffer);
      bucketParts.set(partNum, body);
      return new Response(null, { status: 200, headers: { etag: `"etag-${partNum}"` } });
    }
    return originalFetch(input as never, init);
  });
  const path = new URL(uploadUrl).pathname;
  return t.fetch(path, {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(bytes.byteLength),
      Origin: origin,
    },
    body: Buffer.from(bytes),
  });
}

test("browser photo upload runs end-to-end on B2 with WebP renditions, EXIF/GPS stripping, CORS, dedupe, and original viewer download", async () => {
  const t = setup();
  const provider = fakeProvider();
  const { owner, personId, client } = await seedOwner(t, "A");
  website.owner = owner;
  website.action.mockImplementation((fn, args) => client.action(fn, args));

  const bytes = await makeJpegWithExif({ r: 44, g: 82, b: 130 });
  const sha256 = sha256Hex(bytes);

  // Verify strict CORS preflight allowlist on relay
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "production");
  expect(allowedUploadCorsOrigin("https://assistwithfamilyhistory.com")).toBe("https://assistwithfamilyhistory.com");
  expect(allowedUploadCorsOrigin("https://evil.example")).toBeNull();
  expect(allowedUploadCorsOrigin("https://assistwithfamilyhistory-evil.vercel.app")).toBeNull();
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "development");
  expect(allowedUploadCorsOrigin("http://localhost:3444")).toBe("http://localhost:3444");
  expect(allowedUploadCorsOrigin("http://localhost:9999")).toBeNull();

  const preflightOk = await t.fetch("/evidence-upload/ref/tok", {
    method: "OPTIONS",
    headers: { Origin: "https://assistwithfamilyhistory.com" },
  });
  expect(preflightOk.status).toBe(204);
  expect(preflightOk.headers.get("access-control-allow-origin")).toBe("https://assistwithfamilyhistory.com");
  expect(preflightOk.headers.get("access-control-allow-credentials")).toBeNull();

  const preflightBad = await t.fetch("/evidence-upload/ref/tok", {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example" },
  });
  expect(preflightBad.status).toBe(403);
  expect(preflightBad.headers.get("access-control-allow-origin")).toBeNull();

  // Begin via Next.js route
  const beginRes = await beginRoute(new NextRequest("https://assistwithfamilyhistory.com/api/media/upload/begin", {
    method: "POST",
    headers: { "Content-Type": "application/json", "idempotency-key": "browser-op-1" },
    body: JSON.stringify({
      title: "Grandma Portrait 1974",
      fileName: "grandma.jpg",
      contentType: "image/jpeg",
      sizeBytes: bytes.byteLength,
      sha256,
      personIds: [String(personId)],
    }),
  }));
  expect(beginRes.status).toBe(200);
  const beginBody = await beginRes.json();
  expect(beginBody.mode).toBe("b2_relay");
  expect(beginBody.upload.mode).toBe("single");
  expect(beginBody.upload.url).toMatch(/^https:\/\/backend\.example\.test\/evidence-upload\//);
  expect(JSON.stringify(beginBody)).not.toContain("b2.example.test");

  // Relay PUT directly to Convex site
  const putRes = await relayBrowserPut(t, provider, beginBody.upload.url, bytes, "image/jpeg");
  expect(putRes.status).toBe(204);
  expect(putRes.headers.get("access-control-allow-origin")).toBe("https://assistwithfamilyhistory.com");

  // Finish via Next.js route
  const finishRes = await finishRoute(new NextRequest("https://assistwithfamilyhistory.com/api/media/upload/finish", {
    method: "POST",
    headers: { "Content-Type": "application/json", "idempotency-key": "browser-op-1" },
    body: JSON.stringify({ uploadRef: beginBody.uploadRef }),
  }));
  expect(finishRes.status).toBe(200);
  const finishBody = await finishRes.json();
  expect(finishBody).toMatchObject({
    success: true,
    mode: "ready",
    created: true,
    replayed: false,
    metadata: {
      hasPrivateGpsProposal: true,
      gpsDisclosurePrecision: "withheld",
    },
  });

  // Verify stored DB row + metadata-clean WebP renditions + private defaults
  const row = await t.run(ctx => ctx.db.get(finishBody.mediaId));
  expect(row).toMatchObject({
    vaultOwnerId: owner,
    reviewStatus: "unreviewed",
    privacyLevel: "private",
    aiUseAllowed: false,
    mediaState: "ready",
    renditionState: "ready",
  });
  expect(row?.b2Original?.sha256).toBe(sha256);
  expect(row?.b2Renditions?.tiny.contentType).toBe("image/webp");
  expect(row?.b2Renditions?.medium.contentType).toBe("image/webp");
  const tinyBytes = provider.get(row!.b2Renditions!.tiny.objectKey, row!.b2Renditions!.tiny.versionId).bytes;
  const mediumBytes = provider.get(row!.b2Renditions!.medium.objectKey, row!.b2Renditions!.medium.versionId).bytes;
  expect(hasEmbeddedImageMetadata(tinyBytes, "image/webp")).toBe(false);
  expect(hasEmbeddedImageMetadata(mediumBytes, "image/webp")).toBe(false);

  // Within-vault B2 dedupe on a second upload
  const secondBegin = await beginRoute(new NextRequest("https://assistwithfamilyhistory.com/api/media/upload/begin", {
    method: "POST",
    headers: { "Content-Type": "application/json", "idempotency-key": "browser-op-2" },
    body: JSON.stringify({
      title: "Grandma Portrait Duplicate",
      fileName: "grandma-copy.jpg",
      contentType: "image/jpeg",
      sizeBytes: bytes.byteLength,
      sha256,
      personIds: [String(personId)],
    }),
  }));
  const secondBody = await secondBegin.json();
  expect(secondBody).toMatchObject({ success: true, mode: "deduplicated", deduplicated: true });
  expect(secondBody.mediaId).not.toBe(finishBody.mediaId);

  // Verify viewer contract + rendition=original & download=1 on /api/media/[mediaId]/file
  const overview = await client.action(api.vaultReads.getPersonOverview, { vaultOwnerId: owner, personIdentifier: String(personId) });
  const sanitized = overview!.media.find(m => String(m._id) === finishBody.mediaId)!;
  const descriptor = mediaViewerDescriptor(sanitized as never);
  expect(descriptor).toMatchObject({
    kind: "image",
    held: true,
    hasVaultOriginal: true,
    isMetadataCleanDisplay: true,
    thumbnailUrl: `/api/media/${finishBody.mediaId}/file?rendition=tiny`,
    viewUrl: `/api/media/${finishBody.mediaId}/file?rendition=medium`,
    originalUrl: `/api/media/${finishBody.mediaId}/file?rendition=original`,
    downloadUrl: `/api/media/${finishBody.mediaId}/file?rendition=original&download=1`,
  });

  // Stream rendition=original&download=1 through the actual route
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const token = new URL(url).pathname.slice("/website-evidence-file/".length);
    const resolved = await t.action(internal.mediaEvidenceStorage.resolveWebsiteEvidenceFile, { token });
    expect(resolved?.sizeBytes).toBe(bytes.byteLength);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: { "Content-Length": String(bytes.byteLength) },
    });
  });
  const dlRes = await readWebsiteFile(
    new NextRequest(`https://assistwithfamilyhistory.com/api/media/${finishBody.mediaId}/file?rendition=original&download=1`),
    { params: Promise.resolve({ mediaId: finishBody.mediaId }) },
  );
  expect(dlRes.status).toBe(200);
  expect(dlRes.headers.get("content-type")).toBe("image/jpeg");
  expect(dlRes.headers.get("content-disposition")).toBe('attachment; filename="Grandma Portrait 1974.jpg"');
  expect(dlRes.headers.get("cache-control")).toBe("private, no-store");
});

test("browser uploads pool silently across vaults with byte-identical owner payloads and identical quota refusals", async () => {
  const t = setup();
  const provider = fakeProvider();
  const a = await seedOwner(t, "PoolA");
  const b = await seedOwner(t, "PoolB");
  const bytes = await makeJpegWithExif({ r: 120, g: 60, b: 40 });
  const sha256 = sha256Hex(bytes);

  // Owner A uploads via browser B2
  const aBegin = await a.client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: a.owner,
    operationId: "pool-a-1",
    title: "Shared Census Scan",
    fileName: "census.jpg",
    contentType: "image/jpeg",
    sizeBytes: bytes.byteLength,
    sha256,
    personIds: [String(a.personId)],
  });
  expect(aBegin.mode).toBe("b2_relay");
  if (aBegin.mode !== "b2_relay" || aBegin.upload.mode !== "single") throw new Error("Expected single upload");
  expect((await relayBrowserPut(t, provider, aBegin.upload.url, bytes, "image/jpeg")).status).toBe(204);
  const aFinish = await a.client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: a.owner,
    operationId: "pool-a-1",
    uploadRef: aBegin.uploadRef,
  });
  expect(aFinish.mode).toBe("ready");

  const aOverviewBefore = JSON.stringify(await a.client.action(api.vaultReads.getPersonOverview, {
    vaultOwnerId: a.owner,
    personIdentifier: String(a.personId),
  }));

  // Owner B uploads identical bytes via browser B2
  const bBegin = await b.client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: b.owner,
    operationId: "pool-b-1",
    title: "Shared Census Scan",
    fileName: "census.jpg",
    contentType: "image/jpeg",
    sizeBytes: bytes.byteLength,
    sha256,
    personIds: [String(b.personId)],
  });
  expect(bBegin.mode).toBe("b2_relay");
  if (bBegin.mode !== "b2_relay" || bBegin.upload.mode !== "single") throw new Error("Expected single upload");
  expect((await relayBrowserPut(t, provider, bBegin.upload.url, bytes, "image/jpeg")).status).toBe(204);
  const bFinish = await b.client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: b.owner,
    operationId: "pool-b-1",
    uploadRef: bBegin.uploadRef,
  });
  expect(bFinish.mode).toBe("ready");
  expect(bFinish).not.toHaveProperty("sharedBlob");
  expect(bFinish).not.toHaveProperty("savedBytes");

  await t.finishAllScheduledFunctions(vi.runAllTimers);

  // Confirm pooling occurred AND Owner A's client-visible payload stayed 100% byte-identical
  const pools = await t.run(ctx => ctx.db.query("sharedPoolBlobs").collect());
  expect(pools).toHaveLength(1);
  expect(pools[0].ownerCount).toBe(2);

  const aOverviewAfter = JSON.stringify(await a.client.action(api.vaultReads.getPersonOverview, {
    vaultOwnerId: a.owner,
    personIdentifier: String(a.personId),
  }));
  expect(aOverviewAfter).toBe(aOverviewBefore);
  expect(aOverviewAfter).not.toMatch(/sharedPoolBlobId|shared-pool|objectKey|versionId|bucketName/);

  // Verify quota refusal returns identical uploadRefusal & storage whether pooled or unique
  const runQuotaRefusal = async (withPeer: boolean) => {
    const t2 = setup();
    const p2 = fakeProvider();
    const peer = await seedOwner(t2, "RefPeer");
    const c = await seedOwner(t2, "RefC");
    await t2.run(ctx => ctx.db.insert("usageLimitSettings", {
      key: "site",
      enforcement: "on",
      planStoredBytes: { free: bytes.byteLength + 10 },
      backfillCompletedAt: 1,
      updatedAt: 1,
      updatedBy: "synthetic",
    }));
    if (withPeer) {
      await t2.run(ctx => ctx.db.insert("usageLimitOverrides", {
        ownerId: peer.owner,
        storedBytesPerUser: 10 * 1024 * 1024,
        reason: "fixture",
        updatedAt: 1,
        updatedBy: "synthetic",
      }));
      const pb = await peer.client.action(api.browserMediaUpload.begin, {
        vaultOwnerId: peer.owner, operationId: "peer-1", title: "Peer", fileName: "p.jpg",
        contentType: "image/jpeg", sizeBytes: bytes.byteLength, sha256, personIds: [String(peer.personId)],
      });
      if (pb.mode !== "b2_relay" || pb.upload.mode !== "single") throw new Error("Expected peer single");
      await relayBrowserPut(t2, p2, pb.upload.url, bytes, "image/jpeg");
      await peer.client.action(api.browserMediaUpload.finish, { vaultOwnerId: peer.owner, operationId: "peer-1", uploadRef: pb.uploadRef });
    }
    const cb = await c.client.action(api.browserMediaUpload.begin, {
      vaultOwnerId: c.owner, operationId: "c-1", title: "C", fileName: "c.jpg",
      contentType: "image/jpeg", sizeBytes: bytes.byteLength, sha256, personIds: [String(c.personId)],
    });
    if (cb.mode !== "b2_relay" || cb.upload.mode !== "single") throw new Error("Expected C single");
    await relayBrowserPut(t2, p2, cb.upload.url, bytes, "image/jpeg");
    return c.client.action(api.browserMediaUpload.finish, { vaultOwnerId: c.owner, operationId: "c-1", uploadRef: cb.uploadRef });
  };
  const [withoutPeer, withPeer] = await Promise.all([runQuotaRefusal(false), runQuotaRefusal(true)]);
  expect(withPeer).toEqual(withoutPeer);
  expect(withPeer.mode).toBe("refused");
});

test("replacing bytes on an existing reviewed media row resets review gates and preserves replacedB2Files history", async () => {
  const t = setup();
  const provider = fakeProvider();
  const { owner, personId, client } = await seedOwner(t, "Replace");

  const firstBytes = await makeJpegWithExif({ r: 10, g: 20, b: 30 });
  const secondBytes = await makeJpegWithExif({ r: 200, g: 150, b: 90 });

  // Seed an existing reviewed + AI-allowed B2 row
  const oldKey = privateEvidenceObjectKey("development", "old_ref", "original");
  const oldVer = provider.write(oldKey, firstBytes, "image/jpeg");
  const mediaId = await t.run(ctx => ctx.db.insert("media", {
    vaultOwnerId: owner,
    type: "photo",
    title: "Old Scan",
    personIds: [personId],
    mimeType: "image/jpeg",
    sizeBytes: firstBytes.byteLength,
    mediaState: "ready",
    b2Original: {
      bucketClass: "private",
      bucketName: bucket,
      objectKey: oldKey,
      versionId: oldVer,
      sha256: sha256Hex(firstBytes),
      contentType: "image/jpeg",
      sizeBytes: firstBytes.byteLength,
      metadataClean: false,
      verifiedAt: "2026-01-01T00:00:00.000Z",
    },
    reviewStatus: "reviewed",
    privacyLevel: "family_review",
    aiUseAllowed: true,
    reviewedAt: 12345,
    createdAt: 1,
    updatedAt: 1,
  }));

  const begin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner,
    operationId: "replace-op-1",
    title: "Improved Scan",
    fileName: "better.jpg",
    contentType: "image/jpeg",
    sizeBytes: secondBytes.byteLength,
    sha256: sha256Hex(secondBytes),
    mediaId: String(mediaId),
  });
  expect(begin.mode).toBe("b2_relay");
  if (begin.mode !== "b2_relay" || begin.upload.mode !== "single") throw new Error("Expected single");
  expect((await relayBrowserPut(t, provider, begin.upload.url, secondBytes, "image/jpeg")).status).toBe(204);
  const finished = await client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner,
    operationId: "replace-op-1",
    uploadRef: begin.uploadRef,
  });
  expect(finished).toMatchObject({ mode: "ready", mediaId: String(mediaId), created: false });

  const updated = await t.run(ctx => ctx.db.get(mediaId));
  expect(updated).toMatchObject({
    reviewStatus: "unreviewed",
    privacyLevel: "private",
    aiUseAllowed: false,
    b2Original: expect.objectContaining({ sha256: sha256Hex(secondBytes) }),
  });
  expect(updated?.reviewedAt).toBeUndefined();
  expect(updated?.replacedB2Files).toHaveLength(1);
  expect(updated?.replacedB2Files?.[0].original?.versionId).toBe(oldVer);
});

test("multipart >20 MiB upload plan, Quick Capture voice notes with empty personIds, legacy fallback, and trust boundary all hold", async () => {
  const t = setup();
  const provider = fakeProvider();
  const { owner, client } = await seedOwner(t, "Large");
  const outsider = await seedOwner(t, "Outsider");

  // Quick Capture voice note (no personIds!)
  const wav = twoSecondWav();
  const voiceBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner,
    operationId: "quick-capture-voice-1",
    title: "Quick capture voice note",
    fileName: "voice-note.wav",
    contentType: "audio/wav",
    audioKind: "voicenote",
    sizeBytes: wav.byteLength,
    sha256: sha256Hex(wav),
  });
  expect(voiceBegin.mode).toBe("b2_relay");
  if (voiceBegin.mode !== "b2_relay" || voiceBegin.upload.mode !== "single") throw new Error("Expected single voice upload");
  expect((await relayBrowserPut(t, provider, voiceBegin.upload.url, wav, "audio/wav")).status).toBe(204);
  const voiceFinish = await client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner,
    operationId: "quick-capture-voice-1",
    uploadRef: voiceBegin.uploadRef,
  });
  expect(voiceFinish).toMatchObject({ mode: "ready", created: true });

  // >20 MiB PDF switches automatically to 16 MiB multipart relay chunks (breaking the 4.5 MB Vercel limit)
  const bigSize = 24 * 1024 * 1024;
  const mpBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner,
    operationId: "large-pdf-1",
    title: "Scanned County History",
    fileName: "county-history.pdf",
    contentType: "application/pdf",
    sizeBytes: bigSize,
    sha256: "a".repeat(64),
  });
  expect(mpBegin.mode).toBe("b2_relay");
  if (mpBegin.mode !== "b2_relay" || mpBegin.upload.mode !== "parts") throw new Error("Expected multipart upload");
  expect(mpBegin.upload.parts).toHaveLength(2);
  expect(mpBegin.upload.parts[0].sizeBytes).toBe(16 * 1024 * 1024);
  expect(mpBegin.upload.parts[1].sizeBytes).toBe(8 * 1024 * 1024);

  // Trust boundary: outsider and anonymous callers are denied
  await expect(outsider.client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "x", title: "X", fileName: "x.txt", contentType: "text/plain", sizeBytes: 4, sha256: "b".repeat(64),
  })).rejects.toThrow(/owner_mismatch/);
  await expect(t.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "x", title: "X", fileName: "x.txt", contentType: "text/plain", sizeBytes: 4, sha256: "b".repeat(64),
  })).rejects.toThrow(/missing_identity/);

  // Legacy fallback when B2 is not configured
  vi.stubEnv("B2_PRIVATE_BUCKET", "");
  const fallback = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "fallback-1", title: "Local Dev", fileName: "a.txt",
    contentType: "text/plain", sizeBytes: 4, sha256: "c".repeat(64),
  });
  expect(fallback).toEqual({ mode: "legacy_fallback" });
});

test("website extra file sniffing, IncrementalSha256, MIME inference, and download filename sanitization", async () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const makeWebmWithTrackTypes = (trackTypes: number[]) => {
    const entries = trackTypes.flatMap(t => [0xae, 0x83, 0x83, 0x81, t]);
    const tracks = [0x16, 0x54, 0xae, 0x6b, 0x80 | entries.length, ...entries];
    const segment = [0x18, 0x53, 0x80, 0x67, 0x80 | tracks.length, ...tracks];
    const header = [0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, ...enc("webm")];
    return new Uint8Array([...header, ...segment]);
  };
  expect(sniffWebsiteExtraFile(enc("GIF89a\x01\x00"))).toBe("image/gif");
  expect(sniffWebsiteExtraFile(new Uint8Array([0, 0, 0, 20, ...enc("ftypisom"), 0, 0, 2, 0]))).toBe("video/mp4");
  expect(sniffWebsiteExtraFile(new Uint8Array([0, 0, 0, 20, ...enc("ftypqt  "), 0, 0, 0, 0]))).toBe("video/quicktime");
  expect(sniffWebsiteExtraFile(makeWebmWithTrackTypes([1]))).toBe("video/webm");
  expect(sniffWebsiteExtraFile(makeWebmWithTrackTypes([1, 2]))).toBe("video/webm");
  expect(sniffWebsiteExtraFile(makeWebmWithTrackTypes([2]))).toBeNull();
  expect(inspectWebmTracks(makeWebmWithTrackTypes([2]))).toEqual({ hasVideo: false, hasAudio: true });
  expect(inspectWebmTracks(makeWebmWithTrackTypes([1, 2]))).toEqual({ hasVideo: true, hasAudio: true });
  expect(sniffWebsiteExtraFile(enc("not a video"))).toBeNull();

  // IncrementalSha256 matches Node crypto across boundary lengths and multi-chunk streams
  for (const len of [0, 1, 55, 56, 63, 64, 65, 128, 100_003]) {
    const data = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) data[i] = (i * 31 + 17) & 0xff;
    const expected = createHash("sha256").update(data).digest("hex");
    const inc = new IncrementalSha256();
    inc.update(data.subarray(0, Math.floor(len / 3)));
    inc.update(data.subarray(Math.floor(len / 3)));
    expect(inc.digestHex()).toBe(expected);
  }

  expect(inferUploadMimeType({ name: "photo.HEIC", type: "" })).toBe("image/heic");
  expect(inferUploadMimeType({ name: "notes.md", type: "application/octet-stream" })).toBe("text/markdown");
  expect(sanitizeDownloadFilename('1880 Census: "Jarvie" / Utah\r\n', "image/jpeg")).toBe("1880 Census- -Jarvie- - Utah.jpg");
  expect(sanitizeDownloadFilename("   ", "application/pdf")).toBe("vault-file.pdf");

  const audioOnlyFile = new File([makeWebmWithTrackTypes([2])], "memo.webm", { type: "video/webm" });
  expect(await resolveUploadMimeType(audioOnlyFile)).toBe("audio/webm");
  const mixedFile = new File([makeWebmWithTrackTypes([1, 2])], "clip.webm", { type: "" });
  expect(await resolveUploadMimeType(mixedFile)).toBe("video/webm");
});

test("abandoned browser B2 upload recovers quota via hourly redrive after prolonged provider outage", async () => {
  const t = setup();
  fakeProvider();
  const { owner, client } = await seedOwner(t, "Outage");

  const bigSize = 24 * 1024 * 1024;
  const begin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner,
    operationId: "abandoned-mp-1",
    title: "Abandoned Large PDF",
    fileName: "abandoned.pdf",
    contentType: "application/pdf",
    sizeBytes: bigSize,
    sha256: "d".repeat(64),
  });
  expect(begin.mode).toBe("b2_relay");
  if (begin.mode !== "b2_relay") throw new Error("Expected relay");

  // Confirm reservation holds both bytes and an active in-flight upload slot
  const getCounters = () =>
    t.run(ctx => ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", owner)).unique());
  expect(await getCounters()).toMatchObject({ reservedBytes: bigSize, inFlight: 1 });

  // Simulate prolonged provider outage across all 8 immediate cleanup retries (attempts 0..7)
  const abortSpy = vi.spyOn(EvidenceB2Store.prototype, "abortMultipart").mockRejectedValue(new Error("B2 outage"));
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(abortSpy).toHaveBeenCalledTimes(8);
  expect(await getCounters()).toMatchObject({ reservedBytes: bigSize, inFlight: 1 });

  // Restore provider and advance past the 2-hour redrive cutoff; hourly redriveObjectDeletions must reclaim quota
  abortSpy.mockResolvedValue(undefined);
  vi.advanceTimersByTime(3 * 60 * 60_000);
  await t.action(internal.storageCleanup.redriveObjectDeletions, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  expect(abortSpy).toHaveBeenCalledTimes(9);
  expect(await getCounters()).toMatchObject({ reservedBytes: 0, inFlight: 0, storedBytes: 0 });
  const reservations = await t.run(ctx => ctx.db.query("uploadReservations").collect());
  expect(reservations).toHaveLength(1);
  expect(reservations[0].status).toBe("released");
});

test("paginated browser cleanup (>40 rows) still transitions to MCP reservations in one sweep without premature release", async () => {
  const t = setup();
  fakeProvider();
  const web = await seedOwner(t, "PageWeb");
  const mcp = await seedOwner(t, "PageMcp");
  const now = Date.now();
  const expiredAt = now - 3 * 60 * 60_000;

  // Seed 41 expired web_b2 reservations (spans 2 pages of 40) + 1 exhausted MCP reservation
  const mcpRef = "family_evidence_mcp_exhausted";
  await t.run(async ctx => {
    await ctx.db.insert("usageLimitOverrides", {
      ownerId: web.owner,
      maxUploadsInFlight: 100,
      uploadsPerDay: 200,
      reason: "synthetic pagination fixture",
      updatedAt: now,
      updatedBy: "synthetic",
    });
    for (let i = 0; i < 41; i += 1) {
      const opId = `web-backlog-${i}`;
      const ref = `family_evidence_web_backlog_${i}`;
      const reservation = await reserveOperation(ctx, web.owner, opId, 100, "web_b2", "original");
      await ctx.db.patch(reservation._id, { expiresAt: expiredAt });
      await ctx.db.insert("mediaUploadSessions", {
        vaultOwnerId: web.owner,
        sourceKind: "person",
        clientId: "website",
        operationId: opId,
        requestHash: `hash-web-${i}`,
        ref,
        relayTokenHash: "0".repeat(64),
        objectKey: privateEvidenceObjectKey("development", ref, "original"),
        title: `Backlog ${i}`,
        fileName: `b${i}.pdf`,
        personIds: [web.personId],
        declaredContentType: "application/pdf",
        declaredSizeBytes: 100,
        expectedSha256: "a".repeat(64),
        state: "authorized",
        expiresAt: expiredAt,
        createdAt: expiredAt - 60_000,
      });
    }

    const mcpReservation = await reserveOperation(ctx, mcp.owner, "mcp-exhausted-1", 256, "mcp", "original");
    await ctx.db.patch(mcpReservation._id, { expiresAt: expiredAt });
    await ctx.db.insert("mediaUploadSessions", {
      vaultOwnerId: mcp.owner,
      sourceKind: "chosen_ai",
      clientId: "mcp-client",
      operationId: "mcp-exhausted-1",
      requestHash: "hash-mcp-1",
      ref: mcpRef,
      relayTokenHash: "1".repeat(64),
      objectKey: privateEvidenceObjectKey("development", mcpRef, "original"),
      title: "Exhausted MCP Upload",
      fileName: "mcp.pdf",
      personIds: [mcp.personId],
      declaredContentType: "application/pdf",
      declaredSizeBytes: 256,
      expectedSha256: "b".repeat(64),
      state: "authorized",
      expiresAt: expiredAt,
      createdAt: expiredAt - 60_000,
    });
  });

  // While B2 deleteAllVersions fails, the sweep must attempt each session once and never release early
  const deleteSpy = vi.spyOn(EvidenceB2Store.prototype, "deleteAllVersions").mockRejectedValue(new Error("B2 down"));
  await t.action(internal.storageCleanup.redriveObjectDeletions, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  // 42 eligible sessions x 4 object keys (original + tiny + medium + large) = 168 calls (1 attempt each, no retry storm)
  expect(deleteSpy).toHaveBeenCalledTimes(42 * 4);
  const mcpStillReserved = await t.run(ctx =>
    ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", mcp.owner)).unique());
  expect(mcpStillReserved).toMatchObject({ reservedBytes: 256, inFlight: 1 });

  // Restore B2: ONE sweep recovers all 41 browser reservations AND transitions cleanly to recover the MCP reservation
  deleteSpy.mockResolvedValue(undefined);
  await t.action(internal.storageCleanup.redriveObjectDeletions, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(deleteSpy).toHaveBeenCalledTimes(42 * 4 * 2);

  const webAfter = await t.run(ctx =>
    ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", web.owner)).unique());
  const mcpAfter = await t.run(ctx =>
    ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", mcp.owner)).unique());
  expect(webAfter).toMatchObject({ reservedBytes: 0, inFlight: 0 });
  expect(mcpAfter).toMatchObject({ reservedBytes: 0, inFlight: 0 });
  const allReservations = await t.run(ctx => ctx.db.query("uploadReservations").collect());
  expect(allReservations).toHaveLength(42);
  expect(allReservations.every(r => r.status === "released")).toBe(true);
});

test("multipart retry after completeMultipart succeeds skips part PUTs and finishes cleanly via uploadVaultMediaFile", async () => {
  const t = setup();
  const provider = fakeProvider();
  const { owner, personId, client } = await seedOwner(t, "MpRetry");
  website.owner = owner;
  website.action.mockImplementation((fn, args) => client.action(fn, args));

  // Build a real 24 MiB PDF (two multipart parts: 16 MiB + 8 MiB)
  const pdfBytes = new Uint8Array(24 * 1024 * 1024);
  pdfBytes.set(new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n"), 0);
  const pdfFile = new File([pdfBytes], "county-atlas.pdf", { type: "application/pdf" });

  let partPutCount = 0;
  let headFailureArmed = true;
  vi.spyOn(EvidenceB2Store.prototype, "head").mockImplementation(async (key, version) => {
    if (headFailureArmed) {
      headFailureArmed = false;
      throw new Error("Transient B2 head timeout after completeMultipart");
    }
    const obj = provider.get(key, version);
    return { versionId: obj.version, sizeBytes: obj.bytes.length, contentType: obj.contentType };
  });

  const installBrowserFetch = () => {
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "/api/media/upload/begin") {
        return beginRoute(new NextRequest("https://assistwithfamilyhistory.com/api/media/upload/begin", {
          method: "POST",
          headers: init?.headers as Record<string, string>,
          body: init?.body as string,
        }));
      }
      if (url === "/api/media/upload/finish") {
        return finishRoute(new NextRequest("https://assistwithfamilyhistory.com/api/media/upload/finish", {
          method: "POST",
          headers: init?.headers as Record<string, string>,
          body: init?.body as string,
        }));
      }
      if (url.startsWith("https://backend.example.test/evidence-upload/")) {
        partPutCount += 1;
        const body = init?.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : new Uint8Array(init?.body as ArrayBuffer);
        const contentType = (init?.headers as Record<string, string>)?.["Content-Type"] ?? "application/pdf";
        // Delegate PUT through t.fetch while handling the inner B2 presigned multipart PUT
        const outerFetch = globalThis.fetch;
        try {
          return await relayBrowserPut(t, provider, url, body, contentType);
        } finally {
          vi.stubGlobal("fetch", outerFetch);
        }
      }
      throw new Error(`Unexpected fetch URL in multipart retry test: ${url}`);
    });
  };
  installBrowserFetch();

  // First attempt: both parts upload (204), completeMultipart succeeds, then head() fails transiently
  const first = await uploadVaultMediaFile({
    file: pdfFile,
    title: "County Atlas 1898",
    personIds: [String(personId)],
    operationId: "mp-retry-op-1",
  });
  expect(first.ok).toBe(false);
  expect(partPutCount).toBe(2);
  // Multipart upload was already completed on B2 before the transient head failure
  expect(provider.multipartParts.size).toBe(0);

  // Second attempt with same operationId: begin reports alreadyUploaded=true & parts=[], issues ZERO part PUTs, finish succeeds!
  const second = await uploadVaultMediaFile({
    file: pdfFile,
    title: "County Atlas 1898",
    personIds: [String(personId)],
    operationId: "mp-retry-op-1",
  });
  expect(second).toMatchObject({ ok: true, created: true });
  expect(partPutCount).toBe(2);

  const rows = await t.run(ctx => ctx.db.query("media").collect());
  expect(rows).toHaveLength(1);
  const counters = await t.run(ctx => ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", owner)).unique());
  expect(counters).toMatchObject({ storedBytes: pdfBytes.byteLength, reservedBytes: 0, inFlight: 0 });
});

test("concurrent identical browser uploads in one vault retain one physical copy and charge quota once", async () => {
  const t = setup();
  const provider = fakeProvider();
  const { owner, personId, client } = await seedOwner(t, "Concurrent");

  // 1) Large non-rendered PDF race
  const pdfBytes = new Uint8Array(24 * 1024 * 1024);
  pdfBytes.set(new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n"), 0);
  const pdfSha = sha256Hex(pdfBytes);

  const [b1, b2] = await Promise.all([
    client.action(api.browserMediaUpload.begin, {
      vaultOwnerId: owner, operationId: "conc-pdf-1", title: "Deed Copy A", fileName: "deed.pdf",
      contentType: "application/pdf", sizeBytes: pdfBytes.byteLength, sha256: pdfSha, personIds: [String(personId)],
    }),
    client.action(api.browserMediaUpload.begin, {
      vaultOwnerId: owner, operationId: "conc-pdf-2", title: "Deed Copy B", fileName: "deed.pdf",
      contentType: "application/pdf", sizeBytes: pdfBytes.byteLength, sha256: pdfSha, personIds: [String(personId)],
    }),
  ]);
  if (b1.mode !== "b2_relay" || b1.upload.mode !== "parts" || b2.mode !== "b2_relay" || b2.upload.mode !== "parts") {
    throw new Error("Expected both concurrent PDF uploads to plan multipart relay");
  }
  for (const plan of [b1, b2]) {
    for (const part of plan.upload.parts) {
      const chunk = pdfBytes.subarray(part.offset, part.offset + part.sizeBytes);
      expect((await relayBrowserPut(t, provider, part.url, chunk, "application/pdf")).status).toBe(204);
    }
  }
  const f1 = await client.action(api.browserMediaUpload.finish, { vaultOwnerId: owner, operationId: "conc-pdf-1", uploadRef: b1.uploadRef });
  const f2 = await client.action(api.browserMediaUpload.finish, { vaultOwnerId: owner, operationId: "conc-pdf-2", uploadRef: b2.uploadRef });
  expect(f1).toMatchObject({ mode: "ready", created: true });
  expect(f2).toMatchObject({ mode: "ready", created: true, deduplicated: true });

  await t.action(internal.storageCleanup.redriveObjectDeletions, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  const pdfRows = await t.run(ctx => ctx.db.query("media").collect());
  expect(pdfRows).toHaveLength(2);
  expect(pdfRows[1].b2Original?.objectKey).toBe(pdfRows[0].b2Original?.objectKey);
  expect(pdfRows[1].sharedBlobOfMediaId).toBe(pdfRows[0]._id);
  expect(provider.versions.size).toBe(1);
  const pdfCounters = await t.run(ctx => ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", owner)).unique());
  expect(pdfCounters).toMatchObject({ storedBytes: pdfBytes.byteLength, reservedBytes: 0, inFlight: 0 });

  // 2) Concurrent identical JPEG race (also cleans up duplicate private WebP renditions)
  const jpegBytes = await makeJpegWithExif({ r: 90, g: 120, b: 60 });
  const jpegSha = sha256Hex(jpegBytes);
  const [j1, j2] = await Promise.all([
    client.action(api.browserMediaUpload.begin, {
      vaultOwnerId: owner, operationId: "conc-jpg-1", title: "Portrait A", fileName: "p.jpg",
      contentType: "image/jpeg", sizeBytes: jpegBytes.byteLength, sha256: jpegSha, personIds: [String(personId)],
    }),
    client.action(api.browserMediaUpload.begin, {
      vaultOwnerId: owner, operationId: "conc-jpg-2", title: "Portrait B", fileName: "p.jpg",
      contentType: "image/jpeg", sizeBytes: jpegBytes.byteLength, sha256: jpegSha, personIds: [String(personId)],
    }),
  ]);
  if (j1.mode !== "b2_relay" || j1.upload.mode !== "single" || j2.mode !== "b2_relay" || j2.upload.mode !== "single") {
    throw new Error("Expected single relay plans for concurrent JPEGs");
  }
  expect((await relayBrowserPut(t, provider, j1.upload.url, jpegBytes, "image/jpeg")).status).toBe(204);
  expect((await relayBrowserPut(t, provider, j2.upload.url, jpegBytes, "image/jpeg")).status).toBe(204);
  const jf1 = await client.action(api.browserMediaUpload.finish, { vaultOwnerId: owner, operationId: "conc-jpg-1", uploadRef: j1.uploadRef });
  const jf2 = await client.action(api.browserMediaUpload.finish, { vaultOwnerId: owner, operationId: "conc-jpg-2", uploadRef: j2.uploadRef });
  expect(jf1).toMatchObject({ mode: "ready", created: true });
  expect(jf2).toMatchObject({ mode: "ready", created: true, deduplicated: true });

  await t.action(internal.storageCleanup.redriveObjectDeletions, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  // 1 physical PDF + 3 physical JPEG objects (original + tiny + medium) = 4 total versions in B2
  expect(provider.versions.size).toBe(4);
  const jpegRow = await t.run(ctx => ctx.db.get((jf1 as { mediaId: never }).mediaId));
  const expectedCopyBytes = (jpegRow?.b2Renditions?.tiny.sizeBytes ?? 0) + (jpegRow?.b2Renditions?.medium.sizeBytes ?? 0);
  const finalCounters = await t.run(ctx => ctx.db.query("usageCounters").withIndex("by_owner", q => q.eq("ownerId", owner)).unique());
  expect(finalCounters).toMatchObject({
    storedBytes: pdfBytes.byteLength + jpegBytes.byteLength + expectedCopyBytes,
    reservedBytes: 0,
    inFlight: 0,
  });
});

test("replacing audio bytes clears stale transcript from the previous recording", async () => {
  const t = setup();
  const provider = fakeProvider();
  const { owner, personId, client } = await seedOwner(t, "AudioReplace");

  const oldWav = twoSecondWav();
  const newWav = twoSecondWav(2);
  const oldKey = privateEvidenceObjectKey("development", "old_audio_ref", "original");
  const oldVer = provider.write(oldKey, oldWav, "audio/wav");

  const mediaId = await t.run(ctx => ctx.db.insert("media", {
    vaultOwnerId: owner,
    type: "audio",
    title: "Grandpa Oral History",
    personIds: [personId],
    mimeType: "audio/wav",
    sizeBytes: oldWav.byteLength,
    mediaState: "ready",
    transcript: "Old spoken words from the previous recording.",
    b2Original: {
      bucketClass: "private",
      bucketName: bucket,
      objectKey: oldKey,
      versionId: oldVer,
      sha256: sha256Hex(oldWav),
      contentType: "audio/wav",
      sizeBytes: oldWav.byteLength,
      metadataClean: false,
      verifiedAt: "2026-01-01T00:00:00.000Z",
    },
    reviewStatus: "reviewed",
    privacyLevel: "family_review",
    aiUseAllowed: true,
    reviewedAt: 99999,
    createdAt: 1,
    updatedAt: 1,
  }));

  const begin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner,
    operationId: "replace-audio-1",
    title: "Grandpa Oral History (Remastered)",
    fileName: "remastered.wav",
    contentType: "audio/wav",
    sizeBytes: newWav.byteLength,
    sha256: sha256Hex(newWav),
    mediaId: String(mediaId),
  });
  if (begin.mode !== "b2_relay" || begin.upload.mode !== "single") throw new Error("Expected single audio upload");
  expect((await relayBrowserPut(t, provider, begin.upload.url, newWav, "audio/wav")).status).toBe(204);
  const finished = await client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner,
    operationId: "replace-audio-1",
    uploadRef: begin.uploadRef,
  });
  expect(finished).toMatchObject({ mode: "ready", mediaId: String(mediaId), created: false });

  const updated = await t.run(ctx => ctx.db.get(mediaId));
  expect(updated?.transcript).toBeUndefined();
  expect(updated?.reviewStatus).toBe("unreviewed");
  expect(updated?.aiUseAllowed).toBe(false);
  expect(updated?.replacedB2Files).toHaveLength(1);
  expect(updated?.replacedB2Files?.[0].original?.versionId).toBe(oldVer);
});

test("genuine WebM containers distinguish audio-only from video in browser MIME detection and server verification", async () => {
  const t = setup();
  const provider = fakeProvider();
  const { owner, personId, client } = await seedOwner(t, "WebmTracks");

  const fixturesDir = join(process.cwd(), "lib", "media", "fixtures", "audio");
  const audioWebm = new Uint8Array(readFileSync(join(fixturesDir, "tone.webm")));
  const videoWebm = new Uint8Array(readFileSync(join(fixturesDir, "video.webm")));

  // 1) Browser MIME resolution classifies real fixtures accurately regardless of missing/video browser MIME
  expect(await resolveUploadMimeType(new File([audioWebm], "interview.webm", { type: "" }))).toBe("audio/webm");
  expect(await resolveUploadMimeType(new File([audioWebm], "interview.webm", { type: "video/webm" }))).toBe("audio/webm");
  expect(await resolveUploadMimeType(new File([audioWebm], "interview.webm", { type: "audio/webm;codecs=opus" }))).toBe("audio/webm");
  expect(await resolveUploadMimeType(new File([videoWebm], "clip.webm", { type: "" }))).toBe("video/webm");
  expect(await resolveUploadMimeType(new File([videoWebm], "clip.webm", { type: "audio/webm" }))).toBe("video/webm");

  // 2) Server accepts audio-only WebM as audio/webm and stores type="audio"
  const audioOkBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "webm-audio-ok", title: "Voice Memo", fileName: "memo.webm",
    contentType: "audio/webm", sizeBytes: audioWebm.byteLength, sha256: sha256Hex(audioWebm), personIds: [String(personId)],
  });
  if (audioOkBegin.mode !== "b2_relay" || audioOkBegin.upload.mode !== "single") throw new Error("Expected audio single");
  expect((await relayBrowserPut(t, provider, audioOkBegin.upload.url, audioWebm, "audio/webm")).status).toBe(204);
  const audioOkFinish = await client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner, operationId: "webm-audio-ok", uploadRef: audioOkBegin.uploadRef,
  });
  expect(audioOkFinish).toMatchObject({ mode: "ready", created: true });
  const audioRow = await t.run(ctx => ctx.db.get((audioOkFinish as { mediaId: never }).mediaId));
  expect(audioRow).toMatchObject({ type: "audio", mimeType: "audio/webm" });

  // 3) Server rejects audio-only WebM when misdeclared as video/webm
  const audioAsVideoBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "webm-audio-as-video", title: "Fake Video", fileName: "fake.webm",
    contentType: "video/webm", sizeBytes: audioWebm.byteLength, sha256: sha256Hex(audioWebm), personIds: [String(personId)],
  });
  if (audioAsVideoBegin.mode !== "b2_relay" || audioAsVideoBegin.upload.mode !== "single") throw new Error("Expected single");
  expect((await relayBrowserPut(t, provider, audioAsVideoBegin.upload.url, audioWebm, "video/webm")).status).toBe(204);
  await expect(client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner, operationId: "webm-audio-as-video", uploadRef: audioAsVideoBegin.uploadRef,
  })).rejects.toThrow(/do not match the declared file type/i);

  // 4) Server accepts real video WebM as video/webm and stores type="video"
  const videoOkBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "webm-video-ok", title: "Home Movie Clip", fileName: "clip.webm",
    contentType: "video/webm", sizeBytes: videoWebm.byteLength, sha256: sha256Hex(videoWebm), personIds: [String(personId)],
  });
  if (videoOkBegin.mode !== "b2_relay" || videoOkBegin.upload.mode !== "single") throw new Error("Expected video single");
  expect((await relayBrowserPut(t, provider, videoOkBegin.upload.url, videoWebm, "video/webm")).status).toBe(204);
  const videoOkFinish = await client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner, operationId: "webm-video-ok", uploadRef: videoOkBegin.uploadRef,
  });
  expect(videoOkFinish).toMatchObject({ mode: "ready", created: true });
  const videoRow = await t.run(ctx => ctx.db.get((videoOkFinish as { mediaId: never }).mediaId));
  expect(videoRow).toMatchObject({ type: "video", mimeType: "video/webm" });

  // 5) Server refuses real video WebM when declared as audio/webm (AUDIO_HAS_VIDEO)
  const videoAsAudioBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "webm-video-as-audio", title: "Video Disguised", fileName: "clip.webm",
    contentType: "audio/webm", sizeBytes: videoWebm.byteLength, sha256: sha256Hex(videoWebm), personIds: [String(personId)],
  });
  if (videoAsAudioBegin.mode !== "b2_relay" || videoAsAudioBegin.upload.mode !== "single") throw new Error("Expected single");
  expect((await relayBrowserPut(t, provider, videoAsAudioBegin.upload.url, videoWebm, "audio/webm")).status).toBe(204);
  const videoAsAudioFinish = await client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner, operationId: "webm-video-as-audio", uploadRef: videoAsAudioBegin.uploadRef,
  });
  expect(videoAsAudioFinish).toMatchObject({
    mode: "refused",
    uploadRefusal: expect.objectContaining({ code: "AUDIO_HAS_VIDEO" }),
  });

  // 6) Streamed WebM containers with 8-byte unknown-length Segment marker (18538067 01ffffffffffffff)
  const toStreamedWebm = (source: Uint8Array): Uint8Array => {
    // Locate EBML Segment ID 0x18 0x53 0x80 0x67 and replace its finite VINT size with 8-byte unknown size
    for (let i = 0; i + 5 < source.length; i += 1) {
      if (source[i] === 0x18 && source[i + 1] === 0x53 && source[i + 2] === 0x80 && source[i + 3] === 0x67) {
        const first = source[i + 4];
        let vintWidth = 1;
        while (vintWidth <= 8 && (first & (1 << (8 - vintWidth))) === 0) vintWidth += 1;
        const prefix = source.subarray(0, i + 4);
        const rest = source.subarray(i + 4 + vintWidth);
        const unknownSize = new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
        const out = new Uint8Array(prefix.length + unknownSize.length + rest.length);
        out.set(prefix, 0);
        out.set(unknownSize, prefix.length);
        out.set(rest, prefix.length + unknownSize.length);
        return out;
      }
    }
    throw new Error("Segment marker not found in WebM fixture");
  };
  const makeStreamedWebmWithTrackTypes = (trackTypes: number[]) => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const entries = trackTypes.flatMap(trackType => [0xae, 0x83, 0x83, 0x81, trackType]);
    const tracks = [0x16, 0x54, 0xae, 0x6b, 0x80 | entries.length, ...entries];
    const header = [0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, ...enc("webm")];
    const streamedSeg = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...tracks];
    return new Uint8Array([...header, ...streamedSeg]);
  };

  const streamedAudio = toStreamedWebm(audioWebm);
  const streamedVideoOnly = makeStreamedWebmWithTrackTypes([1]);
  const streamedMixed = toStreamedWebm(videoWebm);

  expect(inspectWebmTracks(streamedAudio)).toEqual({ hasVideo: false, hasAudio: true });
  expect(inspectWebmTracks(streamedVideoOnly)).toEqual({ hasVideo: true, hasAudio: false });
  expect(inspectWebmTracks(streamedMixed)).toEqual({ hasVideo: true, hasAudio: true });

  expect(await resolveUploadMimeType(new File([streamedAudio], "stream.webm", { type: "" }))).toBe("audio/webm");
  expect(await resolveUploadMimeType(new File([streamedAudio], "stream.webm", { type: "video/webm" }))).toBe("audio/webm");
  expect(await resolveUploadMimeType(new File([streamedVideoOnly], "stream.webm", { type: "" }))).toBe("video/webm");
  expect(await resolveUploadMimeType(new File([streamedVideoOnly], "stream.webm", { type: "audio/webm" }))).toBe("video/webm");
  expect(await resolveUploadMimeType(new File([streamedMixed], "stream.webm", { type: "" }))).toBe("video/webm");
  expect(await resolveUploadMimeType(new File([streamedMixed], "stream.webm", { type: "audio/webm" }))).toBe("video/webm");

  // Streamed audio-only succeeds as audio/webm, rejected as video/webm
  const sAudioBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "streamed-audio-ok", title: "Streamed Voice", fileName: "voice.webm",
    contentType: "audio/webm", sizeBytes: streamedAudio.byteLength, sha256: sha256Hex(streamedAudio), personIds: [String(personId)],
  });
  if (sAudioBegin.mode !== "b2_relay" || sAudioBegin.upload.mode !== "single") throw new Error("Expected single");
  expect((await relayBrowserPut(t, provider, sAudioBegin.upload.url, streamedAudio, "audio/webm")).status).toBe(204);
  expect(await client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner, operationId: "streamed-audio-ok", uploadRef: sAudioBegin.uploadRef,
  })).toMatchObject({ mode: "ready", created: true });

  const sAudioBadBegin = await client.action(api.browserMediaUpload.begin, {
    vaultOwnerId: owner, operationId: "streamed-audio-as-video", title: "Streamed Audio Bad", fileName: "voice.webm",
    contentType: "video/webm", sizeBytes: streamedAudio.byteLength, sha256: sha256Hex(streamedAudio), personIds: [String(personId)],
  });
  if (sAudioBadBegin.mode !== "b2_relay" || sAudioBadBegin.upload.mode !== "single") throw new Error("Expected single");
  expect((await relayBrowserPut(t, provider, sAudioBadBegin.upload.url, streamedAudio, "video/webm")).status).toBe(204);
  await expect(client.action(api.browserMediaUpload.finish, {
    vaultOwnerId: owner, operationId: "streamed-audio-as-video", uploadRef: sAudioBadBegin.uploadRef,
  })).rejects.toThrow(/do not match the declared file type/i);

  // Streamed video-only and mixed-track succeed as video/webm, refused as audio/webm
  for (const [label, payload] of [["video-only", streamedVideoOnly], ["mixed", streamedMixed]] as const) {
    const okBegin = await client.action(api.browserMediaUpload.begin, {
      vaultOwnerId: owner, operationId: `streamed-${label}-ok`, title: `Streamed ${label}`, fileName: `${label}.webm`,
      contentType: "video/webm", sizeBytes: payload.byteLength, sha256: sha256Hex(payload), personIds: [String(personId)],
    });
    if (okBegin.mode !== "b2_relay" || okBegin.upload.mode !== "single") throw new Error("Expected single");
    expect((await relayBrowserPut(t, provider, okBegin.upload.url, payload, "video/webm")).status).toBe(204);
    expect(await client.action(api.browserMediaUpload.finish, {
      vaultOwnerId: owner, operationId: `streamed-${label}-ok`, uploadRef: okBegin.uploadRef,
    })).toMatchObject({ mode: "ready", created: true });

    const badBegin = await client.action(api.browserMediaUpload.begin, {
      vaultOwnerId: owner, operationId: `streamed-${label}-as-audio`, title: `Streamed ${label} bad`, fileName: `${label}.webm`,
      contentType: "audio/webm", sizeBytes: payload.byteLength, sha256: sha256Hex(payload), personIds: [String(personId)],
    });
    if (badBegin.mode !== "b2_relay" || badBegin.upload.mode !== "single") throw new Error("Expected single");
    expect((await relayBrowserPut(t, provider, badBegin.upload.url, payload, "audio/webm")).status).toBe(204);
    const badFinish = await client.action(api.browserMediaUpload.finish, {
      vaultOwnerId: owner, operationId: `streamed-${label}-as-audio`, uploadRef: badBegin.uploadRef,
    });
    expect(badFinish).toMatchObject({ mode: "refused" });
  }
});
