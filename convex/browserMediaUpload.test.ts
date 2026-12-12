// @vitest-environment node
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import sharp from "sharp";
import { NextRequest } from "next/server";
import { POST as beginRoute } from "../app/api/media/upload/begin/route";
import { POST as finishRoute } from "../app/api/media/upload/finish/route";
import { GET as readWebsiteFile } from "../app/api/media/[mediaId]/file/route";
import { twoSecondWav } from "../features/aiUpload/audioFixture";
import { IncrementalSha256, inferUploadMimeType } from "../lib/media/browserUploadClient";
import { EvidenceB2Store, sha256Hex } from "../lib/media/evidenceB2";
import {
  hasEmbeddedImageMetadata,
  privateEvidenceObjectKey,
  sniffWebsiteExtraFile,
} from "../lib/media/evidenceStandard";
import { mediaViewerDescriptor, sanitizeDownloadFilename } from "../lib/media/viewerContract";
import { allowedUploadCorsOrigin } from "./httpRoutes/evidenceUpload";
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
    if (!recorded) return;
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
      const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array(init?.body as ArrayBuffer);
      provider.multipartParts.get(uploadId)?.set(partNum, body);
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

test("website extra file sniffing, IncrementalSha256, MIME inference, and download filename sanitization", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  expect(sniffWebsiteExtraFile(enc("GIF89a\x01\x00"))).toBe("image/gif");
  expect(sniffWebsiteExtraFile(new Uint8Array([0, 0, 0, 20, ...enc("ftypisom"), 0, 0, 2, 0]))).toBe("video/mp4");
  expect(sniffWebsiteExtraFile(new Uint8Array([0, 0, 0, 20, ...enc("ftypqt  "), 0, 0, 0, 0]))).toBe("video/quicktime");
  expect(sniffWebsiteExtraFile(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84, ...enc("webm"), 0, 0, 0, 0]))).toBe("video/webm");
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
});
