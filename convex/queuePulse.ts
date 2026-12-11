/**
 * Queue 2.0 pulse reads and the owner-controlled Queue watch.
 *
 * Reads never write, touch a connection or schedule anything: the MCP read is
 * an internal query, and the website read is an action whose only Convex call
 * is an internal query. A watch is bound to exactly one AI connection
 * the person chose; only that connection's own client can read its pulse, and
 * any change to that connection ends the watch.
 */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  action, internalMutation, internalQuery, mutation, type ActionCtx, type MutationCtx, type QueryCtx,
} from "./_generated/server";
import {
  authorizeTenantAction, authorizeTenantMutation, requireWebsitePerson, type TenantAccessDecision, type TrustBoundaryShadowEntry,
} from "./access";
import { queueWatchAuthority, queueWatchCandidates } from "./mcpGrants";
import { effectiveScopes } from "../lib/mcp/grantDefaults";
import { queuePulseFailure, settleQueuePulseReply, validQueueWatchHandle, type QueuePulseReply } from "../lib/queue/pulseWire";
import { canPublishBackfill, computeQueueItemContribution } from "./lib/queue2Kit/projection";
import {
  activateQueueWatch, expireQueueWatch, IDLE_QUEUE_WATCH, openQueueWatch, queueWatchReadError,
  stopQueueWatch, type QueueWatch,
} from "./lib/queue2Kit/watch";
import {
  collapsePulseCounters, counterPulse, highestWatchGeneration, nowSeconds, pulseCounterRows, queueWatchItem,
  readPulseCounter, QUEUE_PULSE_BACKFILL_PAGE, QUEUE_PULSE_MAX_SCHEDULED_STEPS, type PulseCounter,
} from "./queuePulseProjection";

type Grant = Doc<"mcpGrants">;
const fail = queuePulseFailure;
const OP_KEY = /^[A-Za-z0-9_-]{8,100}$/;

/** The pulse totals cover the whole Queue, so only a whole-Queue reader may watch them. */
export function coversWholeQueue(grant: Grant): boolean {
  return effectiveScopes(grant).includes("family_history:queue:read")
    && grant.boundary.kind === "whole_workspace"
    && !(grant.boundary.queueItemIds?.length);
}

/** The website person's own vault from the repo's tenant guard decision. */
function allowedOwner(decision: TenantAccessDecision): string {
  if (!decision.allowed) throw new Error(`Trust boundary denied: ${decision.reason ?? "missing_identity"}`);
  return decision.owner;
}

type ShadowRecorder = (entry: TrustBoundaryShadowEntry) => Promise<unknown>;

/**
 * The pulse read must stay zero-write in every trust-boundary mode, so a
 * shadow denial there goes to the function log instead of the audit table.
 */
const logShadowDenial: ShadowRecorder = async entry => {
  console.warn("Trust boundary shadow denial", entry);
};

async function websiteActionOwner(
  ctx: ActionCtx, functionName: string, suppliedOwner: string,
  recordShadowEntry: ShadowRecorder = entry => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry),
): Promise<string> {
  await requireWebsitePerson(ctx);
  return allowedOwner(await authorizeTenantAction(ctx, functionName, suppliedOwner, recordShadowEntry));
}

/** Whether the connection a stored lease was started for still authorizes it unchanged. */
async function boundConnection(ctx: QueryCtx | MutationCtx, row: PulseCounter, nowMs: number) {
  if (!row.watchGrantId) return { grant: null, error: "stopped" as const };
  const grant = await queueWatchAuthority(ctx, row.vaultOwnerId, row.watchGrantId, nowMs);
  if (!grant || grant.clientId !== row.watchClientId || grant.issuer !== row.watchIssuer) {
    return { grant: null, error: "stopped" as const };
  }
  if (!coversWholeQueue(grant)) return { grant, error: "lane_unavailable" as const };
  if ((grant.revision ?? 0) !== row.watchGrantRevision) return { grant, error: "stopped" as const };
  return { grant, error: null };
}

function readLease(row: PulseCounter | null, nowMs: number, handle?: string): QueuePulseReply {
  if (!row?.watch) return fail(row && !row.ready ? "not_ready" : "stopped");
  const error = queueWatchReadError(row.watch, handle ?? row.watch.handle, nowMs, true, true);
  if (error) return fail(error);
  // A stored total the kit cannot serialize is never sent: it reads as not ready.
  return row.ready ? settleQueuePulseReply({ ok: true, pulse: counterPulse(row) }) : fail("not_ready");
}

/** Website-session read. One internal query, zero writes; the bound connection is rechecked every time. */
export const readForWebsite = action({
  args: { vaultOwnerId: v.string(), handle: v.optional(v.string()) },
  handler: async (ctx, { vaultOwnerId, handle }): Promise<QueuePulseReply> => {
    let owner: string;
    try {
      owner = await websiteActionOwner(ctx, "queuePulse.readForWebsite", vaultOwnerId, logShadowDenial);
    } catch {
      return fail("unauthorized");
    }
    if (handle !== undefined && !validQueueWatchHandle(handle)) return fail("stopped");
    return ctx.runQuery(internal.queuePulse.readOwnerLease, { vaultOwnerId: owner, ...(handle === undefined ? {} : { handle }) });
  },
});

/** The owner's own lease, already authorized by the caller. */
export const readOwnerLease = internalQuery({
  args: { vaultOwnerId: v.string(), handle: v.optional(v.string()) },
  handler: async (ctx, { vaultOwnerId: owner, handle }): Promise<QueuePulseReply> => {
    const nowMs = Date.now();
    const read = await readPulseCounter(ctx.db, owner);
    if (read.status === "duplicate") return fail("not_ready");
    const row = read.status === "ok" ? read.row : null;
    if (row?.watch && expireQueueWatch(row.watch, nowMs).status === "active") {
      const bound = await boundConnection(ctx, row, nowMs);
      if (bound.error) return fail(bound.error);
    }
    return readLease(row, nowMs, handle);
  },
});

/**
 * Verified OAuth identity and trusted time come from the HTTP action. Fails
 * closed unless this exact connection and client started the watch.
 */
export const readForMcp = internalQuery({
  args: {
    vaultOwnerId: v.string(), grantId: v.string(), clientId: v.string(), issuer: v.string(),
    nowMs: v.number(), handle: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<QueuePulseReply> => {
    const owner = args.vaultOwnerId.trim();
    const grantId = ctx.db.normalizeId("mcpGrants", args.grantId);
    if (!owner || !grantId || !args.clientId.trim() || !args.issuer.trim()) return fail("unauthorized");
    // The caller cannot backdate a lease: Convex's own clock is the floor.
    const nowMs = Math.max(Number.isSafeInteger(args.nowMs) ? args.nowMs : 0, Date.now());
    const grant = await queueWatchAuthority(ctx, owner, grantId, nowMs);
    if (!grant || grant.clientId !== args.clientId || grant.issuer !== args.issuer) return fail("unauthorized");
    if (!coversWholeQueue(grant)) return fail("lane_unavailable");
    // Authority is settled first, so a malformed handle never masks a refusal.
    if (args.handle !== undefined && !validQueueWatchHandle(args.handle)) return fail("stopped");
    const read = await readPulseCounter(ctx.db, owner);
    if (read.status === "duplicate") return fail("not_ready");
    const row = read.status === "ok" ? read.row : null;
    if (!row || row.watchGrantId !== args.grantId || row.watchClientId !== args.clientId) return fail("stopped");
    if (row.watchIssuer !== grant.issuer || row.watchGrantRevision !== (grant.revision ?? 0)) return fail("stopped");
    return readLease(row, nowMs, args.handle);
  },
});

/** One bounded page of the from-scratch recount. Publishes only if the revision held. */
async function rebuildPage(ctx: MutationCtx, owner: string): Promise<{ ready: boolean }> {
  const nowMs = Date.now();
  // Duplicates collapse into one invalidated row before anything is counted.
  let row = await collapsePulseCounters(ctx, owner, nowMs);
  if (row?.ready) return { ready: true };
  if (!row) {
    const id = await ctx.db.insert("queuePulseCounters", {
      vaultOwnerId: owner, seq: 0, p: 0, n: 0, changedAtSec: nowSeconds(nowMs), ready: false, updatedAt: nowMs,
    });
    row = (await ctx.db.get(id))!;
  }
  // A Queue write since the last page advanced seq: discard the partial totals.
  const build = row.backfill && canPublishBackfill(row.backfill.seq, row.seq) ? row.backfill : undefined;
  const page = await ctx.db.query("queueItems").withIndex("by_owner", q => q.eq("vaultOwnerId", owner))
    .paginate({ cursor: build?.cursor ?? null, numItems: QUEUE_PULSE_BACKFILL_PAGE });
  let p = build?.p ?? 0;
  let n = build?.n ?? 0;
  for (const item of page.page) {
    const contribution = computeQueueItemContribution(queueWatchItem(item));
    p += contribution.p;
    n += contribution.n;
  }
  // The counter read and this publish share one transaction, so a concurrent
  // Queue write forces a retry against its new revision.
  if (page.isDone) {
    await ctx.db.patch(row._id, { ready: true, p, n, backfill: undefined, updatedAt: nowMs });
    return { ready: true };
  }
  await ctx.db.patch(row._id, { backfill: { seq: row.seq, cursor: page.continueCursor, p, n }, updatedAt: nowMs });
  return { ready: false };
}

/** An explicit setup call from the website advances one owner-scoped page. */
export const prepare = mutation({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, { vaultOwnerId }): Promise<{ ready: boolean }> => {
    await requireWebsitePerson(ctx);
    const owner = allowedOwner(await authorizeTenantMutation(ctx, "queuePulse.prepare", vaultOwnerId));
    return rebuildPage(ctx, owner);
  },
});

/**
 * Scheduled after a projection integrity failure while a watch is running.
 * One step at a time, bounded; it stops once ready, the watch ends, or the cap.
 */
export const backfillStep = internalMutation({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, { vaultOwnerId }) => {
    const read = await readPulseCounter(ctx.db, vaultOwnerId);
    if (read.status === "missing") return { ready: false, scheduled: false };
    if (read.status === "duplicate") {
      // Collapsing stops every watch, so the chain ends here; the next prepare recounts.
      await collapsePulseCounters(ctx, vaultOwnerId);
      return { ready: false, scheduled: false };
    }
    const row = read.row;
    const nowMs = Date.now();
    const watching = row.watch?.status === "active" && row.watch.expiresAtMs > nowMs;
    if (row.ready || !watching) {
      if (row.backfillScheduledAt !== undefined) await ctx.db.patch(row._id, { backfillScheduledAt: undefined, backfillSteps: undefined });
      return { ready: row.ready, scheduled: false };
    }
    const { ready } = await rebuildPage(ctx, vaultOwnerId);
    const steps = (row.backfillSteps ?? 0) + 1;
    if (!ready && steps < QUEUE_PULSE_MAX_SCHEDULED_STEPS) {
      await ctx.scheduler.runAfter(0, internal.queuePulse.backfillStep, { vaultOwnerId });
      await ctx.db.patch(row._id, { backfillScheduledAt: nowMs, backfillSteps: steps });
      return { ready, scheduled: true };
    }
    await ctx.db.patch(row._id, { backfillScheduledAt: undefined, backfillSteps: undefined });
    return { ready, scheduled: false };
  },
});

/** The stored lease as the person should see it right now. */
async function currentLease(ctx: QueryCtx | MutationCtx, row: PulseCounter | null, nowMs: number): Promise<QueueWatch> {
  if (!row?.watch) return IDLE_QUEUE_WATCH;
  const watch = expireQueueWatch(row.watch, nowMs);
  if (watch.status !== "active") return watch;
  return (await boundConnection(ctx, row, nowMs)).error ? { ...watch, status: "stopped" } : watch;
}

function connectionChoice(grant: Grant) {
  return { grantId: grant._id, label: grant.label };
}

/** The Watch my queue dialog: eligible connections and the current lease, on demand. */
export const watchOptions = action({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, { vaultOwnerId }): Promise<WatchOptions> => ctx.runQuery(internal.queuePulse.ownerWatchOptions, {
    vaultOwnerId: await websiteActionOwner(ctx, "queuePulse.watchOptions", vaultOwnerId),
  }),
});

type WatchOptions = {
  ready: boolean;
  generation: number;
  active: { handle: string; expiresAtMs: number; minutes: 15 | 30; grantId: Id<"mcpGrants"> } | null;
  connections: { grantId: Id<"mcpGrants">; label: string }[];
};

export const ownerWatchOptions = internalQuery({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, { vaultOwnerId: owner }): Promise<WatchOptions> => {
    const nowMs = Date.now();
    const [rows, candidates] = await Promise.all([pulseCounterRows(ctx.db, owner), queueWatchCandidates(ctx, owner, nowMs)]);
    const connections = candidates.filter(coversWholeQueue).map(connectionChoice);
    // Duplicates are not ready and hold no lease; report the generation their collapse keeps.
    if (rows.length > 1) return { ready: false, generation: highestWatchGeneration(rows), active: null, connections };
    const row = rows[0] ?? null;
    const watch = await currentLease(ctx, row, nowMs);
    return {
      ready: row?.ready === true,
      generation: watch.generation,
      active: watch.status === "active" && row?.watchGrantId ? {
        handle: watch.handle, expiresAtMs: watch.expiresAtMs, minutes: watch.minutes, grantId: row.watchGrantId,
      } : null,
      connections,
    };
  },
});

type StartRefusal = "invalid" | "no_connection" | "choose_connection" | "connection_unavailable" | "not_ready" | "stale";
type StartResult =
  | { ok: true; handle: string; expiresAtMs: number; minutes: 15 | 30; grantId: Id<"mcpGrants">; label: string }
  | { ok: false; reason: StartRefusal };

/**
 * Start (or explicitly renew) a 15- or 30-minute watch bound to one connection.
 * One eligible connection binds automatically; several require the person's
 * choice; none refuses. Retries with the same opKey return the same lease.
 */
export const startWatch = mutation({
  args: {
    vaultOwnerId: v.string(),
    minutes: v.union(v.literal(15), v.literal(30)), opKey: v.string(), expectedGeneration: v.number(),
    grantId: v.optional(v.id("mcpGrants")), renewHandle: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<StartResult> => {
    await requireWebsitePerson(ctx);
    const owner = allowedOwner(await authorizeTenantMutation(ctx, "queuePulse.startWatch", args.vaultOwnerId));
    if (!OP_KEY.test(args.opKey) || !Number.isSafeInteger(args.expectedGeneration) || args.expectedGeneration < 0
      || (args.renewHandle !== undefined && !validQueueWatchHandle(args.renewHandle))) return { ok: false, reason: "invalid" };
    const nowMs = Date.now();
    const candidates = (await queueWatchCandidates(ctx, owner, nowMs)).filter(coversWholeQueue);
    let grant: Grant | undefined;
    if (args.grantId) grant = candidates.find(candidate => candidate._id === args.grantId);
    else if (candidates.length === 1) grant = candidates[0];
    else return { ok: false, reason: candidates.length ? "choose_connection" : "no_connection" };
    if (!grant) return { ok: false, reason: "connection_unavailable" };

    const read = await readPulseCounter(ctx.db, owner);
    if (read.status !== "ok" || !read.row.ready) return { ok: false, reason: "not_ready" };
    const row = read.row;
    const previous = await currentLease(ctx, row, nowMs);
    if (previous.status !== "idle" && previous.opKey === args.opKey) {
      if (previous.status === "active" && previous.generation === args.expectedGeneration + 1
        && previous.minutes === args.minutes && row.watchGrantId === grant._id) {
        return { ok: true, handle: previous.handle, expiresAtMs: previous.expiresAtMs, minutes: previous.minutes, grantId: grant._id, label: grant.label };
      }
      return { ok: false, reason: "stale" };
    }
    const opened = openQueueWatch(previous, {
      opKey: args.opKey, expectedGeneration: args.expectedGeneration, handle: crypto.randomUUID(), minutes: args.minutes,
      renewHandle: previous.status === "active" ? args.renewHandle : undefined,
    }, nowMs, true);
    if (opened.status !== "pending" || opened === previous) return { ok: false, reason: "stale" };
    const active = activateQueueWatch(opened, opened.handle, nowMs, true);
    if (active.status !== "active") return { ok: false, reason: "stale" };
    await ctx.db.patch(row._id, {
      watch: {
        status: "active", generation: active.generation, opKey: active.opKey, handle: active.handle,
        minutes: active.minutes, expiresAtMs: active.expiresAtMs,
      },
      watchGrantId: grant._id, watchClientId: grant.clientId, watchIssuer: grant.issuer,
      watchGrantRevision: grant.revision ?? 0, updatedAt: nowMs,
    });
    return { ok: true, handle: active.handle, expiresAtMs: active.expiresAtMs, minutes: active.minutes, grantId: grant._id, label: grant.label };
  },
});

/** Stop this handle, or the person's current watch on sign-out. */
export const stopWatch = mutation({
  args: { vaultOwnerId: v.string(), handle: v.optional(v.string()) },
  handler: async (ctx, { vaultOwnerId, handle }) => {
    await requireWebsitePerson(ctx);
    const owner = allowedOwner(await authorizeTenantMutation(ctx, "queuePulse.stopWatch", vaultOwnerId));
    const nowMs = Date.now();
    let stopped = false;
    // Every matching row, so a duplicate can never keep a watch alive.
    for (const row of await pulseCounterRows(ctx.db, owner)) {
      const watch = row.watch;
      if (!watch || (handle !== undefined && watch.handle !== handle)) continue;
      const next = stopQueueWatch(watch, watch.handle, nowMs);
      if (next.status === "stopped" && watch.status !== "stopped") {
        await ctx.db.patch(row._id, { watch: { ...watch, status: "stopped" }, updatedAt: nowMs });
      }
      stopped ||= next.status === "stopped" || next.status === "expired";
    }
    return { stopped };
  },
});
