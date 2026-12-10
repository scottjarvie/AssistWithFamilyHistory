/**
 * The pure loops behind "Accept sourced family links" and its Undo. Kept out
 * of the "use server" actions file so they are not exposed as actions and can
 * be tested with a fake backend.
 */

/** Mirrors RELATIONSHIP_PROMOTION_PAGE_SIZE in convex/lib/evidenceDecisions.ts: one undo call per page. */
export const PROMOTION_PAGE_SIZE = 8;
/** Pages checked per click, so one click stays quick and its undo stays bounded. */
export const MAX_PAGES_PER_CLICK = 6;
export const MAX_UNDO_IDS = PROMOTION_PAGE_SIZE * MAX_PAGES_PER_CLICK;
const DECISION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CURSOR_LENGTH = 4096;

export type PromotionPage = {
  promotedCount: number; skippedConflictCount: number; skippedUnsourcedCount: number; skippedReviewCount: number;
  promotionDecisionIds: readonly string[]; hasMore: boolean; nextCursor: string | null;
};

export type PromotionRun = {
  promotedCount: number; skippedConflictCount: number; skippedUnsourcedCount: number; skippedReviewCount: number;
  /** Every promotion decision id from this click, for its Undo. */
  decisionIds: string[];
  /** More proposed links across the vault remain unchecked. */
  hasMore: boolean;
  /** Where the next "Check more links" click resumes; never rescans links already checked. */
  nextCursor: string | null;
  /** The run stopped early; whatever was accepted before it stopped can still be undone. */
  interrupted: boolean;
};

export const isValidCursor = (cursor: unknown): cursor is string | null | undefined =>
  cursor === null || cursor === undefined || (typeof cursor === "string" && cursor.length > 0 && cursor.length <= MAX_CURSOR_LENGTH);

/** Check up to MAX_PAGES_PER_CLICK pages starting at `cursor`. Throws only if the very first page fails. */
export async function runPromotion(fetchPage: (cursor: string | null) => Promise<PromotionPage>, startCursor: string | null = null): Promise<PromotionRun> {
  const run: PromotionRun = { promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 0, skippedReviewCount: 0, decisionIds: [], hasMore: false, nextCursor: startCursor, interrupted: false };
  for (let page = 0; page < MAX_PAGES_PER_CLICK; page++) {
    let result: PromotionPage;
    try {
      result = await fetchPage(run.nextCursor);
    } catch (error) {
      if (page === 0) throw error;
      // Resume from the last page that finished; nothing already checked is rescanned.
      return { ...run, hasMore: true, interrupted: true };
    }
    run.promotedCount += result.promotedCount;
    run.skippedConflictCount += result.skippedConflictCount;
    run.skippedUnsourcedCount += result.skippedUnsourcedCount;
    run.skippedReviewCount += result.skippedReviewCount;
    run.decisionIds.push(...result.promotionDecisionIds.map(String));
    run.hasMore = result.hasMore && !!result.nextCursor;
    run.nextCursor = run.hasMore ? result.nextCursor : null;
    if (!run.hasMore) break;
  }
  return run;
}

export type UndoRun = {
  ok: boolean;
  /** Links put back into review by this call. */
  undoneCount: number;
  /** Ids the backend had nothing to undo for (already undone or changed since). */
  skippedCount: number;
  /** Ids this call finished with, undone or skipped. */
  completedIds: string[];
  /** Ids not attempted because a page failed; a retry sends only these. */
  remainingIds: string[];
  error?: string;
};

export const isValidUndoIds = (ids: unknown): ids is string[] =>
  Array.isArray(ids) && ids.length > 0 && ids.length <= MAX_UNDO_IDS && ids.every(id => typeof id === "string" && DECISION_ID.test(id));

/** Undo one page at a time. A failed page keeps the committed progress and reports what is left. */
export async function runUndo(undoPage: (ids: string[]) => Promise<{ undoneCount: number }>, ids: readonly string[]): Promise<UndoRun> {
  const run: UndoRun = { ok: true, undoneCount: 0, skippedCount: 0, completedIds: [], remainingIds: [] };
  for (let start = 0; start < ids.length; start += PROMOTION_PAGE_SIZE) {
    const page = ids.slice(start, start + PROMOTION_PAGE_SIZE);
    try {
      const result = await undoPage(page);
      run.undoneCount += result.undoneCount;
      run.skippedCount += Math.max(0, page.length - result.undoneCount);
      run.completedIds.push(...page);
    } catch {
      return {
        ...run, ok: false, remainingIds: ids.slice(start),
        error: run.completedIds.length ? `Undid ${run.undoneCount}, then stopped. Try again to undo the rest.` : "We couldn't undo just now. Nothing was changed.",
      };
    }
  }
  return run;
}
