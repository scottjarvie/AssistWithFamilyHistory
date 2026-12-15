/* eslint-disable @typescript-eslint/no-explicit-any -- Internal inputs are validated by the public MCP Zod schemas before dispatch. */
import { v } from "convex/values";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./searchServer";
import { internalAction, internalMutation, internalQuery } from "./searchServer";
import { internal } from "./_generated/api";
import { assertGrantPermits } from "./mcpGrants";
import { personWithinGrantBoundary } from "../lib/mcp/authorize";
import { effectiveScopes } from "../lib/mcp/grantDefaults";
import { FAMILY_HISTORY_MCP_LIMITS } from "../lib/mcp/contract";
import { modelLabel } from "../lib/mcp/reportedModel";
import {
  computeCoverageCursorScopeHash,
  computeSearchFingerprint,
  decodeCoverageCursor,
  DEFAULT_LEASE_TTL_MS,
  encodeCoverageCursor,
  evaluateSearchReuse,
  MAX_LEASE_TTL_MS,
  MIN_LEASE_TTL_MS,
  normalizeSearchLabel,
  parseSearchedAtWithOffset,
  redactPrivateThirdParties,
  sanitizeSearchQuery,
  SEARCH_COVERAGE_DEFAULT_LIMIT,
  SEARCH_COVERAGE_MAX_LIMIT,
  validateAndNormalizeSearchResult,
  type CoverageCursorPosition,
  type LatestAttemptProjection,
  type SearchSpecification,
} from "../lib/mcp/searchCoverage";

const MAX_PAGE_SCAN = 2_000;
const MAX_FILTERED_COUNT_SCAN = 4_000;
const LEGACY_BACKFILL_STATE_KEY = "searchCoverage:legacyNegativeSearch:v1";

const principalValidator = v.object({
  issuer: v.string(),
  subject: v.string(),
  clientId: v.string(),
  scopes: v.array(v.string()),
});

type McpPrincipal = {
  issuer: string;
  subject: string;
  clientId: string;
  scopes: string[];
};

function machineError(code: string, message: string, recovery: string): never {
  throw new Error(`MCP_FAMILY_HISTORY_ERROR:${JSON.stringify({ code, message, recovery })}`);
}

function ownerFromPrincipal(principal: McpPrincipal): string {
  const owner = principal.subject.trim();
  if (!owner || !principal.issuer.trim() || !principal.clientId.trim()) {
    machineError(
      "AUTH_REQUIRED",
      "A verified Family History OAuth identity is required.",
      "Reconnect the MCP server and sign in to Assist With Family History.",
    );
  }
  return owner;
}

function throwOutsideGrantBoundary(): never {
  machineError(
    "OUTSIDE_GRANT_BOUNDARY",
    "That request is outside the part of the research this connection was approved for.",
    "Stay inside the records this connection already returned. If the person wants you to work somewhere else, ask them to widen the boundary at https://assistwithfamilyhistory.com/settings/ai.",
  );
}

function cleanText(value: unknown, label: string, max: number, required = false): string | undefined {
  if (value === undefined || value === null) {
    if (required) machineError("VALIDATION_ERROR", `${label} is required.`, `Provide ${label}.`);
    return undefined;
  }
  if (typeof value !== "string") {
    machineError("VALIDATION_ERROR", `${label} must be text.`, `Correct ${label} and retry.`);
  }
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (!normalized && required) machineError("VALIDATION_ERROR", `${label} is required.`, `Provide ${label}.`);
  if (normalized.length > max) {
    machineError("VALIDATION_ERROR", `${label} is too long.`, `Shorten ${label} to ${max} characters or fewer.`);
  }
  return normalized || undefined;
}

async function owned<T extends TableNames>(
  ctx: QueryCtx | MutationCtx,
  table: T,
  id: string,
  owner: string,
  label: string,
): Promise<Doc<T>> {
  const normalized = ctx.db.normalizeId(table, id);
  if (!normalized) {
    machineError("NOT_FOUND", `${label} was not found.`, `Verify the ${label} ID and retry.`);
  }
  const doc = await ctx.db.get(normalized);
  if (!doc || (doc as { vaultOwnerId?: string }).vaultOwnerId !== owner || (doc as { archivedAt?: number }).archivedAt !== undefined) {
    machineError("NOT_FOUND", `${label} was not found.`, `Verify the ${label} ID and retry.`);
  }
  return doc;
}

function allPersonsWithinBoundary(
  boundary: Doc<"mcpGrants">["boundary"] | undefined,
  personIds: readonly (Id<"persons"> | string)[],
): boolean {
  if (!boundary || boundary.kind === "whole_workspace") return true;
  if (boundary.kind === "queue_only") return false;
  if (personIds.length === 0) return false;
  return personIds.every((pid) => personWithinGrantBoundary(boundary, String(pid)));
}

function assertAllPersonsWithinBoundary(
  boundary: Doc<"mcpGrants">["boundary"] | undefined,
  personIds: readonly (Id<"persons"> | string)[],
): void {
  if (!allPersonsWithinBoundary(boundary, personIds)) {
    throwOutsideGrantBoundary();
  }
}

function parseDateBound(raw: unknown, label: string, endOfDay: boolean): number | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const parsed = Date.parse(isDateOnly && endOfDay ? `${trimmed}T23:59:59.999Z` : trimmed);
  if (!Number.isFinite(parsed)) {
    machineError(
      "VALIDATION_ERROR",
      `${label} must be a valid ISO date or datetime.`,
      "Use YYYY-MM-DD or ISO-8601 datetime.",
    );
  }
  return parsed;
}

/* ----------------------------------------------------- indexed counters */

function buildCounterBucketKey(prefix: string, site?: string, outcome?: string): string {
  let key = prefix;
  if (site) key += `|site:${site}`;
  if (outcome) key += `|outcome:${outcome}`;
  return key;
}

function counterKeysForAttempt(entry: {
  site: string;
  outcome: Doc<"searchAttempts">["outcome"];
  lineId?: Id<"researchLines">;
  membershipRevision?: number;
  coveredPersonIds: readonly Id<"persons">[];
}): string[] {
  const keys = new Set<string>();
  const { site, outcome, lineId, membershipRevision, coveredPersonIds } = entry;
  const isSolo = coveredPersonIds.length === 1;

  const addVariants = (prefix: string) => {
    keys.add(buildCounterBucketKey(prefix));
    keys.add(buildCounterBucketKey(prefix, site));
    keys.add(buildCounterBucketKey(prefix, undefined, outcome));
    keys.add(buildCounterBucketKey(prefix, site, outcome));
  };

  addVariants("all");

  if (lineId) {
    addVariants(`line:${String(lineId)}`);
    if (membershipRevision !== undefined) {
      addVariants(`line_rev:${String(lineId)}:${membershipRevision}`);
    }
  }

  for (const pid of coveredPersonIds) {
    addVariants(`person:${String(pid)}`);
    if (isSolo) {
      addVariants(`person_solo:${String(pid)}`);
    }
    if (lineId) {
      addVariants(`person_line:${String(pid)}:${String(lineId)}`);
      if (isSolo) {
        addVariants(`person_line_solo:${String(pid)}:${String(lineId)}`);
      }
    }
  }

  return [...keys];
}

async function incrementSearchCoverageCounters(
  ctx: Pick<MutationCtx, "db">,
  owner: string,
  entry: {
    site: string;
    outcome: Doc<"searchAttempts">["outcome"];
    lineId?: Id<"researchLines">;
    membershipRevision?: number;
    coveredPersonIds: readonly Id<"persons">[];
  },
  now: number,
): Promise<void> {
  const bucketKeys = counterKeysForAttempt(entry);
  for (const bucketKey of bucketKeys) {
    const existing = await ctx.db
      .query("searchCoverageCounters")
      .withIndex("by_owner_bucket", (q) => q.eq("vaultOwnerId", owner).eq("bucketKey", bucketKey))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { count: existing.count + 1, updatedAt: now });
    } else {
      await ctx.db.insert("searchCoverageCounters", {
        vaultOwnerId: owner,
        bucketKey,
        count: 1,
        updatedAt: now,
      });
    }
  }
}

async function readCounterBucket(
  ctx: Pick<QueryCtx, "db">,
  owner: string,
  bucketKey: string,
): Promise<number> {
  const row = await ctx.db
    .query("searchCoverageCounters")
    .withIndex("by_owner_bucket", (q) => q.eq("vaultOwnerId", owner).eq("bucketKey", bucketKey))
    .unique();
  return row?.count ?? 0;
}

async function hasCounterState(ctx: Pick<QueryCtx, "db">, owner: string): Promise<boolean> {
  const sentinel = await ctx.db
    .query("searchCoverageCounters")
    .withIndex("by_owner_bucket", (q) => q.eq("vaultOwnerId", owner).eq("bucketKey", "all"))
    .unique();
  return sentinel !== null;
}

/* ----------------------------------------------------- subject & line resolution */

async function resolveSubjectAndMembers(
  ctx: QueryCtx | MutationCtx,
  owner: string,
  boundary: Doc<"mcpGrants">["boundary"] | undefined,
  subject:
    | { kind: "person"; personId: string }
    | { kind: "line"; lineId: string; membershipRevision?: number; coveredPersonIds?: string[] },
): Promise<{
  subjectKind: "person" | "line";
  personId?: Id<"persons">;
  lineId?: Id<"researchLines">;
  membershipRevision?: number;
  lineDoc?: Doc<"researchLines">;
  frozenLineMemberIds: Id<"persons">[];
  coveredPersonIds: Id<"persons">[];
  isExplicitSubset: boolean;
}> {
  if (subject.kind === "person") {
    assertAllPersonsWithinBoundary(boundary, [subject.personId]);
    const person = await owned(ctx, "persons", subject.personId, owner, "Person");
    return {
      subjectKind: "person",
      personId: person._id,
      frozenLineMemberIds: [person._id],
      coveredPersonIds: [person._id],
      isExplicitSubset: false,
    };
  }

  const line = await owned(ctx, "researchLines", subject.lineId, owner, "Research line");
  const revision = subject.membershipRevision ?? line.membershipRevision;
  if (!Number.isInteger(revision) || revision <= 0 || revision > line.membershipRevision) {
    machineError(
      "VALIDATION_ERROR",
      `Invalid membershipRevision ${revision} for research line.`,
      `Use the current membershipRevision (${line.membershipRevision}).`,
    );
  }
  const members = await ctx.db
    .query("lineMembers")
    .withIndex("by_owner_line_revision", (q) =>
      q.eq("vaultOwnerId", owner).eq("lineId", line._id).eq("membershipRevision", revision),
    )
    .collect();
  if (members.length === 0) {
    machineError(
      "VALIDATION_ERROR",
      "Research line has no frozen members at that revision; a line cannot be defined by surname alone.",
      "Attach explicit line members before searching this line.",
    );
  }
  const frozenLineMemberIds = [...new Set(members.map((m) => m.personId))];
  // Deny mixed-scope lines: every member of the frozen line must be inside the current grant boundary.
  assertAllPersonsWithinBoundary(boundary, frozenLineMemberIds);
  for (const pid of frozenLineMemberIds) {
    await owned(ctx, "persons", String(pid), owner, "Line member person");
  }

  let coveredPersonIds = frozenLineMemberIds;
  let isExplicitSubset = false;
  if (Array.isArray(subject.coveredPersonIds) && subject.coveredPersonIds.length > 0) {
    const frozenSet = new Set(frozenLineMemberIds.map(String));
    const resolvedSubset: Id<"persons">[] = [];
    const seen = new Set<string>();
    for (const rawPid of subject.coveredPersonIds) {
      const normalized = ctx.db.normalizeId("persons", String(rawPid));
      if (!normalized || !frozenSet.has(String(normalized))) {
        machineError(
          "VALIDATION_ERROR",
          `coveredPersonIds contains a person (${String(rawPid)}) not in the frozen membership of this research line at revision ${revision}.`,
          "Pass only person IDs that belong to the frozen line membership.",
        );
      }
      if (!seen.has(String(normalized))) {
        seen.add(String(normalized));
        resolvedSubset.push(normalized);
      }
    }
    resolvedSubset.sort((a, b) => String(a).localeCompare(String(b)));
    coveredPersonIds = resolvedSubset;
    isExplicitSubset = coveredPersonIds.length < frozenLineMemberIds.length;
  }

  return {
    subjectKind: "line",
    lineId: line._id,
    membershipRevision: revision,
    lineDoc: line,
    frozenLineMemberIds,
    coveredPersonIds,
    isExplicitSubset,
  };
}

async function reservationToLatestProjection(
  ctx: Pick<QueryCtx, "db">,
  row: Doc<"searchReservations">,
  hasEvidenceRead: boolean,
): Promise<LatestAttemptProjection | null> {
  if (!row.latestAttemptId || !row.latestOutcome || !row.latestCompleteness || !row.latestSearchedAt || row.latestSearchedAtMs === undefined) {
    return null;
  }
  let restricted = row.latestRestrictedDetails === true;
  let safeRetryReason = row.latestRetryReason;
  // Backstop for legacy or manually seeded reservation rows that carry latestRetryReason without latestRestrictedDetails.
  if (safeRetryReason && row.latestRestrictedDetails === undefined) {
    const attemptDoc = await ctx.db.get(row.latestAttemptId);
    if (attemptDoc) {
      restricted = attemptDoc.restrictedDetails === true;
      safeRetryReason = redactPrivateThirdParties(safeRetryReason, attemptDoc.privateThirdPartyNames);
    }
  }
  const visibleRetryReason = restricted && !hasEvidenceRead ? undefined : safeRetryReason;
  return {
    attemptId: String(row.latestAttemptId),
    outcome: row.latestOutcome,
    completeness: row.latestCompleteness,
    searchedAt: row.latestSearchedAt,
    searchedAtMs: row.latestSearchedAtMs,
    sourceStability: row.latestSourceStability ?? row.sourceStability,
    coverageConfidence: row.latestCoverageConfidence ?? 1,
    ...(row.latestNextPage !== undefined ? { nextPage: row.latestNextPage } : {}),
    ...(row.latestInspectedEnd !== undefined ? { inspectedEnd: row.latestInspectedEnd } : {}),
    ...(row.latestRangeEnd !== undefined ? { rangeEnd: row.latestRangeEnd } : {}),
    ...(row.latestRangeTotal !== undefined ? { rangeTotal: row.latestRangeTotal } : {}),
    ...(row.latestRetryAfter ? { retryAfter: row.latestRetryAfter } : {}),
    ...(visibleRetryReason ? { retryReason: visibleRetryReason } : {}),
  };
}

function attemptToLatestProjection(
  row: Doc<"searchAttempts">,
  hasEvidenceRead: boolean,
): LatestAttemptProjection {
  const redactRestricted = Boolean(row.restrictedDetails && !hasEvidenceRead);
  const visibleRetryReason =
    redactRestricted || !row.retryReason
      ? undefined
      : redactPrivateThirdParties(row.retryReason, row.privateThirdPartyNames);
  return {
    attemptId: String(row._id),
    outcome: row.outcome,
    completeness: row.completeness,
    searchedAt: row.searchedAt,
    searchedAtMs: row.searchedAtMs,
    sourceStability: row.sourceStability,
    coverageConfidence: row.coverageConfidence,
    ...(row.nextPage !== undefined ? { nextPage: row.nextPage } : {}),
    ...(row.inspectedEnd !== undefined ? { inspectedEnd: row.inspectedEnd } : {}),
    ...(row.rangeEnd !== undefined ? { rangeEnd: row.rangeEnd } : {}),
    ...(row.rangeTotal !== undefined ? { rangeTotal: row.rangeTotal } : {}),
    ...(row.retryAfter ? { retryAfter: row.retryAfter } : {}),
    ...(visibleRetryReason ? { retryReason: visibleRetryReason } : {}),
  };
}

function makeLeaseId(operationId: string, revision: number, now: number): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const rand = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `lease_${revision}_${now.toString(36)}_${rand}_${operationId.slice(0, 12).replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

async function replaySearchReceipt(
  ctx: MutationCtx,
  owner: string,
  operationId: string,
  toolName: string,
  requestHash: string,
  grant?: Doc<"mcpGrants"> | null,
) {
  const row = await ctx.db
    .query("mcpOperations")
    .withIndex("by_owner_operation", (q) => q.eq("vaultOwnerId", owner).eq("operationId", operationId))
    .unique();
  if (!row) return null;
  if (row.toolName !== toolName || row.requestHash !== requestHash) {
    machineError(
      "IDEMPOTENCY_CONFLICT",
      "This operation ID was already used for different Family History work.",
      "Reuse the original inputs or mint a new operation ID.",
    );
  }
  if (grant && (row.clientId !== grant.clientId || (row.grantId && row.grantId !== grant._id))) {
    machineError(
      "IDEMPOTENCY_CONFLICT",
      "This operation belongs to a different or unverified connection.",
      "Use a new operation ID for new work.",
    );
  }
  const parsed = JSON.parse(row.resultJson) as Record<string, unknown>;
  return { ...parsed, deduplicated: true };
}

async function storeSearchReceipt(
  ctx: MutationCtx,
  args: {
    owner: string;
    principal: McpPrincipal;
    grantId?: string;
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
    machineError(
      "RESULT_TOO_LARGE",
      "The durable result receipt exceeded its safe size.",
      "Shorten summary or references and retry.",
    );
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
    grantId: normalizedGrantId,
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

/* ----------------------------------------------------- indexed range helpers */

function applyTimeRange(q: any, lowerMs: number | undefined, upperMs: number | undefined): any {
  let range = q;
  if (lowerMs !== undefined) range = range.gte("searchedAtMs", lowerMs);
  if (upperMs !== undefined) range = range.lte("searchedAtMs", upperMs);
  return range;
}

function buildAttemptSubjectsQuery(
  ctx: QueryCtx,
  owner: string,
  personId: Id<"persons">,
  siteFilter: string | undefined,
  outcomeFilter: Doc<"searchAttempts">["outcome"] | undefined,
  lowerMs: number | undefined,
  upperMs: number | undefined,
) {
  if (siteFilter && outcomeFilter) {
    return ctx.db
      .query("attemptSubjects")
      .withIndex("by_owner_person_site_outcome_searched", (q) =>
        applyTimeRange(
          q.eq("vaultOwnerId", owner).eq("personId", personId).eq("site", siteFilter).eq("outcome", outcomeFilter),
          lowerMs,
          upperMs,
        ),
      )
      .order("desc");
  }
  if (siteFilter) {
    return ctx.db
      .query("attemptSubjects")
      .withIndex("by_owner_person_site_searched", (q) =>
        applyTimeRange(q.eq("vaultOwnerId", owner).eq("personId", personId).eq("site", siteFilter), lowerMs, upperMs),
      )
      .order("desc");
  }
  if (outcomeFilter) {
    return ctx.db
      .query("attemptSubjects")
      .withIndex("by_owner_person_outcome_searched", (q) =>
        applyTimeRange(q.eq("vaultOwnerId", owner).eq("personId", personId).eq("outcome", outcomeFilter), lowerMs, upperMs),
      )
      .order("desc");
  }
  return ctx.db
    .query("attemptSubjects")
    .withIndex("by_owner_person_searched", (q) =>
      applyTimeRange(q.eq("vaultOwnerId", owner).eq("personId", personId), lowerMs, upperMs),
    )
    .order("desc");
}

function buildLineAttemptsQuery(
  ctx: QueryCtx,
  owner: string,
  lineId: Id<"researchLines">,
  siteFilter: string | undefined,
  outcomeFilter: Doc<"searchAttempts">["outcome"] | undefined,
  lowerMs: number | undefined,
  upperMs: number | undefined,
) {
  if (siteFilter && outcomeFilter) {
    return ctx.db
      .query("searchAttempts")
      .withIndex("by_owner_line_site_outcome_searched", (q) =>
        applyTimeRange(
          q.eq("vaultOwnerId", owner).eq("lineId", lineId).eq("site", siteFilter).eq("outcome", outcomeFilter),
          lowerMs,
          upperMs,
        ),
      )
      .order("desc");
  }
  if (siteFilter) {
    return ctx.db
      .query("searchAttempts")
      .withIndex("by_owner_line_site_searched", (q) =>
        applyTimeRange(q.eq("vaultOwnerId", owner).eq("lineId", lineId).eq("site", siteFilter), lowerMs, upperMs),
      )
      .order("desc");
  }
  if (outcomeFilter) {
    return ctx.db
      .query("searchAttempts")
      .withIndex("by_owner_line_outcome_searched", (q) =>
        applyTimeRange(q.eq("vaultOwnerId", owner).eq("lineId", lineId).eq("outcome", outcomeFilter), lowerMs, upperMs),
      )
      .order("desc");
  }
  return ctx.db
    .query("searchAttempts")
    .withIndex("by_owner_line_searched", (q) =>
      applyTimeRange(q.eq("vaultOwnerId", owner).eq("lineId", lineId), lowerMs, upperMs),
    )
    .order("desc");
}

function buildOwnerAttemptsQuery(
  ctx: QueryCtx,
  owner: string,
  siteFilter: string | undefined,
  outcomeFilter: Doc<"searchAttempts">["outcome"] | undefined,
  lowerMs: number | undefined,
  upperMs: number | undefined,
) {
  if (siteFilter && outcomeFilter) {
    return ctx.db
      .query("searchAttempts")
      .withIndex("by_owner_site_outcome_searched", (q) =>
        applyTimeRange(
          q.eq("vaultOwnerId", owner).eq("site", siteFilter).eq("outcome", outcomeFilter),
          lowerMs,
          upperMs,
        ),
      )
      .order("desc");
  }
  if (siteFilter) {
    return ctx.db
      .query("searchAttempts")
      .withIndex("by_owner_site_searched", (q) =>
        applyTimeRange(q.eq("vaultOwnerId", owner).eq("site", siteFilter), lowerMs, upperMs),
      )
      .order("desc");
  }
  if (outcomeFilter) {
    return ctx.db
      .query("searchAttempts")
      .withIndex("by_owner_outcome_searched", (q) =>
        applyTimeRange(q.eq("vaultOwnerId", owner).eq("outcome", outcomeFilter), lowerMs, upperMs),
      )
      .order("desc");
  }
  return ctx.db
    .query("searchAttempts")
    .withIndex("by_owner_searched", (q) => applyTimeRange(q.eq("vaultOwnerId", owner), lowerMs, upperMs))
    .order("desc");
}

/**
 * Check whether an attemptSubjects row satisfies the grant boundary and optional
 * lineId / question filters WITHOUT fetching the full searchAttempts document
 * when the denormalized fields are present on the index row.
 */
async function matchesSubjectRow(
  ctx: QueryCtx,
  owner: string,
  row: Doc<"attemptSubjects">,
  boundary: Doc<"mcpGrants">["boundary"] | undefined,
  lineIdFilter: Id<"researchLines"> | undefined,
  questionFilter: string | undefined,
): Promise<{ matched: boolean; attemptDoc?: Doc<"searchAttempts"> }> {
  if (lineIdFilter && row.lineId !== lineIdFilter) return { matched: false };

  let coveredIds = row.coveredPersonIds;
  let question = row.question;
  let attemptDoc: Doc<"searchAttempts"> | undefined;

  if (coveredIds === undefined || (questionFilter !== undefined && question === undefined)) {
    const doc = await ctx.db.get(row.attemptId);
    if (!doc || doc.vaultOwnerId !== owner) return { matched: false };
    attemptDoc = doc;
    coveredIds = doc.coveredPersonIds;
    question = redactPrivateThirdParties(doc.question, doc.privateThirdPartyNames);
  }

  if (!allPersonsWithinBoundary(boundary, coveredIds)) return { matched: false };
  if (questionFilter && !(question ?? "").toLowerCase().includes(questionFilter)) return { matched: false };

  return { matched: true, attemptDoc };
}

/**
 * 1. family_history_search_coverage
 * Server-side filtered, scope-bound keyset-paginated coverage query + exact indexed counts
 * + independent point lookup. Never collects unbounded history.
 */
export const searchCoverage = internalQuery({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    input: v.any(),
  },
  handler: async (ctx, { principal, grantId, input }) => {
    const owner = ownerFromPrincipal(principal);
    const grant = await assertGrantPermits(ctx, {
      owner,
      principal,
      grantId,
      toolName: "family_history_search_coverage",
      input,
    });
    const boundary = grant?.boundary;

    const personIdRaw = typeof input?.personId === "string" && input.personId.trim() ? input.personId.trim() : undefined;
    const lineIdRaw = typeof input?.lineId === "string" && input.lineId.trim() ? input.lineId.trim() : undefined;
    const siteFilter = normalizeSearchLabel(
      typeof input?.repository === "string" && input.repository.trim()
        ? input.repository
        : typeof input?.site === "string" && input.site.trim()
          ? input.site
          : undefined,
    );
    const outcomeFilter =
      typeof input?.outcome === "string" && input.outcome.trim()
        ? (input.outcome.trim() as Doc<"searchAttempts">["outcome"])
        : undefined;
    const questionFilter = normalizeSearchLabel(
      typeof input?.question === "string" && input.question.trim() ? input.question : undefined,
    );
    const fromMs = parseDateBound(input?.fromDate, "fromDate", false);
    const toMs = parseDateBound(input?.toDate, "toDate", true);
    if (fromMs !== undefined && toMs !== undefined && fromMs > toMs) {
      machineError("VALIDATION_ERROR", "fromDate must not be after toDate.", "Adjust fromDate/toDate and retry.");
    }

    const limit = Math.min(
      SEARCH_COVERAGE_MAX_LIMIT,
      Math.max(1, typeof input?.limit === "number" ? Math.floor(input.limit) : SEARCH_COVERAGE_DEFAULT_LIMIT),
    );

    if (boundary?.kind === "selected_people" && !personIdRaw && !lineIdRaw) {
      throwOutsideGrantBoundary();
    }

    // Bind pagination cursor to exact owner, boundary, and filter criteria.
    const scopeHash = await computeCoverageCursorScopeHash({
      owner,
      boundaryKind: boundary?.kind ?? "whole_workspace",
      boundaryPersons: boundary?.kind === "selected_people" ? [...(boundary.personIds ?? [])].sort() : null,
      personId: personIdRaw ?? null,
      lineId: lineIdRaw ?? null,
      site: siteFilter ?? null,
      outcome: outcomeFilter ?? null,
      question: questionFilter ?? null,
      fromMs: fromMs ?? null,
      toMs: toMs ?? null,
    });

    let cursorPos: CoverageCursorPosition | null = null;
    if (typeof input?.cursor === "string" && input.cursor.trim()) {
      try {
        cursorPos = decodeCoverageCursor(input.cursor.trim(), scopeHash);
      } catch (err) {
        machineError(
          "VALIDATION_ERROR",
          err instanceof Error ? err.message : "Invalid cursor.",
          "Start a new search_coverage call without cursor when changing filters or scope.",
        );
      }
    }

    const pageUpperMs =
      cursorPos !== null
        ? toMs !== undefined
          ? Math.min(toMs, cursorPos.searchedAtMs)
          : cursorPos.searchedAtMs
        : toMs;

    const hasInlineOnlyFilters = fromMs === undefined && toMs === undefined && questionFilter === undefined;
    const countersReady = hasInlineOnlyFilters ? await hasCounterState(ctx, owner) : false;
    const hasEvidenceRead = grant ? effectiveScopes(grant).includes("family_history:evidence:read") : true;

    let pageRows: Doc<"searchAttempts">[] = [];
    let hasMore = false;
    let hitScanBudget = false;
    let lastCursorSource: { searchedAtMs: number; _creationTime: number; _id: string } | null = null;
    let totalCount = 0;
    let totalCountExact = true;

    if (personIdRaw) {
      assertAllPersonsWithinBoundary(boundary, [personIdRaw]);
      const person = await owned(ctx, "persons", personIdRaw, owner, "Person");
      const resolvedLine = lineIdRaw
        ? await resolveSubjectAndMembers(ctx, owner, boundary, { kind: "line", lineId: lineIdRaw })
        : undefined;

      // 1. Bounded keyset-paginated read on attemptSubjects (stops at limit + 1 matches or MAX_PAGE_SCAN).
      const subjectQuery = buildAttemptSubjectsQuery(ctx, owner, person._id, siteFilter, outcomeFilter, fromMs, pageUpperMs);
      const matchedEntries: Array<{ subject: Doc<"attemptSubjects">; attemptDoc?: Doc<"searchAttempts"> }> = [];
      let passedCursorRow = cursorPos === null;
      let scanned = 0;
      let lastScannedSource: { searchedAtMs: number; _creationTime: number; _id: string } | null = null;

      for await (const row of subjectQuery) {
        if (scanned >= MAX_PAGE_SCAN) {
          hitScanBudget = true;
          hasMore = true;
          break;
        }
        scanned += 1;

        if (cursorPos !== null && !passedCursorRow) {
          if (row.searchedAtMs === cursorPos.searchedAtMs) {
            if (String(row._id) === cursorPos.rowId) {
              passedCursorRow = true;
              continue;
            }
            if (row._creationTime < cursorPos.creationTime) {
              passedCursorRow = true;
            } else {
              continue;
            }
          } else if (row.searchedAtMs < cursorPos.searchedAtMs) {
            passedCursorRow = true;
          } else {
            continue;
          }
        }

        lastScannedSource = { searchedAtMs: row.searchedAtMs, _creationTime: row._creationTime, _id: String(row._id) };

        const check = await matchesSubjectRow(ctx, owner, row, boundary, resolvedLine?.lineId, questionFilter);
        if (!check.matched) continue;

        matchedEntries.push({ subject: row, attemptDoc: check.attemptDoc });
        if (matchedEntries.length > limit) {
          hasMore = true;
          break;
        }
      }

      const pageEntries = matchedEntries.slice(0, limit);
      if (pageEntries.length > 0) {
        const last = pageEntries[pageEntries.length - 1]!.subject;
        lastCursorSource = { searchedAtMs: last.searchedAtMs, _creationTime: last._creationTime, _id: String(last._id) };
      } else if (hitScanBudget && lastScannedSource) {
        lastCursorSource = lastScannedSource;
      }

      // Hydrate ONLY the <= limit attempt documents actually returned on this page!
      const hydrated = await Promise.all(
        pageEntries.map(async (entry) => entry.attemptDoc ?? (await ctx.db.get(entry.subject.attemptId))),
      );
      pageRows = hydrated.filter((doc): doc is Doc<"searchAttempts"> => doc !== null && doc.vaultOwnerId === owner);

      // 2. Exact indexed count (O(1) via searchCoverageCounters when no date/question filter!).
      if (hasInlineOnlyFilters && countersReady) {
        if (!boundary || boundary.kind === "whole_workspace") {
          const prefix = resolvedLine
            ? `person_line:${String(person._id)}:${String(resolvedLine.lineId!)}`
            : `person:${String(person._id)}`;
          totalCount = await readCounterBucket(ctx, owner, buildCounterBucketKey(prefix, siteFilter, outcomeFilter));
        } else {
          // selected_people: O(1) solo attempts + bounded scan of ONLY multi-person line attempts for this person.
          const soloPrefix = resolvedLine
            ? `person_line_solo:${String(person._id)}:${String(resolvedLine.lineId!)}`
            : `person_solo:${String(person._id)}`;
          const soloCount = await readCounterBucket(ctx, owner, buildCounterBucketKey(soloPrefix, siteFilter, outcomeFilter));
          let multiAuthorizedCount = 0;
          let multiScanned = 0;
          const multiQuery = ctx.db
            .query("attemptSubjects")
            .withIndex("by_owner_person_multi_searched", (q) =>
              q.eq("vaultOwnerId", owner).eq("personId", person._id).eq("isMultiPerson", true),
            )
            .order("desc");
          for await (const row of multiQuery) {
            if (multiScanned >= MAX_FILTERED_COUNT_SCAN) {
              totalCountExact = false;
              break;
            }
            multiScanned += 1;
            if (siteFilter && row.site !== siteFilter) continue;
            if (outcomeFilter && row.outcome !== outcomeFilter) continue;
            const check = await matchesSubjectRow(ctx, owner, row, boundary, resolvedLine?.lineId, undefined);
            if (check.matched) multiAuthorizedCount += 1;
          }
          totalCount = soloCount + multiAuthorizedCount;
        }
      } else if (cursorPos === null && !hasMore && !hitScanBudget && pageEntries.length === 0) {
        totalCount = 0;
      } else {
        // Bounded index-only count scan on attemptSubjects (does not hydrate searchAttempts for denormalized rows).
        const countQuery = buildAttemptSubjectsQuery(ctx, owner, person._id, siteFilter, outcomeFilter, fromMs, toMs);
        let countScanned = 0;
        let countMatched = 0;
        for await (const row of countQuery) {
          if (countScanned >= MAX_FILTERED_COUNT_SCAN) {
            totalCountExact = false;
            break;
          }
          countScanned += 1;
          const check = await matchesSubjectRow(ctx, owner, row, boundary, resolvedLine?.lineId, questionFilter);
          if (check.matched) countMatched += 1;
        }
        totalCount = countMatched;
      }
    } else if (lineIdRaw) {
      const resolvedLine = await resolveSubjectAndMembers(ctx, owner, boundary, {
        kind: "line",
        lineId: lineIdRaw,
      });

      const lineQuery = buildLineAttemptsQuery(ctx, owner, resolvedLine.lineId!, siteFilter, outcomeFilter, fromMs, pageUpperMs);
      const matchedDocs: Doc<"searchAttempts">[] = [];
      let passedCursorRow = cursorPos === null;
      let scanned = 0;
      let lastScannedSource: { searchedAtMs: number; _creationTime: number; _id: string } | null = null;

      for await (const doc of lineQuery) {
        if (scanned >= MAX_PAGE_SCAN) {
          hitScanBudget = true;
          hasMore = true;
          break;
        }
        scanned += 1;

        if (cursorPos !== null && !passedCursorRow) {
          if (doc.searchedAtMs === cursorPos.searchedAtMs) {
            if (String(doc._id) === cursorPos.rowId) {
              passedCursorRow = true;
              continue;
            }
            if (doc._creationTime < cursorPos.creationTime) {
              passedCursorRow = true;
            } else {
              continue;
            }
          } else if (doc.searchedAtMs < cursorPos.searchedAtMs) {
            passedCursorRow = true;
          } else {
            continue;
          }
        }

        lastScannedSource = { searchedAtMs: doc.searchedAtMs, _creationTime: doc._creationTime, _id: String(doc._id) };

        if (!allPersonsWithinBoundary(boundary, doc.coveredPersonIds)) continue;
        if (questionFilter && !redactPrivateThirdParties(doc.question, doc.privateThirdPartyNames).toLowerCase().includes(questionFilter)) continue;

        matchedDocs.push(doc);
        if (matchedDocs.length > limit) {
          hasMore = true;
          break;
        }
      }

      pageRows = matchedDocs.slice(0, limit);
      if (pageRows.length > 0) {
        const last = pageRows[pageRows.length - 1]!;
        lastCursorSource = { searchedAtMs: last.searchedAtMs, _creationTime: last._creationTime, _id: String(last._id) };
      } else if (hitScanBudget && lastScannedSource) {
        lastCursorSource = lastScannedSource;
      }

      if (hasInlineOnlyFilters && countersReady) {
        let allRevisionsInBoundary = !boundary || boundary.kind === "whole_workspace";
        if (!allRevisionsInBoundary && resolvedLine.lineDoc) {
          allRevisionsInBoundary = true;
          for (let rev = 1; rev <= resolvedLine.lineDoc.membershipRevision; rev += 1) {
            const revMembers = await ctx.db
              .query("lineMembers")
              .withIndex("by_owner_line_revision", (q) =>
                q.eq("vaultOwnerId", owner).eq("lineId", resolvedLine.lineId!).eq("membershipRevision", rev),
              )
              .collect();
            if (!allPersonsWithinBoundary(boundary, revMembers.map((m) => m.personId))) {
              allRevisionsInBoundary = false;
              break;
            }
          }
        }
        if (allRevisionsInBoundary) {
          totalCount = await readCounterBucket(
            ctx,
            owner,
            buildCounterBucketKey(`line:${String(resolvedLine.lineId!)}`, siteFilter, outcomeFilter),
          );
        } else {
          const countQuery = buildLineAttemptsQuery(ctx, owner, resolvedLine.lineId!, siteFilter, outcomeFilter, fromMs, toMs);
          let countScanned = 0;
          let countMatched = 0;
          for await (const doc of countQuery) {
            if (countScanned >= MAX_FILTERED_COUNT_SCAN) {
              totalCountExact = false;
              break;
            }
            countScanned += 1;
            if (!allPersonsWithinBoundary(boundary, doc.coveredPersonIds)) continue;
            countMatched += 1;
          }
          totalCount = countMatched;
        }
      } else if (cursorPos === null && !hasMore && !hitScanBudget && pageRows.length === 0) {
        totalCount = 0;
      } else {
        const countQuery = buildLineAttemptsQuery(ctx, owner, resolvedLine.lineId!, siteFilter, outcomeFilter, fromMs, toMs);
        let countScanned = 0;
        let countMatched = 0;
        for await (const doc of countQuery) {
          if (countScanned >= MAX_FILTERED_COUNT_SCAN) {
            totalCountExact = false;
            break;
          }
          countScanned += 1;
          if (!allPersonsWithinBoundary(boundary, doc.coveredPersonIds)) continue;
          if (questionFilter && !redactPrivateThirdParties(doc.question, doc.privateThirdPartyNames).toLowerCase().includes(questionFilter)) continue;
          countMatched += 1;
        }
        totalCount = countMatched;
      }
    } else {
      // Whole-workspace owner-wide query.
      const ownerQuery = buildOwnerAttemptsQuery(ctx, owner, siteFilter, outcomeFilter, fromMs, pageUpperMs);
      const matchedDocs: Doc<"searchAttempts">[] = [];
      let passedCursorRow = cursorPos === null;
      let scanned = 0;
      let lastScannedSource: { searchedAtMs: number; _creationTime: number; _id: string } | null = null;

      for await (const doc of ownerQuery) {
        if (scanned >= MAX_PAGE_SCAN) {
          hitScanBudget = true;
          hasMore = true;
          break;
        }
        scanned += 1;

        if (cursorPos !== null && !passedCursorRow) {
          if (doc.searchedAtMs === cursorPos.searchedAtMs) {
            if (String(doc._id) === cursorPos.rowId) {
              passedCursorRow = true;
              continue;
            }
            if (doc._creationTime < cursorPos.creationTime) {
              passedCursorRow = true;
            } else {
              continue;
            }
          } else if (doc.searchedAtMs < cursorPos.searchedAtMs) {
            passedCursorRow = true;
          } else {
            continue;
          }
        }

        lastScannedSource = { searchedAtMs: doc.searchedAtMs, _creationTime: doc._creationTime, _id: String(doc._id) };

        if (!allPersonsWithinBoundary(boundary, doc.coveredPersonIds)) continue;
        if (questionFilter && !redactPrivateThirdParties(doc.question, doc.privateThirdPartyNames).toLowerCase().includes(questionFilter)) continue;

        matchedDocs.push(doc);
        if (matchedDocs.length > limit) {
          hasMore = true;
          break;
        }
      }

      pageRows = matchedDocs.slice(0, limit);
      if (pageRows.length > 0) {
        const last = pageRows[pageRows.length - 1]!;
        lastCursorSource = { searchedAtMs: last.searchedAtMs, _creationTime: last._creationTime, _id: String(last._id) };
      } else if (hitScanBudget && lastScannedSource) {
        lastCursorSource = lastScannedSource;
      }

      if (hasInlineOnlyFilters && countersReady) {
        totalCount = await readCounterBucket(ctx, owner, buildCounterBucketKey("all", siteFilter, outcomeFilter));
      } else if (cursorPos === null && !hasMore && !hitScanBudget && pageRows.length === 0) {
        totalCount = 0;
      } else {
        const countQuery = buildOwnerAttemptsQuery(ctx, owner, siteFilter, outcomeFilter, fromMs, toMs);
        let countScanned = 0;
        let countMatched = 0;
        for await (const doc of countQuery) {
          if (countScanned >= MAX_FILTERED_COUNT_SCAN) {
            totalCountExact = false;
            break;
          }
          countScanned += 1;
          if (!allPersonsWithinBoundary(boundary, doc.coveredPersonIds)) continue;
          if (questionFilter && !redactPrivateThirdParties(doc.question, doc.privateThirdPartyNames).toLowerCase().includes(questionFilter)) continue;
          countMatched += 1;
        }
        totalCount = countMatched;
      }
    }

    const nextCursor =
      hasMore && lastCursorSource
        ? encodeCoverageCursor(scopeHash, {
            searchedAtMs: lastCursorSource.searchedAtMs,
            creationTime: lastCursorSource._creationTime,
            rowId: lastCursorSource._id,
          })
        : null;

    const now = Date.now();
    // Compact summaries: omit raw query text, enforce restrictedDetails + evidence:read gate,
    // and redact private third parties across every returned free-text field.
    const attempts = pageRows.map((row) => {
      const redactRestricted = Boolean(row.restrictedDetails && !hasEvidenceRead);
      const redact = (text?: string) =>
        text === undefined ? undefined : redactPrivateThirdParties(text, row.privateThirdPartyNames);
      return {
        attemptId: String(row._id),
        fingerprint: row.fingerprint,
        subjectKind: row.subjectKind,
        ...(row.personId ? { personId: String(row.personId) } : {}),
        ...(row.lineId ? { lineId: String(row.lineId), membershipRevision: row.membershipRevision } : {}),
        ...(row.findingId ? { findingId: String(row.findingId) } : {}),
        question: redact(row.question)!,
        site: row.site,
        ...(row.archive ? { archive: redact(row.archive) } : {}),
        ...(row.collectionId ? { collectionId: row.collectionId } : {}),
        ...(row.edition ? { edition: redact(row.edition) } : {}),
        ...(row.indexVersion ? { indexVersion: row.indexVersion } : {}),
        searchMethod: row.searchMethod,
        sourceStability: row.sourceStability,
        outcome: row.outcome,
        completeness: row.completeness,
        ...(row.nextPage !== undefined ? { nextPage: row.nextPage } : {}),
        coverageConfidence: row.coverageConfidence,
        ...(row.matchConfidence !== undefined ? { matchConfidence: row.matchConfidence } : {}),
        searchedAt: row.searchedAt,
        ...(row.retryAfter ? { retryAfter: row.retryAfter } : {}),
        ...(row.retryReason && !redactRestricted ? { retryReason: redact(row.retryReason) } : {}),
        summary: redactRestricted ? "[REDACTED_RESTRICTED_EVIDENCE]" : redact(row.summary)!,
        ...(redactRestricted ? { restrictedFieldsRedacted: true as const } : {}),
        ...(row.privateThirdPartyNames && row.privateThirdPartyNames.length > 0
          ? { privateThirdPartiesRedacted: true as const }
          : {}),
      };
    });

    // Independent point lookup for proposedSearch against the complete index (independent of current page!).
    let proposedMatch: Record<string, unknown> | undefined;
    if (input?.proposedSearch) {
      const proposed = input.proposedSearch as Record<string, any>;
      const subjectInput = proposed.subject
        ? proposed.subject
        : personIdRaw
          ? { kind: "person" as const, personId: personIdRaw }
          : lineIdRaw
            ? { kind: "line" as const, lineId: lineIdRaw }
            : null;
      if (!subjectInput) {
        machineError(
          "VALIDATION_ERROR",
          "proposedSearch requires a subject (or top-level personId/lineId).",
          "Provide proposedSearch.subject, personId, or lineId.",
        );
      }
      const resolvedSubject = await resolveSubjectAndMembers(ctx, owner, boundary, subjectInput);
      const spec: SearchSpecification = {
        subject:
          resolvedSubject.subjectKind === "person"
            ? { kind: "person", personId: String(resolvedSubject.personId!) }
            : {
                kind: "line",
                lineId: String(resolvedSubject.lineId!),
                membershipRevision: resolvedSubject.membershipRevision!,
                ...(resolvedSubject.isExplicitSubset
                  ? { coveredPersonIds: resolvedSubject.coveredPersonIds.map(String) }
                  : {}),
              },
        question: proposed.question,
        site: proposed.site ?? proposed.repository,
        archive: proposed.archive,
        collectionId: proposed.collectionId,
        catalogId: proposed.catalogId,
        title: proposed.title,
        author: proposed.author,
        edition: proposed.edition,
        publicationYear: proposed.publicationYear,
        volume: proposed.volume,
        shelfmark: proposed.shelfmark,
        url: proposed.url,
        query: proposed.query,
        variants: proposed.variants,
        filters: proposed.filters,
        place: proposed.place,
        eventYears: proposed.eventYears,
        searchMethod: proposed.searchMethod,
        indexVersion: proposed.indexVersion,
        range: proposed.range,
        sourceStability: proposed.sourceStability,
      };
      let fp: Awaited<ReturnType<typeof computeSearchFingerprint>>;
      try {
        fp = await computeSearchFingerprint(spec);
      } catch (err) {
        machineError(
          "VALIDATION_ERROR",
          err instanceof Error ? err.message : "Invalid proposedSearch specification.",
          "Fix the proposedSearch fields and retry.",
        );
      }

      const reservation = await ctx.db
        .query("searchReservations")
        .withIndex("by_owner_fingerprint", (q) => q.eq("vaultOwnerId", owner).eq("fingerprint", fp.fingerprint))
        .unique();

      let latest: LatestAttemptProjection | null = null;
      if (reservation && allPersonsWithinBoundary(boundary, reservation.coveredPersonIds)) {
        latest = await reservationToLatestProjection(ctx, reservation, hasEvidenceRead);
      }
      if (!latest) {
        const latestAttempt = await ctx.db
          .query("searchAttempts")
          .withIndex("by_owner_fingerprint_searched", (q) =>
            q.eq("vaultOwnerId", owner).eq("fingerprint", fp.fingerprint),
          )
          .order("desc")
          .first();
        if (latestAttempt && allPersonsWithinBoundary(boundary, latestAttempt.coveredPersonIds)) {
          latest = attemptToLatestProjection(latestAttempt, hasEvidenceRead);
        }
      }

      const decision = evaluateSearchReuse({
        now,
        lease:
          reservation && allPersonsWithinBoundary(boundary, reservation.coveredPersonIds)
            ? { status: reservation.status, leaseExpiresAt: reservation.leaseExpiresAt }
            : null,
        latest,
      });

      proposedMatch = {
        fingerprint: fp.fingerprint,
        fingerprintVersion: fp.fingerprintVersion,
        sourceStability: latest?.sourceStability ?? fp.sourceStability,
        ...decision,
      };
    }

    return {
      attempts,
      totalCount,
      totalCountExact,
      nextCursor,
      ...(proposedMatch ? { proposedMatch } : {}),
    };
  },
});

/**
 * 2. family_history_get_search_attempt
 * Opt-in detail by attemptId with strict owner, grant boundary, and redaction enforcement.
 */
export const getSearchAttempt = internalQuery({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    attemptId: v.string(),
  },
  handler: async (ctx, { principal, grantId, attemptId }) => {
    const owner = ownerFromPrincipal(principal);
    const grant = await assertGrantPermits(ctx, {
      owner,
      principal,
      grantId,
      toolName: "family_history_get_search_attempt",
      input: { attemptId },
    });
    const boundary = grant?.boundary;
    const attempt = await owned(ctx, "searchAttempts", attemptId, owner, "Search attempt");

    // Deny mixed-scope or out-of-boundary attempts.
    assertAllPersonsWithinBoundary(boundary, attempt.coveredPersonIds);

    const hasEvidenceRead = grant ? effectiveScopes(grant).includes("family_history:evidence:read") : true;
    const redactRestricted = Boolean(attempt.restrictedDetails && !hasEvidenceRead);

    // Filter references to active owner-owned records.
    const [taskDoc, findingDoc, supersededDoc, sourceDocs, citationDocs] = await Promise.all([
      attempt.taskId ? ctx.db.get(attempt.taskId) : Promise.resolve(null),
      attempt.findingId ? ctx.db.get(attempt.findingId) : Promise.resolve(null),
      attempt.supersededAttemptId ? ctx.db.get(attempt.supersededAttemptId) : Promise.resolve(null),
      Promise.all((attempt.supportingSourceIds ?? []).map((id) => ctx.db.get(id))),
      Promise.all((attempt.supportingCitationIds ?? []).map((id) => ctx.db.get(id))),
    ]);

    const activeTaskId =
      taskDoc && taskDoc.vaultOwnerId === owner && taskDoc.archivedAt === undefined ? String(taskDoc._id) : undefined;
    const activeFindingId =
      findingDoc && findingDoc.vaultOwnerId === owner && findingDoc.archivedAt === undefined
        ? String(findingDoc._id)
        : undefined;
    const activeSupersededAttemptId =
      supersededDoc &&
      supersededDoc.vaultOwnerId === owner &&
      allPersonsWithinBoundary(boundary, supersededDoc.coveredPersonIds)
        ? String(supersededDoc._id)
        : undefined;

    const permittedSourceIds = redactRestricted
      ? []
      : sourceDocs
          .filter((doc): doc is Doc<"sources"> => doc !== null && doc.vaultOwnerId === owner && doc.archivedAt === undefined)
          .map((doc) => String(doc._id));

    const permittedCitationIds = redactRestricted
      ? []
      : citationDocs
          .filter((doc): doc is Doc<"citations"> => doc !== null && doc.vaultOwnerId === owner)
          .map((doc) => String(doc._id));

    const redact = (text?: string) =>
      text === undefined ? undefined : redactPrivateThirdParties(text, attempt.privateThirdPartyNames);

    return {
      attemptId: String(attempt._id),
      fingerprint: attempt.fingerprint,
      fingerprintVersion: attempt.fingerprintVersion,
      subjectKind: attempt.subjectKind,
      ...(attempt.personId ? { personId: String(attempt.personId) } : {}),
      ...(attempt.lineId ? { lineId: String(attempt.lineId), membershipRevision: attempt.membershipRevision } : {}),
      coveredPersonIds: attempt.coveredPersonIds.map(String),
      ...(activeTaskId ? { taskId: activeTaskId } : {}),
      ...(activeFindingId ? { findingId: activeFindingId } : {}),
      question: redact(attempt.question)!,
      site: attempt.site,
      ...(attempt.archive ? { archive: redact(attempt.archive) } : {}),
      ...(attempt.collectionId ? { collectionId: attempt.collectionId } : {}),
      ...(attempt.catalogId ? { catalogId: attempt.catalogId } : {}),
      ...(attempt.title ? { title: redact(attempt.title) } : {}),
      ...(attempt.author ? { author: redact(attempt.author) } : {}),
      ...(attempt.edition ? { edition: redact(attempt.edition) } : {}),
      ...(attempt.publicationYear !== undefined ? { publicationYear: attempt.publicationYear } : {}),
      ...(attempt.volume ? { volume: redact(attempt.volume) } : {}),
      ...(attempt.shelfmark ? { shelfmark: redact(attempt.shelfmark) } : {}),
      ...(attempt.canonicalUrl ? { canonicalUrl: attempt.canonicalUrl } : {}),
      sourceStability: attempt.sourceStability,
      ...(attempt.rangeKind
        ? {
            range: {
              kind: attempt.rangeKind,
              ...(attempt.rangeStart !== undefined ? { start: attempt.rangeStart } : {}),
              ...(attempt.rangeEnd !== undefined ? { end: attempt.rangeEnd } : {}),
              ...(attempt.rangeTotal !== undefined ? { total: attempt.rangeTotal } : {}),
            },
          }
        : {}),
      query: redactRestricted ? undefined : redact(attempt.query),
      ...(!redactRestricted && attempt.variants ? { variants: attempt.variants.map((v) => redact(v)!) } : {}),
      ...(!redactRestricted && attempt.filters
        ? { filters: Object.fromEntries(Object.entries(attempt.filters).map(([k, v]) => [k, redact(v)!])) }
        : {}),
      ...(attempt.place ? { place: redact(attempt.place) } : {}),
      ...(attempt.eventYearFrom !== undefined || attempt.eventYearTo !== undefined
        ? {
            eventYears: {
              ...(attempt.eventYearFrom !== undefined ? { from: attempt.eventYearFrom } : {}),
              ...(attempt.eventYearTo !== undefined ? { to: attempt.eventYearTo } : {}),
            },
          }
        : {}),
      searchMethod: attempt.searchMethod,
      ...(attempt.indexVersion ? { indexVersion: attempt.indexVersion } : {}),
      result: {
        outcome: attempt.outcome,
        completeness: attempt.completeness,
        ...(attempt.inspectedCount !== undefined ? { inspectedCount: attempt.inspectedCount } : {}),
        ...(attempt.inspectedStart !== undefined ? { inspectedStart: attempt.inspectedStart } : {}),
        ...(attempt.inspectedEnd !== undefined ? { inspectedEnd: attempt.inspectedEnd } : {}),
        ...(attempt.nextPage !== undefined ? { nextPage: attempt.nextPage } : {}),
        summary: redactRestricted ? "[REDACTED_RESTRICTED_EVIDENCE]" : redact(attempt.summary)!,
        coverageConfidence: attempt.coverageConfidence,
        coverageConfidenceBasis: redactRestricted ? "[REDACTED_RESTRICTED_EVIDENCE]" : redact(attempt.coverageConfidenceBasis)!,
        ...(attempt.matchConfidence !== undefined ? { matchConfidence: attempt.matchConfidence } : {}),
        ...(!redactRestricted && attempt.matchConfidenceBasis ? { matchConfidenceBasis: redact(attempt.matchConfidenceBasis) } : {}),
        ...(!redactRestricted && attempt.contradictions
          ? { contradictions: attempt.contradictions.map((c) => redact(c)!) }
          : {}),
        ...(attempt.retryAfter ? { retryAfter: attempt.retryAfter } : {}),
        ...(!redactRestricted && attempt.retryReason ? { retryReason: redact(attempt.retryReason) } : {}),
        ...(!redactRestricted && attempt.repeatReason ? { repeatReason: redact(attempt.repeatReason) } : {}),
        ...(activeSupersededAttemptId ? { supersededAttemptId: activeSupersededAttemptId } : {}),
      },
      references: {
        supportingSourceIds: permittedSourceIds,
        supportingCitationIds: permittedCitationIds,
      },
      dates: {
        searchedAt: attempt.searchedAt,
        timezoneOffset: attempt.timezoneOffset,
        serverReceivedAt: attempt.serverReceivedAt,
      },
      provenance: {
        actorKind: attempt.actorKind,
        actorId: attempt.actorId,
        ...(attempt.clientId ? { clientId: attempt.clientId } : {}),
        operationId: attempt.operationId,
        ...(attempt.modelHint ? { modelHint: attempt.modelHint } : {}),
      },
      ...(redactRestricted ? { restrictedFieldsRedacted: true as const } : {}),
      ...(attempt.privateThirdPartyNames && attempt.privateThirdPartyNames.length > 0
        ? { privateThirdPartiesRedacted: true as const }
        : {}),
    };
  },
});

/**
 * 3. family_history_reserve_search
 * Atomically checks reuse/busy/retry_after and acquires a short lease per owner + fingerprint.
 */
export const reserveSearch = internalMutation({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    operationId: v.string(),
    requestHash: v.string(),
    reportedModel: v.optional(v.string()),
    input: v.any(),
  },
  handler: async (ctx, { principal, grantId, operationId, requestHash, reportedModel, input }) => {
    const owner = ownerFromPrincipal(principal);
    const grant = await assertGrantPermits(ctx, {
      owner,
      principal,
      grantId,
      toolName: "family_history_reserve_search",
      input,
    });

    // Require BOTH research:write AND context:read for reservation with reuse details.
    if (grant && !effectiveScopes(grant).includes("family_history:context:read")) {
      machineError(
        "SCOPE_NOT_GRANTED",
        "Missing power: family_history:context:read. Reserving a search with reuse details requires both research write and context read.",
        "Only the person can restore this power at https://assistwithfamilyhistory.com/settings/ai.",
      );
    }

    const replayed = await replaySearchReceipt(
      ctx,
      owner,
      operationId,
      "family_history_reserve_search",
      requestHash,
      grant,
    );
    if (replayed) return replayed;

    const resolvedSubject = await resolveSubjectAndMembers(ctx, owner, grant?.boundary, input.subject);
    const s = input.search ?? input;
    const spec: SearchSpecification = {
      subject:
        resolvedSubject.subjectKind === "person"
          ? { kind: "person", personId: String(resolvedSubject.personId!) }
          : {
              kind: "line",
              lineId: String(resolvedSubject.lineId!),
              membershipRevision: resolvedSubject.membershipRevision!,
              ...(resolvedSubject.isExplicitSubset
                ? { coveredPersonIds: resolvedSubject.coveredPersonIds.map(String) }
                : {}),
            },
      question: s.question,
      site: s.site ?? s.repository,
      archive: s.archive,
      collectionId: s.collectionId,
      catalogId: s.catalogId,
      title: s.title,
      author: s.author,
      edition: s.edition,
      publicationYear: s.publicationYear,
      volume: s.volume,
      shelfmark: s.shelfmark,
      url: s.url,
      query: s.query,
      variants: s.variants,
      filters: s.filters,
      place: s.place,
      eventYears: s.eventYears,
      searchMethod: s.searchMethod,
      indexVersion: s.indexVersion,
      range: s.range,
      sourceStability: s.sourceStability,
    };

    let fp: Awaited<ReturnType<typeof computeSearchFingerprint>>;
    try {
      fp = await computeSearchFingerprint(spec);
    } catch (err) {
      machineError(
        "VALIDATION_ERROR",
        err instanceof Error ? err.message : "Invalid search specification.",
        "Fix the search specification and retry.",
      );
    }

    const now = Date.now();
    const repeatReason = cleanText(input.repeatReason, "repeatReason", FAMILY_HISTORY_MCP_LIMITS.shortText);
    const requestedTtlMs =
      typeof input.leaseTtlSeconds === "number"
        ? Math.min(MAX_LEASE_TTL_MS, Math.max(MIN_LEASE_TTL_MS, Math.floor(input.leaseTtlSeconds * 1000)))
        : DEFAULT_LEASE_TTL_MS;

    const existing = await ctx.db
      .query("searchReservations")
      .withIndex("by_owner_fingerprint", (q) => q.eq("vaultOwnerId", owner).eq("fingerprint", fp.fingerprint))
      .unique();

    const hasEvidenceRead = grant ? effectiveScopes(grant).includes("family_history:evidence:read") : true;
    let latest = existing ? await reservationToLatestProjection(ctx, existing, hasEvidenceRead) : null;
    if (!latest) {
      const latestAttempt = await ctx.db
        .query("searchAttempts")
        .withIndex("by_owner_fingerprint_searched", (q) =>
          q.eq("vaultOwnerId", owner).eq("fingerprint", fp.fingerprint),
        )
        .order("desc")
        .first();
      if (latestAttempt && allPersonsWithinBoundary(grant?.boundary, latestAttempt.coveredPersonIds)) {
        latest = attemptToLatestProjection(latestAttempt, hasEvidenceRead);
      }
    }

    const evaluation = evaluateSearchReuse({
      now,
      lease: existing ? { status: existing.status, leaseExpiresAt: existing.leaseExpiresAt } : null,
      latest,
      repeatReason,
    });

    if (evaluation.decision === "busy") {
      return await storeSearchReceipt(ctx, {
        owner,
        principal,
        grantId,
        operationId,
        toolName: "family_history_reserve_search",
        requestHash,
        reportedModel,
        detail: `Search reservation busy for ${fp.canonical.site}`,
        result: {
          status: "busy",
          fingerprint: fp.fingerprint,
          revision: existing?.revision ?? 0,
          retryAfter: evaluation.retryAfter,
          guidance: evaluation.guidance,
        },
      });
    }

    if (evaluation.decision === "reuse") {
      return await storeSearchReceipt(ctx, {
        owner,
        principal,
        grantId,
        operationId,
        toolName: "family_history_reserve_search",
        requestHash,
        reportedModel,
        detail: `Search reservation reused prior attempt for ${fp.canonical.site}`,
        result: {
          status: "reuse",
          fingerprint: fp.fingerprint,
          revision: existing?.revision ?? 0,
          priorAttemptId: evaluation.priorAttemptId,
          priorOutcome: evaluation.priorOutcome,
          priorSearchedAt: evaluation.priorSearchedAt,
          coverageConfidence: evaluation.coverageConfidence,
          guidance: evaluation.guidance,
        },
      });
    }

    if (evaluation.decision === "retry_after") {
      return await storeSearchReceipt(ctx, {
        owner,
        principal,
        grantId,
        operationId,
        toolName: "family_history_reserve_search",
        requestHash,
        reportedModel,
        detail: `Search reservation deferred (${evaluation.priorOutcome}) for ${fp.canonical.site}`,
        result: {
          status: "retry_after",
          fingerprint: fp.fingerprint,
          revision: existing?.revision ?? 0,
          priorAttemptId: evaluation.priorAttemptId,
          priorOutcome: evaluation.priorOutcome,
          retryAfter: evaluation.retryAfter,
          ...(evaluation.retryReason ? { retryReason: evaluation.retryReason } : {}),
          guidance: evaluation.guidance,
        },
      });
    }

    // Acquire atomic lease (creating or updating the single owner + fingerprint row).
    const nextRevision = (existing?.revision ?? 0) + 1;
    const leaseId = makeLeaseId(operationId, nextRevision, now);
    const leaseExpiresAt = now + requestedTtlMs;
    const normalizedGrantId = grantId ? (ctx.db.normalizeId("mcpGrants", grantId) ?? undefined) : undefined;

    if (existing) {
      await ctx.db.patch(existing._id, {
        revision: nextRevision,
        status: "active",
        leaseId,
        leaseOwnerClientId: principal.clientId,
        leaseGrantId: normalizedGrantId,
        leaseOperationId: operationId,
        leaseAcquiredAt: now,
        leaseExpiresAt,
        repeatReason,
        coveredPersonIds: resolvedSubject.coveredPersonIds,
        // Preserve latestSourceStability of any previously recorded attempt until a new attempt commits.
        ...(!existing.latestAttemptId ? { sourceStability: fp.sourceStability } : {}),
        ...(evaluation.recoveredExpiredLease
          ? {
              expiredLeaseCount: (existing.expiredLeaseCount ?? 0) + 1,
              lastExpiredAt: existing.leaseExpiresAt ?? now,
            }
          : {}),
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("searchReservations", {
        vaultOwnerId: owner,
        fingerprint: fp.fingerprint,
        fingerprintVersion: fp.fingerprintVersion,
        revision: nextRevision,
        status: "active",
        leaseId,
        leaseOwnerClientId: principal.clientId,
        leaseGrantId: normalizedGrantId,
        leaseOperationId: operationId,
        leaseAcquiredAt: now,
        leaseExpiresAt,
        repeatReason,
        subjectKind: resolvedSubject.subjectKind,
        personId: resolvedSubject.personId,
        lineId: resolvedSubject.lineId,
        membershipRevision: resolvedSubject.membershipRevision,
        coveredPersonIds: resolvedSubject.coveredPersonIds,
        site: fp.canonical.site,
        question: fp.canonical.question,
        sourceStability: fp.sourceStability,
        updatedAt: now,
      });
    }

    return await storeSearchReceipt(ctx, {
      owner,
      principal,
      grantId,
      operationId,
      toolName: "family_history_reserve_search",
      requestHash,
      reportedModel,
      detail: `Reserved search lease for ${fp.canonical.site}`,
      result: {
        status: "proceed",
        fingerprint: fp.fingerprint,
        fingerprintVersion: fp.fingerprintVersion,
        sourceStability: fp.sourceStability,
        leaseId,
        revision: nextRevision,
        leaseExpiresAt,
        leaseExpiresAtIso: new Date(leaseExpiresAt).toISOString(),
        ...(evaluation.priorAttemptId ? { priorAttemptId: evaluation.priorAttemptId } : {}),
        ...(evaluation.priorOutcome ? { priorOutcome: evaluation.priorOutcome } : {}),
        ...(evaluation.resumeFromPage !== undefined ? { resumeFromPage: evaluation.resumeFromPage } : {}),
        ...(evaluation.recoveredExpiredLease ? { recoveredExpiredLease: true } : {}),
        ...(evaluation.staleReason ? { staleReason: evaluation.staleReason } : {}),
        guidance: evaluation.guidance,
      },
    });
  },
});

/**
 * 4. family_history_record_search
 * Atomically commits immutable attempt, subject indexes, indexed counters,
 * bidirectional finding link, and lease release.
 */
export const recordSearch = internalMutation({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    operationId: v.string(),
    requestHash: v.string(),
    reportedModel: v.optional(v.string()),
    input: v.any(),
  },
  handler: async (ctx, { principal, grantId, operationId, requestHash, reportedModel, input }) => {
    const owner = ownerFromPrincipal(principal);
    const grant = await assertGrantPermits(ctx, {
      owner,
      principal,
      grantId,
      toolName: "family_history_record_search",
      input,
    });

    const replayed = await replaySearchReceipt(
      ctx,
      owner,
      operationId,
      "family_history_record_search",
      requestHash,
      grant,
    );
    if (replayed) return replayed;

    const resolvedSubject = await resolveSubjectAndMembers(ctx, owner, grant?.boundary, input.subject);
    const s = input.search ?? input;
    const r = input.result ?? input;
    const spec: SearchSpecification = {
      subject:
        resolvedSubject.subjectKind === "person"
          ? { kind: "person", personId: String(resolvedSubject.personId!) }
          : {
              kind: "line",
              lineId: String(resolvedSubject.lineId!),
              membershipRevision: resolvedSubject.membershipRevision!,
              ...(resolvedSubject.isExplicitSubset
                ? { coveredPersonIds: resolvedSubject.coveredPersonIds.map(String) }
                : {}),
            },
      question: s.question,
      site: s.site ?? s.repository,
      archive: s.archive,
      collectionId: s.collectionId,
      catalogId: s.catalogId,
      title: s.title,
      author: s.author,
      edition: s.edition,
      publicationYear: s.publicationYear,
      volume: s.volume,
      shelfmark: s.shelfmark,
      url: s.url,
      query: s.query,
      variants: s.variants,
      filters: s.filters,
      place: s.place,
      eventYears: s.eventYears,
      searchMethod: s.searchMethod,
      indexVersion: s.indexVersion,
      range: s.range,
      sourceStability: s.sourceStability,
    };

    let fp: Awaited<ReturnType<typeof computeSearchFingerprint>>;
    try {
      fp = await computeSearchFingerprint(spec);
    } catch (err) {
      machineError(
        "VALIDATION_ERROR",
        err instanceof Error ? err.message : "Invalid search specification.",
        "Fix the search specification and retry.",
      );
    }

    const reservation = await ctx.db
      .query("searchReservations")
      .withIndex("by_owner_fingerprint", (q) => q.eq("vaultOwnerId", owner).eq("fingerprint", fp.fingerprint))
      .unique();

    if (!reservation) {
      machineError(
        "STALE_VERSION",
        "No matching search reservation was found for this search specification.",
        "Call family_history_reserve_search first and pass the returned leaseId and revision.",
      );
    }

    const now = Date.now();
    const expectedRevision = input.expectedRevision;
    const leaseId = cleanText(input.leaseId, "leaseId", 160, true)!;
    const normalizedGrantId = grantId ? (ctx.db.normalizeId("mcpGrants", grantId) ?? undefined) : undefined;
    if (
      reservation.revision !== expectedRevision ||
      reservation.status !== "active" ||
      reservation.leaseId !== leaseId
    ) {
      machineError(
        "STALE_VERSION",
        "The search lease is stale, expired, or no longer active.",
        "Re-check coverage or acquire a fresh lease via family_history_reserve_search.",
      );
    }
    if (
      reservation.leaseOwnerClientId !== principal.clientId ||
      (reservation.leaseGrantId && normalizedGrantId && reservation.leaseGrantId !== normalizedGrantId)
    ) {
      machineError(
        "FORBIDDEN",
        "This search lease belongs to a different connection.",
        "Acquire your own lease via family_history_reserve_search.",
      );
    }
    if (reservation.leaseExpiresAt !== undefined && reservation.leaseExpiresAt <= now) {
      machineError(
        "STALE_VERSION",
        "The search lease expired before recording completed.",
        "Reserve the search again via family_history_reserve_search to recover the expired lease.",
      );
    }

    // Resolve the exact covered subjects actually inspected (never credit untouched line members).
    let actualCoveredPersonIds = resolvedSubject.coveredPersonIds;
    if (Array.isArray(r.coveredPersonIds)) {
      if (r.coveredPersonIds.length === 0) {
        machineError(
          "VALIDATION_ERROR",
          "result.coveredPersonIds must include at least one covered person when provided.",
          "Provide the person IDs actually inspected during this search.",
        );
      }
      const allowedSet = new Set(resolvedSubject.coveredPersonIds.map(String));
      const deduped: Id<"persons">[] = [];
      const seen = new Set<string>();
      for (const rawPid of r.coveredPersonIds) {
        const normalized = ctx.db.normalizeId("persons", String(rawPid));
        if (!normalized || !allowedSet.has(String(normalized))) {
          machineError(
            "VALIDATION_ERROR",
            `result.coveredPersonIds contains a person (${String(rawPid)}) outside the reserved subject membership.`,
            "Only include person IDs from the reserved subject or frozen line membership.",
          );
        }
        if (!seen.has(String(normalized))) {
          seen.add(String(normalized));
          deduped.push(normalized);
        }
      }
      deduped.sort((a, b) => String(a).localeCompare(String(b)));
      assertAllPersonsWithinBoundary(grant?.boundary, deduped);
      actualCoveredPersonIds = deduped;
    }

    // If a full-line reservation only inspected a strict subset of its reserved members, treat as incomplete!
    const hasUncoveredLineMembers =
      resolvedSubject.subjectKind === "line" &&
      actualCoveredPersonIds.length < resolvedSubject.coveredPersonIds.length;

    let parsedDate: ReturnType<typeof parseSearchedAtWithOffset>;
    try {
      parsedDate = parseSearchedAtWithOffset(r.searchedAt);
    } catch (err) {
      machineError(
        "VALIDATION_ERROR",
        err instanceof Error ? err.message : "Invalid searchedAt timestamp.",
        "Pass an ISO-8601 timestamp with timezone offset (e.g. 2026-12-15T12:00:00-07:00).",
      );
    }

    // Validate optional linked references.
    let taskId: Id<"researchTasks"> | undefined;
    if (r.taskId) {
      const task = await owned(ctx, "researchTasks", r.taskId, owner, "Research task");
      if (grant?.boundary.kind === "selected_people" && (!task.personId || !allPersonsWithinBoundary(grant.boundary, [task.personId]))) {
        throwOutsideGrantBoundary();
      }
      taskId = task._id;
    }

    let findingId: Id<"researchLog"> | undefined;
    let existingFindingDoc: Doc<"researchLog"> | undefined;
    if (r.findingId) {
      const finding = await owned(ctx, "researchLog", r.findingId, owner, "Research finding");
      if (
        grant?.boundary.kind === "selected_people" &&
        (finding.entityType !== "person" || !finding.entityId || !allPersonsWithinBoundary(grant.boundary, [String(finding.entityId)]))
      ) {
        throwOutsideGrantBoundary();
      }
      findingId = finding._id;
      existingFindingDoc = finding;
    }

    let supersededAttemptId: Id<"searchAttempts"> | undefined;
    if (r.supersededAttemptId) {
      const prior = await owned(ctx, "searchAttempts", r.supersededAttemptId, owner, "Superseded search attempt");
      assertAllPersonsWithinBoundary(grant?.boundary, prior.coveredPersonIds);
      supersededAttemptId = prior._id;
    }

    const supportingSourceIds: Id<"sources">[] = [];
    for (const sid of Array.isArray(r.supportingSourceIds) ? r.supportingSourceIds : []) {
      const src = await owned(ctx, "sources", sid, owner, "Supporting source");
      supportingSourceIds.push(src._id);
    }

    const supportingCitationIds: Id<"citations">[] = [];
    for (const cid of Array.isArray(r.supportingCitationIds) ? r.supportingCitationIds : []) {
      const cit = await owned(ctx, "citations", cid, owner, "Supporting citation");
      supportingCitationIds.push(cit._id);
    }

    const outcome = r.outcome as Doc<"searchAttempts">["outcome"];
    const summary = cleanText(r.summary, "summary", 1_000, true)!;
    const coverageConfidenceBasis = cleanText(r.coverageConfidenceBasis, "coverageConfidenceBasis", 1_000, true)!;
    const matchConfidenceBasis = cleanText(r.matchConfidenceBasis, "matchConfidenceBasis", 1_000);
    const retryAfter = cleanText(r.retryAfter, "retryAfter", 64);
    const retryReason = cleanText(r.retryReason, "retryReason", 500);

    const resumingPriorPartial =
      reservation.latestCompleteness === "partial" || reservation.latestOutcome === "partial";

    let normalizedResult: ReturnType<typeof validateAndNormalizeSearchResult>;
    try {
      normalizedResult = validateAndNormalizeSearchResult({
        outcome,
        completeness: r.completeness,
        range: fp.canonical.range,
        inspectedCount: r.inspectedCount,
        inspectedStart: r.inspectedStart,
        inspectedEnd: r.inspectedEnd,
        nextPage: r.nextPage,
        coverageConfidence: r.coverageConfidence,
        matchConfidence: r.matchConfidence,
        retryAfter,
        hasUncoveredLineMembers,
        priorInspectedEnd: resumingPriorPartial ? reservation.latestInspectedEnd : undefined,
        priorNextPage: resumingPriorPartial ? reservation.latestNextPage : undefined,
      });
    } catch (err) {
      machineError(
        "VALIDATION_ERROR",
        err instanceof Error ? err.message : "Invalid search result coverage or completeness.",
        "Ensure completeness, inspected range, nextPage, and confidence fields are consistent.",
      );
    }

    const { completeness, nextPage, effectiveInspectedEnd } = normalizedResult;

    // 1. Insert immutable append-only searchAttempt row.
    const attemptId = await ctx.db.insert("searchAttempts", {
      vaultOwnerId: owner,
      fingerprint: fp.fingerprint,
      fingerprintVersion: fp.fingerprintVersion,
      subjectKind: resolvedSubject.subjectKind,
      personId: resolvedSubject.personId,
      lineId: resolvedSubject.lineId,
      membershipRevision: resolvedSubject.membershipRevision,
      coveredPersonIds: actualCoveredPersonIds,
      taskId,
      findingId,
      question: fp.canonical.question,
      site: fp.canonical.site,
      archive: fp.canonical.archive,
      collectionId: fp.canonical.collectionId,
      catalogId: fp.canonical.catalogId,
      title: fp.canonical.title,
      author: fp.canonical.author,
      edition: fp.canonical.edition,
      publicationYear: fp.canonical.publicationYear,
      volume: fp.canonical.volume,
      shelfmark: fp.canonical.shelfmark,
      canonicalUrl: fp.canonicalUrl,
      sourceStability: fp.sourceStability,
      rangeKind: fp.canonical.range?.kind,
      rangeStart: fp.canonical.range?.start,
      rangeEnd: fp.canonical.range?.end,
      rangeTotal: fp.canonical.range?.total,
      query: fp.safeQuery,
      variants: fp.canonical.variants,
      filters: fp.canonical.filters,
      place: fp.canonical.place,
      eventYearFrom: fp.canonical.eventYears?.from,
      eventYearTo: fp.canonical.eventYears?.to,
      searchMethod: fp.canonical.searchMethod,
      indexVersion: fp.canonical.indexVersion,
      searchedAt: parsedDate.searchedAt,
      searchedAtMs: parsedDate.searchedAtMs,
      timezoneOffset: parsedDate.timezoneOffset,
      serverReceivedAt: now,
      actorKind: "chosen_ai",
      actorId: principal.clientId,
      clientId: principal.clientId,
      grantId: normalizedGrantId,
      operationId,
      modelHint: modelLabel(r.modelHint ?? reportedModel),
      outcome,
      inspectedCount: r.inspectedCount,
      inspectedStart: r.inspectedStart,
      inspectedEnd: r.inspectedEnd,
      completeness,
      nextPage,
      summary,
      supportingSourceIds: supportingSourceIds.length > 0 ? supportingSourceIds : undefined,
      supportingCitationIds: supportingCitationIds.length > 0 ? supportingCitationIds : undefined,
      contradictions: Array.isArray(r.contradictions) && r.contradictions.length > 0 ? r.contradictions : undefined,
      coverageConfidence: r.coverageConfidence,
      coverageConfidenceBasis,
      matchConfidence: r.matchConfidence,
      matchConfidenceBasis,
      retryAfter,
      retryReason,
      repeatReason: reservation.repeatReason,
      supersededAttemptId,
      restrictedDetails: r.restrictedDetails === true ? true : undefined,
      privateThirdPartyNames:
        Array.isArray(r.privateThirdPartyNames) && r.privateThirdPartyNames.length > 0
          ? r.privateThirdPartyNames
          : undefined,
    });

    // 2. Insert subject-level lookup index rows ONLY for actually covered subjects + update indexed counters atomically.
    const isMultiPerson = actualCoveredPersonIds.length > 1;
    const redactedSubjectQuestion = redactPrivateThirdParties(fp.canonical.question, r.privateThirdPartyNames);
    for (const pid of actualCoveredPersonIds) {
      await ctx.db.insert("attemptSubjects", {
        vaultOwnerId: owner,
        personId: pid,
        attemptId,
        lineId: resolvedSubject.lineId,
        coveredPersonIds: actualCoveredPersonIds,
        isMultiPerson,
        question: redactedSubjectQuestion,
        site: fp.canonical.site,
        outcome,
        fingerprint: fp.fingerprint,
        searchedAtMs: parsedDate.searchedAtMs,
      });
    }
    await incrementSearchCoverageCounters(
      ctx,
      owner,
      {
        site: fp.canonical.site,
        outcome,
        lineId: resolvedSubject.lineId,
        membershipRevision: resolvedSubject.membershipRevision,
        coveredPersonIds: actualCoveredPersonIds,
      },
      now,
    );

    // 3. Maintain bidirectional finding link atomically (never including raw query text in researchLog!).
    const attemptRef = `searchAttempt:${String(attemptId)}`;
    if (existingFindingDoc) {
      const currentRefs = existingFindingDoc.outputRefs ?? [];
      if (!currentRefs.includes(attemptRef)) {
        await ctx.db.patch(existingFindingDoc._id, {
          outputRefs: [...currentRefs, attemptRef],
          updatedAt: now,
        });
      }
    } else if (!findingId && r.createFinding === true) {
      const safeFindingSummary = redactPrivateThirdParties(summary, r.privateThirdPartyNames);
      const targetEntityType =
        resolvedSubject.subjectKind === "person" || actualCoveredPersonIds.length === 1 ? "person" : "other";
      const targetEntityId =
        targetEntityType === "person"
          ? resolvedSubject.personId ?? actualCoveredPersonIds[0]!
          : String(resolvedSubject.lineId!);

      findingId = await ctx.db.insert("researchLog", {
        vaultOwnerId: owner,
        entityType: targetEntityType,
        entityId: targetEntityId,
        activityType: "tier3_deep_research",
        status:
          outcome === "partial" || completeness === "partial"
            ? "in_progress"
            : outcome === "paywalled" || outcome === "unavailable" || outcome === "error"
              ? "blocked"
              : "done",
        summary: safeFindingSummary,
        outputRefs: [attemptRef],
        model: modelLabel(r.modelHint ?? reportedModel),
        creationProvenance: {
          actorKind: "chosen_ai",
          actorId: principal.clientId,
          method: "mcp",
          evidenceStatus: supportingSourceIds.length > 0 || supportingCitationIds.length > 0 ? "source_linked" : "unsourced",
          operationId,
          recordedAt: now,
        },
        createdAt: now,
        updatedAt: now,
        completedAt: (outcome === "found" || outcome === "not_found") && completeness === "complete" ? now : undefined,
      });
      // Atomically persist reverse link on the newly created searchAttempt in the same transaction.
      await ctx.db.patch(attemptId, { findingId });
    }

    // 4. Release lease and keep compact latest-result projection strictly consistent with the recorded attempt.
    const nextRevision = reservation.revision + 1;
    await ctx.db.patch(reservation._id, {
      revision: nextRevision,
      status: "completed",
      leaseId: undefined,
      leaseOwnerClientId: undefined,
      leaseGrantId: undefined,
      leaseOperationId: undefined,
      leaseAcquiredAt: undefined,
      leaseExpiresAt: undefined,
      repeatReason: undefined,
      coveredPersonIds: actualCoveredPersonIds,
      sourceStability: fp.sourceStability,
      latestAttemptId: attemptId,
      latestOutcome: outcome,
      latestCompleteness: completeness,
      latestSourceStability: fp.sourceStability,
      latestNextPage: nextPage,
      // Store ONLY the contiguous frontier — never fall back to raw r.inspectedEnd when a start gap exists!
      latestInspectedEnd: effectiveInspectedEnd,
      latestRangeEnd: fp.canonical.range?.end,
      latestRangeTotal: fp.canonical.range?.total,
      latestSearchedAt: parsedDate.searchedAt,
      latestSearchedAtMs: parsedDate.searchedAtMs,
      latestCoverageConfidence: r.coverageConfidence,
      latestRetryAfter: retryAfter,
      latestRetryReason: retryReason ? redactPrivateThirdParties(retryReason, r.privateThirdPartyNames) : undefined,
      latestRestrictedDetails: r.restrictedDetails === true,
      updatedAt: now,
    });

    const nextAction =
      outcome === "partial" || completeness === "partial"
        ? nextPage !== undefined
          ? `resume_from_page_${nextPage}`
          : "resume_partial_search"
        : outcome === "paywalled" || outcome === "unavailable" || outcome === "error"
          ? retryAfter
            ? `retry_after_${retryAfter}`
            : "retry_when_available"
          : completeness === "unknown"
            ? "verify_incomplete_coverage"
            : "coverage_recorded";

    return await storeSearchReceipt(ctx, {
      owner,
      principal,
      grantId,
      operationId,
      toolName: "family_history_record_search",
      requestHash,
      reportedModel,
      detail: `Recorded ${outcome} search attempt on ${fp.canonical.site}`,
      result: {
        attemptId: String(attemptId),
        ...(findingId ? { findingId: String(findingId) } : {}),
        fingerprint: fp.fingerprint,
        revision: nextRevision,
        outcome,
        completeness,
        ...(nextPage !== undefined ? { nextPage } : {}),
        nextAction,
      },
    });
  },
});

/* ----------------------------------------------------- legacy negativeSearch backfill */

/**
 * Idempotently backfill one legacy `researchLog.negativeSearch` row into the
 * private search coverage ledger:
 * - Preserves the original `researchLog` row and its `_id` untouched (`findingId`).
 * - Treats undocumented legacy scope as incomplete (`completeness: "partial"` for
 *   `not_found`, `"unknown"` for `paywalled`/`unavailable`) so it is NEVER
 *   auto-skipped as complete coverage.
 * - Safe to run repeatedly (idempotent via `operationId = "legacy_backfill:<id>"`).
 */
export async function backfillLegacyNegativeSearchRow(
  ctx: Pick<MutationCtx, "db">,
  row: Doc<"researchLog">,
): Promise<{ status: "backfilled"; attemptId: Id<"searchAttempts"> } | { status: "skipped"; reason: string }> {
  if (!row.vaultOwnerId || row.archivedAt !== undefined || !row.negativeSearch) {
    return { status: "skipped", reason: "not_eligible" };
  }
  if (row.entityType !== "person" || !row.entityId) {
    return { status: "skipped", reason: "non_person_entity" };
  }
  const owner = row.vaultOwnerId;
  const personId = ctx.db.normalizeId("persons", String(row.entityId));
  if (!personId) {
    return { status: "skipped", reason: "invalid_person_id" };
  }
  const person = await ctx.db.get(personId);
  if (!person || person.vaultOwnerId !== owner) {
    return { status: "skipped", reason: "person_not_owned" };
  }

  const operationId = `legacy_backfill:${String(row._id)}`;
  const existingByOp = await ctx.db
    .query("searchAttempts")
    .withIndex("by_owner_operation", (q) => q.eq("vaultOwnerId", owner).eq("operationId", operationId))
    .unique();
  if (existingByOp) {
    return { status: "skipped", reason: "already_backfilled" };
  }
  if (row.outputRefs?.some((ref) => ref.startsWith("searchAttempt:"))) {
    return { status: "skipped", reason: "already_linked" };
  }
  const existingByFinding = await ctx.db
    .query("searchAttempts")
    .withIndex("by_owner_finding", (q) => q.eq("vaultOwnerId", owner).eq("findingId", row._id))
    .first();
  if (existingByFinding) {
    return { status: "skipped", reason: "already_linked" };
  }

  const neg = row.negativeSearch;
  const siteRaw = neg.searchedTarget.replace(/\r\n/g, "\n").trim().slice(0, 200) || "legacy_repository";
  const questionRaw = row.summary.replace(/\r\n/g, "\n").trim().slice(0, 500) || "Legacy negative search";
  let safeQuery: string | undefined;
  if (neg.queryUsed) {
    try {
      safeQuery = sanitizeSearchQuery(neg.queryUsed.slice(0, 1_000));
    } catch {
      safeQuery = undefined;
    }
  }

  const outcome = neg.resultKind;
  const completeness: Doc<"searchAttempts">["completeness"] =
    outcome === "not_found" ? "partial" : "unknown";
  const searchedAtMs = row.completedAt ?? row.updatedAt ?? row.createdAt;
  const searchedAt = new Date(searchedAtMs).toISOString();
  const retryAfter =
    neg.retryAfter && Number.isFinite(Date.parse(neg.retryAfter.trim()))
      ? neg.retryAfter.trim().slice(0, 64)
      : undefined;
  const now = Date.now();

  const fp = await computeSearchFingerprint({
    subject: { kind: "person", personId: String(personId) },
    question: questionRaw,
    site: siteRaw,
    query: safeQuery,
    searchMethod: "other",
    sourceStability: "mutable_index",
  });

  const attemptId = await ctx.db.insert("searchAttempts", {
    vaultOwnerId: owner,
    fingerprint: fp.fingerprint,
    fingerprintVersion: fp.fingerprintVersion,
    subjectKind: "person",
    personId,
    coveredPersonIds: [personId],
    findingId: row._id,
    question: fp.canonical.question,
    site: fp.canonical.site,
    canonicalUrl: fp.canonicalUrl,
    sourceStability: fp.sourceStability,
    query: fp.safeQuery,
    searchMethod: fp.canonical.searchMethod,
    searchedAt,
    searchedAtMs,
    timezoneOffset: "Z",
    serverReceivedAt: now,
    actorKind: row.creationProvenance?.actorKind ?? "system",
    actorId: row.creationProvenance?.actorId ?? "legacy_backfill",
    operationId,
    modelHint: modelLabel(row.model),
    outcome,
    completeness,
    summary: row.summary.replace(/\r\n/g, "\n").trim().slice(0, 1_000) || "Legacy negative search",
    coverageConfidence: outcome === "not_found" ? 3 : 1,
    coverageConfidenceBasis:
      "Backfilled from legacy researchLog.negativeSearch; original inspected scope was undocumented and is treated as incomplete.",
    retryAfter,
  });

  await ctx.db.insert("attemptSubjects", {
    vaultOwnerId: owner,
    personId,
    attemptId,
    coveredPersonIds: [personId],
    isMultiPerson: false,
    question: fp.canonical.question,
    site: fp.canonical.site,
    outcome,
    fingerprint: fp.fingerprint,
    searchedAtMs,
  });

  await incrementSearchCoverageCounters(
    ctx,
    owner,
    {
      site: fp.canonical.site,
      outcome,
      coveredPersonIds: [personId],
    },
    now,
  );

  // Populate compact latest projection only if no active unexpired lease or newer attempt exists.
  const existingReservation = await ctx.db
    .query("searchReservations")
    .withIndex("by_owner_fingerprint", (q) => q.eq("vaultOwnerId", owner).eq("fingerprint", fp.fingerprint))
    .unique();

  if (!existingReservation) {
    await ctx.db.insert("searchReservations", {
      vaultOwnerId: owner,
      fingerprint: fp.fingerprint,
      fingerprintVersion: fp.fingerprintVersion,
      revision: 1,
      status: "completed",
      subjectKind: "person",
      personId,
      coveredPersonIds: [personId],
      site: fp.canonical.site,
      question: fp.canonical.question,
      sourceStability: fp.sourceStability,
      latestAttemptId: attemptId,
      latestOutcome: outcome,
      latestCompleteness: completeness,
      latestSourceStability: fp.sourceStability,
      latestSearchedAt: searchedAt,
      latestSearchedAtMs: searchedAtMs,
      latestCoverageConfidence: outcome === "not_found" ? 3 : 1,
      latestRetryAfter: retryAfter,
      updatedAt: now,
    });
  } else {
    const hasActiveLease =
      existingReservation.status === "active" &&
      existingReservation.leaseExpiresAt !== undefined &&
      existingReservation.leaseExpiresAt > now;
    const isNewerThanLatest =
      existingReservation.latestSearchedAtMs === undefined ||
      searchedAtMs > existingReservation.latestSearchedAtMs;
    if (!hasActiveLease && isNewerThanLatest) {
      await ctx.db.patch(existingReservation._id, {
        latestAttemptId: attemptId,
        latestOutcome: outcome,
        latestCompleteness: completeness,
        latestSourceStability: fp.sourceStability,
        sourceStability: fp.sourceStability,
        latestSearchedAt: searchedAt,
        latestSearchedAtMs: searchedAtMs,
        latestCoverageConfidence: outcome === "not_found" ? 3 : 1,
        latestRetryAfter: retryAfter,
        updatedAt: now,
      });
    }
  }

  return { status: "backfilled", attemptId };
}

/**
 * Bounded, restartable, idempotent migration step for legacy `researchLog.negativeSearch`
 * rows. Pass `vaultOwnerId` to backfill a single vault, or omit to advance the
 * fleet-wide progress cursor stored in `searchBuildState`.
 */
export const backfillLegacyNegativeSearchesStep = internalMutation({
  args: {
    vaultOwnerId: v.optional(v.string()),
    cursor: v.optional(v.union(v.string(), v.null())),
    numItems: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const numItems = Math.min(200, Math.max(1, Math.floor(args.numItems ?? 100)));

    if (args.vaultOwnerId) {
      const owner = args.vaultOwnerId;
      const page = await ctx.db
        .query("researchLog")
        .withIndex("by_owner", (q) => q.eq("vaultOwnerId", owner))
        .paginate({ cursor: args.cursor ?? null, numItems, maximumBytesRead: 1_000_000 });

      let backfilled = 0;
      let skipped = 0;
      for (const row of page.page) {
        const res = await backfillLegacyNegativeSearchRow(ctx, row);
        if (res.status === "backfilled") backfilled += 1;
        else skipped += 1;
      }

      return {
        scanned: page.page.length,
        backfilled,
        skipped,
        isDone: page.isDone,
        continueCursor: page.isDone ? null : page.continueCursor,
      };
    }

    const state = await ctx.db
      .query("searchBuildState")
      .withIndex("by_table", (q) => q.eq("table", LEGACY_BACKFILL_STATE_KEY))
      .unique();
    if (state?.complete && args.cursor === undefined) {
      return { scanned: 0, backfilled: 0, skipped: 0, isDone: true, continueCursor: null };
    }

    const cursor = args.cursor !== undefined ? args.cursor : (state?.cursor ?? null);
    const page = await ctx.db
      .query("researchLog")
      .paginate({ cursor, numItems, maximumBytesRead: 1_000_000 });

    let backfilled = 0;
    let skipped = 0;
    for (const row of page.page) {
      const res = await backfillLegacyNegativeSearchRow(ctx, row);
      if (res.status === "backfilled") backfilled += 1;
      else skipped += 1;
    }

    const nextState = {
      table: LEGACY_BACKFILL_STATE_KEY,
      cursor: page.continueCursor,
      complete: page.isDone,
    };
    if (state) await ctx.db.patch(state._id, nextState);
    else await ctx.db.insert("searchBuildState", nextState);

    return {
      scanned: page.page.length,
      backfilled,
      skipped,
      isDone: page.isDone,
      continueCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/**
 * Restartable bounded runner for the legacy `researchLog.negativeSearch` backfill.
 */
export const runLegacyNegativeSearchBackfill = internalAction({
  args: {
    vaultOwnerId: v.optional(v.string()),
    numItems: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ complete: boolean; totalScanned: number; totalBackfilled: number; totalSkipped: number }> => {
    const deadline = Date.now() + 2 * 60 * 1000;
    let cursor: string | null | undefined = args.vaultOwnerId ? null : undefined;
    let totalScanned = 0;
    let totalBackfilled = 0;
    let totalSkipped = 0;

    for (let i = 0; i < 10_000; i += 1) {
      if (Date.now() >= deadline) {
        return { complete: false, totalScanned, totalBackfilled, totalSkipped };
      }
      const step: {
        scanned: number;
        backfilled: number;
        skipped: number;
        isDone: boolean;
        continueCursor: string | null;
      } = await ctx.runMutation(internal.searchCoverage.backfillLegacyNegativeSearchesStep, {
        ...(args.vaultOwnerId ? { vaultOwnerId: args.vaultOwnerId } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
        ...(args.numItems !== undefined ? { numItems: args.numItems } : {}),
      });
      totalScanned += step.scanned;
      totalBackfilled += step.backfilled;
      totalSkipped += step.skipped;
      if (step.isDone) {
        return { complete: true, totalScanned, totalBackfilled, totalSkipped };
      }
      cursor = step.continueCursor;
    }

    return { complete: false, totalScanned, totalBackfilled, totalSkipped };
  },
});
