import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./searchServer";
import { b2ObjectIdentity } from "./lib/mediaFootprint";
import { b2ObjectValidator, type B2Object } from "./lib/storageManagement";
import { queueUnbilledObject } from "./lib/sharedPoolRefs";
import { addCopies } from "./usageLimits";
import { isSharedPoolEvidenceKey, sharedPoolEvidenceObjectKey } from "../lib/media/evidenceStandard";

const identityArgs = { sha256: v.string(), sizeBytes: v.number(), contentType: v.string() };
export const poolRenditionsValidator = v.object({ tiny: b2ObjectValidator, medium: b2ObjectValidator });
export const poolUploadValidator = v.object({
  environment: v.string(),
  peerMediaId: v.optional(v.id("media")),
  renditionDigests: v.optional(v.object({ tiny: v.string(), medium: v.string() })),
  original: v.optional(b2ObjectValidator),
  renditions: v.optional(poolRenditionsValidator),
});

type Identity = { sha256: string; sizeBytes: number; contentType: string };
type Pool = Doc<"sharedPoolBlobs">;
type Media = Doc<"media">;
type Needs = { needsOriginal: boolean; needsRenditions: boolean };
export type PoolCandidate = { kind: "unique" } | { kind: "pool_hit"; poolBlob: Pool } |
  { kind: "promote_peer"; peerMediaId: Id<"media">; poolBlob: Pool | null };

function findPool(ctx: QueryCtx, identity: Identity) {
  return ctx.db.query("sharedPoolBlobs").withIndex("by_content_identity", q =>
    q.eq("sha256", identity.sha256).eq("sizeBytes", identity.sizeBytes).eq("contentType", identity.contentType)).unique();
}

function matchesIdentity(object: Identity | undefined, identity: Identity) {
  return object?.sha256 === identity.sha256 && object.sizeBytes === identity.sizeBytes &&
    object.contentType === identity.contentType;
}

function matchesPeer(row: Media | null, identity: Identity, owner: string): row is Media & { vaultOwnerId: string } {
  return !!row?.vaultOwnerId && row.vaultOwnerId !== owner && row.archivedAt === undefined &&
    row.mediaState === "ready" && (matchesIdentity(row.b2Original, identity) ||
      (row.externalOriginal?.checksumSource === "server_verified" && matchesIdentity(row.externalOriginal, identity)));
}

function ownerObjectRefs(ctx: QueryCtx, owner: string, object: B2Object) {
  return ctx.db.query("mediaObjectRefs").withIndex("by_owner_identity", q =>
    q.eq("vaultOwnerId", owner).eq("identity", b2ObjectIdentity(object)));
}

function objectsNeeded(pool: Pick<Pool, "b2Original" | "b2Renditions">, needs: Needs) {
  return [needs.needsOriginal ? pool.b2Original : undefined,
    needs.needsRenditions ? pool.b2Renditions?.tiny : undefined,
    needs.needsRenditions ? pool.b2Renditions?.medium : undefined].filter((object): object is B2Object => !!object);
}

/** Only the post-verification finish path may use this index. */
export async function poolCandidate(ctx: QueryCtx, args: Identity & Needs & { vaultOwnerId: string }): Promise<PoolCandidate> {
  const pool = await findPool(ctx, args);
  if (pool) {
    const objects = objectsNeeded(pool, args);
    // Keep existing within-vault behavior for uploads that bypassed begin's
    // dedupe (e.g. selected-people grants or a change in storage mode).
    if ((await Promise.all(objects.map(object => ownerObjectRefs(ctx, args.vaultOwnerId, object).first()))).some(Boolean)) {
      return { kind: "unique" };
    }
    if ((!args.needsOriginal || pool.b2Original) && (!args.needsRenditions || pool.b2Renditions)) {
      return { kind: "pool_hit", poolBlob: pool };
    }
  }
  const [earlierOriginal, earlierExternal, laterOriginal, laterExternal] = await Promise.all(
    (["earlier", "later"] as const).flatMap(side => [
      ctx.db.query("media").withIndex("by_original_hash_global", q => {
        const match = q.eq("b2Original.sha256", args.sha256).eq("archivedAt", undefined).eq("mediaState", "ready")
          .eq("b2Original.sizeBytes", args.sizeBytes).eq("b2Original.contentType", args.contentType);
        return side === "earlier" ? match.gt("vaultOwnerId", "").lt("vaultOwnerId", args.vaultOwnerId)
          : match.gt("vaultOwnerId", args.vaultOwnerId);
      }).first(),
      ctx.db.query("media").withIndex("by_external_hash_global", q => {
        const match = q.eq("externalOriginal.sha256", args.sha256).eq("archivedAt", undefined).eq("mediaState", "ready")
          .eq("externalOriginal.sizeBytes", args.sizeBytes).eq("externalOriginal.contentType", args.contentType)
          .eq("externalOriginal.checksumSource", "server_verified");
        return side === "earlier" ? match.gt("vaultOwnerId", "").lt("vaultOwnerId", args.vaultOwnerId)
          : match.gt("vaultOwnerId", args.vaultOwnerId);
      }).first(),
    ]),
  );
  const peer = earlierOriginal ?? laterOriginal ?? earlierExternal ?? laterExternal;
  return peer ? { kind: "promote_peer", peerMediaId: peer._id, poolBlob: pool } : { kind: "unique" };
}

export const lookupPoolCandidate = internalQuery({
  args: { vaultOwnerId: v.string(), ...identityArgs, needsOriginal: v.boolean(), needsRenditions: v.boolean() },
  handler: poolCandidate,
});

type PoolUpload = {
  environment: string;
  peerMediaId?: Id<"media">;
  renditionDigests?: { tiny: string; medium: string };
  original?: B2Object;
  renditions?: NonNullable<Pool["b2Renditions"]>;
};

/** Select current manifests in the commit transaction, fencing delayed finish/cleanup races. */
export async function preparePoolCommit(ctx: MutationCtx, owner: string, staged: B2Object, needs: Needs, upload: PoolUpload) {
  const pool = await findPool(ctx, staged);
  const peer = upload.peerMediaId ? await ctx.db.get(upload.peerMediaId) : null;
  const canPromote = matchesPeer(peer, staged, owner);
  const b2Original = pool?.b2Original ?? (canPromote ? upload.original : undefined);
  const b2Renditions = pool?.b2Renditions ?? (canPromote ? upload.renditions : undefined);
  if ((needs.needsOriginal && !b2Original) || (needs.needsRenditions && !b2Renditions)) return null;
  const keyMatches = (object: B2Object, slot: "original" | "tiny" | "medium") =>
    object.bucketClass === "private" && object.bucketName === staged.bucketName &&
    object.objectKey === sharedPoolEvidenceObjectKey(upload.environment, staged.sha256, slot);
  if (b2Original && (!keyMatches(b2Original, "original") || !matchesIdentity(b2Original, staged))) return null;
  for (const slot of ["tiny", "medium"] as const) {
    const copy = b2Renditions?.[slot];
    if (copy && (!keyMatches(copy, slot) || !copy.metadataClean || copy.contentType !== "image/webp" ||
        copy.sourceSha256 !== staged.sha256 || (needs.needsRenditions && copy.sha256 !== upload.renditionDigests?.[slot]))) return null;
  }
  const selected = objectsNeeded({ b2Original, b2Renditions }, needs);
  for (const object of selected) {
    if (await ownerObjectRefs(ctx, owner, object).first() ||
        await ctx.db.query("mediaObjectDeletions").withIndex("by_identity", q =>
          q.eq("identity", b2ObjectIdentity(object))).first()) return null;
  }
  return { pool, b2Original, b2Renditions, peerMediaId: canPromote ? peer._id : undefined };
}

export async function publishPool(ctx: MutationCtx, staged: B2Object, selection: NonNullable<Awaited<ReturnType<typeof preparePoolCommit>>>) {
  const { pool, b2Original, b2Renditions, peerMediaId } = selection;
  const manifests = { b2Original, b2Renditions, updatedAt: Date.now() };
  let poolBlobId = pool?._id;
  if (!poolBlobId) {
    poolBlobId = await ctx.db.insert("sharedPoolBlobs", {
      sha256: staged.sha256, sizeBytes: staged.sizeBytes, contentType: staged.contentType, ...manifests,
      createdAt: manifests.updatedAt, refCount: 0, ownerCount: 0, originalOwnerCount: 0, tinyOwnerCount: 0, mediumOwnerCount: 0,
    });
  } else if (b2Original !== pool?.b2Original || b2Renditions !== pool?.b2Renditions) {
    await ctx.db.patch(poolBlobId, manifests);
  }
  if (peerMediaId) await ctx.scheduler.runAfter(0, internal.sharedPool.adoptPeerIntoPool, { poolBlobId, peerMediaId });
  return poolBlobId;
}

export const adoptPeerIntoPool = internalMutation({
  args: { poolBlobId: v.id("sharedPoolBlobs"), peerMediaId: v.id("media") },
  handler: async (ctx, { poolBlobId, peerMediaId }) => {
    const [pool, peer] = await Promise.all([ctx.db.get(poolBlobId), ctx.db.get(peerMediaId)]);
    if (!pool || !matchesPeer(peer, pool, "")) return;
    // Older rows may predate the global version-reference projection.
    const references = await ctx.db.query("searchBuildState").withIndex("by_table", q =>
      q.eq("table", "personStorageRows")).unique();
    if (!references?.complete) return;
    const owner = peer.vaultOwnerId;
    const detached: B2Object[] = [];
    const patches = new Map<Id<"media">, Partial<Pick<Media, "b2Original" | "b2Renditions">>>();
    const repoint = (old: B2Object, next: B2Object): B2Object =>
      ({ ...old, objectKey: next.objectKey, versionId: next.versionId });
    const eligible = async (old: B2Object | undefined, next: B2Object | undefined): Promise<Id<"media">[]> => {
      if (!old || !next || old.bucketClass !== "private" || old.bucketName !== next.bucketName ||
        old.sha256 !== next.sha256 || old.sizeBytes !== next.sizeBytes || old.contentType !== next.contentType ||
        isSharedPoolEvidenceKey(old.objectKey)) return [];
      // Transfer a bounded local alias group together. Retained history or a
      // larger group keeps its existing objects and logical charge intact.
      const refs = await ownerObjectRefs(ctx, owner, old).take(7);
      if (refs.length > 6 || refs.some(ref => ref.retained) || !refs.some(ref => ref.mediaId === peerMediaId) ||
        await ownerObjectRefs(ctx, owner, next).first()) return [];
      return refs.map(ref => ref.mediaId);
    };
    const originals = await eligible(peer.b2Original, pool.b2Original);
    if (originals.length) {
      for (const mediaId of originals) {
        const row = await ctx.db.get(mediaId);
        if (!row?.b2Original) throw new Error("Missing original for linked evidence.");
        patches.set(mediaId, { b2Original: repoint(row.b2Original, pool.b2Original!) });
      }
      detached.push(peer.b2Original!);
    }
    if (peer.b2Renditions && pool.b2Renditions) {
      const tiny = await eligible(peer.b2Renditions.tiny, pool.b2Renditions.tiny);
      const medium = new Set(await eligible(peer.b2Renditions.medium, pool.b2Renditions.medium));
      if (tiny.length && tiny.length === medium.size && tiny.every(id => medium.has(id))) {
        for (const mediaId of tiny) {
          const row = await ctx.db.get(mediaId);
          if (!row?.b2Renditions) throw new Error("Missing viewing copies for linked evidence.");
          patches.set(mediaId, {
            ...patches.get(mediaId), b2Renditions: {
              ...row.b2Renditions,
              tiny: repoint(row.b2Renditions.tiny, pool.b2Renditions.tiny),
              medium: repoint(row.b2Renditions.medium, pool.b2Renditions.medium),
            },
          });
        }
        detached.push(peer.b2Renditions.tiny, peer.b2Renditions.medium);
      }
    }
    if (!detached.length) return;
    for (const [mediaId, patch] of patches) await ctx.db.patch(mediaId, patch);
    // Exact equal-sized copies replace these versions on the same owner's ledger.
    await addCopies(ctx, owner, 0);
    for (const object of detached) await queueUnbilledObject(ctx, owner, object);
  },
});

export const discardUnattachedVersions = internalMutation({
  args: { owner: v.string(), objects: v.array(b2ObjectValidator) },
  handler: async (ctx, { owner, objects }) => {
    // A promotion can lose a race, fail quota checks, or outlive its session.
    // An attached exact version is protected even if the action lost its receipt.
    for (const object of objects) await queueUnbilledObject(ctx, owner, object);
  },
});

const sweepDelay = 30 * 60_000;
// Leave time for the entire immediate retry chain before another sweep starts.
const sweepRetryDelay = 4 * 60 * 60_000;

export const scheduleVersionSweep = internalMutation({
  args: { sha256: v.string(), owner: v.string() },
  handler: async (ctx, args) => {
    const startAt = Date.now() + sweepDelay;
    const cutoff = startAt - 15 * 60_000;
    const sweepId = await ctx.db.insert("poolVersionSweeps", { ...args, cutoff, retryAt: startAt + sweepRetryDelay });
    await ctx.scheduler.runAt(startAt, internal.mediaEvidenceStorage.sweepUnattachedPoolVersions, { ...args, sweepId, cutoff });
  },
});

export const completeVersionSweep = internalMutation({
  args: { sweepId: v.id("poolVersionSweeps") },
  handler: async (ctx, { sweepId }) => {
    if (await ctx.db.get(sweepId)) await ctx.db.delete(sweepId);
  },
});

export const redriveVersionSweeps = internalMutation({
  args: { before: v.number() },
  handler: async (ctx, { before }) => {
    const sweeps = await ctx.db.query("poolVersionSweeps")
      .withIndex("by_retry_at", q => q.lte("retryAt", before)).take(40);
    for (const { _id: sweepId, sha256, owner, cutoff } of sweeps) {
      await ctx.db.patch(sweepId, { retryAt: Date.now() + sweepRetryDelay });
      await ctx.scheduler.runAfter(0, internal.mediaEvidenceStorage.sweepUnattachedPoolVersions, { sha256, owner, cutoff, sweepId });
    }
    if (sweeps.length === 40) await ctx.scheduler.runAfter(0, internal.sharedPool.redriveVersionSweeps, { before });
  },
});
