import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), action: vi.fn(), client: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/clerk/config", () => ({ isClerkEnabled: () => true }));
vi.mock("@/lib/localLiveAuth", () => ({
  localPublicAuthEnabled: () => false, verifyLocalSession: async () => null,
}));
vi.mock("@/lib/convex/server", () => ({
  getAuthedConvexClient: mocks.client,
  isConvexConfigured: () => true,
}));

import { GET } from "../../app/api/queue/pulse/route";

const UNAUTHORIZED = '{"v":2,"error":"unauthorized"}';
const active = {
  userId: "user_pulse_route", sessionId: "sess_pulse_route", actor: null,
  sessionStatus: "active", sessionClaims: { sts: "active" },
};

function get(query = "") {
  return GET(new NextRequest(`https://site.example.test/api/queue/pulse${query}`));
}

function expectHeaders(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
}

beforeEach(() => {
  mocks.auth.mockReset();
  mocks.action.mockReset();
  mocks.client.mockReset();
  mocks.client.mockResolvedValue({ action: mocks.action });
});
afterEach(() => vi.clearAllMocks());

describe("GET /api/queue/pulse", () => {
  it("returns the compact pulse for an active session and asks Clerk not to treat pending as signed out", async () => {
    mocks.auth.mockResolvedValue(active);
    mocks.action.mockResolvedValue({ ok: true, pulse: { v: 2, seq: 7, p: 2, n: 1, t: 1_800_000_000 } });
    const response = await get("?handle=lease-1");
    expect(response.status).toBe(200);
    expectHeaders(response);
    const body = await response.text();
    expect(body).toBe('{"v":2,"seq":7,"p":2,"n":1,"t":1800000000}');
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(93);
    expect(mocks.auth).toHaveBeenCalledWith({ treatPendingAsSignedOut: false });
    expect(mocks.action.mock.calls[0][1]).toEqual({ vaultOwnerId: "user_pulse_route", handle: "lease-1" });
  });

  it.each([
    ["no user", { ...active, userId: null }],
    ["no session", { ...active, sessionId: null }],
    ["impersonation actor", { ...active, actor: { sub: "user_admin" } }],
    ["impersonation act claim", { ...active, sessionClaims: { act: { sub: "user_admin" } } }],
    ["pending status", { ...active, sessionStatus: "pending" }],
    ["pending sts claim", { ...active, sessionClaims: { sts: "pending" } }],
  ])("refuses %s with a compact 401 and never reads Convex", async (_label, session) => {
    mocks.auth.mockResolvedValue(session);
    const response = await get();
    expect(response.status).toBe(401);
    expectHeaders(response);
    expect(await response.text()).toBe(UNAUTHORIZED);
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("treats a throwing auth() or token mint as signed out", async () => {
    mocks.auth.mockRejectedValue(new Error("clerk down"));
    expect(await (await get()).text()).toBe(UNAUTHORIZED);
    mocks.auth.mockResolvedValue(active);
    mocks.client.mockRejectedValue(new Error("no convex token"));
    const response = await get();
    expect(response.status).toBe(401);
    expect(await response.text()).toBe(UNAUTHORIZED);
  });

  it("maps pulse errors to their HTTP status and keeps the body compact", async () => {
    mocks.auth.mockResolvedValue(active);
    for (const [error, status] of [["stopped", 410], ["expired", 410], ["not_ready", 409], ["lane_unavailable", 403], ["unauthorized", 401]] as const) {
      mocks.action.mockResolvedValueOnce({ ok: false, error });
      const response = await get();
      expect(response.status).toBe(status);
      expect(await response.text()).toBe(`{"v":2,"error":"${error}"}`);
    }
    mocks.action.mockRejectedValueOnce(new Error("backend down"));
    const failed = await get();
    expect(failed.status).toBe(503);
    expectHeaders(failed);
  });
});
