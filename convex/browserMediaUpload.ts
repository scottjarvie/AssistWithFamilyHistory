"use node";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, type ActionCtx } from "./_generated/server";
import { authorizeTenantAction, requireWebsitePerson, type TrustBoundaryShadowEntry } from "./access";
import { normalizeAudioMime } from "./lib/media/audio";
import type { PoolCandidate } from "./sharedPool";
import {
  EvidenceB2Store,
  assertEvidenceBucketSeparation,
  evidenceEnvironment,
  hasEvidenceB2Config,
  loadEvidenceB2Config,
  sha256Hex,
} from "../lib/media/evidenceB2";
import {
  finalizeEvidenceFile,
  prepareEvidenceRenditions,
  verifyEvidenceImage,
  writeEvidenceRenditions,
} from "../lib/media/evidenceFinalize";
import {
  EVIDENCE_LARGE_UPLOAD_TTL_SECONDS,
  EVIDENCE_PART_BYTES,
  EVIDENCE_UPLOAD_TTL_SECONDS,
  WEBSITE_B2_UPLOAD_TYPES,
  assertEvidenceUploadShape,
  assertSha256,
  evidenceUploadParts,
  isMultipartEvidenceUpload,
  isRenderedEvidenceImage,
  privateEvidenceObjectKey,
  sharedPoolEvidenceObjectKey,
  type ExactEvidenceObject,
} from "../lib/media/evidenceStandard";
import type { UploadRefusal } from "../lib/media/uploadRefusal";
import type { AiStorage } from "./lib/usageLimits/core";
import { compactStorage, storageWarningFor, type StorageWarning } from "../lib/mcp/storageWarning";
import type { storageReceipt } from "./lib/mediaFootprint";

function b2Store(): EvidenceB2Store {
  const privateConfig = loadEvidenceB2Config("private");
  const publicConfig = loadEvidenceB2Config("public");
  assertEvidenceBucketSeparation(privateConfig, publicConfig);
  return new EvidenceB2Store(privateConfig);
}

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

async function authorizeBrowserOwner(ctx: ActionCtx, functionName: string, suppliedOwner: string): Promise<string> {
  const decision = await authorizeTenantAction(
    ctx,
    functionName,
    suppliedOwner,
    (entry: TrustBoundaryShadowEntry) => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry),
  );
  const person = await requireWebsitePerson(ctx);
  if (person.subject.trim() !== decision.owner) {
    throw new Error("Trust boundary denied: owner_mismatch");
  }
  return decision.owner;
}

async function browserUploadStorage(ctx: ActionCtx, ownerId: string): Promise<{
  storage: Pick<AiStorage, "line"> & ReturnType<typeof compactStorage>;
  storageWarning?: StorageWarning;
}> {
  const storage: AiStorage = await ctx.runQuery(internal.usageLimits.storageInternal, { ownerId });
  const storageWarning = storageWarningFor(storage);
  return {
    storage: { ...storage, ...compactStorage(storage) },
    ...(storageWarning ? { storageWarning } : {}),
  };
}

async function browserUploadRefused(ctx: ActionCtx, ownerId: string, uploadRefusal: UploadRefusal) {
  const { storage, storageWarning } = await browserUploadStorage(ctx, ownerId);
  return { mode: "refused" as const, uploadRefusal, storage, ...(storageWarning ? { storageWarning } : {}) };
}

function hashRequest(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

async function writePoolOriginal(
  store: EvidenceB2Store,
  original: ExactEvidenceObject,
  originalBytes?: Uint8Array,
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
  const copied = await store.copyVerifiedVersion(original.objectKey, original.versionId, objectKey, original.contentType);
  const head = await store.head(objectKey, copied.versionId);
  if (
    head.versionId !== copied.versionId ||
    head.sizeBytes !== original.sizeBytes ||
    head.contentType.toLowerCase() !== original.contentType
  ) {
    throw new Error("The copied original did not match.");
  }
  if (!copied.sourceVersionConfirmed && (await store.digest(objectKey, copied.versionId)).sha256 !== original.sha256) {
    throw new Error("The copied original did not preserve its SHA-256.");
  }
  return { ...original, objectKey, versionId: copied.versionId };
}

async function removeStagedOriginal(
  ctx: ActionCtx,
  store: EvidenceB2Store,
  uploadRef: string,
  objectKey: string,
  versionId: string,
) {
  if (await ctx.runQuery(internal.mediaEvidenceControl.hasProtectedObjectVersion, {
    bucketName: store.config.bucket,
    objectKey,
    versionId,
  })) {
    throw new Error("An evidence item still references the staged version.");
  }
  await store.deleteVersion(objectKey, versionId);
  await ctx.runMutation(internal.mediaEvidenceControl.clearStagedOriginal, { uploadRef, versionId });
}

type BeginBrowserUploadResult =
  | { mode: "legacy_fallback" }
  | Awaited<ReturnType<typeof browserUploadRefused>>
  | ({ mode: "deduplicated"; mediaId: string; created: boolean; deduplicated: true; savedBytes?: number; replayed: boolean } & Awaited<ReturnType<typeof browserUploadStorage>>)
  | ({ mode: "ready"; mediaId: string; uploadRef: string; created: boolean; replayed: true } & Awaited<ReturnType<typeof browserUploadStorage>>)
  | ({
      mode: "b2_relay";
      uploadRef: string;
      replayed: boolean;
      upload:
        | {
            method: "PUT";
            mode: "single";
            url: string;
            alreadyUploaded: boolean;
            contentType: string;
            sizeBytes: number;
            sha256: string;
            expiresAt: number;
          }
        | {
            method: "PUT";
            mode: "parts";
            alreadyUploaded: boolean;
            contentType: string;
            sizeBytes: number;
            sha256: string;
            expiresAt: number;
            partSizeBytes: number;
            parts: Array<{ partNumber: number; offset: number; sizeBytes: number; url: string }>;
          };
    } & Awaited<ReturnType<typeof browserUploadStorage>>);

export const begin = action({
  args: {
    vaultOwnerId: v.string(),
    operationId: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    fileName: v.string(),
    contentType: v.string(),
    audioKind: v.optional(v.union(v.literal("audio"), v.literal("voicenote"))),
    sizeBytes: v.number(),
    sha256: v.string(),
    personIds: v.optional(v.array(v.string())),
    mediaId: v.optional(v.string()),
    fileModifiedTime: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<BeginBrowserUploadResult> => {
    const owner = await authorizeBrowserOwner(ctx, "browserMediaUpload.begin", args.vaultOwnerId);
    if (!hasEvidenceB2Config() || !process.env.CONVEX_SITE_URL?.trim()) {
      return { mode: "legacy_fallback" };
    }

    const rawType = args.contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const contentType = (!rawType.startsWith("video/") && normalizeAudioMime(rawType)) || rawType;
    assertEvidenceUploadShape(contentType, args.sizeBytes, Number.MAX_SAFE_INTEGER, WEBSITE_B2_UPLOAD_TYPES);
    const sha256 = assertSha256(args.sha256);
    const title = args.title.trim();
    const fileName = args.fileName.trim();
    if (!title || title.length > 200) throw new ConvexError({ code: "VALIDATION_ERROR", message: "Upload title is invalid." });
    if (!fileName || fileName.length > 240) throw new ConvexError({ code: "VALIDATION_ERROR", message: "File name is invalid." });

    const normalizedInput = {
      title,
      description: args.description,
      fileName,
      contentType,
      audioKind: args.audioKind,
      sizeBytes: args.sizeBytes,
      sha256,
      personIds: args.personIds,
      mediaId: args.mediaId,
      fileModifiedTime: args.fileModifiedTime,
    };
    const requestHash = hashRequest(normalizedInput);

    const environment = evidenceEnvironment();
    const uploadRef = `family_evidence_${randomUUID()}`;
    const relayToken = randomBytes(32).toString("base64url");
    const multipart = isMultipartEvidenceUpload(args.sizeBytes);
    const expiresAt = Date.now()
      + (multipart ? EVIDENCE_LARGE_UPLOAD_TTL_SECONDS : EVIDENCE_UPLOAD_TTL_SECONDS) * 1000;

    let planned = await ctx.runMutation(internal.browserMediaControl.planPersonMediaUpload, {
      vaultOwnerId: owner,
      operationId: args.operationId,
      requestHash,
      uploadRef,
      relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
      objectKey: privateEvidenceObjectKey(environment, uploadRef, "original"),
      expiresAt,
      input: normalizedInput,
    });
    if ("refusal" in planned && planned.refusal) return browserUploadRefused(ctx, owner, planned.refusal);
    if (planned.state === "deduplicated") {
      return {
        mode: "deduplicated",
        mediaId: String(planned.mediaId),
        created: !planned.replayed,
        deduplicated: true,
        savedBytes: planned.savedBytes,
        replayed: planned.replayed,
        ...await browserUploadStorage(ctx, owner),
      };
    }
    if (planned.state === "ready") {
      return {
        mode: "ready",
        mediaId: String(planned.mediaId),
        uploadRef: planned.uploadRef,
        created: planned.created,
        replayed: true,
        ...await browserUploadStorage(ctx, owner),
      };
    }

    const store = b2Store();
    if (planned.state === "recovery") {
      const recovery = planned;
      let visible = false;
      try {
        const head = await store.head(recovery.objectKey);
        visible = head.sizeBytes === recovery.sizeBytes && head.contentType.toLowerCase() === recovery.contentType.toLowerCase();
      } catch { /* An uncertain or missing original must never be written again. */ }
      if (visible && await ctx.runMutation(internal.browserMediaControl.adoptPersonEvidencePut, {
        vaultOwnerId: owner,
        uploadRef: recovery.uploadRef,
        operationId: args.operationId,
        requestHash,
      })) {
        planned = await ctx.runMutation(internal.browserMediaControl.planPersonMediaUpload, {
          vaultOwnerId: owner,
          operationId: args.operationId,
          requestHash,
          uploadRef,
          relayTokenHash: sha256Hex(new TextEncoder().encode(relayToken)),
          objectKey: recovery.objectKey,
          expiresAt,
          input: normalizedInput,
        });
      } else {
        const refusal = await ctx.runQuery(internal.browserMediaControl.personRecoveryRefusal, {
          vaultOwnerId: owner,
          uploadRef: recovery.uploadRef,
        });
        if (refusal) return browserUploadRefused(ctx, owner, refusal);
        throw new ConvexError({ code: "UPLOAD_IN_PROGRESS", message: "The previous upload attempt is still settling. Retry shortly." });
      }
      if ("refusal" in planned && planned.refusal) return browserUploadRefused(ctx, owner, planned.refusal);
      if (planned.state !== "authorized") {
        throw new ConvexError({ code: "UPLOAD_IN_PROGRESS", message: "Retry the upload with the same operation ID." });
      }
    }

    const url = `${relayOrigin()}/evidence-upload/${encodeURIComponent(planned.uploadRef)}/${relayToken}`;
    if (multipart) {
      let uploadId = planned.multipartUploadId;
      if (!uploadId) {
        const created = await store.createMultipart({ objectKey: planned.objectKey, contentType: planned.contentType });
        const attached = await ctx.runMutation(internal.browserMediaControl.attachPersonMultipartUpload, {
          vaultOwnerId: owner,
          uploadRef: planned.uploadRef,
          multipartUploadId: created,
          partSizeBytes: EVIDENCE_PART_BYTES,
        });
        uploadId = attached.multipartUploadId;
        if (uploadId !== created) {
          try { await store.abortMultipart(planned.objectKey, created); } catch { /* cleanup retries */ }
        }
        if (!uploadId) throw new ConvexError({ code: "UPLOAD_EXPIRED", message: "Upload session is no longer active." });
      }
      const parts = evidenceUploadParts(planned.sizeBytes, EVIDENCE_PART_BYTES);
      const completed = new Set(planned.completedParts ?? []);
      const missingParts = parts.filter(part => !completed.has(part.partNumber));
      return {
        mode: "b2_relay",
        uploadRef: planned.uploadRef,
        replayed: planned.replayed,
        upload: {
          method: "PUT",
          mode: "parts",
          alreadyUploaded: missingParts.length === 0,
          contentType: planned.contentType,
          sizeBytes: planned.sizeBytes,
          sha256: planned.sha256,
          expiresAt: planned.expiresAt,
          partSizeBytes: EVIDENCE_PART_BYTES,
          parts: missingParts.map(part => ({ ...part, url: `${url}/${part.partNumber}` })),
        },
        ...await browserUploadStorage(ctx, owner),
      };
    }

    return {
      mode: "b2_relay",
      uploadRef: planned.uploadRef,
      replayed: planned.replayed,
      upload: {
        method: "PUT",
        mode: "single",
        url,
        alreadyUploaded: planned.alreadyUploaded ?? false,
        contentType: planned.contentType,
        sizeBytes: planned.sizeBytes,
        sha256: planned.sha256,
        expiresAt: planned.expiresAt,
      },
      ...await browserUploadStorage(ctx, owner),
    };
  },
});

type FinishBrowserUploadResult =
  | Awaited<ReturnType<typeof browserUploadRefused>>
  | ({
      mode: "ready";
      mediaId: string;
      uploadRef: string;
      created: boolean;
      replayed: boolean;
      deduplicated?: true;
      stored?: ReturnType<typeof storageReceipt>;
      metadata?: {
        cameraCaptureTime: string | null;
        hasPrivateGpsProposal: boolean;
        gpsAssociation: string | null;
        gpsDisclosurePrecision: string | null;
      };
    } & Awaited<ReturnType<typeof browserUploadStorage>>);

export const finish = action({
  args: {
    vaultOwnerId: v.string(),
    operationId: v.string(),
    uploadRef: v.string(),
  },
  handler: async (ctx, args): Promise<FinishBrowserUploadResult> => {
    const owner = await authorizeBrowserOwner(ctx, "browserMediaUpload.finish", args.vaultOwnerId);
    const session = await ctx.runMutation(internal.browserMediaControl.claimPersonSessionForFinish, {
      vaultOwnerId: owner,
      uploadRef: args.uploadRef,
      operationId: args.operationId,
    });
    if (session.state === "ready" && session.mediaId) {
      return {
        mode: "ready",
        mediaId: String(session.mediaId),
        uploadRef: session.ref,
        created: session.created,
        replayed: true,
        stored: session.stored,
        ...await browserUploadStorage(ctx, owner),
      };
    }

    const store = b2Store();
    try {
      if (session.multipartUploadId) {
        try {
          await store.completeMultipart({
            objectKey: session.objectKey,
            uploadId: session.multipartUploadId,
            parts: session.parts ?? [],
          });
        } catch (error) {
          if ((error as { name?: string })?.name !== "NoSuchUpload") throw error;
        }
      }

      const verificationInput = {
        store,
        uploadRef: session.ref,
        objectKey: session.objectKey,
        declaredContentType: session.declaredContentType,
        declaredSizeBytes: session.declaredSizeBytes,
        expectedSha256: session.expectedSha256,
        fileModifiedTime: session.fileModifiedTime,
      };
      const image = isRenderedEvidenceImage(session.declaredContentType)
        ? await verifyEvidenceImage(verificationInput)
        : null;
      const file = image ? null : await finalizeEvidenceFile({
        ...verificationInput,
        allowWebsiteTypes: true,
        audience: "person",
        audioKind: session.audioKind,
        maxVoiceNoteSeconds: (await ctx.runQuery(internal.usageLimits.audioPolicy, { ownerId: owner })).maxVoiceNoteSeconds,
      });
      const verified = (image ?? file)!;
      const { original, metadataProposal } = verified;

      const candidate: PoolCandidate = await ctx.runQuery(internal.sharedPool.lookupPoolCandidate, {
        vaultOwnerId: owner,
        sha256: original.sha256,
        sizeBytes: original.sizeBytes,
        contentType: original.contentType,
        needsOriginal: true,
        needsRenditions: Boolean(image),
      });
      const prepared = image ? await prepareEvidenceRenditions(verificationInput, image.originalBytes) : undefined;
      const renditionDigests = prepared
        ? { tiny: sha256Hex(prepared.tiny.bytes), medium: sha256Hex(prepared.medium.bytes) }
        : undefined;
      const commitArgs = {
        vaultOwnerId: owner,
        uploadRef: session.ref,
        original,
        metadataProposal,
      };
      const environment = store.config.environment;

      async function tryPool(nextCandidate: PoolCandidate, unused?: Awaited<ReturnType<typeof writeEvidenceRenditions>>) {
        if (nextCandidate.kind === "unique") return;
        const fallback = { tiny: unused?.tiny, medium: unused?.medium };
        if (nextCandidate.kind === "pool_hit") {
          return await ctx.runMutation(internal.browserMediaControl.commitPersonMediaUpload, {
            ...commitArgs,
            ...fallback,
            pool: { environment, renditionDigests },
          });
        }
        const written: ExactEvidenceObject[] = [];
        try {
          await ctx.runMutation(internal.sharedPool.scheduleVersionSweep, {
            sha256: original.sha256,
            owner,
          });
          const poolOriginal = !nextCandidate.poolBlob?.b2Original
            ? await writePoolOriginal(store, original, image?.originalBytes)
            : undefined;
          if (poolOriginal) written.push(poolOriginal);
          const renditions = prepared && !nextCandidate.poolBlob?.b2Renditions
            ? await writeEvidenceRenditions(
                verificationInput,
                original,
                prepared,
                slot => sharedPoolEvidenceObjectKey(environment, original.sha256, slot),
              )
            : undefined;
          if (renditions) written.push(renditions.tiny, renditions.medium);
          return await ctx.runMutation(internal.browserMediaControl.commitPersonMediaUpload, {
            ...commitArgs,
            ...fallback,
            pool: {
              environment,
              peerMediaId: nextCandidate.peerMediaId,
              original: poolOriginal,
              renditions,
              renditionDigests,
            },
          });
        } catch {
          return undefined;
        } finally {
          if (written.length) {
            await ctx.runMutation(internal.sharedPool.discardUnattachedVersions, {
              owner,
              objects: written,
            }).catch(() => undefined);
          }
        }
      }

      let committed = await tryPool(candidate);
      let renditions: Awaited<ReturnType<typeof writeEvidenceRenditions>> | undefined;
      if (!committed || ("poolUnavailable" in committed && committed.poolUnavailable)) {
        renditions = prepared ? await writeEvidenceRenditions(verificationInput, original, prepared) : undefined;
        const standard = { ...commitArgs, tiny: renditions?.tiny, medium: renditions?.medium };
        committed = await ctx.runMutation(internal.browserMediaControl.commitPersonMediaUpload, {
          ...standard,
          recheckPool: candidate.kind === "unique" ? true : undefined,
        });
        if ("retryPool" in committed && committed.retryPool) {
          const pooled = await tryPool(committed.retryPool, renditions);
          if (!pooled || ("poolUnavailable" in pooled && pooled.poolUnavailable)) {
            committed = await ctx.runMutation(internal.browserMediaControl.commitPersonMediaUpload, standard);
          } else {
            committed = pooled;
            if (!("refusal" in pooled && pooled.refusal)) renditions = undefined;
          }
        }
      }

      if (("poolUnavailable" in committed && committed.poolUnavailable) || ("retryPool" in committed && committed.retryPool)) {
        throw new Error("Unable to commit media upload.");
      }
      if ("refusal" in committed && committed.refusal) {
        await ctx.runMutation(internal.mediaEvidenceControl.markUploadFailed, {
          vaultOwnerId: owner,
          uploadRef: session.ref,
          failureCode: committed.refusal.code,
          unattachedCopies: renditions && [renditions.tiny, renditions.medium],
        });
        const response = await browserUploadRefused(ctx, owner, committed.refusal);
        await ctx.scheduler.runAfter(0, internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: session.ref });
        return response;
      }

      if ("stagedOriginalVersionId" in committed && committed.stagedOriginalVersionId) {
        await removeStagedOriginal(ctx, store, session.ref, session.objectKey, committed.stagedOriginalVersionId).catch(() => undefined);
      }
      await ctx.scheduler.runAt(
        session.expiresAt + 5 * 60_000,
        internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
        { uploadRef: session.ref },
      );

      return {
        mode: "ready",
        mediaId: String(committed.mediaId),
        uploadRef: session.ref,
        created: committed.created,
        replayed: committed.replayed,
        ...("deduplicated" in committed && committed.deduplicated ? { deduplicated: true as const } : {}),
        stored: committed.stored,
        ...await browserUploadStorage(ctx, owner),
        ...(image ? {
          metadata: {
            cameraCaptureTime: metadataProposal.temporal.cameraCaptureTime ?? null,
            hasPrivateGpsProposal: Boolean(metadataProposal.location),
            gpsAssociation: metadataProposal.location?.association ?? null,
            gpsDisclosurePrecision: metadataProposal.location?.disclosurePrecision ?? null,
          },
        } : {}),
      };
    } catch (error) {
      const orphanedBytes = (error as { orphanedBytes?: number })?.orphanedBytes;
      if (orphanedBytes) {
        await ctx.runMutation(internal.mediaEvidenceControl.recordOrphanedCopies, {
          uploadRef: session.ref,
          bytes: orphanedBytes,
        });
      }
      const message = error instanceof Error ? error.message : String(error);
      const terminal = /INVALID_AUDIO_CONTAINER|UNSUPPORTED_AUDIO_TYPE|AUDIO_HAS_VIDEO|AUDIO_TOO_LONG|FILE_TOO_LARGE|USAGE_LIMIT_REACHED|usage_limit_reached|SHA-256|byte length changed|stored content type changed|bytes do not match|unsupported image|decode|retained embedded metadata|declared file type/i.test(message);
      if (terminal) {
        await ctx.runMutation(internal.mediaEvidenceControl.markUploadFailed, {
          vaultOwnerId: owner,
          uploadRef: session.ref,
          failureCode: /USAGE_LIMIT_REACHED|usage_limit_reached/.test(message)
            ? "USAGE_LIMIT_REACHED"
            : /FILE_TOO_LARGE/.test(message)
              ? "FILE_TOO_LARGE"
              : "verification_failed",
        });
      } else {
        await ctx.runMutation(internal.mediaEvidenceControl.releaseUploadForRetry, {
          vaultOwnerId: owner,
          uploadRef: session.ref,
        });
      }
      await ctx.scheduler.runAt(
        terminal ? Date.now() : session.expiresAt + 5 * 60_000,
        internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
        { uploadRef: session.ref },
      );
      const data = (error as { data?: { code?: string } })?.data;
      if (data?.code?.match(/^(INVALID_AUDIO_CONTAINER|UNSUPPORTED_AUDIO_TYPE|AUDIO_HAS_VIDEO|AUDIO_TOO_LONG)$/)) {
        return browserUploadRefused(ctx, owner, data as UploadRefusal);
      }
      throw error;
    }
  },
});
