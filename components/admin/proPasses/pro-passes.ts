// assist-usage-limits-pro-passes v1.0.0 sha256:39d4d047ee20e44d82ab9f637a0ac333282f571bd914e561cb71f12a70b3fc9e
// Synced from assistwithlife shared/usage-limits/pro-passes.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family friend and tester Pro passes — framework-free, no payments.
 * Design: docs/upload-limits-design.md §13. Canonical copy lives in assistwithlife;
 * sites receive it through scripts/sync-usage-limits.mjs (as usageLimits/proPasses.ts)
 * and must not edit it locally.
 *
 * An admin gives a friend or tester Pro for a set time (one year by default) by email, before
 * they have even signed up, or by user id. A pass is a plain record: these helpers create, read,
 * extend, revoke and re-grant it, and the site stores it in its own `proPasses` table. Pass the
 * matching record to `hasProAccess({ ..., proPass })` in pro-gates. Nothing here touches billing.
 *
 * Self-contained on purpose (no imports): sites copy it under a different file name.
 */

export const USAGE_LIMITS_PRO_PASSES_VERSION = "1.0.0";

// Object.hasOwn, captured once and typed here so sites whose Convex tsconfig uses lib ES2021 still
// compile, and so neither a replaced Object.prototype.hasOwnProperty nor a later Object.hasOwn
// swap changes how own properties are read.
const hasOwn: (o: object, key: PropertyKey) => boolean =
  (Object as unknown as { hasOwn: (o: object, key: PropertyKey) => boolean }).hasOwn;

/** The same captured own-property check, for a site's sign-in lookup (see design §13). */
export const proPassHasOwn = (o: unknown, key: PropertyKey): boolean => o !== null && typeof o === "object" && hasOwn(o, key);

export const DAY_MS = 86_400_000;
/** One year: the default length of a friend or tester pass. */
export const DEFAULT_PRO_PASS_DAYS = 365;
/** The one-click lengths for an admin form; any whole number from 1 to MAX_PRO_PASS_DAYS also works. */
export const PRO_PASS_DURATION_PRESETS: readonly number[] = Object.freeze([30, 90, 365]);
/** Ten years: the longest a single grant, extension or re-grant may add. */
export const MAX_PRO_PASS_DAYS = 3650;
/** A pass with this many days or fewer left shows as "expiring_soon". */
export const PRO_PASS_EXPIRING_SOON_DAYS = 30;
export const MAX_PRO_PASS_NOTE_LENGTH = 500;
const MAX_ID_LENGTH = 256;

export type ProPassRecord = {
  /** The site's row id, when it has one. Passed through untouched. */
  id?: string;
  /** Normalized (trimmed, lowercase) email, or null for a pass granted by user id only. */
  email: string | null;
  /** The account's user id (Clerk subject / ownerId), or null until the friend signs up. */
  userId: string | null;
  grantedAt: number;
  expiresAt: number;
  /** Total days given: the grant plus every extension. */
  durationDays: number;
  note: string | null;
  /** Who granted or last re-granted the pass (an admin's user id or email). */
  grantedBy: string;
  /** Set once revoked. Only regrantProPass clears it. */
  revokedAt: number | null;
  revokedReason?: string | null;
  lastExtendedAt?: number | null;
};

export type ProPassStatus = "active" | "expiring_soon" | "expired" | "revoked";

export type ProPassErrorCode =
  | "invalid_email"
  | "invalid_user_id"
  | "missing_identity"
  | "invalid_duration"
  | "invalid_time"
  | "invalid_note"
  | "invalid_granted_by"
  | "revoked"
  | "user_mismatch"
  | "unverified_email"
  | "email_mismatch"
  | "inactive"
  | "identity_conflict"
  | "invalid_pass";

/** Every refusal from this module. `code` is stable; `message` is plain English for an admin page. */
export class ProPassError extends Error {
  readonly code: ProPassErrorCode;
  constructor(code: ProPassErrorCode, message: string) {
    super(message);
    this.name = "ProPassError";
    this.code = code;
  }
}

// ---- Normalizing ----------------------------------------------------------------

// Strict on purpose: a typo in a friend's address should fail at the form, not silently miss.
const LOCAL_PART = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LEVEL = /^[a-z]{2,63}$|^xn--[a-z0-9-]{1,59}$/;

/**
 * Trim and lowercase an email and check it is a real-looking address. Returns null for anything
 * else (empty, missing @, spaces, a domain with no dot, over 254 characters, not a string).
 */
export function normalizeProPassEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const value = email.trim().toLowerCase();
  if (value.length < 3 || value.length > 254) return null;
  const at = value.lastIndexOf("@");
  if (at <= 0 || value.indexOf("@") !== at) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.length > 64 || !LOCAL_PART.test(local)) return null;
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((l) => DOMAIN_LABEL.test(l))) return null;
  if (!TOP_LEVEL.test(labels[labels.length - 1])) return null;
  return value;
}

/** A trimmed user id, or null when it is missing, blank, too long or holds control characters. */
export function normalizeProPassUserId(userId: unknown): string | null {
  if (typeof userId !== "string") return null;
  const value = userId.trim();
  if (!value || value.length > MAX_ID_LENGTH || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

/**
 * The latest instant a pass may start, end or be checked at: 2500-01-01 UTC. Every timestamp is a
 * whole number of milliseconds from 0 to this, so a negative clock or a huge expiry (which would
 * mean Pro forever, and swallow further extensions) is refused rather than trusted.
 */
export const MAX_PRO_PASS_TIME_MS = 16_725_225_600_000;

const isTime = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= MAX_PRO_PASS_TIME_MS;

function requireTime(now: unknown, label = "now"): number {
  if (!isTime(now)) throw new ProPassError("invalid_time", `${label} must be a whole-millisecond timestamp from 1970 to 2500`);
  return now;
}

/** `from` plus `days`, refused when the end would fall past MAX_PRO_PASS_TIME_MS or not move forward. */
function endAfter(from: number, days: number): number {
  const end = from + days * DAY_MS;
  if (!isTime(end) || end <= from) {
    throw new ProPassError("invalid_duration", "That length would end the pass after 2500; pick fewer days");
  }
  return end;
}

function requireDays(days: unknown, label = "durationDays"): number {
  if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 1 || days > MAX_PRO_PASS_DAYS) {
    throw new ProPassError("invalid_duration", `${label} must be a whole number of days from 1 to ${MAX_PRO_PASS_DAYS}`);
  }
  return days;
}

function cleanText(value: unknown, code: "invalid_note", label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ProPassError(code, `${label} must be text`);
  const text = value.trim();
  if (text.length > MAX_PRO_PASS_NOTE_LENGTH) throw new ProPassError(code, `${label} must be ${MAX_PRO_PASS_NOTE_LENGTH} characters or fewer`);
  return text || null;
}

function requireGrantedBy(value: unknown): string {
  const id = normalizeProPassUserId(value);
  if (!id) throw new ProPassError("invalid_granted_by", "grantedBy must name the admin giving the pass");
  return id;
}

// ---- Own-property reads ---------------------------------------------------------

// Every read of a pass, an input or an identity goes through ownField, so a value inherited from a
// prototype (or a polluted Object.prototype) never creates, extends, revokes, grants, matches or
// binds anything.
const ownField = (o: unknown, key: string): unknown =>
  o !== null && typeof o === "object" && hasOwn(o, key)
    ? (o as Record<string, unknown>)[key]
    : undefined;

/** The verified sign-in email of `who`, or null. Only an own `emailVerified: true` counts. */
function verifiedEmail(who: unknown): string | null {
  return ownField(who, "emailVerified") === true ? normalizeProPassEmail(ownField(who, "email")) : null;
}

type Binding = { kind: "unbound" } | { kind: "bound"; userId: string } | { kind: "invalid" };

/**
 * How a stored pass is bound. Unbound needs an explicit own `userId: null`; bound needs an own,
 * already-normalized user id. Anything else (missing, inherited, blank, padded, not a string) is
 * invalid and never matches, binds or renews.
 */
function bindingOf(pass: unknown): Binding {
  if (pass === null || typeof pass !== "object" || !hasOwn(pass, "userId")) return { kind: "invalid" };
  const raw = ownField(pass, "userId");
  if (raw === null) return { kind: "unbound" };
  const id = normalizeProPassUserId(raw);
  return id !== null && id === raw ? { kind: "bound", userId: id } : { kind: "invalid" };
}

/**
 * A stored pass must carry its own `revokedAt`: null, or the whole-millisecond time it was revoked.
 * Missing, inherited, own `undefined` or any other value means the record is malformed: it never
 * counts as active, and nothing but revoke will change or renew it.
 */
const hasRevokeState = (pass: unknown) => {
  if (pass === null || typeof pass !== "object" || !hasOwn(pass, "revokedAt")) return false;
  const r = (pass as Record<string, unknown>).revokedAt;
  return r === null || isTime(r);
};

/** Binding plus revoke state: what every change except revoke needs before it touches a record. */
function requireStored(pass: unknown): Binding & { kind: "unbound" | "bound" } {
  const b = bindingOf(pass);
  if (b.kind === "invalid") throw new ProPassError("invalid_pass", "This pass record has a missing or invalid user id field");
  if (!hasRevokeState(pass)) throw new ProPassError("invalid_pass", "This pass record has a missing or invalid revokedAt field");
  return b;
}

const isRevoked = (pass: unknown) => {
  const r = ownField(pass, "revokedAt");
  return r !== null && r !== undefined;
};

// ---- Creating and changing -----------------------------------------------------

export type CreateProPassInput = {
  id?: string;
  /** The friend's email. Works before they sign up. */
  email?: string | null;
  /** The friend's user id, when they already have an account. */
  userId?: string | null;
  /** Defaults to DEFAULT_PRO_PASS_DAYS (365). */
  durationDays?: number;
  note?: string | null;
  grantedBy: string;
  now: number;
};

const given = (v: unknown) => v !== undefined && v !== null && v !== "";

/**
 * A new pass. Needs an email or a user id (or both), a whole number of days from 1 to 3650 and a
 * real `now`; anything else throws ProPassError so nothing half-valid is ever stored. Input fields
 * are read as own properties only.
 */
export function createProPass(input: CreateProPassInput): ProPassRecord {
  const now = requireTime(ownField(input, "now"));
  const durationDays = requireDays(ownField(input, "durationDays") ?? DEFAULT_PRO_PASS_DAYS);
  const rawEmail = ownField(input, "email");
  const rawUser = ownField(input, "userId");
  const email = given(rawEmail) ? normalizeProPassEmail(rawEmail) : null;
  if (given(rawEmail) && !email) throw new ProPassError("invalid_email", "That email address does not look right");
  const userId = given(rawUser) ? normalizeProPassUserId(rawUser) : null;
  if (given(rawUser) && !userId) throw new ProPassError("invalid_user_id", "That user id is not valid");
  if (!email && !userId) throw new ProPassError("missing_identity", "Give an email or a user id for the pass");
  const pass: ProPassRecord = {
    email,
    userId,
    grantedAt: now,
    expiresAt: endAfter(now, durationDays),
    durationDays,
    note: cleanText(ownField(input, "note"), "invalid_note", "The note"),
    grantedBy: requireGrantedBy(ownField(input, "grantedBy")),
    revokedAt: null,
    revokedReason: null,
    lastExtendedAt: null,
  };
  const id = ownField(input, "id");
  return id !== undefined ? { id: id as string, ...pass } : pass;
}

/**
 * Add days to a pass that has not been revoked. Counts from whichever is later, the current end
 * or now, so extending an expired pass never gives back the gap. A revoked pass throws: only
 * regrantProPass brings it back, so nothing un-revokes by accident. A record with a missing or
 * invalid user id field throws `invalid_pass`.
 */
export function extendProPass(pass: ProPassRecord, extraDays: number = DEFAULT_PRO_PASS_DAYS, now: number = Date.now()): ProPassRecord {
  const at = requireTime(now);
  const days = requireDays(extraDays, "extraDays");
  requireStored(pass);
  if (isRevoked(pass)) throw new ProPassError("revoked", "This pass was revoked. Re-grant it to give Pro again.");
  const end = ownField(pass, "expiresAt");
  const from = isTime(end) ? Math.max(end, at) : at;
  const prior = ownField(pass, "durationDays");
  const priorDays = typeof prior === "number" && Number.isSafeInteger(prior) && prior > 0 ? prior : 0;
  return { ...pass, revokedAt: null, expiresAt: endAfter(from, days), durationDays: priorDays + days, lastExtendedAt: at };
}

/**
 * End a pass now. The record stays (for the audit trail) with `revokedAt` set. A pass already
 * revoked at a valid time is returned unchanged, keeping the first revoke time and reason. Any
 * other stored state (missing, inherited or an invalid revoke time such as -1 or NaN) is repaired
 * to a valid revoke at `now`, so re-grant always has a clean record to work from.
 */
export function revokeProPass(pass: ProPassRecord, now: number = Date.now(), reason?: string | null): ProPassRecord {
  const at = requireTime(now);
  const current = ownField(pass, "revokedAt");
  if (current !== null && isTime(current)) return pass;
  const priorReason = ownField(pass, "revokedReason");
  const given = cleanText(reason, "invalid_note", "The reason");
  return { ...pass, revokedAt: at, revokedReason: given ?? (typeof priorReason === "string" ? priorReason : null) };
}

export type RegrantProPassInput = {
  /** Defaults to DEFAULT_PRO_PASS_DAYS (365), counted from now. */
  durationDays?: number;
  grantedBy: string;
  now: number;
  /** Replaces the note when given; the old note stays otherwise. */
  note?: string | null;
};

/**
 * The deliberate way back: a fresh pass period from now for a revoked or expired pass, keeping its
 * id, email and user id. Clears `revokedAt`, so call it only from an explicit admin action. A
 * record with a missing or invalid user id field throws `invalid_pass`.
 */
export function regrantProPass(pass: ProPassRecord, input: RegrantProPassInput): ProPassRecord {
  const now = requireTime(ownField(input, "now"));
  const durationDays = requireDays(ownField(input, "durationDays") ?? DEFAULT_PRO_PASS_DAYS);
  const grantedBy = requireGrantedBy(ownField(input, "grantedBy"));
  requireStored(pass);
  const note = hasOwn(input, "note") && ownField(input, "note") !== undefined
    ? cleanText(ownField(input, "note"), "invalid_note", "The note")
    : ((ownField(pass, "note") as string | null | undefined) ?? null);
  return {
    ...pass,
    grantedAt: now,
    expiresAt: endAfter(now, durationDays),
    durationDays,
    grantedBy,
    note,
    revokedAt: null,
    revokedReason: null,
    lastExtendedAt: null,
  };
}

export type ProPassIdentity = {
  /** The signed-in account's user id, from the authenticated session. */
  userId: string;
  /** The sign-in email. Ignored unless `emailVerified` is exactly true. */
  email?: string | null;
  /** True only when the sign-in provider says this email is verified. Omitted means unverified. */
  emailVerified?: boolean;
};

/**
 * Bind an active email-only pass (own `userId: null`) to the account that signed in with that
 * verified email. Needs the authenticated user id plus a verified email equal to the pass's email.
 * Binding to the same account again returns the pass unchanged; a pass bound to another account
 * throws, and so does a record with a missing or invalid user id field.
 * Run the lookup and this bind in the same transaction.
 */
export function attachProPassUser(pass: ProPassRecord, who: ProPassIdentity, now: number): ProPassRecord {
  const at = requireTime(now);
  const id = normalizeProPassUserId(ownField(who, "userId"));
  if (!id) throw new ProPassError("invalid_user_id", "That user id is not valid");
  const binding = requireStored(pass);
  if (binding.kind === "bound") {
    if (binding.userId === id) return pass;
    throw new ProPassError("user_mismatch", "This pass already belongs to another account");
  }
  const email = verifiedEmail(who);
  if (!email) throw new ProPassError("unverified_email", "A verified sign-in email is needed to claim this pass");
  if (normalizeProPassEmail(ownField(pass, "email")) !== email) {
    throw new ProPassError("email_mismatch", "This pass was given to a different email");
  }
  if (!isProPassActive(pass, at)) throw new ProPassError("inactive", "This pass has ended or was revoked");
  return { ...pass, userId: id };
}

// ---- Reading --------------------------------------------------------------------

type PassTimes = Pick<ProPassRecord, "expiresAt" | "revokedAt">;

/**
 * True only for a pass with its own `revokedAt: null` that ends strictly after `now`. A missing
 * pass, a missing or inherited `revokedAt`, any non-null `revokedAt` (even 0 or NaN), or a `now`
 * or `expiresAt` that is not a whole-millisecond time from 1970 to 2500 is not active.
 */
export function isProPassActive(pass: PassTimes | null | undefined, now: number): boolean {
  if (!hasRevokeState(pass) || ownField(pass, "revokedAt") !== null) return false;
  const expiresAt = ownField(pass, "expiresAt");
  return isTime(expiresAt) && isTime(now) && expiresAt > now;
}

export type ProPassStatusInfo = {
  status: ProPassStatus;
  /** Whole days left, rounded up; 0 unless the pass is active or expiring soon. */
  daysRemaining: number;
  expiresAt: number | null;
};

/** Status for an admin table or a person's account page. Unreadable times read as expired. */
export function proPassStatus(pass: ProPassRecord | PassTimes, now: number): ProPassStatusInfo {
  const end = ownField(pass, "expiresAt");
  const expiresAt = isTime(end) ? end : null;
  if (isRevoked(pass)) return { status: "revoked", daysRemaining: 0, expiresAt };
  if (!isProPassActive(pass, now)) return { status: "expired", daysRemaining: 0, expiresAt };
  const left = (expiresAt as number) - now;
  const daysRemaining = Math.ceil(left / DAY_MS);
  return { status: left <= PRO_PASS_EXPIRING_SOON_DAYS * DAY_MS ? "expiring_soon" : "active", daysRemaining, expiresAt };
}

export type ProPassLookup = {
  /** The authenticated user id. */
  userId?: string | null;
  /** The sign-in email, normalized here. Used only when `emailVerified` is exactly true. */
  email?: string | null;
  /** Must be an own `true` from the sign-in provider for `email` to match. Omitted means unverified. */
  emailVerified?: boolean;
};

const endOf = (p: unknown) => {
  const e = ownField(p, "expiresAt");
  return isTime(e) ? e : Number.NEGATIVE_INFINITY;
};
const latest = <T>(passes: T[]): T => passes.reduce((a, b) => (endOf(b) > endOf(a) ? b : a));

/**
 * The active pass for an account, or null. A pass bound to a user id matches that user id only;
 * an unbound pass (own `userId: null`) matches only a verified, normalized sign-in email. A record
 * with a missing or invalid user id field never matches. With several active matches, the one
 * that ends last wins. Fields are read as own properties only.
 */
export function findActiveProPass<T extends ProPassRecord>(
  passes: Iterable<T> | null | undefined, who: ProPassLookup, now: number,
): T | null {
  if (!passes || !isTime(now)) return null;
  const userId = normalizeProPassUserId(ownField(who, "userId"));
  const email = verifiedEmail(who);
  if (!userId && !email) return null;
  const found: T[] = [];
  for (const pass of passes) {
    if (!isProPassActive(pass, now)) continue;
    const b = bindingOf(pass);
    const matches = b.kind === "bound"
      ? userId !== null && b.userId === userId
      : b.kind === "unbound" && email !== null && normalizeProPassEmail(ownField(pass, "email")) === email;
    if (matches) found.push(pass);
  }
  return found.length ? latest(found) : null;
}

// ---- Granting without duplicates ------------------------------------------------

export type ProPassGrantPlan<T extends ProPassRecord> =
  | { action: "create" }
  | {
    action: "extend" | "regrant";
    pass: T;
    /** Set when an unbound email pass is renewed for a named account: bind it in the same write. */
    bindUserId: string | null;
  };

export type ProPassGrantTarget = {
  email?: string | null;
  userId?: string | null;
  /**
   * Proof for binding: an own `true` only after the site read the `userId` account from the sign-in
   * provider and found `email` among its verified addresses. Without it an unbound email pass is
   * renewed but stays unbound (the friend binds it by signing in with that verified email).
   */
  userEmailVerified?: boolean;
};

/**
 * What an admin "give Pro" should do with the passes that already exist. Passes bound to the
 * given user id win (active ones are extended, else the latest is re-granted). Otherwise an
 * unbound pass with the given email is renewed; the plan says to bind it (`bindUserId`) only when a
 * user id was given with `userEmailVerified: true`, and leaves it unbound otherwise. A pass with the given email bound to a different or unnamed account
 * throws `identity_conflict`, and a record with a missing or invalid user id field throws
 * `invalid_pass`, so a grant never renews someone else's pass. Read `passes` in the same
 * transaction as the write; `applyProPassGrant` does the whole thing.
 */
export function planProPassGrant<T extends ProPassRecord>(
  passes: Iterable<T> | null | undefined, target: ProPassGrantTarget, now: number,
): ProPassGrantPlan<T> {
  const at = requireTime(now);
  const rawEmail = ownField(target, "email");
  const rawUser = ownField(target, "userId");
  const email = given(rawEmail) ? normalizeProPassEmail(rawEmail) : null;
  if (given(rawEmail) && !email) throw new ProPassError("invalid_email", "That email address does not look right");
  const userId = given(rawUser) ? normalizeProPassUserId(rawUser) : null;
  if (given(rawUser) && !userId) throw new ProPassError("invalid_user_id", "That user id is not valid");
  if (!email && !userId) throw new ProPassError("missing_identity", "Give an email or a user id for the pass");
  const byUser: T[] = [];
  const byEmail: T[] = [];
  for (const pass of passes ?? []) {
    const b = bindingOf(pass);
    const passEmail = normalizeProPassEmail(ownField(pass, "email"));
    const emailMatch = email !== null && passEmail === email;
    if (b.kind === "invalid") {
      if (emailMatch) throw new ProPassError("invalid_pass", "A pass for this email has a missing or invalid user id field");
      continue;
    }
    const mine = (b.kind === "bound" && userId !== null && b.userId === userId) || (b.kind === "unbound" && emailMatch);
    if (mine && !hasRevokeState(pass)) {
      throw new ProPassError("invalid_pass", "A matching pass has a missing or invalid revokedAt field");
    }
    if (b.kind === "bound") {
      if (userId !== null && b.userId === userId) byUser.push(pass);
      else if (emailMatch) {
        throw new ProPassError("identity_conflict", "That email already has a pass on another account. Use that account's user id.");
      }
    } else if (emailMatch) {
      byEmail.push(pass);
    }
  }
  const pick = (list: T[], bindUserId: string | null): ProPassGrantPlan<T> => {
    const active = list.filter((p) => isProPassActive(p, at));
    return active.length
      ? { action: "extend", pass: latest(active), bindUserId }
      : { action: "regrant", pass: latest(list), bindUserId };
  };
  if (byUser.length) return pick(byUser, null);
  const proven = userId !== null && email !== null && ownField(target, "userEmailVerified") === true;
  if (byEmail.length) return pick(byEmail, proven ? userId : null);
  return { action: "create" };
}

export type ApplyProPassGrantInput = ProPassGrantTarget & {
  /** Days to give or add. Defaults to DEFAULT_PRO_PASS_DAYS (365). */
  durationDays?: number;
  note?: string | null;
  grantedBy: string;
  now: number;
};

/**
 * One admin "give Pro" as a pure step: plans against the existing passes and returns the record
 * to write. `previous` is the row being replaced (null for a new pass). Binding an unbound pass to
 * the named account happens in the same returned record, so the site writes it in one transaction.
 */
export function applyProPassGrant<T extends ProPassRecord>(
  passes: Iterable<T> | null | undefined, input: ApplyProPassGrantInput,
): { action: "create" | "extend" | "regrant"; previous: T | null; pass: ProPassRecord } {
  const now = requireTime(ownField(input, "now"));
  const durationDays = requireDays(ownField(input, "durationDays") ?? DEFAULT_PRO_PASS_DAYS);
  const grantedBy = requireGrantedBy(ownField(input, "grantedBy"));
  const plan = planProPassGrant(passes, {
    email: ownField(input, "email") as string | null | undefined,
    userId: ownField(input, "userId") as string | null | undefined,
    userEmailVerified: ownField(input, "userEmailVerified") === true,
  }, now);
  if (plan.action === "create") {
    return {
      action: "create", previous: null,
      pass: createProPass({
        email: ownField(input, "email") as string | null | undefined, userId: ownField(input, "userId") as string | null | undefined,
        durationDays, note: ownField(input, "note") as string | null | undefined, grantedBy, now,
      }),
    };
  }
  const noteGiven = hasOwn(input, "note") && ownField(input, "note") !== undefined;
  const renewed = plan.action === "extend"
    ? { ...extendProPass(plan.pass, durationDays, now), ...(noteGiven ? { note: cleanText(ownField(input, "note"), "invalid_note", "The note") } : {}) }
    : regrantProPass(plan.pass, { durationDays, grantedBy, now, ...(noteGiven ? { note: ownField(input, "note") as string | null } : {}) });
  return { action: plan.action, previous: plan.pass, pass: plan.bindUserId ? { ...renewed, userId: plan.bindUserId } : renewed };
}
