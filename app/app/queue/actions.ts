"use server";
import { previewBatch } from "@/lib/queue/decisionPreview";
import { revalidatePath } from "next/cache";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

/** Matches RELATIONSHIP_PROMOTION_PAGE_SIZE in convex/lib/evidenceDecisions.ts: one Convex page, one Undo chunk. */
const PROMOTION_PAGE_SIZE = 8;
/** One click reviews at most this many proposed-link pages (8 links each), so a large vault never times out. */
const MAX_PAGES_PER_CLICK = 25;

export async function previewSourcedFamilyLinks(cursor: string | null) {
  const { vaultOwnerId } = await getVaultAccessContext();
  const client = await getAuthedConvexClient();
  return previewBatch(cursor, MAX_PAGES_PER_CLICK, next =>
    client.action(api.atlasReads.getPromotableProposedRelationshipPage, { vaultOwnerId, cursor: next }));
}

export type SourcedLinkPromotionResult = {
  promotedCount: number;
  skippedConflictCount: number;
  skippedUnsourcedCount: number;
  skippedReviewCount: number;
  /** Promotion decision ids grouped in chunks of at most 8, ready for Undo. */
  decisionIdPages: string[][];
  hasMore: boolean;
  nextCursor: string | null;
  /** True when a later page failed after earlier pages were accepted; continue from nextCursor. */
  interrupted: boolean;
};

function chunk<T>(values: readonly T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let index = 0; index < values.length; index += size) pages.push(values.slice(index, index + size));
  return pages;
}

function refresh() {
  revalidatePath("/app/queue");
  revalidatePath("/app/atlas");
}

/**
 * Owner-triggered: accept proposed family links that are already supported by
 * linked, confident sources. Conflicts, unsourced and low-confidence links are
 * skipped and stay in the Queue for a person to decide.
 */
export async function promoteSourcedFamilyLinks(input: { cursor?: string | null } = {}): Promise<SourcedLinkPromotionResult> {
  const { vaultOwnerId } = await getVaultAccessContext();
  const client = await getAuthedConvexClient();
  const result: SourcedLinkPromotionResult = {
    promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 0, skippedReviewCount: 0,
    decisionIdPages: [], hasMore: false, nextCursor: null, interrupted: false,
  };
  let cursor: string | null = typeof input.cursor === "string" && input.cursor ? input.cursor : null;
  const promoted: string[] = [];
  try {
    for (let page = 0; page < MAX_PAGES_PER_CLICK; page++) {
      const next = await client.mutation(api.queue.promoteSourcedProposedRelationships, { vaultOwnerId, cursor });
      result.promotedCount += next.promotedCount;
      result.skippedConflictCount += next.skippedConflictCount;
      result.skippedUnsourcedCount += next.skippedUnsourcedCount;
      result.skippedReviewCount += next.skippedReviewCount;
      promoted.push(...next.promotionDecisionIds.map(String));
      result.hasMore = next.hasMore;
      result.nextCursor = next.hasMore ? next.nextCursor : null;
      if (!next.hasMore || !next.nextCursor) break;
      cursor = next.nextCursor;
    }
  } catch (error) {
    // Nothing accepted yet: report the failure. Otherwise keep what was accepted so it can be undone.
    if (!promoted.length && !result.skippedConflictCount && !result.skippedUnsourcedCount && !result.skippedReviewCount) throw error;
    result.interrupted = true;
    result.hasMore = true;
    result.nextCursor = cursor;
  } finally {
    result.decisionIdPages = chunk(promoted, PROMOTION_PAGE_SIZE);
    if (promoted.length) refresh();
  }
  return result;
}

export type SourcedLinkUndoResult = {
  /** Links returned to Needs your decision by this call. */
  undoneCount: number;
  /** Links whose Undo ran but that changed since they were accepted, so they stayed as they are. */
  skippedCount: number;
  /** Ids whose Undo chunk committed (restored or left as changed). Never send these again. */
  settledIds: string[];
  /** Ids not reached because a chunk failed. Retry with exactly these. */
  remainingIds: string[];
  /** Set when a chunk failed; the counts above still describe what already committed. */
  error: string | null;
};

/**
 * Undo a batch promotion in chunks of 8 (one Convex mutation each). Only links
 * still exactly as promoted are returned to Needs your decision. A failure part
 * way through never throws away committed chunks: it reports what was undone
 * and which ids still need a retry.
 */
export async function undoSourcedFamilyLinkPromotions(input: { decisionIds: string[] }): Promise<SourcedLinkUndoResult> {
  const ids = [...new Set((Array.isArray(input?.decisionIds) ? input.decisionIds : []).filter(
    (id): id is string => typeof id === "string" && id.length > 0 && id.length < 128,
  ))];
  const result: SourcedLinkUndoResult = { undoneCount: 0, skippedCount: 0, settledIds: [], remainingIds: [], error: null };
  if (!ids.length) return result;
  if (ids.length > PROMOTION_PAGE_SIZE * MAX_PAGES_PER_CLICK) throw new Error("Undo at most one click of promotions at a time.");
  try {
    const { vaultOwnerId } = await getVaultAccessContext();
    const client = await getAuthedConvexClient();
    for (const page of chunk(ids, PROMOTION_PAGE_SIZE)) {
      const next = await client.mutation(api.queue.undoSourcedRelationshipPromotions, {
        vaultOwnerId, decisionIds: page as Id<"evidenceDecisions">[],
      });
      const undone = Math.max(0, Math.min(page.length, Number(next.undoneCount) || 0));
      result.undoneCount += undone;
      result.skippedCount += page.length - undone;
      result.settledIds.push(...page);
    }
  } catch {
    result.error = "Undo stopped part way. Try again to finish the rest.";
  } finally {
    result.remainingIds = ids.slice(result.settledIds.length);
    if (result.settledIds.length) refresh();
  }
  return result;
}
