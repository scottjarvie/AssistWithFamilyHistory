/**
 * Friend and tester Pro passes for Family History: the admin card's functions,
 * the sign-in claim and the account-deletion redaction. No billing, checkout or
 * paid plan anywhere: a pass is complimentary Pro storage for a set time.
 *
 * Admin gate: the same one as the rest of the Convex control plane. A website
 * person session (never an AI/OAuth identity) whose Clerk subject is in
 * TRUST_BOUNDARY_SUPER_ADMIN_IDS on the deployment. Never an argument, a client
 * flag or an email claim. The shared kit calls it before reading any argument
 * or row, on every query and mutation, and refuses `not_admin` otherwise.
 *
 * Audit rows name the pass id and the action only. Recipient emails and notes
 * never reach `usageLimitAudit`, and no non-admin function returns them.
 */
import { ConvexError, v } from "convex/values";
import { mutationGeneric, queryGeneric } from "convex/server";
import type { DataModel } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx } from "./_generated/server";
import { authorizeTenantMutation, requireTrustBoundarySuperAdmin, requireWebsitePerson } from "./access";
import { makeProPassAdminFunctions, proPassAdminHandlers } from "./lib/usageLimits/proPassConvex";
import { attachProPassUser, normalizeProPassUserId } from "./lib/usageLimits/proPasses";
import { internal } from "./_generated/api";
import {
  claimableProPass,
  isDeletedProPassAccount,
  liveBoundProPasses,
  PRO_PASS_ACCOUNT_LOOKUP_LIMIT,
  proPassEmailHash,
  recordProPassEmailOwner,
  toStoredProPass,
  verifiedWebsitePerson,
  type StoredProPass,
} from "./lib/proPassAccess";

const AUDIT_REASON = "Complimentary friend or tester Pro pass";

/** The Convex control-plane admin, or a throw. */
export async function requireProPassAdmin(ctx: Parameters<typeof requireWebsitePerson>[0]): Promise<string> {
  const subject = (await requireWebsitePerson(ctx)).subject;
  requireTrustBoundarySuperAdmin(subject);
  return subject;
}

async function auditPass(ctx: MutationCtx, row: { at: number; actor: string; passId: string; action: string; before?: string }) {
  await ctx.db.insert("usageLimitAudit", {
    at: row.at,
    actor: row.actor,
    target: row.passId,
    field: "proPass",
    ...(row.before !== undefined ? { before: row.before } : {}),
    after: row.action,
    reason: AUDIT_REASON,
  });
}

const adminOptions = {
  requireAdmin: requireProPassAdmin,
  audit: async (ctx: MutationCtx, entry: { at: number; actor: string; passId: string; action: string }) => {
    await auditPass(ctx, { at: entry.at, actor: entry.actor, passId: entry.passId, action: entry.action });
  },
};
const passes = makeProPassAdminFunctions<DataModel>(adminOptions);
const handlers = proPassAdminHandlers<DataModel>(adminOptions);

const refuse = (code: string, message: string) => new ConvexError({ code, message });

/** The admin check, before any argument or row is read; refuses `not_admin` like the shared kit. */
async function requireAdminOrRefuse(ctx: Parameters<typeof requireWebsitePerson>[0]): Promise<void> {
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
export const countProPasses = passes.countProPasses;
export const extendFriendProPass = passes.extendFriendProPass;
export const revokeFriendProPass = passes.revokeFriendProPass;

/** The kit's grant, refusing an account that was deleted (a deleted account never gets Pro again). */
export const grantFriendProPass = mutationGeneric({
  args: { email: optionalText, userId: optionalText, durationDays: v.optional(v.number()), note: optionalText, operationId: v.string() },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    if (await isDeletedProPassAccount(ctx, normalizeProPassUserId(args.userId))) throw accountDeleted();
    return handlers.grant(ctx, args);
  },
});

/** The kit's "Give Pro again", refusing a pass whose account was deleted. */
export const regrantFriendProPass = mutationGeneric({
  args: { ...rowArgs, durationDays: v.optional(v.number()), note: optionalText },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    const id = ctx.db.normalizeId("proPasses", args.passId);
    const pass = id ? await ctx.db.get(id) : null;
    // A missing pass falls through to the kit's own `not_found`.
    if (pass && ((pass.email === null && pass.userId === null) || (await isDeletedProPassAccount(ctx, pass.userId)))) {
      throw accountDeleted();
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
async function keepOneLivePass(ctx: MutationCtx, userId: string, actor: string, now: number) {
  const live = await liveBoundProPasses(ctx, userId, now);
  for (const extra of live.slice(1)) {
    await ctx.db.patch(extra._id, { revokedAt: now, revokedReason: REPLACED_REASON });
    await auditPass(ctx, { at: now, actor, passId: extra.id, action: "replace" });
  }
}

/**
 * Bind an email-only pass to the signed-in account, so the AI connector and
 * background work see it too. Only the person's own website session with a
 * verified email that equals the pass's email can bind it, and only a pass no
 * account holds yet. Then only the pass that ends last stays live on the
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
    await recordProPassEmailOwner(ctx, person, now);
    let claimed = 0;
    // Bind every live email-only pass for this email (one in practice), bounded.
    while (claimed < PRO_PASS_ACCOUNT_LOOKUP_LIMIT) {
      const claim = await claimableProPass(ctx, now);
      if (!claim) break;
      // Same transaction as the read above, so the pass is still unbound here.
      const attached = attachProPassUser(claim.pass, claim.identity, now);
      await ctx.db.patch(claim.pass._id, { userId: attached.userId });
      await auditPass(ctx, { at: now, actor: claim.identity.userId, passId: String(claim.pass._id), action: "claim" });
      claimed += 1;
    }
    if (claimed === 0) return { claimed: false };
    await keepOneLivePass(ctx, person.userId, person.userId, now);
    return { claimed: true };
  },
});

/** Passes handled per redaction step; the rest continue in a scheduled step. */
export const PRO_PASS_REDACTION_BATCH = 50;
const DELETION_ACTOR = "system:account-deletion";
/** The only reason a redacted pass shows: never the admin's earlier free-text reason. */
export const PRO_PASS_DELETED_REASON = "Account deleted";

const isRedacted = (pass: { email: string | null; note: string | null; revokedAt: number | null; revokedReason?: string | null }) =>
  pass.email === null && pass.note === null && pass.revokedAt !== null && pass.revokedReason === PRO_PASS_DELETED_REASON;

/**
 * Remove the email, note and any earlier revocation reason, and end the pass
 * (keeping an earlier end time). Already-redacted passes are left alone, so a
 * retried webhook writes nothing twice.
 */
async function redactPass(ctx: MutationCtx, pass: StoredProPass, now: number) {
  if (isRedacted(pass)) return false;
  await ctx.db.patch(pass._id, { email: null, note: null, revokedAt: pass.revokedAt ?? now, revokedReason: PRO_PASS_DELETED_REASON });
  await auditPass(ctx, { at: now, actor: DELETION_ACTOR, passId: pass.id, action: "redact" });
  return true;
}

/** Hashes of the emails this account was the latest to prove (an email that moved on is left alone). */
async function emailHashesStillOwnedBy(ctx: MutationCtx, userId: string): Promise<Set<string>> {
  const owned = new Set<string>();
  const rows = await ctx.db
    .query("proPassEmailOwners")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(PRO_PASS_ACCOUNT_LOOKUP_LIMIT);
  for (const row of rows) {
    const latest = await ctx.db
      .query("proPassEmailOwners")
      .withIndex("by_emailHash_verifiedAt", (q) => q.eq("emailHash", row.emailHash))
      .order("desc")
      .first();
    if (latest?.userId === userId) owned.add(row.emailHash);
  }
  return owned;
}

type RedactionPhase = "bound" | "unbound" | "owners";

/**
 * When a recipient's Clerk account is deleted (the signed `user.deleted`
 * webhook): remember the account as deleted, remove the email, note and reason
 * from every pass that was theirs and end any that are live. The rows stay,
 * without the email, so the admin history keeps its shape.
 *
 * - `bound`: first records the deleted account (so no grant or "Give Pro
 *   again" reaches it), then every pass whose `userId` is the account.
 * - `unbound`: every unclaimed pass whose email hashes to one this account was
 *   the latest to prove, including passes given after its last visit. An email
 *   that has since moved to an account that proved it later is left alone.
 * - `owners`: the account's email-owner rows are removed.
 *
 * Bounded: each step handles one page and schedules the next, so any number
 * of passes finishes. Idempotent: a retried or doubled webhook redacts nothing
 * twice and writes no second audit row.
 */
export const redactProPassesForDeletedAccount = internalMutation({
  args: {
    userId: v.string(),
    phase: v.optional(v.union(v.literal("bound"), v.literal("unbound"), v.literal("owners"))),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args): Promise<{ redacted: number; done: boolean }> => {
    const now = Date.now();
    const userId = normalizeProPassUserId(args.userId);
    if (!userId) return { redacted: 0, done: true };
    const phase: RedactionPhase = args.phase ?? "bound";
    const next = (nextPhase: RedactionPhase, cursor?: string) =>
      ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, {
        userId, phase: nextPhase, ...(cursor !== undefined ? { cursor } : {}),
      });
    let redacted = 0;

    if (phase === "bound") {
      if (!args.cursor && !(await isDeletedProPassAccount(ctx, userId))) {
        await ctx.db.insert("proPassDeletedAccounts", { userId, deletedAt: now });
      }
      const page = await ctx.db
        .query("proPasses")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .paginate({ numItems: PRO_PASS_REDACTION_BATCH, cursor: args.cursor ?? null });
      for (const row of page.page) if (await redactPass(ctx, toStoredProPass(row), now)) redacted += 1;
      await (page.isDone ? next("unbound") : next("bound", page.continueCursor));
      return { redacted, done: false };
    }

    if (phase === "unbound") {
      const owned = await emailHashesStillOwnedBy(ctx, userId);
      if (owned.size === 0) {
        await next("owners");
        return { redacted, done: false };
      }
      const page = await ctx.db
        .query("proPasses")
        .withIndex("by_userId", (q) => q.eq("userId", null))
        .paginate({ numItems: PRO_PASS_REDACTION_BATCH, cursor: args.cursor ?? null });
      for (const row of page.page) {
        if (row.email !== null && owned.has(await proPassEmailHash(row.email))) {
          if (await redactPass(ctx, toStoredProPass(row), now)) redacted += 1;
        }
      }
      await (page.isDone ? next("owners") : next("unbound", page.continueCursor));
      return { redacted, done: false };
    }

    const owners = await ctx.db
      .query("proPassEmailOwners")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(PRO_PASS_REDACTION_BATCH);
    for (const owner of owners) await ctx.db.delete(owner._id);
    if (owners.length === PRO_PASS_REDACTION_BATCH) {
      await next("owners");
      return { redacted, done: false };
    }
    return { redacted, done: true };
  },
});
