// assist-media-upload-contract v1.0.0 sha256:a2ef4789d0be0ca85e2e40f83c4fb61f4951ad8ae061856d9b3fe808b6746e9c
// Synced from assistwithlife shared/media/upload-contract.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family image upload contract. Canonical copy: assistwithlife; sync, do not fork.
 *
 * One three-step contract for every site that stores images:
 *   1. begin  — validate size, type and identity BEFORE any byte moves, then hand the
 *               caller a PUT address in a field the reply text names.
 *   2. PUT    — the exact original, untouched. An owner's browser may PUT straight to
 *               storage; a connected AI PUTs to a same-origin relay in 4 MiB chunks.
 *   3. finish — re-check access, then length, SHA-256, magic bytes and a full decode,
 *               then ONE atomic commit that charges quota, attaches the original and
 *               durably schedules the server renditions, replaying idempotently.
 *
 * Plus the two byte-ingest paths that skip the PUT: tiny inline base64 and a
 * server-side `fetch_url`. Both end in the same `ingestBytes`, so after the fetch
 * there is no difference from inline, by construction.
 *
 * Locked rules this file enforces (planning/assist-media-storage-standard.md):
 * - 2026-09-25: complete means the exact original is stored. Nothing here asks a
 *   browser to decode or re-encode before upload; renditions are server work
 *   (see renditions.ts).
 * - 2026-11-24: a connected AI never receives a storage-provider address, signed or
 *   not, directly or by redirect. `beginUploadReply` throws rather than build one.
 *
 * Framework-free: Web Crypto, fetch and injected functions only. No Node, DOM or
 * Convex imports, so the same file runs in a Next route and a Convex action.
 */
export const MEDIA_UPLOAD_CONTRACT_VERSION = "1.0.0";

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

const IMAGE_MIME_ALIASES: Readonly<Record<string, ImageType>> = Object.freeze({
  "image/jpeg": "image/jpeg", "image/jpg": "image/jpeg", "image/pjpeg": "image/jpeg",
  "image/png": "image/png", "image/x-png": "image/png",
  "image/webp": "image/webp",
  "image/heic": "image/heic", "image/heic-sequence": "image/heic",
  "image/heif": "image/heif", "image/heif-sequence": "image/heif",
  "image/avif": "image/avif",
});

/** Generous stated per-file ceiling (50 MiB). A site may lower it, and says so before upload. */
export const DEFAULT_IMAGE_MAX_BYTES = 50 * 1024 * 1024;
/** Relay chunk for egress-locked AI clients: under every platform's ~5 MiB value limit. */
export const RELAY_CHUNK_BYTES = 4 * 1024 * 1024;
export const UPLOAD_SESSION_TTL_MS = 15 * 60 * 1000;
/** Owner-browser signed PUT ceiling; never later than the session. */
export const OWNER_PUT_TTL_MS = 5 * 60 * 1000;
export const RELAY_PATH = "/media/upload-relay/";
/**
 * Inline base64 is a convenience for tiny files. Long high-entropy strings are a
 * hostile model-output format: a real Claude attempt corrupted a 26,000-character
 * image twice. 96 KiB of bytes is 131,072 base64 characters.
 */
export const INLINE_MAX_BYTES = 96 * 1024;
export const INLINE_FIELD_DESCRIPTION =
  `Base64 of a tiny image only (at most ${INLINE_MAX_BYTES} bytes, ${4 * Math.ceil(INLINE_MAX_BYTES / 3)} characters). ` +
  "Models often corrupt long base64. Prefer begin/PUT/finish for any real photo, or fetch_url for a public https link.";

export const FETCH_MAX_REDIRECTS = 2;
export const FETCH_TIMEOUT_MS = 20_000;

// ---------------------------------------------------------------------------
// Error taxonomy
// ---------------------------------------------------------------------------

export const MEDIA_UPLOAD_ERRORS = {
  oversize: { retryable: false, message: "The file is larger than this site accepts. Nothing was uploaded or stored." },
  invalid_image: { retryable: false, message: "The bytes are not a supported, complete image, or do not match what was declared. Replace or fix the file; storage is fine." },
  storage_failure: { retryable: true, message: "Storage did not answer. Nothing was committed and no quota was charged. Retry the same call with the same opId." },
  upload_incomplete: { retryable: true, message: "The file has not arrived yet. Finish the PUT, then call finish again while the session is live." },
  session_expired: { retryable: false, message: "This upload session has ended. Call begin again; never reuse the old address." },
  operation_conflict: { retryable: false, message: "This opId was already used for different content. Use a new opId only for a genuinely new file." },
  not_authorized: { retryable: false, message: "Not found." },
  invalid_request: { retryable: false, message: "The request is malformed. Check opId, sizeBytes, sha256 and type." },
  fetch_refused: { retryable: false, message: "The server would not fetch that address. Use a public https link on port 443, or upload the file instead." },
  quota_exceeded: { retryable: true, message: "The account has no room for this file. Nothing was stored. Retry the same opId when room is available." },
} as const;
export type MediaUploadErrorCode = keyof typeof MEDIA_UPLOAD_ERRORS;
export type MediaUploadRefusal = Readonly<{ ok: false; code: MediaUploadErrorCode; retryable: boolean; message: string }>;

export function refuse(code: MediaUploadErrorCode, detail?: string): MediaUploadRefusal {
  const { retryable, message } = MEDIA_UPLOAD_ERRORS[code];
  // A refusal for access never carries detail: a distinguishable answer leaks existence.
  const text = detail && code !== "not_authorized" ? `${message} ${detail}` : message;
  return { ok: false, code, retryable, message: text };
}

// ---------------------------------------------------------------------------
// Types and sniffing
// ---------------------------------------------------------------------------

/** A hint only. Never decides acceptance; the bytes do. */
export function normalizeImageMime(value: string): ImageType | null {
  const mime = value.split(";")[0].trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(IMAGE_MIME_ALIASES, mime) ? IMAGE_MIME_ALIASES[mime] : null;
}

const ascii = (b: Uint8Array, at: number, text: string) =>
  b.length >= at + text.length && [...text].every((char, i) => b[at + i] === char.charCodeAt(0));
const be32 = (b: Uint8Array, at: number) => b[at] * 0x1000000 + b[at + 1] * 0x10000 + b[at + 2] * 0x100 + b[at + 3];

const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"];
const HEIF_BRANDS = ["mif1", "msf1", "mif2"];
const AVIF_BRANDS = ["avif", "avis"];

function ftypBrands(b: Uint8Array): string[] | null {
  if (!ascii(b, 4, "ftyp")) return null;
  const size = be32(b, 0);
  if (size < 16 || size % 4 !== 0 || size > b.length) return null;
  const brands = [String.fromCharCode(...b.subarray(8, 12))];
  for (let at = 16; at + 4 <= size; at += 4) brands.push(String.fromCharCode(...b.subarray(at, at + 4)));
  return brands;
}

/**
 * Identify an image from its first bytes (supply at least 64 bytes). A candidate
 * only: a magic header alone is not a valid image, so finish still fully decodes.
 */
export function sniffImageType(b: Uint8Array): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "image/png";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP") && (ascii(b, 12, "VP8 ") || ascii(b, 12, "VP8L") || ascii(b, 12, "VP8X"))) {
    return "image/webp";
  }
  const brands = ftypBrands(b);
  if (brands) {
    // Major brand decides first; compatible brands only when the major is generic.
    const [major] = brands;
    if (AVIF_BRANDS.includes(major)) return "image/avif";
    if (HEIC_BRANDS.includes(major)) return "image/heic";
    if (HEIF_BRANDS.includes(major)) {
      if (brands.some((brand) => AVIF_BRANDS.includes(brand))) return "image/avif";
      return brands.some((brand) => HEIC_BRANDS.includes(brand)) ? "image/heic" : "image/heif";
    }
  }
  return null;
}

/** HEIC and HEIF name one container; phones label the same file either way. */
export function sameImageFamily(a: ImageType, b: ImageType): boolean {
  const family = (t: ImageType) => (t === "image/heif" ? "image/heic" : t);
  return family(a) === family(b);
}

// ---------------------------------------------------------------------------
// Hashing helpers
// ---------------------------------------------------------------------------

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)));
}

const isSha256 = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isOpId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9._:-]{8,128}$/.test(value);

export type UploadOperation = Readonly<{
  opId: string;
  sha256: string;
  sizeBytes: number;
  type: ImageType;
  /** Server-resolved destination, e.g. "plant:abc123". Never client-trusted. */
  target: string;
}>;

/** One durable identity: same opId with different bytes or target must never replay. */
export async function uploadOperationFingerprint(op: UploadOperation): Promise<string> {
  const canonical = JSON.stringify(["assist-media-upload.v1", op.opId, op.sha256, op.sizeBytes, op.type, op.target]);
  return sha256Hex(new TextEncoder().encode(canonical));
}

// ---------------------------------------------------------------------------
// Step 1: begin
// ---------------------------------------------------------------------------

export type UploadAudience = "owner_browser" | "connected_ai";

export type BeginUploadRequest = {
  opId: string;
  sizeBytes: number;
  sha256: string;
  declaredType: string;
};

export type BeginUploadPolicy = {
  audience: UploadAudience;
  maxBytes?: number;
  now?: () => number;
  sessionTtlMs?: number;
};

export type RelayChunk = Readonly<{ index: number; start: number; end: number; sizeBytes: number }>;

export type BeginUploadPlan = Readonly<{
  ok: true;
  type: ImageType;
  sizeBytes: number;
  sha256: string;
  opId: string;
  expiresAt: number;
  /** Present for a connected AI: the same-origin relay accepts these exact chunks. */
  chunks: readonly RelayChunk[] | null;
}>;

/** Split a file into relay chunks of at most RELAY_CHUNK_BYTES; `end` is exclusive. */
export function planRelayChunks(sizeBytes: number, chunkBytes = RELAY_CHUNK_BYTES): RelayChunk[] {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) throw new Error("Relay chunks need a positive integer size.");
  const chunks: RelayChunk[] = [];
  for (let start = 0, index = 0; start < sizeBytes; start += chunkBytes, index += 1) {
    const end = Math.min(start + chunkBytes, sizeBytes);
    chunks.push({ index, start, end, sizeBytes: end - start });
  }
  return chunks;
}

/**
 * Validate before any byte moves. Oversize is refused HERE, so no client ever
 * PUTs 60 MB only to be told afterwards. The caller then creates the durable
 * session (server-generated id, this plan, status "arriving") in one transaction.
 */
export function planBeginUpload(request: BeginUploadRequest, policy: BeginUploadPolicy): BeginUploadPlan | MediaUploadRefusal {
  const maxBytes = policy.maxBytes ?? DEFAULT_IMAGE_MAX_BYTES;
  if (!isOpId(request.opId)) return refuse("invalid_request", "opId must be 8–128 letters, digits, '.', '_', ':' or '-'.");
  if (!Number.isSafeInteger(request.sizeBytes) || request.sizeBytes < 1) return refuse("invalid_request", "sizeBytes must be a positive integer.");
  if (request.sizeBytes > maxBytes) return refuse("oversize", `This file is ${request.sizeBytes} bytes; the limit is ${maxBytes} bytes.`);
  if (!isSha256(request.sha256)) return refuse("invalid_request", "sha256 must be 64 lowercase hex characters of the exact file.");
  const type = normalizeImageMime(request.declaredType);
  if (!type) return refuse("invalid_image", `Supported types: ${IMAGE_TYPES.join(", ")}.`);
  const now = (policy.now ?? Date.now)();
  return {
    ok: true,
    type,
    sizeBytes: request.sizeBytes,
    sha256: request.sha256,
    opId: request.opId,
    expiresAt: now + (policy.sessionTtlMs ?? UPLOAD_SESSION_TTL_MS),
    chunks: policy.audience === "connected_ai" ? planRelayChunks(request.sizeBytes) : null,
  };
}

/** A capability may never outlive its durable session. */
export function capabilityExpiry(sessionExpiresAt: number, now: number, ttlMs = OWNER_PUT_TTL_MS): number | null {
  const expiresAt = Math.min(sessionExpiresAt, now + ttlMs);
  return expiresAt > now ? expiresAt : null;
}

// --- The no-provider-address invariant (2026-11-24) -------------------------

const STORAGE_HOSTS = ["backblazeb2.com", "backblaze.com", "convex.site", "convex.cloud", "amazonaws.com", "r2.cloudflarestorage.com"];

function isStorageHost(host: string, extra: readonly string[]): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  return [...STORAGE_HOSTS, ...extra].some((entry) => {
    const suffix = entry.toLowerCase().replace(/\.$/, "");
    return name === suffix || name.endsWith(`.${suffix}`);
  });
}

/**
 * Throw if text bound for a connected AI names a storage-provider host or carries a
 * signed-URL marker. Run it on the whole serialized reply, not on one field.
 */
export function assertNoProviderAddress(text: string, extraHosts: readonly string[] = []): void {
  if (/\bX-Amz-(?:Signature|Credential)\b|[?&]Authorization=|\bb2-?authorization\b/i.test(text)) {
    throw new Error("AI reply exposes a signed storage URL marker.");
  }
  for (const [host] of text.matchAll(/(?<![a-z0-9-])(?:[a-z0-9-]+\.)+[a-z0-9-]+/gi)) {
    if (isStorageHost(host, extraHosts)) throw new Error(`AI reply exposes storage host "${host}".`);
  }
  for (const [authority] of text.matchAll(/(?<![a-z0-9_+/-])(?:https?:)?\/\/[^\s/"'<>?#\\]+/gi)) {
    if (!authority.includes("%")) continue;
    let host: string;
    try {
      host = new URL(authority, "https://example.invalid").hostname;
    } catch {
      continue;
    }
    if (isStorageHost(host, extraHosts)) throw new Error(`AI reply exposes storage host "${host}".`);
  }
}

/** The site's own https origin, refusing anything that is a storage provider. */
export function ownOrigin(siteOrigin: string, extraHosts: readonly string[] = []): string {
  const url = new URL(siteOrigin);
  if (url.protocol !== "https:" || siteOrigin.replace(/\/$/, "") !== url.origin || isStorageHost(url.hostname, extraHosts)) {
    throw new Error("Configure the site's own HTTPS origin for upload relays.");
  }
  return url.origin;
}

/** High-entropy relay capability; store only tokenHash. Resolves server-side to one session. */
export async function createRelayCapability(siteOrigin: string, extraHosts: readonly string[] = []):
  Promise<{ token: string; tokenHash: string; putUrl: string }> {
  const origin = ownOrigin(siteOrigin, extraHosts);
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  return { token, tokenHash: await relayTokenDigest(token), putUrl: origin + RELAY_PATH + token };
}

const relayTokenDigest = (token: string) => sha256Hex(new TextEncoder().encode(`assist-media-relay.v1.${token}`));

/** Hash a presented relay token for lookup; null for anything that is not a token. */
export async function hashRelayToken(token: string): Promise<string | null> {
  return /^[0-9a-f]{64}$/.test(token) ? relayTokenDigest(token) : null;
}

export type BeginUploadTarget =
  | Readonly<{ audience: "owner_browser"; putUrl: string; headers: Readonly<Record<string, string>>; expiresAt: number }>
  | Readonly<{ audience: "connected_ai"; putUrl: string; expiresAt: number; chunks: readonly RelayChunk[] }>;

export type BeginUploadReply = {
  content: { type: "text"; text: string }[];
  structuredContent: {
    uploadId: string;
    opId: string;
    sessionExpiresAt: number;
    upload: BeginUploadTarget;
  };
};

/**
 * Build the begin reply. The text NAMES the field and carries its value
 * (standard 2026-09-01 (a)): many clients show the model only the text block.
 * For a connected AI the address must be the site's own relay; anything that
 * looks like storage throws before a byte of the reply is sent.
 */
export function beginUploadReply(
  session: { uploadId: string; opId: string; sessionExpiresAt: number },
  target: BeginUploadTarget,
  options: { siteOrigin?: string; storageHosts?: readonly string[]; finishTool?: string } = {},
): BeginUploadReply {
  if (target.expiresAt > session.sessionExpiresAt) throw new Error("An upload address may not outlive its session.");
  const finishTool = options.finishTool ?? "finish_upload";
  let text: string;
  if (target.audience === "connected_ai") {
    const origin = ownOrigin(options.siteOrigin ?? "", options.storageHosts);
    if (!target.putUrl.startsWith(origin + RELAY_PATH)) throw new Error("A connected AI uploads only to this site's relay.");
    const steps = target.chunks.length === 1
      ? `PUT the exact file bytes (Content-Type application/octet-stream) to structuredContent.upload.putUrl: ${target.putUrl}`
      : `PUT the file in ${target.chunks.length} chunks of at most ${RELAY_CHUNK_BYTES} bytes, in order, each to ` +
        `structuredContent.upload.putUrl + "/" + chunk index (0 to ${target.chunks.length - 1}): ${target.putUrl}/0 and so on. ` +
        "The exact byte ranges are in structuredContent.upload.chunks.";
    text = `Upload ${session.uploadId} is ready until ${new Date(target.expiresAt).toISOString()}. ${steps} ` +
      `Then call ${finishTool} with uploadId ${session.uploadId} and the same opId ${session.opId}. ` +
      "If your sandbox blocks this address, ask the person to allow this site's domain; never a storage domain.";
  } else {
    text = `Upload ${session.uploadId} is ready. PUT the exact file to structuredContent.upload.putUrl: ${target.putUrl} ` +
      `with structuredContent.upload.headers before ${new Date(target.expiresAt).toISOString()}, then call ${finishTool}.`;
  }
  const reply: BeginUploadReply = {
    content: [{ type: "text", text }],
    structuredContent: { uploadId: session.uploadId, opId: session.opId, sessionExpiresAt: session.sessionExpiresAt, upload: target },
  };
  if (target.audience === "connected_ai") assertNoProviderAddress(JSON.stringify(reply), options.storageHosts);
  return reply;
}

/** Check one relay PUT against the session's chunk plan before forwarding it. */
export function checkRelayChunk(chunks: readonly RelayChunk[], index: number, receivedBytes: number):
  { ok: true; chunk: RelayChunk } | MediaUploadRefusal {
  const chunk = Number.isSafeInteger(index) ? chunks[index] : undefined;
  if (!chunk) return refuse("invalid_request", `Chunk index must be 0 to ${chunks.length - 1}.`);
  if (receivedBytes !== chunk.sizeBytes) {
    return receivedBytes > chunk.sizeBytes
      ? refuse("oversize", `Chunk ${index} must be exactly ${chunk.sizeBytes} bytes.`)
      : refuse("upload_incomplete", `Chunk ${index} must be exactly ${chunk.sizeBytes} bytes; ${receivedBytes} arrived.`);
  }
  return { ok: true, chunk };
}

// ---------------------------------------------------------------------------
// Step 3: finish
// ---------------------------------------------------------------------------

export type UploadSessionState = "arriving" | "committed" | "failed" | "expired" | "canceled";

export type UploadSession = Readonly<{
  uploadId: string;
  opId: string;
  /** uploadOperationFingerprint of the begin request, computed server-side. */
  fingerprint: string;
  sizeBytes: number;
  sha256: string;
  type: ImageType;
  target: string;
  state: UploadSessionState;
  expiresAt: number;
  failure?: MediaUploadErrorCode;
}>;

export type VerifiedUpload = Readonly<{
  uploadId: string;
  opId: string;
  sha256: string;
  sizeBytes: number;
  type: ImageType;
  width: number;
  height: number;
}>;

export type FinishUploadDeps<Attachment> = {
  now?: () => number;
  /** Re-read the live grant, owner and record reach. Called first, on every finish. */
  checkAccess: () => Promise<boolean>;
  /** The stored original, or null when it has not arrived. Throws only on provider failure. */
  readStored: () => Promise<Uint8Array | null>;
  /** Fully decode the bytes. Return dimensions, or null if the image does not decode. */
  decode: (bytes: Uint8Array, type: ImageType) => Promise<{ width: number; height: number } | null>;
  /**
   * Read-only, optional: which of `required` are ALREADY made and pinned for this
   * original (for example copies the browser uploaded first). Writes nothing. The
   * contract, not the site, then builds the rendition guarantee from this answer and
   * validates it BEFORE `commit` is called. Omitted means none are made yet.
   */
  alreadyMade?: (verified: VerifiedUpload, required: readonly string[]) => Promise<readonly string[]>;
  /**
   * ONE database transaction, called only after decode succeeds and only with a
   * guarantee the contract has already validated. In order, inside it:
   * 1. If this session is already committed, return `{ ok: true, replayed: true }` and
   *    charge NOTHING (concurrent finishes serialize here); finish then re-reads and
   *    re-checks the stored record through `loadCommitted`.
   * 2. Charge quota for `verified.sizeBytes`; if there is no room, return the
   *    `quota_exceeded` refusal and write nothing.
   * 3. If `plan.repair` is non-empty, insert one durable repair job for exactly those names.
   * 4. Attach the original's manifest, store `plan.coverage` with it VERBATIM, and mark
   *    the session committed. The site never builds or edits the guarantee itself.
   * A throw means the transaction rolled back: no quota charged, nothing attached.
   */
  commit: (verified: VerifiedUpload, plan: CommitPlan) => Promise<CommitOutcome<Attachment>>;
  /**
   * The already-committed attachment for this session with the guarantee stored at
   * commit, for an idempotent replay. A replay with an incomplete guarantee never succeeds.
   */
  loadCommitted: () => Promise<CommittedUpload<Attachment> | null>;
  /**
   * Extra rendition names a product adds. The family ladder is always required and
   * always comes first; these can only add sizes, never remove one.
   */
  renditions?: readonly string[];
  /** Permanent refusal: mark the session failed and schedule byte cleanup. */
  markFailed: (code: MediaUploadErrorCode) => Promise<void>;
};

/** The family ladder's names; renditions.ts RENDITION_NAMES, held equal by a test. */
export const UPLOAD_RENDITION_NAMES: readonly string[] = Object.freeze(["thumb", "card", "ai", "large"]);

export type RenditionGuarantee = "ready" | "repair_scheduled";

/** How the server owes every rendition, stored with the attachment at commit. */
export type RenditionCoverage = Readonly<{
  renditions: RenditionGuarantee;
  /** Every size made and pinned ("ready") or put in the durable repair job ("repair_scheduled"). */
  renditionNames: readonly string[];
}>;

/** Frozen and already validated by finishUpload before `commit` sees it. */
export type CommitPlan = Readonly<{
  /** The family ladder first, then any product extras. */
  renditions: readonly string[];
  /** Store this with the attachment exactly as given. */
  coverage: RenditionCoverage;
  /** Names the durable repair job must make; empty when every size is already made. */
  repair: readonly string[];
}>;

export type CommittedUpload<Attachment> = Readonly<{ attachment: Attachment }> & RenditionCoverage;

export type CommitOutcome<Attachment> =
  | Readonly<{ ok: true; attachment: Attachment; replayed: boolean }>
  | MediaUploadRefusal;

const RENDITION_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** A site's commit broke the rendition guarantee. Nothing it threw inside its transaction persisted. */
export class RenditionGuaranteeError extends Error {
  override name = "RenditionGuaranteeError";
}

/**
 * Throw unless `coverage` is a real guarantee ("ready" or "repair_scheduled") that names
 * every required rendition. The one check used inside the commit and on every replay.
 */
export function assertRenditionGuarantee(required: readonly string[], coverage: unknown): asserts coverage is RenditionCoverage {
  const value = (coverage ?? {}) as Partial<RenditionCoverage>;
  if (value.renditions !== "ready" && value.renditions !== "repair_scheduled") {
    // A commit that guarantees no renditions breaks the 2026-09-25 rule; fail loudly in the site's tests.
    throw new RenditionGuaranteeError("commit must return renditions \"ready\" or \"repair_scheduled\".");
  }
  const covered = new Set(Array.isArray(value.renditionNames) ? value.renditionNames : []);
  const uncovered = required.filter((name) => !covered.has(name));
  if (uncovered.length > 0) {
    throw new RenditionGuaranteeError(`commit must make or schedule every required rendition; missing: ${uncovered.join(", ")}.`);
  }
}

export type FinishUploadResult<Attachment> =
  | Readonly<{
    ok: true;
    attachment: Attachment;
    replayed: boolean;
    verified: VerifiedUpload | null;
    /** Present on a fresh commit: how the server guarantees every named rendition. */
    renditions: RenditionGuarantee | null;
  }>
  | MediaUploadRefusal;

/**
 * Finish one upload. Order matters and is tested:
 * access → replay → session identity → expiry → bytes present → length → SHA-256 →
 * magic bytes → full decode → one atomic commit (replay check, quota, attach, rendition
 * guarantee). No quota is charged before decode, and never outside the commit.
 */
export async function finishUpload<Attachment>(
  session: UploadSession | null,
  request: UploadOperation,
  deps: FinishUploadDeps<Attachment>,
): Promise<FinishUploadResult<Attachment>> {
  if (!session || !await deps.checkAccess()) return refuse("not_authorized");
  const requestPrint = await uploadOperationFingerprint(request);
  if (requestPrint !== session.fingerprint || request.opId !== session.opId) return refuse("operation_conflict");

  const extras = deps.renditions ?? [];
  if (!Array.isArray(extras) || !extras.every((name) => typeof name === "string" && RENDITION_NAME.test(name))) {
    throw new RenditionGuaranteeError("renditions must be lowercase size names (a-z, 0-9, '-').");
  }
  const renditions = [...new Set([...UPLOAD_RENDITION_NAMES, ...extras])];
  // Every replay re-checks the stored guarantee: success always means original first and
  // every rendition owed, never just "an attachment exists".
  const replay = (stored: CommittedUpload<Attachment> | null): FinishUploadResult<Attachment> => {
    if (stored === null) return refuse("storage_failure");
    assertRenditionGuarantee(renditions, stored);
    return { ok: true, attachment: stored.attachment, replayed: true, verified: null, renditions: null };
  };

  if (session.state === "committed") return replay(await deps.loadCommitted());
  if (session.state === "failed") return refuse(session.failure ?? "invalid_image");
  const now = (deps.now ?? Date.now)();
  if (session.state !== "arriving" || session.expiresAt <= now) return refuse("session_expired");

  let bytes: Uint8Array | null;
  try {
    bytes = await deps.readStored();
  } catch {
    return refuse("storage_failure");
  }
  if (bytes === null) return refuse("upload_incomplete");

  const fail = async (code: MediaUploadErrorCode, detail: string) => {
    await deps.markFailed(code);
    return refuse(code, detail);
  };
  if (bytes.length !== session.sizeBytes) {
    return bytes.length < session.sizeBytes
      ? refuse("upload_incomplete", `${bytes.length} of ${session.sizeBytes} bytes have arrived.`)
      : fail("invalid_image", `Expected ${session.sizeBytes} bytes; ${bytes.length} were stored.`);
  }
  if (await sha256Hex(bytes) !== session.sha256) return fail("invalid_image", "The stored bytes do not match the declared SHA-256.");
  const sniffed = sniffImageType(bytes.subarray(0, 4096));
  if (!sniffed || !sameImageFamily(sniffed, session.type)) {
    return fail("invalid_image", `The bytes are ${sniffed ?? "not a supported image"}, not ${session.type}.`);
  }
  let size: { width: number; height: number } | null;
  try {
    size = await deps.decode(bytes, sniffed);
  } catch {
    size = null;
  }
  if (!size) return fail("invalid_image", "The image does not decode.");

  const verified: VerifiedUpload = {
    uploadId: session.uploadId, opId: session.opId, sha256: session.sha256, sizeBytes: session.sizeBytes,
    type: sniffed, width: size.width, height: size.height,
  };
  // The contract builds the guarantee and validates it BEFORE the commit adapter runs, so
  // no adapter can persist an incomplete one: it only ever receives a checked, frozen value.
  let made: readonly string[] = [];
  if (deps.alreadyMade) {
    const answer: unknown = await deps.alreadyMade(verified, Object.freeze([...renditions]));
    if (!Array.isArray(answer) || !answer.every((name) => typeof name === "string")) {
      throw new RenditionGuaranteeError("alreadyMade must return an array of rendition names.");
    }
    made = answer;
  }
  const repair = renditions.filter((name) => !made.includes(name));
  const coverage: RenditionCoverage = Object.freeze({
    renditions: repair.length === 0 ? "ready" : "repair_scheduled",
    renditionNames: Object.freeze([...renditions]),
  });
  assertRenditionGuarantee(renditions, coverage);
  const plan: CommitPlan = Object.freeze({
    renditions: Object.freeze([...renditions]),
    coverage,
    repair: Object.freeze(repair),
  });

  let outcome: CommitOutcome<Attachment>;
  try {
    outcome = await deps.commit(verified, plan);
  } catch {
    // Rolled back: nothing charged or attached. A concurrent finisher may have won; its
    // stored record is re-checked like every replay.
    return replay(await deps.loadCommitted().catch(() => null));
  }
  if (!outcome.ok) return outcome;
  // A replay inside the commit means another finisher committed first: read and check
  // the record it stored rather than trusting this call's view.
  if (outcome.replayed) return replay(await deps.loadCommitted());
  return { ok: true, attachment: outcome.attachment, replayed: false, verified, renditions: coverage.renditions };
}

// ---------------------------------------------------------------------------
// The one byte-ingest sanitizer for inline and fetch_url
// ---------------------------------------------------------------------------

export type IngestedBytes = Readonly<{ ok: true; bytes: Uint8Array; type: ImageType; sizeBytes: number; sha256: string }>;

/**
 * The single pipeline both no-PUT transports end in. The caller then fully decodes
 * and commits through the same path as finish, with the same replay identity
 * (this pre-sanitization sha256 and size).
 */
export async function ingestBytes(
  bytes: Uint8Array,
  { declaredType, maxBytes = DEFAULT_IMAGE_MAX_BYTES }: { declaredType?: string | null; maxBytes?: number } = {},
): Promise<IngestedBytes | MediaUploadRefusal> {
  if (bytes.length < 1) return refuse("invalid_image", "The file is empty.");
  if (bytes.length > maxBytes) return refuse("oversize", `The limit is ${maxBytes} bytes.`);
  const type = sniffImageType(bytes.subarray(0, 4096));
  if (!type) return refuse("invalid_image", `Supported types: ${IMAGE_TYPES.join(", ")}.`);
  if (declaredType != null) {
    const declared = normalizeImageMime(declaredType);
    if (!declared || !sameImageFamily(declared, type)) return refuse("invalid_image", `Declared ${declaredType}, but the bytes are ${type}.`);
  }
  return { ok: true, bytes, type, sizeBytes: bytes.length, sha256: await sha256Hex(bytes) };
}

/** Inline mode. The length is checked before decoding, so a huge string is never materialized. */
export async function ingestInlineBase64(
  base64: string,
  { declaredType, maxBytes = INLINE_MAX_BYTES }: { declaredType?: string | null; maxBytes?: number } = {},
): Promise<IngestedBytes | MediaUploadRefusal> {
  const text = base64.replace(/^data:[^,]*;base64,/i, "").replace(/\s+/g, "");
  if (text.length > 4 * Math.ceil(maxBytes / 3)) {
    return refuse("oversize", `Inline images are limited to ${maxBytes} bytes. Use begin/PUT/finish instead.`);
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) {
    return refuse("invalid_image", "The base64 is malformed, which usually means it was corrupted in transcription.");
  }
  const binary = atob(text);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return ingestBytes(bytes, { declaredType, maxBytes });
}

// ---------------------------------------------------------------------------
// fetch_url: the SSRF recipe (standard 2026-09-01), none of it optional
// ---------------------------------------------------------------------------

function parseIPv4(text: string): number[] | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^(?:0|[1-9]\d{0,2})$/.test(part) ? Number(part) : NaN));
  return octets.every((v) => Number.isInteger(v) && v >= 0 && v <= 255) ? octets : null;
}

function isPublicIPv4([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // this-net, private, loopback, multicast, reserved, broadcast
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local, instance metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF assignments, TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  return true;
}

function parseIPv6(text: string): number[] | null {
  let input = text.replace(/^\[|\]$/g, "").toLowerCase();
  if (input.includes("%")) return null; // zone ids are local by definition
  // Rewrite a dotted IPv4 tail as two hex groups, then parse one shape.
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/.exec(input);
  if (dotted) {
    const v4 = parseIPv4(dotted[1]);
    if (!v4) return null;
    const groups = `${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
    input = input.slice(0, dotted.index + 1) + groups;
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const read = (part: string) => (part === "" ? [] : part.split(":"));
  const head = read(halves[0]);
  const rest = halves.length === 2 ? read(halves[1]) : [];
  if (![...head, ...rest].every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  const hexValues = (groups: string[]) => groups.map((group) => parseInt(group, 16));
  if (halves.length === 1) return head.length === 8 ? hexValues(head) : null;
  if (head.length + rest.length > 7) return null;
  return [...hexValues(head), ...new Array(8 - head.length - rest.length).fill(0), ...hexValues(rest)];
}

function embeddedV4(h: number[], at: number): number[] {
  return [h[at] >> 8, h[at] & 255, h[at + 1] >> 8, h[at + 1] & 255];
}

function isPublicIPv6(h: number[]): boolean {
  const zeroUntil = (n: number) => h.slice(0, n).every((v) => v === 0);
  if (zeroUntil(5) && h[5] === 0xffff) return isPublicIPv4(embeddedV4(h, 6)); // ::ffff:a.b.c.d
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((v) => v === 0)) return isPublicIPv4(embeddedV4(h, 6)); // NAT64
  if (h[0] === 0x2002) return isPublicIPv4(embeddedV4(h, 1)); // 6to4
  if ((h[0] & 0xe000) !== 0x2000) return false; // only global unicast 2000::/3 (refuses ::, ::1, fc00::/7, fe80::/10, ff00::/8)
  if (h[0] === 0x2001 && h[1] < 0x200) return false; // 2001::/23 IETF protocol space, including Teredo
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false; // documentation
  return true;
}

/** True only for a publicly routable unicast address. Unparseable input is not public. */
export function isPublicAddress(address: string): boolean {
  const v4 = parseIPv4(address);
  if (v4) return isPublicIPv4(v4);
  const v6 = parseIPv6(address);
  return v6 !== null && isPublicIPv6(v6);
}

export type SourceFetchDeps = {
  /** Every A/AAAA answer for the name. Inject a fake in tests; never reach the network to prove a refusal. */
  resolveHost: (hostname: string, signal: AbortSignal) => Promise<readonly string[]>;
  fetch: (url: string, init: { redirect: "manual"; signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;
  maxBytes?: number;
  timeoutMs?: number;
};

/** Cancel without waiting: a source that never settles its cancel cannot hold the call open. */
function release(stream: { cancel(): Promise<void> } | null | undefined): void {
  try {
    void stream?.cancel().catch(() => {});
  } catch {
    // A locked or broken stream has nothing left to release.
  }
}

/** Settle with the promise, or reject as soon as the whole-fetch deadline aborts. */
function beforeDeadline<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("deadline"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("deadline"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value); },
      (error: unknown) => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

async function checkSourceUrl(raw: string, deps: SourceFetchDeps, signal: AbortSignal): Promise<URL | MediaUploadRefusal> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return refuse("fetch_refused", "The address is not a valid URL.");
  }
  // LOAD-BEARING PAIR: https AND port 443. Together they empty the reachable internal
  // target set: metadata services and runtime APIs are plain HTTP, and an internal
  // TLS service on 443 fails hostname verification against the attacker's name.
  // Everything below is defence in depth over an already-empty set. Do not
  // "simplify" either half away.
  if (url.protocol !== "https:") return refuse("fetch_refused", "Only https addresses are fetched.");
  if (url.port !== "" && url.port !== "443") return refuse("fetch_refused", "Only port 443 is fetched.");
  if (url.username || url.password) return refuse("fetch_refused", "Addresses with credentials are refused.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (parseIPv4(host) || host.includes(":")) {
    return isPublicAddress(host) ? url : refuse("fetch_refused", "That address is not public.");
  }
  let answers: readonly string[];
  try {
    // DNS sits under the same whole-fetch deadline as every hop: a stalled resolver refuses.
    answers = await beforeDeadline(deps.resolveHost(host, signal), signal);
  } catch {
    return refuse("fetch_refused", signal.aborted ? "The source took too long." : "The name did not resolve.");
  }
  // One private answer among several refuses the whole name.
  if (answers.length === 0 || !answers.every(isPublicAddress)) return refuse("fetch_refused", "That name resolves to a non-public address.");
  return url;
}

/**
 * Fetch a caller-chosen public image. Never throws: every failure is a refusal.
 *
 * Written-down residual: DNS rebinding stays open. The address is checked, then the
 * request is made by hostname, so a name that answers publicly to the check and
 * privately to the connect is not prevented. Pinning is FEASIBLE in Node
 * (`node:https` request with a `lookup` pinned per hop, `servername` left default)
 * and deliberately not done here, because https+443 leaves only a 443 TCP liveness
 * oracle that carries no bytes. Build the pin if this module ever gains a
 * plaintext-tolerant mode, a non-443 port, or a deployment beside an internal
 * service whose certificate an attacker can name.
 */
export async function fetchSourceUrl(rawUrl: string, deps: SourceFetchDeps): Promise<IngestedBytes | MediaUploadRefusal> {
  const maxBytes = deps.maxBytes ?? DEFAULT_IMAGE_MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    let current = rawUrl;
    for (let hop = 0; ; hop += 1) {
      const checked = await checkSourceUrl(current, deps, controller.signal);
      if (!(checked instanceof URL)) return checked;
      let response: Response;
      try {
        response = await beforeDeadline(deps.fetch(checked.href, { redirect: "manual", signal: controller.signal, headers: { accept: IMAGE_TYPES.join(", ") } }), controller.signal);
      } catch {
        return refuse("fetch_refused", controller.signal.aborted ? "The source took too long." : "The source could not be reached.");
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        release(response.body);
        const location = response.headers.get("location");
        if (!location) return refuse("fetch_refused", "The source redirected without a destination.");
        if (hop >= FETCH_MAX_REDIRECTS) return refuse("fetch_refused", `More than ${FETCH_MAX_REDIRECTS} redirects.`);
        current = new URL(location, checked).href;
        continue;
      }
      if (response.status !== 200 || !response.body) {
        release(response.body);
        return refuse("fetch_refused", `The source answered ${response.status}.`);
      }
      // Type check 1 of 2: the response's declared type. Check 2 is ingestBytes' magic bytes.
      const declared = normalizeImageMime(response.headers.get("content-type") ?? "");
      if (!declared) {
        release(response.body);
        return refuse("invalid_image", "The source did not declare a supported image type.");
      }
      const claimed = Number(response.headers.get("content-length"));
      if (Number.isFinite(claimed) && claimed > maxBytes) {
        release(response.body);
        return refuse("oversize", `The source is ${claimed} bytes; the limit is ${maxBytes} bytes.`);
      }
      // Content-Length is a claim: the cap is enforced on the streamed body. The catch
      // is not decoration — a source that sends headers then stalls must REFUSE, not throw.
      const reader = response.body.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          // A stream that ignores the abort signal still loses the race with the deadline.
          const { done, value } = await beforeDeadline(reader.read(), controller.signal);
          if (done) break;
          total += value.length;
          if (total > maxBytes) {
            release(reader);
            return refuse("oversize", `The source sent more than ${maxBytes} bytes.`);
          }
          parts.push(value);
        }
      } catch {
        release(reader);
        return refuse("fetch_refused", controller.signal.aborted ? "The source took too long." : "The source stopped sending.");
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
      }
      return ingestBytes(bytes, { declaredType: declared, maxBytes });
    }
  } catch {
    return refuse("fetch_refused", "The source could not be fetched.");
  } finally {
    clearTimeout(timer);
  }
}
