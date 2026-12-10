/**
 * Admin Command Center rollups: the hourly job that fills `adminDaily`.
 *
 * Internal only (no client can call anything here). It reads:
 * - existing counters: vaultCounterShards / vaultCounts (exact record counts per
 *   owner and type), usageCounters (stored bytes), queueCounters;
 * - operational rows by time range on the built-in `by_creation_time` index, one
 *   UTC day at a time: agentActivity, mediaUploadSessions, usageCounters (new
 *   accounts), importRuns, treeImports, gedcomImports, trustBoundaryShadowLog,
 *   peopleExplorerFailures, usageLimitEvents;
 * - small bookkeeping tables: mediaDeduplicationReceipts (with each media row's
 *   size), the `_storage` system table (Convex-held bytes), mcpGrants, apiKeys.
 *
 * It never scans the large research tables (persons, relationships, events,
 * citations, sourceFacts and the rest): their totals come from the counters.
 * It never copies anything a person wrote; rows hold numbers, tool names, AI
 * client names, record type names and account ids only.
 *
 * Read-only towards the product: it writes nothing but `adminDaily`.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { ADMIN_DAY_MS, adminDailyExpiredBefore, utcDayKey } from "./lib/adminCommandCenter/convex-guard";
import { limitsFor } from "./usageLimits";
import { COUNT_TABLES } from "./vaultCounts";

/** Tables the rollup reads by time range, and the fields it keeps from each row. */
const EVENT_TABLES = [
  "agentActivity", "mediaUploadSessions", "usageCounters", "importRuns", "treeImports",
  "gedcomImports", "trustBoundaryShadowLog", "peopleExplorerFailures", "usageLimitEvents",
] as const;
type EventTable = typeof EVENT_TABLES[number];
const eventTable = v.union(...EVENT_TABLES.map((name) => v.literal(name)));

const PAGE = 400;
const OWNER_PAGE = 100;
const WRITE_CHUNK = 200;
const PRUNE_LIMIT = 500;
const HOUR_MS = 3_600_000;

/** A metric row the rollup writes. `subject` is "" for a site-wide total. */
export type RollupRow = { metric: string; day: string; subject: string; value: number; detail?: Record<string, number> };

/** Account ids that are real signed-in accounts (guest vaults are previews, not accounts). */
export function isAccountOwner(owner: string | null | undefined): owner is string {
  return typeof owner === "string" && owner.length > 0 && !owner.startsWith("guest_");
}

export function utcHourKey(ms: number): string {
  return `${utcDayKey(ms)}T${String(new Date(ms).getUTCHours()).padStart(2, "0")}`;
}

/** One compact event, projected so the action never holds a full row. */
type Event = { t: string; at: number; kind?: string; sub?: string; grant?: string; failed?: boolean };

function project(table: EventTable, row: Record<string, unknown>, now: number): Event | null {
  const at = row._creationTime as number;
  switch (table) {
    case "agentActivity": {
      const r = row as unknown as Doc<"agentActivity">;
      return { t: table, at, kind: r.outcome, sub: r.principalKind === "mcp" ? (r.scope ?? "unknown") : `${r.method} ${r.route}`.slice(0, 80), grant: r.grantId ?? r.clientId ?? undefined };
    }
    case "mediaUploadSessions": {
      const r = row as unknown as Doc<"mediaUploadSessions">;
      const stuck = (r.state === "authorized" || r.state === "uploaded") && r.expiresAt < now;
      return { t: table, at, failed: r.state === "failed" || r.state === "expired" || stuck };
    }
    case "usageCounters":
      return isAccountOwner((row as unknown as Doc<"usageCounters">).ownerId) ? { t: table, at } : null;
    case "trustBoundaryShadowLog":
      return { t: table, at, sub: (row as unknown as Doc<"trustBoundaryShadowLog">).functionName.slice(0, 120) };
    case "peopleExplorerFailures":
      return { t: table, at, sub: "peopleExplorer projection" };
    case "usageLimitEvents":
      return { t: table, at, sub: (row as unknown as Doc<"usageLimitEvents">).limit.slice(0, 80) };
    default:
      return { t: table, at };
  }
}

/** One page of a table's rows created in [start, end). */
export const scanWindow = internalQuery({
  args: { table: eventTable, start: v.number(), end: v.number(), cursor: v.union(v.string(), v.null()), now: v.number() },
  handler: async (ctx, args) => {
    const page = await ctx.db.query(args.table)
      .withIndex("by_creation_time", (q) => q.gte("_creationTime", args.start).lt("_creationTime", args.end))
      .paginate({ cursor: args.cursor, numItems: PAGE });
    const events = page.page.map((row) => project(args.table, row as unknown as Record<string, unknown>, args.now)).filter((e): e is Event => e !== null);
    return { events, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** Display names for AI connections, from the grant (never the person's own label). */
export const clientNames = internalQuery({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, { ids }) => {
    const out: Record<string, string> = {};
    for (const id of ids.slice(0, 200)) {
      const grantId = ctx.db.normalizeId("mcpGrants", id);
      const grant = grantId ? await ctx.db.get(grantId) : null;
      out[id] = (grant?.observedClientName || grant?.clientId || id).slice(0, 80);
    }
    return out;
  },
});

/** The next account ids after `after`, by skipping along the owner indexes (O(owners), never O(records)). */
export const nextOwners = internalQuery({
  args: { after: v.union(v.string(), v.null()) },
  handler: async (ctx, { after }) => {
    const owners = new Set<string>();
    let cursor = after ?? "";
    for (let i = 0; i < OWNER_PAGE; i += 1) {
      const [shard, usage] = await Promise.all([
        ctx.db.query("vaultCounterShards").withIndex("by_owner_table_shard", (q) => q.gt("vaultOwnerId", cursor)).first(),
        ctx.db.query("usageCounters").withIndex("by_owner", (q) => q.gt("ownerId", cursor)).first(),
      ]);
      const candidates = [shard?.vaultOwnerId, usage?.ownerId].filter((id): id is string => typeof id === "string");
      if (!candidates.length) return { owners: [...owners], next: null };
      const next = candidates.sort()[0];
      if (isAccountOwner(next)) owners.add(next);
      cursor = next;
    }
    return { owners: [...owners], next: cursor };
  },
});

/** Extra counter keys kept beside the active totals: [stored name, counter key]. */
export const SUB_COUNTS: readonly (readonly [string, string])[] = [
  ["stories:published", "status:published"],
  ["researchTasks:open", "open"],
  ["provisionalRelatives:provisional", "mergeState:provisional"],
];

async function recordCountsFor(ctx: QueryCtx, owner: string) {
  const counts: Record<string, number> = {};
  let firstSeen: number | null = null;
  const add = (table: string, n: number | undefined, at: number) => {
    if (typeof n === "number" && Number.isFinite(n) && n > 0) counts[table] = (counts[table] ?? 0) + n;
    firstSeen = firstSeen === null ? at : Math.min(firstSeen, at);
  };
  const visit = (row: { table: string; counts: Record<string, number>; _creationTime: number }) => {
    add(row.table, row.counts.active, row._creationTime);
    for (const [sub, key] of SUB_COUNTS) if (row.table === sub.split(":")[0]) add(sub, row.counts[key], row._creationTime);
  };
  for (const row of await ctx.db.query("vaultCounterShards").withIndex("by_owner_table_shard", (q) => q.eq("vaultOwnerId", owner)).collect()) visit(row);
  for (const row of await ctx.db.query("vaultCounts").withIndex("by_owner_table", (q) => q.eq("vaultOwnerId", owner)).collect()) visit(row);
  return { counts, firstSeen: firstSeen as number | null };
}

/** One account's numbers: counters only, plus its plan, quota and active AI connections. */
export const accountSnapshot = internalQuery({
  args: { owner: v.string() },
  handler: async (ctx, { owner }) => {
    const [{ counts, firstSeen }, usage, grants, keys, lastCall, queue, limits] = await Promise.all([
      recordCountsFor(ctx, owner),
      ctx.db.query("usageCounters").withIndex("by_owner", (q) => q.eq("ownerId", owner)).first(),
      ctx.db.query("mcpGrants").withIndex("by_owner_status", (q) => q.eq("vaultOwnerId", owner).eq("status", "active")).take(100),
      ctx.db.query("apiKeys").withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner)).take(100),
      ctx.db.query("agentActivity").withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner)).order("desc").first(),
      ctx.db.query("queueCounters").withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner)).first(),
      limitsFor(ctx, owner).catch(() => null),
    ]);
    const records = COUNT_TABLES.reduce((sum, table) => sum + (counts[table] ?? 0), 0);
    const seen = [usage?.updatedAt, lastCall?.createdAt, queue?.updatedAt].filter((n): n is number => typeof n === "number" && n > 0);
    const joined = [usage?._creationTime, firstSeen ?? undefined].filter((n): n is number => typeof n === "number");
    return {
      owner,
      counts,
      records,
      storedBytes: usage?.storedBytes ?? 0,
      quotaBytes: limits?.limits.storedBytesPerUser ?? null,
      plan: limits?.plan ?? null,
      aiConnections: grants.length + keys.filter((key) => key.status === "active").length,
      joinedAt: joined.length ? Math.min(...joined) : null,
      lastSeenAt: seen.length ? Math.max(...seen) : null,
    };
  },
});

/** One page of Convex file storage sizes (the rest of the stored bytes live in B2). */
export const storagePage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.system.query("_storage").paginate({ cursor, numItems: 1000 });
    return { bytes: page.page.reduce((sum, file) => sum + (file.size ?? 0), 0), isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** One page of deduplication receipts: each saved the size of the media it reused. */
export const dedupePage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("mediaDeduplicationReceipts").paginate({ cursor, numItems: 200 });
    let bytes = 0;
    for (const receipt of page.page) bytes += (await ctx.db.get(receipt.mediaId as Id<"media">))?.sizeBytes ?? 0;
    return { bytes, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** Upsert rollup rows (one per metric, day and subject) and prune rows past retention. */
export const writeRows = internalMutation({
  args: { rows: v.array(v.object({ metric: v.string(), day: v.string(), subject: v.string(), value: v.number(), detail: v.optional(v.record(v.string(), v.number())) })) },
  handler: async (ctx, { rows }) => {
    for (const row of rows) {
      const existing = await ctx.db.query("adminDaily")
        .withIndex("by_metric_day_subject", (q) => q.eq("metric", row.metric).eq("day", row.day).eq("subject", row.subject))
        .first();
      const doc = { metric: row.metric, day: row.day, subject: row.subject, value: row.value, ...(row.detail ? { detail: row.detail } : {}) };
      if (existing) await ctx.db.replace(existing._id, doc);
      else await ctx.db.insert("adminDaily", doc);
    }
  },
});

export const pruneExpired = internalMutation({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const cutoff = adminDailyExpiredBefore(now);
    let removed = 0;
    for (const row of await ctx.db.query("adminDaily").order("asc").take(PRUNE_LIMIT)) {
      if (row.day.slice(0, 10) < cutoff) {
        await ctx.db.delete(row._id);
        removed += 1;
      }
    }
    return removed;
  },
});

/** Turn a day's events into rollup rows. Pure, so tests check it directly. */
export function eventRows(events: readonly Event[], day: string, names: Readonly<Record<string, string>>): RollupRow[] {
  const sums = new Map<string, RollupRow>();
  const bump = (metric: string, rowDay: string, subject = "", by = 1) => {
    const key = `${metric}\u0000${rowDay}\u0000${subject}`;
    const row = sums.get(key) ?? { metric, day: rowDay, subject, value: 0 };
    row.value += by;
    sums.set(key, row);
  };
  for (const e of events) {
    switch (e.t) {
      case "agentActivity": {
        const hour = utcHourKey(e.at);
        bump("ai.calls", day);
        bump("ai.calls.hour", hour);
        bump("ai.tool", day, e.sub ?? "unknown");
        bump("ai.client", day, e.grant ? (names[e.grant] ?? "Unnamed client") : "Website or key");
        if (e.kind === "error") {
          bump("ai.errors", day);
          bump("ai.errors.hour", hour);
          bump("ai.tool.errors", day, e.sub ?? "unknown");
        }
        if (e.kind === "denied" || e.kind === "rate_limited") bump("ai.refusals", day);
        if (e.kind === "rate_limited") bump("ratelimit", day, e.sub ?? "unknown");
        break;
      }
      case "mediaUploadSessions":
        bump("uploads", day);
        if (e.failed) bump("uploads.failed", day);
        break;
      case "usageCounters":
        bump("signups", day);
        break;
      case "importRuns":
      case "treeImports":
      case "gedcomImports":
        bump("imports", day);
        bump("imports.kind", day, e.t);
        break;
      case "trustBoundaryShadowLog":
      case "peopleExplorerFailures":
        bump("errors", day);
        bump("errors.fn", day, e.sub ?? e.t);
        break;
      case "usageLimitEvents":
        bump("ratelimit", day, `limit:${e.sub ?? "unknown"}`);
        break;
    }
  }
  return [...sums.values()];
}

/** The hourly job: today and yesterday by event, today's counter snapshot, then prune. */
export const run = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const todayStart = Math.floor(now / ADMIN_DAY_MS) * ADMIN_DAY_MS;
    const rows: RollupRow[] = [];

    for (const start of [todayStart - ADMIN_DAY_MS, todayStart]) {
      const day = utcDayKey(start);
      const events: Event[] = [];
      for (const table of EVENT_TABLES) {
        let cursor: string | null = null;
        for (;;) {
          const page: { events: Event[]; isDone: boolean; continueCursor: string } = await ctx.runQuery(internal.adminRollups.scanWindow, { table, start, end: start + ADMIN_DAY_MS, cursor, now });
          events.push(...page.events);
          if (page.isDone) break;
          cursor = page.continueCursor;
        }
      }
      const grantIds = [...new Set(events.map((e) => e.grant).filter((g): g is string => Boolean(g)))];
      const names: Record<string, string> = grantIds.length ? await ctx.runQuery(internal.adminRollups.clientNames, { ids: grantIds }) : {};
      rows.push(...eventRows(events, day, names));
      // Zero rows for the headline metrics, so a quiet day reads 0 rather than "no data".
      for (const metric of ["ai.calls", "ai.errors", "ai.refusals", "uploads", "uploads.failed", "signups", "imports", "errors"]) {
        if (!rows.some((r) => r.metric === metric && r.day === day && r.subject === "")) rows.push({ metric, day, subject: "", value: 0 });
      }
      // Hour buckets that had no calls still need a zero so a 24 h sum is exact after a busy hour is re-rolled.
      for (let h = start; h < Math.min(start + ADMIN_DAY_MS, now + HOUR_MS); h += HOUR_MS) {
        for (const metric of ["ai.calls.hour", "ai.errors.hour"]) {
          const hour = utcHourKey(h);
          if (!rows.some((r) => r.metric === metric && r.day === hour)) rows.push({ metric, day: hour, subject: "", value: 0 });
        }
      }
    }

    // Today's snapshot from counters.
    const today = utcDayKey(now);
    const byType: Record<string, number> = {};
    let accounts = 0;
    let storedBytes = 0;
    let records = 0;
    let after: string | null = null;
    for (;;) {
      const page: { owners: string[]; next: string | null } = await ctx.runQuery(internal.adminRollups.nextOwners, { after });
      for (const owner of page.owners) {
        const snap = await ctx.runQuery(internal.adminRollups.accountSnapshot, { owner });
        accounts += 1;
        storedBytes += snap.storedBytes;
        records += snap.records;
        for (const [table, n] of Object.entries(snap.counts)) byType[table] = (byType[table] ?? 0) + n;
        const detail: Record<string, number> = {
          storedBytes: snap.storedBytes,
          aiConnections: snap.aiConnections,
          pro: snap.plan === "pro" ? 1 : 0,
        };
        if (snap.quotaBytes !== null) detail.quotaBytes = snap.quotaBytes;
        if (snap.joinedAt !== null) detail.joinedAt = snap.joinedAt;
        if (snap.lastSeenAt !== null) detail.lastSeenAt = snap.lastSeenAt;
        for (const [table, n] of Object.entries(snap.counts)) detail[`n:${table}`] = n;
        rows.push({ metric: "account", day: today, subject: owner, value: snap.records, detail });
      }
      if (!page.next) break;
      after = page.next;
    }
    rows.push({ metric: "accounts", day: today, subject: "", value: accounts });
    rows.push({ metric: "storage.bytes", day: today, subject: "", value: storedBytes });
    rows.push({ metric: "records.total", day: today, subject: "", value: records });
    for (const table of [...COUNT_TABLES, ...SUB_COUNTS.map(([name]) => name)]) rows.push({ metric: "records", day: today, subject: table, value: byType[table] ?? 0 });

    let convexBytes = 0;
    for (let cursor: string | null = null; ;) {
      const page: { bytes: number; isDone: boolean; continueCursor: string } = await ctx.runQuery(internal.adminRollups.storagePage, { cursor });
      convexBytes += page.bytes;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    let dedupeBytes = 0;
    for (let cursor: string | null = null; ;) {
      const page: { bytes: number; isDone: boolean; continueCursor: string } = await ctx.runQuery(internal.adminRollups.dedupePage, { cursor });
      dedupeBytes += page.bytes;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    rows.push({ metric: "storage.convexBytes", day: today, subject: "", value: convexBytes });
    rows.push({ metric: "storage.dedupeSavedBytes", day: today, subject: "", value: dedupeBytes });
    rows.push({ metric: "cron.adminRollup", day: today, subject: "", value: now });

    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      await ctx.runMutation(internal.adminRollups.writeRows, { rows: rows.slice(i, i + WRITE_CHUNK) });
    }
    await ctx.runMutation(internal.adminRollups.pruneExpired, { now });
    return { rows: rows.length, accounts };
  },
});
