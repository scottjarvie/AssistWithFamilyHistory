/**
 * Which friend and tester Pro pass, if any, applies to an account.
 *
 * One lookup for every place Family History decides the plan: website uploads,
 * the AI connector (MCP), background work and the admin overview. No billing:
 * a pass only lifts the account to the Pro storage plan until it ends, and when
 * it ends the person keeps every record and file they made.
 *
 * Two ways a pass can match, both decided on the server:
 *
 * - **Bound to the account.** A pass whose `userId` is the owner's Clerk
 *   subject. This is the only path an AI connection or background job can use,
 *   because neither carries the person's email.
 * - **Email-only, before it is bound.** An unbound pass (`userId: null`) whose
 *   email equals the verified email on the person's own website session, read
 *   from the Clerk token for that very owner. Never from a request argument,
 *   never from an AI/OAuth identity, never for a different owner. A pass bound
 *   to another account never matches here, so an email that moves to a new
 *   account cannot take over someone else's pass.
 *
 * Live lookups read only unrevoked passes that have not ended yet, through the
 * site's compound indexes, so old, revoked or expired rows can never crowd a
 * live pass out of a bounded read.
 */
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { requireWebsitePerson } from "../access";
import {
  findActiveProPass,
  normalizeProPassEmail,
  normalizeProPassUserId,
  proPassHasOwn,
  type ProPassRecord,
} from "./usageLimits/proPasses";

type Ctx = Pick<QueryCtx | MutationCtx, "db" | "auth">;
type PassDoc = Doc<"proPasses">;
export type StoredProPass = ProPassRecord & { id: string; _id: PassDoc["_id"] };

/** Most live passes read per account or email. More than this is an admin mistake, not a real account. */
export const PRO_PASS_ACCOUNT_LOOKUP_LIMIT = 50;
/** How often a known email owner's proof is refreshed (writes at most once a day per person). */
export const PRO_PASS_OWNER_REFRESH_MS = 24 * 60 * 60 * 1000;

export const toStoredProPass = (row: PassDoc): StoredProPass => ({ ...row, id: String(row._id) });

/**
 * The verified email on the caller's own website session, only when that
 * session belongs to `ownerId`. Null for no session, an AI or OAuth identity,
 * a different account, an unverified email, or a missing claim.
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

/** Live (unrevoked, not yet ended) passes bound to this account, latest end first. */
export async function liveBoundProPasses(ctx: Pick<Ctx, "db">, userId: string, now: number): Promise<StoredProPass[]> {
  const rows = await ctx.db
    .query("proPasses")
    .withIndex("by_userId_revokedAt_expiresAt", (q) => q.eq("userId", userId).eq("revokedAt", null).gt("expiresAt", now))
    .order("desc")
    .take(PRO_PASS_ACCOUNT_LOOKUP_LIMIT);
  return rows.map(toStoredProPass);
}

/** Live unbound (email-only) passes for this normalized email, latest end first. */
export async function liveUnboundEmailProPasses(ctx: Pick<Ctx, "db">, email: string, now: number): Promise<StoredProPass[]> {
  const rows = await ctx.db
    .query("proPasses")
    .withIndex("by_email_userId_revokedAt_expiresAt", (q) =>
      q.eq("email", email).eq("userId", null).eq("revokedAt", null).gt("expiresAt", now))
    .order("desc")
    .take(PRO_PASS_ACCOUNT_LOOKUP_LIMIT);
  return rows.map(toStoredProPass);
}

/** The bound pass that applies to `userId` now, for code with no website session (MCP, jobs, admin views). */
export async function activeBoundProPassFor(ctx: Pick<Ctx, "db">, userId: string, now: number): Promise<StoredProPass | null> {
  if (await isDeletedProPassAccount(ctx, userId)) return null;
  return findActiveProPass(await liveBoundProPasses(ctx, userId, now), { userId }, now) ?? null;
}

/**
 * The active pass that applies to `ownerId` now, or null. Bound passes always
 * count; an email-only pass counts only on that owner's own verified website
 * session (see the module note).
 */
export async function activeProPassFor(ctx: Ctx, ownerId: string, now: number): Promise<StoredProPass | null> {
  const userId = normalizeProPassUserId(ownerId);
  if (!userId) return null;
  // A deleted account never has Pro, even on a sign-in token that is still valid.
  if (await isDeletedProPassAccount(ctx, userId)) return null;
  const bound = await liveBoundProPasses(ctx, userId, now);
  const email = await verifiedSessionEmailFor(ctx, userId);
  const unbound = email ? await liveUnboundEmailProPasses(ctx, email, now) : [];
  return findActiveProPass([...bound, ...unbound], { userId, email, emailVerified: email !== null }, now) ?? null;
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

/** The email-only pass this signed-in person may bind to their account now. */
export async function claimableProPass(ctx: Ctx, now: number) {
  const person = await verifiedWebsitePerson(ctx);
  if (!person) return null;
  const identity = { userId: person.userId, email: person.email, emailVerified: true };
  const pass = findActiveProPass(await liveUnboundEmailProPasses(ctx, person.email, now), identity, now);
  return pass ? { pass, identity } : null;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One-way key for an email in `proPassEmailOwners`: that table never holds an email. */
export const proPassEmailHash = (email: string) => sha256Hex(`awfh-pro-pass-owner:v1:${email}`);
/** One-way key for a deleted account in `proPassDeletedAccounts`: never the Clerk id itself. */
export const proPassAccountHash = (userId: string) => sha256Hex(`awfh-pro-pass-deleted-account:v1:${userId}`);
/** One-way key for an erased pass's admin operation id in `proPassRetiredOperations`. */
export const proPassOperationHash = (operationId: string) => sha256Hex(`awfh-pro-pass-operation:v1:${operationId}`);

type OwnerRow = Doc<"proPassEmailOwners">;

/** A proof whose address the account has since given up (a removal newer than the proof). */
export const isRemovedProPassProof = (row: Pick<OwnerRow, "verifiedAt" | "removedAt">) =>
  typeof row.removedAt === "number" && row.removedAt > row.verifiedAt;

/**
 * Remember (as hashes) that `userId` proved the email behind `emailHash` at
 * `at`. A proof only ever moves forward in time, so a late, out-of-order event
 * can never make an older holder look newer than the account that proved the
 * address since; a proof newer than a recorded removal takes the address back.
 * Website visits (`visit`) refresh at most once a day, unless the account is not
 * currently the holder; Clerk events (`clerk`) carry Clerk's own event time.
 */
export async function recordProPassEmailOwnerHash(
  ctx: Pick<MutationCtx, "db">, userId: string, emailHash: string, at: number, source: "visit" | "clerk" = "visit",
) {
  const existing = await ctx.db
    .query("proPassEmailOwners")
    .withIndex("by_emailHash_userId", (q) => q.eq("emailHash", emailHash).eq("userId", userId))
    .first();
  if (!existing) {
    await ctx.db.insert("proPassEmailOwners", { emailHash, userId, verifiedAt: at });
    return;
  }
  if (isRemovedProPassProof(existing)) {
    if (at > (existing.removedAt as number)) await ctx.db.patch(existing._id, { verifiedAt: at, removedAt: undefined });
    return;
  }
  if (at <= existing.verifiedAt) return;
  const due = source === "clerk"
    || at - existing.verifiedAt >= PRO_PASS_OWNER_REFRESH_MS
    || (await latestProPassEmailOwner(ctx, emailHash)) !== userId;
  if (due) await ctx.db.patch(existing._id, { verifiedAt: at });
}

/**
 * Record, from a signed Clerk event at `at`, that `userId` no longer holds any
 * proved address missing from `heldHashes`. Only a removal newer than the
 * proof counts, and the EARLIEST such removal is kept (an earlier signed
 * snapshot delivered after a later one moves the removal back), so the order
 * of delivery never changes the outcome. Passes given after a removal are
 * never treated as that account's.
 */
export async function recordProPassEmailRemovals(ctx: Pick<MutationCtx, "db">, userId: string, heldHashes: ReadonlySet<string>, at: number) {
  for await (const row of ctx.db.query("proPassEmailOwners").withIndex("by_userId", (q) => q.eq("userId", userId))) {
    if (heldHashes.has(row.emailHash) || at <= row.verifiedAt) continue;
    if (isRemovedProPassProof(row) && (row.removedAt as number) <= at) continue;
    await ctx.db.patch(row._id, { removedAt: at });
  }
}

/** The same rule for a deleted account's fences (its proofs are gone): keep the earliest removal. */
export async function recordProPassFenceRemovals(ctx: Pick<MutationCtx, "db">, holderHash: string, heldHashes: ReadonlySet<string>, at: number) {
  for await (const fence of ctx.db.query("proPassEmailFences").withIndex("by_holderHash", (q) => q.eq("holderHash", holderHash))) {
    if (heldHashes.has(fence.emailHash) || at <= fence.heldFrom) continue;
    if (typeof fence.removedAt === "number" && fence.removedAt > fence.heldFrom && fence.removedAt <= at) continue;
    await ctx.db.patch(fence._id, { removedAt: at });
  }
}

/**
 * Turn a deleted account's proof into a fence before the proof is removed:
 * the address hash, a hash of the account id, when it held the address from
 * and when it gave it up. Idempotent (one fence per address and account).
 */
export async function fenceProPassProof(ctx: Pick<MutationCtx, "db">, proof: OwnerRow, holderHash: string) {
  const removedAt = isRemovedProPassProof(proof) ? proof.removedAt : undefined;
  const known = await ctx.db
    .query("proPassEmailFences")
    .withIndex("by_emailHash_holderHash", (q) => q.eq("emailHash", proof.emailHash).eq("holderHash", holderHash))
    .first();
  if (!known) {
    await ctx.db.insert("proPassEmailFences", { emailHash: proof.emailHash, holderHash, heldFrom: proof.verifiedAt, ...(removedAt !== undefined ? { removedAt } : {}) });
  } else if (proof.verifiedAt > known.heldFrom || (removedAt !== undefined && (known.removedAt === undefined || removedAt < known.removedAt))) {
    await ctx.db.patch(known._id, {
      heldFrom: Math.max(known.heldFrom, proof.verifiedAt),
      ...(removedAt !== undefined && (known.removedAt === undefined || removedAt < known.removedAt) ? { removedAt } : {}),
    });
  }
}

/**
 * Whether any account other than `userId` (live proofs) or `holderHash`
 * (fences of deleted accounts) proved the address after `asOf`. A deleted
 * newer holder still counts, through its fence, so deleting it never lets an
 * older holder's later deletion reach passes that were not the older holder's.
 */
export async function proPassNewerHolderSince(ctx: Pick<Ctx, "db">, emailHash: string, asOf: number, userId: string, holderHash: string) {
  const proofs = ctx.db.query("proPassEmailOwners").withIndex("by_emailHash_verifiedAt", (q) => q.eq("emailHash", emailHash).gt("verifiedAt", asOf));
  for await (const proof of proofs) if (proof.userId !== userId) return true;
  const fences = ctx.db.query("proPassEmailFences").withIndex("by_emailHash_heldFrom", (q) => q.eq("emailHash", emailHash).gt("heldFrom", asOf));
  for await (const fence of fences) if (fence.holderHash !== holderHash) return true;
  return false;
}

/**
 * Remember that `userId` proved verified `email` on its own website session,
 * as a hash only. Recorded on every verified visit (not only when a pass names
 * the email yet), so a pass given later is still found if the account is
 * deleted before claiming it. Signed Clerk account events add the same proof
 * for addresses never seen in a website session.
 */
export async function recordProPassEmailOwner(ctx: Pick<MutationCtx, "db">, person: { userId: string; email: string }, now: number) {
  await recordProPassEmailOwnerHash(ctx, person.userId, await proPassEmailHash(person.email), now);
}

/**
 * The account that currently holds the email behind `emailHash`: the latest
 * proof, unless it was given up since, or a deleted account proved the
 * address after it (its fence).
 */
export async function latestProPassEmailOwner(ctx: Pick<Ctx, "db">, emailHash: string): Promise<string | null> {
  const latest = await ctx.db
    .query("proPassEmailOwners")
    .withIndex("by_emailHash_verifiedAt", (q) => q.eq("emailHash", emailHash))
    .order("desc")
    .first();
  if (!latest || isRemovedProPassProof(latest)) return null;
  const newerDeleted = await ctx.db
    .query("proPassEmailFences")
    .withIndex("by_emailHash_heldFrom", (q) => q.eq("emailHash", emailHash).gt("heldFrom", latest.verifiedAt))
    .first();
  return newerDeleted ? null : latest.userId;
}

/** When this Clerk account was deleted, or null if it was not. */
export async function proPassAccountDeletedAt(ctx: Pick<Ctx, "db">, userId: string | null): Promise<number | null> {
  if (!userId) return null;
  const userIdHash = await proPassAccountHash(userId);
  const row = await ctx.db.query("proPassDeletedAccounts").withIndex("by_userIdHash", (q) => q.eq("userIdHash", userIdHash)).first();
  return row?.deletedAt ?? null;
}

/** Whether this Clerk account was deleted (no pass is ever given to it, claimed by it, or counted for it again). */
export async function isDeletedProPassAccount(ctx: Pick<Ctx, "db">, userId: string | null): Promise<boolean> {
  return (await proPassAccountDeletedAt(ctx, userId)) !== null;
}

/** Whether `operationId` belonged to a pass that was erased (so replaying it must not recreate the pass). */
export async function isRetiredProPassOperation(ctx: Pick<Ctx, "db">, operationId: string): Promise<boolean> {
  const operationHash = await proPassOperationHash(operationId);
  const row = await ctx.db.query("proPassRetiredOperations").withIndex("by_operationHash", (q) => q.eq("operationHash", operationHash)).first();
  return row !== null;
}

/** Most verified addresses taken from one Clerk event. */
export const PRO_PASS_CLERK_EMAIL_LIMIT = 20;

/** Hash the verified addresses in a Clerk user payload (`email_addresses[].verification.status`). */
export async function verifiedClerkEmailHashes(data: unknown): Promise<string[]> {
  const list = data && typeof data === "object" ? (data as { email_addresses?: unknown }).email_addresses : undefined;
  if (!Array.isArray(list)) return [];
  const hashes: string[] = [];
  for (const entry of list.slice(0, PRO_PASS_CLERK_EMAIL_LIMIT)) {
    if (!entry || typeof entry !== "object") continue;
    const { email_address: address, verification } = entry as { email_address?: unknown; verification?: { status?: unknown } | null };
    if (verification?.status !== "verified") continue;
    const email = normalizeProPassEmail(address);
    if (email) hashes.push(await proPassEmailHash(email));
  }
  return [...new Set(hashes)];
}
