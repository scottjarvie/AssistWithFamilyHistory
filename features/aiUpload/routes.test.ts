// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- Exercise registered handlers and synthetic provider boundaries. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { anyApi } from "convex/server";
import { rollBuckets } from "../../convex/lib/usageLimits/core";
import schema from "../../convex/schema";
import { seedGrant } from "../../lib/mcp/testSupport";
import { EVIDENCE_PART_BYTES, EVIDENCE_RELAY_BODY_BYTES } from "../../lib/media/evidenceStandard";
const api = anyApi;
const provider = vi.hoisted(() => ({ objects: new Map<string, { bytes: Uint8Array; mime: string }>(), parts: new Map<number, Uint8Array>(), writes: 0, completes: 0, mode: "ok", onDigest: undefined as undefined | (() => Promise<void>), gate: undefined as undefined | (() => Promise<void>) }));
const photoFetch = vi.hoisted(() => vi.fn());
vi.mock("../../lib/media/evidencePhotoFetch", () => ({ fetchPhotoBytes: photoFetch }));
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
vi.mock("../../lib/media/evidenceB2", async load => ({
  ...await load<typeof import("../../lib/media/evidenceB2")>(),
  loadEvidenceB2Config: (bucketClass: string) => ({ bucketClass, bucket: `synthetic-${bucketClass}`, environment: "development" }),
  EvidenceB2Store: class {
    constructor(readonly config: any) {}
    async signPut(a: any) { return `https://storage.invalid/${encodeURIComponent(a.objectKey)}?mime=${a.contentType}`; }
    async signUploadPart(a: any) { return `https://storage.invalid/${encodeURIComponent(a.objectKey)}?part=${a.partNumber}`; }
    async createMultipart() { return "synthetic-multipart"; }
    async abortMultipart() {}
    async completeMultipart(a: any) { provider.completes++; const bytes = new Uint8Array([...provider.parts.values()].reduce((n, p) => n + p.length, 0)); let offset = 0; for (const p of a.parts) { const part = provider.parts.get(p.partNumber)!; bytes.set(part, offset); offset += part.length; } provider.objects.set(a.objectKey, { bytes, mime: "text/plain" }); }
    async head(key: string) { const o = provider.objects.get(key); if (!o) throw new Error("Synthetic provider unavailable"); return { versionId: "synthetic-v1", sizeBytes: o.bytes.length, contentType: o.mime }; }
    async put(a: any) { if (provider.gate) await provider.gate(); provider.objects.set(a.objectKey, { bytes: a.bytes, mime: a.contentType }); return { versionId: "synthetic-v1", sha256: hash(a.bytes) }; }
    async deleteVersion(key: string) { provider.objects.delete(key); }
    async read(key: string) { return provider.objects.get(key)!.bytes; }
    async readRange(key: string, _version: string, offset: number, length: number) { return provider.objects.get(key)!.bytes.subarray(offset, offset + length); }
    async digest(key: string) { if (provider.onDigest) await provider.onDigest(); const bytes = provider.objects.get(key)!.bytes; return { sha256: hash(bytes), sizeBytes: bytes.length, head: bytes.subarray(0, 65536) }; }
    async deleteVersionsExcept() {}
    async deleteAllVersions(key: string) { provider.objects.delete(key); }
  },
}));
const modules = import.meta.glob("../../convex/**/*.ts");
beforeEach(() => {
  vi.useFakeTimers(); photoFetch.mockReset(); provider.objects.clear(); provider.parts.clear(); provider.writes = 0; provider.completes = 0; provider.mode = "ok"; provider.onDigest = undefined; provider.gate = undefined;
  vi.stubEnv("CONVEX_SITE_URL", "https://synthetic.convex.site");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (provider.gate) await provider.gate();
    if (provider.mode === "reject") return new Response(null, { status: 503 });
    if (provider.mode === "before_error") throw new Error("Synthetic disconnect");
    const u = new URL(url), bytes = init.body as Uint8Array;
    provider.writes++;
    if (u.searchParams.has("part")) provider.parts.set(Number(u.searchParams.get("part")), bytes);
    else provider.objects.set(decodeURIComponent(u.pathname.slice(1)), { bytes, mime: u.searchParams.get("mime")! });
    if (provider.mode === "after_error") throw new Error("Synthetic lost response");
    return new Response(null, { status: 200, headers: { etag: "synthetic-etag" } });
  }));
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
async function fixture(bytes = new TextEncoder().encode("Synthetic evidence"), contentType = "text/plain") {
  const t = convexTest(schema, modules);
  const principal = { subject: "synthetic-upload-owner", clientId: "synthetic-upload-client", issuer: "https://identity.example.test", scopes: [] };
  const personId = await t.run(ctx => ctx.db.insert("persons", { vaultOwnerId: principal.subject, name: { given: "Synthetic", surname: "Fixture" }, sex: "unknown", living: false, researchStatus: "basic", createdAt: 1, updatedAt: 1 }));
  const grantId = await seedGrant(t, { vaultOwnerId: principal.subject, clientId: principal.clientId, scopes: ["family_history:evidence:write", "family_history:evidence:read"] });
  const args = { principal, grantId, operationId: "synthetic-operation", requestHash: "synthetic-request", input: { personId: String(personId), title: "Synthetic evidence", fileName: "fixture", contentType, sizeBytes: bytes.length, sha256: hash(bytes) } };
  const begin = (extra = {}) => t.action(api.mediaEvidenceStorage.beginMcpEvidenceUpload, { ...args, ...extra });
  const put = (result: any, data = bytes, part?: number) => t.fetch(new URL(part ? result.upload.parts[part - 1].url : result.upload.url).pathname, { method: "PUT", headers: { "Content-Type": contentType, "Content-Length": String(data.length) }, body: data });
  const finish = (r: any, extra = {}) => t.action(api.mediaEvidenceStorage.finishMcpEvidenceUpload, { ...args, input: { uploadRef: r.uploadRef }, ...extra });
  const rows = () => t.run(async ctx => ({ sessions: await ctx.db.query("mediaUploadSessions").collect(), counters: await ctx.db.query("usageCounters").collect(), holds: await ctx.db.query("uploadReservations").collect(), media: await ctx.db.query("media").collect(), jobs: await ctx.db.system.query("_scheduled_functions").collect(), events: await ctx.db.query("usageLimitEvents").collect(), grants: await ctx.db.query("mcpGrants").collect(), storage: await ctx.db.system.query("_storage").collect() }));
  const identity = { principal, grantId };
  const control = (action: string, reference: Record<string, unknown>) =>
    t.mutation(api.mediaEvidenceControl.controlEvidenceUploads, { ...identity, action, ...reference });
  const pull = (operationId: string, input: Record<string, unknown>) =>
    t.action(api.mediaEvidenceStorage.pullMcpEvidencePhoto, {
      ...identity, operationId,
      input: { target: { personId }, title: "Synthetic photo", mode: "chat_attachment", ...input },
    });
  return { t, args, bytes, begin, put, finish, rows, identity, control, pull, personId };
}
test("concurrent single PUTs and replay produce one original version and one count", async () => {
  const f = await fixture(), r = await f.begin();
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  provider.gate = async () => { entered(); await waiting; };
  const first = f.put(r); await started;
  const before = await f.rows();
  expect((await f.put(r)).status).toBe(409); expect(await f.rows()).toEqual(before);
  release(); expect((await first).status).toBe(204); expect(provider.writes).toBe(1);
  expect((await f.put(r)).status).toBe(410);
  expect(await f.finish(r)).toMatchObject({ status: "pending_person_review" });
  expect((await f.put(r)).status).toBe(410);
  expect(await f.finish(r)).toMatchObject({ replayed: true });
  expect((await f.rows()).counters[0]).toMatchObject({ reservedBytes: 0, storedBytes: f.bytes.length, dayUploads: 1 });
});
for (const mode of ["reject", "after_error", "before_error"]) test(`recovery after ${mode} never rewrites an uncertain original`, async () => {
  const f = await fixture(), r = await f.begin(); provider.mode = mode;
  expect((await f.put(r)).status).toBe(503);
  provider.mode = "ok";
  const retried = await f.begin();
  if (mode !== "after_error") {
    expect(retried).toMatchObject({ uploadRefusal: { code: "UPLOAD_ATTEMPT_CLOSED", resetsAt: new Date(r.upload.expiresAt).toISOString(), recovery: expect.stringContaining("new upload now") } });
    expect(provider.writes).toBe(0);
  } else {
    expect(retried.upload.url).not.toBe(r.upload.url);
    const before = await f.rows(); expect((await f.put(r)).status).toBe(404); expect(await f.rows()).toEqual(before);
    expect(retried.upload.alreadyUploaded).toBe(true);
    await f.finish(retried); expect(provider.writes).toBe(1);
  }
});
test("wrong digest consumes one attempt, exact begin retries; changed request is refused unchanged", async () => {
  const f = await fixture(), r = await f.begin(); expect((await f.put(r, new Uint8Array(f.bytes.length).fill(65))).status).toBe(422); expect(provider.writes).toBe(0);
  const before = await f.rows(); await expect(f.begin({ requestHash: "changed" })).rejects.toThrow("OPERATION_CONFLICT"); expect(await f.rows()).toEqual(before);
  const retry = await f.begin(); expect((await f.put(r)).status).toBe(404); expect((await f.put(retry)).status).toBe(204); await f.finish(retry);
});
for (const state of ["revoked", "paused", "expired", "removed", "power_removed", "boundary_removed"]) test(`${state} blocks begin, PUT, finish without changing rows`, async () => {
  const f = await fixture(), r = await f.begin();
  await f.t.run(async ctx => { const id = ctx.db.normalizeId("mcpGrants", f.args.grantId)!; if (state === "removed") await ctx.db.delete(id); else await ctx.db.patch(id, state === "paused" ? { pausedAt: Date.now() } : state === "expired" ? { expiresAt: Date.now() - 1 } : state === "power_removed" ? { scopes: [] } : state === "boundary_removed" ? { boundary: { kind: "selected_people", personIds: [] } } : { status: "revoked" }); });
  const before = await f.rows(); await expect(f.begin()).rejects.toThrow(); expect((await f.put(r)).status).toBe(404); await expect(f.finish(r)).rejects.toThrow(); expect(await f.rows()).toEqual(before); expect(provider.writes).toBe(0);
});
test("another connection cannot replay begin or finish; mismatched client cannot use an original grant", async () => {
  const f = await fixture(), r = await f.begin();
  const grantId = await seedGrant(f.t, { vaultOwnerId: f.args.principal.subject, clientId: "synthetic-other-client", scopes: ["family_history:evidence:write"] });
  for (const grant of [grantId, f.args.grantId]) {
    const extra = { grantId: grant, principal: { ...f.args.principal, clientId: "synthetic-other-client" } }, before = await f.rows();
    await expect(f.begin(extra)).rejects.toThrow(); await expect(f.finish(r, extra)).rejects.toThrow(); expect(await f.rows()).toEqual(before);
  }
});
test("multipart resend stays open, in-flight parts block completion, concurrent finish completes once", async () => {
  const bytes = new Uint8Array(EVIDENCE_RELAY_BODY_BYTES + 1).fill(65), f = await fixture(bytes), r = await f.begin();
  expect(r.upload.mode).toBe("parts");
  const first = bytes.subarray(0, EVIDENCE_PART_BYTES), last = bytes.subarray(EVIDENCE_PART_BYTES);
  expect((await f.put(r, first, 1)).status).toBe(204); expect((await f.put(r, first, 1)).status).toBe(204);
  expect((await f.put(r, last, 2)).status).toBe(204);
  const results = await Promise.allSettled([f.finish(r), f.finish(r)]);
  expect(results.some(r => r.status === "fulfilled")).toBe(true); expect(provider.completes).toBe(1); expect(provider.objects.size).toBe(1);
  const before = await f.rows(); expect((await f.put(r, first, 1)).status).toBe(410); expect(await f.rows()).toEqual(before);
});
for (const [extension, mime] of Object.entries({ webm: "audio/webm", ogg: "audio/ogg", mp4: "audio/mp4", aac: "audio/aac", mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac" })) test(`${extension} validates real stored audio before counting`, async () => {
  const f = await fixture(new Uint8Array(readFileSync(`lib/media/fixtures/audio/tone.${extension}`)), mime), r = await f.begin();
  expect((await f.put(r)).status).toBe(204); await f.finish(r); expect((await f.rows()).media[0].mimeType).toBe(mime);
});
test("invalid stored audio never becomes ready and existing cleanup releases it", async () => {
  const webm = new Uint8Array(readFileSync("lib/media/fixtures/audio/tone.webm"));
  const f = await fixture(webm.subarray(0, 40), "audio/webm"), r = await f.begin();
  expect((await f.put(r)).status).toBe(204); expect(await f.finish(r)).toMatchObject({ uploadRefusal: { code: "INVALID_AUDIO_CONTAINER" } }); expect((await f.rows()).media).toHaveLength(0);
  await f.t.action(api.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: r.uploadRef });
  expect((await f.rows()).counters[0]).toMatchObject({ reservedBytes: 0, storedBytes: 0 });
});
test("product forwarding credential is one-use and reveals no provider URL", async () => {
  const f = await fixture(), r = await f.begin(), parts = new URL(r.upload.url).pathname.split("/"), relayToken = parts.at(-1)!;
  const result = await f.t.action(api.mediaEvidenceStorage.authorizeMcpEvidenceRelay, { uploadRef: r.uploadRef, relayToken }); expect(Object.keys(result)).toEqual(["relayToken"]);
  const before = await f.rows(); expect((await f.put(r)).status).toBe(404); await expect(f.t.action(api.mediaEvidenceStorage.authorizeMcpEvidenceRelay, { uploadRef: r.uploadRef, relayToken })).rejects.toThrow(); expect(await f.rows()).toEqual(before);
  const forwarded = { ...r, upload: { ...r.upload, url: r.upload.url.replace(relayToken, result.relayToken) } };
  expect((await f.put(forwarded)).status).toBe(204); expect((await f.put(forwarded)).status).toBe(410); expect(provider.writes).toBe(1);
});
for (const format of ["jpeg", "png", "webp"] as const) test(`${format} retains the original and counts display copies once`, async () => {
  const bytes = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).toFormat(format).toBuffer());
  const f = await fixture(bytes, `image/${format}`), r = await f.begin(); expect((await f.put(r)).status).toBe(204); await f.finish(r);
  const rows = await f.rows(); expect(rows.media[0].b2Original?.sha256).toBe(hash(bytes)); expect(rows.counters[0].storedBytes).toBe([...provider.objects.values()].reduce((n, o) => n + o.bytes.length, 0));
});
for (const [mime, bytes] of [
  ["application/pdf", new TextEncoder().encode("%PDF-1.7\n%%EOF\n")],
  ["image/tiff", new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0])],
  ["image/heic", new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode("ftypheic"), 0, 0, 0, 0, ...new TextEncoder().encode("mif1heic")])],
  ["image/heif", new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode("ftypmif1"), 0, 0, 0, 0, ...new TextEncoder().encode("mif1heif")])],
] as const) test(`${mime} uses the existing stored-byte validator`, async () => {
  const f = await fixture(bytes, mime), r = await f.begin(); expect((await f.put(r)).status).toBe(204); await f.finish(r); expect((await f.rows()).media[0].b2Original?.sha256).toBe(hash(bytes));
});
test("a part in flight blocks finish and same-part overlap; invalid part bounds change nothing", async () => {
  const f = await fixture(new Uint8Array(EVIDENCE_RELAY_BODY_BYTES + 1).fill(65)), r = await f.begin();
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  provider.gate = async () => { entered(); await gate; };
  const part = f.bytes.subarray(0, EVIDENCE_PART_BYTES), first = f.put(r, part, 1); await started;
  const before = await f.rows(); await expect(f.finish(r)).rejects.toThrow("UPLOAD_INCOMPLETE"); expect((await f.put(r, part, 1)).status).toBe(409); expect(await f.rows()).toEqual(before);
  release(); expect((await first).status).toBe(204); provider.gate = undefined;
  const closed = await f.rows(); const url = new URL(r.upload.parts[0].url); url.pathname = url.pathname.replace(/\/1$/, "/999");
  expect((await f.t.fetch(url.pathname, { method: "PUT", headers: { "Content-Type": "text/plain", "Content-Length": "1" }, body: "A" })).status).toBe(404); expect(await f.rows()).toEqual(closed);
});
test("the real HTTP handler claims before opening the body; refused bearer never opens it", async () => {
  const { evidenceUploadRelay } = await import("../../convex/httpRoutes/evidenceUpload");
  const f = await fixture(), r = await f.begin();
  const ctx = { runQuery: (ref: any, args: any) => f.t.query(ref, args), runAction: (ref: any, args: any) => f.t.action(ref, args), runMutation: (ref: any, args: any) => f.t.mutation(ref, args) };
  const req = new Request(r.upload.url, { method: "PUT", headers: { "Content-Type": "text/plain", "Content-Length": String(f.bytes.length) }, body: f.bytes });
  const body = req.body; let atRead: ReturnType<typeof f.rows> | undefined;
  Object.defineProperty(req, "body", { get() { atRead = f.rows(); return body; }, configurable: true });
  expect((await (evidenceUploadRelay as any)._handler(ctx, req)).status).toBe(204);
  expect((await atRead!).sessions[0].putState).toBe("in_progress");
  Object.defineProperty(req, "body", { get() { throw new Error("Refusal read the body"); }, configurable: true });
  expect((await (evidenceUploadRelay as any)._handler(ctx, req)).status).toBe(410);
});
test("revocation during verification refuses the commit without changing application rows", async () => {
  const f = await fixture(), r = await f.begin(); await f.put(r);
  const claimed = await f.t.mutation(api.mediaEvidenceControl.claimSessionForFinish, { principal: f.args.principal, grantId: f.args.grantId, operationId: f.args.operationId, uploadRef: r.uploadRef });
  await f.t.run(ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", f.args.grantId)!, { status: "revoked" })); const before = await f.rows();
  await expect(f.t.mutation(api.mediaEvidenceControl.commitMcpEvidenceUpload, { principal: f.args.principal, grantId: f.args.grantId, uploadRef: r.uploadRef, original: { bucketClass: "private", bucketName: "synthetic-private", objectKey: claimed.objectKey, versionId: "synthetic-v1", contentType: "text/plain", sizeBytes: f.bytes.length, sha256: hash(f.bytes), metadataClean: false, verifiedAt: new Date().toISOString() }, metadataProposal: { temporal: { uploadTime: new Date().toISOString() }, extractedFromOriginalSha256: hash(f.bytes), extractedAt: new Date().toISOString(), reversible: true, decision: "pending" } })).rejects.toThrow(); expect(await f.rows()).toEqual(before);
});
for (const enforcement of ["off", "warn", "on"] as const) test(`${enforcement}: invalid file and duration settings resolve to original defaults`, async () => {
  const { fileCapsFor, audioPolicyFor } = await import("../../convex/usageLimits");
  const { siteDefaults, audioDurationDefaults } = await import("../../lib/media/siteDefaults");
  for (const bad of [undefined, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    const f = await fixture();
    await f.t.run(ctx => ctx.db.insert("usageLimitSettings", { key: "site", enforcement, ...(bad === undefined ? {} : { maxFileBytes: Object.fromEntries(Object.keys(siteDefaults).map(kind => [kind, bad])), maxVoiceNoteSeconds: bad }), updatedAt: 1, updatedBy: "synthetic" }));
    expect(await f.t.run(ctx => fileCapsFor(ctx, f.args.principal.subject))).toEqual(siteDefaults);
    expect(await f.t.run(ctx => audioPolicyFor(ctx, f.args.principal.subject))).toEqual({ maxVoiceNoteSeconds: audioDurationDefaults.voicenote });
    const result = await f.begin({ input: { ...f.args.input, sizeBytes: siteDefaults.original + 1 } });
    expect(result).toMatchObject({ uploadRefusal: { code: "FILE_TOO_LARGE" } }); expect((await f.rows()).holds).toHaveLength(0);
  }
});
for (const enforcement of ["off", "warn", "on"] as const) test(`${enforcement}: file-level refusal reserves nothing, room enforcement matches the single-upload policy`, async () => {
  const f = await fixture();
  await f.t.run(ctx => ctx.db.insert("usageLimitSettings", { key: "site", enforcement, backfillCompletedAt: 1, planStoredBytes: { free: 1 }, maxFileBytes: { original: f.bytes.length - 1 }, updatedAt: 1, updatedBy: "synthetic" }));
  expect(await f.begin()).toMatchObject({ uploadRefusal: { code: "FILE_TOO_LARGE" } }); expect((await f.rows()).holds).toHaveLength(0);
  await f.t.run(async ctx => { const row = await ctx.db.query("usageLimitSettings").first(); await ctx.db.patch(row!._id, { maxFileBytes: {} }); });
  const result = await f.begin();
  if (enforcement === "on") { expect(result).toMatchObject({ uploadRefusal: { code: "USAGE_LIMIT_REACHED" } }); expect((await f.rows()).holds).toHaveLength(0); }
  else { expect(result.status).toBe("pending_upload"); await f.put(result); await f.finish(result); expect((await f.rows()).counters[0].storedBytes).toBe(f.bytes.length); }
});
test("connection-facing handlers use only the common session authorizer", () => {
  const source = readFileSync("convex/mediaEvidenceControl.ts", "utf8");
  for (const name of ["planMcpEvidenceUpload", "attachMultipartUpload", "recordMcpEvidencePart", "relayAuthorization", "delegateEvidencePut", "settleEvidencePut", "adoptEvidencePut", "recoveryRefusal", "sessionForFinish", "claimSessionForFinish", "commitMcpEvidenceUpload"]) {
    const body = source.split(`export const ${name} =`)[1].split("\n});")[0]; expect(body).toContain("requireEvidenceConnection(ctx, args)"); expect(body).not.toMatch(/\.query\("mediaUploadSessions"\)/);
  }
});
for (const putState of ["awaiting", "in_progress", "failed", "succeeded"] as const) test(`ordinary expiry covers a ${putState} single attempt`, async () => {
  const f = await fixture(), r = await f.begin();
  if (putState === "succeeded") await f.put(r);
  await f.t.run(async ctx => { const row = await ctx.db.query("mediaUploadSessions").first(); await ctx.db.patch(row!._id, { putState, expiresAt: Date.now() - 1 }); });
  await f.t.action(api.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: r.uploadRef });
  expect((await f.rows()).counters[0]).toMatchObject({ reservedBytes: 0, inFlight: 0, storedBytes: 0 }); expect(provider.objects.size).toBe(0);
});
test("a near-ceiling stream stays bounded and never calls arrayBuffer", async () => {
  const { evidenceUploadRelay } = await import("../../convex/httpRoutes/evidenceUpload");
  const f = await fixture(new Uint8Array(EVIDENCE_RELAY_BODY_BYTES).fill(65)), r = await f.begin();
  let offset = 0;
  const req = new Request(r.upload.url, { method: "PUT", headers: { "Content-Type": "text/plain", "Content-Length": String(f.bytes.length) }, body: new ReadableStream({ pull(controller) { if (offset === f.bytes.length) return controller.close(); const end = Math.min(offset + 65536, f.bytes.length); controller.enqueue(f.bytes.subarray(offset, end)); offset = end; } }), duplex: "half" } as RequestInit);
  req.arrayBuffer = async () => { throw new Error("Unbounded body copy"); };
  expect((await (evidenceUploadRelay as any)._handler({ runQuery: (ref: any, args: any) => f.t.query(ref, args), runAction: (ref: any, args: any) => f.t.action(ref, args), runMutation: (ref: any, args: any) => f.t.mutation(ref, args) }, req)).status).toBe(204);
  expect(provider.writes).toBe(1); await f.finish(r);
});
test("finish action leaves rows untouched when the committing grant is revoked during byte validation", async () => {
  const f = await fixture(), r = await f.begin(); await f.put(r); let atRevoke: Awaited<ReturnType<typeof f.rows>> | undefined;
  provider.onDigest = async () => { await f.t.run(ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", f.args.grantId)!, { status: "revoked" })); atRevoke = await f.rows(); };
  await expect(f.finish(r)).rejects.toThrow("GRANT_REVOKED"); expect(await f.rows()).toEqual(atRevoke); expect((await f.rows()).media).toHaveLength(0);
});
for (const interrupted of [false, true]) test(`${interrupted ? "interrupted" : "uncertain"} attempt reports expiry and room without changing the hold`, async () => {
  const f = await fixture();
  await f.t.run(ctx => ctx.db.insert("usageLimitSettings", { key: "site", enforcement: "on", backfillCompletedAt: 1, planStoredBytes: { free: f.bytes.length }, updatedAt: 1, updatedBy: "synthetic" }));
  const r = await f.begin();
  if (interrupted) await f.t.mutation(api.mediaEvidenceControl.relayAuthorization, { uploadRef: r.uploadRef, relayTokenHash: hash(new TextEncoder().encode(new URL(r.upload.url).pathname.split("/").at(-1)!)) });
  else { provider.mode = "before_error"; const response = await f.put(r); expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ ok: false, code: "upload_unavailable", retryable: true }); }
  const before = await f.rows(), refusal = (await f.begin()).uploadRefusal;
  expect(refusal).toMatchObject({ code: "UPLOAD_ATTEMPT_CLOSED", remaining: 0, resetsAt: new Date(r.upload.expiresAt).toISOString() });
  expect(refusal.message).toContain("cannot be resumed"); expect(refusal.message).toContain("new upload now"); expect(refusal.message).toContain("keeps its reserved room"); expect(refusal.recovery).toContain("refused for room"); expect(refusal.recovery).toContain("ordinary cleanup");
  expect(await f.rows()).toEqual(before);
});
for (const interrupted of [false, true]) test(`${interrupted ? "interrupted" : "uncertain"}: immediate replacement with room counts late old bytes only until ordinary cleanup`, async () => {
  const f = await fixture(); await f.t.run(ctx => ctx.db.insert("usageLimitSettings", { key: "site", enforcement: "on", backfillCompletedAt: 1, planStoredBytes: { free: f.bytes.length * 2 }, updatedAt: 1, updatedBy: "synthetic" }));
  const old = await f.begin();
  if (interrupted) await f.t.mutation(api.mediaEvidenceControl.relayAuthorization, { uploadRef: old.uploadRef, relayTokenHash: hash(new TextEncoder().encode(new URL(old.upload.url).pathname.split("/").at(-1)!)) });
  else { provider.mode = "before_error"; await f.put(old); provider.mode = "ok"; }
  const replacement = await f.begin({ operationId: "synthetic-replacement", requestHash: "replacement" }); expect((await f.put(replacement)).status).toBe(204); await f.finish(replacement, { operationId: "synthetic-replacement" });
  const oldSession = (await f.rows()).sessions.find(s => s.ref === old.uploadRef)!;
  provider.objects.set(oldSession.objectKey, { bytes: f.bytes, mime: "text/plain" });
  expect((await f.rows()).counters[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: f.bytes.length }); expect(provider.objects.size).toBe(2);
  expect((await f.begin()).upload.alreadyUploaded).toBe(true); // Late original is adoptable without another write.
  vi.setSystemTime(old.upload.expiresAt + 1); await f.t.action(api.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: old.uploadRef });
  const rows = await f.rows(); expect(rows.counters[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0, inFlight: 0 }); expect(rows.media).toHaveLength(1); expect(provider.objects.size).toBe(1); expect(provider.writes).toBe(1);
});
for (const interrupted of [false, true]) test(`${interrupted ? "interrupted" : "uncertain"}: tight-quota recovery matches the main capture and succeeds after ordinary expiry`, async () => {
  const f = await fixture(); await f.t.run(ctx => ctx.db.insert("usageLimitSettings", { key: "site", enforcement: "on", backfillCompletedAt: 1, planStoredBytes: { free: f.bytes.length }, updatedAt: 1, updatedBy: "synthetic" }));
  const r = await f.begin();
  if (interrupted) await f.t.mutation(api.mediaEvidenceControl.relayAuthorization, { uploadRef: r.uploadRef, relayTokenHash: hash(new TextEncoder().encode(new URL(r.upload.url).pathname.split("/").at(-1)!)) });
  else { provider.mode = "before_error"; await f.put(r); provider.mode = "ok"; }
  const oldReservedBytes = (await f.rows()).counters[0].reservedBytes, args = { operationId: "synthetic-replacement", requestHash: "replacement" };
  const refused = await f.begin(args); expect(refused.uploadRefusal.code).toBe("USAGE_LIMIT_REACHED"); expect((await f.rows()).holds).toHaveLength(1);
  await f.t.action(api.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: r.uploadRef }); expect((await f.rows()).counters[0].reservedBytes).toBe(f.bytes.length);
  vi.setSystemTime(r.upload.expiresAt + 1); await f.t.action(api.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: r.uploadRef });
  const replacement = await f.begin(args); expect((await f.put(replacement)).status).toBe(204); await f.finish(replacement, { operationId: args.operationId }); const counter = (await f.rows()).counters[0];
  expect({ declaredBytes: f.bytes.length, oldReservedBytes, newOperationRefusal: refused.uploadRefusal.code, reservedAfterOrdinaryExpiry: counter.reservedBytes, storedAfterRecovery: counter.storedBytes }).toEqual(JSON.parse(readFileSync("features/aiUpload/recoveryHoldBaseline.json", "utf8")));
});
test("interrupted transfer with a visible original adopts it without reopening the credential", async () => {
  const f = await fixture(), r = await f.begin(), token = new URL(r.upload.url).pathname.split("/").at(-1)!;
  await f.t.mutation(api.mediaEvidenceControl.relayAuthorization, { uploadRef: r.uploadRef, relayTokenHash: hash(new TextEncoder().encode(token)) });
  const row = (await f.rows()).sessions[0]; provider.objects.set(row.objectKey, { bytes: f.bytes, mime: "text/plain" });
  expect((await f.begin()).upload.alreadyUploaded).toBe(true); expect((await f.put(r)).status).toBe(404); await f.finish(r); expect(provider.writes).toBe(0); expect((await f.rows()).counters[0]).toMatchObject({ storedBytes: f.bytes.length, reservedBytes: 0 });
  const completedReplay = await f.begin();
  expect(completedReplay).toMatchObject({ status: "pending_person_review", replayed: true });
  expect(completedReplay.storageNote).toContain("viewing copies");
  expect(completedReplay.storageNote).toContain("in-flight");
});

test.each(["application/pdf", "image/png"])("reuses exact ready %s bytes and links each requested person once", async contentType => {
  const bytes = contentType === "image/png"
    ? await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).png().toBuffer()
    : new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
  const f = await fixture(bytes, contentType);
  const first = await f.begin();
  expect((await f.put(first)).status).toBe(204);
  const finished = await f.finish(first);
  expect(finished.status).toBe("pending_person_review");
  const before = await f.rows();
  const originalFiles = [...provider.objects.keys()];
  const personIds = await f.t.run(async ctx => {
    const person = (await ctx.db.query("persons").first())!;
    const { _id, _creationTime, ...fields } = person;
    return Promise.all([ctx.db.insert("persons", fields), ctx.db.insert("persons", fields)]);
  });
  const request = {
    operationId: "synthetic-duplicate",
    requestHash: "synthetic-duplicate-request",
    input: { ...f.args.input, personId: String(personIds[0]), additionalPersonIds: [String(personIds[1]), String(personIds[0])] },
  };
  const duplicate = await f.begin(request);
  expect(duplicate).toMatchObject({
    status: "deduplicated", deduplicated: true, mediaId: finished.mediaId,
    linkedPersonIds: personIds, replayed: false, storage: finished.storage, storageNote: expect.any(String),
  });
  expect(duplicate).not.toHaveProperty("upload");
  expect(duplicate).not.toHaveProperty("uploadRef");
  expect(await f.begin(request)).toMatchObject({ ...duplicate, replayed: true });
  await expect(f.begin({ ...request, requestHash: "changed-request" })).rejects.toThrow("OPERATION_CONFLICT");
  const after = await f.rows();
  expect(after.media).toHaveLength(1);
  expect(after.media[0]).toMatchObject({
    personIds: [f.args.input.personId, ...personIds],
    reviewStatus: "unreviewed", aiUseAllowed: false,
  });
  expect(after.holds).toEqual(before.holds);
  expect(after.counters).toEqual(before.counters);
  expect(after.jobs).toEqual(before.jobs);
  expect([...provider.objects.keys()]).toEqual(originalFiles);
  expect(originalFiles).toHaveLength(contentType === "image/png" ? 3 : 1);
  expect(after.sessions).toEqual(before.sessions);
  await f.t.run(ctx => ctx.db.patch(after.media[0]._id, { archivedAt: Date.now() }));
  await expect(f.begin(request)).rejects.toThrow("NOT_FOUND");
  expect(await f.begin({ ...request, operationId: "new-after-archive" })).toMatchObject({ status: "pending_upload" });
});

test("hash matches outside the vault or the approved people do not disclose or change media", async () => {
  const f = await fixture();
  const first = await f.begin();
  await f.put(first);
  await f.finish(first);
  const media = (await f.rows()).media[0];
  const [inside, foreign] = await f.t.run(async ctx => {
    const { _id, _creationTime, ...person } = (await ctx.db.query("persons").first())!;
    const { _id: _mediaId, _creationTime: _created, ...evidence } = media;
    const foreign = await ctx.db.insert("persons", { ...person, vaultOwnerId: "synthetic-foreign-owner" });
    await ctx.db.insert("media", { ...evidence, vaultOwnerId: "synthetic-foreign-owner", personIds: [foreign] });
    return [await ctx.db.insert("persons", person), foreign];
  });
  await expect(f.begin({ operationId: "foreign-person", input: { ...f.args.input, additionalPersonIds: [String(foreign)] } })).rejects.toThrow("NOT_FOUND");
  await f.t.run(async ctx => {
    const grant = (await ctx.db.query("mcpGrants").first())!;
    await ctx.db.patch(grant._id, { boundary: { kind: "selected_people", personIds: [String(inside)] } });
  });
  const input = { ...f.args.input, personId: String(inside) };
  await expect(f.begin({ operationId: "outside-person", input: { ...input, additionalPersonIds: [f.args.input.personId] } })).rejects.toThrow("OUTSIDE_GRANT_BOUNDARY");
  expect(await f.begin({ operationId: "outside-media", input })).toMatchObject({ status: "pending_upload" });
  expect((await f.rows()).media.filter(row => row.vaultOwnerId === f.args.principal.subject)).toEqual([media]);

  await f.t.run(async ctx => {
    const grant = (await ctx.db.query("mcpGrants").first())!;
    await ctx.db.patch(grant._id, { boundary: { kind: "selected_people", personIds: [String(inside), f.args.input.personId] } });
  });
  expect(await f.begin({ operationId: "inside-media", input })).toMatchObject({ status: "deduplicated", mediaId: media._id });
  expect((await f.rows()).media.find(row => row._id === media._id)?.personIds).toEqual([f.args.input.personId, inside]);
});

test("a narrowed or revoked grant cannot replay a deduplicated receipt", async () => {
  const f = await fixture();
  const first = await f.begin();
  await f.put(first);
  await f.finish(first);
  const second = await f.t.run(async ctx => {
    const { _id, _creationTime, ...person } = (await ctx.db.query("persons").first())!;
    return ctx.db.insert("persons", person);
  });
  const request = { operationId: "synthetic-duplicate", input: { ...f.args.input, personId: String(second) } };
  expect(await f.begin(request)).toMatchObject({ status: "deduplicated" });
  await f.t.run(async ctx => {
    const grant = (await ctx.db.query("mcpGrants").first())!;
    await ctx.db.patch(grant._id, { boundary: { kind: "selected_people", personIds: [String(second)] } });
  });
  await expect(f.begin(request)).rejects.toThrow("NOT_FOUND");
  await f.t.run(async ctx => {
    const grant = (await ctx.db.query("mcpGrants").first())!;
    await ctx.db.patch(grant._id, { status: "revoked" });
  });
  await expect(f.begin(request)).rejects.toThrow("GRANT_REVOKED");
});

test.each([[74, undefined], [75, "warning"], [89, "warning"], [90, "critical"]] as const)(
  "begin and finish show storage warnings at %i%%", async (percentUsed, level) => {
    const f = await fixture(new TextEncoder().encode("A".repeat(percentUsed)));
    await f.t.run(ctx => ctx.db.insert("usageLimitSettings", {
      key: "site", enforcement: "on", backfillCompletedAt: 1, planStoredBytes: { free: 100 },
      updatedAt: 1, updatedBy: "synthetic",
    }));
    const began = await f.begin();
    expect((await f.put(began)).status).toBe(204);
    const finished = await f.finish(began);
    const replay = await f.finish(began);
    for (const reply of [began, finished, replay]) {
      expect(reply.storageWarning).toEqual(level ? {
        level, percentUsed, usedBytes: percentUsed, limitBytes: 100, remainingBytes: 100 - percentUsed,
        plan: "free", message: expect.any(String),
      } : undefined);
    }
  },
);

test("an approved original can be reused without expanding its reviewed associations", async () => {
  const f = await fixture();
  const first = await f.begin();
  await f.put(first);
  const finished = await f.finish(first);
  const addedPerson = await f.t.run(async ctx => {
    const media = (await ctx.db.query("media").first())!;
    await ctx.db.patch(media._id, { reviewStatus: "reviewed", rightsStatus: "owned", aiUseAllowed: true });
    const { _id, _creationTime, ...person } = (await ctx.db.query("persons").first())!;
    return ctx.db.insert("persons", person);
  });
  const firstLink = await f.begin({ operationId: "reuse-reviewed" });
  expect(firstLink).toMatchObject({ status: "deduplicated", sharedBlob: true });
  expect(firstLink.mediaId).not.toBe(finished.mediaId);
  const secondLink = await f.begin({ operationId: "new-reviewed-link", input: { ...f.args.input, personId: String(addedPerson) } });
  expect(secondLink).toMatchObject({ status: "deduplicated", sharedBlob: true });
  const { media } = await f.rows();
  expect(media[0]).toMatchObject({
    personIds: [f.args.input.personId], reviewStatus: "reviewed", aiUseAllowed: true,
  });
  expect(media.find(row => row._id === secondLink.mediaId)).toMatchObject({
    personIds: [addedPerson], reviewStatus: "unreviewed", aiUseAllowed: false, sharedBlobOfMediaId: finished.mediaId,
  });
});

async function photoFixture() {
  const photo = await sharp({
    create: { width: 15, height: 10, channels: 3, background: "#615921" },
  }).jpeg().withMetadata({ orientation: 3 }).toBuffer();
  const f = await fixture(new Uint8Array(photo), "image/jpeg");
  photoFetch.mockImplementation(async () => Uint8Array.from(photo).buffer);
  return f;
}

test.each([null, "application/octet-stream", "application/x-www-form-urlencoded; charset=utf-8", "image/jpeg; charset=binary"])(
  "relay accepts exact raw originals with %s", async header => {
    const f = await photoFixture();
    const r = await f.begin();
    const result = await f.t.fetch(new URL(r.upload.url).pathname, {
      method: "PUT", body: f.bytes, headers: header === null ? {} : { "Content-Type": header },
    });
    expect(result.status).toBe(204);
    expect(await f.control("upload_status", { uploadRef: r.uploadRef })).toMatchObject({
      state: "put_received_awaiting_finish", bytesReceived: f.bytes.length,
    });
    const finished = await f.finish(r);
    expect(finished.readBack).toMatchObject({
      verified: true, mediaId: finished.mediaId, personIds: [f.personId],
      original: { verified: true, retained: true, sha256: hash(f.bytes), sizeBytes: f.bytes.length },
      renditionState: "ready",
    });
    const media = (await f.rows()).media[0];
    expect(provider.objects.get(media.b2Original!.objectKey)?.bytes).toEqual(f.bytes);
    expect(media).toMatchObject({ uploadTransport: "relay_put", uploadClient: f.args.principal.clientId });
  },
);

test("a valid relay distinguishes length, type, hash, and expiry without exposing its credential", async () => {
  const f = await photoFixture();
  const r = await f.begin();
  const pathname = new URL(r.upload.url).pathname;
  const wrongDigest = f.bytes.slice();
  wrongDigest[wrongDigest.length - 1] ^= 1;
  const cases = [
    { bytes: f.bytes.subarray(0, -1), type: "image/jpeg", status: 400, code: "size_mismatch" },
    { bytes: f.bytes, type: "image/png", status: 415, code: "wrong_type" },
    { bytes: new Uint8Array(f.bytes.length), type: "application/octet-stream", status: 415, code: "wrong_type" },
    { bytes: wrongDigest, type: "application/octet-stream", status: 422, code: "bad_hash" },
  ];
  for (const { bytes, type, status, code } of cases) {
    const response = await f.t.fetch(pathname, { method: "PUT", body: bytes, headers: { "Content-Type": type } });
    expect(response.status).toBe(status);
    const payload = await response.text();
    expect(JSON.parse(payload)).toMatchObject({ ok: false, code });
    expect(payload).not.toContain(pathname.split("/").at(-1));
  }
  expect(provider.writes).toBe(0);
  expect(await f.control("upload_status", { uploadRef: r.uploadRef })).toMatchObject({ state: "receiving", bytesReceived: f.bytes.length });
  await expect(f.finish(r)).rejects.toThrow("UPLOAD_INCOMPLETE");
  vi.setSystemTime(r.upload.expiresAt + 1);
  expect(await (await f.put(r)).json()).toMatchObject({ code: "session_expired" });
  const unknown = await f.t.fetch(`${pathname}-bad`, { method: "PUT", body: f.bytes });
  expect(unknown.status).toBe(404);
});

test("finish infers the person and source, rejects target mismatch, and rechecks archived targets", async () => {
  const f = await photoFixture();
  const sourceId = await f.t.run(ctx => ctx.db.insert("sources", {
    vaultOwnerId: f.args.principal.subject, title: "Invented registry", type: "vital_record", createdAt: 0, updatedAt: 0,
  }));
  const r = await f.begin({ input: { ...f.args.input, sourceId } });
  expect((await f.put(r)).status).toBe(204);
  await expect(f.finish(r, { input: { uploadRef: r.uploadRef, personId: "wrong-person" } })).rejects.toThrow("UPLOAD_TARGET_MISMATCH");
  await expect(f.finish(r, { input: { uploadRef: r.uploadRef, sourceId: "wrong-source" } })).rejects.toThrow("UPLOAD_TARGET_MISMATCH");
  await f.t.run(ctx => ctx.db.patch(sourceId, { archivedAt: Date.now() }));
  await expect(f.finish(r)).rejects.toThrow("NOT_FOUND");
  await f.t.run(ctx => ctx.db.patch(sourceId, { archivedAt: undefined }));
  expect(await f.finish(r)).toMatchObject({ readBack: { verified: true, sourceId, personIds: [f.personId] } });
});

test("in-flight admission reclaims the oldest never-written reservation and keeps attempt meters", async () => {
  const f = await fixture();
  await f.t.run(ctx => ctx.db.insert("usageLimitSettings", {
    key: "site", enforcement: "on", backfillCompletedAt: 1, maxUploadsInFlight: 2, uploadsPerHour: 3,
    updatedAt: 1, updatedBy: "synthetic",
  }));
  const first = await f.begin();
  vi.setSystemTime(Date.now() + 100);
  const second = await f.begin({ operationId: "synthetic-second", requestHash: "second" });
  vi.setSystemTime(Date.now() + 100);
  const last = await f.begin({ operationId: "synthetic-third", requestHash: "third" });
  expect(last.status).toBe("pending_upload");
  expect(await f.control("upload_status", { uploadRef: first.uploadRef })).toMatchObject({ state: "superseded", bytesReceived: 0 });
  expect(await (await f.put(first)).json()).toMatchObject({ code: "session_superseded" });
  expect(await f.control("upload_status", { uploadRef: second.uploadRef })).toMatchObject({ state: "awaiting_bytes" });
  const next = await f.begin({ operationId: "synthetic-fourth", requestHash: "fourth" });
  expect(next.uploadRefusal).toMatchObject({ code: "USAGE_LIMIT_REACHED" });
  expect(await f.control("upload_status", { uploadRef: second.uploadRef })).toMatchObject({ state: "awaiting_bytes" });
  expect((await f.rows()).counters[0]).toMatchObject({ inFlight: 2, dayUploads: 3, hourUploads: 3, reservedBytes: 2 * f.bytes.length });
  expect(await f.control("cancel_upload", { uploadRef: second.uploadRef })).toMatchObject({ state: "canceled" });
  expect((await f.rows()).counters[0]).toMatchObject({ inFlight: 1, dayUploads: 3, hourUploads: 3 });
});

test("received, failed-body, and uncertain provider writes cannot be reclaimed under the cap", async () => {
  const f = await fixture();
  await f.t.run(ctx => ctx.db.insert("usageLimitSettings", {
    key: "site", enforcement: "on", backfillCompletedAt: 1, maxUploadsInFlight: 3,
    updatedAt: 1, updatedBy: "synthetic",
  }));
  const received = await f.begin();
  await f.put(received);
  const invalid = await f.begin({ operationId: "synthetic-invalid", requestHash: "invalid" });
  expect((await f.put(invalid, new Uint8Array(f.bytes.length).fill(65))).status).toBe(422);
  const uncertain = await f.begin({ operationId: "synthetic-uncertain", requestHash: "uncertain" });
  provider.mode = "after_error";
  expect((await f.put(uncertain)).status).toBe(503);
  expect(await f.control("upload_status", { uploadRef: uncertain.uploadRef })).toMatchObject({ state: "transfer_uncertain", bytesReceived: f.bytes.length });
  expect((await f.begin({ operationId: "synthetic-refused", requestHash: "refused" })).uploadRefusal).toMatchObject({ code: "USAGE_LIMIT_REACHED" });
  expect(await f.control("cancel_upload", { uploadRef: uncertain.uploadRef })).toMatchObject({ state: "canceled" });
  expect((await f.rows()).counters[0]).toMatchObject({ inFlight: 3 });
  vi.setSystemTime(uncertain.upload.expiresAt + 5 * 60_000 + 1);
  await f.t.action(api.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: uncertain.uploadRef });
  expect((await f.rows()).counters[0]).toMatchObject({ inFlight: 2 });
});

test("closing a partial batch reports each lane accurately and preserves previously attached evidence", async () => {
  const f = await fixture();
  const batchRef = "synthetic-close-batch";
  const requestHash = "batch-items";
  await f.t.mutation(api.mediaEvidenceControl.registerEvidenceUploadBatch, { ...f.identity, batchRef, requestHash, expected: 4 });
  const beginLane = (index: number) => f.begin({ batchRef, operationId: `${batchRef}:${index}`, requestHash: String(index) });
  const first = await beginLane(0);
  await f.put(first);
  await f.finish(first, { operationId: `${batchRef}:0` });
  const reused = await beginLane(1);
  expect(reused.status).toBe("deduplicated");
  const pending = await f.begin({
    batchRef, operationId: `${batchRef}:2`, requestHash: "2", input: { ...f.args.input, sha256: "a".repeat(64) },
  });
  const close = await f.control("close_batch", { batchRef });
  expect(close).toMatchObject({
    admissionClosed: true,
    counts: { expected: 4, committed: 1, received: 1, reused: 1, unfinished: 1, notStarted: 1 },
    items: [{ state: "committed" }, { state: "deduplicated" }, { state: "awaiting_bytes" }, { state: "not_started" }],
  });
  await expect(beginLane(3)).rejects.toThrow("UPLOAD_BATCH_CLOSED");
  expect(await f.control("close_batch", { uploadRef: pending.uploadRef })).toMatchObject({
    counts: { expected: 1, committed: 0, unfinished: 1 },
  });
  const canceled = await f.control("cancel_batch", { batchRef });
  expect(canceled.counts).toMatchObject({ expected: 4, committed: 1, reused: 1, canceled: 1, notStarted: 1, unfinished: 0 });
  expect(await f.control("cancel_batch", { batchRef })).toEqual(canceled);
  expect((await f.rows()).media).toHaveLength(1);
});

test.each(["chat_upload", "/mnt/data/scan.jpg", "sandbox:/mnt/data/scan.jpg", "file-abc", "http://photo.test/file", ""])(
  "a chat descriptor with %s hands off before quota and replays by file ID and type", async downloadUrl => {
    const f = await photoFixture();
    const args = { fileId: "synthetic-file-a", downloadUrl, contentType: "image/jpeg" };
    await expect(f.pull("chat-missing-bytes", args)).rejects.toThrow(/CHAT_ATTACHMENT_BYTES_UNAVAILABLE.*still needs to be attached/);
    await expect(f.pull("chat-missing-bytes", { ...args, fileId: "different-file" })).rejects.toThrow("OPERATION_CONFLICT");
    await expect(f.pull("chat-missing-bytes", { ...args, contentType: "image/png" })).rejects.toThrow("OPERATION_CONFLICT");
    await expect(f.pull("chat-missing-bytes", { ...args, mode: "fetch_url" })).rejects.toThrow("OPERATION_CONFLICT");
    expect(photoFetch).not.toHaveBeenCalled();
    expect(await f.rows()).toMatchObject({ holds: [], sessions: [], media: [] });
  },
);

test("chat attachment keeps exact bytes, accepts refreshed links, and deduplicates same-scope URL pulls", async () => {
  const f = await photoFixture();
  const downloadUrl = "https://photo.test/temporary?capability=synthetic";
  const first = await f.pull("chat-original", { fileId: "synthetic-file", downloadUrl, sha256: hash(f.bytes) });
  expect(first).toMatchObject({
    status: "pending_person_review",
    readBack: { verified: true, original: { verified: true, sha256: hash(f.bytes), sizeBytes: f.bytes.length } },
  });
  expect(JSON.stringify(first)).not.toContain(downloadUrl);
  expect(await f.pull("chat-original", {
    fileId: "synthetic-file", downloadUrl: "https://photos.test/refreshed", sha256: hash(f.bytes),
  })).toMatchObject({ mediaId: first.mediaId, replayed: true });
  expect(photoFetch).toHaveBeenCalledTimes(1);
  expect(await f.pull("different-url-operation", {
    mode: "fetch_url", downloadUrl: "https://photos.test/same-original",
  })).toMatchObject({ status: "deduplicated", mediaId: first.mediaId, readBack: { verified: true } });
  const rows = await f.rows();
  expect(rows.media).toHaveLength(1);
  expect(rows.media[0]).toMatchObject({ uploadTransport: "chat_attachment", uploadClient: f.args.principal.clientId });
  expect(provider.objects.get(rows.media[0].b2Original!.objectKey)?.bytes).toEqual(f.bytes);
  expect(rows.holds).toHaveLength(1);
});

test("URL pulls verify declared length and SHA and cannot reuse across selected-people or living-person boundaries", async () => {
  const f = await photoFixture();
  const downloadUrl = "https://photo.test/public.jpg";
  const source = { mode: "fetch_url", downloadUrl };
  await expect(f.pull("fetch-incorrect-hash", { ...source, sha256: "0".repeat(64) })).rejects.toThrow("BAD_HASH");
  await expect(f.pull("fetch-incorrect-size", { ...source, sizeBytes: 1 })).rejects.toThrow("SIZE_MISMATCH");
  expect((await f.rows()).holds).toHaveLength(0);
  const first = await f.pull("fetch-first", source);
  const [living, outsider] = await f.t.run(async ctx => {
    const { _id, _creationTime, ...person } = (await ctx.db.get(f.personId))!;
    return [await ctx.db.insert("persons", { ...person, living: true }), await ctx.db.insert("persons", person)];
  });
  const second = await f.pull("fetch-living", { ...source, target: { personId: living } });
  expect(second.mediaId).not.toBe(first.mediaId);
  const third = await f.pull("fetch-living-reuse", { ...source, target: { personId: living } });
  expect(third).toMatchObject({ status: "deduplicated", mediaId: second.mediaId });
  await f.t.run(ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", f.args.grantId)!, { boundary: { kind: "selected_people", personIds: [String(outsider)] } }));
  const selected = await f.pull("fetch-for-selected", { ...source, target: { personId: outsider } });
  expect(selected.status).toBe("pending_person_review");
  expect((await f.rows()).media).toHaveLength(3);
  expect((await f.rows()).media[0]).toMatchObject({ uploadTransport: "fetch_url", uploadClient: f.args.principal.clientId });
});

test("evidence listing continues beyond 24 results and refuses living, original and out-of-boundary thumbnails", async () => {
  const f = await photoFixture();
  const first = await f.pull("chat-thumb-photo", { fileId: "synthetic-thumb", downloadUrl: "https://photo.test/1" });
  const review = { reviewStatus: "reviewed", aiUseAllowed: true, rightsStatus: "owned" } as const;
  const [living, originalOnly, photo] = await f.t.run(async ctx => {
    const item = (await ctx.db.query("media").first())!;
    const { _id, _creationTime, ...fields } = item;
    await ctx.db.patch(item._id, review);
    const person = (await ctx.db.get(f.personId))!;
    const { _id: _person, _creationTime: _time, ...personFields } = person;
    const living = await ctx.db.insert("persons", { ...personFields, living: true });
    for (let index = 0; index < 26; index++) {
      await ctx.db.insert("media", { ...fields, ...review, title: `Synthetic photo ${index}` });
    }
    await ctx.db.insert("media", { ...fields, ...review, personIds: [f.personId, living] });
    const originalOnly = await ctx.db.insert("media", { ...fields, ...review, b2Renditions: undefined });
    return [living, originalOnly, item._id];
  });
  const page = (cursor?: string) => f.t.query(api.mcpEvidence.listEvidenceMedia, { ...f.identity, personId: f.personId, cursor });
  const start = await page();
  expect(start).toMatchObject({ totalCount: 29, nextCursor: expect.any(String) });
  const end = await page(start.nextCursor);
  expect(end).toMatchObject({ totalCount: 29, nextCursor: null });
  const all = [...start.items, ...end.items];
  expect(new Set(all.map(item => item.id)).size).toBe(29);
  expect(all.find(row => row.id === originalOnly).mainThumbUrl).toBeNull();
  expect(all.filter(row => row.mainThumbUrl)).toHaveLength(27);
  expect(all.find(row => row.id === first.mediaId).mainThumbUrl).toContain("rendition=tiny&cleaned=1");
  expect(await f.t.query(api.mcpEvidence.mainEvidenceThumbnails, { ...f.identity, personIds: [f.personId, living] })).toMatchObject({
    [f.personId]: expect.stringContaining("cleaned=1"),
  });
  expect(await f.t.query(api.vault.getOwnedMediaFile, { vaultOwnerId: f.args.principal.subject, mediaId: photo, cleanedThumbnail: true }))
    .toMatchObject({ mimeType: "image/webp" });
  await f.t.run(ctx => ctx.db.patch(f.personId, { livingStatusUnknown: true }));
  expect(await f.t.query(api.vault.getOwnedMediaFile, { vaultOwnerId: f.args.principal.subject, mediaId: photo, cleanedThumbnail: true })).toBeNull();
  await f.t.run(ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", f.args.grantId)!, { boundary: { kind: "selected_people", personIds: [String(f.personId)] } }));
  expect((await page()).totalCount).toBe(28);
  await expect(page(start.nextCursor)).rejects.toThrow("VALIDATION_ERROR");
  await f.t.run(async ctx => {
    for (const row of await ctx.db.query("media").collect()) {
      const membership = await ctx.db.query("mediaPeople").withIndex("by_media", q => q.eq("mediaId", row._id)).collect();
      for (const personId of row.personIds) {
        if (!membership.some(link => link.personId === personId)) await ctx.db.insert("mediaPeople", { mediaId: row._id, personId });
      }
    }
    await ctx.db.insert("searchBuildState", { table: "vaultCounts:v5", cursor: null, complete: true });
  });
  const projected = await page();
  expect(projected).toMatchObject({ totalCount: 28, nextCursor: expect.any(String) });
  const projectedEnd = await page(projected.nextCursor);
  expect(projectedEnd.nextCursor).toBeNull();
  expect(new Set([...projected.items, ...projectedEnd.items].map(item => item.id)).size).toBe(28);
});

test.each([
  { start: "2026-12-16T12:00:00Z", crossesMidnight: false },
  { start: "2026-12-16T23:59:00Z", crossesMidnight: true },
])("cancellation during a provider PUT blocks attachment and keeps its reservation until cleanup from $start", async ({ start, crossesMidnight }) => {
  vi.setSystemTime(new Date(start));
  const f = await fixture();
  const started = await f.begin();
  let release!: () => void;
  let entered!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const writing = new Promise<void>(resolve => { entered = resolve; });
  provider.gate = async () => { entered(); await wait; };
  const transfer = f.put(started);
  await writing;
  expect(await f.control("cancel_upload", { uploadRef: started.uploadRef })).toMatchObject({ state: "canceled" });
  release();
  expect((await transfer).status).toBe(410);
  await expect(f.finish(started)).rejects.toThrow("UPLOAD_EXPIRED");
  const pending = (await f.rows()).counters[0];
  expect(pending).toMatchObject({ dayUploads: 1, inFlight: 1, reservedBytes: f.bytes.length, storedBytes: 0 });
  if (crossesMidnight) {
    vi.setSystemTime(new Date("2026-12-17T00:00:00Z"));
    // Buckets roll lazily on read. Cleanup below performs the next persisted write.
    expect(rollBuckets((await f.rows()).counters[0], Date.now())).toMatchObject({
      dayKey: "2026-12-17", dayUploads: 0, inFlight: 1, reservedBytes: f.bytes.length, storedBytes: 0,
    });
  }
  expect(provider.objects.size).toBe(1);
  vi.setSystemTime(started.upload.expiresAt + 5 * 60_000 + 1);
  await f.t.action(api.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: started.uploadRef });
  expect((await f.rows()).counters[0]).toMatchObject({ inFlight: 0, reservedBytes: 0, dayUploads: crossesMidnight ? 0 : 1, storedBytes: 0 });
  expect(provider.objects.size).toBe(0);
});

test("simultaneous URL pulls commit a single scoped attachment", async () => {
  const f = await photoFixture();
  let release!: () => void;
  let both!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const writing = new Promise<void>(resolve => { both = resolve; });
  let arrivals = 0;
  provider.gate = async () => { if (++arrivals === 2) both(); await wait; };
  const source = { mode: "fetch_url", downloadUrl: "https://photo.test/original.jpg" };
  const one = f.pull("fetch-concurrent-one", source);
  const two = f.pull("fetch-concurrent-two", source);
  await writing;
  release();
  const results = await Promise.all([one, two]);
  expect(results.map(result => result.status).sort()).toEqual(["deduplicated", "pending_person_review"]);
  expect(results.every(result => result.mediaId === results[0].mediaId && result.readBack.verified)).toBe(true);
  expect((await f.rows()).media).toHaveLength(1);
  expect((await f.rows()).counters[0]).toMatchObject({ inFlight: 0, reservedBytes: 0 });
});

test("identical public photos remain independent across vault owners", async () => {
  const f = await photoFixture();
  const input = { mode: "fetch_url", downloadUrl: "https://photo.test/museum.jpg" };
  const original = await f.pull("first-vault-fetch", input);
  const principal = { ...f.args.principal, subject: "synthetic-other-vault" };
  const grantId = await seedGrant(f.t, {
    vaultOwnerId: principal.subject, clientId: principal.clientId, scopes: ["family_history:evidence:write"],
  });
  const personId = await f.t.run(async ctx => {
    const { _id, _creationTime, ...person } = (await ctx.db.get(f.personId))!;
    return ctx.db.insert("persons", { ...person, vaultOwnerId: principal.subject });
  });
  const other = await f.t.action(api.mediaEvidenceStorage.pullMcpEvidencePhoto, {
    principal, grantId, operationId: "second-vault-fetch", input: { ...input, title: "Other photo", target: { personId } },
  });
  expect(other.status).toBe("pending_person_review");
  expect(other.mediaId).not.toBe(original.mediaId);
  const a = (await f.rows()).media;
  expect(new Set(a.map(row => row.b2Original?.objectKey)).size).toBe(2);
  expect(a.every(row => row.sharedPoolBlobId === undefined)).toBe(true);
});

test("batch close cannot cancel a single upload whose operation ID looks like a batch lane", async () => {
  const f = await fixture();
  const batchRef = "synthetic-batch-conflict";
  const single = await f.begin({ operationId: `${batchRef}:0`, requestHash: "single-hash" });
  await f.t.mutation(api.mediaEvidenceControl.registerEvidenceUploadBatch, {
    ...f.identity, batchRef, requestHash: "batch-hash", expected: 1,
  });
  await expect(f.begin({ operationId: `${batchRef}:0`, requestHash: "single-hash", batchRef })).rejects.toThrow("OPERATION_CONFLICT");
  expect(await f.control("cancel_batch", { batchRef })).toMatchObject({
    counts: { expected: 1, canceled: 0, notStarted: 1 },
  });
  expect(await f.control("upload_status", { uploadRef: single.uploadRef })).toMatchObject({ state: "awaiting_bytes" });
});

test("a previously bound file ID cannot write changed bytes into the same pending upload", async () => {
  const f = await photoFixture();
  const args = { fileId: "synthetic-same-file", downloadUrl: "https://photo.test/one" };
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  provider.gate = async () => { entered(); await gate; };
  const first = f.pull("chat-file-changed-midflight", args);
  await started;
  const changed = f.bytes.slice();
  changed[changed.length - 1] ^= 1;
  photoFetch.mockResolvedValueOnce(changed.buffer);
  await expect(f.pull("chat-file-changed-midflight", { ...args, downloadUrl: "https://photo.test/refreshed" }))
    .rejects.toThrow("OPERATION_CONFLICT");
  release();
  expect(await first).toMatchObject({ readBack: { verified: true, original: { sha256: hash(f.bytes) } } });
});

test("upload status remains grant-bound after scope is narrowed", async () => {
  const f = await fixture();
  const r = await f.begin();
  await f.t.run(ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", f.args.grantId)!, {
    boundary: { kind: "selected_people", personIds: [] },
  }));
  await expect(f.control("upload_status", { uploadRef: r.uploadRef })).rejects.toThrow("OUTSIDE_GRANT_BOUNDARY");
  await expect(f.control("cancel_upload", { uploadRef: r.uploadRef })).rejects.toThrow("OUTSIDE_GRANT_BOUNDARY");
  expect((await f.put(r)).status).toBe(404);
});
