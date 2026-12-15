"use node";
import { evidenceStorageInput, uploadTransportValidator } from "./lib/evidenceStorageFields";
import { storageReceipt } from "./lib/mediaFootprint";
import { confidenceFields } from "./lib/validators";
import { normalizeAudioMime } from "./lib/media/audio";

/* eslint-disable @typescript-eslint/no-explicit-any -- Generated internal references are runtime-validated by Convex. */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { anyApi } from "convex/server";
import { ConvexError, v } from "convex/values";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import type { AiStorage } from "./lib/usageLimits/core";
import { compactStorage, storageWarningFor, type StorageWarning } from "../lib/mcp/storageWarning";
import type { UploadRefusal } from "../lib/media/uploadRefusal";
import {
  EvidenceB2Store,
  evidenceEnvironment,
  assertEvidenceBucketSeparation,
  isEvidenceB2AccessDenied,
  loadEvidenceB2Config,
  sha256Hex,
} from "../lib/media/evidenceB2";
import { finalizeEvidenceFile, verifyEvidenceImage, prepareEvidenceRenditions, writeEvidenceRenditions, makeWebsiteEvidenceCopies } from "../lib/media/evidenceFinalize";
import { AI_COPY_LONG_EDGE } from "./lib/mcpConnector/mediaRead";
import { internal } from "./_generated/api";
import { fetchPhotoBytes } from "../lib/media/evidencePhotoFetch";
import { hashMcpInput } from "../lib/mcp/contract";
import type { PoolCandidate } from "./sharedPool";
import { b2ObjectValidator } from "./lib/storageManagement";
import {
  EVIDENCE_LARGE_UPLOAD_TTL_SECONDS,
  EVIDENCE_PART_BYTES,
  EVIDENCE_UPLOAD_TTL_SECONDS,
  assertEvidenceUploadShape,
  evidenceUploadParts,
  isMultipartEvidenceUpload,
  isRenderedEvidenceImage,
  assertSha256,
  privateEvidenceObjectKey,
  sharedPoolEvidenceObjectKey,
  isSharedPoolEvidenceKey,
  type ExactEvidenceObject,
  WEBSITE_EVIDENCE_FILE_PATH,
  evidenceContentVersion,
  sniffEvidenceImage,
  sniffEvidenceFile,
  evidenceBytesMatchType,
  evidenceRelayContentType,
} from "../lib/media/evidenceStandard";

const internalApi = anyApi;

const principalValidator = v.object({
  issuer: v.string(),
  subject: v.string(),
  clientId: v.string(),
  scopes: v.array(v.string()),
});

const uploadInputValidator = v.object({
  ...confidenceFields,
  ...evidenceStorageInput,
  personId: v.string(),
  additionalPersonIds: v.optional(v.array(v.string())),
  sourceId: v.optional(v.string()),
  title: v.string(),
  description: v.optional(v.string()),
  fileName: v.string(),
  contentType: v.string(),
      audioKind: v.optional(v.union(v.literal("audio"),v.literal("voicenote"))),
  sizeBytes: v.number(),
  sha256: v.string(),
  fileModifiedTime: v.optional(v.string()),
  scanTime: v.optional(v.string()),
  inferredHistoricalEventDate: v.optional(v.string()),
});

function storage(): EvidenceB2Store {
  const privateConfig = loadEvidenceB2Config("private");
  const publicConfig = loadEvidenceB2Config("public");
  assertEvidenceBucketSeparation(privateConfig, publicConfig);
  return new EvidenceB2Store(privateConfig);
}

const STORAGE_PROBE_PREFIX = "codex-test:awf-media-provider:";

function evidenceStores(): Record<"private" | "public", EvidenceB2Store> {
  const privateConfig = loadEvidenceB2Config("private");
  const publicConfig = loadEvidenceB2Config("public");
  assertEvidenceBucketSeparation(privateConfig, publicConfig);
  return {
    private: new EvidenceB2Store(privateConfig),
    public: new EvidenceB2Store(publicConfig),
  };
}

async function verifyEvidenceStore(
  store: EvidenceB2Store,
  objectKey: string,
  bytes: Uint8Array,
): Promise<{ bucketClass: "private" | "public"; sizeBytes: number; sha256: string; cleanedUp: true }> {
  let versionId: string | undefined;
  try {
    const written = await store.put({ objectKey, bytes, contentType: "text/plain" });
    versionId = written.versionId;
    const head = await store.head(objectKey, versionId);
    const stored = await store.read(objectKey, versionId);
    const expectedSha256 = sha256Hex(bytes);
    if (head.sizeBytes !== bytes.byteLength || stored.byteLength !== bytes.byteLength) {
      throw new Error(`${store.config.bucketClass} B2 probe byte length changed.`);
    }
    if (written.sha256 !== expectedSha256 || sha256Hex(stored) !== expectedSha256) {
      throw new Error(`${store.config.bucketClass} B2 probe SHA-256 changed.`);
    }
    return {
      bucketClass: store.config.bucketClass,
      sizeBytes: stored.byteLength,
      sha256: expectedSha256,
      cleanedUp: true,
    };
  } finally {
    if (versionId) await store.deleteVersion(objectKey, versionId);
  }
}

async function verifyCredentialCannotListBucket(
  source: EvidenceB2Store,
  forbiddenBucket: string,
  prefix: string,
): Promise<true> {
  const forbidden = new EvidenceB2Store({ ...source.config, bucket: forbiddenBucket });
  try {
    await forbidden.countVersionEntries(prefix);
  } catch (error) {
    if (isEvidenceB2AccessDenied(error)) return true;
    throw error;
  }
  throw new Error(`${source.config.bucketClass} B2 credential unexpectedly listed the other bucket.`);
}

/**
 * Where an upload's bytes go: the Convex HTTP relay, which takes bodies up to
 * 20 MiB. The product hostname's own relay runs as a Vercel function and is
 * refused above about 4.5 MB, so it is no longer handed out.
 */
function relayOrigin(): string {
  const raw = process.env.CONVEX_SITE_URL?.trim();
  if (!raw) throw new Error("CONVEX_SITE_URL is not available to the upload relay.");
  const url = new URL(raw);
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if ((url.protocol !== "https:" && !local) || url.username || url.password || url.search || url.hash) {
    throw new Error("CONVEX_SITE_URL must be a plain HTTPS origin.");
  }
  return url.origin;
}

const UPLOAD_STORAGE_NOTE =
  "Vault usage includes held originals, tiny and medium WebP viewing copies, and in-flight upload holds. External originals retain only viewing copies. A deduplicated upload adds zero bytes.";

async function uploadStorage(ctx: ActionCtx, ownerId: string): Promise<{
  storage: Pick<AiStorage, "line"> & ReturnType<typeof compactStorage>; storageWarning?: StorageWarning; storageNote: string;
}> {
  const storage: AiStorage = await ctx.runQuery(internal.usageLimits.storageInternal, { ownerId });
  const storageWarning = storageWarningFor(storage);
  return { storage: { ...storage, ...compactStorage(storage) }, storageNote: UPLOAD_STORAGE_NOTE, ...(storageWarning ? { storageWarning } : {}) };
}

async function uploadRefused(ctx: ActionCtx, ownerId: string, uploadRefusal: UploadRefusal) {
  const { storage, storageWarning } = await uploadStorage(ctx, ownerId);
  return { uploadRefusal, storage, ...(storageWarning ? { storageWarning } : {}) };
}

type EvidenceAttachReadBack = { verified: false } | {
  verified: true; mediaId: string; personIds: string[]; sourceId?: string;
  original: { verified: boolean; retained: boolean; sha256?: string; sizeBytes: number; contentType: string };
  renditionState: string | null; reviewStatus: string | null;
};

async function withReadBack<T extends { mediaId: string }>(
  ctx: ActionCtx,
  args: { principal: { issuer: string; subject: string; clientId: string; scopes: string[] }; grantId?: string; operationId: string },
  receipt: T,
  expected?: { sha256: string; sourceId?: string },
) {
  const readBack: EvidenceAttachReadBack = await ctx.runQuery(internalApi.mediaEvidenceControl.evidenceAttachReadBack, {
    principal: args.principal, grantId: args.grantId, operationId: args.operationId, mediaId: receipt.mediaId,
    expectedSha256: expected?.sha256, sourceId: expected?.sourceId,
  });
  return { ...receipt, readBack };
}

const beginUploadArgs = {
  principal: principalValidator,
  grantId: v.optional(v.string()),
  operationId: v.string(),
  requestHash: v.string(),
  uploadTransport: v.optional(uploadTransportValidator),
  batchRef: v.optional(v.string()),
  input: uploadInputValidator,
};

export const beginMcpEvidenceUpload = internalAction({
  args: beginUploadArgs,
  handler: async (ctx, args) => {
    args.input.contentType = normalizeAudioMime(args.input.contentType) ?? args.input.contentType.toLowerCase();
    assertEvidenceUploadShape(args.input.contentType, args.input.sizeBytes, Number.MAX_SAFE_INTEGER);
    args.input.sha256 = assertSha256(args.input.sha256);
    if (!args.input.title.trim() || args.input.title.length > 200) throw new Error("Evidence title is invalid.");
    if (!args.input.fileName.trim() || args.input.fileName.length > 240) throw new Error("Evidence file name is invalid.");
    const environment = evidenceEnvironment();
    const uploadRef = `family_evidence_${randomUUID()}`;
    const relayToken = randomBytes(32).toString("base64url");
    const multipart = isMultipartEvidenceUpload(args.input.sizeBytes);
    const expiresAt = Date.now()
      + (multipart ? EVIDENCE_LARGE_UPLOAD_TTL_SECONDS : EVIDENCE_UPLOAD_TTL_SECONDS) * 1000;
    let planned = await ctx.runMutation(internalApi.mediaEvidenceControl.planMcpEvidenceUpload, {
      ...args,
      uploadRef,
      relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
      objectKey: privateEvidenceObjectKey(environment, uploadRef, "original"),
      expiresAt,
    });
    if ("refusal" in planned) return uploadRefused(ctx, args.principal.subject.trim(), planned.refusal);
    if (planned.state === "registered_external") {
      return withReadBack(ctx, args, {
        status: "registered_external" as const, state: "registered_external" as const, mediaId: String(planned.mediaId),
        storageMode: "external_original" as const, replayed: planned.replayed,
        stored: storageReceipt(0, 0, args.input.sizeBytes),
        ...await uploadStorage(ctx, args.principal.subject.trim()),
      }, args.input);
    }
    if (planned.state === "deduplicated") {
      return withReadBack(ctx, args, {
        status: "deduplicated" as const,
        mediaId: String(planned.mediaId),
        deduplicated: true as const,
        linkedPersonIds: planned.linkedPersonIds,
        ...(planned.sharedBlob ? { sharedBlob: true } : {}),
        ...(planned.savedBytes !== undefined ? { savedBytes: planned.savedBytes } : {}),
        stored: storageReceipt(0, 0, planned.externalOriginalBytes),
        replayed: planned.replayed,
        ...await uploadStorage(ctx, args.principal.subject.trim()),
      }, args.input);
    }
    if (planned.state === "ready") {
      return withReadBack(ctx, args, {
        status: planned.reusedAttachment ? "deduplicated" as const : planned.autoAccepted ? "ai_accepted" as const : "pending_person_review" as const,
        uploadRef: planned.uploadRef,
        mediaId: String(planned.mediaId),
        replayed: true,
        ...await uploadStorage(ctx, args.principal.subject.trim()),
        reviewAuthority: "person_only" as const,
      }, args.input);
    }
    const store = storage();
    if (planned.state === "recovery") {
      const recovery = planned;
      let visible = false;
      try {
        const head = await store.head(recovery.objectKey);
        if (head.sizeBytes === recovery.sizeBytes && head.contentType.toLowerCase() === recovery.contentType.toLowerCase()) {
          const read = await store.digest(recovery.objectKey, head.versionId);
          visible = read.sizeBytes === recovery.sizeBytes && read.sha256 === args.input.sha256;
        }
      } catch { /* An uncertain or missing original must never be written again. */ }
      if (visible && await ctx.runMutation(internalApi.mediaEvidenceControl.adoptEvidencePut, {
        principal: args.principal, grantId: args.grantId, uploadRef: recovery.uploadRef,
        operationId: args.operationId, requestHash: args.requestHash,
      })) {
        planned = await ctx.runMutation(internalApi.mediaEvidenceControl.planMcpEvidenceUpload, {
          ...args, uploadRef, relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
          objectKey: recovery.objectKey, expiresAt,
        });
      } else {
        const refusal = await ctx.runQuery(internalApi.mediaEvidenceControl.recoveryRefusal, {
          principal: args.principal, grantId: args.grantId, uploadRef: recovery.uploadRef,
        });
        if (!refusal) return ctx.runAction(internalApi.mediaEvidenceStorage.beginMcpEvidenceUpload, args);
        return uploadRefused(ctx, args.principal.subject.trim(), refusal);
      }
    }
    if (args.uploadTransport === "chat_attachment" || args.uploadTransport === "fetch_url") {
      return {
        status: "pending_pull" as const, uploadRef: planned.uploadRef as string, objectKey: planned.objectKey as string,
        relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
        alreadyUploaded: planned.alreadyUploaded === true,
      };
    }
    const url = `${relayOrigin()}/evidence-upload/${encodeURIComponent(planned.uploadRef)}/${relayToken}`;
    if (multipart) {
      let uploadId = planned.multipartUploadId as string | undefined;
      if (!uploadId) {
        const created = await store.createMultipart({ objectKey: planned.objectKey, contentType: planned.contentType });
        const attached = await ctx.runMutation(internalApi.mediaEvidenceControl.attachMultipartUpload, {
          uploadRef: planned.uploadRef,
          principal: args.principal, grantId: args.grantId,
          multipartUploadId: created,
          partSizeBytes: EVIDENCE_PART_BYTES,
        }).catch(() => null);
        uploadId = attached?.multipartUploadId;
        if (uploadId !== created) {
          // Another begin for this same operation won the race; drop ours.
          try { await store.abortMultipart(planned.objectKey, created); } catch { /* cleanup retries */ }
        }
        if (!uploadId) throw new Error("Evidence upload session is no longer active.");
      }
      const parts = evidenceUploadParts(planned.sizeBytes, EVIDENCE_PART_BYTES);
      return {
        status: "pending_upload" as const,
        storageMode: planned.storageMode ?? "vault_original",
        ...await uploadStorage(ctx, args.principal.subject.trim()),
        uploadRef: planned.uploadRef,
        upload: {
          method: "PUT" as const,
          mode: "parts" as const,
          contentType: planned.contentType,
          sizeBytes: planned.sizeBytes,
          sha256: planned.sha256,
          expiresAt: planned.expiresAt,
          partSizeBytes: EVIDENCE_PART_BYTES,
          parts: parts.map((part) => ({ ...part, url: `${url}/${part.partNumber}` })),
          howTo: "PUT each part's bytes (offset to offset+sizeBytes of the file) to its url with the same Content-Type. Parts may go in any order and a failed part can be re-sent. Then call finish.",
        },
        next: {
          tool: "family_history_finish_evidence_upload",
          operationId: args.operationId,
          uploadRef: planned.uploadRef,
        },
        replayed: planned.replayed,
        privacy: "private_unreviewed" as const,
      };
    }
    return {
      status: "pending_upload" as const,
        storageMode: planned.storageMode ?? "vault_original",
      ...await uploadStorage(ctx, args.principal.subject.trim()),
      uploadRef: planned.uploadRef,
      upload: {
        method: "PUT" as const,
        url,
        alreadyUploaded: planned.alreadyUploaded ?? false,
        contentType: planned.contentType,
        sizeBytes: planned.sizeBytes,
        sha256: planned.sha256,
        expiresAt: planned.expiresAt,
      },
      next: {
        tool: "family_history_finish_evidence_upload",
        operationId: args.operationId,
        uploadRef: planned.uploadRef,
      },
      replayed: planned.replayed,
      privacy: "private_unreviewed" as const,
    };
  },
});

/** Returns a one-use forwarding credential, never provider coordinates. */
export const authorizeMcpEvidenceRelay = action({
  args: { uploadRef: v.string(), relayToken: v.string(), imageOnly: v.optional(v.literal(true)) },
  handler: async (ctx, args) => {
    const relayToken = randomBytes(32).toString("base64url");
    const lookup = { uploadRef: args.uploadRef, relayTokenHash: sha256Hex(new TextEncoder().encode(args.relayToken)) };
    try {
      await ctx.runMutation(internal.mediaEvidenceControl.delegateEvidencePut, {
        ...lookup, imageOnly: args.imageOnly, nextTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
      });
    } catch (error) {
      const ended = await ctx.runQuery(internal.mediaEvidenceControl.evidenceRelayEnd, lookup);
      if (ended) throw new ConvexError({ code: ended });
      if (/MCP_FAMILY_HISTORY_ERROR:|Upload authorization not found/.test(String(error))) {
        throw new ConvexError({ code: "not_found" });
      }
      throw new ConvexError({ code: "upload_unavailable" });
    }
    return { relayToken };
  },
});

/** Called after the relay verifies the capability, length, and available hashes. */
export const signClaimedEvidenceRelay = internalAction({
  args: { uploadRef: v.string(), relayTokenHash: v.string(), partNumber: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ url: string; alreadyStored?: true } | null> => {
    const relay = await ctx.runQuery(internal.mediaEvidenceControl.claimedEvidenceRelay, args);
    if (!relay) return null;
    const store = storage();
    if (relay.multipartUploadId) {
      const part = evidenceUploadParts(relay.declaredSizeBytes, relay.partSizeBytes)
        .find(candidate => candidate.partNumber === args.partNumber);
      if (!part) return null;
      return { url: await store.signUploadPart({
        objectKey: relay.objectKey, uploadId: relay.multipartUploadId, partNumber: part.partNumber,
        contentLength: part.sizeBytes, expiresAt: relay.expiresAt,
      }) };
    }
    if (relay.putUncertain) {
      const head = await store.head(relay.objectKey);
      if (head.sizeBytes !== relay.declaredSizeBytes || head.contentType !== relay.declaredContentType) return null;
      const read = await store.digest(relay.objectKey, head.versionId);
      if (read.sha256 !== relay.expectedSha256 || read.sizeBytes !== relay.declaredSizeBytes) return null;
      return { url: "", alreadyStored: true };
    }
    return { url: await store.signPut({
      objectKey: relay.objectKey, contentType: relay.declaredContentType,
      contentLength: relay.declaredSizeBytes, expiresAt: relay.expiresAt,
    }) };
  },
});

/**
 * Production-safe provider proof for operators. It writes only an explicit
 * synthetic marker, verifies the exact version and bytes in both configured
 * buckets, and removes each version before returning.
 */
export const verifyEvidenceStorageProvider = internalAction({
  args: { runKey: v.string() },
  handler: async (_ctx, args) => {
    if (!args.runKey.startsWith(STORAGE_PROBE_PREFIX) || args.runKey.length > 120) {
      throw new Error(`Storage probe runKey must start with ${STORAGE_PROBE_PREFIX}`);
    }
    const stores = evidenceStores();
    const probeId = randomUUID();
    const bytes = new TextEncoder().encode(
      `[SYNTHETIC STORAGE PROBE - SAFE TO DELETE]\n${args.runKey}\n${probeId}\n`,
    );
    const objectRoot = `${stores.private.config.environment}/operational-probes/${probeId}`;
    const results = [];
    for (const bucketClass of ["private", "public"] as const) {
      results.push(await verifyEvidenceStore(
        stores[bucketClass],
        `${objectRoot}/${bucketClass}.txt`,
        bytes,
      ));
    }
    const residueCounts = {
      private: await stores.private.countVersionEntries(objectRoot),
      public: await stores.public.countVersionEntries(objectRoot),
    };
    if (residueCounts.private !== 0 || residueCounts.public !== 0) {
      throw new Error("B2 probe cleanup left a marked synthetic version.");
    }
    const credentialIsolationVerified = {
      privateCannotListPublic: await verifyCredentialCannotListBucket(
        stores.private,
        stores.public.config.bucket,
        objectRoot,
      ),
      publicCannotListPrivate: await verifyCredentialCannotListBucket(
        stores.public,
        stores.private.config.bucket,
        objectRoot,
      ),
    };
    return {
      ok: true as const,
      environment: stores.private.config.environment,
      bucketSeparationVerified: stores.private.config.bucket !== stores.public.config.bucket,
      credentialIsolationVerified,
      residueCounts,
      results,
    };
  },
});

/**
 * Sign the exact version selected by the live evidence query. This URL is
 * consumed by the transport and never enters a tool result.
 */
export const signMcpEvidenceRead = internalAction({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    mediaId: v.string(),
    slot: v.optional(v.union(v.literal("medium"), v.literal("tiny"), v.literal("original"))),
    expectedVersion: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{
    url: string; id: string; kind: string; title: string; mimeType: string; sizeBytes: number;
  }> => {
    const batch = await ctx.runQuery(internal.mcpEvidence.getEvidenceBatch, {
      principal: args.principal,
      grantId: args.grantId,
      items: [{ kind: "media", id: args.mediaId }],
    });
    const item = batch.b2Stored.find(candidate => candidate.id === args.mediaId);
    const manifest = (args.slot ? item?.copies.find(copy => copy.slot === args.slot) : item?.copies[0])?.file;
    if (!item || !manifest || (args.expectedVersion !== undefined && args.expectedVersion !== evidenceContentVersion(manifest))) {
      throw new Error("Evidence is not available to this connection.");
    }
    const store = storage();
    if (manifest.bucketClass !== "private" || manifest.bucketName !== store.config.bucket) {
      throw new Error("Evidence manifest does not match the private store.");
    }
    return { url: await store.signGet(manifest.objectKey, manifest.versionId), id: item.id, kind: item.kind,
      title: item.title, mimeType: manifest.contentType, sizeBytes: manifest.sizeBytes };
  },
});

export const renderWebsitePhotoCopies = internalAction({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    mediaId: v.id("media"),
    originalId: v.id("_storage"),
    expectedSizeBytes: v.number(),
  },
  handler: async (ctx, { expectedSizeBytes, ...args }): Promise<{ medium: ArrayBuffer; tiny: ArrayBuffer } | null> => {
    const source = await ctx.runQuery(internal.mcpEvidence.authorizeWebsitePhoto, args);
    if (!source || source.sizeBytes !== expectedSizeBytes) return null;
    const blob = await ctx.storage.get(args.originalId);
    if (!blob || blob.size !== source.sizeBytes) return null;
    const original = new Uint8Array(await blob.arrayBuffer());
    const current = await ctx.runQuery(internal.mcpEvidence.authorizeWebsitePhoto, args);
    if (!current || current.mimeType !== source.mimeType || current.sizeBytes !== source.sizeBytes) return null;
    const copies = await makeWebsiteEvidenceCopies(original, source.mimeType, AI_COPY_LONG_EDGE);
    return await ctx.runQuery(internal.mcpEvidence.authorizeWebsitePhoto, args) ? copies : null;
  },
});

/** Used only by the pass-through endpoint after it resolves a live capability. */
export const signEvidenceOriginal = internalAction({
  args: { bucketName: v.string(), objectKey: v.string(), versionId: v.string() },
  handler: async (_ctx, args) => {
    const store = storage();
    if (args.bucketName !== store.config.bucket) throw new Error("Evidence is unavailable.");
    return await store.signGet(args.objectKey, args.versionId, 60);
  },
});

function uploadReviewFields(autoAccepted: boolean) {
  return {
    status: autoAccepted ? "ai_accepted" as const : "pending_person_review" as const,
    privacy: autoAccepted ? "family_review" as const : "private" as const,
    reviewStatus: autoAccepted ? "ai_accepted" as const : "unreviewed" as const,
    rightsStatus: "unknown" as const,
    aiUseAllowed: false,
    ...(autoAccepted ? { cleanedCopyReadback: true } : {}),
    next: autoAccepted
      ? "Use family_history_get_evidence for the cleaned copy if this connection can read evidence. Original bytes and metadata still require review."
      : "The person reviews the source, rights and people before allowing later AI reads.",
  };
}

function transcriptionReceipt(row: { sourceContentId?: string; textTruncated?: true }) {
  return row.sourceContentId ? {
    autoTranscribed: true as const, sourceContentId: row.sourceContentId,
    ...(row.textTruncated ? { textTruncated: true as const } : {}),
  } : {};
}

async function writePoolOriginal(
  store: EvidenceB2Store, original: ExactEvidenceObject, originalBytes?: Uint8Array,
): Promise<ExactEvidenceObject> {
  const objectKey = sharedPoolEvidenceObjectKey(store.config.environment, original.sha256, "original");
  if (originalBytes || !isMultipartEvidenceUpload(original.sizeBytes)) {
    const bytes = originalBytes ?? await store.read(original.objectKey, original.versionId);
    if (bytes.byteLength !== original.sizeBytes || sha256Hex(bytes) !== original.sha256) {
      throw new Error("Evidence bytes changed after verification.");
    }
    const stored = await store.put({ objectKey, bytes, contentType: original.contentType });
    if (stored.sha256 !== original.sha256) throw new Error("The shared original did not preserve its SHA-256.");
    return { ...original, objectKey, versionId: stored.versionId };
  }
  // Large files are already stream-verified. Copy only this uploader's exact
  // staged version without allocating the original's full size in Node.
  const copied = await store.copyVerifiedVersion(original.objectKey, original.versionId, objectKey, original.contentType);
  const head = await store.head(objectKey, copied.versionId);
  if (head.versionId !== copied.versionId || head.sizeBytes !== original.sizeBytes ||
      head.contentType.toLowerCase() !== original.contentType) throw new Error("The copied original did not match.");
  if (!copied.sourceVersionConfirmed && (await store.digest(objectKey, copied.versionId)).sha256 !== original.sha256) {
    throw new Error("The copied original did not preserve its SHA-256.");
  }
  return { ...original, objectKey, versionId: copied.versionId };
}

const POOL_SAFE_AGE = 15 * 60_000;

export const sweepUnattachedPoolVersions = internalAction({
  args: {
    sha256: v.string(), owner: v.string(), cutoff: v.number(),
    keyMarker: v.optional(v.string()), versionMarker: v.optional(v.string()), attempt: v.optional(v.number()),
    sweepId: v.optional(v.id("poolVersionSweeps")),
  },
  handler: async (ctx, args): Promise<void> => {
    const sha256 = assertSha256(args.sha256);
    try {
      const store = storage();
      const prefix = sharedPoolEvidenceObjectKey(store.config.environment, sha256, "original").replace(/original$/, "");
      const page = await store.versionPage(prefix, args.keyMarker, args.versionMarker);
      const objects = page.versions.filter(version => version.writtenAt < args.cutoff &&
        version.objectKey.startsWith(prefix) && isSharedPoolEvidenceKey(version.objectKey)).map(version => ({
        bucketName: store.config.bucket, bucketClass: "private" as const,
        objectKey: version.objectKey, versionId: version.versionId,
        sizeBytes: version.sizeBytes, sha256, contentType: "application/octet-stream",
        metadataClean: false, verifiedAt: new Date(version.writtenAt).toISOString(),
      }));
      await ctx.runMutation(internal.sharedPool.discardUnattachedVersions, { owner: args.owner, objects });
      if (page.next) await ctx.scheduler.runAfter(0, internal.mediaEvidenceStorage.sweepUnattachedPoolVersions, {
        ...args, ...page.next, attempt: 0,
      });
      else if (args.sweepId) await ctx.runMutation(internal.sharedPool.completeVersionSweep, { sweepId: args.sweepId });
    } catch {
      if ((args.attempt ?? 0) < 7) await ctx.scheduler.runAfter(POOL_SAFE_AGE,
        internal.mediaEvidenceStorage.sweepUnattachedPoolVersions, { ...args, attempt: (args.attempt ?? 0) + 1 });
    }
  },
});

type FinishResponse = Awaited<ReturnType<typeof uploadRefused>> |
  (Omit<ReturnType<typeof uploadReviewFields>, "status"> & ReturnType<typeof transcriptionReceipt> &
    Awaited<ReturnType<typeof uploadStorage>> & {
      status: "ai_accepted" | "pending_person_review" | "deduplicated";
      mediaId: string;
      uploadRef: string;
      replayed: boolean;
      readBack: EvidenceAttachReadBack;
      stored?: ReturnType<typeof storageReceipt>;
      metadata?: {
        cameraCaptureTime: string | null;
        hasPrivateGpsProposal: boolean;
        gpsAssociation: string | null;
        gpsDisclosurePrecision: string | null;
      };
      original?: { contentType: string; sizeBytes: number; keptExact: true };
    });

export const finishMcpEvidenceUpload = internalAction({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    operationId: v.string(),
    requestHash: v.string(),
    input: v.object({
      uploadRef: v.string(), personId: v.optional(v.string()), sourceId: v.optional(v.string()),
      additionalPersonIds: v.optional(v.array(v.string())),
    }),
  },
  handler: async (ctx, args): Promise<FinishResponse> => {
    void args.requestHash;
    const session = await ctx.runMutation(internalApi.mediaEvidenceControl.claimSessionForFinish, {
      principal: args.principal,
      grantId: args.grantId,
      ...args.input,
      operationId: args.operationId,
    });
    if (session.state === "ready" && session.mediaId) {
      return withReadBack(ctx, args, {
        ...uploadReviewFields(session.autoAccepted === true),
        ...(session.reusedAttachment ? { status: "deduplicated" as const } : {}),
        mediaId: String(session.mediaId),
        uploadRef: session.ref,
        replayed: true,
        ...transcriptionReceipt(session),
        stored: session.stored,
        ...await uploadStorage(ctx, args.principal.subject.trim()),
      });
    }
    const store = storage();
    try {
      if (session.multipartUploadId) {
        try {
          await store.completeMultipart({
            objectKey: session.objectKey,
            uploadId: session.multipartUploadId,
            parts: session.parts ?? [],
          });
        } catch (error) {
          // A retry after an earlier finish already joined the parts finds no
          // open upload; the exact-version checks below decide either way.
          if ((error as { name?: string })?.name !== "NoSuchUpload") throw error;
        }
      }
      const verificationInput = {
        store, uploadRef: session.ref, objectKey: session.objectKey,
        declaredContentType: session.declaredContentType, declaredSizeBytes: session.declaredSizeBytes,
        expectedSha256: session.expectedSha256, fileModifiedTime: session.fileModifiedTime,
        scanTime: session.scanTime, inferredHistoricalEventDate: session.inferredHistoricalEventDate,
      };
      const image = isRenderedEvidenceImage(session.declaredContentType) ? await verifyEvidenceImage(verificationInput) : null;
      const file = image ? null : await finalizeEvidenceFile({
        ...verificationInput, audioKind: session.audioKind,
        maxVoiceNoteSeconds: (await ctx.runQuery(internalApi.usageLimits.audioPolicy, { ownerId: session.vaultOwnerId })).maxVoiceNoteSeconds,
      });
      const verified = (image ?? file)!;
      const { original, metadataProposal } = verified;
      const needsOriginal = session.resolvedStorageMode !== "external_original";
      const scoped = session.uploadTransport === "chat_attachment" || session.uploadTransport === "fetch_url";
      const candidate: PoolCandidate = scoped ? { kind: "unique" } : await ctx.runQuery(internal.sharedPool.lookupPoolCandidate, {
        vaultOwnerId: session.vaultOwnerId, sha256: original.sha256, sizeBytes: original.sizeBytes,
        contentType: original.contentType, needsOriginal, needsRenditions: !!image,
      });
      // Rendering remains local to this upload even on hits. Matching the exact
      // rendition bytes keeps quota receipts and delivered copies stable across encoder changes.
      const prepared = image ? await prepareEvidenceRenditions(verificationInput, image.originalBytes) : undefined;
      const renditionDigests = prepared ? {
        tiny: sha256Hex(prepared.tiny.bytes), medium: sha256Hex(prepared.medium.bytes),
      } : undefined;
      const commitArgs = {
        principal: args.principal, grantId: args.grantId, uploadRef: session.ref,
        original, metadataProposal, decodedText: file?.decodedText,
      };
      const environment = store.config.environment;
      async function tryPool(candidate: PoolCandidate, unused?: Awaited<ReturnType<typeof writeEvidenceRenditions>>) {
        if (candidate.kind === "unique") return;
        const fallback = { tiny: unused?.tiny, medium: unused?.medium };
        if (candidate.kind === "pool_hit") {
          return await ctx.runMutation(internal.mediaEvidenceControl.commitMcpEvidenceUpload, {
            ...commitArgs, ...fallback, pool: { environment, renditionDigests },
          });
        }
        const written: ExactEvidenceObject[] = [];
        try {
          // Register a sweep before any provider write. It can recover both a
          // lost write receipt and an action killed mid-promotion.
          await ctx.runMutation(internal.sharedPool.scheduleVersionSweep, {
            sha256: original.sha256, owner: session.vaultOwnerId,
          });
          const poolOriginal = needsOriginal && !candidate.poolBlob?.b2Original
            ? await writePoolOriginal(store, original, image?.originalBytes) : undefined;
          if (poolOriginal) written.push(poolOriginal);
          const renditions = prepared && !candidate.poolBlob?.b2Renditions
            ? await writeEvidenceRenditions(verificationInput, original, prepared, slot => sharedPoolEvidenceObjectKey(environment, original.sha256, slot))
            : undefined;
          if (renditions) written.push(renditions.tiny, renditions.medium);
          return await ctx.runMutation(internal.mediaEvidenceControl.commitMcpEvidenceUpload, {
            ...commitArgs, ...fallback, pool: { environment, peerMediaId: candidate.peerMediaId, original: poolOriginal, renditions, renditionDigests },
          });
        } catch {
          // A pool optimization can fall back to the ordinary upload. The
          // commit is replay-safe if a successful response was lost.
          return undefined;
        } finally {
          if (written.length) {
            await ctx.runMutation(internal.sharedPool.discardUnattachedVersions, {
              owner: session.vaultOwnerId, objects: written,
            }).catch(() => undefined);
          }
        }
      }
      let committed = await tryPool(candidate);
      let renditions: Awaited<ReturnType<typeof writeEvidenceRenditions>> | undefined;
      if (!committed || committed.poolUnavailable) {
        renditions = prepared ? await writeEvidenceRenditions(verificationInput, original, prepared) : undefined;
        const standard = { ...commitArgs, tiny: renditions?.tiny, medium: renditions?.medium };
        committed = await ctx.runMutation(internal.mediaEvidenceControl.commitMcpEvidenceUpload, {
          ...standard, recheckPool: !scoped && candidate.kind === "unique" ? true : undefined,
        });
        if (committed.retryPool) {
          const pooled = await tryPool(committed.retryPool, renditions);
          if (!pooled || pooled.poolUnavailable) {
            committed = await ctx.runMutation(internal.mediaEvidenceControl.commitMcpEvidenceUpload, standard);
          } else {
            committed = pooled;
            if (!pooled.refusal) renditions = undefined;
          }
        }
      }
      if (committed.poolUnavailable || committed.retryPool) throw new Error("Unable to commit evidence.");
      if (committed.refusal) {
        await ctx.runMutation(internal.mediaEvidenceControl.markUploadFailed, {
          vaultOwnerId: session.vaultOwnerId, uploadRef: session.ref, failureCode: committed.refusal.code,
          unattachedCopies: renditions && [renditions.tiny, renditions.medium],
        });
        const response = await uploadRefused(ctx, session.vaultOwnerId, committed.refusal);
        await ctx.scheduler.runAfter(0, internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: session.ref });
        return response;
      }
      if (committed.stagedOriginalVersionId) {
        await removeStagedOriginal(ctx, store, session.ref, session.objectKey, committed.stagedOriginalVersionId).catch(() => undefined);
      }
      await ctx.scheduler.runAt(session.expiresAt + 5 * 60_000,
        internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: session.ref });
      return withReadBack(ctx, args, {
        ...uploadReviewFields(committed.autoAccepted === true),
        ...(committed.reusedAttachment ? { status: "deduplicated" as const } : {}),
        mediaId: String(committed.mediaId),
        uploadRef: session.ref,
        replayed: committed.replayed,
        ...transcriptionReceipt(committed),
        stored: committed.stored,
        ...await uploadStorage(ctx, session.vaultOwnerId),
        ...(image ? {
          metadata: {
            cameraCaptureTime: metadataProposal.temporal.cameraCaptureTime ?? null,
            hasPrivateGpsProposal: Boolean(metadataProposal.location),
            gpsAssociation: metadataProposal.location?.association ?? null,
            gpsDisclosurePrecision: metadataProposal.location?.disclosurePrecision ?? null,
          },
        } : { original: { contentType: original.contentType, sizeBytes: original.sizeBytes, keptExact: true as const } }),
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes("MCP_FAMILY_HISTORY_ERROR:")) throw error;
      const orphanedBytes=(error as {orphanedBytes?:number})?.orphanedBytes;
      if(orphanedBytes) await ctx.runMutation(internalApi.mediaEvidenceControl.recordOrphanedCopies,{uploadRef:session.ref,bytes:orphanedBytes});
      const message = error instanceof Error ? error.message : String(error);
      const terminal = /INVALID_AUDIO_CONTAINER|UNSUPPORTED_AUDIO_TYPE|AUDIO_HAS_VIDEO|AUDIO_TOO_LONG|FILE_TOO_LARGE|USAGE_LIMIT_REACHED|usage_limit_reached|SHA-256|byte length changed|stored content type changed|bytes do not match|unsupported image|decode|retained embedded metadata|declared file type/i.test(message);
      if (terminal) {
        await ctx.runMutation(internalApi.mediaEvidenceControl.markUploadFailed, {
          vaultOwnerId: session.vaultOwnerId,
          uploadRef: session.ref,
          failureCode: /USAGE_LIMIT_REACHED|usage_limit_reached/.test(message)?"USAGE_LIMIT_REACHED": /FILE_TOO_LARGE/.test(message)?"FILE_TOO_LARGE":"verification_failed",
        });
      } else {
        // Provider/network/rendition writes can be retried with the same
        // operation and object. Exact versions written by a partial rendition
        // attempt were already handled by the rendition writer.
        await ctx.runMutation(internalApi.mediaEvidenceControl.releaseUploadForRetry, {
          vaultOwnerId: session.vaultOwnerId,
          uploadRef: session.ref,
        });
      }
      await ctx.scheduler.runAt(
        terminal ? Date.now() : session.expiresAt + 5 * 60_000,
        internalApi.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
        { uploadRef: session.ref },
      );
      if ((error as {data?:{code?:string}})?.data?.code?.match(/^(INVALID_AUDIO_CONTAINER|UNSUPPORTED_AUDIO_TYPE|AUDIO_HAS_VIDEO|AUDIO_TOO_LONG)$/)) return uploadRefused(ctx, session.vaultOwnerId, (error as {data: UploadRefusal}).data);
      throw error;
    }
  },
});

async function removeStagedOriginal(ctx: ActionCtx, store: EvidenceB2Store, uploadRef: string, objectKey: string, versionId: string) {
  if (await ctx.runQuery(internal.mediaEvidenceControl.hasProtectedObjectVersion, { bucketName: store.config.bucket, objectKey, versionId })) {
    throw new Error("An evidence item still references the staged version.");
  }
  await store.deleteVersion(objectKey, versionId);
  await ctx.runMutation(internal.mediaEvidenceControl.clearStagedOriginal, { uploadRef, versionId });
}

export const cleanupMcpEvidenceUpload = internalAction({
  args: { uploadRef: v.string(), attempt:v.optional(v.number()), dryRun:v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const state = await ctx.runQuery(internalApi.mediaEvidenceControl.sessionForCleanup, {uploadRef:args.uploadRef});
    if (!state || state.session.registeredExternal) return;
    if (state.session.closedReason && state.session.expiresAt + 5 * 60_000 > Date.now() &&
      (state.session.providerWriteStarted || state.session.putUncertain || state.session.activeParts?.length ||
        state.session.putState === "in_progress" || state.session.putState === "delegated" ||
        state.session.putState === "succeeded" || state.session.parts?.length)) return;
    const stagedVersion = state.session.stagedOriginalVersionId;
    const expired = state.session.expiresAt <= Date.now();
    const failed = state.session.state === "failed" ||
      Boolean(state.session.failureCode && state.session.failureCode !== "retryable_finalize_failure");
    if (!stagedVersion && !expired && !failed) return;
    if (args.dryRun) return {
      candidates: stagedVersion || (expired && state.session.resolvedStorageMode === "external_original")
        ? [state.session.objectKey]
        : state.manifests || state.protectedHistory ? [] :
          [state.session.objectKey, ...(["tiny", "medium", "large"] as const).map(slot =>
            privateEvidenceObjectKey(evidenceEnvironment(), state.session.ref, slot))],
      referenced: Boolean(state.manifests || state.protectedHistory),
    };
    try {
    const store = storage();
    if (stagedVersion) await removeStagedOriginal(ctx, store, state.session.ref, state.session.objectKey, stagedVersion);
    if ((!expired && !failed) || state.protectedHistory) return;
    if (state.session.state === "ready" &&
        !state.manifests?.original &&
        !await ctx.runQuery(internal.mediaEvidenceControl.hasProtectedObjectVersion, {
          bucketName: store.config.bucket, objectKey: state.session.objectKey,
        })) {
      await store.deleteAllVersions(state.session.objectKey);
    }
    if (state.manifests) {
      await Promise.all(Object.values(state.manifests).filter(Boolean).map(async (manifest: any) => {
        const { objectKey, versionId } = manifest;
        if (!await ctx.runQuery(internal.mediaEvidenceControl.hasProtectedObjectVersion, {
          bucketName: store.config.bucket, objectKey, exceptVersion: versionId,
        })) await store.deleteVersionsExcept(objectKey, versionId);
      }));
      await ctx.runMutation(internalApi.mediaEvidenceControl.clearOrphanedCopies,{uploadRef:state.session.ref});
      return;
    }
    if (["authorized", "uploaded", "failed", "expired"].includes(state.session.state)) {
      if (state.session.multipartUploadId) {
        try {
          await store.abortMultipart(state.session.objectKey, state.session.multipartUploadId);
        } catch (error) { if((error as {name?:string})?.name!=="NoSuchUpload")throw error; }
      }
      await Promise.all([
        state.session.objectKey,
        privateEvidenceObjectKey(store.config.environment, state.session.ref, "tiny"),
        privateEvidenceObjectKey(store.config.environment, state.session.ref, "medium"),
        privateEvidenceObjectKey(store.config.environment, state.session.ref, "large"),
      ].map(async (objectKey) => {
        if (await ctx.runQuery(internal.mediaEvidenceControl.hasProtectedObjectVersion, { bucketName: store.config.bucket, objectKey })) {
          throw new Error("An evidence item still references a version of this object.");
        }
        await store.deleteAllVersions(objectKey);
      }));
      await ctx.runMutation(internalApi.mediaEvidenceControl.markUploadFailed, {
        vaultOwnerId: state.session.vaultOwnerId,
        uploadRef: state.session.ref,
        failureCode: "expired_cleanup_complete",
      });
    }
    } catch(error) {
      // Keep both the reservation and known copies counted until a later,
      // confirmed provider cleanup succeeds.
      if((args.attempt ?? 0)<7)await ctx.scheduler.runAfter(15*60_000,internalApi.mediaEvidenceStorage.cleanupMcpEvidenceUpload,{uploadRef:args.uploadRef,attempt:(args.attempt ?? 0)+1});
      throw error;
    }
  },
});

const WEBSITE_TOKEN_BYTES = 768;
const WEBSITE_TOKEN_TTL_SECONDS = 300;

function websiteTokenKey(store: EvidenceB2Store) {
  return createHash("sha256").update("family-history website evidence access v1\0").update(store.config.applicationKey).digest();
}

/** An owner-checked browser capability has the same shape for all B2 files. */
export const signOwnedPrivateB2Object = internalAction({
  args: {
    vaultOwnerId: v.string(),
    mediaId: v.string(),
    rendition: v.optional(v.union(v.literal("tiny"), v.literal("medium"), v.literal("original"))),
    manifest: b2ObjectValidator,
    cleanedThumbnail: v.optional(v.literal(true)),
  },
  handler: async (_ctx, { vaultOwnerId, mediaId, rendition, manifest, cleanedThumbnail }): Promise<string> => {
    const store = new EvidenceB2Store(loadEvidenceB2Config("private"));
    if (manifest.bucketClass !== "private" || manifest.bucketName !== store.config.bucket) {
      throw new Error("Evidence manifest does not match the configured private bucket.");
    }
    const expiresAt = Date.now() + WEBSITE_TOKEN_TTL_SECONDS * 1000;
    const data = JSON.stringify([vaultOwnerId, mediaId, rendition ?? null, evidenceContentVersion(manifest), expiresAt, cleanedThumbnail ?? null]);
    const padded = Buffer.alloc(WEBSITE_TOKEN_BYTES, " ");
    if (Buffer.byteLength(data) > padded.length) throw new Error("Evidence capability is unavailable.");
    padded.write(data);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", websiteTokenKey(store), iv);
    const token = Buffer.concat([iv, cipher.update(padded), cipher.final(), cipher.getAuthTag()]).toString("base64url");
    return `${relayOrigin()}${WEBSITE_EVIDENCE_FILE_PATH}${token}`;
  },
});

export const resolveWebsiteEvidenceFile = internalAction({
  args: { token: v.string() },
  handler: async (ctx, { token }): Promise<{ url: string; sizeBytes: number } | null> => {
    try {
      const payload = Buffer.from(token, "base64url");
      if (payload.length !== WEBSITE_TOKEN_BYTES + 28) return null;
      const store = new EvidenceB2Store(loadEvidenceB2Config("private"));
      const decipher = createDecipheriv("aes-256-gcm", websiteTokenKey(store), payload.subarray(0, 12));
      decipher.setAuthTag(payload.subarray(-16));
      const opened = Buffer.concat([decipher.update(payload.subarray(12, -16)), decipher.final()]);
      const [vaultOwnerId, mediaId, rendition, version, expiresAt, cleanedThumbnail] = JSON.parse(opened.toString()) as
        [string, string, "tiny" | "medium" | "original" | null, string, number, true?];
      const ttl = Math.ceil((expiresAt - Date.now()) / 1000);
      if (ttl < 1 || ttl > WEBSITE_TOKEN_TTL_SECONDS) return null;
      const file = await ctx.runQuery(internal.vault.getOwnedMediaFile, { vaultOwnerId, mediaId, rendition: rendition ?? undefined, cleanedThumbnail: cleanedThumbnail === true ? true : undefined });
      const manifest = file && "b2" in file ? file.b2 : undefined;
      if (!manifest || manifest.bucketClass !== "private" || manifest.bucketName !== store.config.bucket ||
          evidenceContentVersion(manifest) !== version) return null;
      return { url: await store.signGet(manifest.objectKey, manifest.versionId, ttl), sizeBytes: manifest.sizeBytes };
    } catch {
      return null;
    }
  },
});

const photoPullTarget = v.object({
  personId: v.string(), additionalPersonIds: v.optional(v.array(v.string())), sourceId: v.optional(v.string()),
});

function pullRefusal(code: string, message: string, recovery: string): never {
  throw new Error(`MCP_FAMILY_HISTORY_ERROR:${JSON.stringify({ code, message, recovery })}`);
}

const humanHandoff = "Ask the person to open their Family History Vault on their device, choose the intended person and any source, and upload the original file. Tell them the original still needs to be attached.";

export const pullMcpEvidencePhoto = internalAction({
  args: {
    principal: principalValidator, grantId: v.optional(v.string()), operationId: v.string(),
    input: v.object({
      target: photoPullTarget, title: v.string(), description: v.optional(v.string()),
      confidenceScore: v.optional(v.number()), confidenceBasis: v.optional(v.string()),
      fileName: v.optional(v.string()), contentType: v.optional(v.string()), sizeBytes: v.optional(v.number()),
      sha256: v.optional(v.string()), mode: v.union(v.literal("chat_attachment"), v.literal("fetch_url")),
      downloadUrl: v.string(), fileId: v.optional(v.string()), fileType: v.optional(v.string()), batchFingerprint: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args): Promise<FinishResponse | { status: string; mediaId: string; replayed: true; readBack: EvidenceAttachReadBack }> => {
    const { downloadUrl, mode, fileId, fileType, batchFingerprint, target, ...declared } = args.input;
    const requestHash = await hashMcpInput({
      mode, source: mode === "chat_attachment" ? fileId : downloadUrl, fileType, batchFingerprint,
      ...target, ...declared,
    });
    const identity = { principal: args.principal, grantId: args.grantId, operationId: args.operationId };
    const prior = await ctx.runMutation(internal.mediaEvidenceControl.bindEvidencePull, { ...identity, requestHash, input: target });
    if (mode === "chat_attachment" && !/^https:\/\//i.test(downloadUrl)) {
      pullRefusal("CHAT_ATTACHMENT_BYTES_UNAVAILABLE", "The chat did not provide downloadable original bytes.", humanHandoff);
    }
    if (prior) return withReadBack(ctx, args, { ...prior, replayed: true as const });
    const fetched = await fetchPhotoBytes(downloadUrl).catch(() => {
      if (mode === "chat_attachment") pullRefusal("CHAT_ATTACHMENT_BYTES_UNAVAILABLE", "The chat attachment did not provide a complete downloadable original.", humanHandoff);
      pullRefusal("PHOTO_FETCH_FAILED", "The URL did not provide a complete downloadable photo.", "Use an authorized public HTTPS URL or upload the original from the Vault.");
    });
    const bytes = new Uint8Array(fetched);
    const detected = sniffEvidenceImage(bytes)?.contentType ?? sniffEvidenceFile(bytes.subarray(0, 256 * 1024));
    const contentType = evidenceRelayContentType(declared.contentType ?? null) ?? detected;
    if (!contentType?.startsWith("image/") || !evidenceBytesMatchType(bytes, contentType)) {
      pullRefusal("WRONG_TYPE", "The downloaded bytes do not match a supported photo format.", "Use the original JPEG, PNG, WebP, HEIC, HEIF or TIFF.");
    }
    if (declared.sizeBytes !== undefined && declared.sizeBytes !== bytes.byteLength) {
      pullRefusal("SIZE_MISMATCH", "The downloaded photo differs from the declared byte length.", "Provide the exact original photo.");
    }
    const sha256 = sha256Hex(bytes);
    if (declared.sha256 !== undefined && declared.sha256.toLowerCase() !== sha256) {
      pullRefusal("BAD_HASH", "The downloaded photo differs from the declared SHA-256.", "Provide the exact original photo.");
    }
    const begin = await ctx.runAction(internalApi.mediaEvidenceStorage.beginMcpEvidenceUpload, {
      ...identity, requestHash, uploadTransport: mode,
      input: {
        ...target, ...declared, fileName: declared.fileName ?? "photo",
        storageMode: "vault_original", contentType, sha256, sizeBytes: bytes.byteLength,
      },
    });
    if (begin.uploadRefusal || begin.mediaId) return begin;
    if (begin.status !== "pending_pull") throw new Error("The upload could not be prepared.");
    const { uploadRef, relayTokenHash } = begin;
    if (!begin.alreadyUploaded) {
      const claim = { uploadRef, relayTokenHash };
      const transfer = await ctx.runMutation(internal.mediaEvidenceControl.relayAuthorization, claim);
      if (!transfer || !("transferBytes" in transfer)) {
        pullRefusal("UPLOAD_IN_PROGRESS", "The photo transfer could not be claimed.", "Check upload status before retrying with the same operation ID.");
      }
      let accepted = false;
      let uncertain = transfer.putUncertain ?? false;
      try {
        if (transfer.sha256 !== sha256 || transfer.transferBytes !== bytes.byteLength || transfer.contentType !== contentType) {
          throw new Error("The transfer no longer matches the downloaded bytes.");
        }
        if (!await ctx.runMutation(internal.mediaEvidenceControl.startEvidenceProviderWrite, claim)) {
          throw new Error("Transfer claim expired.");
        }
        uncertain = true;
        const store = storage();
        if (transfer.putUncertain) {
          // A timed-out PUT may have reached B2. Recover it by exact version digest.
          const head = await store.head(begin.objectKey);
          const proof = await store.digest(begin.objectKey, head.versionId);
          if (head.contentType !== contentType || proof.sha256 !== sha256 || proof.sizeBytes !== bytes.byteLength) {
            throw new Error("Earlier provider write could not be verified.");
          }
        } else {
          await store.put({ objectKey: begin.objectKey, contentType, bytes });
        }
        await ctx.runMutation(internal.mediaEvidenceControl.settleEvidencePut, { ...claim, succeeded: true, uncertain: false });
        accepted = true;
      } catch {
        pullRefusal("UPLOAD_UNAVAILABLE", "The private upload could not be confirmed.", "Check upload status before retrying with the same operation ID.");
      } finally {
        if (!accepted) await ctx.runMutation(internal.mediaEvidenceControl.settleEvidencePut, { ...claim, succeeded: false, uncertain }).catch(() => undefined);
      }
    }
    return await ctx.runAction(internalApi.mediaEvidenceStorage.finishMcpEvidenceUpload, { ...identity, requestHash, input: { uploadRef } });
  },
});
