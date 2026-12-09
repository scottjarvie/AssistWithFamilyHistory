// assist-usage-limits-pro-gates v2.1.0 sha256:7b92c7caa8879895d13464ad1465ead54291213b535789d0afcde154fc866f15
// Synced from assistwithlife shared/usage-limits/pro-gates.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family Pro plan and feature gates — framework-free, data-driven entitlements.
 * Design: docs/upload-limits-design.md §12. Canonical copy lives in assistwithlife;
 * sites receive it through scripts/sync-usage-limits.mjs (as usageLimits/proGates.ts)
 * and must not edit it locally.
 *
 * Layers, lowest first: family code default ← the site's `siteDefaults.ts` config
 * (`defineProPlanConfig`) ← the stored `usageLimitSettings.proPlan` object an admin edits
 * (`applyAdminPlanPatch`). A stored change applies on the next read, with no deploy.
 * This module never reads billing: a site passes whatever `isPro` flag it has, and may add a
 * friend or tester pass (`proPass` from pro-passes, or a bare `proExpiresAt`) that ends on its own.
 */

import { dayKey, nextDayStart, PRO_PLAN_STORED_BYTES_PRESETS, type Enforcement, type LimitSettings } from "./core";

export const USAGE_LIMITS_PRO_GATES_VERSION = "2.1.0";
// Object.hasOwn, captured once and typed here so sites whose Convex tsconfig uses lib ES2021 still
// compile, and so neither a replaced Object.prototype.hasOwnProperty nor a later Object.hasOwn
// swap changes how own properties are read.
const hasOwn: (o: object, key: PropertyKey) => boolean =
  (Object as unknown as { hasOwn: (o: object, key: PropertyKey) => boolean }).hasOwn;


export type GateWindow = "day" | "month" | "total";

export type FeatureGate = {
  /** True: only Pro (and admins) may use the feature at all. */
  requiresPro: boolean;
  /** False is the kill switch: nobody, admins included, starts new use. Existing results stay readable. */
  enabled: boolean;
  /** Uses per window for a free account; absent means no count limit. */
  freeLimit?: number;
  /** Uses per window for a Pro account; absent means no count limit. */
  proLimit?: number;
  /** Optional abuse ceiling for admins; absent means admins are unbounded. */
  adminLimit?: number;
  /** Counting window for the limits above. Defaults to "month". */
  window?: GateWindow;
  /** Per-account monthly provider spend ceiling in US cents, for free and Pro alike. Admins are exempt. */
  monthlyDollarCeilingCents?: number;
};

/**
 * Storage caps per plan. `admin` is an optional abuse ceiling: without it an admin's storage is
 * unbounded (ADMIN_UNBOUNDED_BYTES), never held to the Pro cap.
 */
export type PlanStoredBytes = { free: number; pro: number; admin?: number };

/** The cap an admin gets when no admin storage ceiling is set: effectively no cap. */
export const ADMIN_UNBOUNDED_BYTES = Number.MAX_SAFE_INTEGER;

export type ProPlanConfig = {
  enforcement: Enforcement;
  planStoredBytes: PlanStoredBytes;
  featureGates: Record<string, FeatureGate>;
};

/** A stored gate field set to null removes that limit (unlimited); absent keeps the lower layer. */
export type StoredFeatureGate = {
  requiresPro?: boolean;
  enabled?: boolean;
  freeLimit?: number | null;
  proLimit?: number | null;
  adminLimit?: number | null;
  window?: GateWindow;
  monthlyDollarCeilingCents?: number | null;
};

/** The shape kept in `usageLimitSettings.proPlan` (additive field on the existing site row). */
export type ProPlanSettings = {
  enforcement?: Enforcement;
  /** `admin: null` clears an admin storage ceiling set in code. */
  planStoredBytes?: { free?: number; pro?: number; admin?: number | null };
  featureGates?: Record<string, StoredFeatureGate>;
};

/**
 * The times hasProAccess reads from a pass. Structurally matches `ProPassRecord` in pro-passes
 * (kept separate so this file never imports it: sites copy both under different names).
 */
export type ProPassTimes = { expiresAt: number; revokedAt: number | null };

export type Access = {
  isPro?: boolean | null;
  isAdmin?: boolean | null;
  /**
   * A friend or tester pass (pro-passes `findActiveProPass`). Pro while active; free after it ends.
   * When given (not null), it decides on its own and `proExpiresAt` is ignored.
   */
  proPass?: ProPassTimes | null;
  /** A bare time-limited grant, in whole milliseconds up to 2500. Used only when there is no `proPass`. */
  proExpiresAt?: number | null;
};
export type PlanKey = "free" | "pro";

const ENFORCEMENTS: readonly Enforcement[] = ["off", "warn", "on"];
const WINDOWS: readonly GateWindow[] = ["day", "month", "total"];
const LIMIT_FIELDS = ["freeLimit", "proLimit", "adminLimit", "monthlyDollarCeilingCents"] as const;
const GATE_FIELDS = new Set(["requiresPro", "enabled", "window", ...LIMIT_FIELDS]);
const FEATURE_KEY = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;
const MAX_GATES = 64;

/**
 * Never gated, on any site, by any setting: a person's own text, notes, records, lists, words and
 * metadata, reading and
 * exporting what they already have, and their bring-your-own-AI MCP connection (design §11).
 */
export const UNLIMITED_FEATURES: readonly string[] = Object.freeze([
  "text", "notes", "records", "lists", "words", "metadata", "read", "export", "mcpConnection", "byoAi",
]);

export const isProtectedFeature = (key: string) => UNLIMITED_FEATURES.some((k) => k.toLowerCase() === key.toLowerCase());

// Every dynamic key lookup goes through own/ownValue so a key like "constructor" or "toString"
// never resolves to an inherited Object.prototype member.
const own = (o: object | null | undefined, key: string) => o != null && typeof o === "object" && hasOwn(o, key);
const ownValue = <T>(o: Readonly<Record<string, T>> | null | undefined, key: string): T | undefined =>
  own(o, key) ? o![key] : undefined;

/** Same bound as pro-passes MAX_PRO_PASS_TIME_MS (2500-01-01 UTC). */
const MAX_PASS_TIME_MS = 16_725_225_600_000;
const isTime = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= MAX_PASS_TIME_MS;

/**
 * Same rule as pro-passes `isProPassActive`: an own `revokedAt: null` and an own `expiresAt` after
 * `now`, both whole-millisecond times from 1970 to 2500.
 */
function passActive(pass: unknown, now: number): boolean {
  if (pass == null || typeof pass !== "object") return false;
  const p = pass as Record<string, unknown>;
  if (!own(p, "revokedAt") || p.revokedAt !== null) return false;
  const expiresAt = ownValue(p, "expiresAt");
  return isTime(expiresAt) && isTime(now) && expiresAt > now;
}

/** True only for an own `isAdmin: true`; an inherited flag never makes anyone an admin. */
export const isAdminAccess = (access: Access | null | undefined): boolean =>
  ownValue(access as Record<string, unknown> | null | undefined, "isAdmin") === true;

export type ProAccessSource = "admin" | "pro" | "pass" | "free";

/**
 * Where an account's Pro comes from at `now`: an admin, a site's own `isPro`, an active friend or
 * tester pass (`proPass` or `proExpiresAt`), or nothing. Every field is read as an own property
 * only, and pass times fail closed on a missing, NaN or Infinity value.
 */
export function proAccessSource(access: Access | null | undefined, now: number = Date.now()): ProAccessSource {
  if (access == null || typeof access !== "object") return "free";
  if (isAdminAccess(access)) return "admin";
  if (ownValue(access as Record<string, unknown>, "isPro") === true) return "pro";
  // A supplied pass is authoritative: an ended or revoked pass is free even beside a stale proExpiresAt.
  const pass = ownValue(access as Record<string, unknown>, "proPass");
  if (pass !== undefined && pass !== null) return passActive(pass, now) ? "pass" : "free";
  const until = ownValue(access as Record<string, unknown>, "proExpiresAt");
  return isTime(until) && isTime(now) && until > now ? "pass" : "free";
}

/**
 * The one entitlement rule: an admin always has Pro, `isPro` has Pro, and an active pass has Pro
 * until it ends. An expired or revoked pass is simply free; `existingDataAccess` never changes.
 */
export function hasProAccess(access: Access | null | undefined, now: number = Date.now()): boolean {
  return proAccessSource(access, now) !== "free";
}

export const planKey = (access: Access | null | undefined, now: number = Date.now()): PlanKey =>
  (hasProAccess(access, now) ? "pro" : "free");
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

// ---- Config ---------------------------------------------------------------------

export type ProPlanConfigInput = {
  enforcement?: Enforcement;
  /** A preset name from core, or explicit bytes. Defaults to "standard" (free 1 GB, Pro 50 GB). */
  planStoredBytes?: keyof typeof PRO_PLAN_STORED_BYTES_PRESETS | Partial<PlanStoredBytes>;
  featureGates?: Record<string, Partial<FeatureGate>>;
};

/**
 * Build a site's code default for `siteDefaults.ts`. Enforcement defaults to "warn", gates default
 * to `{ requiresPro: false, enabled: true }`. Throws on an invalid config so a bad default fails
 * the site's tests, not a person's request.
 */
export function defineProPlanConfig(input: ProPlanConfigInput = {}): ProPlanConfig {
  const preset = typeof input.planStoredBytes === "string"
    ? ownValue<PlanStoredBytes>(PRO_PLAN_STORED_BYTES_PRESETS, input.planStoredBytes)
    : undefined;
  if (typeof input.planStoredBytes === "string" && !preset) throw new Error(`Unknown storage preset ${input.planStoredBytes}`);
  const bytes = preset ?? { ...PRO_PLAN_STORED_BYTES_PRESETS.standard, ...(input.planStoredBytes as Partial<PlanStoredBytes> | undefined) };
  const featureGates: Record<string, FeatureGate> = {};
  for (const [key, gate] of Object.entries(input.featureGates ?? {})) {
    featureGates[key] = { requiresPro: false, enabled: true, ...gate };
  }
  const config: ProPlanConfig = {
    enforcement: input.enforcement ?? "warn",
    planStoredBytes: { free: bytes.free, pro: bytes.pro, ...("admin" in bytes && bytes.admin !== undefined ? { admin: bytes.admin } : {}) },
    featureGates,
  };
  const problems = validateProPlanConfig(config);
  if (problems.length) throw new Error(`Invalid Pro plan config: ${problems.join("; ")}`);
  return config;
}

function gateProblems(key: string, gate: Record<string, unknown>, stored: boolean): string[] {
  const problems: string[] = [];
  if (!FEATURE_KEY.test(key)) problems.push(`${key} must be a feature key of 1 to 48 letters, digits, _ or -, starting with a letter`);
  if (isProtectedFeature(key)) problems.push(`${key} always stays unlimited and cannot be gated`);
  for (const field of Object.keys(gate)) if (!GATE_FIELDS.has(field)) problems.push(`${key}.${field} is not a gate setting`);
  for (const field of ["requiresPro", "enabled"] as const) {
    if (own(gate, field) && typeof gate[field] !== "boolean") problems.push(`${key}.${field} must be true or false`);
  }
  if (own(gate, "window") && !WINDOWS.includes(gate.window as GateWindow)) problems.push(`${key}.window must be day, month or total`);
  for (const field of LIMIT_FIELDS) {
    if (!own(gate, field)) continue;
    const v = gate[field];
    if (v === undefined || (stored && v === null)) continue;
    if (!isCount(v)) problems.push(`${key}.${field} must be a whole number of 0 or more${stored ? " or null" : ""}`);
  }
  return problems;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

function bytesProblems(value: unknown, stored = false): string[] {
  if (!isPlainObject(value)) return ["planStoredBytes must be an object"];
  const problems: string[] = [];
  for (const key of Object.keys(value)) {
    if (key !== "free" && key !== "pro" && key !== "admin") problems.push(`planStoredBytes.${key} must be free, pro or admin`);
    else if (stored && key === "admin" && value[key] === null) continue;
    else if (!isCount(value[key])) problems.push(`planStoredBytes.${key} must be a whole number of bytes, 0 or more${stored && key === "admin" ? " or null" : ""}`);
  }
  return problems;
}

export function validateProPlanConfig(config: ProPlanConfig): string[] {
  const problems: string[] = [];
  if (!ENFORCEMENTS.includes(config.enforcement)) problems.push("enforcement must be off, warn or on");
  problems.push(...bytesProblems(config.planStoredBytes));
  if (config.planStoredBytes.pro < config.planStoredBytes.free) problems.push("planStoredBytes.pro must be at least planStoredBytes.free");
  const gates = Object.entries(config.featureGates);
  if (gates.length > MAX_GATES) problems.push(`At most ${MAX_GATES} feature gates are allowed`);
  for (const [key, gate] of gates) {
    problems.push(...gateProblems(key, gate as Record<string, unknown>, false));
    for (const field of ["requiresPro", "enabled"] as const) if (!own(gate, field)) problems.push(`${key}.${field} is required`);
  }
  return problems;
}

/**
 * Keep only the valid parts of a stored `proPlan` object. A hand-edited or older row can
 * never crash a request or widen a protected feature; invalid fields fall back to the code default.
 */
export function sanitizeProPlanSettings(value: unknown): ProPlanSettings {
  if (value == null || typeof value !== "object") return {};
  const raw = value as Record<string, unknown>;
  const out: ProPlanSettings = {};
  const enforcement = ownValue(raw, "enforcement");
  if (ENFORCEMENTS.includes(enforcement as Enforcement)) out.enforcement = enforcement as Enforcement;
  const storedBytes = ownValue(raw, "planStoredBytes");
  if (isPlainObject(storedBytes)) {
    const [free, pro, admin] = (["free", "pro", "admin"] as const).map((k) => ownValue(storedBytes, k));
    const bytes: NonNullable<ProPlanSettings["planStoredBytes"]> = {};
    if (isCount(free)) bytes.free = free;
    if (isCount(pro)) bytes.pro = pro;
    if (admin === null || isCount(admin)) bytes.admin = admin;
    if (Object.keys(bytes).length) out.planStoredBytes = bytes;
  }
  const storedGates = ownValue(raw, "featureGates");
  if (isPlainObject(storedGates)) {
    const gates: Record<string, StoredFeatureGate> = {};
    // Sorted so any later cap drops the same keys every time; resolveProPlanConfig enforces the 64-gate ceiling.
    for (const [key, g] of Object.entries(storedGates).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (!isPlainObject(g) || !FEATURE_KEY.test(key) || isProtectedFeature(key)) continue;
      const field = (name: string) => ownValue(g, name);
      const clean: StoredFeatureGate = {};
      if (typeof field("requiresPro") === "boolean") clean.requiresPro = field("requiresPro") as boolean;
      if (typeof field("enabled") === "boolean") clean.enabled = field("enabled") as boolean;
      if (WINDOWS.includes(field("window") as GateWindow)) clean.window = field("window") as GateWindow;
      for (const name of LIMIT_FIELDS) {
        const v = field(name);
        if (v === null || isCount(v)) clean[name] = v;
      }
      if (Object.keys(clean).length) gates[key] = clean;
    }
    if (Object.keys(gates).length) out.featureGates = gates;
  }
  return out;
}

/** Site code default ← stored settings. Stored gates for keys the site has no default for are added. */
export function resolveProPlanConfig(siteDefault: ProPlanConfig, stored?: unknown): ProPlanConfig {
  const s = sanitizeProPlanSettings(stored);
  const featureGates: Record<string, FeatureGate> = {};
  for (const [key, gate] of Object.entries(siteDefault.featureGates)) featureGates[key] = { ...gate };
  // Overrides of the site's own gates always apply. Stored-only gates fill the remaining room up to
  // MAX_GATES in key order, so a release that adds defaults drops the same extras deterministically.
  let room = MAX_GATES - Object.keys(featureGates).length;
  for (const [key, patch] of Object.entries(s.featureGates ?? {})) {
    if (!own(featureGates, key)) {
      if (room <= 0) continue;
      room -= 1;
    }
    // Own properties only: a stored "constructor" gate must start from the default, never Object.prototype.constructor.
    const gate: FeatureGate = { ...(ownValue(featureGates, key) ?? { requiresPro: false, enabled: true }) };
    if (patch.requiresPro !== undefined) gate.requiresPro = patch.requiresPro;
    if (patch.enabled !== undefined) gate.enabled = patch.enabled;
    if (patch.window !== undefined) gate.window = patch.window;
    for (const field of LIMIT_FIELDS) {
      if (!own(patch, field)) continue;
      const v = patch[field];
      if (v === null) delete gate[field];
      else if (v !== undefined) gate[field] = v;
    }
    featureGates[key] = gate;
  }
  const planStoredBytes = mergeBytes(siteDefault.planStoredBytes, s.planStoredBytes);
  // A stored pair that would leave Pro below free is ignored rather than trusted.
  const bytes = planStoredBytes.pro >= planStoredBytes.free ? planStoredBytes : siteDefault.planStoredBytes;
  return { enforcement: s.enforcement ?? siteDefault.enforcement, planStoredBytes: { ...bytes }, featureGates };
}

function mergeBytes(base: PlanStoredBytes, stored: ProPlanSettings["planStoredBytes"]): PlanStoredBytes {
  const out: PlanStoredBytes = { ...base };
  if (stored?.free !== undefined) out.free = stored.free;
  if (stored?.pro !== undefined) out.pro = stored.pro;
  if (stored?.admin === null) delete out.admin;
  else if (stored?.admin !== undefined) out.admin = stored.admin;
  return out;
}

// ---- Storage bridge to core.effectiveLimits ------------------------------------

/**
 * The plan key and site layer to pass to core `effectiveLimits(site, override, plan)`.
 * The v2 config becomes the code default under any v1.x `planStoredBytes` already stored on the
 * site row or an override, so a site that adopts v2 keeps every cap an admin already set.
 *
 * An admin gets the "admin" plan: unbounded storage unless `planStoredBytes.admin` (or an explicit
 * stored v1.x "admin" entry or owner override) sets a ceiling. Admins are never held to the Pro cap.
 */
export function storageLimitInputs(config: ProPlanConfig, access: Access | null | undefined, site?: LimitSettings | null, now: number = Date.now()): {
  plan: PlanKey | "admin";
  site: LimitSettings;
} {
  const { admin, ...plans } = config.planStoredBytes;
  return {
    plan: isAdminAccess(access) ? "admin" : planKey(access, now),
    site: { ...(site ?? {}), planStoredBytes: { ...plans, admin: admin ?? ADMIN_UNBOUNDED_BYTES, ...(site?.planStoredBytes ?? {}) } },
  };
}

// ---- Downgrade ------------------------------------------------------------------

export type ExistingDataAccess = { read: true; export: true; edit: true; delete: true };

/**
 * What a person may do with what they already have. It never depends on the plan: moving from
 * Pro to free only limits new uploads and new gated work, never reading, exporting, editing or
 * removing existing files and records.
 */
export function existingDataAccess(_access?: Access | null): ExistingDataAccess {
  return { read: true, export: true, edit: true, delete: true };
}

// ---- Feature checks -------------------------------------------------------------

const MONTH_FORMAT = (now: number) => new Date(now).toISOString().slice(0, 7); // 2026-12

/** The counter bucket for a gate window: "2026-12-08", "2026-12" or "total". */
export function gateWindowKey(window: GateWindow, now: number): string {
  if (window === "day") return dayKey(now);
  if (window === "month") return MONTH_FORMAT(now);
  return "total";
}

export function nextMonthStart(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

function windowResetsAt(window: GateWindow, now: number): string | null {
  if (window === "day") return new Date(nextDayStart(now)).toISOString();
  if (window === "month") return new Date(nextMonthStart(now)).toISOString();
  return null;
}

export type FeatureUsage = {
  /** Uses already counted in the gate's current window (see gateWindowKey). */
  used?: number;
  /** Uses this request adds. Defaults to 1; a TTS request passes its character count. */
  requested?: number;
  /** Provider spend this UTC month, in cents. */
  spentCentsThisMonth?: number;
  /** Estimated spend this request adds, in cents. */
  estimatedCents?: number;
};

export type FeatureReason =
  | "allowed"
  | "ungated"
  | "protected"
  | "disabled"
  | "requires_pro"
  | "limit_reached"
  | "dollar_ceiling_reached";

export type FeatureDecision = {
  feature: string;
  /** Whether the site should go ahead. */
  allowed: boolean;
  /** Whether the gate would refuse with enforcement on; record it as a would-have-refused event when allowed. */
  wouldRefuse: boolean;
  reason: FeatureReason;
  enforcement: Enforcement;
  plan: PlanKey;
  isAdmin: boolean;
  window: GateWindow;
  windowKey: string;
  limit: number | null;
  used: number;
  remaining: number | null;
  resetsAt: string | null;
  /** True when Pro would lift this refusal; the site may show its upgrade path. */
  proWouldAllow: boolean;
  message: string | null;
};

/**
 * A usage amount from the caller: missing means the default, a finite number is clamped at 0, and
 * anything else (NaN, Infinity, -Infinity, a non-number) becomes Infinity so it can only refuse.
 */
const usageAmount = (v: unknown, missing: number): number =>
  v == null ? missing : typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : Number.POSITIVE_INFINITY;

/**
 * Fail-closed "would go over". A non-finite total (unreadable usage or spend, which usageAmount turns
 * into Infinity) always refuses, even against a hand-built Infinity limit where Infinity <= Infinity
 * would pass. Written as !(total <= limit) so a NaN limit refuses too.
 */
const exceeds = (total: number, limit: number) => !Number.isFinite(total) || !(total <= limit);

const shownCount = (n: number) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "an unreadable amount");

const featureLabel = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();

/**
 * Decide one gated action. A disabled gate refuses for everyone regardless of enforcement — it is
 * the cost kill switch. Every other refusal follows `config.enforcement`: off allows with no text for
 * the person or AI (`wouldRefuse` stays set for the site's own event log), warn allows with a
 * warning, on refuses. Admins have Pro and skip free, Pro and dollar caps;
 * only an explicit `adminLimit` bounds them.
 */
export function checkFeature(
  config: ProPlanConfig, feature: string, access: Access | null | undefined, usage: FeatureUsage = {}, now = Date.now(),
): FeatureDecision {
  const isAdmin = isAdminAccess(access);
  const plan = planKey(access, now);
  const gate = own(config.featureGates, feature) ? config.featureGates[feature] : undefined;
  const window = gate?.window ?? "month";
  const used = usageAmount(usage.used, 0);
  const requested = usageAmount(usage.requested, 1);
  const base = {
    feature, enforcement: config.enforcement, plan, isAdmin, window, windowKey: gateWindowKey(window, now), used,
  };
  const pass = (reason: FeatureReason, limit: number | null = null): FeatureDecision => ({
    ...base, allowed: true, wouldRefuse: false, reason, limit,
    remaining: limit === null ? null : Math.max(0, limit - used), resetsAt: limit === null ? null : windowResetsAt(window, now),
    proWouldAllow: false, message: null,
  });
  if (isProtectedFeature(feature)) return pass("protected");
  if (!gate) return pass("ungated");

  const refuse = (reason: FeatureReason, limit: number | null, proWouldAllow: boolean, message: string, resetsAt: string | null): FeatureDecision => {
    const enforced = reason === "disabled" || config.enforcement === "on";
    return {
      ...base, allowed: !enforced, wouldRefuse: true, reason, limit,
      remaining: limit === null ? null : Math.max(0, limit - used), resetsAt, proWouldAllow,
      // Off is silent everywhere: the site may log wouldRefuse, but there is no text to show anyone.
      message: !enforced && config.enforcement === "off" ? null : message,
    };
  };
  const label = featureLabel(feature);
  if (!gate.enabled) return refuse("disabled", null, false, `${capitalize(label)} is paused on this site right now. Nothing you already have is affected.`, null);
  if (gate.requiresPro && plan !== "pro") return refuse("requires_pro", 0, proWouldAllow(gate, used, requested, usage), `${capitalize(label)} is part of Pro. Everything you already have stays yours to read and export.`, null);

  const limit = isAdmin ? gate.adminLimit ?? null : plan === "pro" ? gate.proLimit ?? null : gate.freeLimit ?? null;
  const resetsAt = windowResetsAt(window, now);
  if (limit !== null && exceeds(used + requested, limit)) {
    const lift = plan === "free" && !isAdmin && proWouldAllow(gate, used, requested, usage);
    const when = resetsAt ? ` It resets ${resetsAt.slice(0, 10)}.` : "";
    return refuse("limit_reached", limit, lift, `You've used ${shownCount(used)} of ${shownCount(limit)} for ${label} this ${window === "total" ? "account" : window}.${when}`, resetsAt);
  }
  const ceiling = gate.monthlyDollarCeilingCents;
  if (!isAdmin && ceiling !== undefined) {
    if (exceeds(usageAmount(usage.spentCentsThisMonth, 0) + usageAmount(usage.estimatedCents, 0), ceiling)) {
      const monthReset = windowResetsAt("month", now);
      return refuse("dollar_ceiling_reached", limit, false, `${capitalize(label)} has reached this month's spending ceiling. It resets ${monthReset!.slice(0, 10)}.`, monthReset);
    }
  }
  return pass("allowed", limit);
}

/** Whether the same request would pass as Pro: Pro count limit and the monthly spending ceiling. */
function proWouldAllow(gate: FeatureGate, used: number, requested: number, usage: FeatureUsage): boolean {
  if (!gate.enabled) return false;
  if (gate.proLimit !== undefined && exceeds(used + requested, gate.proLimit)) return false;
  const ceiling = gate.monthlyDollarCeilingCents;
  if (ceiling !== undefined && exceeds(usageAmount(usage.spentCentsThisMonth, 0) + usageAmount(usage.estimatedCents, 0), ceiling)) return false;
  return true;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One line for an AI reply. Refusals leave the connection unchanged and say when to retry. */
export function mcpFeatureText(d: FeatureDecision): string | null {
  if (!d.wouldRefuse || !d.message) return null;
  // Off is silent: the would-have-refused event is the site's to record, never text for an AI.
  if (d.allowed && d.enforcement === "off") return null;
  const prefix = d.allowed ? "Warning (not refused yet)" : "Refused";
  const retry = d.reason === "disabled" ? " Do not retry until the person says it is back."
    : d.reason === "requires_pro" ? " Tell the person; do not retry."
    : d.resetsAt ? ` Retry the same call with the same operationId after ${d.resetsAt}.` : "";
  return `${prefix}: ${d.message} Nothing was changed and this connection is unaffected.${d.allowed ? "" : retry}`;
}

// ---- Admin inspection and patches -------------------------------------------------

export type AdminPlanPatch = {
  enforcement?: Enforcement;
  /** `admin: null` clears the admin storage ceiling (admins unbounded again). */
  planStoredBytes?: { free?: number; pro?: number; admin?: number | null };
  /** Per gate: fields to store (null clears that limit), or null to drop the stored gate and use the code default. */
  featureGates?: Record<string, StoredFeatureGate | null>;
  /** Required: why the admin made this change. Goes into every audit row. */
  reason: string;
};

/** Same shape as the design doc's `usageLimitAudit` rows, so sites append them unchanged. */
export type PlanAuditEntry = {
  at: number;
  actor: string;
  target: "site";
  field: string;
  before: unknown;
  after: unknown;
  reason: string;
};

const PATCH_FIELDS = new Set(["enforcement", "planStoredBytes", "featureGates", "reason"]);

export function validateAdminPlanPatch(patch: unknown): string[] {
  if (!isPlainObject(patch)) return ["The change must be an object"];
  const p = patch as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of Object.keys(p)) if (!PATCH_FIELDS.has(key)) problems.push(`${key} is not a plan setting`);
  if (typeof p.reason !== "string" || !p.reason.trim()) problems.push("A reason is required");
  else if (p.reason.length > 500) problems.push("The reason must be 500 characters or fewer");
  if (own(p, "enforcement") && !ENFORCEMENTS.includes(p.enforcement as Enforcement)) problems.push("enforcement must be off, warn or on");
  if (own(p, "planStoredBytes")) problems.push(...bytesProblems(p.planStoredBytes, true));
  if (own(p, "featureGates")) {
    const gates = p.featureGates;
    if (!isPlainObject(gates)) problems.push("featureGates must be an object");
    else {
      const entries = Object.entries(gates as Record<string, unknown>);
      if (entries.length > MAX_GATES) problems.push(`At most ${MAX_GATES} feature gates are allowed`);
      for (const [key, gate] of entries) {
        if (gate === null) {
          if (!FEATURE_KEY.test(key)) problems.push(`${key} must be a feature key of 1 to 48 letters, digits, _ or -, starting with a letter`);
          continue;
        }
        if (!isPlainObject(gate)) problems.push(`${key} must be an object or null`);
        else problems.push(...gateProblems(key, gate as Record<string, unknown>, true));
      }
    }
  }
  if (!own(p, "enforcement") && !own(p, "planStoredBytes") && !own(p, "featureGates")) problems.push("The change has nothing to apply");
  return problems;
}

export type AdminPlanPatchResult =
  | { ok: true; next: ProPlanSettings; effective: ProPlanConfig; audit: PlanAuditEntry[] }
  | { ok: false; problems: string[] };

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Apply an admin change to the stored `proPlan` object. Pure: the site's admin-guarded mutation
 * writes `next` to the settings row and appends `audit` to `usageLimitAudit` in the same transaction.
 * Audit rows record the effective value before and after, one row per changed field.
 */
export function applyAdminPlanPatch(
  siteDefault: ProPlanConfig, stored: unknown, patch: AdminPlanPatch, opts: { actor: string; now: number },
): AdminPlanPatchResult {
  const problems = validateAdminPlanPatch(patch);
  if (!opts.actor) problems.push("An actor is required");
  if (problems.length) return { ok: false, problems };

  const current = sanitizeProPlanSettings(stored);
  const next = JSON.parse(JSON.stringify(current)) as ProPlanSettings;
  if (patch.enforcement !== undefined) next.enforcement = patch.enforcement;
  if (patch.planStoredBytes) next.planStoredBytes = { ...next.planStoredBytes, ...patch.planStoredBytes };
  // Clearing an admin ceiling the code never set leaves nothing to store.
  if (next.planStoredBytes?.admin === null && siteDefault.planStoredBytes.admin === undefined) delete next.planStoredBytes.admin;
  if (patch.featureGates) {
    const gates = { ...(next.featureGates ?? {}) };
    for (const [key, gate] of Object.entries(patch.featureGates)) {
      if (gate === null) delete gates[key];
      else gates[key] = { ...ownValue(gates, key), ...gate };
    }
    if (Object.keys(gates).length) next.featureGates = gates;
    else delete next.featureGates;
    const total = new Set([...Object.keys(siteDefault.featureGates), ...Object.keys(gates)]).size;
    if (Object.keys(gates).length > MAX_GATES || total > MAX_GATES) {
      return { ok: false, problems: [`At most ${MAX_GATES} feature gates are allowed; this change would make ${total}`] };
    }
  }

  // resolveProPlanConfig ignores a stored pair with Pro below free; an admin is told instead.
  const bytes = mergeBytes(siteDefault.planStoredBytes, next.planStoredBytes);
  if (bytes.pro < bytes.free) return { ok: false, problems: ["planStoredBytes.pro must be at least planStoredBytes.free"] };
  const before = resolveProPlanConfig(siteDefault, current);
  const effective = resolveProPlanConfig(siteDefault, next);
  const validation = validateProPlanConfig(effective);
  if (validation.length) return { ok: false, problems: validation };

  const audit: PlanAuditEntry[] = [];
  const row = (field: string, b: unknown, a: unknown) => {
    if (!same(b, a)) audit.push({ at: opts.now, actor: opts.actor, target: "site", field, before: b ?? null, after: a ?? null, reason: patch.reason.trim() });
  };
  row("proPlan.enforcement", before.enforcement, effective.enforcement);
  row("proPlan.planStoredBytes.free", before.planStoredBytes.free, effective.planStoredBytes.free);
  row("proPlan.planStoredBytes.pro", before.planStoredBytes.pro, effective.planStoredBytes.pro);
  row("proPlan.planStoredBytes.admin", before.planStoredBytes.admin, effective.planStoredBytes.admin);
  const keys = new Set([...Object.keys(before.featureGates), ...Object.keys(effective.featureGates)]);
  for (const key of [...keys].sort()) {
    const b = before.featureGates[key] as Record<string, unknown> | undefined;
    const a = effective.featureGates[key] as Record<string, unknown> | undefined;
    for (const field of ["requiresPro", "enabled", "window", ...LIMIT_FIELDS]) row(`proPlan.featureGates.${key}.${field}`, b?.[field], a?.[field]);
  }
  return { ok: true, next, effective, audit };
}

export type GateRow = FeatureGate & { feature: string; window: GateWindow; source: "code" | "stored" | "stored-only" };

/** Rows for a site's admin page: every gate with its effective values and where they came from. */
export function inspectProPlan(siteDefault: ProPlanConfig, stored: unknown): {
  enforcement: Enforcement;
  enforcementSource: "code" | "stored";
  planStoredBytes: PlanStoredBytes;
  gates: GateRow[];
  unlimited: readonly string[];
} {
  const s = sanitizeProPlanSettings(stored);
  const effective = resolveProPlanConfig(siteDefault, s);
  const gates = Object.entries(effective.featureGates).sort(([a], [b]) => a.localeCompare(b)).map(([feature, gate]) => ({
    ...gate, feature, window: gate.window ?? "month",
    source: !own(s.featureGates, feature) ? "code" as const : own(siteDefault.featureGates, feature) ? "stored" as const : "stored-only" as const,
  }));
  return {
    enforcement: effective.enforcement,
    enforcementSource: s.enforcement !== undefined ? "stored" : "code",
    planStoredBytes: effective.planStoredBytes,
    gates,
    unlimited: UNLIMITED_FEATURES,
  };
}
