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
import { v } from "convex/values";
import type { DataModel } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx } from "./_generated/server";
import { authorizeTenantMutation, requireTrustBoundarySuperAdmin, requireWebsitePerson } from "./access";
import { makeProPassAdminFunctions } from "./lib/usageLimits/proPassConvex";
import { attachProPassUser, normalizeProPassUserId, revokeProPass } from "./lib/usageLimits/proPasses";
import { internal } from "./_generated/api";
import {
  claimableProPass,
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

const passes = makeProPassAdminFunctions<DataModel>({
  requireAdmin: requireProPassAdmin,
  audit: async (ctx, entry) => {
    await auditPass(ctx, { at: entry.at, actor: entry.actor, passId: entry.passId, action: entry.action });
  },
});

export const listProPasses = passes.listProPasses;
export const countProPasses = passes.countProPasses;
export const grantFriendProPass = passes.grantFriendProPass;
export const extendFriendProPass = passes.extendFriendProPass;
export const revokeFriendProPass = passes.revokeFriendProPass;
export const regrantFriendProPass = passes.regrantFriendProPass;

/**
 * Bind an email-only pass to the signed-in account, so the AI connector and
 * background work see it too. Only the person's own website session with a
 * verified email that equals the pass's email can bind it, and only a pass no
 * account holds yet. Also notes that this account holds that verified email
 * (only for an email some pass names), so deleting the account later can find
 * its unclaimed passes. Returns whether a pass was bound; never a pass or email.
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
    const claim = await claimableProPass(ctx, now);
    if (!claim) return { claimed: false };
    // Same transaction as the read above, so the pass is still unbound here.
    const attached = attachProPassUser(claim.pass, claim.identity, now);
    await ctx.db.patch(claim.pass._id, { userId: attached.userId });
    await auditPass(ctx, { at: now, actor: claim.identity.userId, passId: String(claim.pass._id), action: "claim" });
    return { claimed: true };
  },
});

/** Passes handled per redaction step; the rest continue in a scheduled step. */
export const PRO_PASS_REDACTION_BATCH = 50;
/** Email owner rows handled per redaction step. */
export const PRO_PASS_REDACTION_EMAILS = 10;
const DELETION_ACTOR = "system:account-deletion";

const isRedacted = (pass: { email: string | null; note: string | null; revokedAt: number | null }) =>
  pass.email === null && pass.note === null && pass.revokedAt !== null;

/** Remove the email and note and end the pass. Already-redacted passes are left alone (safe on retries). */
async function redactPass(ctx: MutationCtx, pass: StoredProPass, now: number) {
  if (isRedacted(pass)) return false;
  const ended = revokeProPass(pass, now, "Account deleted");
  await ctx.db.patch(pass._id, { email: null, note: null, revokedAt: ended.revokedAt, revokedReason: ended.revokedReason ?? null });
  await auditPass(ctx, { at: now, actor: DELETION_ACTOR, passId: pass.id, action: "redact" });
  return true;
}

/**
 * When a recipient's Clerk account is deleted (the signed `user.deleted`
 * webhook): remove the email and note from every pass that was theirs and end
 * any that are live. The rows stay, without the email, so the admin history
 * keeps its shape.
 *
 * - Bound passes: every pass whose `userId` is the account, paged by cursor.
 * - Unclaimed passes: for each email the account proved on its own website
 *   session, the unbound passes for that email, but only while this account is
 *   still the latest to have proved it. An email that has since moved to
 *   another account (who proved it later) is left for that account.
 * - Then the account's email-owner rows are removed.
 *
 * Bounded: each step handles one page and schedules the next, so any number
 * of passes finishes. Idempotent: a retried or doubled webhook redacts nothing
 * twice and writes no second audit row.
 */
export const redactProPassesForDeletedAccount = internalMutation({
  args: {
    userId: v.string(),
    phase: v.optional(v.union(v.literal("bound"), v.literal("emails"))),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args): Promise<{ redacted: number; done: boolean }> => {
    const now = Date.now();
    const userId = normalizeProPassUserId(args.userId);
    if (!userId) return { redacted: 0, done: true };
    let redacted = 0;
    if ((args.phase ?? "bound") === "bound") {
      const page = await ctx.db
        .query("proPasses")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .paginate({ numItems: PRO_PASS_REDACTION_BATCH, cursor: args.cursor ?? null });
      for (const row of page.page) if (await redactPass(ctx, toStoredProPass(row), now)) redacted += 1;
      await ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, page.isDone
        ? { userId, phase: "emails" as const }
        : { userId, phase: "bound" as const, cursor: page.continueCursor });
      return { redacted, done: false };
    }
    const owners = await ctx.db
      .query("proPassEmailOwners")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(PRO_PASS_REDACTION_EMAILS);
    for (const owner of owners) {
      const latest = await ctx.db
        .query("proPassEmailOwners")
        .withIndex("by_email_verifiedAt", (q) => q.eq("email", owner.email))
        .order("desc")
        .first();
      if (latest?.userId === userId) {
        const unbound = await ctx.db
          .query("proPasses")
          .withIndex("by_email_userId_revokedAt_expiresAt", (q) => q.eq("email", owner.email).eq("userId", null))
          .take(PRO_PASS_REDACTION_BATCH);
        for (const row of unbound) if (await redactPass(ctx, toStoredProPass(row), now)) redacted += 1;
        // More unbound passes than one batch: come back to this email before removing its owner row.
        if (unbound.length === PRO_PASS_REDACTION_BATCH) {
          await ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, { userId, phase: "emails" as const });
          return { redacted, done: false };
        }
      }
      await ctx.db.delete(owner._id);
    }
    if (owners.length === PRO_PASS_REDACTION_EMAILS) {
      await ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, { userId, phase: "emails" as const });
      return { redacted, done: false };
    }
    return { redacted, done: true };
  },
});
