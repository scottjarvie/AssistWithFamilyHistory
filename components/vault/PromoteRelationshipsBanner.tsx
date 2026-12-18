"use client";

import { useSyncExternalStore, useTransition } from "react";
import { Check, Undo2 } from "lucide-react";
import type { PromoteFamilyLinksResult, UndoFamilyLinksResult } from "@/app/app/people/[personId]/actions";

export type PromoteRelationshipActions = {
  promote: (personId: string, cursor?: string | null) => Promise<PromoteFamilyLinksResult>;
  undo: (personId: string, decisionIds: string[]) => Promise<UndoFamilyLinksResult>;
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

/** One click of "Accept sourced family links" and what has been undone from it. */
export type PromotionBatch = {
  id: number;
  promotedCount: number; skippedConflictCount: number; skippedUnsourcedCount: number; skippedReviewCount: number;
  interrupted: boolean;
  decisionIds: string[];
  /** Ids still accepted; the next Undo sends only these. */
  remainingIds: string[];
  undoneCount: number;
  skippedCount: number;
  /** At least one Undo attempt finished some pages. */
  undoStarted: boolean;
  error?: string;
};

/** Every click, in order, plus where "Check more links" resumes. */
export type PromotionLedger = { batches: PromotionBatch[]; hasMore: boolean; nextCursor: string | null; error?: string };
export const EMPTY_LEDGER: PromotionLedger = { batches: [], hasMore: false, nextCursor: null };

/** Add a click as a new batch; earlier batches and their Undo stay. */
export function recordPromotion(ledger: PromotionLedger, result: PromoteFamilyLinksResult): PromotionLedger {
  if (!result.ok) return { ...ledger, error: result.message };
  const id = (ledger.batches.at(-1)?.id ?? 0) + 1;
  const batch: PromotionBatch = {
    id,
    promotedCount: result.promotedCount, skippedConflictCount: result.skippedConflictCount,
    skippedUnsourcedCount: result.skippedUnsourcedCount, skippedReviewCount: result.skippedReviewCount,
    interrupted: result.interrupted, decisionIds: [...result.decisionIds], remainingIds: [...result.decisionIds],
    undoneCount: 0, skippedCount: 0, undoStarted: false,
  };
  return { batches: [...ledger.batches, batch], hasMore: result.hasMore, nextCursor: result.hasMore ? result.nextCursor : null };
}

/** Fold an Undo result into its batch, keeping counts already committed by earlier attempts. */
export function recordUndo(ledger: PromotionLedger, batchId: number, result: UndoFamilyLinksResult): PromotionLedger {
  return {
    ...ledger,
    error: undefined,
    batches: ledger.batches.map(batch => {
      if (batch.id !== batchId) return batch;
      const finished = new Set(result.completedIds);
      return {
        ...batch,
        remainingIds: result.ok ? [] : batch.remainingIds.filter(id => !finished.has(id)),
        undoneCount: batch.undoneCount + result.undoneCount,
        skippedCount: batch.skippedCount + result.skippedCount,
        undoStarted: batch.undoStarted || result.completedIds.length > 0,
        error: result.ok ? undefined : result.error,
      };
    }),
  };
}

/** The ids the next Undo of this batch should send. */
export const undoIdsFor = (batch: PromotionBatch) => batch.remainingIds;

// The ledger lives outside the component so it survives section-tab switches
// and the page refresh that follows each click. It is only written from
// click handlers, so it stays empty during server rendering.
const ledgers = new Map<string, PromotionLedger>();
const listeners = new Set<() => void>();
export const promotionLedgerStore = {
  get: (personId: string) => ledgers.get(personId) ?? EMPTY_LEDGER,
  set(personId: string, update: (ledger: PromotionLedger) => PromotionLedger) {
    ledgers.set(personId, update(promotionLedgerStore.get(personId)));
    for (const listener of listeners) listener();
  },
  reset(personId?: string) {
    if (personId) ledgers.delete(personId);
    else ledgers.clear();
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};

function BatchRow({ batch, busy, onUndo }: { batch: PromotionBatch; busy: boolean; onUndo: () => void }) {
  const fullyUndone = batch.undoStarted && batch.remainingIds.length === 0;
  const partial = batch.undoStarted && batch.remainingIds.length > 0;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1" data-promotion-batch={batch.id}>
      <p role="status" className="inline-flex min-h-11 items-center gap-1.5 text-foreground">
        {batch.promotedCount && !fullyUndone ? <Check aria-hidden="true" className="size-4 text-evidence" /> : null}
        {fullyUndone
          ? (batch.undoneCount ? `Undone. ${plural(batch.undoneCount, "link is", "links are")} back in review.` : "Nothing needed undoing.")
          : promotionSummary(batch)}
      </p>
      {partial ? <p className="text-xs text-muted-foreground">{plural(batch.undoneCount, "link", "links")} back in review so far · {batch.remainingIds.length} still accepted</p> : null}
      {batch.remainingIds.length > 0 ? (
        <button type="button" onClick={onUndo} disabled={busy} className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-medium text-primary hover:bg-muted disabled:opacity-50">
          <Undo2 aria-hidden="true" className="size-4" />{partial ? "Undo the rest" : "Undo"}
        </button>
      ) : null}
      {batch.interrupted ? <p className="w-full text-xs text-muted-foreground">The check stopped early. What was accepted can still be undone.</p> : null}
      {batch.error ? <p role="alert" className="w-full text-xs text-destructive">{batch.error}</p> : null}
    </li>
  );
}

/**
 * A calm inline bar in the family area. One click accepts the proposed family
 * links across the vault that are well supported and have no competing claim;
 * conflicts and unsourced links stay in the Queue. Every click can be undone,
 * and "Check more links" resumes where the last click stopped.
 */
export function PromoteRelationshipsBanner({ personId, pendingCount, actions }: { personId: string; pendingCount: number; actions: PromoteRelationshipActions }) {
  const [busy, startTransition] = useTransition();
  const ledger = useSyncExternalStore(promotionLedgerStore.subscribe, () => promotionLedgerStore.get(personId), () => promotionLedgerStore.get(personId));
  const { batches, hasMore, nextCursor, error } = ledger;

  if (pendingCount === 0 && !batches.length && !hasMore && !error) return null;

  const accept = (cursor: string | null) => startTransition(async () => {
    promotionLedgerStore.set(personId, current => ({ ...current, error: undefined }));
    const next = await actions.promote(personId, cursor);
    promotionLedgerStore.set(personId, current => recordPromotion(current, next));
  });
  const undo = (batch: PromotionBatch) => {
    const ids = undoIdsFor(batch);
    if (!ids.length) return;
    startTransition(async () => {
      const next = await actions.undo(personId, ids);
      promotionLedgerStore.set(personId, current => recordUndo(current, batch.id, next));
    });
  };

  return (
    <section aria-label="Accept sourced family links" data-promote-banner="" className="border-y border-border py-3 text-sm">
      {batches.length ? (
        <ol className="space-y-1">{batches.map(batch => <BatchRow key={batch.id} batch={batch} busy={busy} onUndo={() => undo(batch)} />)}</ol>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-foreground">{plural(pendingCount, "family link is", "family links are")} pending review here.</p>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              <span className="font-medium text-foreground">Works on your whole vault, not only this person.</span> It accepts proposed links that sources support with no competing claim. Conflicts and unsourced links stay in your Queue, and each run can be undone here.
            </p>
          </div>
          {pendingCount > 0 ? (
            <button type="button" onClick={() => accept(null)} disabled={busy} aria-busy={busy} className="inline-flex min-h-11 items-center rounded-md border border-edge px-3 font-medium text-foreground hover:bg-muted disabled:opacity-50">
              {busy ? "Checking sources…" : "Accept sourced family links"}
            </button>
          ) : null}
        </div>
      )}
      {batches.length ? (
        <div className="flex flex-wrap items-center gap-x-3">
          {hasMore ? (
            <button type="button" onClick={() => accept(nextCursor)} disabled={busy} aria-busy={busy} className="inline-flex min-h-11 items-center rounded-md px-2 text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-50">
              {busy ? "Checking sources…" : "Check more links"}
            </button>
          ) : null}
          <p className="w-full text-xs text-muted-foreground">Kept links wait in your Queue for review.</p>
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error}</p> : null}
    </section>
  );
}
