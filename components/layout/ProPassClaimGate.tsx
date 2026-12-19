"use client";

/**
 * Friend and tester Pro pass claim for the signed-in owner.
 *
 * A pass given by email before someone signed up turns on once Clerk's signed
 * account events show their account holds that verified address (the webhook
 * binds it then). This asks the server to bind any such pass that is still
 * unbound, checked against those same Clerk events, so the AI connection and
 * background work see it too. The browser sends nothing but the request.
 *
 * Tries on the first page, then again on in-app navigation and when the tab
 * comes back into view, at most once a minute per account (see
 * lib/proPasses/claimGate.ts), so a pass given while the person is already on
 * the site is picked up without a reload. Module-level state keeps a
 * strict-mode double mount from sending twice. Silent, and no timers.
 */
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { readAttempt, shouldClaimProPass, type ProPassClaimAttempt } from "@/lib/proPasses/claimGate";

let lastAttempt: ProPassClaimAttempt | null = null;
let inFlight = false;

function tryClaim(accountId: string) {
  const now = Date.now();
  const key = "awf.pass-check." + accountId;
  let last = lastAttempt;
  try {
    last = readAttempt(sessionStorage.getItem(key), accountId, now) ?? last;
  } catch { /* Storage may be disabled. Keep the in-memory throttle. */ }
  if (!shouldClaimProPass({ accountId, last, inFlight, now })) return;
  lastAttempt = { accountId, at: now };
  try { sessionStorage.setItem(key, String(now)); } catch { /* Memory only. */ }
  inFlight = true;
  void fetch("/api/usage-limits/claim-pro-pass", { method: "POST", cache: "no-store" })
    .catch(() => undefined) // The next navigation or return to the tab tries again.
    .finally(() => {
      inFlight = false;
    });
}

export function ProPassClaimGate({ accountId }: { accountId: string }) {
  const pathname = usePathname();

  useEffect(() => {
    if (accountId) tryClaim(accountId);
  }, [accountId, pathname]);

  useEffect(() => {
    if (!accountId) return;
    const onReturn = () => {
      if (document.visibilityState === "visible") tryClaim(accountId);
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [accountId]);

  return null;
}
