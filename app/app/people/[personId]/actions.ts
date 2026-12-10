"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

/** Mirrors RELATIONSHIP_PROMOTION_PAGE_SIZE in convex/lib/evidenceDecisions.ts: one undo call per promotion page. */
const PROMOTION_PAGE_SIZE = 8;
/** Pages checked per click, so one click stays quick and its undo stays bounded. */
const MAX_PAGES_PER_CLICK = 6;
const ROUTE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DECISION_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type PromoteFamilyLinksResult =
  | {
      ok: true;
      promotedCount: number;
      skippedConflictCount: number;
      skippedUnsourcedCount: number;
      skippedReviewCount: number;
      /** Promotion decision ids, one array per backend page (each at most 8), for a bounded Undo. */
      decisionIdPages: string[][];
      /** More proposed links remain unchecked after this click. */
      hasMore: boolean;
      /** The run stopped early; whatever was accepted before it stopped can still be undone. */
      interrupted: boolean;
    }
  | { ok: false; message: string };

export type UndoFamilyLinksResult = { ok: true; undoneCount: number } | { ok: false; message: string };

function refresh(personId: string) {
  revalidatePath(`/app/people/${personId}`);
  revalidatePath("/app/atlas");
}

async function signedInVault() {
  const { vaultOwnerId, mode } = await getVaultAccessContext();
  if (mode === "anonymous") return null;
  return { vaultOwnerId, client: await getAuthedConvexClient() };
}

/**
 * Accept every proposed family link that is well supported by sources and has
 * no competing claim. Conflicts, unsourced links and anything needing a
 * person's judgement stay in the Queue. Checks a bounded number of pages.
 */
export async function promoteSourcedFamilyLinksAction(personId: string): Promise<PromoteFamilyLinksResult> {
  if (typeof personId !== "string" || !ROUTE_ID.test(personId)) return { ok: false, message: "This person link is not valid. Reload the page and try again." };
  const vault = await signedInVault();
  if (!vault) return { ok: false, message: "Sign in to accept family links." };

  const totals = { promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 0, skippedReviewCount: 0 };
  const decisionIdPages: string[][] = [];
  let cursor: string | null = null;
  let hasMore = false;
  let interrupted = false;
  try {
    for (let page = 0; page < MAX_PAGES_PER_CLICK; page++) {
      const result: FunctionReturnType<typeof api.queue.promoteSourcedProposedRelationships> = await vault.client.mutation(api.queue.promoteSourcedProposedRelationships, { vaultOwnerId: vault.vaultOwnerId, cursor });
      totals.promotedCount += result.promotedCount;
      totals.skippedConflictCount += result.skippedConflictCount;
      totals.skippedUnsourcedCount += result.skippedUnsourcedCount;
      totals.skippedReviewCount += result.skippedReviewCount;
      if (result.promotionDecisionIds.length) decisionIdPages.push(result.promotionDecisionIds.map(String));
      hasMore = result.hasMore;
      cursor = result.nextCursor;
      if (!result.hasMore || !cursor) break;
    }
  } catch {
    if (!decisionIdPages.length) return { ok: false, message: "We couldn't check your family links just now. Nothing was changed." };
    interrupted = true;
    hasMore = true;
  }
  refresh(personId);
  return { ok: true, ...totals, decisionIdPages, hasMore, interrupted };
}

/** Put the links accepted by one click back into review, one backend page at a time. */
export async function undoPromotedFamilyLinksAction(personId: string, decisionIdPages: string[][]): Promise<UndoFamilyLinksResult> {
  if (typeof personId !== "string" || !ROUTE_ID.test(personId)) return { ok: false, message: "This person link is not valid. Reload the page and try again." };
  const valid = Array.isArray(decisionIdPages) && decisionIdPages.length <= MAX_PAGES_PER_CLICK &&
    decisionIdPages.every(page => Array.isArray(page) && page.length > 0 && page.length <= PROMOTION_PAGE_SIZE &&
      page.every(id => typeof id === "string" && DECISION_ID.test(id)));
  if (!valid) return { ok: false, message: "There is nothing to undo from this click." };
  const vault = await signedInVault();
  if (!vault) return { ok: false, message: "Sign in to undo." };

  let undoneCount = 0;
  try {
    for (const page of decisionIdPages) {
      const result = await vault.client.mutation(api.queue.undoSourcedRelationshipPromotions, {
        vaultOwnerId: vault.vaultOwnerId,
        decisionIds: page as Id<"evidenceDecisions">[],
      });
      undoneCount += result.undoneCount;
    }
  } catch {
    refresh(personId);
    return { ok: false, message: undoneCount ? `Undid ${undoneCount}, then stopped. Reload to see what is still accepted.` : "We couldn't undo just now. Nothing was changed." };
  }
  refresh(personId);
  return { ok: true, undoneCount };
}
