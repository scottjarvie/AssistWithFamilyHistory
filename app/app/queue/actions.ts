"use server";
import { revalidatePath } from "next/cache";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

/** Matches RELATIONSHIP_PROMOTION_PAGE_SIZE in convex/lib/evidenceDecisions.ts: one Convex page, one Undo chunk. */
const PROMOTION_PAGE_SIZE = 8;
/** One click reviews at most this many proposed-link pages (8 links each), so a large vault never times out. */
const MAX_PAGES_PER_CLICK = 25;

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

/** Undo a batch promotion. Only links still exactly as promoted are returned to Needs your decision. */
export async function undoSourcedFamilyLinkPromotions(input: { decisionIds: string[] }): Promise<{ undoneCount: number }> {
  const ids = [...new Set((Array.isArray(input?.decisionIds) ? input.decisionIds : []).filter(
    (id): id is string => typeof id === "string" && id.length > 0 && id.length < 128,
  ))];
  if (!ids.length) return { undoneCount: 0 };
  if (ids.length > PROMOTION_PAGE_SIZE * MAX_PAGES_PER_CLICK) throw new Error("Undo at most one click of promotions at a time.");
  const { vaultOwnerId } = await getVaultAccessContext();
  const client = await getAuthedConvexClient();
  let undoneCount = 0;
  try {
    for (const page of chunk(ids, PROMOTION_PAGE_SIZE)) {
      const result = await client.mutation(api.queue.undoSourcedRelationshipPromotions, {
        vaultOwnerId, decisionIds: page as Id<"evidenceDecisions">[],
      });
      undoneCount += result.undoneCount;
    }
  } finally {
    refresh();
  }
  return { undoneCount };
}
