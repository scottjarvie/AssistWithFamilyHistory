import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { isSharedPoolEvidenceKey } from "../../lib/media/evidenceStandard";
import { removeStoredBytes } from "../usageLimits";
import type { B2Object } from "./storageManagement";

type Pool = Doc<"sharedPoolBlobs">;
type Ref = Omit<Doc<"mediaObjectRefs">, "_id" | "_creationTime">;
type Ctx = Pick<MutationCtx, "db" | "scheduler">;
export const poolSlots = ["original", "tiny", "medium"] as const;

export function poolObject(pool: Pool, slot: typeof poolSlots[number]) {
  return slot === "original" ? pool.b2Original : pool.b2Renditions?.[slot];
}

export function objectVersionRefs(ctx: Pick<QueryCtx, "db">, object: Pick<B2Object, "bucketName" | "objectKey" | "versionId">) {
  return ctx.db.query("mediaObjectRefs").withIndex("by_object_version", q =>
    q.eq("bucketName", object.bucketName).eq("objectKey", object.objectKey).eq("versionId", object.versionId));
}

export async function poolForObject(ctx: Pick<QueryCtx, "db">, object: B2Object) {
  if (!isSharedPoolEvidenceKey(object.objectKey)) return;
  const [, sha256, slot] = object.objectKey.split("/").slice(-3) as [string, string, typeof poolSlots[number]];
  const candidates = ctx.db.query("sharedPoolBlobs").withIndex("by_content_identity", q => q.eq("sha256", sha256));
  for await (const pool of candidates) {
    const manifest = poolObject(pool, slot);
    if (manifest?.versionId === object.versionId && manifest.objectKey === object.objectKey &&
      manifest.bucketName === object.bucketName) return pool._id;
  }
  throw new Error("That evidence version is being removed. Retry with the current file.");
}

export async function queueUnbilledObject(ctx: Ctx, owner: string, object: B2Object) {
  if (await objectVersionRefs(ctx, object).first()) return;
  const identity = JSON.stringify([object.bucketName, object.objectKey, object.versionId]);
  if (await ctx.db.query("mediaObjectDeletions").withIndex("by_identity", q => q.eq("identity", identity)).first()) return;
  const deletionId = await ctx.db.insert("mediaObjectDeletions", { vaultOwnerId: owner, identity, object, unbilled: true });
  await ctx.scheduler.runAfter(60_000, internal.storageCleanup.retryObjectDeletion, { deletionId });
}

const ownerCountField = { original: "originalOwnerCount", tiny: "tinyOwnerCount", medium: "mediumOwnerCount" } as const;

async function updateOwner(ctx: Ctx, pool: Pool, vaultOwnerId: string, before: Ref[], after: Ref[]) {
  const prior = await ctx.db.query("sharedPoolOwners").withIndex("by_blob_owner", q =>
    q.eq("poolBlobId", pool._id).eq("vaultOwnerId", vaultOwnerId)).unique();
  const active = (refs: Ref[]) => refs.filter(ref => !ref.retained);
  const was = active(before), now = active(after);
  const refCount = (prior?.refCount ?? 0) + Number(now.length > 0) - Number(was.length > 0);
  const counts = {
    original: prior?.original ?? 0, tiny: prior?.tiny ?? 0, medium: prior?.medium ?? 0,
  };
  const patch = {
    refCount: pool.refCount + Number(now.length > 0) - Number(was.length > 0),
    ownerCount: pool.ownerCount + Number(refCount > 0) - Number(!!prior?.refCount),
    originalOwnerCount: pool.originalOwnerCount, tinyOwnerCount: pool.tinyOwnerCount, mediumOwnerCount: pool.mediumOwnerCount,
    updatedAt: Date.now(),
  };
  for (const slot of poolSlots) {
    counts[slot] += Number(now.some(ref => ref.slot === slot)) - Number(was.some(ref => ref.slot === slot));
    patch[ownerCountField[slot]] += Number(counts[slot] > 0) - Number((prior?.[slot] ?? 0) > 0);
  }
  if (prior && !refCount) await ctx.db.delete(prior._id);
  else if (prior) await ctx.db.patch(prior._id, { refCount, ...counts });
  else if (refCount) await ctx.db.insert("sharedPoolOwners", { poolBlobId: pool._id, vaultOwnerId, refCount, ...counts });
  await ctx.db.patch(pool._id, patch);

  for (const ref of before) {
    if (after.some(next => next.identity === ref.identity)) continue;
    const remaining = await ctx.db.query("mediaObjectRefs").withIndex("by_owner_identity", q =>
      q.eq("vaultOwnerId", vaultOwnerId).eq("identity", ref.identity)).first();
    const object = ref.slot && ref.slot !== "large" ? poolObject(pool, ref.slot) : undefined;
    if (!remaining && object) await removeStoredBytes(ctx, vaultOwnerId, object.sizeBytes);
  }
}

/** Reconcile counts and retire exact versions in the same transaction as the last unlink. */
export async function syncSharedPoolRefs(ctx: Ctx, before: Ref[], after: Ref[]) {
  const pooled = (refs: Ref[]) => refs.filter(ref => ref.sharedPoolBlobId && ref.vaultOwnerId);
  const old = pooled(before), next = pooled(after);
  const signature = (refs: Ref[]) => refs.map(ref =>
    JSON.stringify([ref.vaultOwnerId, ref.identity, ref.retained, ref.slot])).sort().join("\n");
  if (signature(old) === signature(next)) return;
  const pools = new Set([...old, ...next].map(ref => ref.sharedPoolBlobId!));
  for (const poolId of pools) {
    const previous = old.filter(ref => ref.sharedPoolBlobId === poolId);
    const current = next.filter(ref => ref.sharedPoolBlobId === poolId);
    const owners = new Set([...previous, ...current].map(ref => ref.vaultOwnerId!));
    for (const owner of owners) {
      const pool = await ctx.db.get(poolId);
      if (!pool) throw new Error("Missing shared evidence manifest.");
      await updateOwner(ctx, pool, owner, previous.filter(ref => ref.vaultOwnerId === owner),
        current.filter(ref => ref.vaultOwnerId === owner));
    }
    if (previous.some(ref => !current.some(candidate => candidate.identity === ref.identity))) {
      await retirePoolObjects(ctx, poolId, previous[0].vaultOwnerId!);
    }
  }
}

async function retirePoolObjects(ctx: Ctx, poolId: Id<"sharedPoolBlobs">, owner: string) {
  const pool = await ctx.db.get(poolId);
  if (!pool) return;
  const pinned = async (object: B2Object) => !!await objectVersionRefs(ctx, object).first();
  const original = pool.b2Original;
  const pair = pool.b2Renditions;
  const retireOriginal = original && !await pinned(original);
  const retirePair = pair && !await pinned(pair.tiny) && !await pinned(pair.medium);
  if (retireOriginal) await queueUnbilledObject(ctx, owner, original);
  if (retirePair) {
    await queueUnbilledObject(ctx, owner, pair.tiny);
    await queueUnbilledObject(ctx, owner, pair.medium);
  }
  if ((!original || retireOriginal) && (!pair || retirePair)) await ctx.db.delete(poolId);
  else if (retireOriginal || retirePair) await ctx.db.patch(poolId, {
    ...(retireOriginal ? { b2Original: undefined } : {}),
    ...(retirePair ? { b2Renditions: undefined } : {}),
    updatedAt: Date.now(),
  });
}
