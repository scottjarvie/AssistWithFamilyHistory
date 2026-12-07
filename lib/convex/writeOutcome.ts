import { ConvexError } from "convex/values";

/**
 * What a website write route may truthfully tell the browser after a failure.
 *
 * - `not_saved`: the write provably did not commit. Either the route never sent
 *   the mutation (bad input, sign-in, client setup), or the mutation ran and
 *   refused. Convex mutations are transactions, so a deliberate refusal rolls
 *   back every write it made.
 * - `unknown`: the mutation was sent and the route cannot tell whether it
 *   committed. A lost connection, a timeout, a gateway error or a redacted
 *   production "Server Error" all look like this. The browser must not say
 *   nothing was saved, and a retry must reuse the same idempotency key.
 */
export type WriteOutcome = "not_saved" | "unknown";

export function classifyConvexWriteFailure(
  error: unknown,
  { sent, knownRefusals = [] }: { sent: boolean; knownRefusals?: readonly string[] },
): WriteOutcome {
  if (!sent) return "not_saved";
  if (error instanceof ConvexError) return "not_saved";
  const message = error instanceof Error ? error.message : "";
  // Rejected before the handler ran: bad arguments or a function this
  // deployment does not have.
  if (/\bArgumentValidationError\b|Could not find (public )?function/.test(message)) return "not_saved";
  if (knownRefusals.some((refusal) => message.includes(refusal))) return "not_saved";
  return "unknown";
}
