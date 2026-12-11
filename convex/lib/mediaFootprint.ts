import type { Doc } from "../_generated/dataModel";

type Media = Doc<"media">;
type B2Object = NonNullable<Media["b2Original"]>;

export function b2ObjectIdentity(object: B2Object) {
  return JSON.stringify([object.bucketName, object.objectKey, object.versionId]);
}

export function mediaB2Objects(row: Media) {
  const objects = new Map<string, { object: B2Object; kind: "original" | "copy" | "retained" }>();
  const add = (object: B2Object | undefined, kind: "original" | "copy" | "retained") => {
    if (object && !objects.has(b2ObjectIdentity(object))) objects.set(b2ObjectIdentity(object), { object, kind });
  };
  add(row.b2Original, "original");
  for (const copy of Object.values(row.b2Renditions ?? {})) add(copy, "copy");
  for (const history of row.replacedB2Files ?? []) {
    add(history.original, "retained");
    for (const copy of Object.values(history.renditions ?? {})) add(copy, "retained");
  }
  return [...objects.values()];
}

export function viewingCopyBytes(row: Media) {
  return mediaB2Objects(row).reduce((bytes, entry) => bytes + (entry.kind === "copy" ? entry.object.sizeBytes : 0), 0);
}

export function activeEvidenceBytes(row: Media) {
  return (row.b2Original?.sizeBytes ?? 0) + viewingCopyBytes(row);
}

export function storageReceipt(originalBytes: number, viewingCopyBytes: number, externalOriginalBytes = 0) {
  return {
    mode: externalOriginalBytes ? "external_original" as const : "vault_original" as const,
    originalBytes, viewingCopyBytes, totalBytes: originalBytes + viewingCopyBytes,
    ...(externalOriginalBytes ? { externalOriginalBytes } : {}),
  };
}

export function mediaStorageReceipt(row: Media | null) {
  return row ? storageReceipt(row.b2Original?.sizeBytes ?? 0, viewingCopyBytes(row), row.externalOriginal?.sizeBytes) : undefined;
}

export function externalOriginalForAi(original: NonNullable<Media["externalOriginal"]>, includeUrl: boolean) {
  const { locationKind, canonicalUrl, sha256, sizeBytes, contentType, width, height, checksumSource, verifiedAt } = original;
  return {
    locationKind, sha256, sizeBytes, contentType, width, height, checksumSource, verifiedAt,
    ...(includeUrl && canonicalUrl ? { canonicalUrl } : {}),
  };
}

type ReadCtx = Pick<import("../_generated/server").QueryCtx, "db">;
type WriteCtx = Pick<import("../_generated/server").MutationCtx, "db">;

export async function uniqueMediaObjects(ctx: ReadCtx, row: Media) {
  const primary = row.sharedBlobOfMediaId ? await ctx.db.get(row.sharedBlobOfMediaId) : null;
  const canonicalKeys = new Set(primary?.vaultOwnerId === row.vaultOwnerId && primary ?
    mediaB2Objects(primary).map(({ object }) => b2ObjectIdentity(object)) : []);
  const objects = await Promise.all(mediaB2Objects(row).map(async (entry) => {
    const identity = b2ObjectIdentity(entry.object);
    const ref = await ctx.db.query("mediaObjectRefs").withIndex("by_owner_identity", q =>
      q.eq("vaultOwnerId", row.vaultOwnerId).eq("identity", identity)).first();
    // The canonical row may predate the reference projection during migration.
    if (!ref) return canonicalKeys.has(identity) ? null : entry;
    return ref.mediaId === row._id ? entry : null;
  }));
  return objects.filter(entry => entry !== null);
}

export async function syncMediaObjectRefs(ctx: WriteCtx, mediaId: Media["_id"], row: Media | null) {
  const desired = new Map((row ? mediaB2Objects(row) : []).map(entry => [b2ObjectIdentity(entry.object), entry]));
  for (const ref of await ctx.db.query("mediaObjectRefs").withIndex("by_media", q => q.eq("mediaId", mediaId)).collect()) {
    const entry = desired.get(ref.identity);
    if (row && entry) {
      const retained = entry.kind === "retained";
      desired.delete(ref.identity);
      if (ref.vaultOwnerId !== row.vaultOwnerId || ref.retained !== retained) {
        await ctx.db.patch(ref._id, { vaultOwnerId: row.vaultOwnerId, retained });
      }
    } else await ctx.db.delete(ref._id);
  }
  for (const [identity, { object, kind }] of desired) {
    // The transaction that detached the final reference reserved the exact
    // version for deletion. Refuse any stale attempt to link it again.
    if (await ctx.db.query("mediaObjectDeletions").withIndex("by_identity", q => q.eq("identity", identity)).first()) {
      throw new Error("That evidence version is being removed. Retry with the current file.");
    }
    const { bucketName, objectKey, versionId } = object;
    await ctx.db.insert("mediaObjectRefs", { vaultOwnerId: row?.vaultOwnerId, mediaId, identity,
      bucketName, objectKey, versionId, retained: kind === "retained" });
  }
}

export async function uniqueConvexFile(ctx: ReadCtx, row: Media) {
  if (!row.storageId || row.archivedAt !== undefined) return null;
  const first = await ctx.db.query("media").withIndex("by_storage", q => q.eq("storageId", row.storageId))
    .filter(q => q.and(q.eq(q.field("archivedAt"), undefined), q.eq(q.field("vaultOwnerId"), row.vaultOwnerId))).first();
  return first?._id === row._id ? ctx.db.system.get(row.storageId) : null;
}
