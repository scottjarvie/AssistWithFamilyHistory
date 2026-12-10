"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import { isValidCursor, isValidUndoIds, runPromotion, runUndo, type PromotionRun, type UndoRun } from "./promotion";

const ROUTE_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type PromoteFamilyLinksResult = ({ ok: true } & PromotionRun) | { ok: false; message: string };
export type UndoFamilyLinksResult = UndoRun;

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
 * Accept every proposed family link across the vault that is well supported
 * by sources and has no competing claim. Conflicts, unsourced links and
 * anything needing a person's judgement stay in the Queue. Checks a bounded
 * number of pages from `cursor`, and returns where the next click resumes.
 */
export async function promoteSourcedFamilyLinksAction(personId: string, cursor: string | null = null): Promise<PromoteFamilyLinksResult> {
  if (typeof personId !== "string" || !ROUTE_ID.test(personId)) return { ok: false, message: "This person link is not valid. Reload the page and try again." };
  if (!isValidCursor(cursor)) return { ok: false, message: "This check can't continue. Reload the page and try again." };
  const vault = await signedInVault();
  if (!vault) return { ok: false, message: "Sign in to accept family links." };

  let run: PromotionRun;
  try {
    run = await runPromotion(async next => {
      const result = await vault.client.mutation(api.queue.promoteSourcedProposedRelationships, { vaultOwnerId: vault.vaultOwnerId, cursor: next });
      return { ...result, promotionDecisionIds: result.promotionDecisionIds.map(String) };
    }, cursor ?? null);
  } catch {
    return { ok: false, message: "We couldn't check your family links just now. Nothing was changed." };
  }
  refresh(personId);
  return { ok: true, ...run };
}

/**
 * Put accepted links back into review, one backend page at a time. On a
 * failure the committed progress is returned with the ids still to undo, so a
 * retry sends only those.
 */
export async function undoPromotedFamilyLinksAction(personId: string, decisionIds: string[]): Promise<UndoFamilyLinksResult> {
  const refused = (error: string, remainingIds: string[] = []): UndoRun => ({ ok: false, undoneCount: 0, skippedCount: 0, completedIds: [], remainingIds, error });
  if (typeof personId !== "string" || !ROUTE_ID.test(personId)) return refused("This person link is not valid. Reload the page and try again.");
  if (!isValidUndoIds(decisionIds)) return refused("There is nothing to undo from this click.");
  const vault = await signedInVault();
  if (!vault) return refused("Sign in to undo.", decisionIds);

  const run = await runUndo(page => vault.client.mutation(api.queue.undoSourcedRelationshipPromotions, {
    vaultOwnerId: vault.vaultOwnerId,
    decisionIds: page as Id<"evidenceDecisions">[],
  }), decisionIds);
  refresh(personId);
  return run;
}
