// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/feedback/route";
import {
  FEEDBACK_MAX_BYTES, FEEDBACK_RATE_WINDOW_MS, FEEDBACK_SOURCE_LIMIT, verifyFeedbackSignature,
} from "@/convex/lib/feedbackKit/contract";

const clerk = vi.hoisted(() => ({ auth: vi.fn(), currentUser: vi.fn(), enabled: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: clerk.auth, currentUser: clerk.currentUser }));
vi.mock("@/lib/clerk/config", () => ({ isClerkEnabled: clerk.enabled }));

const origin = "https://family-history.example.test";
const secret = "synthetic-feedback-test-secret-at-least-32";
const payload = {
  kind: "bug",
  message: "  Synthetic feedback  ",
  replyEmail: "reply@example.test",
  submissionId: "5e7e3101-ce12-4175-ade3-d195f805e19f",
  sourceRouteKey: "feedback",
};
const hub = vi.fn<typeof fetch>();
let now = Date.now();

function request(body: BodyInit = JSON.stringify(payload), headers: Record<string, string> = {}) {
  const init = {
    method: "POST",
    duplex: "half",
    body,
    headers: {
      origin,
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      "x-vercel-forwarded-for": "192.0.2.7",
      ...headers,
    },
  } as const;
  return new NextRequest(`${origin}/api/feedback`, init);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", secret);
  vi.stubEnv("FEEDBACK_HUB_URL", undefined);
  vi.stubGlobal("fetch", hub);
  vi.setSystemTime(now += FEEDBACK_RATE_WINDOW_MS);
  clerk.enabled.mockReturnValue(true);
  clerk.auth.mockResolvedValue({ userId: null, sessionId: null });
  hub.mockImplementation(async () => Response.json({ ticketNumber: "AWL-123", privateValue: "discard" }, { status: 201 }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("feedback web proxy", () => {
  it("signs the exact server-owned payload and returns only the receipt", async () => {
    vi.stubEnv("FEEDBACK_HUB_URL", "https://hub.example.test/api/feedback");
    clerk.auth.mockResolvedValue({ userId: "user_test", sessionId: "sess_test" });
    clerk.currentUser.mockResolvedValue({ id: "user_test", fullName: "Family Test", email: "owner@example.test" });
    const response = await POST(request(JSON.stringify({
      ...payload,
      sourceRouteKey: "account-menu",
      sender: { provider: "spoofed", subject: "different-account" },
      sourceProductId: "assist-with-life",
      submissionChannel: "mcp",
    })));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ticketNumber: "AWL-123" });
    expect(hub).toHaveBeenCalledTimes(1);
    const [url, init] = hub.mock.calls[0];
    const headers = new Headers(init?.headers);
    const raw = init?.body as string;
    expect(String(url)).toBe("https://hub.example.test/api/feedback");
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(raw)).toEqual({
      ...payload,
      message: "Synthetic feedback",
      sourceRouteKey: "account-menu",
      sourceProductId: "assist-with-family-history",
      submissionChannel: "web",
      sender: { provider: "clerk", subject: "user_test", displayName: "Family Test" },
    });
    await expect(verifyFeedbackSignature(secret, raw, headers.get("x-feedback-timestamp")!, headers.get("x-feedback-signature")!)).resolves.toBe(true);
  });

  it("allows signed-out support and feedback without attaching attribution", async () => {
    const response = await POST(request(JSON.stringify({ ...payload, sourceRouteKey: "support" })));
    expect(response.status).toBe(201);
    expect(String(hub.mock.calls[0][0])).toBe("https://assistwithlife.com/api/feedback");
    expect(JSON.parse(hub.mock.calls[0][1]?.body as string)).not.toHaveProperty("sender");
    expect(clerk.currentUser).not.toHaveBeenCalled();
  });

  it.each([
    ["origin", "https://other.example.test", 403],
    ["origin", "", 403],
    ["sec-fetch-site", "same-site", 403],
    ["sec-fetch-site", "", 403],
    ["content-type", "text/plain", 415],
    ["content-length", String(FEEDBACK_MAX_BYTES + 1), 413],
  ])("rejects %s %j before contacting Clerk or the hub", async (header, value, status) => {
    expect((await POST(request(undefined, { [header]: value }))).status).toBe(status);
    expect(clerk.auth).not.toHaveBeenCalled();
    expect(hub).not.toHaveBeenCalled();
  });

  it("cancels oversized streaming input before reading the remainder", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(FEEDBACK_MAX_BYTES));
        controller.enqueue(new Uint8Array(1));
      },
      cancel,
    });
    expect((await POST(request(stream))).status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(hub).not.toHaveBeenCalled();
  });

  it.each(["/app/people/person_123", "mcp", undefined])("refuses non-allowlisted route key %j", async sourceRouteKey => {
    expect((await POST(request(JSON.stringify({ ...payload, sourceRouteKey })))).status).toBe(400);
    expect(hub).not.toHaveBeenCalled();
  });

  it("absorbs honeypot submissions without identity lookup or delivery", async () => {
    const response = await POST(request(JSON.stringify({ ...payload, website: "https://bot.example.test" })));
    expect(response.status).toBe(201);
    expect(clerk.auth).not.toHaveBeenCalled();
    expect(hub).not.toHaveBeenCalled();
  });

  it("refuses an account-menu submission and a purported expired session when Clerk has no session", async () => {
    const account = request(JSON.stringify({ ...payload, sourceRouteKey: "account-menu" }));
    const expired = request(undefined, { cookie: "__session=expired" });
    const suffixed = request(undefined, { cookie: "__session_clerk=expired" });
    expect((await POST(account)).status).toBe(503);
    expect((await POST(expired)).status).toBe(503);
    expect((await POST(suffixed)).status).toBe(503);
    expect(hub).not.toHaveBeenCalled();
  });

  it.each([null, { id: "user_other" }, { id: "user_test", banned: true }])("fails closed for an unverified or disabled account %j", async user => {
    clerk.auth.mockResolvedValue({ userId: "user_test", sessionId: "sess_test" });
    clerk.currentUser.mockResolvedValue(user);
    expect((await POST(request())).status).toBe(503);
    expect(hub).not.toHaveBeenCalled();
  });

  it("returns a generic support fallback for Clerk failures, missing config and hub failures", async () => {
    const assertUnavailable = async () => {
      const response = await POST(request());
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        message: "Feedback is temporarily unavailable. Please email support@assistwithlife.com.",
      });
    };
    vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", "short");
    await assertUnavailable();
    expect(hub).not.toHaveBeenCalled();
    vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", secret);
    clerk.auth.mockRejectedValueOnce(new Error("private Clerk failure"));
    await assertUnavailable();
    expect(hub).not.toHaveBeenCalled();
    hub.mockResolvedValueOnce(Response.json({ message: "private hub failure" }, { status: 500 }));
    await assertUnavailable();
    hub.mockResolvedValueOnce(Response.json({ unexpected: true }));
    await assertUnavailable();
    hub.mockRejectedValueOnce(new Error("private network failure"));
    await assertUnavailable();
  });

  it("uses only trusted ingress and shares the IPv6 budget across a /64", async () => {
    expect((await POST(request(undefined, { "x-vercel-forwarded-for": "", "x-forwarded-for": "192.0.2.8" }))).status).toBe(503);
    vi.stubEnv("VERCEL", undefined);
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv("VERCEL", "1");
    for (let index = 0; index < FEEDBACK_SOURCE_LIMIT; index++) {
      const headers = { "x-vercel-forwarded-for": `2001:db8::${index.toString(16)}`, "x-forwarded-for": `192.0.2.${index}` };
      expect((await POST(request(undefined, headers))).status).toBe(201);
    }
    expect((await POST(request(undefined, { "x-vercel-forwarded-for": "2001:0db8:0000:0000::100" }))).status).toBe(429);
    expect((await POST(request(undefined, { "x-vercel-forwarded-for": "2001:db8:0:1::1" }))).status).toBe(201);
    vi.setSystemTime(now += FEEDBACK_RATE_WINDOW_MS);
    expect((await POST(request(undefined, { "x-vercel-forwarded-for": "2001:db8::1" }))).status).toBe(201);
  });
});
