"use node";
import { evidenceStorageInput } from "./lib/evidenceStorageFields";
import { storageReceipt } from "./lib/mediaFootprint";
import { confidenceFields } from "./lib/validators";
import { normalizeAudioMime } from "./lib/media/audio";

/* eslint-disable @typescript-eslint/no-explicit-any -- Generated internal references are runtime-validated by Convex. */
import { randomBytes, randomUUID } from "node:crypto";
import { anyApi } from "convex/server";
import { v } from "convex/values";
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
import { finalizeEvidenceFile, finalizeEvidenceImage, makeWebsiteEvidenceCopies } from "../lib/media/evidenceFinalize";
import { AI_COPY_LONG_EDGE } from "./lib/mcpConnector/mediaRead";
import { internal } from "./_generated/api";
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

export const beginMcpEvidenceUpload = internalAction({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    operationId: v.string(),
    requestHash: v.string(),
    input: uploadInputValidator,
  },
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
      return {
        status: "registered_external" as const, state: "registered_external" as const, mediaId: String(planned.mediaId),
        storageMode: "external_original" as const, replayed: planned.replayed,
        stored: storageReceipt(0, 0, args.input.sizeBytes),
        ...await uploadStorage(ctx, args.principal.subject.trim()),
      };
    }
    if (planned.state === "deduplicated") {
      return {
        status: "deduplicated" as const,
        mediaId: String(planned.mediaId),
        deduplicated: true as const,
        linkedPersonIds: planned.linkedPersonIds,
        ...(planned.sharedBlob ? { sharedBlob: true } : {}),
        ...(planned.savedBytes !== undefined ? { savedBytes: planned.savedBytes } : {}),
        stored: storageReceipt(0, 0, planned.externalOriginalBytes),
        replayed: planned.replayed,
        ...await uploadStorage(ctx, args.principal.subject.trim()),
      };
    }
    if (planned.state === "ready") {
      return {
        status: planned.autoAccepted ? "ai_accepted" as const : "pending_person_review" as const,
        uploadRef: planned.uploadRef,
        mediaId: String(planned.mediaId),
        replayed: true,
        ...await uploadStorage(ctx, args.principal.subject.trim()),
        reviewAuthority: "person_only" as const,
      };
    }
    const store = storage();
    if (planned.state === "recovery") {
      const recovery = planned;
      let visible = false;
      try {
        const head = await store.head(recovery.objectKey);
        visible = head.sizeBytes === recovery.sizeBytes && head.contentType.toLowerCase() === recovery.contentType.toLowerCase();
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
        });
        uploadId = attached.multipartUploadId;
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
  args: { uploadRef: v.string(), relayToken: v.string() },
  handler: async (ctx, args) => {
    const relayToken = randomBytes(32).toString("base64url");
    await ctx.runMutation(internalApi.mediaEvidenceControl.delegateEvidencePut, {
      uploadRef: args.uploadRef, relayTokenHash: sha256Hex(new TextEncoder().encode(args.relayToken)),
      nextTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
    });
    return { relayToken };
  },
});

/** Called only by the first-party relay after it proves the opaque bearer token. */
export const prepareMcpEvidenceRelay = internalAction({
  args: { uploadRef: v.string(), relayToken: v.string(), partNumber: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const relay = await ctx.runMutation(internalApi.mediaEvidenceControl.relayAuthorization, {
      uploadRef: args.uploadRef,
      relayTokenHash: sha256Hex(new TextEncoder().encode(args.relayToken)),
      ...(args.partNumber !== undefined ? { partNumber: args.partNumber } : {}),
    });
    if (!relay) throw new Error("Upload authorization not found.");
    try {
    const store = storage();
    // A multipart session accepts only numbered parts; a single upload only
    // the whole file. Either mismatch is the same uniform refusal.
    if (Boolean(relay.multipartUploadId) !== (args.partNumber !== undefined)) {
      throw new Error("Upload authorization not found.");
    }
    if (relay.multipartUploadId) {
      const part = evidenceUploadParts(relay.sizeBytes, relay.partSizeBytes)
        .find((candidate) => candidate.partNumber === args.partNumber);
      if (!part) throw new Error("Upload authorization not found.");
      return {
        method: "PUT" as const,
        url: await store.signUploadPart({
          objectKey: relay.objectKey,
          uploadId: relay.multipartUploadId,
          partNumber: part.partNumber,
          contentLength: part.sizeBytes,
          expiresAt: relay.expiresAt,
        }),
        contentType: relay.contentType,
        sizeBytes: part.sizeBytes,
        sha256: null,
        partNumber: part.partNumber,
      };
    }
    if (relay.putUncertain) {
      const head = await store.head(relay.objectKey);
      if (head.sizeBytes !== relay.sizeBytes || head.contentType !== relay.contentType) throw new Error("Upload authorization not found.");
      return { method: "PUT" as const, url: "", alreadyStored: true, contentType: relay.contentType, sizeBytes: relay.sizeBytes, sha256: relay.sha256 };
    }
    return {
      method: "PUT" as const,
      url: await store.signPut({
        objectKey: relay.objectKey,
        contentType: relay.contentType,
        contentLength: relay.sizeBytes,
        expiresAt: relay.expiresAt,
      }),
      contentType: relay.contentType,
      sizeBytes: relay.sizeBytes,
      sha256: relay.sha256,
    };
    } catch (error) {
      await ctx.runMutation(internalApi.mediaEvidenceControl.settleEvidencePut, {
        uploadRef: args.uploadRef, relayTokenHash: sha256Hex(new TextEncoder().encode(args.relayToken)),
        ...(args.partNumber !== undefined ? { partNumber: args.partNumber } : {}), succeeded: false, uncertain: relay.putUncertain ?? false,
      }).catch(() => { /* Leave revoked sessions to ordinary cleanup. */ });
      throw error;
    }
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
    if (!item || !manifest || (args.expectedVersion !== undefined && args.expectedVersion !== JSON.stringify(manifest))) {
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

export const finishMcpEvidenceUpload = internalAction({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    operationId: v.string(),
    requestHash: v.string(),
    input: v.object({ uploadRef: v.string() }),
  },
  handler: async (ctx, args) => {
    void args.requestHash;
    const session = await ctx.runMutation(internalApi.mediaEvidenceControl.claimSessionForFinish, {
      principal: args.principal,
      grantId: args.grantId,
      uploadRef: args.input.uploadRef,
      operationId: args.operationId,
    });
    if (session.state === "ready" && session.mediaId) {
      return {
        ...uploadReviewFields(session.autoAccepted === true),
        mediaId: String(session.mediaId),
        uploadRef: session.ref,
        replayed: true,
        ...transcriptionReceipt(session),
        stored: session.stored,
        ...await uploadStorage(ctx, args.principal.subject.trim()),
      };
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
      if (!isRenderedEvidenceImage(session.declaredContentType)) {
        const file = await finalizeEvidenceFile({
          store,
          audioKind:session.audioKind,
          maxVoiceNoteSeconds:(await ctx.runQuery(internalApi.usageLimits.audioPolicy,{ownerId:session.vaultOwnerId})).maxVoiceNoteSeconds,
          objectKey: session.objectKey,
          declaredContentType: session.declaredContentType,
          declaredSizeBytes: session.declaredSizeBytes,
          expectedSha256: session.expectedSha256,
          fileModifiedTime: session.fileModifiedTime,
          scanTime: session.scanTime,
          inferredHistoricalEventDate: session.inferredHistoricalEventDate,
        });
        const committed = await ctx.runMutation(internalApi.mediaEvidenceControl.commitMcpEvidenceUpload, {
          principal: args.principal,
          grantId: args.grantId,
          uploadRef: session.ref,
          original: file.original,
          decodedText: file.decodedText,
          metadataProposal: file.metadataProposal,
        });
      if("refusal" in committed) {

        await ctx.runMutation(internalApi.mediaEvidenceControl.markUploadFailed,{vaultOwnerId:session.vaultOwnerId,uploadRef:session.ref,failureCode:committed.refusal!.code});
        await ctx.scheduler.runAfter(0,internalApi.mediaEvidenceStorage.cleanupMcpEvidenceUpload,{uploadRef:session.ref});
          return uploadRefused(ctx, session.vaultOwnerId, committed.refusal);
      }
        await ctx.scheduler.runAt(
          session.expiresAt + 5 * 60_000,
          internalApi.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
          { uploadRef: session.ref },
        );
        return {
          ...uploadReviewFields(committed.autoAccepted === true),
          mediaId: String(committed.mediaId),
          uploadRef: session.ref,
          replayed: committed.replayed,
          ...transcriptionReceipt(committed),
          stored: committed.stored,
          ...await uploadStorage(ctx, session.vaultOwnerId),
          original: { contentType: file.original.contentType, sizeBytes: file.original.sizeBytes, keptExact: true },
        };
      }
      const verified = await finalizeEvidenceImage({
        store,
        uploadRef: session.ref,
        objectKey: session.objectKey,
        declaredContentType: session.declaredContentType,
        declaredSizeBytes: session.declaredSizeBytes,
        expectedSha256: session.expectedSha256,
        fileModifiedTime: session.fileModifiedTime,
        scanTime: session.scanTime,
        inferredHistoricalEventDate: session.inferredHistoricalEventDate,
      });
      const committed = await ctx.runMutation(internalApi.mediaEvidenceControl.commitMcpEvidenceUpload, {
        principal: args.principal,
        grantId: args.grantId,
        uploadRef: session.ref,
        original: verified.original,
        tiny: verified.renditions.tiny,
        medium: verified.renditions.medium,
        metadataProposal: verified.metadataProposal,
      });
      if("refusal" in committed) {
        await ctx.runMutation(internalApi.mediaEvidenceControl.recordOrphanedCopies,{uploadRef:session.ref,bytes:Object.values(verified.renditions).reduce((n,r)=>n+r.sizeBytes,0)});
        await ctx.runMutation(internalApi.mediaEvidenceControl.markUploadFailed,{vaultOwnerId:session.vaultOwnerId,uploadRef:session.ref,failureCode:committed.refusal!.code});
        await ctx.scheduler.runAfter(0,internalApi.mediaEvidenceStorage.cleanupMcpEvidenceUpload,{uploadRef:session.ref});
        return uploadRefused(ctx, session.vaultOwnerId, committed.refusal);
      }
      if (session.resolvedStorageMode === "external_original") {
        // The durable cleanup job can retry after a provider or network failure.
        await removeStagedOriginal(ctx, store, session.ref, session.objectKey, verified.original.versionId).catch(() => undefined);
      }
      await ctx.scheduler.runAt(
        session.expiresAt + 5 * 60_000,
        internalApi.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
        { uploadRef: session.ref },
      );
      return {
        ...uploadReviewFields(committed.autoAccepted === true),
        mediaId: String(committed.mediaId),
        uploadRef: session.ref,
        replayed: committed.replayed,
        ...await uploadStorage(ctx, session.vaultOwnerId),
        stored: committed.stored,
        metadata: {
          cameraCaptureTime: verified.metadataProposal.temporal.cameraCaptureTime ?? null,
          hasPrivateGpsProposal: Boolean(verified.metadataProposal.location),
          gpsAssociation: verified.metadataProposal.location?.association ?? null,
          gpsDisclosurePrecision: verified.metadataProposal.location?.disclosurePrecision ?? null,
        },
      };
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
        // attempt were already removed by finalizeEvidenceImage.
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
        state.session.resolvedStorageMode === "external_original" &&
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

/** Sign a private B2 evidence object so `vaultReads` stays on the fast V8 runtime. */
export const signOwnedPrivateB2Object = internalAction({
  args: {
    bucketClass: v.string(),
    bucketName: v.string(),
    objectKey: v.string(),
    versionId: v.string(),
  },
  handler: async (_ctx, args): Promise<string> => {
    const config = loadEvidenceB2Config("private");
    if (args.bucketClass !== "private" || args.bucketName !== config.bucket) {
      throw new Error("Evidence manifest does not match the configured private bucket.");
    }
    return new EvidenceB2Store(config).signGet(args.objectKey, args.versionId);
  },
});
