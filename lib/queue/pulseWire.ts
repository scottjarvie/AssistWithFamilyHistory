/**
 * The compact Queue pulse on the wire, shared by the website route, the MCP
 * transport and Convex. Success is the shared kit's literal serialization;
 * errors are `{"v":2,"error":"<code>"}`. Both stay under the 93-byte ceiling.
 */
import {
  assertQueuePulseByteCeiling, QUEUE2_PULSE_ERRORS, serializeQueuePulse,
  type QueuePulse, type QueuePulseError,
} from "../../convex/lib/queue2Kit/contract";

export type QueuePulseReply = { ok: true; pulse: QueuePulse } | { ok: false; error: QueuePulseError };

export const QUEUE_PULSE_HTTP_STATUS: Readonly<Record<QueuePulseError, number>> = Object.freeze({
  unauthorized: 401, lane_unavailable: 403, not_ready: 409, stopped: 410, expired: 410,
});

export function queuePulseFailure(error: QueuePulseError): QueuePulseReply {
  return { ok: false, error };
}

export function isQueuePulseError(value: unknown): value is QueuePulseError {
  return typeof value === "string" && (QUEUE2_PULSE_ERRORS as readonly string[]).includes(value);
}

const NOT_READY_BODY = '{"v":2,"error":"not_ready"}';

/**
 * A reply that is safe to send: a pulse the kit refuses to serialize (a value
 * out of range, or over the byte ceiling) becomes not_ready, so a success is
 * never sent with an error body or an error flag that disagrees with it.
 */
export function settleQueuePulseReply(reply: QueuePulseReply): QueuePulseReply {
  if (!reply.ok) return isQueuePulseError(reply.error) ? reply : queuePulseFailure("not_ready");
  try {
    assertQueuePulseByteCeiling(serializeQueuePulse(reply.pulse));
    return reply;
  } catch {
    return queuePulseFailure("not_ready");
  }
}

/** The exact body for a reply. It never throws: anything unsendable collapses to not_ready. */
export function queuePulseBody(reply: QueuePulseReply): string {
  try {
    const body = reply.ok
      ? serializeQueuePulse(reply.pulse)
      : `{"v":2,"error":"${isQueuePulseError(reply.error) ? reply.error : "not_ready"}"}`;
    assertQueuePulseByteCeiling(body);
    return body;
  } catch {
    return NOT_READY_BODY;
  }
}

/** A watch handle is an opaque lease id; anything longer is never one of ours. */
export function validQueueWatchHandle(handle: unknown): handle is string {
  return typeof handle === "string" && handle.length > 0 && handle.length <= 100;
}
