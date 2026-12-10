import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { limitsFor } from "./usageLimits";
import { DAY_MS, PRO_PASS_MERGED_REASON } from "./lib/usageLimits/proPasses";
import { proPassAuditActor, proPassOperationHash } from "./lib/proPassAccess";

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

const WEBHOOK_SECRET_BYTES = new TextEncoder().encode("synthetic-webhook-signing-key-32b");
const WEBHOOK_SECRET = `whsec_${btoa(String.fromCharCode(...WEBHOOK_SECRET_BYTES))}`;
/** A Svix-signed Clerk event (user.deleted unless `type` says otherwise), then every scheduled step it started. */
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
const auditRows = (t: T) => t.run((ctx) => ctx.db.query("usageLimitAudit").collect());
const proofRows = (t: T) => t.run((ctx) => ctx.db.query("proPassEmailOwners").collect());
const rowOf = async (t: T, id: string) => (await passRows(t)).find((row) => String(row._id) === id);
const verifiedAddress = (email: string, status = "verified") => ({ email_address: email, verification: { status } });
const HOUR = 3_600_000;
const clerkUpdate = (t: T, userId: string, emails: string[], timestamp: number, id: string) =>
  signedDelete(t, userId, { type: "user.updated", data: { email_addresses: emails.map((email) => verifiedAddress(email)) }, timestamp, id });
let clerkSeq = 0;
/** A signed Clerk snapshot: `userId` holds exactly these verified addresses, newer than any earlier one in the test. */
const holds = (t: T, userId: string, emails: string[]) => {
  clerkSeq += 1;
  return clerkUpdate(t, userId, emails, Date.now() - 60_000 + clerkSeq, `msg_holds_${clerkSeq}`);
};
/** A test that uses the signed Clerk webhook: all timers fake (scheduled steps run), signing secret set. */
function webhookTest() {
  vi.useFakeTimers({ now: T0 });
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", WEBHOOK_SECRET);
  return setup();
}
const revisionOf = async (t: T, id: string) =>
  (await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page })).page.find((row) => row.id === id)!.revision;
const rawPass = (fields: { email: string | null; userId: string | null; grantedAt: number; expiresAt: number }) => ({
  ...fields, durationDays: 1, note: null, grantedBy: admin, revokedAt: null, revokedReason: null, lastExtendedAt: null, appliedOperationIds: [],
});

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

test("a pass given by email before sign-up becomes Pro only once Clerk shows the friend holds the address, then reaches MCP and background work", async () => {
  const t = webhookTest();
  const given = await grant(t, { email: "  Friend.Synthetic@Example.TEST ", note: "Beta tester" });
  expect(given).toMatchObject({ action: "create", pass: { email: friendEmail, userId: null, status: "active", durationDays: 365 } });
  expect(given.pass.expiresAt).toBe(T0 + 365 * DAY_MS);
  // A sign-in token's email claim alone neither counts nor binds the pass.
  expect((await verified(t, friend).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect(await proofRows(t)).toEqual([]);
  // The signed Clerk event for the new account binds it in the same transaction.
  await signedDelete(t, friend, { type: "user.created", data: { email_addresses: [verifiedAddress(friendEmail)] }, timestamp: T0 - 1000, id: "msg_created" });
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: friend, email: friendEmail });
  // Bound now: Pro with no session at all, exactly what the AI connector and jobs see.
  expect(await planOf(t, friend)).toBe("pro");
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  // The proof holds a hash, never the address.
  expect(JSON.stringify(await proofRows(t))).not.toContain("@");
});

test("on sign-in, an unbound pass for an address Clerk shows the account holds binds, checked against Clerk", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  // Left unbound by an earlier version of the site.
  const id = await t.run((ctx) => ctx.db.insert("proPasses", rawPass({ email: friendEmail, userId: null, grantedAt: T0, expiresAt: T0 + DAY_MS })));
  expect(await verified(t, stranger).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: true });
  expect(await rowOf(t, String(id))).toMatchObject({ userId: friend });
  expect((await auditRows(t)).find((row) => row.after === "claim")).toMatchObject({ actor: "system:email-claim" });
});

test("an unverified or missing email never claims or unlocks a pass", async () => {
  const t = webhookTest();
  await grant(t, { email: friendEmail });
  // Clerk lists the address only as unverified.
  await signedDelete(t, friend, { type: "user.updated", data: { email_addresses: [verifiedAddress(friendEmail, "unverified")] }, timestamp: T0 - 1000 });
  for (const extra of [{ email: friendEmail, emailVerified: false }, { email: friendEmail }, { emailVerified: true }, { email: friendEmail, emailVerified: true }]) {
    expect(await as(t, friend, extra).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
    expect((await as(t, friend, extra).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  }
  expect((await t.run((ctx) => ctx.db.query("proPasses").first()))?.userId).toBeNull();
});

test("a still-valid sign-in token for an address the account has given up never claims or unlocks a pass", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  await holds(t, friend, []);
  const given = await grant(t, { email: friendEmail });
  expect(given.pass.userId).toBeNull();
  // The session token still carries the old address.
  expect((await verified(t, friend).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: null });
  // The claim never re-proves the address or clears the signed removal.
  const [proof] = await proofRows(t);
  expect(proof.userId).toBe(friend);
  expect(proof.removedAt).toBeTypeOf("number");
  // Now the address belongs to someone else: their Clerk event binds the pass to them, never to the old token.
  await holds(t, stranger, [friendEmail]);
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: stranger });
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect(await planOf(t, friend)).toBe("free");
});

test("an email that moves to another account cannot take over a pass already bound to the first", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const given = await grant(t, { email: friendEmail });
  expect(given.pass.userId).toBe(friend);
  // Later, in Clerk's time, the address moves.
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await holds(t, friend, []);
  await holds(t, stranger, [friendEmail]);
  expect(await verified(t, stranger).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect(await planOf(t, stranger)).toBe("free");
  expect(await planOf(t, friend)).toBe("pro");
  // A grant naming another account for that email is refused, whichever account it names.
  await expect(grant(t, { email: friendEmail, userId: stranger })).rejects.toMatchObject({ data: { code: "identity_conflict" } });
  await expect(grant(t, { email: friendEmail, userId: friend })).rejects.toMatchObject({ data: { code: "identity_conflict" } });
  // Admin is decided by account id only: the stranger's verified email gives no admin power.
  await expect(verified(t, stranger, "operator@example.test").query(api.proPasses.countProPasses, {})).rejects.toMatchObject({ data: { code: "not_admin" } });
});

test("a grant by account id and a grant by that account's verified email renew one live pass", async () => {
  const t = webhookTest();
  const second = "second.synthetic@example.test";
  await holds(t, friend, [friendEmail, second]);
  const byAccount = await grant(t, { userId: friend, durationDays: 30 });
  const byEmail = await grant(t, { email: friendEmail, durationDays: 30 });
  expect(byEmail).toMatchObject({ action: "extend", pass: { id: byAccount.pass.id, expiresAt: T0 + 60 * DAY_MS } });
  const bySecond = await grant(t, { email: second, durationDays: 10 });
  expect(bySecond).toMatchObject({ action: "extend", pass: { id: byAccount.pass.id } });
  expect((await passRows(t)).filter((row) => row.revokedAt === null).map((row) => String(row._id))).toEqual([byAccount.pass.id]);
  // The same in the other order, for a second person.
  await holds(t, stranger, ["stranger.synthetic@example.test"]);
  const first = await grant(t, { email: "stranger.synthetic@example.test" });
  expect(first.pass.userId).toBe(stranger);
  expect(await grant(t, { userId: stranger })).toMatchObject({ action: "extend", pass: { id: first.pass.id } });
  expect((await passRows(t)).filter((row) => row.revokedAt === null)).toHaveLength(2);
});

test("an invitation to an address that becomes the account's binds onto one live pass", async () => {
  const t = webhookTest();
  const later = "later.synthetic@example.test";
  await holds(t, friend, [friendEmail]);
  const byAccount = await grant(t, { userId: friend });
  const invitation = await grant(t, { email: later, durationDays: 30 });
  expect(invitation.pass.userId).toBeNull();
  await holds(t, friend, [friendEmail, later]);
  const rows = await passRows(t);
  expect(rows.filter((row) => row.revokedAt === null).map((row) => String(row._id))).toEqual([byAccount.pass.id]);
  expect(rows.find((row) => String(row._id) === invitation.pass.id)).toMatchObject({
    userId: friend, revokedAt: T0, revokedReason: "Replaced by this person's other pass",
  });
  // One revoke ends Pro.
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: byAccount.pass.id, operationId: opId(), expectedRevision: await revisionOf(t, byAccount.pass.id) });
  expect(await planOf(t, friend)).toBe("free");
  const audit = await auditRows(t);
  expect(audit.filter((row) => row.after === "claim" || row.after === "replace").every((row) => row.actor === "system:email-claim")).toBe(true);
  expect(JSON.stringify(audit)).not.toContain("@");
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
  expect(retried).toMatchObject({ action: "extend", pass: { expiresAt: extended.pass.expiresAt } });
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
  const audit = await auditRows(t);
  expect(audit.map((row) => [row.field, row.after])).toEqual([["proPass", "create"], ["proPass", "revoke"]]);
  const text = JSON.stringify(audit).toLowerCase();
  expect(text).not.toContain("friend.synthetic");
  expect(text).not.toContain("jane");
  const actor = await proPassAuditActor(admin);
  expect(audit.every((row) => row.target === given.pass.id && row.actor === actor)).toBe(true);
});

test("an older Clerk snapshot delivered late never applies, even when no proof exists yet", async () => {
  const t = webhookTest();
  // The removal arrives first, before any event ever proved the address.
  await clerkUpdate(t, friend, [], T0 - HOUR, "msg_removed");
  await clerkUpdate(t, friend, [friendEmail], T0 - 2 * HOUR, "msg_added_earlier");
  expect(await proofRows(t)).toEqual([]);
  const given = await grant(t, { email: friendEmail });
  expect(given.pass.userId).toBeNull();
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  // With a proof: the later snapshot gave the address up; the earlier one arriving late takes nothing back.
  await clerkUpdate(t, stranger, [], T0 - 20 * 60_000, "msg_s_removed");
  await clerkUpdate(t, stranger, [friendEmail], T0 - 25 * 60_000, "msg_s_late");
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: null });
  expect(await proofRows(t)).toEqual([]);
  // A newer holder's event first, the old holder's older event late: the newer holder keeps the address.
  const u = webhookTest();
  await clerkUpdate(u, stranger, [friendEmail], T0 - HOUR, "msg_new");
  await clerkUpdate(u, friend, [friendEmail], T0 - 2 * HOUR, "msg_old");
  expect((await grant(u, { email: friendEmail })).pass.userId).toBe(stranger);
});

test("account deletion erases only passes bound to the account", async () => {
  const t = webhookTest();
  const second = "second.synthetic@example.test";
  const byAccount = await grant(t, { userId: friend, note: "First pass" });
  const byEmail = await grant(t, { email: second, note: "By email", durationDays: 30 });
  expect(byEmail.pass.userId).toBeNull();
  // Clerk shows they hold both addresses: the invitation binds to them (and is replaced by their longer pass).
  await holds(t, friend, [friendEmail, second]);
  expect(await rowOf(t, byEmail.pass.id)).toMatchObject({ userId: friend });
  // They give the first address up; an invitation to it afterwards was never theirs.
  await holds(t, friend, [second]);
  const released = await grant(t, { email: friendEmail, note: "After they gave it up" });
  const other = await grant(t, { email: "someone.else@example.test", note: "Not theirs" });
  // The deletion event's own address list attributes nothing.
  expect((await signedDelete(t, friend, { data: { email_addresses: [verifiedAddress(friendEmail)] } })).status).toBe(200);
  const rows = await passRows(t);
  const erased = rows.filter((row) => row.revokedReason === "Account deleted");
  expect(erased).toHaveLength(2);
  expect(erased.every((row) => row.email === null && row.userId === null && row.note === null)).toBe(true);
  for (const id of [byAccount.pass.id, byEmail.pass.id]) expect(rows.map((row) => String(row._id))).not.toContain(id);
  expect(rows.find((row) => String(row._id) === released.pass.id)).toMatchObject({ email: friendEmail, note: "After they gave it up", userId: null, revokedAt: null });
  expect(rows.find((row) => String(row._id) === other.pass.id)).toMatchObject({ email: "someone.else@example.test", revokedAt: null });
  expect(await planOf(t, friend)).toBe("free");
  // Proofs stay only as anonymous, given-up hashes.
  const proofs = await proofRows(t);
  expect(proofs.every((row) => row.userId === "deleted-account" && typeof row.removedAt === "number")).toBe(true);
  expect(JSON.stringify({ proofs, audit: await auditRows(t) })).not.toMatch(/@|user_synthetic_pass_friend/);
  // Svix retries the same event: nothing changes and no second audit row is written.
  const auditCount = (await auditRows(t)).length;
  expect((await signedDelete(t, friend)).status).toBe(200);
  expect(await auditRows(t)).toHaveLength(auditCount);
  // The deleted account's address resolves to no one now, so a new grant stays an invitation.
  expect(await grant(t, { email: second })).toMatchObject({ action: "create", pass: { userId: null } });
});

test("a Clerk event delivered after the deletion changes nothing", async () => {
  const t = webhookTest();
  const invitation = await grant(t, { email: friendEmail, note: "Unclaimed" });
  await signedDelete(t, friend, { timestamp: T0, id: "msg_deleted" });
  // An earlier update listing the address arrives late.
  await clerkUpdate(t, friend, [friendEmail], T0 - HOUR, "msg_late");
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({ email: friendEmail, note: "Unclaimed", userId: null, revokedAt: null });
  expect(await proofRows(t)).toEqual([]);
  expect(await verified(t, friend).mutation(api.proPasses.claimEmailProPass, {})).toEqual({ claimed: false });
  expect((await verified(t, friend).run((ctx) => limitsFor(ctx, friend))).plan).toBe("free");
  expect(JSON.stringify(await t.run((ctx) => ctx.db.query("proPassDeletedAccounts").collect()))).not.toContain(friend);
});

test("redaction works through any number of passes in bounded scheduled steps", async () => {
  vi.useFakeTimers({ now: T0 });
  const t = setup();
  await t.run(async (ctx) => {
    for (let index = 0; index < 120; index += 1) {
      await ctx.db.insert("proPasses", { ...rawPass({ email: `bulk${index}.synthetic@example.test`, userId: friend, grantedAt: T0 - index, expiresAt: T0 + DAY_MS }), note: "bulk" });
    }
  });
  const first = await t.mutation(internal.proPasses.redactProPassesForDeletedAccount, { userId: friend });
  expect(first).toEqual({ redacted: 25, done: false });
  // Pro ends with the first step, before the rest are erased.
  expect(await planOf(t, friend)).toBe("free");
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  const rows = await passRows(t);
  expect(rows).toHaveLength(120);
  expect(rows.every((row) => row.email === null && row.note === null && row.revokedAt === T0)).toBe(true);
});

test("an erased pass's ledger and audit history move in bounded steps and never point at the original", async () => {
  vi.useFakeTimers({ now: T0 });
  const t = setup();
  const given = await grant(t, { userId: friend, note: "Original" });
  await t.run(async (ctx) => {
    for (let index = 0; index < 130; index += 1) {
      await ctx.db.insert("usageLimitAudit", { at: T0, actor: admin, target: given.pass.id, field: "proPass", after: "extend", reason: "bulk" });
    }
    for (let index = 0; index < 70; index += 1) {
      await ctx.db.insert("proPassGrantOperations", { operationHash: `hash-${index}`, passId: given.pass.id, at: T0 });
    }
  });
  await t.mutation(internal.proPasses.redactProPassesForDeletedAccount, { userId: friend });
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  const [copy] = await passRows(t);
  const audit = await auditRows(t);
  expect(audit.some((row) => row.target === given.pass.id)).toBe(false);
  // 130 extends, the grant's own create, and the erasure.
  expect(audit.filter((row) => row.target === String(copy._id))).toHaveLength(132);
  expect(await t.run((ctx) => ctx.db.query("proPassGrantOperations").collect())).toEqual([]);
  expect((await t.run((ctx) => ctx.db.query("proPassRetiredOperations").collect())).length).toBeGreaterThanOrEqual(71);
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

test("deletion replaces an earlier free-text revocation reason and keeps when it was revoked", async () => {
  const t = webhookTest();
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

test("after account deletion nothing can make that account Pro again, and erased rows leave the card", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const bound = await grant(t, { userId: friend });
  expect((await grant(t, { email: friendEmail, durationDays: 10 })).pass.id).toBe(bound.pass.id);
  await signedDelete(t, friend);
  expect(await planOf(t, friend)).toBe("free");
  // The erased row names no one and offers nothing, so the card and its counts leave it out.
  expect((await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page })).page).toEqual([]);
  expect(await as(t, admin).query(api.proPasses.countProPasses, {})).toMatchObject({ total: 0, counts: { all: 0 } });
  const [erased] = await passRows(t);
  for (const fn of [api.proPasses.regrantFriendProPass, api.proPasses.extendFriendProPass, api.proPasses.revokeFriendProPass]) {
    await expect(as(t, admin).mutation(fn, { passId: String(erased._id), operationId: opId(), expectedRevision: "any-revision" }))
      .rejects.toMatchObject({ data: { code: "account_deleted" } });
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

test("replaying an erased grant's operation id never recreates its email or note", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const operationId = "test-op-erased-grant";
  const given = await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Private note", operationId });
  expect(given.pass.userId).toBe(friend);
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

test("a grant's operation id is recognised and retired however old it is", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const operationId = "test-op-old-grant";
  const given = await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Old grant", operationId });
  let revision = given.pass.revision;
  // 25 later changes push the grant out of the pass's 20 recent operations.
  for (let index = 0; index < 25; index += 1) {
    revision = (await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: revision, extraDays: 1 })).pass.revision;
  }
  expect((await passRows(t))[0].appliedOperationIds).not.toContain(operationId);
  // Replayed while the pass exists: nothing new, and the original action.
  expect(await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: "Old grant", operationId }))
    .toMatchObject({ action: "create", pass: { id: given.pass.id } });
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

test("erased passes, proofs and claim audit rows keep no recipient Clerk id or raw operation ids", async () => {
  const t = webhookTest();
  await grant(t, { userId: friend, note: "By account" });
  await grant(t, { email: friendEmail, durationDays: 30 });
  await holds(t, friend, [friendEmail]);
  const claimAudit = (await auditRows(t)).filter((row) => row.after === "claim" || row.after === "replace");
  expect(claimAudit.length).toBe(2);
  expect(claimAudit.every((row) => row.actor === "system:email-claim")).toBe(true);
  await signedDelete(t, friend);
  const rows = await passRows(t);
  expect(rows.every((row) => row.userId === null && row.email === null && (row.appliedOperationIds ?? []).length === 0)).toBe(true);
  const list = await as(t, admin).query(api.proPasses.listProPasses, { paginationOpts: page });
  expect(JSON.stringify({ list, audit: await auditRows(t), rows, proofs: await proofRows(t) })).not.toContain(friend);
});

test("Give Pro again and +1 year are refused while the same person has another live pass", async () => {
  const t = webhookTest();
  const byAccount = await grant(t, { userId: friend });
  const byEmail = await grant(t, { email: friendEmail, durationDays: 30 });
  await holds(t, friend, [friendEmail]);
  // The replaced pass cannot come back while the account pass is live.
  await expect(as(t, admin).mutation(api.proPasses.regrantFriendProPass, {
    passId: byEmail.pass.id, operationId: opId(), expectedRevision: await revisionOf(t, byEmail.pass.id),
  })).rejects.toMatchObject({ data: { code: "already_live" } });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, {
    passId: byAccount.pass.id, operationId: opId(), expectedRevision: await revisionOf(t, byAccount.pass.id),
  });
  expect(await planOf(t, friend)).toBe("free");
  // With nothing else live, giving it again works, and there is still exactly one live pass.
  await as(t, admin).mutation(api.proPasses.regrantFriendProPass, {
    passId: byEmail.pass.id, operationId: opId(), expectedRevision: await revisionOf(t, byEmail.pass.id),
  });
  const live = (await passRows(t)).filter((row) => row.revokedAt === null);
  expect(live.map((row) => String(row._id))).toEqual([byEmail.pass.id]);
  expect(await planOf(t, friend)).toBe("pro");
  // +1 year cannot bring an ended pass back while the person has another live pass.
  const ended = await t.run((ctx) => ctx.db.insert("proPasses", rawPass({ email: null, userId: stranger, grantedAt: T0 - 2 * DAY_MS, expiresAt: T0 - DAY_MS })));
  await t.run((ctx) => ctx.db.insert("proPasses", rawPass({ email: null, userId: stranger, grantedAt: T0, expiresAt: T0 + DAY_MS })));
  await expect(as(t, admin).mutation(api.proPasses.extendFriendProPass, {
    passId: String(ended), operationId: opId(), expectedRevision: await revisionOf(t, String(ended)),
  })).rejects.toMatchObject({ data: { code: "already_live" } });
});

test("Give Pro again to an invitation whose address an account now holds binds it to that person", async () => {
  const t = webhookTest();
  const invitation = await grant(t, { email: friendEmail, durationDays: 30 });
  const revoked = await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: invitation.pass.id, operationId: opId(), expectedRevision: invitation.pass.revision });
  await holds(t, friend, [friendEmail]);
  // A revoked invitation is never bound; Give Pro again binds it to the account that holds the address now.
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({ userId: null });
  await as(t, admin).mutation(api.proPasses.regrantFriendProPass, { passId: invitation.pass.id, operationId: opId(), expectedRevision: revoked.pass.revision });
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({ userId: friend, revokedAt: null });
  expect(await planOf(t, friend)).toBe("pro");
});

test("one revoke ends Pro at once, even with more live passes than one step can revoke", async () => {
  vi.useFakeTimers({ now: T0 });
  const t = setup();
  const given = await grant(t, { userId: friend, durationDays: 30 });
  await t.run(async (ctx) => {
    for (let index = 0; index < 60; index += 1) {
      await ctx.db.insert("proPasses", rawPass({ email: null, userId: friend, grantedAt: T0 - 1 - index, expiresAt: T0 + 100 * DAY_MS + index }));
    }
  });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision });
  // Before the scheduled steps run: no pass that started before the revoke counts.
  expect((await passRows(t)).filter((row) => row.revokedAt === null).length).toBeGreaterThan(0);
  expect(await planOf(t, friend)).toBe("free");
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  expect((await passRows(t)).filter((row) => row.revokedAt === null)).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("proPassRevokeCutoffs").collect())).toEqual([]);
  // A pass given after the revoke counts again.
  await t.run((ctx) => ctx.db.insert("proPasses", rawPass({ email: null, userId: friend, grantedAt: T0 + 1, expiresAt: T0 + DAY_MS })));
  expect(await planOf(t, friend)).toBe("pro");
});

test("erasure replaces the pass and its audit receipts with fresh rows that never point at the original", async () => {
  const t = webhookTest();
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
  const t = webhookTest();
  await grant(t, { userId: friend });
  await grant(t, { email: "someone.synthetic@example.test" });
  await signedDelete(t, admin);
  const rows = await passRows(t);
  expect(rows.map((row) => row.grantedBy)).toEqual(["deleted-account", "deleted-account"]);
  // The recipients' passes are untouched otherwise.
  expect(rows.find((row) => row.userId === friend)).toMatchObject({ revokedAt: null });
  expect(JSON.stringify(await auditRows(t))).not.toContain(admin);
});

test("a deleted admin's still-valid sign-in can no longer read or change passes", async () => {
  const t = webhookTest();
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

test("revoking a bound pass never touches the passes of whoever holds its email now", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const friendsPass = await grant(t, { email: friendEmail });
  // Later, in Clerk's time, the address moves to the stranger, who has their own pass.
  vi.setSystemTime(Date.now() + 2 * 60_000);
  await holds(t, friend, []);
  await holds(t, stranger, [friendEmail]);
  const strangersAccountPass = await grant(t, { userId: stranger });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: friendsPass.pass.id, operationId: opId(), expectedRevision: await revisionOf(t, friendsPass.pass.id) });
  expect(await rowOf(t, strangersAccountPass.pass.id)).toMatchObject({ revokedAt: null });
  expect(await planOf(t, stranger)).toBe("pro");
  expect(await planOf(t, friend)).toBe("free");
});

test("revoking an invitation also revokes another live invitation for the same address", async () => {
  const t = setup();
  const first = await grant(t, { email: friendEmail });
  const second = await t.run((ctx) => ctx.db.insert("proPasses", rawPass({ email: friendEmail, userId: null, grantedAt: T0, expiresAt: T0 + DAY_MS })));
  const other = await grant(t, { email: "someone.synthetic@example.test" });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: first.pass.id, operationId: opId(), expectedRevision: first.pass.revision });
  expect(await rowOf(t, String(second))).toMatchObject({ revokedAt: T0, revokedReason: "Revoked with this person's other pass" });
  expect(await rowOf(t, other.pass.id)).toMatchObject({ revokedAt: null });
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

test("a grant bound from stale Clerk proof moves to the address's new owner when the late removal arrives", async () => {
  const t = webhookTest();
  const handover = Date.now() - 30_000;
  await holds(t, friend, [friendEmail]);
  // The address changed hands at `handover`, but Clerk has not delivered either event yet.
  const given = await grant(t, { email: friendEmail });
  expect(given.pass.userId).toBe(friend);
  // The friend's late snapshot shows the address was given up before the grant: the binding is undone.
  await clerkUpdate(t, friend, [], handover, "msg_late_removal");
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: null, revokedAt: null });
  expect(await planOf(t, friend)).toBe("free");
  // The new owner's event binds it to them.
  await clerkUpdate(t, stranger, [friendEmail], handover + 1, "msg_late_new_owner");
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: stranger });
  expect(await planOf(t, stranger)).toBe("pro");
  expect(await planOf(t, friend)).toBe("free");
});

test("a grant bound from stale Clerk proof moves when the new owner's event arrives first", async () => {
  const t = webhookTest();
  const handover = Date.now() - 30_000;
  // The friend has their own pass, and an invitation waits for the address.
  const own = await grant(t, { userId: friend, durationDays: 30 });
  const given = await grant(t, { email: friendEmail });
  // A stale snapshot binds the invitation to the friend, replacing their own pass for a moment.
  await holds(t, friend, [friendEmail]);
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: friend });
  expect(await rowOf(t, own.pass.id)).toMatchObject({ revokedReason: "Replaced by this person's other pass" });
  await clerkUpdate(t, stranger, [friendEmail], handover, "msg_new_owner_first");
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: stranger, revokedAt: null });
  // The friend gets back the pass the stale binding replaced.
  expect(await rowOf(t, own.pass.id)).toMatchObject({ userId: friend, revokedAt: null, revokedReason: null });
  expect(await planOf(t, friend)).toBe("pro");
  expect(await planOf(t, stranger)).toBe("pro");
  // A binding the friend proved after the handover is never undone by an older event.
  await clerkUpdate(t, friend, [], handover + 5, "msg_friend_removal");
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: stranger });
});

test("a binding made after fresh Clerk proof is kept when an older event arrives late", async () => {
  const t = webhookTest();
  const earlier = Date.now() - 120_000;
  await holds(t, friend, [friendEmail]);
  const given = await grant(t, { email: friendEmail });
  // The stranger held the address before the friend's proof: nothing to undo.
  await clerkUpdate(t, stranger, [friendEmail], earlier, "msg_older_holder");
  expect(await rowOf(t, given.pass.id)).toMatchObject({ userId: friend });
  expect(await planOf(t, friend)).toBe("pro");
});

test("a grant with both an account id and an email binds the email's invitation to that account", async () => {
  const t = setup();
  const invitation = await grant(t, { email: friendEmail, durationDays: 30 });
  const given = await grant(t, { userId: friend, email: friendEmail });
  expect(given.pass.userId).toBe(friend);
  const live = (await passRows(t)).filter((row) => row.revokedAt === null);
  expect(live).toHaveLength(1);
  expect(live[0]).toMatchObject({ userId: friend });
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({ userId: friend });
  expect(await planOf(t, friend)).toBe("pro");
});

test("a reused operation id with a different request is refused, and a true retry reports the original action", async () => {
  const t = setup();
  const operationId = "test-op-reused";
  const first = await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, durationDays: 30, operationId });
  expect(first.action).toBe("create");
  expect(await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, durationDays: 30, operationId }))
    .toMatchObject({ action: "create", pass: { id: first.pass.id } });
  for (const changed of [{ email: "someone.synthetic@example.test", durationDays: 30 }, { email: friendEmail, durationDays: 60 }, { userId: friend, email: friendEmail, durationDays: 30 }]) {
    await expect(as(t, admin).mutation(api.proPasses.grantFriendProPass, { ...changed, operationId })).rejects.toMatchObject({ data: { code: "operation_reused" } });
  }
  expect(await passRows(t)).toHaveLength(1);
  const ledger = await t.run((ctx) => ctx.db.query("proPassGrantOperations").collect());
  expect(JSON.stringify(ledger)).not.toContain(friendEmail);
});

test("a deleted admin's still-valid sign-in can no longer read or change usage limits", async () => {
  const t = webhookTest();
  await as(t, admin).mutation(api.usageLimits.adminSetSiteLimits, { limits: { uploadsPerHour: 300 }, reason: "Synthetic before" });
  await signedDelete(t, admin);
  expect(await as(t, admin).action(api.usageLimits.adminOverview, {})).toBeNull();
  await expect(as(t, admin).mutation(api.usageLimits.adminSetSiteLimits, { limits: { uploadsPerHour: 400 }, reason: "Synthetic after" })).rejects.toThrow();
  expect(JSON.stringify(await auditRows(t))).not.toContain(admin);
  expect(JSON.stringify(await t.run((ctx) => ctx.db.query("usageLimitSettings").collect()))).not.toContain(admin);
});

test("a pass bound while a revoke is still finishing is never replaced by an older pass", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const given = await grant(t, { userId: friend, durationDays: 30 });
  await t.run(async (ctx) => {
    for (let index = 0; index < 40; index += 1) {
      await ctx.db.insert("proPasses", rawPass({ email: null, userId: friend, grantedAt: T0 - 1 - index, expiresAt: T0 + 500 * DAY_MS + index }));
    }
  });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision });
  expect(await planOf(t, friend)).toBe("free");
  // Before the revoke's steps finish, a fresh invitation binds to the friend.
  vi.setSystemTime(Date.now() + 1);
  const fresh = await grant(t, { email: friendEmail, durationDays: 30 });
  expect(await rowOf(t, fresh.pass.id)).toMatchObject({ userId: friend, revokedAt: null });
  expect(await planOf(t, friend)).toBe("pro");
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  const live = (await passRows(t)).filter((row) => row.revokedAt === null);
  expect(live.map((row) => String(row._id))).toEqual([fresh.pass.id]);
  expect(await planOf(t, friend)).toBe("pro");
});

/** The friend's invitation bound from stale proof: the address really moved to the stranger at `handover`. */
const HANDOVER_AGO = 30_000;
const strangerHeldItEarlier = (t: T) => clerkUpdate(t, stranger, [friendEmail], Date.now() - HANDOVER_AGO, "msg_stranger_held_it");

test("a late Clerk event never undoes an admin revoke by bringing back a replaced pass", async () => {
  const t = webhookTest();
  const own = await grant(t, { userId: friend, durationDays: 30 });
  const invitation = await grant(t, { email: friendEmail });
  await holds(t, friend, [friendEmail]);
  expect(await rowOf(t, own.pass.id)).toMatchObject({ revokedReason: "Replaced by this person's other pass" });
  await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: invitation.pass.id, operationId: opId(), expectedRevision: await revisionOf(t, invitation.pass.id) });
  expect(await planOf(t, friend)).toBe("free");
  await strangerHeldItEarlier(t);
  expect(await rowOf(t, own.pass.id)).toMatchObject({ revokedReason: "Replaced by this person's other pass" });
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({ userId: null });
  expect((await rowOf(t, invitation.pass.id))?.revokedAt).not.toBeNull();
  expect(await planOf(t, friend)).toBe("free");
  expect(await planOf(t, stranger)).toBe("free");
});

test("correcting a stale binding brings back an invitation the wrong account's longer pass replaced", async () => {
  const t = webhookTest();
  const longer = await grant(t, { userId: friend, durationDays: 500 });
  const invitation = await grant(t, { email: friendEmail, durationDays: 30 });
  await holds(t, friend, [friendEmail]);
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({ userId: friend, revokedReason: "Replaced by this person's other pass" });
  await strangerHeldItEarlier(t);
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({ userId: stranger, revokedAt: null, revokedReason: null });
  expect(await rowOf(t, longer.pass.id)).toMatchObject({ userId: friend, revokedAt: null });
  expect(await planOf(t, stranger)).toBe("pro");
  expect(await planOf(t, friend)).toBe("pro");
});

test("a stale binding erased with a deleted account still reaches the address's real owner", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const given = await grant(t, { email: friendEmail });
  expect(given.pass.userId).toBe(friend);
  await signedDelete(t, friend);
  const [erased] = await passRows(t);
  expect(erased).toMatchObject({ userId: null, email: null });
  const bindings = await t.run((ctx) => ctx.db.query("proPassEmailBindings").collect());
  expect(JSON.stringify(bindings)).not.toContain(friend);
  expect(JSON.stringify(bindings)).not.toContain(friendEmail);
  await strangerHeldItEarlier(t);
  expect(await rowOf(t, String(erased._id))).toMatchObject({ userId: stranger, revokedAt: null, expiresAt: given.pass.expiresAt });
  expect(await planOf(t, stranger)).toBe("pro");
});

test("an explicit account grant settles a provisional binding, so a late event cannot detach it", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const byEmail = await grant(t, { email: friendEmail, durationDays: 30 });
  const byAccount = await grant(t, { userId: friend, durationDays: 30 });
  expect(byAccount).toMatchObject({ action: "extend", pass: { id: byEmail.pass.id } });
  await strangerHeldItEarlier(t);
  expect(await rowOf(t, byEmail.pass.id)).toMatchObject({ userId: friend, revokedAt: null });
  expect(await planOf(t, friend)).toBe("pro");
});

test("an email grant that renewed the wrong account's pass from stale proof is moved to the real owner", async () => {
  const t = webhookTest();
  const own = await grant(t, { userId: friend, durationDays: 30 });
  await holds(t, friend, [friendEmail]);
  const operationId = "test-op-stale-renewal";
  const renewed = await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, durationDays: 30, operationId });
  expect(renewed).toMatchObject({ action: "extend", pass: { id: own.pass.id, expiresAt: T0 + 60 * DAY_MS } });
  await strangerHeldItEarlier(t);
  // The friend keeps only their own 30 days; the stranger gets the 30 days the email grant gave.
  expect(await rowOf(t, own.pass.id)).toMatchObject({ userId: friend, expiresAt: T0 + 30 * DAY_MS, revokedAt: null });
  const strangers = (await passRows(t)).filter((row) => row.userId === stranger);
  expect(strangers).toHaveLength(1);
  expect(strangers[0]).toMatchObject({ email: friendEmail, revokedAt: null, expiresAt: T0 + 30 * DAY_MS });
  expect(await planOf(t, stranger)).toBe("pro");
  // A retry of that grant returns the pass that now carries it.
  expect(await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, durationDays: 30, operationId }))
    .toMatchObject({ action: "create", pass: { id: String(strangers[0]._id) } });
});

test("an operation id is bound to its exact request, for grants and row actions alike", async () => {
  const t = setup();
  const operationId = "test-op-note";
  await as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, operationId });
  // Clearing the note is a different request from leaving it out.
  await expect(as(t, admin).mutation(api.proPasses.grantFriendProPass, { email: friendEmail, note: null, operationId }))
    .rejects.toMatchObject({ data: { code: "operation_reused" } });
  const given = await grant(t, { userId: friend, durationDays: 30 });
  const rowOp = "test-op-row";
  const extended = await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: rowOp, expectedRevision: given.pass.revision });
  const changedRequests = [
    as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: given.pass.id, operationId: rowOp, expectedRevision: extended.pass.revision }),
    as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: rowOp, expectedRevision: extended.pass.revision, extraDays: 10 }),
    as(t, admin).mutation(api.proPasses.regrantFriendProPass, { passId: given.pass.id, operationId: rowOp, expectedRevision: extended.pass.revision }),
    as(t, admin).mutation(api.proPasses.grantFriendProPass, { userId: friend, operationId: rowOp }),
  ];
  for (const call of changedRequests) await expect(call).rejects.toMatchObject({ data: { code: "operation_reused" } });
  expect(await as(t, admin).mutation(api.proPasses.extendFriendProPass, { passId: given.pass.id, operationId: rowOp, expectedRevision: given.pass.revision }))
    .toMatchObject({ action: "extend", pass: { expiresAt: extended.pass.expiresAt } });
  expect(await rowOf(t, given.pass.id)).toMatchObject({ revokedAt: null, expiresAt: extended.pass.expiresAt });
});

test("an account made before the Clerk webhook claims its invitation by reading its own Clerk account", async () => {
  const t = webhookTest();
  const invitation = await grant(t, { email: friendEmail });
  const calls: string[] = [];
  const clerkSays = (addresses: unknown[]) => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ id: friend, email_addresses: addresses }), { status: 200 });
  }));
  try {
    // No key on the deployment: nothing is read, and the invitation keeps waiting.
    clerkSays([verifiedAddress(friendEmail)]);
    expect(await verified(t, friend).action(api.proPasses.claimEmailProPassFromClerk, {})).toEqual({ claimed: false });
    expect(calls).toEqual([]);
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_synthetic");
    // Clerk shows the address unverified: nothing binds, and Clerk is not asked again for a while.
    clerkSays([verifiedAddress(friendEmail, "unverified")]);
    expect(await verified(t, friend).action(api.proPasses.claimEmailProPassFromClerk, {})).toEqual({ claimed: false });
    expect(await verified(t, friend).action(api.proPasses.claimEmailProPassFromClerk, {})).toEqual({ claimed: false });
    expect(calls).toEqual([`https://api.clerk.com/v1/users/${friend}`]);
    // Later Clerk shows it verified: the invitation binds to this account only.
    vi.setSystemTime(Date.now() + 11 * 60_000);
    clerkSays([verifiedAddress(friendEmail)]);
    expect(await verified(t, friend).action(api.proPasses.claimEmailProPassFromClerk, {})).toEqual({ claimed: true });
    expect(await rowOf(t, invitation.pass.id)).toMatchObject({ userId: friend });
    expect(await planOf(t, friend)).toBe("pro");
    // Another account with the same session email claim gets nothing.
    expect(await verified(t, stranger).action(api.proPasses.claimEmailProPassFromClerk, {})).toEqual({ claimed: false });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an email grant renewing a pass for the same email from stale proof is taken back by the late removal", async () => {
  const t = webhookTest();
  await holds(t, friend, [friendEmail]);
  const bound = await grant(t, { userId: friend, email: friendEmail, durationDays: 30 });
  expect(bound.pass).toMatchObject({ userId: friend, email: friendEmail });
  // The friend gave the address up 30s ago; Clerk has not delivered that yet.
  const renewed = await grant(t, { email: friendEmail, durationDays: 30 });
  expect(renewed).toMatchObject({ action: "extend", pass: { id: bound.pass.id, expiresAt: T0 + 60 * DAY_MS } });
  await clerkUpdate(t, friend, [], Date.now() - HANDOVER_AGO, "msg_late_removal_same_email");
  expect(await rowOf(t, bound.pass.id)).toMatchObject({ userId: friend, expiresAt: T0 + 30 * DAY_MS });
  // The renewal's 30 days wait for whoever holds the address next.
  const waiting = (await passRows(t)).filter((row) => row.userId === null && row.revokedAt === null);
  expect(waiting).toHaveLength(1);
  expect(waiting[0]).toMatchObject({ email: friendEmail, expiresAt: T0 + 30 * DAY_MS, note: null });
});

test("undoing a stale renewal gives the account its own note back and the real owner the grant's note", async () => {
  const t = webhookTest();
  const own = await grant(t, { userId: friend, durationDays: 30, note: "Friend's own note" });
  await holds(t, friend, [friendEmail]);
  const renewed = await grant(t, { email: friendEmail, durationDays: 30, note: "For the address's owner" });
  expect(await rowOf(t, renewed.pass.id)).toMatchObject({ note: "For the address's owner" });
  await strangerHeldItEarlier(t);
  expect(await rowOf(t, own.pass.id)).toMatchObject({ userId: friend, note: "Friend's own note", durationDays: 30, expiresAt: T0 + 30 * DAY_MS });
  const strangers = (await passRows(t)).filter((row) => row.userId === stranger);
  expect(strangers).toHaveLength(1);
  expect(strangers[0]).toMatchObject({ note: "For the address's owner", email: friendEmail });
});

test("an exact retry of Give Pro again returns what it did even after another live pass appears", async () => {
  const t = setup();
  const given = await grant(t, { userId: friend, durationDays: 30 });
  const revoked = await as(t, admin).mutation(api.proPasses.revokeFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: given.pass.revision });
  const retryId = opId();
  const again = await as(t, admin).mutation(api.proPasses.regrantFriendProPass, { passId: given.pass.id, operationId: retryId, expectedRevision: revoked.pass.revision });
  expect(again.action).toBe("regrant");
  await t.run((ctx) => ctx.db.insert("proPasses", rawPass({ email: null, userId: friend, grantedAt: T0, expiresAt: T0 + DAY_MS })));
  expect(await as(t, admin).mutation(api.proPasses.regrantFriendProPass, { passId: given.pass.id, operationId: retryId, expectedRevision: revoked.pass.revision }))
    .toMatchObject({ action: "regrant", pass: { id: given.pass.id } });
  // A new request is still refused while another live pass exists.
  await expect(as(t, admin).mutation(api.proPasses.regrantFriendProPass, { passId: given.pass.id, operationId: opId(), expectedRevision: again.pass.revision }))
    .rejects.toMatchObject({ data: { code: "already_live" } });
});


test("admin list and count accept 254 characters and refuse longer searches", async () => {
  const operator = as(setup(), admin);
  const search = "x".repeat(254);
  for (const query of [
    (text: string) => operator.query(api.proPasses.listProPasses, { paginationOpts: page, search: text }),
    (text: string) => operator.query(api.proPasses.countProPasses, { search: text }),
  ]) {
    await expect(query(search)).resolves.toBeDefined();
    await expect(query(search + " ")).rejects.toMatchObject({ data: { code: "invalid_search" } });
  }
});

test("an explicit grant folds an invitation, and erasure removes both passes' receipts", async () => {
  const t = webhookTest();
  const operator = as(t, admin);
  const invitation = await grant(t, { email: friendEmail, durationDays: 30 });
  const existing = await grant(t, { userId: friend, durationDays: 60 });
  // Operation ids can contain identifying text. Only their opaque keys are stored in receipts.
  const args = { userId: friend, email: friendEmail, note: "Private grant note", operationId: "private.person.name" };
  const merged = await operator.mutation(api.proPasses.grantFriendProPass, args);
  expect(merged.pass.id).toBe(existing.pass.id);
  expect(await rowOf(t, invitation.pass.id)).toMatchObject({
    foldedIntoPassId: existing.pass.id, revokedReason: PRO_PASS_MERGED_REASON, userId: friend,
  });
  const receipts = () => t.run((ctx) => ctx.db.query("proPassReceipts").collect());
  expect(await receipts()).toHaveLength(3);
  const replay = await operator.mutation(api.proPasses.grantFriendProPass, args);
  expect(replay).toEqual(merged);
  expect(await receipts()).toHaveLength(3);
  for (const pii of [friendEmail, friend, admin, args.note, args.operationId]) {
    expect(JSON.stringify({ receipts: await receipts(), audit: await auditRows(t) })).not.toContain(pii);
  }

  await expect(operator.mutation(api.proPasses.regrantFriendProPass, {
    passId: invitation.pass.id, operationId: opId(), expectedRevision: await revisionOf(t, invitation.pass.id),
  })).rejects.toMatchObject({ data: { code: "consolidated" } });

  // Free text matching the merge reason must never mark a manual revoke as consolidated.
  await operator.mutation(api.proPasses.revokeFriendProPass, {
    passId: merged.pass.id, operationId: opId(), expectedRevision: merged.pass.revision, reason: PRO_PASS_MERGED_REASON,
  });
  expect(await rowOf(t, merged.pass.id)).toMatchObject({ foldedIntoPassId: null });
  expect(await signedDelete(t, friend)).toMatchObject({ status: 200 });
  expect(await receipts()).toEqual([]);
  expect(JSON.stringify({ passes: await passRows(t), audit: await auditRows(t) })).not.toContain(invitation.pass.id);
  expect(JSON.stringify({ passes: await passRows(t), audit: await auditRows(t) })).not.toContain(existing.pass.id);
  expect(JSON.stringify(await passRows(t))).not.toContain(friendEmail);
  await expect(operator.mutation(api.proPasses.grantFriendProPass, {
    email: friendEmail, note: args.note, operationId: args.operationId,
  })).rejects.toMatchObject({ data: { code: "operation_retired" } });
});
