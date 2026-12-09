import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { limitsFor } from "./usageLimits";
import { DAY_MS } from "./lib/usageLimits/proPasses";
import { proPassEmailHash, proPassOperationHash } from "./lib/proPassAccess";

const modules = import.meta.glob("./**/*.ts");
const issuer = "https://identity.example.test";
const admin = "user_synthetic_pass_operator";
const friend = "user_synthetic_pass_friend";
const stranger = "user_synthetic_pass_stranger";
const friendEmail = "friend.synthetic@example.test";
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
  vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", admin);
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const setup = () => convexTest(schema, modules);
type T = ReturnType<typeof setup>;
const as = (t: T, subject: string, extra: Record<string, unknown> = {}) => t.withIdentity({ subject, issuer, ...extra });
const verified = (t: T, subject: string, email = friendEmail) => as(t, subject, { email, emailVerified: true });
const page = { numItems: 50, cursor: null };
let op = 0;
const opId = () => `test-op-${(op += 1).toString().padStart(4, "0")}`;

async function grant(t: T, args: { email?: string; userId?: string; note?: string; durationDays?: number }) {
  return as(t, admin).mutation(api.proPasses.grantFriendProPass, { ...args, operationId: opId() });
}
const planOf = async (t: T, owner: string) => (await t.run((ctx) => limitsFor(ctx, owner))).plan;

test("only the Convex control-plane admin on a website session can read or change passes", async () => {
  const t = setup();
  const refusals = [
    t.query(api.proPasses.listProPasses, { paginationOpts: page }),
    as(t, friend).query(api.proPasses.listProPasses, { paginationOpts: page }),
    as(t, friend).query(api.proPasses.countProPasses, {}),
    as(t, friend).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, operationId: opId() }),
    // An AI/OAuth identity is never a website session, even with the admin's subject.
    as(t, admin, { client_id: "invented-client", scope: "family_history:write" }).query(api.proPasses.listProPasses, { paginationOpts: page }),
    // A different issuer is not this site's sign-in.
    t.withIdentity({ subject: admin, issuer: "https://other.example.test" }).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, operationId: opId() }),
  ];
  for (const refusal of refusals) await expect(refusal).rejects.toMatchObject({ data: { code: "not_admin" } });
  expect(await t.run((ctx) => ctx.db.query("proPasses").collect())).toHaveLength(0);
});

test("a pass given by email before sign-up binds on the friend's verified sign-in and then reaches MCP and background work", async () => {
  const t = setup();
  const given = await grant(t, { email: "  Friend.Synthetic@Example.TEST ", note: "Beta tester" });
  expect(given).toMatchObject({ action: "create", pass: { email: friendEmail, userId: null, status: "active", durationDays: 365 } });
  expect(given.pass.expiresAt).toBe(T0 + 365 * DAY_MS);

  // Before sign-in, no session: the account is free (this is the AI/background path).
  expect(await planOf(t, friend)).toBe("free");
  // On the friend's own verified website session the email pass already counts.
  expect((await verified(t, friend).run((ctx) => limitsFor(ctx, friend))).plan).toBe("pro");

  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: true });
  // Bound now: Pro with no session at all, exactly what the AI connector and jobs see.
  expect(await planOf(t, friend)).toBe("pro");
  const [row] = await t.run((ctx) => ctx.db.query("proPasses").collect());
  expect(row).toMatchObject({ userId: friend, email: friendEmail });
  // Claiming again is a no-op.
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
});

test("an unverified or missing email never claims or unlocks a pass", async () => {
  const t = setup();
  await grant(t, { email: friendEmail });
  for (const extra of [{ email: friendEmail, emailVerified: false }, { email: friendEmail }, { emailVerified: true }]) {
    expect(await as(t, friend, extra).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
    expect((await as(t, friend, extra).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  }
  // A session for one account never unlocks another account's limits.
  expect((await verified(t, stranger).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  expect((await t.run((ctx) => ctx.db.query("proPasses").first()))?.userId).toBeNull();
});

test("an email that moves to another account cannot take over a pass already bound to the first", async () => {
  const t = setup();
  await grant(t, { email: friendEmail });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  // The same verified email now signs in on a different account.
  expect(await verified(t, stranger).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect((await verified(t, stranger).run((ctx) => limitsFor(ctx, stranger))).plan).toBe("free");
  expect(await planOf(t, friend)).toBe("pro");
  // And an admin grant by that email is refused instead of renewing the other account's pass.
  await expect(grant(t, { email: friendEmail, userId: stranger })).rejects.toMatchObject({ data: { code: "identity_conflict" } });
  // Admin is decided by account id only: the stranger's verified email gives no admin power.
  await expect(verified(t, stranger, "operator@example.test").query(api.proPasses.countProPasses, {})).rejects.toMatchObject({ data: { code: "not_admin" } });
});

test("same-millisecond grant and revoke resolve in order, and stale confirms are refused", async () => {
  const t = setup();
  const given = await grant(t, { userId: friend });
  expect(await planOf(t, friend)).toBe("pro");
  // Revoke in the very same millisecond as the grant: revoked wins from that instant.
  const revoked = await as(t, admin).mutation(api.proPasses.revokeFriendProPass, {
    passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision,
  });
  expect(revoked).toMatchObject({ action: "revoke", pass: { status: "revoked", revokedAt: T0 } });
  expect(await planOf(t, friend)).toBe("free");
  // A confirm opened on the pre-revoke revision can never act on it.
  await expect(as(t, admin).mutation(api.proPasses.extendFriendProPass, {
    passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision,
  })).rejects.toMatchObject({ data: { code: "stale" } });
  // Giving it again, still the same millisecond, is the one deliberate way back.
  const again = await as(t, admin).mutation(api.proPasses.regrantFriendProPass, {
    passId: given.pass.id, operationId: opId(), expectedRevision: revoked.pass.revision,
  });
  expect(again).toMatchObject({ action: "regrant", pass: { status: "active", revokedAt: null } });
  expect(await planOf(t, friend)).toBe("pro");
  // A repeated operation applies once.
  const retryId = opId();
  const extended = await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: retryId, expectedRevision: again.pass.revision });
  const retried = await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: retryId, expectedRevision: again.pass.revision });
  expect(retried).toMatchObject({ action: "unchanged", pass: { expiresAt: extended.pass.expiresAt } });
});

test("a pass ends exactly at its end time and the account keeps working on the free plan", async () => {
  const t = setup();
  const given = await grant(t, { userId: friend, durationDays: 30 });
  vi.setSystemTime(given.pass.expiresAt - 1);
  expect(await planOf(t, friend)).toBe("pro");
  vi.setSystemTime(given.pass.expiresAt);
  expect(await planOf(t, friend)).toBe("free");
});

test("audit rows never hold the recipient's email or note", async () => {
  const t = setup();
  const given = await grant(t, { email: friendEmail, note: "Cousin Jane, beta" });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision });
  const audit = await t.run((ctx) => ctx.db.query("usageLimitAudit").collect());
  expect(audit.map((row) => [row.field, row.after])).toEqual([["proPass", "create"], ["proPass", "revoke"]]);
  const text = JSON.stringify(audit).toLowerCase();
  expect(text).not.toContain("friend.synthetic");
  expect(text).not.toContain("jane");
  expect(audit.every((row) => row.target === given.pass.id && row.actor === admin)).toBe(true);
});

const WEBHOOK_SECRET_BYTES = new TextEncoder().encode("synthetic-webhook-signing-key-32b");
const WEBHOOK_SECRET = `whsec_${btoa(String.fromCharCode(...WEBHOOK_SECRET_BYTES))}`;
async function signedDelete(
  t: T, userId: string,
  opts: { id?: string; at?: number; secretBytes?: Uint8Array; type?: string; data?: Record<string, unknown>; timestamp?: number } = {},
) {
  const body = JSON.stringify({
    type: opts.type ?? "user.deleted", object: "event", data: { id: userId, deleted: true, object: "user", ...opts.data },
    ...(opts.timestamp !== undefined ? { timestamp: opts.timestamp } : {}),
  });
  const id = opts.id ?? "msg_synthetic_1";
  const timestamp = String(Math.floor((opts.at ?? Date.now()) / 1000));
  const key = await crypto.subtle.importKey("raw", opts.secretBytes ?? WEBHOOK_SECRET_BYTES, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)));
  const response = await t.fetch("/webhooks/clerk", {
    method: "POST",
    headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${btoa(String.fromCharCode(...signature))}` },
    body,
  });
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  return response;
}
const passRows = (t: T) => t.run((ctx) => ctx.db.query("proPasses").collect());

test("a signed Clerk user.deleted removes the email and note from that person's passes, bound and unclaimed", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const bound = await grant(t, { email: friendEmail, note: "First pass" });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  // An unclaimed pass for a second verified email of theirs, already revoked so it can never be claimed.
  const second = "second.synthetic@example.test";
  const unclaimed = await grant(t, { email: second, note: "Unclaimed" });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: unclaimed.pass.id, operationId: opId(), expectedRevision: unclaimed.pass.revision });
  await verified(t, friend, second).mutation(api.proPasses.claimEmailProPass, {});
  const other = await grant(t, { email: "someone.else@example.test", note: "Not theirs" });

  expect((await signedDelete(t, friend)).status).toBe(200);
  const rows = await passRows(t);
  const mine = rows.filter((row) => String(row._id) !== other.pass.id);
  expect(mine).toHaveLength(2);
  expect(mine.every((row) => row.email === null && row.userId === null && row.note === null && row.revokedReason === "Account deleted")).toBe(true);
  // Erased passes are fresh copies: the original rows are gone.
  expect(mine.map((row) => String(row._id))).not.toContain(bound.pass.id);
  expect(mine.filter((row) => row.revokedAt === T0)).toHaveLength(2);
  expect(rows.find((row) => String(row._id) === other.pass.id)).toMatchObject({ email: "someone.else@example.test", revokedAt: null });
  expect(await planOf(t, friend)).toBe("free");
  expect(await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).toEqual([]);
  const audit = await t.run((ctx) => ctx.db.query("usageLimitAudit").collect());
  expect(JSON.stringify(audit)).not.toContain("@");
  // Svix retries the same event: nothing changes and no second audit row is written.
  expect((await signedDelete(t, friend)).status).toBe(200);
  expect(await t.run((ctx) => ctx.db.query("usageLimitAudit").collect())).toHaveLength(audit.length);
});

test("an email that moved to a newer account keeps its unclaimed pass when the old account is deleted", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const given = await grant(t, { email: friendEmail, note: "For whoever holds this email" });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  vi.setSystemTime(T0 + DAY_MS);
  // The email now belongs to the stranger, who proved it later.
  await verified(t, stranger).mutation(api.proPasses.claimEmailProPass, {});
  await signedDelete(t, friend);
  expect((await passRows(t))[0]).toMatchObject({ email: friendEmail, note: "For whoever holds this email" });
  const owners = await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect());
  expect(owners.map((row) => row.userId)).toEqual([stranger]);
});

test("redaction works through any number of passes in bounded scheduled steps", async () => {
  vi.useFakeTimers({ now: T0 });
  const t = setup();
  await t.run(async (ctx) => {
    for (let index = 0; index < 120; index += 1) {
      await ctx.db.insert("proPasses", {
        email: `bulk${index}.synthetic@example.test`, userId: friend, grantedAt: T0 - index, expiresAt: T0 + DAY_MS, durationDays: 1,
        note: "bulk", grantedBy: admin, revokedAt: null, revokedReason: null, lastExtendedAt: null, appliedOperationIds: [],
      });
    }
  });
  const first = await t.mutation(internal.proPasses.redactProPassesForDeletedAccount, { userId: friend });
  expect(first).toEqual({ redacted: 25, done: false });
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  const rows = await passRows(t);
  expect(rows.every((row) => row.email === null && row.note === null && row.revokedAt === T0)).toBe(true);
});

test("the Clerk webhook fails closed without a secret and refuses unsigned, forged or stale events", async () => {
  vi.useFakeTimers({ now: T0 });
  const t = setup();
  await grant(t, { userId: friend, note: "Keep me" });
  expect((await signedDelete(t, friend)).status).toBe(503);
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  expect((await signedDelete(t, friend, { secretBytes: new TextEncoder().encode("a-different-key-entirely-000000") })).status).toBe(401);
  expect((await signedDelete(t, friend, { at: T0 - 10 * 60 * 1000 })).status).toBe(401);
  const unsigned = await t.fetch("/webhooks/clerk", { method: "POST", body: JSON.stringify({ type: "user.deleted", data: { id: friend } }) });
  expect(unsigned.status).toBe(401);
  expect((await signedDelete(t, friend, { type: "user.updated" })).status).toBe(200);
  expect((await passRows(t))[0]).toMatchObject({ note: "Keep me", revokedAt: null });
});

test("paging reaches every pass once with stable cursors, and search and counts run on the server", async () => {
  const t = setup();
  const ids: string[] = [];
  for (let index = 0; index < 7; index += 1) {
    vi.setSystemTime(T0 + index);
    ids.push((await grant(t, { email: `tester${index}.synthetic@example.test`, note: index % 2 ? "Odd Tester" : null })).pass.id);
  }
  const reader = as(t, admin);
  const seen: string[] = [];
  const ranges: { cursor: string | null; end: string; rows: string[] }[] = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 10; guard += 1) {
    const result = await reader.query(api.proPasses.listProPasses, { paginationOpts: { numItems: 3, cursor } });
    ranges.push({ cursor, end: result.continueCursor, rows: result.page.map((row) => row.id) });
    seen.push(...result.page.map((row) => row.id));
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
  expect(seen).toEqual([...ids].reverse());
  // Re-reading from the newest grant, chaining continueCursor, gives the same pages and cursors.
  let again: string | null = null;
  for (const range of ranges) {
    expect(again).toBe(range.cursor);
    const result = await reader.query(api.proPasses.listProPasses, { paginationOpts: { numItems: 3, cursor: again } });
    expect(result.page.map((row) => row.id)).toEqual(range.rows);
    again = result.continueCursor;
  }
  const odd = await reader.query(api.proPasses.listProPasses, { paginationOpts: page, search: "odd tester" });
  expect(odd.page).toHaveLength(3);
  // With a search, every chip counts only matching passes, so chips never contradict the results.
  expect(await reader.query(api.proPasses.countProPasses, { search: "ODD" })).toMatchObject({ total: 3, exact: true, truncated: false, counts: { all: 3, live: 3 } });
  expect(await reader.query(api.proPasses.countProPasses, { search: "no such pass" })).toMatchObject({
    total: 0, counts: { all: 0, live: 0, active: 0, expiring_soon: 0, expired: 0, revoked: 0 },
  });
  expect(await reader.query(api.proPasses.countProPasses, {})).toMatchObject({ total: 7, counts: { all: 7, live: 7 } });
});

test("a live pass is found however many revoked, ended or other passes exist", async () => {
  const t = setup();
  await t.run(async (ctx) => {
    const base = { email: null, durationDays: 1, note: null, grantedBy: admin, revokedReason: null, lastExtendedAt: null, appliedOperationIds: [] };
    // 60 revoked passes on the same account that would end later than the live one.
    for (let index = 0; index < 60; index += 1) {
      await ctx.db.insert("proPasses", { ...base, userId: friend, grantedAt: T0, expiresAt: T0 + 400 * DAY_MS + index, revokedAt: T0 });
    }
    // 2,001 passes for other accounts that end sooner than the friend's pass.
    for (let index = 0; index < 2001; index += 1) {
      await ctx.db.insert("proPasses", { ...base, userId: `user_synthetic_other_${index}`, grantedAt: T0, expiresAt: T0 + DAY_MS + index, revokedAt: index % 2 ? T0 : null });
    }
    await ctx.db.insert("proPasses", { ...base, userId: friend, grantedAt: T0, expiresAt: T0 + 300 * DAY_MS, revokedAt: null });
    await ctx.db.insert("usageCounters", {
      ownerId: friend, storedBytes: 0, reservedBytes: 0, inFlight: 0, hourKey: "h", hourUploads: 0, dayKey: "d", dayUploads: 0,
      dayUploadBytes: 0, dayDownloadBytes: 0, ready: true, revision: 0, updatedAt: T0,
    });
    await ctx.db.insert("usageLimitSettings", { key: "site", enforcement: "on", backfillCompletedAt: 1, planStoredBytes: { free: 20, pro: 30 }, updatedAt: 0, updatedBy: admin });
  });
  expect(await planOf(t, friend)).toBe("pro");
  const view = await as(t, admin).action(api.usageLimits.adminOverview, {}) as { people: { label: string; limits: { storedBytesPerUser: number } }[] };
  expect(view.people.find((row) => row.label.endsWith(friend.slice(-8)))?.limits.storedBytesPerUser).toBe(30);
});

test("the admin overview labels pass audit rows without an email", async () => {
  const t = setup();
  await grant(t, { userId: friend });
  const view = await as(t, admin).action(api.usageLimits.adminOverview, {}) as { audit: { target: string; field: string }[] };
  expect(view.audit.find((row) => row.field === "proPass")?.target).toBe("Pro pass");
});

test("the list refuses an endCursor range or any paging option past numItems and cursor", async () => {
  const t = setup();
  for (let index = 0; index < 3; index += 1) await grant(t, { userId: `user_synthetic_range_${index}` });
  const reader = as(t, admin);
  const first = await reader.query(api.proPasses.listProPasses, { paginationOpts: { numItems: 1, cursor: null } });
  for (const extra of [{ endCursor: first.continueCursor }, { maximumRowsRead: 100000 }, { maximumBytesRead: 100000000 }]) {
    await expect(reader.query(api.proPasses.listProPasses, {
      paginationOpts: { numItems: 1, cursor: null, ...extra } as never,
    })).rejects.toThrow();
  }
  // A non-admin is still refused as not_admin first.
  await expect(as(t, friend).query(api.proPasses.listProPasses, { paginationOpts: { numItems: 1, cursor: null } }))
    .rejects.toMatchObject({ data: { code: "not_admin" } });
});

test("deletion finds an email-only pass given after the person's last visit, and owner rows hold no email", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  // The friend signs in with a verified email while no pass names it yet.
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  const owners = await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect());
  expect(owners).toHaveLength(1);
  expect(owners[0].userId).toBe(friend);
  expect(JSON.stringify(owners).toLowerCase()).not.toContain("friend.synthetic");
  expect(JSON.stringify(owners)).not.toContain("@");
  // Later, a pass is given by email and the account is deleted before it is claimed.
  vi.setSystemTime(T0 + DAY_MS);
  const later = await grant(t, { email: friendEmail, note: "Given after their last visit" });
  await signedDelete(t, friend);
  const laterRows = await passRows(t);
  expect(laterRows.map((row) => String(row._id))).not.toContain(later.pass.id);
  expect(laterRows[0]).toMatchObject({
    email: null, note: null, revokedAt: T0 + DAY_MS, revokedReason: "Account deleted",
  });
  expect(await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).toEqual([]);
});

test("deletion replaces an earlier free-text revocation reason and keeps when it was revoked", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const given = await grant(t, { userId: friend });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, {
    passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision, reason: "Jane Doe asked by phone, call 555-0100",
  });
  vi.setSystemTime(T0 + DAY_MS);
  await signedDelete(t, friend);
  const [row] = await passRows(t);
  expect(row).toMatchObject({ email: null, note: null, revokedAt: T0, revokedReason: "Account deleted" });
  expect(JSON.stringify(row)).not.toContain("Jane");
});

test("after account deletion no grant or Give Pro again can make that account Pro", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const bound = await grant(t, { userId: friend });
  // A second address of theirs, proved on their own session before any pass names it.
  const third = "third.synthetic@example.test";
  await verified(t, friend, third).mutation(api.proPasses.claimEmailProPass, {});
  const emailOnly = await grant(t, { email: friendEmail });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  // Never claimed: given after their last visit with that address.
  const unbound = await grant(t, { email: third });
  await signedDelete(t, friend);
  expect(await planOf(t, friend)).toBe("free");
  const erased = (await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page })).page;
  expect(erased).toHaveLength(3);
  for (const given of [bound, emailOnly, unbound]) expect(erased.map((row) => row.id)).not.toContain(given.pass.id);
  for (const row of erased) {
    expect(row).toMatchObject({ email: null, userId: null, note: null, status: "revoked" });
    await expect(as(t, admin).mutation(api.proPasses.regrantFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision }))
      .rejects.toMatchObject({ data: { code: "account_deleted" } });
    await expect(as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: row.id, operationId: opId(), expectedRevision: row.revision }))
      .rejects.toMatchObject({ data: { code: "revoked" } });
  }
  await expect(grant(t, { userId: friend })).rejects.toMatchObject({ data: { code: "account_deleted" } });
  await expect(grant(t, { userId: friend, email: friendEmail })).rejects.toMatchObject({ data: { code: "account_deleted" } });
  expect(await planOf(t, friend)).toBe("free");
  // A non-admin learns nothing: still not_admin before any account check.
  await expect(as(t, stranger).mutation(api.proPasses.grantFriendProPass, { userId: friend, operationId: opId() }))
    .rejects.toMatchObject({ data: { code: "not_admin" } });
  // The email itself can still be given a fresh pass for whoever holds it next.
  expect(await grant(t, { email: friendEmail })).toMatchObject({ action: "create", pass: { userId: null } });
});

test("claiming next to an account-id grant leaves one live pass, so one revoke ends Pro", async () => {
  const t = setup();
  const byAccount = await grant(t, { userId: friend });
  const byEmail = await grant(t, { email: friendEmail, durationDays: 30 });
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: true });
  const rows = await passRows(t);
  const live = rows.filter((row) => row.userId === friend && row.revokedAt === null);
  expect(live.map((row) => String(row._id))).toEqual([byAccount.pass.id]);
  expect(rows.find((row) => String(row._id) === byEmail.pass.id)).toMatchObject({
    userId: friend, revokedAt: T0, revokedReason: "Replaced by this person's other pass",
  });
  const current = await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page });
  const revision = current.page.find((row) => row.id === byAccount.pass.id)!.revision;
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: byAccount.pass.id, operationId: opId(), expectedRevision: revision });
  expect(await planOf(t, friend)).toBe("free");
  expect((await verified(t, friend).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  const audit = await t.run((ctx) => ctx.db.query("usageLimitAudit").collect());
  expect(audit.map((row) => row.after)).toContain("replace");
  expect(JSON.stringify(audit)).not.toContain("@");
});

const verifiedAddress = (email: string, status = "verified") => ({ email_address: email, verification: { status } });

test("a deleted account's still-valid sign-in can never claim, count or re-record an email-only pass", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await signedDelete(t, friend);
  // A fresh pass for that address, given after the deletion (for whoever holds it next).
  const fresh = await grant(t, { email: friendEmail });
  // The deleted account's token is still valid for a while.
  expect((await verified(t, friend).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect(await planOf(t, friend)).toBe("free");
  expect((await passRows(t)).find((row) => String(row._id) === fresh.pass.id)).toMatchObject({ userId: null, email: friendEmail });
  expect(await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).toEqual([]);
  // A Clerk update for the deleted account records nothing either.
  await signedDelete(t, friend, { type: "user.updated", data: { email_addresses: [verifiedAddress(friendEmail)] } });
  expect(await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).toEqual([]);
  // The deletion marker holds no raw account id.
  expect(JSON.stringify(await t.run((ctx) => ctx.db.query("proPassDeletedAccounts").collect()))).not.toContain(friend);
});

test("replaying an erased email-only grant's operation id never recreates its email or note", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const operationId = "test-op-erased-grant";
  const given = await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Private note", operationId });
  await signedDelete(t, friend);
  await expect(as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Private note", operationId }))
    .rejects.toMatchObject({ data: { code: "operation_retired" } });
  const rows = await passRows(t);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ email: null, note: null, userId: null, appliedOperationIds: [] });
  expect(String(rows[0]._id)).not.toBe(given.pass.id);
  const retired = await t.run((ctx) => ctx.db.query("proPassRetiredOperations").collect());
  expect(retired.map((row) => row.operationHash)).toEqual([await proPassOperationHash(operationId)]);
  expect(JSON.stringify(retired)).not.toContain(operationId);
});

test("deletion reads every email proof and the addresses in the Clerk event, before removing any proof", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  // 120 proofs on the account (more than two erasure pages); the pass is for the 110th address.
  await t.run(async (ctx) => {
    for (let index = 0; index < 120; index += 1) {
      await ctx.db.insert("proPassEmailOwners", { emailHash: await proPassEmailHash(`proof${index}.synthetic@example.test`), userId: friend, verifiedAt: T0 });
    }
  });
  const deep = await grant(t, { email: "proof110.synthetic@example.test", note: "Deep proof" });
  // Seen only by Clerk: recorded from a signed user.updated (verified addresses only).
  await signedDelete(t, friend, {
    type: "user.updated",
    data: { email_addresses: [verifiedAddress("clerk.only@example.test"), verifiedAddress("unverified@example.test", "unverified")] },
  });
  const clerkOnly = await grant(t, { email: "clerk.only@example.test", note: "From Clerk" });
  const unverified = await grant(t, { email: "unverified@example.test", note: "Not proven" });
  // Never seen anywhere before: listed in the deletion event itself.
  const inEvent = await grant(t, { email: "in.event@example.test", note: "From the deletion event" });
  await signedDelete(t, friend, { data: { email_addresses: [verifiedAddress("in.event@example.test")] } });
  const after = await passRows(t);
  const ids = after.map((row) => String(row._id));
  for (const erased of [deep, clerkOnly, inEvent]) expect(ids).not.toContain(erased.pass.id);
  expect(after.filter((row) => row.email === null && row.note === null && row.revokedReason === "Account deleted")).toHaveLength(3);
  expect(after.find((row) => String(row._id) === unverified.pass.id)).toMatchObject({ email: "unverified@example.test", note: "Not proven", revokedAt: null });
  expect(await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).toEqual([]);
});

test("erased passes and claim audit rows keep no recipient Clerk id or raw operation ids", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await grant(t, { userId: friend, note: "By account" });
  await grant(t, { email: friendEmail, durationDays: 30 });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const claimAudit = (await t.run((ctx) => ctx.db.query("usageLimitAudit").collect())).filter((row) => row.after === "claim" || row.after === "replace");
  expect(claimAudit.length).toBe(2);
  expect(claimAudit.every((row) => row.actor === "system:email-claim")).toBe(true);
  await signedDelete(t, friend);
  const rows = await passRows(t);
  expect(rows.every((row) => row.userId === null && row.email === null && (row.appliedOperationIds ?? []).length === 0)).toBe(true);
  const list = await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page });
  const audit = await t.run((ctx) => ctx.db.query("usageLimitAudit").collect());
  expect(JSON.stringify({ list, audit, rows })).not.toContain(friend);
});

test("Give Pro again is refused while the same person has another live pass", async () => {
  const t = setup();
  const byAccount = await grant(t, { userId: friend });
  const byEmail = await grant(t, { email: friendEmail, durationDays: 30 });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const revisionOf = async (id: string) =>
    (await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page })).page.find((row) => row.id === id)!.revision;
  // The replaced pass cannot come back while the account pass is live.
  await expect(as(t, admin).mutation(api.proPasses.regrantFriendProPass, {
    passId: byEmail.pass.id, operationId: opId(), expectedRevision: await revisionOf(byEmail.pass.id),
  })).rejects.toMatchObject({ data: { code: "already_live" } });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, {
    passId: byAccount.pass.id, operationId: opId(), expectedRevision: await revisionOf(byAccount.pass.id),
  });
  expect(await planOf(t, friend)).toBe("free");
  // With nothing else live, giving it again works, and there is still exactly one live pass.
  await as(t, admin).mutation(api.proPasses.regrantFriendProPass, {
    passId: byEmail.pass.id, operationId: opId(), expectedRevision: await revisionOf(byEmail.pass.id),
  });
  const live = (await passRows(t)).filter((row) => row.revokedAt === null);
  expect(live.map((row) => String(row._id))).toEqual([byEmail.pass.id]);
  expect(await planOf(t, friend)).toBe("pro");
});

const auditRows = (t: T) => t.run((ctx) => ctx.db.query("usageLimitAudit").collect());

test("erasure replaces the pass and its audit receipts with fresh rows that never point at the original", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const given = await grant(t, { userId: friend, note: "Original" });
  await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision });
  const originalCreated = (await passRows(t))[0]._creationTime;
  vi.setSystemTime(T0 + DAY_MS);
  await signedDelete(t, friend);
  const [copy] = await passRows(t);
  expect(String(copy._id)).not.toBe(given.pass.id);
  expect(copy._creationTime).toBeGreaterThan(originalCreated);
  expect(await t.run((ctx) => ctx.db.get(ctx.db.normalizeId("proPasses", given.pass.id)!))).toBeNull();
  const audit = await auditRows(t);
  expect(audit.some((row) => row.target === given.pass.id)).toBe(false);
  // The history keeps its shape against the copy: create, extend, then the erasure.
  expect(audit.filter((row) => row.target === String(copy._id)).map((row) => row.after).sort()).toEqual(["create", "extend", "redact"]);
  expect(audit.every((row) => row._creationTime >= T0 + DAY_MS)).toBe(true);
});

test("deleting an admin's account scrubs its Clerk id from the passes it gave and its audit rows", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await grant(t, { userId: friend });
  await grant(t, { email: "someone.synthetic@example.test" });
  await signedDelete(t, admin);
  const rows = await passRows(t);
  expect(rows.map((row) => row.grantedBy)).toEqual(["deleted-account", "deleted-account"]);
  // The recipients' passes are untouched otherwise.
  expect(rows.find((row) => row.userId === friend)).toMatchObject({ revokedAt: null });
  expect(JSON.stringify(await auditRows(t))).not.toContain(admin);
});

test("Clerk proofs follow Clerk's event time, so a late older event never takes an address back", async () => {
  vi.useFakeTimers({ now: T0 + 3 * DAY_MS });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const address = { email_addresses: [verifiedAddress(friendEmail)] };
  // The newer holder's event arrives first; the old holder's older event arrives late.
  await signedDelete(t, stranger, { type: "user.updated", data: address, timestamp: T0 + 2 * DAY_MS, id: "msg_new" });
  await signedDelete(t, friend, { type: "user.updated", data: address, timestamp: T0 + DAY_MS, id: "msg_old" });
  const pass = await grant(t, { email: friendEmail, note: "For the current holder" });
  await signedDelete(t, friend);
  expect((await passRows(t)).find((row) => String(row._id) === pass.pass.id)).toMatchObject({ email: friendEmail, revokedAt: null });
});

test("erasure re-checks the holder right before each unclaimed pass", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const pass = await grant(t, { email: friendEmail, note: "Moved on" });
  const hash = await proPassEmailHash(friendEmail);
  // Collected while the friend still held it; then another account proves the address (still unclaimed).
  vi.setSystemTime(T0 + DAY_MS);
  await signedDelete(t, stranger, { type: "user.updated", data: { email_addresses: [verifiedAddress(friendEmail)] }, timestamp: T0 + DAY_MS });
  const window = { emailHash: hash, asOf: T0, until: T0 + 2 * DAY_MS };
  await t.mutation(internal.proPasses.redactProPassesForDeletedAccount, { userId: friend, phase: "unbound", cursor: null, windows: [window] });
  expect((await passRows(t)).find((row) => String(row._id) === pass.pass.id)).toMatchObject({ email: friendEmail, userId: null, revokedAt: null });
  // Control: with the friend still the holder, the same step erases it.
  const t2 = setup();
  await verified(t2, friend).mutation(api.proPasses.claimEmailProPass, {});
  await grant(t2, { email: friendEmail });
  await t2.mutation(internal.proPasses.redactProPassesForDeletedAccount, { userId: friend, phase: "unbound", cursor: null, windows: [window] });
  expect((await passRows(t2))[0]).toMatchObject({ email: null, revokedReason: "Account deleted" });
});

test("a grant's operation id is recognised and retired however old it is", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const operationId = "test-op-old-grant";
  const given = await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Old grant", operationId });
  let revision = given.pass.revision;
  // 25 later changes push the grant out of the pass's 20 recent operations.
  for (let index = 0; index < 25; index += 1) {
    revision = (await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: revision, extraDays: 1 })).pass.revision;
  }
  expect((await passRows(t))[0].appliedOperationIds).not.toContain(operationId);
  // Replayed while the pass exists: nothing new.
  expect(await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Old grant", operationId }))
    .toMatchObject({ action: "unchanged", pass: { id: given.pass.id } });
  expect(await passRows(t)).toHaveLength(1);
  // Replayed after erasure: refused, never recreated.
  await signedDelete(t, friend);
  await expect(as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Old grant", operationId }))
    .rejects.toMatchObject({ data: { code: "operation_retired" } });
  const rows = await passRows(t);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ email: null, note: null });
  expect(await t.run((ctx) => ctx.db.query("proPassGrantOperations").collect())).toEqual([]);
});

test("+1 year cannot bring an ended pass back while the same person has another live pass", async () => {
  const t = setup();
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const ended = await grant(t, { userId: friend, durationDays: 30 });
  vi.setSystemTime(ended.pass.expiresAt + 1);
  await grant(t, { email: friendEmail });
  await expect(as(t, admin).mutation(api.proPasses.extendFriendProPass, {
    passId: ended.pass.id, operationId: opId(), expectedRevision: ended.pass.revision,
  })).rejects.toMatchObject({ data: { code: "already_live" } });
});

test("revoking an account pass also revokes that person's unclaimed email pass in the same step", async () => {
  const t = setup();
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const byAccount = await grant(t, { userId: friend });
  const byEmail = await grant(t, { email: friendEmail });
  const other = await grant(t, { email: "someone.synthetic@example.test" });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: byAccount.pass.id, operationId: opId(), expectedRevision: byAccount.pass.revision });
  const rows = await passRows(t);
  expect(rows.find((row) => String(row._id) === byEmail.pass.id)).toMatchObject({ revokedAt: T0, revokedReason: "Revoked with this person's other pass", userId: null });
  expect(rows.find((row) => String(row._id) === other.pass.id)).toMatchObject({ revokedAt: null });
  expect((await verified(t, friend).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  expect(await planOf(t, friend)).toBe("free");
});

test("counts report the next moment any live pass changes status, whatever filter is shown", async () => {
  const t = setup();
  const soon = await grant(t, { userId: friend, durationDays: 40 });
  await grant(t, { userId: stranger, durationDays: 365 });
  const counts = await as(t, admin).query(api.proPasses.countProPasses, { status: "expired" });
  expect(counts.nextStatusChangeAt).toBe(soon.pass.expiresAt - 30 * DAY_MS);
  vi.setSystemTime(soon.pass.expiresAt - 30 * DAY_MS);
  expect((await as(t, admin).query(api.proPasses.countProPasses, { status: "expired" })).nextStatusChangeAt).toBe(soon.pass.expiresAt);
});

const HOUR = 3_600_000;
const clerkUpdate = (t: T, userId: string, emails: string[], timestamp: number, id: string) =>
  signedDelete(t, userId, { type: "user.updated", data: { email_addresses: emails.map((email) => verifiedAddress(email)) }, timestamp, id });

test("revoking a bound pass never touches the passes of whoever holds its email now", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  const friendsPass = await grant(t, { email: friendEmail });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  // The address moves to the stranger, who has their own passes.
  vi.setSystemTime(T0 + DAY_MS);
  await clerkUpdate(t, stranger, [friendEmail], T0 + DAY_MS, "msg_moved");
  const strangersAccountPass = await grant(t, { userId: stranger });
  const revision = (await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page })).page.find((row) => row.id === friendsPass.pass.id)!.revision;
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: friendsPass.pass.id, operationId: opId(), expectedRevision: revision });
  const rows = await passRows(t);
  expect(rows.find((row) => String(row._id) === strangersAccountPass.pass.id)).toMatchObject({ revokedAt: null });
  expect(await planOf(t, stranger)).toBe("pro");
  expect(await planOf(t, friend)).toBe("free");
});

test("a deleted admin's still-valid sign-in can no longer read or change passes", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const given = await grant(t, { userId: friend });
  await signedDelete(t, admin);
  for (const call of [
    as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page }),
    as(t, admin).query(api.proPasses.countProPasses, {}),
    as(t, admin).mutation(api.proPasses.grantFriendProPass, { userId: stranger, operationId: opId() }),
    as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision }),
  ]) await expect(call).rejects.toMatchObject({ data: { code: "not_admin" } });
  expect(JSON.stringify(await passRows(t))).not.toContain(admin);
  expect(JSON.stringify(await auditRows(t))).not.toContain(admin);
});

test("a verified address that arrives after the deletion is reconciled against the deletion time", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  const theirs = await grant(t, { email: "late.proof@example.test", note: "Given before deletion" });
  const movedOn = await grant(t, { email: "moved.on@example.test", note: "Someone else holds this now" });
  vi.setSystemTime(T0 + HOUR / 2);
  await clerkUpdate(t, stranger, ["moved.on@example.test"], T0 + HOUR / 2, "msg_stranger");
  // Clerk delivers the deletion first, with no addresses in it.
  vi.setSystemTime(T0 + HOUR);
  await signedDelete(t, friend, { timestamp: T0 + HOUR, id: "msg_deleted" });
  expect((await passRows(t)).find((row) => String(row._id) === theirs.pass.id)).toMatchObject({ email: "late.proof@example.test" });
  vi.setSystemTime(T0 + 2 * HOUR);
  const afterDeletion = await grant(t, { email: "later.grant@example.test", note: "Given after deletion" });
  // Then the earlier update that listed the friend's verified addresses arrives late.
  vi.setSystemTime(T0 + 3 * HOUR);
  await clerkUpdate(t, friend, ["late.proof@example.test", "moved.on@example.test", "later.grant@example.test"], T0 + HOUR / 6, "msg_late");
  const rows = await passRows(t);
  expect(rows.map((row) => String(row._id))).not.toContain(theirs.pass.id);
  expect(rows.filter((row) => row.revokedReason === "Account deleted")).toHaveLength(1);
  expect(rows.find((row) => String(row._id) === afterDeletion.pass.id)).toMatchObject({ email: "later.grant@example.test", note: "Given after deletion" });
  expect(rows.find((row) => String(row._id) === movedOn.pass.id)).toMatchObject({ email: "moved.on@example.test", note: "Someone else holds this now" });
  // Nothing about the deleted account is remembered from the late event.
  expect((await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).every((row) => row.userId !== friend)).toBe(true);
});

test("an address given up before deletion keeps passes granted to it afterwards", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await clerkUpdate(t, friend, ["kept.until.removed@example.test", "released@example.test"], T0, "msg_both");
  vi.setSystemTime(T0 + HOUR);
  const whileHeld = await grant(t, { email: "kept.until.removed@example.test", note: "While they held it" });
  // The friend removes both addresses in Clerk.
  vi.setSystemTime(T0 + 2 * HOUR);
  await clerkUpdate(t, friend, [], T0 + 2 * HOUR, "msg_removed");
  const proofs = await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect());
  expect(proofs.map((row) => row.removedAt)).toEqual([T0 + 2 * HOUR, T0 + 2 * HOUR]);
  vi.setSystemTime(T0 + 3 * HOUR);
  const afterRelease = await grant(t, { email: "released@example.test", note: "After they gave it up" });
  vi.setSystemTime(T0 + 4 * HOUR);
  await signedDelete(t, friend, { timestamp: T0 + 4 * HOUR, id: "msg_deleted" });
  const rows = await passRows(t);
  // Given while theirs: erased. Given after they gave the address up: kept for whoever holds it next.
  expect(rows.map((row) => String(row._id))).not.toContain(whileHeld.pass.id);
  expect(rows.find((row) => String(row._id) === afterRelease.pass.id)).toMatchObject({ email: "released@example.test", note: "After they gave it up", revokedAt: null });
});

test("a pass renewed after the address was given up is left for its next holder", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await clerkUpdate(t, friend, [friendEmail], T0, "msg_held");
  const given = await grant(t, { email: friendEmail, note: "Renewed later" });
  vi.setSystemTime(T0 + HOUR);
  await clerkUpdate(t, friend, [], T0 + HOUR, "msg_removed");
  vi.setSystemTime(T0 + 2 * HOUR);
  await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision });
  vi.setSystemTime(T0 + 3 * HOUR);
  await signedDelete(t, friend, { timestamp: T0 + 3 * HOUR, id: "msg_deleted" });
  expect((await passRows(t)).find((row) => String(row._id) === given.pass.id)).toMatchObject({ email: friendEmail, revokedAt: null });
});

test("a late verified-address event never reaches past a removal recorded before the deletion", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await clerkUpdate(t, friend, ["given.up@example.test"], T0, "msg_held");
  vi.setSystemTime(T0 + 2 * HOUR);
  await clerkUpdate(t, friend, [], T0 + 2 * HOUR, "msg_removed");
  vi.setSystemTime(T0 + 3 * HOUR);
  const afterRelease = await grant(t, { email: "given.up@example.test", note: "After they gave it up" });
  vi.setSystemTime(T0 + 4 * HOUR);
  await signedDelete(t, friend, { timestamp: T0 + 4 * HOUR, id: "msg_deleted" });
  expect((await passRows(t)).find((row) => String(row._id) === afterRelease.pass.id)).toMatchObject({ email: "given.up@example.test", revokedAt: null });
  // An older update that still listed the address arrives after the deletion.
  vi.setSystemTime(T0 + 5 * HOUR);
  await clerkUpdate(t, friend, ["given.up@example.test"], T0 + HOUR, "msg_late");
  expect((await passRows(t)).find((row) => String(row._id) === afterRelease.pass.id)).toMatchObject({
    email: "given.up@example.test", note: "After they gave it up", revokedAt: null,
  });
});

test("the earliest removal of an address is kept whatever order Clerk delivers the snapshots in", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await clerkUpdate(t, friend, ["given.up@example.test"], T0, "msg_held");
  // The later snapshot arrives first, then the one that actually removed the address.
  vi.setSystemTime(T0 + 3 * HOUR);
  await clerkUpdate(t, friend, ["other.one@example.test"], T0 + 3 * HOUR, "msg_later");
  await clerkUpdate(t, friend, [], T0 + HOUR, "msg_earlier");
  const hash = await proPassEmailHash("given.up@example.test");
  expect((await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).find((row) => row.emailHash === hash)?.removedAt).toBe(T0 + HOUR);
  vi.setSystemTime(T0 + 2 * HOUR);
  const afterRelease = await grant(t, { email: "given.up@example.test", note: "After they gave it up" });
  vi.setSystemTime(T0 + 4 * HOUR);
  await signedDelete(t, friend, { timestamp: T0 + 4 * HOUR, id: "msg_deleted" });
  expect((await passRows(t)).find((row) => String(row._id) === afterRelease.pass.id)).toMatchObject({
    email: "given.up@example.test", note: "After they gave it up", revokedAt: null,
  });
});

test("a newer holder's deletion still fences an older holder's later deletion", async () => {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  const t = setup();
  await clerkUpdate(t, friend, [friendEmail], T0, "msg_friend");
  vi.setSystemTime(T0 + HOUR);
  await clerkUpdate(t, stranger, [friendEmail], T0 + HOUR, "msg_stranger");
  vi.setSystemTime(T0 + 2 * HOUR);
  await signedDelete(t, stranger, { timestamp: T0 + 2 * HOUR, id: "msg_stranger_deleted" });
  vi.setSystemTime(T0 + 3 * HOUR);
  const afterBoth = await grant(t, { email: friendEmail, note: "For whoever holds it next" });
  vi.setSystemTime(T0 + 4 * HOUR);
  await signedDelete(t, friend, { timestamp: T0 + 4 * HOUR, id: "msg_friend_deleted" });
  expect((await passRows(t)).find((row) => String(row._id) === afterBoth.pass.id)).toMatchObject({
    email: friendEmail, note: "For whoever holds it next", revokedAt: null,
  });
  // The fences that remember the order hold only hashes and times.
  const fences = await t.run((ctx) => ctx.db.query("proPassEmailFences").collect());
  expect(fences.length).toBeGreaterThan(0);
  const text = JSON.stringify(fences);
  for (const secret of [friendEmail, friend, stranger]) expect(text).not.toContain(secret);
  expect(await t.run((ctx) => ctx.db.query("proPassEmailOwners").collect())).toEqual([]);
});
