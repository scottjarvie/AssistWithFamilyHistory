import { inspectWebmTracks } from "./evidenceStandard";
import { mediaUploadError } from "./uploadContract";

export type BrowserUploadPhase = "hashing" | "starting" | "uploading" | "finalizing";

export type BrowserUploadProgress = {
  phase: BrowserUploadPhase;
  uploadedBytes: number;
  totalBytes: number;
};

export type BrowserUploadResult =
  | {
      ok: true;
      mediaId: string;
      created?: boolean;
      deduplicated?: boolean;
      savedBytes?: number;
      metadata?: {
        cameraCaptureTime: string | null;
        hasPrivateGpsProposal: boolean;
        gpsAssociation: string | null;
        gpsDisclosurePrecision: string | null;
      };
    }
  | {
      ok: false;
      message: string;
      code?: string;
    };

export type BrowserUploadRequest = {
  file: File;
  title?: string;
  description?: string;
  personIds?: string[];
  mediaId?: string;
  audioKind?: "audio" | "voicenote";
  operationId?: string;
  onProgress?: (progress: BrowserUploadProgress) => void;
};

const DIRECT_HASH_LIMIT = 20 * 1024 * 1024;
const HASH_CHUNK_BYTES = 4 * 1024 * 1024;

// FIPS 180-4 SHA-256 constants for streaming files >20 MiB without holding the whole file in RAM.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Pure incremental SHA-256 so large browser uploads (up to 512 MiB) hash in bounded chunks. */
export class IncrementalSha256 {
  private h0 = 0x6a09e667;
  private h1 = 0xbb67ae85;
  private h2 = 0x3c6ef372;
  private h3 = 0xa54ff53a;
  private h4 = 0x510e527f;
  private h5 = 0x9b05688c;
  private h6 = 0x1f83d9ab;
  private h7 = 0x5be0cd19;
  private readonly buffer = new Uint8Array(64);
  private readonly w = new Uint32Array(64);
  private bufferLen = 0;
  private totalBytes = 0;

  private compress(block: Uint8Array, offset: number) {
    const w = this.w;
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = this.h0, b = this.h1, c = this.h2, d = this.h3;
    let e = this.h4, f = this.h5, g = this.h6, h = this.h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    this.h0 = (this.h0 + a) >>> 0;
    this.h1 = (this.h1 + b) >>> 0;
    this.h2 = (this.h2 + c) >>> 0;
    this.h3 = (this.h3 + d) >>> 0;
    this.h4 = (this.h4 + e) >>> 0;
    this.h5 = (this.h5 + f) >>> 0;
    this.h6 = (this.h6 + g) >>> 0;
    this.h7 = (this.h7 + h) >>> 0;
  }

  update(chunk: Uint8Array) {
    this.totalBytes += chunk.byteLength;
    let offset = 0;
    if (this.bufferLen > 0) {
      const needed = 64 - this.bufferLen;
      const take = Math.min(needed, chunk.byteLength);
      this.buffer.set(chunk.subarray(0, take), this.bufferLen);
      this.bufferLen += take;
      offset += take;
      if (this.bufferLen === 64) {
        this.compress(this.buffer, 0);
        this.bufferLen = 0;
      }
    }
    while (offset + 64 <= chunk.byteLength) {
      this.compress(chunk, offset);
      offset += 64;
    }
    if (offset < chunk.byteLength) {
      const remaining = chunk.subarray(offset);
      this.buffer.set(remaining, 0);
      this.bufferLen = remaining.byteLength;
    }
  }

  digestHex(): string {
    const bitLen = this.totalBytes * 8;
    const highBits = Math.floor(bitLen / 0x100000000) >>> 0;
    const lowBits = bitLen >>> 0;
    this.buffer[this.bufferLen] = 0x80;
    this.bufferLen += 1;
    if (this.bufferLen > 56) {
      this.buffer.fill(0, this.bufferLen, 64);
      this.compress(this.buffer, 0);
      this.bufferLen = 0;
    }
    this.buffer.fill(0, this.bufferLen, 56);
    const view = new DataView(this.buffer.buffer);
    view.setUint32(56, highBits, false);
    view.setUint32(60, lowBits, false);
    this.compress(this.buffer, 0);
    return [this.h0, this.h1, this.h2, this.h3, this.h4, this.h5, this.h6, this.h7]
      .map(n => n.toString(16).padStart(8, "0"))
      .join("");
  }
}

export async function sha256FileHex(file: Blob): Promise<string> {
  if (file.size <= DIRECT_HASH_LIMIT && typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  const hasher = new IncrementalSha256();
  for (let offset = 0; offset < file.size; offset += HASH_CHUNK_BYTES) {
    const slice = file.slice(offset, Math.min(file.size, offset + HASH_CHUNK_BYTES));
    hasher.update(new Uint8Array(await slice.arrayBuffer()));
  }
  return hasher.digestHex();
}

const uploadOperationIds = new WeakMap<File, Map<string, string>>();

function stableOperationId(args: BrowserUploadRequest): string {
  if (args.operationId) return args.operationId;
  let operations = uploadOperationIds.get(args.file);
  if (!operations) {
    operations = new Map();
    uploadOperationIds.set(args.file, operations);
  }
  const target = `${(args.personIds ?? []).join(",")}:${args.mediaId ?? ""}:${args.audioKind ?? ""}`;
  const existing = operations.get(target);
  if (existing) return existing;
  const created = crypto.randomUUID();
  operations.set(target, created);
  return created;
}

async function legacyUploadFallback(args: BrowserUploadRequest, operationId: string): Promise<BrowserUploadResult> {
  const body = new FormData();
  body.append("file", args.file);
  body.append("title", args.title?.trim() || args.file.name);
  if (args.description) body.append("description", args.description);
  if (args.audioKind) body.append("audioKind", args.audioKind);
  if (args.mediaId) body.append("mediaId", args.mediaId);
  for (const personId of args.personIds ?? []) body.append("personIds", personId);

  args.onProgress?.({ phase: "uploading", uploadedBytes: 0, totalBytes: args.file.size });
  const response = await fetch("/api/media/upload", {
    method: "POST",
    headers: { "idempotency-key": operationId },
    body,
  });
  const payload = await response.json().catch(() => null) as { mediaId?: string; created?: boolean; deduplicated?: boolean; savedBytes?: number; code?: string } | null;
  if (!response.ok || typeof payload?.mediaId !== "string") {
    return {
      ok: false,
      message: mediaUploadError(payload) || "The file could not be uploaded.",
      code: payload?.code,
    };
  }
  args.onProgress?.({ phase: "finalizing", uploadedBytes: args.file.size, totalBytes: args.file.size });
  return {
    ok: true,
    mediaId: payload.mediaId,
    created: payload.created,
    deduplicated: payload.deduplicated,
    savedBytes: payload.savedBytes,
  };
}

async function putRelayBody(url: string, contentType: string, body: Blob, retries = 1): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: "PUT",
        credentials: "omit",
        headers: { "Content-Type": contentType },
        body,
      });
      if (response.ok || (response.status < 500 && response.status !== 429) || attempt === retries) {
        return response;
      }
    } catch (error) {
      lastError = error;
      if (attempt === retries) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Upload transfer failed.");
}

const EXTENSION_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

export function inferUploadMimeType(file: Pick<File, "name" | "type">): string {
  const raw = (file.type || "").split(";", 1)[0].trim().toLowerCase();
  if (raw && raw !== "application/octet-stream") return raw;
  const dot = file.name.lastIndexOf(".");
  if (dot >= 0) {
    const ext = file.name.slice(dot).toLowerCase();
    if (EXTENSION_MIME[ext]) return EXTENSION_MIME[ext];
  }
  return raw || "application/octet-stream";
}

const WEBM_PROBE_BYTES = 64 * 1024;

/**
 * Determine the accurate MIME type for browser uploads, inspecting WebM tracks
 * so audio-only `.webm` recordings (even with missing or `video/webm` browser MIME)
 * are classified as `audio/webm` while video/mixed-track WebM stays `video/webm`.
 */
export async function resolveUploadMimeType(
  file: Pick<File, "name" | "type" | "size" | "slice">,
  audioKind?: "audio" | "voicenote",
): Promise<string> {
  const inferred = inferUploadMimeType(file);
  const looksWebm = inferred === "video/webm"
    || inferred === "audio/webm"
    || file.name.toLowerCase().endsWith(".webm")
    || (!file.type && inferred === "application/octet-stream");
  if (!looksWebm || file.size <= 0) return inferred;
  try {
    const head = new Uint8Array(await file.slice(0, Math.min(file.size, WEBM_PROBE_BYTES)).arrayBuffer());
    const tracks = inspectWebmTracks(head);
    if (tracks) {
      if (tracks.hasVideo) return "video/webm";
      if (tracks.hasAudio) return "audio/webm";
    }
  } catch { /* fall back to inferred type; server verifies bytes authoritatively */ }
  if (audioKind === "voicenote" && inferred === "video/webm") return "audio/webm";
  return inferred;
}

/**
 * Upload a browser file onto the private B2 evidence pipeline (with automatic
 * single/multipart relay streaming, SHA-256 verification, WebP viewing copies,
 * EXIF/GPS extraction, and cross-user storage pooling). Falls back cleanly to
 * `/api/media/upload` only in local environments without B2 storage configured.
 */
export async function uploadVaultMediaFile(args: BrowserUploadRequest): Promise<BrowserUploadResult> {
  if (args.file.size <= 0) {
    return { ok: false, message: "That file is empty." };
  }
  const operationId = stableOperationId(args);
  const title = args.title?.trim() || args.file.name || "Untitled upload";
  const contentType = await resolveUploadMimeType(args.file, args.audioKind);

  args.onProgress?.({ phase: "hashing", uploadedBytes: 0, totalBytes: args.file.size });
  const sha256 = await sha256FileHex(args.file);

  args.onProgress?.({ phase: "starting", uploadedBytes: 0, totalBytes: args.file.size });
  const beginResponse = await fetch("/api/media/upload/begin", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "idempotency-key": operationId,
    },
    body: JSON.stringify({
      title,
      ...(args.description ? { description: args.description } : {}),
      fileName: args.file.name || title,
      contentType,
      sizeBytes: args.file.size,
      sha256,
      ...(args.personIds?.length ? { personIds: args.personIds } : {}),
      ...(args.mediaId ? { mediaId: args.mediaId } : {}),
      ...(args.audioKind ? { audioKind: args.audioKind } : {}),
      ...(args.file.lastModified ? { fileModifiedTime: new Date(args.file.lastModified).toISOString() } : {}),
    }),
  });

  const beginPayload = await beginResponse.json().catch(() => null) as
    | {
        mode?: "legacy_fallback" | "deduplicated" | "ready" | "b2_relay";
        mediaId?: string;
        created?: boolean;
        deduplicated?: boolean;
        savedBytes?: number;
        uploadRef?: string;
        code?: string;
        upload?:
          | { mode: "single"; url: string; contentType: string; alreadyUploaded?: boolean }
          | { mode: "parts"; contentType: string; alreadyUploaded?: boolean; parts: Array<{ partNumber: number; offset: number; sizeBytes: number; url: string }> };
      }
    | null;

  if (!beginResponse.ok || !beginPayload) {
    return {
      ok: false,
      message: mediaUploadError(beginPayload) || "The file could not be uploaded.",
      code: beginPayload?.code,
    };
  }

  if (beginPayload.mode === "legacy_fallback") {
    return legacyUploadFallback(args, operationId);
  }

  if ((beginPayload.mode === "deduplicated" || beginPayload.mode === "ready") && typeof beginPayload.mediaId === "string") {
    args.onProgress?.({ phase: "finalizing", uploadedBytes: args.file.size, totalBytes: args.file.size });
    return {
      ok: true,
      mediaId: beginPayload.mediaId,
      created: beginPayload.created,
      deduplicated: beginPayload.deduplicated,
      savedBytes: beginPayload.savedBytes,
    };
  }

  if (beginPayload.mode !== "b2_relay" || !beginPayload.uploadRef || !beginPayload.upload) {
    return { ok: false, message: "The upload could not be started. Try again." };
  }

  args.onProgress?.({ phase: "uploading", uploadedBytes: 0, totalBytes: args.file.size });
  try {
    if (beginPayload.upload.mode === "single") {
      if (!beginPayload.upload.alreadyUploaded) {
        // Never blindly retry a single-PUT URL; retrying begin with the same operationId runs server recovery safely.
        const putResponse = await putRelayBody(beginPayload.upload.url, beginPayload.upload.contentType, args.file, 0);
        if (!putResponse.ok) {
          const putError = await putResponse.json().catch(() => null);
          return {
            ok: false,
            message: mediaUploadError(putError) || "The file transfer did not finish. Try again.",
          };
        }
      }
      args.onProgress?.({ phase: "uploading", uploadedBytes: args.file.size, totalBytes: args.file.size });
    } else {
      if (beginPayload.upload.alreadyUploaded || beginPayload.upload.parts.length === 0) {
        args.onProgress?.({ phase: "uploading", uploadedBytes: args.file.size, totalBytes: args.file.size });
      } else {
        const missingBytes = beginPayload.upload.parts.reduce((sum, part) => sum + part.sizeBytes, 0);
        let uploaded = Math.max(0, args.file.size - missingBytes);
        for (const part of beginPayload.upload.parts) {
          const chunk = args.file.slice(part.offset, part.offset + part.sizeBytes);
          const putResponse = await putRelayBody(part.url, beginPayload.upload.contentType, chunk);
          if (!putResponse.ok) {
            const putError = await putResponse.json().catch(() => null);
            return {
              ok: false,
              message: mediaUploadError(putError) || "Part of the file transfer failed. Try again.",
            };
          }
          uploaded += part.sizeBytes;
          args.onProgress?.({ phase: "uploading", uploadedBytes: uploaded, totalBytes: args.file.size });
        }
      }
    }
  } catch {
    return { ok: false, message: "The file transfer was interrupted. Try again." };
  }

  args.onProgress?.({ phase: "finalizing", uploadedBytes: args.file.size, totalBytes: args.file.size });
  const finishResponse = await fetch("/api/media/upload/finish", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "idempotency-key": operationId,
    },
    body: JSON.stringify({ uploadRef: beginPayload.uploadRef }),
  });
  const finishPayload = await finishResponse.json().catch(() => null) as {
    mediaId?: string;
    created?: boolean;
    deduplicated?: boolean;
    code?: string;
    metadata?: {
      cameraCaptureTime: string | null;
      hasPrivateGpsProposal: boolean;
      gpsAssociation: string | null;
      gpsDisclosurePrecision: string | null;
    };
  } | null;

  if (!finishResponse.ok || typeof finishPayload?.mediaId !== "string") {
    return {
      ok: false,
      message: mediaUploadError(finishPayload) || "The file could not be verified. Try again.",
      code: finishPayload?.code,
    };
  }

  return {
    ok: true,
    mediaId: finishPayload.mediaId,
    created: finishPayload.created,
    ...(finishPayload.deduplicated ? { deduplicated: true } : {}),
    metadata: finishPayload.metadata,
  };
}
