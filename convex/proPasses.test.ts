import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { limitsFor } from "./usageLimits";
import { DAY_MS } from "./lib/usageLimits/proPasses";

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

test("deleting the recipient's account removes their email and note from their passes and ends them", async () => {
  const t = setup();
  const bound = await grant(t, { email: friendEmail, note: "First pass" });
  await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {});
  await grant(t, { email: "second.synthetic@example.test", note: "Unclaimed" });
  const other = await grant(t, { email: "someone.else@example.test", note: "Not theirs" });

  const result = await t.mutation(internal.proPasses.redactProPassesForDeletedAccount, { userId: friend, email: "second.synthetic@example.test" });
  expect(result).toEqual({ redacted: 2 });
  const rows = await t.run((ctx) => ctx.db.query("proPasses").collect());
  const mine = rows.filter((row) => String(row._id) !== other.pass.id);
  expect(mine.every((row) => row.email === null && row.note === null && row.revokedAt === T0)).toBe(true);
  expect(rows.find((row) => String(row._id) === bound.pass.id)?.revokedReason).toBe("Account deleted");
  expect(rows.find((row) => String(row._id) === other.pass.id)).toMatchObject({ email: "someone.else@example.test", revokedAt: null });
  expect(await planOf(t, friend)).toBe("free");
  expect(JSON.stringify(await t.run((ctx) => ctx.db.query("usageLimitAudit").collect()))).not.toContain("@");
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
  // Re-reading a loaded range with its endCursor returns exactly that range.
  for (const range of ranges) {
    const again = await reader.query(api.proPasses.listProPasses, { paginationOpts: { numItems: 3, cursor: range.cursor, endCursor: range.end } });
    expect(again.page.map((row) => row.id)).toEqual(range.rows);
  }
  const odd = await reader.query(api.proPasses.listProPasses, { paginationOpts: page, search: "odd tester" });
  expect(odd.page).toHaveLength(3);
  expect(await reader.query(api.proPasses.countProPasses, { search: "ODD" })).toMatchObject({ total: 3, exact: true, truncated: false, counts: { all: 7, live: 7 } });
});

test("the admin overview labels pass audit rows without an email", async () => {
  const t = setup();
  await grant(t, { userId: friend });
  const view = await as(t, admin).action(api.usageLimits.adminOverview, {}) as { audit: { target: string; field: string }[] };
  expect(view.audit.find((row) => row.field === "proPass")?.target).toBe("Pro pass");
});
