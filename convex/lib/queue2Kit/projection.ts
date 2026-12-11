// assist-queue2-kit-projection v1.0.0 sha256:64aebb33f574d9347e3ead88f2c877d347b42c359de93be2fd4363f513177912
// Synced from assistwithlife shared/queue2-kit/projection.ts. Do not edit here; change it upstream and re-sync.
import { assertQueueInteger, type QueuePulse } from "./contract";

export const QUEUE2_PROJECTION_VERSION = "1.0.0";

export interface QueueWatchItem {
  readonly status: "waiting" | "working" | "answered" | "archived" | "deleted" | "cancelled" | "superseded";
  readonly kind: "request" | "open_suggestion";
  readonly needsInput: boolean;
  /** Stable across retries and bookkeeping writes. Update it when watch-relevant content changes. */
  readonly watchRevision: string;
}

export interface QueueTransition {
  readonly before: QueueWatchItem | null;
  readonly after: QueueWatchItem | null;
}

type Contribution = Readonly<Pick<QueuePulse, "p" | "n">>;
const NONE: Contribution = Object.freeze({ p: 0, n: 0 });
const PENDING: Contribution = Object.freeze({ p: 1, n: 0 });
const NEEDS_INPUT: Contribution = Object.freeze({ p: 0, n: 1 });

export const EMPTY_QUEUE_PULSE: QueuePulse = Object.freeze({ v: 2, seq: 0, p: 0, n: 0, t: 0 });

function eligible(item: QueueWatchItem | null): item is QueueWatchItem {
  return item?.kind === "request" &&
    (item.status === "waiting" || item.status === "working" || item.status === "answered");
}

export function computeQueueItemContribution(item: QueueWatchItem | null): Contribution {
  if (!eligible(item)) return NONE;
  if (item.needsInput) return NEEDS_INPUT;
  return item.status === "waiting" ? PENDING : NONE;
}

function consequential(before: QueueWatchItem | null, after: QueueWatchItem | null): boolean {
  if (!eligible(before)) return eligible(after);
  if (!eligible(after)) return true;
  return before.status !== after.status || before.needsInput !== after.needsInput ||
    before.watchRevision !== after.watchRevision;
}

/**
 * Use one transition per distinct item, from the transaction's actual read to its final write.
 * Write the result in the same transaction. A transaction retry must recalculate its before images.
 */
export function foldQueueTransitions(
  current: QueuePulse, transitions: readonly QueueTransition[], committedUnixSeconds: number,
): QueuePulse {
  assertQueueInteger(current.p, "p");
  assertQueueInteger(current.n, "n");
  assertQueueInteger(current.seq, "seq");
  assertQueueInteger(current.t, "t");
  assertQueueInteger(committedUnixSeconds, "commit time");

  let removedP = 0;
  let removedN = 0;
  let addedP = 0;
  let addedN = 0;
  let changes = 0;
  for (const { before, after } of transitions) {
    if (!consequential(before, after)) continue;
    const removed = computeQueueItemContribution(before);
    const added = computeQueueItemContribution(after);
    removedP += removed.p;
    removedN += removed.n;
    addedP += added.p;
    addedN += added.n;
    changes += 1;
  }
  if (changes === 0) return current;
  if (removedP > current.p || removedN > current.n) {
    throw new RangeError("Queue projection integrity error: counter underflow");
  }
  const p = current.p - removedP + addedP;
  const n = current.n - removedN + addedN;
  const seq = current.seq + changes;
  assertQueueInteger(p, "p");
  assertQueueInteger(n, "n");
  assertQueueInteger(seq, "seq");
  return { v: 2, seq, p, n, t: Math.max(current.t, committedUnixSeconds) };
}

/** Compare inside the publishing transaction. On drift, discard the cursor and accumulated counts. */
export function canPublishBackfill(capturedRev: number, currentRev: number): boolean {
  assertQueueInteger(capturedRev, "captured revision");
  assertQueueInteger(currentRev, "current revision");
  return capturedRev === currentRev;
}
