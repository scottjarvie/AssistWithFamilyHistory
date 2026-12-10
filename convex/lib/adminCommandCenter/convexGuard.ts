// assist-admin-command-center-convex-guard v1.0.0 sha256:3e68e0db50d758e9485bfe55e57d5ed10ea4d6fd9914451f81c3868dc1e0b2e5
// Synced from assistwithlife shared/admin-command-center/convex-guard.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family Admin Command Center — the Convex side, with zero runtime dependencies. Canonical
 * copy lives in assistwithlife; scripts/sync-admin-command-center.mjs copies it, with contract.ts,
 * into convex/lib/adminCommandCenter/. Never edit a copy. Guide: shared/admin-command-center/README.md.
 *
 * Three parts:
 * - `createAdminGuard`: one admin check that every admin query, mutation, action and HTTP route
 *   runs first. It fails closed, and every refusal looks the same ("Not available", code
 *   ADMIN_FORBIDDEN, status 403), so a caller never learns whether admin is set up or why it
 *   failed.
 * - `adminDaily` rollups: day keys and an O(days) series builder over pre-summed daily rows, so an
 *   admin chart never scans raw records.
 * - `findUnguardedExports`: a static check a site runs in a test to prove every exported admin
 *   function calls the guard before it touches data.
 *
 * Read-only by design: nothing here changes who is admin, grants Pro, or touches billing.
 */
import type { AdminDailyPoint } from "./contract";

export const ADMIN_COMMAND_CENTER_GUARD_VERSION = "1.0.0";

// Object.hasOwn, captured once and typed here so sites whose Convex tsconfig uses lib ES2021 still
// compile, and so a replaced Object.prototype.hasOwnProperty never changes how own keys are read.
const hasOwn: (o: object, key: PropertyKey) => boolean =
  (Object as unknown as { hasOwn: (o: object, key: PropertyKey) => boolean }).hasOwn;

// ---- The guard ----------------------------------------------------------------------

export const ADMIN_FORBIDDEN_CODE = "ADMIN_FORBIDDEN" as const;
/** The one message every refusal carries. It never says why. */
export const ADMIN_FORBIDDEN_MESSAGE = "Not available";
export const ADMIN_FORBIDDEN_STATUS = 403;

/** Thrown for every refusal: signed out, signed in but not admin, no admin set up, or a failed check. */
export class AdminGuardError extends Error {
  readonly code: typeof ADMIN_FORBIDDEN_CODE = ADMIN_FORBIDDEN_CODE;
  readonly status = ADMIN_FORBIDDEN_STATUS;
  constructor() {
    super(ADMIN_FORBIDDEN_MESSAGE);
    this.name = "AdminGuardError";
  }
}

/** True for an AdminGuardError or any error-shaped value carrying the ADMIN_FORBIDDEN code. */
export function isAdminForbidden(error: unknown): boolean {
  if (error instanceof AdminGuardError) return true;
  if (!error || typeof error !== "object") return false;
  try {
    if (hasOwn(error, "code") && (error as { code: unknown }).code === ADMIN_FORBIDDEN_CODE) return true;
    // ConvexError keeps its payload on `data`.
    const data = hasOwn(error, "data") ? (error as { data: unknown }).data : undefined;
    return Boolean(data && typeof data === "object" && hasOwn(data, "code") && (data as { code: unknown }).code === ADMIN_FORBIDDEN_CODE);
  } catch {
    return false;
  }
}

/**
 * What `resolveAdmin` may answer. Only `true`, or an object whose own `isAdmin` is exactly `true`,
 * lets the caller through. Anything else (false, null, undefined, "true", 1, a missing or
 * throwing `isAdmin`, a thrown error or a rejected promise) is a refusal.
 */
export type AdminDecision<AdminInfo> = boolean | { isAdmin: boolean; admin?: AdminInfo } | null | undefined;

export type AdminGrant<AdminInfo> = { isAdmin: true; admin: AdminInfo | null };

export type AdminGuardOptions<Ctx, AdminInfo> = {
  /**
   * Decide whether the caller of `ctx` is this site's admin, e.g. read `ctx.auth.getUserIdentity()`
   * and compare its subject with the site's admin id. Called before any handler code runs.
   */
  resolveAdmin: (ctx: Ctx) => AdminDecision<AdminInfo> | Promise<AdminDecision<AdminInfo>>;
  /**
   * The error to throw on refusal. Defaults to `new AdminGuardError()`. A site that wants the
   * refusal on the client as a ConvexError passes `() => new ConvexError({ code: "ADMIN_FORBIDDEN", message: "Not available" })`.
   * Keep the message uniform.
   */
  forbidden?: () => unknown;
};

export type AdminGuard<Ctx, AdminInfo> = {
  /** True only for the admin. Never throws. */
  isAdmin(ctx: Ctx): Promise<boolean>;
  /** Resolves for the admin; throws the uniform refusal for everyone else. Call it first. */
  requireAdmin(ctx: Ctx): Promise<AdminGrant<AdminInfo>>;
  /**
   * Wrap a query, mutation or action handler: `handler: guard.withAdminGuard(async (ctx, args) => …)`.
   * The admin check runs before the handler's first line.
   */
  withAdminGuard<Args extends unknown[], Result>(handler: (ctx: Ctx, ...args: Args) => Result | Promise<Result>): (ctx: Ctx, ...args: Args) => Promise<Result>;
  /**
   * Wrap an HTTP route handler: `httpAction(guard.withAdminHttpGuard(async (ctx, request) => …))`.
   * A refusal answers 403 `{ "error": "Not available", "code": "ADMIN_FORBIDDEN" }` with
   * `Cache-Control: no-store`; the handler never runs.
   */
  withAdminHttpGuard<Args extends unknown[]>(handler: (ctx: Ctx, ...args: Args) => Response | Promise<Response>): (ctx: Ctx, ...args: Args) => Promise<Response>;
};

/** The uniform HTTP refusal. */
export function adminForbiddenResponse(): Response {
  return new Response(JSON.stringify({ error: ADMIN_FORBIDDEN_MESSAGE, code: ADMIN_FORBIDDEN_CODE }), {
    status: ADMIN_FORBIDDEN_STATUS,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function decide<Ctx, AdminInfo>(resolveAdmin: AdminGuardOptions<Ctx, AdminInfo>["resolveAdmin"], ctx: Ctx): Promise<AdminGrant<AdminInfo> | null> {
  try {
    const decision: unknown = await resolveAdmin(ctx);
    if (decision === true) return { isAdmin: true, admin: null };
    if (!decision || typeof decision !== "object") return null;
    if (!hasOwn(decision, "isAdmin") || (decision as { isAdmin: unknown }).isAdmin !== true) return null;
    const admin = hasOwn(decision, "admin") ? (decision as { admin: AdminInfo }).admin : null;
    return { isAdmin: true, admin: admin ?? null };
  } catch {
    // A failed check is a refusal, never an opening.
    return null;
  }
}

/** Build the site's one admin guard. See AdminGuardOptions. */
export function createAdminGuard<Ctx, AdminInfo = never>(options: AdminGuardOptions<Ctx, AdminInfo>): AdminGuard<Ctx, AdminInfo> {
  if (!options || typeof options.resolveAdmin !== "function") throw new TypeError("createAdminGuard needs a resolveAdmin function");
  const { resolveAdmin } = options;
  const refuse = () => {
    let error: unknown;
    try {
      error = options.forbidden ? options.forbidden() : new AdminGuardError();
    } catch {
      error = new AdminGuardError();
    }
    return error ?? new AdminGuardError();
  };
  const requireAdmin = async (ctx: Ctx) => {
    const grant = await decide(resolveAdmin, ctx);
    if (!grant) throw refuse();
    return grant;
  };
  return {
    async isAdmin(ctx) {
      return (await decide(resolveAdmin, ctx)) !== null;
    },
    requireAdmin,
    withAdminGuard(handler) {
      return async (ctx, ...args) => {
        await requireAdmin(ctx);
        return handler(ctx, ...args);
      };
    },
    withAdminHttpGuard(handler) {
      return async (ctx, ...args) => {
        if (!(await decide(resolveAdmin, ctx))) return adminForbiddenResponse();
        return handler(ctx, ...args);
      };
    },
  };
}

// ---- adminDaily rollups -------------------------------------------------------------

export const ADMIN_DAY_MS = 86_400_000;
/** How long daily rollup rows are kept. Charts never ask for more. */
export const ADMIN_DAILY_RETENTION_DAYS = 365;

/** One pre-summed row of the site's `adminDaily` table (extra fields are ignored). */
export type AdminDailyRollupRow = { day: string; metric: string; value: number };

/** The UTC calendar day of `ms`: "2026-12-10". Throws a RangeError for a non-finite time. */
export function utcDayKey(ms: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) throw new RangeError("utcDayKey needs a finite time");
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) throw new RangeError("utcDayKey needs a time inside the Date range");
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${String(y).padStart(4, "0")}-${m}-${day}`;
}

/** Clamp a requested window to 1…ADMIN_DAILY_RETENTION_DAYS whole days. */
export function clampAdminDays(days: unknown): number {
  if (typeof days !== "number" || !Number.isFinite(days)) return 1;
  return Math.min(ADMIN_DAILY_RETENTION_DAYS, Math.max(1, Math.floor(days)));
}

/**
 * The last `days` UTC day keys ending today (the day of `now`), oldest first. Query the rollup
 * table by index from `[0]` to the last key; that bounds the read to days × metrics rows.
 */
export function utcDayRange(days: number, now: number): string[] {
  const count = clampAdminDays(days);
  const end = Math.floor(now / ADMIN_DAY_MS) * ADMIN_DAY_MS;
  if (!Number.isFinite(end)) throw new RangeError("utcDayRange needs a finite time");
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) keys.push(utcDayKey(end - i * ADMIN_DAY_MS));
  return keys;
}

/** Rows on or before this day are past retention and may be deleted by the site's cleanup cron. */
export function adminDailyExpiredBefore(now: number): string {
  return utcDayKey(Math.floor(now / ADMIN_DAY_MS) * ADMIN_DAY_MS - ADMIN_DAILY_RETENTION_DAYS * ADMIN_DAY_MS);
}

/**
 * One point per day for `metric` over the last `days` days: missing days are 0, rows for other
 * metrics or outside the window are skipped, duplicate rows for a day are summed, and non-finite
 * values are ignored. Work is O(rows + days); it never reads raw records.
 */
export function mergeDailyRollupRows(rows: readonly AdminDailyRollupRow[] | null | undefined, metric: string, days: number, now: number): AdminDailyPoint[] {
  const range = utcDayRange(days, now);
  const totals = new Map<string, number>();
  for (const key of range) totals.set(key, 0);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== "object" || row.metric !== metric) continue;
    const current = totals.get(row.day);
    if (current === undefined || typeof row.value !== "number" || !Number.isFinite(row.value)) continue;
    totals.set(row.day, current + row.value);
  }
  return range.map((day) => ({ day, value: totals.get(day) ?? 0 }));
}

/** Sum of a series' values, for "last 7 days" headline numbers. */
export function sumDailyPoints(points: readonly AdminDailyPoint[]): number {
  let total = 0;
  for (const point of points) if (typeof point.value === "number" && Number.isFinite(point.value)) total += point.value;
  return total;
}

// ---- Static guard coverage ----------------------------------------------------------

export type AdminFunctionKind = "query" | "mutation" | "action" | "httpAction" | "internalQuery" | "internalMutation" | "internalAction" | "custom";

export type AdminUnguardedExport = {
  name: string;
  kind: AdminFunctionKind;
  /**
   * "missing": the guard is never called. "unawaited": the guard is called but not awaited or
   * returned, so its refusal is dropped. "late": data is read or written before the guard runs.
   */
  reason: "missing" | "unawaited" | "late";
};

export type FindUnguardedOptions = {
  /** Also check internal functions (not callable from a client). Off by default. */
  includeInternal?: boolean;
  /** Custom builders that already run the guard (e.g. an `adminQuery` built with the guard inside). */
  trustedBuilders?: readonly string[];
};

const PUBLIC_KINDS: ReadonlySet<string> = new Set(["query", "mutation", "action", "httpAction"]);
const INTERNAL_KINDS: ReadonlySet<string> = new Set(["internalQuery", "internalMutation", "internalAction"]);
const WRAPPERS = ["withAdminGuard", "withAdminHttpGuard"];
/** Touching data or other functions before the guard runs. */
const DATA_ACCESS = /\bctx\s*\.\s*(?:db|storage|scheduler|runQuery|runMutation|runAction|vectorSearch)\b/;

/**
 * Replace comments, and the text inside string, template and regex literals, with spaces, so a
 * guard name in a comment or a string never counts as a call. Offsets stay the same.
 */
export function blankCommentsAndStrings(source: string): string {
  const out = source.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to && i < out.length; i += 1) if (out[i] !== "\n") out[i] = " ";
  };
  // Template nesting: each entry is the brace depth at which a `${` expression returns to its template.
  const templates: number[] = [];
  let depth = 0;
  let lastSignificant = "";
  let i = 0;
  const n = source.length;
  const scanTemplateText = (start: number): number => {
    // From inside a template's text: stop at the closing backtick or a `${`.
    let j = start;
    while (j < n) {
      const c = source[j];
      if (c === "\\") { j += 2; continue; }
      if (c === "`") { blank(start, j); return j + 1; }
      if (c === "$" && source[j + 1] === "{") { blank(start, j); templates.push(depth); depth += 1; lastSignificant = "{"; return j + 2; }
      j += 1;
    }
    blank(start, n);
    return n;
  };
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? n : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && source[j] !== c && source[j] !== "\n") j += source[j] === "\\" ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
      lastSignificant = c;
      continue;
    }
    if (c === "`") {
      i = scanTemplateText(i + 1);
      lastSignificant = "`";
      continue;
    }
    if (c === "/" && (lastSignificant === "" || "(,=:[!&|?{};+-*%<>~^".includes(lastSignificant))) {
      // A regex literal.
      let j = i + 1;
      let inClass = false;
      while (j < n && source[j] !== "\n") {
        const d = source[j];
        if (d === "\\") { j += 2; continue; }
        if (d === "[") inClass = true;
        else if (d === "]") inClass = false;
        else if (d === "/" && !inClass) break;
        j += 1;
      }
      blank(i + 1, j);
      i = j + 1;
      lastSignificant = "/";
      continue;
    }
    if (c === "{") depth += 1;
    if (c === "}") {
      depth -= 1;
      if (templates.length && templates[templates.length - 1] === depth) {
        templates.pop();
        i = scanTemplateText(i + 1);
        lastSignificant = "`";
        continue;
      }
    }
    if (!/\s/.test(c)) lastSignificant = /[A-Za-z0-9_$)\]]/.test(c) ? "a" : c;
    i += 1;
  }
  return out.join("");
}

/** The index of the bracket that closes the one at `open`, or the end of `text` if it never closes. */
function matchingClose(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (c === "(" || c === "{" || c === "[") depth += 1;
    else if (c === ")" || c === "}" || c === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every exported Convex function in `sourceText` that does not call the guard, or reads data before
 * it does. Recognises `export const name = query({...})` and its kin (`mutation`, `action`,
 * `httpAction`, any `*Query`/`*Mutation`/`*Action` custom builder, and the internal kinds when
 * `includeInternal`). A function counts as guarded when the guard (`requireAdmin` by default, or
 * any of the names given) is awaited or returned inside it before any `ctx.db`, `ctx.storage`, `ctx.scheduler`
 * or `ctx.run*`, when its handler is wrapped in `withAdminGuard`/`withAdminHttpGuard`, or when it
 * uses a trusted builder. Comments and strings never count.
 */
export function findUnguardedExports(sourceText: string, guardIdentifier: string | readonly string[] = "requireAdmin", options: FindUnguardedOptions = {}): AdminUnguardedExport[] {
  const text = blankCommentsAndStrings(String(sourceText ?? ""));
  const guards = (typeof guardIdentifier === "string" ? [guardIdentifier] : [...guardIdentifier]).filter((g) => /^[A-Za-z_$][\w$]*$/.test(g));
  const alternatives = (names: readonly string[]) => names.map(escapeRegExp).join("|") || "(?!)";
  const member = "(?:[A-Za-z_$][\\w$]*\\s*\\.\\s*)?";
  // Any call of a guard or wrapper, awaited or not.
  const anyCall = new RegExp(`(?:^|[^\\w$.])${member}(?:${alternatives([...guards, ...WRAPPERS])})\\s*\\(`);
  // A guard call whose refusal reaches the caller: awaited, returned, or an arrow's body. Wrappers
  // take the handler, so calling them unawaited is correct.
  const safeCall = new RegExp(
    `(?:(?:^|[^\\w$.])(?:await|return)\\s+|=>\\s*)${member}(?:${alternatives(guards)})\\s*\\(|(?:^|[^\\w$.])${member}(?:${alternatives(WRAPPERS)})\\s*\\(`,
  );
  const trusted = new Set(options.trustedBuilders ?? []);
  const found: AdminUnguardedExport[] = [];
  const exportPattern = /(?:^|[\s;}])export\s+const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*/g;
  let match: RegExpExecArray | null;
  while ((match = exportPattern.exec(text))) {
    const name = match[1];
    const start = match.index + match[0].length;
    const callee = /^([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*(?:<[^>]*>)?\s*\(/.exec(text.slice(start));
    if (!callee) continue;
    // Only the builder call's own arguments count: `builder(` up to its matching `)`. A helper that
    // follows an export without a semicolon is never mistaken for part of it.
    const open = start + callee[0].length - 1;
    const init = text.slice(start, matchingClose(text, open) + 1);
    const builder = callee[1].replace(/\s+/g, "").split(".").pop() ?? "";
    let kind: AdminFunctionKind;
    if (PUBLIC_KINDS.has(builder) || INTERNAL_KINDS.has(builder)) kind = builder as AdminFunctionKind;
    else if (/^[a-z][\w$]*(?:Query|Mutation|Action)$/.test(builder)) kind = "custom";
    else continue;
    if (INTERNAL_KINDS.has(kind) && !options.includeInternal) continue;
    if (trusted.has(builder)) continue;
    const guardAt = init.search(safeCall);
    if (guardAt < 0) {
      found.push({ name, kind, reason: init.search(anyCall) < 0 ? "missing" : "unawaited" });
      continue;
    }
    const dataAt = init.search(DATA_ACCESS);
    if (dataAt >= 0 && dataAt < guardAt) found.push({ name, kind, reason: "late" });
  }
  return found;
}
