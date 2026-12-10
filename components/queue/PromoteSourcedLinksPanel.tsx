"use client";

import { useState } from "react";
import { HelpToggle, TrustGlyph, TrustMark } from "@/components/design";
import { Button } from "@/components/ui/button";
import type { SourcedLinkPromotionResult } from "@/app/app/queue/actions";

export type SourcedLinkPromotionActions = {
  promote: (input: { cursor?: string | null }) => Promise<SourcedLinkPromotionResult>;
  undo: (input: { decisionIds: string[] }) => Promise<{ undoneCount: number }>;
};

/** One click of promotions, kept so the person can undo exactly that click. */
export type PromotionLedgerEntry = {
  id: number;
  promotedCount: number;
  skippedConflictCount: number;
  skippedUnsourcedCount: number;
  skippedReviewCount: number;
  decisionIdPages: string[][];
  undone: boolean;
};

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** Plain-language summary of one click. Never mentions a count that is zero, and never prints NaN. */
export function promotionSummary(entry: Pick<PromotionLedgerEntry, "promotedCount" | "skippedConflictCount" | "skippedUnsourcedCount" | "skippedReviewCount">): string {
  const safe = (value: number) => Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  const promoted = safe(entry.promotedCount);
  const kept = [
    [safe(entry.skippedConflictCount), "with competing claims"],
    [safe(entry.skippedUnsourcedCount), "without a linked source"],
    [safe(entry.skippedReviewCount), "that need a closer look"],
  ].filter(([count]) => Number(count) > 0).map(([count, why]) => `${plural(Number(count), "link")} ${why}`);
  const head = promoted ? `Accepted ${plural(promoted, "sourced family link")}.` : "No sourced family links were ready to accept.";
  return kept.length ? `${head} Kept for you: ${kept.join(", ")}.` : head;
}

/**
 * Calm, owner-triggered acceptance of family links already backed by linked,
 * confident sources. Conflicts, unsourced or low-confidence links, merges and
 * publishing are never touched here: they stay human decisions.
 */
export function PromoteSourcedLinksPanel({ actions, initialLedger = [], onChanged }: { actions?: SourcedLinkPromotionActions; initialLedger?: PromotionLedgerEntry[]; /** Called after a promotion or Undo changed links, so the decision list can reload. */ onChanged?: () => void }) {
  const [ledger, setLedger] = useState<PromotionLedgerEntry[]>(initialLedger);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState<"promote" | number | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const disabled = !actions || busy !== null;

  async function promote() {
    if (!actions) return;
    setBusy("promote");
    setError("");
    setStatus("");
    try {
      const result = await actions.promote({ cursor });
      const entry: PromotionLedgerEntry = {
        id: (ledger[0]?.id ?? 0) + 1, promotedCount: result.promotedCount, skippedConflictCount: result.skippedConflictCount,
        skippedUnsourcedCount: result.skippedUnsourcedCount, skippedReviewCount: result.skippedReviewCount,
        decisionIdPages: result.decisionIdPages, undone: false,
      };
      setLedger(current => [entry, ...current].slice(0, 6));
      setCursor(result.hasMore ? result.nextCursor : null);
      setStatus(promotionSummary(entry) + (result.interrupted ? " The run stopped early; continue to pick up where it left off." : result.hasMore ? " More proposed links remain; continue when ready." : ""));
      if (result.promotedCount > 0) onChanged?.();
    } catch {
      setError("Sourced links could not be accepted. Nothing else changed; try again.");
    } finally {
      setBusy(null);
    }
  }

  async function undo(entry: PromotionLedgerEntry) {
    if (!actions) return;
    setBusy(entry.id);
    setError("");
    setStatus("");
    try {
      const { undoneCount } = await actions.undo({ decisionIds: entry.decisionIdPages.flat() });
      setLedger(current => current.map(row => row.id === entry.id ? { ...row, undone: true } : row));
      setCursor(null);
      if (undoneCount > 0) onChanged?.();
      const total = entry.decisionIdPages.flat().length;
      setStatus(undoneCount === total
        ? `Undone. ${plural(undoneCount, "link")} returned to Needs your decision.`
        : `Undone where possible: ${plural(undoneCount, "link")} returned. ${plural(total - undoneCount, "link")} changed since and stayed as they are.`);
    } catch {
      setError("Undo could not finish. Reload the Queue and try again.");
    } finally {
      setBusy(null);
    }
  }

  return <section aria-labelledby="promote-sourced-links" className="border-y border-border-subtle py-4">
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 max-w-2xl">
        <div className="flex items-center gap-2">
          <TrustMark status="sourced" label="Sourced family links" />
          <h3 id="promote-sourced-links" className="font-display text-xl font-semibold text-foreground">Accept sourced family links</h3>
          <HelpToggle label="What gets accepted" title="What this accepts">
            <p>Only proposed parent, child and partner links that already cite confident, linked sources.</p>
            <p>Competing claims, unsourced or low-confidence links, possible merges and publishing always wait for you.</p>
            <p>Each click is recorded below with a one-step Undo.</p>
          </HelpToggle>
        </div>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          One click accepts proposed links your sources already support. Links with <span className="whitespace-nowrap"><TrustGlyph status="conflict" className="mr-0.5 inline size-3.5 align-[-2px]" />competing claims</span> or <span className="whitespace-nowrap"><TrustGlyph status="unsourced" className="mr-0.5 inline size-3.5 align-[-2px]" />no source yet</span> stay here for your decision.
        </p>
      </div>
      <Button className="min-h-11 shrink-0" disabled={disabled} onClick={() => void promote()}>
        {busy === "promote" ? "Accepting…" : cursor ? "Continue accepting sourced links" : "Accept sourced links"}
      </Button>
    </div>
    {status ? <p role="status" className="mt-3 text-sm text-foreground">{status}</p> : null}
    {error ? <p role="alert" className="mt-3 text-sm text-red-pencil">{error}</p> : null}
    {ledger.length ? <ol aria-label="Accepted sourced links this session" className="mt-3 divide-y divide-border-subtle border-t border-border-subtle">
      {ledger.map(entry => {
        const total = entry.decisionIdPages.flat().length;
        return <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
          <span className="min-w-0 text-muted-foreground">{entry.undone ? `Undone · ${promotionSummary(entry)}` : promotionSummary(entry)}</span>
          {total > 0 && !entry.undone ? <Button variant="ghost" className="min-h-11 px-3 text-primary" disabled={disabled}
            aria-label={`Undo accepting ${plural(total, "sourced family link")}`} onClick={() => void undo(entry)}>
            {busy === entry.id ? "Undoing…" : "Undo"}
          </Button> : null}
        </li>;
      })}
    </ol> : null}
  </section>;
}
