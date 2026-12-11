import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export function storageSha256Hex(digest: string) {
  return Array.from(atob(digest), byte => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

type FileIdentity = { sha256: string; sizeBytes: number; mimeType: string };

export async function matchingConvexMedia(
  ctx: Pick<QueryCtx, "db">, owner: string, file: FileIdentity,
) {
  const candidates = ctx.db.query("media").withIndex("by_owner_storage_sha256", q =>
    q.eq("vaultOwnerId", owner).eq("storageSha256", file.sha256).eq("archivedAt", undefined))
    .filter(q => q.and(q.neq(q.field("storageId"), undefined), q.eq(q.field("sizeBytes"), file.sizeBytes),
      q.eq(q.field("mimeType"), file.mimeType)));
  for await (const row of candidates) {
    if (row.storageId && await matchesConvexMedia(ctx, row, file)) return { ...row, storageId: row.storageId };
  }
  return null;
}

export async function matchesConvexMedia(ctx: Pick<QueryCtx, "db">, row: Doc<"media">, file: FileIdentity) {
  if (!row.storageId || row.archivedAt !== undefined || row.b2Original || row.b2Renditions ||
      row.storageSha256 !== file.sha256 || row.mimeType !== file.mimeType || row.sizeBytes !== file.sizeBytes ||
      (row.type === "audio" && row.storageAudioDurationSeconds === undefined)) return false;
  const metadata = await ctx.db.system.get(row.storageId);
  return metadata?.size === file.sizeBytes && storageSha256Hex(metadata.sha256) === file.sha256 &&
    (!metadata.contentType || metadata.contentType.toLowerCase() === file.mimeType);
}

export async function deleteUnreferencedConvexFile(ctx: MutationCtx, storageId: Id<"_storage">) {
  const [media, pending, stored] = await Promise.all([
    ctx.db.query("media").withIndex("by_storage", q => q.eq("storageId", storageId))
      .filter(q => q.eq(q.field("archivedAt"), undefined)).first(),
    ctx.db.query("uploadReservations").withIndex("by_storage", q => q.eq("storageId", storageId))
      .filter(q => q.eq(q.field("status"), "reserved")).first(),
    ctx.db.system.get(storageId),
  ]);
  if (!stored || media || pending) return { freedBytes: 0, sharedStillRetained: Boolean(media || pending) };
  await ctx.storage.delete(storageId);
  return { freedBytes: stored.size, sharedStillRetained: false };
}
