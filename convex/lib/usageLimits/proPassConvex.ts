// assist-usage-limits-pro-pass-convex v1.1.0 sha256:f1152146ea90554c0ee848a828dd07ecd62a4c0d28b1cd1ff0280a21d1335246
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
 * call applies once (the pass remembers its last PRO_PASS_RECENT_OPERATIONS), and the row actions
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
  proPassRevision,
  toProPassAdminRow,
  type ProPassAdminRow,
  type ProPassFilter,
} from "./proPassAdmin";

export const PRO_PASS_CONVEX_VERSION = "1.1.0";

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
  /** The most recent admin operations applied to this pass, oldest first, so a retry of any is a no-op. */
  appliedOperationIds: v.optional(v.array(v.string())),
};

/** `proPasses: proPassesTable` in the site's schema. */
export const proPassesTable = defineTable(proPassFields)
  .index("by_email", ["email"])
  .index("by_userId", ["userId"])
  .index("by_expiresAt", ["expiresAt"])
  .index("by_grantedAt", ["grantedAt"]);

export const PRO_PASS_LIST_MAX_PAGE = 200;
const PRO_PASS_LIST_MAX_ROWS_READ = 400;
const PRO_PASS_LIST_MAX_BYTES_READ = 4 * 1024 * 1024;
const PRO_PASS_GRANT_LOOKUP_LIMIT = 50;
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
const MAX_SEARCH_LENGTH = 200;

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
  "appliedOperationIds",
] as const;

type StoredPass = Omit<ProPassRecord, "id"> & { appliedOperationIds: string[] };
type PassWithId = ProPassRecord & { id: string; appliedOperationIds?: unknown };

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
  };
}

const refuse = (code: string, message: string) => new ConvexError({ code, message });
const notAdmin = () => refuse("not_admin", "Only an admin can manage Pro passes");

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
const searchOf = (search: unknown) => (typeof search === "string" ? search.slice(0, MAX_SEARCH_LENGTH) : "");

/**
 * The plain handlers behind the Convex functions, exported for tests and for sites that register
 * their own wrappers. Each calls the admin guard before anything else.
 */
export function proPassAdminHandlers<DataModel extends GenericDataModel = GenericDataModel>(options: ProPassAdminOptions<DataModel>) {
  const table = options.tableName ?? PRO_PASS_TABLE;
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

  async function byIndex(ctx: GenericQueryCtx<GenericDataModel>, index: "by_email" | "by_userId", field: "email" | "userId", value: string) {
    const matches = (await ctx.db.query(table).withIndex(index, (q) => q.eq(field, value)).take(PRO_PASS_GRANT_LOOKUP_LIMIT)) as Doc[];
    if (matches.length === PRO_PASS_GRANT_LOOKUP_LIMIT) {
      throw refuse("too_many_matching_passes", "Too many passes match this email or account. Review its existing passes before granting Pro.");
    }
    return matches;
  }

  /** Run a row action once: a repeat of the last applied operation returns the pass unchanged. */
  async function rowAction(
    ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs,
    change: (pass: PassWithId, actor: string, now: number) => { action: ProPassAuditEntry["action"]; after: ProPassRecord } | null,
  ): Promise<ProPassMutationResult> {
    const actor = await adminId(ctx);
    const operationId = requireOperationId(args.operationId);
    const expectedRevision = requireRevision(args.expectedRevision);
    const now = clock();
    const pass = await load(ctx, args.passId);
    // A retry of any recent change is recognised before the revision check: later changes do not make it stale.
    if (appliedIds(pass).includes(operationId)) return { action: "unchanged", pass: toProPassAdminRow(pass, now) };
    if (expectedRevision !== proPassRevision(pass)) {
      throw refuse("stale", "This pass changed since you opened it. Check it and try again.");
    }
    const result = change(pass, actor, now);
    if (!result) return { action: "unchanged", pass: toProPassAdminRow(pass, now) };
    return write(ctx, actor, result.action, operationId, pass, result.after, now);
  }

  async function write(
    ctx: GenericMutationCtx<GenericDataModel>, actor: string, action: ProPassAuditEntry["action"], operationId: string,
    before: PassWithId | null, after: ProPassRecord, now: number,
  ): Promise<ProPassMutationResult> {
    let passId: string;
    const stored = toStored(after, rememberProPassOperation(before ? appliedIds(before) : [], operationId));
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
      const found = new Map<string, Doc>();
      for (const doc of [
        ...(email ? await byIndex(ctx, "by_email", "email", email) : []),
        ...(userId ? await byIndex(ctx, "by_userId", "userId", userId) : []),
      ]) found.set(String(doc._id), doc);
      const passes = [...found.values()].map(toRecord);
      const applied = passes.find((pass) => appliedIds(pass).includes(operationId));
      if (applied) return { action: "unchanged", pass: toProPassAdminRow(applied, now) };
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
      return write(ctx, grantedBy, result.action, operationId, result.previous, result.pass, now);
    },

    extend(ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs & { extraDays?: number }) {
      return rowAction(ctx, args, (pass, _actor, now) => ({
        action: "extend", after: plain(() => extendProPass(pass, args.extraDays ?? DEFAULT_PRO_PASS_DAYS, now)),
      }));
    },

    revoke(ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs & { reason?: string | null }) {
      return rowAction(ctx, args, (pass, _actor, now) => {
        const after = plain(() => revokeProPass(pass, now, args.reason));
        return after === pass ? null : { action: "revoke", after };
      });
    },

    regrant(ctx: GenericMutationCtx<GenericDataModel>, args: ProPassRowArgs & { durationDays?: number; note?: string | null }) {
      return rowAction(ctx, args, (pass, grantedBy, now) => {
        // A live pass is extended, never restarted: a re-grant could shorten it.
        if (isProPassActive(pass, now)) throw refuse("still_active", "This pass is still live. Use +1 year to add time.");
        return {
          action: "regrant",
          after: plain(() => regrantProPass(pass, {
            durationDays: args.durationDays, grantedBy, now, ...(args.note !== undefined ? { note: args.note } : {}),
          })),
        };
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
