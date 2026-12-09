/**
 * Friend and tester Pro passes for Family History: the admin card's functions,
 * the sign-in claim and the account-deletion erasure. No billing, checkout or
 * paid plan anywhere: a pass is complimentary Pro storage for a set time.
 *
 * Admin gate: the same one as the rest of the Convex control plane. A website
 * person session (never an AI/OAuth identity) whose Clerk subject is in
 * TRUST_BOUNDARY_SUPER_ADMIN_IDS on the deployment. Never an argument, a client
 * flag or an email claim. Every admin function checks it before reading any
 * argument or row and refuses `not_admin` otherwise.
 *
 * Audit rows name the pass id and the action only. Recipient emails, notes and
 * recipients' Clerk ids never reach `usageLimitAudit` (claims are recorded as a
 * system actor), and no non-admin function returns them.
 */
import { ConvexError, v } from "convex/values";
import { mutationGeneric, queryGeneric } from "convex/server";
import type { DataModel, Doc } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { authorizeTenantMutation, requireTrustBoundarySuperAdmin, requireWebsitePerson } from "./access";
import {
  estimateProPassDocBytes,
  PRO_PASS_COUNT_BYTE_BUDGET,
  PRO_PASS_COUNT_SCAN_LIMIT,
  proPassAdminHandlers,
  type CountProPassesResult,
} from "./lib/usageLimits/proPassConvex";
import { countProPassRows, matchesProPassFilter, matchesProPassSearch, toProPassAdminRow } from "./lib/usageLimits/proPassAdmin";
import {
  DAY_MS,
  isProPassActive,
  normalizeProPassEmail,
  normalizeProPassUserId,
  PRO_PASS_EXPIRING_SOON_DAYS,
} from "./lib/usageLimits/proPasses";
import { internal } from "./_generated/api";
import {
  applyProPassClerkSnapshot,
  attachEmailInvitations,
  bindHeldProPasses,
  liveBoundProPassesAfter,
  proPassRequestHash,
  proPassRevokeCutoff,
  currentProPassEmailHolder,
  isDeletedProPassAccount,
  isRetiredProPassOperation,
  PRO_PASS_CLERK_EMAIL_LIMIT,
  PRO_PASS_DELETED_ACCOUNT,
  proPassAccountDeletedAt,
  proPassAccountHash,
  proPassEmailHash,
  proPassOperationHash,
  proPassStartedAt,
  toStoredProPass,
  verifiedWebsitePerson,
} from "./lib/proPassAccess";

const AUDIT_REASON = "Complimentary friend or tester Pro pass";
/** Who a claim is recorded as in the audit: never the recipient's own Clerk id. */
const CLAIM_ACTOR = "system:email-claim";

/**
 * The Convex control-plane admin, or a throw. A deleted admin account is
 * refused even while its sign-in token is still valid, so it can never read
 * passes again or write its id back after erasure.
 */
export async function requireProPassAdmin(ctx: Pick<QueryCtx, "auth" | "db">): Promise<string> {
  const subject = (await requireWebsitePerson(ctx)).subject;
  requireTrustBoundarySuperAdmin(subject);
  if (await isDeletedProPassAccount(ctx, normalizeProPassUserId(subject))) throw new Error("Deleted account");
  return subject;
}

async function auditPass(ctx: MutationCtx, row: { at: number; actor: string; passId: string; action: string }) {
  await ctx.db.insert("usageLimitAudit", {
    at: row.at,
    actor: row.actor,
    target: row.passId,
    field: "proPass",
    after: row.action,
    reason: AUDIT_REASON,
  });
}

/** What the kit's last write in this transaction replaced (null for a new pass), read back by the grant wrapper. */
const lastWriteBefore = new WeakMap<object, { userId: string | null } | null>();

const adminOptions = {
  requireAdmin: requireProPassAdmin,
  // The grant wrapper resolves the account first: the email's current holder,
  // or the admin's explicit account id (refused if another account holds the
  // email). So the email's invitation is renewed onto that account, never
  // left unbound beside it.
  userOwnsVerifiedEmail: async (ctx: MutationCtx, userId: string, email: string) => {
    const holder = await currentProPassEmailHolder(ctx, await proPassEmailHash(email));
    return holder === null || holder === userId;
  },
  // Read the clock on every call (the kit's default captures Date.now once, when the module loads).
  now: () => Date.now(),
  audit: async (ctx: MutationCtx, entry: { at: number; actor: string; passId: string; action: string; before: { userId: string | null } | null }) => {
    lastWriteBefore.set(ctx, entry.before ? { userId: entry.before.userId } : null);
    await auditPass(ctx, { at: entry.at, actor: entry.actor, passId: entry.passId, action: entry.action });
  },
};
const handlers = proPassAdminHandlers<DataModel>(adminOptions);

const refuse = (code: string, message: string) => new ConvexError({ code, message });

/** The admin check, before any argument or row is read; refuses `not_admin` like the shared kit. */
async function requireAdminOrRefuse(ctx: Pick<QueryCtx, "auth" | "db">): Promise<void> {
  let subject: string | null = null;
  try {
    subject = normalizeProPassUserId(await requireProPassAdmin(ctx));
  } catch {
    subject = null;
  }
  if (!subject) throw refuse("not_admin", "Only an admin can manage Pro passes");
}

const accountDeleted = () =>
  refuse("account_deleted", "That account was deleted, so it cannot be given Pro again. Grant a new pass by email instead.");

const filterValidator = v.union(
  v.literal("all"), v.literal("live"), v.literal("active"), v.literal("expiring_soon"), v.literal("expired"), v.literal("revoked"),
);
const optionalText = v.optional(v.union(v.string(), v.null()));
const rowArgs = { passId: v.string(), operationId: v.string(), expectedRevision: v.string() };
const MAX_SEARCH_LENGTH = 200;

/**
 * One page, newest grant first, without erased passes (nothing to show or do
 * for them; their dates stay only for the audit trail). Takes only `numItems` and `cursor`: never an
 * `endCursor` range (or any other paging option), so every page stays inside
 * the shared kit's row and byte budgets. Registered with the generic builder,
 * like the kit's own functions; the admin check runs first on every call.
 */
export const listProPasses = queryGeneric({
  args: {
    paginationOpts: v.object({ numItems: v.number(), cursor: v.union(v.string(), v.null()) }),
    status: v.optional(filterValidator),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    const result = await handlers.list(ctx, {
      paginationOpts: { numItems: args.paginationOpts.numItems, cursor: args.paginationOpts.cursor },
      ...(args.status !== undefined ? { status: args.status } : {}),
      ...(args.search !== undefined ? { search: args.search } : {}),
    });
    // An erased pass (its account was deleted) names no one and allows no action, so the card never shows it.
    return { ...result, page: result.page.filter((row) => !isErasedProPass(row)) };
  },
});

/**
 * The status chips and the matching total, within the same row and byte
 * budgets as the shared kit. With a search, every chip counts only the passes
 * that match the search, so the chips never contradict an empty result.
 * `nextStatusChangeAt` is the next moment any counted live pass turns
 * "expiring soon" or ends (whatever filter is shown), so an open card can
 * re-read itself then and its Expired view and chips stay current.
 */
export const countProPasses = queryGeneric({
  args: { status: v.optional(filterValidator), search: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CountProPassesResult & { nextStatusChangeAt: number | null }> => {
    await requireAdminOrRefuse(ctx);
    const now = Date.now();
    const status = args.status ?? "all";
    const search = (args.search ?? "").slice(0, MAX_SEARCH_LENGTH);
    const rows = [];
    let bytes = 0;
    let cappedBy: "rows" | "bytes" | null = null;
    let scanned = 0;
    for await (const doc of ctx.db.query("proPasses")) {
      if (scanned === PRO_PASS_COUNT_SCAN_LIMIT) { cappedBy = "rows"; break; }
      scanned += 1;
      bytes += estimateProPassDocBytes(doc);
      if (bytes > PRO_PASS_COUNT_BYTE_BUDGET) { cappedBy = "bytes"; break; }
      if (!isErasedProPass(doc)) rows.push(toProPassAdminRow(toStoredProPass(doc), now));
    }
    const matching = rows.filter((row) => matchesProPassSearch(row, search));
    const exact = cappedBy === null;
    let nextStatusChangeAt: number | null = null;
    for (const row of rows) {
      if (row.status !== "active" && row.status !== "expiring_soon") continue;
      for (const boundary of [row.expiresAt - PRO_PASS_EXPIRING_SOON_DAYS * DAY_MS, row.expiresAt]) {
        if (boundary > now && (nextStatusChangeAt === null || boundary < nextStatusChangeAt)) nextStatusChangeAt = boundary;
      }
    }
    return {
      nextStatusChangeAt,
      counts: countProPassRows(matching),
      total: matching.filter((row) => matchesProPassFilter(row, status)).length,
      exact,
      truncated: !exact,
      cappedAt: exact ? null : scanned,
      cappedBy,
    };
  },
});

export { PRO_PASS_DELETED_ACCOUNT };
type PassDoc = Doc<"proPasses">;
const REVOKED_WITH_REASON = "Revoked with this person's other pass";
const REPLACED_REASON = "Replaced by this person's other pass";
/** Passes changed per transaction when one person's other passes are revoked or trimmed; the rest continue in a scheduled step. */
export const PRO_PASS_REVOKE_BATCH = 25;

/** An erased pass: it names neither an email nor an account (every other pass names one). */
export const isErasedProPass = (pass: { email: string | null; userId: string | null }) => pass.email === null && pass.userId === null;

/**
 * The account a pass belongs to: its own `userId` when bound (never whoever
 * holds its email now); for an email-only pass, the account signed Clerk
 * events show holds that address now, if any.
 */
async function accountOfPass(ctx: Pick<MutationCtx, "db">, pass: Pick<PassDoc, "userId" | "email">): Promise<string | null> {
  if (pass.userId) return pass.userId;
  return pass.email ? currentProPassEmailHolder(ctx, await proPassEmailHash(pass.email)) : null;
}

/**
 * Up to `limit` OTHER live passes that give the same person Pro as `pass`, in
 * index order: passes bound to its account, and for an email-only pass the
 * other email-only passes for the same address. Reads only as far as needed,
 * through indexes; `keep` skips rows without counting them. A pass bound to
 * someone else is never included.
 */
async function otherLivePasses(
  ctx: Pick<MutationCtx, "db">, pass: Pick<PassDoc, "_id" | "userId" | "email">, now: number, limit: number,
  keep: (row: PassDoc) => boolean = () => true,
): Promise<PassDoc[]> {
  const found: PassDoc[] = [];
  const take = (row: PassDoc) => {
    if (String(row._id) !== String(pass._id) && isProPassActive(row, now) && keep(row)) found.push(row);
    return found.length >= limit;
  };
  const account = await accountOfPass(ctx, pass);
  if (account) {
    const bound = ctx.db
      .query("proPasses")
      .withIndex("by_userId_revokedAt_expiresAt", (q) => q.eq("userId", account).eq("revokedAt", null).gt("expiresAt", now))
      .order("desc");
    for await (const row of bound) if (take(row)) return found;
  }
  if (!pass.userId && pass.email) {
    const sameEmail = ctx.db
      .query("proPasses")
      .withIndex("by_email_userId_revokedAt_expiresAt", (q) => q.eq("email", pass.email).eq("userId", null).eq("revokedAt", null).gt("expiresAt", now));
    for await (const row of sameEmail) if (take(row)) return found;
  }
  return found;
}

const alreadyLive = () => refuse("already_live", "This person already has a live pass. Use +1 year on that one instead.");

/** The admin id to write on a row now: "deleted-account" once that admin's account is deleted. */
async function actorNow(ctx: Pick<MutationCtx, "db">, actor: string): Promise<string> {
  return actor.startsWith("system:") || !(await isDeletedProPassAccount(ctx, actor)) ? actor : PRO_PASS_DELETED_ACCOUNT;
}

/**
 * Leave exactly one live pass on an account: the one that ends last (so the
 * account's Pro never drops). While a revoke cut-off is active, only passes
 * given or renewed after it can win or be replaced here (the revoke's own
 * steps end the older ones), so an older pass that no longer counts can never
 * push out a fresh one. Up to PRO_PASS_REVOKE_BATCH others are revoked here
 * and the rest in scheduled steps; the kept pass is the one every entitlement
 * read finds, so nothing changes for the person meanwhile. Returns the ids
 * revoked in this transaction.
 */
async function trimLivePasses(ctx: MutationCtx, userId: string, now: number, actor: string): Promise<string[]> {
  const cutoff = await proPassRevokeCutoff(ctx, await proPassAccountHash(userId));
  const live = cutoff === null
    ? await ctx.db
      .query("proPasses")
      .withIndex("by_userId_revokedAt_expiresAt", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("expiresAt", now))
      .order("desc")
      .take(PRO_PASS_REVOKE_BATCH + 2)
    : (await liveBoundProPassesAfter(ctx, userId, now, cutoff)).slice(0, PRO_PASS_REVOKE_BATCH + 2);
  const replaced: string[] = [];
  for (const extra of live.slice(1, PRO_PASS_REVOKE_BATCH + 1)) {
    await ctx.db.patch(extra._id, { revokedAt: now, revokedReason: REPLACED_REASON });
    await auditPass(ctx, { at: now, actor: await actorNow(ctx, actor), passId: String(extra._id), action: "replace" });
    replaced.push(String(extra._id));
  }
  if (live.length > PRO_PASS_REVOKE_BATCH + 1) await ctx.scheduler.runAfter(0, internal.proPasses.trimProPassesStep, { userId, actor });
  return replaced;
}

export const trimProPassesStep = internalMutation({
  args: { userId: v.string(), actor: v.string() },
  handler: async (ctx, args) => {
    if (await isDeletedProPassAccount(ctx, args.userId)) return;
    await trimLivePasses(ctx, args.userId, Date.now(), args.actor);
  },
});

/** Remember bindings made because Clerk showed the account held the address, so a later event can undo a stale one. */
async function recordBindings(ctx: MutationCtx, userId: string, bound: readonly { passId: string; emailHash: string }[], replaced: string[], now: number) {
  for (const { passId, emailHash } of bound) {
    await ctx.db.insert("proPassEmailBindings", { passId, userId, emailHash, boundAt: now, replaced });
  }
}

/** Bind passes for addresses the account holds now, audit each as a system claim, leave one live pass, and record each binding. */
async function bindAndTrim(ctx: MutationCtx, userId: string, emails: readonly string[], now: number): Promise<number> {
  const bound = await bindHeldProPasses(ctx, userId, emails, now);
  if (!bound.length) return 0;
  for (const { passId } of bound) await auditPass(ctx, { at: now, actor: CLAIM_ACTOR, passId, action: "claim" });
  await recordBindings(ctx, userId, bound, await trimLivePasses(ctx, userId, now, CLAIM_ACTOR), now);
  return bound.length;
}

/**
 * Undo a binding that later signed Clerk events show was stale (the account
 * had already given the address up, or another account held it): the pass
 * becomes an invitation again, the passes the binding replaced come back, the
 * account keeps one live pass, and the pass is bound to whoever holds its
 * address now, if anyone.
 */
async function undoBinding(ctx: MutationCtx, binding: Doc<"proPassEmailBindings">, now: number) {
  await ctx.db.delete(binding._id);
  const id = ctx.db.normalizeId("proPasses", binding.passId);
  const pass = id ? await ctx.db.get(id) : null;
  if (!pass || pass.userId !== binding.userId) return;
  await ctx.db.patch(pass._id, { userId: null });
  await auditPass(ctx, { at: now, actor: CLAIM_ACTOR, passId: binding.passId, action: "unbind" });
  for (const replacedId of binding.replaced) {
    const otherId = ctx.db.normalizeId("proPasses", replacedId);
    const other = otherId ? await ctx.db.get(otherId) : null;
    if (!other || other.userId !== binding.userId || other.revokedReason !== REPLACED_REASON || other.revokedAt !== binding.boundAt) continue;
    await ctx.db.patch(other._id, { revokedAt: null, revokedReason: null });
    await auditPass(ctx, { at: now, actor: CLAIM_ACTOR, passId: replacedId, action: "restore" });
  }
  await trimLivePasses(ctx, binding.userId, now, CLAIM_ACTOR);
  if (pass.email && isProPassActive(pass, now)) {
    const holder = await currentProPassEmailHolder(ctx, await proPassEmailHash(pass.email));
    if (holder) await bindAndTrim(ctx, holder, [pass.email], now);
  }
}

/**
 * Reconcile bindings against a newly applied Clerk snapshot of `userId` at
 * Clerk's time `at`: a binding of this account to an address it gave up at
 * `at`, made after then, was stale; and a binding of another account to an
 * address this account held at `at`, made after then, was stale unless that
 * account proved the address after `at` too.
 */
async function reconcileBindings(ctx: MutationCtx, userId: string, snapshot: { held: string[]; removed: string[] }, at: number, now: number) {
  for (const emailHash of snapshot.removed) {
    const mine = await ctx.db
      .query("proPassEmailBindings")
      .withIndex("by_userId_emailHash", (q) => q.eq("userId", userId).eq("emailHash", emailHash))
      .collect();
    for (const binding of mine) if (binding.boundAt > at) await undoBinding(ctx, binding, now);
  }
  for (const emailHash of snapshot.held) {
    const later = await ctx.db
      .query("proPassEmailBindings")
      .withIndex("by_emailHash_boundAt", (q) => q.eq("emailHash", emailHash).gt("boundAt", at))
      .collect();
    for (const binding of later) {
      if (binding.userId === userId) continue;
      const proof = await ctx.db
        .query("proPassEmailOwners")
        .withIndex("by_emailHash_userId", (q) => q.eq("emailHash", emailHash).eq("userId", binding.userId))
        .first();
      if (!proof || proof.verifiedAt <= at) await undoBinding(ctx, binding, now);
    }
  }
}

/**
 * After a grant, +1 year or "Give Pro again": an email-only pass that is live
 * and whose address an account holds now is bound to that account at once
 * (never left as a second, unbound pass for a known person), and the account
 * keeps one live pass.
 */
async function settlePass(ctx: MutationCtx, passId: string, actor: string) {
  const id = ctx.db.normalizeId("proPasses", passId);
  const pass = id ? await ctx.db.get(id) : null;
  const now = Date.now();
  if (!pass || !isProPassActive(pass, now)) return;
  if (pass.userId) {
    await trimLivePasses(ctx, pass.userId, now, actor);
    return;
  }
  const holder = pass.email ? await currentProPassEmailHolder(ctx, await proPassEmailHash(pass.email)) : null;
  if (holder && pass.email) await bindAndTrim(ctx, holder, [pass.email], now);
}

type GrantResult = Awaited<ReturnType<typeof handlers.grant>>;
const GRANT_ACTIONS = new Set(["create", "extend", "regrant"]);

/**
 * The kit's grant, for ONE person. The account is resolved first, in this
 * transaction: the admin's explicit account id (refused if signed Clerk events
 * show another account holds the email), or else the account that holds the
 * email now. So a grant by account id and a grant by that account's email
 * renew the same live pass, and an explicit account id always gets the pass:
 * the email's invitation is bound to it, never renewed unbound beside it.
 * A binding made only because Clerk showed the holder is recorded, so a later
 * Clerk event can undo it if it turns out stale.
 *
 * Refuses a deleted account (it never gets Pro again) and the replay of any
 * grant whose pass was erased, however old. Every grant's operation id is kept
 * as a hash with the pass it made, what it did, and a hash of the request: a
 * retry of the same request returns the pass and the original action; the
 * same id with a different request is refused (`operation_reused`).
 */
export const grantFriendProPass = mutationGeneric({
  args: { email: optionalText, userId: optionalText, durationDays: v.optional(v.number()), note: optionalText, operationId: v.string() },
  handler: async (ctx, args): Promise<GrantResult> => {
    await requireAdminOrRefuse(ctx);
    const userId = normalizeProPassUserId(args.userId);
    if (await isDeletedProPassAccount(ctx, userId)) throw accountDeleted();
    const retired = () => refuse("operation_retired", "That grant was for an account that has since been deleted. Start a new grant.");
    if (await isRetiredProPassOperation(ctx, args.operationId)) throw retired();
    const email = normalizeProPassEmail(args.email);
    const operationHash = await proPassOperationHash(args.operationId);
    const requestHash = await proPassRequestHash(JSON.stringify([email, userId, args.durationDays ?? null, args.note ?? null]));
    const known = await ctx.db.query("proPassGrantOperations").withIndex("by_operationHash", (q) => q.eq("operationHash", operationHash)).first();
    if (known) {
      if (known.requestHash !== undefined && known.requestHash !== requestHash) {
        throw refuse("operation_reused", "That request id was already used for a different grant. Start a new grant.");
      }
      const id = ctx.db.normalizeId("proPasses", known.passId);
      const made = id ? await ctx.db.get(id) : null;
      if (!made) throw retired();
      const action = (known.action !== undefined && GRANT_ACTIONS.has(known.action) ? known.action : "unchanged") as GrantResult["action"];
      return { action, pass: toProPassAdminRow(toStoredProPass(made), Date.now()) };
    }
    const emailHash = email ? await proPassEmailHash(email) : null;
    const holder = emailHash ? await currentProPassEmailHolder(ctx, emailHash) : null;
    if (userId && holder && holder !== userId) {
      throw refuse("identity_conflict", "That email belongs to a different account. Leave the user id empty, or use that account's id.");
    }
    const account = userId ?? holder;
    lastWriteBefore.delete(ctx);
    const result = await handlers.grant(ctx, { ...args, ...(account ? { userId: account } : {}) });
    if (result.action === "unchanged") return result;
    await ctx.db.insert("proPassGrantOperations", { operationHash, passId: result.pass.id, at: Date.now(), requestHash, action: result.action });
    const actor = await requireProPassAdmin(ctx);
    const now = Date.now();
    const before = lastWriteBefore.get(ctx);
    lastWriteBefore.delete(ctx);
    if (userId && email) {
      // Explicit: every live invitation for this email belongs to this account too.
      for (const passId of await attachEmailInvitations(ctx, userId, email, now)) {
        await auditPass(ctx, { at: now, actor, passId, action: "bind" });
      }
      await trimLivePasses(ctx, userId, now, actor);
    } else if (!userId && holder && emailHash && result.pass.userId === holder && (before === null || before?.userId === null)) {
      // Bound only because Clerk shows the holder: recorded so a stale binding can be undone.
      await recordBindings(ctx, holder, [{ passId: result.pass.id, emailHash }], await trimLivePasses(ctx, holder, now, actor), now);
    } else {
      await settlePass(ctx, result.pass.id, actor);
    }
    return result;
  },
});

/**
 * The kit's +1 year, refusing a pass of a deleted account, and refusing to
 * bring an ended pass back while the same person has another live pass.
 */
export const extendFriendProPass = mutationGeneric({
  args: { ...rowArgs, extraDays: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    const id = ctx.db.normalizeId("proPasses", args.passId);
    const pass = id ? await ctx.db.get(id) : null;
    const now = Date.now();
    if (pass) {
      if (isErasedProPass(pass) || (await isDeletedProPassAccount(ctx, pass.userId))) throw accountDeleted();
      if (!isProPassActive(pass, now) && (await otherLivePasses(ctx, pass, now, 1)).length) throw alreadyLive();
    }
    const result = await handlers.extend(ctx, args);
    if (result.action !== "unchanged") await settlePass(ctx, result.pass.id, await requireProPassAdmin(ctx));
    return result;
  },
});

/**
 * The kit's revoke, and every other live pass that gives the same person Pro
 * (say an unclaimed email pass next to an account-id pass), so one revoke
 * always ends Pro. Up to PRO_PASS_REVOKE_BATCH are revoked in this
 * transaction; if more remain, a cut-off recorded here stops every pass that
 * started before now from counting at once, and scheduled steps revoke the rest.
 */
export const revokeFriendProPass = mutationGeneric({
  args: { ...rowArgs, reason: optionalText },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    const id = ctx.db.normalizeId("proPasses", args.passId);
    const before = id ? await ctx.db.get(id) : null;
    const result = await handlers.revoke(ctx, args);
    if (result.action === "revoke" && before) {
      const now = Date.now();
      const actor = await requireProPassAdmin(ctx);
      const account = await accountOfPass(ctx, before);
      await revokeOthers(ctx, before, account, now, actor);
    }
    return result;
  },
});

async function revokeOthers(ctx: MutationCtx, pass: PassDoc, account: string | null, through: number, actor: string) {
  const now = Date.now();
  const startedBefore = (row: PassDoc) => proPassStartedAt(row) <= through;
  const others = await otherLivePasses(ctx, pass, now, PRO_PASS_REVOKE_BATCH + 1, startedBefore);
  const by = await actorNow(ctx, actor);
  for (const other of others.slice(0, PRO_PASS_REVOKE_BATCH)) {
    await ctx.db.patch(other._id, { revokedAt: now, revokedReason: REVOKED_WITH_REASON });
    await auditPass(ctx, { at: now, actor: by, passId: String(other._id), action: "revoke" });
  }
  const userIdHash = account ? await proPassAccountHash(account) : null;
  const cutoff = userIdHash ? await ctx.db.query("proPassRevokeCutoffs").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first() : null;
  if (others.length > PRO_PASS_REVOKE_BATCH) {
    if (userIdHash && !cutoff) await ctx.db.insert("proPassRevokeCutoffs", { userIdHash, revokedThrough: through });
    else if (cutoff && cutoff.revokedThrough < through) await ctx.db.patch(cutoff._id, { revokedThrough: through });
    await ctx.scheduler.runAfter(0, internal.proPasses.revokeProPassesStep, { passId: String(pass._id), through, actor });
  } else if (cutoff && cutoff.revokedThrough <= through) {
    await ctx.db.delete(cutoff._id);
  }
}

/** A scheduled step of a revoke: the next batch of the same person's passes that started before it. */
export const revokeProPassesStep = internalMutation({
  args: { passId: v.string(), through: v.number(), actor: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("proPasses", args.passId);
    const pass = id ? await ctx.db.get(id) : null;
    // An erased pass: its account was deleted, which ends every pass at once.
    if (!pass || isErasedProPass(pass)) return;
    await revokeOthers(ctx, pass, await accountOfPass(ctx, pass), args.through, args.actor);
  },
});

/**
 * The kit's "Give Pro again", refusing an erased pass or one whose account was
 * deleted, and a pass whose person already has another live pass (so there
 * are never two, and revoking one always ends Pro).
 */
export const regrantFriendProPass = mutationGeneric({
  args: { ...rowArgs, durationDays: v.optional(v.number()), note: optionalText },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    const id = ctx.db.normalizeId("proPasses", args.passId);
    const pass = id ? await ctx.db.get(id) : null;
    // A missing pass falls through to the kit's own `not_found`.
    if (pass) {
      if (isErasedProPass(pass) || (await isDeletedProPassAccount(ctx, pass.userId))) throw accountDeleted();
      if ((await otherLivePasses(ctx, pass, Date.now(), 1)).length) throw alreadyLive();
    }
    const result = await handlers.regrant(ctx, args);
    if (result.action !== "unchanged") await settlePass(ctx, result.pass.id, await requireProPassAdmin(ctx));
    return result;
  },
});

/**
 * On the person's own website session: bind the email-only pass for their
 * verified sign-in email to their account, but only if signed Clerk events
 * show their account holds that address right now (checked in this
 * transaction, so an address given up or moved to another account never
 * binds), and never for a deleted account. The token's email claim alone
 * proves nothing and is never recorded. Then the account keeps one live pass.
 * Returns whether a pass was bound; never a pass or email.
 */
export const claimEmailProPass = mutation({
  args: {},
  handler: async (ctx) => {
    // Website person only, and only into the caller's own tenant.
    const subject = (await requireWebsitePerson(ctx)).subject;
    await authorizeTenantMutation(ctx, "proPasses.claimEmailProPass", subject);
    const person = await verifiedWebsitePerson(ctx);
    if (!person) return { claimed: false };
    return { claimed: (await bindAndTrim(ctx, person.userId, [person.email], Date.now())) > 0 };
  },
});

/** How far back a Clerk event time is trusted to order snapshots. */
const CLERK_EVENT_MAX_AGE_MS = 30 * DAY_MS;

/** A Clerk event time we can order by: not in the future, not absurdly old; else null. */
function clerkEventTime(value: number | undefined, now: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= now - CLERK_EVENT_MAX_AGE_MS) return null;
  return Math.min(value, now);
}

/**
 * Signed Clerk `user.created` / `user.updated` at Clerk's event time `eventAt`,
 * with the verified addresses it lists (normalized; never stored or scheduled
 * in the clear). The newest snapshot per account wins: an older one delivered
 * later changes nothing. A newer one records which addresses the account holds
 * now and which it gave up, undoes any binding it shows was stale (see
 * reconcileBindings), then binds the live email-only passes for the addresses
 * it holds to the account, in this same transaction. A deleted
 * account's events change nothing.
 */
export const recordProPassEmailOwnersFromClerk = internalMutation({
  args: { userId: v.string(), emails: v.array(v.string()), eventAt: v.number() },
  handler: async (ctx, args) => {
    const userId = normalizeProPassUserId(args.userId);
    if (!userId) return { recorded: 0, bound: 0 };
    const now = Date.now();
    const at = clerkEventTime(args.eventAt, now);
    if (at === null) return { recorded: 0, bound: 0 };
    const emails = [...new Set(args.emails.map((email) => normalizeProPassEmail(email)).filter((email): email is string => email !== null))]
      .slice(0, PRO_PASS_CLERK_EMAIL_LIMIT);
    const snapshot = await applyProPassClerkSnapshot(ctx, userId, emails, at);
    if (!snapshot) return { recorded: 0, bound: 0 };
    await reconcileBindings(ctx, userId, snapshot, at, now);
    return { recorded: emails.length, bound: await bindAndTrim(ctx, userId, emails, now) };
  },
});

/** Passes erased per step; the rest continue in a scheduled step. */
export const PRO_PASS_REDACTION_BATCH = 25;
/** Email proofs, ledger rows, receipts and admin-id rows handled per step. */
const ERASURE_ROWS_BATCH = 50;
/** Most estimated bytes of audit receipts rewritten per step. */
const ERASURE_BYTES_BUDGET = 256 * 1024;
const DELETION_ACTOR = "system:account-deletion";
/** The only reason an erased pass shows: never the admin's earlier free-text reason. */
export const PRO_PASS_DELETED_REASON = "Account deleted";

const operationIdsOf = (pass: PassDoc): string[] =>
  Array.isArray(pass.appliedOperationIds) ? pass.appliedOperationIds.filter((id): id is string => typeof id === "string") : [];

async function retireOperation(ctx: MutationCtx, operationHash: string, now: number) {
  const known = await ctx.db.query("proPassRetiredOperations").withIndex("by_operationHash", (q) => q.eq("operationHash", operationHash)).first();
  if (!known) await ctx.db.insert("proPassRetiredOperations", { operationHash, retiredAt: now });
}

/**
 * Erase one pass bound to a deleted account. The row is replaced by a fresh
 * copy (new id and creation time) holding only the dates and length, ended,
 * with reason "Account deleted": no email, account id, note, earlier reason or
 * operation ids. Its recent operation ids are retired here; its grant-ledger
 * entries and audit receipts move in scheduled, bounded steps
 * (moveErasedProPassRecords). Until they do, a replayed grant still finds its
 * ledger entry pointing at a pass that no longer exists and is refused.
 */
async function erasePass(ctx: MutationCtx, pass: PassDoc, deletedUserId: string, now: number) {
  if (isErasedProPass(pass)) return false;
  for (const operationId of operationIdsOf(pass)) await retireOperation(ctx, await proPassOperationHash(operationId), now);
  const copy = await ctx.db.insert("proPasses", {
    email: null,
    userId: null,
    grantedAt: pass.grantedAt,
    expiresAt: pass.expiresAt,
    durationDays: pass.durationDays,
    note: null,
    grantedBy: pass.grantedBy === deletedUserId ? PRO_PASS_DELETED_ACCOUNT : pass.grantedBy,
    revokedAt: pass.revokedAt ?? now,
    revokedReason: PRO_PASS_DELETED_REASON,
    lastExtendedAt: pass.lastExtendedAt ?? null,
    appliedOperationIds: [],
  });
  await ctx.db.delete(pass._id);
  for (const binding of await ctx.db.query("proPassEmailBindings").withIndex("by_passId", (q) => q.eq("passId", String(pass._id))).collect()) {
    await ctx.db.delete(binding._id);
  }
  await auditPass(ctx, { at: now, actor: DELETION_ACTOR, passId: String(copy), action: "redact" });
  await ctx.scheduler.runAfter(0, internal.proPasses.moveErasedProPassRecords, {
    oldId: String(pass._id), copyId: String(copy), deletedUserId, stage: "ledger",
  });
  return true;
}

/**
 * Finish erasing one pass, a bounded batch per step: retire and remove its
 * grant-ledger entries, then re-write its audit receipts against the copy (new
 * ids and creation times; a deleted admin's id scrubbed), so nothing still
 * points at the old row.
 */
export const moveErasedProPassRecords = internalMutation({
  args: { oldId: v.string(), copyId: v.string(), deletedUserId: v.string(), stage: v.union(v.literal("ledger"), v.literal("audit")) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const again = (stage: "ledger" | "audit") =>
      ctx.scheduler.runAfter(0, internal.proPasses.moveErasedProPassRecords, { ...args, stage });
    if (args.stage === "ledger") {
      const grants = await ctx.db.query("proPassGrantOperations").withIndex("by_passId", (q) => q.eq("passId", args.oldId)).take(ERASURE_ROWS_BATCH);
      for (const grant of grants) {
        await retireOperation(ctx, grant.operationHash, now);
        await ctx.db.delete(grant._id);
      }
      await again(grants.length === ERASURE_ROWS_BATCH ? "ledger" : "audit");
      return;
    }
    const receipts = await ctx.db.query("usageLimitAudit").withIndex("by_target", (q) => q.eq("target", args.oldId)).take(ERASURE_ROWS_BATCH);
    let bytes = 0;
    let moved = 0;
    for (const receipt of receipts) {
      const { _id, _creationTime, ...row } = receipt;
      bytes += JSON.stringify(row).length * 2;
      if (moved > 0 && bytes > ERASURE_BYTES_BUDGET) break;
      await ctx.db.delete(_id);
      const actor = row.actor === args.deletedUserId ? PRO_PASS_DELETED_ACCOUNT : await actorNow(ctx, row.actor);
      await ctx.db.insert("usageLimitAudit", { ...row, target: args.copyId, actor });
      moved += 1;
    }
    if (moved < receipts.length || receipts.length === ERASURE_ROWS_BATCH) await again("audit");
  },
});

type ErasurePhase = "bound" | "owners" | "operator";

/**
 * When a Clerk account is deleted (the signed `user.deleted` webhook, at
 * Clerk's event time `deletedAt`): remember the account as deleted (by hash),
 * erase every pass attributed to it, and scrub its id wherever it has to stay.
 *
 * Only a pass BOUND to the account is attributed to it: bound on its own
 * verified sign-in or by a signed Clerk event while it held the address, or
 * given to its account id. That binding is durable and is re-read here, in each
 * erasure step's own transaction, so delivery order of earlier webhooks can
 * never make a pass look like someone else's. An email-only pass was never
 * bound to anyone and is not erased.
 *
 * - `bound`: first records the deleted account and when (so no claim, grant,
 *   binding, "Give Pro again", admin call or plan lookup reaches it again, and
 *   Pro ends at once), then erases the passes bound to it, a batch per step.
 * - `owners`: its email proofs become "deleted-account" and are marked given
 *   up at the deletion, so the address no longer resolves to anyone until
 *   another account proves it.
 * - `operator`: if the account was an admin, its id is replaced with
 *   "deleted-account" on the passes it gave, its audit rows and the usage
 *   limit settings it last changed.
 *
 * Bounded: each step handles one batch and schedules the next. Idempotent: a
 * retried or doubled webhook erases nothing twice and writes no second audit row.
 */
export const redactProPassesForDeletedAccount = internalMutation({
  args: {
    userId: v.string(),
    phase: v.optional(v.union(v.literal("bound"), v.literal("owners"), v.literal("operator"))),
    /** Clerk's time for the deletion event (first step only). */
    deletedAt: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ redacted: number; done: boolean }> => {
    const now = Date.now();
    const userId = normalizeProPassUserId(args.userId);
    if (!userId) return { redacted: 0, done: true };
    const phase: ErasurePhase = args.phase ?? "bound";
    const next = (nextPhase: ErasurePhase) =>
      ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, { userId, phase: nextPhase });
    let redacted = 0;

    if (phase === "bound") {
      if ((await proPassAccountDeletedAt(ctx, userId)) === null) {
        const deletedAt = clerkEventTime(args.deletedAt, now) ?? now;
        await ctx.db.insert("proPassDeletedAccounts", { userIdHash: await proPassAccountHash(userId), deletedAt });
      }
      // Each erased copy has no `userId`, so every step simply takes the next batch still bound.
      const rows = await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", userId)).take(PRO_PASS_REDACTION_BATCH);
      for (const row of rows) if (await erasePass(ctx, row, userId, now)) redacted += 1;
      await next(rows.length === PRO_PASS_REDACTION_BATCH ? "bound" : "owners");
      return { redacted, done: false };
    }

    if (phase === "owners") {
      const deletedAt = (await proPassAccountDeletedAt(ctx, userId)) ?? now;
      const owners = await ctx.db.query("proPassEmailOwners").withIndex("by_userId", (q) => q.eq("userId", userId)).take(ERASURE_ROWS_BATCH);
      for (const owner of owners) {
        await ctx.db.patch(owner._id, { userId: PRO_PASS_DELETED_ACCOUNT, removedAt: owner.removedAt ?? Math.max(deletedAt, owner.verifiedAt) });
      }
      // Binding records name the account: none is needed once its passes are erased.
      const bindings = await ctx.db.query("proPassEmailBindings").withIndex("by_userId", (q) => q.eq("userId", userId)).take(ERASURE_ROWS_BATCH);
      for (const binding of bindings) await ctx.db.delete(binding._id);
      await next(owners.length === ERASURE_ROWS_BATCH || bindings.length === ERASURE_ROWS_BATCH ? "owners" : "operator");
      return { redacted, done: false };
    }

    // A deleted admin: its id leaves the passes it gave and its audit rows.
    const given = await ctx.db.query("proPasses").withIndex("by_grantedBy", (q) => q.eq("grantedBy", userId)).take(ERASURE_ROWS_BATCH);
    for (const row of given) await ctx.db.patch(row._id, { grantedBy: PRO_PASS_DELETED_ACCOUNT });
    const acted = await ctx.db.query("usageLimitAudit").withIndex("by_actor", (q) => q.eq("actor", userId)).take(ERASURE_ROWS_BATCH);
    for (const row of acted) await ctx.db.patch(row._id, { actor: PRO_PASS_DELETED_ACCOUNT });
    const overrides = await ctx.db.query("usageLimitOverrides").withIndex("by_updatedBy", (q) => q.eq("updatedBy", userId)).take(ERASURE_ROWS_BATCH);
    for (const row of overrides) await ctx.db.patch(row._id, { updatedBy: PRO_PASS_DELETED_ACCOUNT });
    const site = await ctx.db.query("usageLimitSettings").withIndex("by_key", (q) => q.eq("key", "site")).first();
    if (site?.updatedBy === userId) await ctx.db.patch(site._id, { updatedBy: PRO_PASS_DELETED_ACCOUNT });
    if (given.length === ERASURE_ROWS_BATCH || acted.length === ERASURE_ROWS_BATCH || overrides.length === ERASURE_ROWS_BATCH) {
      await next("operator");
      return { redacted, done: false };
    }
    const userIdHash = await proPassAccountHash(userId);
    const cutoff = await ctx.db.query("proPassRevokeCutoffs").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first();
    if (cutoff) await ctx.db.delete(cutoff._id);
    return { redacted, done: true };
  },
});
