import { AUDIO_TYPES, normalizeAudioMime, sniffAudioType } from "../../convex/lib/media/audio";
import {formatBytes} from "../../convex/lib/usageLimits/core";
import { siteDefaults } from "./siteDefaults";
/**
 * Provider-free rules for durable family-history evidence bytes.
 *
 * The original is evidence and therefore stays byte-for-byte exact. Anything
 * shown in the ordinary product or delivered to a connected AI is a named,
 * freshly encoded rendition with its transformation recorded. Provider URLs
 * and provider coordinates never cross this module's public types.
 */

export const EVIDENCE_UPLOAD_TTL_SECONDS = 30 * 60;
/**
 * Uploads travel through the Convex HTTP relay, whose request bodies stop at
 * 20 MiB. The old 25 MB promise was never reachable through Vercel's ~4.5 MB
 * function body cap; this number is the one that actually holds.
 */
export const EVIDENCE_ORIGINAL_MAX_BYTES = siteDefaults.image;
/** Physical relay body ceiling, independent of account policy. */
export const EVIDENCE_RELAY_BODY_BYTES=20*1024*1024;
/**
 * Bigger originals (a scanned book, a long recording) go up in parts through
 * the same relay, each part one request under the relay's 20 MiB body limit.
 * Only exact-kept file types may do this; photos still need display copies,
 * which are made from bytes held in memory.
 */
export const EVIDENCE_LARGE_ORIGINAL_MAX_BYTES = siteDefaults.original;
export const EVIDENCE_PART_BYTES = 16 * 1024 * 1024;
export const EVIDENCE_LARGE_UPLOAD_TTL_SECONDS = 2 * 60 * 60;

export const PERSONAL_MEDIA_SOURCE_TYPES = new Set(["family_memory", "journal", "family_bible", "oral_history"]);
export const EXTERNAL_ORIGINAL_ARCHIVE_MIN_BYTES = 250 * 1024;
export const EXTERNAL_ORIGINAL_RESERVATION_BYTES = 512 * 1024;
export const EVIDENCE_STORAGE_MODES = ["auto", "vault_original", "external_original"] as const;
export const EXTERNAL_LOCATION_KINDS = ["familysearch", "archive_url", "local_disk", "cloud_drive", "other"] as const;
export const EVIDENCE_VIEWING_COPIES = {
  tiny: { edge: 256, quality: [72, 60, 48], bytes: 48 * 1024 },
  medium: { edge: 1440, quality: [76, 66, 56, 46], bytes: 400 * 1024 },
} as const;

export function externalEvidenceUrl(value: string | undefined): string | undefined {
  if (!value || value.length > 2_000) return;
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.href;
  } catch { /* Legacy source URLs need not be web URLs. */ }
}

export const EVIDENCE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type EvidenceImageType = (typeof EVIDENCE_IMAGE_TYPES)[number];

/**
 * Originals kept byte-exact with no display copies yet: scans as PDF or TIFF,
 * iPhone photos, recorded interviews, and plain-text transcriptions.
 */
export const EVIDENCE_FILE_TYPES = [
  "application/pdf",
  "image/heic",
  "image/heif",
  "image/tiff",
  ...AUDIO_TYPES,
  "text/plain",
  "text/markdown",
] as const;
export type EvidenceFileType = (typeof EVIDENCE_FILE_TYPES)[number];

export const EVIDENCE_UPLOAD_TYPES = [...EVIDENCE_IMAGE_TYPES, ...EVIDENCE_FILE_TYPES] as const;

/** Extra exact-kept file types accepted for website owner uploads on B2. */
export const WEBSITE_EXTRA_FILE_TYPES = [
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;
export type WebsiteExtraFileType = (typeof WEBSITE_EXTRA_FILE_TYPES)[number];
export const WEBSITE_B2_UPLOAD_TYPES = [...EVIDENCE_UPLOAD_TYPES, ...WEBSITE_EXTRA_FILE_TYPES] as const;

export function isRenderedEvidenceImage(contentType: string): contentType is EvidenceImageType {
  return (EVIDENCE_IMAGE_TYPES as readonly string[]).includes(contentType.toLowerCase());
}

export const EVIDENCE_MEDIA_STATES = [
  "authorized",
  "uploaded",
  "ready",
  "failed",
  "deleting",
  "deleted",
] as const;
export type EvidenceMediaState = (typeof EVIDENCE_MEDIA_STATES)[number];

export type EvidenceRenditionSlot = "tiny" | "medium" | "large";

export type ExactEvidenceObject = {
  bucketClass: "private" | "public";
  bucketName: string;
  objectKey: string;
  versionId: string;
  sha256: string;
  contentType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  metadataClean: boolean;
  verifiedAt: string;
  transformation?: string;
  sourceSha256?: string;
};

export type ProposedTemporalEvidence = {
  cameraCaptureTime?: string;
  scanTime?: string;
  fileModifiedTime?: string;
  uploadTime: string;
  inferredHistoricalEventDate?: string;
};

export type ProposedLocationEvidence = {
  latitude: number;
  longitude: number;
  source: "embedded_gps";
  status: "proposed";
  association: "person_media" | "event" | "place";
  precision: "exact_private";
  disclosurePrecision: "withheld" | "locality" | "region";
};

export type EvidenceMetadataProposal = {
  temporal: ProposedTemporalEvidence;
  location?: ProposedLocationEvidence;
  extractedFromOriginalSha256: string;
  extractedAt: string;
  reversible: true;
  decision: "pending" | "accepted" | "declined";
  acceptedAt?: string;
  declinedAt?: string;
};

function ascii(bytes: Uint8Array, offset: number, value: string): boolean {
  if (offset < 0 || offset + value.length > bytes.length) return false;
  return [...value].every((character, index) => bytes[offset + index] === character.charCodeAt(0));
}

function be16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function be32(bytes: Uint8Array, offset: number): number {
  return bytes[offset] * 0x1000000
    + ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]);
}

function le24(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

export type SniffedEvidenceImage = {
  contentType: EvidenceImageType;
  width?: number;
  height?: number;
};

function sniffJpeg(bytes: Uint8Array): SniffedEvidenceImage | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = be16(bytes, offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 7) {
      return {
        contentType: "image/jpeg",
        height: be16(bytes, offset + 5),
        width: be16(bytes, offset + 7),
      };
    }
    offset += 2 + length;
  }
  return { contentType: "image/jpeg" };
}

function sniffPng(bytes: Uint8Array): SniffedEvidenceImage | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || !signature.every((value, index) => bytes[index] === value)) return null;
  return { contentType: "image/png", width: be32(bytes, 16), height: be32(bytes, 20) };
}

function sniffWebp(bytes: Uint8Array): SniffedEvidenceImage | null {
  if (bytes.length < 16 || !ascii(bytes, 0, "RIFF") || !ascii(bytes, 8, "WEBP")) return null;
  if (bytes.length >= 30 && ascii(bytes, 12, "VP8X")) {
    return {
      contentType: "image/webp",
      width: 1 + le24(bytes, 24),
      height: 1 + le24(bytes, 27),
    };
  }
  return { contentType: "image/webp" };
}

function isoBrand(bytes: Uint8Array): string | null {
  if (bytes.length < 12 || !ascii(bytes, 4, "ftyp")) return null;
  return String.fromCharCode(...bytes.slice(8, 12));
}

const MP4_BRANDS = new Set([
  "isom", "iso2", "iso3", "iso4", "iso5", "iso6",
  "mp41", "mp42", "avc1", "M4V ", "m4v ", "M4VH", "M4VP",
  "dash", "msnv", "mp71", "f4v ", "3gp4", "3gp5", "3gp6",
]);

function readEbmlId(bytes: Uint8Array, offset: number): { id: number; next: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let width = 1;
  while (width <= 4 && (first & (1 << (8 - width))) === 0) width += 1;
  if (width > 4 || offset + width > bytes.length) return null;
  let id = 0;
  for (let i = 0; i < width; i += 1) id = id * 256 + bytes[offset + i];
  return { id, next: offset + width };
}

function readEbmlSize(bytes: Uint8Array, offset: number): { value: number; unknown: boolean; next: number } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let width = 1;
  while (width <= 8 && (first & (1 << (8 - width))) === 0) width += 1;
  if (width > 8 || offset + width > bytes.length) return null;
  const mask = (1 << (8 - width)) - 1;
  let value = first & mask;
  let allOnes = value === mask;
  for (let i = 1; i < width; i += 1) {
    const byte = bytes[offset + i];
    if (byte !== 0xff) allOnes = false;
    value = value * 256 + byte;
  }
  if (allOnes) return { value: 0, unknown: true, next: offset + width };
  if (!Number.isSafeInteger(value)) return null;
  return { value, unknown: false, next: offset + width };
}

function readUintBigEndian(bytes: Uint8Array, offset: number, length: number): number | null {
  if (length < 1 || length > 6 || offset + length > bytes.length) return null;
  let value = 0;
  for (let i = 0; i < length; i += 1) value = value * 256 + bytes[offset + i];
  return value;
}

/**
 * Inspect EBML/WebM container headers and Tracks (`0x1654AE6B`) to distinguish
 * video-only, audio-only, and mixed-track WebM containers by actual TrackType.
 */
export function inspectWebmTracks(bytes: Uint8Array): { hasVideo: boolean; hasAudio: boolean } | null {
  const ebmlId = readEbmlId(bytes, 0);
  if (!ebmlId || ebmlId.id !== 0x1a45dfa3) return null;
  const ebmlSize = readEbmlSize(bytes, ebmlId.next);
  if (!ebmlSize || ebmlSize.unknown || ebmlSize.next + ebmlSize.value > bytes.length) return null;

  const headerEnd = ebmlSize.next + ebmlSize.value;
  let docTypeWebm = false;
  for (let at = ebmlSize.next; at < headerEnd;) {
    const childId = readEbmlId(bytes, at);
    if (!childId) return null;
    const childSize = readEbmlSize(bytes, childId.next);
    if (!childSize || childSize.unknown || childSize.next + childSize.value > headerEnd) return null;
    if (childId.id === 0x4282 && childSize.value === 4 && ascii(bytes, childSize.next, "webm")) {
      docTypeWebm = true;
    }
    at = childSize.next + childSize.value;
  }
  if (!docTypeWebm) return null;

  let pos = headerEnd;
  let hasVideo = false;
  let hasAudio = false;
  let sawTrack = false;

  while (pos < bytes.length) {
    const segId = readEbmlId(bytes, pos);
    if (!segId) break;
    const segSize = readEbmlSize(bytes, segId.next);
    if (!segSize) break;
    const segEnd = segSize.unknown ? bytes.length : Math.min(bytes.length, segSize.next + segSize.value);
    if (segId.id !== 0x18538067) {
      if (segSize.unknown) break;
      pos = segSize.next + segSize.value;
      continue;
    }
    let at = segSize.next;
    while (at < segEnd) {
      const elId = readEbmlId(bytes, at);
      if (!elId) break;
      const elSize = readEbmlSize(bytes, elId.next);
      if (!elSize) break;
      const elEnd = elSize.unknown ? segEnd : Math.min(segEnd, elSize.next + elSize.value);
      if (elId.id === 0x1654ae6b) {
        let trackAt = elSize.next;
        while (trackAt < elEnd) {
          const entryId = readEbmlId(bytes, trackAt);
          if (!entryId) break;
          const entrySize = readEbmlSize(bytes, entryId.next);
          if (!entrySize || entrySize.unknown || entrySize.next + entrySize.value > elEnd) break;
          if (entryId.id === 0xae) {
            let fieldAt = entrySize.next;
            const entryEnd = entrySize.next + entrySize.value;
            while (fieldAt < entryEnd) {
              const fId = readEbmlId(bytes, fieldAt);
              if (!fId) break;
              const fSize = readEbmlSize(bytes, fId.next);
              if (!fSize || fSize.unknown || fSize.next + fSize.value > entryEnd) break;
              if (fId.id === 0x83) {
                const trackType = readUintBigEndian(bytes, fSize.next, fSize.value);
                if (trackType === 1) { hasVideo = true; sawTrack = true; }
                else if (trackType === 2) { hasAudio = true; sawTrack = true; }
              }
              fieldAt = fSize.next + fSize.value;
            }
          }
          trackAt = entrySize.next + entrySize.value;
        }
        return sawTrack ? { hasVideo, hasAudio } : null;
      }
      if (elId.id === 0x1f43b675 || elSize.unknown) break;
      at = elSize.next + elSize.value;
    }
    break;
  }
  return sawTrack ? { hasVideo, hasAudio } : null;
}

/** Determine website-only exact-kept media types (GIF and video) from magic bytes. */
export function sniffWebsiteExtraFile(bytes: Uint8Array): WebsiteExtraFileType | null {
  if (bytes.length >= 6 && (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a"))) return "image/gif";
  const brand = isoBrand(bytes);
  if (brand === "qt  ") return "video/quicktime";
  if (brand && MP4_BRANDS.has(brand)) return "video/mp4";
  // Check compatible brands in the ftyp box when major brand is generic (e.g. mp42/qt).
  if (brand && bytes.length >= 20) {
    const boxSize = Math.min(be32(bytes, 0), bytes.length, 256);
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
      const compat = String.fromCharCode(...bytes.slice(offset, offset + 4));
      if (compat === "qt  ") return "video/quicktime";
      if (MP4_BRANDS.has(compat)) return "video/mp4";
    }
  }
  const webm = inspectWebmTracks(bytes);
  if (webm?.hasVideo) return "video/webm";
  return null;
}

/** Determine a non-rendered file's type from bytes, never from a header or name. */
export function sniffEvidenceFile(bytes: Uint8Array, truncated = false): EvidenceFileType | null {
  if (ascii(bytes, 0, "%PDF-")) return "application/pdf";
  if ((ascii(bytes, 0, "II") && bytes[2] === 0x2a && bytes[3] === 0) || (ascii(bytes, 0, "MM") && bytes[2] === 0 && bytes[3] === 0x2a)) {
    return "image/tiff";
  }
  const brand = isoBrand(bytes);
  if (brand && ["heic", "heix", "heim", "heis"].includes(brand)) return "image/heic";
  if (brand && ["mif1", "msf1", "heif"].includes(brand)) return "image/heif";
  const audio = sniffAudioType(bytes);
  if (audio) return audio;
  // Plain text: valid UTF-8 with no control bytes besides tab, newlines and
  // form feed. Only a sample is checked; a multi-byte character cut at the
  // sample's end is trimmed rather than counted against the file.
  const sample = bytes.subarray(0, Math.min(bytes.length, 64 * 1024));
  for (let trim = 0; trim <= (truncated || sample.length < bytes.length ? 3 : 0); trim += 1) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(sample.subarray(0, sample.length - trim));
      return /[\u0000-\u0008\u000E-\u001F]/.test(text) ? null : "text/plain";
    } catch { /* try a shorter sample */ }
  }
  return null;
}

/** Determine the admitted upload type from bytes, never from a header or name. */
export function sniffEvidenceImage(bytes: Uint8Array): SniffedEvidenceImage | null {
  return sniffJpeg(bytes) ?? sniffPng(bytes) ?? sniffWebp(bytes);
}

/** Display copies must contain no EXIF, XMP, IPTC, or textual metadata blocks. */
export function hasEmbeddedImageMetadata(bytes: Uint8Array, contentType: string): boolean {
  if (contentType === "image/jpeg") {
    let offset = 2;
    while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
      const marker = bytes[offset + 1];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = be16(bytes, offset + 2);
      if (length < 2 || offset + 2 + length > bytes.length) break;
      if (marker === 0xe1 || marker === 0xed) return true;
      offset += 2 + length;
    }
    return false;
  }
  if (contentType === "image/png") {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = be32(bytes, offset);
      const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
      if (["eXIf", "iTXt", "tEXt", "zTXt"].includes(type)) return true;
      offset += 12 + length;
    }
    return false;
  }
  if (contentType === "image/webp") {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const type = String.fromCharCode(...bytes.slice(offset, offset + 4));
      const length = bytes[offset + 4]
        | (bytes[offset + 5] << 8)
        | (bytes[offset + 6] << 16)
        | (bytes[offset + 7] << 24);
      if (type === "EXIF" || type === "XMP ") return true;
      if (length < 0 || offset + 8 + length > bytes.length) break;
      offset += 8 + length + (length % 2);
    }
  }
  return false;
}

export function assertEvidenceUploadShape(
  contentType: string,
  sizeBytes: number,
  cap?: number,
  allowedTypes: readonly string[] = EVIDENCE_UPLOAD_TYPES,
): void {
  if (!allowedTypes.includes(contentType.toLowerCase())) {
    throw new Error(`This evidence upload accepts ${allowedTypes.join(", ")}.`);
  }
  const max = cap ?? (isRenderedEvidenceImage(contentType) ? EVIDENCE_ORIGINAL_MAX_BYTES : EVIDENCE_LARGE_ORIGINAL_MAX_BYTES);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > max) {
    throw new Error(
      `Evidence size is outside the allowed range (up to ${formatBytes(max)}).`,
    );
  }
}

/** Whether this upload goes up in parts rather than one request. */
export function isMultipartEvidenceUpload(sizeBytes: number): boolean {
  return sizeBytes > EVIDENCE_RELAY_BODY_BYTES;
}

export type EvidenceUploadPart = { partNumber: number; offset: number; sizeBytes: number };

/** The fixed split of a multipart upload: 16 MiB parts, the last one shorter. */
export function evidenceUploadParts(sizeBytes: number, partBytes = EVIDENCE_PART_BYTES): EvidenceUploadPart[] {
  const parts: EvidenceUploadPart[] = [];
  for (let offset = 0, partNumber = 1; offset < sizeBytes; offset += partBytes, partNumber += 1) {
    parts.push({ partNumber, offset, sizeBytes: Math.min(partBytes, sizeBytes - offset) });
  }
  return parts;
}

export function assertSha256(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error("Expected SHA-256 must be 64 hexadecimal characters.");
  return normalized;
}

export function remainingEvidenceUploadTtl(expiresAt: number, now = Date.now()): number {
  const remaining = Math.min(EVIDENCE_UPLOAD_TTL_SECONDS, Math.floor((expiresAt - now) / 1000));
  if (remaining < 1) throw new Error("Evidence upload session expired.");
  return remaining;
}

/** Opaque keys disclose no person, title, place, relationship, or living status. */
/** Delivery binds to verified bytes even when the same owner row moves providers. */
export function evidenceContentVersion(object: ExactEvidenceObject) {
  return JSON.stringify([object.sha256, object.sizeBytes, object.contentType, object.metadataClean]);
}

export const WEBSITE_EVIDENCE_FILE_PATH = "/website-evidence-file/";
export const WEBSITE_EVIDENCE_CHUNK_BYTES = 32 * 1024 * 1024;

export function sharedPoolEvidenceObjectKey(env: string, sha256: string, slot: "original" | "tiny" | "medium") {
  return `private/v1/${env}/shared-pool/${sha256}/${slot}`;
}

export function isSharedPoolEvidenceKey(key: string) {
  return /^private\/v1\/[^/]+\/shared-pool\/[a-f0-9]{64}\/(original|tiny|medium)$/.test(key);
}

export function privateEvidenceObjectKey(
  environment: "development" | "preview" | "production",
  uploadRef: string,
  slot: "original" | EvidenceRenditionSlot,
): string {
  const opaqueRef = uploadRef.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!opaqueRef) throw new Error("Evidence upload reference is invalid.");
  return `private/v1/${environment}/family-evidence/${opaqueRef}/${slot}`;
}

export function evidenceBytesMatchType(bytes: Uint8Array, declared: string): boolean {
  const head = bytes.subarray(0, 256 * 1024);
  const audio = normalizeAudioMime(declared);
  if (audio && !declared.startsWith("video/")) return sniffAudioType(bytes) === audio;
  const sniffed = sniffEvidenceImage(head)?.contentType ?? sniffWebsiteExtraFile(head) ??
    sniffEvidenceFile(head, head.length < bytes.length);
  return sniffed === declared ||
    (sniffed === "text/plain" && declared === "text/markdown") ||
    ((sniffed === "image/heif" || sniffed === "image/heic") && (declared === "image/heif" || declared === "image/heic"));
}

export function evidenceRelayContentType(value: string | null) {
  const header = value?.split(";", 1)[0].trim().toLowerCase() ?? "";
  return ["", "application/octet-stream", "application/x-www-form-urlencoded"].includes(header) ? null : header;
}
