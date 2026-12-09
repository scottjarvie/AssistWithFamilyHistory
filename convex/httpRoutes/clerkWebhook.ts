/**
 * POST /webhooks/clerk — Clerk's signed account events (Svix).
 *
 * - `user.deleted` erases the friend and tester Pro passes bound to the deleted
 *   account (internal.proPasses.redactProPassesForDeletedAccount).
 * - `user.created` / `user.updated` record (as hashes) which verified addresses
 *   the account holds as of Clerk's event time, and bind the email-only passes
 *   given to those addresses to the account. This is the only way an email-only
 *   pass becomes Pro: a sign-in token's email claim alone never binds one.
 *
 * Every other event is acknowledged and ignored. Addresses are never stored or
 * scheduled in the clear (the mutation keeps only their hashes).
 *
 * Fails closed. With no CLERK_WEBHOOK_SIGNING_SECRET on the deployment the
 * route answers 503 and does nothing. A request without a valid Svix signature
 * over its exact body, or with a timestamp more than five minutes off, is
 * refused before its body is read as JSON. Svix retries the same event on any
 * non-2xx answer, and the redaction is idempotent, so a retry is safe.
 */
import type { HttpRouter } from "convex/server";
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { verifiedClerkEmails } from "../lib/proPassAccess";

export const CLERK_WEBHOOK_PATH = "/webhooks/clerk";
const TOLERANCE_SECONDS = 5 * 60;
const MAX_BODY_BYTES = 256 * 1024;

const reply = (status: number, text: string) =>
  new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Svix's scheme: HMAC-SHA256, keyed with the base64 part of `whsec_…`, over
 * `${svix-id}.${svix-timestamp}.${body}`; the header lists `v1,<base64>`
 * signatures separated by spaces. `crypto.subtle.verify` compares in constant time.
 */
export async function verifySvixSignature(input: {
  secret: string; id: string | null; timestamp: string | null; signatures: string | null; body: string; nowSeconds: number;
}): Promise<boolean> {
  const { secret, id, timestamp, signatures, body, nowSeconds } = input;
  if (!id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const keyBytes = base64ToBytes(secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret);
  if (!keyBytes || keyBytes.length === 0) return false;
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  for (const part of signatures.split(" ").slice(0, 8)) {
    const [version, value] = part.split(",", 2);
    if (version !== "v1" || !value) continue;
    const signature = base64ToBytes(value);
    if (signature && (await crypto.subtle.verify("HMAC", key, signature, signed))) return true;
  }
  return false;
}

export function registerClerkWebhookRoutes(http: HttpRouter) {
  http.route({
    path: CLERK_WEBHOOK_PATH,
    method: "POST",
    handler: httpAction(async (ctx, request) => {
      const secret = process.env.CLERK_WEBHOOK_SIGNING_SECRET?.trim();
      if (!secret) return reply(503, "Webhook not configured");
      const length = Number(request.headers.get("content-length") ?? "0");
      if (Number.isFinite(length) && length > MAX_BODY_BYTES) return reply(413, "Too large");
      const body = await request.text();
      if (body.length > MAX_BODY_BYTES) return reply(413, "Too large");
      const valid = await verifySvixSignature({
        secret,
        id: request.headers.get("svix-id"),
        timestamp: request.headers.get("svix-timestamp"),
        signatures: request.headers.get("svix-signature"),
        body,
        nowSeconds: Math.floor(Date.now() / 1000),
      });
      if (!valid) return reply(401, "Invalid signature");
      let event: { type?: unknown; timestamp?: unknown; data?: { id?: unknown } };
      try {
        event = JSON.parse(body);
      } catch {
        return reply(400, "Invalid body");
      }
      const type = event?.type;
      if (type !== "user.deleted" && type !== "user.created" && type !== "user.updated") return reply(200, "Ignored");
      const userId = event.data?.id;
      if (typeof userId !== "string" || !userId.trim() || userId.length > 256) return reply(400, "Invalid user");
      // Clerk's own event time orders everything, so late or out-of-order delivery never changes the outcome.
      const eventAt = typeof event.timestamp === "number" && Number.isFinite(event.timestamp)
        ? event.timestamp
        : Number(request.headers.get("svix-timestamp")) * 1000;
      if (type === "user.deleted") {
        await ctx.runMutation(internal.proPasses.redactProPassesForDeletedAccount, { userId, deletedAt: eventAt });
      } else {
        // Always sent, even with no verified address: missing addresses are recorded as given up.
        await ctx.runMutation(internal.proPasses.recordProPassEmailOwnersFromClerk, { userId, emails: verifiedClerkEmails(event.data), eventAt });
      }
      return reply(200, "Done");
    }),
  });
}
