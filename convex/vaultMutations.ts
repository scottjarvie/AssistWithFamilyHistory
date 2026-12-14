import { matchingConvexMedia, matchesConvexMedia, storageSha256Hex } from "./lib/convexMediaStorage";
import { assertSha256 } from "../lib/media/evidenceStandard";
import { DEFAULT_LOCAL_VAULT_OWNER } from "../lib/vault/constants";
import { invalidAudioFileError, checkVoiceNoteDuration, voiceNoteTooLongError, normalizeAudioMime } from "./lib/media/audio";
import { appendPersonHistory, changedPersonFields, verifiedWebsiteOwner } from "./personHistory";
import { requireWebsitePerson } from "./access";
import { fileCapsFor, audioPolicyFor, reserveOperation, commitOperation, removeStoredBytes, summaryFor, assertFileSize, limitsFor, releaseExpiredWeb } from "./usageLimits";
import { ConvexError, v } from "convex/values";
import { internalQuery, internalMutation, mutation, type QueryCtx, type MutationCtx } from "./searchServer";
import type { Doc, Id } from "./_generated/dataModel";
import { buildStoryPublicSlug } from "../lib/stories/slug";
import { redactPublicText } from "../lib/privacy/publicTextRedaction";
import {
  assessStoryPublishReadiness,
  evaluateStoryPublishGate,
} from "../lib/stories/publishSafety";
import {
  authorizeOwnedReferenceMutation,
  authorizeTenantMutation,
  getTrustBoundaryMode,
  handlePolicyViolationMutation,
} from "./access";
import { buildStoryBundle, hashStoryReviewContent, isFirstStartEligible, loadStoryScopedSnapshot } from "./vault";
import {
  buildProvisionalDedupeKey,
  filterByVaultOwner,
  formatPersonName,
  inferResearchChecks,
  matchesVaultOwner,
} from "./vaultCore";

import {
  eventDateValidator,
  eventEndDateValidator,
  factValidator,
  placeRefValidator,
  relationshipFactValidator,
  sourceFactFields,
  sourceTypeValidator, personNameFields, alternatePersonNameValidator,
} from "./lib/validators";
import {
  writeSource,
  writeCitation,
  writeEvent,
  writePersonEvent,
  writeRelationship,
  writeSourceFact,
} from "./lib/vaultWrites/evidence";

const firstStartPersonValidator = v.object({
  given: v.string(),
  surname: v.optional(v.string()),
  living: v.boolean(),
});

function cleanManualName(value: string, label: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length > 100) throw new Error(`${label} must be 100 characters or fewer`);
  return normalized;
}

const researchCheckStatusValidator = v.union(
  v.literal("missing"),
  v.literal("in_progress"),
  v.literal("complete"),
  v.literal("not_applicable"),
  v.literal("needs_review")
);

const researchCheckApplicabilityValidator = v.union(
  v.literal("required"),
  v.literal("recommended"),
  v.literal("not_applicable"),
  v.literal("unknown")
);

const researchCheckSourceValidator = v.union(
  v.literal("inferred"),
  v.literal("user"),
  v.literal("ai_agent"),
  v.literal("import")
);

const storyTypeValidator = v.union(
  v.literal("biography"),
  v.literal("day_in_life"),
  v.literal("historical_context"),
  v.literal("migration_story"),
  v.literal("family_narrative"),
  v.literal("anecdote"),
  v.literal("timeline"),
  v.literal("letter"),
  v.literal("interview"),
  v.literal("research_summary"),
  v.literal("custom")
);

const historicalContextTopicValidator = v.union(
  v.literal("daily_life"),
  v.literal("economy"),
  v.literal("religion"),
  v.literal("politics"),
  v.literal("migration"),
  v.literal("health"),
  v.literal("technology"),
  v.literal("culture"),
  v.literal("war"),
  v.literal("disaster"),
  v.literal("other")
);

const researchPackTypeValidator = v.union(
  v.literal("locality_era_brief"),
  v.literal("region_era"),
  v.literal("occupation_era"),
  v.literal("religion_community"),
  v.literal("migration_corridor"),
  v.literal("building_institution"),
  v.literal("local_event"),
  v.literal("cemetery_burial")
);

const researchPackCategoryValidator = v.union(
  v.literal("scope"),
  v.literal("place_summary"),
  v.literal("daily_life"),
  v.literal("institutions"),
  v.literal("migration_work_religion"),
  v.literal("evidence_limits"),
  v.literal("story_synthesis")
);

const researchPackCategoryBlockValidator = v.object({
  category: researchPackCategoryValidator,
  summary: v.string(),
  sourcedClaims: v.array(
    v.object({
      text: v.string(),
      sourceRefs: v.array(v.string()),
      confidence: v.union(v.literal("high"), v.literal("medium"), v.literal("low")),
    })
  ),
  synthesisNotes: v.optional(v.string()),
});

const storyStatusValidator = v.union(v.literal("draft"), v.literal("review"), v.literal("published"));

const contextItemTypeValidator = v.union(
  v.literal("note"),
  v.literal("document_ref"),
  v.literal("research_snippet"),
  v.literal("memory_note"),
  v.literal("place_context"),
  v.literal("building_context"),
  v.literal("generated_summary"),
  v.literal("other")
);

const contextEvidenceRoleValidator = v.union(
  v.literal("raw_material"),
  v.literal("researcher_conclusion"),
  v.literal("generated_summary"),
  v.literal("lead_or_hint"),
  v.literal("background_context")
);

const privacyLevelValidator = v.union(
  v.literal("private"),
  v.literal("family_review"),
  v.literal("publish_candidate"),
  v.literal("public_source")
);

const mediaReviewStatusValidator = v.union(
  v.literal("unreviewed"),
  v.literal("reviewed"),
  v.literal("redacted"),
  v.literal("rejected")
);

const contextReviewStatusValidator = v.union(
  v.literal("unreviewed"),
  v.literal("reviewed"),
  v.literal("disputed"),
  v.literal("redacted"),
  v.literal("rejected")
);

const rightsStatusValidator = v.union(
  v.literal("unknown"),
  v.literal("owned"),
  v.literal("permitted"),
  v.literal("public_domain"),
  v.literal("restricted")
);

async function buildStorySlugForPerson(
  ctx: MutationCtx,
  params: {
    storyId: string;
    title: string;
    vaultOwnerId: string;
    functionName: string;
    personId?: Doc<"stories">["personId"];
  }
) {
  const person = params.personId
    ? await authorizeOwnedReferenceMutation(
        ctx,
        params.functionName,
        params.vaultOwnerId,
        await ctx.db.get(params.personId),
        "Story person",
      )
    : null;
  return buildStoryPublicSlug({
    storyId: params.storyId,
    title: redactPublicText(params.title),
    personName: person ? redactPublicText(formatPersonName(person)) : undefined,
  });
}

const storyReviewActorRoleValidator = v.union(
  v.literal("first_party_owner"),
  v.literal("story_writer"),
  v.literal("reviewer"),
  v.literal("trusted_publisher"),
  v.literal("unknown")
);

const storyReviewEventTypeValidator = v.union(
  v.literal("publish_preview"),
  v.literal("status_change"),
  v.literal("publish_confirmation"),
  v.literal("assignment"),
  v.literal("draft_edit")
);

function getBackendPublishReadiness(
  bundle: NonNullable<ReturnType<typeof buildStoryBundle>>,
) {
  return assessStoryPublishReadiness({
    story: bundle.story,
    person: bundle.person,
    readiness: bundle.readiness,
    researchChecks: bundle.researchChecks,
    contextCoverage: bundle.contextCoverage,
    evidence: bundle.evidence,
    events: bundle.events,
    places: bundle.places,
    relationships: bundle.relationships,
    provisionalRelatives: bundle.provisionalRelatives,
    publishWarnings: bundle.publishWarnings,
  });
}

function toPublishAuditSnapshot(readiness: ReturnType<typeof getBackendPublishReadiness>) {
  return {
    canPublish: readiness.canPublish,
    status: readiness.status,
    score: readiness.score,
    summary: readiness.summary,
    blockers: readiness.blockers,
    warnings: readiness.warnings,
    provenance: readiness.provenance,
    recommendedNextActions: readiness.recommendedNextActions,
  };
}

/**
 * Tenant-auth mismatches may be observed during the guarded shadow rollout,
 * but story publication policy was already fail-closed before that rollout.
 * Never let shadow mode turn an invalid publish or public-story edit into an
 * allowed write.
 */
async function enforceStoryPolicyViolation(
  ctx: MutationCtx,
  functionName: string,
  reason: "publish_gate_failed" | "published_edit_requires_review" | "direct_publish_bypass",
): Promise<never> {
  if (getTrustBoundaryMode() === "enforce") {
    await handlePolicyViolationMutation(ctx, functionName, reason);
  }
  throw new Error(`Story publishing policy denied: ${reason}`);
}

function normalizeFsId(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function hasConflictingFsId(existingFsId: string | undefined, incomingFsId: string | undefined): boolean {
  const left = normalizeFsId(existingFsId);
  const right = normalizeFsId(incomingFsId);
  return Boolean(left && right && left !== right);
}

// Unknown status uses the same privacy guard as tree imports. The marker
// distinguishes it from a confirmed living person without changing indexes.
function personLivingFields(living: boolean | undefined, existing?: Doc<"persons"> | null) {
  if (living !== undefined) return { living, livingStatusUnknown: undefined };
  if (existing) return { living: existing.living, livingStatusUnknown: existing.livingStatusUnknown };
  return { living: true, livingStatusUnknown: true as const };
}

export const createPerson = mutation({
  args: {
    vaultOwnerId: v.string(),
    name: v.object({ given: v.string(), surname: v.string() }),
    living: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.createPerson",
      args.vaultOwnerId,
    );
    const name = {
      given: cleanManualName(args.name.given, "Given name"),
      surname: cleanManualName(args.name.surname, "Family name"),
    };
    if (!name.given && !name.surname) throw new Error("Enter a given name or surname.");

    // A name is never an identity. Convex allocates a distinct route ID for
    // each insert, even if another transaction creates a namesake.
    const now = Date.now();
    const personId = await ctx.db.insert("persons", {
      vaultOwnerId,
      name,
      sex: "unknown",
      ...personLivingFields(args.living),
      researchStatus: "basic",
      createdAt: now,
      updatedAt: now,
    });
    if (await verifiedWebsiteOwner(ctx, vaultOwnerId)) {
      await appendPersonHistory(ctx, {
        vaultOwnerId, personId, at: now, operation: "create", source: "website", fields: [],
      });
    }
    return { personId, created: true };
  },
});

export const upsertPerson = mutation({
  args: {
    vaultOwnerId: v.string(),
    fsId: v.optional(v.string()),
    name: v.object({
      ...personNameFields,
      suffix: v.optional(v.string()),
      prefix: v.optional(v.string()),
      nickname: v.optional(v.string()),
    }),
    alternateNames: v.optional(v.array(alternatePersonNameValidator)),
    sex: v.union(v.literal("male"), v.literal("female"), v.literal("unknown")),
    living: v.optional(v.boolean()),
    birth: v.optional(factValidator),
    death: v.optional(factValidator),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertPerson",
      args.vaultOwnerId,
    );
    for (const placeId of [args.birth?.place?.placeId, args.death?.place?.placeId]) {
      if (!placeId) continue;
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertPerson",
        vaultOwnerId,
        await ctx.db.get(placeId),
        "Person fact place",
      );
    }
    const now = Date.now();
    const incomingFsId = normalizeFsId(args.fsId);
    let existing: Doc<"persons"> | null = null;

    if (incomingFsId) {
      const owners = vaultOwnerId === DEFAULT_LOCAL_VAULT_OWNER ? [vaultOwnerId, undefined] : [vaultOwnerId];
      const matches = await Promise.all(owners.map(owner => ctx.db.query("persons").withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", incomingFsId)).first()));
      existing = matches.filter((row): row is Doc<"persons"> => row !== null).sort((a,b) => a._creationTime - b._creationTime)[0] ?? null;
    }

    const matchNames = Boolean(args.name.given.trim() || args.birth?.date?.year);
    if ([args.name, ...(args.alternateNames ?? [])].some(name => !name.given.trim() && !name.surname.trim())) {
      throw new Error("Each name needs a given name or surname.");
    }
    const namesReady = await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "persons")).unique();
    if (!existing && matchNames && namesReady?.complete) {
      const owners = vaultOwnerId === DEFAULT_LOCAL_VAULT_OWNER ? [vaultOwnerId, undefined] : [vaultOwnerId];
      const matches = await Promise.all(owners.map(async owner => {
        const given = args.name.given.trim().toLowerCase();
        // FH-R001: inspect all homonym candidates in the slice so a candidate
        // with a distinct non-empty fsId is never matched or allowed to shadow
        // an unlinked candidate.
        const rows = !args.birth?.date?.year
          ? await ctx.db.query("persons").withIndex("by_owner_name", q => q.eq("vaultOwnerId", owner).eq("name.surname", args.name.surname).eq("nameGivenKey", given)).collect()
          : (await Promise.all(
              [undefined, 0, args.birth.date.year].map(year =>
                ctx.db.query("persons").withIndex("by_owner_name", q => q.eq("vaultOwnerId", owner).eq("name.surname", args.name.surname).eq("nameGivenKey", given).eq("birth.date.year", year)).collect()
              )
            )).flat();
        return rows
          .filter(candidate => !hasConflictingFsId(candidate.fsId, incomingFsId) &&
            (Boolean(given) || candidate.birth?.date?.year === args.birth?.date?.year))
          .sort((a, b) => a._creationTime - b._creationTime)[0] ?? null;
      }));
      existing = matches.filter((row): row is Doc<"persons"> => row !== null).sort((a,b) => a._creationTime - b._creationTime)[0] ?? null;
    }
    if (!existing && matchNames && !namesReady?.complete) {
      const candidates = await ctx.db
        .query("persons")
        .withIndex("by_surname", (q) => q.eq("name.surname", args.name.surname))
        .collect();

      existing =
        filterByVaultOwner(candidates, vaultOwnerId).find((candidate) => {
          // FH-R001: never match/merge two people with distinct non-empty fsIds.
          if (hasConflictingFsId(candidate.fsId, incomingFsId)) return false;

          const sameName =
            candidate.name.given.trim().toLowerCase() === args.name.given.trim().toLowerCase() &&
            candidate.name.surname.trim().toLowerCase() === args.name.surname.trim().toLowerCase();

          if (!sameName) return false;

          if (args.birth?.date?.year && candidate.birth?.date?.year) {
            return args.birth.date.year === candidate.birth.date.year;
          }

          return Boolean(args.name.given.trim());
        }) || null;
    }

    const payload = {
      vaultOwnerId,
      // FH-R001: never overwrite an existing non-empty FamilySearch ID.
      fsId: normalizeFsId(existing?.fsId) ?? incomingFsId,
      name: args.name,
      alternateNames: args.alternateNames ?? existing?.alternateNames,
      sex: args.sex,
      ...personLivingFields(args.living, existing),
      birth: args.birth ?? existing?.birth,
      death: args.death ?? existing?.death,
      notes: args.notes ?? existing?.notes,
      tags:
        args.tags && existing?.tags
          ? Array.from(new Set([...existing.tags, ...args.tags]))
          : args.tags ?? existing?.tags,
      updatedAt: now,
    };

    const verifiedOwner = await verifiedWebsiteOwner(ctx, vaultOwnerId);
    if (existing) {
      await ctx.db.patch(existing._id, payload);
      if (verifiedOwner && existing.vaultOwnerId === vaultOwnerId) {
        await appendPersonHistory(ctx, {
          vaultOwnerId, personId: existing._id, at: now, operation: "edit",
          source: "website", fields: changedPersonFields(existing, payload),
        });
      }
      return { personId: existing._id, created: false };
    }

    const personId = await ctx.db.insert("persons", {
      ...payload,
      researchStatus: "basic",
      createdAt: now,
    });
    if (verifiedOwner) {
      await appendPersonHistory(ctx, {
        vaultOwnerId, personId, at: now, operation: "create", source: "website", fields: [],
      });
    }
    return { personId, created: true };
  },
});

/**
 * Create the smallest useful private family picture in one transaction.
 *
 * This is intentionally narrower than a general tree editor: it only runs in
 * a workspace with no durable content, records two people and one explicit
 * relationship, and marks the information as the user's unsourced statement.
 * The operation id makes a lost-response retry safe without creating a second
 * family pair.
 */
export const startPrivateWorkspace = mutation({
  args: {
    vaultOwnerId: v.string(),
    operationId: v.string(),
    startingPerson: firstStartPersonValidator,
    relatedPerson: firstStartPersonValidator,
    relationship: v.union(v.literal("parent"), v.literal("child"), v.literal("partner")),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.startPrivateWorkspace",
      args.vaultOwnerId,
    );
    const operationId = args.operationId.trim();
    if (!operationId || operationId.length > 160) {
      throw new Error("First-start operation id must be between 1 and 160 characters");
    }

    const existingOperation = await ctx.db
      .query("persons")
      .withIndex("by_owner_creation_operation", (q) =>
        q.eq("vaultOwnerId", vaultOwnerId).eq("creationProvenance.operationId", operationId),
      )
      .collect();
    if (existingOperation.length > 0) {
      const starting = existingOperation.find((person) => person.creationRole === "starting_person");
      const related = existingOperation.find((person) => person.creationRole === "related_person");
      if (!starting || !related) throw new Error("First-start retry could not recover the complete family pair");
      const relationships = await ctx.db
        .query("relationships")
        .withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId))
        .collect();
      const relationship = relationships.find(
        (row) => row.creationProvenance?.operationId === operationId,
      );
      if (!relationship) throw new Error("First-start retry could not recover the relationship");
      return {
        startingPersonId: starting._id,
        relatedPersonId: related._id,
        relationshipId: relationship._id,
        deduplicated: true,
      };
    }

    if (!(await isFirstStartEligible(ctx, vaultOwnerId))) {
      throw new Error("First start is only available in an empty private workspace");
    }

    const identity = await ctx.auth.getUserIdentity();
    const now = Date.now();
    const provenance = {
      actorKind: "user" as const,
      actorId: identity?.subject ?? vaultOwnerId,
      method: "manual_first_start" as const,
      evidenceStatus: "unsourced" as const,
      operationId,
      recordedAt: now,
    };
    const startingName = {
      given: cleanManualName(args.startingPerson.given, "First person's given name"),
      surname: cleanManualName(args.startingPerson.surname ?? "", "First person's family name"),
    };
    const relatedName = {
      given: cleanManualName(args.relatedPerson.given, "Related person's given name"),
      surname: cleanManualName(args.relatedPerson.surname ?? "", "Related person's family name"),
    };

    if ((!startingName.given && !startingName.surname) || (!relatedName.given && !relatedName.surname)) {
      throw new Error("Each person needs a given name or surname.");
    }

    const personProvenance = {
      ...provenance,
      websiteActorVerified: await verifiedWebsiteOwner(ctx, vaultOwnerId) || undefined,
    };
    const startingPersonId = await ctx.db.insert("persons", {
      vaultOwnerId,
      name: startingName,
      sex: "unknown",
      living: args.startingPerson.living,
      researchStatus: "basic",
      creationProvenance: personProvenance,
      creationRole: "starting_person",
      createdAt: now,
      updatedAt: now,
    });
    const relatedPersonId = await ctx.db.insert("persons", {
      vaultOwnerId,
      name: relatedName,
      sex: "unknown",
      living: args.relatedPerson.living,
      researchStatus: "basic",
      creationProvenance: personProvenance,
      creationRole: "related_person",
      createdAt: now,
      updatedAt: now,
    });

    const type = args.relationship === "partner" ? ("Couple" as const) : ("ParentChild" as const);
    const person1 = args.relationship === "parent" ? relatedPersonId : startingPersonId;
    const person2 = args.relationship === "parent" ? startingPersonId : relatedPersonId;
    const relationshipId = await ctx.db.insert("relationships", {
      vaultOwnerId,
      type,
      childRelationType: type === "ParentChild" ? "Unknown" : undefined,
      person1,
      person2,
      creationProvenance: provenance,
      createdAt: now,
      updatedAt: now,
    });

    return { startingPersonId, relatedPersonId, relationshipId, deduplicated: false };
  },
});

export const upsertSource = mutation({
  args: {
    vaultOwnerId: v.string(),
    title: v.string(),
    type: sourceTypeValidator,
    overwrite: v.optional(v.boolean()),
    repository: v.optional(v.string()),
    url: v.optional(v.string()),
    fsId: v.optional(v.string()),
    importKey: v.optional(v.string()),
    author: v.optional(v.string()),
    publicationDate: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertSource",
      args.vaultOwnerId,
    );
    return await writeSource(ctx, args, vaultOwnerId);
  },
});

export const upsertCitation = mutation({
  args: {
    vaultOwnerId: v.string(),
    sourceId: v.id("sources"),
    isEvidence: v.boolean(),
    importKey: v.optional(v.string()),
    page: v.optional(v.string()),
    confidence: v.union(
      v.literal("very_high"),
      v.literal("high"),
      v.literal("medium"),
      v.literal("low"),
      v.literal("very_low")
    ),
    extractedText: v.optional(v.string()),
    editedText: v.optional(v.string()),
    url: v.optional(v.string()),
    accessDate: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertCitation",
      args.vaultOwnerId,
    );
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertCitation",
      vaultOwnerId,
      await ctx.db.get(args.sourceId),
      "Citation source",
    );
    return await writeCitation(ctx, args, vaultOwnerId);
  },
});

export const upsertEvent = mutation({
  args: {
    vaultOwnerId: v.string(),
    importKey: v.optional(v.string()),
    type: v.union(
      v.literal("birth"),
      v.literal("death"),
      v.literal("burial"),
      v.literal("baptism"),
      v.literal("christening"),
      v.literal("marriage"),
      v.literal("divorce"),
      v.literal("immigration"),
      v.literal("emigration"),
      v.literal("residence"),
      v.literal("occupation"),
      v.literal("military"),
      v.literal("census"),
      v.literal("naturalization"),
      v.literal("probate"),
      v.literal("land_record"),
      v.literal("custom")
    ),
    customType: v.optional(v.string()),
    date: v.optional(eventDateValidator),
    endDate: v.optional(eventEndDateValidator),
    place: v.optional(placeRefValidator),
    description: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertEvent",
      args.vaultOwnerId,
    );
    if (args.place?.placeId) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertEvent",
        vaultOwnerId,
        await ctx.db.get(args.place.placeId),
        "Event place",
      );
    }
    return await writeEvent(ctx, args, vaultOwnerId);
  },
});

export const upsertPersonEvent = mutation({
  args: {
    vaultOwnerId: v.string(),
    personId: v.id("persons"),
    eventId: v.id("events"),
    role: v.union(
      v.literal("primary"),
      v.literal("witness"),
      v.literal("officiant"),
      v.literal("family"),
      v.literal("other")
    ),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertPersonEvent",
      args.vaultOwnerId,
    );
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertPersonEvent",
      vaultOwnerId,
      await ctx.db.get(args.personId),
      "Person event person",
    );
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertPersonEvent",
      vaultOwnerId,
      await ctx.db.get(args.eventId),
      "Person event",
    );
    return await writePersonEvent(ctx, args, vaultOwnerId);
  },
});

export const upsertRelationship = mutation({
  args: {
    vaultOwnerId: v.string(),
    type: v.union(
      v.literal("Couple"),
      v.literal("ParentChild"),
      v.literal("Godparent"),
      v.literal("Guardian"),
      v.literal("Other")
    ),
    childRelationType: v.optional(
      v.union(
        v.literal("Biological"),
        v.literal("Adopted"),
        v.literal("Step"),
        v.literal("Foster"),
        v.literal("Guardianship"),
        v.literal("Unknown")
      )
    ),
    reviewStatus: v.optional(
      v.union(
        v.literal("proposed"),
        v.literal("accepted"),
        v.literal("rejected")
      )
    ),
    person1: v.id("persons"),
    person2: v.id("persons"),
    facts: v.optional(v.array(relationshipFactValidator)),
    familySearchId: v.optional(v.string()),
    importKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertRelationship",
      args.vaultOwnerId,
    );
    for (const personId of [args.person1, args.person2]) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertRelationship",
        vaultOwnerId,
        await ctx.db.get(personId),
        "Relationship person",
      );
    }
    for (const placeId of (args.facts ?? [])
      .map((fact) => fact.place?.placeId)
      .filter((id): id is NonNullable<typeof id> => Boolean(id))) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertRelationship",
        vaultOwnerId,
        await ctx.db.get(placeId),
        "Relationship fact place",
      );
    }
    return await writeRelationship(ctx, args, vaultOwnerId);
  },
});

export const upsertMedia = mutation({
  args: {
    vaultOwnerId: v.string(),
    type: v.union(
      v.literal("photo"),
      v.literal("document"),
      v.literal("scan"),
      v.literal("video"),
      v.literal("audio"),
      v.literal("other")
    ),
    title: v.string(),
    description: v.optional(v.string()),
    filePath: v.optional(v.string()),
    url: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    date: v.optional(
      v.object({
        year: v.optional(v.number()),
        month: v.optional(v.number()),
        day: v.optional(v.number()),
      })
    ),
    personIds: v.array(v.id("persons")),
    sourceId: v.optional(v.id("sources")),
    familySearchUrl: v.optional(v.string()),
    importKey: v.optional(v.string()),
    privacyLevel: v.optional(
      v.union(
        v.literal("private"),
        v.literal("family_review"),
        v.literal("publish_candidate"),
        v.literal("public_source")
      )
    ),
    reviewStatus: v.optional(
      v.union(
        v.literal("unreviewed"),
        v.literal("reviewed"),
        v.literal("redacted"),
        v.literal("rejected")
      )
    ),
    rightsStatus: v.optional(
      v.union(
        v.literal("unknown"),
        v.literal("owned"),
        v.literal("permitted"),
        v.literal("public_domain"),
        v.literal("restricted")
      )
    ),
    aiUseAllowed: v.optional(v.boolean()),
    privacyReviewNote: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertMedia",
      args.vaultOwnerId,
    );
    for (const personId of args.personIds) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertMedia",
        vaultOwnerId,
        await ctx.db.get(personId),
        "Media person",
      );
    }
    if (args.sourceId) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertMedia",
        vaultOwnerId,
        await ctx.db.get(args.sourceId),
        "Media source",
      );
    }
    const now = Date.now();
    let existing: Doc<"media"> | null = null;

    if (args.familySearchUrl) {
      const rows = await ctx.db
        .query("media")
        .withIndex("by_familySearchUrl", (q) => q.eq("familySearchUrl", args.familySearchUrl))
        .collect();
      existing = filterByVaultOwner(rows, vaultOwnerId)[0] ?? null;
    }

    if (!existing && args.importKey) {
      const matches = await ctx.db
        .query("media")
        .withIndex("by_import_key", (q) => q.eq("importKey", args.importKey))
        .collect();
      existing = filterByVaultOwner(matches, vaultOwnerId)[0] ?? null;
    }

    if(existing && (existing.storageId || existing.b2Original || existing.b2Renditions || existing.externalOriginal) &&
      (existing.type==="audio" || args.type==="audio" || (!args.mimeType?.startsWith("video/") && normalizeAudioMime(args.mimeType ?? ""))) &&
      (args.type!==existing.type || (args.mimeType!==undefined && args.mimeType!==existing.mimeType))) {
      // Changing an attached file's audio identity must go through stored-byte validation.
      throw new ConvexError(invalidAudioFileError());
    }
    const personIds = existing
      ? Array.from(new Set([...existing.personIds, ...args.personIds]))
      : args.personIds;

    const payload = {
      ...args,
      vaultOwnerId,
      personIds,
      updatedAt: now,
    };

    if (existing) {
      await ctx.db.patch(existing._id, payload);
      return { mediaId: existing._id, created: false };
    }

    const mediaId = await ctx.db.insert("media", {
      ...payload,
      createdAt: now,
    });

    return { mediaId, created: true };
  },
});

export const upsertSourceFact = mutation({
  args: {
    vaultOwnerId: v.string(),
    ...sourceFactFields,
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertSourceFact",
      args.vaultOwnerId,
    );
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertSourceFact",
      vaultOwnerId,
      await ctx.db.get(args.personId),
      "Source fact person",
    );
    const source = await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertSourceFact",
      vaultOwnerId,
      await ctx.db.get(args.sourceId),
      "Source fact source",
    );
    const citation = await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertSourceFact",
      vaultOwnerId,
      await ctx.db.get(args.citationId),
      "Source fact citation",
    );
    if (citation.sourceId !== source._id) {
      throw new Error("Source fact citation does not belong to the selected source");
    }
    return await writeSourceFact(ctx, args, vaultOwnerId);
  },
});

/**
 * Media byte storage.
 *
 * Family history research runs on scanned records and photographs. Until a
 * scan's *bytes* live in the vault, a chosen AI cannot read the census page —
 * only its title — because the `url` on an imported media row points at
 * FamilySearch, which answers the person's own signed-in browser and nothing
 * else. Convex file storage is private: an object is readable only by
 * owner-checked server code, never by URL, which is exactly the property the
 * protected evidence delivery needs.
 */
export const startMediaUpload = mutation({
  args: { vaultOwnerId: v.string(), mimeType:v.optional(v.string()), sha256:v.optional(v.string()), audioKind:v.optional(v.union(v.literal("audio"),v.literal("voicenote"))), sizeBytes:v.optional(v.number()), operationId:v.optional(v.string()), attemptId:v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireWebsitePerson(ctx);
    const identity=await ctx.auth.getUserIdentity();
    if(identity?.subject!==args.vaultOwnerId)throw new Error("Owner mismatch");
    await authorizeTenantMutation(ctx, "vaultMutations.startMediaUpload", args.vaultOwnerId);
    if((args.sizeBytes===undefined||!args.operationId) && (await limitsFor(ctx,args.vaultOwnerId)).enforcement==="on")throw new Error("Upload declaration required; retry with sizeBytes and operationId");
    const prior=args.operationId?await ctx.db.query("uploadReservations").withIndex("by_owner_operation",q=>q.eq("ownerId",args.vaultOwnerId).eq("operationId",args.operationId!)).unique():null;
    if(prior?.status==="reserved" && prior.expiresAt<=Date.now())await releaseExpiredWeb(ctx,prior);

    if(args.sizeBytes !== undefined && args.mimeType && !args.mimeType.startsWith("video/") && normalizeAudioMime(args.mimeType)) await assertFileSize(ctx,args.vaultOwnerId,args.audioKind ?? "audio",args.sizeBytes);
    const policy = { audioCaps: await fileCapsFor(ctx, args.vaultOwnerId), ...await audioPolicyFor(ctx, args.vaultOwnerId) };
    if (args.operationId && args.sha256 && args.mimeType && args.sizeBytes !== undefined) {
      const sha256 = assertSha256(args.sha256);
      const requestHash = JSON.stringify([sha256, args.sizeBytes, args.mimeType]);
      await assertFileSize(ctx, args.vaultOwnerId, "web", args.sizeBytes);
      const upload = await ctx.db.query("mediaDeduplicationReceipts")
        .withIndex("by_owner_operation_kind", q => q.eq("vaultOwnerId", args.vaultOwnerId)
          .eq("operationId", args.operationId!).eq("kind", "website_upload")).unique();
      if (upload) {
        if (upload.requestHash !== requestHash) throw new ConvexError("Operation conflict");
        const row = await ctx.db.get(upload.mediaId);
        if (!row || row.vaultOwnerId !== args.vaultOwnerId || row.archivedAt !== undefined) {
          throw new ConvexError("This upload is no longer in the vault. Start a new upload.");
        }
        return { ...policy, created: false, busy: false, uploadUrl: "", mediaId: upload.mediaId,
          storage: await summaryFor(ctx, args.vaultOwnerId) };
      }
      if (!prior || prior.status === "released") {
        const match = await matchingConvexMedia(ctx, args.vaultOwnerId, { sha256, sizeBytes: args.sizeBytes, mimeType: args.mimeType });
        if (match) {
          // The matched row must stay an active witness even if an earlier canonical row was trimmed.
          return { ...policy, created: false, busy: false, uploadUrl: "", deduplicated: true,
            existingStorageId: match.storageId, canonicalMediaId: match._id, savedBytes: args.sizeBytes,
            storage: await summaryFor(ctx, args.vaultOwnerId) };
        }
      }
    }
    const r=args.sizeBytes !== undefined && args.operationId ? await reserveOperation(ctx,args.vaultOwnerId,args.operationId,args.sizeBytes,"web","web") : null;
    const created=!!r&&(!prior||prior.status==="released"||prior.expiresAt<=Date.now());
    if(r && created)await ctx.db.patch(r._id,{attemptId:args.attemptId});
    const busy=!!r&&!created&&!r.mediaId&&!r.storageId;
    return { ...policy, created, busy, uploadUrl: busy ? "" : r?.mediaId || r?.storageId ? "" : await ctx.storage.generateUploadUrl(), mediaId:r?.mediaId, storageId:r?.storageId, storage:await summaryFor(ctx,args.vaultOwnerId) };
  },
});

/**
 * Attach uploaded bytes to a media row — a new one, or an existing row that
 * until now held only a remote reference.
 *
 * Review state is deliberately NOT set here. A newly uploaded file arrives
 * `unreviewed` with `aiUseAllowed: false`, so putting a file in the vault never
 * silently widens what an AI may read; the person still decides that in the
 * media review panel. Re-attaching bytes to a reviewed row resets it to
 * unreviewed for the same reason — the bytes under a review are not the bytes
 * the person reviewed.
 */
export const attachMediaFile = mutation({
  args: {
    vaultOwnerId: v.string(),
    operationId:v.optional(v.string()),
    mediaId: v.optional(v.id("media")),
    storageId: v.id("_storage"),
    storageSha256: v.optional(v.string()),
    deduplicatedFromMediaId: v.optional(v.id("media")),
    audioKind: v.optional(v.union(v.literal("audio"), v.literal("voicenote"))),
    title: v.string(),
    type: v.union(
      v.literal("photo"),
      v.literal("document"),
      v.literal("scan"),
      v.literal("video"),
      v.literal("audio"),
      v.literal("other")
    ),
    mimeType: v.string(),
    sizeBytes: v.number(),
    description: v.optional(v.string()),
    personIds: v.optional(v.array(v.id("persons"))),
  },
  handler: async (ctx, args) => {
    const person=await requireWebsitePerson(ctx);
    if(person.subject!==args.vaultOwnerId)throw new Error("Trust boundary denied: owner_mismatch");
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.attachMediaFile",
      args.vaultOwnerId,
    );
    if(args.mediaId){
      const target=await ctx.db.get(args.mediaId);
      if(!target||!matchesVaultOwner(target.vaultOwnerId,vaultOwnerId))throw new Error("Trust boundary denied: reference_owner_mismatch");
    }
    for (const personId of args.personIds ?? []) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.attachMediaFile",
        vaultOwnerId,
        await ctx.db.get(personId),
        "Media person",
      );
    }

    const another=await ctx.db.query("media").withIndex("by_storage",q=>q.eq("storageId",args.storageId)).filter(q=>q.neq(q.field("_id"),args.mediaId)).first();
    if (another && !args.deduplicatedFromMediaId) throw new Error("This stored file is already attached to another media item");
    const metadata=await ctx.db.system.get(args.storageId);
    if(!metadata) throw new Error("Stored file not found");
    await assertFileSize(ctx,vaultOwnerId,"web",metadata.size);
    if(!args.mimeType.startsWith("video/") && normalizeAudioMime(args.mimeType)) await assertFileSize(ctx,vaultOwnerId,"audio",metadata.size);
    const reservation=args.operationId ? await ctx.db.query("uploadReservations").withIndex("by_owner_operation",q=>q.eq("ownerId",vaultOwnerId).eq("operationId",args.operationId!)).unique() : null;
    const sha256 = storageSha256Hex(metadata.sha256);
    if (args.storageSha256 !== undefined && assertSha256(args.storageSha256) !== sha256) {
      throw new ConvexError("The stored file checksum did not match the upload.");
    }
    const file = { sha256, sizeBytes: metadata.size, mimeType: args.mimeType };
    const requestHash = JSON.stringify([sha256, metadata.size, args.mimeType]);
    let canonical: Doc<"media"> | null = null;
    if (args.deduplicatedFromMediaId) {
      if (args.mediaId || !args.operationId || !args.storageSha256 || args.sizeBytes !== metadata.size) {
        throw new ConvexError("A shared upload needs a new media item and matching file details.");
      }
      canonical = await authorizeOwnedReferenceMutation(ctx, "vaultMutations.attachMediaFile", vaultOwnerId,
        await ctx.db.get(args.deduplicatedFromMediaId), "Shared media item");
      if (canonical.storageId !== args.storageId || !await matchesConvexMedia(ctx, canonical, file)) {
        throw new ConvexError("The shared file is no longer available. Retry the upload.");
      }
    }
    const competing=await ctx.db.query("uploadReservations").withIndex("by_storage",q=>q.eq("storageId",args.storageId)).filter(q=>q.and(q.eq(q.field("status"),"reserved"),q.neq(q.field("_id"),reservation?._id))).first();
    if(competing)throw new Error("This file belongs to another pending upload");
    if(reservation?.storageId && reservation.storageId!==args.storageId) throw new Error("Operation conflict");
    if(reservation?.status==="committed" && reservation.mediaId) return {mediaId:reservation.mediaId,created:false};
    if(args.mediaId && (await ctx.db.get(args.mediaId))?.storageId===args.storageId){
      if(reservation?.status==="reserved")await releaseExpiredWeb(ctx,reservation);
      return {mediaId:args.mediaId,created:false,storage:await summaryFor(ctx,vaultOwnerId)};
    }
    if (args.operationId) {
      const receipt = await ctx.db.query("mediaDeduplicationReceipts").withIndex("by_owner_operation_kind", q =>
        q.eq("vaultOwnerId", vaultOwnerId).eq("operationId", args.operationId!).eq("kind", "website_upload")).unique();
      if (receipt) {
        if (receipt.requestHash !== requestHash) throw new ConvexError("Operation conflict");
        return { mediaId: receipt.mediaId, created: false, deduplicated: true, savedBytes: receipt.savedBytes,
          storage: await summaryFor(ctx, vaultOwnerId) };
      }
    }
    let durationSeconds: number | null | undefined;
    const storedAudio = metadata.contentType && !metadata.contentType.startsWith("video/") && normalizeAudioMime(metadata.contentType);
    if(args.type === "audio" || (!args.mimeType.startsWith("video/") && normalizeAudioMime(args.mimeType)) || storedAudio) {
      if (canonical) {
        durationSeconds = canonical.storageAudioDurationSeconds;
        if (durationSeconds === undefined || !normalizeAudioMime(args.mimeType)) throw new ConvexError(invalidAudioFileError());
        await assertFileSize(ctx, vaultOwnerId, args.audioKind ?? "audio", metadata.size);
        if (args.audioKind === "voicenote" && durationSeconds !== null) {
          const { maxVoiceNoteSeconds } = await audioPolicyFor(ctx, vaultOwnerId);
          if (checkVoiceNoteDuration(durationSeconds, maxVoiceNoteSeconds)) throw new ConvexError(voiceNoteTooLongError(durationSeconds, maxVoiceNoteSeconds));
        }
      } else {
        const proof=reservation?.audioValidation;
        const contentType=normalizeAudioMime(args.mimeType);
        if(!proof || reservation?.status!=="reserved" || reservation.expiresAt<=Date.now() ||
          proof.storageId!==args.storageId || proof.sizeBytes!==metadata.size || proof.sha256!==metadata.sha256 ||
          !contentType || proof.contentType!==contentType || (storedAudio && storedAudio!==proof.contentType))
          throw new ConvexError(invalidAudioFileError());
        await assertFileSize(ctx,vaultOwnerId,proof.audioKind,metadata.size);
        if(proof.audioKind==="voicenote" && proof.durationSeconds!==null) {
          const {maxVoiceNoteSeconds}=await audioPolicyFor(ctx,vaultOwnerId);
          if(checkVoiceNoteDuration(proof.durationSeconds,maxVoiceNoteSeconds)) throw new ConvexError(voiceNoteTooLongError(proof.durationSeconds,maxVoiceNoteSeconds));
        }
        durationSeconds = proof.durationSeconds;
      }
    }
    // Two concurrent uploads can both miss at start. Reuse the first attached
    // file at commit and release the second staged object and quota hold.
    if (!canonical && !args.mediaId && args.operationId && args.storageSha256 && reservation?.storageId === args.storageId) {
      canonical = await matchingConvexMedia(ctx, vaultOwnerId, file);
      if (canonical) await releaseExpiredWeb(ctx, reservation);
    }
    if (!canonical) await commitOperation(ctx,vaultOwnerId,args.operationId,metadata.size);
    else if (args.deduplicatedFromMediaId && reservation?.status === "reserved") await releaseExpiredWeb(ctx, reservation);
    const now = Date.now();
    const shared = {
      storageId: canonical?.storageId ?? args.storageId,
      storageSha256: sha256,
      storageAudioDurationSeconds: durationSeconds,
      transcript: undefined,
      title: args.title,
      type: args.type,
      mimeType: args.mimeType,
      sizeBytes: metadata.size,
      description: args.description,
      // A file the person just handed the product is not yet a file they said
      // an AI may read. That stays a separate, deliberate act.
      reviewStatus: "unreviewed" as const,
      aiUseAllowed: false,
      privacyLevel: "private" as const,
      updatedAt: now,
    };

    if (args.mediaId) {
      const existing = await ctx.db.get(args.mediaId);
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.attachMediaFile",
        vaultOwnerId,
        existing,
        "Media item",
      );
      // Replacing bytes leaves no orphan behind.
      if (existing?.storageId && existing.storageId !== args.storageId) {
        const aliases = await ctx.db.query("media").withIndex("by_storage", q => q.eq("storageId", existing.storageId)).take(2);
        if (aliases.every(alias => alias._id === existing._id)) {
          const oldFile = await ctx.db.system.get(existing.storageId);
          await ctx.storage.delete(existing.storageId);
          await removeStoredBytes(ctx, vaultOwnerId, oldFile?.size ?? existing.sizeBytes ?? 0);
        }
      }
      // A B2-backed item's pinned original and display copies would otherwise
      // keep winning over the new bytes in every delivery path. The new file
      // becomes the active one; the earlier B2 original is kept as history,
      // and its camera date/location proposal (read from those old bytes) goes
      // with it.
      const replacedB2Files = existing && (existing.b2Original || existing.b2Renditions)
        ? [
            ...(existing.replacedB2Files ?? []),
            {
              replacedAt: now,
              original: existing.b2Original,
              ...(existing.b2Renditions ? { renditions: existing.b2Renditions } : {}),
              ...(existing.metadataProposal ? { metadataProposal: existing.metadataProposal } : {}),
            },
          ]
        : existing?.replacedB2Files;
      await ctx.db.patch(args.mediaId, {
        ...shared,
        mediaState: undefined,
        renditionState: undefined,
        b2Original: undefined,
        b2Renditions: undefined,
        externalOriginal: undefined,
        trimmedOriginal: undefined,
        sharedBlobOfMediaId: undefined,
        metadataProposal: undefined,
        replacedB2Files,
        rightsStatus: existing?.rightsStatus ?? "unknown",
        personIds: Array.from(
          new Set([...(existing?.personIds ?? []), ...(args.personIds ?? [])]),
        ),
        privacyReviewNote:
          "A file was attached or replaced, so this item needs review again before an AI may read it.",
        reviewedAt: undefined,
      });
      if(reservation) await ctx.db.patch(reservation._id,{mediaId:args.mediaId});
      return { mediaId: args.mediaId, created: false, storage:await summaryFor(ctx,vaultOwnerId) };
    }

    const mediaId = await ctx.db.insert("media", {
      ...shared,
      sharedBlobOfMediaId: canonical?.sharedBlobOfMediaId ?? canonical?._id,
      vaultOwnerId,
      rightsStatus: "unknown",
      personIds: args.personIds ?? [],
      privacyReviewNote:
        "Uploaded to the vault. Set its rights and review it before an AI may read it.",
      createdAt: now,
    });
    if (canonical && args.operationId) {
      await ctx.db.insert("mediaDeduplicationReceipts", {
        kind: "website_upload", vaultOwnerId, operationId: args.operationId, requestHash, mediaId,
        linkedPersonIds: args.personIds ?? [], sharedBlob: true, savedBytes: metadata.size,
      });
      return { mediaId, created: true, deduplicated: true, savedBytes: metadata.size, storage: await summaryFor(ctx, vaultOwnerId) };
    }
    if(reservation) await ctx.db.patch(reservation._id,{mediaId});
    return { mediaId, created: true, storage:await summaryFor(ctx,vaultOwnerId) };
  },
});

export const reviewMedia = mutation({
  args: {
    vaultOwnerId: v.string(),
    mediaId: v.id("media"),
    privacyLevel: privacyLevelValidator,
    reviewStatus: mediaReviewStatusValidator,
    rightsStatus: rightsStatusValidator,
    aiUseAllowed: v.boolean(),
    privacyReviewNote: v.optional(v.string()),
    metadataDecision: v.optional(v.union(v.literal("pending"), v.literal("accepted"), v.literal("declined"))),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.reviewMedia",
      args.vaultOwnerId,
    );
    const media = await ctx.db.get(args.mediaId);
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.reviewMedia",
      vaultOwnerId,
      media,
      "Media item",
    );

    const now = Date.now();
    const decidedAt = new Date(now).toISOString();
    const metadataProposal = media?.metadataProposal && args.metadataDecision
      ? {
          ...media.metadataProposal,
          decision: args.metadataDecision,
          acceptedAt: args.metadataDecision === "accepted" ? decidedAt : undefined,
          declinedAt: args.metadataDecision === "declined" ? decidedAt : undefined,
        }
      : media?.metadataProposal;
    await ctx.db.patch(args.mediaId, {
      privacyLevel: args.privacyLevel,
      reviewStatus: args.reviewStatus,
      rightsStatus: args.rightsStatus,
      aiUseAllowed: args.aiUseAllowed,
      privacyReviewNote: args.privacyReviewNote,
      metadataProposal,
      reviewedAt: now,
      updatedAt: now,
    });

    return { mediaId: args.mediaId };
  },
});

export const upsertContextItemForPerson = mutation({
  args: {
    vaultOwnerId: v.string(),
    personIdentifier: v.string(),
    title: v.string(),
    itemType: contextItemTypeValidator,
    evidenceRole: contextEvidenceRoleValidator,
    content: v.string(),
    sourceLabel: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    provenanceNote: v.optional(v.string()),
    privacyLevel: privacyLevelValidator,
    reviewStatus: contextReviewStatusValidator,
    aiUseAllowed: v.boolean(),
    reviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertContextItemForPerson",
      args.vaultOwnerId,
    );
    const normalizedPersonId = ctx.db.normalizeId("persons", args.personIdentifier);
    const person =
      (normalizedPersonId ? await ctx.db.get(normalizedPersonId) : null) ??
      filterByVaultOwner(
        await ctx.db
          .query("persons")
          .withIndex("by_fsId", (q) => q.eq("fsId", args.personIdentifier))
          .collect(),
        vaultOwnerId
      )[0] ??
      null;

    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertContextItemForPerson",
      vaultOwnerId,
      person,
      "Person",
    );

    const now = Date.now();
    const contextItemId = await ctx.db.insert("contextItems", {
      vaultOwnerId,
      title: args.title,
      itemType: args.itemType,
      evidenceRole: args.evidenceRole,
      content: args.content,
      sourceLabel: args.sourceLabel,
      sourceUrl: args.sourceUrl,
      provenanceNote: args.provenanceNote,
      primaryPersonId: person._id,
      personIds: [person._id],
      placeIds: [],
      eventIds: [],
      storyIds: [],
      sourceIds: [],
      privacyLevel: args.privacyLevel,
      reviewStatus: args.reviewStatus,
      aiUseAllowed: args.aiUseAllowed,
      reviewNote: args.reviewNote,
      reviewedAt:
        args.reviewStatus === "reviewed" || args.reviewStatus === "redacted"
          ? now
          : undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { contextItemId };
  },
});

export const ensureResearchTask = mutation({
  args: {
    vaultOwnerId: v.string(),
    personId: v.optional(v.id("persons")),
    type: v.union(
      v.literal("source_extraction"),
      v.literal("record_search"),
      v.literal("conflict_resolution"),
      v.literal("story_writing"),
      v.literal("context_research"),
      v.literal("verification"),
      v.literal("other")
    ),
    title: v.string(),
    description: v.optional(v.string()),
    priority: v.union(v.literal("high"), v.literal("medium"), v.literal("low")),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.ensureResearchTask",
      args.vaultOwnerId,
    );
    if (args.personId) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.ensureResearchTask",
        vaultOwnerId,
        await ctx.db.get(args.personId),
        "Research task person",
      );
    }
    const existingRows = await ctx.db
      .query("researchTasks")
      .withIndex("by_person", (q) => q.eq("personId", args.personId))
      .collect();
    const existing = filterByVaultOwner(existingRows, vaultOwnerId);

    const match = existing.find((task) => task.title === args.title && task.status !== "done");
    if (match) {
      return { taskId: match._id, created: false };
    }

    const now = Date.now();
    const taskId = await ctx.db.insert("researchTasks", {
      ...args,
      vaultOwnerId,
      status: "todo",
      aiSuggested: true,
      createdAt: now,
      updatedAt: now,
    });

    return { taskId, created: true };
  },
});

export const upsertStoryDraft = mutation({
  args: {
    vaultOwnerId: v.string(),
    personId: v.id("persons"),
    type: storyTypeValidator,
    title: v.string(),
    content: v.string(),
    status: v.union(v.literal("draft"), v.literal("review"), v.literal("published")),
    generatedBy: v.union(v.literal("ai"), v.literal("human"), v.literal("ai_edited")),
    promptUsed: v.optional(v.string()),
    modelUsed: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    contextPackIds: v.optional(v.array(v.id("historicalContext"))),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertStoryDraft",
      args.vaultOwnerId,
    );
    if (args.status === "published") {
      await enforceStoryPolicyViolation(
        ctx,
        "vaultMutations.upsertStoryDraft",
        "direct_publish_bypass",
      );
    }

    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertStoryDraft",
      vaultOwnerId,
      await ctx.db.get(args.personId),
      "Person",
    );
    if (args.contextPackIds?.length) {
      const contextPacks = await Promise.all(args.contextPackIds.map((id) => ctx.db.get(id)));
      for (const contextPack of contextPacks) {
        await authorizeOwnedReferenceMutation(
          ctx,
          "vaultMutations.upsertStoryDraft",
          vaultOwnerId,
          contextPack,
          "Story context pack",
        );
      }
    }

    const now = Date.now();
    const existingRows = await ctx.db
      .query("stories")
      .withIndex("by_person", (q) => q.eq("personId", args.personId))
      .collect();
    const existing = filterByVaultOwner(existingRows, vaultOwnerId);

    const match =
      existing.find(
        (story) =>
          story.type === args.type &&
          story.title === args.title &&
          story.status !== "published"
      ) ?? null;

    const payload = {
      title: args.title,
      content: args.content,
      citationIds: match?.citationIds ?? [],
      sourceFactIds: match?.sourceFactIds,
      contextPackIds: args.contextPackIds ?? match?.contextPackIds,
      status: args.status,
      publicIndexing: match?.publicIndexing ?? "noindex" as const,
      generatedBy: args.generatedBy,
      promptUsed: args.promptUsed,
      modelUsed: args.modelUsed,
      tags: args.tags,
      updatedAt: now,
    };

    if (match) {
      const publicSlug = await buildStorySlugForPerson(ctx, {
        storyId: String(match._id),
        title: args.title,
        vaultOwnerId,
        functionName: "vaultMutations.upsertStoryDraft",
        personId: args.personId,
      });
      await ctx.db.patch(match._id, {
        ...payload,
        publicSlug: match.status === "published" ? match.publicSlug : publicSlug,
        secondReviewedAt: undefined,
        secondReviewContentHash: undefined,
      });
      return { storyId: match._id, created: false };
    }

    const storyId = await ctx.db.insert("stories", {
      vaultOwnerId,
      personId: args.personId,
      relationshipId: undefined,
      type: args.type,
      ...payload,
      createdAt: now,
    });
    await ctx.db.patch(storyId, {
      publicSlug: await buildStorySlugForPerson(ctx, {
        storyId: String(storyId),
        title: args.title,
        vaultOwnerId,
        functionName: "vaultMutations.upsertStoryDraft",
        personId: args.personId,
      }),
    });

    return { storyId, created: true };
  },
});

export const updateStoryStatus = mutation({
  args: {
    vaultOwnerId: v.string(),
    storyId: v.id("stories"),
    status: storyStatusValidator,
    // GEN-88 §A: the publish gate is now authoritative in the writer, not just
    // the Next API route. These carry the human-review confirmation the route
    // used to check on its own. Optional so non-publish transitions are
    // unaffected; enforced below only when transitioning to "published".
    humanReviewConfirmed: v.optional(v.boolean()),
    humanReviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.updateStoryStatus",
      args.vaultOwnerId,
    );
    const story = await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.updateStoryStatus",
      vaultOwnerId,
      await ctx.db.get(args.storyId),
      "Story",
    );

    let publishReadiness: ReturnType<typeof getBackendPublishReadiness> | undefined;
    if (args.status === "published") {
      const snapshot = await loadStoryScopedSnapshot(ctx, vaultOwnerId, args.storyId);
      const currentStory = snapshot?.stories.find((entry) => entry._id === args.storyId);
      if (!snapshot || !currentStory) throw new Error("Story not found");

      const bundle = buildStoryBundle(snapshot, currentStory);
      publishReadiness = getBackendPublishReadiness(bundle);
      const gateErrors = evaluateStoryPublishGate({
        story: {
          secondReviewRequired: story.secondReviewRequired,
          secondReviewedAt: story.secondReviewedAt,
          secondReviewContentHash: story.secondReviewContentHash,
        },
        readiness: {
          story: bundle.story,
          person: bundle.person,
          readiness: bundle.readiness,
          researchChecks: bundle.researchChecks,
          contextCoverage: bundle.contextCoverage,
          evidence: bundle.evidence,
          events: bundle.events,
          places: bundle.places,
          relationships: bundle.relationships,
          provisionalRelatives: bundle.provisionalRelatives,
          publishWarnings: bundle.publishWarnings,
        },
        currentContentHash: story.secondReviewRequired
          ? await hashStoryReviewContent(ctx, vaultOwnerId, snapshot, currentStory)
          : undefined,
        humanReviewConfirmed: args.humanReviewConfirmed,
        humanReviewNote: args.humanReviewNote,
      });

      if (gateErrors.length > 0) {
        await enforceStoryPolicyViolation(
          ctx,
          "vaultMutations.updateStoryStatus",
          "publish_gate_failed",
        );
      }
    }

    const now = Date.now();
    const publicSlug =
      story.publicSlug ??
      (await buildStorySlugForPerson(ctx, {
        storyId: String(story._id),
        title: story.title,
        vaultOwnerId,
        functionName: "vaultMutations.updateStoryStatus",
        personId: story.personId,
      }));

    await ctx.db.patch(args.storyId, {
      status: args.status,
      publicSlug,
      publicIndexing: story.publicIndexing ?? "noindex",
      reviewRequestedAt:
        args.status === "review" && story.status === "draft"
          ? now
          : story.reviewRequestedAt,
      reviewedAt:
        args.status === "published"
          ? now
          : story.reviewedAt,
      lastPublishedAt:
        args.status === "published"
          ? now
          : story.lastPublishedAt,
      updatedAt: now,
    });

    if (args.status === "published" && publishReadiness) {
      await ctx.db.insert("storyReviewEvents", {
        vaultOwnerId,
        storyId: args.storyId,
        personId: story.personId,
        eventType: "publish_confirmation",
        fromStatus: story.status,
        toStatus: "published",
        actorRole: "first_party_owner",
        humanReviewNote: args.humanReviewNote?.trim(),
        readinessSnapshot: toPublishAuditSnapshot(publishReadiness),
        blockerCount: publishReadiness.blockers.length,
        warningCount: publishReadiness.warnings.length,
        readinessScore: publishReadiness.score,
        createdAt: now,
        updatedAt: now,
      });
    }

    return { storyId: args.storyId, status: args.status, publishReadiness };
  },
});

export const updateStoryDraft = mutation({
  args: {
    vaultOwnerId: v.string(),
    storyId: v.id("stories"),
    title: v.string(),
    content: v.string(),
    type: v.optional(storyTypeValidator),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.updateStoryDraft",
      args.vaultOwnerId,
    );
    const story = await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.updateStoryDraft",
      vaultOwnerId,
      await ctx.db.get(args.storyId),
      "Story",
    );
    if (story.status === "published") {
      await enforceStoryPolicyViolation(
        ctx,
        "vaultMutations.updateStoryDraft",
        "published_edit_requires_review",
      );
    }

    const generatedBy = story.generatedBy === "ai" ? "ai_edited" : story.generatedBy;
    const now = Date.now();
    const title = args.title.trim();
    const shouldRefreshSlug = story.status !== "published";
    const publicSlug = shouldRefreshSlug
      ? await buildStorySlugForPerson(ctx, {
          storyId: String(story._id),
          title,
          vaultOwnerId,
          functionName: "vaultMutations.updateStoryDraft",
          personId: story.personId,
        })
      : story.publicSlug;

    await ctx.db.patch(args.storyId, {
      title,
      content: args.content.trim(),
      type: args.type ?? story.type,
      tags: args.tags,
      publicSlug,
      generatedBy,
      secondReviewedAt: undefined,
      secondReviewContentHash: undefined,
      updatedAt: now,
    });

    return { storyId: args.storyId, updatedAt: now };
  },
});

export const backfillStoryPublicSlugs = mutation({
  args: {
    vaultOwnerId: v.string(),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.backfillStoryPublicSlugs",
      args.vaultOwnerId,
    );
    const stories = await ctx.db.query("stories")
      .withIndex("by_owner", q => q.eq("vaultOwnerId", vaultOwnerId)).collect();
    const now = Date.now();
    let updated = 0;

    for (const story of stories) {
      if (story.publicSlug && story.publicIndexing) continue;
      await ctx.db.patch(story._id, {
        publicSlug:
          story.publicSlug ??
          (await buildStorySlugForPerson(ctx, {
            storyId: String(story._id),
            title: story.title,
            vaultOwnerId,
            functionName: "vaultMutations.backfillStoryPublicSlugs",
            personId: story.personId,
          })),
        publicIndexing: story.publicIndexing ?? "noindex",
        updatedAt: now,
      });
      updated += 1;
    }

    return { updated, checked: stories.length };
  },
});

export const assignStoryReviewer = mutation({
  args: {
    vaultOwnerId: v.string(),
    storyId: v.id("stories"),
    assignedReviewer: v.string(),
    secondReviewRequired: v.optional(v.boolean()),
    secondReviewer: v.optional(v.string()),
    secondReviewApproved: v.optional(v.boolean()),
    expectedReviewContentHash: v.optional(v.string()),
    actorRole: storyReviewActorRoleValidator,
    actorName: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.assignStoryReviewer",
      args.vaultOwnerId,
    );
    const story = await ctx.db.get(args.storyId);
    if (!story || !matchesVaultOwner(story.vaultOwnerId, vaultOwnerId)) {
      throw new Error("Story not found");
    }

    const now = Date.now();
    const assignedReviewer = args.assignedReviewer.trim();
    const secondReviewer = args.secondReviewer?.trim();
    const secondReviewRequired = args.secondReviewRequired ?? story.secondReviewRequired ?? false;
    const snapshot =
      secondReviewRequired && args.secondReviewApproved
        ? await loadStoryScopedSnapshot(ctx, vaultOwnerId, args.storyId)
        : null;
    if (secondReviewRequired && args.secondReviewApproved && !snapshot) {
      throw new Error("Story is unavailable for second review.");
    }
    const currentContentHash = snapshot
      ? await hashStoryReviewContent(ctx, vaultOwnerId, snapshot, story)
      : undefined;
    if (currentContentHash && args.expectedReviewContentHash !== currentContentHash) {
      throw new Error("The story or its linked material changed. Refresh and review the current version.");
    }
    // Issue #100: only preserve a prior second-review timestamp when its bound
    // content+links hash still matches the current story state and reviewer.
    const approvalStillCurrent = Boolean(
      story.secondReviewedAt &&
        currentContentHash &&
        story.secondReviewContentHash === currentContentHash &&
        story.secondReviewer === secondReviewer,
    );
    await ctx.db.patch(args.storyId, {
      assignedReviewer,
      secondReviewRequired,
      secondReviewer: secondReviewRequired ? secondReviewer : undefined,
      secondReviewedAt: currentContentHash ? (approvalStillCurrent ? story.secondReviewedAt : now) : undefined,
      secondReviewContentHash: currentContentHash,
      reviewRequestedAt: story.reviewRequestedAt ?? now,
      updatedAt: now,
    });

    const secondReviewNote = secondReviewRequired
      ? `Second approval${secondReviewer ? ` by ${secondReviewer}` : ""}${args.secondReviewApproved ? " marked complete" : " required"}.`
      : undefined;
    const eventId = await ctx.db.insert("storyReviewEvents", {
      vaultOwnerId,
      storyId: args.storyId,
      personId: story.personId,
      eventType: "assignment",
      fromStatus: story.status,
      toStatus: story.status,
      actorRole: args.actorRole,
      actorName: args.actorName,
      assignedTo: assignedReviewer,
      humanReviewNote: [args.note, secondReviewNote].filter(Boolean).join(" ") || undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { storyId: args.storyId, eventId, assignedReviewer, updatedAt: now };
  },
});

export const recordStoryReviewEvent = mutation({
  args: {
    vaultOwnerId: v.string(),
    storyId: v.id("stories"),
    eventType: storyReviewEventTypeValidator,
    fromStatus: v.optional(storyStatusValidator),
    toStatus: v.optional(storyStatusValidator),
    actorRole: storyReviewActorRoleValidator,
    actorName: v.optional(v.string()),
    assignedTo: v.optional(v.string()),
    reviewerName: v.optional(v.string()),
    humanReviewNote: v.optional(v.string()),
    readinessSnapshot: v.optional(v.any()),
    blockerCount: v.optional(v.number()),
    warningCount: v.optional(v.number()),
    readinessScore: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.recordStoryReviewEvent",
      args.vaultOwnerId,
    );
    const story = await ctx.db.get(args.storyId);
    if (!story || !matchesVaultOwner(story.vaultOwnerId, vaultOwnerId)) {
      throw new Error("Story not found");
    }

    const now = Date.now();
    const eventId = await ctx.db.insert("storyReviewEvents", {
      vaultOwnerId,
      storyId: args.storyId,
      personId: story.personId,
      eventType: args.eventType,
      fromStatus: args.fromStatus,
      toStatus: args.toStatus,
      actorRole: args.actorRole,
      actorName: args.actorName,
      assignedTo: args.assignedTo,
      reviewerName: args.reviewerName,
      humanReviewNote: args.humanReviewNote,
      readinessSnapshot: args.readinessSnapshot,
      blockerCount: args.blockerCount,
      warningCount: args.warningCount,
      readinessScore: args.readinessScore,
      createdAt: now,
      updatedAt: now,
    });

    if (args.eventType === "publish_preview") {
      await ctx.db.patch(args.storyId, {
        lastPublishPreviewAt: now,
        updatedAt: now,
      });
    }

    return { storyId: args.storyId, eventId, updatedAt: now };
  },
});

export const upsertHistoricalContext = mutation({
  args: {
    vaultOwnerId: v.string(),
    placeId: v.optional(v.id("places")),
    timePeriod: v.object({
      startYear: v.number(),
      endYear: v.number(),
    }),
    topic: historicalContextTopicValidator,
    title: v.string(),
    content: v.string(),
    sources: v.array(v.string()),
    packType: v.optional(researchPackTypeValidator),
    templateVersion: v.optional(v.string()),
    privacyLevel: v.optional(privacyLevelValidator),
    reviewStatus: v.optional(contextReviewStatusValidator),
    aiUseAllowed: v.optional(v.boolean()),
    categoryBlocks: v.optional(v.array(researchPackCategoryBlockValidator)),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertHistoricalContext",
      args.vaultOwnerId,
    );
    if (args.placeId) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertHistoricalContext",
        vaultOwnerId,
        await ctx.db.get(args.placeId),
        "Historical context place",
      );
    }
    const now = Date.now();
    const candidates = await ctx.db.query("historicalContext")
      .withIndex("by_owner_place_order", q => q.eq("vaultOwnerId", vaultOwnerId)
        .eq("archivedAt", undefined).eq("placeId", args.placeId))
      .collect();
    const existing =
      candidates.find(
        (entry) =>
          entry.topic === args.topic &&
          entry.title.trim().toLowerCase() === args.title.trim().toLowerCase() &&
          entry.timePeriod.startYear === args.timePeriod.startYear &&
          entry.timePeriod.endYear === args.timePeriod.endYear
      ) ?? null;

    const payload = {
      vaultOwnerId,
      placeId: args.placeId,
      timePeriod: args.timePeriod,
      topic: args.topic,
      title: args.title.trim(),
      content: args.content.trim(),
      sources: args.sources.map((source) => source.trim()).filter(Boolean),
      packType: args.packType,
      templateVersion: args.templateVersion?.trim() || undefined,
      privacyLevel: args.privacyLevel ?? "private" as const,
      reviewStatus: args.reviewStatus ?? "unreviewed" as const,
      aiUseAllowed: args.aiUseAllowed ?? false,
      categoryBlocks: args.categoryBlocks?.map((block) => ({
        category: block.category,
        summary: block.summary.trim(),
        sourcedClaims: block.sourcedClaims
          .map((claim) => ({
            text: claim.text.trim(),
            sourceRefs: claim.sourceRefs.map((sourceRef) => sourceRef.trim()).filter(Boolean),
            confidence: claim.confidence,
          }))
          .filter((claim) => claim.text.length > 0),
        synthesisNotes: block.synthesisNotes?.trim() || undefined,
      })).filter((block) => block.summary.length > 0 || block.sourcedClaims.length > 0 || block.synthesisNotes),
      updatedAt: now,
    };

    const historicalContextId = existing
      ? existing._id
      : await ctx.db.insert("historicalContext", {
          ...payload,
          createdAt: now,
        });

    if (existing) {
      await ctx.db.patch(existing._id, payload);
    }

    const logMatches = await ctx.db
      .query("researchLog")
      .withIndex("by_entity_activity", (q) =>
        q
          .eq("entityType", "historicalContext")
          .eq("entityId", historicalContextId)
          .eq("activityType", "context_research")
      )
      .collect();
    const logEntry = filterByVaultOwner(logMatches, vaultOwnerId)[0] ?? null;
    const summary = `Context report: ${payload.title}`;
    const details = [
      `Topic: ${payload.topic.replace(/_/g, " ")}`,
      `Years: ${payload.timePeriod.startYear}-${payload.timePeriod.endYear}`,
      payload.placeId ? `Place ID: ${payload.placeId}` : "Vault-wide context",
      payload.sources.length > 0 ? `Sources: ${payload.sources.join("; ")}` : "Sources: none recorded",
      payload.packType ? `Pack type: ${payload.packType}` : "Pack type: untyped context report",
      `Review: ${payload.reviewStatus}; privacy: ${payload.privacyLevel}; AI use: ${payload.aiUseAllowed ? "allowed" : "blocked"}`,
    ].join("\n");

    if (logEntry) {
      await ctx.db.patch(logEntry._id, {
        status: "done",
        summary,
        details,
        completedAt: now,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("researchLog", {
        vaultOwnerId,
        entityType: "historicalContext",
        entityId: historicalContextId,
        activityType: "context_research",
        status: "done",
        summary,
        details,
        outputRefs: [`historicalContext:${String(historicalContextId)}`],
        createdAt: now,
        updatedAt: now,
        completedAt: now,
      });
    }

    return { historicalContextId, created: !existing };
  },
});

export const upsertProvisionalRelative = mutation({
  args: {
    vaultOwnerId: v.string(),
    anchorPersonId: v.id("persons"),
    anchorPersonFsId: v.optional(v.string()),
    displayName: v.string(),
    relationshipHint: v.optional(v.string()),
    familySearchId: v.optional(v.string()),
    sourceKey: v.string(),
    sourceTitle: v.optional(v.string()),
    possibleBirthYear: v.optional(v.number()),
    possibleDeathYear: v.optional(v.number()),
    possiblePlaces: v.optional(v.array(v.string())),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertProvisionalRelative",
      args.vaultOwnerId,
    );
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertProvisionalRelative",
      vaultOwnerId,
      await ctx.db.get(args.anchorPersonId),
      "Provisional relative anchor",
    );
    const now = Date.now();
    const dedupeKey = buildProvisionalDedupeKey({
      vaultOwnerId,
      anchorPersonId: args.anchorPersonId,
      displayName: args.displayName,
      relationshipHint: args.relationshipHint,
    });

    const candidates = await ctx.db
      .query("provisionalRelatives")
      .withIndex("by_dedupe_key", (q) => q.eq("dedupeKey", dedupeKey))
      .collect();
    const existing = filterByVaultOwner(candidates, vaultOwnerId)[0] ?? null;

    if (existing) {
      await ctx.db.patch(existing._id, {
        anchorPersonFsId: args.anchorPersonFsId ?? existing.anchorPersonFsId,
        relationshipHint: args.relationshipHint ?? existing.relationshipHint,
        familySearchId: args.familySearchId ?? existing.familySearchId,
        sourceKeys: Array.from(new Set([...existing.sourceKeys, args.sourceKey])),
        sourceTitles: Array.from(new Set([...(existing.sourceTitles || []), ...(args.sourceTitle ? [args.sourceTitle] : [])])),
        evidenceCount: existing.evidenceCount + 1,
        possibleBirthYear: args.possibleBirthYear ?? existing.possibleBirthYear,
        possibleDeathYear: args.possibleDeathYear ?? existing.possibleDeathYear,
        possiblePlaces: Array.from(new Set([...(existing.possiblePlaces || []), ...(args.possiblePlaces || [])])),
        notes: args.notes ?? existing.notes,
        updatedAt: now,
      });
      return { provisionalId: existing._id, created: false };
    }

    const provisionalId = await ctx.db.insert("provisionalRelatives", {
      vaultOwnerId,
      anchorPersonId: args.anchorPersonId,
      anchorPersonFsId: args.anchorPersonFsId,
      displayName: args.displayName,
      relationshipHint: args.relationshipHint,
      dedupeKey,
      familySearchId: args.familySearchId,
      possibleBirthYear: args.possibleBirthYear,
      possibleDeathYear: args.possibleDeathYear,
      possiblePlaces: args.possiblePlaces,
      sourceKeys: [args.sourceKey],
      sourceTitles: args.sourceTitle ? [args.sourceTitle] : [],
      evidenceCount: 1,
      mergeState: "provisional",
      canonicalPersonId: undefined,
      notes: args.notes,
      createdAt: now,
      updatedAt: now,
    });

    return { provisionalId, created: true };
  },
});

export const upsertResearchCheck = mutation({
  args: {
    vaultOwnerId: v.string(),
    personId: v.id("persons"),
    personFsId: v.optional(v.string()),
    checkKey: v.string(),
    status: researchCheckStatusValidator,
    applicability: researchCheckApplicabilityValidator,
    completionSource: researchCheckSourceValidator,
    confidence: v.number(),
    summary: v.optional(v.string()),
    notes: v.optional(v.string()),
    linkedSourceIds: v.optional(v.array(v.id("sources"))),
    linkedPlaceIds: v.optional(v.array(v.id("places"))),
    linkedPersonIds: v.optional(v.array(v.id("persons"))),
    lastReviewedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.upsertResearchCheck",
      args.vaultOwnerId,
    );
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.upsertResearchCheck",
      vaultOwnerId,
      await ctx.db.get(args.personId),
      "Research check person",
    );
    for (const sourceId of args.linkedSourceIds ?? []) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertResearchCheck",
        vaultOwnerId,
        await ctx.db.get(sourceId),
        "Research check source",
      );
    }
    for (const placeId of args.linkedPlaceIds ?? []) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertResearchCheck",
        vaultOwnerId,
        await ctx.db.get(placeId),
        "Research check place",
      );
    }
    for (const personId of args.linkedPersonIds ?? []) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.upsertResearchCheck",
        vaultOwnerId,
        await ctx.db.get(personId),
        "Research check linked person",
      );
    }
    const now = Date.now();
    const existingRows = await ctx.db
      .query("researchChecks")
      .withIndex("by_person_check", (q) => q.eq("personId", args.personId).eq("checkKey", args.checkKey))
      .collect();
    const existing = filterByVaultOwner(existingRows, vaultOwnerId)[0] ?? null;

    const payload = {
      vaultOwnerId,
      personFsId: args.personFsId,
      status: args.status,
      applicability: args.applicability,
      completionSource: args.completionSource,
      confidence: args.confidence,
      summary: args.summary,
      notes: args.notes,
      linkedSourceIds: args.linkedSourceIds,
      linkedPlaceIds: args.linkedPlaceIds,
      linkedPersonIds: args.linkedPersonIds,
      lastReviewedAt: args.lastReviewedAt ?? now,
      updatedAt: now,
    };

    if (existing) {
      await ctx.db.patch(existing._id, payload);
      return { checkId: existing._id, created: false };
    }

    const checkId = await ctx.db.insert("researchChecks", {
      personId: args.personId,
      checkKey: args.checkKey,
      ...payload,
      createdAt: now,
    });
    return { checkId, created: true };
  },
});

export const bulkRefreshResearchChecks = mutation({
  args: {
    vaultOwnerId: v.string(),
    personId: v.id("persons"),
    source: researchCheckSourceValidator,
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.bulkRefreshResearchChecks",
      args.vaultOwnerId,
    );
    const now = Date.now();
    const person = await ctx.db.get(args.personId);
    if (!person || !matchesVaultOwner(person.vaultOwnerId, vaultOwnerId)) {
      return { updated: 0 };
    }

    // GEN-93: replace 13 full-table .collect() scans with indexed per-person
    // reads. `inferResearchChecks` consumes every array only through
    // order-insensitive reductions (.length / .some / .every / keyword scans /
    // .includes) and the mutation loop matches existing checks by checkKey, so
    // the index ordering of these reads does not change the computed output.
    const personKey = person.fsId || String(person._id);
    const personFsId = person.fsId;

    const [
      relationshipsAsPerson1,
      relationshipsAsPerson2,
      personEvents,
      personMedia,
      ownedDocuments,
      ownedStoriesRaw,
      importRunsByPerson,
      importRunsByFsId,
      ownedChecksRaw,
      provisionalByAnchor,
      personLinks,
    ] = await Promise.all([
      ctx.db
        .query("relationships")
        .withIndex("by_person1", (q) => q.eq("person1", args.personId))
        .collect(),
      ctx.db
        .query("relationships")
        .withIndex("by_person2", (q) => q.eq("person2", args.personId))
        .collect(),
      ctx.db
        .query("personEvents")
        .withIndex("by_person", (q) => q.eq("personId", args.personId))
        .collect(),
      ctx.db
        .query("media")
        .withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId))
        .collect(),
      ctx.db
        .query("documents")
        .withIndex("by_personId", (q) => q.eq("personId", personKey))
        .collect(),
      ctx.db
        .query("stories")
        .withIndex("by_person", (q) => q.eq("personId", args.personId))
        .collect(),
      ctx.db
        .query("importRuns")
        .withIndex("by_person", (q) => q.eq("personId", args.personId))
        .collect(),
      // importRuns.personFsId is a non-optional string, so the original
      // predicate `run.personFsId === person.fsId` can only match when
      // person.fsId is defined. When undefined, there are no fsId matches.
      personFsId
        ? ctx.db
            .query("importRuns")
            .withIndex("by_person_fsId", (q) => q.eq("personFsId", personFsId))
            .collect()
        : Promise.resolve([] as Doc<"importRuns">[]),
      ctx.db
        .query("researchChecks")
        .withIndex("by_person", (q) => q.eq("personId", args.personId))
        .collect(),
      ctx.db
        .query("provisionalRelatives")
        .withIndex("by_anchor", (q) => q.eq("anchorPersonId", args.personId))
        .collect(),
      ctx.db
        .query("citationLinks")
        .withIndex("by_target", (q) => q.eq("targetType", "person").eq("targetId", String(args.personId)))
        .collect(),
    ]);

    // Relationships: union of person1/person2 matches, deduped, owner-scoped.
    const relationshipById = new Map<string, Doc<"relationships">>();
    for (const relationship of [...relationshipsAsPerson1, ...relationshipsAsPerson2]) {
      relationshipById.set(String(relationship._id), relationship);
    }
    const ownedRelationships = filterByVaultOwner(
      Array.from(relationshipById.values()),
      vaultOwnerId
    );

    const ownedPersonEvents = filterByVaultOwner(personEvents, vaultOwnerId);
    // Resolve events by id from the person's event links (owner-scoped). Dedup
    // by eventId so a person with multiple links to one event yields it once,
    // matching the original events-table filter (a table is unique by _id).
    const uniqueEventIds = Array.from(
      new Set(ownedPersonEvents.map((link) => String(link.eventId)))
    );
    const ownedEvents = (
      await Promise.all(
        uniqueEventIds.map((id) => ctx.db.get(id as Doc<"events">["_id"]))
      )
    ).filter(
      (event): event is Doc<"events"> =>
        event !== null && matchesVaultOwner(event.vaultOwnerId, vaultOwnerId)
    );

    const ownedMedia = filterByVaultOwner(personMedia, vaultOwnerId).filter((item) =>
      item.personIds.includes(args.personId)
    );
    const ownedStories = filterByVaultOwner(ownedStoriesRaw, vaultOwnerId);
    const ownedImportRuns = (() => {
      const byId = new Map<string, Doc<"importRuns">>();
      for (const run of [...importRunsByPerson, ...importRunsByFsId]) {
        byId.set(String(run._id), run);
      }
      return filterByVaultOwner(Array.from(byId.values()), vaultOwnerId);
    })();
    const ownedChecks = filterByVaultOwner(ownedChecksRaw, vaultOwnerId);
    const ownedProvisional = filterByVaultOwner(provisionalByAnchor, vaultOwnerId).filter(
      (relative) => relative.mergeState === "provisional"
    );

    // Citation links: person-target links read by index, plus event-target
    // links for this person's events (read per event by index).
    const eventLinkLists = await Promise.all(
      ownedEvents.map((event) =>
        ctx.db
          .query("citationLinks")
          .withIndex("by_target", (q) =>
            q.eq("targetType", "event").eq("targetId", String(event._id))
          )
          .collect()
      )
    );
    const linkById = new Map<string, Doc<"citationLinks">>();
    for (const link of [...personLinks, ...eventLinkLists.flat()]) {
      linkById.set(String(link._id), link);
    }
    const ownedLinks = filterByVaultOwner(Array.from(linkById.values()), vaultOwnerId);

    // Resolve citations by id from the gathered links (owner-scoped), then
    // resolve sources by id from those citations.
    const citationIds = Array.from(new Set(ownedLinks.map((link) => String(link.citationId))));
    const ownedCitations = (
      await Promise.all(citationIds.map((id) => ctx.db.get(id as Doc<"citations">["_id"])))
    ).filter(
      (citation): citation is Doc<"citations"> =>
        citation !== null && matchesVaultOwner(citation.vaultOwnerId, vaultOwnerId)
    );
    const sourceIds = Array.from(new Set(ownedCitations.map((citation) => String(citation.sourceId))));
    const ownedSources = (
      await Promise.all(sourceIds.map((id) => ctx.db.get(id as Doc<"sources">["_id"])))
    ).filter(
      (source): source is Doc<"sources"> =>
        source !== null && matchesVaultOwner(source.vaultOwnerId, vaultOwnerId)
    );

    const placeIds = new Set(
      [person.birth?.place?.placeId, person.death?.place?.placeId, ...ownedEvents.map((event) => event.place?.placeId)]
        .filter(Boolean)
        .map(String)
    );
    const ownedPlaces = (
      await Promise.all(
        Array.from(placeIds).map((id) => ctx.db.get(id as Doc<"places">["_id"]))
      )
    ).filter(
      (place): place is Doc<"places"> =>
        place !== null && matchesVaultOwner(place.vaultOwnerId, vaultOwnerId)
    );

    const inferred = inferResearchChecks({
      person,
      sources: ownedSources,
      events: ownedEvents,
      relationships: ownedRelationships,
      media: ownedMedia,
      documents: ownedDocuments,
      stories: ownedStories,
      places: ownedPlaces,
      importRuns: ownedImportRuns,
      provisionalRelatives: ownedProvisional,
      existingChecks: ownedChecks,
    });

    let updated = 0;
    for (const check of inferred) {
      const existing = ownedChecks.find((row) => row.checkKey === check.checkKey);
      const payload = {
        vaultOwnerId,
        personId: args.personId,
        personFsId: person.fsId,
        checkKey: check.checkKey,
        status: check.status,
        applicability: check.applicability,
        completionSource:
          args.source === "import" && check.completionSource === "inferred"
            ? "import"
            : (check.completionSource as "inferred" | "user" | "ai_agent" | "import"),
        confidence: check.confidence,
        summary: "summary" in check ? check.summary : undefined,
        notes: "notes" in check ? check.notes : undefined,
        linkedSourceIds: "linkedSourceIds" in check ? check.linkedSourceIds : [],
        linkedPlaceIds: "linkedPlaceIds" in check ? check.linkedPlaceIds : [],
        linkedPersonIds: "linkedPersonIds" in check ? check.linkedPersonIds : [],
        lastReviewedAt: now,
        updatedAt: now,
      };
      if (existing) {
        if (existing.completionSource === "user" || existing.completionSource === "ai_agent") {
          continue;
        }
        await ctx.db.patch(existing._id, payload);
      } else {
        await ctx.db.insert("researchChecks", {
          ...payload,
          createdAt: now,
        });
      }
      updated += 1;
    }

    return { updated };
  },
});

export const createResearchTask = mutation({
  args: {
    vaultOwnerId: v.string(),
    personId: v.optional(v.id("persons")),
    title: v.string(),
    description: v.optional(v.string()),
    priority: v.union(v.literal("high"), v.literal("medium"), v.literal("low")),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.createResearchTask",
      args.vaultOwnerId,
    );
    if (args.personId) {
      await authorizeOwnedReferenceMutation(
        ctx,
        "vaultMutations.createResearchTask",
        vaultOwnerId,
        await ctx.db.get(args.personId),
        "Research task person",
      );
    }
    const now = Date.now();
    const taskId = await ctx.db.insert("researchTasks", {
      vaultOwnerId,
      personId: args.personId,
      type: "other",
      title: args.title,
      description: args.description,
      status: "todo",
      priority: args.priority,
      aiSuggested: false,
      createdAt: now,
      updatedAt: now,
    });
    return { taskId };
  },
});

export const promoteProvisionalRelative = mutation({
  args: {
    vaultOwnerId: v.string(),
    provisionalId: v.id("provisionalRelatives"),
    humanReviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.promoteProvisionalRelative",
      args.vaultOwnerId,
    );
    const now = Date.now();
    const provisional = await ctx.db.get(args.provisionalId);
    if (!provisional || !matchesVaultOwner(provisional.vaultOwnerId, vaultOwnerId)) {
      throw new Error("Provisional relative not found");
    }
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.promoteProvisionalRelative",
      vaultOwnerId,
      await ctx.db.get(provisional.anchorPersonId),
      "Provisional relative anchor",
    );
    if (provisional.mergeState !== "provisional") {
      throw new Error("This provisional relative has already been resolved");
    }

    const existingPerson = provisional.familySearchId
      ? filterByVaultOwner(
          await ctx.db
            .query("persons")
            .withIndex("by_fsId", (q) => q.eq("fsId", provisional.familySearchId!))
            .collect(),
          vaultOwnerId
        )[0] ?? null
      : null;
    if (existingPerson && existingPerson._id === provisional.anchorPersonId) {
      throw new Error("Provisional relative resolves to the anchor person and cannot be promoted");
    }

    const target =
      existingPerson ||
      (await ctx.db.insert("persons", {
        vaultOwnerId,
        fsId: provisional.familySearchId,
        name: {
          given: provisional.displayName.split(/\s+/).slice(0, -1).join(" ") || provisional.displayName,
          surname: provisional.displayName.split(/\s+/).slice(-1)[0] || provisional.displayName,
        },
        sex: "unknown",
        // A provisional identity can carry a possible death year, but is not proof.
        living: true,
        researchStatus: "not_started",
        notes: provisional.notes,
        createdAt: now,
        updatedAt: now,
      }));

    const canonicalPersonId = typeof target === "object" ? target._id : target;
    await ctx.db.patch(args.provisionalId, {
      mergeState: "promoted",
      canonicalPersonId,
      updatedAt: now,
    });
    await ctx.db.insert("researchLog", {
      vaultOwnerId,
      entityType: "person",
      entityId: canonicalPersonId,
      activityType: "other",
      status: "done",
      summary: `Promoted provisional relative: ${provisional.displayName}`,
      details: [
        `Provisional ID: ${String(args.provisionalId)}`,
        `Anchor person ID: ${String(provisional.anchorPersonId)}`,
        provisional.relationshipHint ? `Relationship hint: ${provisional.relationshipHint}` : null,
        provisional.familySearchId ? `FamilySearch ID: ${provisional.familySearchId}` : null,
        `Evidence count: ${provisional.evidenceCount}`,
        args.humanReviewNote ? `Human review note: ${args.humanReviewNote}` : "Human review note: not recorded",
      ].filter(Boolean).join("\n"),
      outputRefs: [`provisionalRelative:${String(args.provisionalId)}`],
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    });

    return { personId: canonicalPersonId };
  },
});

export const mergeProvisionalRelative = mutation({
  args: {
    vaultOwnerId: v.string(),
    provisionalId: v.id("provisionalRelatives"),
    targetPersonId: v.id("persons"),
    humanReviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { owner: vaultOwnerId } = await authorizeTenantMutation(
      ctx,
      "vaultMutations.mergeProvisionalRelative",
      args.vaultOwnerId,
    );
    const now = Date.now();
    const provisional = await ctx.db.get(args.provisionalId);
    const target = await ctx.db.get(args.targetPersonId);
    if (
      !provisional ||
      !target ||
      !matchesVaultOwner(provisional.vaultOwnerId, vaultOwnerId) ||
      !matchesVaultOwner(target.vaultOwnerId, vaultOwnerId)
    ) {
      throw new Error("Could not merge provisional relative");
    }
    await authorizeOwnedReferenceMutation(
      ctx,
      "vaultMutations.mergeProvisionalRelative",
      vaultOwnerId,
      await ctx.db.get(provisional.anchorPersonId),
      "Provisional relative anchor",
    );
    if (provisional.mergeState !== "provisional") {
      throw new Error("This provisional relative has already been resolved");
    }
    if (provisional.anchorPersonId === args.targetPersonId) {
      throw new Error("Choose a different canonical person than the anchor person");
    }
    if (provisional.familySearchId && target.fsId && provisional.familySearchId !== target.fsId) {
      throw new Error("Target FamilySearch ID does not match this provisional relative");
    }

    await ctx.db.patch(args.provisionalId, {
      mergeState: "merged",
      canonicalPersonId: args.targetPersonId,
      updatedAt: now,
    });
    await ctx.db.insert("researchLog", {
      vaultOwnerId,
      entityType: "person",
      entityId: args.targetPersonId,
      activityType: "other",
      status: "done",
      summary: `Merged provisional relative into ${formatPersonName(target)}`,
      details: [
        `Provisional relative: ${provisional.displayName}`,
        `Provisional ID: ${String(args.provisionalId)}`,
        `Anchor person ID: ${String(provisional.anchorPersonId)}`,
        provisional.relationshipHint ? `Relationship hint: ${provisional.relationshipHint}` : null,
        provisional.familySearchId ? `FamilySearch ID: ${provisional.familySearchId}` : null,
        `Evidence count: ${provisional.evidenceCount}`,
        args.humanReviewNote ? `Human review note: ${args.humanReviewNote}` : "Human review note: not recorded",
      ].filter(Boolean).join("\n"),
      outputRefs: [`provisionalRelative:${String(args.provisionalId)}`],
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    });

    return { success: true };
  },
});

export const stageMediaUpload=mutation({args:{vaultOwnerId:v.string(),operationId:v.string(),attemptId:v.optional(v.string()),storageId:v.id("_storage")},handler:async(ctx,args)=>{
 const person=await requireWebsitePerson(ctx);if(person.subject!==args.vaultOwnerId)throw new Error("Owner mismatch");
 await authorizeTenantMutation(ctx,"vaultMutations.startMediaUpload",args.vaultOwnerId);
 const r=await ctx.db.query("uploadReservations").withIndex("by_owner_operation",q=>q.eq("ownerId",args.vaultOwnerId).eq("operationId",args.operationId)).unique();
 if(!r||r.status!=="reserved")return;
 if(r.attemptId && r.attemptId!==args.attemptId)throw new Error("Upload in progress; retry this operation");
 if(r.storageId && r.storageId!==args.storageId)throw new Error("Operation conflict");
 const competing=await ctx.db.query("uploadReservations").withIndex("by_storage",q=>q.eq("storageId",args.storageId)).filter(q=>q.and(q.eq(q.field("status"),"reserved"),q.neq(q.field("_id"),r._id))).first();
 if(competing)throw new Error("This file belongs to another pending upload");
 const existing=await ctx.db.query("media").withIndex("by_storage",q=>q.eq("storageId",args.storageId)).first();
 if(existing)throw new Error("This file is already attached");
 await ctx.db.patch(r._id,{storageId:args.storageId});
}});
export const cancelMediaUpload = mutation({args:{vaultOwnerId:v.string(),operationId:v.string(),attemptId:v.optional(v.string())},handler:async(ctx,args)=>{
  const person=await requireWebsitePerson(ctx);if(person.subject!==args.vaultOwnerId)throw new Error("Owner mismatch");
 await authorizeTenantMutation(ctx,"vaultMutations.startMediaUpload",args.vaultOwnerId);
  const r=await ctx.db.query("uploadReservations").withIndex("by_owner_operation",q=>q.eq("ownerId",args.vaultOwnerId).eq("operationId",args.operationId)).unique();
  if(!r||r.status!=="reserved"||r.attemptId!==args.attemptId) return;
  await releaseExpiredWeb(ctx,r);
}});

const audioValidationTargetArgs = {vaultOwnerId:v.string(),operationId:v.string(),storageId:v.id("_storage")};
async function audioValidationTarget(ctx:QueryCtx|MutationCtx,args:{vaultOwnerId:string;operationId:string;storageId:Id<"_storage">}) {
  const person=await requireWebsitePerson(ctx);
  if(person.subject!==args.vaultOwnerId) throw new Error("Owner mismatch");
  const reservation=await ctx.db.query("uploadReservations").withIndex("by_owner_operation",q=>q.eq("ownerId",args.vaultOwnerId).eq("operationId",args.operationId)).unique();
  if(!reservation || reservation.status!=="reserved" || reservation.source!=="web" || reservation.expiresAt<=Date.now() || reservation.storageId!==args.storageId) throw new ConvexError(invalidAudioFileError());
  const metadata=await ctx.db.system.get(args.storageId);
  if(!metadata || metadata.size!==reservation.bytes) throw new ConvexError(invalidAudioFileError());
  return {reservation,metadata};
}
export const audioUploadForValidation = internalQuery({
  args:audioValidationTargetArgs,
  handler:async(ctx,args)=>{
    const {metadata}=await audioValidationTarget(ctx,args);
    return {sizeBytes:metadata.size,sha256:metadata.sha256,contentType:metadata.contentType,maxVoiceNoteSeconds:(await audioPolicyFor(ctx,args.vaultOwnerId)).maxVoiceNoteSeconds};
  },
});
/** Only the stored-byte validation action writes this object-bound proof. */
export const recordAudioValidation = internalMutation({
  args:{...audioValidationTargetArgs,sizeBytes:v.number(),sha256:v.string(),contentType:v.string(),audioKind:v.union(v.literal("audio"),v.literal("voicenote")),durationSeconds:v.union(v.number(),v.null())},
  handler:async(ctx,args)=>{
    await authorizeTenantMutation(ctx,"vaultMutations.attachMediaFile",args.vaultOwnerId);
    const {reservation,metadata}=await audioValidationTarget(ctx,args);
    if(metadata.size!==args.sizeBytes || metadata.sha256!==args.sha256) throw new ConvexError(invalidAudioFileError());
    await assertFileSize(ctx,args.vaultOwnerId,"web",metadata.size);
    await assertFileSize(ctx,args.vaultOwnerId,args.audioKind,metadata.size);
    if(args.audioKind==="voicenote" && args.durationSeconds!==null) {
      const {maxVoiceNoteSeconds}=await audioPolicyFor(ctx,args.vaultOwnerId);
      if(checkVoiceNoteDuration(args.durationSeconds,maxVoiceNoteSeconds)) throw new ConvexError(voiceNoteTooLongError(args.durationSeconds,maxVoiceNoteSeconds));
    }
    await ctx.db.patch(reservation._id,{audioValidation:{storageId:args.storageId,sizeBytes:args.sizeBytes,sha256:args.sha256,contentType:args.contentType,audioKind:args.audioKind,durationSeconds:args.durationSeconds}});
  },
});
