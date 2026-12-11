import type { Doc } from "../../convex/_generated/dataModel";

function viewingMetadata(object: NonNullable<Doc<"media">["b2Original"]>) {
  const { sizeBytes, contentType, width, height, sha256, metadataClean, transformation, sourceSha256 } = object;
  return { sizeBytes, contentType, width, height, sha256, metadataClean, transformation, sourceSha256 };
}

/** Keep media metadata portable across storage providers and vaults. */
export function sanitizeMediaForClient(media: Doc<"media"> & { previousB2Objects?: unknown }) {
  const { sharedPoolBlobId, replacedB2Files, previousB2Objects, b2Original, b2Renditions, ...record } = media;
  void sharedPoolBlobId;
  void replacedB2Files;
  void previousB2Objects;
  return {
    ...record,
    ...(b2Original && { b2Original: viewingMetadata(b2Original) }),
    ...(b2Renditions && { b2Renditions: {
      tiny: viewingMetadata(b2Renditions.tiny),
      medium: viewingMetadata(b2Renditions.medium),
      ...(b2Renditions.large && { large: viewingMetadata(b2Renditions.large) }),
    } }),
  };
}
