import { beforeEach, expect, test, vi } from "vitest";
import { api } from "@/convex/_generated/api";
import { POST } from "@/app/api/media/upload/check-pick/route";

const { getClient, action } = vi.hoisted(() => ({ getClient: vi.fn(), action: vi.fn() }));
vi.mock("@/lib/convex/server", () => ({ getAuthedConvexClient: getClient }));

function pick(body: unknown) {
  return POST(new Request("https://site.example.test/api/media/upload/check-pick", {
    method: "POST",
    body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  action.mockReset();
  getClient.mockReset().mockResolvedValue({ action });
});

test.each([["free", "Free", 50], ["pro", "Pro", 200]] as const)(
  "%s checks each selection independently using the authenticated plan",
  async (plan, name, limit) => {
    action.mockResolvedValue({ plan, ready: false });
    const refused = await pick({ count: limit + 1 });
    expect(refused.status).toBe(413);
    expect(await refused.json()).toEqual({
      error: expect.stringContaining(`${name} plan allows up to ${limit} files per selection`),
    });

    for (let selection = 0; selection < 2; selection += 1) {
      const allowed = await pick({ count: limit });
      expect(allowed.status).toBe(200);
      expect(allowed.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await allowed.json()).toEqual({ approved: true });
    }

    expect(getClient).toHaveBeenCalledWith({ requireAuthentication: true });
    expect(action).toHaveBeenCalledTimes(3);
    expect(action).toHaveBeenCalledWith(api.usageLimits.ownerStorage, {});
  },
);

test.each([{ count: 0 }, { count: -1 }, { count: 1.5 }, { count: "1" }, { count: 1, plan: "pro" }])(
  "rejects invalid pick %j before reading the plan",
  async (body) => {
    expect((await pick(body)).status).toBe(400);
    expect(action).not.toHaveBeenCalled();
  },
);

test.each([null, { plan: null }, { plan: "unknown" }])("fails closed for unavailable storage plan %j", async (storage) => {
  action.mockResolvedValue(storage);
  expect((await pick({ count: 1 })).status).toBe(503);
});

test("fails closed without an authenticated client or when the plan lookup fails", async () => {
  getClient.mockRejectedValueOnce(new Error("No session"));
  expect((await pick({ count: 1 })).status).toBe(503);
  expect(action).not.toHaveBeenCalled();

  action.mockRejectedValueOnce(new Error("Unavailable"));
  expect((await pick({ count: 1 })).status).toBe(503);
});
