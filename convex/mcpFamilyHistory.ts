import { modelLabel } from "../lib/mcp/reportedModel";
import { EXTERNAL_ORIGINAL_ARCHIVE_MIN_BYTES, EXTERNAL_ORIGINAL_RESERVATION_BYTES, PERSONAL_MEDIA_SOURCE_TYPES } from "../lib/media/evidenceStandard";
import { deceasedDateUnknownLabel, qualifiedYear } from "../lib/vault/lifespan";
import { isKnownDeceased } from "./lib/evidenceDecisions";
import { lookupRecordsSchema } from "../lib/mcp/lookupRecords";
import { lookupRecords as resolveRecordLookup } from "./lib/lookupRecords";
import { normalizeMadeBy } from "../lib/mcp/madeBy";
import { hasPersonName, mergeDuplicateCandidatePids } from "../lib/mcp/personNames";
import { sourceIdentityFields } from "../lib/vault/sourceIdentity";
import { findSourceByIdentity, hasConflictingFsId } from "./lib/sourceIdentity";
import { assessClaim, assessRelationship, conflictingRelationships, linkRelationshipEvidence, recordEvidenceDecision } from "./lib/evidenceDecisions";
import {
  normalizeCaptureCoverage,
  redactCaptureCoverageNote,
  SOURCE_ORIGINAL_AVAILABILITIES,
  type CaptureCoverage,
  type SourceOriginalAvailability,
} from "../lib/vault/captureCompleteness";
import { confidenceBand, confidenceDetails } from "../lib/vault/confidence";
import { activeDeadEnd, GAP_FACETS, packGapRadar, unverifiedFacets, type Facets, type FacetStatus } from "../lib/mcp/gapRadar";
import { availableLibraryPrompts } from "../lib/library/prompts";
import { GENEALOGY_SKILLS } from "../lib/library/skills";
import { ARCHIVE_DIRECTORY } from "../lib/library/archiveDirectory";
import { searchText, type SearchTable } from "./searchWrites";
import { searchRows, type SearchRowCoverage } from "./searchRows";
import { summaryFor, limitsFor, assertWriteBatch, fileCapsFor } from "./usageLimits";
import {queueIdentity,suggestionWithinPeople} from "../lib/queue/identity";
import { loadStoryScopedSnapshot, buildStoryBundle, buildPublicStoryBundle, buildAiStoryContext, hashStoryReviewContent } from "./vault";
import { assessStoryPublishReadiness, getSecondReviewPublishError } from "../lib/stories/publishSafety";
import { assertSafePublication } from "../lib/stories/sensitiveInfo";
import { buildStoryPublicSlug } from "../lib/stories/slug";
import { authorizeTenantMutation } from "./access";
/* eslint-disable @typescript-eslint/no-explicit-any -- Internal inputs are validated by the public MCP Zod schemas before dispatch. */
import { v } from "convex/values";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./searchServer";
import { mutation, internalMutation, internalQuery } from "./searchServer";
import { anyApi } from "convex/server";
import { canonicalJson, FAMILY_HISTORY_MCP_LIMITS, GAP_RADAR_LIMIT, GAP_RADAR_TOOL } from "../lib/mcp/contract";
import { effectiveScopes } from "../lib/mcp/grantDefaults";
import { findPersonByIdentifier, matchesVaultOwner } from "./vaultCore";
import { countsReady, ownerTableCounter, type CountTable } from "./vaultCounts";
import { appendPersonHistory, changedPersonFields, savesPerson } from "./personHistory";
import { assertGrantPermits } from "./mcpGrants";
import { personWithinGrantBoundary } from "../lib/mcp/authorize";
import { backfillLegacyNegativeSearchRow } from "./searchCoverage";

const principalValidator = v.object({
  issuer: v.string(),
  subject: v.string(),
  clientId: v.string(),
  scopes: v.array(v.string()),
});

const operationArgs = {
  principal: principalValidator,
  grantId: v.optional(v.string()),
  operationId: v.string(),
  requestHash: v.string(),
  reportedModel: v.optional(v.string()),
};

type McpPrincipal = {
  issuer: string;
  subject: string;
  clientId: string;
  scopes: string[];
};

type RecordType = Doc<"mcpRecordKeys">["recordType"];

function ownerFromPrincipal(principal: McpPrincipal): string {
  const owner = principal.subject.trim();
  if (!owner || !principal.issuer.trim() || !principal.clientId.trim()) {
    throw new Error("MCP_FAMILY_HISTORY_ERROR:" + JSON.stringify({
      code: "AUTH_REQUIRED",
      message: "A verified Family History OAuth identity is required.",
      recovery: "Reconnect the MCP server and sign in to Assist With Family History.",
    }));
  }
  return owner;
}

function machineError(code: string, message: string, recovery: string): never {
  throw new Error(`MCP_FAMILY_HISTORY_ERROR:${JSON.stringify({ code, message, recovery })}`);
}

function cleanText(value: unknown, label: string, max: number, required = false): string | undefined {
  if (value === undefined || value === null) {
    if (required) machineError("VALIDATION_ERROR", `${label} is required.`, `Provide ${label}.`);
    return undefined;
  }
  if (typeof value !== "string") machineError("VALIDATION_ERROR", `${label} must be text.`, `Correct ${label} and retry.`);
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (!normalized && required) machineError("VALIDATION_ERROR", `${label} is required.`, `Provide ${label}.`);
  if (normalized.length > max) machineError("VALIDATION_ERROR", `${label} is too long.`, `Shorten ${label} to ${max} characters or fewer.`);
  return normalized || undefined;
}

function cleanVerbatimText(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") machineError("VALIDATION_ERROR", `${label} must be text.`, `Correct ${label} and retry.`);
  if (value.length > max) machineError("VALIDATION_ERROR", `${label} is too long.`, `Shorten ${label} to ${max} characters or fewer.`);
  return value.trim().length > 0 ? value : undefined;
}

function cleanKey(value: unknown, label: string): string {
  return cleanText(value, label, FAMILY_HISTORY_MCP_LIMITS.recordKey, true)!;
}

function cleanAiProofLevel(value: unknown, auditNote?: unknown): { proofLevel: "harvested" | "audited"; auditNote?: string } | undefined {
  if (value === undefined) {
    if (auditNote !== undefined) {
      machineError(
        "VALIDATION_ERROR",
        "proofAuditNote requires proofLevel: \"audited\".",
        "Pass proofLevel: \"audited\" alongside proofAuditNote, or omit proofAuditNote.",
      );
    }
    return undefined;
  }
  if (value !== "harvested" && value !== "audited") {
    machineError(
      "VALIDATION_ERROR",
      "MCP connections may set proofLevel only to harvested or audited.",
      "Use harvested or audited; only the person can accept a record or mark it proof_ready.",
    );
  }
  const cleanedNote = cleanText(auditNote, "proofAuditNote", 1_000, false);
  if (value === "audited" && (!cleanedNote || cleanedNote.length < 8)) {
    machineError(
      "VALIDATION_ERROR",
      "Marking a person audited requires a proofAuditNote (at least 8 characters) summarizing what evidence was cross-checked.",
      "Include proofAuditNote explaining the sources compared and any remaining conflicts.",
    );
  }
  if (value === "harvested" && cleanedNote) {
    machineError(
      "VALIDATION_ERROR",
      "proofAuditNote applies only when setting proofLevel to audited.",
      "Omit proofAuditNote for harvested records, or set proofLevel to audited.",
    );
  }
  return { proofLevel: value, ...(cleanedNote ? { auditNote: cleanedNote } : {}) };
}

function cleanSpellingVariants(value: unknown): { variant: string; note?: string }[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 30) {
    machineError("VALIDATION_ERROR", "spellingVariants must be an array of at most 30 entries.", "Provide up to 30 { variant, note? } items.");
  }
  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      machineError("VALIDATION_ERROR", `spellingVariants[${index}] must be an object.`, "Provide { variant, note? }.");
    }
    const row = entry as Record<string, unknown>;
    const variant = cleanText(row.variant, `spellingVariants[${index}].variant`, 160, true)!;
    const note = cleanText(row.note, `spellingVariants[${index}].note`, 500);
    return note ? { variant, note } : { variant };
  });
}

function cleanCaptureCoverageInput(value: unknown, now: number): CaptureCoverage | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    machineError("VALIDATION_ERROR", "captureCoverage must be an object.", "Pass expectedSources, expectedMemories, deferredMediaCount, knownGapCount, or note.");
  }
  try {
    return normalizeCaptureCoverage(value as CaptureCoverage, now);
  } catch (error) {
    machineError(
      "VALIDATION_ERROR",
      error instanceof Error ? error.message : "Invalid captureCoverage.",
      "Send non-negative integers for expectedSources/expectedMemories/deferredMediaCount/knownGapCount and an optional note (max 300 chars).",
    );
  }
}

function cleanOriginalAvailability(value: unknown): SourceOriginalAvailability | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !SOURCE_ORIGINAL_AVAILABILITIES.includes(value as SourceOriginalAvailability)) {
    machineError(
      "VALIDATION_ERROR",
      `originalAvailability must be one of: ${SOURCE_ORIGINAL_AVAILABILITIES.join(", ")}.`,
      "Use attached, pending_upload, external_only, or unavailable.",
    );
  }
  return value as SourceOriginalAvailability;
}

function pickDefined(input: Record<string, unknown>, keys: string[]) {
  const result: Record<string, unknown> = {};
  for (const key of keys) if (input[key] !== undefined) result[key] = input[key];
  return result;
}

async function owned<T extends TableNames>(
  ctx: QueryCtx | MutationCtx,
  table: T,
  id: string,
  owner: string,
  label: string,
) {
  const normalizedId = ctx.db.normalizeId(table, id);
  if (!normalizedId) {
    machineError("NOT_FOUND", `${label} was not found.`, "Refresh Family History context and use an ID returned for this vault.");
  }
  const row = await ctx.db.get(normalizedId as Id<T>);
  if (!row || !("vaultOwnerId" in row) || !matchesVaultOwner(row.vaultOwnerId as string | undefined, owner)) {
    machineError("NOT_FOUND", `${label} was not found.`, "Refresh Family History context and use an ID returned for this vault.");
  }
  return row as Doc<T>;
}

function throwOutsideGrantBoundary(): never {
  machineError(
    "OUTSIDE_GRANT_BOUNDARY",
    "That request is outside the part of the research this connection was approved for.",
    "Stay inside the records this connection already returned or ask the person to widen the boundary.",
  );
}

const BOUNDARY_SCAN_CAP = 64;

function assertPersonWithinBoundary(boundary: Doc<"mcpGrants">["boundary"] | undefined, personId: string | undefined) {
  if (!boundary || boundary.kind === "whole_workspace") return;
  if (boundary.kind === "queue_only" || !personId || !personWithinGrantBoundary(boundary, personId)) {
    throwOutsideGrantBoundary();
  }
}

async function assertConnectionsWithinBoundary(
  ctx: QueryCtx | MutationCtx,
  owner: string,
  boundary: Doc<"mcpGrants">["boundary"],
  kind: "source" | "event",
  recordId: string,
): Promise<number> {
  const [fromRows, toRows] = await Promise.all([
    ctx.db.query("connections").withIndex("by_from", q => q.eq("from.kind", kind).eq("from.id", recordId)).take(BOUNDARY_SCAN_CAP + 1),
    ctx.db.query("connections").withIndex("by_to", q => q.eq("to.kind", kind).eq("to.id", recordId)).take(BOUNDARY_SCAN_CAP + 1),
  ]);
  if (fromRows.length > BOUNDARY_SCAN_CAP || toRows.length > BOUNDARY_SCAN_CAP) {
    throwOutsideGrantBoundary();
  }
  let attributed = 0;
  for (const conn of [...fromRows, ...toRows]) {
    if (!matchesVaultOwner(conn.vaultOwnerId, owner) || conn.state === "rejected") continue;
    const other = conn.from.kind === kind && conn.from.id === recordId ? conn.to : conn.from;
    if (other.kind === "person") {
      assertPersonWithinBoundary(boundary, other.id);
      attributed += 1;
    } else {
      throwOutsideGrantBoundary();
    }
  }
  return attributed;
}

type BoundaryRecordKind =
  | "person"
  | "relationship"
  | "event"
  | "source"
  | "citation"
  | "source_fact"
  | "research_task"
  | "research_log"
  | "story"
  | "place"
  | "topic"
  | "connection";

/**
 * Authoritative database-level check that an existing record belongs solely
 * inside a narrow grant's record boundary (used on createKey reuse, updates,
 * unpublish, archive, and receipt replay).
 */
async function assertExistingRecordInBoundary(
  ctx: QueryCtx | MutationCtx,
  owner: string,
  boundary: Doc<"mcpGrants">["boundary"] | undefined,
  kind: BoundaryRecordKind,
  recordId: string,
): Promise<void> {
  if (!boundary || boundary.kind === "whole_workspace") return;
  if (boundary.kind === "queue_only") throwOutsideGrantBoundary();

  switch (kind) {
    case "person": {
      assertPersonWithinBoundary(boundary, recordId);
      return;
    }
    case "relationship": {
      const id = ctx.db.normalizeId("relationships", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner)) throwOutsideGrantBoundary();
      assertPersonWithinBoundary(boundary, String(row.person1));
      assertPersonWithinBoundary(boundary, String(row.person2));
      return;
    }
    case "event": {
      const id = ctx.db.normalizeId("events", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner)) throwOutsideGrantBoundary();
      const roles = (await ctx.db
        .query("personEvents")
        .withIndex("by_event", q => q.eq("eventId", row._id))
        .take(BOUNDARY_SCAN_CAP + 1))
        .filter(entry => matchesVaultOwner(entry.vaultOwnerId, owner));
      if (roles.length === 0 || roles.length > BOUNDARY_SCAN_CAP) throwOutsideGrantBoundary();
      for (const role of roles) assertPersonWithinBoundary(boundary, String(role.personId));
      await assertConnectionsWithinBoundary(ctx, owner, boundary, "event", String(row._id));
      return;
    }
    case "source": {
      const id = ctx.db.normalizeId("sources", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner)) throwOutsideGrantBoundary();
      const [citations, facts, personas] = await Promise.all([
        ctx.db.query("citations").withIndex("by_source", q => q.eq("sourceId", row._id)).take(BOUNDARY_SCAN_CAP + 1),
        ctx.db.query("sourceFacts").withIndex("by_source", q => q.eq("sourceId", row._id)).take(BOUNDARY_SCAN_CAP + 1),
        ctx.db.query("recordPersonas").withIndex("by_source", q => q.eq("sourceId", row._id)).take(BOUNDARY_SCAN_CAP + 1),
      ]);
      const ownedCitations = citations.filter(c => matchesVaultOwner(c.vaultOwnerId, owner));
      const ownedFacts = facts.filter(f => matchesVaultOwner(f.vaultOwnerId, owner));
      const ownedPersonas = personas.filter(p => matchesVaultOwner(p.vaultOwnerId, owner));
      if (
        ownedCitations.length > BOUNDARY_SCAN_CAP ||
        ownedFacts.length > BOUNDARY_SCAN_CAP ||
        ownedPersonas.length > BOUNDARY_SCAN_CAP
      ) {
        throwOutsideGrantBoundary();
      }
      let attributed = 0;
      for (const fact of ownedFacts) {
        assertPersonWithinBoundary(boundary, String(fact.personId));
        attributed += 1;
      }
      for (const persona of ownedPersonas) {
        if (persona.personId) {
          assertPersonWithinBoundary(boundary, String(persona.personId));
          attributed += 1;
        }
      }
      for (const citation of ownedCitations) {
        const links = (await ctx.db
          .query("citationLinks")
          .withIndex("by_citation", q => q.eq("citationId", citation._id))
          .take(BOUNDARY_SCAN_CAP + 1))
          .filter(link => matchesVaultOwner(link.vaultOwnerId, owner));
        if (links.length > BOUNDARY_SCAN_CAP) throwOutsideGrantBoundary();
        for (const link of links) {
          if (link.targetType !== "person") throwOutsideGrantBoundary();
          assertPersonWithinBoundary(boundary, link.targetId);
          attributed += 1;
        }
      }
      attributed += await assertConnectionsWithinBoundary(ctx, owner, boundary, "source", String(row._id));
      if (attributed === 0) throwOutsideGrantBoundary();
      return;
    }
    case "citation": {
      const id = ctx.db.normalizeId("citations", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner)) throwOutsideGrantBoundary();
      const [links, facts] = await Promise.all([
        ctx.db.query("citationLinks").withIndex("by_citation", q => q.eq("citationId", row._id)).take(BOUNDARY_SCAN_CAP + 1),
        ctx.db.query("sourceFacts").withIndex("by_citation", q => q.eq("citationId", row._id)).take(BOUNDARY_SCAN_CAP + 1),
      ]);
      const ownedLinks = links.filter(l => matchesVaultOwner(l.vaultOwnerId, owner));
      const ownedFacts = facts.filter(f => matchesVaultOwner(f.vaultOwnerId, owner));
      if (ownedLinks.length > BOUNDARY_SCAN_CAP || ownedFacts.length > BOUNDARY_SCAN_CAP) throwOutsideGrantBoundary();
      for (const link of ownedLinks) {
        if (link.targetType !== "person") throwOutsideGrantBoundary();
        assertPersonWithinBoundary(boundary, link.targetId);
      }
      for (const fact of ownedFacts) assertPersonWithinBoundary(boundary, String(fact.personId));
      await assertExistingRecordInBoundary(ctx, owner, boundary, "source", String(row.sourceId));
      return;
    }
    case "source_fact": {
      const id = ctx.db.normalizeId("sourceFacts", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner)) throwOutsideGrantBoundary();
      assertPersonWithinBoundary(boundary, String(row.personId));
      return;
    }
    case "research_task": {
      const id = ctx.db.normalizeId("researchTasks", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner) || !row.personId) throwOutsideGrantBoundary();
      assertPersonWithinBoundary(boundary, String(row.personId));
      return;
    }
    case "research_log": {
      const id = ctx.db.normalizeId("researchLog", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner) || row.entityType !== "person" || !row.entityId) {
        throwOutsideGrantBoundary();
      }
      assertPersonWithinBoundary(boundary, row.entityId);
      return;
    }
    case "story": {
      const id = ctx.db.normalizeId("stories", recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || !matchesVaultOwner(row.vaultOwnerId, owner) || !row.personId) throwOutsideGrantBoundary();
      assertPersonWithinBoundary(boundary, String(row.personId));
      if (row.relationshipId) {
        await assertExistingRecordInBoundary(ctx, owner, boundary, "relationship", String(row.relationshipId));
      }
      return;
    }
    case "place":
    case "topic":
    case "connection":
      throwOutsideGrantBoundary();
  }
}

async function ownedGrantedPerson(ctx: MutationCtx, owner: string, personId: string, grant: Doc<"mcpGrants"> | null) {
  if (grant?.vaultOwnerId !== owner || !personWithinGrantBoundary(grant.boundary, personId)) {
    throwOutsideGrantBoundary();
  }
  return await owned(ctx, "persons", personId, owner, "Person");
}

async function assertOwnedPlaceRefs(ctx: MutationCtx, owner: string, input: any, label: string) {
  const placeIds = [
    input?.place?.placeId,
    input?.birth?.place?.placeId,
    input?.death?.place?.placeId,
    input?.coverage?.spatial,
    ...(input?.facts ?? []).map((fact: any) => fact?.place?.placeId),
  ].filter((value): value is string => typeof value === "string");
  for (const placeId of new Set(placeIds)) await owned(ctx, "places", placeId, owner, label);
}

async function assertOwnedFindingTarget(
  ctx: MutationCtx,
  owner: string,
  entityType: string | undefined,
  entityId: string | undefined,
) {
  if (!entityId || !entityType || entityType === "other" || entityType === "building") return;
  const table = ({
    person: "persons",
    place: "places",
    relationship: "relationships",
    event: "events",
    source: "sources",
    citation: "citations",
    story: "stories",
    historicalContext: "historicalContext",
  } as const)[entityType as "person"];
  if (!table) machineError("VALIDATION_ERROR", "Unsupported research finding target.", "Use a supported Family History record returned by context.");
  await owned(ctx, table, entityId, owner, "Research finding target");
}

function assertFresh(row: { updatedAt?: number }, expectedUpdatedAt: unknown, label: string) {
  if (typeof expectedUpdatedAt !== "number" || row.updatedAt !== expectedUpdatedAt) {
    machineError("STALE_VERSION", `${label} changed after it was read.`, `Read the latest ${label.toLowerCase()} context and retry intentionally.`);
  }
}

async function mappedRecord(
  ctx: QueryCtx,
  owner: string,
  recordType: RecordType,
  recordKey: string,
) {
  return await ctx.db
    .query("mcpRecordKeys")
    .withIndex("by_owner_type_key", (q) =>
      q.eq("vaultOwnerId", owner).eq("recordType", recordType).eq("recordKey", recordKey),
    )
    .unique();
}

async function rememberRecord(
  ctx: MutationCtx,
  owner: string,
  recordType: RecordType,
  recordKey: string,
  recordId: string,
) {
  const now = Date.now();
  const existing = await mappedRecord(ctx, owner, recordType, recordKey);
  if (existing) {
    if (existing.recordId !== recordId) {
      machineError("IDEMPOTENCY_CONFLICT", `${recordType} key was already used for another record.`, "Reuse the original record or choose a new semantic create key.");
    }
    await ctx.db.patch(existing._id, { updatedAt: now });
    return;
  }
  await ctx.db.insert("mcpRecordKeys", {
    vaultOwnerId: owner,
    recordType,
    recordKey,
    recordId,
    createdAt: now,
    updatedAt: now,
  });
}

async function assertReceiptResultInBoundary(
  ctx: MutationCtx,
  owner: string,
  boundary: Doc<"mcpGrants">["boundary"],
  toolName: string,
  input: any,
  result: Record<string, any>,
) {
  if (boundary.kind === "whole_workspace") return;
  if (boundary.kind === "queue_only") throwOutsideGrantBoundary();

  const checkId = async (kind: BoundaryRecordKind, id: unknown) => {
    if (typeof id === "string" && id.trim()) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, kind, id);
    }
  };
  const checkEvidence = async (ev: any) => {
    if (!ev || typeof ev !== "object") return;
    await checkId("source", ev.sourceId);
    await checkId("citation", ev.citationId);
    for (const fid of Array.isArray(ev.factIds) ? ev.factIds : []) await checkId("source_fact", fid);
  };

  if (toolName === "family_history_unpublish_story") {
    const storyId = result.story?.id ?? input?.storyId;
    await checkId("story", storyId);
  }
  if (toolName === "family_history_archive_record") {
    const kind = typeof result.kind === "string" ? result.kind : input?.kind;
    if (kind !== "person") throwOutsideGrantBoundary();
    await checkId("person", result.id ?? input?.id);
  }
  if (toolName === "family_history_add_source_content") {
    throwOutsideGrantBoundary();
  }

  await checkId("person", result.person?.id);
  await checkId("relationship", result.relationship?.id);
  await checkId("event", result.event?.id);
  await checkEvidence(result.evidence);
  await checkId("research_task", result.research?.task?.id);
  await checkId("research_log", result.research?.finding?.id);
  await checkId("story", result.story?.id);

  if (result.saved && typeof result.saved === "object") {
    await checkId("person", result.saved.person?.id);
    for (const item of Array.isArray(result.saved.relationships) ? result.saved.relationships : []) await checkId("relationship", item?.id);
    for (const item of Array.isArray(result.saved.events) ? result.saved.events : []) await checkId("event", item?.id);
    for (const item of Array.isArray(result.saved.evidence) ? result.saved.evidence : []) await checkEvidence(item);
    await checkId("research_task", result.saved.research?.task?.id);
    await checkId("research_log", result.saved.research?.finding?.id);
    for (const item of Array.isArray(result.saved.stories) ? result.saved.stories : []) await checkId("story", item?.id);
  }

  if (result.results && typeof result.results === "object") {
    for (const forbiddenKind of ["places", "topics", "connections"] as const) {
      const items = Array.isArray(result.results[forbiddenKind]) ? result.results[forbiddenKind] : [];
      if (items.some((item: any) => item?.status !== "failed" && typeof item?.id === "string")) {
        throwOutsideGrantBoundary();
      }
    }
    for (const item of Array.isArray(result.results.people) ? result.results.people : []) await checkId("person", item?.id);
    for (const item of Array.isArray(result.results.relationships) ? result.results.relationships : []) await checkId("relationship", item?.id);
    for (const item of Array.isArray(result.results.events) ? result.results.events : []) await checkId("event", item?.id);
    for (const item of Array.isArray(result.results.evidence) ? result.results.evidence : []) await checkEvidence(item);
    for (const item of Array.isArray(result.results.stories) ? result.results.stories : []) await checkId("story", item?.id);
  }
}

async function replayReceipt(
  ctx: MutationCtx,
  owner: string,
  operationId: string,
  toolName: string,
  requestHash: string,
  binding?: Doc<"mcpGrants">,
  input?: any,
) {
  const row = await ctx.db
    .query("mcpOperations")
    .withIndex("by_owner_operation", (q) => q.eq("vaultOwnerId", owner).eq("operationId", operationId))
    .unique();
  if (!row) return null;
  if (row.toolName !== toolName || row.requestHash !== requestHash) {
    machineError("IDEMPOTENCY_CONFLICT", "This operation ID was already used for different Family History work.", "Reuse the original inputs or mint a new operation ID.");
  }
  if (binding) {
    // Old receipts can be replayed only when the original transaction's activity
    // pins a single grant. Never substitute the current grant for a client ID.
    let originalGrant = row.grantId ?? row.personSaveGrantId;
    if (!originalGrant) {
      const activity = await ctx.db.query("agentActivity")
        .withIndex("by_owner_request", q => q.eq("vaultOwnerId", owner).eq("requestId", operationId)).take(17);
      const matching = activity.filter(entry => entry.createdAt === row.createdAt
        && entry.route === "/mcp" && entry.method === "tools/call" && entry.principalKind === "mcp"
        && entry.outcome === "ok" && entry.scope === toolName && entry.clientId === row.clientId);
      if (activity.length < 17 && matching.length === 1) originalGrant = matching[0].grantId;
    }
    if (row.clientId !== binding.clientId || originalGrant !== binding._id) {
      machineError("IDEMPOTENCY_CONFLICT", "This operation belongs to a different or unverified connection.", "Use a new operation ID for new work.");
    }
  }

  const result = JSON.parse(row.resultJson);
  if (binding) {
    const people = [result.person, result.saved?.person, ...(result.results?.people ?? [])];
    for (const person of people) {
      if (typeof person?.id === "string") await ownedGrantedPerson(ctx, owner, person.id, binding);
    }
    await assertReceiptResultInBoundary(ctx, owner, binding.boundary, toolName, input, result as Record<string, any>);
  }
  return { ...(result as Record<string, unknown>), deduplicated: true };
}

async function finishOperation(
  ctx: MutationCtx,
  args: {
    owner: string;
    principal: McpPrincipal;
    grantId?: string;
    personSaveGrantId?: Id<"mcpGrants">;
    operationId: string;
    toolName: string;
    requestHash: string;
    reportedModel?: string;
    result: Record<string, unknown>;
    detail: string;
  },
) {
  const result = { ...args.result, operationId: args.operationId, deduplicated: false };
  const resultJson = JSON.stringify(result);
  if (resultJson.length > FAMILY_HISTORY_MCP_LIMITS.resultJson) {
    machineError("RESULT_TOO_LARGE", "The durable result receipt exceeded its safe size.", "Save a smaller complete result or split the work into granular saves.");
  }
  const now = Date.now();
  const normalizedGrantId = args.grantId
    ? (ctx.db.normalizeId("mcpGrants", args.grantId) ?? undefined)
    : undefined;
  await ctx.db.insert("mcpOperations", {
    vaultOwnerId: args.owner,
    operationId: args.operationId,
    toolName: args.toolName,
    requestHash: args.requestHash,
    resultJson,
    clientId: args.principal.clientId,
    grantId: normalizedGrantId ?? args.personSaveGrantId,
    personSaveGrantId: args.personSaveGrantId,
    createdAt: now,
  });
  await ctx.db.insert("agentActivity", {
    vaultOwnerId: args.owner,
    requestId: args.operationId,
    principalKind: "mcp",
    route: "/mcp",
    method: "tools/call",
    scope: args.toolName,
    outcome: "ok",
    statusCode: 200,
    createdAt: now,
    detail: cleanText(args.detail, "activity detail", 300),
    reportedModel: modelLabel(args.reportedModel),
    grantId: normalizedGrantId,
    clientId: args.principal.clientId,
  });
  return result;
}

/**
 * Where a record came from, derived entirely on the server.
 *
 * Nothing in here can be supplied, shaped, or contradicted by the caller.
 * `actorId` is the OAuth `client_id` the transport verified against the
 * provider's JWKS; `operationId` is the replay key already validated above;
 * `recordedAt` is our clock. A connected AI therefore cannot stamp a record as
 * hand-entered, and a person's own entry can never be mistaken for an AI's.
 *
 * This is the same shape `convex/vaultMutations.ts` writes for a person's manual
 * first start, so one field answers "who first put this here" for every record
 * in the vault, whatever door it came through.
 */
type McpProvenance = {
  actorKind: "chosen_ai";
  actorId: string;
  method: "mcp";
  evidenceStatus: "unsourced";
  operationId: string;
  recordedAt: number;
};

function mcpProvenance(principal: McpPrincipal, operationId: string): McpProvenance {
  return {
    actorKind: "chosen_ai",
    actorId: principal.clientId,
    method: "mcp",
    // A person row created through MCP carries no citation of its own at the
    // moment of insert, even when the same pass also saves sources: the link
    // between a person and its evidence lives in citationLinks and sourceFacts,
    // and claiming `source_linked` here would be the record asserting its own
    // sourcing. Evidence status stays "unsourced" until something actually
    // sources it.
    evidenceStatus: "unsourced",
    operationId,
    recordedAt: Date.now(),
  };
}

/** Resolve only records this write changes and public stories depending on
 * them. Indexed reverse links avoid scanning/hydrating the owner's other stories. */
async function affectedStoryIds(ctx: QueryCtx, owner: string, toolName: string, input: any, result?: Record<string, any>) {
  const stories = new Set<string>(), anchors = new Set<string>();
  const queue: Array<{ kind: string; id: string }> = [], seen = new Set<string>();
  const tables: Record<string, TableNames> = { person: "persons", anchor: "persons", relationship: "relationships", event: "events", source: "sources", citation: "citations", story: "stories", place: "places", media: "media" };
  const add = (kind: string, id: unknown) => { if (typeof id === "string" && tables[kind]) queue.push({ kind, id }); };
  const ref = async (kind: string, id: unknown, key: unknown, recordType: RecordType) => {
    add(kind, id);
    if (typeof key === "string") { const mapped = await mappedRecord(ctx, owner, recordType, key); if (mapped) add(kind, mapped.recordId); }
  };
  const person = async (item: any) => { if (item?.mode === "update" && ["name","living","birth","death"].some(key=>item[key] !== undefined)) add("person",item.personId); };
  const story = async (item: any) => { if (item) await ref("story", item.storyId, item.mode === "create" ? item.createKey : undefined, "story"); };
  const relationship = async (item: any) => {
    if (!item) return; add("relationship", item.relationshipId);
    await ref("anchor", item.person1, item.person1CreateKey, "person"); await ref("anchor", item.person2, item.person2CreateKey, "person");
  };
  const event = async (item: any) => {
    if (!item) return; add("event", item.eventId);
    for (const role of item.personRoles ?? []) await ref("anchor", role.personId, role.personCreateKey, "person");
  };
  const evidence = async (item: any) => {
    if (!item) return;
    if (item.source?.mode === "update" && item.source.title !== undefined) add("source", item.source.sourceId);
    if (item.source?.mode === "create" && item.source.overwrite) {
      const source = item.source;
      const createKey = cleanKey(source.createKey, "source.createKey");
      const mapping = await mappedRecord(ctx, owner, "source", createKey);
      const row = mapping ? null : await findSourceByIdentity(ctx, owner, { ...source, importKey: `mcp:${createKey}` });
      add("source", mapping?.recordId ?? row?._id);
    }
    for (const link of item.links ?? []) {
      if (link.targetType === "person") await ref("anchor", link.targetId, link.targetCreateKey, "person");
      if (link.targetType === "event") add("event", link.targetId);
    }
  };
  const name=toolName.replace(/^family_history_/, "");
  if (name === "save_person") await person(input);
  if (name === "save_relationship") await relationship(input);
  if (name === "save_event") await event(input);
  if (name === "save_source_evidence") await evidence(input);
  if (name === "save_story_work") await story(input);
  if (name === "archive_record") {
    const kind=tables[input.kind] ? input.kind : Object.keys(tables).find(key=>tables[key]===input.kind);
    if (kind) add(kind,input.id);
  }
  if (name === "save_records" || name === "save_complete_result") {
    await person(input.person);
    for(const item of input.people ?? []) await person(item);
    for(const item of input.relationships ?? []) await relationship(item);
    for(const item of input.events ?? []) await event(item);
    for(const item of input.evidence ?? []) await evidence(item);
    for(const item of input.stories ?? []) await story(item);
    for(const item of input.places ?? []) if(item.mode === "update") add("place",item.placeId);
  }
  // New IDs and resolved createKey references are available after the write.
  if (result) {
    const saved=result.saved ?? result.results ?? result;
    for(const [key,kind] of Object.entries({relationship:"relationship",relationships:"relationship",event:"event",events:"event",story:"story",stories:"story"})) {
      const values=Array.isArray(saved[key]) ? saved[key] : saved[key] ? [saved[key]] : [];
      for(const value of values) if(value.status!=="failed") add(kind,value.id);
    }
  }
  for(let i=0;i<queue.length;i++) {
    const {kind,id}=queue[i], key=`${kind}:${id}`;
    if(seen.has(key)) continue; seen.add(key);
    const normalized=ctx.db.normalizeId(tables[kind],id); if(!normalized)continue;
    const row: any=await ctx.db.get(normalized); if(!row || !matchesVaultOwner(row.vaultOwnerId,owner))continue;
    if(kind === "story") { stories.add(String(row._id)); continue; }
    if(kind === "anchor" || kind === "person") anchors.add(String(row._id));
    if(kind === "person") {
      const relations=[...await ctx.db.query("relationships").withIndex("by_person1",q=>q.eq("person1",row._id)).collect(), ...await ctx.db.query("relationships").withIndex("by_person2",q=>q.eq("person2",row._id)).collect()];
      for(const rel of relations) if(matchesVaultOwner(rel.vaultOwnerId,owner)) { add("anchor",rel.person1);add("anchor",rel.person2); }
    }
    if(kind === "relationship") { add("anchor",row.person1);add("anchor",row.person2); }
    if(kind === "event") for(const link of await ctx.db.query("personEvents").withIndex("by_event",q=>q.eq("eventId",row._id)).collect()) if(matchesVaultOwner(link.vaultOwnerId,owner))add("anchor",link.personId);
    if(kind === "source") for(const citation of await ctx.db.query("citations").withIndex("by_source",q=>q.eq("sourceId",row._id)).collect()) if(matchesVaultOwner(citation.vaultOwnerId,owner))add("citation",citation._id);
    if(kind === "citation") for(const link of await ctx.db.query("citationLinks").withIndex("by_citation",q=>q.eq("citationId",row._id)).collect()) {
      if(!matchesVaultOwner(link.vaultOwnerId,owner))continue;
      if(link.targetType === "person")add("anchor",link.targetId);
      if(link.targetType === "event")add("event",link.targetId);
    }
    if(kind === "place") {
      for(const row of await ctx.db.query("persons").withIndex("by_birth_place",q=>q.eq("vaultOwnerId",owner).eq("birth.place.placeId",normalized as Id<"places">)).collect())add("anchor",row._id);
      for(const row of await ctx.db.query("persons").withIndex("by_death_place",q=>q.eq("vaultOwnerId",owner).eq("death.place.placeId",normalized as Id<"places">)).collect())add("anchor",row._id);
      for(const event of await ctx.db.query("events").withIndex("by_place",q=>q.eq("place.placeId",normalized as Id<"places">)).collect())if(matchesVaultOwner(event.vaultOwnerId,owner))add("event",event._id);
    }
    if(kind === "media") for(const personId of row.personIds ?? [])add("anchor",personId);
  }
  for(const id of anchors) for(const story of await ctx.db.query("stories").withIndex("by_owner_person_status",q=>q.eq("vaultOwnerId",owner).eq("personId",id as Id<"persons">).eq("status","published").eq("archivedAt",undefined)).collect()) stories.add(String(story._id));
  return stories;
}

export async function hasPublishedSourceDependents(ctx: QueryCtx, owner: string, sourceId: Id<"sources">) {
  const ids = await affectedStoryIds(ctx, owner, "save_source_evidence", { source: { mode: "update", sourceId, title: "" } });
  return ids.size > 0;
}

async function publicExposures(ctx: MutationCtx, owner: string, storyIds: Iterable<string>) {
  const rows: Doc<"stories">[] = [];
  for(const id of storyIds) { const normalized=ctx.db.normalizeId("stories",id); const row=normalized ? await ctx.db.get(normalized) : null; if(row && matchesVaultOwner(row.vaultOwnerId,owner))rows.push(row); }
  const result = new Map<string, { row: Doc<"stories">; signature: string; text: string; visible: boolean }>();
  for (const row of rows) {
    if (row.status !== "published" || row.archivedAt !== undefined) continue;
    const snapshot = await loadStoryScopedSnapshot(ctx, owner, row._id);
    if (!snapshot) machineError("PUBLISH_GATE_FAILED", "The publication cannot be inspected.", "Restore as private with restoreAsPrivate: true.");
    const projection = buildPublicStoryBundle(snapshot, row, value => value ?? "");
    const bundle = buildStoryBundle(snapshot, row);
    result.set(String(row._id), { row, signature: JSON.stringify({ projection, rawContent: row.content, rawTitle: row.title, personId: row.personId, citationIds: row.citationIds, contextPackIds: row.contextPackIds, living: bundle.person?.living, linkedPeople: bundle.relationships.map(r => r ? { id: r._id, person1: r.person1, person2: r.person2 } : null) }),
      visible: !!bundle.person && !bundle.person.living,
      text: `${row.title}\n${row.content}\n${JSON.stringify({ ...projection, story: undefined })}` });
  }
  return result;
}
async function assertStoryPublicationReady(ctx: MutationCtx, owner: string, row: Doc<"stories">, reviewStatus = row.status) {
  const snapshot = await loadStoryScopedSnapshot(ctx, owner, row._id);
  if (!snapshot) machineError("PUBLISH_GATE_FAILED", "Story could not be inspected.", "Restore as private with restoreAsPrivate: true.");
  const bundle = buildStoryBundle(snapshot, row);
  const readiness = assessStoryPublishReadiness({ ...bundle, story: { ...bundle.story, status: reviewStatus } });
  const secondReviewError = getSecondReviewPublishError(
    row, row.secondReviewRequired ? await hashStoryReviewContent(ctx, owner, snapshot, row) : undefined,
  );
  const publishError = secondReviewError ?? (readiness.canPublish ? null : readiness.summary);
  if (publishError) {
    machineError("PUBLISH_GATE_FAILED", publishError, "Resolve the living-person, readiness and second-review gates, or restore as private with restoreAsPrivate: true.");
  }
}

async function operation(
  ctx: MutationCtx,
  args: {
    principal: McpPrincipal;
    grantId?: string;
    operationId: string;
    toolName: string;
    requestHash: string;
    reportedModel?: string;
    input: any;
  },
  work: (owner: string, provenance: McpProvenance, personSaveGrantId?: Id<"mcpGrants">, grant?: Doc<"mcpGrants"> | null) => Promise<{ result: Record<string, unknown>; detail: string }>,
) {
  const owner = ownerFromPrincipal(args.principal);
  // Defense in depth. The transport already resolved and checked this grant;
  // the data layer refuses independently so a transport bug or a future caller
  // cannot turn an unapproved connection into a write.
  const bindsPersonSave = savesPerson(args.toolName);
  const grant = await assertGrantPermits(ctx, {
    owner,
    grantId: args.grantId,
    toolName: args.toolName,
    input: args.input,
    principal: args.principal,
  });
  const personSaveGrantId = bindsPersonSave ? grant?._id : undefined;
  const operationId = cleanText(args.operationId, "operationId", FAMILY_HISTORY_MCP_LIMITS.operationId, true)!;
  const replay = await replayReceipt(ctx, owner, operationId, args.toolName, args.requestHash,
    grant ?? undefined, args.input);
  if (replay) return replay;
  const batchItems=["people","relationships","events","sources","claims","stories","places","topics","connections","items"].reduce((n,key)=>n+(Array.isArray(args.input[key])?args.input[key].length:0),0);
  await assertWriteBatch(ctx,owner,args.toolName,Math.max(1,batchItems),new TextEncoder().encode(JSON.stringify(args.input)).byteLength);
  const beforeIds = await affectedStoryIds(ctx,owner,args.toolName,args.input);
  const beforeExposure = await publicExposures(ctx, owner, beforeIds);
  const reviewStates = new Map<string, Doc<"stories">["status"]>();
  const storyInputs = args.toolName.includes("save_story_work") ? [args.input] : args.input.stories ?? [];
  for (const item of storyInputs) {
    const existing = item.mode === "update" ? await owned(ctx, "stories", item.storyId, owner, "Story") : null;
    if (existing) reviewStates.set(String(existing._id), existing.status);
    if ((item.status ?? existing?.status) === "published") {
      const title = item.title ?? existing?.title;
      const body = item.content ?? existing?.content;
      if (typeof title !== "string" || typeof body !== "string") machineError("PUBLICATION_UNSCANNABLE", "The stored publication body is not readable inline text.", "Provide a scanned text body; an acknowledgement cannot waive the secret check.");
      // Stories have inline bodies only (no file-body schema or URL fetch).
      // Read the stored body and version in this mutation, not a transport cache.
      if (existing) assertFresh(existing, item.expectedUpdatedAt, "Story");

    }
  }
  const completed = await work(owner, mcpProvenance(args.principal, operationId), personSaveGrantId, grant);
  const afterIds = await affectedStoryIds(ctx,owner,args.toolName,args.input,completed.result);
  const afterExposure = await publicExposures(ctx, owner, new Set([...beforeIds,...afterIds]));
  const direct = new Set(storyInputs.flatMap((item: any) => item.storyId ? [String(item.storyId)] : []));
  let changed = [...afterExposure.values()].filter(entry => {
    const id = String(entry.row._id);
    const before = beforeExposure.get(id);
    if (!before) return true;
    if (direct.has(id) && before.row.secondReviewedAt !== entry.row.secondReviewedAt) return true;
    return (entry.visible || direct.has(id)) && before.signature !== entry.signature;
  });
  if (changed.length && args.toolName === "family_history_archive_record" && args.input.action === "restore" && args.input.restoreAsPrivate === true) {
    for (const { row } of changed) {
      await ctx.db.patch(row._id, { status: "draft", updatedAt: Date.now() });
      await ctx.db.insert("storyReviewEvents", { vaultOwnerId: owner, storyId: row._id, personId: row.personId,
        eventType: "status_change", fromStatus: "published", toStatus: "draft", actorRole: "story_writer",
        actorName: `Your AI via MCP (${args.principal.clientId})`, createdAt: Date.now(), updatedAt: Date.now() });
    }
    completed.result.privatelyRestoredStories = changed.map(e => e.row._id);
    changed = [];
  }
  if (changed.length) {
    for (const { row } of changed) {
      // This read participates in the visibility-writing transaction's OCC.
      try { await assertGrantPermits(ctx, { owner, grantId: args.grantId, toolName: "family_history_save_story_work", input: { storyId: row._id, personId: row.personId } }); }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const marker = "MCP_FAMILY_HISTORY_ERROR:";
        if (!message.includes(marker)) throw error;
        const refusal = JSON.parse(message.slice(message.indexOf(marker) + marker.length));
        machineError(refusal.code, refusal.message, `${refusal.recovery} For archive restoration, use restoreAsPrivate: true to restore without publishing.`);
      }
    }
    try { completed.result.publicationContactDetails = assertSafePublication(changed.map(e => e.text).join("\n\n"), args.input.acknowledgeContactDetails); }
    catch (error) { const message = error instanceof Error ? error.message : "Publication check failed";
      machineError(message.startsWith("PUBLICATION_SECRET") ? "PUBLICATION_SECRET" : "PUBLICATION_CONTACT_DETAILS", message, "Remove private details or send exact acknowledgeContactDetails counts for the whole batch. Secrets cannot be waived. On restore use restoreAsPrivate: true instead."); }
    for (const { row } of changed) {
      const priorStatus = beforeExposure.has(String(row._id)) || args.toolName === "family_history_archive_record" ? "published" : reviewStates.get(String(row._id)) ?? "draft";
      await assertStoryPublicationReady(ctx, owner, row, priorStatus);
      await ctx.db.insert("storyReviewEvents", { vaultOwnerId: owner, storyId: row._id, personId: row.personId,
        eventType: beforeExposure.has(String(row._id)) ? "draft_edit" : "status_change", toStatus: "published",
        actorRole: "story_writer", actorName: `Your AI via MCP (${args.principal.clientId})`,
        readinessSnapshot: { checked: "AI public exposure", operationId }, createdAt: Date.now(), updatedAt: Date.now() });
    }
  }
  return finishOperation(ctx, { ...args, owner, operationId, personSaveGrantId, ...completed });
}

async function savePersonRecord(ctx: MutationCtx, owner: string, input: any, provenance: McpProvenance, grantId?: Id<"mcpGrants">) {
  if (!grantId) machineError("GRANT_REQUIRED", "This Person save requires a verified connection.", "Reconnect the MCP server.");
  const now = Date.now();
  await assertOwnedPlaceRefs(ctx, owner, input, "Person place");
  if ((input.name && !hasPersonName(input.name)) || input.alternateNames?.some((name: Doc<"persons">["name"]) => !hasPersonName(name))) {
    machineError("VALIDATION_ERROR", "A person needs a given name or surname.", "Supply at least one name in each name entry.");
  }
  if (input.mode === "create") {
    const createKey = cleanKey(input.createKey, "createKey");
    const mapping = await mappedRecord(ctx, owner, "person", createKey);
    if (mapping) {
      const row = await ownedGrantedPerson(ctx, owner, mapping.recordId, await ctx.db.get(grantId));
      return { id: row._id, created: false, updatedAt: row.updatedAt, createKey };
    }
    if (!input.name || typeof input.name.given !== "string" || typeof input.name.surname !== "string" || !hasPersonName(input.name)) {
      machineError("VALIDATION_ERROR", "A person needs a given name or surname.", "Provide the person's name and retry.");
    }
    const grantRow = await ctx.db.get(grantId);
    if (grantRow && grantRow.boundary.kind !== "whole_workspace") {
      throwOutsideGrantBoundary();
    }
    const proofUpdate = cleanAiProofLevel(input.proofLevel, input.proofAuditNote);
    const spellingVariants = cleanSpellingVariants(input.spellingVariants);
    const captureCoverage = cleanCaptureCoverageInput(input.captureCoverage, now);
    const id = await ctx.db.insert("persons", {
      vaultOwnerId: owner,
      name: input.name,
      alternateNames: input.alternateNames,
      duplicateCandidatePids: input.duplicateCandidatePids && mergeDuplicateCandidatePids([], input.duplicateCandidatePids),
      sex: input.sex,
      living: input.living,
      birth: input.birth,
      death: input.death,
      fsId: typeof input.fsId === "string" && input.fsId.trim() ? input.fsId.trim().toUpperCase() : undefined,
      researchStatus: input.researchStatus ?? "basic",
      researchPriority: input.researchPriority,
      ...(captureCoverage !== undefined ? { captureCoverage } : {}),
      notes: cleanText(input.notes, "person notes", FAMILY_HISTORY_MCP_LIMITS.notes),
      tags: input.tags,
      ...(spellingVariants !== undefined ? { spellingVariants } : {}),
      ...(proofUpdate !== undefined ? {
        proofLevel: proofUpdate.proofLevel,
        proofProvenance: {
          actorKind: "ai" as const,
          clientName: grantRow?.label,
          ...(proofUpdate.auditNote ? { whyLeading: proofUpdate.auditNote } : {}),
          recordedAt: now,
        },
      } : {}),
      // The stamp that makes an AI-created person visibly an AI-created person.
      // Without it, telling the two apart meant joining through mcpRecordKeys —
      // so a person row was, on its own, silent about where it came from. Every
      // other MCP write path already stamps something (`importKey: "mcp:*"`,
      // `generatedBy: "ai"`, `aiSuggested`); persons were the gap.
      creationProvenance: provenance,
      createdAt: now,
      updatedAt: now,
    });
    if (input.living !== false) await recordEvidenceDecision(ctx, owner, "living_person", id, "living_person");
    await rememberRecord(ctx, owner, "person", createKey, String(id));
    return { id, created: true, updatedAt: now, createKey };
  }
  const row = await ownedGrantedPerson(ctx, owner, input.personId, await ctx.db.get(grantId));
  assertFresh(row, input.expectedUpdatedAt, "Person");
  // A person the owner entered or imported carries their conclusions about who
  // this is. An AI proposes a different name, sex, living state or date as a
  // candidate source fact; it does not rewrite the person's record.
  const identityChanges = PERSON_IDENTITY_FIELDS.filter((field) => input[field] !== undefined);
  if (identityChanges.length > 0 && (row.creationProvenance?.actorKind !== "chosen_ai" || row.creationProvenance.method === "import")) {
    machineError(
      "FORBIDDEN",
      `Only the person can change ${identityChanges.join(", ")} on a person they entered or imported.`,
      "Propose the correction as a candidate source fact with family_history_save_source_evidence, or record it as a research finding. Research status, priority, notes, tags, spelling variants and harvested/audited proof level can still be updated.",
    );
  }
  if (identityChanges.length && (row.living || row.livingStatusUnknown || input.living === true)) {
    const vital = (value: typeof row.birth) => [value?.date?.original, value?.place?.original, value?.description]
      .filter(Boolean).join(", ");
    const actual = [
      input.name && `Name: ${input.name.given} ${input.name.surname}`,
      Array.isArray(input.alternateNames) && `Alternate names: ${input.alternateNames.map((name: Doc<"persons">["name"]) => [name.given, name.surname].filter(Boolean).join(" ")).join(", ") || "remove all"}`,
      input.sex && `Sex: ${input.sex}`,
      typeof input.living === "boolean" && `Living status: ${input.living ? "living" : "deceased"}`,
      input.birth && `Birth: ${vital(input.birth) || "clear the current detail"}`,
      input.death && `Death: ${vital(input.death) || "clear the current detail"}`,
    ].filter(Boolean);
    await recordEvidenceDecision(ctx, owner, "living_person", row._id, "living_person", {
      proposedChange: actual.join("\n").slice(0, 1000),
    });
    return { id: row._id, created: false, updatedAt: row.updatedAt, reviewRequired: true };
  }
  const patch = pickDefined(input, [
    "name", "alternateNames", "sex", "living", "birth", "death", "researchStatus", "researchPriority", "notes", "tags",
  ]);
  if (patch.notes !== undefined) patch.notes = cleanText(patch.notes, "person notes", FAMILY_HISTORY_MCP_LIMITS.notes);
  if (input.duplicateCandidatePids !== undefined) patch.duplicateCandidatePids = mergeDuplicateCandidatePids(row.duplicateCandidatePids ?? [], input.duplicateCandidatePids);
  if (input.spellingVariants !== undefined) patch.spellingVariants = cleanSpellingVariants(input.spellingVariants);
  if (input.captureCoverage !== undefined) patch.captureCoverage = cleanCaptureCoverageInput(input.captureCoverage, now);
  if (input.proofLevel !== undefined || input.proofAuditNote !== undefined) {
    const nextProof = cleanAiProofLevel(input.proofLevel, input.proofAuditNote)!;
    if (row.proofLevel === "accepted" || row.proofLevel === "proof_ready") {
      machineError(
        "FORBIDDEN",
        "Only the person can change proofLevel once a person is accepted or proof_ready.",
        "Record additional evidence or audit notes via family_history_save_research_work instead of changing proofLevel.",
      );
    }
    const grantRow = await ctx.db.get(grantId);
    patch.proofLevel = nextProof.proofLevel;
    patch.proofProvenance = {
      actorKind: "ai" as const,
      clientName: grantRow?.label,
      ...(nextProof.auditNote ? { whyLeading: nextProof.auditNote } : {}),
      recordedAt: now,
    };
  }
  await ctx.db.patch(row._id, { ...patch, updatedAt: now });
  await appendPersonHistory(ctx, {
    vaultOwnerId: owner, personId: row._id, at: now, operation: "edit",
    source: "mcp", grantId, fields: changedPersonFields(row, patch),
  });
  return { id: row._id, created: false, updatedAt: now };
}

async function saveRelationshipRecord(
  ctx: MutationCtx,
  owner: string,
  input: any,
  provenance: McpProvenance,
  boundary?: Doc<"mcpGrants">["boundary"],
) {
  const confidence = confidenceDetails(input);
  const actor = { clientId: provenance.actorId, operationId: provenance.operationId };
  const now = Date.now();
  await assertOwnedPlaceRefs(ctx, owner, input, "Relationship place");
  if (input.mode === "create") {
    if (boundary && boundary.kind !== "whole_workspace" && Array.isArray(input.citationIds) && input.citationIds.length > 0) {
      throwOutsideGrantBoundary();
    }
    const createKey = cleanKey(input.createKey, "createKey");
    const mapping = await mappedRecord(ctx, owner, "relationship", createKey);
    if (mapping) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, "relationship", mapping.recordId);
      const row = await owned(ctx, "relationships", mapping.recordId, owner, "Relationship");
      return { id: row._id, created: false, updatedAt: row.updatedAt, createKey };
    }
    assertPersonWithinBoundary(boundary, input.person1);
    assertPersonWithinBoundary(boundary, input.person2);
    await owned(ctx, "persons", input.person1, owner, "Relationship person");
    await owned(ctx, "persons", input.person2, owner, "Relationship person");
    if (input.person1 === input.person2) machineError("VALIDATION_ERROR", "A person cannot be related to themself.", "Choose two different person IDs.");
    const id = await ctx.db.insert("relationships", {
      vaultOwnerId: owner,
      ...confidence,
      reviewStatus: "proposed",
      type: input.type,
      childRelationType: input.childRelationType,
      person1: input.person1,
      person2: input.person2,
      facts: input.facts,
      familySearchId: input.familySearchId,
      importKey: `mcp:${createKey}`,
      // Same server-derived stamp as persons. A relationship an AI proposed
      // should be as visibly AI-proposed as the people it connects.
      creationProvenance: provenance,
      createdAt: now,
      updatedAt: now,
    });
    await linkRelationshipEvidence(ctx, owner, id, input.citationIds ?? []);
    await assessRelationship(ctx, owner, (await ctx.db.get(id))!, actor);
    await rememberRecord(ctx, owner, "relationship", createKey, String(id));
    return { id, created: true, updatedAt: now, createKey };
  }
  if (boundary && boundary.kind !== "whole_workspace") throwOutsideGrantBoundary();
  const row = await owned(ctx, "relationships", input.relationshipId, owner, "Relationship");
  assertFresh(row, input.expectedUpdatedAt, "Relationship");
  if (row.creationProvenance?.actorKind !== "chosen_ai" || row.creationProvenance.method === "import" ||
      row.humanEditedAt !== undefined || row.reviewStatus === "accepted" || row.reviewStatus === "ai_accepted" || row.reviewStatus === "rejected") {
    machineError("FORBIDDEN", "Only the person can change a relationship after acceptance, rejection, or human entry.", "Propose the correction as a candidate source fact or research finding.");
  }
  if (input.person1) await owned(ctx, "persons", input.person1, owner, "Relationship person");
  if (input.person2) await owned(ctx, "persons", input.person2, owner, "Relationship person");
  const patch = pickDefined(input, ["type", "childRelationType", "person1", "person2", "facts"]);
  const nextPerson1 = (patch.person1 ?? row.person1) as string;
  const nextPerson2 = (patch.person2 ?? row.person2) as string;
  if (nextPerson1 === nextPerson2) machineError("VALIDATION_ERROR", "A person cannot be related to themself.", "Choose two different person IDs.");
  await ctx.db.patch(row._id, { ...patch, ...confidence, updatedAt: now });
  await linkRelationshipEvidence(ctx, owner, row._id, input.citationIds ?? []);
  if (input.citationIds?.length || confidence.confidenceScore !== undefined) await assessRelationship(ctx, owner, (await ctx.db.get(row._id))!, actor);
  return { id: row._id, created: false, updatedAt: now };
}

// Imported text is evidence. Only fill an absent reference, never pass the
// caller's object through the general patch or role-writing path.
async function linkImportedEventPlace(
  ctx: MutationCtx, owner: string, row: Doc<"events">, input: any, now: number,
) {
  const allowed = ["mode", "eventId", "expectedUpdatedAt", "place"];
  const deny = () => machineError("FORBIDDEN",
    "Only a missing place ID can be linked on an eligible imported event.",
    "Send just the unchanged original place text and its placeId, or propose a finding.");
  if (!row.importKey?.trim() || row.archivedAt !== undefined ||
      row.proofProvenance?.actorKind === "human" || row.proofLevel === "proof_ready" || row.proofLevel === "accepted" ||
      !row.place?.original.trim() || row.place.placeId || input.mode !== "update" ||
      input.place?.original !== row.place.original || typeof input.place.placeId !== "string" ||
      Object.keys(input).some(key => !allowed.includes(key)) ||
      Object.keys(input.place).some(key => key !== "original" && key !== "placeId")) return deny();

  const place = await owned(ctx, "places", input.place.placeId, owner, "Event place");
  if (place.archivedAt !== undefined) return deny();
  const links = await ctx.db.query("personEvents")
    .withIndex("by_event", q => q.eq("eventId", row._id)).take(31);
  if (!links.length || links.length > 30) return deny();
  for (const link of links) {
    if (!matchesVaultOwner(link.vaultOwnerId, owner) ||
        !isKnownDeceased(await ctx.db.get(link.personId), owner)) return deny();
  }
  await ctx.db.patch(row._id, { place: { ...row.place, placeId: place._id }, updatedAt: now });
  return { id: row._id, created: false, updatedAt: now, createKey: undefined };
}

async function saveEventRecord(
  ctx: MutationCtx,
  owner: string,
  input: any,
  boundary?: Doc<"mcpGrants">["boundary"],
) {
  const now = Date.now();
  await assertOwnedPlaceRefs(ctx, owner, input, "Event place");
  const roles = Array.isArray(input.personRoles) ? input.personRoles : [];
  if (boundary && boundary.kind !== "whole_workspace") {
    if (input.mode === "update" || roles.length === 0) throwOutsideGrantBoundary();
    for (const role of roles) assertPersonWithinBoundary(boundary, role?.personId);
  }
  let eventId: Id<"events">;
  let created = false;
  let createKey: string | undefined;
  if (input.mode === "create") {
    createKey = cleanKey(input.createKey, "createKey");
    const mapping = await mappedRecord(ctx, owner, "event", createKey);
    if (mapping) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, "event", mapping.recordId);
      const row = await owned(ctx, "events", mapping.recordId, owner, "Event");
      eventId = row._id;
    } else {
      eventId = await ctx.db.insert("events", {
        vaultOwnerId: owner,
        type: input.type,
        customType: input.customType,
        date: input.date,
        endDate: input.endDate,
        place: input.place,
        description: cleanText(input.description, "event description", FAMILY_HISTORY_MCP_LIMITS.notes),
        notes: cleanText(input.notes, "event notes", FAMILY_HISTORY_MCP_LIMITS.notes),
        importKey: `mcp:${createKey}`,
        createdAt: now,
        updatedAt: now,
      });
      await rememberRecord(ctx, owner, "event", createKey, String(eventId));
      created = true;
    }
  } else {
    const row = await owned(ctx, "events", input.eventId, owner, "Event");
    assertFresh(row, input.expectedUpdatedAt, "Event");
    if (!row.importKey?.startsWith("mcp:")) {
      return linkImportedEventPlace(ctx, owner, row, input, now);
    }
    const patch = pickDefined(input, ["type", "customType", "date", "endDate", "place", "description", "notes"]);
    if (patch.description !== undefined) patch.description = cleanText(patch.description, "event description", FAMILY_HISTORY_MCP_LIMITS.notes);
    if (patch.notes !== undefined) patch.notes = cleanText(patch.notes, "event notes", FAMILY_HISTORY_MCP_LIMITS.notes);
    await ctx.db.patch(row._id, { ...patch, updatedAt: now });
    eventId = row._id;
  }
  for (const role of input.personRoles ?? []) {
    await owned(ctx, "persons", role.personId, owner, "Event person");
    const matches = await ctx.db
      .query("personEvents")
      .withIndex("by_person_and_event", (q) => q.eq("personId", role.personId).eq("eventId", eventId))
      .collect();
    const existing = matches.find((row) => matchesVaultOwner(row.vaultOwnerId, owner));
    if (existing && existing.role !== role.role) {
      machineError("FORBIDDEN", "An AI cannot overwrite an existing person-event role.", "Record the proposed role correction as a research finding for the person to review.");
    }
    if (existing) continue;
    else await ctx.db.insert("personEvents", { vaultOwnerId: owner, personId: role.personId, eventId, role: role.role, createdAt: now });
  }
  return { id: eventId, created, updatedAt: now, createKey };
}

/**
 * The research permission is "proposals only": a connected AI may propose,
 * flag a conflict or reject its own reading, but accepting a conclusion is the
 * person's. Checked before the first write so a refused row saves nothing.
 */
async function assertFactsAreProposals(
  ctx: MutationCtx,
  owner: string,
  facts: any[],
  boundary?: Doc<"mcpGrants">["boundary"],
) {
  for (const fact of facts) {
    if ((fact?.status === "accepted" || fact?.status === "ai_accepted")) {
      machineError(
        "FORBIDDEN",
        "Only the person can accept a source fact.",
        "Save it as candidate (the default) or conflict; the person accepts it in Family History.",
      );
    }
    const mapping = typeof fact?.factKey === "string" ? await mappedRecord(ctx, owner, "source_fact", cleanKey(fact.factKey, "factKey")) : null;
    const existing = mapping ? await ctx.db.get(mapping.recordId as Id<"sourceFacts">) : null;
    if (existing && matchesVaultOwner(existing.vaultOwnerId, owner)) {
      assertPersonWithinBoundary(boundary, String(existing.personId));
    }
    if (existing && matchesVaultOwner(existing.vaultOwnerId, owner) && (existing.humanEditedAt !== undefined || existing.status !== "candidate" && existing.status !== "conflict")) {
      machineError(
        "FORBIDDEN",
        "This source fact is accepted, and an AI cannot overwrite an accepted fact.",
        "Leave it as it is, or save a new fact under a new factKey with status conflict and a conflictReason.",
      );
    }
  }
}

/** Identity fields an AI may change only on a person it created itself. */
const PERSON_IDENTITY_FIELDS = ["name", "alternateNames", "sex", "living", "birth", "death"] as const;

async function saveSourceEvidenceRecord(ctx: MutationCtx, owner: string, input: any, provenance?: McpProvenance, boundary?: Doc<"mcpGrants">["boundary"]) {
  const now = Date.now();
  const sourceInput = input.source;
  const actor = provenance ? { clientId: provenance.actorId, operationId: provenance.operationId } : undefined;
  if (boundary && boundary.kind !== "whole_workspace") {
    if (sourceInput?.overwrite === true || sourceInput?.mode === "update" || input.citation?.mode === "update") {
      throwOutsideGrantBoundary();
    }
    let attributed = 0;
    for (const link of input.links ?? []) {
      if (link?.targetType !== "person") throwOutsideGrantBoundary();
      assertPersonWithinBoundary(boundary, link.targetId);
      attributed += 1;
    }
    for (const fact of input.facts ?? []) {
      assertPersonWithinBoundary(boundary, fact?.personId);
      attributed += 1;
    }
    for (const persona of input.personas ?? []) {
      if (persona?.personId) {
        assertPersonWithinBoundary(boundary, persona.personId);
        attributed += 1;
      }
    }
    if (attributed === 0) throwOutsideGrantBoundary();
  }
  await assertFactsAreProposals(ctx, owner, input.facts ?? [], boundary);
  await assertOwnedPlaceRefs(ctx, owner, sourceInput, "Source coverage place");
  let sourceId: Id<"sources">;
  let sourceCreated = false;
  let sourceReused = false;
  if (sourceInput.mode === "create") {
    const key = cleanKey(sourceInput.createKey, "source.createKey");
    const mapping = await mappedRecord(ctx, owner, "source", key);
    if (mapping) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, "source", mapping.recordId);
    }
    const identityInput = { ...sourceInput, importKey: `mcp:${key}` };
    const row = mapping
      ? await owned(ctx, "sources", mapping.recordId, owner, "Source")
      : boundary?.kind === "selected_people" ? null : await findSourceByIdentity(ctx, owner, identityInput);
    if (row) {
      if (hasConflictingFsId(row.fsId, sourceInput.fsId)) {
        machineError("SOURCE_KEY_CONFLICT", "This source key already belongs to a different FamilySearch source ID.",
          "Use a distinct createKey for each FamilySearch source ID.");
      }
      const url = row.url ?? sourceInput.url ?? undefined;
      const fsId = row.fsId ?? sourceInput.fsId;
      const identity = sourceIdentityFields({ ...row, url, fsId });
      const notes = cleanText(sourceInput.notes, "source notes", FAMILY_HISTORY_MCP_LIMITS.notes);
      const differs = sourceInput.title.trim() !== row.title.trim() ||
        (sourceInput.notes !== undefined && notes !== (row.notes?.replace(/\r\n/g, "\n").trim() || undefined));
      if (differs && !sourceInput.overwrite) {
        machineError("SOURCE_METADATA_DIFFERS", "The existing source has a different title or notes.",
          "Use the existing title and notes, or update the source explicitly with its sourceId and expectedUpdatedAt.");
      }
      if (differs) {
        await ctx.db.insert("sourceMetadataHistory", {
          vaultOwnerId: owner, sourceId: row._id, title: row.title, notes: row.notes,
          previousUpdatedAt: row.updatedAt, changedAt: now, operationId: provenance?.operationId,
        });
      }
      if (differs || identity.normalizedUrl !== row.normalizedUrl || identity.arkKey !== row.arkKey ||
          url !== row.url || fsId !== row.fsId) {
        await ctx.db.patch(row._id, {
          url, fsId, ...identity, updatedAt: now,
          ...(differs ? { title: sourceInput.title, ...(sourceInput.notes !== undefined ? { notes } : {}) } : {}),
        });
      }
      sourceId = row._id;
      sourceReused = true;
      await rememberRecord(ctx, owner, "source", key, String(sourceId));
    } else {
      sourceId = await ctx.db.insert("sources", {
        vaultOwnerId: owner,
        title: sourceInput.title,
        type: sourceInput.type,
        repository: sourceInput.repository ?? undefined,
        url: sourceInput.url ?? undefined,
        fsId: sourceInput.fsId,
        importKey: identityInput.importKey,
        ...sourceIdentityFields(identityInput),
        author: sourceInput.author ?? undefined,
        publicationDate: sourceInput.publicationDate ?? undefined,
        coverage: sourceInput.coverage,
        recordDate: sourceInput.recordDate,
        recordPlace: sourceInput.recordPlace,
        language: sourceInput.language,
        citationText: cleanText(sourceInput.citationText, "source citationText", FAMILY_HISTORY_MCP_LIMITS.notes),
        imageUrl: sourceInput.imageUrl,
        ...(sourceInput.originalAvailability !== undefined
          ? { originalAvailability: cleanOriginalAvailability(sourceInput.originalAvailability) }
          : {}),
        externalIds: sourceInput.externalIds,
        creationProvenance: provenance,
        notes: cleanText(sourceInput.notes, "source notes", FAMILY_HISTORY_MCP_LIMITS.notes),
        createdAt: now,
        updatedAt: now,
      });
      await rememberRecord(ctx, owner, "source", key, String(sourceId));
      sourceCreated = true;
    }
  } else {
    const row = await owned(ctx, "sources", sourceInput.sourceId, owner, "Source");
    assertFresh(row, sourceInput.expectedUpdatedAt, "Source");
    const patch = pickDefined(sourceInput, [
      "title", "type", "repository", "url", "author", "publicationDate", "coverage", "notes",
      "recordDate", "recordPlace", "language", "citationText", "imageUrl", "originalAvailability", "externalIds",
    ]);
    if (patch.notes !== undefined) patch.notes = cleanText(patch.notes, "source notes", FAMILY_HISTORY_MCP_LIMITS.notes);
    if (patch.citationText !== undefined) patch.citationText = cleanText(patch.citationText, "source citationText", FAMILY_HISTORY_MCP_LIMITS.notes);
    if (patch.originalAvailability !== undefined) patch.originalAvailability = cleanOriginalAvailability(patch.originalAvailability);
    for (const key of ["repository", "url", "author", "publicationDate"]) {
      if (patch[key] === null) patch[key] = undefined;
    }
    if ((sourceInput.title !== undefined && patch.title !== row.title) ||
        (sourceInput.notes !== undefined && patch.notes !== row.notes)) {
      await ctx.db.insert("sourceMetadataHistory", {
        vaultOwnerId: owner, sourceId: row._id, title: row.title, notes: row.notes,
        previousUpdatedAt: row.updatedAt, changedAt: now, operationId: provenance?.operationId,
      });
    }
    await ctx.db.patch(row._id, { ...patch, ...sourceIdentityFields({ ...row, ...patch }), updatedAt: now });
    sourceId = row._id;
  }

  const citationInput = input.citation;
  const citationConfidence = confidenceDetails(citationInput);
  let citationId: Id<"citations">;
  let citationCreated = false;
  if (citationInput.mode === "create") {
    const key = cleanKey(citationInput.createKey, "citation.createKey");
    const mapping = await mappedRecord(ctx, owner, "citation", key);
    if (mapping) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, "citation", mapping.recordId);
      const row = await owned(ctx, "citations", mapping.recordId, owner, "Citation");
      // A createKey names one citation of one source. Reusing it for another
      // source would hang this evidence on the wrong source's citation.
      if (row.sourceId !== sourceId) {
        machineError(
          "IDEMPOTENCY_CONFLICT",
          "This citation createKey already names a citation on a different source.",
          "Use a new citation createKey for this source, or save this evidence against the citation's original source.",
        );
      }
      citationId = row._id;
    } else {
      citationId = await ctx.db.insert("citations", {
        vaultOwnerId: owner,
        sourceId,
        isEvidence: citationInput.isEvidence ?? true,
        importKey: `mcp:${key}`,
        page: citationInput.page ?? undefined,
        ...citationConfidence,
        confidence: citationConfidence.confidenceScore !== undefined ? confidenceBand(citationConfidence.confidenceScore) : citationInput.confidence ?? "medium",
        extractedText: cleanText(citationInput.extractedText, "citation extracted text", FAMILY_HISTORY_MCP_LIMITS.notes),
        editedText: cleanText(citationInput.editedText, "citation edited text", FAMILY_HISTORY_MCP_LIMITS.notes),
        url: citationInput.url ?? undefined,
        accessDate: citationInput.accessDate ?? undefined,
        notes: cleanText(citationInput.notes, "citation notes", FAMILY_HISTORY_MCP_LIMITS.notes),
        createdAt: now,
        updatedAt: now,
      });
      await rememberRecord(ctx, owner, "citation", key, String(citationId));
      citationCreated = true;
    }
  } else {
    const row = await owned(ctx, "citations", citationInput.citationId, owner, "Citation");
    assertFresh(row, citationInput.expectedUpdatedAt, "Citation");
    if (row.sourceId !== sourceId) machineError("VALIDATION_ERROR", "Citation belongs to a different source.", "Use the citation's existing source or create a new citation.");
    const patch = pickDefined(citationInput, ["isEvidence", "page", "confidence", "extractedText", "editedText", "url", "accessDate", "notes"]);
    for (const key of ["extractedText", "editedText", "notes"]) {
      if (patch[key] !== undefined) patch[key] = cleanText(patch[key], `citation ${key}`, FAMILY_HISTORY_MCP_LIMITS.notes);
    }
    for (const key of ["page", "url", "accessDate"]) {
      if (patch[key] === null) patch[key] = undefined;
    }
    if (citationConfidence.confidenceScore !== undefined) patch.confidence = confidenceBand(citationConfidence.confidenceScore);
    if (citationInput.confidence !== undefined && citationConfidence.confidenceScore === undefined) patch.confidenceScore = undefined;
    await ctx.db.patch(row._id, { ...patch, ...citationConfidence, updatedAt: now });
    citationId = row._id;
  }

  const linkIds: string[] = [];
  const linkedRelationships = new Set<Id<"relationships">>();
  for (const link of input.links ?? []) {
    const table = ({ person: "persons", relationship: "relationships", event: "events", place: "places" } as const)[link.targetType as "person"];
    if (!table) machineError("VALIDATION_ERROR", "Unsupported citation target.", "Link evidence to a person, relationship, event, or place.");
    await owned(ctx, table, link.targetId, owner, "Citation target");
    if (link.targetType === "relationship") linkedRelationships.add(link.targetId);
    const rows = await ctx.db
      .query("citationLinks")
      .withIndex("by_citation_and_target", (q) => q.eq("citationId", citationId).eq("targetType", link.targetType).eq("targetId", link.targetId))
      .collect();
    const existing = rows.find((row) => matchesVaultOwner(row.vaultOwnerId, owner));
    if (existing) {
      if (link.field !== undefined) await ctx.db.patch(existing._id, { field: link.field });
      linkIds.push(String(existing._id));
    } else {
      linkIds.push(String(await ctx.db.insert("citationLinks", {
        vaultOwnerId: owner,
        citationId,
        targetType: link.targetType,
        targetId: link.targetId,
        field: link.field,
        createdAt: now,
      })));
    }
  }

  // The original record's own content and the people as it names them come
  // before any claim, so a claim can point at the persona it was read from.
  const contentIds = await appendSourceContents(ctx, owner, sourceId, input.contents ?? [], provenance);
  const personaIdsByKey = new Map<string, Id<"recordPersonas">>();
  const personaIds: string[] = [];
  for (const persona of input.personas ?? []) {
    const saved = await savePersonaRecord(ctx, owner, sourceId, persona, provenance);
    personaIdsByKey.set(saved.personaKey, saved.id);
    personaIds.push(String(saved.id));
  }

  const factIds: string[] = [];
  for (const fact of input.facts ?? []) {
    await owned(ctx, "persons", fact.personId, owner, "Source fact person");
    const factKey = cleanKey(fact.factKey, "factKey");
    const importKey = `mcp:${factKey}`;
    const mapping = await mappedRecord(ctx, owner, "source_fact", factKey);
    const existing = mapping
      ? await owned(ctx, "sourceFacts", mapping.recordId, owner, "Source fact")
      : null;
    const factConfidence = confidenceDetails(fact);
    const payload = {
      vaultOwnerId: owner,
      personId: fact.personId,
      sourceId,
      citationId,
      importKey,
      factType: fact.factType,
      label: fact.label,
      value: fact.value,
      date: fact.date,
      place: fact.place,
      ...factConfidence,
      confidence: factConfidence.confidenceScore !== undefined ? confidenceBand(factConfidence.confidenceScore) : fact.confidence ?? existing?.confidence ?? "medium",
      status: fact.status ?? "candidate",
      conflictReason: fact.conflictReason,
      originalText: cleanText(fact.originalText, "fact originalText", FAMILY_HISTORY_MCP_LIMITS.notes),
      informationKind: fact.informationKind,
      personaId: fact.personaKey ? await personaFor(ctx, owner, sourceId, personaIdsByKey, fact.personaKey) : undefined,
      updatedAt: now,
    };
    if (existing) {
      await ctx.db.patch(existing._id, { ...payload, confidenceScore: factConfidence.confidenceScore ?? (fact.confidence ? undefined : existing.confidenceScore) });
      factIds.push(String(existing._id));
    } else {
      const factId = await ctx.db.insert("sourceFacts", { ...payload, createdAt: now });
      if (provenance) await assessClaim(ctx, owner, (await ctx.db.get(factId))!, fact, actor);
      await rememberRecord(ctx, owner, "source_fact", factKey, String(factId));
      factIds.push(String(factId));
    }
  }
  for (const id of linkedRelationships) {
    const row = await ctx.db.get(id);
    if (row) await assessRelationship(ctx, owner, row, actor);
  }
  return { sourceId, citationId, sourceCreated, sourceReused, citationCreated, linkIds, factIds, contentIds, personaIds, updatedAt: now };
}

async function saveResearchRecord(
  ctx: MutationCtx,
  owner: string,
  input: any,
  provenance: McpProvenance,
  boundary?: Doc<"mcpGrants">["boundary"],
) {
  const now = Date.now();
  const result: Record<string, unknown> = { updatedAt: now };
  if (input.task) {
    const task = input.task;
    let taskId: Id<"researchTasks">;
    let created = false;
    if (boundary && boundary.kind !== "whole_workspace") {
      if (task.mode === "update") throwOutsideGrantBoundary();
      assertPersonWithinBoundary(boundary, task.personId);
    }
    if (task.mode === "create") {
      const key = cleanKey(task.createKey, "task.createKey");
      const mapping = await mappedRecord(ctx, owner, "research_task", key);
      if (mapping) {
        await assertExistingRecordInBoundary(ctx, owner, boundary, "research_task", mapping.recordId);
        taskId = (await owned(ctx, "researchTasks", mapping.recordId, owner, "Research task"))._id;
      } else {
        if (task.personId) await owned(ctx, "persons", task.personId, owner, "Research task person");
        taskId = await ctx.db.insert("researchTasks", {
          vaultOwnerId: owner,
          personId: task.personId,
          type: task.type,
          title: task.title,
          description: cleanText(task.description, "research task description", FAMILY_HISTORY_MCP_LIMITS.notes),
          status: task.status ?? "todo",
          priority: task.priority ?? "medium",
          aiSuggested: true,
          suggestedSources: task.suggestedSources,
          assignedTo: "chosen_ai_mcp",
          notes: cleanText(task.notes, "research task notes", FAMILY_HISTORY_MCP_LIMITS.notes),
          createdAt: now,
          completedAt: task.status === "done" ? now : undefined,
          updatedAt: now,
        });
        await rememberRecord(ctx, owner, "research_task", key, String(taskId));
        created = true;
      }
    } else {
      const row = await owned(ctx, "researchTasks", task.taskId, owner, "Research task");
      assertFresh(row, task.expectedUpdatedAt, "Research task");
      if (task.personId) await owned(ctx, "persons", task.personId, owner, "Research task person");
      const patch = pickDefined(task, ["personId", "type", "title", "description", "status", "priority", "suggestedSources", "notes"]);
      await ctx.db.patch(row._id, { ...patch, completedAt: task.status === "done" ? now : row.completedAt, updatedAt: now });
      taskId = row._id;
    }
    result.task = { id: taskId, created };
  }
  if (input.finding) {
    const finding = input.finding;
    let findingId: Id<"researchLog">;
    let created = false;
    if (boundary && boundary.kind !== "whole_workspace") {
      if (finding.mode === "update" || finding.entityType !== "person") throwOutsideGrantBoundary();
      assertPersonWithinBoundary(boundary, finding.entityId);
    }
    if (finding.mode === "create") {
      const key = cleanKey(finding.createKey, "finding.createKey");
      const mapping = await mappedRecord(ctx, owner, "research_log", key);
      if (mapping) {
        await assertExistingRecordInBoundary(ctx, owner, boundary, "research_log", mapping.recordId);
        findingId = (await owned(ctx, "researchLog", mapping.recordId, owner, "Research finding"))._id;
      } else {
        await assertOwnedFindingTarget(ctx, owner, finding.entityType, finding.entityId);
        let linkedOutputRefs = finding.outputRefs ? [...finding.outputRefs] : undefined;
        if (finding.searchAttemptId) {
          const attempt = await owned(ctx, "searchAttempts", finding.searchAttemptId, owner, "Search attempt");
          if (boundary && boundary.kind !== "whole_workspace") {
            if (!attempt.coveredPersonIds.every((pid) => personWithinGrantBoundary(boundary, String(pid)))) {
              throwOutsideGrantBoundary();
            }
          }
          const ref = `searchAttempt:${String(attempt._id)}`;
          linkedOutputRefs = linkedOutputRefs ? [...new Set([...linkedOutputRefs, ref])] : [ref];
        }
        findingId = await ctx.db.insert("researchLog", {
          vaultOwnerId: owner,
          entityType: finding.entityType,
          entityId: finding.entityId,
          activityType: finding.activityType ?? "other",
          status: finding.status ?? "done",
          summary: finding.summary,
          details: cleanText(finding.details, "research finding details", FAMILY_HISTORY_MCP_LIMITS.notes),
          outputRefs: linkedOutputRefs,
          negativeSearch: finding.negativeSearch,
          // Self-reported and untrusted: a client can name any model it likes,
          // or none. It is kept because a person may find it useful to see, and
          // bounded so it cannot be used as a smuggling channel. It is NOT the
          // provenance — `creationProvenance` below is, and the client cannot
          // touch that.
          model: cleanText(finding.model, "finding.model (self-reported)", FAMILY_HISTORY_MCP_LIMITS.shortText),
          creationProvenance: provenance,
          createdAt: now,
          updatedAt: now,
          completedAt: (finding.status ?? "done") === "done" ? now : undefined,
        });
        await rememberRecord(ctx, owner, "research_log", key, String(findingId));
        if (finding.negativeSearch && !finding.searchAttemptId) {
          const insertedFinding = await ctx.db.get(findingId);
          if (insertedFinding) await backfillLegacyNegativeSearchRow(ctx, insertedFinding);
        }
        created = true;
      }
    } else {
      const row = await owned(ctx, "researchLog", finding.findingId, owner, "Research finding");
      assertFresh(row, finding.expectedUpdatedAt, "Research finding");
      await assertOwnedFindingTarget(
        ctx,
        owner,
        finding.entityType ?? row.entityType,
        finding.entityId ?? (row.entityId ? String(row.entityId) : undefined),
      );
      const patch = pickDefined(finding, ["entityType", "entityId", "activityType", "status", "summary", "details", "outputRefs", "model", "negativeSearch"]);
      if (finding.searchAttemptId) {
        const attempt = await owned(ctx, "searchAttempts", finding.searchAttemptId, owner, "Search attempt");
        if (boundary && boundary.kind !== "whole_workspace") {
          if (!attempt.coveredPersonIds.every((pid) => personWithinGrantBoundary(boundary, String(pid)))) {
            throwOutsideGrantBoundary();
          }
        }
        const ref = `searchAttempt:${String(attempt._id)}`;
        const existingRefs = (patch.outputRefs as string[] | undefined) ?? row.outputRefs ?? [];
        patch.outputRefs = [...new Set([...existingRefs, ref])];
      }
      // Still self-reported on a correction, and still bounded. A correction can
      // never rewrite `creationProvenance`: who first wrote a record is not a
      // field a later caller gets to edit.
      if (patch.model !== undefined) patch.model = cleanText(patch.model, "finding.model (self-reported)", FAMILY_HISTORY_MCP_LIMITS.shortText);
      await ctx.db.patch(row._id, { ...patch, completedAt: finding.status === "done" ? now : row.completedAt, updatedAt: now });
      if (finding.negativeSearch && !finding.searchAttemptId) {
        const updatedFinding = await ctx.db.get(row._id);
        if (updatedFinding) await backfillLegacyNegativeSearchRow(ctx, updatedFinding);
      }
      findingId = row._id;
    }
    result.finding = { id: findingId, created };
  }
  return result;
}

async function saveStoryRecord(
  ctx: MutationCtx,
  owner: string,
  input: any,
  provenance: McpProvenance,
  boundary?: Doc<"mcpGrants">["boundary"],
) {
  const now = Date.now();
  if (boundary && boundary.kind !== "whole_workspace") {
    if (input.mode === "update" || input.relationshipId || (Array.isArray(input.contextPackIds) && input.contextPackIds.length > 0)) {
      throwOutsideGrantBoundary();
    }
    assertPersonWithinBoundary(boundary, input.personId);
    for (const citationId of input.citationIds ?? []) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, "citation", citationId);
    }
    for (const sourceFactId of input.sourceFactIds ?? []) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, "source_fact", sourceFactId);
    }
  }

  if (input.personId) await owned(ctx, "persons", input.personId, owner, "Story person");
  if (input.relationshipId) await owned(ctx, "relationships", input.relationshipId, owner, "Story relationship");
  for (const citationId of input.citationIds ?? []) await owned(ctx, "citations", citationId, owner, "Story citation");
  for (const sourceFactId of input.sourceFactIds ?? []) await owned(ctx, "sourceFacts", sourceFactId, owner, "Story source fact");
  for (const contextPackId of input.contextPackIds ?? []) await owned(ctx, "historicalContext", contextPackId, owner, "Story context pack");
  if (input.mode === "create") {
    const key = cleanKey(input.createKey, "createKey");
    const mapping = await mappedRecord(ctx, owner, "story", key);
    if (mapping) {
      await assertExistingRecordInBoundary(ctx, owner, boundary, "story", mapping.recordId);
      const row = await owned(ctx, "stories", mapping.recordId, owner, "Story");
      return { id: row._id, created: false, updatedAt: row.updatedAt, createKey: key };
    }
    const id = await ctx.db.insert("stories", {
      vaultOwnerId: owner,
      personId: input.personId,
      relationshipId: input.relationshipId,
      type: input.type,
      title: input.title,
      content: cleanText(input.content, "story content", FAMILY_HISTORY_MCP_LIMITS.story, true)!,
      citationIds: input.citationIds ?? [],
      sourceFactIds: input.sourceFactIds,
      contextPackIds: input.contextPackIds,
      status: input.status ?? "draft",
      generatedBy: "ai",
      promptUsed: input.promptUsed,
      modelUsed: input.modelUsed,
      publicIndexing: input.publicIndexing ?? "noindex",
      tags: input.tags,
      createdAt: now,
      updatedAt: now,
    });
    if (input.status === "published") await ctx.db.patch(id, { publicSlug: buildStoryPublicSlug({ storyId: String(id), title: input.title }), lastPublishedAt: now });
    if (input.status !== "published") await ctx.db.insert("storyReviewEvents", { vaultOwnerId: owner, storyId: id, personId: input.personId,
      eventType: "status_change", toStatus: input.status ?? "draft", actorRole: "story_writer", actorName: `Your AI via MCP (${provenance.actorId})`, createdAt: now, updatedAt: now });
    if (input.status === "review") await recordEvidenceDecision(ctx, owner, "publishing", id, "publishing");
    await rememberRecord(ctx, owner, "story", key, String(id));
    return { id, created: true, updatedAt: now, createKey: key };
  }
  const row = await owned(ctx, "stories", input.storyId, owner, "Story");
  assertFresh(row, input.expectedUpdatedAt, "Story");
  const patch = pickDefined(input, ["personId", "relationshipId", "type", "title", "content", "citationIds", "sourceFactIds", "contextPackIds", "status", "publicIndexing", "promptUsed", "modelUsed", "tags"]);
  if (patch.content !== undefined) patch.content = cleanText(patch.content, "story content", FAMILY_HISTORY_MCP_LIMITS.story, true);
  // Issue #100: any change to story content, linked people, or linked evidence
  // clears prior second-review approval so stale approvals cannot survive MCP edits.
  const reviewInvalidatingFields = [
    "personId",
    "relationshipId",
    "type",
    "title",
    "content",
    "citationIds",
    "sourceFactIds",
    "contextPackIds",
    "tags",
  ] as const;
  const contentOrLinksChanged = reviewInvalidatingFields.some(
    (field) => field in patch && canonicalJson(row[field] ?? null) !== canonicalJson(patch[field] ?? null),
  );
  if (contentOrLinksChanged && (row.secondReviewedAt !== undefined || row.secondReviewContentHash !== undefined)) {
    patch.secondReviewedAt = undefined;
    patch.secondReviewContentHash = undefined;
  }
  if ((input.status ?? row.status) === "published") { patch.publicSlug = row.publicSlug ?? buildStoryPublicSlug({ storyId: String(row._id), title: input.title ?? row.title }); patch.lastPublishedAt = now; }
  await ctx.db.patch(row._id, { ...patch, generatedBy: row.generatedBy === "human" ? "ai_edited" : row.generatedBy, updatedAt: now });
  if (input.status === "review") await recordEvidenceDecision(ctx, owner, "publishing", row._id, "publishing");
  if ((patch.status ?? row.status) !== "published") await ctx.db.insert("storyReviewEvents", {
    vaultOwnerId: owner,
    storyId: row._id,
    personId: (patch.personId ?? row.personId) as Id<"persons"> | undefined,
    eventType: input.status && input.status !== row.status ? "status_change" : "draft_edit",
    fromStatus: row.status, toStatus: input.status ?? row.status,
    actorRole: "story_writer",
    actorName: `Your AI via MCP (${provenance.actorId})`,
    createdAt: now,
    updatedAt: now,
  });
  return { id: row._id, created: false, updatedAt: now };
}

/* ------------------------------------------------------- original records */

/**
 * Places named by a createKey instead of an id. A whole source often brings
 * its own places (the parish, the church inside it, the farm the family
 * rented), so any `{ original, placeId }` reference may carry
 * `placeCreateKey` naming a place saved earlier in the same call or under that
 * key before. Resolved here, before the record functions see the input, so
 * nothing downstream ever stores the key itself.
 */
async function resolvePlaceKeys(ctx: MutationCtx, owner: string, batchPlaces: Map<string, string>, value: any): Promise<any> {
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) out.push(await resolvePlaceKeys(ctx, owner, batchPlaces, item));
    return out;
  }
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "placeCreateKey") continue;
    out[key] = await resolvePlaceKeys(ctx, owner, batchPlaces, item);
  }
  if (typeof value.placeCreateKey === "string" && value.placeCreateKey.trim()) {
    out.placeId = await resolveKeyedRecord(ctx, owner, batchPlaces, "place", value.placeCreateKey, "placeCreateKey");
  }
  return out;
}

async function resolveKeyedRecord(
  ctx: MutationCtx,
  owner: string,
  batch: Map<string, string>,
  recordType: RecordType,
  key: string,
  label: string,
): Promise<string> {
  const trimmedKey = key.trim();
  const inBatch = batch.get(trimmedKey);
  if (inBatch) return inBatch;
  const mapping = await mappedRecord(ctx, owner, recordType, trimmedKey);
  if (mapping) return mapping.recordId;
  machineError(
    "VALIDATION_ERROR",
    `${label} names a ${recordType} createKey that was not saved in this call and does not already exist.`,
    `Save the ${recordType} earlier in this same call, or use an id returned by search or context.`,
  );
}

async function savePlaceRecord(
  ctx: MutationCtx,
  owner: string,
  input: any,
  provenance: McpProvenance,
  batchPlaces: Map<string, string>,
) {
  const now = Date.now();
  let parentId: Id<"places"> | undefined;
  const parentRef = input.parentId ?? (input.parentCreateKey
    ? await resolveKeyedRecord(ctx, owner, batchPlaces, "place", input.parentCreateKey, "parentCreateKey")
    : undefined);
  if (parentRef) parentId = (await owned(ctx, "places", parentRef, owner, "Parent place"))._id;
  const parent = parentId ? await ctx.db.get(parentId) : null;
  const description = cleanText(input.description, "place description", FAMILY_HISTORY_MCP_LIMITS.notes);
  const notes = cleanText(input.notes, "place notes", FAMILY_HISTORY_MCP_LIMITS.notes);
  if (input.mode === "create") {
    const createKey = cleanKey(input.createKey, "createKey");
    const mapping = await mappedRecord(ctx, owner, "place", createKey);
    if (mapping) {
      const row = await owned(ctx, "places", mapping.recordId, owner, "Place");
      batchPlaces.set(createKey, String(row._id));
      return { id: row._id, created: false, updatedAt: row.updatedAt, createKey };
    }
    const name = cleanText(input.name, "place name", FAMILY_HISTORY_MCP_LIMITS.shortText, true)!;
    const fullName = cleanText(input.fullName, "place fullName", 1_000)
      ?? (parent ? `${name}, ${parent.fullName}` : name);
    const id = await ctx.db.insert("places", {
      vaultOwnerId: owner,
      name,
      fullName,
      type: input.type,
      parentId,
      latitude: input.latitude,
      longitude: input.longitude,
      temporalDescription: input.temporalDescription,
      alternateNames: input.alternateNames,
      description,
      notes,
      familySearchId: input.familySearchId,
      importKey: `mcp:${createKey}`,
      creationProvenance: provenance,
      createdAt: now,
      updatedAt: now,
    });
    await rememberRecord(ctx, owner, "place", createKey, String(id));
    batchPlaces.set(createKey, String(id));
    return { id, created: true, updatedAt: now, createKey };
  }
  const row = await owned(ctx, "places", input.placeId, owner, "Place");
  assertFresh(row, input.expectedUpdatedAt, "Place");
  if (parentId && parentId === row._id) machineError("VALIDATION_ERROR", "A place cannot sit inside itself.", "Choose a different parent place.");
  const patch = pickDefined(input, ["name", "fullName", "type", "latitude", "longitude", "temporalDescription", "alternateNames", "familySearchId"]);
  if (input.description !== undefined) patch.description = description;
  if (input.notes !== undefined) patch.notes = notes;
  if (parentId) patch.parentId = parentId;
  await ctx.db.patch(row._id, { ...patch, updatedAt: now });
  return { id: row._id, created: false, updatedAt: now };
}

async function saveTopicRecord(
  ctx: MutationCtx,
  owner: string,
  input: any,
  provenance: McpProvenance,
  batchPlaces: Map<string, string>,
  batchTopics: Map<string, string>,
) {
  const now = Date.now();
  const placeIds: Id<"places">[] = [];
  for (const placeId of input.placeIds ?? []) placeIds.push((await owned(ctx, "places", placeId, owner, "Topic place"))._id);
  for (const key of input.placeCreateKeys ?? []) {
    const placeId = await resolveKeyedRecord(ctx, owner, batchPlaces, "place", key, "placeCreateKeys");
    placeIds.push((await owned(ctx, "places", placeId, owner, "Topic place"))._id);
  }
  const description = cleanText(input.description, "topic description", FAMILY_HISTORY_MCP_LIMITS.notes);
  if (input.mode === "create") {
    const createKey = cleanKey(input.createKey, "createKey");
    const mapping = await mappedRecord(ctx, owner, "topic", createKey);
    if (mapping) {
      const row = await owned(ctx, "topics", mapping.recordId, owner, "Topic");
      batchTopics.set(createKey, String(row._id));
      return { id: row._id, created: false, updatedAt: row.updatedAt, createKey };
    }
    const id = await ctx.db.insert("topics", {
      vaultOwnerId: owner,
      name: cleanText(input.name, "topic name", FAMILY_HISTORY_MCP_LIMITS.shortText, true)!,
      kind: input.kind,
      description,
      alternateNames: input.alternateNames,
      startYear: input.startYear,
      endYear: input.endYear,
      placeIds: placeIds.length ? [...new Set(placeIds)] : undefined,
      sourceRefs: input.sourceRefs,
      importKey: `mcp:${createKey}`,
      creationProvenance: provenance,
      createdAt: now,
      updatedAt: now,
    });
    await rememberRecord(ctx, owner, "topic", createKey, String(id));
    batchTopics.set(createKey, String(id));
    return { id, created: true, updatedAt: now, createKey };
  }
  const row = await owned(ctx, "topics", input.topicId, owner, "Topic");
  assertFresh(row, input.expectedUpdatedAt, "Topic");
  const patch = pickDefined(input, ["name", "kind", "alternateNames", "startYear", "endYear", "sourceRefs"]);
  if (input.description !== undefined) patch.description = description;
  if (placeIds.length) patch.placeIds = [...new Set(placeIds)];
  await ctx.db.patch(row._id, { ...patch, updatedAt: now });
  return { id: row._id, created: false, updatedAt: now };
}

/** Which table each Connection end lives in, and which createKey namespace names it. */
const CONNECTION_TARGETS = {
  person: { table: "persons", recordType: "person" },
  relationship: { table: "relationships", recordType: "relationship" },
  event: { table: "events", recordType: "event" },
  place: { table: "places", recordType: "place" },
  source: { table: "sources", recordType: "source" },
  source_content: { table: "sourceContents", recordType: "source_content" },
  persona: { table: "recordPersonas", recordType: null },
  citation: { table: "citations", recordType: "citation" },
  claim: { table: "sourceFacts", recordType: "source_fact" },
  media: { table: "media", recordType: null },
  topic: { table: "topics", recordType: "topic" },
  story: { table: "stories", recordType: "story" },
  research_finding: { table: "researchLog", recordType: "research_log" },
} as const;

type ConnectionKind = keyof typeof CONNECTION_TARGETS;

async function resolveConnectionEnd(
  ctx: MutationCtx,
  owner: string,
  batch: Map<string, Map<string, string>>,
  end: any,
  label: string,
): Promise<{ kind: ConnectionKind; id: string }> {
  const target = CONNECTION_TARGETS[end?.kind as ConnectionKind];
  if (!target) machineError("VALIDATION_ERROR", `${label} has an unsupported kind.`, "Use a record kind listed in the tool schema.");
  let recordId: string | undefined = typeof end.id === "string" && end.id.trim() ? end.id.trim() : undefined;
  if (!recordId && typeof end.createKey === "string") {
    if (!target.recordType) machineError("VALIDATION_ERROR", `${label} of kind ${end.kind} must use an id.`, "Use the id returned when the record was saved.");
    recordId = await resolveKeyedRecord(ctx, owner, batch.get(end.kind) ?? new Map(), target.recordType, end.createKey, `${label}.createKey`);
  }
  if (!recordId) machineError("VALIDATION_ERROR", `${label} needs an id or a createKey.`, "Name the record by id or by the createKey used to save it.");
  const row = await owned(ctx, target.table, recordId, owner, `Connection ${label}`);
  return { kind: end.kind, id: String(row._id) };
}

async function saveConnectionRecord(
  ctx: MutationCtx,
  owner: string,
  input: any,
  provenance: McpProvenance,
  batch: Map<string, Map<string, string>>,
) {
  const now = Date.now();
  const createKey = cleanKey(input.createKey, "createKey");
  const mapping = await mappedRecord(ctx, owner, "connection", createKey);
  if (mapping) {
    const row = await owned(ctx, "connections", mapping.recordId, owner, "Connection");
    return { id: row._id, created: false, updatedAt: row.updatedAt, createKey };
  }
  const from = await resolveConnectionEnd(ctx, owner, batch, input.from, "from");
  const to = await resolveConnectionEnd(ctx, owner, batch, input.to, "to");
  if (input.relation === "spelling_variant" && (from.kind !== "person" || to.kind !== "person")) {
    machineError("VALIDATION_ERROR", "A spelling variant links two people.", "Use person endpoints for the spelling_variant relation.");
  }
  if (from.kind === to.kind && from.id === to.id) machineError("VALIDATION_ERROR", "A record cannot be connected to itself.", "Choose two different records.");
  const id = await ctx.db.insert("connections", {
    vaultOwnerId: owner,
    from,
    to,
    relation: input.relation,
    reason: cleanText(input.reason, "connection reason", FAMILY_HISTORY_MCP_LIMITS.shortText * 2),
    // An AI proposes; only the person accepts. There is no input that sets this.
    state: "proposed",
    importKey: `mcp:${createKey}`,
    creationProvenance: provenance,
    createdAt: now,
    updatedAt: now,
  });
  if (input.relation === "possibly_same_as") await recordEvidenceDecision(ctx, owner, "duplicate", id, "duplicate");
  await rememberRecord(ctx, owner, "connection", createKey, String(id));
  return { id, created: true, updatedAt: now, createKey };
}

/**
 * Append original content to a source. Never updates: a correction is a new
 * row naming the one it supersedes, and both stay readable. Each content says
 * who made it, so an indexer's fields, a transcription and an AI's reading are
 * never mistaken for one another.
 */
async function appendSourceContents(
  ctx: MutationCtx,
  owner: string,
  sourceId: Id<"sources">,
  contents: any[],
  provenance?: McpProvenance,
) {
  const ids: string[] = [];
  for (const content of contents) {
    const contentKey = cleanKey(content.contentKey, "contentKey");
    const text = cleanVerbatimText(content.text, "content text", FAMILY_HISTORY_MCP_LIMITS.sourceContentText);
    const fields = Array.isArray(content.fields) && content.fields.length ? content.fields : undefined;
    if (!text && !fields) machineError("VALIDATION_ERROR", "A source content needs text, fields, or both.", "Send the original wording as text or the indexed values as fields.");
    const madeBy = normalizeMadeBy(content.madeBy);
    if (content.kind === "ai_reading" && madeBy.kind !== "chosen_ai") {
      machineError("VALIDATION_ERROR", "An ai_reading must be marked as made by chosen_ai.", "Set madeBy.kind to chosen_ai, or use transcription or extract for the record's own words.");
    }
    const mapping = await mappedRecord(ctx, owner, "source_content", contentKey);
    if (mapping) {
      const row = await owned(ctx, "sourceContents", mapping.recordId, owner, "Source content");
      if (row.sourceId !== sourceId) machineError("IDEMPOTENCY_CONFLICT", "contentKey was already used on another source.", "Choose a new contentKey for this source.");
      ids.push(String(row._id));
      continue;
    }
    let supersedesId: Id<"sourceContents"> | undefined;
    if (content.supersedesId) {
      const earlier = await owned(ctx, "sourceContents", content.supersedesId, owner, "Superseded content");
      if (earlier.sourceId !== sourceId) machineError("VALIDATION_ERROR", "A content can only supersede content on the same source.", "Use a content id from this source.");
      supersedesId = earlier._id;
    }
    let fromMediaId: Id<"media"> | undefined;
    if (content.fromMediaId) fromMediaId = (await owned(ctx, "media", content.fromMediaId, owner, "Content media"))._id;
    const id = await ctx.db.insert("sourceContents", {
      vaultOwnerId: owner,
      sourceId,
      kind: content.kind,
      title: cleanText(content.title, "content title", FAMILY_HISTORY_MCP_LIMITS.shortText),
      text,
      fields,
      language: content.language,
      location: cleanText(content.location, "content location", FAMILY_HISTORY_MCP_LIMITS.shortText),
      madeBy: {
        kind: madeBy.kind,
        ...(cleanText(madeBy.name, "madeBy.name (self-reported)", 160)
          ? { name: cleanText(madeBy.name, "madeBy.name (self-reported)", 160) }
          : {}),
      },
      method: cleanText(content.method, "content method", FAMILY_HISTORY_MCP_LIMITS.shortText),
      fromMediaId,
      supersedesId,
      importKey: `mcp:${contentKey}`,
      creationProvenance: provenance,
      createdAt: Date.now(),
    });
    await rememberRecord(ctx, owner, "source_content", contentKey, String(id));
    ids.push(String(id));
  }
  return ids;
}

/**
 * Save one person as a record names them. Keyed by (source, personaKey) so a
 * repeated pass updates the same persona rather than duplicating it. A link to
 * a researched Person is always saved as proposed.
 */
async function savePersonaRecord(
  ctx: MutationCtx,
  owner: string,
  sourceId: Id<"sources">,
  input: any,
  provenance?: McpProvenance,
) {
  const now = Date.now();
  const personaKey = cleanKey(input.personaKey, "personaKey");
  let personId: Id<"persons"> | undefined;
  if (input.personId) personId = (await owned(ctx, "persons", input.personId, owner, "Persona person"))._id;
  const payload = {
    nameAsWritten: cleanText(input.nameAsWritten, "nameAsWritten", FAMILY_HISTORY_MCP_LIMITS.shortText, true)!,
    role: cleanText(input.role, "persona role", 160),
    sexAsWritten: cleanText(input.sexAsWritten, "sexAsWritten", 80),
    fields: (input.fields ?? []).map((field: any) => ({
      label: cleanText(field.label, "persona field label", 300, true)!,
      value: cleanText(field.value, "persona field value", 2_000, true)!,
    })),
    personId,
    linkState: personId ? ("proposed" as const) : undefined,
    linkReason: personId ? cleanText(input.linkReason, "linkReason", FAMILY_HISTORY_MCP_LIMITS.shortText * 2) : undefined,
    updatedAt: now,
  };
  const existing = (await ctx.db
    .query("recordPersonas")
    .withIndex("by_source_key", (q) => q.eq("sourceId", sourceId).eq("personaKey", personaKey))
    .collect())
    .find((row) => row.vaultOwnerId === owner);
  if (existing) {
    // Never quietly undo the person's own decision about who this is.
    const keepDecision = existing.linkState === "accepted" || existing.linkState === "rejected";
    await ctx.db.patch(existing._id, keepDecision
      ? { ...payload, personId: existing.personId, linkState: existing.linkState, linkReason: existing.linkReason }
      : payload);
    return { id: existing._id, personaKey, created: false };
  }
  const id = await ctx.db.insert("recordPersonas", {
    vaultOwnerId: owner,
    sourceId,
    personaKey,
    ...payload,
    importKey: `mcp:${personaKey}`,
    creationProvenance: provenance,
    createdAt: now,
  });
  return { id, personaKey, created: true };
}

async function personaFor(
  ctx: MutationCtx,
  owner: string,
  sourceId: Id<"sources">,
  savedNow: Map<string, Id<"recordPersonas">>,
  personaKey: string,
): Promise<Id<"recordPersonas">> {
  const inCall = savedNow.get(personaKey);
  if (inCall) return inCall;
  const row = (await ctx.db
    .query("recordPersonas")
    .withIndex("by_source_key", (q) => q.eq("sourceId", sourceId).eq("personaKey", personaKey))
    .collect())
    .find((candidate) => candidate.vaultOwnerId === owner);
  if (!row) machineError("VALIDATION_ERROR", "A claim names a personaKey this source does not have.", "Add the persona to personas in the same call, or use a personaKey already saved on this source.");
  return row._id;
}

/** Bounded view of a source's original content for an AI read. */
function contentForRead(row: Doc<"sourceContents">, maxChars: number) {
  const text = row.text ?? undefined;
  const truncated = Boolean(text && text.length > maxChars);
  return {
    id: row._id,
    kind: row.kind,
    title: row.title,
    text: truncated ? text!.slice(0, maxChars) : text,
    textTruncated: truncated,
    textLength: text?.length ?? 0,
    fields: row.fields,
    language: row.language,
    location: row.location,
    madeBy: row.madeBy,
    method: row.method,
    fromMediaId: row.fromMediaId,
    supersedesId: row.supersedesId,
    createdAt: row.createdAt,
  };
}

/** Rows for one exact pair of people (or record pair) in one bucket; two people rarely share more than one link. */
const PAIR_SCAN = 4;
/** The most approved people a summary or search looks up. */
const SELECTED_PEOPLE_SCAN = 500;

/** Every kind a connection end can name, for reading each kind on its own range. */
const CONNECTION_END_KINDS = ["person", "relationship", "event", "place", "source", "source_content", "persona", "citation", "claim", "media", "topic", "story", "research_finding"] as const;

/**
 * A record's connections, newest-agnostic and bounded. With a selected-people
 * grant, person ends are read pair by pair for approved people only and every
 * other kind on its own range, so hidden people's links are never read and can
 * neither fill a window nor flip `truncated`.
 */
async function connectionsFor(ctx: QueryCtx, owner: string, kind: string, id: string, max: number, personIds?: string[]) {
  type EndKind = (typeof CONNECTION_END_KINDS)[number];
  const ref = kind as EndKind;
  // Whole ranges hold up to max + 1 rows; approved pairs up to PAIR_SCAN.
  let ranges: Doc<"connections">[][];
  let pairs: Doc<"connections">[][] = [];
  let overflow = false;
  if (!personIds) {
    ranges = await Promise.all([
      ctx.db.query("connections").withIndex("by_from", (q) => q.eq("from.kind", ref).eq("from.id", id)).take(max + 1),
      ctx.db.query("connections").withIndex("by_to", (q) => q.eq("to.kind", ref).eq("to.id", id)).take(max + 1),
    ]);
  } else {
    const allowed = [...new Set(personIds)].filter(other => kind !== "person" || other !== id).sort();
    const outward = (other: EndKind, otherId?: string) => ctx.db.query("connections").withIndex("by_from_to", (q) => {
      const range = q.eq("from.kind", ref).eq("from.id", id).eq("to.kind", other);
      return otherId === undefined ? range : range.eq("to.id", otherId);
    }).take(otherId === undefined ? max + 1 : PAIR_SCAN);
    const inward = (other: EndKind, otherId?: string) => ctx.db.query("connections").withIndex("by_to_from", (q) => {
      const range = q.eq("to.kind", ref).eq("to.id", id).eq("from.kind", other);
      return otherId === undefined ? range : range.eq("from.id", otherId);
    }).take(otherId === undefined ? max + 1 : PAIR_SCAN);
    [ranges, pairs] = await Promise.all([
      Promise.all(CONNECTION_END_KINDS.filter(other => other !== "person").flatMap(other => [outward(other), inward(other)])),
      Promise.all(allowed.slice(0, SELECTED_PEOPLE_SCAN).flatMap(other => [outward("person", other), inward("person", other)])),
    ]);
    overflow = allowed.length > SELECTED_PEOPLE_SCAN;
  }
  const rows = [...ranges, ...pairs].flat().filter((row) => row.vaultOwnerId === owner && row.state !== "rejected");
  return {
    connections: rows.slice(0, max).map((row) => ({
      id: row._id, from: row.from, to: row.to, relation: row.relation, reason: row.reason, state: row.state, updatedAt: row.updatedAt,
    })),
    truncated: overflow || rows.length > max || ranges.some(range => range.length > max) || pairs.some(pair => pair.length >= PAIR_SCAN),
  };
}

export const getBrief = internalQuery({
  args: { principal: principalValidator, grantId: v.optional(v.string()), queueRead: v.optional(v.boolean()), queueItemIds: v.optional(v.array(v.id("queueItems"))), suggestionPersonIds: v.optional(v.array(v.string())), wholeWorkspace: v.optional(v.boolean()), canWriteResearch: v.optional(v.boolean()) },
  handler: async (ctx, { principal, grantId, queueRead = false, queueItemIds, suggestionPersonIds, wholeWorkspace = true, canWriteResearch = true }) => {
    const owner = ownerFromPrincipal(principal);
    if (grantId !== undefined) {
      await assertGrantPermits(ctx, {
        owner,
        principal,
        grantId,
        toolName: "family_history_get_brief",
        input: {},
      });
    }
    const limit = FAMILY_HISTORY_MCP_LIMITS.briefRows;
    const researchScan = FAMILY_HISTORY_MCP_LIMITS.searchScanPerType;
    const [people, stories, tasks, findings, queueView, storage, uploadFileCaps, batchLimits, instructions, vaultCounts] = await Promise.all([
      ctx.db.query("persons").withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner)).order("desc").filter(q => q.eq(q.field("archivedAt"), undefined)).take(limit + 1),
      ctx.db.query("stories").withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner)).order("desc").filter(q => q.eq(q.field("archivedAt"), undefined)).take(limit + 1),
      ctx.db.query("researchTasks").withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner)).order("desc").filter(q => q.eq(q.field("archivedAt"), undefined)).take(researchScan + 1),
      ctx.db.query("researchLog").withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner)).order("desc").filter(q => q.eq(q.field("archivedAt"), undefined)).take(limit + 1),
      (async()=>{
        if(queueRead===false)return {work:[],questions:[],truncated:false};
        const allowed=(item:Doc<"queueItems">)=>item.vaultOwnerId===owner&&!item.archivedAt&&suggestionWithinPeople(item,suggestionPersonIds);
        if(queueItemIds?.length){
          const rows=(await Promise.all(queueItemIds.map(id=>ctx.db.get(id)))).filter((row):row is Doc<"queueItems">=>!!row&&allowed(row)).map(queueIdentity).sort((a,b)=>b.updatedAt-a.updatedAt);
          const work=rows.filter(item=>item.suggestionStatus!=="open"&&!item.needsInput),questions=rows.filter(item=>!!item.needsInput);
          return {work:work.slice(0,limit),questions:questions.slice(0,limit),truncated:work.length>limit||questions.length>limit};
        }
        const base=()=>{let query=ctx.db.query("queueItems").withIndex("by_owner_updated",q=>q.eq("vaultOwnerId",owner)).order("desc");if(suggestionPersonIds!==undefined)query=query.filter(q=>q.or(q.and(q.neq(q.field("addedBy"),"ai_suggestion"),q.eq(q.field("suggestionStatus"),undefined)),...suggestionPersonIds.map(id=>q.and(q.eq(q.field("fromRecord.kind"),"person"),q.eq(q.field("fromRecord.refId"),id)))));return query;};
        const [work,questions]=await Promise.all([
          base().filter(q=>q.and(q.eq(q.field("archivedAt"),undefined),q.neq(q.field("suggestionStatus"),"open"),q.eq(q.field("needsInput"),undefined),q.neq(q.field("state"),"needs_you"))).take(limit+1),
          base().filter(q=>q.and(q.eq(q.field("archivedAt"),undefined),q.or(q.neq(q.field("needsInput"),undefined),q.eq(q.field("state"),"needs_you")))).take(limit+1),
        ]);
        return {work:work.slice(0,limit).map(queueIdentity),questions:questions.slice(0,limit).map(queueIdentity),truncated:work.length>limit||questions.length>limit};
      })(),
      // Account reads run beside the record reads, not after them.
      summaryFor(ctx,owner),
      fileCapsFor(ctx,owner),
      limitsFor(ctx,owner).then(({limits})=>({maxItems:limits.mcpBatchMaxItems,maxBytes:limits.mcpBatchMaxBytes})),
      ctx.db.query("vaultInstructions").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).unique(),
      (async () => {
        if (!wholeWorkspace || suggestionPersonIds !== undefined || !(await countsReady(ctx))) return undefined;
        const tables = ["persons", "relationships", "sources", "events", "places", "stories", "media"] as const;
        const counters = await Promise.all(tables.map(table => ownerTableCounter(ctx, owner, table)));
        return {
          people: counters[0].counts.active ?? 0,
          relationships: counters[1].counts.active ?? 0,
          sources: counters[2].counts.active ?? 0,
          events: counters[3].counts.active ?? 0,
          places: counters[4].counts.active ?? 0,
          stories: counters[5].counts.active ?? 0,
          media: counters[6].counts.active ?? 0,
        };
      })(),
    ]);
    const personSummary = (person: Doc<"persons">) => ({
      id: person._id,
      ...(person.fsId ? { fsId: person.fsId } : {}),
      name: [person.name.given, person.name.surname].filter(Boolean).join(" "),
      living: person.living,
      lifespan: `${person.birth?.date?.original ?? "?"} – ${person.death?.date?.original ?? (person.living ? "living" : "?")}`,
      researchStatus: person.researchStatus,
      ...(person.proofLevel ? { proofLevel: person.proofLevel } : {}),
      updatedAt: person.updatedAt,
    });
    const allowWholeVault = wholeWorkspace && suggestionPersonIds === undefined;
    const homePerson = allowWholeVault && instructions?.homePersonFsId
      ? await (async () => {
        const targetUpper = instructions.homePersonFsId!;
        const targetLower = targetUpper.toLowerCase();
        const queries = [
          ctx.db.query("persons")
            .withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", targetUpper))
            .filter(q => q.eq(q.field("archivedAt"), undefined))
            .take(8),
          ...(targetLower !== targetUpper ? [
            ctx.db.query("persons")
              .withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", targetLower))
              .filter(q => q.eq(q.field("archivedAt"), undefined))
              .take(8),
          ] : []),
        ];
        const indexedMatches = (await Promise.all(queries)).flat();
        const fallbackMatches = indexedMatches.length === 0
          ? (await ctx.db.query("persons")
            .withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).gt("fsId", ""))
            .filter(q => q.eq(q.field("archivedAt"), undefined))
            .take(500))
            .filter(row => row.fsId?.trim().toUpperCase() === targetUpper)
          : [];
        const active = [...indexedMatches, ...fallbackMatches]
          .sort((a, b) => b.updatedAt - a.updatedAt || String(a._id).localeCompare(String(b._id)))[0];
        return { fsId: targetUpper, vaultPersonId: active ? active._id : null };
      })()
      : null;
    const emptyVault = people.length === 0;
    const familySearchAccess = "browser_required" as const;
    return {
      storage,
      uploadFileCaps,
      storagePolicy: {
        externalOriginalAutoThresholdBytes: EXTERNAL_ORIGINAL_ARCHIVE_MIN_BYTES,
        externalOriginalReservationBytes: EXTERNAL_ORIGINAL_RESERVATION_BYTES,
        personalMediaSourceTypes: [...PERSONAL_MEDIA_SOURCE_TYPES],
        autoMode: "Keep exact bytes unless the source is external-only with a link, or a rendered archive image exceeds the threshold and has an image URL or explicit external URL.",
        viewingCopyFormat: "image/webp",
        viewingCopies: ["tiny", "medium"],
        dedupeScope: "vault_content_hash",
      },
      batchLimits,
      ...(vaultCounts ? { vaultCounts } : {}),
      homePerson,
      emptyVault,
      familySearchAccess,
      ...(instructions ? { vaultInstructions: {
        ...(allowWholeVault && instructions.homePersonFsId ? { homePersonFsId: instructions.homePersonFsId } : {}),
        instructionsMarkdown: instructions.instructionsMarkdown, citationStyle: instructions.citationStyle,
        priorityLines: instructions.priorityLines, storyVoice: instructions.storyVoice, updatedAt: instructions.updatedAt,
      } } : {}),
      ...(emptyVault ? {
        onboarding: canWriteResearch ? {
          status: "empty_vault" as const,
          canImport: true,
          homePersonConfigured: Boolean(homePerson?.fsId),
          recommendedPlaybookId: homePerson?.fsId ? "import-whole-tree" : "start-with-what-you-know",
          familySearchAccess,
          familySearchNote: "Assist With Family History does not proxy the FamilySearch API yet. Read FamilySearch through the person's signed-in browser (or extension capture), or ask them to sync FamilySearch via RootsMagic Essentials / Ancestral Quest Free to export a GEDCOM 5.5.1/7.0 file and upload it with family_history_import_gedcom.",
          askPerson: [
            "What do you already know about your parents or grandparents? A journal, family Bible, letter, personal record, or old photo is enough to start.",
            ...(!homePerson?.fsId ? ["If you already have a FamilySearch tree, would you like to share a starting PID? You can save it in Library → Personal AI instructions."] : []),
            "How would you like me to read FamilySearch right now: through your signed-in browser, or by importing a GEDCOM exported via RootsMagic or Ancestral Quest?",
          ],
        } : {
          status: "empty_vault" as const,
          canImport: false,
          homePersonConfigured: Boolean(homePerson?.fsId),
          familySearchAccess,
          familySearchNote: "This connection currently has read-only access (family_history:research:write is not granted). Ask the person to enable research writes in AI Settings before importing people or GEDCOM files.",
          askPerson: [
            "Would you like to enable research write access in AI Settings so I can start importing your family tree?",
          ],
        },
      } : {}),
      workspace: "Assist With Family History",
      privacy: "Private owner vault. Living-person notes and unreviewed private context are not returned in broad discovery.",
      recentPeople: people.slice(0, limit).map(personSummary),
      recentStories: stories.slice(0, limit).map((story) => ({ id: story._id, title: story.title, type: story.type, status: story.status, personId: story.personId, updatedAt: story.updatedAt })),
      openResearchTasks: tasks.filter((task) => task.status !== "done").slice(0, limit).map((task) => ({ id: task._id, title: task.title, type: task.type, status: task.status, priority: task.priority, personId: task.personId, updatedAt: task.updatedAt })),
      recentFindings: findings.slice(0, limit).map((finding) => ({ id: finding._id, entityType: finding.entityType, entityId: finding.entityId, status: finding.status, summary: finding.summary, updatedAt: finding.updatedAt })),
      queue: queueView.work.map((item) => ({ id: item._id, state: item.state, condition: item.condition, priority: item.priority, summary: item.summary, version: item.version, updatedAt: item.updatedAt })),
      queueAvailable:queueRead!==false,
      questionsForPerson:queueView.questions.map(item=>({id:item._id,state:item.state,question:item.needsInput!.question,url:`/app/queue?item=${encodeURIComponent(item._id)}`,personActions:["Answer","Archive"]})),
      truncated: queueView.truncated || people.length > limit || stories.length > limit || tasks.filter((task) => task.status !== "done").length > limit || tasks.length > researchScan || findings.length > limit,
      nextRecommendedTool: emptyVault
        ? (canWriteResearch ? "family_history_get_playbooks" : "family_history_connection")
        : "family_history_search",
    };
  },
});

export const getPlaybooks = internalQuery({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    playbookId: v.optional(v.string()),
    includeArchives: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const owner = ownerFromPrincipal(args.principal);
    await assertGrantPermits(ctx, {
      owner, principal: args.principal, grantId: args.grantId,
      toolName: "family_history_get_playbooks", input: {},
    });
    const all = [
      ...availableLibraryPrompts().map(item => ({ ...item, kind: "playbook" as const })),
      ...GENEALOGY_SKILLS.map(item => ({ ...item, kind: "skill" as const })),
    ];
    if (args.playbookId) {
      const found = all.find(item => item.id === args.playbookId);
      if (!found) {
        machineError(
          "NOT_FOUND",
          `Playbook "${args.playbookId}" was not found.`,
          `Choose one of: ${all.map(item => item.id).join(", ")}.`,
        );
      }
      return {
        playbook: {
          id: found.id,
          kind: found.kind,
          title: found.title,
          useWhen: found.useWhen,
          tools: [...found.tools],
          text: found.text,
        },
        ...(args.includeArchives ? { archives: ARCHIVE_DIRECTORY } : {}),
      };
    }
    return {
      playbooks: all.map(({ id, kind, title, useWhen, tools }) => ({ id, kind, title, useWhen, tools: [...tools] })),
      totalCount: all.length,
      archiveRegionCount: ARCHIVE_DIRECTORY.length,
      ...(args.includeArchives ? { archives: ARCHIVE_DIRECTORY } : {}),
    };
  },
});

const SEARCH_ORDER = ["person", "source", "story", "research_task", "research_finding", "event", "place", "topic"] as const;
type SearchKind = typeof SEARCH_ORDER[number];
const SEARCH_TABLE: Record<SearchKind, SearchTable & CountTable> = {
  person: "persons", source: "sources", story: "stories", research_task: "researchTasks",
  research_finding: "researchLog", event: "events", place: "places", topic: "topics",
};
const SEARCH_SUMMARY: Record<SearchKind, (row: any) => Record<string, unknown>> = {
  person: (row) => ({
    id: row._id,
    ...(row.fsId ? { fsId: row.fsId } : {}),
    name: `${row.name.given} ${row.name.surname}`.trim(),
    living: row.living,
    researchStatus: row.researchStatus,
    ...(row.proofLevel ? { proofLevel: row.proofLevel } : {}),
    updatedAt: row.updatedAt,
  }),
  source: (row) => ({ id: row._id, title: row.title, type: row.type, repository: row.repository, updatedAt: row.updatedAt }),
  story: (row) => ({ id: row._id, title: row.title, type: row.type, status: row.status, personId: row.personId, updatedAt: row.updatedAt }),
  research_task: (row) => ({ id: row._id, title: row.title, status: row.status, priority: row.priority, personId: row.personId, updatedAt: row.updatedAt }),
  research_finding: (row) => ({ id: row._id, summary: row.summary, entityType: row.entityType, entityId: row.entityId, status: row.status, updatedAt: row.updatedAt }),
  event: (row) => ({ id: row._id, type: row.type, customType: row.customType, date: row.date, place: row.place, description: row.description, updatedAt: row.updatedAt }),
  place: (row) => ({ id: row._id, name: row.name, fullName: row.fullName, type: row.type, parentId: row.parentId, updatedAt: row.updatedAt }),
  topic: (row) => ({ id: row._id, name: row.name, kind: row.kind, updatedAt: row.updatedAt }),
};

/** A cursor is bound to the exact query, kinds and boundary it was issued for. */
function searchCursorTag(needle: string, kinds: readonly string[], approved?: readonly string[]) {
  // A selected-people cursor also binds the exact approved set, so narrowing or
  // changing the people invalidates it instead of resuming wrongly. The caller
  // passes the set in the canonical order its pages are read in.
  const scope = approved ? `s:${approved.join(",")}` : "w";
  let hash = 0x811c9dc5;
  for (const char of `${scope}|${needle}|${kinds.join(",")}`) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/**
 * Where the next page starts: a kind, an offset inside it, how many matches
 * came before, and whether any kind already passed could not be read to its
 * end (an old-row window or the depth ceiling). Once set, that flag keeps every
 * later total from claiming to be exact.
 */
type SearchPosition = { kind: number; offset: number; seen: number; incomplete: boolean };

function readSearchCursor(cursor: string | undefined, tag: string, kindCount: number): SearchPosition {
  if (!cursor) return { kind: 0, offset: 0, seen: 0, incomplete: false };
  const match = /^s3\.(\d{1,2})\.(\d{1,4})\.(\d{1,6})\.([01])\.([a-z0-9]{1,8})$/.exec(cursor);
  const [kind, offset, seen] = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [NaN, NaN, NaN];
  if (!match || match[5] !== tag || !(kind < kindCount) || !(offset <= FAMILY_HISTORY_MCP_LIMITS.searchMaxDepth) || !(seen >= 0)) {
    machineError("VALIDATION_ERROR", "This search cursor does not match the query.", "Send the same query and kinds with the nextCursor from the previous page, or search again without a cursor.");
  }
  return { kind, offset, seen, incomplete: match[4] === "1" };
}

/**
 * Every remaining kind is read in parallel and merged in a stable kind order.
 * The cursor records the kind and the offset inside it, so each page reads at
 * most offset + limit + 1 matches of the kind it is in and limit + 1 of the rest.
 * Multi-word search may check more candidates, bounded by rows and bytes.
 * Paging ends at searchMaxDepth per kind. totalCount is only
 * ever exact: until the remaining kinds have all been read to their end it is
 * null and totalCountAtLeast says how many matches are already proven. Once
 * the exact counters are ready, vaultTotals gives each kind's active records.
 */
export const search = internalQuery({
  args: {
    principal: principalValidator,
    query: v.string(),
    personIds: v.optional(v.array(v.string())),
    kinds: v.optional(v.array(v.string())),
    limit: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = ownerFromPrincipal(args.principal);
    const needle = args.query.trim().toLowerCase();
    if ((needle.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) > 16) machineError("VALIDATION_ERROR", "Search accepts at most 16 terms.", "Use a shorter name or phrase.");
    const limit = Math.max(1, Math.min(Math.floor(args.limit ?? 25), FAMILY_HISTORY_MCP_LIMITS.searchLimit));
    const depth = FAMILY_HISTORY_MCP_LIMITS.searchMaxDepth;
    const requested = new Set<string>(args.kinds?.length ? args.kinds : SEARCH_ORDER);
    // A selected-people grant reads only explicit allowed IDs; hidden rows
    // never enter a candidate window, counts or ranking.
    const kinds = SEARCH_ORDER.filter(kind => requested.has(kind) && (!args.personIds || kind === "person"));
    // One canonical order for the approved people: the cursor binds this set and
    // pages walk this order, so the same set in any grant order pages identically.
    const approved = args.personIds && [...new Set(args.personIds)].sort();
    const tag = searchCursorTag(needle, kinds, approved);
    const start = kinds.length ? readSearchCursor(args.cursor, tag, kinds.length) : { kind: 0, offset: 0, seen: 0, incomplete: false };
    const remaining = kinds.slice(start.kind);

    const [perKind, vaultTotals] = await Promise.all([
      Promise.all(remaining.map(async (kind, index) => {
        const from = index === 0 ? start.offset : 0;
        // One row past the page shows whether this kind has more.
        const fetch = Math.min(from + limit + 1, depth + 1);
        if (kind === "person" && approved) {
          const rows = (await Promise.all(approved.slice(0, SELECTED_PEOPLE_SCAN).map(async id => {
            const normalized = ctx.db.normalizeId("persons", id);
            const row = normalized ? await ctx.db.get(normalized) : null;
            return row && matchesVaultOwner(row.vaultOwnerId, owner) && row.archivedAt === undefined ? row : null;
          }))).filter((row): row is Doc<"persons"> => row !== null).filter(row => searchText("persons", row).toLowerCase().includes(needle));
          return { kind, from, rows: rows as any[], coverage: null as SearchRowCoverage | null, more: false, exact: approved.length <= SELECTED_PEOPLE_SCAN };
        }
        const { rows, coverage } = await searchRows(ctx, SEARCH_TABLE[kind], owner, needle, fetch);
        // A full read may have more behind it; an old-row window can hide older matches.
        const more = rows.length >= fetch && fetch <= depth;
        const exact = rows.length < fetch && !(coverage.source === "recent_window" ? coverage.windowReached : coverage.capped);
        // Offsets never pass the depth a cursor may carry.
        return { kind, from, rows: rows.slice(0, depth) as any[], coverage: coverage as SearchRowCoverage | null, more, exact, depthReached: rows.length >= fetch && fetch > depth };
      })),
      // Owner-wide totals are never shown to a selected-people connection.
      (async () => {
        if (args.personIds || !(await countsReady(ctx))) return undefined;
        const counters = await Promise.all(kinds.map(kind => ownerTableCounter(ctx, owner, SEARCH_TABLE[kind])));
        return Object.fromEntries(kinds.map((kind, index) => [kind, counters[index].counts.active ?? 0]));
      })(),
    ]);

    // Fill the page in kind order, remembering where it stopped.
    const results: Record<string, unknown>[] = [];
    let at = { kind: 0, offset: perKind[0]?.from ?? 0 };
    for (let k = 0; k < perKind.length && results.length < limit; k++) {
      const read = perKind[k];
      let offset = read.from;
      while (offset < read.rows.length && results.length < limit) results.push({ kind: read.kind, ...SEARCH_SUMMARY[read.kind as SearchKind](read.rows[offset++]) });
      at = { kind: k, offset };
    }
    // Step past kinds that have nothing left to give.
    while (at.kind < perKind.length) {
      const read = perKind[at.kind];
      if (at.offset < read.rows.length || (read.more && at.offset <= depth)) break;
      at = { kind: at.kind + 1, offset: 0 };
    }
    const seen = start.seen + results.length;
    // Kinds this page has now passed carry their completeness forward.
    const incomplete = start.incomplete || perKind.slice(0, at.kind).some(read => !read.exact);
    const nextCursor = at.kind < perKind.length ? `s3.${start.kind + at.kind}.${at.offset}.${seen}.${incomplete ? 1 : 0}.${tag}` : null;
    const proven = start.seen + perKind.reduce((sum, read) => sum + Math.max(0, read.rows.length - read.from), 0);
    const exact = !start.incomplete && perKind.every(read => read.exact);
    const visitedKinds = perKind.flatMap(read => read.coverage ? [{ kind: read.kind, ...read.coverage }] : []);
    const windowReached = visitedKinds.some(read => read.source === "recent_window" && read.windowReached);
    const depthReachedKinds = perKind.flatMap(read => "depthReached" in read && read.depthReached ? [read.kind] : []);
    return {
      query: args.query,
      results,
      limit,
      cursor: args.cursor ?? null,
      nextCursor,
      // Matches for this query and kinds: given only when proven exact.
      totalCount: exact ? proven : null,
      totalCountExact: exact,
      // A kind can have no rows on this page. Report what was proved even
      // then, separating lower bounds from complete counts.
      kindTotals: Object.fromEntries(perKind.map(read => [read.kind, read.exact ? read.rows.length : null])),
      kindTotalsAtLeast: Object.fromEntries(perKind.filter(read => !read.exact).map(read => [read.kind, read.rows.length])),
      refineRequired: start.incomplete || windowReached || visitedKinds.some(read => read.source === "text_index" && read.capped) || depthReachedKinds.length > 0 || !!(approved && approved.length > SELECTED_PEOPLE_SCAN),
      ...(exact ? {} : { totalCountAtLeast: proven }),
      ...(vaultTotals ? { vaultTotals } : {}),
      truncated: nextCursor !== null || !exact || windowReached,
      ...(start.incomplete ? { earlierKindsIncomplete: true } : {}),
      // Selected-person diagnostics stay independent of owner-wide search state.
      coverage: args.personIds ? { status: "unavailable" as const } : {
        status: "reported" as const,
        visitedKinds,
        unvisitedKinds: [] as string[],
        ...(depthReachedKinds.length ? { depthReachedKinds, depthNote: `Each kind pages through its first ${depth} matches; narrow the query to reach the rest.` } : {}),
        replyCapReached: results.length === limit,
      },
      nextRecommendedTool: "family_history_get_contexts",
    };
  },
});

// A transcript extracted from an uploaded file inherits the file's review gate.
async function mayReadSourceContent(
  ctx: QueryCtx, owner: string, row: Doc<"sourceContents">, grant?: Doc<"mcpGrants"> | null,
) {
  if (row.vaultOwnerId !== owner) return false;
  if (!row.importKey?.startsWith("media-text:")) return true;
  if (!row.fromMediaId || !grant || !effectiveScopes(grant).includes("family_history:evidence:read")) return false;
  const media = await ctx.db.get(row.fromMediaId);
  if (!media || media.vaultOwnerId !== owner || media.archivedAt !== undefined ||
      media.reviewStatus !== "reviewed" || media.aiUseAllowed !== true || media.rightsStatus === "restricted") return false;
  if (!media.personIds.every(id => personWithinGrantBoundary(grant.boundary, String(id)))) return false;
  const people = await Promise.all(media.personIds.map(id => ctx.db.get(id)));
  return people.length > 0 && people.every(person => isKnownDeceased(person, owner));
}

export const getRecordContext = internalQuery({
  args: { principal: principalValidator, grantId: v.optional(v.string()), kind: v.string(), id: v.string() },
  handler: async (ctx, args) => {
    const owner = ownerFromPrincipal(args.principal);
    const max = FAMILY_HISTORY_MCP_LIMITS.contextRows;
    const contextGrant = args.grantId !== undefined || args.kind === "story"
      ? await assertGrantPermits(ctx, {
        owner,
        grantId: args.grantId,
        principal: args.principal,
        toolName: "family_history_get_context",
        input: { kind: args.kind, id: args.id },
      })
      : null;
    if (args.kind === "person") {
      const person = await owned(ctx, "persons", args.id, owner, "Person");
      if (contextGrant?.boundary.kind === "selected_people") {
        assertPersonWithinBoundary(contextGrant.boundary, String(person._id));
      }
      const allowedPeople = contextGrant?.boundary.kind === "selected_people"
        ? new Set(contextGrant.boundary.personIds ?? [])
        : null;
      const [asPerson1, asPerson2, personEventLinks, stories, tasks, findings] = await Promise.all([
        ctx.db.query("relationships").withIndex("by_person1", (q) => q.eq("person1", person._id)).take(max + 1),
        ctx.db.query("relationships").withIndex("by_person2", (q) => q.eq("person2", person._id)).take(max + 1),
        ctx.db.query("personEvents").withIndex("by_person", (q) => q.eq("personId", person._id)).take(max + 1),
        ctx.db.query("stories").withIndex("by_person", (q) => q.eq("personId", person._id)).order("desc").take(max + 1),
        ctx.db.query("researchTasks").withIndex("by_person", (q) => q.eq("personId", person._id)).order("desc").take(max + 1),
        ctx.db.query("researchLog").withIndex("by_entity", (q) => q.eq("entityType", "person").eq("entityId", String(person._id))).order("desc").take(max + 1),
      ]);
      const relationships = [...asPerson1, ...asPerson2]
        .filter((row) =>
          matchesVaultOwner(row.vaultOwnerId, owner) &&
          (!allowedPeople || (allowedPeople.has(String(row.person1)) && allowedPeople.has(String(row.person2)))),
        )
        .slice(0, max);
      const allowedRelIds = new Set(relationships.map(r => String(r._id)));
      const roles = personEventLinks.filter((row) => matchesVaultOwner(row.vaultOwnerId, owner)).slice(0, max);
      const events = (await Promise.all(roles.map((role) => ctx.db.get(role.eventId))))
        .filter((row): row is Doc<"events"> => Boolean(row && matchesVaultOwner(row.vaultOwnerId, owner)));
      const citationLinks = (await ctx.db
        .query("citationLinks")
        .withIndex("by_target", (q) => q.eq("targetType", "person").eq("targetId", String(person._id)))
        .take(max + 1))
        .filter((row) => matchesVaultOwner(row.vaultOwnerId, owner));
      const citations = (await Promise.all(citationLinks.slice(0, max).map((link) => ctx.db.get(link.citationId))))
        .filter((row): row is Doc<"citations"> => Boolean(row && matchesVaultOwner(row.vaultOwnerId, owner)));
      const sources = (await Promise.all(citations.map((citation) => ctx.db.get(citation.sourceId))))
        .filter((row): row is Doc<"sources"> => Boolean(row && matchesVaultOwner(row.vaultOwnerId, owner)));
      const livingOrUnknown = person.living !== false || person.livingStatusUnknown === true;
      const safePerson = livingOrUnknown
        ? { ...person, notes: undefined, deceasedEvidenceNote: undefined,
          duplicateCandidatePids: person.duplicateCandidatePids?.map(({ fsId }) => ({ fsId })),
          captureCoverage: redactCaptureCoverageNote(person.captureCoverage) }
        : person;
      return {
        kind: "person",
        person: safePerson,
        relationships,
        events,
        eventRoles: roles,
        evidence: { citations, links: citationLinks.slice(0, max), sources },
        stories: stories.filter((row) =>
          matchesVaultOwner(row.vaultOwnerId, owner) &&
          (!allowedPeople || !row.relationshipId || allowedRelIds.has(String(row.relationshipId))),
        ).slice(0, max),
        researchTasks: tasks.filter((row) => matchesVaultOwner(row.vaultOwnerId, owner)).slice(0, max),
        researchFindings: findings.filter((row) => matchesVaultOwner(row.vaultOwnerId, owner)).slice(0, max),
        truncated: [asPerson1, asPerson2, personEventLinks, stories, tasks, findings, citationLinks].some((rows) => rows.length > max),
      };
    }
    if (args.kind === "story") {
      const storyId = ctx.db.normalizeId("stories", args.id);
      const story = storyId ? await ctx.db.get(storyId) : null;
      if (!story || story.archivedAt !== undefined || !matchesVaultOwner(story.vaultOwnerId, owner)) return null;
      const [person, relationship] = await Promise.all([
        story.personId ? ctx.db.get(story.personId) : null,
        story.relationshipId ? ctx.db.get(story.relationshipId) : null,
      ]);
      const canReadSubject = (subject: Doc<"persons"> | null) => {
        return subject && subject.living === false && subject.archivedAt === undefined &&
          matchesVaultOwner(subject.vaultOwnerId, owner);
      };
      if (story.personId && !canReadSubject(person)) return null;
      if (story.relationshipId) {
        if (!relationship || !matchesVaultOwner(relationship.vaultOwnerId, owner)) return null;
        const subjects = await Promise.all([ctx.db.get(relationship.person1), ctx.db.get(relationship.person2)]);
        if (!subjects.every(canReadSubject)) return null;
      }
      const snapshot = await loadStoryScopedSnapshot(ctx, owner, story._id, "index");
      return snapshot ? buildAiStoryContext(snapshot, story, person) : null;
    }
    if (args.kind === "source") {
      const source = await owned(ctx, "sources", args.id, owner, "Source");
      const citations = (await ctx.db.query("citations").withIndex("by_source", (q) => q.eq("sourceId", source._id)).take(max + 1)).filter((row) => matchesVaultOwner(row.vaultOwnerId, owner));
      const links = (await Promise.all(citations.slice(0, max).map((citation) => ctx.db.query("citationLinks").withIndex("by_citation", (q) => q.eq("citationId", citation._id)).take(max)))).flat().filter((row) => matchesVaultOwner(row.vaultOwnerId, owner)).slice(0, max);
      const [contents, personas, facts, related] = await Promise.all([
        ctx.db.query("sourceContents").withIndex("by_source", (q) => q.eq("sourceId", source._id)).take(max + 1),
        ctx.db.query("recordPersonas").withIndex("by_source", (q) => q.eq("sourceId", source._id)).take(max + 1),
        ctx.db.query("sourceFacts").withIndex("by_source", (q) => q.eq("sourceId", source._id)).take(max + 1),
        connectionsFor(ctx, owner, "source", String(source._id), max),
      ]);
      const grant = contents.some(row => row.importKey?.startsWith("media-text:")) ? await assertGrantPermits(ctx, {
        owner, grantId: args.grantId, principal: args.principal, toolName: "family_history_get_context", input: args,
      }) : undefined;
      const ownedContents = (await Promise.all(contents.map(async row =>
        await mayReadSourceContent(ctx, owner, row, grant) ? row : null,
      ))).filter(row => row !== null).slice(0, max);
      return {
        kind: "source",
        source,
        // Original content first and verbatim. Long texts are cut here; read one
        // in full with kind "source_content".
        contents: ownedContents.map((row) => contentForRead(row, FAMILY_HISTORY_MCP_LIMITS.contentPreviewChars)),
        personas: personas.filter((row) => row.vaultOwnerId === owner).slice(0, max),
        claims: facts.filter((row) => matchesVaultOwner(row.vaultOwnerId, owner)).slice(0, max),
        citations: citations.slice(0, max),
        links,
        connections: related.connections,
        truncated: citations.length > max || links.length === max || contents.length > max || personas.length > max || facts.length > max || related.truncated,
      };
    }
    if (args.kind === "source_content") {
      const content = await owned(ctx, "sourceContents", args.id, owner, "Source content");
      if (content.importKey?.startsWith("media-text:")) {
        const grant = await assertGrantPermits(ctx, {
          owner, grantId: args.grantId, principal: args.principal, toolName: "family_history_get_context", input: args,
        });
        if (!await mayReadSourceContent(ctx, owner, content, grant)) return null;
      }
      return { kind: "source_content", content: contentForRead(content, FAMILY_HISTORY_MCP_LIMITS.sourceContentText) };
    }
    if (args.kind === "place") {
      const place = await owned(ctx, "places", args.id, owner, "Place");
      const [parent, children, events, related] = await Promise.all([
        place.parentId ? ctx.db.get(place.parentId) : null,
        ctx.db.query("places").withIndex("by_parent", (q) => q.eq("parentId", place._id)).take(max + 1),
        ctx.db.query("events").withIndex("by_place", (q) => q.eq("place.placeId", place._id)).take(max + 1),
        connectionsFor(ctx, owner, "place", String(place._id), max),
      ]);
      return {
        kind: "place",
        place,
        parent: parent && matchesVaultOwner(parent.vaultOwnerId, owner) ? { id: parent._id, name: parent.name, fullName: parent.fullName, type: parent.type } : null,
        children: children.filter((row) => matchesVaultOwner(row.vaultOwnerId, owner)).slice(0, max).map((row) => ({ id: row._id, name: row.name, type: row.type })),
        events: events.filter((row) => matchesVaultOwner(row.vaultOwnerId, owner)).slice(0, max).map((row) => ({ id: row._id, type: row.type, customType: row.customType, date: row.date, description: row.description })),
        connections: related.connections,
        truncated: children.length > max || events.length > max || related.truncated,
      };
    }
    if (args.kind === "topic") {
      const topic = await owned(ctx, "topics", args.id, owner, "Topic");
      const related = await connectionsFor(ctx, owner, "topic", String(topic._id), max);
      return {
        kind: "topic",
        label: "Historical context. Not evidence about any particular person.",
        topic,
        connections: related.connections,
        truncated: related.truncated,
      };
    }
    if (args.kind === "event") {
      const event = await owned(ctx, "events", args.id, owner, "Event");
      const roles = (await ctx.db.query("personEvents").withIndex("by_event", (q) => q.eq("eventId", event._id)).take(max + 1)).filter((row) => matchesVaultOwner(row.vaultOwnerId, owner));
      const people = await Promise.all(roles.slice(0, max).map((role) => ctx.db.get(role.personId)));
      return { kind: "event", event, roles: roles.slice(0, max), people: people.filter(Boolean).map((person: any) => ({ id: person._id, name: `${person.name.given} ${person.name.surname}`.trim(), living: person.living })), truncated: roles.length > max };
    }
    if (args.kind === "relationship") {
      const relationship = await owned(ctx, "relationships", args.id, owner, "Relationship");
      const [person1, person2] = await Promise.all([ctx.db.get(relationship.person1), ctx.db.get(relationship.person2)]);
      return { kind: "relationship", relationship, people: [person1, person2].filter(Boolean).map((person: any) => ({ id: person._id, name: `${person.name.given} ${person.name.surname}`.trim(), living: person.living })) };
    }
    if (args.kind === "research_task") return { kind: args.kind, task: await owned(ctx, "researchTasks", args.id, owner, "Research task") };
    if (args.kind === "research_finding") return { kind: args.kind, finding: await owned(ctx, "researchLog", args.id, owner, "Research finding") };
    machineError("VALIDATION_ERROR", "Unsupported context kind.", "Use person, story, source, source_content, place, topic, event, relationship, research_task, or research_finding.");
  },
});

export const savePerson = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "save_person" }, async (owner, provenance, grantId) => ({ result: { person: await savePersonRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, new Map(), args.input), provenance, grantId) }, detail: "Saved a person record through MCP." })),
});

export const saveRelationship = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "save_relationship" }, async (owner, provenance, _personGrantId, grant) => ({ result: { relationship: await saveRelationshipRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, new Map(), args.input), provenance, grant?.boundary) }, detail: "Saved a relationship record through MCP." })),
});

export const saveEvent = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "save_event" }, async (owner, _provenance, _personGrantId, grant) => ({ result: { event: await saveEventRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, new Map(), args.input), grant?.boundary) }, detail: "Saved an event and additive person roles through MCP." })),
});

export const saveSourceEvidence = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "save_source_evidence" }, async (owner, provenance, _personGrantId, grant) => ({ result: { evidence: await saveSourceEvidenceRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, new Map(), args.input), provenance, grant?.boundary) }, detail: "Saved source, citation, evidence links, and source facts through MCP." })),
});

export const saveResearchWork = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "save_research_work" }, async (owner, provenance, _personGrantId, grant) => ({ result: { research: await saveResearchRecord(ctx, owner, args.input, provenance, grant?.boundary) }, detail: "Saved research task or finding through MCP." })),
});

export const saveStoryWork = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "save_story_work" }, async (owner, provenance, _personGrantId, grant) => ({ result: { story: await saveStoryRecord(ctx, owner, args.input, provenance, grant?.boundary) }, detail: "Saved story work and publication choices through MCP." })),
});

/** Fixed-shape reduction of exposure. Grant activity, record boundary, and ownership are checked
 * in this same mutation; no caller-supplied content or target status is accepted. */
export const unpublishStory = internalMutation({
  args: { ...operationArgs, input: v.object({ storyId: v.id("stories"), expectedUpdatedAt: v.number() }) },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "family_history_unpublish_story" }, async (owner, _provenance, _personGrantId, grant) => {
    const row = await owned(ctx, "stories", args.input.storyId, owner, "Story");
    if (grant && grant.boundary.kind !== "whole_workspace") {
      await assertExistingRecordInBoundary(ctx, owner, grant.boundary, "story", String(row._id));
    }
    assertFresh(row, args.input.expectedUpdatedAt, "Story");
    if (row.status !== "published") return { result: { unchanged: true }, detail: "Story is not published; no state changed." };
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "draft", updatedAt: now });
    await ctx.db.insert("storyReviewEvents", { vaultOwnerId: owner, storyId: row._id, personId: row.personId,
      eventType: "status_change", fromStatus: row.status, toStatus: "draft", actorRole: "story_writer",
      actorName: `Your AI via MCP (${args.principal.clientId})`, createdAt: now, updatedAt: now });
    return { result: { story: { id: row._id, status: "draft", updatedAt: now } }, detail: "Unpublished story through MCP." };
  }),
});

export const saveCompleteResult = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "save_complete_result" }, async (owner, provenance, grantId, grant) => {
    const cap = FAMILY_HISTORY_MCP_LIMITS.completeResultRowsPerKind;
    for (const [kind, rows] of Object.entries({ events: args.input.events ?? [], relationships: args.input.relationships ?? [], evidence: args.input.evidence ?? [], stories: args.input.stories ?? [] })) {
      if (!Array.isArray(rows) || rows.length > cap) machineError("VALIDATION_ERROR", `Complete result ${kind} exceed the safe batch limit.`, `Use at most ${cap} ${kind} per complete result or split the work.`);
    }
    if (args.input.personId) {
      assertPersonWithinBoundary(grant?.boundary, args.input.personId);
      await owned(ctx, "persons", args.input.personId, owner, "Complete-result person");
    }
    // Any placeCreateKey here must name a place saved by an earlier call.
    args = { ...args, input: await resolvePlaceKeys(ctx, owner, new Map(), args.input) };
    const results: Record<string, unknown> = {};
    if (args.input.person) results.person = await savePersonRecord(ctx, owner, args.input.person, provenance, grantId);
    const relationships = [];
    for (const item of args.input.relationships ?? []) relationships.push(await saveRelationshipRecord(ctx, owner, item, provenance, grant?.boundary));
    results.relationships = relationships;
    const events = [];
    for (const item of args.input.events ?? []) events.push(await saveEventRecord(ctx, owner, item, grant?.boundary));
    results.events = events;
    const evidence = [];
    for (const item of args.input.evidence ?? []) evidence.push(await saveSourceEvidenceRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, new Map(), item), provenance, grant?.boundary));
    results.evidence = evidence;
    if (args.input.research) results.research = await saveResearchRecord(ctx, owner, args.input.research, provenance, grant?.boundary);
    const stories = [];
    for (const item of args.input.stories ?? []) stories.push(await saveStoryRecord(ctx, owner, item, provenance, grant?.boundary));
    results.stories = stories;
    return { result: { saved: results, summary: cleanText(args.input.summary, "complete result summary", 1_000, true) }, detail: "Saved one complete Family History result atomically through MCP." };
  }),
});

/* ------------------------------------------------------------------- batch */

/**
 * Resolve a person reference that may name a person created in THIS call.
 *
 * A census page is the real case: an AI extracts a household, creates a dozen
 * people, and immediately needs to relate them. Making it round-trip for ids
 * would mean a dozen approvals and a dozen chances to drift. So relationship,
 * event, evidence, and story items may name a person by the `createKey` used
 * earlier in the same call — an index into the caller's own arrays, never a
 * guessed id.
 */
async function resolveBatchPerson(
  ctx: MutationCtx,
  owner: string,
  batch: Map<string, string>,
  ref: { id?: unknown; createKey?: unknown },
  label: string,
  boundary?: Doc<"mcpGrants">["boundary"],
): Promise<string> {
  if (typeof ref.id === "string" && ref.id.trim()) {
    const id = ref.id.trim();
    assertPersonWithinBoundary(boundary, id);
    return id;
  }
  if (typeof ref.createKey === "string" && ref.createKey.trim()) {
    const key = ref.createKey.trim();
    const inBatch = batch.get(key);
    if (inBatch) {
      assertPersonWithinBoundary(boundary, inBatch);
      return inBatch;
    }
    const mapping = await mappedRecord(ctx, owner, "person", key);
    if (mapping) {
      assertPersonWithinBoundary(boundary, mapping.recordId);
      return mapping.recordId;
    }
    if (boundary && boundary.kind !== "whole_workspace") {
      throwOutsideGrantBoundary();
    }
    machineError(
      "VALIDATION_ERROR",
      `${label} names a createKey that was not created in this call and does not already exist.`,
      "Put the person in the people array of this same call, or use an id returned by search or context.",
    );
  }
  machineError(
    "VALIDATION_ERROR",
    `${label} needs either a person id or the createKey of a person in this call.`,
    "Add personId, or add the person to the people array and reference its createKey.",
  );
}

type BatchItemResult = {
  index: number;
  createKey?: string;
  id?: string;
  sourceId?: string;
  citationId?: string;
  status: "created" | "updated" | "skipped" | "failed";
  sourceReused?: boolean;
  reason?: string;
  whatToDo?: string;
};

function failureOf(error: unknown, index: number, createKey?: string): BatchItemResult {
  const raw = error instanceof Error ? error.message : String(error);
  const marker = "MCP_FAMILY_HISTORY_ERROR:";
  const at = raw.indexOf(marker);
  if (at >= 0) {
    try {
      // An error that crossed a sub-transaction may carry a stack after the
      // one-line JSON payload.
      const payload = raw.slice(at + marker.length);
      const parsed = JSON.parse(payload.includes("\n") ? payload.slice(0, payload.indexOf("\n")) : payload) as {
        code?: string;
        message?: string;
        recovery?: string;
      };
      return {
        index,
        createKey,
        status: "failed",
        reason: `${parsed.code ?? "INTERNAL_ERROR"}: ${parsed.message ?? "This row could not be saved."}`,
        whatToDo: parsed.recovery ?? "Correct this row and send it again on its own.",
      };
    } catch {
      /* fall through to the stable shape below */
    }
  }
  return {
    index,
    createKey,
    status: "failed",
    reason: "INTERNAL_ERROR: this row could not be saved.",
    whatToDo: "Correct this row and send it again on its own. Nothing from this row was saved; the rows that succeeded are.",
  };
}

const BATCH_ITEM_ORDER = ["places", "topics", "people", "relationships", "events", "evidence", "stories", "connections"] as const;
type BatchItemKind = typeof BATCH_ITEM_ORDER[number];
type BatchKeyKind = "people" | "places" | "topics" | "events" | "sources" | "stories";
type BatchMaps = Record<BatchKeyKind, Map<string, string>>;
// Semantic keys are arbitrary strings, not Convex object field names.
// Entry arrays preserve Unicode and leading-$ keys across subtransactions.
type BatchKeys = Partial<Record<BatchKeyKind, Array<[string, string]>>>;

/** Which of the call's createKey maps each kind of row may read. */
const BATCH_KEYS_NEEDED: Record<BatchItemKind, BatchKeyKind[]> = {
  places: ["places"],
  topics: ["places", "topics"],
  people: ["places"],
  relationships: ["people", "places"],
  events: ["people", "places"],
  evidence: ["people", "places"],
  stories: ["people"],
  connections: ["people", "places", "topics", "events", "sources", "stories"],
};

type BatchItemOutcome = Pick<BatchItemResult, "sourceId" | "citationId" | "sourceReused"> & {
  id: string;
  status: "created" | "updated" | "skipped";
  reason?: string;
  whatToDo?: string;
  /** createKeys this row added, for the rows after it in the same call. */
  keys: BatchKeys;
};

function statusOf(created: boolean, item: any): "created" | "updated" | "skipped" {
  return created ? "created" : item?.mode === "create" ? "skipped" : "updated";
}

async function saveOneBatchItem(
  ctx: MutationCtx,
  owner: string,
  provenance: McpProvenance,
  kind: BatchItemKind,
  item: any,
  maps: BatchMaps,
  grantId?: Id<"mcpGrants">,
): Promise<Omit<BatchItemOutcome, "keys">> {
  const createKey = typeof item?.createKey === "string" ? item.createKey : undefined;
  const boundary = grantId ? (await ctx.db.get(grantId))?.boundary : undefined;
  switch (kind) {
    case "places": {
      if (boundary && boundary.kind !== "whole_workspace") throwOutsideGrantBoundary();
      const saved = await savePlaceRecord(ctx, owner, item, provenance, maps.places);
      return { id: String(saved.id), status: statusOf(saved.created, item) };
    }
    case "topics": {
      if (boundary && boundary.kind !== "whole_workspace") throwOutsideGrantBoundary();
      const saved = await saveTopicRecord(ctx, owner, item, provenance, maps.places, maps.topics);
      return { id: String(saved.id), status: statusOf(saved.created, item) };
    }
    case "people": {
      const saved = await savePersonRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, maps.places, item), provenance, grantId);
      if (createKey) maps.people.set(createKey, String(saved.id));
      return {
        id: String(saved.id),
        status: saved.reviewRequired ? "skipped" : statusOf(saved.created, item),
        ...(saved.reviewRequired ? { reason: "Living-person details need human review.", whatToDo: "Review the proposed change in the private Queue." } : {}),
        ...(saved.created || item?.mode !== "create"
          ? {}
          : { reason: "Already saved under this createKey.", whatToDo: "Nothing to do; the earlier record was reused." }),
      };
    }
    case "relationships": {
      const resolved = { ...item };
      if (item?.mode === "create") {
        resolved.person1 = await resolveBatchPerson(ctx, owner, maps.people, { id: item.person1, createKey: item.person1CreateKey }, "person1", boundary);
        resolved.person2 = await resolveBatchPerson(ctx, owner, maps.people, { id: item.person2, createKey: item.person2CreateKey }, "person2", boundary);
      }
      delete resolved.person1CreateKey;
      delete resolved.person2CreateKey;
      const saved = await saveRelationshipRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, maps.places, resolved), provenance, boundary);
      return { id: String(saved.id), status: statusOf(saved.created, item) };
    }
    case "events": {
      const resolved = { ...item };
      if (Array.isArray(item?.personRoles)) {
        resolved.personRoles = [];
        for (const role of item.personRoles) {
          resolved.personRoles.push({
            role: role.role,
            personId: await resolveBatchPerson(ctx, owner, maps.people, { id: role.personId, createKey: role.personCreateKey }, "personRoles.personId", boundary),
          });
        }
      }
      const saved = await saveEventRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, maps.places, resolved), boundary);
      if (createKey) maps.events.set(createKey, String(saved.id));
      return { id: String(saved.id), status: statusOf(saved.created, item) };
    }
    case "evidence": {
      const resolved = { ...item };
      if (Array.isArray(item?.links)) {
        resolved.links = [];
        for (const link of item.links) {
          const copy = { ...link };
          if (link.targetType === "person") {
            copy.targetId = await resolveBatchPerson(ctx, owner, maps.people, { id: link.targetId, createKey: link.targetCreateKey }, "links.targetId", boundary);
          }
          delete copy.targetCreateKey;
          resolved.links.push(copy);
        }
      }
      if (Array.isArray(item?.facts)) {
        resolved.facts = [];
        for (const fact of item.facts) {
          const copy = { ...fact };
          copy.personId = await resolveBatchPerson(ctx, owner, maps.people, { id: fact.personId, createKey: fact.personCreateKey }, "facts.personId", boundary);
          delete copy.personCreateKey;
          resolved.facts.push(copy);
        }
      }
      if (Array.isArray(item?.personas)) {
        resolved.personas = [];
        for (const persona of item.personas) {
          const copy = { ...persona };
          if (persona.personId || persona.personCreateKey) {
            copy.personId = await resolveBatchPerson(ctx, owner, maps.people, { id: persona.personId, createKey: persona.personCreateKey }, "personas.personId", boundary);
          }
          delete copy.personCreateKey;
          resolved.personas.push(copy);
        }
      }
      const saved = await saveSourceEvidenceRecord(ctx, owner, await resolvePlaceKeys(ctx, owner, maps.places, resolved), provenance, boundary);
      const sourceKey = typeof item?.source?.createKey === "string" ? item.source.createKey : undefined;
      if (sourceKey) maps.sources.set(sourceKey, String(saved.sourceId));
      return {
        id: saved.citationId, sourceId: saved.sourceId, citationId: saved.citationId, sourceReused: saved.sourceReused,
        status: saved.sourceCreated || saved.citationCreated ? "created" : "updated",
      };
    }
    case "stories": {
      const resolved = { ...item };
      if (item?.personCreateKey || item?.personId) {
        resolved.personId = await resolveBatchPerson(ctx, owner, maps.people, { id: item.personId, createKey: item.personCreateKey }, "story.personId", boundary);
      }
      delete resolved.personCreateKey;
      const saved = await saveStoryRecord(ctx, owner, resolved, provenance, boundary);
      if (createKey) maps.stories.set(createKey, String(saved.id));
      return { id: String(saved.id), status: statusOf(saved.created, item) };
    }
    case "connections": {
      if (boundary && boundary.kind !== "whole_workspace") throwOutsideGrantBoundary();
      const connectionKeys = new Map<string, Map<string, string>>([
        ["person", maps.people], ["place", maps.places], ["topic", maps.topics],
        ["event", maps.events], ["source", maps.sources], ["story", maps.stories],
      ]);
      const saved = await saveConnectionRecord(ctx, owner, item, provenance, connectionKeys);
      return { id: String(saved.id), status: saved.created ? "created" : "skipped" };
    }
  }
}

/**
 * One row of a save_records call, as its own sub-transaction. Called only by
 * `saveRecords` (after it has checked the grant and the operation receipt);
 * if anything in the row throws, every write the row made is rolled back.
 */
export const saveBatchItem = internalMutation({
  args: { owner: v.string(), provenance: v.any(), kind: v.string(), item: v.any(), keys: v.any(), personSaveGrantId: v.optional(v.id("mcpGrants")) },
  handler: async (ctx, args): Promise<BatchItemOutcome> => {
    const kind = args.kind as BatchItemKind;
    if (!BATCH_ITEM_ORDER.includes(kind)) machineError("VALIDATION_ERROR", "Unknown batch row kind.", "Send rows only in the documented arrays.");
    const given = (args.keys ?? {}) as BatchKeys;
    const maps = Object.fromEntries(
      (["people", "places", "topics", "events", "sources", "stories"] as const).map((name) => [name, new Map(given[name] ?? [])]),
    ) as BatchMaps;
    const saved = await saveOneBatchItem(ctx, args.owner, args.provenance as McpProvenance, kind, args.item, maps, args.personSaveGrantId);
    const keys: BatchKeys = {};
    for (const [name, map] of Object.entries(maps) as Array<[BatchKeyKind, Map<string, string>]>) {
      const previous = new Map(given[name] ?? []);
      const added = [...map].filter(([key, value]) => previous.get(key) !== value);
      if (added.length > 0) keys[name] = added;
    }
    return { ...saved, keys };
  },
});

/**
 * One call, one approval, one transaction, per-item results.
 *
 * Failures are caught INSIDE the mutation on purpose: one bad row must not
 * discard a good pass. A partial answer with its gaps named beats a refusal.
 * Each row runs in its own sub-transaction (`saveBatchItem`), so a row that
 * fails part-way is rolled back whole rather than half-saved.
 * Use save_complete_result when the caller genuinely wants all-or-nothing.
 */
export const saveRecords = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "family_history_save_records" }, async (owner, provenance, personSaveGrantId) => {
    const input = args.input ?? {};
    const caps: Array<[string, number]> = [
      ["people", FAMILY_HISTORY_MCP_LIMITS.batchPeople],
      ["relationships", FAMILY_HISTORY_MCP_LIMITS.batchRelationships],
      ["events", FAMILY_HISTORY_MCP_LIMITS.batchEvents],
      ["evidence", FAMILY_HISTORY_MCP_LIMITS.batchEvidence],
      ["stories", FAMILY_HISTORY_MCP_LIMITS.batchStories],
      ["places", FAMILY_HISTORY_MCP_LIMITS.batchPlaces],
      ["topics", FAMILY_HISTORY_MCP_LIMITS.batchTopics],
      ["connections", FAMILY_HISTORY_MCP_LIMITS.batchConnections],
    ];
    for (const [key, cap] of caps) {
      const rows = input[key] ?? [];
      if (!Array.isArray(rows)) {
        machineError("VALIDATION_ERROR", `${key} must be a list.`, `Send ${key} as an array or omit it.`);
      }
      if (rows.length > cap) {
        machineError(
          "VALIDATION_ERROR",
          `This batch has more ${key} than one call may carry.`,
          `Send at most ${cap} ${key} per call and continue in a second call with a new operationId.`,
        );
      }
    }

    const keys: BatchMaps = {
      people: new Map(), places: new Map(), topics: new Map(), events: new Map(), sources: new Map(), stories: new Map(),
    };
    const results: Record<string, BatchItemResult[]> = {
      places: [], topics: [], people: [], relationships: [], events: [], evidence: [], stories: [], connections: [],
    };
    const counts = { created: 0, updated: 0, skipped: 0, failed: 0 };
    const record = (kind: string, item: BatchItemResult) => {
      results[kind].push(item);
      counts[item.status] += 1;
    };

    // atomic: true is the single-transaction fast path. Every row runs inline
    // in this mutation (no per-row sub-transaction), and the first row that
    // fails throws, which rolls back the whole call, receipt included, so the
    // same operationId can be retried after the fix.
    if (input.atomic === true) {
      for (const kind of BATCH_ITEM_ORDER) {
        for (const [index, item] of (input[kind] ?? []).entries()) {
          const createKey = kind === "evidence"
            ? (typeof item?.source?.createKey === "string" ? item.source.createKey : undefined)
            : (typeof item?.createKey === "string" ? item.createKey : undefined);
          let saved: Omit<BatchItemOutcome, "keys">;
          try {
            saved = await saveOneBatchItem(ctx, owner, provenance, kind, item, keys, personSaveGrantId);
          } catch (error) {
            const failed = failureOf(error, index, createKey);
            const [code] = (failed.reason ?? "").split(":");
            machineError(/^[A-Z_]+$/.test(code) ? code : "VALIDATION_ERROR",
              `Atomic batch stopped at ${kind}[${index}]${createKey ? ` (${createKey})` : ""}: ${failed.reason}`,
              `Nothing in this call was saved. ${failed.whatToDo} Then resend the whole batch, or omit atomic to keep the rows that succeed.`);
          }
          record(kind, { index, createKey, ...saved });
        }
      }
    }

    // Each row is its own sub-transaction: a row that fails part-way leaves
    // nothing behind, while the rows around it still save. Order matters:
    // places first (a source, event or birth may name one by createKey), then
    // topics, people, relationships, events, evidence, stories, and
    // connections last so either end may be anything saved above.
    for (const kind of input.atomic === true ? [] : BATCH_ITEM_ORDER) {
      for (const [index, item] of (input[kind] ?? []).entries()) {
        const createKey = kind === "evidence"
          ? (typeof item?.source?.createKey === "string" ? item.source.createKey : undefined)
          : (typeof item?.createKey === "string" ? item.createKey : undefined);
        try {
          const outcome: BatchItemOutcome = await ctx.runMutation(anyApi.mcpFamilyHistory.saveBatchItem, {
            owner,
            provenance,
            personSaveGrantId,
            kind,
            item,
            keys: Object.fromEntries(BATCH_KEYS_NEEDED[kind].map((name) => [name, [...keys[name]]])),
          });
          for (const [name, added] of Object.entries(outcome.keys)) {
            for (const [key, value] of added ?? []) keys[name as BatchKeyKind].set(key, value);
          }
          const { keys: _keys, ...saved } = outcome;
          record(kind, { index, createKey, ...saved });
        } catch (error) {
          record(kind, failureOf(error, index, createKey));
        }
      }
    }

    const summary = cleanText(input.summary, "batch summary", 1_000, true)!;
    return {
      result: {
        summary,
        results,
        counts,
        provenance: {
          clientId: args.principal.clientId,
          grantId: args.grantId ?? null,
          at: Date.now(),
        },
        ...(input.atomic === true ? { atomic: true } : {}),
        note: counts.failed > 0
          ? "Some rows did not save. Everything else in this call did. Fix the failed rows and send only those again with a new operationId."
          : "Every row in this call was saved.",
      },
      detail: `Saved a batch through MCP: ${counts.created} created, ${counts.updated} updated, ${counts.skipped} already present, ${counts.failed} failed.`,
    };
  }),
});

/* ------------------------------------------------- appended source content */

/**
 * Add a transcription, translation, extract, full text or AI reading to a
 * source that already exists. Append-only: nothing here edits earlier content.
 */
export const addSourceContent = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: (ctx, args) => operation(ctx, { ...args, toolName: "family_history_add_source_content" }, async (owner, provenance) => {
    const source = await owned(ctx, "sources", args.input?.sourceId, owner, "Source");
    const contents = args.input?.contents;
    if (!Array.isArray(contents) || contents.length === 0 || contents.length > FAMILY_HISTORY_MCP_LIMITS.contentsPerCall) {
      machineError("VALIDATION_ERROR", "Send between one and the allowed number of contents.", `Send 1 to ${FAMILY_HISTORY_MCP_LIMITS.contentsPerCall} contents per call.`);
    }
    const contentIds = await appendSourceContents(ctx, owner, source._id, contents, provenance);
    await ctx.db.patch(source._id, { updatedAt: Date.now() });
    return { result: { sourceId: source._id, contentIds }, detail: `Added ${contentIds.length} original content item(s) to a source through MCP.` };
  }),
});

/** Section names a person context can return in full. */
export const PERSON_CONTEXT_SECTIONS = [
  "person", "relationships", "events", "sources", "citations", "sourceFacts", "researchTasks", "researchLog",
  "stories", "contextItems", "media", "places", "researchChecks", "operations", "stats",
  "recordPersonas", "connections",
] as const;

function relativeRole(relationship: Doc<"relationships">, personId: Id<"persons">) {
  if (relationship.type === "ParentChild") return relationship.person1 === personId ? "child" : "parent";
  if (relationship.type === "Couple") return "spouse";
  return relationship.type.toLowerCase();
}

/**
 * The default person context: one query, a compact card. The record's core
 * fields (never notes; a living person's dates, places and tags only in view
 * "full"), its closest relatives by name with their review state, and bounded
 * counts for every section, so the AI asks for exactly the sections it needs.
 * A selected-people grant filters relatives before any cap is applied.
 * Counts are bounded at contextRows + 1; `countsCapped` names any that hit it.
 */
const RELATIONSHIP_SCAN = 500;

/**
 * A person's relationship rows, read only through bounded index ranges so the
 * transaction's work never depends on rows it is about to drop.
 *
 * Every read splits on review state inside the index, so rejected links never
 * share a window with ones that can be relatives. A selected pair reads every
 * non-rejected state in one small range ("rejected" sorts above the rest); a
 * whole workspace reads accepted, unreviewed and proposed rows each on its own.
 *
 * A selected-people grant reads each approved pair directly (by_pair_review,
 * both directions), so hidden links are never read at all. `capped` says a
 * relative range filled, so more rows may exist past it.
 */
async function relationshipRows(ctx: QueryCtx, personId: Id<"persons">, personIds?: string[], cap = RELATIONSHIP_SCAN, includeRejected = true) {
  const read = async (ranges: Promise<Doc<"relationships">[]>[], take: number) => {
    const rows = await Promise.all(ranges);
    return { rows: rows.flat(), full: rows.some(range => range.length >= take) };
  };
  if (personIds) {
    const allowed = [...new Set(personIds)].filter(id => id !== String(personId)).sort();
    const others = allowed.slice(0, SELECTED_PEOPLE_SCAN).flatMap(id => {
      const other = ctx.db.normalizeId("persons", id);
      return other ? [other] : [];
    });
    const pair = (p1: Id<"persons">, p2: Id<"persons">, rejected: boolean) => ctx.db.query("relationships")
      .withIndex("by_pair_review", (q) => rejected
        ? q.eq("person1", p1).eq("person2", p2).eq("reviewStatus", "rejected")
        : q.eq("person1", p1).eq("person2", p2).lt("reviewStatus", "rejected"))
      .take(PAIR_SCAN);
    const bucket = (rejected: boolean) => read(others.flatMap(other => [pair(personId, other, rejected), pair(other, personId, rejected)]), PAIR_SCAN);
    const [active, rejected] = await Promise.all([bucket(false), includeRejected ? bucket(true) : { rows: [], full: false }]);
    return { active: active.rows, rejected: rejected.rows, capped: allowed.length > SELECTED_PEOPLE_SCAN || active.full, rejectedCapped: rejected.full };
  }
  // A whole workspace reads every review state on its own range, so a crowd of
  // legacy unreviewed links can never push an accepted relative out of view.
  type Status = Doc<"relationships">["reviewStatus"];
  const end = (side: "person1" | "person2", status: Status) => (side === "person1"
    ? ctx.db.query("relationships").withIndex("by_person1_review", (q) => q.eq("person1", personId).eq("reviewStatus", status))
    : ctx.db.query("relationships").withIndex("by_person2_review", (q) => q.eq("person2", personId).eq("reviewStatus", status))
  ).take(cap);
  const bucket = (statuses: Status[]) => read(statuses.flatMap(status => [end("person1", status), end("person2", status)]), cap);
  const [active, rejected] = await Promise.all([bucket(["accepted", "ai_accepted", undefined, "proposed"]), includeRejected ? bucket(["rejected"]) : { rows: [], full: false }]);
  return { active: active.rows, rejected: rejected.rows, capped: active.full, rejectedCapped: rejected.full };
}

export const getPersonSummary = internalQuery({
  args: {
    principal: principalValidator, grantId: v.optional(v.string()), personIdentifier: v.string(), personIds: v.optional(v.array(v.string())),
    // A batch asks for fewer relatives and lists the section names once itself.
    relativeLimit: v.optional(v.number()), compact: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const owner = ownerFromPrincipal(args.principal);
    const grant = args.grantId !== undefined
      ? await assertGrantPermits(ctx, {
        owner,
        principal: args.principal,
        grantId: args.grantId,
        toolName: "family_history_get_context",
        input: { kind: "person", id: args.personIdentifier },
      })
      : null;
    if (grant?.boundary.kind === "queue_only") return null;
    const allowedPersonIds = grant?.boundary.kind === "selected_people"
      ? (grant.boundary.personIds ?? [])
      : args.personIds;
    const max = FAMILY_HISTORY_MCP_LIMITS.contextRows;
    const relativeLimit = Math.max(0, Math.min(Math.floor(args.relativeLimit ?? 20), 20));
    const person = await findPersonByIdentifier(ctx, owner, args.personIdentifier);
    if (!person) return null;
    if (allowedPersonIds !== undefined && !allowedPersonIds.includes(String(person._id))) return null;
    const living = person.living !== false || person.livingStatusUnknown === true;
    const live = <T extends { vaultOwnerId?: string; archivedAt?: number }>(rows: T[]) =>
      rows.filter(row => matchesVaultOwner(row.vaultOwnerId ?? "", owner) && row.archivedAt === undefined);
    const [scan, eventLinks, citationLinks, stories, tasks, findings, personas, related] = await Promise.all([
      relationshipRows(ctx, person._id, allowedPersonIds),
      ctx.db.query("personEvents").withIndex("by_person", (q) => q.eq("personId", person._id)).take(max + 1),
      ctx.db.query("citationLinks").withIndex("by_target", (q) => q.eq("targetType", "person").eq("targetId", String(person._id))).take(max + 1),
      living ? [] : ctx.db.query("stories").withIndex("by_person", (q) => q.eq("personId", person._id)).take(max + 1),
      ctx.db.query("researchTasks").withIndex("by_person", (q) => q.eq("personId", person._id)).take(max + 1),
      ctx.db.query("researchLog").withIndex("by_entity", (q) => q.eq("entityType", "person").eq("entityId", String(person._id))).take(max + 1),
      ctx.db.query("recordPersonas").withIndex("by_person", (q) => q.eq("personId", person._id)).take(max + 1),
      connectionsFor(ctx, owner, "person", String(person._id), max, allowedPersonIds),
    ]);
    const otherId = (row: Doc<"relationships">) => row.person1 === person._id ? row.person2 : row.person1;
    // Hidden links are never read; rejected ones are counted apart and are never relatives.
    const relationships = live(scan.active);
    const rejected = live(scan.rejected);
    const review = {
      proposed: relationships.filter(row => row.reviewStatus === "proposed").length,
      rejected: rejected.length,
      ...(scan.rejectedCapped ? { rejectedCapped: true } : {}),
    };
    // Confirmed before proposed; then parents, spouses, children: a walk up a tree needs parents.
    const rank: Record<string, number> = { parent: 0, spouse: 1, child: 2 };
    const order = (row: Doc<"relationships">) => (row.reviewStatus === "proposed" ? 10 : 0) + (rank[relativeRole(row, person._id)] ?? 3);
    const closest = [...relationships].sort((a, b) => order(a) - order(b)).slice(0, relativeLimit);
    const others = await Promise.all(closest.map(row => ctx.db.get(otherId(row))));
    const relatives = closest.flatMap((row, index) => {
      const other = others[index];
      if (!other || other.archivedAt !== undefined || !matchesVaultOwner(other.vaultOwnerId, owner)) return [];
      return [{
        personId: other._id, role: relativeRole(row, person._id),
        ...(row.reviewStatus === "proposed" || row.reviewStatus === "ai_accepted" ? { reviewStatus: row.reviewStatus } : {}),
        ...confidenceDetails(row),
        name: [other.name.given, other.name.surname].filter(Boolean).join(" "), living: other.living,
      }];
    });
    const bounded = {
      relationships: relationships.length,
      events: eventLinks.filter(row => matchesVaultOwner(row.vaultOwnerId, owner)).length,
      citations: citationLinks.filter(row => matchesVaultOwner(row.vaultOwnerId, owner)).length,
      stories: live(stories as Doc<"stories">[]).length,
      researchTasks: live(tasks).length,
      researchLog: live(findings).length,
      recordPersonas: personas.filter(row => row.vaultOwnerId === owner && row.linkState !== "rejected").length,
      connections: related.connections.length,
    };
    const counts = Object.fromEntries(Object.entries(bounded).map(([key, n]) => [key, Math.min(n, max)]));
    // A full read range means more relationship rows may exist past it.
    const scanFull = scan.capped;
    const countsCapped = Object.entries(bounded).filter(([key, n]) => n > max || (key === "connections" && related.truncated) || (key === "relationships" && scanFull)).map(([key]) => key);
    return {
      kind: "person" as const,
      view: "summary" as const,
      // A living (or not-known-deceased) person's dates, places and tags stay
      // out of the default card; view "full" is the deliberate request for them.
      person: living ? {
        _id: person._id, fsId: person.fsId, name: person.name, sex: person.sex, living: person.living,
        ...(person.livingStatusUnknown ? { livingStatusUnknown: true } : {}),
        ...(redactCaptureCoverageNote(person.captureCoverage) ? { captureCoverage: redactCaptureCoverageNote(person.captureCoverage) } : {}),
        alternateNames: person.alternateNames,
        ...(person.duplicateCandidatePids ? { duplicateCandidatePids: person.duplicateCandidatePids.map(({ fsId }) => ({ fsId })) } : {}),
        researchStatus: person.researchStatus, researchPriority: person.researchPriority, updatedAt: person.updatedAt,
      } : {
        _id: person._id, fsId: person.fsId, name: person.name, sex: person.sex, living: person.living,
        alternateNames: person.alternateNames, duplicateCandidatePids: person.duplicateCandidatePids,
        deceasedEvidenceNote: person.deceasedEvidenceNote,
        ...(!person.death?.date?.original?.trim() && person.death?.date?.year == null ? {
          deathDateUnknown: true as const,
          lifespanLabel: deceasedDateUnknownLabel(person.birth?.date?.year ?? qualifiedYear(person.birth?.date?.original)),
        } : {}),
        birth: person.birth, death: person.death, researchStatus: person.researchStatus,
        researchPriority: person.researchPriority, tags: person.tags,
        ...(person.captureCoverage ? { captureCoverage: person.captureCoverage } : {}),
        updatedAt: person.updatedAt,
      },
      relatives,
      counts,
      ...(review.proposed || review.rejected ? { relationshipReview: review } : {}),
      ...(countsCapped.length ? { countsCapped } : {}),
      ...(args.compact ? {} : { sections: PERSON_CONTEXT_SECTIONS }),
      ...(living ? { privacyNote: "Living person: notes, dates, places and tags are withheld from this summary." }
        : args.compact ? {} : { privacyNote: "Private owner-scoped context." }),
    };
  },
});

/** The records-as-written and connections that sit beside a person's workspace. */
export const getPersonOriginals = internalQuery({
  args: { principal: principalValidator, grantId: v.optional(v.string()), personId: v.string(), personIds: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const owner = ownerFromPrincipal(args.principal);
    const grant = args.grantId !== undefined
      ? await assertGrantPermits(ctx, {
        owner,
        principal: args.principal,
        grantId: args.grantId,
        toolName: "family_history_get_context",
        input: { kind: "person", id: args.personId },
      })
      : null;
    if (grant?.boundary.kind === "queue_only") throwOutsideGrantBoundary();
    const allowedPersonIds = grant?.boundary.kind === "selected_people"
      ? (grant.boundary.personIds ?? [])
      : args.personIds;
    const max = FAMILY_HISTORY_MCP_LIMITS.contextRows;
    const person = await owned(ctx, "persons", args.personId, owner, "Person");
    if (allowedPersonIds !== undefined && !allowedPersonIds.includes(String(person._id))) {
      throwOutsideGrantBoundary();
    }
    const [personas, related] = await Promise.all([
      ctx.db.query("recordPersonas").withIndex("by_person", (q) => q.eq("personId", person._id)).take(max + 1),
      connectionsFor(ctx, owner, "person", String(person._id), max, allowedPersonIds),
    ]);
    return {
      recordPersonas: personas.filter((row) => row.vaultOwnerId === owner && row.linkState !== "rejected").slice(0, max),
      connections: related.connections,
      truncated: personas.length > max || related.truncated,
    };
  },
});


/** Reversible archive; records and their files are never deleted or purged. */
export const archiveRecord = internalMutation({
  args: { ...operationArgs, input: v.any() },
  handler: async (ctx, args) => operation(ctx, { ...args, toolName: "family_history_archive_record" }, async (owner, _provenance, _personGrantId, grant) => {
    const tables = { person: "persons", relationship: "relationships", event: "events", source: "sources", place: "places", topic: "topics", story: "stories", research_task: "researchTasks", research_finding: "researchLog" } as const;
    const table = tables[args.input.kind as keyof typeof tables];
    if (!table) throw new Error("Unsupported archive record kind");
    if (grant && grant.boundary.kind !== "whole_workspace") {
      if (grant.boundary.kind === "queue_only" || args.input.kind !== "person") throwOutsideGrantBoundary();
      assertPersonWithinBoundary(grant.boundary, args.input.id);
    }
    const row = await owned(ctx, table, args.input.id, owner, "Archive record");
    assertFresh(row, args.input.expectedUpdatedAt, "Archive record");

    if (!["archive", "restore"].includes(args.input.action)) throw new Error("Choose archive or restore");
    const now = Date.now();
    if (table === "stories" && args.input.action === "restore" && args.input.restoreAsPrivate === true) await ctx.db.patch(row._id, { status: "draft" });
    await ctx.db.patch(row._id, { archivedAt: args.input.action === "archive" ? now : undefined,
      archivedBy: args.input.action === "archive" ? args.principal.clientId : undefined, updatedAt: now });
    if (table === "stories" && (args.input.action === "archive" || args.input.restoreAsPrivate === true)) {
      await ctx.db.insert("storyReviewEvents", { vaultOwnerId: owner, storyId: row._id as Id<"stories">,
        eventType: "status_change", fromStatus: "status" in row ? row.status as Doc<"stories">["status"] : undefined,
        toStatus: args.input.action === "restore" && args.input.restoreAsPrivate ? "draft" : (row as Doc<"stories">).status, actorRole: "story_writer",
        actorName: `Your AI via MCP (${args.principal.clientId})`, readinessSnapshot: { action: args.input.action, private: args.input.restoreAsPrivate === true }, createdAt: now, updatedAt: now });
    }
    return { result: { id: row._id, kind: args.input.kind, archived: args.input.action === "archive", updatedAt: now }, detail: `AI ${args.input.action === "archive" ? "archived" : "restored"} a research record; no permanent deletion.` };
  }),
});

export const restoreArchivedRecord = mutation({
  args: { vaultOwnerId: v.string(), table: v.union(v.literal("persons"), v.literal("relationships"), v.literal("events"), v.literal("sources"), v.literal("places"), v.literal("topics"), v.literal("stories"), v.literal("researchTasks"), v.literal("researchLog")), id: v.string(), expectedUpdatedAt: v.number(), restoreAsPrivate: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const decision = await authorizeTenantMutation(ctx, "mcpFamilyHistory.restoreArchivedRecord", args.vaultOwnerId);
    if (!decision.allowed) throw new Error("Record not found");
    const beforeIds = await affectedStoryIds(ctx,decision.owner,"archive_record",{kind:args.table,id:args.id});
    const before = await publicExposures(ctx, decision.owner, beforeIds);
    const row = await owned(ctx, args.table, args.id, decision.owner, "Archived record");
    assertFresh(row, args.expectedUpdatedAt, "Archived record");
    if (args.table === "stories" && args.restoreAsPrivate) await ctx.db.patch(row._id, { status: "draft" });
    await ctx.db.patch(row._id, { archivedAt: undefined, archivedBy: undefined, updatedAt: Date.now() });
    const afterIds = await affectedStoryIds(ctx,decision.owner,"archive_record",{kind:args.table,id:args.id});
    const after = await publicExposures(ctx, decision.owner,new Set([...beforeIds,...afterIds]));
    const warnings: string[] = [];
    for (const entry of after.values()) {
      if (before.get(String(entry.row._id))?.signature === entry.signature) continue;
      if (args.restoreAsPrivate) await ctx.db.patch(entry.row._id, { status: "draft", updatedAt: Date.now() });
      else {
        await assertStoryPublicationReady(ctx, decision.owner, entry.row);
        try { assertSafePublication(entry.text); } catch (error) { warnings.push(error instanceof Error ? error.message : "Review private details before publishing."); }
      }
      await ctx.db.insert("storyReviewEvents", { vaultOwnerId: decision.owner, storyId: entry.row._id, personId: entry.row.personId,
        eventType: "status_change", toStatus: args.restoreAsPrivate ? "draft" : "published", actorRole: "first_party_owner", actorName: "You", createdAt: Date.now(), updatedAt: Date.now() });
    }
    return { restored: true, publicationWarnings: warnings };
  },
});

const RADAR_RECORD_SCAN = 24;
const RADAR_CANDIDATE_SCAN = 20;

async function personGapRadar(
  ctx: QueryCtx, owner: string, person: Doc<"persons">, limit: number, selected?: string[], overview = false,
) {
  const subject = { kind: "person" as const, id: String(person._id), living: person.living !== false || !!person.livingStatusUnknown };
  if (subject.living) {
    return {
      subject: { ...subject, redacted: true as const }, proofLevel: null, provenance: null,
      facets: unverifiedFacets(), gaps: [], awaitingReview: [], conflicts: [], spellingVariants: [], activeDeadEnds: [],
    };
  }

  const cap = overview ? 6 : RADAR_RECORD_SCAN;
  const [rels, eventLinks, claims, citations, findings] = await Promise.all([
    relationshipRows(ctx, person._id, selected?.slice(0, RADAR_CANDIDATE_SCAN + 1), cap, false),
    ctx.db.query("personEvents").withIndex("by_person", q => q.eq("personId", person._id))
      .filter(q => q.eq(q.field("vaultOwnerId"), owner)).take(cap + 1),
    ctx.db.query("sourceFacts").withIndex("by_owner_person", q => q.eq("vaultOwnerId", owner).eq("personId", person._id))
      .take(cap + 1),
    ctx.db.query("citationLinks").withIndex("by_owner_target", q => q.eq("vaultOwnerId", owner)
      .eq("targetType", "person").eq("targetId", String(person._id))).take(cap + 1),
    overview || selected ? [] : ctx.db.query("researchLog").withIndex("by_owner_negative_target",
      q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("entityType", "person").eq("entityId", person._id)
        .gt("negativeSearch.resultKind", undefined)).order("desc").take(cap + 1),
  ]);
  const ownActive = <T extends { vaultOwnerId?: string; archivedAt?: number }>(row: T | null): row is T =>
    row?.vaultOwnerId === owner && row.archivedAt === undefined;
  const related = rels.active.filter(row => ownActive(row) && (row.type === "Couple" || (row.type === "ParentChild" && row.person2 === person._id)));
  const relatedIds = [...new Set(related.map(row => row.person1 === person._id ? row.person2 : row.person1))].slice(0, cap);
  const [relatives, events, linkedCitations] = await Promise.all([
    Promise.all(relatedIds.map(id => ctx.db.get(id))),
    Promise.all([...new Set(eventLinks.slice(0, cap).map(row => row.eventId))].map(id => ctx.db.get(id))),
    Promise.all([...new Set([...citations.slice(0, cap), ...claims.slice(0, cap)].map(row => row.citationId))].map(id => ctx.db.get(id))),
  ]);
  const visibleRelatives = new Set(relatives.filter(row => ownActive(row) && row.living === false && !row.livingStatusUnknown).map(row => row!._id));
  const visibleRels = related.filter(row => visibleRelatives.has(row.person1 === person._id ? row.person2 : row.person1));
  const activeEvents = events.filter(ownActive);
  const ownedCitations = linkedCitations.filter(ownActive);
  const sourceIds = [...new Set(ownedCitations.map(row => row.sourceId))];
  const activeSourceDocs = (await Promise.all(sourceIds.map(id => ctx.db.get(id)))).filter(ownActive);
  const activeSources = new Set(activeSourceDocs.map(row => row._id));
  const evidenceIds = new Set(ownedCitations.filter(row => activeSources.has(row.sourceId)).map(row => row._id));
  const facts = claims.filter(row => evidenceIds.has(row.citationId) && activeSources.has(row.sourceId) && row.status !== "rejected");
  const activeCitationIds = new Set([
    ...citations.slice(0, cap).map(row => row.citationId),
    ...facts.map(row => row.citationId),
  ]);
  const linkedActiveSourceIds = new Set(
    ownedCitations.filter(row => activeCitationIds.has(row._id) && activeSources.has(row.sourceId)).map(row => row.sourceId),
  );
  const hasBurialSource = activeSourceDocs.some(row => linkedActiveSourceIds.has(row._id) && row.type === "headstone");
  const relationshipCapped = rels.capped || related.length > cap || (selected?.length ?? 0) > RADAR_CANDIDATE_SCAN + 1;

  function evidenceFacet(
    type: Doc<"sourceFacts">["factType"] | "burial",
    recorded: boolean,
    extraCapped = false,
  ): { status: FacetStatus; awaitingReview: boolean } {
    const relevant = facts.filter(row => row.factType === type ||
      (type === "burial" && row.factType === "other" && /^(burial|interment)$/i.test(row.label.trim())));
    if (relevant.some(row => row.status === "conflict")) return { status: "contested", awaitingReview: false };
    if (relevant.some(row => row.status === "accepted" || row.status === "ai_accepted")) return { status: "ok", awaitingReview: false };
    const hasRecorded = recorded || relevant.length > 0;
    return {
      status: hasRecorded || claims.length > cap || eventLinks.length > cap || extraCapped ? "unverified" : "missing",
      awaitingReview: hasRecorded,
    };
  }
  function relativeFacet(type: "Couple" | "ParentChild", needed: number): { status: FacetStatus; awaitingReview: boolean } {
    const relevant = visibleRels.filter(row => row.type === type);
    if (relevant.some((row, index) => relevant.slice(index + 1).some(other => conflictingRelationships(row, other)))) {
      return { status: "contested", awaitingReview: false };
    }
    const accepted = relevant.filter(row => row.reviewStatus === "accepted" || row.reviewStatus === "ai_accepted");
    if (new Set(accepted.map(row => row.person1 === person._id ? row.person2 : row.person1)).size >= needed) return { status: "ok", awaitingReview: false };
    const hasUnaccepted = relevant.length > accepted.length;
    return {
      status: hasUnaccepted || relationshipCapped || !!selected ? "unverified" : "missing",
      awaitingReview: hasUnaccepted,
    };
  }
  const hasEvent = (type: Doc<"events">["type"]) => activeEvents.some(row => row.type === type);
  const hasLinkedPlace = Boolean(person.birth?.place?.placeId || person.death?.place?.placeId || activeEvents.some(row => row.place?.placeId));
  const hasUnlinkedPlace = Boolean(person.birth?.place || person.death?.place || activeEvents.some(row => row.place));
  const facetDetails = {
    birth: evidenceFacet("birth", !!person.birth || hasEvent("birth")),
    death: evidenceFacet("death", !!person.death || hasEvent("death") || !!person.deceasedEvidenceNote),
    parents: relativeFacet("ParentChild", 2),
    spouses: relativeFacet("Couple", 1),
    census: evidenceFacet("census_residence", hasEvent("census")),
    burial: evidenceFacet("burial", hasEvent("burial") || hasBurialSource, citations.length > cap),
    places: hasLinkedPlace
      ? { status: "ok" as const, awaitingReview: false }
      : { status: (hasUnlinkedPlace || eventLinks.length > cap ? "unverified" : "missing") as FacetStatus, awaitingReview: hasUnlinkedPlace },
    sources: activeSources.size
      ? { status: "ok" as const, awaitingReview: false }
      : { status: (citations.length > cap || claims.length > cap ? "unverified" : "missing") as FacetStatus, awaitingReview: false },
  };
  const facets: Facets = {
    birth: facetDetails.birth.status,
    death: facetDetails.death.status,
    parents: facetDetails.parents.status,
    spouses: facetDetails.spouses.status,
    census: facetDetails.census.status,
    burial: facetDetails.burial.status,
    places: facetDetails.places.status,
    sources: facetDetails.sources.status,
  };
  const provenance = person.proofProvenance;
  const now = Date.now();
  return {
    subject: { ...subject, name: [person.name.given, person.name.surname].filter(Boolean).join(" ") },
    proofLevel: person.proofLevel ?? null,
    provenance: provenance ? {
      actorKind: provenance.actorKind, recordedAt: provenance.recordedAt,
      model: selected ? undefined : provenance.model,
    } : null,
    facets,
    gaps: GAP_FACETS.filter(facet => facets[facet] === "missing"),
    awaitingReview: GAP_FACETS.filter(facet => facetDetails[facet].awaitingReview),
    conflicts: GAP_FACETS.filter(facet => facets[facet] === "contested"),
    spellingVariants: overview ? [] : (person.spellingVariants ?? []).slice(0, limit).map(row => ({ variant: row.variant })),
    // Omit unreviewed free-text notes, targets, and search queries from Gap Radar so
    // deceased-person summaries cannot indirectly disclose living relatives.
    activeDeadEnds: findings.flatMap(row => row.negativeSearch && activeDeadEnd(row.negativeSearch, now)
      ? [{
        researchLogId: String(row._id),
        resultKind: row.negativeSearch.resultKind,
        ...(row.negativeSearch.retryAfter ? { retryAfter: row.negativeSearch.retryAfter } : {}),
      }]
      : []).slice(0, limit),
    ...(relationshipCapped || [eventLinks, claims, citations, findings].some(rows => rows.length > cap) ? { evidenceScanCapped: true as const } : {}),
  };
}

export const getGapRadar = internalQuery({
  args: { principal: principalValidator, grantId: v.optional(v.string()), personId: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, { principal, grantId, personId, limit = 5 }) => {
    const owner = ownerFromPrincipal(principal);
    const grant = await assertGrantPermits(ctx, { owner, principal, grantId, toolName: GAP_RADAR_TOOL, input: { personId } });
    const selected = grant?.boundary.kind === "selected_people" ? [...new Set(grant.boundary.personIds ?? [])].sort() : undefined;
    const size = Math.max(1, Math.min(GAP_RADAR_LIMIT, Math.floor(limit)));
    if (personId) {
      const id = ctx.db.normalizeId("persons", personId);
      const person = id ? await ctx.db.get(id) : null;
      if (!person || person.vaultOwnerId !== owner || person.archivedAt !== undefined) {
        machineError("NOT_FOUND", "Person is unavailable.", "Use a person ID returned by Family History search.");
      }
      return packGapRadar(await personGapRadar(ctx, owner, person, size, selected));
    }

    const found = selected
      ? await Promise.all(selected.slice(0, SELECTED_PEOPLE_SCAN).map(id => {
        const normalized = ctx.db.normalizeId("persons", id);
        return normalized ? ctx.db.get(normalized) : null;
      }))
      : await ctx.db.query("persons").withIndex("by_owner_living_priority",
        q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("living", false)).order("desc").take(RADAR_CANDIDATE_SCAN + 1);
    const candidates = found.filter((person): person is Doc<"persons"> => !!person &&
      person.vaultOwnerId === owner && person.archivedAt === undefined && person.living === false && !person.livingStatusUnknown)
      .sort((a, b) => (b.researchPriority ?? 0) - (a.researchPriority ?? 0) || b._creationTime - a._creationTime || String(a._id).localeCompare(String(b._id)));
    const radars = await Promise.all(candidates.slice(0, RADAR_CANDIDATE_SCAN).map(person =>
      personGapRadar(ctx, owner, person, size, selected, true)));
    const priorities = radars.flatMap((result, index) => result.gaps.length || result.conflicts.length || result.awaitingReview.length ? [{
      rank: candidates[index].researchPriority ?? 0, id: result.subject.id, name: "name" in result.subject ? result.subject.name : "",
      proofLevel: result.proofLevel, gaps: result.gaps, awaitingReview: result.awaitingReview, conflicts: result.conflicts,
    }] : []).sort((a, b) =>
      b.rank - a.rank
      || b.conflicts.length - a.conflicts.length
      || b.gaps.length - a.gaps.length
      || b.awaitingReview.length - a.awaitingReview.length);
    const canWriteResearch = grant ? effectiveScopes(grant).includes("family_history:research:write") : false;
    const emptyVault = !selected && candidates.length === 0
      ? (await ctx.db.query("persons").withIndex("by_owner_living_priority", q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined)).take(1)).length === 0
      : false;
    const emptyHint = emptyVault
      ? canWriteResearch
        ? {
          emptyVault: true as const,
          nextRecommendedTool: "family_history_get_playbooks",
          hint: "Start with what the person knows about parents and grandparents, or with a journal, family Bible, letter, personal record, or old photo. Use family_history_get_playbooks (start-with-what-you-know). If they have a FamilySearch tree, use import-whole-tree or import a GEDCOM.",
        }
        : {
          emptyVault: true as const,
          nextRecommendedTool: "family_history_connection",
          hint: "No people in this vault yet, and this connection is read-only. Ask the person to enable research writes in AI Settings or add people first.",
        }
      : priorities.length === 0 && candidates.length === 0
        ? { hint: "No deceased people with open gaps yet; living or unknown-status people stay redacted in broad Gap Radar." }
        : {};
    return packGapRadar({
      subject: { kind: selected ? "selected_people" : "vault" },
      priorities: priorities.slice(0, size).map(({ id, name, proofLevel, gaps, awaitingReview, conflicts }) => ({ id, name, proofLevel, gaps, awaitingReview, conflicts })),
      ...(found.length > RADAR_CANDIDATE_SCAN || (selected?.length ?? 0) > SELECTED_PEOPLE_SCAN ? { candidatesCapped: true as const } : {}),
      ...emptyHint,
    });
  },
});

export const lookupRecords = internalQuery({
  args: { principal: principalValidator, grantId: v.optional(v.string()), input: v.any() },
  handler: async (ctx, args) => {
    const owner = ownerFromPrincipal(args.principal);
    await assertGrantPermits(ctx, {
      owner, principal: args.principal, grantId: args.grantId,
      toolName: "family_history_lookup_records", input: args.input,
    });
    const { queries } = lookupRecordsSchema.parse(args.input);
    const results = await Promise.all(queries.map(async (query, index) => {
      const matches = await resolveRecordLookup(ctx, owner, query);
      return { index, found: matches.length > 0, matches };
    }));
    return { results };
  },
});
