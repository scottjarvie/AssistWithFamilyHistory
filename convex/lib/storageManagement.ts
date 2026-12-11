import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { EVIDENCE_ORIGINAL_MAX_BYTES, isRenderedEvidenceImage } from "../../lib/media/evidenceStandard";

/** One exact provider object version, as pinned on a B2-backed media row. */
export const b2ObjectValidator = v.object({
  bucketClass: v.union(v.literal("private"), v.literal("public")),
  bucketName: v.string(), objectKey: v.string(), versionId: v.string(), sha256: v.string(),
  contentType: v.string(), sizeBytes: v.number(), width: v.optional(v.number()), height: v.optional(v.number()),
  metadataClean: v.boolean(), verifiedAt: v.string(), transformation: v.optional(v.string()), sourceSha256: v.optional(v.string()),
});

export const mediaTarget = { vaultOwnerId: v.string(), mediaId: v.id("media") };
export const storageCursor = v.optional(v.union(v.string(), v.null()));
export const storageMediaArgs = {
  vaultOwnerId: v.string(),
  filter: v.optional(v.union(v.literal("all"), v.literal("with_originals"), v.literal("external_only"))),
  sort: v.optional(v.union(v.literal("largest"), v.literal("recent"))),
  cursor: storageCursor,
  limit: v.optional(v.number()),
};

export const cleanupArgs = {
  vaultOwnerId: v.string(),
  cursor: storageCursor,
  tasks: v.optional(v.object({
    dropLarge: v.optional(v.boolean()),
    convertWebp: v.optional(v.boolean()),
    dedupeDuplicates: v.optional(v.boolean()),
  })),
};

export type Media = Doc<"media">;
export type B2Object = NonNullable<Media["b2Original"]>;
export type Renditions = NonNullable<Media["b2Renditions"]>;

export const cleanupSlots = ["tiny", "medium"] as const;
export const isActiveStorageMedia = (row: Media) =>
  row.archivedAt === undefined && (row.mediaState === undefined || row.mediaState === "ready");
export const hasLegacyCopies = (row: Media) => Boolean(row.b2Renditions &&
  cleanupSlots.some(slot => row.b2Renditions![slot].contentType !== "image/webp"));

export function canTrimB2Original(row: Media) {
  return isActiveStorageMedia(row) && row.mediaState === "ready" &&
    !!row.b2Original && isRenderedEvidenceImage(row.b2Original.contentType) &&
    !!row.b2Renditions && cleanupSlots.every(slot => {
      const copy = row.b2Renditions![slot];
      return copy.metadataClean && copy.sizeBytes > 0 && isRenderedEvidenceImage(copy.contentType);
    });
}

export function canTrimConvexOriginal(row: Media, size: number, b2Configured: boolean) {
  return b2Configured && isActiveStorageMedia(row) && !!row.storageId && !row.b2Original && !row.b2Renditions &&
    size > 0 && size <= EVIDENCE_ORIGINAL_MAX_BYTES && isRenderedEvidenceImage(row.mimeType ?? "");
}
