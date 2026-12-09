"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import { authorizeTenantAction, requireWebsitePerson } from "./access";
import { hashMcpInput } from "../lib/mcp/contract";
import {
  GEDCOM_MAX_UTF8_BYTES,
  GedcomError,
  planGedcomImport,
  type GedcomImportResult,
} from "../lib/import/gedcom";

export const importGedcom = action({
  args: { vaultOwnerId: v.string(), text: v.string() },
  handler: async (ctx, { vaultOwnerId, text }): Promise<GedcomImportResult | { error: string }> => {
    const person = await requireWebsitePerson(ctx);
    const decision = await authorizeTenantAction(
      ctx,
      "gedcomImport.importGedcom",
      vaultOwnerId,
      (entry) => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry),
    );
    if (!decision.allowed || person.subject !== vaultOwnerId || decision.owner !== person.subject) {
      throw new Error("GEDCOM import requires the vault owner.");
    }
    if (new TextEncoder().encode(text).byteLength > GEDCOM_MAX_UTF8_BYTES) {
      return { error: "Choose a GEDCOM up to 3 MiB." };
    }
    const fileKey = `ged-${await hashMcpInput(text)}`;
    let plan;
    try {
      plan = planGedcomImport(text, fileKey);
    } catch (error) {
      if (error instanceof GedcomError) return { error: error.message };
      throw error;
    }
    const result: GedcomImportResult = {
      version: plan.version,
      ignoredReferences: plan.ignoredReferences,
      shortenedFields: plan.shortenedFields,
      added: { person: 0, relationship: 0, event: 0, source: 0 },
      skipped: 0,
      existing: 0,
    };
    // Stream validated chunks directly from the bounded generator without
    // materializing every batch into memory at once.
    for (const input of plan.batches()) {
      const outcomes = await ctx.runMutation(internal.treeImport.applyGedcomChunk, {
        vaultOwnerId,
        fileKey,
        input,
      });
      for (const outcome of outcomes) {
        if (outcome.status === "created") result.added[outcome.kind]++;
        else if (outcome.status === "failed") result.skipped++;
        else result.existing++;
      }
    }
    return result;
  },
});
