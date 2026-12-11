import { isIP } from "node:net";
import { auth, currentUser } from "@clerk/nextjs/server";
import type { NextRequest } from "next/server";
import {
  FEEDBACK_RATE_WINDOW_MS,
  FEEDBACK_SOURCE_LIMIT,
  feedbackRecord,
  readFeedbackBody,
  signFeedbackPayload,
  validateFeedbackPayload,
  type FeedbackPayload,
} from "@/convex/lib/feedbackKit/contract";
import { isClerkEnabled } from "@/lib/clerk/config";
import { FEEDBACK_HUB_DEFAULT_URL, FEEDBACK_PRODUCT_ID, FEEDBACK_ROUTE_KEYS } from "@/lib/site/feedback";
import { SUPPORT_EMAIL } from "@/lib/site/support";

const reply = (body: object, status: number) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const unavailable = () =>
  reply({ message: `Feedback is temporarily unavailable. Please email ${SUPPORT_EMAIL}.` }, 503);

function ingressSource(headers: Headers) {
  if (process.env.VERCEL !== "1") {
    return process.env.NODE_ENV === "production" ? null : "local-development";
  }
  // Vercel supplies this header at ingress. Never use generic forwarded headers.
  const ip = headers.get("x-vercel-forwarded-for")?.trim() ?? "";
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6 || ip.includes("%")) return null;

  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const [prefix, suffix] = canonical.split("::");
  const left = prefix ? prefix.split(":") : [];
  const right = suffix ? suffix.split(":") : [];
  const words = suffix === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  const values = words.map(word => parseInt(word, 16));
  if (values.slice(0, 5).every(word => word === 0) && values[5] === 0xffff) {
    return [values[6] >> 8, values[6] & 255, values[7] >> 8, values[7] & 255].join(".");
  }
  return `${words.slice(0, 4).join(":")}/64`;
}

// Per-ingress, per-instance throttle. Life also enforces a durable site-wide budget.
const sourceCounts = new Map<string, number>();
const MAX_TRACKED_SOURCES = 4096;
let windowStart = 0;

function takeIngressSlot(source: string) {
  const currentWindow = Math.floor(Date.now() / FEEDBACK_RATE_WINDOW_MS);
  if (currentWindow !== windowStart) {
    sourceCounts.clear();
    windowStart = currentWindow;
  }
  const count = sourceCounts.get(source);
  if (count === undefined && sourceCounts.size >= MAX_TRACKED_SOURCES) return false;
  if ((count ?? 0) >= FEEDBACK_SOURCE_LIMIT) return false;
  sourceCounts.set(source, (count ?? 0) + 1);
  return true;
}

async function verifiedSender(request: NextRequest, accountRequired: boolean): Promise<FeedbackPayload["sender"]> {
  const hasCredential = request.headers.has("authorization") ||
    request.cookies.getAll().some(({ name }) => name === "__session" || name.startsWith("__session_"));
  if (!isClerkEnabled()) {
    if (accountRequired || hasCredential || process.env.NODE_ENV === "production") throw new Error("Clerk unavailable");
    return undefined;
  }

  const { userId, sessionId } = await auth();
  if (!userId && !sessionId && !accountRequired && !hasCredential) return undefined;
  if (!userId || !sessionId || !/^[\w:.-]{1,160}$/.test(userId)) throw new Error("Session unavailable");

  const user = await currentUser();
  if (user?.id !== userId || user.banned || user.locked) throw new Error("Account unavailable");
  const displayName = user.fullName?.replace(/[\r\n]/g, " ").trim().slice(0, 120);
  return { provider: "clerk", subject: userId, ...(displayName ? { displayName } : {}) };
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin ||
      request.headers.get("sec-fetch-site") !== "same-origin") {
    return reply({ message: "Feedback request was refused." }, 403);
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return reply({ message: "Use the feedback form to send a message." }, 415);
  }

  const source = ingressSource(request.headers);
  if (!source) return unavailable();
  if (!takeIngressSlot(source)) return reply({ message: "Please wait before sending more feedback." }, 429);

  let body: string;
  try {
    body = await readFeedbackBody(request);
  } catch (error) {
    return error instanceof RangeError
      ? reply({ message: "That feedback request is too large." }, 413)
      : reply({ message: "The feedback request could not be read." }, 400);
  }

  let input: Record<string, unknown> | null;
  try {
    input = feedbackRecord(JSON.parse(body));
  } catch {
    return reply({ message: "The feedback request could not be read." }, 400);
  }
  const sourceRouteKey = FEEDBACK_ROUTE_KEYS.find(key => key === input?.sourceRouteKey);
  if (!input || !sourceRouteKey) return reply({ message: "Use the feedback form to send a message." }, 400);
  const payload = validateFeedbackPayload({
    kind: input.kind,
    message: input.message,
    replyEmail: input.replyEmail,
    submissionId: input.submissionId,
    website: input.website,
    sourceRouteKey,
    sourceProductId: FEEDBACK_PRODUCT_ID,
    submissionChannel: "web",
  });
  if (!payload) return reply({ message: "Check the category, message, and reply email." }, 400);
  if (payload.website) return reply({ ticketNumber: "Received" }, 201);

  const secret = process.env.FEEDBACK_HUB_SHARED_SECRET ?? "";
  if (secret.trim().length < 32) return unavailable();
  try {
    const sender = await verifiedSender(request, sourceRouteKey === "account-menu");
    const hub = new URL(process.env.FEEDBACK_HUB_URL?.trim() || FEEDBACK_HUB_DEFAULT_URL);
    if (hub.protocol !== "https:" || hub.username || hub.password) return unavailable();
    const signedBody = JSON.stringify({ ...payload, sender });
    const response = await fetch(hub, {
      method: "POST",
      headers: { "content-type": "application/json", ...await signFeedbackPayload(secret, signedBody) },
      body: signedBody,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return unavailable();
    const receipt = feedbackRecord(await response.json());
    const ticketNumber = receipt?.ticketNumber;
    if (typeof ticketNumber !== "string" || !ticketNumber.trim()) return unavailable();
    return reply({ ticketNumber }, response.status === 200 ? 200 : 201);
  } catch {
    return unavailable();
  }
}
