// assist-usage-limits-pro-pass-convex v1.2.0 sha256:96331158206216adbefd3a9e4d101ff45e2ddb787c36515ceaabbb2033ce8b43
// Synced from assistwithlife shared/usage-limits/pro-pass-convex.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family friend and tester Pro passes — the Convex table and admin-only functions.
 * Design: docs/upload-limits-design.md §13. Canonical copy lives in assistwithlife; sites receive
 * it through scripts/sync-usage-limits.mjs as convex/lib/usageLimits/proPassConvex.ts and must not
 * edit it locally. Additive only: one new `proPasses` table, no change to existing tables.
 *
 * A site wires it in two small files of its own (see shared/usage-limits/README.md):
 *
 *   // convex/schema.ts
 *   proPasses: proPassesTable,
 *   proPassReceipts: proPassReceiptsTable,
 *
 *   // convex/proPasses.ts
 *   const passes = makeProPassAdminFunctions<DataModel>({ requireAdmin: requireAdminUserId });
 *   export const listProPasses = passes.listProPasses;
 *   export const countProPasses = passes.countProPasses;
 *   export const grantFriendProPass = passes.grantFriendProPass;
 *   export const extendFriendProPass = passes.extendFriendProPass;
 *   export const revokeFriendProPass = passes.revokeFriendProPass;
 *   export const regrantFriendProPass = passes.regrantFriendProPass;
 *
 * Every function asks the site's own admin guard first, before it reads an argument or a row,
 * and fails closed: no session, a guard that throws, or a guard that returns anything but an admin
 * id all refuse with `not_admin`. Every change takes an `operationId`, so a retried or doubled
 * call applies once: each change writes a receipt (the operation id, the pass it wrote and a hash
 * of the request) to `proPassReceipts`, a retry returns that pass whatever happened to it since,
 * and reusing an id for a different request is refused with `operation_reused`. The row actions
 * require the `expectedRevision` they were confirmed on.
 */
import {
  defineTable,
  mutationGeneric,
  paginationOptsValidator,
  queryGeneric,
  type GenericDataModel,
  type GenericMutationCtx,
  type GenericQueryCtx,
  type PaginationOptions,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import {
  applyProPassGrant,
  extendProPass,
  isProPassActive,
  MAX_PRO_PASS_TIME_MS,
  isProPassFolded,
  normalizeProPassEmail,
  normalizeProPassUserId,
  ProPassError,
  regrantProPass,
  revokeProPass,
  DEFAULT_PRO_PASS_DAYS,
  type ProPassRecord,
} from "./proPasses";
import {
  countProPassRows,
  isProPassOperationId,
  matchesProPassFilter,
  matchesProPassSearch,
  PRO_PASS_FILTERS,
  PRO_PASS_MAX_SEARCH_LENGTH,
  proPassRevision,
  toProPassAdminRow,
  type ProPassAdminRow,
  type ProPassFilter,
} from "./proPassAdmin";

export const PRO_PASS_CONVEX_VERSION = "1.2.0";
export { PRO_PASS_MAX_SEARCH_LENGTH };

/** The default table name. Pass `tableName` to the factory only if a site already uses this one. */
export const PRO_PASS_TABLE = "proPasses";

export const proPassFields = {
  email: v.union(v.string(), v.null()), // normalizeProPassEmail output
  userId: v.union(v.string(), v.null()), // Clerk subject / ownerId
  grantedAt: v.number(),
  expiresAt: v.number(),
  durationDays: v.number(),
  note: v.union(v.string(), v.null()),
  grantedBy: v.string(),
  revokedAt: v.union(v.number(), v.null()),
  revokedReason: v.optional(v.union(v.string(), v.null())),
  lastExtendedAt: v.optional(v.union(v.number(), v.null())),
  /** The most recent admin operations applied to this pass, oldest first (kept for passes written before receipts). */
  appliedOperationIds: v.optional(v.array(v.string())),
  /**
   * The pass a grant folded this one into, or null when an admin revoked it by hand. Absent on passes
   * written before v1.2.0, which are read by their revoke reason (`isProPassFolded`).
   */
  foldedIntoPassId: v.optional(v.union(v.string(), v.null())),
};

/**
 * `proPasses: proPassesTable` in the site's schema. A site that defines the table inline must add
 * every index below: the grant handler reads `by_userId_live`, `by_email_live` and `by_email_open`,
 * and fails on a schema without them. The `_live` indexes find the pass a grant renews in a few
 * bounded reads, however long an account's or an address's history is: passes bound to the account
 * by account id, and passes still waiting for the email by `(email, userId: null)`. `by_email_open`
 * finds live passes carrying the email, so a grant by email alone can see one already linked to an
 * account.
 */
export const proPassesTable = defineTable(proPassFields)
  .index("by_email", ["email"])
  .index("by_userId", ["userId"])
  .index("by_expiresAt", ["expiresAt"])
  .index("by_grantedAt", ["grantedAt"])
  .index("by_userId_live", ["userId", "revokedAt", "expiresAt"])
  .index("by_email_live", ["email", "userId", "revokedAt", "expiresAt"])
  .index("by_email_open", ["email", "revokedAt", "expiresAt"]);

/** The default receipts table name. Pass `receiptTableName` to the factory only if a site already uses this one. */
export const PRO_PASS_RECEIPT_TABLE = "proPassReceipts";

export const proPassReceiptFields = {
  /** The admin operation id: one receipt per id, ever. */
  operationId: v.string(),
  /** The pass the operation wrote, whatever has happened to it since. */
  passId: v.string(),
  kind: v.union(v.literal("grant"), v.literal("extend"), v.literal("revoke"), v.literal("regrant")),
  /** `sha256:` hash of the canonical request (recipient, length, note, reason), never the plain text. */
  requestHash: v.string(),
  at: v.number(),
};

/**
 * `proPassReceipts: proPassReceiptsTable` in the site's schema, with its `by_operationId` index.
 * Every change writes one row, so a retry finds the pass it wrote even after that pass was claimed,
 * renewed by another grant, revoked or ended, and an id reused for a different request is refused.
 */
export const proPassReceiptsTable = defineTable(proPassReceiptFields).index("by_operationId", ["operationId"]);

/**
 * Live passes one grant reads for an email: every pass still waiting for it (a paired grant folds
 * them all, so none can outlive the pass it renews) or, for a grant by email alone, every live pass
 * carrying it (so a linked one is always seen). Each read walks the whole live range, past up to
 * PRO_PASS_RANGE_SCAN_LIMIT malformed ends too; a range longer than that is refused
 * (`history_too_long`) rather than partly handled.
 */
export const PRO_PASS_LIVE_SWEEP_LIMIT = 64;
/** Unrevoked passes a grant keeps per account or waiting email, latest end first. */
const UNREVOKED_READ_LIMIT = 4;
/**
 * Passes with a malformed end a grant or re-grant walks past per range. A stored end that is not a
 * whole millisecond from 1970 to 2500 never counts as active, so it is skipped rather than kept:
 * up to this many of them, wherever they sort, cannot hide a live pass. When more of them fill the
 * read before the range ends, the change is refused (`history_too_long`) instead of guessing, even
 * if a valid pass was found among them.
 */
export const PRO_PASS_RANGE_SCAN_LIMIT = 64;
/**
 * Passes written before receipts (created before the first receipt, plus a safety margin) that a
 * change scans for an operation id remembered only on a row. The scan is global, not per person:
 * an id a pre-receipt change already spent on one person's pass is never spent again on someone
 * else's (`operation_reused`), so the first person's retry still finds their pass. The set never
 * grows once receipts exist. Past this many with no match the change is refused
 * (`history_too_long`): it cannot prove the operation was never applied.
 */
export const PRO_PASS_LEGACY_SCAN_LIMIT = 2000;
/** How long after the first receipt a pass still counts as possibly written before receipts. */
const LEGACY_CUTOFF_MARGIN_MS = 60 * 60 * 1000;

export const PRO_PASS_LIST_MAX_PAGE = 200;
const PRO_PASS_LIST_MAX_ROWS_READ = 400;
const PRO_PASS_LIST_MAX_BYTES_READ = 4 * 1024 * 1024;
/** Operation ids a pass remembers: a retry of any of its last 20 changes applies nothing. */
export const PRO_PASS_RECENT_OPERATIONS = 20;
/**
 * Most passes one count call reads. Past it the counts say `exact: false`.
 */
export const PRO_PASS_COUNT_SCAN_LIMIT = 8000;
/**
 * Most estimated bytes one count call reads: half of Convex's 16 MiB per-transaction read limit.
 * Rows alone are not a safe bound, because a pass that remembers 20 long operation ids is several
 * KB, so the count also stops (with `exact: false`) once the passes it has read add up to this.
 */
export const PRO_PASS_COUNT_BYTE_BUDGET = 8 * 1024 * 1024;

/** UTF-8 byte length without TextEncoder, which strict ES2021 sites do not type. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; i += 1; }
    else bytes += 3;
  }
  return bytes;
}
/**
 * A conservative estimate of one stored pass's size: its JSON in UTF-8 plus 8 bytes per field for
 * Convex's own encoding overhead. Errs high, so the byte budget is reached early, never late.
 */
export function estimateProPassDocBytes(doc: Record<string, unknown>): number {
  return utf8Length(JSON.stringify(doc)) + 8 * Object.keys(doc).length + 64;
}

export type ProPassAuditEntry = {
  target: "proPass";
  action: "create" | "extend" | "regrant" | "revoke";
  /** The admin who acted (what the guard returned). */
  actor: string;
  passId: string;
  operationId: string;
  before: ProPassRecord | null;
  after: ProPassRecord;
  at: number;
};

export type ProPassAdminOptions<DataModel extends GenericDataModel = GenericDataModel> = {
  /**
   * The site's existing admin check. Return the admin's user id (it becomes `grantedBy`) or
   * throw. Anything else (null, "", a non-string) is treated as "not an admin".
   */
  requireAdmin: (ctx: GenericQueryCtx<DataModel>) => Promise<string | null | undefined>;
  /** Append the site's `usageLimitAudit` row. Runs in the same transaction as the write. */
  audit?: (ctx: GenericMutationCtx<DataModel>, entry: ProPassAuditEntry) => Promise<void>;
  /**
   * Optional proof, from the site's own users table, that account `userId` signed in with verified
   * `email`. Only a returned `true` lets a grant bind an email-only pass to that account; without
   * it the pass stays unbound until the friend signs in with that verified email.
   */
  userOwnsVerifiedEmail?: (ctx: GenericMutationCtx<DataModel>, userId: string, email: string) => Promise<boolean>;
  tableName?: string;
  /** The receipts table, `proPassReceipts` by default. */
  receiptTableName?: string;
  /** Test hook. Defaults to Date.now (fixed for the length of one Convex function). */
  now?: () => number;
};

export type ListProPassesArgs = { paginationOpts: PaginationOptions; status?: ProPassFilter; search?: string };
/**
 * One page in Convex's pagination shape (including `splitCursor` and `pageStatus`), so
 * `usePaginatedQuery` drives it and can split a page. Each page scans `numItems` passes, newest
 * grant first, and returns those matching the filter, so a filtered page may hold fewer rows (even
 * none) while `isDone` is false: keep loading until `isDone`.
 */
export type ListProPassesResult = {
  page: ProPassAdminRow[]; isDone: boolean; continueCursor: string;
  splitCursor?: string | null; pageStatus?: "SplitRecommended" | "SplitRequired" | null;
};
export type CountProPassesArgs = { status?: ProPassFilter; search?: string };
/**
 * Counts over at most PRO_PASS_COUNT_SCAN_LIMIT passes and PRO_PASS_COUNT_BYTE_BUDGET estimated
 * bytes: `counts` before the filter, `total` matching it. When either limit stops the count before
 * the end of the table, `exact` is false, `truncated` is true, `cappedAt` is the number of passes
 * counted and `cappedBy` says which limit stopped it.
 */
export type CountProPassesResult = {
  counts: Record<ProPassFilter, number>;
  total: number;
  exact: boolean;
  truncated: boolean;
  cappedAt: number | null;
  cappedBy: "rows" | "bytes" | null;
};
export type GrantFriendProPassArgs = {
  email?: string | null; userId?: string | null; durationDays?: number; note?: string | null; operationId: string;
};
/** Row actions require the revision the admin saw: there is no way to skip the stale check. */
export type ProPassRowArgs = { passId: string; operationId: string; expectedRevision: string };
export type ProPassMutationResult = { action: ProPassAuditEntry["action"] | "unchanged"; pass: ProPassAdminRow };

const PASS_KEYS = [
  "email", "userId", "grantedAt", "expiresAt", "durationDays", "note", "grantedBy", "revokedAt", "revokedReason", "lastExtendedAt",
  "appliedOperationIds", "foldedIntoPassId",
] as const;

type StoredPass = Omit<ProPassRecord, "id"> & { appliedOperationIds: string[] };
type PassWithId = ProPassRecord & { id: string; appliedOperationIds?: unknown };
type ReceiptKind = "grant" | "extend" | "revoke" | "regrant";
type Receipt = { operationId: string; passId: string; kind: ReceiptKind; requestHash: string; at: number };

// ---- Request fingerprints ---------------------------------------------------------

// SHA-256 in plain JavaScript: Convex mutations cannot await Web Crypto on every site's runtime
// typing (strict ES2021 sites do not type `crypto` or TextEncoder), and the hash must be stable.
const SHA256_K: number[] = [];
const SHA256_H: number[] = [];
for (let n = 2; SHA256_K.length < 64; n += 1) {
  let prime = true;
  for (let d = 2; d * d <= n; d += 1) if (n % d === 0) { prime = false; break; }
  if (!prime) continue;
  const frac = (x: number) => Math.floor((x - Math.floor(x)) * 0x100000000) | 0;
  if (SHA256_H.length < 8) SHA256_H.push(frac(Math.sqrt(n)));
  SHA256_K.push(frac(Math.cbrt(n)));
}
const ror = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** Hex SHA-256 of `text` encoded as UTF-8. */
export function proPassSha256Hex(text: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00); i += 1; }
    }
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  const bits = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const high = Math.floor(bits / 0x100000000);
  for (const word of [high, bits >>> 0]) for (let s = 24; s >= 0; s -= 8) bytes.push((word >>> s) & 255);
  const h = SHA256_H.slice();
  const w: number[] = new Array(64).fill(0);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = (bytes[off + 4 * i] << 24) | (bytes[off + 4 * i + 1] << 16) | (bytes[off + 4 * i + 2] << 8) | bytes[off + 4 * i + 3];
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (k + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) | 0;
      const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, k].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

/**
 * Text fields as a request means them: not given or blank (keep, so an empty form field never wipes
 * a stored note), cleared (an explicit null), or the trimmed text.
 */
const canonText = (value: unknown): unknown => {
  if (value === undefined) return ["keep"];
  if (value === null) return ["clear"];
  if (typeof value !== "string") return ["other", typeof value, String(value)];
  return value.trim() ? ["text", value.trim()] : ["keep"];
};
const canonDays = (value: unknown): unknown => (value === undefined || value === null ? DEFAULT_PRO_PASS_DAYS : typeof value === "number" ? value : ["other", String(value)]);
/** A normalized identity, or the raw value when it does not normalize (so a bad one never matches a good one). */
const canonId = (raw: unknown, normalized: string | null): unknown =>
  normalized ?? (raw === undefined || raw === null || raw === "" ? null : ["invalid", String(raw)]);

/**
 * The stored fingerprint of one admin request: `sha256:` and the hash of its canonical form, so a
 * receipt can tell a true retry from a reused id without keeping an email address or a note.
 */
export function proPassRequestHash(kind: ReceiptKind, parts: readonly unknown[]): string {
  return `sha256:${proPassSha256Hex(JSON.stringify(["assist-pro-pass-request-v1", kind, ...parts]))}`;
}

/**
 * The receipt hash of a grant request, as `grant` saves it: recipient, length and note. A site
 * that answers retries before calling `grant` compares a receipt with this.
 */
export function proPassGrantRequestHash(args: Pick<GrantFriendProPassArgs, "email" | "userId" | "durationDays" | "note">): string {
  return proPassRequestHash("grant", [
    canonId(args.email, normalizeProPassEmail(args.email)), canonId(args.userId, normalizeProPassUserId(args.userId)),
    canonDays(args.durationDays), canonText(args.note),
  ]);
}

/** The pass's remembered operation ids, read defensively. */
const appliedIds = (pass: { appliedOperationIds?: unknown }): string[] =>
  Array.isArray(pass.appliedOperationIds) ? pass.appliedOperationIds.filter((id): id is string => typeof id === "string") : [];

/** Add `operationId` to the remembered list: no duplicates, oldest dropped past the limit. */
export function rememberProPassOperation(previous: readonly string[], operationId: string): string[] {
  return [...previous.filter((id) => id !== operationId), operationId].slice(-PRO_PASS_RECENT_OPERATIONS);
}
type Doc = Record<string, unknown> & { _id: string };

/** A stored row as a pass record: own schema fields only, plus `id`. */
function toRecord(doc: Doc): PassWithId {
  const record: Record<string, unknown> = { id: String(doc._id) };
  for (const key of PASS_KEYS) if (Object.prototype.propertyIsEnumerable.call(doc, key)) record[key] = doc[key];
  return record as PassWithId;
}

/** Exactly the schema fields, so `id`, `_id` and `_creationTime` never reach a write. */
function toStored(pass: ProPassRecord, appliedOperationIds: string[]): StoredPass {
  return {
    email: pass.email,
    userId: pass.userId,
    grantedAt: pass.grantedAt,
    expiresAt: pass.expiresAt,
    durationDays: pass.durationDays,
    note: pass.note,
    grantedBy: pass.grantedBy,
    revokedAt: pass.revokedAt,
    revokedReason: pass.revokedReason ?? null,
    lastExtendedAt: pass.lastExtendedAt ?? null,
    appliedOperationIds,
    // Written only once set, so a pass from before the marker keeps reading by its reason.
    ...(pass.foldedIntoPassId !== undefined ? { foldedIntoPassId: pass.foldedIntoPassId } : {}),
  };
}

const refuse = (code: string, message: string) => new ConvexError({ code, message });
const historyTooLong = () => refuse(
  "history_too_long",
  "This person has too many past passes to check safely, so nothing was changed. Ask a developer to tidy their old passes.",
);
/** A stored time Pro could count: a whole millisecond from 1970 to 2500 (the same rule as pro-passes). */
const isStoredTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_PRO_PASS_TIME_MS;
/** A pass an earlier grant folded into the person's other pass. Only that other pass may bring Pro back. */
const isConsolidated = isProPassFolded;
const notAdmin = () => refuse("not_admin", "Only an admin can manage Pro passes");
const operationReused = () => refuse("operation_reused", "This change's id was already used for a different change. Reload and try again.");
/** Sentinel requestHash for a pre-receipt operation id preserved in `proPassReceipts` before it would drop off `appliedOperationIds`. */
const LEGACY_PRESERVED_REQUEST_HASH = "legacy:evicted";

/**
 * Whether a pre-receipt pass matches the recipient of an incoming grant retry. At least one
 * supplied identifier must match, and neither supplied identifier may conflict with a non-null
 * identifier stored on the pass. That lets a recycled email never take over another account's
 * pre-receipt operation id while keeping exact retries of v1.1 renewals that left one field null.
 */
function matchesLegacyGrantRecipient(pass: PassWithId, email: string | null, userId: string | null): boolean {
  const matchedId = (userId !== null && pass.userId === userId) || (email !== null && pass.email === email);
  const userCompatible = userId === null || pass.userId === null || pass.userId === userId;
  const emailCompatible = email === null || pass.email === null || pass.email === email;
  return matchedId && userCompatible && emailCompatible;
}

/** Turn a ProPassError into a ConvexError, so the admin sees its plain message in production too. */
function plain<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof ProPassError) throw refuse(error.code, error.message);
    throw error;
  }
}

function requireRevision(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 512) {
    throw refuse("invalid_revision", "expectedRevision must be the revision of the pass you are changing");
  }
  return value;
}

function requireOperationId(value: unknown): string {
  if (!isProPassOperationId(value)) {
    throw refuse("invalid_operation_id", "operationId must be 8 to 128 lowercase letters, digits or :._- characters");
  }
  return value;
}

const filterOf = (status: unknown): ProPassFilter =>
  typeof status === "string" && (PRO_PASS_FILTERS as readonly string[]).includes(status) ? (status as ProPassFilter) : "all";
/** The search as given. Over PRO_PASS_MAX_SEARCH_LENGTH is refused, so a result never quietly covers less. */
export function proPassSearchOf(search: unknown): string {
  if (search === undefined || search === null) return "";
  if (typeof search !== "string" || search.length > PRO_PASS_MAX_SEARCH_LENGTH) {
    throw refuse("invalid_search", `Search for at most ${PRO_PASS_MAX_SEARCH_LENGTH} characters.`);
  }
  return search;
}
const searchOf = proPassSearchOf;

/**
 * The plain handlers behind the Convex functions, exported for tests and for sites that register
 * their own wrappers. Each calls the admin guard before anything else.
 */
export function proPassAdminHandlers<DataModel extends GenericDataModel = GenericDataModel>(options: ProPassAdminOptions<DataModel>) {
  const table = options.tableName ?? PRO_PASS_TABLE;
  const receiptTable = options.receiptTableName ?? PRO_PASS_RECEIPT_TABLE;
  const clock = options.now ?? Date.now;

  async function adminId(ctx: GenericQueryCtx<GenericDataModel>): Promise<string> {
    let returned: unknown;
    try {
      if (typeof options.requireAdmin !== "function") throw notAdmin();
      const identity = await ctx.auth.getUserIdentity();
      if (!identity) throw notAdmin();
      returned = await options.requireAdmin(ctx as unknown as GenericQueryCtx<DataModel>);
    } catch {
      throw notAdmin();
    }
    const id = normalizeProPassUserId(returned);
    if (!id) throw notAdmin();
    return id;
  }

  async function load(ctx: GenericQueryCtx<GenericDataModel>, passId: string): Promise<PassWithId> {
    const id = typeof passId === "string" ? ctx.db.normalizeId(table, passId) : null;
    const doc = id ? ((await ctx.db.get(id)) as Doc | null) : null;
    if (!doc) throw refuse("not_found", "That pass no longer exists");
    return toRecord(doc);
  }

  type Range = {
    eq: (field: string, value: unknown) => Range; gt: (field: string, value: unknown) => Range;
    gte: (field: string, value: unknown) => Range; lte: (field: string, value: unknown) => Range;
  };
  const query = (ctx: GenericQueryCtx<GenericDataModel>, index: string, range: (q: Range) => Range) =>
    ctx.db.query(table).withIndex(index as never, range as never);

  /**
   * Read an index range, skipping passes whose stored end is not a valid time (never active), until
   * `keep` valid passes are found or the range ends. One bounded read of PRO_PASS_RANGE_SCAN_LIMIT +
   * `keep` rows, so up to PRO_PASS_RANGE_SCAN_LIMIT such passes are walked past wherever they sort.
   * `exhausted` is true when the read reached the end of the range.
   */
  async function scanValid(scan: { take: (n: number) => Promise<unknown[]> }, keep: number) {
    const window = PRO_PASS_RANGE_SCAN_LIMIT + keep;
    const docs = (await scan.take(window)) as Doc[];
    const valid: Doc[] = [];
    const invalid: Doc[] = [];
    for (const doc of docs) {
      if (isStoredTime(doc.expiresAt)) {
        valid.push(doc);
        if (valid.length === keep) break;
      } else invalid.push(doc);
    }
    return { valid, invalid, exhausted: docs.length < window };
  }

  /**
   * The first `keep` passes of an index range whose stored end is a valid time. A result is only
   * returned when it is complete: `keep` valid passes were found, or the whole range was read. A
   * window filled by passes with an end that is not a whole millisecond is never read as "that is
   * all", even when one valid pass was found among them, because a live pass may sort after them:
   * it is refused (`history_too_long`) instead. A range holding only such passes returns them (the
   * planner repairs or refuses them).
   */
  async function validInRange(scan: { take: (n: number) => Promise<unknown[]> }, keep: number): Promise<Doc[]> {
    const { valid, invalid, exhausted } = await scanValid(scan, keep);
    if (valid.length === keep) return valid;
    if (!exhausted) throw historyTooLong();
    return valid.length ? valid : invalid.slice(0, keep);
  }

  /**
   * Every pass in a live range whose stored end is a valid time, in one bounded read. The read covers
   * PRO_PASS_LIVE_SWEEP_LIMIT live passes plus PRO_PASS_RANGE_SCAN_LIMIT malformed ends; a range that
   * fills it is refused (`history_too_long`), never handled in part.
   */
  async function allLive(scan: { take: (n: number) => Promise<unknown[]> }): Promise<Doc[]> {
    const window = PRO_PASS_LIVE_SWEEP_LIMIT + PRO_PASS_RANGE_SCAN_LIMIT;
    const docs = (await scan.take(window + 1)) as Doc[];
    const valid = docs.filter((doc) => isStoredTime(doc.expiresAt));
    if (docs.length > window || valid.length > PRO_PASS_LIVE_SWEEP_LIMIT) throw historyTooLong();
    return valid;
  }

  /**
   * The passes a grant may renew, in a few bounded indexed reads. For the account (by account id
   * only): its unrevoked passes that end last, and its revoked pass revoked last (ties to the later
   * end), which are exactly the passes the planner's "ended last" rule can pick. For the email: the
   * same among passes still waiting for it (`userId: null`). For a grant by email alone, also the
   * live passes carrying the email, so the planner refuses one already linked to an account. A pass
 * an earlier grant folded into the person's other pass is never a candidate.
   * Otherwise a pass bound to another account is never read, so an address that has moved to a new
   * owner neither blocks a grant by account nor reaches the old owner's pass. Every range stops at
   * MAX_PRO_PASS_TIME_MS, so a stored time past 2500 (never active, never valid) cannot sort first,
   * and passes whose end is not a whole millisecond are skipped (validInRange), so neither can hide
   * a live pass.
   */
  async function grantCandidates(ctx: GenericQueryCtx<GenericDataModel>, email: string | null, userId: string | null, now: number): Promise<Doc[]> {
    const live = (q: Range) => q.eq("revokedAt", null).gt("expiresAt", now).lte("expiresAt", MAX_PRO_PASS_TIME_MS);
    // Every live pass for the email, never just the first few: by email alone, all carrying it (a
    // linked one refuses the grant); with an account, all still waiting for it (each is folded).
    const open = email
      ? allLive(userId
        ? query(ctx, "by_email_live", (q) => live(q.eq("email", email).eq("userId", null))) as never
        : query(ctx, "by_email_open", (q) => live(q.eq("email", email))) as never)
      : Promise.resolve([] as Doc[]);
    const unrevoked = (index: string, range: (q: Range) => Range) =>
      validInRange(query(ctx, index, (q) => range(q).eq("revokedAt", null).lte("expiresAt", MAX_PRO_PASS_TIME_MS)).order("desc") as never, UNREVOKED_READ_LIMIT);
    // The revoked pass revoked last that a grant may bring back. A pass folded into the person's
    // other pass never comes back (only that other pass does), so it is walked past, not returned.
    const revokedLast = async (index: string, range: (q: Range) => Range) => {
      const docs = (await query(ctx, index, (q) => range(q).gte("revokedAt", 0).lte("revokedAt", MAX_PRO_PASS_TIME_MS))
        .order("desc").take(PRO_PASS_RANGE_SCAN_LIMIT)) as Doc[];
      return docs.find((doc) => !isConsolidated(doc)) ?? null;
    };
    const reads: Promise<Doc[] | Doc | null>[] = [];
    if (userId) {
      reads.push(unrevoked("by_userId_live", (q) => q.eq("userId", userId)));
      reads.push(revokedLast("by_userId_live", (q) => q.eq("userId", userId)));
    }
    if (email) {
      reads.push(unrevoked("by_email_live", (q) => q.eq("email", email).eq("userId", null)));
      reads.push(revokedLast("by_email_live", (q) => q.eq("email", email).eq("userId", null)));
    }
    reads.push(open);
    const found = new Map<string, Doc>();
    for (const result of await Promise.all(reads)) {
      for (const doc of Array.isArray(result) ? result : result ? [result] : []) found.set(String(doc._id), doc);
    }
    return [...found.values()];
  }

  /**
   * Every pass written before receipts that remembers `operationId` on its row, whoever it belongs
   * to (claimed, renewed, revoked or folded ones too). Only passes created before the first receipt
   * (plus a margin) can hold an operation with no receipt, so the scan reads that fixed set in
   * creation order, up to PRO_PASS_LEGACY_SCAN_LIMIT of them. More than that, and no match, is
   * refused: the change cannot prove the operation was never applied.
   */
  async function legacyApplied(ctx: GenericQueryCtx<GenericDataModel>, operationId: string): Promise<PassWithId[]> {
    const first = (await ctx.db.query(receiptTable).withIndex("by_creation_time" as never).first()) as { _creationTime?: unknown } | null;
    const since = first && typeof first._creationTime === "number" ? first._creationTime + LEGACY_CUTOFF_MARGIN_MS : null;
    const legacy = since === null
      ? ctx.db.query(table).withIndex("by_creation_time" as never)
      : ctx.db.query(table).withIndex("by_creation_time" as never, ((q: Range) => q.lte("_creationTime", since)) as never);
    const docs = (await legacy.take(PRO_PASS_LEGACY_SCAN_LIMIT + 1)) as Doc[];
    const matches = docs.map(toRecord).filter((pass) => appliedIds(pass).includes(operationId));
    if (!matches.length && docs.length > PRO_PASS_LEGACY_SCAN_LIMIT) throw historyTooLong();
    return matches;
  }

  /**
   * Whether a pass other than `pass` gives the same person Pro right now: a live pass bound to its
   * account, a live pass still waiting for its email, or (for a pass still waiting itself) any live
   * pass carrying its email. Re-granting next to one would leave the person two live passes.
   */
  async function hasOtherLivePass(ctx: GenericQueryCtx<GenericDataModel>, pass: PassWithId, now: number): Promise<boolean> {
    const live = (q: Range) => q.eq("revokedAt", null).gt("expiresAt", now).lte("expiresAt", MAX_PRO_PASS_TIME_MS);
    const userId = typeof pass.userId === "string" ? pass.userId : null;
    const email = typeof pass.email === "string" ? pass.email : null;
    const scans: { take: (n: number) => Promise<unknown[]> }[] = [];
    if (userId) scans.push(query(ctx, "by_userId_live", (q) => live(q.eq("userId", userId))) as never);
    if (email && userId) scans.push(query(ctx, "by_email_live", (q) => live(q.eq("email", email).eq("userId", null))) as never);
    if (email && !userId) scans.push(query(ctx, "by_email_open", (q) => live(q.eq("email", email))) as never);
    for (const scan of scans) {
      // Two valid passes: the pass itself may be one of them, so the other is always reached.
      const { valid, exhausted } = await scanValid(scan, 2);
      if (valid.some((doc) => String(doc._id) !== pass.id)) return true;
      if (!exhausted) throw historyTooLong();
    }
    return false;
  }

  /**
   * A retry, recognised by its receipt: the pass that operation wrote, unchanged. A receipt for a
   * different request (another recipient, length, note, action or pass) is refused, never replayed.
   * A preserved pre-receipt id upgrades to a concrete receipt on its first legitimate retry and
   * refuses any mismatched caller without altering the placeholder.
   */
  async function replay(
    ctx: GenericMutationCtx<GenericDataModel>, operationId: string, kind: ReceiptKind, requestHash: string, now: number,
    matchesLegacy: (pass: PassWithId) => boolean,
  ): Promise<ProPassMutationResult | null> {
    const receipt = await ctx.db.query(receiptTable)
      .withIndex("by_operationId" as never, ((q: { eq: (f: string, v: unknown) => unknown }) => q.eq("operationId", operationId)) as never)
      .first() as (Receipt & { _id: string }) | null;
    if (!receipt) return null;
    if (receipt.requestHash === LEGACY_PRESERVED_REQUEST_HASH) {
      const pass = await load(ctx, receipt.passId);
      if (!matchesLegacy(pass)) throw operationReused();
      await ctx.db.replace(receipt._id as never, { operationId: receipt.operationId, passId: receipt.passId, kind, requestHash, at: now } as never);
      return { action: "unchanged", pass: toProPassAdminRow(pass, now) };
    }
    if (receipt.kind !== kind || receipt.requestHash !== requestHash) throw operationReused();
    return { action: "unchanged", pass: toProPassAdminRow(await load(ctx, receipt.passId), now) };
  }

  /** Run a row action once: a retry returns the pass unchanged, and a reused id is refused. */
  async function rowAction(
    ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs, kind: Exclude<ReceiptKind, "grant">, parts: readonly unknown[],
    change: (pass: PassWithId, actor: string, now: number) => { action: ProPassAuditEntry["action"]; after: ProPassRecord } | null,
    guard?: (pass: PassWithId, now: number) => Promise<void>,
  ): Promise<ProPassMutationResult> {
    const actor = await adminId(ctx);
    const operationId = requireOperationId(args.operationId);
    const expectedRevision = requireRevision(args.expectedRevision);
    const now = clock();
    const pass = await load(ctx, args.passId);
    // The revision the admin acted on is part of the request: a retry sends the same one, so it is
    // recognised before the revision check (later changes do not make it stale), while the same id
    // sent against another revision is a different change and is refused.
    const requestHash = proPassRequestHash(kind, [pass.id, expectedRevision, ...parts]);
    const replayed = await replay(ctx, operationId, kind, requestHash, now, (legacyPass) => legacyPass.id === pass.id);
    if (replayed) return replayed;
    const receipt = { operationId, passId: pass.id, kind, requestHash, at: now };
    // Passes written before receipts remember their recent operations on the row. The receipt saved
    // now ties the id to this request, so it can never be reused for a different one.
    if (appliedIds(pass).includes(operationId)) {
      await saveReceipt(ctx, receipt);
      return { action: "unchanged", pass: toProPassAdminRow(pass, now) };
    }
    // An id a pre-receipt change spent on another pass is never spent again here.
    if ((await legacyApplied(ctx, operationId)).length) throw operationReused();
    if (expectedRevision !== proPassRevision(pass)) {
      throw refuse("stale", "This pass changed since you opened it. Check it and try again.");
    }
    if (guard) await guard(pass, now);
    const result = change(pass, actor, now);
    if (!result) {
      // A successful no-op (revoking a pass already revoked) still spends its id: a later reuse for
      // a different change is refused with `operation_reused`, never applied.
      await saveReceipt(ctx, receipt);
      return { action: "unchanged", pass: toProPassAdminRow(pass, now) };
    }
    const written = await write(ctx, actor, result.action, operationId, pass, result.after, now);
    await saveReceipt(ctx, { operationId, passId: written.pass.id, kind, requestHash, at: now });
    return written;
  }

  async function saveReceipt(ctx: GenericMutationCtx<GenericDataModel>, receipt: Receipt) {
    await ctx.db.insert(receiptTable, receipt as never);
  }

  async function write(
    ctx: GenericMutationCtx<GenericDataModel>, actor: string, action: ProPassAuditEntry["action"], operationId: string,
    before: PassWithId | null, after: ProPassRecord, now: number,
  ): Promise<ProPassMutationResult> {
    let passId: string;
    const previousIds = before ? appliedIds(before) : [];
    const nextIds = rememberProPassOperation(previousIds, operationId);
    if (before) {
      // Preserve any pre-receipt operation id before it rolls off the capped `appliedOperationIds`
      // array so neither another recipient nor another pass can reuse it later.
      for (const oldId of previousIds) {
        if (nextIds.includes(oldId)) continue;
        const existing = await ctx.db.query(receiptTable)
          .withIndex("by_operationId" as never, ((q: { eq: (f: string, v: unknown) => unknown }) => q.eq("operationId", oldId)) as never)
          .first();
        if (!existing) {
          await saveReceipt(ctx, {
            operationId: oldId,
            passId: before.id,
            kind: "grant",
            requestHash: LEGACY_PRESERVED_REQUEST_HASH,
            at: isStoredTime(before.grantedAt) ? before.grantedAt : now,
          });
        }
      }
    }
    const stored = toStored(after, nextIds);
    if (before) {
      await ctx.db.replace(before.id as never, stored as never);
      passId = before.id;
    } else {
      passId = String(await ctx.db.insert(table, stored as never));
    }
    const saved = { ...stored, id: passId };
    if (options.audit) {
      await options.audit(ctx as unknown as GenericMutationCtx<DataModel>, {
        target: "proPass", action, actor, passId, operationId,
        before: before ? { ...toStored(before, appliedIds(before)), id: before.id } : null, after: saved, at: now,
      });
    }
    return { action, pass: toProPassAdminRow(saved, now) };
  }

  return {
    async list(ctx: GenericQueryCtx<GenericDataModel>, args: ListProPassesArgs): Promise<ListProPassesResult> {
      await adminId(ctx);
      const now = clock();
      const status = filterOf(args.status);
      const search = searchOf(args.search);
      const opts = args.paginationOpts;
      const numItems = Math.min(PRO_PASS_LIST_MAX_PAGE, Math.max(1, Math.floor(Number(opts?.numItems) || 50)));
      // A cursor range can read past numItems. Apply server budgets to both kinds of page.
      const result = await ctx.db.query(table).withIndex("by_grantedAt").order("desc").paginate({
        ...opts,
        numItems,
        maximumRowsRead: PRO_PASS_LIST_MAX_ROWS_READ,
        maximumBytesRead: PRO_PASS_LIST_MAX_BYTES_READ,
      });
      const page = (result.page as Doc[])
        .map((doc) => toProPassAdminRow(toRecord(doc), now))
        .filter((row) => matchesProPassFilter(row, status) && matchesProPassSearch(row, search));
      // Keep splitCursor and pageStatus so usePaginatedQuery can split a page without losing rows.
      return { ...result, page };
    },

    async count(ctx: GenericQueryCtx<GenericDataModel>, args: CountProPassesArgs): Promise<CountProPassesResult> {
      await adminId(ctx);
      const now = clock();
      const status = filterOf(args.status);
      const search = searchOf(args.search);
      // Bounded by rows and by estimated bytes, so the query stays well inside Convex's 16 MiB read
      // limit on any table; when a limit stops it, the result says so.
      const docs: Doc[] = [];
      let bytes = 0;
      let cappedBy: "rows" | "bytes" | null = null;
      for await (const doc of ctx.db.query(table) as AsyncIterable<Doc>) {
        if (docs.length === PRO_PASS_COUNT_SCAN_LIMIT) { cappedBy = "rows"; break; }
        bytes += estimateProPassDocBytes(doc);
        if (bytes > PRO_PASS_COUNT_BYTE_BUDGET) { cappedBy = "bytes"; break; }
        docs.push(doc);
      }
      const rows = docs.map((doc) => toProPassAdminRow(toRecord(doc), now));
      const exact = cappedBy === null;
      return {
        counts: countProPassRows(rows),
        total: rows.filter((row) => matchesProPassFilter(row, status) && matchesProPassSearch(row, search)).length,
        exact,
        truncated: !exact,
        cappedAt: exact ? null : rows.length,
        cappedBy,
      };
    },

    async grant(ctx: GenericMutationCtx<GenericDataModel>, args: GrantFriendProPassArgs): Promise<ProPassMutationResult> {
      const grantedBy = await adminId(ctx);
      const operationId = requireOperationId(args.operationId);
      const now = clock();
      const email = normalizeProPassEmail(args.email);
      const userId = normalizeProPassUserId(args.userId);
      const requestHash = proPassGrantRequestHash(args);
      // A retry finds the pass this grant wrote, even once it was claimed, renewed, revoked or has ended.
      const replayed = await replay(ctx, operationId, "grant", requestHash, now, (legacyPass) =>
        matchesLegacyGrantRecipient(legacyPass, email, userId),
      );
      if (replayed) return replayed;
      // Passes written before receipts remember their recent operations on the row. A pass whose
      // recipient matches every supplied identifier (email and account id) is this grant's retry,
      // even once it was claimed and revoked since. Any mismatch (including a recycled email paired
      // with another account id) is refused, so it can never take over the original retry.
      const legacy = await legacyApplied(ctx, operationId);
      if (legacy.length) {
        const mine = legacy.filter((pass) => matchesLegacyGrantRecipient(pass, email, userId));
        if (!mine.length) throw operationReused();
        const applied = mine.find((pass) => !isConsolidated(pass)) ?? mine[0];
        await saveReceipt(ctx, { operationId, passId: applied.id, kind: "grant", requestHash, at: now });
        return { action: "unchanged", pass: toProPassAdminRow(applied, now) };
      }
      const passes = (await grantCandidates(ctx, email, userId, now)).map(toRecord);
      const proof = options.userOwnsVerifiedEmail;
      const userEmailVerified = email !== null && userId !== null && typeof proof === "function"
        && (await proof(ctx as unknown as GenericMutationCtx<DataModel>, userId, email)) === true;
      const result = plain(() => applyProPassGrant(passes, {
        email: args.email ?? null,
        userId: args.userId ?? null,
        durationDays: args.durationDays,
        ...(args.note !== undefined ? { note: args.note } : {}),
        grantedBy,
        now,
        userEmailVerified,
      }));
      // A waiting pass folded into this one is revoked in the same transaction: one live pass per person.
      // The marker names the pass it went into, so only a fold (never a hand revoke) reads as folded.
      const into = result.previous?.id ?? null;
      for (const folded of result.superseded) {
        await write(ctx, grantedBy, "revoke", operationId, folded.previous, { ...folded.pass, foldedIntoPassId: into }, now);
      }
      const written = await write(ctx, grantedBy, result.action, operationId, result.previous, result.pass, now);
      await saveReceipt(ctx, { operationId, passId: written.pass.id, kind: "grant", requestHash, at: now });
      return written;
    },

    extend(ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs & { extraDays?: number }) {
      return rowAction(ctx, args, "extend", [canonDays(args.extraDays)], (pass, _actor, now) => ({
        action: "extend", after: plain(() => extendProPass(pass, args.extraDays ?? DEFAULT_PRO_PASS_DAYS, now)),
      }));
    },

    revoke(ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs & { reason?: string | null }) {
      return rowAction(ctx, args, "revoke", [canonText(args.reason)], (pass, _actor, now) => {
        const after = plain(() => revokeProPass(pass, now, args.reason));
        // A hand revoke is never a fold, whatever its reason says.
        return after === pass ? null : { action: "revoke", after: { ...after, foldedIntoPassId: null } };
      });
    },

    regrant(ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs & { durationDays?: number; note?: string | null }) {
      return rowAction(ctx, args, "regrant", [canonDays(args.durationDays), canonText(args.note)], (pass, grantedBy, now) => {
        // A live pass is extended, never restarted: a re-grant could shorten it.
        if (isProPassActive(pass, now)) throw refuse("still_active", "This pass is still live. Use +1 year to add time.");
        return {
          action: "regrant",
          after: plain(() => regrantProPass(pass, {
            durationDays: args.durationDays, grantedBy, now, ...(args.note !== undefined ? { note: args.note } : {}),
          })),
        };
      }, async (pass, now) => {
        // One live pass per person: a pass folded into the person's other pass stays folded, and no
        // pass comes back beside another live one.
        if (isConsolidated(pass)) {
          throw refuse("consolidated", "This pass was combined into this person's other pass. Give Pro again from that pass instead.");
        }
        if (!isProPassActive(pass, now) && (await hasOtherLivePass(ctx, pass, now))) {
          throw refuse("already_live", "This person already has a live pass. Use +1 year on that pass instead.");
        }
      });
    },
  };
}

const filterValidator = v.union(
  v.literal("all"), v.literal("live"), v.literal("active"), v.literal("expiring_soon"), v.literal("expired"), v.literal("revoked"),
);
const optionalText = v.optional(v.union(v.string(), v.null()));
const rowArgs = { passId: v.string(), operationId: v.string(), expectedRevision: v.string() };

/** The six admin functions, registered with Convex's generic builders. Export each from a site file. */
export function makeProPassAdminFunctions<DataModel extends GenericDataModel = GenericDataModel>(options: ProPassAdminOptions<DataModel>) {
  const h = proPassAdminHandlers(options);
  return {
    listProPasses: queryGeneric({
      args: { paginationOpts: paginationOptsValidator, status: v.optional(filterValidator), search: v.optional(v.string()) },
      handler: (ctx, args) => h.list(ctx, args),
    }),
    countProPasses: queryGeneric({
      args: { status: v.optional(filterValidator), search: v.optional(v.string()) },
      handler: (ctx, args) => h.count(ctx, args),
    }),
    grantFriendProPass: mutationGeneric({
      args: { email: optionalText, userId: optionalText, durationDays: v.optional(v.number()), note: optionalText, operationId: v.string() },
      handler: (ctx, args) => h.grant(ctx, args),
    }),
    extendFriendProPass: mutationGeneric({
      args: { ...rowArgs, extraDays: v.optional(v.number()) },
      handler: (ctx, args) => h.extend(ctx, args),
    }),
    revokeFriendProPass: mutationGeneric({
      args: { ...rowArgs, reason: optionalText },
      handler: (ctx, args) => h.revoke(ctx, args),
    }),
    regrantFriendProPass: mutationGeneric({
      args: { ...rowArgs, durationDays: v.optional(v.number()), note: optionalText },
      handler: (ctx, args) => h.regrant(ctx, args),
    }),
  };
}
