/**
 * The one Family History MCP authorizer — PURE, no Convex imports.
 *
 * The same function decides `tools/list` (discovery filtering) and
 * `tools/call`. There is no `else { allowed: true }` path anywhere in this
 * file: every return is either an explicit permit for one named tool or a
 * refusal.
 *
 * Two rules this file exists to keep:
 *
 *   1. A call is allowed when ONE single active grant permits it entirely.
 *      Scopes are never summed across grants. `resolveGrantForRequest` in
 *      `convex/mcpGrants.ts` therefore hands this function exactly one grant.
 *   2. No refusal may reveal whether a private record or another owner
 *      exists. A known tool refusal names its public missing power, and
 *      a boundary refusal is decided
 *      before any record lookup happens.
 */

import {
  FAMILY_HISTORY_TOOLS,
  QUEUE_PULSE_TOOL_NAME,
  findTool,
  type CatalogTool,
  type FamilyHistoryScope,
} from "./catalog";
import { effectiveScopes, effectiveExpiry, type GrantChoices } from "./grantDefaults";
import type { McpMachineErrorCode } from "./contract";

export type GrantBoundaryKind = "whole_workspace" | "selected_people" | "queue_only";

export type GrantBoundary = {
  kind: GrantBoundaryKind;
  personIds?: string[];
  queueItemIds?: string[];
};

export function personWithinGrantBoundary(boundary: GrantBoundary, personId: string): boolean {
  return boundary.kind === "whole_workspace"
    || (boundary.kind === "selected_people" && boundary.personIds?.includes(personId) === true);
}

export type GrantStatus = "pending" | "active" | "paused" | "revoked" | "expired" | "denied";

/**
 * Everything the authorizer is allowed to know about a grant. Deliberately
 * plain data so the same decision can be replayed in a test or re-checked
 * inside a mutation.
 */
export type ResolvedGrant = {
  grantId: string;
  clientId: string;
  issuer: string;
  scopes: FamilyHistoryScope[];
  scopeChoice?: "full" | "chosen";
  withheldScopes?: string[];
  pausedAt?: number;
  boundary: GrantBoundary;
  expiresAt?: number;
  /** Bookkeeping only (never authority): lets reads skip a fresh last-used write. */
  lastUsedAt?: number;
};

export type GrantResolution =
  | { state: "active"; grant: ResolvedGrant }
  | { state: "absent" }
  | { state: "pending"; at?: number; reason?: string }
  | { state: "revoked"; at?: number }
  | { state: "expired"; at?: number }
  | { state: "paused"; at?: number }
  | { state: "denied"; at?: number };

export type AccessRefusal = {
  allowed: false;
  code: McpMachineErrorCode;
  message: string;
  recovery: string;
};

export type AccessPermit = {
  allowed: true;
  tool: CatalogTool;
};

export type AccessDecision = AccessPermit | AccessRefusal;

/**
 * Where a person actually approves a connection. Every refusal points here, so
 * it has to be the real route: signed-in surfaces live under `/app` per the
 * app's navigation contract, and `/settings/ai` redirects here for anyone who
 * types the shorter form.
 */
export const CONNECTION_SETTINGS_URL = "https://assistwithfamilyhistory.com/settings/ai";

/**
 * One keyed refusal dictionary. Every entry says what happened AND what to do,
 * and none of them names a record, an owner, or a tool that may or may not
 * exist.
 */
export const GRANT_REFUSALS: Record<string, AccessRefusal> = {
  GRANT_REQUIRED: {
    allowed: false,
    code: "GRANT_REQUIRED",
    message:
      "This connection has no active grant. Only the person can restore access.",
    recovery: `Ask the person to open ${CONNECTION_SETTINGS_URL}, review this connection and restore it. Do not retry in a loop while you wait.`,
  },
  GRANT_PENDING: {
    allowed: false,
    code: "GRANT_REQUIRED",
    message:
      "This AI connection is waiting for the person to approve it. A request is already recorded; a second one was not created.",
    recovery: `Ask the person to open ${CONNECTION_SETTINGS_URL} and approve or deny this connection, then retry once they say they have.`,
  },
  GRANT_REVOKED: {
    allowed: false,
    code: "GRANT_REVOKED",
    message: "This AI connection was turned off. Only the person can restore it.",
    recovery: `Stop calling Family History tools. If the person wants to reconnect, they must open Settings at ${CONNECTION_SETTINGS_URL} and choose "Review and approve again" for this connection. Removing it from the list does not clear the refusal.`,
  },
  GRANT_DENIED: {
    allowed: false,
    code: "GRANT_REVOKED",
    message: "The person declined this AI connection.",
    recovery: `Stop calling Family History tools and do not create another request. The person can change their mind at ${CONNECTION_SETTINGS_URL}.`,
  },
  GRANT_EXPIRED: {
    allowed: false,
    code: "GRANT_EXPIRED",
    message: "This AI connection's approval has run out.",
    recovery: `Ask the person to change or remove their chosen end date at ${CONNECTION_SETTINGS_URL}, then retry.`,
  },
  SCOPE_NOT_GRANTED: {
    allowed: false,
    code: "SCOPE_NOT_GRANTED",
    message: "The requested tool or power is unavailable. Only the person can restore a removed power.",
    recovery: `Use only the tools returned by tools/list for this connection. If the work genuinely needs more, tell the person in plain language what you would do with it and ask them to widen the connection at ${CONNECTION_SETTINGS_URL}.`,
  },
  OUTSIDE_GRANT_BOUNDARY: {
    allowed: false,
    code: "OUTSIDE_GRANT_BOUNDARY",
    message:
      "That request is outside the part of the research this connection was approved for.",
    recovery: `Stay inside the records this connection already returned. If the person wants you to work somewhere else, ask them to widen the boundary at ${CONNECTION_SETTINGS_URL}.`,
  },
};

function refusal(key: keyof typeof GRANT_REFUSALS): AccessRefusal {
  return { ...GRANT_REFUSALS[key] };
}

/** Map a non-active grant resolution onto its refusal. */
export function refusalForResolution(resolution: GrantResolution): AccessRefusal | null {
  switch (resolution.state) {
    case "active":
      return null;
    case "paused":
      return { ...refusal("GRANT_REVOKED"), message: `This connection was paused${resolution.at ? ` on ${new Date(resolution.at).toISOString()}` : ""}. Only the person can resume it.`, recovery: `Only the person can restore access at ${CONNECTION_SETTINGS_URL}.` };
    case "pending":
      return resolution.reason ? { ...refusal("GRANT_PENDING"), message: resolution.reason, recovery: "Retry after the automatic preparation finishes. No sign-in or new approval is needed." } : refusal("GRANT_PENDING");
    case "revoked":
      return refusal("GRANT_REVOKED");
    case "denied":
      return refusal("GRANT_DENIED");
    case "expired":
      return refusal("GRANT_EXPIRED");
    case "absent":
    default:
      return refusal("GRANT_REQUIRED");
  }
}

/**
 * Expiry is decided here, in code, at read time. A token lifetime is never
 * trusted to end a grant.
 */
export function isGrantExpired(grant: Omit<GrantChoices, "scopes">, now: number): boolean {
  const expiresAt = effectiveExpiry(grant);
  return typeof expiresAt === "number" && expiresAt <= now;
}

/* -------------------------------------------------------- record boundaries */

export type NamedRecords = {
  personIds: string[];
  queueItemIds: string[];
  /**
   * True when the call names records this layer cannot attribute to a person.
   * Under a `selected_people` boundary that is refused rather than guessed at.
   */
  unattributable: boolean;
};

function nonEmptyId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function pushId(target: string[], value: unknown) {
  const id = nonEmptyId(value);
  if (id) target.push(id);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectRelationshipIds(found: NamedRecords, item: Record<string, any> | null | undefined, allowCreateKeys = false) {
  if (!item || typeof item !== "object") {
    found.unattributable = true;
    return;
  }
  const p1 = nonEmptyId(item.person1);
  const p2 = nonEmptyId(item.person2);
  if (p1) found.personIds.push(p1);
  if (p2) found.personIds.push(p2);
  const hasP1 = Boolean(p1 || (allowCreateKeys && nonEmptyId(item.person1CreateKey)));
  const hasP2 = Boolean(p2 || (allowCreateKeys && nonEmptyId(item.person2CreateKey)));
  // Updates, existing citation IDs, or missing person references cannot be safely attributed here.
  if (
    item.mode === "update" ||
    !hasP1 ||
    !hasP2 ||
    (Array.isArray(item.citationIds) && item.citationIds.length > 0)
  ) {
    found.unattributable = true;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectEventIds(found: NamedRecords, item: Record<string, any> | null | undefined, allowCreateKeys = false) {
  if (!item || typeof item !== "object") {
    found.unattributable = true;
    return;
  }
  if (item.mode === "update") found.unattributable = true;
  const roles = Array.isArray(item.personRoles) ? item.personRoles : [];
  let attributed = 0;
  for (const role of roles) {
    const pid = nonEmptyId(role?.personId);
    if (pid) {
      found.personIds.push(pid);
      attributed += 1;
    } else if (allowCreateKeys && nonEmptyId(role?.personCreateKey)) {
      attributed += 1;
    } else {
      found.unattributable = true;
    }
  }
  if (attributed === 0) found.unattributable = true;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectEvidenceIds(found: NamedRecords, item: Record<string, any> | null | undefined, allowCreateKeys = false) {
  if (!item || typeof item !== "object") {
    found.unattributable = true;
    return;
  }
  if (item.source?.overwrite === true || item.source?.mode === "update" || item.citation?.mode === "update") {
    found.unattributable = true;
  }
  let attributed = 0;
  for (const link of Array.isArray(item.links) ? item.links : []) {
    if (link?.targetType === "person") {
      const pid = nonEmptyId(link?.targetId);
      if (pid) {
        found.personIds.push(pid);
        attributed += 1;
      } else if (allowCreateKeys && nonEmptyId(link?.targetCreateKey)) {
        attributed += 1;
      } else {
        found.unattributable = true;
      }
    } else {
      found.unattributable = true;
    }
  }
  for (const fact of Array.isArray(item.facts) ? item.facts : []) {
    const pid = nonEmptyId(fact?.personId);
    if (pid) {
      found.personIds.push(pid);
      attributed += 1;
    } else if (allowCreateKeys && nonEmptyId(fact?.personCreateKey)) {
      attributed += 1;
    } else {
      found.unattributable = true;
    }
  }
  for (const persona of Array.isArray(item.personas) ? item.personas : []) {
    const pid = nonEmptyId(persona?.personId);
    if (pid) {
      found.personIds.push(pid);
      attributed += 1;
    } else if (allowCreateKeys && nonEmptyId(persona?.personCreateKey)) {
      attributed += 1;
    }
  }
  if (attributed === 0) found.unattributable = true;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectResearchIds(found: NamedRecords, item: Record<string, any> | null | undefined) {
  if (!item || typeof item !== "object") {
    found.unattributable = true;
    return;
  }
  if (!item.task && !item.finding) found.unattributable = true;
  if (item.task) {
    const pid = nonEmptyId(item.task?.personId);
    if (item.task?.mode === "update" || !pid) found.unattributable = true;
    else found.personIds.push(pid);
  }
  if (item.finding) {
    const eid = nonEmptyId(item.finding?.entityId);
    if (item.finding?.mode === "update" || item.finding?.entityType !== "person" || !eid) {
      found.unattributable = true;
    } else {
      found.personIds.push(eid);
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function collectStoryIds(found: NamedRecords, item: Record<string, any> | null | undefined, allowCreateKeys = false) {
  if (!item || typeof item !== "object") {
    found.unattributable = true;
    return;
  }
  const pid = nonEmptyId(item.personId);
  if (pid) found.personIds.push(pid);
  const hasPerson = Boolean(pid || (allowCreateKeys && nonEmptyId(item.personCreateKey)));
  if (
    item.mode === "update" ||
    !hasPerson ||
    nonEmptyId(item.relationshipId) !== null ||
    (Array.isArray(item.contextPackIds) && item.contextPackIds.length > 0)
  ) {
    found.unattributable = true;
  }
}

/**
 * Pull every record id a call names out of its own input. This is deliberately
 * shallow and literal: it reads the caller's arguments, never the database, so
 * a boundary refusal cannot double as an existence oracle.
 */
export function namedRecordsInInput(toolName: string, input: unknown): NamedRecords {
  const found: NamedRecords = { personIds: [], queueItemIds: [], unattributable: false };
  // Untyped by design: this reads whatever the caller sent, before validation.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const args = (input ?? {}) as Record<string, any>;
  const tool = findTool(toolName);
  if (!tool) return found;

  switch (tool.name) {
    case "family_history_archive_record":
    case "family_history_get_context": {
      if (args.kind === "person") pushId(found.personIds, args.id);
      else found.unattributable = true;
      break;
    }
    case "family_history_get_evidence": {
      // Item ids are media/document ids, which only the database can attribute
      // to a person. This layer therefore names nothing, and `convex/mcpEvidence.ts`
      // re-checks the boundary item by item, skipping each one it cannot place
      // inside the grant. Refusing the whole call here would make a batch
      // useless the moment one item was out of bounds.
      break;
    }
    case "family_history_get_gap_radar": {
      pushId(found.personIds, args.personId);
      break;
    }
    case "family_history_list_evidence":
      pushId(found.personIds, args.personId);
      if (!args.personId) found.unattributable = true;
      break;
    case "family_history_attach_evidence":
    case "family_history_begin_evidence_upload": {
      pushId(found.personIds, args.personId);
      for (const extra of Array.isArray(args.additionalPersonIds) ? args.additionalPersonIds : []) {
        pushId(found.personIds, extra);
      }
      break;
    }
    case "family_history_begin_evidence_uploads_batch":
    case "family_history_finish_evidence_uploads_batch":
      // Each item is authorized using the corresponding single-upload tool.
      break;
    case "family_history_finish_evidence_upload": {
      // The opaque upload reference is re-resolved to the grant and person in
      // Convex. Treating it as a person id here would make selected-person
      // grants unusable; the data layer performs the authoritative re-check.
      break;
    }
    case "family_history_save_person": {
      if (args.mode === "update") {
        const pid = nonEmptyId(args.personId);
        if (pid) found.personIds.push(pid);
        else found.unattributable = true;
      } else {
        pushId(found.personIds, args.personId);
      }
      break;
    }
    case "family_history_save_relationship": {
      collectRelationshipIds(found, args);
      break;
    }
    case "family_history_save_event": {
      collectEventIds(found, args);
      break;
    }
    case "family_history_save_source_evidence": {
      collectEvidenceIds(found, args);
      break;
    }
    case "family_history_save_research_work": {
      collectResearchIds(found, args);
      break;
    }
    case "family_history_search_coverage": {
      const pid = nonEmptyId(args.personId);
      const lid = nonEmptyId(args.lineId);
      if (pid) found.personIds.push(pid);
      else if (!lid) found.unattributable = true;
      if (args.proposedSearch?.subject?.kind === "person") {
        const proposedPid = nonEmptyId(args.proposedSearch.subject.personId);
        if (proposedPid) found.personIds.push(proposedPid);
        else found.unattributable = true;
      } else if (args.proposedSearch?.subject?.kind === "line") {
        for (const cpid of Array.isArray(args.proposedSearch.subject.coveredPersonIds) ? args.proposedSearch.subject.coveredPersonIds : []) {
          const valid = nonEmptyId(cpid);
          if (valid) found.personIds.push(valid);
          else found.unattributable = true;
        }
      }
      break;
    }
    case "family_history_get_search_attempt": {
      // Attempt ownership and every covered person are verified authoritatively in Convex
      // (`getSearchAttempt`), denying mixed-scope records while refusing queue_only outright.
      break;
    }
    case "family_history_reserve_search":
    case "family_history_record_search": {
      if (args.subject?.kind === "person") {
        const pid = nonEmptyId(args.subject.personId);
        if (pid) found.personIds.push(pid);
        else found.unattributable = true;
      } else if (args.subject?.kind === "line") {
        // Line members are verified authoritatively in Convex (mixed-scope lines are denied).
        if (!nonEmptyId(args.subject.lineId)) found.unattributable = true;
        for (const cpid of Array.isArray(args.subject.coveredPersonIds) ? args.subject.coveredPersonIds : []) {
          const valid = nonEmptyId(cpid);
          if (valid) found.personIds.push(valid);
          else found.unattributable = true;
        }
      } else {
        found.unattributable = true;
      }
      if (tool.name === "family_history_record_search" && Array.isArray(args.result?.coveredPersonIds)) {
        for (const cpid of args.result.coveredPersonIds) {
          const valid = nonEmptyId(cpid);
          if (valid) found.personIds.push(valid);
          else found.unattributable = true;
        }
      }
      break;
    }
    case "family_history_save_story_work": {
      collectStoryIds(found, args);
      break;
    }
    case "family_history_unpublish_story": {
      // Story ownership and person boundary are resolved authoritatively in Convex
      // (`unpublishStory`) so selected-people grants can unpublish stories about
      // approved people while queue_only grants are refused outright by boundaryPermits.
      break;
    }
    case "family_history_add_source_content": {
      // A source is not a person; selected-people grants cannot attribute it.
      found.unattributable = true;
      break;
    }
    case "family_history_save_records":
    case "family_history_save_complete_result": {
      const allowCreateKeys = tool.name === "family_history_save_records";
      // Places, topics and connections are workspace records, not people.
      for (const key of ["places", "topics", "connections"]) {
        if (Array.isArray(args[key]) && args[key].length > 0) found.unattributable = true;
      }
      pushId(found.personIds, args.personId);
      if (args.person) {
        if (args.person.mode === "update") {
          const pid = nonEmptyId(args.person.personId);
          if (pid) found.personIds.push(pid);
          else found.unattributable = true;
        } else {
          pushId(found.personIds, args.person.personId);
        }
      }
      for (const person of Array.isArray(args.people) ? args.people : []) {
        if (person?.mode === "update") {
          const pid = nonEmptyId(person?.personId);
          if (pid) found.personIds.push(pid);
          else found.unattributable = true;
        } else {
          pushId(found.personIds, person?.personId);
        }
      }
      for (const relationship of Array.isArray(args.relationships) ? args.relationships : []) {
        collectRelationshipIds(found, relationship, allowCreateKeys);
      }
      for (const event of Array.isArray(args.events) ? args.events : []) {
        collectEventIds(found, event, allowCreateKeys);
      }
      for (const evidence of Array.isArray(args.evidence) ? args.evidence : []) {
        collectEvidenceIds(found, evidence, allowCreateKeys);
      }
      for (const story of Array.isArray(args.stories) ? args.stories : []) {
        collectStoryIds(found, story, allowCreateKeys);
      }
      if (args.research) {
        collectResearchIds(found, args.research);
      }
      break;
    }
    case "family_history_add_queue": {
      if(args.fromRecord){const from=args.fromRecord as {kind?:string;refId?:string};if(from.kind==="person")pushId(found.personIds,from.refId);else found.unattributable=true;}
      break;
    }
    case "family_history_get_queue":
    case "family_history_update_queue":
    case "family_history_withdraw_suggestion": {
      pushId(found.queueItemIds, args.queueItemId);
      break;
    }
    case "family_history_update_queue_batch": {
      // Named here too so a Queue-item boundary refuses the call outright;
      // the transport still re-decides every item as family_history_update_queue.
      for (const item of Array.isArray(args.items) ? args.items : []) pushId(found.queueItemIds, item?.queueItemId);
      break;
    }
    case "family_history_get_contexts":
    case "family_history_archive_records_batch": {
      // Decided item by item in the transport with the single-record tool's
      // rules, so one out-of-boundary item cannot sink the whole batch.
      break;
    }
    default:
      break;
  }
  return found;
}

function boundaryPermits(
  tool: CatalogTool,
  boundary: GrantBoundary,
  named: NamedRecords,
): boolean {
  const isQueueTool = tool.requiredScope.startsWith("family_history:queue:");
  if (tool.name === "family_history_add_queue") {
    // New tools arrive under the existing grant; optional context must still fit its record boundary.
    if(boundary.kind==="queue_only"||(boundary.queueItemIds?.length??0)>0)return !named.unattributable&&named.personIds.length===0;
    if(boundary.kind==="selected_people")return !named.unattributable&&named.personIds.every(id=>(boundary.personIds??[]).includes(id));
    return true;
  }

  if (boundary.kind === "queue_only") {
    if (!isQueueTool) return false;
    const allowed = boundary.queueItemIds ?? [];
    if (allowed.length === 0) return true;
    return named.queueItemIds.every((id) => allowed.includes(id));
  }

  if (boundary.kind === "selected_people") {
    if (isQueueTool) {
      const allowed = boundary.queueItemIds ?? [];
      if (allowed.length === 0) return true;
      return named.queueItemIds.every((id) => allowed.includes(id));
    }
    // Refuse anything this layer cannot attribute to an approved person rather
    // than letting a selected-people grant be walked sideways into the rest of
    // the vault. `whole_workspace` is the grant for broad reading.
    if (named.unattributable) return false;
    return named.personIds.every((id) => personWithinGrantBoundary(boundary, id));
  }

  // whole_workspace: still bounded by scope, still bounded by owner, and still
  // subject to every never-list. Queue item ids may narrow it further.
  if (isQueueTool && (boundary.queueItemIds?.length ?? 0) > 0) {
    return named.queueItemIds.every((id) => boundary.queueItemIds!.includes(id));
  }
  return true;
}

/* ------------------------------------------------------------- the decision */

/** The workspace brief has no input that can narrow its owner-wide reads. */
export function allowsWorkspaceBrief(boundary: GrantBoundary): boolean {
  return boundary.kind === "whole_workspace";
}

/**
 * Whether a record boundary keeps this tool out entirely, whatever its input.
 * Calls and the connection description share it so they can never disagree.
 */
export function toolOutsideBoundary(tool: Pick<CatalogTool, "name" | "wholeWorkspaceOnly">, boundary: GrantBoundary): boolean {
  if ((tool.name === "family_history_get_brief" || tool.wholeWorkspaceOnly) && !allowsWorkspaceBrief(boundary)) return true;
  // The pulse totals every Queue item, so a connection narrowed to named items cannot watch them.
  return tool.name === QUEUE_PULSE_TOOL_NAME && (boundary.queueItemIds?.length ?? 0) > 0;
}

/**
 * Decide one tool interaction. `input` is omitted for discovery and supplied
 * for a call, so the same predicate answers both questions.
 */
export function decideToolAccess(params: {
  toolName: string;
  resolution: GrantResolution;
  now: number;
  input?: unknown;
}): AccessDecision {
  const { toolName, resolution, now, input } = params;

  const grantRefusal = refusalForResolution(resolution);
  if (grantRefusal) return grantRefusal;

  const grant = (resolution as { state: "active"; grant: ResolvedGrant }).grant;

  // Expiry is filtered here at read time, never inferred from token lifetime.
  if (grant.pausedAt) return { ...refusal("GRANT_REVOKED"), message: "This connection is paused. Only the person can resume it." };
  if (isGrantExpired(grant, now)) return refusal("GRANT_EXPIRED");

  const tool = findTool(toolName);
  // Unknown tool names receive a generic refusal; known public tools name the
  // missing power so the person can understand and restore the right limit.
  if (!tool) return refusal("SCOPE_NOT_GRANTED");
  // Only the fixed-shape exposure-reduction operation may bypass removed powers
  // (scopes), never record boundaries such as queue_only or selected_people.
  if (!tool.activeGrantOnly && !effectiveScopes(grant).includes(tool.requiredScope)) return {
    ...refusal("SCOPE_NOT_GRANTED"), message: `Missing power: ${tool.requiredScope}. Only the person can restore it.`,
    recovery: `Only the person can restore this power at ${CONNECTION_SETTINGS_URL}.`,
  };
  if (tool.name === "family_history_reserve_search" && !effectiveScopes(grant).includes("family_history:context:read")) return {
    ...refusal("SCOPE_NOT_GRANTED"),
    message: "Missing power: family_history:context:read. Only the person can restore it.",
    recovery: `Only the person can restore this power at ${CONNECTION_SETTINGS_URL}.`,
  };

  if (toolOutsideBoundary(tool, grant.boundary)) return refusal("OUTSIDE_GRANT_BOUNDARY");

  if (input !== undefined) {
    const args = (input ?? {}) as Record<string, unknown>;
    if(tool.name==="family_history_add_queue"&&args.addedBy==="ai_suggestion"&&!effectiveScopes(grant).includes("family_history:queue:suggest"))return {...refusal("SCOPE_NOT_GRANTED"),message:"Missing power: Propose suggestions. Requested work can still use ai_on_request."};
    for (const conditional of tool.conditionalScopes ?? []) {
      const value = args[conditional.whenInputHas];
      const present = Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null;
      if (present && (conditional.whenInputEquals===undefined||value===conditional.whenInputEquals) && !effectiveScopes(grant).includes(conditional.scope)) return {
        ...refusal("SCOPE_NOT_GRANTED"), message: `Missing power: ${conditional.scope}. Only the person can restore it.`,
        recovery: `Only the person can restore this power at ${CONNECTION_SETTINGS_URL}.`,
      };
    }
    if (!boundaryPermits(tool, grant.boundary, namedRecordsInInput(tool.name, input))) {
      return refusal("OUTSIDE_GRANT_BOUNDARY");
    }
  } else if (
    grant.boundary.kind === "queue_only" &&
    !tool.requiredScope.startsWith("family_history:queue:")
  ) {
    // Discovery must not advertise a tool this boundary can never satisfy.
    return refusal("OUTSIDE_GRANT_BOUNDARY");
  }

  return { allowed: true, tool };
}

/** The tools one grant may see. Used verbatim for `tools/list`. */
export function permittedTools(resolution: GrantResolution, now: number): CatalogTool[] {
  if (resolution.state !== "active") return [];
  const permitted: CatalogTool[] = [];
  for (const tool of FAMILY_HISTORY_TOOLS) {
    const decision = decideToolAccess({ toolName: tool.name, resolution, now });
    if (decision.allowed) permitted.push(decision.tool);
  }
  return permitted;
}

/**
 * The Queue principal scopes a grant produces. Replaces the previously
 * hard-coded full Queue scope set: read-only grants get a read-only principal.
 */
export function queueScopesForGrant(scopes: readonly FamilyHistoryScope[]): string[] {
  const queueScopes: string[] = [];
  if (scopes.includes("family_history:queue:read") || scopes.includes("family_history:queue:work")) {
    queueScopes.push("queue:read");
  }
  if (scopes.includes("family_history:queue:work")) {
    queueScopes.push("queue:claim", "queue:update", "queue:complete", "queue:add");
  }
  if (scopes.includes("family_history:queue:suggest")) queueScopes.push("queue:suggest");
  if(scopes.includes("family_history:records:archive"))queueScopes.push("queue:archive");
  return queueScopes;
}
