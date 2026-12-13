// assist-feedback-kit-contract v1.1.0 sha256:31c3e8a20bdc04f7119e54a54a97d197ecaf4358142bc4ba8c8921f28be4e4be
// Synced from assistwithlife shared/feedback-kit/contract.ts. Do not edit here; change it upstream and re-sync.
export const FEEDBACK_CONTRACT_VERSION = "1.1.0";
export const FEEDBACK_PRODUCT_IDS = [
  "assist-with-life", "assist-with-finances", "assist-with-buying", "assist-with-music",
  "assist-with-memory", "assist-with-moving", "assist-with-homes", "assist-with-family-history",
  "assist-with-plants", "assist-with-travel", "assist-with-human-design", "assist-with-people",
  "assist-with-health", "assist-with-languages", "assist-with-animals", "assist-with-food",
  "assist-with-code", "assist-with-hive", "assist-with-scriptures", "assist-with-splinterlands",
  "assist-with-research",
] as const;
export const FEEDBACK_AFFILIATE_IDS = ["assist-with-games", "assist-with-adventures"] as const;
export type FeedbackProduct = typeof FEEDBACK_PRODUCT_IDS[number] | typeof FEEDBACK_AFFILIATE_IDS[number];
export const FEEDBACK_KINDS = { bug: "Bug", idea: "Feature idea", support: "Need help / Support", general: "General" } as const;
export type FeedbackKind = keyof typeof FEEDBACK_KINDS;
/**
 * What the person sees (Taste Law 35), in order. The wire `kind` values above never change;
 * only these words do. "Other" is stored as `general`.
 */
export const FEEDBACK_CHOICES: readonly { kind: FeedbackKind; label: string }[] = [
  { kind: "idea", label: "Idea" },
  { kind: "bug", label: "Bug" },
  { kind: "support", label: "Account support" },
  { kind: "general", label: "Other" },
];
/** Optional one-tap detail on a bug. Sent as the first line of the message, never as a new field. */
export const FEEDBACK_BUG_TOPICS = ["Something broke", "Looks wrong", "Slow", "Can't find it"] as const;
export type FeedbackBugTopic = typeof FEEDBACK_BUG_TOPICS[number];
export type FeedbackChannel = "web" | "mcp";
export const FEEDBACK_MAX_BYTES = 20 * 1024;
export const FEEDBACK_MAX_MESSAGE = 2500;
export const FEEDBACK_SIGNATURE_WINDOW_MS = 5 * 60_000;
export const FEEDBACK_RATE_WINDOW_MS = 15 * 60_000;
export const FEEDBACK_SOURCE_LIMIT = 30;

// Attachments. The shape is locked here so the hub can store files against it; no form shows a
// picker yet, and `validateFeedbackPayload` drops the field until the hub stores attachments.
/** Images one message may carry. */
export const FEEDBACK_ATTACHMENT_MAX_COUNT = 5;
/** Largest single image: 10 MB. */
export const FEEDBACK_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const FEEDBACK_ATTACHMENT_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type FeedbackAttachmentMimeType = typeof FEEDBACK_ATTACHMENT_MIME_TYPES[number];

/** One uploaded image, as a submission refers to it. */
export interface FeedbackAttachmentRef {
  /** Opaque id issued by the upload endpoint: 8 to 128 of A-Z a-z 0-9 _ -. Never a URL or a storage key. */
  id: string;
  mimeType: FeedbackAttachmentMimeType;
  /** Size of the stored file in bytes, from 1 to FEEDBACK_ATTACHMENT_MAX_BYTES. */
  sizeBytes: number;
  /** The person's own file name, for display only: 1 to 120 characters, no line breaks. */
  fileName?: string;
}

/**
 * Uploads one picked image and resolves to its reference. The host supplies it; it must reject
 * when the upload fails or `signal` aborts. The bytes never travel in the feedback JSON body.
 */
export type FeedbackAttachmentUploader = (
  file: File,
  options?: { signal?: AbortSignal },
) => Promise<FeedbackAttachmentRef>;

export interface FeedbackMessage {
  kind: FeedbackKind;
  message: string;
  replyEmail?: string;
}
export interface FeedbackPayload extends FeedbackMessage {
  submissionId: string;
  sourceProductId: FeedbackProduct;
  sourceRouteKey?: string;
  submissionChannel: FeedbackChannel;
  website?: string;
  /** Reserved: at most FEEDBACK_ATTACHMENT_MAX_COUNT. Dropped by the validator until the hub stores files. */
  attachments?: FeedbackAttachmentRef[];
  sender?: { provider: string; subject: string; displayName?: string };
}

export function isFeedbackProduct(value: unknown): value is FeedbackProduct {
  return FEEDBACK_PRODUCT_IDS.some((product) => product === value) ||
    FEEDBACK_AFFILIATE_IDS.some((product) => product === value);
}

export function isFeedbackKind(value: unknown): value is FeedbackKind {
  return typeof value === "string" && Object.hasOwn(FEEDBACK_KINDS, value);
}

export function feedbackRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

/** Puts a bug topic on the message's first line; leaves the person's words alone if it would not fit. */
export function withFeedbackTopic(message: string, topic?: string | null): string {
  if (!topic) return message;
  const combined = `${topic}: ${message}`;
  return combined.length > FEEDBACK_MAX_MESSAGE ? message : combined;
}

/** Strict check for the attachments list: the parsed references, or null when any entry is invalid. */
export function validateFeedbackAttachments(value: unknown): FeedbackAttachmentRef[] | null {
  if (!Array.isArray(value) || value.length > FEEDBACK_ATTACHMENT_MAX_COUNT) return null;
  const refs: FeedbackAttachmentRef[] = [];
  for (const item of value) {
    const record = feedbackRecord(item);
    const mimeType = FEEDBACK_ATTACHMENT_MIME_TYPES.find((type) => type === record?.mimeType);
    if (!record || !mimeType || typeof record.id !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(record.id) ||
      typeof record.sizeBytes !== "number" || !Number.isInteger(record.sizeBytes) ||
      record.sizeBytes < 1 || record.sizeBytes > FEEDBACK_ATTACHMENT_MAX_BYTES ||
      (record.fileName !== undefined && (typeof record.fileName !== "string" ||
        !record.fileName || record.fileName.length > 120 || /[\r\n]/.test(record.fileName))) ||
      refs.some((ref) => ref.id === record.id)) return null;
    refs.push({
      id: record.id, mimeType, sizeBytes: record.sizeBytes,
      ...(record.fileName === undefined ? {} : { fileName: record.fileName as string }),
    });
  }
  return refs;
}

export function validateFeedbackMessage(value: unknown): FeedbackMessage | null {
  const record = feedbackRecord(value);
  if (!record || !isFeedbackKind(record.kind) || typeof record.message !== "string") return null;
  const message = record.message.trim();
  if (!message || record.message.length > FEEDBACK_MAX_MESSAGE) return null;
  if (record.replyEmail !== undefined && typeof record.replyEmail !== "string") return null;
  const replyEmail = record.replyEmail?.trim();
  if (replyEmail && (replyEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyEmail))) return null;
  return { kind: record.kind, message, ...(replyEmail ? { replyEmail } : {}) };
}

export function validateFeedbackPayload(value: unknown): FeedbackPayload | null {
  const record = feedbackRecord(value);
  const message = validateFeedbackMessage(record);
  if (!record || !message || !isFeedbackProduct(record.sourceProductId) ||
    (record.submissionChannel !== "web" && record.submissionChannel !== "mcp") ||
    typeof record.submissionId !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(record.submissionId)) return null;
  const { sourceRouteKey, website } = record;
  if (sourceRouteKey !== undefined && (typeof sourceRouteKey !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(sourceRouteKey))) return null;
  if (website !== undefined && (typeof website !== "string" || website.length > 254)) return null;
  const sender = feedbackRecord(record.sender);
  if (record.sender !== undefined && (!sender ||
    typeof sender.provider !== "string" || !/^[a-z0-9-]{1,40}$/.test(sender.provider) ||
    typeof sender.subject !== "string" || !/^[\w:.-]{1,160}$/.test(sender.subject) ||
    (sender.displayName !== undefined && (typeof sender.displayName !== "string" ||
      sender.displayName.length > 120 || /[\r\n]/.test(sender.displayName))))) return null;
  return {
    ...message,
    sourceProductId: record.sourceProductId,
    submissionId: record.submissionId,
    submissionChannel: record.submissionChannel,
    ...(sourceRouteKey ? { sourceRouteKey } : {}),
    ...(website ? { website } : {}),
    ...(sender ? { sender: sender as NonNullable<FeedbackPayload["sender"]> } : {}),
  };
}

const encoder = new TextEncoder();
const bytesToHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const signingBytes = (timestamp: string, body: string) => encoder.encode(`POST\n/api/feedback\n${timestamp}\n${body}`);

export async function signFeedbackPayload(secret: string, body: string, timestamp = String(Date.now())) {
  if (secret.length < 32) throw new Error("Feedback hub secret must be at least 32 characters.");
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, signingBytes(timestamp, body));
  return { "x-feedback-timestamp": timestamp, "x-feedback-signature": bytesToHex(new Uint8Array(signature)) };
}

export async function verifyFeedbackSignature(secret: string, body: string, timestamp: string, signature: string, now = Date.now()) {
  if (secret.length < 32 || !/^\d{13}$/.test(timestamp) ||
    Math.abs(now - Number(timestamp)) > FEEDBACK_SIGNATURE_WINDOW_MS || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", key, bytes, signingBytes(timestamp, body));
}

export async function readFeedbackBody(request: Request) {
  if (Number(request.headers.get("content-length")) > FEEDBACK_MAX_BYTES) throw new RangeError("Feedback request is too large.");
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > FEEDBACK_MAX_BYTES) {
        await reader.cancel();
        throw new RangeError("Feedback request is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(body);
}
