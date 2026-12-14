import { modelLabel } from "../lib/mcp/reportedModel";
import { v } from "convex/values";
import {
  STORAGE_ACCOUNT_METRIC, STORAGE_BREAKDOWN_METRIC, STORAGE_PERSON_METRIC,
  idSuffix, readStorageBreakdown, storageRank, type FleetStorage,
} from "../lib/admin/storageBreakdown";
/**
 * Admin Command Center: the guarded, read-only admin queries behind /admin.
 *
 * Every exported function calls `await requireAdmin(ctx)` before anything else
 * (convex/lib/adminGuard.ts; proven by adminCommandCenter.test.ts with the
 * kit's findUnguardedExports). `viewerStatus` runs the same guard and answers
 * only `{ isAdmin }`, never a reason, a count or an id.
 *
 * Reads are cheap: pre-summed `adminDaily` rows (convex/adminRollups.ts), a
 * few small bounded time-ranged reads of operational rows, and the admin
 * allowlist. Never the large research tables, never anything a person wrote
 * (no names, titles, notes, file names, emails or key secrets). Nothing here
 * writes: it never changes who is admin, grants Pro, or touches billing.
 */
import { query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireAdmin } from "./lib/adminGuard";
import { ADMIN_DAY_MS, ADMIN_DAILY_RETENTION_DAYS, mergeDailyRollupRows, utcDayKey, utcDayRange } from "./lib/adminCommandCenter/convexGuard";
import {
  evaluateAdminRoster,
  type AdminActivityItem,
  type AdminAiData,
  type AdminAiImport,
  type AdminAiKey,
  type AdminCronRun,
  type AdminDailyPoint,
  type AdminDailySeries,
  type AdminFailingUpload,
  type AdminFunctionErrors,
  type AdminHealthData,
  type AdminHealthSignals,
  type AdminHeroMetric,
  type AdminJobProblem,
  type AdminOverviewData,
  type AdminRecordTypeUsage,
  type AdminRosterEntry,
  type AdminSiteExtraStat,
  type AdminUsageData,
  type AdminUserRow,
} from "./lib/adminCommandCenter/contract";
import { COUNT_TABLES } from "./vaultCounts";
import { maskAccountId } from "../lib/admin/mask";

export { maskAccountId };

const HOUR_MS = 3_600_000;
const ROLLUP_SOURCE = "TRUST_BOUNDARY_SUPER_ADMIN_IDS";
const MODEL_ACTIVITY_LIMIT = 500;

/** Friendly names for the counted record types. */
export const RECORD_TYPE_LABELS: Readonly<Record<string, string>> = {
  persons: "People", relationships: "Relationships", events: "Events", personEvents: "Person events",
  places: "Places", sources: "Sources", citations: "Citations", citationLinks: "Citation links",
  sourceFacts: "Source facts", media: "Media", contextItems: "Context items", importRuns: "FamilySearch captures",
  researchTasks: "Research tasks", researchLog: "Research log entries", documents: "Documents", stories: "Stories",
  storyReviewEvents: "Story reviews", historicalContext: "Historical context", researchChecks: "Research checks",
  provisionalRelatives: "Provisional relatives", sourceContents: "Verbatim source texts", recordPersonas: "Record personas",
  topics: "Topics", connections: "Connections",
};

function rosterIds(): string[] {
  return [...new Set((process.env.TRUST_BOUNDARY_SUPER_ADMIN_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean))];
}

function rosterEntries(): AdminRosterEntry[] {
  return rosterIds().map((id) => ({ id, label: `Account ${maskAccountId(id)}`, source: ROLLUP_SOURCE, since: null }));
}

// ---- adminDaily readers --------------------------------------------------------------

type Row = Doc<"adminDaily">;

async function windowRows(ctx: QueryCtx, metric: string, days: number, now: number): Promise<Row[]> {
  const keys = utcDayRange(days, now);
  return ctx.db.query("adminDaily")
    .withIndex("by_metric_day", (q) => q.eq("metric", metric).gte("day", keys[0]).lte("day", keys[keys.length - 1]))
    .collect();
}

/** Daily series for an event metric (site total only), oldest first, gaps as 0. */
async function series(ctx: QueryCtx, metric: string, days: number, now: number): Promise<AdminDailyPoint[]> {
  const rows = (await windowRows(ctx, metric, days, now)).filter((r) => !r.subject);
  return mergeDailyRollupRows(rows, metric, days, now);
}

/** Daily series for a snapshot metric: a missing day carries the last known value forward. */
async function snapshotSeries(ctx: QueryCtx, metric: string, days: number, now: number): Promise<AdminDailyPoint[]> {
  const byDay = new Map((await windowRows(ctx, metric, days, now)).filter((r) => !r.subject).map((r) => [r.day, r.value]));
  let last = 0;
  return utcDayRange(days, now).map((day) => {
    const value = byDay.get(day);
    if (value !== undefined) last = value;
    return { day, value: value ?? last };
  });
}

/** Every row of `metric` on its newest day (the latest snapshot), or none. */
async function latestDayRows(ctx: QueryCtx, metric: string): Promise<{ day: string | null; rows: Row[] }> {
  const newest = await ctx.db.query("adminDaily").withIndex("by_metric_day", (q) => q.eq("metric", metric)).order("desc").first();
  if (!newest) return { day: null, rows: [] };
  const rows = await ctx.db.query("adminDaily").withIndex("by_metric_day", (q) => q.eq("metric", metric).eq("day", newest.day)).collect();
  return { day: newest.day, rows };
}

async function rowsOnDay(ctx: QueryCtx, metric: string, day: string): Promise<Row[]> {
  return ctx.db.query("adminDaily").withIndex("by_metric_day", (q) => q.eq("metric", metric).eq("day", day)).collect();
}

const sum = (points: readonly AdminDailyPoint[]) => points.reduce((total, p) => total + p.value, 0);
const lastValue = (points: readonly AdminDailyPoint[]) => points.length ? points[points.length - 1].value : 0;

/** Exact 24 h totals from the hourly buckets ("YYYY-MM-DDTHH" keys sort in time order). */
async function last24h(ctx: QueryCtx, metric: string, now: number): Promise<number> {
  const start = now - 23 * HOUR_MS;
  const fromKey = `${utcDayKey(start)}T${String(new Date(start).getUTCHours()).padStart(2, "0")}`;
  const rows = await ctx.db.query("adminDaily").withIndex("by_metric_day", (q) => q.eq("metric", metric).gte("day", fromKey)).collect();
  return rows.reduce((total, r) => total + r.value, 0);
}

function groupBySubject(rows: readonly Row[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) if (r.subject) out.set(r.subject, (out.get(r.subject) ?? 0) + r.value);
  return out;
}

async function rollupHeartbeat(ctx: QueryCtx): Promise<number | null> {
  const row = await ctx.db.query("adminDaily").withIndex("by_metric_day", (q) => q.eq("metric", "cron.adminRollup")).order("desc").first();
  return row?.value ?? null;
}

// ---- Bounded live reads ----------------------------------------------------------------

async function jobProblems(ctx: QueryCtx, now: number): Promise<AdminJobProblem[]> {
  const stuckBefore = now - HOUR_MS;
  const [dependency, gedcom, recounts] = await Promise.all([
    ctx.db.query("peopleExplorerDependencyFailures").order("desc").take(100),
    ctx.db.query("gedcomImports").order("desc").take(50),
    ctx.db.query("usageRecountJobs").order("desc").take(10),
  ]);
  const jobs: AdminJobProblem[] = [];
  for (const row of dependency) {
    if (row.state === "failed") jobs.push({ id: row._id, name: `People Explorer ${row.job.kind} refresh`, state: "failed", since: row.recordedAt });
    else if (row.recordedAt < stuckBefore) jobs.push({ id: row._id, name: `People Explorer ${row.job.kind} refresh`, state: "stuck", since: row.recordedAt });
  }
  for (const row of gedcom) {
    if (row.state !== "imported" && row.updatedAt < stuckBefore) jobs.push({ id: row._id, name: "GEDCOM import", state: row.expiresAt < now ? "failed" : "stuck", since: row.updatedAt });
  }
  for (const row of recounts) {
    if (!row.done && row.startedAt < stuckBefore) jobs.push({ id: row._id, name: "Storage recount", state: "stuck", since: row.startedAt });
  }
  return jobs.sort((a, b) => a.since - b.since).slice(0, 50);
}

async function signals(ctx: QueryCtx, now: number): Promise<AdminHealthSignals> {
  const [accounts, storage, calls24h, errors24h, errorsToday, jobs, heartbeat] = await Promise.all([
    snapshotSeries(ctx, "accounts", 1, now),
    snapshotSeries(ctx, "storage.bytes", 1, now),
    last24h(ctx, "ai.calls.hour", now),
    last24h(ctx, "ai.errors.hour", now),
    ctx.db.query("trustBoundaryShadowLog").withIndex("by_timestamp", (q) => q.gte("timestamp", now - 24 * HOUR_MS)).take(1000),
    jobProblems(ctx, now),
    rollupHeartbeat(ctx),
  ]);
  return {
    users: { accounts: lastValue(accounts), admins: rosterIds().length, expectedAdmins: 1 },
    storage: { usedBytes: lastValue(storage), quotaBytes: null },
    ai: { calls24h, errors24h },
    errors: { last24h: errorsToday.length, failedJobs: jobs.filter((j) => j.state === "failed").length, stuckJobs: jobs.filter((j) => j.state === "stuck").length },
    deploy: { state: heartbeat !== null && now - heartbeat < 3 * HOUR_MS ? "ready" : "unknown" },
  };
}

// ---- Queries ---------------------------------------------------------------------------

/** For the admin gate and the user menu: `{ isAdmin }` and nothing else, for everyone. */
export const viewerStatus = query({
  args: {},
  handler: async (ctx): Promise<{ isAdmin: boolean }> => {
    try {
      await requireAdmin(ctx);
      return { isAdmin: true };
    } catch {
      return { isAdmin: false };
    }
  },
});

/** Health Lights inputs for the shell on every admin page. */
export const shell = query({
  args: {},
  handler: async (ctx): Promise<{ generatedAt: number; signals: AdminHealthSignals }> => {
    await requireAdmin(ctx);
    const now = Date.now();
    return { generatedAt: now, signals: await signals(ctx, now) };
  },
});

/** Configured identities for the server-side Clerk roster lookup. No email or auth token is returned. */
export const rosterAccountIds = query({
  args: {},
  handler: async (ctx): Promise<string[]> => {
    await requireAdmin(ctx);
    return rosterIds();
  },
});

export const overview = query({
  args: {},
  handler: async (ctx): Promise<AdminOverviewData> => {
    await requireAdmin(ctx);
    const now = Date.now();
    const [accounts, records, storage, calls, uploads, errors] = await Promise.all([
      snapshotSeries(ctx, "accounts", 14, now),
      snapshotSeries(ctx, "records.total", 14, now),
      snapshotSeries(ctx, "storage.bytes", 14, now),
      series(ctx, "ai.calls", 14, now),
      series(ctx, "uploads", 14, now),
      series(ctx, "errors", 14, now),
    ]);
    const week = (points: AdminDailyPoint[]) => ({ value: sum(points.slice(7)), previous: sum(points.slice(0, 7)) });
    const snap = (points: AdminDailyPoint[]) => ({ value: lastValue(points), previous: points.length > 7 ? points[points.length - 8].value : null });
    const values = (points: AdminDailyPoint[]) => points.map((p) => p.value);
    const heroes: AdminHeroMetric[] = [
      { key: "accounts", label: "Accounts", ...snap(accounts), series: values(accounts), href: "users", hint: "Signed-in accounts with a vault" },
      { key: "records", label: "Records saved", ...snap(records), series: values(records), href: "usage", hint: "People, sources, events and every other counted record" },
      { key: "storage", label: "Stored files", format: "bytes", ...snap(storage), series: values(storage), href: "usage" },
      { key: "aiCalls", label: "AI tool calls, 7 days", ...week(calls), series: values(calls), href: "ai" },
      { key: "uploads", label: "Uploads, 7 days", ...week(uploads), series: values(uploads), href: "usage" },
      { key: "errors", label: "Errors, 7 days", ...week(errors), series: values(errors), goodDirection: "down", href: "health" },
    ];

    const [activity, uploadsRecent, accountsRecent, refusals, passes, gedcoms, trees] = await Promise.all([
      ctx.db.query("agentActivity").order("desc").take(8),
      ctx.db.query("mediaUploadSessions").order("desc").take(5),
      ctx.db.query("usageCounters").order("desc").take(5),
      ctx.db.query("trustBoundaryShadowLog").withIndex("by_timestamp").order("desc").take(5),
      ctx.db.query("proPasses").withIndex("by_grantedAt").order("desc").take(3),
      ctx.db.query("gedcomImports").order("desc").take(3),
      ctx.db.query("treeImports").order("desc").take(3),
    ]);
    const items: AdminActivityItem[] = [
      ...activity.map((r) => ({ id: r._id, at: r.createdAt, kind: (r.outcome === "error" ? "error" : "ai") as AdminActivityItem["kind"], title: r.principalKind === "mcp" ? "AI tool call" : "API call", detail: `${(r.scope ?? r.route).slice(0, 60)} · ${r.outcome}` })),
      ...uploadsRecent.map((r) => ({ id: r._id, at: r._creationTime, kind: (r.state === "failed" ? "error" : "upload") as AdminActivityItem["kind"], title: r.state === "failed" ? "Upload failed" : "File upload", detail: `${r.declaredContentType.slice(0, 40)} · ${r.state}` })),
      ...accountsRecent.filter((r) => !r.ownerId.startsWith("guest_")).map((r) => ({ id: r._id, at: r._creationTime, kind: "signup" as const, title: "New account", detail: maskAccountId(r.ownerId) })),
      ...refusals.map((r) => ({ id: r._id, at: r.timestamp, kind: "error" as const, title: "Access refused", detail: r.functionName.slice(0, 60) })),
      ...passes.map((r) => ({ id: r._id, at: r.grantedAt, kind: "pro" as const, title: "Friend and tester Pro pass given" })),
      ...gedcoms.map((r) => ({ id: r._id, at: r._creationTime, kind: "other" as const, title: "GEDCOM import", detail: r.state })),
      ...trees.map((r) => ({ id: r._id, at: r._creationTime, kind: "other" as const, title: "Tree import", detail: `${r.nextBatchIndex} batches` })),
    ].sort((a, b) => b.at - a.at).slice(0, 15);

    const roster = evaluateAdminRoster(rosterEntries());
    return {
      generatedAt: now, heroes, activity: items,
      roster: { ...roster, admins: roster.admins.map((entry, index) => ({ ...entry, id: `${maskAccountId(entry.id)}-${index}` })) },
    };
  },
});

export const users = query({
  args: {},
  handler: async (ctx): Promise<{ generatedAt: number; snapshotDay: string | null; users: AdminUserRow[] }> => {
    await requireAdmin(ctx);
    const now = Date.now();
    const admins = new Set(rosterIds());
    const { day, rows } = await latestDayRows(ctx, "account");
    const users = rows.filter((r) => r.subject).map((r): AdminUserRow => {
      const d = r.detail ?? {};
      const recordCounts: Record<string, number> = {};
      for (const table of COUNT_TABLES) if (d[`n:${table}`]) recordCounts[table] = d[`n:${table}`];
      const id = r.subject as string;
      return {
        id,
        displayName: `Account ${maskAccountId(id)}`,
        email: null,
        plan: admins.has(id) ? "admin" : d.pro ? "pro" : "free",
        joinedAt: d.joinedAt ?? null,
        lastSeenAt: d.lastSeenAt ?? null,
        recordCount: r.value,
        recordCounts,
        storedBytes: d.storedBytes ?? Number.NaN,
        quotaBytes: d.quotaBytes ?? null,
        aiConnections: d.aiConnections ?? 0,
      };
    });
    return { generatedAt: now, snapshotDay: day, users };
  },
});

export const usage = query({
  args: {},
  handler: async (ctx): Promise<AdminUsageData & {
    measured: { storage: boolean; week: boolean; month: boolean };
  }> => {
    await requireAdmin(ctx);
    const now = Date.now();
    const [records, accounts, daily, sessions] = await Promise.all([
      latestDayRows(ctx, "records"),
      latestDayRows(ctx, "account"),
      Promise.all([
        { metric: "uploads", label: "Uploads" },
        { metric: "signups", label: "New accounts" },
        { metric: "records.total", label: "Records saved" },
        { metric: "storage.bytes", label: "Stored files", format: "bytes" as const },
      ].map(async (metric): Promise<AdminDailySeries> => ({
        ...metric,
        // A zero row is a measured zero. A missing day is unknown.
        points: (await windowRows(ctx, metric.metric, ADMIN_DAILY_RETENTION_DAYS, now))
          .filter((row) => !row.subject).map(({ day, value }) => ({ day, value })),
      }))),
      ctx.db.query("mediaUploadSessions").order("desc").take(300),
    ]);
    const shift = (day: string, days: number) => utcDayKey(Date.parse(`${day}T00:00:00Z`) - days * ADMIN_DAY_MS);
    const totalStorage = daily.find((metric) => metric.metric === "storage.bytes")?.points.at(-1);
    const [week, month, convex, dedupe] = await Promise.all([
      records.day ? rowsOnDay(ctx, "records", shift(records.day, 7)) : [],
      records.day ? rowsOnDay(ctx, "records", shift(records.day, 30)) : [],
      totalStorage ? rowsOnDay(ctx, "storage.convexBytes", totalStorage.day) : [],
      totalStorage ? rowsOnDay(ctx, "storage.dedupeSavedBytes", totalStorage.day) : [],
    ]);
    const before = (rows: Row[]) => new Map(rows.map((r) => [r.subject ?? "", r.value]));
    const w = before(week);
    const m = before(month);
    const addedSince = (total: number, earlier: number | undefined) =>
      earlier === undefined ? Number.NaN : Math.max(0, total - earlier);
    const recordsByType: AdminRecordTypeUsage[] = records.rows
      .filter((r) => r.subject && (COUNT_TABLES as readonly string[]).includes(r.subject) && r.value > 0)
      .map((r) => ({
        type: r.subject as string,
        label: RECORD_TYPE_LABELS[r.subject as string] ?? (r.subject as string),
        total: r.value,
        added7d: addedSince(r.value, w.get(r.subject as string)),
        added30d: addedSince(r.value, m.get(r.subject as string)),
      }))
      .sort((a, b) => b.total - a.total);
    const topAccounts = accounts.rows.flatMap((r) => {
      const storedBytes = r.detail?.storedBytes;
      if (!r.subject || storedBytes === undefined) return [];
      return [{ id: r.subject, label: `Account ${maskAccountId(r.subject)}`, storedBytes, quotaBytes: r.detail?.quotaBytes ?? null, recordCount: r.value }];
    })
      .sort((a, b) => b.storedBytes - a.storedBytes || b.recordCount - a.recordCount)
      .slice(0, 10);
    const failingUploads: AdminFailingUpload[] = [];
    for (const s of sessions) {
      const stuck = (s.state === "authorized" || s.state === "uploaded") && s.expiresAt < now;
      if (s.state !== "failed" && !stuck) continue;
      failingUploads.push({
        id: s._id,
        accountLabel: `Account ${maskAccountId(s.vaultOwnerId)}`,
        fileKind: s.declaredContentType.slice(0, 60),
        bytes: s.declaredSizeBytes,
        startedAt: s.createdAt,
        state: stuck ? "stuck" : "failed",
        ...(s.failureCode ? { reason: s.failureCode.slice(0, 80) } : {}),
      });
    }
    const totalBytes = totalStorage?.value ?? 0;
    const convexReading = convex.find((row) => !row.subject);
    const dedupeReading = dedupe.find((row) => !row.subject);
    const convexBytes = Math.min(totalBytes, convexReading?.value ?? 0);
    return {
      generatedAt: now,
      storage: { convexBytes, b2Bytes: Math.max(0, totalBytes - convexBytes), quotaBytes: null, dedupeSavedBytes: dedupeReading?.value ?? 0 },
      measured: { storage: Boolean(totalStorage && convexReading && dedupeReading), week: week.length > 0, month: month.length > 0 },
      recordsByType,
      daily,
      topAccounts,
      failingUploads: failingUploads.slice(0, 50),
    };
  },
});

export const ai = query({
  args: {},
  handler: async (ctx): Promise<AdminAiData & {
    reportedModels: { label: string; reports: number }[];
    modelActivityLimit: number;
  }> => {
    await requireAdmin(ctx);
    const now = Date.now();
    const [calls24h, calls, errors, refusals, tools, toolErrors, clients, grants, keys, runs, trees, gedcoms, recentActivity] = await Promise.all([
      last24h(ctx, "ai.calls.hour", now),
      series(ctx, "ai.calls", 30, now),
      series(ctx, "ai.errors", 7, now),
      series(ctx, "ai.refusals", 7, now),
      windowRows(ctx, "ai.tool", 7, now),
      windowRows(ctx, "ai.tool.errors", 7, now),
      windowRows(ctx, "ai.client", 7, now),
      ctx.db.query("mcpGrants").order("desc").take(200),
      ctx.db.query("apiKeys").order("desc").take(200),
      ctx.db.query("importRuns").order("desc").take(10),
      ctx.db.query("treeImports").order("desc").take(10),
      ctx.db.query("gedcomImports").order("desc").take(10),
      ctx.db.query("agentActivity").withIndex("by_creation_time", (q) => q.gte("_creationTime", now - 7 * ADMIN_DAY_MS))
        .order("desc").take(MODEL_ACTIVITY_LIMIT),
    ]);
    const calls7d = sum(calls.slice(-7));
    const modelCounts = new Map<string, { label: string; reports: number }>();
    for (const row of recentActivity) {
      const label = row.principalKind === "mcp" ? modelLabel(row.reportedModel) : undefined;
      if (!label) continue;
      const key = label.toLowerCase();
      const entry = modelCounts.get(key) ?? { label, reports: 0 };
      entry.reports += 1;
      modelCounts.set(key, entry);
    }
    const reportedModels = [...modelCounts.values()]
      .sort((a, b) => b.reports - a.reports || a.label.localeCompare(b.label)).slice(0, 20);
    const toolErr = groupBySubject(toolErrors);
    const byTool = [...groupBySubject(tools)].map(([tool, n]) => ({ tool, calls: n, errors: toolErr.get(tool) ?? 0, p95Ms: null }))
      .sort((a, b) => b.calls - a.calls).slice(0, 40);
    const activeGrants = grants.filter((g) => g.status === "active");
    const lastSeen = new Map<string, number>();
    for (const g of activeGrants) {
      const name = (g.observedClientName || g.clientId).slice(0, 80);
      if (g.lastUsedAt) lastSeen.set(name, Math.max(lastSeen.get(name) ?? 0, g.lastUsedAt));
    }
    const byClient = [...groupBySubject(clients)].map(([client, n]) => ({ client, calls: n, lastSeenAt: lastSeen.get(client) ?? null }))
      .sort((a, b) => b.calls - a.calls).slice(0, 30);
    const keyRows: AdminAiKey[] = [
      ...activeGrants.map((g) => ({ id: g._id, label: (g.observedClientName || "AI connection").slice(0, 80), prefix: g._id, kind: "oauth_grant" as const, createdAt: g.consentedAt ?? g.requestedAt, lastUsedAt: g.lastUsedAt ?? null })),
      // keyId is the stored public prefix; the raw secret is never stored, and the view masks even the prefix.
      ...keys.filter((k) => k.status === "active").map((k) => ({ id: k._id, label: `API key (${k.tier})`, prefix: k.keyId, kind: "api_key" as const, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt ?? null })),
    ].slice(0, 100);
    const imports: AdminAiImport[] = [
      ...runs.map((r) => ({ id: r._id, label: "FamilySearch capture", state: "done" as const, items: r.pageTypes.length, startedAt: r.capturedAt, finishedAt: r.importedAt })),
      ...trees.map((r) => ({ id: r._id, label: "Tree import through MCP", state: (now - r.updatedAt < HOUR_MS ? "running" : "done") as AdminAiImport["state"], items: r.nextBatchIndex, startedAt: r._creationTime, finishedAt: now - r.updatedAt < HOUR_MS ? null : r.updatedAt })),
      ...gedcoms.map((r) => {
        const added = r.result ? r.result.added.person + r.result.added.relationship + r.result.added.event + r.result.added.source : r.totalParts;
        const state: AdminAiImport["state"] = r.state === "imported" ? "done" : r.expiresAt < now ? "failed" : "running";
        return { id: r._id, label: "GEDCOM import", state, items: added, startedAt: r._creationTime, finishedAt: r.state === "imported" ? r.updatedAt : null };
      }),
    ].sort((a, b) => b.startedAt - a.startedAt).slice(0, 20);
    return {
      generatedAt: now,
      totals: {
        calls24h,
        calls7d,
        errorRate7d: calls7d ? sum(errors) / calls7d : 0,
        refusalRate7d: calls7d ? sum(refusals) / calls7d : 0,
        // Tool calls are not timed yet; the view shows a dash rather than a made-up latency.
        p50Ms: null,
        p95Ms: null,
      },
      byTool,
      byClient,
      reportedModels,
      modelActivityLimit: MODEL_ACTIVITY_LIMIT,
      daily: calls,
      keys: keyRows,
      imports,
    };
  },
});

export const health = query({
  args: {},
  handler: async (ctx): Promise<Omit<AdminHealthData, "uptime"> & { signals: AdminHealthSignals }> => {
    await requireAdmin(ctx);
    const now = Date.now();
    const [refused, projection, fn7d, limits, rateToday, jobs, heartbeat, sig] = await Promise.all([
      ctx.db.query("trustBoundaryShadowLog").withIndex("by_timestamp", (q) => q.gte("timestamp", now - 24 * HOUR_MS)).take(1000),
      ctx.db.query("peopleExplorerFailures").withIndex("by_creation_time", (q) => q.gte("_creationTime", now - 24 * HOUR_MS)).take(1000),
      windowRows(ctx, "errors.fn", 7, now),
      ctx.db.query("usageLimitEvents").withIndex("by_at", (q) => q.gte("at", now - 24 * HOUR_MS)).take(1000),
      windowRows(ctx, "ratelimit", 1, now),
      jobProblems(ctx, now),
      rollupHeartbeat(ctx),
      signals(ctx, now),
    ]);
    const fns = new Map<string, AdminFunctionErrors>();
    const entry = (fn: string) => fns.get(fn) ?? fns.set(fn, { fn, count24h: 0, count7d: 0, lastAt: null }).get(fn)!;
    for (const r of refused) {
      const e = entry(r.functionName.slice(0, 120));
      e.count24h += 1;
      e.lastAt = Math.max(e.lastAt ?? 0, r.timestamp);
    }
    for (const r of projection) {
      const e = entry("peopleExplorer projection");
      e.count24h += 1;
      e.lastAt = Math.max(e.lastAt ?? 0, r.failedAt);
    }
    for (const [fn, n] of groupBySubject(fn7d)) entry(fn).count7d += n;
    for (const e of fns.values()) e.count7d = Math.max(e.count7d, e.count24h);
    const rate = new Map<string, number>();
    for (const r of limits) rate.set(`Upload limit: ${r.limit}`, (rate.get(`Upload limit: ${r.limit}`) ?? 0) + 1);
    for (const [bucket, n] of groupBySubject(rateToday)) if (!bucket.startsWith("limit:")) rate.set(`AI tool: ${bucket}`, (rate.get(`AI tool: ${bucket}`) ?? 0) + n);
    const crons: AdminCronRun[] = [{
      name: "Admin Command Center rollup",
      schedule: "Every hour",
      lastRunAt: heartbeat,
      lastStatus: heartbeat === null ? "never" : now - heartbeat < 3 * HOUR_MS ? "ok" : "failed",
    }];
    const cloud = process.env.CONVEX_CLOUD_URL ?? "";
    const deploymentName = /^https:\/\/([a-z0-9-]+)\.convex\.cloud/.exec(cloud)?.[1] ?? null;
    return {
      generatedAt: now,
      errorsByFunction: [...fns.values()].sort((a, b) => b.count24h - a.count24h || b.count7d - a.count7d).slice(0, 40),
      jobs,
      crons,
      rateLimitHits: [...rate].map(([bucket, hits24h]) => ({ bucket, hits24h })).sort((a, b) => b.hits24h - a.hits24h),
      deployment: { environment: "production", version: null, commit: null, deployedAt: null, state: sig.deploy?.state ?? "unknown", convexDeployment: deploymentName },
      signals: sig,
    };
  },
});

/** Family History's own numbers for the Site Story page: counters and rollups only. */
export const siteNumbers = query({
  args: {},
  handler: async (ctx): Promise<{ generatedAt: number; extras: AdminSiteExtraStat[]; toolCalls: Record<string, number> }> => {
    await requireAdmin(ctx);
    const now = Date.now();
    const [records, storage, accounts, people, calls, tools, grants] = await Promise.all([
      latestDayRows(ctx, "records"),
      snapshotSeries(ctx, "storage.bytes", 1, now),
      snapshotSeries(ctx, "accounts", 1, now),
      windowRows(ctx, "records", 30, now),
      series(ctx, "ai.calls", 30, now),
      windowRows(ctx, "ai.tool", 30, now),
      ctx.db.query("mcpGrants").order("desc").take(500),
    ]);
    const n = new Map(records.rows.map((r) => [r.subject ?? "", r.value]));
    const get = (key: string) => n.get(key) ?? 0;
    const peopleSeries = utcDayRange(30, now).map((day) => people.find((r) => r.subject === "persons" && r.day === day)?.value ?? null);
    let carry = 0;
    const peopleTrend = peopleSeries.map((value) => (value === null ? carry : (carry = value)));
    const extras: AdminSiteExtraStat[] = [
      { key: "people", label: "People in vaults", value: get("persons"), series: peopleTrend },
      { key: "relationships", label: "Relationships", value: get("relationships") },
      { key: "events", label: "Life events", value: get("events") },
      { key: "places", label: "Places", value: get("places") },
      { key: "sources", label: "Sources", value: get("sources") },
      { key: "citations", label: "Citations", value: get("citations") },
      { key: "sourceContents", label: "Verbatim source texts", value: get("sourceContents") },
      { key: "media", label: "Media files", value: get("media") },
      { key: "storedBytes", label: "Stored evidence", value: lastValue(storage), format: "bytes" },
      { key: "familySearchCaptures", label: "FamilySearch captures", value: get("importRuns") },
      { key: "researchChecks", label: "Research checks", value: get("researchChecks") },
      { key: "researchLog", label: "Research log entries", value: get("researchLog") },
      { key: "openResearchTasks", label: "Open research tasks", value: get("researchTasks:open") },
      { key: "provisionalRelatives", label: "Relatives awaiting review", value: get("provisionalRelatives:provisional") },
      { key: "stories", label: "Stories", value: get("stories"), hint: `${get("stories:published")} published` },
      { key: "accounts", label: "Accounts", value: lastValue(accounts) },
      { key: "aiConnections", label: "Active AI connections", value: grants.filter((g) => g.status === "active").length },
      { key: "mcpCalls30d", label: "AI tool calls, 30 days", value: sum(calls), series: calls.map((p) => p.value) },
    ];
    return { generatedAt: now, extras, toolCalls: Object.fromEntries(groupBySubject(tools)) };
  },
});

/** Fleet storage contains masked account/person labels and numeric rollup fields. */
export const storageBreakdown = query({
  args: { cursor: v.optional(v.number()), snapshotAt: v.optional(v.number()) },
  handler: async (ctx, args): Promise<FleetStorage> => {
    await requireAdmin(ctx);
    const snapshot = await ctx.db.query("adminDaily").withIndex("by_metric_day", q => {
      const range = q.eq("metric", STORAGE_BREAKDOWN_METRIC);
      return args.snapshotAt !== undefined && Number.isSafeInteger(args.snapshotAt) && Math.abs(args.snapshotAt) < 8e15
        ? range.eq("day", new Date(args.snapshotAt).toISOString()) : range;
    }).order("desc").first();
    if (!snapshot) return {
      generatedAt: null, peopleReady: false, fleet: { ...readStorageBreakdown(undefined), pooledBlobCount: 0, pooledSavedBytes: 0 },
      accounts: [], totalAccounts: 0, nextCursor: null, topPeople: [],
    };
    const cursor = Number.isSafeInteger(args.cursor) ? Math.max(0, args.cursor!) : 0;
    const limit = 25;
    const [accounts, people] = await Promise.all([
      ctx.db.query("adminDaily").withIndex("by_metric_day_subject", q =>
        q.eq("metric", STORAGE_ACCOUNT_METRIC).eq("day", snapshot.day).gt("subject", storageRank(cursor) + "|~"))
        .take(limit + 1),
      ctx.db.query("adminDaily").withIndex("by_metric_day_subject", q =>
        q.eq("metric", STORAGE_PERSON_METRIC).eq("day", snapshot.day)).take(20),
    ]);
    return {
      generatedAt: snapshot.value, peopleReady: snapshot.detail?.peopleReady === 1,
      fleet: {
        ...readStorageBreakdown(snapshot.detail),
        pooledBlobCount: snapshot.detail?.pooledBlobCount ?? 0,
        pooledSavedBytes: snapshot.detail?.pooledSavedBytes ?? 0,
      }, totalAccounts: snapshot.detail?.totalAccounts ?? 0,
      accounts: accounts.slice(0, limit).map(row => ({
        accountLabel: `Account …${idSuffix(row.subject?.split("|")[1] ?? "")}`, ...readStorageBreakdown(row.detail),
      })),
      nextCursor: accounts.length > limit ? cursor + limit : null,
      topPeople: people.map(row => {
        const [, owner, person] = row.subject?.split("|") ?? [];
        const detail = row.detail ?? {};
        return {
          accountLabel: `Account …${idSuffix(owner ?? "")}`, personLabel: `Person …${idSuffix(person ?? "")}`,
          fileCount: detail.fileCount ?? 0, originalBytes: detail.originalBytes ?? 0, viewingCopyBytes: detail.viewingCopyBytes ?? 0,
          sharedFileCount: detail.sharedFileCount ?? 0, externalOriginalCount: detail.externalOriginalCount ?? 0,
          allocatedBytes: detail.allocatedBytes ?? 0,
        };
      }),
    };
  },
});
