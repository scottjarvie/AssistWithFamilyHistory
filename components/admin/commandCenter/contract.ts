// assist-admin-command-center-contract v1.1.0 sha256:bee72ea0d685f2fd0f92120081c27c506f01104c85ed362ac740b291bd33bc3a
// Synced from assistwithlife shared/admin-command-center/contract.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family Admin Command Center — the framework-free contract. Canonical copy lives in
 * assistwithlife; scripts/sync-admin-command-center.mjs copies it beside AdminCommandCenter.tsx
 * (components/admin/commandCenter/) and beside convex-guard.ts (convex/lib/adminCommandCenter/).
 * Never edit a copy. Guide: shared/admin-command-center/README.md.
 *
 * Routes, payload types and the pure helpers every view uses: the admin roster check, health
 * lights, deltas, sparkline points, masked key display, number formats and the explorer's
 * search, filter and sort engine. No React, no Convex, no network. Every helper reads own
 * properties only and treats NaN and ±Infinity as missing, so a bad reading never renders as
 * "NaN" or crashes a page.
 */

export const ADMIN_COMMAND_CENTER_CONTRACT_VERSION = "1.1.0";

// Object.hasOwn, captured once and typed here so sites whose Convex tsconfig uses lib ES2021 still
// compile, and so a replaced Object.prototype.hasOwnProperty never changes how own keys are read.
const hasOwn: (o: object, key: PropertyKey) => boolean =
  (Object as unknown as { hasOwn: (o: object, key: PropertyKey) => boolean }).hasOwn;

/** Keys that never become a filter, field or record-type key. */
const UNSAFE_KEYS: ReadonlySet<string> = new Set(["__proto__", "prototype", "constructor"]);

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** A finite number, or `fallback` (0 unless given). */
export function finiteOr(value: unknown, fallback = 0): number {
  return isFiniteNumber(value) ? value : fallback;
}
const own = <T>(record: unknown, key: string): T | undefined =>
  record !== null && typeof record === "object" && hasOwn(record, key) ? (record as Record<string, T>)[key] : undefined;

// ---- Routes -------------------------------------------------------------------------

export type AdminRouteKey = "overview" | "users" | "usage" | "ai" | "health" | "site" | "proPasses";

export type AdminRoute = { key: AdminRouteKey; path: string; label: string; description: string };

/** The seven routes every site's admin has, in nav order. Identical on every Assist site. */
export const ADMIN_ROUTES: readonly AdminRoute[] = Object.freeze([
  { key: "overview", path: "/admin", label: "Overview", description: "Health, headline numbers and recent activity" },
  { key: "users", path: "/admin/users", label: "Users", description: "Accounts, plans, storage and AI connections" },
  { key: "usage", path: "/admin/usage", label: "Usage", description: "Storage, records and uploads" },
  { key: "ai", path: "/admin/ai", label: "AI", description: "MCP tool calls, clients, keys and imports" },
  { key: "health", path: "/admin/health", label: "Health", description: "Errors, jobs, crons and uptime" },
  { key: "site", path: "/admin/site", label: "Site", description: "What shipped and what this site can do" },
  { key: "proPasses", path: "/admin/pro-passes", label: "Pro Passes", description: "Complimentary Pro for friends and testers" },
].map((route) => Object.freeze(route as AdminRoute)));

export const ADMIN_ROUTE_PATHS: readonly string[] = Object.freeze(ADMIN_ROUTES.map((route) => route.path));

/** A site-specific tab after the seven standard ones. `path` should sit under /admin. */
export type AdminExtraTab = { key: string; path: string; label: string };

/**
 * Which standard route a pathname belongs to: "/admin/users/abc?x=1" is "users", "/admin" and
 * "/admin/" are "overview". Anything outside /admin, or an /admin sub-path no route owns, is null.
 */
export function adminRouteForPath(pathname: unknown, basePath = "/admin"): AdminRouteKey | null {
  if (typeof pathname !== "string") return null;
  const base = trimSlash(basePath) || "/admin";
  const clean = trimSlash(pathname.split(/[?#]/, 1)[0] ?? "");
  if (clean === base) return "overview";
  if (!clean.startsWith(`${base}/`)) return null;
  const rest = clean.slice(base.length);
  for (const route of ADMIN_ROUTES) {
    if (route.key === "overview") continue;
    const tail = route.path.slice("/admin".length);
    if (rest === tail || rest.startsWith(`${tail}/`)) return route.key;
  }
  return null;
}

function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** The href of a standard route under the site's admin base path. */
export function adminHref(key: AdminRouteKey, basePath = "/admin"): string {
  const route = ADMIN_ROUTES.find((r) => r.key === key) ?? ADMIN_ROUTES[0];
  const base = trimSlash(basePath) || "/admin";
  return `${base}${route.path.slice("/admin".length)}`;
}

// ---- Payloads -----------------------------------------------------------------------

export type AdminLightLevel = "green" | "amber" | "red";
export type AdminHealthLightKey = "users" | "storage" | "ai" | "errors" | "deploy";

/** One LED on the Health Lights strip. `detail` is a short plain-English reading. */
export type AdminHealthLight = { key: AdminHealthLightKey; label: string; level: AdminLightLevel; detail: string };

/** One day of a daily rollup: `day` is the UTC calendar day, YYYY-MM-DD. */
export type AdminDailyPoint = { day: string; value: number };

export type AdminMetricFormat = "number" | "bytes" | "percent" | "ms";

/**
 * A headline number. `previous` is the same measure for the 7 days before (for the ▲/▼ chip),
 * `series` the daily values oldest first (for the sparkline), and `goodDirection` says whether a
 * rise is good news (signups) or bad (errors), so the chip is coloured honestly.
 */
export type AdminHeroMetric = {
  key: string;
  label: string;
  value: number;
  format?: AdminMetricFormat;
  previous?: number | null;
  series?: readonly number[];
  goodDirection?: "up" | "down";
  /** A standard route key or a full href; the card links there. */
  href?: AdminRouteKey | string;
  hint?: string;
};

/** One person holding admin on this site. Display data only; the kit never changes the roster. */
export type AdminRosterEntry = {
  id: string;
  label: string;
  /** Optional identity for matching accounts across sources. Omitted from the display summary. */
  email?: string | null;
  role?: string;
  /** Where the admin role comes from, e.g. "ADMIN_USER_IDS" or "Clerk role". */
  source?: string;
  since?: number | null;
};

export type AdminRosterStatus = "ok" | "empty" | "multiple";

export type AdminRosterSummary = {
  admins: readonly AdminRosterEntry[];
  count: number;
  /** Legacy grouping threshold. Multiple admins are allowed. */
  expectedCount: number;
  status: AdminRosterStatus;
  message: string;
};

export type AdminActivityKind = "signup" | "upload" | "ai" | "error" | "deploy" | "pro" | "admin" | "other";

/** One line in the recent-activity timeline. Titles are metadata ("New account"), never user content. */
export type AdminActivityItem = { id: string; at: number; kind: AdminActivityKind; title: string; detail?: string };

export type AdminOverviewData = {
  generatedAt: number;
  heroes: readonly AdminHeroMetric[];
  roster: AdminRosterSummary;
  activity: readonly AdminActivityItem[];
};

export type AdminUserPlan = "admin" | "pro" | "free";

/**
 * One account, as the admin Users view sees it: metadata and counts only. Never a record's text,
 * a file, a note or anything else the person wrote.
 */
export type AdminUserRow = {
  id: string;
  displayName: string;
  email: string | null;
  plan: AdminUserPlan;
  joinedAt: number | null;
  lastSeenAt: number | null;
  recordCount: number;
  /** Record counts by type, e.g. { person: 120, source: 40 }. */
  recordCounts?: Readonly<Record<string, number>>;
  storedBytes: number;
  quotaBytes: number | null;
  aiConnections: number;
};

export type AdminRecordTypeUsage = { type: string; label: string; total: number; added7d: number; added30d: number };
export type AdminDailySeries = { metric: string; label: string; format?: AdminMetricFormat; points: readonly AdminDailyPoint[] };
export type AdminTopAccount = { id: string; label: string; storedBytes: number; quotaBytes: number | null; recordCount: number };
export type AdminFailingUpload = {
  id: string;
  accountLabel: string;
  fileKind?: string;
  bytes: number;
  startedAt: number;
  state: "stuck" | "failed";
  reason?: string;
};

export type AdminUsageData = {
  generatedAt: number;
  storage: {
    convexBytes: number;
    b2Bytes: number;
    /** Site-wide quota for the total, when the site has one. */
    quotaBytes: number | null;
    dedupeSavedBytes: number;
  };
  recordsByType: readonly AdminRecordTypeUsage[];
  daily: readonly AdminDailySeries[];
  topAccounts: readonly AdminTopAccount[];
  failingUploads: readonly AdminFailingUpload[];
};

export const ADMIN_USAGE_PERIODS = ["7d", "30d", "year", "lifetime"] as const;
export type AdminUsagePeriod = typeof ADMIN_USAGE_PERIODS[number];
export const ADMIN_USAGE_PERIOD_LABELS: Record<AdminUsagePeriod, string> = {
  "7d": "7 days", "30d": "30 days", year: "Year", lifetime: "Lifetime",
};
export type AdminUsageOptions = {
  /** Controlled period. Omit to switch locally between supplied snapshots. */
  period?: AdminUsagePeriod;
  onPeriodChange?: (period: AdminUsagePeriod) => void;
  dataByPeriod?: Partial<Record<AdminUsagePeriod, AdminUsageData>>;
  onRefresh?: () => void | Promise<void>;
};

export type AdminAiToolUsage = { tool: string; calls: number; errors: number; p95Ms?: number | null };
export type AdminAiClientUsage = { client: string; calls: number; lastSeenAt: number | null };
export type AdminAiKey = {
  id: string;
  label: string;
  /** Stored key prefix (or the key itself). The view only ever shows `maskKeyPrefix(prefix)`. */
  prefix: string;
  kind: "api_key" | "oauth_grant";
  createdAt: number | null;
  lastUsedAt: number | null;
};
export type AdminAiImport = { id: string; label: string; state: "done" | "running" | "failed"; items: number; startedAt: number; finishedAt: number | null };

export type AdminAiData = {
  generatedAt: number;
  totals: {
    calls24h: number;
    calls7d: number;
    /** 0–1 over the last 7 days. */
    errorRate7d: number;
    refusalRate7d: number;
    p50Ms: number | null;
    p95Ms: number | null;
  };
  byTool: readonly AdminAiToolUsage[];
  byClient: readonly AdminAiClientUsage[];
  daily: readonly AdminDailyPoint[];
  keys: readonly AdminAiKey[];
  imports: readonly AdminAiImport[];
};

export type AdminFunctionErrors = { fn: string; count24h: number; count7d: number; lastAt: number | null };
export type AdminJobProblem = { id: string; name: string; state: "failed" | "stuck"; since: number; attempts?: number };
export type AdminCronRun = { name: string; schedule?: string; lastRunAt: number | null; lastStatus: "ok" | "failed" | "never" };
export type AdminRateLimitHits = { bucket: string; hits24h: number };
export type AdminDeployment = {
  environment: string;
  version: string | null;
  commit: string | null;
  commitUrl?: string | null;
  deployedAt: number | null;
  state: "ready" | "building" | "error" | "unknown";
  convexDeployment?: string | null;
};
export type AdminUptimeCheck = { path: string; status: number | null; ok: boolean; latencyMs: number | null; checkedAt: number | null };

export type AdminHealthData = {
  generatedAt: number;
  errorsByFunction: readonly AdminFunctionErrors[];
  jobs: readonly AdminJobProblem[];
  crons: readonly AdminCronRun[];
  rateLimitHits: readonly AdminRateLimitHits[];
  deployment: AdminDeployment;
  uptime: readonly AdminUptimeCheck[];
};

/** A site-specific number on the Site Story page. Each site supplies at least six. */
export type AdminSiteExtraStat = {
  key: string;
  label: string;
  value: number | string;
  format?: AdminMetricFormat;
  hint?: string;
  series?: readonly number[];
};

export type AdminShippedItem = { date: string; title: string; detail?: string; source: "changelog" | "commit"; ref?: string };
export type AdminMcpTool = { name: string; calls?: number };
export type AdminProGate = { key: string; label: string; free?: string; pro?: string };
export type AdminImportExport = { direction: "import" | "export"; format: string; detail?: string };

/** The build-time story of a site, written by scripts/generate-site-story.mjs. */
export type AdminSiteStory = {
  storyVersion: 1;
  /** ISO time of the newest commit the story was built from (not the wall clock, so builds repeat exactly). */
  generatedAt: string | null;
  site: { name: string | null; repo: string | null };
  git: {
    firstCommitAt: string | null;
    lastCommitAt: string | null;
    totalCommits: number;
    /** Commits in the 30 and 90 days up to the newest commit. */
    commits30d: number;
    commits90d: number;
  };
  shipped: readonly AdminShippedItem[];
  pages: readonly string[];
  mcpTools: readonly AdminMcpTool[];
  proGates: readonly AdminProGate[];
  importExport: readonly AdminImportExport[];
  /** "Zero Coming": no copy anywhere in the site's pages and components that promises an unbuilt feature. */
  zeroComing: { clean: boolean; hits: number; files: readonly string[] };
  extras: readonly AdminSiteExtraStat[];
};

/** Sites list at least this many site-specific stats on the Site Story page. */
export const ADMIN_SITE_MIN_EXTRAS = 6;

// ---- Admin roster -------------------------------------------------------------------

/** Combine display rows by id or email, never by a shared name. No access decisions use this. */
export function evaluateAdminRoster(admins: unknown, expectedCount = 1): AdminRosterSummary {
  const expected = isFiniteNumber(expectedCount) && expectedCount >= 1 ? Math.floor(expectedCount) : 1;
  const field = (entry: unknown, key: string) => {
    const value = own<unknown>(entry, key);
    return typeof value === "string" ? value.trim() : "";
  };
  // A later row can connect an earlier key-only row to an email-only identity.
  const groups = new Map<string, Set<string>>();
  const rows: AdminRosterEntry[] = [];
  for (const entry of Array.isArray(admins) ? admins : []) {
    const id = field(entry, "id");
    if (!id) continue;
    const label = field(entry, "label") || id;
    const email = field(entry, "email") || (/^[^@\s]+@[^@\s]+$/.test(label) ? label : "");
    const key = id.toLowerCase();
    const alias = email.toLowerCase();
    const byEmail = groups.get(alias);
    const group = groups.get(key) ?? byEmail ?? new Set<string>();
    if (byEmail && byEmail !== group) {
      for (const other of byEmail) {
        group.add(other);
        groups.set(other, group);
      }
    }
    group.add(key);
    groups.set(key, group);
    if (alias) {
      group.add(alias);
      groups.set(alias, group);
    }
    const since = own<unknown>(entry, "since");
    rows.push({ id, label, source: field(entry, "source"), role: field(entry, "role"), since: isFiniteNumber(since) ? since : null });
  }

  const people = new Map<Set<string>, AdminRosterEntry>();
  for (const row of rows) {
    const group = groups.get(row.id.toLowerCase())!;
    const person = people.get(group) ?? { id: row.id, label: row.label };
    for (const key of ["source", "role"] as const) {
      const value = row[key];
      if (value && !person[key]?.split(" · ").includes(value)) {
        person[key] = person[key] ? `${person[key]} · ${value}` : value;
      }
    }
    if (row.since != null && (person.since == null || row.since < person.since)) person.since = row.since;
    people.set(group, person);
  }
  const count = people.size;
  const status: AdminRosterStatus = count === 0 ? "empty" : count > expected ? "multiple" : "ok";
  const message = count ? `${count} admin${count === 1 ? "" : "s"}` : "No admin set up";
  return { admins: Object.freeze([...people.values()]), count, expectedCount: expected, status, message };
}

// ---- Health lights ------------------------------------------------------------------

export type AdminHealthSignals = {
  users?: { accounts: number; admins: number; expectedAdmins?: number } | null;
  storage?: { usedBytes: number; quotaBytes: number | null } | null;
  ai?: { calls24h: number; errors24h: number } | null;
  errors?: { last24h: number; failedJobs?: number; stuckJobs?: number } | null;
  deploy?: { state: AdminDeployment["state"]; version?: string | null; uptimeFailures?: number } | null;
};

export type AdminHealthThresholds = {
  /** Share of the storage quota used: amber at 0.8, red at 0.95. */
  storageAmber: number;
  storageRed: number;
  /** Share of AI calls that errored in 24 h: amber at 5 %, red at 20 %. */
  aiErrorAmber: number;
  aiErrorRed: number;
  /** Function errors in 24 h: amber at 5, red at 50. */
  errorsAmber: number;
  errorsRed: number;
};

export const ADMIN_HEALTH_THRESHOLDS: Readonly<AdminHealthThresholds> = Object.freeze({
  storageAmber: 0.8,
  storageRed: 0.95,
  aiErrorAmber: 0.05,
  aiErrorRed: 0.2,
  errorsAmber: 5,
  errorsRed: 50,
});

export const ADMIN_HEALTH_LIGHT_LABELS: Readonly<Record<AdminHealthLightKey, string>> = Object.freeze({
  users: "Users",
  storage: "Storage",
  ai: "AI",
  errors: "Errors",
  deploy: "Deploy",
});

const LEVEL_RANK: Readonly<Record<AdminLightLevel, number>> = Object.freeze({ green: 0, amber: 1, red: 2 });

/** The worse of the given levels; green when there are none. */
export function worstLevel(levels: readonly AdminLightLevel[]): AdminLightLevel {
  let worst: AdminLightLevel = "green";
  for (const level of levels) if (hasOwn(LEVEL_RANK, level) && LEVEL_RANK[level] > LEVEL_RANK[worst]) worst = level;
  return worst;
}

const NOT_REPORTED = "No reading reported yet";

/**
 * The five LEDs in the fixed order Users · Storage · AI · Errors · Deploy. A signal that is
 * missing or unreadable is amber ("No reading reported yet"), never a reassuring green.
 */
export function evaluateHealthLights(signals: unknown, thresholds: Partial<AdminHealthThresholds> = {}): AdminHealthLight[] {
  const t = { ...ADMIN_HEALTH_THRESHOLDS };
  for (const key of Object.keys(ADMIN_HEALTH_THRESHOLDS) as (keyof AdminHealthThresholds)[]) {
    const value = own<unknown>(thresholds, key);
    if (isFiniteNumber(value) && value >= 0) t[key] = value;
  }
  const light = (key: AdminHealthLightKey, level: AdminLightLevel, detail: string): AdminHealthLight =>
    ({ key, label: ADMIN_HEALTH_LIGHT_LABELS[key], level, detail });
  const signal = (key: AdminHealthLightKey) => own<unknown>(signals, key);

  const users = (() => {
    const s = signal("users");
    const accounts = own<unknown>(s, "accounts");
    const admins = own<unknown>(s, "admins");
    if (!isFiniteNumber(accounts) || !isFiniteNumber(admins)) return light("users", "amber", NOT_REPORTED);
    const people = `${formatCompactNumber(accounts)} account${accounts === 1 ? "" : "s"}`;
    if (admins < 1) return light("users", "amber", `${people} · no admin set up`);
    return light("users", "green", `${people} · ${admins === 1 ? "1 admin" : `${formatCompactNumber(admins)} admins`}`);
  })();

  const storage = (() => {
    const s = signal("storage");
    const used = own<unknown>(s, "usedBytes");
    if (!isFiniteNumber(used) || used < 0) return light("storage", "amber", NOT_REPORTED);
    const quota = own<unknown>(s, "quotaBytes");
    if (!isFiniteNumber(quota) || quota <= 0) return light("storage", "green", `${formatBytesCompact(used)} stored`);
    const share = used / quota;
    const level: AdminLightLevel = share >= t.storageRed ? "red" : share >= t.storageAmber ? "amber" : "green";
    return light("storage", level, `${formatBytesCompact(used)} of ${formatBytesCompact(quota)} (${formatPercent(share)})`);
  })();

  const ai = (() => {
    const s = signal("ai");
    const calls = own<unknown>(s, "calls24h");
    const errors = own<unknown>(s, "errors24h");
    if (!isFiniteNumber(calls) || !isFiniteNumber(errors) || calls < 0 || errors < 0) return light("ai", "amber", NOT_REPORTED);
    if (calls === 0) return light("ai", "green", "No tool calls in 24 h");
    const rate = Math.min(1, errors / calls);
    const level: AdminLightLevel = rate >= t.aiErrorRed ? "red" : rate >= t.aiErrorAmber ? "amber" : "green";
    return light("ai", level, `${formatCompactNumber(calls)} calls · ${formatPercent(rate)} errors`);
  })();

  const errors = (() => {
    const s = signal("errors");
    const count = own<unknown>(s, "last24h");
    if (!isFiniteNumber(count) || count < 0) return light("errors", "amber", NOT_REPORTED);
    const failed = finiteOr(own(s, "failedJobs"));
    const stuck = finiteOr(own(s, "stuckJobs"));
    const base: AdminLightLevel = count >= t.errorsRed ? "red" : count >= t.errorsAmber ? "amber" : "green";
    const level = worstLevel([base, failed > 0 || stuck > 0 ? "amber" : "green"]);
    const jobs = failed + stuck > 0 ? ` · ${formatCompactNumber(failed + stuck)} job${failed + stuck === 1 ? "" : "s"} need a look` : "";
    return light("errors", level, `${formatCompactNumber(count)} in 24 h${jobs}`);
  })();

  const deploy = (() => {
    const s = signal("deploy");
    const state = own<unknown>(s, "state");
    if (state !== "ready" && state !== "building" && state !== "error" && state !== "unknown") return light("deploy", "amber", NOT_REPORTED);
    const versionRaw = own<unknown>(s, "version");
    const version = typeof versionRaw === "string" && versionRaw ? ` ${versionRaw}` : "";
    const down = finiteOr(own(s, "uptimeFailures"));
    if (down > 0) return light("deploy", "red", `${formatCompactNumber(down)} uptime check${down === 1 ? "" : "s"} failing`);
    if (state === "error") return light("deploy", "red", `Last deploy failed${version}`);
    if (state === "building") return light("deploy", "amber", `Deploying${version}`);
    if (state === "unknown") return light("deploy", "amber", "Deploy state unknown");
    return light("deploy", "green", `Live${version}`);
  })();

  return [users, storage, ai, errors, deploy];
}

// ---- Deltas and sparklines ----------------------------------------------------------

export type AdminDelta = { diff: number; pct: number | null; direction: "up" | "down" | "flat"; label: string };

/**
 * The change from `previous` to `current`, with a chip label: "▲ 12%", "▼ 3.5%", "No change",
 * "▲ New" (from zero). A missing or non-finite side gives "No earlier figure", flat.
 */
export function computeDelta(current: unknown, previous: unknown): AdminDelta {
  if (!isFiniteNumber(current) || !isFiniteNumber(previous)) return { diff: 0, pct: null, direction: "flat", label: "No earlier figure" };
  const diff = current - previous;
  if (!Number.isFinite(diff) || diff === 0) return { diff: 0, pct: 0, direction: "flat", label: "No change" };
  const direction = diff > 0 ? "up" : "down";
  const arrow = direction === "up" ? "▲" : "▼";
  if (previous === 0) return { diff, pct: null, direction, label: `${arrow} New` };
  const pct = (diff / Math.abs(previous)) * 100;
  if (!Number.isFinite(pct)) return { diff, pct: null, direction, label: `${arrow} ${formatCompactNumber(Math.abs(diff))}` };
  const size = Math.abs(pct);
  const text = size >= 1000 ? "999%+" : size < 10 ? `${trimZero(size.toFixed(1))}%` : `${Math.round(size)}%`;
  return { diff, pct, direction, label: `${arrow} ${text}` };
}

export type AdminSparkline = {
  /** SVG polyline `points`, empty when there is nothing to draw. */
  points: string;
  coords: readonly { x: number; y: number }[];
  min: number;
  max: number;
  last: number | null;
  width: number;
  height: number;
};

/**
 * Points for a zero-dependency SVG sparkline in a `width`×`height` box with `pad` inset. Non-finite
 * values draw as 0; a single value draws a flat line; a flat series draws through the middle.
 * At most 400 values are drawn (the newest).
 */
export function normalizeSparkline(values: unknown, width = 120, height = 32, pad = 2): AdminSparkline {
  const w = isFiniteNumber(width) && width > 0 ? width : 120;
  const h = isFiniteNumber(height) && height > 0 ? height : 32;
  const p = isFiniteNumber(pad) && pad >= 0 && pad * 2 < Math.min(w, h) ? pad : 0;
  const raw = Array.isArray(values) ? values.slice(-400) : [];
  const nums = raw.map((v) => finiteOr(v));
  if (!nums.length) return { points: "", coords: [], min: 0, max: 0, last: null, width: w, height: h };
  const series = nums.length === 1 ? [nums[0], nums[0]] : nums;
  let min = Infinity;
  let max = -Infinity;
  for (const n of series) {
    if (n < min) min = n;
    if (n > max) max = n;
  }
  const span = max - min;
  const step = (w - p * 2) / (series.length - 1);
  const coords = series.map((n, i) => {
    const x = round2(p + i * step);
    const y = span === 0 || !Number.isFinite(span) ? round2(h / 2) : round2(h - p - ((n - min) / span) * (h - p * 2));
    return { x, y };
  });
  return { points: coords.map(({ x, y }) => `${x},${y}`).join(" "), coords, min, max, last: nums[nums.length - 1], width: w, height: h };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const trimZero = (text: string) => text.replace(/\.0$/, "");

// ---- Masked keys --------------------------------------------------------------------

const MASK = "••••";

/**
 * Display form of an API key or stored key prefix that never reveals a secret:
 * "awfh_live_8c1d77e2b04a9f2a" → "awfh_live_••••9f2a". The readable prefix is at most two leading
 * letter-only word segments (2 to 8 letters each, ending in "_" or "-", 16 characters at most), so
 * "sk_live_", "sk-proj-" and "ghp_" stay readable while digits, hex runs and UUIDs never do. A
 * UUID gets no prefix at all. The last four characters show only when at least twelve secret
 * characters follow the prefix, so a short value is never mostly revealed. Anything unreadable is
 * "••••".
 */
export function maskKeyPrefix(prefixOrKey: unknown): string {
  if (typeof prefixOrKey !== "string") return MASK;
  const text = prefixOrKey.trim().replace(/[^A-Za-z0-9_-]/g, "");
  if (!text) return MASK;
  const uuid = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(text);
  const match = uuid ? null : /^(?:[A-Za-z]{2,8}[_-]){1,2}/.exec(text);
  let prefix = match ? match[0] : "";
  if (prefix.length > 16) prefix = "";
  const secret = text.slice(prefix.length).replace(/[_-]/g, "");
  const tail = secret.length >= 12 ? secret.slice(-4) : "";
  return `${prefix}${MASK}${tail}`;
}

// ---- Number and time formats --------------------------------------------------------

const COMPACT_UNITS: readonly [number, string][] = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];

/** 999 → "999", 1234 → "1.2K", 12_345 → "12K", 1_500_000 → "1.5M". Non-finite → "—". */
export function formatCompactNumber(n: unknown): string {
  if (!isFiniteNumber(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  for (const [size, unit] of COMPACT_UNITS) {
    if (abs >= size * 0.9995) {
      const scaled = abs / size;
      return `${sign}${scaled >= 10 ? Math.round(scaled) : trimZero(scaled.toFixed(1))}${unit}`;
    }
  }
  if (Number.isInteger(abs)) return `${sign}${abs}`;
  return `${sign}${trimZero(abs.toFixed(1))}`;
}

const BYTE_UNITS: readonly [number, string][] = [[1e15, "PB"], [1e12, "TB"], [1e9, "GB"], [1e6, "MB"], [1e3, "KB"]];

/** Decimal bytes, as the family counts them (1 GB = 10⁹ bytes): "0 B", "1.2 KB", "50 GB". Non-finite → "—". */
export function formatBytesCompact(bytes: unknown): string {
  if (!isFiniteNumber(bytes)) return "—";
  const abs = Math.max(0, bytes);
  for (const [size, unit] of BYTE_UNITS) {
    if (abs >= size * 0.9995) {
      const scaled = abs / size;
      return `${scaled >= 10 ? Math.round(scaled) : trimZero(scaled.toFixed(1))} ${unit}`;
    }
  }
  return `${Math.round(abs)} B`;
}

/** 0.0512 → "5.1%", 0.5 → "50%". Non-finite → "—". */
export function formatPercent(share: unknown): string {
  if (!isFiniteNumber(share)) return "—";
  const pct = share * 100;
  const abs = Math.abs(pct);
  return `${abs > 0 && abs < 10 ? trimZero(pct.toFixed(1)) : Math.round(pct)}%`;
}

/** 840 → "840 ms", 1530 → "1.5 s". Non-finite → "—". */
export function formatDurationMs(ms: unknown): string {
  if (!isFiniteNumber(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${trimZero((ms / 1000).toFixed(1))} s`;
  return `${trimZero((ms / 60_000).toFixed(1))} min`;
}

/** A value in its metric format. */
export function formatMetric(value: unknown, format: AdminMetricFormat = "number"): string {
  if (format === "bytes") return formatBytesCompact(value);
  if (format === "percent") return formatPercent(value);
  if (format === "ms") return formatDurationMs(value);
  return formatCompactNumber(value);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mar 4, 2026" in UTC, so server and browser render the same text. Non-finite → "—". */
export function formatShortDate(ms: unknown): string {
  if (!isFiniteNumber(ms)) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/**
 * "just now", "5 min ago", "3 h ago", "2 d ago", then a date from 30 days; "in 5 min" for the
 * future. null or undefined → "Never"; any other non-finite input → "—". `now` is passed in so
 * server and browser render the same text.
 */
export function formatRelativeTime(ms: unknown, now: unknown): string {
  if (ms === null || ms === undefined) return "Never";
  if (!isFiniteNumber(ms) || !isFiniteNumber(now)) return "—";
  const diff = now - ms;
  const abs = Math.abs(diff);
  if (abs < 45_000) return "just now";
  if (abs >= 30 * 86_400_000) return formatShortDate(ms);
  const text = abs < 3_600_000 ? `${Math.round(abs / 60_000)} min` : abs < 86_400_000 ? `${Math.round(abs / 3_600_000)} h` : `${Math.round(abs / 86_400_000)} d`;
  return diff >= 0 ? `${text} ago` : `in ${text}`;
}

/** Activity cannot be in the future. Keep formatRelativeTime bidirectional for deadlines. */
export function formatPastTime(ms: unknown, now: unknown): string {
  return isFiniteNumber(ms) && isFiniteNumber(now) && ms > now ? "Just now" : formatRelativeTime(ms, now);
}

/** 0–1 share of a quota, clamped; null when there is no usable quota. */
export function quotaShare(used: unknown, quota: unknown): number | null {
  if (!isFiniteNumber(used) || !isFiniteNumber(quota) || quota <= 0) return null;
  return Math.min(1, Math.max(0, used / quota));
}

// ---- Explorer: search, filter, sort, view -------------------------------------------

export type AdminViewMode = "table" | "list" | "grid";
export const ADMIN_VIEW_MODES: readonly AdminViewMode[] = Object.freeze(["table", "list", "grid"]);
export const ADMIN_VIEW_MODE_LABELS: Readonly<Record<AdminViewMode, string>> = Object.freeze({ table: "Table", list: "List", grid: "Grid" });
export type AdminSortDirection = "asc" | "desc";

/** Longest search the explorer keeps. */
export const ADMIN_SEARCH_MAX_LENGTH = 200;
export const ADMIN_EXPLORER_PAGE_SIZE = 50;

export type AdminExplorerState = {
  search: string;
  /** Active filters by field key; a field with no entry is unfiltered. */
  filters: Readonly<Record<string, string>>;
  sort: { key: string; direction: AdminSortDirection };
  view: AdminViewMode;
  /** The record open in the detail drawer. */
  selectedId: string | null;
  /** How many matching rows show; "Show more" adds a page. */
  limit: number;
};

export type AdminExplorerAction =
  | { type: "search"; value: string }
  | { type: "filter"; key: string; value: string | null }
  | { type: "clearFilters" }
  | { type: "sort"; key: string; direction?: AdminSortDirection }
  | { type: "view"; view: AdminViewMode }
  | { type: "select"; id: string | null }
  | { type: "more"; pageSize?: number }
  | { type: "reset"; state?: Partial<AdminExplorerState> };

export function initialAdminExplorerState(partial: Partial<AdminExplorerState> = {}): AdminExplorerState {
  const base: AdminExplorerState = {
    search: "",
    filters: Object.freeze({}),
    sort: { key: "", direction: "asc" },
    view: "table",
    selectedId: null,
    limit: ADMIN_EXPLORER_PAGE_SIZE,
  };
  return sanitizeExplorerState({ ...base, ...pickOwn(partial, ["search", "filters", "sort", "view", "selectedId", "limit"]) });
}

function pickOwn<T extends object>(value: T, keys: (keyof T)[]): Partial<T> {
  const out: Partial<T> = {};
  for (const key of keys) if (value && typeof value === "object" && hasOwn(value, key)) out[key] = value[key];
  return out;
}

function sanitizeExplorerState(state: AdminExplorerState): AdminExplorerState {
  const filters: Record<string, string> = {};
  if (state.filters && typeof state.filters === "object") {
    for (const key of Object.keys(state.filters)) {
      const value = (state.filters as Record<string, unknown>)[key];
      if (!UNSAFE_KEYS.has(key) && typeof value === "string" && value && value !== "all") filters[key] = value.slice(0, ADMIN_SEARCH_MAX_LENGTH);
    }
  }
  const sortKey = state.sort && typeof state.sort.key === "string" && !UNSAFE_KEYS.has(state.sort.key) ? state.sort.key : "";
  return {
    search: typeof state.search === "string" ? state.search.slice(0, ADMIN_SEARCH_MAX_LENGTH) : "",
    filters: Object.freeze(filters),
    sort: { key: sortKey, direction: state.sort?.direction === "desc" ? "desc" : "asc" },
    view: ADMIN_VIEW_MODES.includes(state.view) ? state.view : "table",
    selectedId: typeof state.selectedId === "string" && state.selectedId ? state.selectedId : null,
    limit: isFiniteNumber(state.limit) && state.limit >= 1 ? Math.floor(state.limit) : ADMIN_EXPLORER_PAGE_SIZE,
  };
}

/** The explorer's state machine. Pure; unknown actions and unsafe keys leave the state as it was. */
export function adminExplorerReducer(state: AdminExplorerState, action: AdminExplorerAction): AdminExplorerState {
  switch (action?.type) {
    case "search": {
      const search = typeof action.value === "string" ? action.value.slice(0, ADMIN_SEARCH_MAX_LENGTH) : "";
      return search === state.search ? state : { ...state, search, limit: ADMIN_EXPLORER_PAGE_SIZE };
    }
    case "filter": {
      if (typeof action.key !== "string" || !action.key || UNSAFE_KEYS.has(action.key)) return state;
      const next: Record<string, string> = {};
      for (const key of Object.keys(state.filters)) if (key !== action.key) next[key] = state.filters[key];
      const value = typeof action.value === "string" ? action.value.slice(0, ADMIN_SEARCH_MAX_LENGTH) : "";
      if (value && value !== "all") next[action.key] = value;
      return { ...state, filters: Object.freeze(next), limit: ADMIN_EXPLORER_PAGE_SIZE };
    }
    case "clearFilters":
      return { ...state, filters: Object.freeze({}), search: "", limit: ADMIN_EXPLORER_PAGE_SIZE };
    case "sort": {
      if (typeof action.key !== "string" || UNSAFE_KEYS.has(action.key)) return state;
      const direction: AdminSortDirection =
        action.direction === "asc" || action.direction === "desc"
          ? action.direction
          : state.sort.key === action.key
            ? state.sort.direction === "asc" ? "desc" : "asc"
            : "asc";
      return { ...state, sort: { key: action.key, direction } };
    }
    case "view":
      return ADMIN_VIEW_MODES.includes(action.view) && action.view !== state.view ? { ...state, view: action.view } : state;
    case "select": {
      const id = typeof action.id === "string" && action.id ? action.id : null;
      return id === state.selectedId ? state : { ...state, selectedId: id };
    }
    case "more": {
      const page = isFiniteNumber(action.pageSize) && action.pageSize >= 1 ? Math.floor(action.pageSize) : ADMIN_EXPLORER_PAGE_SIZE;
      return { ...state, limit: state.limit + page };
    }
    case "reset":
      return initialAdminExplorerState(action.state ?? {});
    default:
      return state;
  }
}

export type AdminFieldValue = string | number | boolean | null | undefined;

/** One column of an explorer: how to read it from a row and what the admin may do with it. */
export type AdminExplorerField<Row> = {
  key: string;
  label: string;
  value: (row: Row) => AdminFieldValue;
  searchable?: boolean;
  sortable?: boolean;
  /** Filter chips on the explorer's second row. `options` fixes their order and labels. */
  filter?: { options: readonly { value: string; label: string }[] };
};

export type AdminExplorerConfig<Row> = {
  fields: readonly AdminExplorerField<Row>[];
  id: (row: Row) => string;
};

export type AdminExplorerResult<Row> = {
  /** Matching rows, sorted, cut to `state.limit`. */
  rows: Row[];
  /** Rows matching search and filters. */
  matched: number;
  /** All rows given. */
  total: number;
  hasMore: boolean;
};

const fieldText = (value: AdminFieldValue): string =>
  value === null || value === undefined ? "" : typeof value === "number" ? (Number.isFinite(value) ? String(value) : "") : String(value);

/**
 * Search (every word must appear in some searchable field, any case), filter (exact match on the
 * field's value as text) and sort (numbers by value, text by letters, missing values last, ties by
 * id so the order never jumps). Filters and a sort on unknown fields are ignored.
 */
export function filterAndSortRows<Row>(rows: readonly Row[] | null | undefined, state: AdminExplorerState, config: AdminExplorerConfig<Row>): AdminExplorerResult<Row> {
  const list = Array.isArray(rows) ? rows : [];
  const fields = new Map<string, AdminExplorerField<Row>>();
  for (const field of config.fields) if (!UNSAFE_KEYS.has(field.key)) fields.set(field.key, field);
  const searchable = config.fields.filter((field) => field.searchable);
  const words = (typeof state.search === "string" ? state.search : "").toLowerCase().split(/\s+/).filter(Boolean);
  const active: [AdminExplorerField<Row>, string][] = [];
  for (const key of Object.keys(state.filters ?? {})) {
    const field = fields.get(key);
    if (field?.filter && hasOwn(state.filters, key)) active.push([field, state.filters[key]]);
  }

  const matched = list.filter((row) => {
    for (const [field, value] of active) if (fieldText(field.value(row)) !== value) return false;
    if (!words.length) return true;
    const haystack = searchable.map((field) => fieldText(field.value(row)).toLowerCase()).join("\u0000");
    return words.every((word) => haystack.includes(word));
  });

  const sortField = fields.get(state.sort?.key ?? "");
  const desc = state.sort?.direction === "desc";
  const ordered = !sortField || sortField.sortable === false
    ? matched
    : [...matched].sort((a, b) => {
        const va = sortField.value(a);
        const vb = sortField.value(b);
        // Missing values stay last in both directions.
        const ma = isMissing(va);
        const mb = isMissing(vb);
        if (ma !== mb) return ma ? 1 : -1;
        const order = ma ? 0 : compareValues(va, vb);
        if (order !== 0) return desc ? -order : order;
        const ia = config.id(a);
        const ib = config.id(b);
        return ia < ib ? -1 : ia > ib ? 1 : 0;
      });
  const limit = isFiniteNumber(state.limit) && state.limit >= 1 ? Math.floor(state.limit) : ADMIN_EXPLORER_PAGE_SIZE;
  return { rows: ordered.slice(0, limit), matched: matched.length, total: list.length, hasMore: ordered.length > limit };
}

const isMissing = (value: AdminFieldValue) => value === null || value === undefined || value === "" || (typeof value === "number" && !Number.isFinite(value));

function compareValues(a: AdminFieldValue, b: AdminFieldValue): number {
  const ma = isMissing(a);
  const mb = isMissing(b);
  if (ma || mb) return ma === mb ? 0 : ma ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? -1 : 1;
  const sa = String(a).toLowerCase();
  const sb = String(b).toLowerCase();
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** How many of the given rows each filter option of `field` would match, for the chip counts. */
export function countFilterOptions<Row>(rows: readonly Row[] | null | undefined, field: AdminExplorerField<Row>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const option of field.filter?.options ?? []) if (!UNSAFE_KEYS.has(option.value)) counts[option.value] = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const text = fieldText(field.value(row));
    if (hasOwn(counts, text)) counts[text] += 1;
  }
  return counts;
}

// ---- The Users explorer -------------------------------------------------------------

export const ADMIN_USER_PLAN_LABELS: Readonly<Record<AdminUserPlan, string>> = Object.freeze({ admin: "Admin", pro: "Pro", free: "Free" });

export type AdminUserActivity = "active" | "quiet" | "never";
export const ADMIN_ACTIVE_WINDOW_MS = 7 * 86_400_000;

/** "active" if seen in the last 7 days, "never" if never seen, else "quiet". */
export function adminUserActivity(row: Pick<AdminUserRow, "lastSeenAt">, now: number): AdminUserActivity {
  if (!isFiniteNumber(row.lastSeenAt)) return "never";
  return isFiniteNumber(now) && now - row.lastSeenAt <= ADMIN_ACTIVE_WINDOW_MS ? "active" : "quiet";
}

/** The canonical Users explorer columns. `now` decides who counts as active this week. */
export function adminUserFields(now: number): AdminExplorerField<AdminUserRow>[] {
  return [
    { key: "name", label: "Name", value: (r) => r.displayName, searchable: true, sortable: true },
    { key: "email", label: "Email", value: (r) => r.email, searchable: true, sortable: true },
    { key: "id", label: "Account id", value: (r) => r.id, searchable: true, sortable: false },
    {
      key: "plan", label: "Plan", value: (r) => r.plan, sortable: true,
      filter: { options: [{ value: "admin", label: "Admin" }, { value: "pro", label: "Pro" }, { value: "free", label: "Free" }] },
    },
    {
      key: "activity", label: "Activity", value: (r) => adminUserActivity(r, now), sortable: false,
      filter: { options: [{ value: "active", label: "Active this week" }, { value: "quiet", label: "Quiet" }, { value: "never", label: "Never seen" }] },
    },
    {
      key: "ai", label: "AI", value: (r) => (finiteOr(r.aiConnections) > 0 ? "connected" : "none"), sortable: false,
      filter: { options: [{ value: "connected", label: "AI connected" }, { value: "none", label: "No AI" }] },
    },
    { key: "joinedAt", label: "Joined", value: (r) => r.joinedAt, sortable: true },
    { key: "lastSeenAt", label: "Last seen", value: (r) => r.lastSeenAt, sortable: true },
    { key: "recordCount", label: "Records", value: (r) => r.recordCount, sortable: true },
    { key: "storedBytes", label: "Storage", value: (r) => r.storedBytes, sortable: true },
    { key: "aiConnections", label: "AI connections", value: (r) => r.aiConnections, sortable: true },
  ];
}

export const ADMIN_USER_SORTS: readonly { key: string; label: string; direction: AdminSortDirection }[] = Object.freeze([
  { key: "lastSeenAt", label: "Last seen", direction: "desc" },
  { key: "joinedAt", label: "Newest", direction: "desc" },
  { key: "storedBytes", label: "Most storage", direction: "desc" },
  { key: "recordCount", label: "Most records", direction: "desc" },
  { key: "name", label: "Name", direction: "asc" },
]);

/** Record counts by type, largest first, own keys only, finite counts only. */
export function recordCountEntries(counts: unknown): { type: string; count: number }[] {
  if (!counts || typeof counts !== "object") return [];
  const out: { type: string; count: number }[] = [];
  for (const type of Object.keys(counts)) {
    if (UNSAFE_KEYS.has(type)) continue;
    const count = (counts as Record<string, unknown>)[type];
    if (isFiniteNumber(count) && count >= 0) out.push({ type, count });
  }
  return out.sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : 1));
}

// ---- Uptime -------------------------------------------------------------------------

/** The public paths every site's Health page checks. */
export const ADMIN_UPTIME_PATHS: readonly string[] = Object.freeze(["/", "/mcp", "/ai.txt"]);

type FetchLike = (url: string, init: { method: string; redirect: "manual"; signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ status: number }>;

/**
 * Check each path on `origin` with a GET. A path is up when it answers below 500: /mcp answers
 * 401 or 405 to a plain GET, which still proves it is serving. A network failure or a timeout is
 * down. `fetchImpl` and `now` are passed in, so a Convex action or a test can run it.
 */
export async function runUptimeChecks(
  fetchImpl: FetchLike,
  origin: string,
  now: () => number,
  paths: readonly string[] = ADMIN_UPTIME_PATHS,
  timeoutMs = 8000,
): Promise<AdminUptimeCheck[]> {
  const base = origin.replace(/\/+$/, "");
  return Promise.all(paths.map(async (path) => {
    const started = now();
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(`${base}${path}`, { method: "GET", redirect: "manual", signal: controller?.signal, headers: { "user-agent": "assist-admin-uptime" } });
      const status = isFiniteNumber(response?.status) ? response.status : null;
      const checkedAt = now();
      return { path, status, ok: status !== null && status > 0 && status < 500, latencyMs: Math.max(0, checkedAt - started), checkedAt };
    } catch {
      return { path, status: null, ok: false, latencyMs: null, checkedAt: now() };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }));
}

// ---- Empty-state copy ---------------------------------------------------------------

/** What each empty section says: what real data will appear here once it is recorded. */
export const ADMIN_EMPTY_COPY = Object.freeze({
  heroes: "Headline numbers appear here once the site records its first daily rollup.",
  activity: "Sign-ups, uploads, AI work and deploys appear here as they happen.",
  users: "Accounts appear here once someone signs in to this site.",
  usersFiltered: "No accounts match this search and these filters.",
  recordsByType: "Record counts by type appear once the first records are saved.",
  daily: "Daily totals appear after the first full day of activity is rolled up.",
  topAccounts: "The accounts using the most storage appear once files are uploaded.",
  failingUploads: "No uploads are failing or stuck. Any that are appear here with their account and size.",
  byTool: "Tool calls appear here once an AI connection uses this site's MCP tools.",
  byClient: "Each AI client (Claude, ChatGPT and others) appears here after its first call.",
  keys: "Active API keys and AI grants appear here, masked, once someone connects an AI.",
  imports: "Imports and batches started through MCP appear here with their progress.",
  errorsByFunction: "No function errors recorded. Any that happen appear here by function.",
  jobs: "No failed or stuck jobs. Any that are appear here with how long they have waited.",
  crons: "Scheduled jobs appear here with their last run once the site registers them.",
  rateLimitHits: "No rate limits were hit in the last 24 hours.",
  uptime: "Uptime checks of /, /mcp and /ai.txt appear after the first check runs.",
  shipped: "Releases appear here once the site's changelog or merged pull requests are read at build time.",
  pages: "Pages appear here once the build reads the site's routes.",
  mcpTools: "MCP tools appear here once the build finds the site's tool list.",
  proGates: "Pro gates and limits appear here once the site lists them in its story config.",
  importExport: "Import and export formats appear here once the site lists them in its story config.",
  extras: "Site-specific numbers appear here once the site supplies them.",
});
