/**
 * When the website asks Convex to bind a friend or tester Pro pass given by
 * email to the signed-in account. Pure (no React, no fetch), so it is tested on
 * its own. The gate tries on the first page, again on in-app navigation and
 * when the tab comes back into view, but at most once a minute per account and
 * never while a request is still out: a pass given while someone is already
 * using the site is picked up without a reload, and nothing loops.
 */
export const PRO_PASS_CLAIM_RETRY_MS = 60_000;

export type ProPassClaimAttempt = { accountId: string; at: number };

export function shouldClaimProPass(input: {
  accountId: string;
  last: ProPassClaimAttempt | null;
  inFlight: boolean;
  now: number;
}): boolean {
  if (!input.accountId || input.inFlight) return false;
  if (!input.last || input.last.accountId !== input.accountId) return true;
  return input.now - input.last.at >= PRO_PASS_CLAIM_RETRY_MS;
}

export function readAttempt(raw: string | null, accountId: string, now: number): ProPassClaimAttempt | null {
  const at = Number(raw);
  return Number.isSafeInteger(at) && at > 0 && at <= now ? {accountId, at} : null;
}
