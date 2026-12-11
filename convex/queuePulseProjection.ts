/**
 * Queue 2.0 pulse projection for Family History.
 *
 * Every Queue write calls `applyQueuePulseTransition` with its actual before and
 * after rows, inside the same Convex transaction, so the compact pulse is never
 * read from a stale or half-applied total. The pulse is machinery: a failure to
 * fold a transition never fails the person's write. It marks the totals as not
 * ready instead and, while a watch is running, schedules one bounded rebuild step.
 */
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { queueIdentity } from "../lib/queue/identity";
import { foldQueueTransitions, type QueueWatchItem } from "./lib/queue2Kit/projection";
import type { QueuePulse } from "./lib/queue2Kit/contract";

type QueueRow = Doc<"queueItems">;
export type PulseCounter = Doc<"queuePulseCounters">;

/** Rows one rebuild step reads. Small enough for any Queue item size. */
export const QUEUE_PULSE_BACKFILL_PAGE = 100;
/** A scheduled rebuild chain stops here; a person's next explicit prepare continues it. */
export const QUEUE_PULSE_MAX_SCHEDULED_STEPS = 200;

export function pulseCounter(db: QueryCtx["db"], owner: string): Promise<PulseCounter | null> {
  // first(), not unique(): a projection anomaly must never fail a Queue write.
  return db.query("queuePulseCounters").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).first();
}

export function counterPulse(row: PulseCounter): QueuePulse {
  return { v: 2, seq: row.seq, p: row.p, n: row.n, t: row.changedAtSec };
}

export function nowSeconds(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000);
}

function watchStatus(row: QueueRow): QueueWatchItem["status"] {
  if (row.archivedAt !== undefined) return "archived";
  const current = queueIdentity(row);
  if (current.state === "done") return row.condition === "canceled" ? "cancelled" : "answered";
  return current.state === "working" ? "working" : "waiting";
}

/**
 * Map a Queue row to the shared kit's item. Only content a watcher would act on
 * enters the revision: directive, assignment, the open question, results and
 * failures. Versions, timestamps, leases, checkpoints and retry bookkeeping are
 * deliberately absent so they never wake a watcher.
 */
export function queueWatchItem(row: QueueRow | null): QueueWatchItem | null {
  if (!row) return null;
  const current = queueIdentity(row);
  return {
    status: watchStatus(row),
    kind: row.suggestionStatus === "open" || row.suggestionStatus === "dismissed" || row.suggestionStatus === "withdrawn"
      ? "open_suggestion" : "request",
    needsInput: current.needsInput !== undefined,
    watchRevision: JSON.stringify([
      row.directive, row.requestedOutcome ?? null, row.priority, row.context, row.fromRecord ?? null,
      row.authority.actorId, row.leftForActorId ?? null, current.needsInput?.question ?? null, row.requiredAction ?? null,
      row.resultSummary ?? null, row.resultRefs ?? null, row.failureCode ?? null, row.failureSummary ?? null,
      row.canceledReason ?? null, row.lastUserResponse ?? null, row.lastReopenReason ?? null,
    ]),
  };
}

function sameWatchItem(a: QueueWatchItem | null, b: QueueWatchItem | null) {
  if (!a || !b) return a === b;
  return a.status === b.status && a.kind === b.kind && a.needsInput === b.needsInput && a.watchRevision === b.watchRevision;
}

/** Queue one bounded rebuild step for an active watch; never more than one outstanding. */
async function scheduleRebuild(ctx: MutationCtx, row: PulseCounter, nowMs: number): Promise<Partial<PulseCounter>> {
  const watching = row.watch?.status === "active" && row.watch.expiresAtMs > nowMs;
  if (!watching || row.backfillScheduledAt !== undefined) return {};
  await ctx.scheduler.runAfter(0, internal.queuePulse.backfillStep, { vaultOwnerId: row.vaultOwnerId });
  return { backfillScheduledAt: nowMs, backfillSteps: 0 };
}

/**
 * Invalidate the totals without failing the caller. The revision still advances,
 * so a watcher sees the change and a reader reports not_ready until rebuilt.
 */
export async function invalidateQueuePulse(ctx: MutationCtx, row: PulseCounter, nowMs = Date.now()) {
  const scheduled = await scheduleRebuild(ctx, row, nowMs);
  await ctx.db.patch(row._id, {
    seq: row.seq + 1, changedAtSec: Math.max(row.changedAtSec, nowSeconds(nowMs)),
    ready: false, backfill: undefined, updatedAt: nowMs, ...scheduled,
  });
}

/**
 * Fold one Queue item's transition into its owner's pulse. Call it from every
 * Queue write path with the row as read in this transaction and as finally
 * written (null for an insert's before image or a deletion's after image).
 */
export async function applyQueuePulseTransition(
  ctx: MutationCtx, owner: string, before: QueueRow | null, after: QueueRow | null,
): Promise<void> {
  const previous = queueWatchItem(before);
  const next = queueWatchItem(after);
  if (sameWatchItem(previous, next)) return;
  const row = await pulseCounter(ctx.db, owner);
  // No projection yet: the first prepare counts every item from scratch.
  if (!row) return;
  const nowMs = Date.now();
  if (!row.ready) {
    // A rebuild in progress restarts from this new revision (canPublishBackfill).
    await ctx.db.patch(row._id, { seq: row.seq + 1, changedAtSec: Math.max(row.changedAtSec, nowSeconds(nowMs)), updatedAt: nowMs });
    return;
  }
  let folded: QueuePulse;
  try {
    folded = foldQueueTransitions(counterPulse(row), [{ before: previous, after: next }], nowSeconds(nowMs));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    // The stored totals cannot be trusted. Keep the person's write; rebuild them.
    await invalidateQueuePulse(ctx, row, nowMs);
    return;
  }
  if (folded.seq === row.seq) return;
  await ctx.db.patch(row._id, { seq: folded.seq, p: folded.p, n: folded.n, changedAtSec: folded.t, updatedAt: nowMs });
}

/**
 * Stop the owner's Queue watch only when it is bound to one of these
 * connections. Called whenever a connection is revoked, paused, narrowed,
 * forgotten or otherwise changed; the read path also refuses on its own.
 */
export async function stopQueueWatchForGrants(
  ctx: MutationCtx, owner: string, grantIds: readonly Id<"mcpGrants">[],
): Promise<boolean> {
  const row = await pulseCounter(ctx.db, owner);
  if (!row?.watch || row.watch.status !== "active" || !row.watchGrantId) return false;
  if (!grantIds.some(id => id === row.watchGrantId)) return false;
  await ctx.db.patch(row._id, { watch: { ...row.watch, status: "stopped" }, updatedAt: Date.now() });
  return true;
}
