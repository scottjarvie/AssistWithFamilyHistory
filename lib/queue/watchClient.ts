import type { QueueWatchMinutes } from "@/components/queue2Kit/contract";

export type QueueWatchConnection = { grantId: string; label: string };
export type QueueWatchOptions = {
  ready: boolean;
  generation: number;
  active: { handle: string; expiresAtMs: number; minutes: QueueWatchMinutes; grantId: string } | null;
  connections: QueueWatchConnection[];
};
export type QueueWatchStart =
  | { ok: true; handle: string; expiresAtMs: number; minutes: QueueWatchMinutes; grantId: string; label: string }
  | { ok: false; reason: string };

const ROUTE = "/api/queue/watch";

export async function readQueueWatchOptions(): Promise<QueueWatchOptions> {
  const response = await fetch(ROUTE, { cache: "no-store" });
  if (!response.ok) throw new Error("Queue watch options unavailable");
  return response.json() as Promise<QueueWatchOptions>;
}

export async function startQueueWatch(input: {
  minutes: QueueWatchMinutes; opKey: string; expectedGeneration: number; grantId?: string; renewHandle?: string;
}): Promise<QueueWatchStart> {
  const response = await fetch(ROUTE, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  });
  const body = await response.json().catch(() => null) as QueueWatchStart | null;
  return body && typeof body === "object" && "ok" in body ? body : { ok: false, reason: "unavailable" };
}

/** Stops the watch. With no handle it stops whatever watch is running (sign-out). */
export async function stopQueueWatch(handle?: string): Promise<boolean> {
  const response = await fetch(ROUTE, {
    method: "DELETE", headers: { "content-type": "application/json" },
    body: JSON.stringify(handle ? { handle } : {}), keepalive: true,
  });
  const body = await response.json().catch(() => null) as { stopped?: boolean } | null;
  return body?.stopped === true;
}

/**
 * Sign-out stops any active watch first. It never blocks sign-out for long:
 * a failure or a slow network simply lets the session end.
 */
export async function stopQueueWatchBeforeSignOut(timeoutMs = 1500): Promise<void> {
  await Promise.race([
    stopQueueWatch().catch(() => undefined),
    new Promise(resolve => setTimeout(resolve, timeoutMs)),
  ]);
}
