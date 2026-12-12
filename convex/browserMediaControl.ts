import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx } from "./searchServer";
import { activeEvidenceBytes, mediaStorageReceipt, storageReceipt } from "./lib/mediaFootprint";
import { queueUnbilledObject } from "./lib/sharedPoolRefs";
import { b2ObjectValidator } from "./lib/storageManagement";
import { poolCandidate, poolUploadValidator, preparePoolCommit, publishPool } from "./sharedPool";
import {
  addCopies,
  assertFileSize,
  commitOperation,
  releaseOperation,
  removeStoredBytes,
  reserveOperation,
  summaryFor,
} from "./usageLimits";
import { normalizeAudioMime } from "./lib/media/audio";
import { matchesVaultOwner } from "./vaultCore";
import { evidenceUploadParts, isRenderedEvidenceImage } from "../lib/media/evidenceStandard";
import { classifyMediaUpload } from "../lib/media/uploadContract";
import { uploadAttemptRefusal, uploadRefusalOf } from "../lib/media/uploadRefusal";

const metadataProposalValidator = v.object({
  temporal: v.object({
    cameraCaptureTime: v.optional(v.string()),
    scanTime: v.optional(v.string()),
    fileModifiedTime: v.optional(v.string()),
    uploadTime: v.string(),
    inferredHistoricalEventDate: v.optional(v.string()),
  }),
  location: v.optional(v.object({
    latitude: v.number(),
    longitude: v.number(),
    source: v.literal("embedded_gps"),
    status: v.literal("proposed"),
    association: v.union(v.literal("person_media"), v.literal("event"), v.literal("place")),
    precision: v.literal("exact_private"),
    disclosurePrecision: v.union(v.literal("withheld"), v.literal("locality"), v.literal("region")),
  })),
  extractedFromOriginalSha256: v.string(),
  extractedAt: v.string(),
  reversible: v.literal(true),
  decision: v.union(v.literal("pending"), v.literal("accepted"), v.literal("declined")),
  acceptedAt: v.optional(v.string()),
  declinedAt: v.optional(v.string()),
});

async function assertOwnedPerson(ctx: MutationCtx, owner: string, personId: string): Promise<Id<"persons">> {
  const id = ctx.db.normalizeId("persons", personId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.archivedAt !== undefined || !matchesVaultOwner(row.vaultOwnerId, owner)) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Person not found." });
  }
  return row._id;
}

async function assertOwnedMedia(ctx: MutationCtx, owner: string, mediaId: string): Promise<Doc<"media">> {
  const id = ctx.db.normalizeId("media", mediaId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.archivedAt !== undefined || !matchesVaultOwner(row.vaultOwnerId, owner)) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Media item not found." });
  }
  return row;
}

export const planPersonMediaUpload = internalMutation({
  args: {
    vaultOwnerId: v.string(),
    operationId: v.string(),
    requestHash: v.string(),
    uploadRef: v.string(),
    relayTokenHash: v.string(),
    objectKey: v.string(),
    expiresAt: v.number(),
    input: v.object({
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
    }),
  },
  handler: async (ctx, args) => {
    try {
      const owner = args.vaultOwnerId.trim();
      const rawPeople = args.input.personIds ?? [];
      if (rawPeople.length > 25) {
        throw new ConvexError({ code: "VALIDATION_ERROR", message: "At most 25 people may be attached to one upload." });
      }
      const personIds: Id<"persons">[] = [];
      const seen = new Set<string>();
      for (const rawId of rawPeople) {
        const pid = await assertOwnedPerson(ctx, owner, rawId);
        if (!seen.has(String(pid))) {
          seen.add(String(pid));
          personIds.push(pid);
        }
      }
      const targetMedia = args.input.mediaId ? await assertOwnedMedia(ctx, owner, args.input.mediaId) : null;

      const prior = await ctx.db
        .query("mediaUploadSessions")
        .withIndex("by_owner_operation", q => q.eq("vaultOwnerId", owner).eq("operationId", args.operationId))
        .unique();
      if (prior) {
        if (prior.requestHash !== args.requestHash || prior.sourceKind !== "person") {
          throw new ConvexError({ code: "OPERATION_CONFLICT", message: "That upload operation ID was already used for a different file." });
        }
        if (prior.state === "ready" && prior.mediaId) {
          return {
            replayed: true as const,
            state: "ready" as const,
            uploadRef: prior.ref,
            mediaId: prior.mediaId,
            created: !prior.targetMediaId,
          };
        }
        if (prior.state !== "authorized" || prior.expiresAt <= Date.now()) {
          throw new ConvexError({ code: "UPLOAD_EXPIRED", message: "This upload session expired. Start a new upload." });
        }
        if (!prior.multipartUploadId && (prior.putUncertain || prior.putState === "in_progress" || prior.putState === "delegated")) {
          return {
            replayed: true as const,
            state: "recovery" as const,
            uploadRef: prior.ref,
            objectKey: prior.objectKey,
            sizeBytes: prior.declaredSizeBytes,
            contentType: prior.declaredContentType,
          };
        }
        if ((prior.activeParts?.length ?? 0) > 0) {
          throw new ConvexError({ code: "UPLOAD_IN_PROGRESS", message: "This upload is already in progress. Retry in a moment." });
        }
        await ctx.db.patch(prior._id, {
          relayTokenHash: args.relayTokenHash,
          ...(prior.putState === "failed" ? { putState: "awaiting" as const } : {}),
        });
        return {
          replayed: true as const,
          state: "authorized" as const,
          uploadRef: prior.ref,
          expiresAt: prior.expiresAt,
          objectKey: prior.objectKey,
          contentType: prior.declaredContentType,
          sizeBytes: prior.declaredSizeBytes,
          sha256: prior.expectedSha256,
          multipartUploadId: prior.multipartUploadId,
          completedParts: (prior.parts ?? []).map(part => part.partNumber),
          alreadyUploaded: prior.putState === "succeeded",
        };
      }

      const receipt = await ctx.db
        .query("mediaDeduplicationReceipts")
        .withIndex("by_owner_operation_kind", q =>
          q.eq("vaultOwnerId", owner).eq("operationId", args.operationId).eq("kind", "website_upload"))
        .unique();
      if (receipt) {
        if (receipt.requestHash !== args.requestHash) {
          throw new ConvexError({ code: "OPERATION_CONFLICT", message: "That upload operation ID was already used for a different file." });
        }
        const media = await ctx.db.get(receipt.mediaId);
        if (!media || media.vaultOwnerId !== owner || media.archivedAt !== undefined) {
          throw new ConvexError({ code: "NOT_FOUND", message: "This upload is no longer in the vault. Start a new upload." });
        }
        return {
          replayed: true as const,
          state: "deduplicated" as const,
          mediaId: media._id,
          savedBytes: receipt.savedBytes,
        };
      }

      const contentType = args.input.contentType.toLowerCase();
      const rendered = isRenderedEvidenceImage(contentType);
      const kind = rendered ? "image" : "original";
      const isAudio = !contentType.startsWith("video/") && Boolean(normalizeAudioMime(contentType));

      await assertFileSize(ctx, owner, kind, args.input.sizeBytes);
      if (isAudio) await assertFileSize(ctx, owner, args.input.audioKind ?? "audio", args.input.sizeBytes);

      const now = Date.now();

      // Within-vault B2 deduplication for new uploads (never bypasses target replacement provenance).
      if (!targetMedia) {
        const match = await ctx.db
          .query("media")
          .withIndex("by_owner_original_hash", q =>
            q.eq("vaultOwnerId", owner)
              .eq("b2Original.sha256", args.input.sha256)
              .eq("archivedAt", undefined)
              .eq("mediaState", "ready"))
          .filter(q => q.and(
            q.eq(q.field("b2Original.sizeBytes"), args.input.sizeBytes),
            q.eq(q.field("b2Original.contentType"), contentType),
          ))
          .first();
        if (match && (!rendered || match.b2Renditions?.medium)) {
          const savedBytes = activeEvidenceBytes(match);
          const mediaId = await ctx.db.insert("media", {
            vaultOwnerId: owner,
            type: classifyMediaUpload(contentType),
            title: args.input.title,
            description: args.input.description,
            personIds,
            mimeType: contentType,
            sizeBytes: args.input.sizeBytes,
            mediaState: "ready",
            renditionState: match.renditionState,
            b2Original: match.b2Original,
            b2Renditions: match.b2Renditions,
            metadataProposal: match.metadataProposal && {
              ...match.metadataProposal,
              decision: "pending",
              acceptedAt: undefined,
              declinedAt: undefined,
            },
            sharedBlobOfMediaId: match.sharedBlobOfMediaId ?? match._id,
            privacyLevel: "private",
            reviewStatus: "unreviewed",
            rightsStatus: match.rightsStatus === "restricted" ? "restricted" : "unknown",
            aiUseAllowed: false,
            privacyReviewNote: "Uploaded to the vault. Set its rights and review it before an AI may read it.",
            createdAt: now,
            updatedAt: now,
          });
          await ctx.db.insert("mediaDeduplicationReceipts", {
            kind: "website_upload",
            vaultOwnerId: owner,
            operationId: args.operationId,
            requestHash: args.requestHash,
            mediaId,
            linkedPersonIds: personIds,
            sharedBlob: true,
            savedBytes,
          });
          return {
            replayed: false as const,
            state: "deduplicated" as const,
            mediaId,
            savedBytes,
          };
        }
      }

      const reservation = await reserveOperation(ctx, owner, args.operationId, args.input.sizeBytes, "web_b2", kind);
      await ctx.db.patch(reservation._id, { expiresAt: args.expiresAt });
      await ctx.db.insert("mediaUploadSessions", {
        vaultOwnerId: owner,
        ref: args.uploadRef,
        sourceKind: "person",
        state: "authorized",
        resolvedStorageMode: "vault_original",
        operationId: args.operationId,
        requestHash: args.requestHash,
        title: args.input.title,
        description: args.input.description,
        fileName: args.input.fileName,
        personIds,
        targetMediaId: targetMedia?._id,
        audioKind: isAudio ? (args.input.audioKind ?? "audio") : undefined,
        declaredContentType: contentType,
        declaredSizeBytes: args.input.sizeBytes,
        expectedSha256: args.input.sha256,
        objectKey: args.objectKey,
        relayTokenHash: args.relayTokenHash,
        fileModifiedTime: args.input.fileModifiedTime,
        createdAt: now,
        expiresAt: args.expiresAt,
      });
      await ctx.scheduler.runAt(
        args.expiresAt + 5 * 60_000,
        internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
        { uploadRef: args.uploadRef },
      );
      return {
        replayed: false as const,
        state: "authorized" as const,
        uploadRef: args.uploadRef,
        expiresAt: args.expiresAt,
        objectKey: args.objectKey,
        contentType,
        sizeBytes: args.input.sizeBytes,
        sha256: args.input.sha256,
        multipartUploadId: undefined as string | undefined,
        completedParts: [] as number[],
        alreadyUploaded: false,
      };
    } catch (error) {
      const refusal = uploadRefusalOf(error);
      if (refusal) return { refusal };
      throw error;
    }
  },
});

export const attachPersonMultipartUpload = internalMutation({
  args: { vaultOwnerId: v.string(), uploadRef: v.string(), multipartUploadId: v.string(), partSizeBytes: v.number() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("mediaUploadSessions")
      .withIndex("by_owner_ref", q => q.eq("vaultOwnerId", args.vaultOwnerId.trim()).eq("ref", args.uploadRef))
      .first();
    if (!session || session.sourceKind !== "person" || session.state !== "authorized") {
      return { attached: false as const };
    }
    if (session.multipartUploadId) {
      return { attached: false as const, multipartUploadId: session.multipartUploadId };
    }
    await ctx.db.patch(session._id, {
      multipartUploadId: args.multipartUploadId,
      partSizeBytes: args.partSizeBytes,
      parts: [],
    });
    return { attached: true as const, multipartUploadId: args.multipartUploadId };
  },
});

export const adoptPersonEvidencePut = internalMutation({
  args: { vaultOwnerId: v.string(), uploadRef: v.string(), operationId: v.string(), requestHash: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("mediaUploadSessions")
      .withIndex("by_owner_ref", q => q.eq("vaultOwnerId", args.vaultOwnerId.trim()).eq("ref", args.uploadRef))
      .first();
    if (
      !session || session.sourceKind !== "person" || session.multipartUploadId ||
      session.state !== "authorized" || session.expiresAt <= Date.now() ||
      session.operationId !== args.operationId || session.requestHash !== args.requestHash
    ) return false;
    await ctx.db.patch(session._id, { putState: "succeeded", putUncertain: false });
    return true;
  },
});

export const personRecoveryRefusal = internalQuery({
  args: { vaultOwnerId: v.string(), uploadRef: v.string() },
  handler: async (ctx, args) => {
    const owner = args.vaultOwnerId.trim();
    const session = await ctx.db
      .query("mediaUploadSessions")
      .withIndex("by_owner_ref", q => q.eq("vaultOwnerId", owner).eq("ref", args.uploadRef))
      .first();
    if (
      !session || session.sourceKind !== "person" || session.multipartUploadId ||
      session.state !== "authorized" || session.putState === "succeeded" ||
      (!session.putUncertain && session.putState !== "in_progress" && session.putState !== "delegated")
    ) return null;
    return uploadAttemptRefusal(session.expiresAt, (await summaryFor(ctx, owner)).remainingBytes);
  },
});

export const claimPersonSessionForFinish = internalMutation({
  args: { vaultOwnerId: v.string(), uploadRef: v.string(), operationId: v.string() },
  handler: async (ctx, args) => {
    const owner = args.vaultOwnerId.trim();
    const session = await ctx.db
      .query("mediaUploadSessions")
      .withIndex("by_owner_ref", q => q.eq("vaultOwnerId", owner).eq("ref", args.uploadRef))
      .first();
    if (!session || session.sourceKind !== "person") {
      throw new ConvexError({ code: "NOT_FOUND", message: "The upload session was not found." });
    }
    if (session.operationId !== args.operationId) {
      throw new ConvexError({ code: "OPERATION_CONFLICT", message: "Finish must use the same operation ID as begin." });
    }
    if (session.state === "ready" && session.mediaId) {
      return {
        ...session,
        replayed: true as const,
        created: !session.targetMediaId,
        stored: session.storedReceipt ?? mediaStorageReceipt(await ctx.db.get(session.mediaId)),
      };
    }
    if (session.state === "uploaded") {
      throw new ConvexError({ code: "UPLOAD_IN_PROGRESS", message: "This upload is already being verified. Retry in a moment." });
    }
    if (session.state !== "authorized" || session.expiresAt <= Date.now()) {
      throw new ConvexError({ code: "UPLOAD_EXPIRED", message: "This upload session expired. Start a new upload." });
    }
    if ((session.activeParts?.length ?? 0) > 0 || (session.putState !== undefined && session.putState !== "succeeded")) {
      throw new ConvexError({ code: "UPLOAD_INCOMPLETE", message: "The file upload has not finished transferring yet." });
    }
    if (session.multipartUploadId) {
      const stored = new Set((session.parts ?? []).map(part => part.partNumber));
      const missing = evidenceUploadParts(session.declaredSizeBytes, session.partSizeBytes)
        .filter(part => !stored.has(part.partNumber))
        .map(part => part.partNumber);
      if (missing.length > 0) {
        throw new ConvexError({
          code: "UPLOAD_INCOMPLETE",
          message: `Upload parts ${missing.slice(0, 10).join(", ")} have not arrived yet.`,
        });
      }
    }
    for (const pid of session.personIds) await assertOwnedPerson(ctx, owner, String(pid));
    if (session.targetMediaId) await assertOwnedMedia(ctx, owner, String(session.targetMediaId));

    const expiresAt = Math.max(session.expiresAt, Date.now() + 10 * 60_000);
    await ctx.db.patch(session._id, { state: "uploaded", expiresAt });
    const reservation = await ctx.db
      .query("uploadReservations")
      .withIndex("by_owner_operation", q => q.eq("ownerId", owner).eq("operationId", session.operationId))
      .unique();
    if (reservation) await ctx.db.patch(reservation._id, { expiresAt });
    await ctx.scheduler.runAt(
      expiresAt + 5 * 60_000,
      internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
      { uploadRef: session.ref },
    );
    return { ...session, state: "uploaded" as const, expiresAt, replayed: false as const, created: !session.targetMediaId };
  },
});

export const commitPersonMediaUpload = internalMutation({
  args: {
    vaultOwnerId: v.string(),
    uploadRef: v.string(),
    original: b2ObjectValidator,
    pool: v.optional(poolUploadValidator),
    recheckPool: v.optional(v.literal(true)),
    tiny: v.optional(b2ObjectValidator),
    medium: v.optional(b2ObjectValidator),
    metadataProposal: metadataProposalValidator,
  },
  handler: async (ctx, args) => {
    try {
      const owner = args.vaultOwnerId.trim();
      const session = await ctx.db
        .query("mediaUploadSessions")
        .withIndex("by_owner_ref", q => q.eq("vaultOwnerId", owner).eq("ref", args.uploadRef))
        .first();
      if (!session || session.sourceKind !== "person") {
        throw new ConvexError({ code: "NOT_FOUND", message: "The upload session was not found." });
      }
      if (session.state === "ready" && session.mediaId) {
        const media = await ctx.db.get(session.mediaId);
        return {
          replayed: true as const,
          mediaId: session.mediaId,
          created: !session.targetMediaId,
          stored: session.storedReceipt ?? (media ? mediaStorageReceipt(media) : undefined),
          storage: await summaryFor(ctx, owner),
        };
      }
      if (session.state !== "uploaded" || session.expiresAt <= Date.now()) {
        throw new ConvexError({ code: "UPLOAD_EXPIRED", message: "This upload session expired. Start a new upload." });
      }
      for (const pid of session.personIds) await assertOwnedPerson(ctx, owner, String(pid));
      const existing = session.targetMediaId ? await assertOwnedMedia(ctx, owner, String(session.targetMediaId)) : null;

      const now = Date.now();
      const rendered = isRenderedEvidenceImage(session.declaredContentType);
      const contentType = args.original.contentType.toLowerCase();
      if (
        args.original.objectKey !== session.objectKey ||
        args.original.sha256 !== session.expectedSha256 ||
        args.original.sizeBytes !== session.declaredSizeBytes ||
        contentType !== session.declaredContentType.toLowerCase()
      ) {
        throw new ConvexError({ code: "VALIDATION_ERROR", message: "The verified file does not match the declared upload." });
      }

      // Two concurrent uploads of identical bytes in the same vault can both miss begin-time dedupe.
      // Recheck transactionally at commit so we retain one physical copy and charge quota once.
      if (!existing) {
        const withinVaultMatch = await ctx.db
          .query("media")
          .withIndex("by_owner_original_hash", q =>
            q.eq("vaultOwnerId", owner)
              .eq("b2Original.sha256", args.original.sha256)
              .eq("archivedAt", undefined)
              .eq("mediaState", "ready"))
          .filter(q => q.and(
            q.eq(q.field("b2Original.sizeBytes"), args.original.sizeBytes),
            q.eq(q.field("b2Original.contentType"), contentType),
          ))
          .first();
        if (withinVaultMatch && (!rendered || withinVaultMatch.b2Renditions?.medium)) {
          await assertFileSize(ctx, owner, rendered ? "image" : "original", args.original.sizeBytes);
          if (!contentType.startsWith("video/") && normalizeAudioMime(contentType)) {
            await assertFileSize(ctx, owner, session.audioKind ?? "audio", args.original.sizeBytes);
          }
          await releaseOperation(ctx, owner, session.operationId);
          const mediaId = await ctx.db.insert("media", {
            vaultOwnerId: owner,
            type: classifyMediaUpload(contentType),
            title: session.title,
            description: session.description,
            personIds: session.personIds,
            mimeType: contentType,
            sizeBytes: args.original.sizeBytes,
            mediaState: "ready",
            renditionState: withinVaultMatch.renditionState,
            uploadSessionRef: session.ref,
            b2Original: withinVaultMatch.b2Original,
            b2Renditions: withinVaultMatch.b2Renditions,
            metadataProposal: args.metadataProposal,
            sharedBlobOfMediaId: withinVaultMatch.sharedBlobOfMediaId ?? withinVaultMatch._id,
            privacyLevel: "private",
            reviewStatus: "unreviewed",
            rightsStatus: withinVaultMatch.rightsStatus === "restricted" ? "restricted" : "unknown",
            aiUseAllowed: false,
            privacyReviewNote: "Uploaded to the vault. Set its rights and review it before an AI may read it.",
            createdAt: now,
            updatedAt: now,
          });
          if (rendered) {
            for (const [slot, copy] of [["tiny", args.tiny], ["medium", args.medium]] as const) {
              if (
                copy &&
                copy.bucketName === args.original.bucketName &&
                copy.bucketClass === "private" &&
                copy.objectKey === session.objectKey.replace(/original$/, slot)
              ) {
                await queueUnbilledObject(ctx, owner, copy);
              }
            }
          }
          const stagedOriginalVersionId = args.original.versionId;
          const stored = storageReceipt(0, 0, 0);
          await ctx.db.patch(session._id, {
            state: "ready",
            mediaId,
            finalizedAt: now,
            stagedOriginalVersionId,
            storedReceipt: stored,
          });
          await ctx.scheduler.runAfter(
            5 * 60_000,
            internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
            { uploadRef: session.ref },
          );
          return {
            replayed: false as const,
            mediaId,
            created: true,
            deduplicated: true as const,
            stagedOriginalVersionId,
            stored,
            storage: await summaryFor(ctx, owner),
          };
        }
      }

      const needs = { needsOriginal: true, needsRenditions: rendered };
      if (args.recheckPool && !args.pool) {
        const candidate = await poolCandidate(ctx, {
          sha256: args.original.sha256,
          sizeBytes: args.original.sizeBytes,
          contentType: args.original.contentType,
          vaultOwnerId: owner,
          ...needs,
        });
        if (candidate.kind !== "unique") return { retryPool: candidate };
      }
      const pool = args.pool ? await preparePoolCommit(ctx, owner, args.original, needs, args.pool) : null;
      if (args.pool && !pool) return { poolUnavailable: true as const };

      const tiny = pool?.b2Renditions?.tiny ?? args.tiny;
      const medium = pool?.b2Renditions?.medium ?? args.medium;
      if (rendered ? (!tiny || !medium) : (tiny || medium)) {
        throw new ConvexError({ code: "VALIDATION_ERROR", message: "Rendered images require tiny and medium viewing copies." });
      }

      await assertFileSize(ctx, owner, rendered ? "image" : "original", args.original.sizeBytes);
      if (!contentType.startsWith("video/") && normalizeAudioMime(contentType)) {
        await assertFileSize(ctx, owner, session.audioKind ?? "audio", args.original.sizeBytes);
      }

      const viewingCopyBytes = [tiny, medium].reduce((sum, obj) => sum + (obj?.sizeBytes ?? 0), 0);
      await commitOperation(ctx, owner, session.operationId, args.original.sizeBytes, viewingCopyBytes);
      if (viewingCopyBytes) await addCopies(ctx, owner, viewingCopyBytes);

      const sharedPoolBlobId = pool ? await publishPool(ctx, args.original, pool) : undefined;
      const b2Original = pool?.b2Original ?? args.original;
      const b2Renditions = rendered ? { tiny: tiny!, medium: medium! } : undefined;

      let mediaId: Id<"media">;
      let created: boolean;

      if (existing) {
        // Release any unshared legacy Convex file being replaced by B2 bytes.
        if (existing.storageId) {
          const aliases = await ctx.db
            .query("media")
            .withIndex("by_storage", q => q.eq("storageId", existing.storageId))
            .take(2);
          if (aliases.every(alias => alias._id === existing._id)) {
            const oldFile = await ctx.db.system.get(existing.storageId);
            await ctx.storage.delete(existing.storageId);
            await removeStoredBytes(ctx, owner, oldFile?.size ?? existing.sizeBytes ?? 0);
          }
        }
        const replacedB2Files = existing.b2Original || existing.b2Renditions
          ? [
              ...(existing.replacedB2Files ?? []),
              {
                replacedAt: now,
                original: existing.b2Original,
                ...(existing.b2Renditions ? { renditions: existing.b2Renditions } : {}),
                ...(existing.metadataProposal ? { metadataProposal: existing.metadataProposal } : {}),
              },
            ]
          : existing.replacedB2Files;

        await ctx.db.patch(existing._id, {
          title: session.title,
          description: session.description ?? existing.description,
          type: classifyMediaUpload(contentType),
          mimeType: contentType,
          sizeBytes: args.original.sizeBytes,
          mediaState: "ready",
          renditionState: rendered ? "ready" : undefined,
          uploadSessionRef: session.ref,
          sharedPoolBlobId,
          b2Original,
          b2Renditions,
          metadataProposal: args.metadataProposal,
          storageId: undefined,
          storageSha256: undefined,
          storageAudioDurationSeconds: undefined,
          transcript: undefined,
          externalOriginal: undefined,
          trimmedOriginal: undefined,
          sharedBlobOfMediaId: undefined,
          replacedB2Files,
          rightsStatus: existing.rightsStatus ?? "unknown",
          personIds: Array.from(new Set([...existing.personIds, ...session.personIds])),
          // Replacing bytes always resets review and AI-use gates.
          reviewStatus: "unreviewed",
          privacyLevel: "private",
          aiUseAllowed: false,
          reviewedAt: undefined,
          privacyReviewNote: "A file was attached or replaced, so this item needs review again before an AI may read it.",
          updatedAt: now,
        });
        mediaId = existing._id;
        created = false;
      } else {
        mediaId = await ctx.db.insert("media", {
          vaultOwnerId: owner,
          type: classifyMediaUpload(contentType),
          title: session.title,
          description: session.description,
          personIds: session.personIds,
          mimeType: contentType,
          sizeBytes: args.original.sizeBytes,
          mediaState: "ready",
          renditionState: rendered ? "ready" : undefined,
          uploadSessionRef: session.ref,
          sharedPoolBlobId,
          b2Original,
          b2Renditions,
          metadataProposal: args.metadataProposal,
          privacyLevel: "private",
          reviewStatus: "unreviewed",
          rightsStatus: "unknown",
          aiUseAllowed: false,
          privacyReviewNote: "Uploaded to the vault. Set its rights and review it before an AI may read it.",
          createdAt: now,
          updatedAt: now,
        });
        created = true;
      }

      // Queue any speculative private viewing copies written before a pool retry hit.
      if (pool && rendered) {
        for (const [slot, copy] of [["tiny", args.tiny], ["medium", args.medium]] as const) {
          if (
            copy &&
            copy.bucketName === args.original.bucketName &&
            copy.bucketClass === "private" &&
            copy.objectKey === session.objectKey.replace(/original$/, slot)
          ) {
            await queueUnbilledObject(ctx, owner, copy);
          }
        }
      }

      const stagedOriginalVersionId = sharedPoolBlobId ? args.original.versionId : undefined;
      const stored = storageReceipt(args.original.sizeBytes, viewingCopyBytes, 0);
      await ctx.db.patch(session._id, {
        state: "ready",
        mediaId,
        finalizedAt: now,
        stagedOriginalVersionId,
        storedReceipt: stored,
      });
      if (stagedOriginalVersionId) {
        await ctx.scheduler.runAfter(
          5 * 60_000,
          internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,
          { uploadRef: session.ref },
        );
      }
      return {
        replayed: false as const,
        mediaId,
        created,
        stagedOriginalVersionId,
        stored,
        storage: await summaryFor(ctx, owner),
      };
    } catch (error) {
      const refusal = uploadRefusalOf(error);
      if (refusal) return { refusal };
      throw error;
    }
  },
});

/**
 * Durable paginated re-drive for expired B2 upload sessions whose immediate
 * cleanup retries exhausted during a prolonged provider outage. Schedules a
 * single cleanup attempt per sweep so reservations release exactly once after
 * confirmed provider cleanup.
 */
export const redriveExpiredB2Sessions = internalMutation({
  args: {
    before: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    source: v.optional(v.union(v.literal("web_b2"), v.literal("mcp"))),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    // Immediate cleanup runs at expiresAt + 5m plus 7 x 15m (~1h50m).
    const cutoff = args.before ?? now - 2 * 60 * 60_000;
    const source = args.source ?? "web_b2";
    const page = await ctx.db
      .query("uploadReservations")
      .withIndex("by_source_expiry", q =>
        q.eq("source", source).eq("status", "reserved").lte("expiresAt", cutoff))
      .paginate({ cursor: args.cursor ?? null, numItems: 40 });

    let scheduled = 0;
    let releasedOrphans = 0;
    for (const reservation of page.page) {
      const session = await ctx.db
        .query("mediaUploadSessions")
        .withIndex("by_owner_operation", q =>
          q.eq("vaultOwnerId", reservation.ownerId).eq("operationId", reservation.operationId))
        .unique();
      if (!session || session.state === "expired" || session.state === "failed" || session.registeredExternal) {
        await releaseOperation(ctx, reservation.ownerId, reservation.operationId);
        releasedOrphans += 1;
        continue;
      }
      if (session.state !== "ready" && session.expiresAt <= now) {
        // attempt: 7 runs one bounded cleanup check per hourly sweep without spawning a retry storm.
        await ctx.scheduler.runAfter(0, internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, {
          uploadRef: session.ref,
          attempt: 7,
        });
        scheduled += 1;
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.browserMediaControl.redriveExpiredB2Sessions, {
        before: cutoff,
        cursor: page.continueCursor,
        source,
      });
    } else if (args.source === undefined) {
      await ctx.scheduler.runAfter(0, internal.browserMediaControl.redriveExpiredB2Sessions, {
        before: cutoff,
        cursor: null,
        source: "mcp",
      });
    }

    return { source, scheduled, releasedOrphans, isDone: page.isDone };
  },
});
