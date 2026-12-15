/* eslint-disable @typescript-eslint/no-explicit-any -- Internal inputs are validated by the public MCP Zod schemas before dispatch. */
import { v } from "convex/values";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./searchServer";
import { internalMutation, internalQuery } from "./searchServer";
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
  parseSearchedAtWithOffset,
  redactPrivateThirdParties,
  SEARCH_COVERAGE_DEFAULT_LIMIT,
  SEARCH_COVERAGE_MAX_LIMIT,
  type LatestAttemptProjection,
  type SearchSpecification,
} from "../lib/mcp/searchCoverage";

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

async function resolveSubjectAndMembers(
  ctx: QueryCtx | MutationCtx,
  owner: string,
  boundary: Doc<"mcpGrants">["boundary"] | undefined,
  subject: { kind: "person"; personId: string } | { kind: "line"; lineId: string; membershipRevision?: number },
): Promise<{
  subjectKind: "person" | "line";
  personId?: Id<"persons">;
  lineId?: Id<"researchLines">;
  membershipRevision?: number;
  coveredPersonIds: Id<"persons">[];
}> {
  if (subject.kind === "person") {
    assertAllPersonsWithinBoundary(boundary, [subject.personId]);
    const person = await owned(ctx, "persons", subject.personId, owner, "Person");
    return {
      subjectKind: "person",
      personId: person._id,
      coveredPersonIds: [person._id],
    };
  }

  const line = await owned(ctx, "researchLines", subject.lineId, owner, "Research line");
  const revision = subject.membershipRevision ?? line.membershipRevision;
  if (revision <= 0 || revision > line.membershipRevision) {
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
  const coveredPersonIds = [...new Set(members.map((m) => m.personId))];
  // Deny mixed-scope lines: every member must be inside the current grant boundary.
  assertAllPersonsWithinBoundary(boundary, coveredPersonIds);
  for (const pid of coveredPersonIds) {
    await owned(ctx, "persons", String(pid), owner, "Line member person");
  }
  return {
    subjectKind: "line",
    lineId: line._id,
    membershipRevision: revision,
    coveredPersonIds,
  };
}

function reservationToLatestProjection(row: Doc<"searchReservations">): LatestAttemptProjection | null {
  if (!row.latestAttemptId || !row.latestOutcome || !row.latestCompleteness || !row.latestSearchedAt || row.latestSearchedAtMs === undefined) {
    return null;
  }
  return {
    attemptId: String(row.latestAttemptId),
    outcome: row.latestOutcome,
    completeness: row.latestCompleteness,
    searchedAt: row.latestSearchedAt,
    searchedAtMs: row.latestSearchedAtMs,
    sourceStability: row.sourceStability,
    coverageConfidence: row.latestCoverageConfidence ?? 1,
    ...(row.latestNextPage !== undefined ? { nextPage: row.latestNextPage } : {}),
    ...(row.latestInspectedEnd !== undefined ? { inspectedEnd: row.latestInspectedEnd } : {}),
    ...(row.latestRetryAfter ? { retryAfter: row.latestRetryAfter } : {}),
    ...(row.latestRetryReason ? { retryReason: row.latestRetryReason } : {}),
  };
}

function attemptToLatestProjection(row: Doc<"searchAttempts">): LatestAttemptProjection {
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
    ...(row.retryAfter ? { retryAfter: row.retryAfter } : {}),
    ...(row.retryReason ? { retryReason: row.retryReason } : {}),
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

/**
 * 1. family_history_search_coverage
 * Server-side filtered, scope-bound paginated coverage query + independent point lookup.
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
    const siteFilter = typeof input?.repository === "string" && input.repository.trim()
      ? input.repository.trim().toLowerCase()
      : typeof input?.site === "string" && input.site.trim()
        ? input.site.trim().toLowerCase()
        : undefined;
    const outcomeFilter = typeof input?.outcome === "string" ? input.outcome : undefined;
    const questionFilter = typeof input?.question === "string" && input.question.trim()
      ? input.question.trim().toLowerCase()
      : undefined;
    const fromMs = typeof input?.fromDate === "string" && input.fromDate.trim() ? Date.parse(input.fromDate.trim()) : undefined;
    const toMs = typeof input?.toDate === "string" && input.toDate.trim() ? Date.parse(input.toDate.trim()) : undefined;
    if (fromMs !== undefined && !Number.isFinite(fromMs)) {
      machineError("VALIDATION_ERROR", "fromDate must be a valid ISO date or datetime.", "Use YYYY-MM-DD or ISO-8601 datetime.");
    }
    if (toMs !== undefined && !Number.isFinite(toMs)) {
      machineError("VALIDATION_ERROR", "toDate must be a valid ISO date or datetime.", "Use YYYY-MM-DD or ISO-8601 datetime.");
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

    let offset = 0;
    if (typeof input?.cursor === "string" && input.cursor.trim()) {
      try {
        offset = decodeCoverageCursor(input.cursor.trim(), scopeHash);
      } catch (err) {
        machineError(
          "VALIDATION_ERROR",
          err instanceof Error ? err.message : "Invalid cursor.",
          "Start a new search_coverage call without cursor when changing filters or scope.",
        );
      }
    }

    // Collect candidate attempts via indexed queries.
    let candidates: Doc<"searchAttempts">[] = [];
    if (personIdRaw) {
      assertAllPersonsWithinBoundary(boundary, [personIdRaw]);
      const person = await owned(ctx, "persons", personIdRaw, owner, "Person");
      const subjectRows = siteFilter
        ? await ctx.db
            .query("attemptSubjects")
            .withIndex("by_owner_person_site_searched", (q) =>
              q.eq("vaultOwnerId", owner).eq("personId", person._id).eq("site", siteFilter),
            )
            .order("desc")
            .collect()
        : outcomeFilter
          ? await ctx.db
              .query("attemptSubjects")
              .withIndex("by_owner_person_outcome_searched", (q) =>
                q.eq("vaultOwnerId", owner).eq("personId", person._id).eq("outcome", outcomeFilter as Doc<"searchAttempts">["outcome"]),
              )
              .order("desc")
              .collect()
          : await ctx.db
              .query("attemptSubjects")
              .withIndex("by_owner_person_searched", (q) =>
                q.eq("vaultOwnerId", owner).eq("personId", person._id),
              )
              .order("desc")
              .collect();

      const docs = await Promise.all(subjectRows.map((row) => ctx.db.get(row.attemptId)));
      candidates = docs.filter((doc): doc is Doc<"searchAttempts"> => doc !== null && doc.vaultOwnerId === owner);
    } else if (lineIdRaw) {
      const resolvedLine = await resolveSubjectAndMembers(ctx, owner, boundary, {
        kind: "line",
        lineId: lineIdRaw,
      });
      candidates = await ctx.db
        .query("searchAttempts")
        .withIndex("by_owner_line_searched", (q) =>
          q.eq("vaultOwnerId", owner).eq("lineId", resolvedLine.lineId!),
        )
        .order("desc")
        .collect();
    } else if (siteFilter && outcomeFilter) {
      candidates = await ctx.db
        .query("searchAttempts")
        .withIndex("by_owner_site_outcome_searched", (q) =>
          q
            .eq("vaultOwnerId", owner)
            .eq("site", siteFilter)
            .eq("outcome", outcomeFilter as Doc<"searchAttempts">["outcome"]),
        )
        .order("desc")
        .collect();
    } else {
      candidates = await ctx.db
        .query("searchAttempts")
        .withIndex("by_owner_searched", (q) => q.eq("vaultOwnerId", owner))
        .order("desc")
        .collect();
    }

    // Filter BEFORE counting and paging: enforce grant boundary on every covered person (denies mixed-scope records) + all filters.
    const authorized = candidates.filter((attempt) => {
      if (!allPersonsWithinBoundary(boundary, attempt.coveredPersonIds)) return false;
      if (siteFilter && attempt.site !== siteFilter) return false;
      if (outcomeFilter && attempt.outcome !== outcomeFilter) return false;
      if (fromMs !== undefined && attempt.searchedAtMs < fromMs) return false;
      if (toMs !== undefined && attempt.searchedAtMs > toMs) return false;
      if (questionFilter && !attempt.question.toLowerCase().includes(questionFilter)) return false;
      return true;
    });

    const totalCount = authorized.length;
    const pageRows = authorized.slice(offset, offset + limit);
    const nextCursor = offset + pageRows.length < totalCount ? encodeCoverageCursor(scopeHash, offset + pageRows.length) : null;

    const now = Date.now();
    // Compact summaries (intentionally omit raw query text; callers opt in via family_history_get_search_attempt).
    const attempts = pageRows.map((row) => ({
      attemptId: String(row._id),
      fingerprint: row.fingerprint,
      subjectKind: row.subjectKind,
      ...(row.personId ? { personId: String(row.personId) } : {}),
      ...(row.lineId ? { lineId: String(row.lineId), membershipRevision: row.membershipRevision } : {}),
      question: row.question,
      site: row.site,
      ...(row.archive ? { archive: row.archive } : {}),
      ...(row.collectionId ? { collectionId: row.collectionId } : {}),
      ...(row.edition ? { edition: row.edition } : {}),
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
      ...(row.retryReason ? { retryReason: row.retryReason } : {}),
      summary: redactPrivateThirdParties(row.summary, row.privateThirdPartyNames),
    }));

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
            : { kind: "line", lineId: String(resolvedSubject.lineId!), membershipRevision: resolvedSubject.membershipRevision! },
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
        latest = reservationToLatestProjection(reservation);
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
          latest = attemptToLatestProjection(latestAttempt);
        }
      }

      const decision = evaluateSearchReuse({
        now,
        lease: reservation && allPersonsWithinBoundary(boundary, reservation.coveredPersonIds)
          ? { status: reservation.status, leaseExpiresAt: reservation.leaseExpiresAt }
          : null,
        latest,
      });

      proposedMatch = {
        fingerprint: fp.fingerprint,
        fingerprintVersion: fp.fingerprintVersion,
        sourceStability: fp.sourceStability,
        ...decision,
      };
    }

    return {
      attempts,
      totalCount,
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
    const sourceDocs = await Promise.all(
      (attempt.supportingSourceIds ?? []).map((id) => ctx.db.get(id)),
    );
    const permittedSourceIds = redactRestricted
      ? []
      : sourceDocs
          .filter((doc): doc is Doc<"sources"> => doc !== null && doc.vaultOwnerId === owner && doc.archivedAt === undefined)
          .map((doc) => String(doc._id));

    const citationDocs = await Promise.all(
      (attempt.supportingCitationIds ?? []).map((id) => ctx.db.get(id)),
    );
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
      ...(attempt.taskId ? { taskId: String(attempt.taskId) } : {}),
      ...(attempt.findingId ? { findingId: String(attempt.findingId) } : {}),
      question: attempt.question,
      site: attempt.site,
      ...(attempt.archive ? { archive: attempt.archive } : {}),
      ...(attempt.collectionId ? { collectionId: attempt.collectionId } : {}),
      ...(attempt.catalogId ? { catalogId: attempt.catalogId } : {}),
      ...(attempt.title ? { title: attempt.title } : {}),
      ...(attempt.author ? { author: attempt.author } : {}),
      ...(attempt.edition ? { edition: attempt.edition } : {}),
      ...(attempt.publicationYear !== undefined ? { publicationYear: attempt.publicationYear } : {}),
      ...(attempt.volume ? { volume: attempt.volume } : {}),
      ...(attempt.shelfmark ? { shelfmark: attempt.shelfmark } : {}),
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
      ...(attempt.variants ? { variants: attempt.variants } : {}),
      ...(attempt.filters ? { filters: attempt.filters } : {}),
      ...(attempt.place ? { place: attempt.place } : {}),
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
        coverageConfidenceBasis: redact(attempt.coverageConfidenceBasis)!,
        ...(attempt.matchConfidence !== undefined ? { matchConfidence: attempt.matchConfidence } : {}),
        ...(attempt.matchConfidenceBasis ? { matchConfidenceBasis: redact(attempt.matchConfidenceBasis) } : {}),
        ...(attempt.contradictions
          ? { contradictions: attempt.contradictions.map((c) => redact(c)!) }
          : {}),
        ...(attempt.retryAfter ? { retryAfter: attempt.retryAfter } : {}),
        ...(attempt.retryReason ? { retryReason: attempt.retryReason } : {}),
        ...(attempt.repeatReason ? { repeatReason: attempt.repeatReason } : {}),
        ...(attempt.supersededAttemptId ? { supersededAttemptId: String(attempt.supersededAttemptId) } : {}),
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

    const latest = existing ? reservationToLatestProjection(existing) : null;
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
 * Atomically commits immutable attempt, subject indexes, optional safe summary finding, and lease release.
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
    if (reservation.leaseOwnerClientId !== principal.clientId) {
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
    if (r.findingId) {
      const finding = await owned(ctx, "researchLog", r.findingId, owner, "Research finding");
      if (
        grant?.boundary.kind === "selected_people" &&
        (finding.entityType !== "person" || !finding.entityId || !allPersonsWithinBoundary(grant.boundary, [String(finding.entityId)]))
      ) {
        throwOutsideGrantBoundary();
      }
      findingId = finding._id;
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
    const completeness = (
      outcome === "partial"
        ? "partial"
        : outcome === "paywalled" || outcome === "unavailable" || outcome === "error"
          ? "unknown"
          : (r.completeness ?? "complete")
    ) as Doc<"searchAttempts">["completeness"];

    const summary = cleanText(r.summary, "summary", 1_000, true)!;
    const coverageConfidenceBasis = cleanText(r.coverageConfidenceBasis, "coverageConfidenceBasis", 1_000, true)!;
    const matchConfidenceBasis = cleanText(r.matchConfidenceBasis, "matchConfidenceBasis", 1_000);
    const retryAfter = cleanText(r.retryAfter, "retryAfter", 64);
    const retryReason = cleanText(r.retryReason, "retryReason", 500);
    const normalizedGrantId = grantId ? (ctx.db.normalizeId("mcpGrants", grantId) ?? undefined) : undefined;

    const nextPage =
      r.nextPage !== undefined
        ? r.nextPage
        : outcome === "partial" && r.inspectedEnd !== undefined
          ? r.inspectedEnd + 1
          : undefined;

    // 1. Insert immutable append-only searchAttempt row.
    const attemptId = await ctx.db.insert("searchAttempts", {
      vaultOwnerId: owner,
      fingerprint: fp.fingerprint,
      fingerprintVersion: fp.fingerprintVersion,
      subjectKind: resolvedSubject.subjectKind,
      personId: resolvedSubject.personId,
      lineId: resolvedSubject.lineId,
      membershipRevision: resolvedSubject.membershipRevision,
      coveredPersonIds: resolvedSubject.coveredPersonIds,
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

    // 2. Insert subject-level lookup index rows atomically.
    for (const pid of resolvedSubject.coveredPersonIds) {
      await ctx.db.insert("attemptSubjects", {
        vaultOwnerId: owner,
        personId: pid,
        attemptId,
        lineId: resolvedSubject.lineId,
        site: fp.canonical.site,
        outcome,
        fingerprint: fp.fingerprint,
        searchedAtMs: parsedDate.searchedAtMs,
      });
    }

    // 3. Optionally create a safe summary finding in researchLog (NEVER including raw query text!).
    if (!findingId && r.createFinding === true && resolvedSubject.subjectKind === "person" && resolvedSubject.personId) {
      const safeFindingSummary = redactPrivateThirdParties(summary, r.privateThirdPartyNames);
      findingId = await ctx.db.insert("researchLog", {
        vaultOwnerId: owner,
        entityType: "person",
        entityId: resolvedSubject.personId,
        activityType: "tier3_deep_research",
        status: outcome === "partial" ? "in_progress" : outcome === "paywalled" || outcome === "unavailable" || outcome === "error" ? "blocked" : "done",
        summary: safeFindingSummary,
        outputRefs: [`searchAttempt:${String(attemptId)}`],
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
        completedAt: outcome === "found" || outcome === "not_found" ? now : undefined,
      });
    }

    // 4. Release lease and update compact latest-result projection atomically.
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
      latestAttemptId: attemptId,
      latestOutcome: outcome,
      latestCompleteness: completeness,
      latestNextPage: nextPage,
      latestInspectedEnd: r.inspectedEnd,
      latestSearchedAt: parsedDate.searchedAt,
      latestSearchedAtMs: parsedDate.searchedAtMs,
      latestCoverageConfidence: r.coverageConfidence,
      latestRetryAfter: retryAfter,
      latestRetryReason: retryReason,
      updatedAt: now,
    });

    const nextAction =
      outcome === "partial"
        ? nextPage !== undefined
          ? `resume_from_page_${nextPage}`
          : "resume_partial_search"
        : outcome === "paywalled" || outcome === "unavailable" || outcome === "error"
          ? retryAfter
            ? `retry_after_${retryAfter}`
            : "retry_when_available"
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
