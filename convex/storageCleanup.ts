"use node";

import { randomUUID } from "node:crypto";
import { ConvexError, v } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { action, internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { authorizeTenantAction, requireWebsitePerson } from "./access";
import type { summaryFor } from "./usageLimits";
import { b2ObjectIdentity } from "./lib/mediaFootprint";
import { storageSha256Hex } from "./lib/convexMediaStorage";
import { canTrimB2Original, canTrimConvexOriginal, cleanupArgs, cleanupSlots, mediaTarget,
  storageMediaArgs, type B2Object, type Media, type Renditions } from "./lib/storageManagement";
import { EvidenceB2Store, loadEvidenceB2Config, sha256Hex } from "../lib/media/evidenceB2";
import { makeManagedWebpCopies } from "../lib/media/evidenceFinalize";
import { EVIDENCE_ORIGINAL_MAX_BYTES, privateEvidenceObjectKey } from "../lib/media/evidenceStandard";

const data = internal.storageCleanupData;

async function authorizedOwner(ctx: ActionCtx, name: string, vaultOwnerId: string) {
  const person = await requireWebsitePerson(ctx);
  const decision = await authorizeTenantAction(ctx, name, vaultOwnerId, entry =>
    ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry));
  if (!decision.allowed || person.subject !== vaultOwnerId || decision.owner !== vaultOwnerId) {
    throw new Error("Trust boundary denied: owner_mismatch");
  }
  return decision.owner;
}

function privateStore() {
  try { return new EvidenceB2Store(loadEvidenceB2Config("private")); }
  catch { return null; }
}

function usesPrivateBucket(store: EvidenceB2Store, object: B2Object) {
  return object.bucketClass === "private" && object.bucketName === store.config.bucket;
}

export type OwnerStorageList = {
  rows: {
    mediaId: Id<"media">; title: string; type: Media["type"]; mimeType: string | null;
    personLinks: { personId: Id<"persons">; displayName: string }[];
    previewUrl: string | null; originalBytes: number; viewingCopyBytes: number; convexBytes: number;
    hasVaultOriginal: boolean; canTrimOriginal: boolean; isSharedBlob: boolean; sharedPeerCount: number;
    externalOriginalUrl: string | null; externalOriginalBytes: number; createdAt: number;
  }[];
  nextCursor: string | null;
  totalWithOriginals: number;
  totalWithOriginalsCapped?: boolean;
};
type StorageSummary = Awaited<ReturnType<typeof summaryFor>>;
export type MediaRemoval = { freedBytes: number; sharedStillRetained: boolean; storage: StorageSummary; deletionPending: boolean };
export type CleanupPreview = {
  unusedLargeCopies: { count: number; bytes: number };
  legacyJpegCopies: { count: number; currentBytes: number; estimatedSavingsBytes: number };
  duplicateBlobs: { duplicateRowCount: number; uniqueGroups: number; reclaimableBytes: number };
  totalEstimatedSavingsBytes: number;
  originalsDeleted: 0;
};
export type CleanupStep = {
  processed: number; hasMore: boolean; nextCursor: string | null;
  reclaimed: { largeCopiesBytes: number; webpSavedBytes: number; duplicateBytes: number; totalBytes: number };
  counts: { largeDropped: number; webpConverted: number; duplicatesLinked: number };
  storage: StorageSummary; b2Unavailable: boolean; referencesPreparing: boolean; skipped: number; pendingDeletions: number;
};

export const listOwnerMedia = internalAction({
  args: storageMediaArgs,
  handler: async (ctx, args): Promise<OwnerStorageList> => {
    const privateBucket = privateStore()?.config.bucket;
    const [result, total] = await Promise.all([
      ctx.runQuery(data.getOwnerMediaPage, { ...args, privateBucket }),
      ctx.runQuery(data.countOwnerOriginalsPage, { vaultOwnerId: args.vaultOwnerId }),
    ]);
    return { ...result, ...total };
  },
});

function renditionPair(copies: Renditions) {
  return JSON.stringify(cleanupSlots.map(slot => b2ObjectIdentity(copies[slot])));
}

async function verifyPinnedObject(store: EvidenceB2Store, object: B2Object) {
  if (!usesPrivateBucket(store, object)) return false;
  const head = await store.head(object.objectKey, object.versionId).catch(() => null);
  return head?.versionId === object.versionId && head.sizeBytes === object.sizeBytes &&
    head.contentType.toLowerCase() === object.contentType.toLowerCase();
}

async function reclaimObject(ctx: ActionCtx, store: EvidenceB2Store | null, deletionId: Id<"mediaObjectDeletions">) {
  const job = await ctx.runQuery(data.pendingDeletion, { deletionId });
  if (!job) return { bytes: 0, pending: false };
  const { object } = job;
  if (!store || !usesPrivateBucket(store, object)) return { bytes: 0, pending: true };
  try {
    const protectedVersion = await ctx.runQuery(internal.mediaEvidenceControl.hasProtectedObjectVersion, {
      bucketName: object.bucketName, objectKey: object.objectKey, versionId: object.versionId,
    });
    if (protectedVersion) return { bytes: 0, pending: true };
    await store.deleteVersion(object.objectKey, object.versionId).catch((error: unknown) => {
      if (!(error instanceof Error && error.name === "NoSuchVersion")) throw error;
    });
    return { bytes: await ctx.runMutation(data.confirmObjectDeletion, { deletionId }), pending: false };
  } catch {
    return { bytes: 0, pending: true };
  }
}

export const retryObjectDeletion = internalAction({
  args: { deletionId: v.id("mediaObjectDeletions"), attempt: v.optional(v.number()) },
  handler: async (ctx, { deletionId, attempt = 0 }): Promise<void> => {
    const result = await reclaimObject(ctx, privateStore(), deletionId);
    if (result.pending && attempt < 8) await ctx.scheduler.runAfter(Math.min(60, 2 ** Math.min(6, attempt)) * 60_000,
      internal.storageCleanup.retryObjectDeletion, { deletionId, attempt: attempt + 1 });
  },
});

export const redriveObjectDeletions = internalAction({
  args: { before: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    if (args.before === undefined) {
      await ctx.runMutation(internal.sharedPool.redriveVersionSweeps, { before: Date.now() });
      await ctx.runMutation(internal.browserMediaControl.redriveExpiredB2Sessions, {
        before: Date.now() - 2 * 60 * 60_000,
      });
    }
    const store = privateStore();
    if (!store) return;
    // Immediate deletion retries finish after about three hours.
    const before = args.before ?? Date.now() - 4 * 60 * 60_000;
    const page = await ctx.runQuery(data.abandonedDeletionPage, { before, cursor: args.cursor ?? null });
    await reclaimObjects(ctx, store, page.ids);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.storageCleanup.redriveObjectDeletions, { before, cursor: page.cursor });
  },
});

async function reclaimObjects(ctx: ActionCtx, store: EvidenceB2Store | null, ids: Id<"mediaObjectDeletions">[]) {
  const results = await Promise.all(ids.map(id => reclaimObject(ctx, store, id)));
  return { bytes: results.reduce((sum, result) => sum + result.bytes, 0), pending: results.filter(result => result.pending).length };
}

async function generateCopies(
  ctx: ActionCtx, owner: string, store: EvidenceB2Store, bytes: Uint8Array, mime: string, sourceSha256: string,
  mediumTransformation = "webp-medium",
) {
  const copies = await makeManagedWebpCopies(bytes, mime);
  const ref = randomUUID();
  const written: B2Object[] = [];
  const verifiedAt = new Date().toISOString();
  const put = async (slot: typeof cleanupSlots[number]) => {
    const copy = copies[slot];
    const objectKey = privateEvidenceObjectKey(store.config.environment, ref, slot);
    const stored = await store.put({ objectKey, bytes: copy.bytes, contentType: "image/webp" });
    const object = { ...stored, objectKey, bucketClass: "private" as const, bucketName: store.config.bucket,
      contentType: "image/webp", sizeBytes: copy.bytes.length, width: copy.width, height: copy.height,
      metadataClean: true, verifiedAt, transformation: slot === "medium" ? mediumTransformation : "webp-tiny", sourceSha256 };
    written.push(object);
    if (!await verifyPinnedObject(store, object)) throw new Error("The viewing copy could not be verified.");
    return object;
  };
  try {
    const tiny = await put("tiny");
    const medium = await put("medium");
    return { tiny, medium };
  } catch (error) {
    await discardCopies(ctx, owner, store, written);
    throw error;
  }
}

async function discardCopies(ctx: ActionCtx, owner: string, store: EvidenceB2Store, objects: B2Object[]) {
  if (!objects.length) return;
  const ids = await ctx.runMutation(data.discardGeneratedCopies, { vaultOwnerId: owner, objects });
  await reclaimObjects(ctx, store, ids);
}

const noStorage = () => new ConvexError("Private file storage is unavailable. Try again later.");

export const trimOwnerOriginal = internalAction({
  args: mediaTarget,
  handler: async (ctx, args): Promise<MediaRemoval> => {
    const details = await ctx.runQuery(data.getManagedMedia, args);
    if (!details) throw new ConvexError("This file is no longer in the vault.");
    const { row, file } = details;
    if (row.trimmedOriginal) throw new ConvexError("This original has already been removed.");
    const store = privateStore();
    let newCopies: Pick<Renditions, "tiny" | "medium"> | undefined;
    let expectedOriginal: string;
    let expectedPair: string | undefined;
    if (canTrimB2Original(row) && row.b2Original) {
      if (!store || !usesPrivateBucket(store, row.b2Original)) throw noStorage();
      for (const slot of cleanupSlots) {
        if (!await verifyPinnedObject(store, row.b2Renditions![slot])) {
          throw new ConvexError("The viewing copies could not be verified. The original is still in the vault.");
        }
      }
      expectedOriginal = b2ObjectIdentity(row.b2Original);
      expectedPair = renditionPair(row.b2Renditions!);
    } else if (row.storageId) {
      if (!file || !canTrimConvexOriginal(row, file.size, !!store) || !store) {
        throw new ConvexError("This original can only be removed once the image has viewing copies.");
      }
      const blob = await ctx.storage.get(row.storageId);
      if (!blob || blob.size !== file.size) throw new ConvexError("The original could not be read. Try again.");
      const sha256 = storageSha256Hex(file.sha256);
      newCopies = await generateCopies(ctx, args.vaultOwnerId, store, new Uint8Array(await blob.arrayBuffer()), row.mimeType!, sha256);
      expectedOriginal = row.storageId;
    } else {
      throw new ConvexError("Only an image with viewing copies can have its original removed.");
    }
    let result: FunctionReturnType<typeof data.trimOriginal>;
    try {
      result = await ctx.runMutation(data.trimOriginal, { ...args, privateBucket: store?.config.bucket, expectedOriginal, expectedPair, newCopies });
    } catch (error) {
      if (newCopies && store) await discardCopies(ctx, args.vaultOwnerId, store, Object.values(newCopies));
      throw error;
    }
    const reclaimed = await reclaimObjects(ctx, store, result.deletions);
    const { storage } = await ctx.runQuery(data.cleanupStatus, { vaultOwnerId: args.vaultOwnerId });
    return { freedBytes: result.freedBytes + reclaimed.bytes, sharedStillRetained: result.sharedStillRetained,
      deletionPending: reclaimed.pending > 0, storage };
  },
});

export const deleteManagedMedia = internalAction({
  args: mediaTarget,
  handler: async (ctx, args): Promise<MediaRemoval> => {
    const store = privateStore();
    const result = await ctx.runMutation(data.archiveMedia, { ...args, privateBucket: store?.config.bucket });
    const reclaimed = await reclaimObjects(ctx, store, result.deletions);
    const { storage } = await ctx.runQuery(data.cleanupStatus, { vaultOwnerId: args.vaultOwnerId });
    return { freedBytes: result.freedBytes + reclaimed.bytes, sharedStillRetained: result.sharedStillRetained,
      deletionPending: reclaimed.pending > 0, storage };
  },
});

export const previewCleanup = action({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, args): Promise<CleanupPreview> => {
    const vaultOwnerId = await authorizedOwner(ctx, "storageCleanup.previewCleanup", args.vaultOwnerId);
    const large = new Map<string, number>();
    const legacy = new Map<string, number>();
    const groups = new Map<string, Map<string, { bytes: number; rows: number }>>();
    let cursor: string | null = null;
    do {
      const page: FunctionReturnType<typeof data.cleanupPage> = await ctx.runQuery(data.cleanupPage, { vaultOwnerId, cursor, preview: true });
      for (const row of page.rows) {
        if (row.large) large.set(b2ObjectIdentity(row.large), row.large.sizeBytes);
        for (const copy of [row.tiny, row.medium]) {
          if (copy && copy.contentType !== "image/webp") legacy.set(b2ObjectIdentity(copy), copy.sizeBytes);
        }
        const original = row.original ?? row.convex;
        if (!original) continue;
        const physicalKey = "key" in original ? original.key : b2ObjectIdentity(original);
        const groupKey = JSON.stringify(["key" in original ? "convex" : "b2", original.sha256, original.sizeBytes, original.contentType]);
        const physical = groups.get(groupKey) ?? new Map<string, { bytes: number; rows: number }>();
        const member = physical.get(physicalKey);
        if (member) member.rows++;
        else physical.set(physicalKey, { bytes: original.sizeBytes, rows: 1 });
        groups.set(groupKey, physical);
      }
      cursor = page.nextCursor;
    } while (cursor);
    const duplicateBlobs = { duplicateRowCount: 0, uniqueGroups: 0, reclaimableBytes: 0 };
    for (const members of groups.values()) {
      if (members.size < 2) continue;
      duplicateBlobs.uniqueGroups++;
      for (const { bytes, rows } of [...members.values()].slice(1)) {
        duplicateBlobs.duplicateRowCount += rows;
        duplicateBlobs.reclaimableBytes += bytes;
      }
    }
    const sum = (bytes: Iterable<number>) => [...bytes].reduce((a, b) => a + b, 0);
    const unusedLargeCopies = { count: large.size, bytes: sum(large.values()) };
    const currentBytes = sum(legacy.values());
    const legacyJpegCopies = { count: legacy.size, currentBytes, estimatedSavingsBytes: Math.floor(currentBytes * 0.35) };
    return { unusedLargeCopies, legacyJpegCopies, duplicateBlobs, originalsDeleted: 0,
      totalEstimatedSavingsBytes: unusedLargeCopies.bytes + legacyJpegCopies.estimatedSavingsBytes + duplicateBlobs.reclaimableBytes };
  },
});

async function convertCopies(ctx: ActionCtx, owner: string, store: EvidenceB2Store, row: Media) {
  const oldCopies = row.b2Renditions;
  if (!oldCopies) return null;
  const source = row.b2Original ?? oldCopies.medium;
  const sourceSha256 = row.b2Original?.sha256 ?? row.trimmedOriginal?.sha256
    ?? row.externalOriginal?.sha256 ?? oldCopies.medium.sourceSha256 ?? source.sha256;
  const lineage = sha256Hex(new TextEncoder().encode(JSON.stringify([renditionPair(oldCopies), sourceSha256])));
  const transformation = `webp-medium from ${lineage}`;
  const replacement = await ctx.runQuery(data.getConvertedCopies, { vaultOwnerId: owner, transformation });
  let newCopies: Pick<Renditions, "tiny" | "medium">;
  let reuseCopies = false;
  if (replacement) {
    if (!(await Promise.all(Object.values(replacement).map(copy => verifyPinnedObject(store, copy)))).every(Boolean)) {
      throw new Error("The replacement copies could not be verified.");
    }
    newCopies = replacement;
    reuseCopies = true;
  } else {
    if (!usesPrivateBucket(store, source) || source.sizeBytes > EVIDENCE_ORIGINAL_MAX_BYTES) throw noStorage();
    const bytes = await store.read(source.objectKey, source.versionId);
    if (bytes.length !== source.sizeBytes || sha256Hex(bytes) !== source.sha256) {
      throw new Error("The image could not be verified.");
    }
    newCopies = await generateCopies(ctx, owner, store, bytes, source.contentType, sourceSha256, transformation);
  }
  let result: FunctionReturnType<typeof data.publishWebpCopies>;
  try {
    result = await ctx.runMutation(data.publishWebpCopies, {
      vaultOwnerId: owner, mediaId: row._id, privateBucket: store.config.bucket,
      oldCopies: { tiny: oldCopies.tiny, medium: oldCopies.medium }, newCopies, source, reuseCopies,
    });
  } catch (error) {
    if (!reuseCopies) await discardCopies(ctx, owner, store, Object.values(newCopies));
    throw error;
  }
  if (!result && !reuseCopies) await discardCopies(ctx, owner, store, Object.values(newCopies));
  return result;
}

const phases = ["index", "large", "webp", "duplicate"] as const;
type Phase = typeof phases[number];

function cleanupPosition(cursor: string | null | undefined, enabled: Phase[]) {
  if (!cursor || cursor.length > 16_384) return { phase: enabled[0], cursor: null };
  try {
    const [phase, after] = JSON.parse(cursor);
    if (enabled.includes(phase) && typeof after === "string") return { phase: phase as Phase, cursor: after || null };
  } catch { /* The same operation can be restarted without a cursor. */ }
  throw new ConvexError("Cleanup settings changed. Start cleanup again.");
}

export const runCleanupStep = action({
  args: cleanupArgs,
  handler: async (ctx, args): Promise<CleanupStep> => {
    const vaultOwnerId = await authorizedOwner(ctx, "storageCleanup.runCleanupStep", args.vaultOwnerId);
    const store = privateStore();
    const { referencesReady } = await ctx.runQuery(data.cleanupStatus, { vaultOwnerId });
    const enabled = phases.filter(phase =>
      phase === "large" ? args.tasks?.dropLarge !== false :
        phase === "webp" ? args.tasks?.convertWebp !== false : args.tasks?.dedupeDuplicates !== false);
    const position = cleanupPosition(args.cursor, enabled);
    const reclaimed = { largeCopiesBytes: 0, webpSavedBytes: 0, duplicateBytes: 0, totalBytes: 0 };
    const counts = { largeDropped: 0, webpConverted: 0, duplicatesLinked: 0 };
    let b2Unavailable = false, referencesPreparing = false, skipped = 0, pendingDeletions = 0;
    let processed = 0, nextCursor: string | null = null;
    if (position.phase) {
      const page = await ctx.runQuery(data.cleanupPage, { vaultOwnerId, cursor: position.cursor });
      const nextPhase = page.nextCursor ? position.phase : enabled[enabled.indexOf(position.phase) + 1];
      nextCursor = nextPhase ? JSON.stringify([nextPhase, page.nextCursor ?? ""]) : null;
      processed = page.rows.length;
      for (const row of page.rows) {
        const target = { vaultOwnerId, mediaId: row.mediaId, privateBucket: store?.config.bucket };
        const needsB2 = position.phase === "large" && row.large || position.phase === "webp" && row.convert ||
          position.phase === "duplicate" && row.original;
        if (needsB2 && (!store || !referencesReady)) {
          b2Unavailable ||= !store;
          referencesPreparing ||= !referencesReady;
          continue;
        }
        try {
          if (position.phase === "index" && row.storageId) {
            await ctx.runMutation(data.indexConvexHash, { vaultOwnerId, mediaId: row.mediaId });
          } else if (position.phase === "large" && row.large) {
            const dropped = await ctx.runMutation(data.dropLarge, target);
            const result = await reclaimObjects(ctx, store, dropped.deletions);
            reclaimed.largeCopiesBytes += result.bytes;
            counts.largeDropped += dropped.count;
            pendingDeletions += result.pending;
          } else if (position.phase === "webp" && row.convert && store) {
            const media = (await ctx.runQuery(data.getManagedMedia, { vaultOwnerId, mediaId: row.mediaId }))?.row;
            if (!media || !media.b2Renditions || media.b2Renditions.tiny.contentType === "image/webp" &&
              media.b2Renditions.medium.contentType === "image/webp") continue;
            const updated = await convertCopies(ctx, vaultOwnerId, store, media);
            if (!updated) continue;
            const result = await reclaimObjects(ctx, store, updated.deletions);
            reclaimed.webpSavedBytes += result.bytes - updated.addedBytes;
            counts.webpConverted += updated.count;
            pendingDeletions += result.pending;
          } else if (position.phase === "duplicate" && (row.original || row.storageId)) {
            let canonicalOriginal: string | undefined, canonicalPair: string | undefined;
            if (row.original && store) {
              const canonical = await ctx.runQuery(data.getB2DedupeCandidate, { vaultOwnerId, mediaId: row.mediaId,
                privateBucket: store.config.bucket });
              if (!canonical) continue;
              const required = [canonical.original, ...(canonical.copies ? [canonical.copies.tiny, canonical.copies.medium] : [])];
              if (!(await Promise.all(required.map(object => verifyPinnedObject(store, object)))).every(Boolean)) {
                skipped++;
                continue;
              }
              canonicalOriginal = b2ObjectIdentity(canonical.original);
              canonicalPair = canonical.copies ? renditionPair(canonical.copies) : undefined;
            }
            const linked = await ctx.runMutation(data.deduplicateMedia, { ...target, canonicalOriginal, canonicalPair });
            const result = await reclaimObjects(ctx, store, linked.deletions);
            reclaimed.duplicateBytes += result.bytes + linked.freedBytes;
            counts.duplicatesLinked += linked.count;
            pendingDeletions += result.pending;
          }
        } catch {
          skipped++;
        }
      }
    }
    reclaimed.totalBytes = reclaimed.largeCopiesBytes + reclaimed.webpSavedBytes + reclaimed.duplicateBytes;
    const { storage } = await ctx.runQuery(data.cleanupStatus, { vaultOwnerId });
    return { processed, hasMore: nextCursor !== null, nextCursor, reclaimed, counts, storage,
      b2Unavailable, referencesPreparing, skipped, pendingDeletions };
  },
});
