import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./searchServer";
import { authorizeOwnedReferenceMutation } from "./access";
import { b2ObjectIdentity, mediaB2Objects, viewingCopyBytes } from "./lib/mediaFootprint";
import { deleteUnreferencedConvexFile, storageSha256Hex } from "./lib/convexMediaStorage";
import { canTrimB2Original, canTrimConvexOriginal, hasLegacyCopies, isActiveStorageMedia, mediaTarget,
  storageMediaArgs, type B2Object, type Media, type Renditions } from "./lib/storageManagement";
import { addCopies, removeStoredBytes, summaryFor } from "./usageLimits";
import { formatPersonName } from "./vaultCore";
import { isSharedPoolEvidenceKey } from "../lib/media/evidenceStandard";
import { CONVEX_THUMBNAIL_MAX_BYTES } from "../lib/media/cardPreview";
import { b2ObjectValidator } from "./lib/storageManagement";

const ownerPageArgs = { vaultOwnerId: v.string(), cursor: v.union(v.string(), v.null()) };
const targetWithBucket = { ...mediaTarget, privateBucket: v.optional(v.string()) };
const activeMedia = (ctx: QueryCtx, owner: string) => ctx.db.query("media")
  .withIndex("by_owner_active", q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined));
const availableMedia = (row: Media | null, owner: string): row is Media =>
  !!row && row.vaultOwnerId === owner && isActiveStorageMedia(row);
const liveState = (q: Parameters<Parameters<ReturnType<typeof activeMedia>["filter"]>[0]>[0]) =>
  q.or(q.eq(q.field("mediaState"), undefined), q.eq(q.field("mediaState"), "ready"));
const originalsFilter = (q: Parameters<Parameters<ReturnType<typeof activeMedia>["filter"]>[0]>[0]) =>
  q.or(q.neq(q.field("b2Original"), undefined), q.neq(q.field("storageId"), undefined));

async function ownedMedia(
  ctx: MutationCtx, args: { vaultOwnerId: string; mediaId: Id<"media"> }, name: string, includeUnavailable = false,
) {
  const row = await authorizeOwnedReferenceMutation(ctx, name, args.vaultOwnerId, await ctx.db.get(args.mediaId), "Media item");
  if (row.vaultOwnerId !== args.vaultOwnerId || row.archivedAt !== undefined) return null;
  return includeUnavailable || isActiveStorageMedia(row) ? row : null;
}

function ownerRefsFor(ctx: Pick<QueryCtx, "db">, vaultOwnerId: string, object: B2Object) {
  return ctx.db.query("mediaObjectRefs").withIndex("by_owner_identity", q =>
    q.eq("vaultOwnerId", vaultOwnerId).eq("identity", b2ObjectIdentity(object)));
}

export const getOwnerMediaPage = internalQuery({
  args: { ...storageMediaArgs, privateBucket: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { vaultOwnerId, privateBucket } = args;
    const query = args.sort === "recent" ? activeMedia(ctx, vaultOwnerId) : ctx.db.query("media")
      .withIndex("by_owner_size", q => q.eq("vaultOwnerId", vaultOwnerId).eq("archivedAt", undefined));
    const page = await query.order("desc").filter(q => {
      const originals = originalsFilter(q);
      if (args.filter === "with_originals") return originals;
      if (args.filter === "external_only") return q.and(q.not(originals), q.neq(q.field("externalOriginal"), undefined));
      return q.eq(q.field("archivedAt"), undefined);
    }).paginate({ cursor: args.cursor ?? null, numItems: Math.max(1, Math.min(50, Math.floor(args.limit ?? 20))),
      maximumRowsRead: 400, maximumBytesRead: 2_000_000 });
    const rows = await Promise.all(page.page.map(async row => {
      const [file, people, peers] = await Promise.all([
        row.storageId ? ctx.db.system.get(row.storageId) : null,
        Promise.all(row.personIds.map(id => ctx.db.get(id))),
        row.b2Original ? ownerRefsFor(ctx, vaultOwnerId, row.b2Original).filter(q => q.and(
          q.eq(q.field("retained"), false), q.neq(q.field("mediaId"), row._id))).collect()
          : row.storageId ? ctx.db.query("media").withIndex("by_storage", q => q.eq("storageId", row.storageId))
            .filter(q => q.and(q.eq(q.field("vaultOwnerId"), vaultOwnerId), q.eq(q.field("archivedAt"), undefined),
              q.neq(q.field("_id"), row._id))).collect()
            : row.b2Renditions ? ownerRefsFor(ctx, vaultOwnerId, row.b2Renditions.medium)
              .filter(q => q.and(q.eq(q.field("retained"), false),
                q.neq(q.field("mediaId"), row._id))).collect() : [],
      ]);
      const canTrimOriginal = canTrimB2Original(row) && row.b2Original?.bucketName === privateBucket ||
        canTrimConvexOriginal(row, file?.size ?? 0, !!privateBucket);
      const hasVaultOriginal = !!(row.b2Original || file);
      const canPreview = row.mediaState === "ready" && (row.renditionState === undefined || row.renditionState === "ready") && !!row.b2Renditions?.tiny ||
        !row.b2Original && !row.b2Renditions && !!file && file.size <= CONVEX_THUMBNAIL_MAX_BYTES && row.mimeType?.startsWith("image/");
      return {
        mediaId: row._id, title: row.title, type: row.type, mimeType: row.mimeType ?? null,
        personLinks: people.flatMap(person => person?.vaultOwnerId === vaultOwnerId && person.archivedAt === undefined
          ? [{ personId: person._id, displayName: formatPersonName(person) }] : []),
        previewUrl: canPreview ? `/api/media/${row._id}/file?rendition=tiny` : null,
        originalBytes: row.b2Original?.sizeBytes ?? file?.size ?? 0,
        viewingCopyBytes: viewingCopyBytes(row), convexBytes: file?.size ?? 0,
        hasVaultOriginal, canTrimOriginal, isSharedBlob: peers.length > 0, sharedPeerCount: peers.length,
        externalOriginalUrl: row.externalOriginal?.canonicalUrl ?? null,
        externalOriginalBytes: row.externalOriginal?.sizeBytes ?? 0, createdAt: row.createdAt,
      };
    }));
    return { rows: args.filter === "with_originals" ? rows.filter(row => row.hasVaultOriginal) : rows,
      nextCursor: page.isDone ? null : page.continueCursor };
  },
});

export const countOwnerOriginalsPage = internalQuery({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, { vaultOwnerId }) => {
    const [b2, convex] = await Promise.all([
      ctx.db.query("media").withIndex("by_owner_b2_original", q =>
        q.eq("vaultOwnerId", vaultOwnerId).eq("archivedAt", undefined).gt("b2Original.sizeBytes", undefined)).take(101),
      ctx.db.query("media").withIndex("by_owner_convex_original", q =>
        q.eq("vaultOwnerId", vaultOwnerId).eq("archivedAt", undefined).gt("storageId", undefined)).take(101),
    ]);
    const originals = new Set(b2.map(row => row._id));
    const valid = await Promise.all(convex.map(async row => row.storageId && await ctx.db.system.get(row.storageId)));
    for (const [index, row] of convex.entries()) if (valid[index]) originals.add(row._id);
    return { totalWithOriginals: Math.min(100, originals.size),
      ...(originals.size > 100 || convex.length > 100 ? { totalWithOriginalsCapped: true } : {}) };
  },
});

export const getManagedMedia = internalQuery({
  args: mediaTarget,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.mediaId);
    if (!availableMedia(row, args.vaultOwnerId)) return null;
    return { row, file: row.storageId ? await ctx.db.system.get(row.storageId) : null };
  },
});

export const cleanupStatus = internalQuery({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, { vaultOwnerId }) => ({
    referencesReady: (await ctx.db.query("searchBuildState").withIndex("by_table", q =>
      q.eq("table", "personStorageRows")).unique())?.complete === true,
    storage: await summaryFor(ctx, vaultOwnerId),
  }),
});

const unavailable = () => new ConvexError("Private file storage is unavailable. Try again later.");

async function assertB2DeletionReady(ctx: MutationCtx, privateBucket: string | undefined, objects: B2Object[]) {
  if (!objects.length) return;
  if (!privateBucket || objects.some(object => object.bucketClass !== "private" || object.bucketName !== privateBucket)) {
    throw unavailable();
  }
  // Until the shipped backfill has indexed every historical row, absence
  // from mediaObjectRefs does not prove the object can be removed.
  if (!(await ctx.db.query("searchBuildState").withIndex("by_table", q =>
    q.eq("table", "personStorageRows")).unique())?.complete) {
    throw new ConvexError("File references are still being prepared. Try again later.");
  }
}

async function queueUnreferencedB2(
  ctx: MutationCtx, owner: string, objects: B2Object[], receipt?: Id<"mediaDeduplicationReceipts">,
) {
  const deletions: Id<"mediaObjectDeletions">[] = [];
  let sharedStillRetained = false;
  let freedBytes = 0;
  const exact = new Map(objects.map(object => [b2ObjectIdentity(object), object]));
  for (const [identity, object] of exact) {
    const owned = await ownerRefsFor(ctx, owner, object).first();
    if (isSharedPoolEvidenceKey(object.objectKey)) {
      // Global retirement and owner accounting were handled during the unlink.
      // Report only the caller's logical result.
      if (owned) sharedStillRetained = true;
      else freedBytes += object.sizeBytes;
      continue;
    }
    const pinned = await ctx.db.query("mediaObjectRefs").withIndex("by_object_version", q =>
      q.eq("bucketName", object.bucketName).eq("objectKey", object.objectKey).eq("versionId", object.versionId)).first();
    if (pinned) {
      sharedStillRetained = true;
      continue;
    }
    const existing = await ctx.db.query("mediaObjectDeletions").withIndex("by_identity", q => q.eq("identity", identity)).unique();
    if (existing) continue;
    const deletionId = await ctx.db.insert("mediaObjectDeletions", { vaultOwnerId: owner, identity, object, receipt });
    await ctx.scheduler.runAfter(60_000, internal.storageCleanup.retryObjectDeletion, { deletionId });
    deletions.push(deletionId);
  }
  // A recount already in progress must re-read changed reference ownership
  // even when the pending object leaves the physical byte total unchanged.
  if (objects.length) await addCopies(ctx, owner, 0);
  return { deletions, sharedStillRetained, freedBytes };
}

export const pendingDeletion = internalQuery({
  args: { deletionId: v.id("mediaObjectDeletions") },
  handler: (ctx, { deletionId }) => ctx.db.get(deletionId),
});

export const abandonedDeletionPage = internalQuery({
  args: { before: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { before, cursor }) => {
    const page = await ctx.db.query("mediaObjectDeletions")
      .withIndex("by_creation_time", q => q.lte("_creationTime", before))
      .paginate({ cursor, numItems: 40 });
    return { ids: page.page.map(job => job._id), isDone: page.isDone, cursor: page.continueCursor };
  },
});

export const confirmObjectDeletion = internalMutation({
  args: { deletionId: v.id("mediaObjectDeletions") },
  handler: async (ctx, { deletionId }) => {
    const deletion = await ctx.db.get(deletionId);
    if (!deletion) return 0;
    if (!deletion.unbilled) await removeStoredBytes(ctx, deletion.vaultOwnerId, deletion.object.sizeBytes);
    if (deletion.receipt) {
      const receipt = await ctx.db.get(deletion.receipt);
      if (receipt) await ctx.db.patch(receipt._id, { savedBytes: (receipt.savedBytes ?? 0) + deletion.object.sizeBytes });
    }
    await ctx.db.delete(deletionId);
    return deletion.unbilled ? 0 : deletion.object.sizeBytes;
  },
});

const viewingCopies = v.object({ tiny: b2ObjectValidator, medium: b2ObjectValidator });
const generatedCopyBytes = (copies: Pick<Renditions, "tiny" | "medium">) => copies.tiny.sizeBytes + copies.medium.sizeBytes;

export const discardGeneratedCopies = internalMutation({
  args: { vaultOwnerId: v.string(), objects: v.array(b2ObjectValidator) },
  handler: async (ctx, { vaultOwnerId, objects }) => {
    // These versions were generated with a unique private key for this
    // attempt. Count them until provider deletion is confirmed.
    const result = await queueUnreferencedB2(ctx, vaultOwnerId, objects);
    const queued = await Promise.all(result.deletions.map(id => ctx.db.get(id)));
    const bytes = queued.reduce((sum, row) => sum + (row?.object.sizeBytes ?? 0), 0);
    if (bytes) await addCopies(ctx, vaultOwnerId, bytes);
    return result.deletions;
  },
});

export const trimOriginal = internalMutation({
  args: { ...targetWithBucket, expectedOriginal: v.string(), expectedPair: v.optional(v.string()), newCopies: v.optional(viewingCopies) },
  handler: async (ctx, args) => {
    const row = await ownedMedia(ctx, args, "yourData.trimMediaOriginal");
    if (!row) throw new ConvexError("This file is no longer in the vault.");
    const b2 = row.b2Original;
    if (b2 && canTrimB2Original(row) && b2ObjectIdentity(b2) === args.expectedOriginal &&
      row.b2Renditions && pairKey(row.b2Renditions) === args.expectedPair) {
      await assertB2DeletionReady(ctx, args.privateBucket, [b2]);
      const { sha256, sizeBytes, contentType } = b2;
      await ctx.db.patch(row._id, { b2Original: undefined, trimmedOriginal: { sha256, sizeBytes, contentType, trimmedAt: Date.now() } });
      return await queueUnreferencedB2(ctx, args.vaultOwnerId, [b2]);
    }
    const storageId = row.storageId;
    const file = storageId ? await ctx.db.system.get(storageId) : null;
    if (!storageId || storageId !== args.expectedOriginal || !file || !args.newCopies ||
      !canTrimConvexOriginal(row, file.size, !!args.privateBucket)) {
      throw new ConvexError("Only an image with viewing copies can have its original removed.");
    }
    const sha256 = storageSha256Hex(file.sha256);
    if (args.newCopies.medium.sourceSha256 !== sha256 || args.newCopies.tiny.sourceSha256 !== sha256) {
      throw new ConvexError("The file changed while its viewing copies were being prepared. Try again.");
    }
    await ctx.db.patch(row._id, {
      storageId: undefined, storageSha256: undefined, sharedBlobOfMediaId: undefined,
      b2Renditions: args.newCopies, mediaState: "ready", renditionState: "ready",
      trimmedOriginal: { sha256, sizeBytes: file.size, contentType: row.mimeType!, trimmedAt: Date.now() },
    });
    const result = await deleteUnreferencedConvexFile(ctx, storageId);
    await addCopies(ctx, args.vaultOwnerId, generatedCopyBytes(args.newCopies));
    await removeStoredBytes(ctx, args.vaultOwnerId, result.freedBytes);
    return { ...result, deletions: [] as Id<"mediaObjectDeletions">[] };
  },
});

export const archiveMedia = internalMutation({
  args: targetWithBucket,
  handler: async (ctx, args) => {
    const row = await ownedMedia(ctx, args, "yourData.deleteOwnerMedia", true);
    if (!row) return { freedBytes: 0, sharedStillRetained: false, deletions: [] as Id<"mediaObjectDeletions">[] };
    const objects = mediaB2Objects(row).filter(ref => ref.kind !== "retained").map(ref => ref.object);
    await assertB2DeletionReady(ctx, args.privateBucket, objects);
    const now = Date.now();
    await ctx.db.patch(row._id, { archivedAt: now, updatedAt: now, b2Original: undefined, b2Renditions: undefined,
      storageId: undefined, storageSha256: undefined, storageAudioDurationSeconds: undefined });
    const convex = row.storageId ? await deleteUnreferencedConvexFile(ctx, row.storageId) : { freedBytes: 0, sharedStillRetained: false };
    if (convex.freedBytes) await removeStoredBytes(ctx, args.vaultOwnerId, convex.freedBytes);
    else if (row.storageId) await addCopies(ctx, args.vaultOwnerId, 0);
    const b2 = await queueUnreferencedB2(ctx, args.vaultOwnerId, objects);
    return { ...convex, freedBytes: convex.freedBytes + b2.freedBytes, deletions: b2.deletions, sharedStillRetained: b2.sharedStillRetained || convex.sharedStillRetained };
  },
});

export const cleanupPage = internalQuery({
  args: { ...ownerPageArgs, preview: v.optional(v.boolean()) },
  handler: async (ctx, { vaultOwnerId, cursor, preview }) => {
    const page = await activeMedia(ctx, vaultOwnerId).filter(liveState)
      .paginate({ cursor, numItems: preview ? 48 : 8, maximumRowsRead: 200, maximumBytesRead: 2_000_000 });
    const rows = await Promise.all(page.page.map(async row => {
      const file = preview && row.storageId && !row.b2Original && !row.b2Renditions
        ? await ctx.db.system.get(row.storageId) : null;
      return {
        mediaId: row._id, large: row.b2Renditions?.large, convert: hasLegacyCopies(row), original: row.b2Original,
        storageId: row.storageId, mimeType: row.mimeType,
        convex: file && { key: file._id, sha256: storageSha256Hex(file.sha256), sizeBytes: file.size,
          contentType: row.mimeType ?? file.contentType ?? "application/octet-stream" },
        tiny: preview ? row.b2Renditions?.tiny : undefined,
        medium: preview ? row.b2Renditions?.medium : undefined,
      };
    }));
    return { rows, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

export const dropLarge = internalMutation({
  args: targetWithBucket,
  handler: async (ctx, args) => {
    const row = await ownedMedia(ctx, args, "storageCleanup.runCleanupStep");
    const large = row?.b2Renditions?.large;
    if (!row?.b2Renditions || !large) return { count: 0, deletions: [] };
    await assertB2DeletionReady(ctx, args.privateBucket, [large]);
    const { tiny, medium } = row.b2Renditions;
    await ctx.db.patch(row._id, { b2Renditions: { tiny, medium } });
    // Peers are visited by the same paged scan. The last reference queues the version.
    return { count: 1, ...await queueUnreferencedB2(ctx, args.vaultOwnerId, [large]) };
  },
});

function pairKey(copies: Renditions) {
  return JSON.stringify([b2ObjectIdentity(copies.tiny), b2ObjectIdentity(copies.medium)]);
}

function convertedMedia(ctx: QueryCtx, vaultOwnerId: string, transformation: string) {
  return ctx.db.query("media").withIndex("by_owner_rendition_transformation", q =>
    q.eq("vaultOwnerId", vaultOwnerId).eq("archivedAt", undefined).eq("b2Renditions.medium.transformation", transformation))
    .filter(liveState).first();
}

export const getConvertedCopies = internalQuery({
  args: { vaultOwnerId: v.string(), transformation: v.string() },
  handler: async (ctx, args) => {
    const row = await convertedMedia(ctx, args.vaultOwnerId, args.transformation);
    return row?.b2Renditions ? { tiny: row.b2Renditions.tiny, medium: row.b2Renditions.medium } : null;
  },
});

export const publishWebpCopies = internalMutation({
  args: { ...targetWithBucket, oldCopies: viewingCopies, source: b2ObjectValidator, newCopies: viewingCopies,
    reuseCopies: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ownedMedia(ctx, args, "storageCleanup.runCleanupStep");
    if (!row?.b2Renditions || !hasLegacyCopies(row) || pairKey(row.b2Renditions) !== pairKey(args.oldCopies) ||
      b2ObjectIdentity(row.b2Original ?? row.b2Renditions.medium) !== b2ObjectIdentity(args.source)) return null;
    const oldCopies = [args.oldCopies.tiny, args.oldCopies.medium];
    await assertB2DeletionReady(ctx, args.privateBucket, oldCopies);
    const replacement = await convertedMedia(ctx, args.vaultOwnerId, args.newCopies.medium.transformation!);
    if (args.reuseCopies) {
      if (!replacement?.b2Renditions || pairKey(replacement.b2Renditions) !== pairKey(args.newCopies)) return null;
    } else if (replacement) return null;
    // Update the target and its co-located peers atomically. Later pages can
    // link additional peers to this same verified replacement when a scan has
    // more aliases than a single transaction can safely rewrite.
    const refs = await ownerRefsFor(ctx, args.vaultOwnerId, args.oldCopies.medium).filter(q => q.and(
      q.eq(q.field("retained"), false),
      q.neq(q.field("mediaId"), row._id))).take(10);
    const originOf = (media: Media) => media.b2Original?.sha256 ?? media.trimmedOriginal?.sha256
      ?? media.externalOriginal?.sha256 ?? args.oldCopies.medium.sourceSha256;
    const rowOrigin = originOf(row);
    const aliases = await Promise.all(refs.map(ref => ctx.db.get(ref.mediaId)));
    const peers = [row, ...aliases.filter((peer): peer is Media =>
      availableMedia(peer, args.vaultOwnerId) && !!peer.b2Renditions && pairKey(peer.b2Renditions) === pairKey(args.oldCopies)
      && originOf(peer) === rowOrigin)];
    for (const peer of peers) {
      const sourceSha256 = rowOrigin;
      const { tiny, medium } = args.newCopies;
      await ctx.db.patch(peer._id, { b2Renditions: { tiny: { ...tiny, sourceSha256 }, medium: { ...medium, sourceSha256 },
        large: peer.b2Renditions!.large } });
    }
    const addedBytes = args.reuseCopies ? 0 : generatedCopyBytes(args.newCopies);
    if (addedBytes) await addCopies(ctx, args.vaultOwnerId, addedBytes);
    return { count: peers.length, addedBytes, ...await queueUnreferencedB2(ctx, args.vaultOwnerId, oldCopies) };
  },
});

export const indexConvexHash = internalMutation({
  args: mediaTarget,
  handler: async (ctx, args) => {
    const row = await ownedMedia(ctx, args, "storageCleanup.runCleanupStep");
    if (!row?.storageId || row.b2Original || row.b2Renditions || row.storageSha256) return;
    const file = await ctx.db.system.get(row.storageId);
    if (file && (!row.mimeType || !file.contentType || row.mimeType === file.contentType.toLowerCase())) {
      await ctx.db.patch(row._id, { storageSha256: storageSha256Hex(file.sha256), sizeBytes: file.size,
        mimeType: row.mimeType ?? file.contentType?.toLowerCase() ?? "application/octet-stream" });
    }
  },
});

async function findB2Canonical(ctx: QueryCtx, row: Media, privateBucket: string) {
  const { b2Original } = row;
  if (!b2Original || row.storageId || row.mediaState !== "ready") return null;
  return ctx.db.query("media").withIndex("by_owner_original_hash", q =>
    q.eq("vaultOwnerId", row.vaultOwnerId).eq("b2Original.sha256", b2Original.sha256)
      .eq("archivedAt", undefined).eq("mediaState", "ready"))
    .filter(q => q.and(q.eq(q.field("storageId"), undefined),
      q.eq(q.field("b2Original.sizeBytes"), b2Original.sizeBytes), q.eq(q.field("b2Original.contentType"), b2Original.contentType),
      q.eq(q.field("b2Original.bucketName"), privateBucket),
      q.eq(q.field("b2Original.bucketClass"), "private"),
      ...(row.b2Renditions ? [q.neq(q.field("b2Renditions"), undefined)] : []))).first();
}

export const getB2DedupeCandidate = internalQuery({
  args: { ...mediaTarget, privateBucket: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.mediaId);
    if (!availableMedia(row, args.vaultOwnerId) || !row.b2Original) return null;
    const candidate = await findB2Canonical(ctx, row, args.privateBucket);
    if (!candidate?.b2Original || b2ObjectIdentity(candidate.b2Original) === b2ObjectIdentity(row.b2Original)) return null;
    return { original: candidate.b2Original, copies: candidate.b2Renditions };
  },
});

export const deduplicateMedia = internalMutation({
  args: { ...targetWithBucket, canonicalOriginal: v.optional(v.string()), canonicalPair: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const empty = { count: 0, freedBytes: 0, deletions: [] as Id<"mediaObjectDeletions">[] };
    const row = await ownedMedia(ctx, args, "storageCleanup.runCleanupStep");
    if (!row) return empty;
    const { b2Original, storageId, storageSha256, mimeType, sizeBytes } = row;
    let canonical: Doc<"media"> | null = null;
    let objects: B2Object[] = [];
    if (b2Original && !storageId && row.mediaState === "ready") {
      if (!args.privateBucket || !args.canonicalOriginal) return empty;
      canonical = await findB2Canonical(ctx, row, args.privateBucket);
      if (!canonical?.b2Original || canonical._id === row._id ||
        b2ObjectIdentity(canonical.b2Original) !== args.canonicalOriginal ||
        b2ObjectIdentity(canonical.b2Original) === b2ObjectIdentity(b2Original) ||
        (canonical.b2Renditions ? pairKey(canonical.b2Renditions) : undefined) !== args.canonicalPair) return empty;
      const kept = new Set(mediaB2Objects(canonical).map(ref => b2ObjectIdentity(ref.object)));
      objects = mediaB2Objects(row).filter(ref => ref.kind !== "retained" && !kept.has(b2ObjectIdentity(ref.object))).map(ref => ref.object);
      await assertB2DeletionReady(ctx, args.privateBucket, objects);
      await ctx.db.patch(row._id, { b2Original: canonical.b2Original, b2Renditions: canonical.b2Renditions,
        renditionState: canonical.renditionState, sharedBlobOfMediaId: canonical.sharedBlobOfMediaId ?? canonical._id });
    } else if (storageId && storageSha256 && !row.b2Renditions) {
      const file = await ctx.db.system.get(storageId);
      if (!file || file.size !== sizeBytes || storageSha256Hex(file.sha256) !== storageSha256) return empty;
      const candidates = ctx.db.query("media").withIndex("by_owner_storage_sha256", q =>
        q.eq("vaultOwnerId", args.vaultOwnerId).eq("storageSha256", storageSha256).eq("archivedAt", undefined))
        .filter(q => q.and(liveState(q), q.neq(q.field("storageId"), undefined),
          q.eq(q.field("mimeType"), mimeType), q.eq(q.field("sizeBytes"), sizeBytes),
          q.eq(q.field("b2Original"), undefined), q.eq(q.field("b2Renditions"), undefined)));
      for await (const candidate of candidates) {
        const stored = candidate.storageId && await ctx.db.system.get(candidate.storageId);
        if (stored && stored.size === file.size && stored.sha256 === file.sha256 && stored.contentType === file.contentType) {
          canonical = candidate;
          break;
        }
      }
      if (!canonical || canonical.storageId === storageId) return empty;
      await ctx.db.patch(row._id, { storageId: canonical.storageId,
        sharedBlobOfMediaId: canonical.sharedBlobOfMediaId ?? canonical._id });
    } else return empty;
    const convex = storageId ? await deleteUnreferencedConvexFile(ctx, storageId) : { freedBytes: 0 };
    if (convex.freedBytes) await removeStoredBytes(ctx, args.vaultOwnerId, convex.freedBytes);
    else if (storageId) await addCopies(ctx, args.vaultOwnerId, 0);
    const receipt = await ctx.db.insert("mediaDeduplicationReceipts", {
      kind: "cleanup", vaultOwnerId: args.vaultOwnerId, operationId: String(row._id),
      requestHash: b2Original?.sha256 ?? storageSha256!, mediaId: row._id, linkedPersonIds: row.personIds,
      sharedBlob: true, savedBytes: convex.freedBytes,
    });
    const { deletions, freedBytes } = await queueUnreferencedB2(ctx, args.vaultOwnerId, objects, receipt);
    if (freedBytes) await ctx.db.patch(receipt, { savedBytes: convex.freedBytes + freedBytes });
    return { count: 1, freedBytes: convex.freedBytes + freedBytes, deletions };
  },
});
