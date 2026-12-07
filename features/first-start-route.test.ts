import { beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { NextRequest } from "next/server";
import schema from "../convex/schema";

// The real first-start and Queue POST routes over the real in-memory Convex
// handlers. A synthetic transport sits between them so each case can lose the
// response, fail before sending, or surface a refusal. No external service.
type Transport = "pass" | "lose_after_commit" | "drop_before_commit" | "redacted_server_error";
const state = vi.hoisted(() => ({
  owner: "user_first_start_route_A" as string | null,
  client: null as unknown as ReturnType<typeof convexTest>,
  transport: "pass" as Transport,
  refusal: null as Error | null,
  sentArgs: [] as Record<string, unknown>[],
  configured: true,
}));

vi.mock("@/lib/vault/server", () => ({
  getVaultAccessContext: async () => {
    if (!state.owner) throw new Error("Authentication required");
    return { vaultOwnerId: state.owner, mode: "user" };
  },
}));
vi.mock("@/lib/convex/server", () => ({
  isConvexConfigured: () => state.configured,
  getAuthedConvexClient: async () => {
    const real = state.client.withIdentity({ subject: state.owner! });
    return {
      mutation: async (reference: unknown, args: Record<string, unknown>) => {
        state.sentArgs.push(args);
        if (state.refusal) throw state.refusal;
        if (state.transport === "drop_before_commit") throw new TypeError("fetch failed");
        if (state.transport === "redacted_server_error") throw new Error("[Request ID: synthetic] Server Error");
        const result = await (real.mutation as (ref: unknown, input: unknown) => Promise<unknown>)(reference, args);
        if (state.transport === "lose_after_commit") throw new TypeError("fetch failed: socket hang up");
        return result;
      },
    };
  },
  getConvexRuntimeIssue: () => ({ title: "Vault backend request failed", description: "Synthetic", statusCode: 503 }),
}));

import { POST as firstStart } from "../app/api/first-start/route";
import { POST as createQueueItem } from "../app/api/queue/route";

const modules = import.meta.glob("../convex/**/*.ts");

beforeEach(() => {
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://convex.test");
  state.client = convexTest(schema, modules);
  state.owner = "user_first_start_route_A";
  state.transport = "pass";
  state.refusal = null;
  state.sentArgs = [];
  state.configured = true;
});

const post = (path: string, body: unknown) => new NextRequest(`https://family.test${path}`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const firstStartBody = (operationId: string) => ({
  operationId,
  startingPerson: { given: "Ada", surname: "Synthetic", living: false },
  relatedPerson: { given: "Ben", surname: "Synthetic", living: false },
  relationship: "parent",
});

const persons = () => state.client.run((ctx) => ctx.db.query("persons").collect());

test("a response lost after the first-start commit reports an unknown outcome, and the same operation replays it", async () => {
  state.transport = "lose_after_commit";
  const lost = await firstStart(post("/api/first-start", firstStartBody("op-lost")));
  expect(lost.status).toBe(503);
  const lostBody = await lost.json();
  expect(lostBody).toMatchObject({ success: false, outcome: "unknown" });
  expect(JSON.stringify(lostBody)).not.toMatch(/Nothing was saved/i);
  // It really did commit: claiming "nothing was saved" would have been false.
  expect(await persons()).toHaveLength(2);

  state.transport = "pass";
  const retry = await firstStart(post("/api/first-start", firstStartBody("op-lost")));
  expect(retry.status).toBe(200);
  await expect(retry.json()).resolves.toMatchObject({ success: true, deduplicated: true });
  expect(await persons()).toHaveLength(2);
  expect(state.sentArgs.map((args) => args.operationId)).toEqual(["op-lost", "op-lost"]);
});

test("a connection dropped before commit and a redacted server error are also unknown, never 'nothing was saved'", async () => {
  for (const transport of ["drop_before_commit", "redacted_server_error"] as const) {
    state.transport = transport;
    const response = await firstStart(post("/api/first-start", firstStartBody(`op-${transport}`)));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.outcome).toBe("unknown");
    expect(JSON.stringify(body)).not.toMatch(/Nothing was saved/i);
  }
  expect(await persons()).toHaveLength(0);
});

test("known refusals say nothing was saved", async () => {
  const invalid = await firstStart(post("/api/first-start", { operationId: "op-invalid" }));
  expect(invalid.status).toBe(400);
  await expect(invalid.json()).resolves.toMatchObject({ outcome: "not_saved" });

  const malformed = await firstStart(post("/api/first-start", "{not json"));
  await expect(malformed.json()).resolves.toMatchObject({ outcome: "not_saved" });

  state.owner = null;
  const signedOut = await firstStart(post("/api/first-start", firstStartBody("op-signed-out")));
  await expect(signedOut.json()).resolves.toMatchObject({ outcome: "not_saved", details: "Nothing was saved. Review the form and try again." });
  state.owner = "user_first_start_route_A";

  state.refusal = new ConvexError("Synthetic deliberate refusal");
  const refused = await firstStart(post("/api/first-start", firstStartBody("op-refused")));
  await expect(refused.json()).resolves.toMatchObject({ outcome: "not_saved", details: "Nothing was saved. Review the form and try again." });
  state.refusal = null;

  await firstStart(post("/api/first-start", firstStartBody("op-first")));
  const second = await firstStart(post("/api/first-start", firstStartBody("op-second")));
  expect(second.status).toBe(409);
  await expect(second.json()).resolves.toMatchObject({ outcome: "not_saved" });
  expect(await persons()).toHaveLength(2);
  // Validation and sign-in refusals never sent a mutation.
  expect(state.sentArgs.map((args) => args.operationId)).toEqual(["op-refused", "op-first", "op-second"]);
});

test("a Queue handoff whose response is lost reports unknown, and the original key replays it once", async () => {
  const start = await (await firstStart(post("/api/first-start", firstStartBody("op-handoff")))).json();
  const handoff = {
    directive: "[synthetic] Compare sources",
    context: [
      { kind: "person", refId: start.startingPersonId },
      { kind: "person", refId: start.relatedPersonId },
      { kind: "relationship", refId: start.relationshipId },
    ],
    idempotencyKey: "op-handoff:first-handoff",
  };

  state.transport = "lose_after_commit";
  const lost = await createQueueItem(post("/api/queue", handoff));
  expect(lost.ok).toBe(false);
  await expect(lost.json()).resolves.toMatchObject({ success: false, outcome: "unknown" });

  state.transport = "pass";
  const retry = await createQueueItem(post("/api/queue", handoff));
  expect(retry.status).toBe(200);
  await expect(retry.json()).resolves.toMatchObject({ success: true, deduplicated: true });
  const items = await state.client.run((ctx) => ctx.db.query("queueItems").collect());
  expect(items).toHaveLength(1);

  const invalid = await createQueueItem(post("/api/queue", { idempotencyKey: "bad" }));
  expect(invalid.status).toBe(400);
  await expect(invalid.json()).resolves.toMatchObject({ outcome: "not_saved" });
});

test("with no configured backend, both write routes say definitely not saved", async () => {
  state.configured = false;
  const start = await firstStart(post("/api/first-start", firstStartBody("op-no-backend")));
  await expect(start.json()).resolves.toMatchObject({ success: false, outcome: "not_saved" });
  const queue = await createQueueItem(post("/api/queue", { directive: "[synthetic]", idempotencyKey: "no-backend" }));
  expect(queue.ok).toBe(false);
  await expect(queue.json()).resolves.toMatchObject({ success: false, outcome: "not_saved", surfaceState: "error" });
  expect(state.sentArgs).toHaveLength(0);
});
