// assist-feedback-kit-contract v1.0.0 sha256:1fbb0a6ae0b747d5f4d43dcc7f1a4f8e013b14a884be9519f93a47242989cbb5
// Synced from assistwithlife shared/feedback-kit/contract.ts. Do not edit here; change it upstream and re-sync.
export const FEEDBACK_CONTRACT_VERSION = "1.0.0";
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
export type FeedbackChannel = "web" | "mcp";
export const FEEDBACK_MAX_BYTES = 20 * 1024;
export const FEEDBACK_MAX_MESSAGE = 2500;
export const FEEDBACK_SIGNATURE_WINDOW_MS = 5 * 60_000;
export const FEEDBACK_RATE_WINDOW_MS = 15 * 60_000;
export const FEEDBACK_SOURCE_LIMIT = 30;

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
