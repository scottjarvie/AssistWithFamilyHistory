"use client";

import { useState, useTransition } from "react";
import { Check, Undo2 } from "lucide-react";
import type { PromoteFamilyLinksResult, UndoFamilyLinksResult } from "@/app/app/people/[personId]/actions";

export type PromoteRelationshipActions = {
  promote: (personId: string) => Promise<PromoteFamilyLinksResult>;
  undo: (personId: string, decisionIdPages: string[][]) => Promise<UndoFamilyLinksResult>;
};

type Accepted = Extract<PromoteFamilyLinksResult, { ok: true }>;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "Accepted 3 sourced family links · 2 kept for review" */
export function promotionSummary(result: Pick<Accepted, "promotedCount" | "skippedConflictCount" | "skippedUnsourcedCount" | "skippedReviewCount">) {
  const kept = result.skippedConflictCount + result.skippedUnsourcedCount + result.skippedReviewCount;
  const accepted = result.promotedCount
    ? `Accepted ${plural(result.promotedCount, "sourced family link", "sourced family links")}`
    : "No links were ready to accept";
  return kept ? `${accepted} · ${kept} kept for review` : accepted;
}

/**
 * A calm inline bar in the family area. One click accepts the proposed family
 * links that are well supported and have no competing claim; conflicts and
 * unsourced links stay in the Queue. The click can be undone straight away.
 *
 * Keep it mounted in the same place even when nothing is pending: after a
 * click the page refreshes, and the result and its Undo must survive that.
 */
export function PromoteRelationshipsBanner({ personId, pendingCount, actions }: { personId: string; pendingCount: number; actions: PromoteRelationshipActions }) {
  const [busy, startTransition] = useTransition();
  const [result, setResult] = useState<Accepted | null>(null);
  const [undone, setUndone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (pendingCount === 0 && !result && undone === null && !error) return null;

  const accept = () => startTransition(async () => {
    setError(null);
    setUndone(null);
    const next = await actions.promote(personId);
    if (next.ok) setResult(next);
    else setError(next.message);
  });
  const undo = () => {
    if (!result) return;
    const pages = result.decisionIdPages;
    startTransition(async () => {
      setError(null);
      const next = await actions.undo(personId, pages);
      if (next.ok) {
        setResult(null);
        setUndone(next.undoneCount);
      } else setError(next.message);
    });
  };
  const canUndo = !!result && result.decisionIdPages.length > 0;

  return (
    <section aria-label="Accept sourced family links" data-promote-banner="" className="border-y border-border py-3 text-sm">
      {result ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p role="status" className="inline-flex min-h-11 items-center gap-1.5 text-foreground">
            {result.promotedCount ? <Check aria-hidden="true" className="size-4 text-evidence" /> : null}
            {promotionSummary(result)}
          </p>
          {canUndo ? (
            <button type="button" onClick={undo} disabled={busy} className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-medium text-primary hover:bg-muted disabled:opacity-50">
              <Undo2 aria-hidden="true" className="size-4" />Undo
            </button>
          ) : null}
          {result.hasMore && pendingCount > 0 ? (
            <button type="button" onClick={accept} disabled={busy} className="inline-flex min-h-11 items-center rounded-md px-2 text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-50">
              Check more links
            </button>
          ) : null}
          {result.interrupted ? <p className="w-full text-xs text-muted-foreground">The check stopped early. What was accepted can still be undone.</p> : null}
          <p className="w-full text-xs text-muted-foreground">Kept links wait in your Queue for review.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <div className="min-w-0 flex-1 basis-64">
            {undone !== null ? (
              <p role="status" className="text-foreground">{undone ? `Undone. ${plural(undone, "link is", "links are")} back in review.` : "Nothing needed undoing."}</p>
            ) : (
              <p className="text-foreground">{plural(pendingCount, "family link is", "family links are")} pending review here.</p>
            )}
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              Accepting checks proposed links across your vault and only accepts those well supported by sources with no competing claim. Conflicts and unsourced links stay in your Queue.
            </p>
          </div>
          {pendingCount > 0 ? (
            <button type="button" onClick={accept} disabled={busy} aria-busy={busy} className="inline-flex min-h-11 items-center rounded-md border border-border px-3 font-medium text-foreground hover:bg-muted disabled:opacity-50">
              {busy ? "Checking sources…" : "Accept sourced family links"}
            </button>
          ) : null}
        </div>
      )}
      {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error}</p> : null}
    </section>
  );
}
