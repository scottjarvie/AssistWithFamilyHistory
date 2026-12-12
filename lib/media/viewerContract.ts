import { CONVEX_THUMBNAIL_MAX_BYTES, mediaCardPreview } from "./cardPreview";

export type MediaViewerKind = "image" | "pdf" | "audio" | "video" | "text" | "other";

export type SanitizedViewingObject = {
  sizeBytes: number;
  contentType: string;
  width?: number;
  height?: number;
  sha256?: string;
  metadataClean?: boolean;
  transformation?: string;
  sourceSha256?: string;
};

export type MediaViewerSourceItem = {
  _id: string;
  title: string;
  type: string;
  url?: string;
  mimeType?: string;
  storageId?: string;
  sizeBytes?: number;
  b2Original?: SanitizedViewingObject;
  b2Renditions?: {
    tiny?: SanitizedViewingObject;
    medium: SanitizedViewingObject;
    large?: SanitizedViewingObject;
  };
  externalOriginal?: {
    canonicalUrl?: string;
    sizeBytes?: number;
    contentType?: string;
    width?: number;
    height?: number;
  };
  trimmedOriginal?: {
    sha256: string;
    sizeBytes: number;
    contentType: string;
    trimmedAt: number;
  };
  metadataProposal?: {
    temporal: {
      cameraCaptureTime?: string;
      scanTime?: string;
      fileModifiedTime?: string;
      uploadTime: string;
      inferredHistoricalEventDate?: string;
    };
    location?: {
      latitude: number;
      longitude: number;
      association: "person_media" | "event" | "place";
      disclosurePrecision: "withheld" | "locality" | "region";
    };
    decision: "pending" | "accepted" | "declined";
  };
};

export type MediaViewerDescriptor = {
  mediaId: string;
  title: string;
  kind: MediaViewerKind;
  held: boolean;
  mimeType: string | null;
  thumbnailUrl?: string;
  viewUrl?: string;
  originalUrl?: string;
  downloadUrl?: string;
  externalOriginalUrl?: string;
  dimensions?: { width: number; height: number };
  originalSizeBytes: number | null;
  viewingSizeBytes: number | null;
  hasVaultOriginal: boolean;
  hasTrimmedOriginal: boolean;
  isMetadataCleanDisplay: boolean;
  supportsByteRanges: boolean;
  metadataProposal?: MediaViewerSourceItem["metadataProposal"];
};

export function classifyMediaViewerKind(mimeType?: string | null, itemType?: string): MediaViewerKind {
  const normalized = mimeType?.toLowerCase().trim() ?? "";
  if (normalized === "application/pdf") return "pdf";
  if (normalized.startsWith("image/")) return "image";
  if (normalized.startsWith("audio/")) return "audio";
  if (normalized.startsWith("video/")) return "video";
  if (normalized.startsWith("text/")) return "text";
  if (itemType === "photo" || itemType === "scan") return "image";
  if (itemType === "audio") return "audio";
  if (itemType === "video") return "video";
  return "other";
}

/**
 * Canonical, client-safe viewer URLs and metadata for a vault media record.
 * Never exposes provider coordinates or signed URLs — every URL routes through
 * the owner-checked same-origin `/api/media/[mediaId]/file` streaming endpoint.
 */
export function mediaViewerDescriptor(item: MediaViewerSourceItem): MediaViewerDescriptor {
  const basePath = `/api/media/${encodeURIComponent(item._id)}/file`;
  const preview = mediaCardPreview(item);
  const hasB2Original = Boolean(item.b2Original);
  const hasB2Renditions = Boolean(item.b2Renditions?.medium);
  const hasConvexFile = Boolean(item.storageId);
  const hasVaultOriginal = hasB2Original || hasConvexFile;
  const held = preview.held;
  const originalMime = item.b2Original?.contentType ?? item.externalOriginal?.contentType ?? item.mimeType ?? null;
  const displayMime = item.b2Renditions?.medium.contentType ?? originalMime;
  const kind = classifyMediaViewerKind(originalMime ?? displayMime, item.type);

  const viewUrl = held
    ? (hasB2Renditions ? `${basePath}?rendition=medium` : basePath)
    : item.url;
  const originalUrl = hasVaultOriginal ? `${basePath}?rendition=original` : undefined;
  const downloadUrl = hasVaultOriginal
    ? `${basePath}?rendition=original&download=1`
    : held
      ? `${basePath}?rendition=medium&download=1`
      : undefined;

  const width = item.b2Renditions?.medium.width ?? item.b2Original?.width ?? item.externalOriginal?.width;
  const height = item.b2Renditions?.medium.height ?? item.b2Original?.height ?? item.externalOriginal?.height;
  const dimensions = width && height ? { width, height } : undefined;

  const thumbnailUrl = preview.src ?? (
    kind === "image" && hasConvexFile && !hasB2Original && !hasB2Renditions &&
      (item.sizeBytes ?? Infinity) <= CONVEX_THUMBNAIL_MAX_BYTES
      ? `${basePath}?rendition=tiny`
      : undefined
  );

  return {
    mediaId: item._id,
    title: item.title,
    kind,
    held,
    mimeType: originalMime,
    thumbnailUrl,
    viewUrl,
    originalUrl,
    downloadUrl,
    externalOriginalUrl: item.externalOriginal?.canonicalUrl,
    dimensions,
    originalSizeBytes: item.b2Original?.sizeBytes ?? (hasConvexFile ? item.sizeBytes ?? null : null) ?? item.externalOriginal?.sizeBytes ?? null,
    viewingSizeBytes: item.b2Renditions?.medium.sizeBytes ?? null,
    hasVaultOriginal,
    hasTrimmedOriginal: Boolean(item.trimmedOriginal && !hasVaultOriginal),
    isMetadataCleanDisplay: Boolean(item.b2Renditions?.medium.metadataClean),
    supportsByteRanges: held,
    metadataProposal: item.metadataProposal,
  };
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/tiff": ".tif",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/webm": ".webm",
  "audio/flac": ".flac",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
};

/** Build a header-safe ASCII attachment filename from a media title and MIME type. */
export function sanitizeDownloadFilename(title: string, mimeType?: string | null): string {
  const cleaned = title
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/[^A-Za-z0-9._ -]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 120);
  const base = cleaned || "vault-file";
  const ext = MIME_EXTENSIONS[(mimeType ?? "").toLowerCase().trim()] ?? "";
  if (!ext || base.toLowerCase().endsWith(ext)) return base;
  return `${base}${ext}`;
}
