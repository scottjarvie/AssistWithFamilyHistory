/**
 * Which friend and tester Pro pass, if any, applies to an account.
 *
 * One lookup for every place Family History decides the plan: website uploads,
 * the AI connector (MCP), background work and the admin overview. No billing:
 * a pass only lifts the account to the Pro storage plan until it ends, and when
 * it ends the person keeps every record and file they made.
 *
 * Only a pass BOUND to the account (`userId` is the owner's Clerk subject)
 * ever counts. An email-only pass is an invitation: it counts once it is bound,
 * and it is bound only to the account that signed Clerk events show holds that
 * verified address right now (see `currentProPassEmailHolder`). A sign-in
 * token's email claim alone never binds or unlocks anything, so an address the
 * account has since given up (or that moved to someone else) cannot be used.
 *
 * Signed Clerk snapshots are applied per account in Clerk's event order: an
 * older snapshot delivered after a newer one is ignored, whether or not it
 * would have added or removed an address (`proPassClerkSnapshots`).
 */
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { requireWebsitePerson } from "../access";
import {
  attachProPassUser,
  findActiveProPass,
  normalizeProPassEmail,
  normalizeProPassUserId,
  proPassHasOwn,
  type ProPassRecord,
} from "./usageLimits/proPasses";

type Ctx = Pick<QueryCtx | MutationCtx, "db" | "auth">;
type PassDoc = Doc<"proPasses">;
export type StoredProPass = ProPassRecord & { id: string; _id: PassDoc["_id"] };

export const toStoredProPass = (row: PassDoc): StoredProPass => ({ ...row, id: String(row._id) });

/** What a deleted account's id becomes wherever a row has to stay (proofs, a deleted admin's passes and audit rows). */
export const PRO_PASS_DELETED_ACCOUNT = "deleted-account";

/** When a pass last started or was renewed: a revoke cut-off applies to passes at or before it. */
export const proPassStartedAt = (pass: Pick<PassDoc, "grantedAt" | "lastExtendedAt">) => Math.max(pass.grantedAt, pass.lastExtendedAt ?? 0);

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One-way key for an email in `proPassEmailOwners`: that table never holds an email. */
export const proPassEmailHash = (email: string) => sha256Hex(`awfh-pro-pass-owner:v1:${email}`);
/** One-way key for an account in the deletion, snapshot and revoke tables: never the Clerk id itself. */
export const proPassAccountHash = (userId: string) => sha256Hex(`awfh-pro-pass-deleted-account:v1:${userId}`);
/** One-way fingerprint of a grant request, so a reused operation id with a different request is recognised. */
export const proPassRequestHash = (request: string) => sha256Hex(`awfh-pro-pass-request:v1:${request}`);
/** One-way key for an erased pass's admin operation id in `proPassRetiredOperations`. */
export const proPassOperationHash = (operationId: string) => sha256Hex(`awfh-pro-pass-operation:v1:${operationId}`);

/** Opaque identifiers for the kit's receipts, including ids rolled off older pass rows. */
export const proPassReceiptOperationId = (operationHash: string) => `op:${operationHash}`;
export async function proPassReceiptOperationHash(id: string): Promise<string> {
  return /^op:[a-f0-9]{64}$/.test(id) ? id.slice(3) : proPassOperationHash(id);
}

/** Keep operator attribution in pass audits without recording the raw Clerk subject. */
export const proPassAuditActor = async (userId: string) => `admin:${await proPassAccountHash(userId)}`;

/** Translate the kit's index names to the equivalent indexes already deployed on this site. */
export function withProPassKitIndexes(ctx: MutationCtx): MutationCtx {
  return {
    ...ctx,
    db: {
      ...ctx.db,
      async insert(table, value) {
        if (table === "proPassReceipts" && "operationId" in value && typeof value.operationId === "string") {
          const operationId = proPassReceiptOperationId(await proPassReceiptOperationHash(value.operationId));
          if (operationId !== value.operationId) {
            const existing = await ctx.db.query("proPassReceipts").withIndex("by_operationId", (q) => q.eq("operationId", operationId)).first();
            if (existing) return existing._id as Awaited<ReturnType<typeof ctx.db.insert<typeof table>>>;
            return ctx.db.insert(table, { ...value, operationId });
          }
        }
        return ctx.db.insert(table, value);
      },
      query(table) {
        const query = ctx.db.query(table);
        if (table !== "proPasses") return query;
        const withIndex = query.withIndex.bind(query);
        return Object.assign(query, {
          withIndex(index: string, range?: Parameters<typeof withIndex>[1]) {
            const name = index === "by_userId_live" ? "by_userId_revokedAt_expiresAt"
              : index === "by_email_live" ? "by_email_userId_revokedAt_expiresAt" : index;
            return withIndex(name as Parameters<typeof withIndex>[0], range);
          },
        });
      },
    },
  };
}

/** When this Clerk account was deleted, or null if it was not. */
export async function proPassAccountDeletedAt(ctx: Pick<Ctx, "db">, userId: string | null): Promise<number | null> {
  if (!userId) return null;
  const userIdHash = await proPassAccountHash(userId);
  const row = await ctx.db.query("proPassDeletedAccounts").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first();
  return row?.deletedAt ?? null;
}

/** Whether this Clerk account was deleted (no pass is ever given to it, bound to it, or counted for it again). */
export async function isDeletedProPassAccount(ctx: Pick<Ctx, "db">, userId: string | null): Promise<boolean> {
  return (await proPassAccountDeletedAt(ctx, userId)) !== null;
}

/** Whether `operationId` belonged to a pass that was erased (so replaying it must not recreate the pass). */
export async function isRetiredProPassOperation(ctx: Pick<Ctx, "db">, operationId: string): Promise<boolean> {
  const operationHash = await proPassOperationHash(operationId);
  const row = await ctx.db.query("proPassRetiredOperations").withIndex("by_operationHash", (q) => q.eq("operationHash", operationHash)).first();
  return row !== null;
}

/**
 * The live bound pass that ends last for this account: one indexed first-row
 * read, so no number of revoked, ended or other passes can crowd it out.
 */
export async function latestLiveBoundProPass(ctx: Pick<Ctx, "db">, userId: string, now: number): Promise<StoredProPass | null> {
  const row = await ctx.db
    .query("proPasses")
    .withIndex("by_userId_revokedAt_expiresAt", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("expiresAt", now))
    .order("desc")
    .first();
  return row ? toStoredProPass(row) : null;
}

/**
 * The revoke cut-off still being applied to this account, if any: while a
 * revoke is still ending the account's other passes in batches, no pass that
 * started at or before it counts, so the revoke takes effect at once.
 */
export async function proPassRevokeCutoff(ctx: Pick<Ctx, "db">, userIdHash: string): Promise<number | null> {
  const row = await ctx.db.query("proPassRevokeCutoffs").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first();
  return row?.revokedThrough ?? null;
}

/**
 * The account's live bound passes that started (granted, or last renewed)
 * after a revoke cut-off, latest end first: the only ones that may count or
 * be kept while that revoke is still ending the older passes in batches.
 * Read through two indexes from the cut-off on, so the older passes still
 * waiting for their batch are never read.
 */
export async function liveBoundProPassesAfter(ctx: Pick<Ctx, "db">, userId: string, now: number, cutoff: number): Promise<PassDoc[]> {
  const found = new Map<string, PassDoc>();
  const keep = (row: PassDoc) => {
    if (row.revokedAt === null && row.expiresAt > now && proPassStartedAt(row) > cutoff) found.set(String(row._id), row);
  };
  for await (const row of ctx.db.query("proPasses").withIndex("by_userId_revokedAt_grantedAt", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("grantedAt", cutoff))) keep(row);
  for await (const row of ctx.db.query("proPasses").withIndex("by_userId_revokedAt_lastExtendedAt", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("lastExtendedAt", cutoff))) keep(row);
  return [...found.values()].sort((a, b) => b.expiresAt - a.expiresAt);
}

/** The live bound pass that counts for this account now: the one that ends last, among those a revoke cut-off leaves. */
export async function countedLiveBoundProPass(ctx: Pick<Ctx, "db">, userId: string, now: number, cutoff: number | null): Promise<StoredProPass | null> {
  if (cutoff === null) return latestLiveBoundProPass(ctx, userId, now);
  const [first] = await liveBoundProPassesAfter(ctx, userId, now, cutoff);
  return first ? toStoredProPass(first) : null;
}

/**
 * The pass that applies to `ownerId` now, or null. Only a bound pass, never a
 * deleted account, and never a pass a revoke in progress has cut off. The
 * same answer for the website, the AI connector, background work and admin views.
 */
export async function activeProPassFor(ctx: Pick<Ctx, "db">, ownerId: string, now: number): Promise<StoredProPass | null> {
  const userId = normalizeProPassUserId(ownerId);
  if (!userId) return null;
  const userIdHash = await proPassAccountHash(userId);
  const deleted = await ctx.db.query("proPassDeletedAccounts").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first();
  if (deleted) return null;
  const pass = await countedLiveBoundProPass(ctx, userId, now, await proPassRevokeCutoff(ctx, userIdHash));
  return pass ? findActiveProPass([pass], { userId }, now) ?? null : null;
}

/** The same lookup, kept under its earlier name for the admin overview. */
export const activeBoundProPassFor = activeProPassFor;

/**
 * The verified email on the caller's own website session, only when that
 * session belongs to `ownerId`. Null for no session, an AI or OAuth identity,
 * a different account, an unverified email, or a missing claim. Used only to
 * say which address to check: it never binds or unlocks a pass by itself.
 */
export async function verifiedSessionEmailFor(ctx: Pick<Ctx, "auth">, ownerId: string): Promise<string | null> {
  let identity: Awaited<ReturnType<typeof requireWebsitePerson>>;
  try {
    identity = await requireWebsitePerson(ctx);
  } catch {
    return null;
  }
  if (normalizeProPassUserId(identity.subject) !== ownerId) return null;
  // Own provider fields only: Clerk sets these on the "convex" token itself.
  if (!proPassHasOwn(identity, "emailVerified") || identity.emailVerified !== true) return null;
  if (!proPassHasOwn(identity, "email")) return null;
  return normalizeProPassEmail(identity.email);
}

/** The signed-in website person and their verified email, or null. */
export async function verifiedWebsitePerson(ctx: Ctx): Promise<{ userId: string; email: string } | null> {
  let subject: string | null;
  try {
    subject = normalizeProPassUserId((await requireWebsitePerson(ctx)).subject);
  } catch {
    return null;
  }
  if (!subject) return null;
  const email = await verifiedSessionEmailFor(ctx, subject);
  return email ? { userId: subject, email } : null;
}

/**
 * The account that holds the verified address behind `emailHash` now, by
 * signed Clerk snapshots: the latest proof, unless that account has since
 * given the address up or was deleted. Clerk lets one address belong to one
 * account at a time, so any older proof of another account is stale.
 */
export async function currentProPassEmailHolder(ctx: Pick<Ctx, "db">, emailHash: string): Promise<string | null> {
  const latest = await ctx.db
    .query("proPassEmailOwners")
    .withIndex("by_emailHash_verifiedAt", (q) => q.eq("emailHash", emailHash))
    .order("desc")
    .first();
  if (!latest || latest.removedAt !== undefined || latest.userId === PRO_PASS_DELETED_ACCOUNT) return null;
  return (await isDeletedProPassAccount(ctx, latest.userId)) ? null : latest.userId;
}

/** Most verified addresses taken from one Clerk event. */
export const PRO_PASS_CLERK_EMAIL_LIMIT = 20;

/** The verified addresses in a Clerk user payload (`email_addresses[].verification.status`), normalized. */
export function verifiedClerkEmails(data: unknown): string[] {
  const list = data && typeof data === "object" ? (data as { email_addresses?: unknown }).email_addresses : undefined;
  if (!Array.isArray(list)) return [];
  const emails: string[] = [];
  for (const entry of list.slice(0, PRO_PASS_CLERK_EMAIL_LIMIT)) {
    if (!entry || typeof entry !== "object") continue;
    const { email_address: address, verification } = entry as { email_address?: unknown; verification?: { status?: unknown } | null };
    if (verification?.status !== "verified") continue;
    const email = normalizeProPassEmail(address);
    if (email) emails.push(email);
  }
  return [...new Set(emails)];
}

/**
 * Apply one signed Clerk snapshot of `userId`'s verified addresses at Clerk's
 * event time `at`. Returns null (and changes nothing) for a deleted account,
 * or for a snapshot no newer than the last one applied for the account, so the
 * newest signed snapshot always wins whatever order Clerk delivers them in,
 * even when the older one would have added an address that has no proof yet.
 * Otherwise every listed address is proved as of `at`, and every address the
 * account held that is not listed is marked given up at `at`; the hashes
 * held and given up are returned so stale bindings can be reconciled.
 */
export async function applyProPassClerkSnapshot(
  ctx: Pick<MutationCtx, "db">, userId: string, emails: readonly string[], at: number,
): Promise<{ held: string[]; removed: string[] } | null> {
  const userIdHash = await proPassAccountHash(userId);
  if (await ctx.db.query("proPassDeletedAccounts").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first()) return null;
  const snapshot = await ctx.db.query("proPassClerkSnapshots").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first();
  if (snapshot && at <= snapshot.at) return null;
  if (snapshot) await ctx.db.patch(snapshot._id, { at });
  else await ctx.db.insert("proPassClerkSnapshots", { userIdHash, at });
  const held = new Set<string>();
  for (const email of emails.slice(0, PRO_PASS_CLERK_EMAIL_LIMIT)) held.add(await proPassEmailHash(email));
  // Addresses the account held until now (at most one snapshot's worth) that this snapshot no longer lists.
  const current = await ctx.db
    .query("proPassEmailOwners")
    .withIndex("by_userId_removedAt", (q) => q.eq("userId", userId).eq("removedAt", undefined))
    .collect();
  const removed: string[] = [];
  for (const proof of current) {
    if (held.has(proof.emailHash)) continue;
    await ctx.db.patch(proof._id, { removedAt: at });
    removed.push(proof.emailHash);
  }
  for (const emailHash of held) {
    const proof = await ctx.db
      .query("proPassEmailOwners")
      .withIndex("by_emailHash_userId", (q) => q.eq("emailHash", emailHash).eq("userId", userId))
      .first();
    if (proof) await ctx.db.patch(proof._id, { verifiedAt: at, removedAt: undefined });
    else await ctx.db.insert("proPassEmailOwners", { emailHash, userId, verifiedAt: at });
  }
  return { held: [...held], removed };
}

/**
 * Bind every live email-only pass for `email` to `userId` in this
 * transaction, with no ownership check: for an admin's explicit account id,
 * or after `bindHeldProPasses` has checked ownership. Returns the ids bound.
 * An address has at most one live email-only pass (a grant to the same
 * address renews it).
 */
export async function attachEmailInvitations(ctx: Pick<MutationCtx, "db">, userId: string, email: string, now: number): Promise<string[]> {
  const pending = await ctx.db
    .query("proPasses")
    .withIndex("by_email_userId_revokedAt_expiresAt", (q) => q.eq("email", email).eq("userId", null).eq("revokedAt", null).gt("expiresAt", now))
    .collect();
  const bound: string[] = [];
  for (const row of pending) {
    const attached = attachProPassUser(toStoredProPass(row), { userId, email, emailVerified: true }, now);
    await ctx.db.patch(row._id, { userId: attached.userId });
    bound.push(String(row._id));
  }
  return bound;
}

/**
 * Bind the live email-only passes for `emails` to `userId`, in this
 * transaction, for each address signed Clerk events show `userId` holds right
 * now (checked here, against the recorded removals and newer holders), never
 * for a deleted account. At most PRO_PASS_CLERK_EMAIL_LIMIT addresses at once.
 * Returns each pass bound with its address hash, so the caller records the
 * binding and can undo it if later Clerk events show it was stale.
 */
export async function bindHeldProPasses(
  ctx: Pick<MutationCtx, "db">, userId: string, emails: readonly string[], now: number,
): Promise<{ passId: string; emailHash: string }[]> {
  if (await isDeletedProPassAccount(ctx, userId)) return [];
  const bound: { passId: string; emailHash: string }[] = [];
  for (const email of [...new Set(emails)].slice(0, PRO_PASS_CLERK_EMAIL_LIMIT)) {
    const emailHash = await proPassEmailHash(email);
    if ((await currentProPassEmailHolder(ctx, emailHash)) !== userId) continue;
    for (const passId of await attachEmailInvitations(ctx, userId, email, now)) bound.push({ passId, emailHash });
  }
  return bound;
}
