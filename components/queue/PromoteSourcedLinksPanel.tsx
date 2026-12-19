"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { TrustGlyph, TrustMark } from "@/components/design";
import { Button } from "@/components/ui/button";
import type { SourcedLinkPromotionResult, SourcedLinkUndoResult } from "@/app/app/queue/actions";

export type SourcedLinkPromotionActions = {
  preview?: (cursor: string | null) => Promise<{count: number; hasMore: boolean}>;
  promote: (input: { cursor?: string | null }) => Promise<SourcedLinkPromotionResult>;
  undo: (input: { decisionIds: string[] }) => Promise<SourcedLinkUndoResult>;
};

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** One click of promotions, kept so the person can undo exactly that click. */
export type PromotionLedgerEntry = {
  id: number;
  promotedCount: number;
  skippedConflictCount: number;
  skippedUnsourcedCount: number;
  skippedReviewCount: number;
  decisionIdPages: string[][];
  /** Ids still waiting for Undo. Absent means every promoted id. Shrinks as Undo chunks commit. */
  pendingIds?: string[];
  /** Links this click's Undo already returned to Needs your decision. */
  restoredCount?: number;
  /** Links whose Undo ran but which had changed since, so they stayed as they are. */
  keptCount?: number;
  undone: boolean;
};

/**
 * Everything the panel remembers for this visit. The Queue holds it above the
 * view switch, so visiting Decided and coming back never loses an Undo, the
 * Continue cursor, or a promotion that is still running.
 */
export type PromotionSession = {
  ledger: PromotionLedgerEntry[];
  cursor: string | null;
  busy: "promote" | "preview" | number | null;
  status: string;
  error: string;
};

export const emptyPromotionSession: PromotionSession = { ledger: [], cursor: null, busy: null, status: "", error: "" };

/** Ids this click can still undo. */
export const pendingUndoIds = (entry: PromotionLedgerEntry) => entry.pendingIds ?? entry.decisionIdPages.flat();

/** Add one click to the session. Every click stays, however many there are, so no Undo ever drops off. */
export function recordPromotion(session: PromotionSession, result: SourcedLinkPromotionResult): PromotionSession {
  const entry: PromotionLedgerEntry = {
    id: session.ledger.reduce((max, row) => Math.max(max, row.id), 0) + 1,
    promotedCount: result.promotedCount, skippedConflictCount: result.skippedConflictCount,
    skippedUnsourcedCount: result.skippedUnsourcedCount, skippedReviewCount: result.skippedReviewCount,
    decisionIdPages: result.decisionIdPages, pendingIds: result.decisionIdPages.flat(), restoredCount: 0, keptCount: 0, undone: false,
  };
  return {
    ...session,
    ledger: [entry, ...session.ledger],
    cursor: result.hasMore ? result.nextCursor : null,
    status: promotionSummary(entry) + (result.interrupted ? " The run stopped early; continue to pick up where it left off." : result.hasMore ? " More proposed links remain; continue when ready." : ""),
    error: "",
  };
}

/** Fold one Undo reply into its click: committed ids leave the pending list, so a retry sends only what is left. */
export function applyUndoResult(entry: PromotionLedgerEntry, result: SourcedLinkUndoResult): PromotionLedgerEntry {
  const settled = new Set(result.settledIds);
  const pendingIds = pendingUndoIds(entry).filter(id => !settled.has(id));
  return {
    ...entry, pendingIds,
    restoredCount: (entry.restoredCount ?? 0) + result.undoneCount,
    keptCount: (entry.keptCount ?? 0) + result.skippedCount,
    undone: pendingIds.length === 0,
  };
}

/** Plain-language outcome of one Undo reply, honest about partial progress. */
export function undoOutcome(result: SourcedLinkUndoResult): string {
  const parts: string[] = [];
  if (result.undoneCount) parts.push(`${plural(result.undoneCount, "link")} returned to Needs your decision`);
  if (result.skippedCount) parts.push(`${plural(result.skippedCount, "link")} changed since and stayed as ${result.skippedCount === 1 ? "it is" : "they are"}`);
  if (result.error) {
    const left = result.remainingIds.length;
    const done = parts.length ? `${parts.join("; ")}. ` : "Nothing changed yet. ";
    return `Undo stopped part way. ${done}${plural(left, "link")} still to undo; choose Undo again to finish.`;
  }
  if (!result.skippedCount) return `Undone. ${parts[0] ?? "Nothing needed undoing"}.`;
  return `Undone where possible: ${parts.join("; ")}.`;
}

/** How many recent clicks show before older ones fold into "Earlier clicks". */
const RECENT_CLICKS = 5;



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
 *
 * Pass `session` and `onSessionChange` to keep its state above a view switch;
 * without them it keeps its own.
 */
export function PromoteSourcedLinksPanel({ actions, initialLedger = [], onChanged, session: heldSession, onSessionChange }: {
  actions?: SourcedLinkPromotionActions;
  initialLedger?: PromotionLedgerEntry[];
  /** Called after a promotion or Undo changed links, so the decision list can reload. */
  onChanged?: () => void;
  session?: PromotionSession;
  onSessionChange?: Dispatch<SetStateAction<PromotionSession>>;
}) {
  const [ownSession, setOwnSession] = useState<PromotionSession>(() => ({ ...emptyPromotionSession, ledger: initialLedger }));
  const session = heldSession ?? ownSession;
  const update = onSessionChange ?? setOwnSession;
  const patch = (next: Partial<PromotionSession>) => update(current => ({ ...current, ...next }));
  const { ledger, cursor, busy, status, error } = session;
  const disabled = !actions || busy !== null;

  async function preview() {
    if (!actions?.preview || busy !== null) return;
    patch({busy: "preview", error: "", status: ""});
    try {
      const { count, hasMore } = await actions.preview(cursor);
      const scope = hasMore ? "More proposals remain after this batch. " : "";
      patch({status: `Across your vault, ${plural(count, "link")} eligible in the next batch. ${scope}Nothing changed. Eligibility is checked again when you accept.`});
    } catch {
      patch({error: "Could not preview the next batch. Nothing changed. Try again."});
    } finally {
      patch({busy: null});
    }
  }

  async function promote() {
    if (!actions || busy !== null) return;
    patch({ busy: "promote", error: "", status: "" });
    try {
      const result = await actions.promote({ cursor });
      update(current => recordPromotion(current, result));
      if (result.promotedCount > 0) onChanged?.();
    } catch {
      patch({ error: "Sourced links could not be accepted. Nothing else changed; try again." });
    } finally {
      patch({ busy: null });
    }
  }

  async function undo(entry: PromotionLedgerEntry) {
    const decisionIds = pendingUndoIds(entry);
    if (!actions || busy !== null || !decisionIds.length) return;
    patch({ busy: entry.id, error: "", status: "" });
    try {
      const result = await actions.undo({ decisionIds });
      const message = undoOutcome(result);
      update(current => ({
        ...current,
        ledger: current.ledger.map(row => row.id === entry.id ? applyUndoResult(row, result) : row),
        // Returned links are proposed again, so the next run starts from the beginning.
        cursor: result.undoneCount > 0 ? null : current.cursor,
        status: result.error ? "" : message,
        error: result.error ? message : "",
      }));
      if (result.undoneCount > 0) onChanged?.();
    } catch {
      patch({ error: "Undo could not finish. Nothing was lost; reload the Queue and try again." });
    } finally {
      patch({ busy: null });
    }
  }

  const row = (entry: PromotionLedgerEntry) => {
    const total = entry.decisionIdPages.flat().length;
    const pending = pendingUndoIds(entry).length;
    const partial = !entry.undone && pending > 0 && pending < total;
    const done = (entry.restoredCount ?? 0) + (entry.keptCount ?? 0);
    const prefix = entry.undone ? "Undone · " : partial ? `Partly undone (${plural(done, "link")} handled, ${pending.toLocaleString("en-US")} left) · ` : "";
    return <li key={entry.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
      <span className="min-w-0 break-words text-muted-foreground [overflow-wrap:anywhere]">{prefix}{promotionSummary(entry)}</span>
      {pending > 0 && !entry.undone ? <Button variant="ghost" className="min-h-11 px-3 text-primary" disabled={disabled}
        aria-label={partial ? `Undo the remaining ${plural(pending, "sourced family link")}` : `Undo accepting ${plural(pending, "sourced family link")}`} onClick={() => void undo(entry)}>
        {busy === entry.id ? "Undoing…" : partial ? "Undo the rest" : "Undo"}
      </Button> : null}
    </li>;
  };
  const recent = ledger.slice(0, RECENT_CLICKS);
  const earlier = ledger.slice(RECENT_CLICKS);

  return <section aria-labelledby="promote-sourced-links" className="border-y border-border-subtle py-4">
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 max-w-2xl">
        <div className="flex items-center gap-2">
          <TrustMark status="sourced" label="Sourced family links" />
          <h3 id="promote-sourced-links" className="font-display text-xl font-semibold text-foreground">Accept sourced family links</h3>
        </div>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          One click accepts proposed links your sources already support. Links with <span className="whitespace-nowrap"><TrustGlyph status="conflict" className="mr-0.5 inline size-3.5 align-[-2px]" />competing claims</span> or <span className="whitespace-nowrap"><TrustGlyph status="unsourced" className="mr-0.5 inline size-3.5 align-[-2px]" />no source yet</span> stay here for your decision.
        </p>
        <details className="mt-1 text-sm">
          <summary className="disclosure inline-flex min-h-11 cursor-pointer items-center font-medium text-primary pointer-fine:min-h-0">What gets accepted</summary>
          <div className="mt-1 space-y-1.5 border-l border-border-subtle pl-3 leading-6 text-muted-foreground">
            <p>Only proposed parent, child and partner links that already cite confident, linked sources.</p>
            <p>Competing claims, unsourced or low-confidence links, possible merges and publishing always wait for you.</p>
            <p>Each acceptance is recorded below with its own Undo for this visit.</p>
          </div>
        </details>
      </div>
      <div className="flex flex-wrap gap-2">
        {actions?.preview && <Button variant="outline" className="min-h-11" disabled={disabled} onClick={() => void preview()}>
          {busy === "preview" ? "Checking…" : "Preview count"}
        </Button>}
        <Button className="min-h-11 shrink-0" disabled={disabled} onClick={() => void promote()}>
          {busy === "promote" ? "Accepting…" : cursor ? "Continue accepting sourced links" : "Accept sourced links"}
        </Button>
      </div>
    </div>
    {status ? <p role="status" className="mt-3 text-sm text-foreground">{status}</p> : null}
    {error ? <p role="alert" className="mt-3 text-sm text-red-pencil">{error}</p> : null}
    {ledger.length ? <ol aria-label="Accepted sourced links this session" className="mt-3 divide-y divide-border-subtle border-t border-border-subtle">
      {recent.map(row)}
    </ol> : null}
    {earlier.length ? <details className="border-t border-border-subtle text-sm">
      <summary className="disclosure inline-flex min-h-11 cursor-pointer items-center text-muted-foreground">Earlier clicks this visit ({earlier.length.toLocaleString("en-US")})</summary>
      <ol aria-label="Earlier sourced-link clicks this session" className="divide-y divide-border-subtle">{earlier.map(row)}</ol>
    </details> : null}
  </section>;
}
