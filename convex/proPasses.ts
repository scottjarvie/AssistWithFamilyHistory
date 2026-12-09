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
import { attachProPassUser, normalizeProPassEmail, normalizeProPassUserId, revokeProPass } from "./lib/usageLimits/proPasses";
import { boundProPasses, claimableProPass, unboundEmailProPasses } from "./lib/proPassAccess";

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
 * account holds yet. Returns whether a pass was bound; never a pass or email.
 */
export const claimEmailProPass = mutation({
  args: {},
  handler: async (ctx) => {
    // Website person only, and only into the caller's own tenant.
    const subject = (await requireWebsitePerson(ctx)).subject;
    await authorizeTenantMutation(ctx, "proPasses.claimEmailProPass", subject);
    const now = Date.now();
    const claim = await claimableProPass(ctx, now);
    if (!claim) return { claimed: false };
    // Same transaction as the read above, so the pass is still unbound here.
    const attached = attachProPassUser(claim.pass, claim.identity, now);
    await ctx.db.patch(claim.pass._id, { userId: attached.userId });
    await auditPass(ctx, { at: now, actor: claim.identity.userId, passId: String(claim.pass._id), action: "claim" });
    return { claimed: true };
  },
});

/**
 * When a recipient's account is deleted: remove the email and note from every
 * pass that was theirs (bound to the account, or still email-only for their
 * verified email) and end any that are live. The rows stay, without the email,
 * so the admin history keeps its shape. For the account-deletion flow to call.
 */
export const redactProPassesForDeletedAccount = internalMutation({
  args: { userId: v.string(), email: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const userId = normalizeProPassUserId(args.userId);
    const email = normalizeProPassEmail(args.email);
    const found = new Map<string, Awaited<ReturnType<typeof boundProPasses>>[number]>();
    for (const pass of [
      ...(userId ? await boundProPasses(ctx, userId) : []),
      ...(email ? await unboundEmailProPasses(ctx, email) : []),
    ]) found.set(pass.id, pass);
    for (const pass of found.values()) {
      const ended = revokeProPass(pass, now, "Account deleted");
      await ctx.db.patch(pass._id, {
        email: null,
        note: null,
        revokedAt: ended.revokedAt,
        revokedReason: ended.revokedReason ?? null,
      });
      await auditPass(ctx, { at: now, actor: "system:account-deletion", passId: pass.id, action: "redact" });
    }
    return { redacted: found.size };
  },
});
