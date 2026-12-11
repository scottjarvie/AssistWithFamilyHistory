// assist-queue2-kit-contract v1.0.0 sha256:552262acd053ddc49450a8088c5b237a6acde841c4958b110fcde0d07b8539db
// Synced from assistwithlife shared/queue2-kit/contract.ts. Do not edit here; change it upstream and re-sync.
export const QUEUE2_CONTRACT_VERSION = "1.0.0";
export const QUEUE2_PULSE_MAX_BYTES = 93;
export const QUEUE2_PULSE_CACHE_CONTROL = "private, no-store";
export const QUEUE2_PULSE_ERRORS = [
  "not_ready", "unauthorized", "stopped", "expired", "lane_unavailable",
] as const;

export type QueuePulseError = typeof QUEUE2_PULSE_ERRORS[number];

export interface QueuePulse {
  readonly v: 2;
  readonly seq: number;
  readonly p: number;
  readonly n: number;
  readonly t: number;
}

export const QUEUE2_WATCH_MINUTES = [15, 30] as const;
export type QueueWatchMinutes = typeof QUEUE2_WATCH_MINUTES[number];
export const QUEUE2_WATCH_BACKOFF_SECONDS = [15, 30, 60] as const;
export const QUEUE2_WATCH_MAX_CALLS = { 15: 60, 30: 120 } as const;

export const QUEUE2_PULSE_TOOL = {
  name: "queue_pulse",
  description: "Read counts and the revision for your active Queue watch.",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  mutations: 0,
} as const;

export function assertQueueInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Queue ${field} must be a non-negative safe integer`);
  }
}

/** Iterate Unicode code points, with lone surrogates counted as UTF-8 replacement characters. */
export function assertQueuePulseByteCeiling(value: string): void {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (bytes > QUEUE2_PULSE_MAX_BYTES) throw new RangeError("Queue pulse exceeds 93 UTF-8 bytes");
  }
}

/** Four validated decimal integers and fixed ASCII syntax bound every result to 93 bytes. */
export function serializeQueuePulse({ v, seq, p, n, t }: QueuePulse): string {
  if (v !== 2) throw new RangeError("Queue pulse version must be 2");
  assertQueueInteger(seq, "seq");
  assertQueueInteger(p, "p");
  assertQueueInteger(n, "n");
  assertQueueInteger(t, "t");
  return `{"v":2,"seq":${seq},"p":${p},"n":${n},"t":${t}}`;
}

export function assertQueueWatchMinutes(minutes: number): asserts minutes is QueueWatchMinutes {
  if (minutes !== 15 && minutes !== 30) throw new RangeError("Queue watch must be 15 or 30 minutes");
}

/** siteName comes from public site configuration. No user data is needed to build the handoff. */
export function buildQueueWatchPrompt(siteName: string, minutes: QueueWatchMinutes): string {
  assertQueueWatchMinutes(minutes);
  if (!/^[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+)*$/.test(siteName) || siteName.length > 64) {
    throw new RangeError("Queue watch needs a public site name");
  }
  return `Watch my ${siteName} Queue for the next ${minutes} minutes using queue_pulse through my existing connection. Tell me when the counts or revision change. Start at 15 seconds between reads, back off to 30 then 60 seconds if unchanged, and reset to 15 seconds on change. Stop when I ask, the watch ends or becomes unavailable, or after ${QUEUE2_WATCH_MAX_CALLS[minutes]} calls, whichever comes first.`;
}
