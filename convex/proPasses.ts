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
  attachProPassUser,
  DAY_MS,
  isProPassActive,
  normalizeProPassUserId,
  PRO_PASS_EXPIRING_SOON_DAYS,
} from "./lib/usageLimits/proPasses";
import { internal } from "./_generated/api";
import {
  claimableProPass,
  fenceProPassProof,
  isDeletedProPassAccount,
  proPassNewerHolderSince,
  recordProPassFenceRemovals,
  isRemovedProPassProof,
  proPassAccountDeletedAt,
  recordProPassEmailRemovals,
  isRetiredProPassOperation,
  latestProPassEmailOwner,
  liveBoundProPasses,
  PRO_PASS_OWNER_REFRESH_MS,
  PRO_PASS_ACCOUNT_LOOKUP_LIMIT,
  PRO_PASS_CLERK_EMAIL_LIMIT,
  proPassAccountHash,
  proPassEmailHash,
  proPassOperationHash,
  recordProPassEmailOwner,
  recordProPassEmailOwnerHash,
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

const adminOptions = {
  requireAdmin: requireProPassAdmin,
  // Read the clock on every call (the kit's default captures Date.now once, when the module loads).
  now: () => Date.now(),
  audit: async (ctx: MutationCtx, entry: { at: number; actor: string; passId: string; action: string }) => {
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
 * One page, newest grant first. Takes only `numItems` and `cursor`: never an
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
    return handlers.list(ctx, {
      paginationOpts: { numItems: args.paginationOpts.numItems, cursor: args.paginationOpts.cursor },
      ...(args.status !== undefined ? { status: args.status } : {}),
      ...(args.search !== undefined ? { search: args.search } : {}),
    });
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
    for await (const doc of ctx.db.query("proPasses")) {
      if (rows.length === PRO_PASS_COUNT_SCAN_LIMIT) { cappedBy = "rows"; break; }
      bytes += estimateProPassDocBytes(doc);
      if (bytes > PRO_PASS_COUNT_BYTE_BUDGET) { cappedBy = "bytes"; break; }
      rows.push(toProPassAdminRow(toStoredProPass(doc), now));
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
      cappedAt: exact ? null : rows.length,
      cappedBy,
    };
  },
});

/** What a deleted account's id becomes wherever it has to stay (a deleted admin's passes and audit rows). */
export const PRO_PASS_DELETED_ACCOUNT = "deleted-account";
const REVOKED_WITH_REASON = "Revoked with this person's other pass";
type PassDoc = Doc<"proPasses">;

/**
 * The account a pass belongs to. A bound pass belongs to its own `userId`
 * only (never to whoever holds its email now). An unclaimed pass belongs to
 * the account that currently holds its email, by verified, not-given-up proof.
 */
async function accountOfPass(ctx: Pick<MutationCtx, "db">, pass: Pick<PassDoc, "userId" | "email">): Promise<string | null> {
  if (pass.userId) return pass.userId;
  return pass.email ? latestProPassEmailOwner(ctx, await proPassEmailHash(pass.email)) : null;
}

/**
 * Every OTHER live pass that gives the same person Pro: passes bound to that
 * account, and unclaimed passes for addresses it currently holds. For an
 * unclaimed pass also other unclaimed passes for the same email. Email
 * matching only ever applies to unclaimed passes, so a pass bound to someone
 * else is never touched. Exact (a read too big fails loudly rather than
 * missing a pass).
 */
async function livePassesOfSamePerson(ctx: Pick<MutationCtx, "db">, pass: Pick<PassDoc, "_id" | "userId" | "email">, now: number) {
  const found = new Map<string, Pick<PassDoc, "_id">>();
  const add = (row: Pick<PassDoc, "_id" | "revokedAt" | "expiresAt">) => {
    if (String(row._id) !== String(pass._id) && isProPassActive(row, now)) found.set(String(row._id), row);
  };
  if (!pass.userId && pass.email) {
    const sameEmail = ctx.db
      .query("proPasses")
      .withIndex("by_email_userId_revokedAt_expiresAt", (q) => q.eq("email", pass.email).eq("userId", null).eq("revokedAt", null).gt("expiresAt", now));
    for await (const row of sameEmail) add(row);
  }
  const account = await accountOfPass(ctx, pass);
  if (!account) return [...found.values()];
  for (const row of await liveBoundProPasses(ctx, account, now)) add(row);
  const held = new Set<string>();
  for await (const proof of ctx.db.query("proPassEmailOwners").withIndex("by_userId", (q) => q.eq("userId", account))) {
    if (!isRemovedProPassProof(proof) && (await latestProPassEmailOwner(ctx, proof.emailHash)) === account) held.add(proof.emailHash);
  }
  if (held.size) {
    const unclaimed = ctx.db
      .query("proPasses")
      .withIndex("by_userId_revokedAt_expiresAt", (q) => q.eq("userId", null).eq("revokedAt", null).gt("expiresAt", now));
    for await (const row of unclaimed) {
      if (row.email !== null && held.has(await proPassEmailHash(row.email))) add(row);
    }
  }
  return [...found.values()];
}

const alreadyLive = () => refuse("already_live", "This person already has a live pass. Use +1 year on that one instead.");

/**
 * The kit's grant, refusing an account that was deleted (a deleted account
 * never gets Pro again) and the replay of any grant whose pass was erased,
 * however old (it would otherwise recreate the erased email and note). Every
 * grant's operation id is kept as a hash with the pass it made, so a replay is
 * recognised even after it has left the pass's recent-operations list.
 */
export const grantFriendProPass = mutationGeneric({
  args: { email: optionalText, userId: optionalText, durationDays: v.optional(v.number()), note: optionalText, operationId: v.string() },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    if (await isDeletedProPassAccount(ctx, normalizeProPassUserId(args.userId))) throw accountDeleted();
    const retired = () => refuse("operation_retired", "That grant was for an account that has since been deleted. Start a new grant.");
    if (await isRetiredProPassOperation(ctx, args.operationId)) throw retired();
    const operationHash = await proPassOperationHash(args.operationId);
    const known = await ctx.db.query("proPassGrantOperations").withIndex("by_operationHash", (q) => q.eq("operationHash", operationHash)).first();
    if (known) {
      const id = ctx.db.normalizeId("proPasses", known.passId);
      const made = id ? await ctx.db.get(id) : null;
      if (!made) throw retired();
      return { action: "unchanged" as const, pass: toProPassAdminRow(toStoredProPass(made), Date.now()) };
    }
    const result = await handlers.grant(ctx, args);
    if (result.action !== "unchanged") {
      await ctx.db.insert("proPassGrantOperations", { operationHash, passId: result.pass.id, at: Date.now() });
    }
    return result;
  },
});

/** The kit's +1 year, refusing to bring an ended pass back while the same person has another live pass. */
export const extendFriendProPass = mutationGeneric({
  args: { ...rowArgs, extraDays: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    const id = ctx.db.normalizeId("proPasses", args.passId);
    const pass = id ? await ctx.db.get(id) : null;
    const now = Date.now();
    if (pass && !isProPassActive(pass, now) && (await livePassesOfSamePerson(ctx, pass, now)).length) throw alreadyLive();
    return handlers.extend(ctx, args);
  },
});

/**
 * The kit's revoke, and in the same transaction every other live pass that
 * gives the same person Pro (say the unclaimed email pass next to an
 * account-id pass), so one revoke always ends Pro.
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
      for (const other of await livePassesOfSamePerson(ctx, before, now)) {
        await ctx.db.patch(other._id, { revokedAt: now, revokedReason: REVOKED_WITH_REASON });
        await auditPass(ctx, { at: now, actor, passId: String(other._id), action: "revoke" });
      }
    }
    return result;
  },
});

/**
 * The kit's "Give Pro again", refusing a pass whose account was deleted, and a
 * pass whose person already has another live pass (so there are never two,
 * and revoking one always ends Pro).
 */
export const regrantFriendProPass = mutationGeneric({
  args: { ...rowArgs, durationDays: v.optional(v.number()), note: optionalText },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    const id = ctx.db.normalizeId("proPasses", args.passId);
    const pass = id ? await ctx.db.get(id) : null;
    // A missing pass falls through to the kit's own `not_found`.
    if (pass) {
      if ((pass.email === null && pass.userId === null) || (await isDeletedProPassAccount(ctx, pass.userId))) throw accountDeleted();
      if ((await livePassesOfSamePerson(ctx, pass, Date.now())).length) throw alreadyLive();
    }
    return handlers.regrant(ctx, args);
  },
});

const REPLACED_REASON = "Replaced by this person's other pass";

/**
 * After a claim, leave exactly one live pass on the account: the one that ends
 * last. Others (say an account-id grant next to the claimed email pass) are
 * revoked, so revoking the remaining pass always ends Pro.
 */
async function keepOneLivePass(ctx: MutationCtx, userId: string, now: number) {
  const live = await liveBoundProPasses(ctx, userId, now);
  for (const extra of live.slice(1)) {
    await ctx.db.patch(extra._id, { revokedAt: now, revokedReason: REPLACED_REASON });
    await auditPass(ctx, { at: now, actor: CLAIM_ACTOR, passId: extra.id, action: "replace" });
  }
}

/**
 * Bind an email-only pass to the signed-in account, so the AI connector and
 * background work see it too. Only the person's own website session with a
 * verified email that equals the pass's email can bind it, only a pass no
 * account holds yet, and never for a deleted account (even on a sign-in token
 * that is still valid). Then only the pass that ends last stays live on the
 * account. Also notes (as a hash) that this account holds that verified email,
 * so deleting the account later finds its unclaimed passes, even ones given
 * after this visit. Returns whether a pass was bound; never a pass or email.
 */
export const claimEmailProPass = mutation({
  args: {},
  handler: async (ctx) => {
    // Website person only, and only into the caller's own tenant.
    const subject = (await requireWebsitePerson(ctx)).subject;
    await authorizeTenantMutation(ctx, "proPasses.claimEmailProPass", subject);
    const now = Date.now();
    const person = await verifiedWebsitePerson(ctx);
    if (!person) return { claimed: false };
    if (await isDeletedProPassAccount(ctx, person.userId)) return { claimed: false };
    await recordProPassEmailOwner(ctx, person, now);
    let claimed = 0;
    // Bind every live email-only pass for this email (one in practice), bounded.
    while (claimed < PRO_PASS_ACCOUNT_LOOKUP_LIMIT) {
      const claim = await claimableProPass(ctx, now);
      if (!claim) break;
      // Same transaction as the read above, so the pass is still unbound here.
      const attached = attachProPassUser(claim.pass, claim.identity, now);
      await ctx.db.patch(claim.pass._id, { userId: attached.userId });
      await auditPass(ctx, { at: now, actor: CLAIM_ACTOR, passId: String(claim.pass._id), action: "claim" });
      claimed += 1;
    }
    if (claimed === 0) return { claimed: false };
    await keepOneLivePass(ctx, person.userId, now);
    return { claimed: true };
  },
});

/** How far back a Clerk event time is trusted to order proofs and windows. */
const CLERK_EVENT_MAX_AGE_MS = 30 * PRO_PASS_OWNER_REFRESH_MS;

/** A Clerk event time we can order by: not in the future, not absurdly old; else null. */
function clerkEventTime(value: number | undefined, now: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= now - CLERK_EVENT_MAX_AGE_MS) return null;
  return Math.min(value, now);
}

/**
 * One address's ownership window for a deleted account: unclaimed passes for
 * it count as theirs only if given at or before `until` (when they gave the
 * address up, or were deleted), and only while no other account proved the
 * address after `asOf` (when this account is known to have held it).
 */
type OwnershipWindow = { emailHash: string; asOf: number; until: number };
const windowValidator = v.object({ emailHash: v.string(), asOf: v.number(), until: v.number() });

/** Windows by address, merged: the latest known hold and the latest end win. */
function mergeWindows(...lists: OwnershipWindow[][]): OwnershipWindow[] {
  const merged = new Map<string, OwnershipWindow>();
  for (const window of lists.flat()) {
    const known = merged.get(window.emailHash);
    merged.set(window.emailHash, known
      ? { emailHash: window.emailHash, asOf: Math.max(known.asOf, window.asOf), until: Math.max(known.until, window.until) }
      : window);
  }
  return [...merged.values()];
}

/**
 * Until when a late proof (an address held at `at`, delivered after the
 * deletion) can count passes as the deleted account's: the deletion, or the
 * recorded removal of that address if it came after `at` (the address was
 * given up before the deletion), so a pass the deletion kept stays kept.
 */
async function lateProofCutoff(
  ctx: Pick<MutationCtx, "db">, userId: string, holderHash: string, emailHash: string, at: number, deletedAt: number,
): Promise<number> {
  const proof = await ctx.db
    .query("proPassEmailOwners")
    .withIndex("by_emailHash_userId", (q) => q.eq("emailHash", emailHash).eq("userId", userId))
    .first();
  let removedAt: number | undefined = proof && isRemovedProPassProof(proof) ? proof.removedAt : undefined;
  if (removedAt === undefined) {
    const fence = await ctx.db
      .query("proPassEmailFences")
      .withIndex("by_emailHash_holderHash", (q) => q.eq("emailHash", emailHash).eq("holderHash", holderHash))
      .first();
    if (fence && typeof fence.removedAt === "number" && fence.removedAt > fence.heldFrom) removedAt = fence.removedAt;
  }
  return removedAt !== undefined && removedAt > at ? Math.min(deletedAt, removedAt) : deletedAt;
}

/**
 * Signed Clerk `user.created` / `user.updated` at Clerk's event time `eventAt`:
 * - the verified addresses listed are proved (as hashes) as of that time, so a
 *   later deletion also erases unclaimed passes for an address never seen in a
 *   website session; a late, older event never outranks a newer holder;
 * - proved addresses missing from the list are recorded as given up then, so
 *   passes given to the address afterwards are never treated as theirs;
 * - for an account already deleted (the deletion arrived first), an address it
 *   held before its deletion is reconciled now: its unclaimed passes given up
 *   to the deletion are erased, unless another account proved it since.
 */
export const recordProPassEmailOwnersFromClerk = internalMutation({
  args: { userId: v.string(), emailHashes: v.array(v.string()), eventAt: v.number() },
  handler: async (ctx, args) => {
    const userId = normalizeProPassUserId(args.userId);
    if (!userId) return { recorded: 0 };
    const now = Date.now();
    const at = clerkEventTime(args.eventAt, now);
    if (at === null) return { recorded: 0 };
    const hashes = [...new Set(args.emailHashes)].slice(0, PRO_PASS_CLERK_EMAIL_LIMIT);
    const deletedAt = await proPassAccountDeletedAt(ctx, userId);
    if (deletedAt !== null) {
      if (at > deletedAt) return { recorded: 0 };
      const holderHash = await proPassAccountHash(userId);
      const held = new Set(hashes);
      // Addresses this earlier snapshot no longer lists: keep the earliest removal (proofs not yet removed, and fences).
      await recordProPassEmailRemovals(ctx, userId, held, at);
      await recordProPassFenceRemovals(ctx, holderHash, held, at);
      if (!hashes.length) return { recorded: 0 };
      const windows: OwnershipWindow[] = [];
      for (const emailHash of hashes) {
        windows.push({ emailHash, asOf: at, until: await lateProofCutoff(ctx, userId, holderHash, emailHash, at, deletedAt) });
      }
      await ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, { userId, phase: "unbound", cursor: null, windows });
      return { recorded: hashes.length };
    }
    for (const emailHash of hashes) await recordProPassEmailOwnerHash(ctx, userId, emailHash, at, "clerk");
    await recordProPassEmailRemovals(ctx, userId, new Set(hashes), at);
    return { recorded: hashes.length };
  },
});

/** Passes handled per erasure step; the rest continue in a scheduled step. */
export const PRO_PASS_REDACTION_BATCH = 25;
/** Email proofs, receipts and admin-id rows handled per step. */
const ERASURE_ROWS_BATCH = 50;
const DELETION_ACTOR = "system:account-deletion";
/** The only reason an erased pass shows: never the admin's earlier free-text reason. */
export const PRO_PASS_DELETED_REASON = "Account deleted";

const operationIdsOf = (pass: PassDoc): string[] =>
  Array.isArray(pass.appliedOperationIds) ? pass.appliedOperationIds.filter((id): id is string => typeof id === "string") : [];

const isErased = (pass: PassDoc) =>
  pass.email === null && pass.userId === null && pass.note === null && pass.revokedAt !== null
  && pass.revokedReason === PRO_PASS_DELETED_REASON && operationIdsOf(pass).length === 0;

async function retireOperation(ctx: MutationCtx, operationHash: string, now: number) {
  const known = await ctx.db.query("proPassRetiredOperations").withIndex("by_operationHash", (q) => q.eq("operationHash", operationHash)).first();
  if (!known) await ctx.db.insert("proPassRetiredOperations", { operationHash, retiredAt: now });
}

/**
 * Erase a pass of a deleted account. The row is replaced by a fresh copy (new
 * id and creation time) holding only the dates and length, ended, with reason
 * "Account deleted": no email, account id, note, earlier reason or operation
 * ids. Every operation id it ever had (the recent list and the grant ledger)
 * is retired, so no replay can recreate it. Its audit receipts are re-written
 * against the copy (new ids and creation times; a deleted admin's id
 * scrubbed), so nothing still points at the old row.
 */
async function erasePass(ctx: MutationCtx, pass: PassDoc, deletedUserId: string, now: number): Promise<boolean> {
  if (isErased(pass)) return false;
  const oldId = String(pass._id);
  for (const operationId of operationIdsOf(pass)) await retireOperation(ctx, await proPassOperationHash(operationId), now);
  for (;;) {
    const grants = await ctx.db.query("proPassGrantOperations").withIndex("by_passId", (q) => q.eq("passId", oldId)).take(ERASURE_ROWS_BATCH);
    if (!grants.length) break;
    for (const grant of grants) {
      await retireOperation(ctx, grant.operationHash, now);
      await ctx.db.delete(grant._id);
    }
  }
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
  for (;;) {
    const receipts = await ctx.db.query("usageLimitAudit").withIndex("by_target", (q) => q.eq("target", oldId)).take(ERASURE_ROWS_BATCH);
    if (!receipts.length) break;
    for (const receipt of receipts) {
      const { _id, _creationTime, ...row } = receipt;
      await ctx.db.delete(_id);
      await ctx.db.insert("usageLimitAudit", {
        ...row,
        target: String(copy),
        actor: row.actor === deletedUserId ? PRO_PASS_DELETED_ACCOUNT : row.actor,
      });
    }
  }
  await auditPass(ctx, { at: now, actor: DELETION_ACTOR, passId: String(copy), action: "redact" });
  return true;
}

type ErasurePhase = "bound" | "collect" | "unbound" | "owners" | "operator";

/**
 * When a Clerk account is deleted (the signed `user.deleted` webhook, at
 * Clerk's event time `deletedAt`): remember the account as deleted (by hash),
 * erase every pass that was theirs, and scrub their id wherever it has to
 * stay. The erased rows stay, so the admin history keeps its shape, but
 * nothing in them points back to the person.
 *
 * - `bound`: first records the deleted account and when (so no claim, grant,
 *   "Give Pro again", admin call or plan lookup reaches it again), then erases
 *   every pass bound to it.
 * - `collect`: pages through ALL of the account's email proofs and turns each
 *   into an ownership window (held as of its proof, until it was given up or
 *   the deletion), plus the verified addresses in the deletion event itself.
 * - `unbound`: erases each unclaimed pass whose address is in a window and
 *   that was given within it, unless another account proved the address after
 *   the window's start (checked right before each pass). Passes given to the
 *   address after it was given up, or after the deletion, are left alone.
 * - `owners`: only then removes the account's email proofs, each leaving a
 *   fence (address hash, account-id hash, held-from and given-up times; no
 *   email or id), so an older holder's later deletion still sees this newer
 *   holder, and a late event still sees a removal recorded before deletion.
 * - `operator`: if the account was an admin, its id is replaced with
 *   "deleted-account" on the passes it gave and on its audit rows.
 *
 * Bounded: each step handles one batch and schedules the next, so any number
 * of passes or proofs finishes. Idempotent: a retried or doubled webhook erases
 * nothing twice and writes no second audit row. A signed proof that arrives
 * after the deletion re-runs `unbound` for its address against the original
 * deletion time (see recordProPassEmailOwnersFromClerk).
 */
export const redactProPassesForDeletedAccount = internalMutation({
  args: {
    userId: v.string(),
    phase: v.optional(v.union(
      v.literal("bound"), v.literal("collect"), v.literal("unbound"), v.literal("owners"), v.literal("operator"),
    )),
    cursor: v.optional(v.union(v.string(), v.null())),
    /** Verified addresses listed in the deletion event itself (first step only). */
    emailHashes: v.optional(v.array(v.string())),
    /** Clerk's time for the deletion event (first step only). */
    deletedAt: v.optional(v.number()),
    windows: v.optional(v.array(windowValidator)),
  },
  handler: async (ctx, args): Promise<{ redacted: number; done: boolean }> => {
    const now = Date.now();
    const userId = normalizeProPassUserId(args.userId);
    if (!userId) return { redacted: 0, done: true };
    const phase: ErasurePhase = args.phase ?? "bound";
    const windows = args.windows ?? [];
    const next = (nextPhase: ErasurePhase, cursor: string | null, nextWindows: OwnershipWindow[]) =>
      ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, {
        userId, phase: nextPhase, cursor, windows: nextWindows,
      });
    let redacted = 0;

    if (phase === "bound") {
      let deletedAt = await proPassAccountDeletedAt(ctx, userId);
      if (deletedAt === null) {
        deletedAt = clerkEventTime(args.deletedAt, now) ?? now;
        await ctx.db.insert("proPassDeletedAccounts", { userIdHash: await proPassAccountHash(userId), deletedAt });
      }
      // Each erased copy has no `userId`, so every step simply takes the next batch still bound.
      const rows = await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", userId)).take(PRO_PASS_REDACTION_BATCH);
      for (const row of rows) if (await erasePass(ctx, row, userId, now)) redacted += 1;
      // Addresses in the deletion event were held right up to the deletion.
      const fromEvent = [...new Set(args.emailHashes ?? [])].map((emailHash) => ({ emailHash, asOf: deletedAt, until: deletedAt }));
      const carried = mergeWindows(windows, fromEvent);
      await (rows.length === PRO_PASS_REDACTION_BATCH ? next("bound", null, carried) : next("collect", null, carried));
      return { redacted, done: false };
    }

    if (phase === "collect") {
      const deletedAt = (await proPassAccountDeletedAt(ctx, userId)) ?? now;
      const page = await ctx.db
        .query("proPassEmailOwners")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .paginate({ numItems: ERASURE_ROWS_BATCH, cursor: args.cursor ?? null });
      const fromProofs = page.page.map((row) => ({
        emailHash: row.emailHash,
        asOf: row.verifiedAt,
        until: isRemovedProPassProof(row) ? Math.min(row.removedAt as number, deletedAt) : deletedAt,
      }));
      const collected = mergeWindows(windows, fromProofs);
      if (!page.isDone) await next("collect", page.continueCursor, collected);
      else await next(collected.length ? "unbound" : "owners", null, collected);
      return { redacted, done: false };
    }

    if (phase === "unbound") {
      const byHash = new Map(windows.map((window) => [window.emailHash, window]));
      const holderHash = await proPassAccountHash(userId);
      /** Whether another account (live, or deleted through its fence) proved the address after `asOf`. */
      const newerHolder = (emailHash: string, asOf: number) => proPassNewerHolderSince(ctx, emailHash, asOf, userId, holderHash);
      const page = await ctx.db
        .query("proPasses")
        .withIndex("by_userId", (q) => q.eq("userId", null))
        .paginate({ numItems: PRO_PASS_REDACTION_BATCH, cursor: args.cursor ?? null });
      for (const row of page.page) {
        if (row.email === null) continue;
        const window = byHash.get(await proPassEmailHash(row.email));
        // Only passes given (or last renewed) while the address was theirs, and only if no one proved it since (checked now).
        const givenAt = Math.max(row.grantedAt, row.lastExtendedAt ?? 0);
        if (!window || givenAt > window.until || (await newerHolder(window.emailHash, window.asOf))) continue;
        if (await erasePass(ctx, row, userId, now)) redacted += 1;
      }
      await (page.isDone ? next("owners", null, []) : next("unbound", page.continueCursor, windows));
      return { redacted, done: false };
    }

    if (phase === "owners") {
      const holderHash = await proPassAccountHash(userId);
      const owners = await ctx.db
        .query("proPassEmailOwners")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .take(ERASURE_ROWS_BATCH);
      // Each proof leaves a fence (hashes and times only), so later erasures and late events stay ordered.
      for (const owner of owners) {
        await fenceProPassProof(ctx, owner, holderHash);
        await ctx.db.delete(owner._id);
      }
      await next(owners.length === ERASURE_ROWS_BATCH ? "owners" : "operator", null, []);
      return { redacted, done: false };
    }

    // A deleted admin: its id leaves the passes it gave and its audit rows.
    const given = await ctx.db.query("proPasses").withIndex("by_grantedBy", (q) => q.eq("grantedBy", userId)).take(ERASURE_ROWS_BATCH);
    for (const row of given) await ctx.db.patch(row._id, { grantedBy: PRO_PASS_DELETED_ACCOUNT });
    const acted = await ctx.db.query("usageLimitAudit").withIndex("by_actor", (q) => q.eq("actor", userId)).take(ERASURE_ROWS_BATCH);
    for (const row of acted) await ctx.db.patch(row._id, { actor: PRO_PASS_DELETED_ACCOUNT });
    if (given.length === ERASURE_ROWS_BATCH || acted.length === ERASURE_ROWS_BATCH) {
      await next("operator", null, []);
      return { redacted, done: false };
    }
    return { redacted, done: true };
  },
});
