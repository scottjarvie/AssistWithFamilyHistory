import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from "jose";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedGrant, withGrantVersions } from "../lib/mcp/testSupport";
import { computeQueueItemContribution } from "./lib/queue2Kit/projection";
import { QUEUE2_PULSE_MAX_BYTES } from "./lib/queue2Kit/contract";
import { queueWatchItem } from "./queuePulseProjection";
import { queuePulseBody } from "../lib/queue/pulseWire";

const modules = import.meta.glob("./**/*.ts");
const OWNER = "user_pulse_owner_AAAAAAAAAAAA";
const OTHER = "user_pulse_owner_BBBBBBBBBBBB";
const ISSUER = "https://identity.example.test";
const RESOURCE = "https://family-history.example.test/mcp";
const AI = "ai_pulse_researcher";
const principal = {
  ownerId: OWNER, actorId: AI, actorKind: "chosen_ai" as const, credentialId: `credential:${AI}`,
  scopes: ["queue:read", "queue:add", "queue:suggest", "queue:claim", "queue:update", "queue:complete"],
};

type T = ReturnType<typeof convexTest>;
const person = (t: T, owner = OWNER) => t.withIdentity({ subject: owner });

function setup() {
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  // convex-test's withIdentity issuer stands in for the Clerk website issuer.
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://convex.test");
  return withGrantVersions(convexTest(schema, modules));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function pulseRow(t: T, owner = OWNER) {
  return t.run(ctx => ctx.db.query("queuePulseCounters").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).first());
}

async function prepare(t: T, owner = OWNER) {
  for (let page = 0; page < 40; page += 1) {
    if ((await person(t, owner).mutation(api.queuePulse.prepare, { vaultOwnerId: owner })).ready) return;
  }
  throw new Error("pulse never became ready");
}

/** The from-scratch recount the projection must always equal. */
async function recount(t: T, owner = OWNER) {
  return t.run(async ctx => {
    let p = 0;
    let n = 0;
    for (const item of await ctx.db.query("queueItems").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).collect()) {
      const contribution = computeQueueItemContribution(queueWatchItem(item));
      p += contribution.p;
      n += contribution.n;
    }
    return { p, n };
  });
}

async function expectProjectionExact(t: T, owner = OWNER) {
  const row = await pulseRow(t, owner);
  expect(row?.ready).toBe(true);
  expect({ p: row?.p, n: row?.n }).toEqual(await recount(t, owner));
  return row!;
}

async function create(t: T, key: string, extra: { handoffExpiresAt?: number } = {}) {
  return person(t).mutation(api.queue.createQueueItem, {
    vaultOwnerId: OWNER, directive: `Compare the two census households (${key}).`, chosenAiId: AI, idempotencyKey: key, ...extra,
  });
}

async function startWatch(t: T, extra: { grantId?: Id<"mcpGrants">; minutes?: 15 | 30 } = {}) {
  const options = await person(t).action(api.queuePulse.watchOptions, { vaultOwnerId: OWNER });
  return person(t).mutation(api.queuePulse.startWatch, {
    vaultOwnerId: OWNER, minutes: extra.minutes ?? 15, opKey: `op_${crypto.randomUUID()}`, expectedGeneration: options.generation,
    ...(extra.grantId ? { grantId: extra.grantId } : {}),
    // Replacing a running watch is an explicit renewal, as the dialog sends it.
    ...(options.active ? { renewHandle: options.active.handle } : {}),
  });
}

function readMcp(t: T, grantId: string, clientId: string, handle?: string) {
  return t.query(internal.queuePulse.readForMcp, {
    vaultOwnerId: OWNER, grantId, clientId, issuer: ISSUER, nowMs: Date.now(), ...(handle ? { handle } : {}),
  });
}

describe("Queue pulse projection", () => {
  test("stays equal to a from-scratch recount across every Queue write path, with seq always advancing", async () => {
    const t = setup();
    await prepare(t);
    let seq = (await expectProjectionExact(t)).seq;
    const advanced = async () => {
      const row = await expectProjectionExact(t);
      expect(row.seq).toBeGreaterThan(seq);
      seq = row.seq;
      return row;
    };

    const first = await create(t, "pulse-first");
    expect((await advanced()).p).toBe(1);

    const claimed = await t.mutation(internal.queue.agentClaimQueueItem, {
      principal, queueItemId: first.item._id, expectedVersion: first.item.version, leaseMs: 120_000,
      nextStep: "Compare names and ages.", idempotencyKey: "pulse-claim",
    });
    await advanced();

    const asked = await t.mutation(internal.queue.agentRequestUserAction, {
      principal, queueItemId: first.item._id, expectedVersion: claimed.item.version,
      requiredAction: "Which household is your grandmother's?", idempotencyKey: "pulse-ask",
    });
    expect((await advanced()).n).toBe(1);

    const cleared = await person(t).mutation(api.queue.reviewQueueItem, {
      vaultOwnerId: OWNER, queueItemId: first.item._id, expectedVersion: asked.item.version,
      idempotencyKey: "pulse-clear", action: "clear_input",
    });
    expect((await advanced()).n).toBe(0);

    const reclaimed = await t.mutation(internal.queue.agentClaimQueueItem, {
      principal, queueItemId: first.item._id, expectedVersion: cleared.item.version, leaseMs: 120_000,
      nextStep: "Finish the comparison.", idempotencyKey: "pulse-reclaim",
    });
    const completed = await t.mutation(internal.queue.agentCompleteQueueItem, {
      principal, queueItemId: first.item._id, expectedVersion: reclaimed.item.version,
      resultSummary: "The 1910 household matches.", resultRefs: [], idempotencyKey: "pulse-complete",
    });
    await advanced();

    const reopened = await person(t).mutation(api.queue.reopenQueueItem, {
      vaultOwnerId: OWNER, queueItemId: first.item._id, expectedVersion: completed.item.version,
      reason: "A new census page arrived.", idempotencyKey: "pulse-reopen",
    });
    expect((await advanced()).p).toBe(1);

    const edited = await person(t).mutation(api.queue.reviewQueueItem, {
      vaultOwnerId: OWNER, queueItemId: first.item._id, expectedVersion: reopened.item.version,
      idempotencyKey: "pulse-edit", action: "edit", directive: "Compare the 1900 and 1910 households.",
    });
    // A review that changes nothing the pulse counts leaves seq alone.
    expect((await expectProjectionExact(t)).seq).toBe(seq);
    const current = edited.item;

    await person(t).mutation(api.queue.cancelQueueItem, {
      vaultOwnerId: OWNER, queueItemId: first.item._id, expectedVersion: current.version,
      reason: "Not needed now.", idempotencyKey: "pulse-cancel",
    });
    expect((await advanced()).p).toBe(0);

    // AI suggestions are not work until the person accepts them.
    const suggestion = await t.mutation(internal.queue.agentAddQueueItem, {
      principal, directive: "Research the missing burial.", addedBy: "ai_suggestion", reason: "No burial citation.", idempotencyKey: "pulse-suggest",
    });
    expect((await expectProjectionExact(t)).p).toBe(0);
    const accepted = await person(t).mutation(api.queue.reviewQueueItem, {
      vaultOwnerId: OWNER, queueItemId: suggestion.item._id, expectedVersion: suggestion.item.version,
      idempotencyKey: "pulse-accept", action: "accept",
    });
    expect((await advanced()).p).toBe(1);
    const archived = await person(t).mutation(api.queue.reviewQueueItem, {
      vaultOwnerId: OWNER, queueItemId: suggestion.item._id, expectedVersion: accepted.item.version,
      idempotencyKey: "pulse-archive", action: "archive",
    });
    expect((await advanced()).p).toBe(0);
    await person(t).mutation(api.queue.reviewQueueItem, {
      vaultOwnerId: OWNER, queueItemId: suggestion.item._id, expectedVersion: archived.item.version,
      idempotencyKey: "pulse-restore", action: "restore",
    });
    expect((await advanced()).p).toBe(1);

    const withdrawn = await t.mutation(internal.queue.agentAddQueueItem, {
      principal, directive: "Check the parish register.", addedBy: "ai_suggestion", reason: "Unread register.", idempotencyKey: "pulse-suggest-2",
    });
    await t.mutation(internal.queue.agentWithdrawSuggestion, {
      principal, queueItemId: withdrawn.item._id, expectedVersion: withdrawn.item.version, idempotencyKey: "pulse-withdraw",
    });
    await expectProjectionExact(t);

    // Handoff expiry raises Needs your input.
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = Date.now();
    vi.setSystemTime(base);
    const expiring = await create(t, "pulse-expiring", { handoffExpiresAt: base + 60_000 });
    await advanced();
    vi.setSystemTime(base + 60_001);
    await t.mutation(internal.queue.expireQueueHandoff, {
      vaultOwnerId: OWNER, queueItemId: expiring.item._id, expectedVersion: expiring.item.version, idempotencyKey: "pulse-expire",
    });
    expect((await advanced()).n).toBe(1);

    // Permanent delete drains history, then removes the item from every counter.
    for (let batch = 0; batch < 20; batch += 1) {
      const result = await t.mutation(internal.queue.deleteQueueItemBatch, { vaultOwnerId: OWNER, queueItemId: expiring.item._id, batchSize: 100 });
      if (result.done) break;
    }
    expect((await advanced()).n).toBe(0);
  });

  test("an underflow invalidates the pulse without failing the person's write, and repairs itself while a watch runs", async () => {
    const t = setup();
    const grantId = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "watch-ai", issuer: ISSUER });
    const item = await create(t, "pulse-underflow");
    await prepare(t);
    const started = await startWatch(t);
    expect(started).toMatchObject({ ok: true, grantId });
    // Corrupt the projection so the next transition must subtract below zero.
    const before = (await pulseRow(t))!;
    await t.run(ctx => ctx.db.patch(before._id, { p: 0 }));

    vi.useFakeTimers();
    const canceled = await person(t).mutation(api.queue.cancelQueueItem, {
      vaultOwnerId: OWNER, queueItemId: item.item._id, expectedVersion: item.item.version, reason: "Stop.", idempotencyKey: "pulse-underflow-cancel",
    });
    expect(canceled.item.state).toBe("done");
    const invalid = (await pulseRow(t))!;
    expect(invalid.ready).toBe(false);
    expect(invalid.seq).toBeGreaterThan(before.seq);
    expect(invalid.backfillScheduledAt).toBeTypeOf("number");
    const scheduled = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.filter(job => job.name.includes("backfillStep"))).toHaveLength(1);
    expect(await readMcp(t, grantId, "watch-ai")).toEqual({ ok: false, error: "not_ready" });

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const repaired = await expectProjectionExact(t);
    expect(repaired.backfillScheduledAt).toBeUndefined();
    expect(repaired.p).toBe(0);
  });

  test("an underflow with no watch running schedules nothing", async () => {
    const t = setup();
    const item = await create(t, "pulse-underflow-idle");
    await prepare(t);
    const row = (await pulseRow(t))!;
    await t.run(ctx => ctx.db.patch(row._id, { p: 0 }));
    await person(t).mutation(api.queue.cancelQueueItem, {
      vaultOwnerId: OWNER, queueItemId: item.item._id, expectedVersion: item.item.version, reason: "Stop.", idempotencyKey: "pulse-idle-cancel",
    });
    expect((await pulseRow(t))?.ready).toBe(false);
    expect(await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect())).toHaveLength(0);
    await prepare(t);
    await expectProjectionExact(t);
  });
});

describe("Watch my queue", () => {
  test("binds to the one eligible connection, requires a choice among several and refuses when there are none", async () => {
    const t = setup();
    await prepare(t);
    expect(await startWatch(t)).toEqual({ ok: false, reason: "no_connection" });

    // The website session and untouched first-contact connections are never watch connections.
    await seedGrant(t, { vaultOwnerId: OWNER, clientId: "website", issuer: "website", label: "W" });
    const automatic = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "first-contact-ai", issuer: ISSUER, label: "F", expiresAt: null });
    await t.run(async ctx => {
      const row = (await ctx.db.get(automatic as Id<"mcpGrants">))!;
      await ctx.db.patch(row._id, {
        requestedAt: row.issuedAt, consentedAt: row.issuedAt,
        consentSnapshot: JSON.stringify({ approvedBy: "sign_in", shownAt: row.issuedAt, scopes: row.scopes, boundary: row.boundary }),
      });
    });
    // A connection narrowed to named Queue items cannot cover the whole-Queue totals.
    await seedGrant(t, { vaultOwnerId: OWNER, clientId: "narrow-ai", issuer: ISSUER, label: "N", boundary: { kind: "whole_workspace", queueItemIds: ["synthetic"] } as never });
    const listed = (await person(t).action(api.queuePulse.watchOptions, { vaultOwnerId: OWNER })).connections;
    expect(listed.map(c => c.label)).toEqual([]);
    expect(await startWatch(t)).toEqual({ ok: false, reason: "no_connection" });

    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER, label: "Research AI" });
    const one = await startWatch(t);
    expect(one).toMatchObject({ ok: true, grantId: a, minutes: 15, label: "Research AI" });

    const b = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-b", issuer: ISSUER, label: "Story AI" });
    expect(await startWatch(t)).toEqual({ ok: false, reason: "choose_connection" });
    const chosen = await startWatch(t, { grantId: b as Id<"mcpGrants">, minutes: 30 });
    expect(chosen).toMatchObject({ ok: true, grantId: b, minutes: 30 });
    expect(await startWatch(t, { grantId: automatic as Id<"mcpGrants"> })).toEqual({ ok: false, reason: "connection_unavailable" });
  });

  test("only the chosen connection's own client can read the pulse, and the reply fits 93 bytes", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    const b = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-b", issuer: ISSUER });
    await create(t, "pulse-read");
    await prepare(t);
    const started = await startWatch(t, { grantId: a as Id<"mcpGrants"> });
    if (!started.ok) throw new Error(started.reason);

    const reply = await readMcp(t, a, "ai-a");
    expect(reply).toMatchObject({ ok: true, pulse: { v: 2, p: 1, n: 0 } });
    expect(Buffer.byteLength(queuePulseBody(reply))).toBeLessThanOrEqual(QUEUE2_PULSE_MAX_BYTES);
    expect(await readMcp(t, a, "ai-a", started.handle)).toMatchObject({ ok: true });
    expect(await readMcp(t, a, "ai-a", "not-this-watch")).toEqual({ ok: false, error: "stopped" });
    // Another eligible connection is not the bound one.
    expect(await readMcp(t, b, "ai-b")).toEqual({ ok: false, error: "stopped" });
    // A different client presenting the bound grant id fails closed.
    expect(await readMcp(t, a, "ai-b")).toEqual({ ok: false, error: "unauthorized" });
    expect(await readMcp(t, "not-an-id", "ai-a")).toEqual({ ok: false, error: "unauthorized" });
    // Another person's vault never reads this watch.
    expect(await t.query(internal.queuePulse.readForMcp, {
      vaultOwnerId: OTHER, grantId: a, clientId: "ai-a", issuer: ISSUER, nowMs: Date.now(),
    })).toEqual({ ok: false, error: "unauthorized" });

    // The website read sees the same compact pulse.
    expect(await person(t).action(api.queuePulse.readForWebsite, { vaultOwnerId: OWNER })).toMatchObject({ ok: true, pulse: { p: 1 } });
    await expect(person(t, OTHER).action(api.queuePulse.readForWebsite, { vaultOwnerId: OWNER })).resolves.toEqual({ ok: false, error: "unauthorized" });
  });

  test("changing a connection stops only that connection's watch; sign-out stops any watch", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    const b = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-b", issuer: ISSUER });
    await prepare(t);
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });

    // Revoking an unrelated connection leaves this watch alone.
    await person(t).mutation(api.mcpGrants.revokeGrant, { vaultOwnerId: OWNER, grantId: b as Id<"mcpGrants">, reason: "Unused" });
    expect((await pulseRow(t))?.watch?.status).toBe("active");
    expect(await readMcp(t, a, "ai-a")).toMatchObject({ ok: true });

    // Narrowing the bound connection stops its watch.
    await person(t).mutation(api.mcpGrants.reduceGrantScopes, {
      vaultOwnerId: OWNER, grantId: a as Id<"mcpGrants">, scopes: ["family_history:context:read", "family_history:queue:read"],
    });
    expect((await pulseRow(t))?.watch?.status).toBe("stopped");
    expect((await readMcp(t, a, "ai-a")).ok).toBe(false);

    // A fresh watch, then sign-out (no handle) stops it.
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });
    expect(await person(t).mutation(api.queuePulse.stopWatch, { vaultOwnerId: OWNER })).toEqual({ stopped: true });
    expect(await readMcp(t, a, "ai-a")).toEqual({ ok: false, error: "stopped" });
  });

  test("an expired watch reads as expired, and retries with the same operation key return the same lease", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    await prepare(t);
    const options = await person(t).action(api.queuePulse.watchOptions, { vaultOwnerId: OWNER });
    const args = { vaultOwnerId: OWNER, minutes: 15 as const, opKey: "op_retry_same_key", expectedGeneration: options.generation };
    const first = await person(t).mutation(api.queuePulse.startWatch, args);
    const again = await person(t).mutation(api.queuePulse.startWatch, args);
    expect(again).toEqual(first);
    if (!first.ok) throw new Error(first.reason);
    const row = (await pulseRow(t))!;
    await t.run(ctx => ctx.db.patch(row._id, { watch: { ...row.watch!, expiresAtMs: Date.now() - 1 } }));
    expect(await readMcp(t, a, "ai-a")).toEqual({ ok: false, error: "expired" });
  });
});

/* -------------------------------------------------- MCP wire: zero writes */

let privateKey: KeyLike;
let jwk: JsonWebKey;
beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: "synthetic-key", use: "sig", alg: "RS256" };
});
beforeEach(() => {
  vi.stubEnv("MCP_RESOURCE_URL", RESOURCE);
  vi.stubEnv("MCP_AUTH_SERVER_URL", ISSUER);
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== `${ISSUER}/.well-known/jwks.json`) throw new Error(`Unexpected external fetch: ${url}`);
    return Response.json({ keys: [jwk] });
  }));
});
afterAll(() => vi.unstubAllGlobals());

async function token(clientId: string) {
  return new SignJWT({ client_id: clientId })
    .setProtectedHeader({ alg: "RS256", kid: "synthetic-key", typ: "at+jwt" })
    .setIssuer(ISSUER).setSubject(OWNER).setAudience(RESOURCE)
    .setIssuedAt().setExpirationTime("5m").sign(privateKey);
}

async function callPulse(t: T, clientId: string, args?: unknown, id: number | null = 1) {
  return t.fetch("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "queue_pulse",
      authorization: `Bearer ${await token(clientId)}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0", ...(id === null ? {} : { id }), method: "tools/call",
      params: { name: "queue_pulse", ...(args === undefined ? {} : { arguments: args }) },
    }),
  });
}

async function writeSnapshot(t: T) {
  return t.run(async ctx => ({
    grants: await ctx.db.query("mcpGrants").collect(),
    activity: (await ctx.db.query("mcpGrantActivity").collect()).length,
    history: (await ctx.db.query("mcpGrantHistory").collect()).length,
    pulse: await ctx.db.query("queuePulseCounters").collect(),
    scheduled: (await ctx.db.system.query("_scheduled_functions").collect()).length,
  }));
}

describe("queue_pulse over MCP", () => {
  test("answers before any touch, activity row, mutation or scheduled call, with private no-store headers", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    await create(t, "pulse-wire");
    await prepare(t);
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });
    const before = await writeSnapshot(t);

    const response = await callPulse(t, "ai-a");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await response.json();
    expect(body.result.isError).toBe(false);
    expect(body.result.resultType).toBe("complete");
    const text = body.result.content[0].text as string;
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(QUEUE2_PULSE_MAX_BYTES);
    expect(JSON.parse(text)).toMatchObject({ v: 2, p: 1, n: 0 });

    // Not the bound connection: an error result, still compact, still zero writes.
    await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-b", issuer: ISSUER });
    const mid = await writeSnapshot(t);
    const refused = await (await callPulse(t, "ai-b")).json();
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0].text).toBe('{"v":2,"error":"stopped"}');
    const malformed = await (await callPulse(t, "ai-a", { handle: "x".repeat(101) })).json();
    expect(malformed.result).toMatchObject({ isError: true, content: [{ text: '{"v":2,"error":"stopped"}' }] });
    const unknown = await (await callPulse(t, "never-connected-ai")).json();
    expect(unknown.result).toMatchObject({ isError: true, content: [{ text: '{"v":2,"error":"unauthorized"}' }] });
    expect((await callPulse(t, "ai-a", undefined, null)).status).toBe(202);

    expect(await writeSnapshot(t)).toEqual(mid);
    expect(mid.grants.find(row => row._id === a)).toEqual(before.grants.find(row => row._id === a));
    expect(mid.pulse).toEqual(before.pulse);
  }, 30_000);
});

/* ------------------------------------------- Audit R1 regressions (PR #246) */

const GUEST = "guest_aaaaaaaa-1111-2222-3333-444444444444";

async function pulseRows(t: T, owner = OWNER) {
  return t.run(ctx => ctx.db.query("queuePulseCounters").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).collect());
}

/** A second counter for a vault that already has one, as a moved guest counter would be. */
async function insertDuplicate(t: T, extra: Record<string, unknown> = {}, owner = OWNER) {
  return t.run(ctx => ctx.db.insert("queuePulseCounters", {
    vaultOwnerId: owner, seq: 40, p: 9, n: 9, changedAtSec: Math.floor(Date.now() / 1000), ready: true, updatedAt: Date.now(),
    ...extra,
  }));
}

describe("duplicate pulse counters", () => {
  test("fail closed on every read, never fail a Queue write, and collapse on the next prepare", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    await create(t, "dup-1");
    await prepare(t);
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });
    const original = (await pulseRow(t))!;
    await insertDuplicate(t);

    expect(await readMcp(t, a, "ai-a")).toEqual({ ok: false, error: "not_ready" });
    expect(await person(t).action(api.queuePulse.readForWebsite, { vaultOwnerId: OWNER })).toEqual({ ok: false, error: "not_ready" });
    const options = await person(t).action(api.queuePulse.watchOptions, { vaultOwnerId: OWNER });
    expect(options).toMatchObject({ ready: false, active: null, generation: original.watch!.generation });
    expect(await person(t).mutation(api.queuePulse.startWatch, {
      vaultOwnerId: OWNER, minutes: 15, opKey: "op_duplicate_start", expectedGeneration: options.generation,
    })).toEqual({ ok: false, reason: "not_ready" });

    // The person's write lands; every duplicate advances and is marked not ready.
    const before = await pulseRows(t);
    await create(t, "dup-2");
    const after = await pulseRows(t);
    expect(after).toHaveLength(2);
    for (const row of after) {
      expect(row.ready).toBe(false);
      expect(row.seq).toBeGreaterThan(before.find(old => old._id === row._id)!.seq);
    }

    // Prepare keeps the oldest row, stops its lease without rewinding the
    // generation, moves the revision past every duplicate and recounts.
    await prepare(t);
    const rows = await pulseRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]._id).toBe(original._id);
    expect(rows[0].watch).toMatchObject({ status: "stopped", generation: original.watch!.generation });
    expect(rows[0].seq).toBeGreaterThan(41);
    await expectProjectionExact(t);
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });
  }, 30_000);

  test("stopping a watch, or changing its connection, reaches every duplicate row", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    await prepare(t);
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });
    const original = (await pulseRow(t))!;
    const copy = {
      watch: original.watch, watchGrantId: original.watchGrantId, watchClientId: original.watchClientId,
      watchIssuer: original.watchIssuer, watchGrantRevision: original.watchGrantRevision,
    };
    await insertDuplicate(t, copy);

    expect(await person(t).mutation(api.queuePulse.stopWatch, { vaultOwnerId: OWNER })).toEqual({ stopped: true });
    expect((await pulseRows(t)).map(row => row.watch?.status)).toEqual(["stopped", "stopped"]);

    for (const row of await pulseRows(t)) await t.run(ctx => ctx.db.patch(row._id, { watch: { ...row.watch!, status: "active" } }));
    await person(t).mutation(api.mcpGrants.revokeGrant, { vaultOwnerId: OWNER, grantId: a as Id<"mcpGrants">, reason: "Done" });
    expect((await pulseRows(t)).map(row => row.watch?.status)).toEqual(["stopped", "stopped"]);
  }, 30_000);

  test("guest migration never leaves two counters, ends a moved watch and recounts", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    await create(t, "migrate-1");
    await prepare(t);
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });
    const original = (await pulseRow(t))!;
    await insertDuplicate(t, { watch: { ...original.watch!, generation: 7 }, watchGrantId: a as Id<"mcpGrants">, watchClientId: "ai-a" }, GUEST);

    // The legacy guest path is a shadow-mode policy exception.
    vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
    const moved = await person(t).mutation(api.vaultMigration.migrateGuestVault, { fromVaultOwnerId: GUEST, toVaultOwnerId: OWNER });
    expect(moved.perTable.queuePulseCounters).toBe(1);
    vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");

    const rows = await pulseRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ready: false, watch: { status: "stopped", generation: 7 } });
    expect(await pulseRows(t, GUEST)).toHaveLength(0);
    // The moved lease ended with the migration: its AI is told to stop polling.
    expect(await readMcp(t, a, "ai-a")).toEqual({ ok: false, error: "stopped" });
    await prepare(t);
    await expectProjectionExact(t);
  }, 30_000);
});

describe("pulse reads stay zero-write and fail closed", () => {
  test("the website read records no audit row, even in shadow mode", async () => {
    const t = setup();
    vi.stubEnv("TRUST_BOUNDARY_MODE", "shadow");
    const shadowRows = () => t.run(async ctx => (await ctx.db.query("trustBoundaryShadowLog").collect()).length);
    const before = await shadowRows();
    expect(await person(t, OTHER).action(api.queuePulse.readForWebsite, { vaultOwnerId: OWNER })).toEqual({ ok: false, error: "unauthorized" });
    expect(await shadowRows()).toBe(before);
  });

  test("a stored total the kit cannot serialize reads as not ready, never as a thrown error", async () => {
    const t = setup();
    const a = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    await prepare(t);
    expect(await startWatch(t, { grantId: a as Id<"mcpGrants"> })).toMatchObject({ ok: true });
    const row = (await pulseRow(t))!;
    await t.run(ctx => ctx.db.patch(row._id, { p: -1 }));
    expect(await readMcp(t, a, "ai-a")).toEqual({ ok: false, error: "not_ready" });
    expect(await person(t).action(api.queuePulse.readForWebsite, { vaultOwnerId: OWNER })).toEqual({ ok: false, error: "not_ready" });
    const wire = await (await callPulse(t, "ai-a")).json();
    expect(wire.result).toMatchObject({ isError: true, content: [{ text: '{"v":2,"error":"not_ready"}' }] });
  }, 30_000);

  test("a batch naming queue_pulse is refused before any grant work, with zero writes", async () => {
    const t = setup();
    await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    const before = await writeSnapshot(t);
    const pulse = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "queue_pulse" } };
    const other = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "family_history_get_queue", arguments: {} } };
    for (const batch of [[pulse], [other, pulse]]) {
      const response = await t.fetch("/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json", accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28", authorization: `Bearer ${await token("a-brand-new-client")}`,
        },
        body: JSON.stringify(batch),
      });
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(await writeSnapshot(t)).toEqual(before);
  }, 30_000);

  test("a malformed call never masks the connection's own refusal", async () => {
    const t = setup();
    await seedGrant(t, { vaultOwnerId: OWNER, clientId: "narrow-ai", issuer: ISSUER, boundary: { kind: "whole_workspace", queueItemIds: ["synthetic"] } as never });
    const bad = { handle: "x".repeat(101), extra: true };
    expect((await (await callPulse(t, "never-connected-ai", bad)).json()).result.content[0].text).toBe('{"v":2,"error":"unauthorized"}');
    expect((await (await callPulse(t, "narrow-ai", bad)).json()).result.content[0].text).toBe('{"v":2,"error":"lane_unavailable"}');
    expect((await (await callPulse(t, "narrow-ai", "not-an-object")).json()).result.content[0].text).toBe('{"v":2,"error":"lane_unavailable"}');
  }, 30_000);

  test("a connection narrowed to named Queue items is not offered queue_pulse", async () => {
    const t = setup();
    await seedGrant(t, { vaultOwnerId: OWNER, clientId: "narrow-ai", issuer: ISSUER, boundary: { kind: "whole_workspace", queueItemIds: ["synthetic"] } as never });
    await seedGrant(t, { vaultOwnerId: OWNER, clientId: "ai-a", issuer: ISSUER });
    const narrow = await t.query(internal.mcpGrants.describeCallingConnection, { subject: OWNER, issuer: ISSUER, clientId: "narrow-ai" });
    expect(narrow.tools).not.toContain("queue_pulse");
    expect(narrow.heldBack.map(held => held.tool)).toContain("queue_pulse");
    const whole = await t.query(internal.mcpGrants.describeCallingConnection, { subject: OWNER, issuer: ISSUER, clientId: "ai-a" });
    expect(whole.tools).toContain("queue_pulse");
  });
});
