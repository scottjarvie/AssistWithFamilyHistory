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
import type { DataModel } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx } from "./_generated/server";
import { authorizeTenantMutation, requireTrustBoundarySuperAdmin, requireWebsitePerson } from "./access";
import {
  estimateProPassDocBytes,
  makeProPassAdminFunctions,
  PRO_PASS_COUNT_BYTE_BUDGET,
  PRO_PASS_COUNT_SCAN_LIMIT,
  proPassAdminHandlers,
  type CountProPassesResult,
} from "./lib/usageLimits/proPassConvex";
import { countProPassRows, matchesProPassFilter, matchesProPassSearch, toProPassAdminRow } from "./lib/usageLimits/proPassAdmin";
import { attachProPassUser, isProPassActive, normalizeProPassUserId } from "./lib/usageLimits/proPasses";
import { internal } from "./_generated/api";
import {
  claimableProPass,
  isDeletedProPassAccount,
  isRetiredProPassOperation,
  latestProPassEmailOwner,
  liveBoundProPasses,
  PRO_PASS_ACCOUNT_LOOKUP_LIMIT,
  PRO_PASS_CLERK_EMAIL_LIMIT,
  proPassAccountHash,
  proPassEmailHash,
  proPassOperationHash,
  recordProPassEmailOwner,
  recordProPassEmailOwnerHash,
  toStoredProPass,
  verifiedWebsitePerson,
  type StoredProPass,
} from "./lib/proPassAccess";

const AUDIT_REASON = "Complimentary friend or tester Pro pass";
/** Who a claim is recorded as in the audit: never the recipient's own Clerk id. */
const CLAIM_ACTOR = "system:email-claim";

/** The Convex control-plane admin, or a throw. */
export async function requireProPassAdmin(ctx: Parameters<typeof requireWebsitePerson>[0]): Promise<string> {
  const subject = (await requireWebsitePerson(ctx)).subject;
  requireTrustBoundarySuperAdmin(subject);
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
 */
export const countProPasses = queryGeneric({
  args: { status: v.optional(filterValidator), search: v.optional(v.string()) },
  handler: async (ctx, args): Promise<CountProPassesResult> => {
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
    return {
      counts: countProPassRows(matching),
      total: matching.filter((row) => matchesProPassFilter(row, status)).length,
      exact,
      truncated: !exact,
      cappedAt: exact ? null : rows.length,
      cappedBy,
    };
  },
});

export const extendFriendProPass = passes.extendFriendProPass;
export const revokeFriendProPass = passes.revokeFriendProPass;

/**
 * The kit's grant, refusing an account that was deleted (a deleted account
 * never gets Pro again) and the replay of a grant whose pass was erased (it
 * would otherwise recreate the erased email and note).
 */
export const grantFriendProPass = mutationGeneric({
  args: { email: optionalText, userId: optionalText, durationDays: v.optional(v.number()), note: optionalText, operationId: v.string() },
  handler: async (ctx, args) => {
    await requireAdminOrRefuse(ctx);
    if (await isDeletedProPassAccount(ctx, normalizeProPassUserId(args.userId))) throw accountDeleted();
    if (await isRetiredProPassOperation(ctx, args.operationId)) {
      throw refuse("operation_retired", "That grant was for an account that has since been deleted. Start a new grant.");
    }
    return handlers.grant(ctx, args);
  },
});

/** Other live passes for the same account or email as `pass`. */
async function otherLivePasses(ctx: Pick<MutationCtx, "db">, pass: { _id: unknown; userId: string | null; email: string | null }, now: number) {
  const others = new Set<string>();
  const live = (row: { _id: unknown; revokedAt: number | null; expiresAt: number }) =>
    String(row._id) !== String(pass._id) && isProPassActive(row, now);
  if (pass.userId) {
    for (const row of await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", pass.userId)).take(PRO_PASS_ACCOUNT_LOOKUP_LIMIT)) {
      if (live(row)) others.add(String(row._id));
    }
  }
  if (pass.email) {
    for (const row of await ctx.db.query("proPasses").withIndex("by_email", (q) => q.eq("email", pass.email)).take(PRO_PASS_ACCOUNT_LOOKUP_LIMIT)) {
      if (live(row)) others.add(String(row._id));
    }
  }
  return others.size;
}

/**
 * The kit's "Give Pro again", refusing a pass whose account was deleted, and a
 * pass whose account or email already has another live pass (so there are
 * never two, and revoking one always ends Pro).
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
      if (await otherLivePasses(ctx, pass, Date.now())) {
        throw refuse("already_live", "This person already has a live pass. Use +1 year on that one instead.");
      }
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

/**
 * Signed Clerk `user.created` / `user.updated`: note (as hashes) the account's
 * verified addresses, so deleting the account later also erases unclaimed
 * passes for an address that was never seen in a website session.
 */
export const recordProPassEmailOwnersFromClerk = internalMutation({
  args: { userId: v.string(), emailHashes: v.array(v.string()) },
  handler: async (ctx, args) => {
    const userId = normalizeProPassUserId(args.userId);
    if (!userId || (await isDeletedProPassAccount(ctx, userId))) return { recorded: 0 };
    const now = Date.now();
    const hashes = [...new Set(args.emailHashes)].slice(0, PRO_PASS_CLERK_EMAIL_LIMIT);
    for (const emailHash of hashes) await recordProPassEmailOwnerHash(ctx, userId, emailHash, now);
    return { recorded: hashes.length };
  },
});

/** Passes and owner rows handled per erasure step; the rest continue in a scheduled step. */
export const PRO_PASS_REDACTION_BATCH = 50;
const DELETION_ACTOR = "system:account-deletion";
/** The only reason an erased pass shows: never the admin's earlier free-text reason. */
export const PRO_PASS_DELETED_REASON = "Account deleted";

const operationIdsOf = (pass: StoredProPass): string[] => {
  const ids = (pass as { appliedOperationIds?: unknown }).appliedOperationIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
};

const isRedacted = (pass: StoredProPass) =>
  pass.email === null && pass.userId === null && pass.note === null && pass.revokedAt !== null
  && pass.revokedReason === PRO_PASS_DELETED_REASON && operationIdsOf(pass).length === 0;

/**
 * Erase a pass: remove the email, the account id, the note, any earlier
 * revocation reason and the raw operation ids (kept only as hashes, so a replay
 * is refused), and end it (keeping an earlier end time). Already-erased passes
 * are left alone, so a retried webhook writes nothing twice.
 */
async function redactPass(ctx: MutationCtx, pass: StoredProPass, now: number) {
  if (isRedacted(pass)) return false;
  for (const operationId of operationIdsOf(pass)) {
    const operationHash = await proPassOperationHash(operationId);
    const known = await ctx.db.query("proPassRetiredOperations").withIndex("by_operationHash", (q) => q.eq("operationHash", operationHash)).first();
    if (!known) await ctx.db.insert("proPassRetiredOperations", { operationHash, retiredAt: now });
  }
  await ctx.db.patch(pass._id, {
    email: null, userId: null, note: null, appliedOperationIds: [],
    revokedAt: pass.revokedAt ?? now, revokedReason: PRO_PASS_DELETED_REASON,
  });
  await auditPass(ctx, { at: now, actor: DELETION_ACTOR, passId: pass.id, action: "redact" });
  return true;
}

type RedactionPhase = "bound" | "collect" | "unbound" | "owners";

/**
 * When a recipient's Clerk account is deleted (the signed `user.deleted`
 * webhook): remember the account as deleted (by hash), erase every pass that
 * was theirs and end any that are live. The rows stay, without email, account
 * id, note or reason, so the admin history keeps its shape.
 *
 * - `bound`: first records the deleted account (so no claim, grant, "Give Pro
 *   again" or plan lookup reaches it again), then erases every pass bound to it.
 * - `collect`: pages through ALL of the account's email proofs, keeping the
 *   addresses it was the latest to prove, plus the verified addresses in the
 *   deletion event itself (unless a different account proved them later).
 * - `unbound`: erases every unclaimed pass whose email is one of those,
 *   including passes given after the person's last visit.
 * - `owners`: only then removes the account's email proofs.
 *
 * Bounded: each step handles one page and schedules the next, so any number
 * of passes or proofs finishes. Idempotent: a retried or doubled webhook erases
 * nothing twice and writes no second audit row.
 */
export const redactProPassesForDeletedAccount = internalMutation({
  args: {
    userId: v.string(),
    phase: v.optional(v.union(v.literal("bound"), v.literal("collect"), v.literal("unbound"), v.literal("owners"))),
    cursor: v.optional(v.union(v.string(), v.null())),
    emailHashes: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args): Promise<{ redacted: number; done: boolean }> => {
    const now = Date.now();
    const userId = normalizeProPassUserId(args.userId);
    if (!userId) return { redacted: 0, done: true };
    const phase: RedactionPhase = args.phase ?? "bound";
    const hashes = [...new Set(args.emailHashes ?? [])];
    const next = (nextPhase: RedactionPhase, cursor: string | null, emailHashes: string[]) =>
      ctx.scheduler.runAfter(0, internal.proPasses.redactProPassesForDeletedAccount, {
        userId, phase: nextPhase, cursor, emailHashes,
      });
    let redacted = 0;

    if (phase === "bound") {
      if (!(await isDeletedProPassAccount(ctx, userId))) {
        await ctx.db.insert("proPassDeletedAccounts", { userIdHash: await proPassAccountHash(userId), deletedAt: now });
      }
      // Erasing clears `userId`, so each step simply takes the next batch still bound.
      const rows = await ctx.db.query("proPasses").withIndex("by_userId", (q) => q.eq("userId", userId)).take(PRO_PASS_REDACTION_BATCH);
      for (const row of rows) if (await redactPass(ctx, toStoredProPass(row), now)) redacted += 1;
      if (rows.length === PRO_PASS_REDACTION_BATCH) {
        await next("bound", null, hashes);
      } else {
        // Addresses from the deletion event count unless another account proved them since.
        const fromEvent: string[] = [];
        for (const hash of hashes) {
          const latest = await latestProPassEmailOwner(ctx, hash);
          if (latest === null || latest === userId) fromEvent.push(hash);
        }
        await next("collect", null, fromEvent);
      }
      return { redacted, done: false };
    }

    if (phase === "collect") {
      const page = await ctx.db
        .query("proPassEmailOwners")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .paginate({ numItems: PRO_PASS_REDACTION_BATCH, cursor: args.cursor ?? null });
      const owned = new Set(hashes);
      for (const row of page.page) {
        if ((await latestProPassEmailOwner(ctx, row.emailHash)) === userId) owned.add(row.emailHash);
      }
      if (!page.isDone) await next("collect", page.continueCursor, [...owned]);
      else await next(owned.size ? "unbound" : "owners", null, [...owned]);
      return { redacted, done: false };
    }

    if (phase === "unbound") {
      const owned = new Set(hashes);
      const page = await ctx.db
        .query("proPasses")
        .withIndex("by_userId", (q) => q.eq("userId", null))
        .paginate({ numItems: PRO_PASS_REDACTION_BATCH, cursor: args.cursor ?? null });
      for (const row of page.page) {
        if (row.email !== null && owned.has(await proPassEmailHash(row.email))) {
          if (await redactPass(ctx, toStoredProPass(row), now)) redacted += 1;
        }
      }
      await (page.isDone ? next("owners", null, []) : next("unbound", page.continueCursor, hashes));
      return { redacted, done: false };
    }

    const owners = await ctx.db
      .query("proPassEmailOwners")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(PRO_PASS_REDACTION_BATCH);
    for (const owner of owners) await ctx.db.delete(owner._id);
    if (owners.length === PRO_PASS_REDACTION_BATCH) {
      await next("owners", null, []);
      return { redacted, done: false };
    }
    return { redacted, done: true };
  },
});
