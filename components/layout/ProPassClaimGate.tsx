"use client";

/**
 * Friend and tester Pro pass claim, once per page load for the signed-in owner.
 *
 * A pass given by email before someone signed up turns on when they sign in with
 * that verified email. This asks the server to bind it to their account, so the
 * AI connection and background work see it too. Convex decides everything from
 * the person's own sign-in; the browser sends nothing but the request.
 *
 * Silent: nothing to show on the common "no pass" path, and a failure simply
 * tries again on the next page load. A module-level account key keeps a
 * strict-mode double mount from sending twice. No timers.
 */
import { useEffect } from "react";

let claimedFor: string | null = null;

export function ProPassClaimGate({ accountId }: { accountId: string }) {
  useEffect(() => {
    if (!accountId || claimedFor === accountId) return;
    claimedFor = accountId;
    void fetch("/api/usage-limits/claim-pro-pass", { method: "POST", cache: "no-store" }).catch(() => {
      claimedFor = null;
    });
  }, [accountId]);
  return null;
}
