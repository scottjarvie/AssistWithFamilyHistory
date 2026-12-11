import { sourceIdentityFields } from "../../../lib/vault/sourceIdentity";
import { findSourceByIdentity } from "../sourceIdentity";
import { confidenceBand, confidenceDetails } from "../../../lib/vault/confidence";
import type { ObjectType } from "convex/values";
import { DEFAULT_LOCAL_VAULT_OWNER } from "../../../lib/vault/constants";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../searchServer";
import { filterByVaultOwner } from "../../vaultCore";
import type { sourceFactFields } from "../validators";

export async function writeSource(
  ctx: MutationCtx,
  args: Pick<Doc<"sources">,
    "title" | "type" | "repository" | "url" | "fsId" | "importKey" | "author" | "publicationDate" | "notes"
  > & { overwrite?: boolean; vaultOwnerId?: string },
  vaultOwnerId: string,
) {
  const now = Date.now();
  const { overwrite, vaultOwnerId: providedOwner, ...source } = args;
  void providedOwner;
  const owners = vaultOwnerId === DEFAULT_LOCAL_VAULT_OWNER ? [vaultOwnerId, undefined] : [vaultOwnerId];
  const matches = await Promise.all(owners.map(owner => findSourceByIdentity(ctx, owner, source, { requireTitleForUrl: true })));
  const existing = matches.find(row => row !== null);
  const payload = { ...source, ...sourceIdentityFields(source), vaultOwnerId, updatedAt: now };

  if (existing) {
    const differs = existing.title.trim() !== source.title.trim() ||
      (source.notes !== undefined && existing.notes?.trim() !== source.notes.trim());
    const patch = Object.fromEntries(Object.entries(source).filter(([key, value]) =>
      value !== undefined &&
      (overwrite || (existing[key as keyof typeof source] === undefined && key !== "notes"))));
    await ctx.db.patch(existing._id, {
      ...patch, ...sourceIdentityFields({ ...existing, ...patch }), vaultOwnerId, updatedAt: now,
    });
    return { sourceId: existing._id, created: false, reused: true,
      ...(differs && !overwrite ? { code: "SOURCE_METADATA_DIFFERS" } : {}) };
  }

  const sourceId = await ctx.db.insert("sources", {
    ...payload,
    createdAt: now,
  });

  return { sourceId, created: true };
}

export async function writeCitation(
  ctx: MutationCtx,
  args: Pick<Doc<"citations">,
    "sourceId" | "isEvidence" | "importKey" | "page" | "confidence" | "extractedText" | "editedText" | "url" | "accessDate" | "notes"
  >,
  vaultOwnerId: string,
) {
  const now = Date.now();
  let existing: Doc<"citations"> | null = null;

  if (args.importKey) {
    const matches = await ctx.db
      .query("citations")
      .withIndex("by_import_key", (q) => q.eq("importKey", args.importKey))
      .collect();
    existing = filterByVaultOwner(matches, vaultOwnerId)[0] ?? null;
  }

  if (!existing) {
    const sourceCitations = await ctx.db
      .query("citations")
      .withIndex("by_source", (q) => q.eq("sourceId", args.sourceId))
      .collect();
    existing =
      filterByVaultOwner(sourceCitations, vaultOwnerId).find(
        (citation) =>
          citation.page === args.page &&
          citation.url === args.url &&
          citation.extractedText === args.extractedText
      ) || null;
  }

  const payload = {
    ...args,
    vaultOwnerId,
    updatedAt: now,
  };

  if (existing) {
    await ctx.db.patch(existing._id, payload);
    return { citationId: existing._id, created: false };
  }

  const citationId = await ctx.db.insert("citations", {
    ...payload,
    createdAt: now,
  });

  return { citationId, created: true };
}

export async function writeEvent(
  ctx: MutationCtx,
  args: Pick<Doc<"events">,
    "importKey" | "type" | "customType" | "date" | "endDate" | "place" | "description" | "notes"
  >,
  vaultOwnerId: string,
) {
  const now = Date.now();
  let existing: Doc<"events"> | null = null;

  if (args.importKey) {
    const matches = await ctx.db
      .query("events")
      .withIndex("by_import_key", (q) => q.eq("importKey", args.importKey))
      .collect();
    existing = filterByVaultOwner(matches, vaultOwnerId)[0] ?? null;
  }

  if (!existing) {
    const sameType = await ctx.db
      .query("events")
      .withIndex("by_type", (q) => q.eq("type", args.type))
      .collect();
    existing =
      filterByVaultOwner(sameType, vaultOwnerId).find(
        (event) =>
          event.date?.original === args.date?.original &&
          event.place?.original === args.place?.original &&
          event.description === args.description
      ) || null;
  }

  const payload = {
    ...args,
    vaultOwnerId,
    updatedAt: now,
  };

  if (existing) {
    await ctx.db.patch(existing._id, payload);
    return { eventId: existing._id, created: false };
  }

  const eventId = await ctx.db.insert("events", {
    ...payload,
    createdAt: now,
  });

  return { eventId, created: true };
}

export async function writePersonEvent(
  ctx: MutationCtx,
  args: Pick<Doc<"personEvents">, "personId" | "eventId" | "role">,
  vaultOwnerId: string,
) {
  const existingRows = await ctx.db
    .query("personEvents")
    .withIndex("by_person_and_event", (q) =>
      q.eq("personId", args.personId).eq("eventId", args.eventId)
    )
    .collect();
  const existing = filterByVaultOwner(existingRows, vaultOwnerId)[0] ?? null;

  if (existing) {
    await ctx.db.patch(existing._id, { role: args.role });
    return existing._id;
  }

  return await ctx.db.insert("personEvents", {
    ...args,
    vaultOwnerId,
    createdAt: Date.now(),
  });
}

function relationshipMatchesEndpoints(
  existing: Pick<Doc<"relationships">, "type" | "person1" | "person2">,
  incoming: Pick<Doc<"relationships">, "type" | "person1" | "person2">,
): boolean {
  if (existing.type !== incoming.type) return false;
  if (existing.person1 === incoming.person1 && existing.person2 === incoming.person2) {
    return true;
  }
  if (
    existing.type === "Couple" &&
    existing.person1 === incoming.person2 &&
    existing.person2 === incoming.person1
  ) {
    return true;
  }
  return false;
}

export async function writeRelationship(
  ctx: MutationCtx,
  args: Pick<
    Doc<"relationships">,
    "type" | "childRelationType" | "reviewStatus" | "person1" | "person2" | "facts" | "familySearchId" | "importKey"
  >,
  vaultOwnerId: string,
) {
  const now = Date.now();
  const isImportProposal = args.reviewStatus === "proposed";
  let existing: Doc<"relationships"> | null = null;

  if (args.familySearchId) {
    const rows = await ctx.db
      .query("relationships")
      .withIndex("by_familySearchId", (q) => q.eq("familySearchId", args.familySearchId))
      .collect();
    const owned = filterByVaultOwner(rows, vaultOwnerId);
    const matching = owned.filter(row => relationshipMatchesEndpoints(row, args));
    if (owned.length && matching.length !== 1) {
      throw new Error("The FamilySearch relationship ID needs review before it can be linked to this pair.");
    }
    existing = matching[0] ?? null;
  }

  if (!existing && args.importKey) {
    const matches = await ctx.db
      .query("relationships")
      .withIndex("by_import_key", (q) => q.eq("importKey", args.importKey))
      .collect();
    // FH-R003: never reuse a relationship row for a different pair of people
    // even if an import key collides across siblings or legacy captures.
    existing =
      filterByVaultOwner(matches, vaultOwnerId).find((relationship) =>
        relationshipMatchesEndpoints(relationship, args),
      ) ?? null;
  }

  if (!existing) {
    const anchors = isImportProposal && args.type === "Couple"
      ? [args.person1, args.person2]
      : [args.person1];
    const rows = await Promise.all(anchors.map((person1) => ctx.db
      .query("relationships")
      .withIndex("by_type_person1", (q) => q.eq("type", args.type).eq("person1", person1))
      .collect()));
    existing = filterByVaultOwner(rows.flat(), vaultOwnerId)
      .find((relationship) => relationshipMatchesEndpoints(relationship, args)) ?? null;
  }

  if (existing && isImportProposal) {
    // Older FamilySearch imports recorded their origin only in the import key.
    // Explicit provenance takes precedence over that fallback.
    const imported = existing.creationProvenance
      ? existing.creationProvenance.method === "import"
      : existing.importKey?.startsWith("fs-rel:");
    if (imported && !existing.familySearchId &&
        existing.reviewStatus !== "accepted" && existing.reviewStatus !== "ai_accepted" && existing.reviewStatus !== "rejected") {
      // Pre-review imports could infer Biological from any parent role.
      // Preserve a specific subtype only when the current importer proposed it.
      const preserveProposalSubtype = args.childRelationType === "Unknown" &&
        existing.reviewStatus === "proposed";
      const childRelationType = preserveProposalSubtype
        ? existing.childRelationType ?? args.childRelationType
        : args.childRelationType ?? existing.childRelationType;
      if (childRelationType !== existing.childRelationType || existing.reviewStatus !== "proposed") {
        await ctx.db.patch(existing._id, { childRelationType, reviewStatus: "proposed", updatedAt: now });
      }
    }
    return { relationshipId: existing._id, created: false };
  }

  const payload = {
    ...args,
    familySearchId: args.familySearchId ?? existing?.familySearchId,
    childRelationType: args.childRelationType ?? existing?.childRelationType,
    reviewStatus: args.reviewStatus ?? (existing?.reviewStatus === "ai_accepted" ? "proposed" : existing?.reviewStatus),
    humanEditedAt: now,
    vaultOwnerId,
    updatedAt: now,
  };

  if (existing) {
    await ctx.db.patch(existing._id, payload);
    return { relationshipId: existing._id, created: false };
  }

  const relationshipId = await ctx.db.insert("relationships", {
    ...payload,
    createdAt: now,
  });

  return { relationshipId, created: true };
}

export async function writeSourceFact(
  ctx: MutationCtx,
  args: ObjectType<typeof sourceFactFields>,
  vaultOwnerId: string,
) {
  const now = Date.now();
  const matches = await ctx.db
    .query("sourceFacts")
    .withIndex("by_import_key", (q) => q.eq("importKey", args.importKey))
    .collect();
  const existing = filterByVaultOwner(matches, vaultOwnerId)[0] ?? null;
  const confidence = confidenceDetails(args);
  const payload = {
    ...args,
    ...confidence,
    confidence: confidence.confidenceScore !== undefined ? confidenceBand(confidence.confidenceScore) : args.confidence,
    vaultOwnerId,
    humanEditedAt: now,
    updatedAt: now,
  };

  if (existing) {
    const humanDecided =
      existing.status === "accepted" ||
      existing.status === "rejected" ||
      existing.proofLevel === "accepted" ||
      existing.proofLevel === "proof_ready";
    if (humanDecided && args.status !== "accepted" && args.status !== "rejected") {
      return { sourceFactId: existing._id, created: false };
    }
    await ctx.db.patch(existing._id, payload);
    return { sourceFactId: existing._id, created: false };
  }

  const sourceFactId = await ctx.db.insert("sourceFacts", {
    ...payload,
    createdAt: now,
  });
  return { sourceFactId, created: true };
}
