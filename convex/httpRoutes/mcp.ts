import {
  SEARCH_COMPLETENESS,
  SEARCH_COVERAGE_DEFAULT_LIMIT,
  SEARCH_COVERAGE_MAX_LIMIT,
  SEARCH_METHODS,
  SEARCH_OUTCOMES,
  SEARCH_RANGE_KINDS,
  SEARCH_SOURCE_STABILITIES,
} from "../../lib/mcp/searchCoverage";
import { REPORTED_MODEL_HEADERS, reportedModelFromCall, reportedModelFromHeaders, reportedModelFromMeta } from "../../lib/mcp/reportedModel";
import { lookupRecordsSchema } from "../../lib/mcp/lookupRecords";
import { storageWarningFor } from "../../lib/mcp/storageWarning";
import { madeBySchema } from "../../lib/mcp/madeBy";
import { duplicateCandidatePidsSchema, hasPersonName } from "../../lib/mcp/personNames";
import { SOURCE_TYPES } from "../../lib/vault/sourceTypes";
import { PLACE_REFERENCE_TOOL, PLACE_REFERENCE_INPUT_MAX, parsePlaceReferenceInput } from "../../lib/placeReference";
import { PlaceReferenceAccountDeleted, resolvePlaceReference } from "../placeReference";
import { confidenceSchemaFields } from "../../lib/mcp/confidenceSchema";
import { confidenceDetails } from "../../lib/vault/confidence";
import {
  CAPTURE_COVERAGE_MAX_COUNT,
  CAPTURE_COVERAGE_MAX_NOTE,
  redactCaptureCoverageNote,
  SOURCE_ORIGINAL_AVAILABILITIES,
  type CaptureCoverage,
} from "../../lib/vault/captureCompleteness";
import { QUEUE_LIMITS } from "../../lib/queue/contract";
import { NEGATIVE_SEARCH_RESULTS } from "../../lib/vault/proofLadder";
import { gedcomImportInputSchema, treeImportBatchSchema, treeImportStatusSchema } from "../../lib/mcp/treeImport";
import { compactInputSchema, outlineInputSchema } from "../../lib/mcp/compactInputSchema";
import { mcpUploadRefusal } from "../../lib/media/uploadRefusal";
import { CONNECTION_ACCOUNT_UNAVAILABLE, MCP_AUTHORITY_INSTRUCTIONS, QUEUE_AI_INSTRUCTIONS, SITE_LOGIN_ID_NOTE } from "../../lib/mcp/accessCopy";
import { FAMILY_HISTORY_CONTROL_TOOLS, FAMILY_HISTORY_DISCOVERY_TOOLS } from "../../lib/mcp/catalog";
import { SITE_BRIEF } from "../../lib/mcp/siteBrief";
import { FEEDBACK_HUB_DEFAULT_URL, FEEDBACK_PRODUCT_ID } from "../../lib/site/feedback";
import { SUPPORT_EMAIL } from "../../lib/site/support";
/* eslint-disable @typescript-eslint/no-explicit-any -- Generated Convex references and SDK callbacks cross a runtime-validated MCP boundary. */
import type { FunctionArgs, FunctionReturnType, HttpRouter } from "convex/server";
import { EVIDENCE_STORAGE_MODES, EVIDENCE_UPLOAD_TYPES, EXTERNAL_LOCATION_KINDS } from "../../lib/media/evidenceStandard";
import { McpServer, createMcpHandler, type AuthInfo, type ServerContext } from "@modelcontextprotocol/server";
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from "jose";
import { z } from "zod";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { httpAction, type ActionCtx } from "../_generated/server";
import {
  FAMILY_HISTORY_MCP_LIMITS,
  EVIDENCE_ORIGINAL_PATH,
  GRANT_USE_TOUCH_DEBOUNCE_MS,
  GAP_RADAR_LIMIT,
  GAP_RADAR_TOOL,
  hashMcpInput,
} from "../../lib/mcp/contract";
import { FAMILY_HISTORY_SCOPES, QUEUE_PULSE_TOOL_NAME, findTool } from "../../lib/mcp/catalog";
import { QUEUE2_PULSE_CACHE_CONTROL, QUEUE2_PULSE_TOOL } from "../lib/queue2Kit/contract";
import {
  queuePulseBody, queuePulseFailure, settleQueuePulseReply, validQueueWatchHandle, type QueuePulseReply,
} from "../../lib/queue/pulseWire";
import {
  decideToolAccess,
  permittedTools,
  queueScopesForGrant,
  type AccessRefusal,
  type GrantResolution,
} from "../../lib/mcp/authorize";
import { effectiveScopes } from "../../lib/mcp/grantDefaults";
import { deliverEvidence } from "./evidenceDelivery";
import { buildInstructions } from "../lib/mcpConnector/contract";
import { sendFeedbackFromMcp, sendFeedbackTool, validateSendFeedback } from "../lib/feedbackKit/feedbackMcp";
import { queueListSummary } from "../../lib/queue/identity";
import { storyWorkForAi } from "../vault";
import { PERSON_CONTEXT_SECTIONS } from "../mcpFamilyHistory";
import { buildOperationSummary, RESEARCH_CHECK_DEFINITIONS } from "../vaultCore";

const SERVER_NAME = "assist-with-family-history";
const SERVER_VERSION = "0.3.0";
// Preserve the current rich record batches while bounding pre-schema work.
// A near-byte-limit mixed records batch can exceed 32K entries. Keep 64K
// headroom for that supported shape while rejecting compact array bombs before
// schema validation; the independent 256 KiB transport limit still applies.
const MAX_MCP_TOOL_INPUT_ELEMENTS = 65_536;
const DEFAULT_RESOURCE = "https://assistwithfamilyhistory.com/mcp";
const LEGACY_RESOURCE_HOST = "discovertheirstories.com";
const LEGACY_ISSUER_HOST = "clerk.discovertheirstories.com";
const CANONICAL_RESOURCE_HOST = "assistwithfamilyhistory.com";
const CANONICAL_ISSUER_HOST = "clerk.assistwithfamilyhistory.com";
const OAUTH_SCOPES_SUPPORTED = ["openid", "email", "profile", "offline_access"] as const;
const mcp = internal.mcpFamilyHistory;
const vault = internal.vault;
const queue = internal.queue;
const mediaEvidence = internal.mediaEvidenceStorage;
const grants = internal.mcpGrants;

const feedbackFields = sendFeedbackTool.inputSchema.properties;
const feedbackInput = z.object({
  kind: z.enum(feedbackFields.kind.enum),
  message: z.string().min(feedbackFields.message.minLength).max(feedbackFields.message.maxLength),
  replyEmail: z.string().max(feedbackFields.replyEmail.maxLength).optional(),
}).strict();

type VerifiedPrincipal = {
  issuer: string;
  subject: string;
  clientId: string;
  scopes: string[];
};

function requiredUrl(name: "MCP_RESOURCE_URL" | "MCP_AUTH_SERVER_URL") {
  const raw = name === "MCP_RESOURCE_URL"
    ? process.env.MCP_RESOURCE_URL?.trim() || DEFAULT_RESOURCE
    : process.env.MCP_AUTH_SERVER_URL?.trim() || process.env.CLERK_JWT_ISSUER_DOMAIN?.trim();
  if (!raw) throw new Error(`Missing ${name}.`);
  const url = new URL(raw);
  // The protected deployment that changes Clerk's primary domain can still
  // receive the prior production env value. Normalize only those two exact
  // retired hosts; preview, development, and synthetic issuers stay untouched.
  if (name === "MCP_RESOURCE_URL" && url.hostname === LEGACY_RESOURCE_HOST) {
    url.hostname = CANONICAL_RESOURCE_HOST;
  }
  if (name === "MCP_AUTH_SERVER_URL" && url.hostname === LEGACY_ISSUER_HOST) {
    url.hostname = CANONICAL_ISSUER_HOST;
  }
  if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error(`${name} must be HTTPS.`);
  if (url.username || url.password || url.search || url.hash) throw new Error(`${name} must not contain credentials, query, or fragment.`);
  if (name === "MCP_RESOURCE_URL" && url.pathname !== "/mcp") throw new Error("MCP_RESOURCE_URL must identify the canonical /mcp resource.");
  if (name === "MCP_AUTH_SERVER_URL" && url.pathname !== "/") throw new Error("MCP_AUTH_SERVER_URL must be an authorization-server origin.");
  return url;
}

function resourceMetadataUrl(resource: URL) {
  return new URL(`/.well-known/oauth-protected-resource${resource.pathname}`, resource.origin).toString();
}

function challenge(resource: URL, code = "invalid_token", description = "A valid Family History OAuth token is required.") {
  return new Response(JSON.stringify({ error: code, error_description: description }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "WWW-Authenticate": `Bearer realm="assist-with-family-history", error="${code}", error_description="${description}", resource_metadata="${resourceMetadataUrl(resource)}"`,
    },
  });
}

function protectedResourceMetadata(resource: URL, issuer: URL) {
  return new Response(JSON.stringify({
    resource: resource.toString(),
    resource_name: "Assist With Family History",
    authorization_servers: [issuer.toString().replace(/\/$/, "")],
    bearer_methods_supported: ["header"],
    // Standard OIDC/OAuth identity scopes that Clerk can issue, including
    // `offline_access` for refresh tokens. Clients such as ChatGPT/Codex read
    // RFC 9728 `scopes_supported` during discovery and copy these values into
    // the authorization request's `scope` parameter.
    scopes_supported: [...OAUTH_SCOPES_SUPPORTED],
    // ------------------------------------------- the product scope vocabulary
    //
    // Published under a VENDOR-NAMESPACED key, and NEVER in RFC 9728
    // `scopes_supported`. Our authorization server is Clerk, and Clerk can only
    // issue its own identity scopes — it has never heard of
    // `family_history:context:read`. Putting product scopes into
    // `scopes_supported` tells conformant clients to request permissions Clerk
    // must refuse with `invalid_scope` before consent.
    //
    // A vendor-prefixed key informs a reader without instructing OAuth clients.
    // Still spread from the module the edge enforces with, so the published
    // vocabulary and the enforced ceiling cannot drift —
    // `convex/mcpTransport.test.ts` holds both the parity test and the guard
    // ensuring `scopes_supported` contains only standard identity scopes.
    //
    // None of this changes the authority model: durable product grants approved
    // by the person are resolved fresh on every request.
    "x-assistwithfamilyhistory.productScopes": [...FAMILY_HISTORY_SCOPES],
    "x-assistwithfamilyhistory.site_brief": SITE_BRIEF,
    resource_documentation: new URL("/ai", resource.origin).toString(),
  }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

let jwksCache: { issuer: string; value: ReturnType<typeof createRemoteJWKSet> } | null = null;
function jwksFor(issuer: URL) {
  const normalized = issuer.toString().replace(/\/$/, "");
  if (!jwksCache || jwksCache.issuer !== normalized) {
    jwksCache = {
      issuer: normalized,
      value: createRemoteJWKSet(new URL("/.well-known/jwks.json", `${normalized}/`)),
    };
  }
  return jwksCache.value;
}

async function verifyOAuth(request: Request, resource: URL, issuer: URL): Promise<AuthInfo | Response> {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match) return challenge(resource);
  try {
    const result = await jwtVerify(match[1], jwksFor(issuer), {
      issuer: issuer.toString().replace(/\/$/, ""),
    });
    if (result.protectedHeader.typ !== "at+jwt" && result.protectedHeader.typ !== "application/at+jwt") {
      throw new Error("Bearer is not an OAuth access token.");
    }
    if (!result.payload.sub || !result.payload.exp) throw new Error("OAuth token is missing subject or expiry.");
    const clientId = typeof result.payload.client_id === "string"
      ? result.payload.client_id
      : typeof result.payload.azp === "string"
        ? result.payload.azp
        : null;
    if (!clientId) throw new Error("OAuth token is missing its client identifier.");
    if (clientId.length > 160) throw new Error("OAuth client identifier is too long.");
    // ---------------------------------------------------------------- audience
    //
    // DECIDED POSTURE: validate-when-present, accept-when-absent. This is a
    // deliberate choice, not an oversight, and here is the whole reasoning so
    // nobody has to reconstruct it.
    //
    // What `aud` normally protects against is a token minted for resource A
    // being replayed at resource B. For that to happen here, an attacker needs a
    // token this endpoint will accept, which means a token from *this exact
    // issuer* — `jwtVerify` above pins `issuer` to one configured value, so a
    // token from any other Assist product's Clerk instance is already rejected
    // outright, audience claim or not. Cross-product replay is closed by the
    // issuer pin.
    //
    // That leaves one residual case: a *different OAuth application on this same
    // Clerk instance* minting a token with the same issuer. That token gets past
    // this function — and then does nothing, because it carries its own
    // `client_id`, and authorization is the durable product grant keyed by
    // (issuer, subject, clientId). An unapproved client is refused
    // GRANT_REQUIRED on its first call. It cannot read a name, cannot learn that
    // a record exists, cannot probe the catalog.
    //
    // Requiring `aud` outright would therefore buy no new protection while
    // breaking every client today: the production Clerk instance does not mint
    // an audience or resource-indicator claim on these access tokens, so
    // `required` means a 401 for everyone, including the one lifecycle already
    // proved. It would be a self-inflicted outage in exchange for a defence the
    // issuer pin and the grant already provide.
    //
    // When present we still hold it to this exact resource — free strictness, no
    // compatibility cost. If Clerk later gains resource indicators (RFC 8707),
    // flip this to required and delete this comment; that is a provider-side
    // change, tracked in docs/operations/bring-your-ai-provider-actions.md.
    const audienceClaim = result.payload.aud ?? (result.payload as Record<string, unknown>).resource;
    const audiences = Array.isArray(audienceClaim)
      ? audienceClaim.filter((value): value is string => typeof value === "string")
      : typeof audienceClaim === "string"
        ? [audienceClaim]
        : [];
    if (audiences.length > 0) {
      const canonical = resource.toString();
      const origin = resource.origin;
      if (!audiences.some((value) => value === canonical || value === origin || value === `${origin}/`)) {
        throw new Error("OAuth token was not issued for this Family History resource.");
      }
    }
    const rawScopes = result.payload.scope ?? result.payload.scp;
    const scopes = Array.isArray(rawScopes)
      ? rawScopes.filter((scope): scope is string => typeof scope === "string")
      : typeof rawScopes === "string"
        ? rawScopes.split(/\s+/).filter(Boolean)
        : [];
    return {
      token: match[1],
      clientId,
      scopes,
      expiresAt: result.payload.exp,
      resource,
      extra: {
        issuer: issuer.toString().replace(/\/$/, ""),
        subject: result.payload.sub,
      },
    };
  } catch (error) {
    const description = error instanceof joseErrors.JWTExpired
      ? "The Family History OAuth token expired."
      : "The Family History OAuth token is invalid for this resource.";
    return challenge(resource, "invalid_token", description);
  }
}

function toolResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data as Record<string, unknown>,
  };
}

function toolError(error: unknown, retry?: string) {
  const raw = error instanceof Error ? error.message : String(error);
  const marker = "MCP_FAMILY_HISTORY_ERROR:";
  let payload: Record<string, unknown> = {
    code: "INTERNAL_ERROR",
    message: "Assist With Family History could not complete the MCP operation.",
    recovery: retry ?? "Retry once with the same operation ID, then report the failure without exposing private data.",
  };
  const index = raw.indexOf(marker);
  if (index >= 0) {
    try { payload = JSON.parse(raw.slice(index + marker.length)); } catch { /* stable fallback */ }
  }
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: { error: payload },
  };
}

const id = z.string().min(1).max(100);
const operationId = z.string().min(8).max(FAMILY_HISTORY_MCP_LIMITS.operationId);
const createKey = z.string().min(3).max(FAMILY_HISTORY_MCP_LIMITS.recordKey);
const optionalNotes = z.string().trim().max(FAMILY_HISTORY_MCP_LIMITS.notes).nullable().optional();
const dateValue = z.object({
  original: z.string().min(1).max(160),
  formal: z.string().max(80).optional(),
  year: z.number().int().min(-10_000).max(10_000).optional(),
  month: z.number().int().min(1).max(12).optional(),
  day: z.number().int().min(1).max(31).optional(),
  approximate: z.boolean().optional(),
}).strict();
// placeCreateKey names a place saved earlier in the same call (or under that
// key before); the server swaps it for the place id before anything is stored.
const placeRef = z.object({ original: z.string().min(1).max(500), placeId: id.optional(), placeCreateKey: createKey.optional() }).strict();
const personNameFields = {
  inferred: z.boolean().optional(),
  given: z.string().trim().max(160),
  surname: z.string().trim().max(160),
  suffix: z.string().trim().max(80).optional(),
  prefix: z.string().trim().max(80).optional(),
};
const nonBlankName = { message: "Supply a given name or surname." };
const personName = z.object({ ...personNameFields, nickname: z.string().trim().max(160).optional() }).strict().refine(hasPersonName, nonBlankName);
const personFields = {
  name: personName.optional(),
  alternateNames: z.array(z.object({ ...personNameFields, type: z.string().max(80) }).strict().refine(hasPersonName, nonBlankName)).max(30).optional(),
  sex: z.enum(["male", "female", "unknown"]).optional(),
  living: z.boolean().optional(),
  birth: z.object({ date: dateValue.optional(), place: placeRef.optional(), description: z.string().max(1_000).optional() }).strict().optional(),
  death: z.object({ date: dateValue.optional(), place: placeRef.optional(), description: z.string().max(1_000).optional() }).strict().optional(),
  researchStatus: z.enum(["not_started", "basic", "in_progress", "thorough", "complete"]).optional(),
  researchPriority: z.number().int().min(1).max(10).optional(),
  proofLevel: z.enum(["harvested", "audited"]).optional(),
  proofAuditNote: z.string().trim().min(8).max(1_000).optional(),
  duplicateCandidatePids: duplicateCandidatePidsSchema.optional(),
  spellingVariants: z.array(z.object({ variant: z.string().trim().min(1).max(160), note: z.string().trim().max(500).optional() }).strict()).max(30).optional(),
  captureCoverage: z.object({
    expectedSources: z.number().int().min(0).max(CAPTURE_COVERAGE_MAX_COUNT).optional(),
    capturedSources: z.number().int().min(0).max(CAPTURE_COVERAGE_MAX_COUNT).optional(),
    expectedMemories: z.number().int().min(0).max(CAPTURE_COVERAGE_MAX_COUNT).optional(),
    capturedMemories: z.number().int().min(0).max(CAPTURE_COVERAGE_MAX_COUNT).optional(),
    deferredMediaCount: z.number().int().min(0).max(CAPTURE_COVERAGE_MAX_COUNT).optional(),
    knownGapCount: z.number().int().min(0).max(CAPTURE_COVERAGE_MAX_COUNT).optional(),
    note: z.string().trim().min(1).max(CAPTURE_COVERAGE_MAX_NOTE).optional(),
  }).strict().refine(
    value => value.expectedSources !== undefined || value.capturedSources !== undefined ||
      value.expectedMemories !== undefined || value.capturedMemories !== undefined ||
      value.deferredMediaCount !== undefined || value.knownGapCount !== undefined || Boolean(value.note),
    { message: "Supply at least one expected/captured/deferred/known-gap count or a note." },
  ).optional(),
  notes: optionalNotes,
  tags: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
};
const personSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, fsId: z.string().max(80).optional(), ...personFields, name: personName, sex: z.enum(["male", "female", "unknown"]), living: z.boolean() }).strict(),
  z.object({ mode: z.literal("update"), personId: id, expectedUpdatedAt: z.number(), ...personFields }).strict(),
]);

const relationshipFact = z.object({
  type: z.string().min(1).max(120),
  date: dateValue.optional(),
  place: placeRef.optional(),
  description: z.string().max(1_000).optional(),
}).strict();
const relationshipFields = {
  ...confidenceSchemaFields,
  citationIds: z.array(id).max(12).optional(),
  type: z.enum(["Couple", "ParentChild", "Godparent", "Guardian", "Other"]).optional(),
  childRelationType: z.enum(["Biological", "Adopted", "Step", "Foster", "Guardianship", "Unknown"]).optional(),
  person1: id.optional(), person2: id.optional(),
  facts: z.array(relationshipFact).max(20).optional(),
};
const relationshipSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...relationshipFields, type: z.enum(["Couple", "ParentChild", "Godparent", "Guardian", "Other"]), person1: id, person2: id, familySearchId: z.string().max(100).optional() }).strict(),
  z.object({ mode: z.literal("update"), relationshipId: id, expectedUpdatedAt: z.number(), ...relationshipFields }).strict(),
]);

const eventFields = {
  type: z.enum(["birth", "death", "burial", "baptism", "christening", "marriage", "divorce", "immigration", "emigration", "residence", "occupation", "military", "census", "naturalization", "probate", "land_record", "adoption", "engagement", "confirmation", "ordination", "religious_ordinance", "religious_membership", "education", "graduation", "retirement", "funeral", "cremation", "custom"]).optional(),
  customType: z.string().max(160).optional(),
  date: dateValue.extend({ range: z.boolean().optional() }).optional(),
  endDate: dateValue.omit({ approximate: true }).optional(),
  place: placeRef.optional(),
  description: optionalNotes,
  notes: optionalNotes,
  personRoles: z.array(z.object({ personId: id, role: z.enum(["primary", "witness", "officiant", "family", "other"]) }).strict()).max(30).optional(),
};
const eventSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...eventFields, type: eventFields.type.unwrap() }).strict(),
  z.object({ mode: z.literal("update"), eventId: id, expectedUpdatedAt: z.number(), ...eventFields }).strict(),
]);

const sourceType = z.enum(SOURCE_TYPES);
const sourceFields = {
  recordDate: z.string().max(160).optional(),
  recordPlace: placeRef.optional(),
  language: z.string().max(80).optional(),
  citationText: z.string().max(FAMILY_HISTORY_MCP_LIMITS.notes).optional(),
  imageUrl: z.string().url().max(2_000).optional(),
  originalAvailability: z.enum(SOURCE_ORIGINAL_AVAILABILITIES).optional(),
  externalIds: z.array(z.object({ system: z.string().min(1).max(80), id: z.string().min(1).max(200), url: z.string().url().max(2_000).optional() }).strict()).max(20).optional(),
  title: z.string().trim().min(1).max(500).optional(), type: sourceType.optional(), repository: z.string().max(500).nullable().optional(),
  url: z.string().url().max(2_000).nullable().optional(), author: z.string().max(500).nullable().optional(), publicationDate: z.string().max(160).nullable().optional(),
  coverage: z.object({ temporal: z.object({ startYear: z.number().int().optional(), endYear: z.number().int().optional() }).strict().optional(), spatial: id.optional() }).strict().optional(),
  notes: optionalNotes,
};
const sourceSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, overwrite: z.boolean().optional(), fsId: z.string().max(100).optional(), ...sourceFields, title: z.string().trim().min(1).max(500), type: sourceType }).strict(),
  z.object({ mode: z.literal("update"), sourceId: id, expectedUpdatedAt: z.number(), ...sourceFields }).strict(),
]);
const citationFields = {
  ...confidenceSchemaFields,
  isEvidence: z.boolean().optional(), page: z.string().max(300).nullable().optional(),
  confidence: z.enum(["very_high", "high", "medium", "low", "very_low"]).optional(),
  extractedText: optionalNotes, editedText: optionalNotes, url: z.string().url().max(2_000).nullable().optional(),
  accessDate: z.string().max(40).nullable().optional(), notes: optionalNotes,
};
const citationSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...citationFields }).strict(),
  z.object({ mode: z.literal("update"), citationId: id, expectedUpdatedAt: z.number(), ...citationFields }).strict(),
]);
// Acceptance is server-derived and never writable by a connected AI.
const factProposalStatus = z.enum(["candidate", "conflict", "rejected"]).describe("Defaults to candidate. The vault may accept supported deceased-person evidence under its review policy.");
const recordField = z.object({ label: z.string().trim().min(1).max(300), value: z.string().trim().min(1).max(2_000) }).strict();
const sourceContent = z.object({
  contentKey: createKey,
  kind: z.enum(["indexed_fields", "indexed_text", "transcription", "extract", "full_text", "translation", "abstract", "ai_reading"]),
  title: z.string().max(500).optional(),
  text: z.string().max(FAMILY_HISTORY_MCP_LIMITS.sourceContentText).optional(),
  fields: z.array(recordField.extend({ personaKey: createKey.optional() })).max(200).optional(),
  language: z.string().max(80).optional(),
  location: z.string().max(500).optional(),
  madeBy: madeBySchema,
  method: z.string().max(500).optional(),
  fromMediaId: id.optional(),
  supersedesId: id.optional(),
}).strict();
const persona = z.object({
  personaKey: createKey,
  nameAsWritten: z.string().trim().min(1).max(500),
  role: z.string().max(160).optional(),
  sexAsWritten: z.string().max(80).optional(),
  fields: z.array(recordField).max(60).optional(),
  personId: id.optional(),
  linkReason: z.string().max(1_000).optional(),
}).strict();
const claimExtras = {
  originalText: z.string().max(FAMILY_HISTORY_MCP_LIMITS.notes).optional(),
  informationKind: z.enum(["primary", "secondary", "family_lore", "undetermined"]).optional(),
  personaKey: createKey.optional(),
};
const claimSave = z.object({
  factKey: createKey,
  personId: id,
  factType: z.enum(["name", "sex", "birth", "death", "burial", "marriage", "census_residence", "residence", "occupation", "other"]),
  label: z.string().min(1).max(300),
  value: z.string().min(1).max(2_000),
  date: z.string().max(160).optional(),
  place: z.string().max(500).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  ...confidenceSchemaFields,
  status: factProposalStatus.optional(),
  conflictReason: z.string().max(1_000).optional(),
  ...claimExtras,
}).strict();
const evidenceSave = z.object({
  source: sourceSave,
  citation: citationSave,
  contents: z.array(sourceContent).max(FAMILY_HISTORY_MCP_LIMITS.contentsPerCall).optional(),
  personas: z.array(persona).max(60).optional(),
  links: z.array(z.object({ targetType: z.enum(["person", "relationship", "event", "place"]), targetId: id, field: z.string().max(160).optional() }).strict()).max(30).optional(),
  facts: z.array(claimSave).max(30).optional(),
}).strict();

const researchTaskFields = {
  personId: id.optional(), type: z.enum(["source_extraction", "record_search", "conflict_resolution", "story_writing", "context_research", "verification", "other"]).optional(),
  title: z.string().min(1).max(500).optional(), description: optionalNotes, status: z.enum(["todo", "in_progress", "blocked", "done"]).optional(),
  priority: z.enum(["high", "medium", "low"]).optional(), suggestedSources: z.array(z.string().max(500)).max(30).optional(), notes: optionalNotes,
};
const researchTaskSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...researchTaskFields, type: researchTaskFields.type.unwrap(), title: researchTaskFields.title.unwrap() }).strict(),
  z.object({ mode: z.literal("update"), taskId: id, expectedUpdatedAt: z.number(), ...researchTaskFields }).strict(),
]);
const findingFields = {
  entityType: z.enum(["person", "place", "building", "relationship", "event", "source", "citation", "story", "historicalContext", "other"]).optional(), entityId: id.optional(),
  activityType: z.enum(["tier1_bulk_import", "tier2_sources", "tier2_memories", "tier2_notes", "tier2_relationships", "tier2_places", "tier3_deep_research", "tier3_narrative", "tier3_browser_extras", "context_research", "location_deep_research", "building_research", "photos_collected", "other"]).optional(),
  status: z.enum(["todo", "in_progress", "done", "blocked"]).optional(), summary: z.string().min(1).max(1_000).optional(), details: optionalNotes,
  outputRefs: z.array(z.string().max(500)).max(30).optional(), model: z.string().max(160).optional(),
  negativeSearch: z.object({
    searchedTarget: z.string().trim().min(1).max(500),
    queryUsed: z.string().trim().max(500).optional(),
    resultKind: z.enum(NEGATIVE_SEARCH_RESULTS),
    retryAfter: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).optional(),
  }).strict().optional(),
  searchAttemptId: id.optional(),
};

const searchSubjectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), personId: id }).strict(),
  z.object({
    kind: z.literal("line"),
    lineId: id,
    membershipRevision: z.number().int().min(1).optional(),
    coveredPersonIds: z.array(id).min(1).max(200).optional(),
  }).strict(),
]);

const searchRangeSchema = z.object({
  kind: z.enum(SEARCH_RANGE_KINDS),
  start: z.number().int().min(0).optional(),
  end: z.number().int().min(0).optional(),
  total: z.number().int().min(0).optional(),
}).strict();

const searchEventYearsSchema = z.object({
  from: z.number().int().min(1000).max(2200).optional(),
  to: z.number().int().min(1000).max(2200).optional(),
}).strict();

const searchSpecFields = {
  question: z.string().trim().min(1).max(500),
  site: z.string().trim().min(1).max(200).optional(),
  repository: z.string().trim().min(1).max(200).optional(),
  archive: z.string().trim().max(200).optional(),
  collectionId: z.string().trim().max(200).optional(),
  catalogId: z.string().trim().max(200).optional(),
  title: z.string().trim().max(500).optional(),
  author: z.string().trim().max(300).optional(),
  edition: z.string().trim().max(200).optional(),
  publicationYear: z.number().int().min(1400).max(2200).optional(),
  volume: z.string().trim().max(120).optional(),
  shelfmark: z.string().trim().max(200).optional(),
  url: z.string().trim().max(2_000).optional(),
  query: z.string().max(1_000).optional(),
  variants: z.array(z.string().trim().min(1).max(160)).max(30).optional(),
  filters: z.record(z.string().max(80), z.string().max(300)).optional(),
  place: z.string().trim().max(300).optional(),
  eventYears: searchEventYearsSchema.optional(),
  searchMethod: z.enum(SEARCH_METHODS).optional(),
  indexVersion: z.string().trim().max(120).optional(),
  range: searchRangeSchema.optional(),
  sourceStability: z.enum(SEARCH_SOURCE_STABILITIES).optional(),
};

const searchSpecSchema = z.object(searchSpecFields).strict().refine((value) => Boolean(value.site || value.repository), {
  message: "Provide site or repository.",
});

const searchCoverageSchema = z.object({
  personId: id.optional(),
  lineId: id.optional(),
  repository: z.string().trim().max(200).optional(),
  site: z.string().trim().max(200).optional(),
  outcome: z.enum(SEARCH_OUTCOMES).optional(),
  fromDate: z.string().trim().max(64).optional(),
  toDate: z.string().trim().max(64).optional(),
  question: z.string().trim().max(500).optional(),
  proposedSearch: z.object({
    subject: searchSubjectSchema.optional(),
    ...searchSpecFields,
  }).strict().refine((value) => Boolean(value.site || value.repository), {
    message: "Provide proposedSearch.site or proposedSearch.repository.",
  }).optional(),
  cursor: z.string().trim().max(500).optional(),
  limit: z.number().int().min(1).max(SEARCH_COVERAGE_MAX_LIMIT).default(SEARCH_COVERAGE_DEFAULT_LIMIT).optional(),
}).strict();

const getSearchAttemptSchema = z.object({
  attemptId: id,
}).strict();

const reserveSearchSchema = z.object({
  operationId,
  subject: searchSubjectSchema,
  search: searchSpecSchema,
  repeatReason: z.string().trim().min(1).max(500).optional(),
  leaseTtlSeconds: z.number().int().min(60).max(1_800).optional(),
}).strict();

const searchResultSchema = z.object({
  searchedAt: z.string().trim().min(10).max(64),
  outcome: z.enum(SEARCH_OUTCOMES),
  completeness: z.enum(SEARCH_COMPLETENESS).optional(),
  inspectedCount: z.number().int().min(0).optional(),
  inspectedStart: z.number().int().min(0).optional(),
  inspectedEnd: z.number().int().min(0).optional(),
  nextPage: z.number().int().min(1).optional(),
  summary: z.string().trim().min(1).max(1_000),
  supportingSourceIds: z.array(id).max(50).optional(),
  supportingCitationIds: z.array(id).max(50).optional(),
  contradictions: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  coverageConfidence: z.number().int().min(1).max(10),
  coverageConfidenceBasis: z.string().trim().min(1).max(1_000),
  matchConfidence: z.number().int().min(1).max(10).optional(),
  matchConfidenceBasis: z.string().trim().max(1_000).optional(),
  retryAfter: z.string().trim().max(64).optional(),
  retryReason: z.string().trim().max(500).optional(),
  taskId: id.optional(),
  findingId: id.optional(),
  supersededAttemptId: id.optional(),
  createFinding: z.boolean().optional(),
  modelHint: z.string().max(160).optional(),
  restrictedDetails: z.boolean().optional(),
  privateThirdPartyNames: z.array(z.string().trim().min(2).max(120)).max(20).optional(),
  coveredPersonIds: z.array(id).min(1).max(200).optional(),
}).strict();

const recordSearchSchema = z.object({
  operationId,
  leaseId: z.string().trim().min(1).max(160),
  expectedRevision: z.number().int().min(1),
  subject: searchSubjectSchema,
  search: searchSpecSchema,
  result: searchResultSchema,
}).strict();
const findingSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...findingFields, entityType: findingFields.entityType.unwrap(), summary: findingFields.summary.unwrap() }).strict(),
  z.object({ mode: z.literal("update"), findingId: id, expectedUpdatedAt: z.number(), ...findingFields }).strict(),
]);
const researchSave = z.object({ task: researchTaskSave.optional(), finding: findingSave.optional() }).strict().refine((value) => value.task || value.finding, { message: "Provide a research task, finding, or both." });

const contactAcknowledgement = z.object({ emails: z.number().int().nonnegative(), phones: z.number().int().nonnegative(), addresses: z.number().int().nonnegative() }).strict();
const storyFields = {
  personId: id.optional(), relationshipId: id.optional(), type: z.enum(["biography", "day_in_life", "historical_context", "migration_story", "family_narrative", "anecdote", "timeline", "letter", "interview", "research_summary", "custom"]).optional(),
  title: z.string().min(1).max(500).optional(), content: z.string().min(1).max(FAMILY_HISTORY_MCP_LIMITS.story).optional(), citationIds: z.array(id).max(100).optional(),
  sourceFactIds: z.array(id).max(100).optional(), contextPackIds: z.array(id).max(30).optional(), status: z.enum(["draft", "review", "published"]).optional(), publicIndexing: z.enum(["index", "noindex"]).optional(), acknowledgeContactDetails: contactAcknowledgement.optional(),
  promptUsed: z.string().max(4_000).optional(), modelUsed: z.string().max(160).optional(), tags: z.array(z.string().max(80)).max(30).optional(),
};
const storySave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...storyFields, type: storyFields.type.unwrap(), title: storyFields.title.unwrap(), content: storyFields.content.unwrap() }).strict(),
  z.object({ mode: z.literal("update"), storyId: id, expectedUpdatedAt: z.number(), ...storyFields }).strict(),
]);

function isLivingOrUnknown(person: { living?: boolean; livingStatusUnknown?: boolean }) {
  return person.living !== false || person.livingStatusUnknown === true;
}

function scrubLivingPersonNotes<T extends { living?: boolean; livingStatusUnknown?: boolean; notes?: string; captureCoverage?: CaptureCoverage }>(person: T): T {
  if (!isLivingOrUnknown(person)) return person;
  return {
    ...person,
    notes: undefined,
    captureCoverage: redactCaptureCoverageNote(person.captureCoverage),
  };
}

function compactPersonWorkspace(
  workspace: FunctionReturnType<typeof internal.vault.getPersonWorkspace>,
  personIds?: readonly string[],
) {
  if (!workspace) return null;
  if (personIds && !personIds.includes(String(workspace.person._id))) return null;
  const cap = FAMILY_HISTORY_MCP_LIMITS.contextRows;
  const living = isLivingOrUnknown(workspace.person);
  const relationships = personIds ? workspace.relationships.filter(relationship =>
    relationship && personIds.includes(relationship.relatedPerson._id),
  ) : workspace.relationships;
  const deceasedRelationships = new Set(relationships.flatMap(relationship =>
    relationship && !isLivingOrUnknown(relationship.relatedPerson) && relationship.relatedPerson.archivedAt === undefined ? [relationship._id] : [],
  ));
  const checks = workspace.researchChecks.map(check => ({
    checkKey: check.checkKey,
    status: check.status,
    applicability: check.applicability,
    completionSource: check.completionSource,
    confidence: check.confidence,
    lastReviewedAt: check.lastReviewedAt,
    summary: RESEARCH_CHECK_DEFINITIONS.find(definition => definition.key === check.checkKey)?.label,
  }));
  const filteredStories = living
    ? []
    : workspace.stories.filter(story =>
      story.archivedAt === undefined &&
      (!personIds || !story.personId || personIds.includes(String(story.personId))) &&
      (!story.relationshipId || deceasedRelationships.has(story.relationshipId)),
    );
  const filteredContextItems = (workspace.contextItems ?? []).filter((item: any) =>
    item.aiUseAllowed &&
    item.reviewStatus === "reviewed" &&
    (!personIds || !Array.isArray(item.personIds) || item.personIds.every((pid: string) => personIds.includes(String(pid)))),
  );
  const filteredMedia = workspace.media.filter(item =>
    item.aiUseAllowed &&
    item.reviewStatus === "reviewed" &&
    item.rightsStatus !== "restricted" &&
    (!personIds || (item.personIds.length > 0 && item.personIds.every(pid => personIds.includes(String(pid))))),
  );
  return {
    person: scrubLivingPersonNotes(workspace.person),
    relationships: relationships.slice(0, cap).map(relationship => relationship && ({ ...relationship, relatedPerson: scrubLivingPersonNotes(relationship.relatedPerson) })),
    events: (workspace.events ?? []).slice(0, cap),
    sources: (workspace.sources ?? []).slice(0, cap),
    citations: (workspace.citations ?? []).slice(0, cap),
    sourceFacts: (workspace.sourceFacts ?? []).slice(0, cap),
    researchTasks: (workspace.researchTasks ?? []).slice(0, cap),
    researchLog: (workspace.researchLog ?? []).slice(0, cap),
    stories: filteredStories.slice(0, cap).map(storyWorkForAi),
    contextItems: filteredContextItems.slice(0, cap),
    media: filteredMedia.slice(0, cap).map(item => ({
      _id: item._id,
      title: item.title,
      type: item.type,
      description: item.description,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      personIds: item.personIds,
      date: item.date,
      rightsStatus: item.rightsStatus,
      ...confidenceDetails(item),
    })),
    places: (workspace.places ?? []).slice(0, cap),
    researchChecks: checks.slice(0, cap),
    operations: buildOperationSummary(checks),
    stats: personIds
      ? {
          ...workspace.stats,
          memories: filteredMedia.length,
          stories: filteredStories.length,
          provisionalRelatives: 0,
        }
      : workspace.stats,
    privacyNote: living ? "Living-person notes are withheld from this context response. Reviewed AI-allowed context and media remain eligible." : "Private owner-scoped context. Only reviewed AI-allowed loose context and media are included.",
    truncated: (["relationships", "events", "sources", "citations", "sourceFacts", "researchTasks", "researchLog", "stories", "places"] as const).some(key => workspace[key].length > cap),
  };
}

/**
 * One object-shaped envelope: `operationId` beside the payload's own fields.
 *
 * Clients read the published JSON Schema, not the Zod. An intersection
 * publishes `allOf: [{operationId}, oneOf[...]]`, which is not object-shaped:
 * Claude flattened it to `{operationId}` alone and showed the AI none of the
 * payload fields, and a JSON Schema validator rejects every call because each
 * `allOf` half forbids the other's keys. So the published shape is one strict
 * object holding every key any mode accepts (and `mode` as an enum), and the
 * exact per-mode rules are still enforced here, server-side, against the
 * original schema.
 */
function withOperation(schema: z.ZodType) {
  const shape: Record<string, z.ZodType> = {};
  const optional = (field: z.ZodType) => (field instanceof z.ZodOptional ? field : field.optional());
  if (schema instanceof z.ZodDiscriminatedUnion) {
    const modes: string[] = [];
    for (const option of schema.options as z.ZodObject[]) {
      for (const [key, field] of Object.entries(option.shape)) {
        if (key === "mode") {
          modes.push(...[...(field as z.ZodLiteral<string>).values].map(String));
          continue;
        }
        shape[key] ??= optional(field as z.ZodType);
      }
    }
    shape.mode = z.enum(modes as [string, ...string[]]);
  } else if (schema instanceof z.ZodObject) {
    Object.assign(shape, schema.shape);
  } else {
    throw new Error("withOperation needs an object or a discriminated union of objects.");
  }
  return z.object({ operationId, ...shape }).strict().superRefine((value, ctx) => {
    const payload: Record<string, unknown> = { ...value };
    delete payload.operationId;
    const exact = schema.safeParse(payload);
    if (exact.success) return;
    for (const issue of exact.error.issues) {
      ctx.addIssue({ code: "custom", message: issue.message, path: issue.path as PropertyKey[] });
    }
  });
}

/**
 * Flatten a discriminated union keyed by `action` into a single strict top-level
 * `type: "object"` schema so generic MCP clients (which ignore top-level `oneOf`)
 * display `action` enum, required shared keys, and all optional per-action keys,
 * while server-side validation still enforces the exact original branch rules.
 */
function flattenActionUnion(
  schema: z.ZodDiscriminatedUnion<any, any>,
  options: { requiredKeys?: readonly string[]; overrides?: Record<string, z.ZodType> } = {},
) {
  const requiredSet = new Set(options.requiredKeys ?? []);
  const actions: string[] = [];
  const shape: Record<string, z.ZodType> = {};
  const optional = (field: z.ZodType) => (field instanceof z.ZodOptional ? field : field.optional());
  for (const option of schema.options as z.ZodObject[]) {
    for (const [key, rawField] of Object.entries(option.shape)) {
      const field = rawField as z.ZodType;
      if (key === "action") {
        if (field instanceof z.ZodLiteral) actions.push(...[...field.values].map(String));
        else if (field instanceof z.ZodEnum) actions.push(...(field.options as readonly string[]).map(String));
        continue;
      }
      if (options.overrides?.[key]) {
        shape[key] = options.overrides[key];
      } else {
        shape[key] ??= requiredSet.has(key) ? field : optional(field);
      }
    }
  }
  shape.action = z.enum(actions as [string, ...string[]]);
  return z.object(shape).strict()
    .describe("Per-action required fields and limits are enforced server-side (inspect exact branch rules via describe_tools).")
    .superRefine((value, ctx) => {
      const exact = schema.safeParse(value);
      if (exact.success) return;
      for (const issue of exact.error.issues) {
        ctx.addIssue({ code: "custom", message: issue.message, path: issue.path as PropertyKey[] });
      }
    });
}

/* ------------------------------------------------------------ batch schemas */

const batchPersonSave = personSave;

const batchRelationshipSave = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create"),
    createKey,
    ...relationshipFields,
    type: z.enum(["Couple", "ParentChild", "Godparent", "Guardian", "Other"]),
    person1: id.optional(),
    person2: id.optional(),
    person1CreateKey: createKey.optional(),
    person2CreateKey: createKey.optional(),
    familySearchId: z.string().max(100).optional(),
  }).strict(),
  z.object({ mode: z.literal("update"), relationshipId: id, expectedUpdatedAt: z.number(), ...relationshipFields }).strict(),
]);

const batchEventRole = z.object({
  personId: id.optional(),
  personCreateKey: createKey.optional(),
  role: z.enum(["primary", "witness", "officiant", "family", "other"]),
}).strict();

const batchEventSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...eventFields, type: eventFields.type.unwrap(), personRoles: z.array(batchEventRole).max(30).optional() }).strict(),
  z.object({ mode: z.literal("update"), eventId: id, expectedUpdatedAt: z.number(), ...eventFields, personRoles: z.array(batchEventRole).max(30).optional() }).strict(),
]);

const batchEvidenceSave = z.object({
  source: sourceSave,
  citation: citationSave,
  contents: z.array(sourceContent).max(FAMILY_HISTORY_MCP_LIMITS.contentsPerCall).optional(),
  personas: z.array(persona.extend({ personCreateKey: createKey.optional() })).max(60).optional(),
  links: z.array(z.object({
    targetType: z.enum(["person", "relationship", "event", "place"]),
    targetId: id.optional(),
    targetCreateKey: createKey.optional(),
    field: z.string().max(160).optional(),
  }).strict()).max(30).optional(),
  facts: z.array(claimSave.extend({ personId: id.optional(), personCreateKey: createKey.optional() })).max(30).optional(),
}).strict();

const placeType = z.enum(["country", "state", "county", "city", "town", "village", "parish", "address", "region", "province", "district", "township", "neighborhood", "street", "building", "house", "farm", "church", "temple", "cemetery", "school", "hospital", "workplace", "ship", "other"]);
const placeFields = {
  name: z.string().trim().min(1).max(500).optional(),
  fullName: z.string().trim().min(1).max(1_000).optional(),
  type: placeType.optional(),
  parentId: id.optional(),
  parentCreateKey: createKey.optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  temporalDescription: z.object({ startYear: z.number().int().optional(), endYear: z.number().int().optional(), formerNames: z.array(z.string().max(500)).max(30).optional() }).strict().optional(),
  alternateNames: z.array(z.object({ name: z.string().trim().min(1).max(500), startYear: z.number().int().optional(), endYear: z.number().int().optional(), language: z.string().max(80).optional(), note: z.string().max(500).optional() }).strict()).max(30).optional(),
  description: optionalNotes,
  notes: optionalNotes,
  familySearchId: z.string().max(100).optional(),
};
const placeSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...placeFields, name: placeFields.name.unwrap(), type: placeType }).strict(),
  z.object({ mode: z.literal("update"), placeId: id, expectedUpdatedAt: z.number(), ...placeFields }).strict(),
]);

const topicKind = z.enum(["religion", "ceremony", "custom", "occupation", "migration", "war", "event", "community", "institution", "ship", "law", "other"]);
const topicFields = {
  name: z.string().trim().min(1).max(500).optional(),
  kind: topicKind.optional(),
  description: optionalNotes,
  alternateNames: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  startYear: z.number().int().optional(),
  endYear: z.number().int().optional(),
  placeIds: z.array(id).max(30).optional(),
  placeCreateKeys: z.array(createKey).max(30).optional(),
  sourceRefs: z.array(z.string().max(500)).max(30).optional(),
};
const topicSave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...topicFields, name: topicFields.name.unwrap(), kind: topicKind }).strict(),
  z.object({ mode: z.literal("update"), topicId: id, expectedUpdatedAt: z.number(), ...topicFields }).strict(),
]);

const recordKind = z.enum(["person", "relationship", "event", "place", "source", "source_content", "persona", "citation", "claim", "media", "topic", "story", "research_finding"]);
const connectionEnd = z.object({ kind: recordKind, id: id.optional(), createKey: createKey.optional() }).strict()
  .refine((end) => Boolean(end.id) !== Boolean(end.createKey), { message: "Name the record by id or by createKey, not both." });
const connectionSave = z.object({
  createKey,
  from: connectionEnd,
  to: connectionEnd,
  relation: z.enum(["about", "mentions", "depicts", "taken_at", "located_in", "member_of", "practiced", "participated_in", "worked_at", "lived_at", "buried_at", "supports", "contradicts", "possibly_same_as", "spelling_variant", "related"]),
  reason: z.string().max(1_000).optional(),
}).strict();

const batchStorySave = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("create"), createKey, ...storyFields, personCreateKey: createKey.optional(), type: storyFields.type.unwrap(), title: storyFields.title.unwrap(), content: storyFields.content.unwrap() }).strict(),
  z.object({ mode: z.literal("update"), storyId: id, expectedUpdatedAt: z.number(), ...storyFields, personCreateKey: createKey.optional() }).strict(),
]);

/* --------------------------------------------------------- content encoding */

/* ---------------------------------------------------------- context views */

const contextKind = z.enum(["person", "story", "source", "source_content", "place", "topic", "event", "relationship", "research_task", "research_finding"]);
const contextView = z.enum(["summary", "full"]).describe("summary (default): record, counts and section names. full: everything.");
const contextSections = z.array(z.string().min(1).max(40)).min(1).max(20).describe("Only these sections, beside the summary.");
const contextRequest = z.object({ kind: contextKind, id, view: contextView.optional(), sections: contextSections.optional() }).strict();
type ContextRequest = z.infer<typeof contextRequest>;
const beginEvidenceUploadItem = z.object({
  personId: id,
  additionalPersonIds: z.array(id).max(30).optional(),
  ...confidenceSchemaFields,
  sourceId: id.optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2_000).optional(),
  fileName: z.string().trim().min(1).max(240),
  contentType: z.enum(EVIDENCE_UPLOAD_TYPES),
  audioKind: z.enum(["audio","voicenote"]).optional(),
  storageMode: z.enum(EVIDENCE_STORAGE_MODES).optional(),
  externalOriginalUrl: z.string().trim().min(1).max(2_000).optional(),
  externalLocationKind: z.enum(EXTERNAL_LOCATION_KINDS).optional(),
  externalLocalHint: z.string().trim().min(1).max(500).optional(),
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  fileModifiedTime: z.string().datetime().optional(),
  scanTime: z.string().datetime().optional(),
  inferredHistoricalEventDate: z.string().datetime().optional(),
}).strict();
const finishEvidenceUploadItem = z.object({
  uploadRef: z.string().min(20).max(120), personId: id.optional(),
  sourceId: id.optional(), additionalPersonIds: z.array(id).max(30).optional(),
}).strict();
const nativeEvidenceFile = z.object({
  download_url: z.string().max(8192), file_id: z.string().min(1).max(512),
  file_name: z.string().trim().min(1).max(240).optional(), mime_type: z.string().min(1).max(160).optional(),
}).strict();
const attachEvidenceInput = beginEvidenceUploadItem.pick({
  personId: true, additionalPersonIds: true, sourceId: true, title: true, description: true,
  confidenceScore: true, confidenceBasis: true,
}).extend({
  operationId: z.string().min(8).max(130),
  file: nativeEvidenceFile.optional(), files: z.array(nativeEvidenceFile).min(1).max(5).optional(),
  url: z.string().min(1).max(8192).optional(),
  mode: z.enum(["chat_attachment", "fetch_url"]).optional(),
  contentType: z.string().min(1).max(160).optional(), fileName: z.string().trim().min(1).max(240).optional(),
  sizeBytes: z.number().int().positive().optional(),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
}).strict().refine(input => Number(!!input.file) + Number(!!input.files) + Number(!!input.url) === 1 &&
  (!input.mode || (input.mode === "fetch_url") === !!input.url) &&
  (!input.files || new Set(input.files.map(file => file.file_id)).size === input.files.length) &&
  (!(input.files && input.files.length > 1) || (input.sizeBytes === undefined && input.sha256 === undefined)), {
  message: "Supply one file, an array of distinct files, or one HTTPS URL. Length and SHA-256 apply to a single photo.",
});
const sourceContentItem = z.object({
  sourceId: id,
  contents: z.array(sourceContent).min(1).max(FAMILY_HISTORY_MCP_LIMITS.contentsPerCall),
}).strict();
const batchOperationId = z.string().min(8).max(150);

function machineFailure(code: string, message: string, recovery: string): never {
  throw new Error(`MCP_FAMILY_HISTORY_ERROR:${JSON.stringify({ code, message, recovery })}`);
}

/** The machine payload a failed call would have returned, for per-item results. */
function errorPayload(error: unknown): Record<string, unknown> {
  return toolError(error).structuredContent.error;
}

function unknownSections(requested: readonly string[], available: readonly string[]): never {
  const missing = requested.filter(name => !available.includes(name));
  machineFailure("VALIDATION_ERROR", `Unknown context section: ${missing.join(", ")}.`, `Use any of: ${available.join(", ")}.`);
}

/**
 * Summary-first projection of a non-person record context. Scalar and object
 * fields (the record itself) stay; every list becomes a count and a section
 * name, and comes back in full only when asked for by name.
 */
/** Long text in a summary is a preview; view "full" returns it whole. */
const SUMMARY_TEXT_CHARS = 600;
function previewLongText(value: unknown, path: string, shortened: { field: string; chars: number }[], depth = 0): unknown {
  if (typeof value === "string") {
    if (value.length <= SUMMARY_TEXT_CHARS) return value;
    shortened.push({ field: path, chars: value.length });
    return `${value.slice(0, SUMMARY_TEXT_CHARS)}…`;
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || depth >= 3) return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, previewLongText(child, `${path}.${key}`, shortened, depth + 1)]));
}

function projectRecordContext(full: Record<string, unknown>, wanted: Set<string> | null) {
  const record: Record<string, unknown> = {};
  const shortened: { field: string; chars: number }[] = [];
  const counts: Record<string, number> = {};
  const sections: string[] = [];
  for (const [key, value] of Object.entries(full)) {
    if (Array.isArray(value)) {
      sections.push(key);
      counts[key] = value.length;
      if (wanted?.has(key)) record[key] = value;
    } else {
      record[key] = previewLongText(value, key, shortened);
    }
  }
  if (wanted && [...wanted].some(name => !sections.includes(name))) unknownSections([...wanted], sections);
  return {
    ...record, view: wanted ? "sections" : "summary", counts, sections,
    ...(shortened.length ? { shortenedText: shortened, fullText: "Ask again with view \"full\" for the complete text." } : {}),
  };
}

/* ------------------------------------------------------------------- server */

const clerkConnectionProfile = z.object({
  id: z.string(),
  first_name: z.string().nullish(),
  last_name: z.string().nullish(),
  primary_email_address_id: z.string().nullish(),
  email_addresses: z.array(z.object({ id: z.string(), email_address: z.string() })).optional(),
});

async function readClerkConnectionProfile(subject: string, key: string) {
  const response = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(subject)}`, {
    headers: { Authorization: `Bearer ${key}` },
    redirect: "error",
  });
  if (response.status === 404) {
    const { code, message, recovery } = CONNECTION_ACCOUNT_UNAVAILABLE;
    machineFailure(code, message, recovery);
  }
  if (!response.ok) throw new Error("Could not read the Family History account from Clerk.");
  const profile = clerkConnectionProfile.parse(await response.json());
  if (profile.id !== subject) throw new Error("Clerk returned a different Family History account.");
  const primaryEmail = profile.email_addresses?.find(address => address.id === profile.primary_email_address_id);
  return {
    email: primaryEmail?.email_address ?? null,
    displayName: [profile.first_name, profile.last_name].filter(Boolean).join(" ").trim() || null,
  };
}

async function readClerkUserInfo(principal: VerifiedPrincipal, token: string) {
  const response = await fetch(new URL("/oauth/userinfo", principal.issuer), {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
  });
  if (response.status === 401 || response.status === 404) {
    const { code, message, recovery } = CONNECTION_ACCOUNT_UNAVAILABLE;
    machineFailure(code, message, recovery);
  }
  if (!response.ok) throw new Error("Could not read the Family History OAuth profile.");
  const profile = z.object({ sub: z.string(), email: z.string().nullish(), name: z.string().nullish() }).parse(await response.json());
  if (profile.sub !== principal.subject) throw new Error("Clerk returned a different Family History account.");
  return { email: profile.email ?? null, displayName: profile.name ?? null };
}

export function createFamilyHistoryServer(
  actionCtx: ActionCtx,
  principal: VerifiedPrincipal,
  resolution: GrantResolution,
  includeSiteBrief = false,
  oauthToken?: string,
  modelForCall?: (context: ServerContext) => string | undefined,
) {
  const permitted = permittedTools(resolution, Date.now());
  const permittedNames = new Set(permitted.map((tool) => tool.name));
  const grant = resolution.state === "active" ? resolution.grant : null;
  const grantId = grant?.grantId;

  const identity = { subject: principal.subject, issuer: principal.issuer, clientId: principal.clientId };
  const connection = { state: resolution.state, reason: "reason" in resolution ? resolution.reason : resolution.state, changedAt: "at" in resolution ? resolution.at : null, endsAt: grant?.expiresAt };
  const instructions = buildInstructions({
    opening: "Assist With Family History is the person's private research and story workspace.",
    authority: MCP_AUTHORITY_INSTRUCTIONS,
    connectionNow: `Actual connection: ${connection.state}; reason: ${connection.reason}${connection.changedAt ? `; changed ${new Date(connection.changedAt).toISOString()}` : ""}; end date ${connection.endsAt ? new Date(connection.endsAt).toISOString() : "none"}. Call family_history_connection for current state, revision, powers and limits.`,
    sections: [
      "When using family_history_limit_connection, include the current revision and a unique opId. A retry of the same operation is safe.",
      QUEUE_AI_INSTRUCTIONS,
      "Read counter-only storage in upload replies and in the brief when available. A USAGE_LIMIT_REACHED refusal affects one upload; keep this connection and retry the same operation after room is available. Start research with family_history_get_brief if tools/list includes it; if emptyVault is true, follow brief.onboarding and family_history_get_playbooks. Use permitted search and context tools to find and hydrate stable IDs before editing.",
    ],
  });

  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
    // The SDK echoes serverInfo on every modern response. Keep the brief on
    // discovery and initialize so record reads retain their wire budgets.
    ...(includeSiteBrief ? { description: SITE_BRIEF } : {}),
  }, {
    instructions,
    maxToolInputElements: MAX_MCP_TOOL_INPUT_ELEMENTS,
  });

  const OUTLINE_NOTE = "Outline: call family_history_describe_tools with this tool name for every item field. Calls are validated against the full schema.";

  /** Exactly what was registered, for family_history_describe_tools. */
  const registeredSchemas = new Map<string, {
    schema: z.ZodType;
    annotations: Record<string, boolean>;
    publishedSchema?: Readonly<Record<string, unknown>>;
  }>();

  /** The transport dispatches old names to these canonical registrations. */
  const registerTool = (
    canonicalName: string,
    config: {
      inputSchema: z.ZodType;
      describeSchema?: z.ZodType;
      annotations: Record<string, boolean>;
      outline?: boolean;
      publishedSchema?: Readonly<Record<string, unknown>>;
      meta?: Record<string, unknown>;
    },
    handler: (input: any, reportedModel?: string) => Promise<any>,
  ) => {
    const tool = findTool(canonicalName);
    if (!tool || !permittedNames.has(tool.name)) return;
    registeredSchemas.set(tool.name, {
      schema: config.describeSchema ?? config.inputSchema,
      annotations: config.annotations,
      publishedSchema: config.publishedSchema,
    });
    server.registerTool(tool.name, {
      title: tool.title,
      description: tool.description,
      // The largest write tools publish an outline so the whole list stays
      // small; the full schema is one family_history_describe_tools call away.
      inputSchema: config.outline
        ? outlineInputSchema(config.inputSchema, OUTLINE_NOTE)
        : compactInputSchema(config.inputSchema, config.publishedSchema, { omitDefaultDialect: true }),
      annotations: config.annotations,
      ...(config.meta ? { _meta: config.meta } : {}),
    }, ((input: any, context: ServerContext) => handler(input, modelForCall?.(context))) as any);
  };

  // Real calls only; listing tools is not use. Last-used is bookkeeping, not
  // authority: a stamp the resolver already read as fresh costs nothing, and a
  // stale one is refreshed by a scheduled mutation so no read path ever holds a
  // write lock on the grant row (or retries on its conflicts).
  let touchScheduled = false;
  const touch = async (toolName: string) => {
    if (!grantId || touchScheduled) return;
    const lastUsedAt = grant?.lastUsedAt;
    if (typeof lastUsedAt === "number" && Date.now() - lastUsedAt < GRANT_USE_TOUCH_DEBOUNCE_MS) return;
    touchScheduled = true;
    try {
      await actionCtx.scheduler.runAfter(0, grants.touchGrantUse, {
        grantId: grantId as any,
        vaultOwnerId: principal.subject,
        toolName,
      });
    } catch {
      /* never let bookkeeping fail a call the person approved */
    }
  };

  const read = async (toolName: string, run: () => Promise<unknown>, { touchGrant = true, retry }: { touchGrant?: boolean; retry?: string } = {}) => {
    try {
      const result = toolResult(await run());
      if (touchGrant) await touch(toolName);
      return result;
    } catch (error) {
      return toolError(error, retry);
    }
  };

  const write = async (toolName: string, fn: any, input: Record<string, unknown>, reportedModel?: string) => {
    try {
      const { operationId: op, ...semanticInput } = input;
      const result = toolResult(await actionCtx.runMutation(fn, {
        principal,
        grantId,
        reportedModel,
        operationId: op,
        requestHash: await hashMcpInput({ toolName, ...semanticInput }),
        input: semanticInput,
      }));
      await touch(toolName);
      return result;
    } catch (error) {
      return toolError(error);
    }
  };

  const writeAction = async (toolName: string, fn: any, input: Record<string, unknown>) => {
    try {
      const { operationId: op, ...semanticInput } = input;
      const response = await actionCtx.runAction(fn, {
        principal,
        grantId,
        operationId: op,
        requestHash: await hashMcpInput({ toolName, ...semanticInput }),
        input: semanticInput,
      });
      if(response?.uploadRefusal)return mcpUploadRefusal(response.uploadRefusal, response.storageWarning, response.storage);
      const result=toolResult(response);
      await touch(toolName);
      return result;
    } catch (error) {
      return toolError(error);
    }
  };

  const limitConnectionInputSchema = z.object({
    action: z.enum(["limit", "pause", "revoke"]), revision: z.number().int().nonnegative(), opId: z.string().min(1).max(160),
    removeScopes: z.array(z.string()).optional(), endsAt: z.number().optional(), reason: z.string().max(300).optional(),
  }).strict();
  const describeConnection = async () => {
    const describe = () => actionCtx.runQuery(grants.describeCallingConnection, identity);
    const report = await describe();
    if (resolution.state !== "active" || report.state !== "active") return report;

    const key = process.env.CLERK_SECRET_KEY?.trim();
    const canReadUserInfo = oauthToken && principal.scopes.some(scope => scope === "email" || scope === "profile");
    const profile = key ? await readClerkConnectionProfile(principal.subject, key)
      : canReadUserInfo ? await readClerkUserInfo(principal, oauthToken)
      : null;
    // A pause, revocation or erasure during the external read takes effect before returning identity.
    const current = profile ? await describe() : report;
    if (current.state !== "active") return current;
    return { ...current, email: profile?.email ?? null, displayName: profile?.displayName ?? null, siteUserId: principal.subject, note: SITE_LOGIN_ID_NOTE };
  };
  /** Connection and discovery tools, described by family_history_describe_tools too. */
  const connectionTools = new Map<string, { title: string; description: string; power: string; writes: boolean }>();
  for (const tool of FAMILY_HISTORY_CONTROL_TOOLS) {
    const isRead = tool.name === "family_history_connection";
    const inputSchema = isRead ? z.object({}).strict() : limitConnectionInputSchema;
    const annotations = { readOnlyHint: isRead, destructiveHint: false, idempotentHint: true };
    registeredSchemas.set(tool.name, { schema: inputSchema, annotations });
    connectionTools.set(tool.name, { title: tool.title, description: tool.description, power: "connection control", writes: !isRead });
    server.registerTool(tool.name, { title: tool.title, description: tool.description, inputSchema, annotations,
    }, (async (input: Record<string, unknown>) => {
      try {
        const result = isRead ? await describeConnection()
          : await actionCtx.runMutation(grants.limitCallingConnection, {
            ...identity,
            ...(input as z.infer<typeof limitConnectionInputSchema>),
          });
        // Reading the connection is a read: its use stamp is debounced and
        // scheduled, never written inline. Narrowing it is a write already.
        try {
          if (!isRead) await actionCtx.runMutation(grants.touchCallingConnection, { ...identity, toolName: tool.name });
          else if (!touchScheduled && !(typeof grant?.lastUsedAt === "number" && Date.now() - grant.lastUsedAt < GRANT_USE_TOUCH_DEBOUNCE_MS)) {
            touchScheduled = true;
            await actionCtx.scheduler.runAfter(0, grants.touchCallingConnection, { ...identity, toolName: tool.name });
          }
        } catch { /* Usage bookkeeping cannot change a control result. */ }
        return toolResult(result);
      } catch (error) { return toolError(error); }
    }) as any);
  }

  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
  const writeSafe = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };

  // Two-tier discovery. Both describe only this connection's permitted tools,
  // so neither can reveal or widen anything tools/list would not.
  // A refused connection (no permitted tools) keeps only its control tools.
  const [listToolsInfo, describeToolsInfo] = FAMILY_HISTORY_DISCOVERY_TOOLS;
  const listToolsSchema = z.object({}).strict();
  const describeToolsSchema = z.object({ names: z.array(z.string().min(1).max(80)).min(1).max(FAMILY_HISTORY_MCP_LIMITS.describeToolsPerCall) }).strict();
  if (permitted.length > 0) {
    for (const [info, schema] of [[listToolsInfo, listToolsSchema], [describeToolsInfo, describeToolsSchema]] as const) {
      registeredSchemas.set(info.name, { schema, annotations: readOnly });
      connectionTools.set(info.name, { title: info.title, description: info.description, power: "tool discovery", writes: false });
    }
  }
  if (permitted.length > 0) server.registerTool(listToolsInfo.name, {
    title: listToolsInfo.title, description: listToolsInfo.description,
    inputSchema: listToolsSchema, annotations: readOnly,
  }, (async () => toolResult({
    connection: [...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS].map(tool => tool.name),
    // Compact rows: power drops the shared "family_history:" prefix, and only
    // tools that write say so.
    tools: permitted.map(tool => ({
      name: tool.name, title: tool.title,
      power: tool.activeGrantOnly ? "active connection" : tool.requiredScope.replace(/^family_history:/, ""),
      ...(tool.writes ? { writes: true } : {}), ...(tool.alias ? { alias: tool.alias } : {}),
    })),
    count: permitted.length,
    nextRecommendedTool: describeToolsInfo.name,
  })) as any);
  if (permitted.length > 0) server.registerTool(describeToolsInfo.name, {
    title: describeToolsInfo.title, description: describeToolsInfo.description,
    inputSchema: describeToolsSchema,
    annotations: readOnly,
  }, (async ({ names }: { names: string[] }) => {
    try {
      return toolResult({ tools: names.map((requested) => {
        const connectionTool = connectionTools.get(requested);
        const connectionSchema = connectionTool && registeredSchemas.get(requested);
        if (connectionTool && connectionSchema) {
          return {
            name: requested, ...connectionTool, annotations: connectionSchema.annotations,
            inputSchema: (compactInputSchema(connectionSchema.schema) as any)["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
          };
        }
        const tool = findTool(requested);
        const registered = tool && registeredSchemas.get(tool.name);
        if (!tool || !registered) {
          return { name: requested, available: false, reason: "Not a tool this connection may call. Use family_history_list_tools." };
        }
        const standard = compactInputSchema(registered.schema, registered.publishedSchema)["~standard"];
        return {
          name: tool.name, ...(tool.alias ? { alias: tool.alias } : {}), title: tool.title,
          description: tool.description, power: tool.activeGrantOnly ? "active connection" : tool.requiredScope,
          writes: tool.writes, annotations: registered.annotations,
          inputSchema: standard.jsonSchema.input({ target: "draft-2020-12" }),
        };
      }) });
    } catch (error) { return toolError(error); }
  }) as any);

  registerTool("send_feedback", {
    inputSchema: feedbackInput,
    publishedSchema: sendFeedbackTool.inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, input => read(sendFeedbackTool.name, async () => {
    if (!validateSendFeedback(input)) {
      machineFailure("VALIDATION_ERROR", "Check the feedback category, message, and reply email.", "Include a reply email only when the person supplies it for this request.");
    }

    // Resolve the grant again at the side-effect boundary. A call that started
    // before a pause or revocation must not use its earlier discovery result.
    const current = await actionCtx.runQuery(grants.resolveActiveReadOnly, identity);
    const live = current.needsWrite ? { state: "absent" as const } : current.resolution;
    const access = decideToolAccess({ toolName: sendFeedbackTool.name, resolution: live, now: Date.now(), input });
    if (!access.allowed) machineFailure(access.code, access.message, access.recovery);
    if (live.state !== "active" || live.grant.grantId !== grantId) {
      machineFailure("GRANT_REVOKED", "This approval is no longer current.", "Check the connection before sending feedback.");
    }

    const secret = process.env.FEEDBACK_HUB_SHARED_SECRET ?? "";
    if (secret.trim().length < 32 || !/^[\w:.-]{1,160}$/.test(principal.subject)) {
      throw new Error("Feedback unavailable");
    }
    const hub = new URL(process.env.FEEDBACK_HUB_URL?.trim() || FEEDBACK_HUB_DEFAULT_URL);
    if (hub.protocol !== "https:" || hub.username || hub.password || hub.pathname !== "/api/feedback" || hub.search || hub.hash) {
      throw new Error("Feedback unavailable");
    }
    return sendFeedbackFromMcp(input, {
      sourceProductId: FEEDBACK_PRODUCT_ID,
      sender: { provider: "clerk", subject: principal.subject },
    }, secret, hub.origin);
  }, { retry: `Use the feedback form at https://assistwithfamilyhistory.com/feedback or email ${SUPPORT_EMAIL}.` }));

  registerTool("family_history_archive_record", {
    inputSchema: z.object({ operationId, acknowledgeContactDetails: contactAcknowledgement.optional(), restoreAsPrivate: z.boolean().optional(), kind: z.enum(["person", "relationship", "event", "source", "place", "topic", "story", "research_task", "research_finding"]), id, expectedUpdatedAt: z.number(), action: z.enum(["archive", "restore"]) }).strict(),
    annotations: writeSafe,
  }, (input, reportedModel) => write("family_history_archive_record", mcp.archiveRecord, input, reportedModel));

  registerTool("family_history_archive_records_batch", {
    inputSchema: z.object({
      operationId: batchOperationId,
      acknowledgeContactDetails: contactAcknowledgement.optional(),
      items: z.array(z.object({ restoreAsPrivate: z.boolean().optional(), kind: z.enum(["person", "relationship", "event", "source", "place", "topic", "story", "research_task", "research_finding"]), id, expectedUpdatedAt: z.number(), action: z.enum(["archive", "restore"]) }).strict()).min(1).max(FAMILY_HISTORY_MCP_LIMITS.archiveBatchItems),
    }).strict(),
    annotations: writeSafe,
  }, async (input: any, reportedModel) => {
    const now = Date.now();
    const results: Array<Record<string, unknown>> = [];
    // In order: a later item may restore what an earlier one archived.
    for (const [index, item] of (input.items as Array<Record<string, unknown>>).entries()) {
      const single = { operationId: `${input.operationId}:${index}`, ...(input.acknowledgeContactDetails ? { acknowledgeContactDetails: input.acknowledgeContactDetails } : {}), ...item };
      const where = { index, kind: item.kind, id: item.id };
      const decision = decideToolAccess({ toolName: "family_history_archive_record", resolution, now, input: single });
      if (!decision.allowed) { results.push({ ...where, ok: false, error: { code: decision.code, message: decision.message, recovery: decision.recovery } }); continue; }
      const { operationId: op, ...semanticInput } = single;
      try {
        const result = await actionCtx.runMutation(mcp.archiveRecord, {
          principal, grantId, operationId: op, reportedModel,
          requestHash: await hashMcpInput({ toolName: "family_history_archive_record", ...semanticInput }),
          input: semanticInput,
        });
        results.push({ ...where, ok: true, result });
      } catch (error) {
        results.push({ ...where, ok: false, error: errorPayload(error) });
      }
    }
    const ok = results.filter(result => result.ok).length;
    if (ok > 0) await touch("family_history_archive_records_batch");
    return toolResult({ results, counts: { ok, failed: results.length - ok } });
  });

  registerTool("family_history_lookup_records", {
    inputSchema: lookupRecordsSchema,
    annotations: readOnly, outline: true,
  }, input => read("family_history_lookup_records", () =>
    actionCtx.runQuery(mcp.lookupRecords, { principal, grantId, input })));

  registerTool("family_history_get_brief", {
    inputSchema: z.object({}).strict(),
    annotations: readOnly,
  }, () => read("family_history_get_brief", () => actionCtx.runQuery(mcp.getBrief, {
    principal,
    grantId,
    queueRead: !!grant && effectiveScopes(grant).some(scope => scope === "family_history:queue:read" || scope === "family_history:queue:work"),
    queueItemIds: grant?.boundary.queueItemIds?.length ? (grant.boundary.queueItemIds as Id<"queueItems">[]) : undefined,
    wholeWorkspace: grant?.boundary.kind !== "selected_people",
    canWriteResearch: permittedNames.has("family_history_import_gedcom") || permittedNames.has("family_history_import_tree_batch"),
  })));

  registerTool("family_history_get_gap_radar", {
    inputSchema: z.object({ personId: id.optional(), limit: z.number().int().min(1).max(GAP_RADAR_LIMIT).optional() }).strict(),
    annotations: readOnly,
  }, input => read(GAP_RADAR_TOOL, () => actionCtx.runQuery(mcp.getGapRadar, {
    principal, grantId, ...input,
  }), { touchGrant: false }));

  registerTool("family_history_lookup_historical_place", {
    inputSchema: z.object({
      placeName: z.string().max(PLACE_REFERENCE_INPUT_MAX).optional().describe("Public place name for Wikidata."),
      usAddress: z.string().max(PLACE_REFERENCE_INPUT_MAX).optional().describe("Public current U.S. street address for the Census Geocoder."),
    }).strict().superRefine((input, context) => {
      try {
        parsePlaceReferenceInput(input);
      } catch (error) {
        context.addIssue({ code: "custom", message: (error as Error).message });
      }
    }),
    annotations: { ...readOnly, openWorldHint: true },
  }, input => read(PLACE_REFERENCE_TOOL, async () => {
    try {
      return await resolvePlaceReference(actionCtx, principal.subject, input);
    } catch (error) {
      if (error instanceof PlaceReferenceAccountDeleted) {
        machineFailure("FORBIDDEN", error.message, "Use an active account with an approved AI connection.");
      }
      throw error;
    }
  }));

  registerTool("family_history_get_playbooks", {
    inputSchema: z.object({
      playbookId: z.string().trim().min(1).max(80).optional(),
      includeArchives: z.boolean().optional(),
    }).strict(),
    annotations: readOnly,
  }, input => read("family_history_get_playbooks", () => actionCtx.runQuery(mcp.getPlaybooks, {
    principal, grantId, ...input,
  }), { touchGrant: false }));

  registerTool("family_history_search", {
    inputSchema: z.object({
      query: z.string().trim().min(1).max(200),
      kinds: z.array(z.enum(["person", "source", "place", "topic", "story", "research_task", "research_finding", "event"])).max(8).optional(),
      limit: z.number().int().min(1).max(FAMILY_HISTORY_MCP_LIMITS.searchLimit).default(25),
      cursor: z.string().max(40).describe("nextCursor from the previous page of the same search.").optional(),
    }).strict(),
    annotations: readOnly,
  }, (input: any) => read("family_history_search", async () => {
    const result = await actionCtx.runQuery(mcp.search, {
      principal, ...input, personIds: grant?.boundary.kind === "selected_people" ? grant.boundary.personIds ?? [] : undefined,
    });
    const personIds = result.results.filter(row => row.kind === "person" && row.living === false).map(row => String(row.id));
    const thumbs = personIds.length && grant && effectiveScopes(grant).includes("family_history:evidence:read")
      ? await actionCtx.runQuery(internal.mcpEvidence.mainEvidenceThumbnails, { principal, grantId, personIds }).catch(() => ({} as Record<string, string>))
      : {};
    return { ...result, results: result.results.map(row => row.kind === "person" ? { ...row, mainThumbUrl: thumbs[String(row.id)] ?? null } : row) };
  }));

  /**
   * Summary first. A person summary is one query; named sections or view
   * "full" add exactly the existing full reads, and "full" returns the same
   * shape the tool always returned, so no detail was removed, only deferred.
   */
  const hydrateContext = async (input: ContextRequest, inBatch = false): Promise<unknown> => {
    const wanted = input.sections?.length ? new Set(input.sections) : null;
    const view = wanted ? "sections" : input.view ?? "summary";
    const personIds = grant?.boundary.kind === "selected_people" ? grant.boundary.personIds ?? [] : undefined;
    if (input.kind === "person") {
      if (wanted && [...wanted].some(name => !(PERSON_CONTEXT_SECTIONS as readonly string[]).includes(name))) {
        unknownSections([...wanted], PERSON_CONTEXT_SECTIONS);
      }
      if (view === "summary") {
        return await actionCtx.runQuery(mcp.getPersonSummary, {
          principal, grantId, personIdentifier: input.id, personIds, ...(inBatch ? { relativeLimit: 6, compact: true } : {}),
        });
      }
      const [rawWorkspace, summary] = await Promise.all([
        actionCtx.runQuery(vault.getPersonWorkspace, { vaultOwnerId: principal.subject, personIdentifier: input.id }),
        wanted ? actionCtx.runQuery(mcp.getPersonSummary, { principal, grantId, personIdentifier: input.id, personIds }) : null,
      ]);
      const workspace = compactPersonWorkspace(rawWorkspace, personIds);
      if (!workspace?.person?._id) return workspace;
      // The person as each record names them, and their typed connections.
      const originals = !wanted || wanted.has("recordPersonas") || wanted.has("connections")
        ? await actionCtx.runQuery(mcp.getPersonOriginals, { principal, grantId, personId: String(workspace.person._id), personIds })
        : null;
      const full: Record<string, unknown> = { ...workspace, ...originals, truncated: workspace.truncated || !!originals?.truncated };
      if (!wanted) return full;
      return { ...summary, view: "sections", ...Object.fromEntries([...wanted].map(name => [name, full[name]])), truncated: full.truncated };
    }
    const full = await actionCtx.runQuery(mcp.getRecordContext, { principal, grantId, kind: input.kind, id: input.id });
    if (!full || view === "full") return full;
    return projectRecordContext(full as Record<string, unknown>, wanted);
  };

  registerTool("family_history_get_context", {
    inputSchema: contextRequest,
    annotations: readOnly,
  }, async (input: any) => {
    // The boundary is decided before any lookup, so an out-of-boundary refusal
    // cannot double as an existence check.
    const decision = decideToolAccess({
      toolName: "family_history_get_context",
      resolution,
      now: Date.now(),
      input,
    });
    if (!decision.allowed) return refusalResult(decision);
    return read("family_history_get_context", () => hydrateContext(input));
  });

  registerTool("family_history_get_contexts", {
    inputSchema: z.object({ items: z.array(contextRequest).min(1).max(FAMILY_HISTORY_MCP_LIMITS.contextBatchItems) }).strict(),
    annotations: readOnly,
  }, async (input: { items: ContextRequest[] }) => {
    const now = Date.now();
    return read("family_history_get_contexts", async () => {
      const results = await Promise.all(input.items.map(async (item, index) => {
        const where = { index, kind: item.kind, id: item.id };
        // Each item gets the single-record decision, before any lookup.
        const decision = decideToolAccess({ toolName: "family_history_get_context", resolution, now, input: item });
        if (!decision.allowed) return { ...where, ok: false, error: { code: decision.code, message: decision.message, recovery: decision.recovery } };
        try {
          const context = await hydrateContext(item, true);
          return context === null || context === undefined
            ? { ...where, ok: false, error: { code: "NOT_FOUND", message: "No readable record has this id.", recovery: "Search again for a current id." } }
            : { ...where, ok: true, context };
        } catch (error) {
          return { ...where, ok: false, error: errorPayload(error) };
        }
      }));
      const ok = results.filter(result => result.ok).length;
      return {
        results, counts: { ok, failed: results.length - ok },
        // Person summaries here name up to six closest relatives (parents first) and
        // list section names once, here; counts.relationships gives the full total.
        sections: PERSON_CONTEXT_SECTIONS,
        next: "Ask family_history_get_context with sections, or view \"full\", for any one record.",
      };
    });
  });

  registerTool("family_history_get_evidence", {
    inputSchema: z.object({
      items: z.array(z.object({
        kind: z.enum(["media", "document"]),
        id,
      }).strict()).min(1).max(FAMILY_HISTORY_MCP_LIMITS.evidenceItems),
      delivery: z.literal("original").optional(),
      cursor: z.string().max(160).describe("Reuse nextCursor with identical, ordered items.").optional(),
    }).strict().refine(input => !input.delivery || (input.cursor === undefined && input.items.length === 1 && input.items[0].kind === "media"), {
      message: "Request an exact original using one media item.",
    }),
    annotations: readOnly,
  }, async (input: any) => {
    try {
      if (input.delivery === "original") {
        // Never put a bearer link on a provider or backend hostname, even if
        // someone has pointed the configured transport resource at one.
        const resource = requiredUrl("MCP_RESOURCE_URL");
        if (resource.hostname !== CANONICAL_RESOURCE_HOST || !grantId) throw new Error("Evidence is unavailable.");
        const token = crypto.randomUUID();
        const [{ id: mediaId }] = input.items;
        const link = await actionCtx.runMutation(internal.mcpEvidence.mintOriginalLink, {
          principal, grantId, mediaId, tokenHash: await hashMcpInput(token),
        });
        await touch("family_history_get_evidence");
        if (!link || !await actionCtx.runQuery(internal.mcpEvidence.resolveOriginalLink, { token })) {
          return toolResult({ delivered: [], skipped: [{ id: mediaId, kind: "media", reason: "ORIGINAL_UNAVAILABLE", whatToDo: "Request the usual evidence view if available. The original needs separate review when only a cleaned copy is approved." }] });
        }
        return toolResult({ id: mediaId, kind: "media", original: { url: new URL(`${EVIDENCE_ORIGINAL_PATH}${token}`, resource.origin).toString(), expiresAt: link.expiresAt } });
      }
      return await deliverEvidence(actionCtx, { principal, grantId, items: input.items }, input.cursor,
        () => touch("family_history_get_evidence"));
    } catch (error) {
      return toolError(error);
    }
  });

  registerTool("family_history_list_evidence", {
    inputSchema: z.object({
      personId: id.optional(), sourceId: id.optional(), cursor: z.string().max(3000).optional(),
      limit: z.number().int().min(1).max(24).optional(),
    }).strict().refine(input => !!input.personId || !!input.sourceId, { message: "Supply a personId or sourceId." }),
    annotations: readOnly,
  }, input => read("family_history_list_evidence", () => actionCtx.runQuery(internal.mcpEvidence.listEvidenceMedia, {
    principal, grantId, ...input,
  })));

  registerTool("family_history_evidence_upload_control", {
    inputSchema: z.object({
      action: z.enum(["upload_status", "cancel_upload", "cancel_batch", "close_batch"]),
      uploadRef: z.string().min(20).max(120).optional(),
      batchRef: batchOperationId.optional(),
      cancelUnfinished: z.boolean().optional(),
    }).strict().refine(input => !!input.uploadRef !== !!input.batchRef &&
      (input.action !== "cancel_upload" || !!input.uploadRef) &&
      (input.action !== "cancel_batch" || !!input.batchRef) &&
      (input.cancelUnfinished === undefined || input.action === "close_batch"), {
      message: "Supply one reference. Use uploadRef for cancel_upload and batchRef for cancel_batch.",
    }),
    annotations: writeSafe,
  }, input => read("family_history_evidence_upload_control", () => actionCtx.runMutation(internal.mediaEvidenceControl.controlEvidenceUploads, {
    principal, grantId, ...input,
  })));

  registerTool("family_history_attach_evidence", {
    inputSchema: attachEvidenceInput,
    annotations: writeSafe,
    meta: { "openai/fileParams": ["file", "files"] },
  }, async (input: z.infer<typeof attachEvidenceInput>) => {
    const toolName = "family_history_attach_evidence";
    const decision = decideToolAccess({ toolName, resolution, now: Date.now(), input });
    if (!decision.allowed) return refusalResult(decision);
    const { operationId: op, file, files, url, mode, personId, additionalPersonIds, sourceId, ...declared } = input;
    const target = { personId, additionalPersonIds, sourceId };
    const photoInput = (attachment?: z.infer<typeof nativeEvidenceFile>) => ({
      ...declared, target,
      mode: mode ?? (attachment ? "chat_attachment" as const : "fetch_url" as const),
      downloadUrl: attachment?.download_url ?? url!,
      fileId: attachment?.file_id,
      fileType: attachment?.mime_type?.split(";", 1)[0].trim().toLowerCase(),
      fileName: declared.fileName ?? attachment?.file_name,
      contentType: (declared.contentType ?? attachment?.mime_type)?.split(";", 1)[0].trim().toLowerCase(),
    });
    try {
      if (files) {
        const requestHash = await hashMcpInput({
          toolName, target, ...declared, files: files.map(item => ({ id: item.file_id, type: photoInput(item).fileType })),
        });
        await actionCtx.runMutation(internal.mediaEvidenceControl.bindEvidencePull, {
          principal, grantId, operationId: op, requestHash, input: target,
        });
        const items = [];
        for (const [index, attachment] of files.entries()) {
          const operationId = `${op}:file:${index}`;
          try {
            const result = await actionCtx.runAction(mediaEvidence.pullMcpEvidencePhoto, {
              principal, grantId, operationId, input: { ...photoInput(attachment), batchFingerprint: requestHash },
            });
            items.push("uploadRefusal" in result
              ? { index, operationId, ok: false, error: mcpUploadRefusal(result.uploadRefusal).structuredContent.error }
              : { index, operationId, ok: true, result });
          } catch (error) {
            items.push({ index, operationId, ok: false, error: errorPayload(error) });
          }
        }
        const attached = items.filter(item => item.ok).length;
        if (attached) await touch(toolName);
        return toolResult({ items, counts: { attached, failed: items.length - attached } });
      }
      const result = await actionCtx.runAction(mediaEvidence.pullMcpEvidencePhoto, {
        principal, grantId, operationId: op, input: photoInput(file),
      });
      if ("uploadRefusal" in result) return mcpUploadRefusal(result.uploadRefusal, result.storageWarning, result.storage);
      await touch(toolName);
      return toolResult(result);
    } catch (error) {
      return toolError(error);
    }
  });

  const runHarvestBatch = async (
    toolName: string,
    singleTool: string,
    input: { operationId: string; items: Array<Record<string, unknown>> },
    run: (args: { principal: typeof principal; grantId: typeof grantId; operationId: string; requestHash: string; input: Record<string, unknown> }) => Promise<any>,
    upload?: "begin" | "finish",
  ) => {
    const results: Array<Record<string, unknown>> = [];
    let ok = 0;
    let deduplicated = 0;
    for (const [index, item] of input.items.entries()) {
      const { beginIndex, ...semanticInput } = item;
      const op = `${input.operationId}:${beginIndex ?? index}`;
      const where = { index, operationId: op };
      const decision = decideToolAccess({
        toolName: singleTool, resolution, now: Date.now(), input: { ...semanticInput, operationId: op },
      });
      if (!decision.allowed) {
        const { code, message, recovery } = decision;
        results.push({ ...where, ok: false, error: { code, message, recovery } });
        continue;
      }
      try {
        const response = await run({
          principal, grantId, operationId: op,
          requestHash: await hashMcpInput({ toolName: singleTool, ...semanticInput }),
          input: semanticInput,
        });
        if (response.uploadRefusal) {
          const refusal = mcpUploadRefusal(response.uploadRefusal, response.storageWarning, response.storage);
          results.push({ ...where, ok: false, error: refusal.structuredContent.error });
          continue;
        }
        if (upload === "begin" && response.deduplicated) deduplicated += 1;
        else ok += 1;
        const result = { ...response };
        delete result.storage;
        delete result.storageWarning;
        delete result.storageNote;
        results.push({ ...where, ok: true, result });
      } catch (error) {
        results.push({ ...where, ok: false, error: errorPayload(error) });
      }
    }
    if (ok + deduplicated > 0) await touch(toolName);
    const counts = { ok, failed: results.length - ok - deduplicated, ...(upload === "begin" ? { deduplicated } : {}) };
    if (!upload) return toolResult({ results, counts });
    const storage = await actionCtx.runQuery(internal.usageLimits.storageInternal, { ownerId: principal.subject.trim() });
    const storageWarning = storageWarningFor(storage);
    return toolResult({ results, counts, batchRef: input.operationId, storage, ...(storageWarning ? { storageWarning } : {}) });
  };

  registerTool("family_history_begin_evidence_upload", {
    inputSchema: beginEvidenceUploadItem.extend({ operationId }),
    annotations: writeSafe,
  }, (input: any) => {
    const decision = decideToolAccess({
      toolName: "family_history_begin_evidence_upload",
      resolution,
      now: Date.now(),
      input,
    });
    if (!decision.allowed) return Promise.resolve(refusalResult(decision));
    return writeAction(
      "family_history_begin_evidence_upload",
      mediaEvidence.beginMcpEvidenceUpload,
      input,
    );
  });

  registerTool("family_history_finish_evidence_upload", {
    inputSchema: finishEvidenceUploadItem.extend({ operationId }),
    annotations: writeSafe,
  }, (input: any) => writeAction(
    "family_history_finish_evidence_upload",
    mediaEvidence.finishMcpEvidenceUpload,
    input,
  ));

  registerTool("family_history_begin_evidence_uploads_batch", {
    inputSchema: z.object({
      operationId: batchOperationId,
      items: z.array(beginEvidenceUploadItem).min(1).max(FAMILY_HISTORY_MCP_LIMITS.beginEvidenceUploadBatchItems),
    }).strict(),
    annotations: writeSafe, outline: true,
  }, async (input: { operationId: string; items: z.infer<typeof beginEvidenceUploadItem>[] }) => {
    try {
      await actionCtx.runMutation(internal.mediaEvidenceControl.registerEvidenceUploadBatch, {
        principal, grantId, batchRef: input.operationId, expected: input.items.length,
        requestHash: await hashMcpInput(input.items),
      });
      return await runHarvestBatch("family_history_begin_evidence_uploads_batch", "family_history_begin_evidence_upload", input,
        args => actionCtx.runAction(mediaEvidence.beginMcpEvidenceUpload, {
          ...args, batchRef: input.operationId,
          input: beginEvidenceUploadItem.parse(args.input) as FunctionArgs<typeof mediaEvidence.beginMcpEvidenceUpload>["input"],
        }), "begin");
    } catch (error) {
      return toolError(error);
    }
  });

  registerTool("family_history_finish_evidence_uploads_batch", {
    inputSchema: z.object({
      operationId: batchOperationId,
      items: z.array(finishEvidenceUploadItem.extend({
        beginIndex: z.number().int().min(0).max(FAMILY_HISTORY_MCP_LIMITS.beginEvidenceUploadBatchItems - 1).optional(),
      })).min(1).max(FAMILY_HISTORY_MCP_LIMITS.finishEvidenceUploadBatchItems),
    }).strict().refine(input => {
      const indices = input.items.map((item, index) => item.beginIndex ?? index);
      return new Set(indices).size === indices.length;
    }, { message: "Each item must use a different begin index." }),
    annotations: writeSafe,
  }, input => runHarvestBatch("family_history_finish_evidence_uploads_batch", "family_history_finish_evidence_upload", input,
    args => actionCtx.runAction(mediaEvidence.finishMcpEvidenceUpload, { ...args, input: finishEvidenceUploadItem.parse(args.input) }), "finish"));

  registerTool("family_history_save_person", {
    inputSchema: withOperation(personSave),
    annotations: writeSafe,
  }, (input: any, reportedModel) => write("family_history_save_person", mcp.savePerson, input, reportedModel));

  registerTool("family_history_save_relationship", {
    inputSchema: withOperation(relationshipSave),
    annotations: writeSafe,
  }, (input: any, reportedModel) => write("family_history_save_relationship", mcp.saveRelationship, input, reportedModel));

  registerTool("family_history_save_event", {
    inputSchema: withOperation(eventSave),
    annotations: writeSafe,
  }, (input: any, reportedModel) => write("family_history_save_event", mcp.saveEvent, input, reportedModel));

  registerTool("family_history_save_source_evidence", {
    inputSchema: withOperation(evidenceSave),
    annotations: writeSafe, outline: true,
  }, (input: any, reportedModel) => write("family_history_save_source_evidence", mcp.saveSourceEvidence, input, reportedModel));

  registerTool("family_history_save_research_work", {
    inputSchema: withOperation(researchSave),
    annotations: writeSafe, outline: true,
  }, (input: any, reportedModel) => write("family_history_save_research_work", mcp.saveResearchWork, input, reportedModel));

  registerTool("family_history_search_coverage", {
    inputSchema: searchCoverageSchema,
    annotations: readOnly, outline: true,
  }, (input: any) => read("family_history_search_coverage", () =>
    actionCtx.runQuery(internal.searchCoverage.searchCoverage, { principal, grantId, input })));

  registerTool("family_history_get_search_attempt", {
    inputSchema: getSearchAttemptSchema,
    annotations: readOnly,
  }, ({ attemptId }: { attemptId: string }) => read("family_history_get_search_attempt", () =>
    actionCtx.runQuery(internal.searchCoverage.getSearchAttempt, { principal, grantId, attemptId })));

  registerTool("family_history_reserve_search", {
    inputSchema: reserveSearchSchema,
    annotations: writeSafe, outline: true,
  }, (input: any, reportedModel) => write("family_history_reserve_search", internal.searchCoverage.reserveSearch, input, reportedModel));

  registerTool("family_history_record_search", {
    inputSchema: recordSearchSchema,
    annotations: writeSafe, outline: true,
  }, (input: any, reportedModel) => write("family_history_record_search", internal.searchCoverage.recordSearch, input, reportedModel));

  registerTool("family_history_save_story_work", {
    inputSchema: withOperation(storySave),
    annotations: writeSafe,
  }, (input: any, reportedModel) => write("family_history_save_story_work", mcp.saveStoryWork, input, reportedModel));

  registerTool("family_history_unpublish_story", {
    inputSchema: z.object({ operationId, storyId: id, expectedUpdatedAt: z.number() }).strict(),
    annotations: writeSafe,
  }, (input: any, reportedModel) => write("family_history_unpublish_story", mcp.unpublishStory, input, reportedModel));

  registerTool("family_history_save_records", {
    inputSchema: z.object({
      operationId,
      summary: z.string().trim().min(1).max(1_000),
      people: z.array(batchPersonSave).max(FAMILY_HISTORY_MCP_LIMITS.batchPeople).optional(),
      relationships: z.array(batchRelationshipSave).max(FAMILY_HISTORY_MCP_LIMITS.batchRelationships).optional(),
      events: z.array(batchEventSave).max(FAMILY_HISTORY_MCP_LIMITS.batchEvents).optional(),
      evidence: z.array(batchEvidenceSave).max(FAMILY_HISTORY_MCP_LIMITS.batchEvidence).optional(),
      acknowledgeContactDetails: contactAcknowledgement.optional(),
      stories: z.array(batchStorySave).max(FAMILY_HISTORY_MCP_LIMITS.batchStories).optional(),
      places: z.array(placeSave).max(FAMILY_HISTORY_MCP_LIMITS.batchPlaces).optional(),
      topics: z.array(topicSave).max(FAMILY_HISTORY_MCP_LIMITS.batchTopics).optional(),
      connections: z.array(connectionSave).max(FAMILY_HISTORY_MCP_LIMITS.batchConnections).optional(),
      atomic: z.boolean().describe("true: one all-or-nothing transaction; any failed row saves nothing.").optional(),
    }).strict(),
    annotations: writeSafe, outline: true,
  }, (input: any, reportedModel) => write("family_history_save_records", mcp.saveRecords, input, reportedModel));

  registerTool("family_history_import_tree_batch", {
    inputSchema: treeImportBatchSchema,
    annotations: writeSafe, outline: true,
  }, (input, reportedModel) => read("family_history_import_tree_batch", () =>
    actionCtx.runAction(internal.treeImport.importBatch, { principal, grantId, input, reportedModel }),
  { touchGrant: !input.dryRun, retry: "Retry with the same import key, batch index and payload." }));

  registerTool("family_history_get_tree_import", {
    inputSchema: treeImportStatusSchema,
    annotations: readOnly,
  }, ({ importKey }) => read("family_history_get_tree_import", () =>
    actionCtx.runQuery(internal.treeImport.getImport, { principal, grantId, importKey })));

  registerTool("family_history_import_gedcom", {
    inputSchema: gedcomImportInputSchema,
    annotations: writeSafe,
  }, (input, reportedModel) => read("family_history_import_gedcom", () =>
    actionCtx.runAction(internal.treeImport.importGedcom, { principal, grantId, input, reportedModel }),
  { touchGrant: true, retry: "Retry with the same importKey, partIndex, totalParts and text." }));

  registerTool("family_history_add_source_content", {
    inputSchema: sourceContentItem.extend({ operationId }),
    annotations: writeSafe, outline: true,
  }, (input: any, reportedModel) => write("family_history_add_source_content", mcp.addSourceContent, input, reportedModel));

  registerTool("family_history_add_source_contents_batch", {
    inputSchema: z.object({
      operationId: batchOperationId,
      items: z.array(sourceContentItem).min(1).max(FAMILY_HISTORY_MCP_LIMITS.sourceContentBatchItems),
    }).strict(),
    annotations: writeSafe, outline: true,
  }, (input, reportedModel) => runHarvestBatch("family_history_add_source_contents_batch", "family_history_add_source_content", input,
    args => actionCtx.runMutation(mcp.addSourceContent, { ...args, reportedModel })));

  registerTool("family_history_save_complete_result", {
    inputSchema: z.object({
      operationId,
      summary: z.string().trim().min(1).max(1_000),
      personId: id.optional(),
      person: personSave.optional(),
      relationships: z.array(relationshipSave).max(FAMILY_HISTORY_MCP_LIMITS.completeResultRowsPerKind).optional(),
      events: z.array(eventSave).max(FAMILY_HISTORY_MCP_LIMITS.completeResultRowsPerKind).optional(),
      evidence: z.array(evidenceSave).max(FAMILY_HISTORY_MCP_LIMITS.completeResultRowsPerKind).optional(),
      // Published as minProperties: 1 so the schema says what the refine enforces.
      research: researchSave.meta({ minProperties: 1 }).optional(),
      acknowledgeContactDetails: contactAcknowledgement.optional(),
      stories: z.array(storySave).max(FAMILY_HISTORY_MCP_LIMITS.completeResultRowsPerKind).optional(),
    }).strict(),
    annotations: writeSafe, outline: true,
  }, (input: any, reportedModel) => write("family_history_save_complete_result", mcp.saveCompleteResult, input, reportedModel));

  // Queue scopes now derive from the grant. A queue:read-only connection gets a
  // read-only Queue principal; the claim/update/complete set arrives only with
  // family_history:queue:work.
  const queuePrincipal = {
    ownerId: principal.subject,
    actorId: "oauth-chosen-ai",
    actorKind: "chosen_ai" as const,
    scopes: queueScopesForGrant(grant ? effectiveScopes(grant) : []),
    credentialId: `${principal.issuer}#${principal.clientId}`,
  };
  const queueConnection = {
    grantId,
    identity: { subject: principal.subject, issuer: principal.issuer, clientId: principal.clientId },
  };

  const suggestionPersonIds=grant?.boundary.kind==="selected_people"?grant.boundary.personIds??[]:undefined;
  const assertSuggestionReach=async(queueItemId:string)=>{
    if(suggestionPersonIds!==undefined&&!await actionCtx.runQuery(queue.suggestionReachInternal,{vaultOwnerId:principal.subject,queueItemId:queueItemId as any,personIds:suggestionPersonIds}))throw new Error("Suggestion is outside this connection's approved reach");
  };

  registerTool("family_history_add_queue", {
    inputSchema:z.object({operationId,directive:z.string().min(1).max(4000),addedBy:z.enum(["ai_on_request","ai_suggestion"]).optional().describe("Required: ai_on_request for requested work, ai_suggestion for your ideas."),reason:z.string().max(4000).optional(),options:z.array(z.string().min(1).max(1000)).max(26).optional(),evidence:z.array(z.string().max(1000)).max(20).optional(),fromRecord:z.object({kind:z.enum(["person","relationship","place","event","source","citation","media","context_item","research_task","research_check","story","import_run","provisional_relative"]),refId:id}).optional(),nextRetryAt:z.number().int().positive().optional().describe("Optional future epoch-ms cooldown for rate-limited ai_on_request retries (for example WikiTree HTTP 429)."),maxRetries:z.number().int().min(1).max(QUEUE_LIMITS.maxRetries).optional()}).strict(),annotations:writeSafe,
  },async(input:any)=>{
    const decision=decideToolAccess({toolName:"family_history_add_queue",resolution,now:Date.now(),input});if(!decision.allowed)return refusalResult(decision);
    if(!input.addedBy)return refusalResult({allowed:false,code:"VALIDATION_ERROR",message:"AI adds require addedBy: ai_on_request or ai_suggestion",recovery:"Choose ai_on_request for requested work; ai_suggestion for your own idea."});
    if(input.addedBy==="ai_suggestion"&&!queuePrincipal.scopes.includes("queue:suggest"))return refusalResult({allowed:false,code:"SCOPE_NOT_GRANTED",message:"Propose suggestions power is off. Requested work can still use ai_on_request.",recovery:"Only the person can restore Propose suggestions in Settings."});
    const { operationId, ...command } = input;
    return read("family_history_add_queue", () => actionCtx.runMutation(queue.writeFromConnection, {
      ...queueConnection, idempotencyKey: operationId, command: { action: "add", ...command },
    }));
  });
  registerTool("family_history_withdraw_suggestion",{inputSchema:z.object({operationId,queueItemId:id,expectedVersion:z.number().int().min(1)}).strict(),annotations:writeSafe},async(input:any)=>{
    const decision=decideToolAccess({toolName:"family_history_withdraw_suggestion",resolution,now:Date.now(),input});if(!decision.allowed)return refusalResult(decision);
    const { operationId, ...command } = input;
    return read("family_history_withdraw_suggestion", () => actionCtx.runMutation(queue.writeFromConnection, {
      ...queueConnection, idempotencyKey: operationId, command: { action: "withdraw", ...command },
    }));
  });
  const getQueueUnion = z.discriminatedUnion("action", [
    z.object({ action: z.literal("list"), suggestions: z.boolean().optional(), archived: z.boolean().optional(), readyOnly: z.boolean().optional().describe("When true, skip retry_scheduled items whose nextRetryAt cooldown has not elapsed yet."), state: z.enum(["needs_you", "working", "waiting_for_your_ai", "done"]).optional().describe("Legacy needs_you filters a flag across all work states."), priority: z.enum(["high", "normal", "low"]).optional(), view: z.enum(["summary", "full"]).optional().describe("summary (default) returns compact items; full returns each complete Queue record."), cursor: z.string().max(500).nullable().optional().describe("nextCursor from the previous page, with the same filters."), limit: z.number().int().min(1).max(50).default(25) }).strict(),
    z.object({ action: z.literal("detail"), queueItemId: id, cursor: z.string().max(500).nullable().optional(), limit: z.number().int().min(1).max(100).default(50) }).strict(),
  ]);
  // Listed for discovery. Calls are answered by the transport before this
  // server exists; this handler is the same zero-write read for any other path.
  registerTool("queue_pulse", {
    inputSchema: queuePulseInput,
    annotations: { ...QUEUE2_PULSE_TOOL.annotations },
  }, async (input: { handle?: string }) => {
    const reply = await readQueuePulse(actionCtx, identity, resolution, input?.handle, false);
    return { content: [{ type: "text" as const, text: queuePulseBody(reply) }], isError: !reply.ok };
  });

  registerTool("family_history_get_queue", {
    inputSchema: flattenActionUnion(getQueueUnion, {
      overrides: { limit: z.number().int().min(1).max(100).optional().describe("Page size (1-50 for list, default 25; 1-100 for detail, default 50).") },
    }),
    describeSchema: getQueueUnion,
    annotations: readOnly,
  }, async (input: any) => {
    const decision = decideToolAccess({ toolName: "family_history_get_queue", resolution, now: Date.now(), input });
    if (!decision.allowed) return refusalResult(decision);
    return read("family_history_get_queue", async () => {
      if (input.action === "list") {
        const limit = input.limit ?? 25;
        const list = await actionCtx.runAction(queue.agentListQueueItems, {
          principal: queuePrincipal,
          state: input.state,
          priority: input.priority,
          suggestions: input.suggestions,
          suggestionPersonIds,
          archived: input.archived,
          readyOnly: input.readyOnly,
          // A connection narrowed to named Queue items lists only those.
          queueItemIds: grant?.boundary?.queueItemIds?.length ? grant.boundary.queueItemIds : undefined,
          paginationOpts: { numItems: limit, cursor: input.cursor ?? null },
        });
        return input.view === "full" ? list : { ...list, page: list.page.map(queueListSummary) };
      }
      const limit = input.limit ?? 50;
      await assertSuggestionReach(input.queueItemId);
      return await actionCtx.runAction(queue.agentGetQueueItem, {
        principal: queuePrincipal,
        queueItemId: input.queueItemId as any,
        activityPagination: { numItems: limit, cursor: input.cursor ?? null },
      });
    });
  });

  const queueUpdates = [
    z.object({action:z.enum(["archive","restore"]),operationId,queueItemId:id,expectedVersion:z.number().int().min(1)}).strict(),
    z.object({ action: z.literal("claim"), operationId, queueItemId: id, expectedVersion: z.number().int().min(1), leaseMs: z.number().int().min(60_000).max(1_800_000), nextStep: z.string().min(1).max(1_000) }).strict(),
    z.object({ action: z.literal("checkpoint"), operationId, queueItemId: id, expectedVersion: z.number().int().min(1), leaseMs: z.number().int().min(60_000).max(1_800_000), nextStep: z.string().min(1).max(1_000) }).strict(),
    z.object({ action: z.literal("request_user_action"), operationId, queueItemId: id, expectedVersion: z.number().int().min(1), requiredAction: z.string().min(1).max(1_000) }).strict(),
    z.object({ action: z.literal("complete"), operationId, queueItemId: id, expectedVersion: z.number().int().min(1), resultSummary: z.string().min(1).max(4_000), resultRefs: z.array(z.string().max(500)).max(20).optional() }).strict(),
    z.object({ action: z.literal("fail"), operationId, queueItemId: id, expectedVersion: z.number().int().min(1), failureCode: z.string().min(1).max(120), failureSummary: z.string().min(1).max(1_000), retryable: z.boolean(), nextRetryAt: z.number().int().positive().optional() }).strict(),
  ] as const;
  const [queueArchive, queueClaim, queueCheckpoint, queueAsk, queueComplete, queueFail] = queueUpdates;

  registerTool("family_history_update_queue_batch", {
    inputSchema: z.object({
      operationId: batchOperationId,
      items: z.array(z.discriminatedUnion("action", [
        queueArchive.omit({ operationId: true }), queueClaim.omit({ operationId: true }), queueCheckpoint.omit({ operationId: true }),
        queueAsk.omit({ operationId: true }), queueComplete.omit({ operationId: true }), queueFail.omit({ operationId: true }),
      ])).min(1).max(FAMILY_HISTORY_MCP_LIMITS.queueBatchItems),
    }).strict(),
    annotations: writeSafe,
  }, async (input: any) => {
    const now = Date.now();
    const top = decideToolAccess({ toolName: "family_history_update_queue_batch", resolution, now, input });
    if (!top.allowed) return refusalResult(top);
    const results: Array<Record<string, unknown>> = [];
    // In order: a claim then a checkpoint on one item must apply in sequence.
    for (const [index, item] of (input.items as Array<Record<string, unknown>>).entries()) {
      const operation = `${input.operationId}:${index}`;
      const where = { index, action: item.action, queueItemId: item.queueItemId };
      const decision = decideToolAccess({ toolName: "family_history_update_queue", resolution, now, input: { ...item, operationId: operation } });
      if (!decision.allowed) { results.push({ ...where, ok: false, error: { code: decision.code, message: decision.message, recovery: decision.recovery } }); continue; }
      try {
        const result = await actionCtx.runMutation(queue.writeFromConnection, { ...queueConnection, idempotencyKey: operation, command: item as any });
        results.push({ ...where, ok: true, result });
      } catch (error) {
        results.push({ ...where, ok: false, error: errorPayload(error) });
      }
    }
    const ok = results.filter(result => result.ok).length;
    if (ok > 0) await touch("family_history_update_queue_batch");
    return toolResult({ results, counts: { ok, failed: results.length - ok } });
  });

  const updateQueueUnion = z.discriminatedUnion("action", [...queueUpdates]);
  registerTool("family_history_update_queue", {
    inputSchema: flattenActionUnion(updateQueueUnion, {
      requiredKeys: ["operationId", "queueItemId", "expectedVersion"],
    }),
    describeSchema: updateQueueUnion,
    annotations: writeSafe,
  }, async (input: any) => {
    const decision = decideToolAccess({ toolName: "family_history_update_queue", resolution, now: Date.now(), input });
    if (!decision.allowed) return refusalResult(decision);
    const { operationId, ...command } = input;
    return read("family_history_update_queue", () => actionCtx.runMutation(queue.writeFromConnection, {
      ...queueConnection, idempotencyKey: operationId, command,
    }));
  });

  return server;
}

/* ------------------------------------------------------------- Queue pulse */

const queuePulseInput = z.object({
  handle: z.string().min(1).max(100).optional().describe("Optional watch handle. Omit for this connection's current watch."),
}).strict();

/**
 * The whole pulse read: one grant-resolution query and one pulse query.
 * No mutation, no scheduled call, no touch, no activity row. The connection's
 * authority is settled before the arguments are judged, so a malformed call
 * from a revoked, expired or narrowed connection still reads as that refusal.
 */
async function readQueuePulse(
  actionCtx: ActionCtx,
  identity: { subject: string; issuer: string; clientId: string },
  resolution: GrantResolution | null,
  handle: string | undefined,
  malformed: boolean,
): Promise<QueuePulseReply> {
  try {
    let live = resolution;
    if (!live) {
      const fast = await actionCtx.runQuery(grants.resolveActiveReadOnly, identity);
      // A connection that would still need a write to exist is not a watch connection.
      live = fast.needsWrite ? { state: "absent" as const } as GrantResolution : fast.resolution;
    }
    if (live.state !== "active") return queuePulseFailure(live.state === "expired" ? "expired" : "unauthorized");
    const access = decideToolAccess({ toolName: QUEUE_PULSE_TOOL_NAME, resolution: live, now: Date.now() });
    if (!access.allowed) {
      return queuePulseFailure(access.code === "OUTSIDE_GRANT_BOUNDARY" ? "lane_unavailable" : access.code === "GRANT_EXPIRED" ? "expired" : "unauthorized");
    }
    // Arguments that cannot name one of our leases read as a stopped watch.
    if (malformed) return queuePulseFailure("stopped");
    return settleQueuePulseReply(await actionCtx.runQuery(internal.queuePulse.readForMcp, {
      vaultOwnerId: identity.subject, grantId: String(live.grant.grantId), clientId: identity.clientId,
      issuer: identity.issuer, nowMs: Date.now(), ...(handle === undefined ? {} : { handle }),
    }));
  } catch {
    return queuePulseFailure("not_ready");
  }
}

function queuePulseCall(body: unknown): { id: unknown; args: unknown } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const message = body as { id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: unknown } };
  if (message.method !== "tools/call" || message.params?.name !== QUEUE_PULSE_TOOL_NAME) return null;
  return { id: message.id, args: message.params.arguments };
}

/** A JSON-RPC batch naming queue_pulse anywhere. It is refused whole, before any grant work. */
function batchesQueuePulse(body: unknown): boolean {
  return Array.isArray(body) && body.some(message => queuePulseCall(message) !== null);
}

const QUEUE_PULSE_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": QUEUE2_PULSE_CACHE_CONTROL,
  "X-Content-Type-Options": "nosniff",
  Vary: "Authorization",
} as const;

/** Answer queue_pulse directly on the wire, before grant resolution could write. */
async function serveQueuePulse(
  actionCtx: ActionCtx,
  call: { id: unknown; args: unknown },
  identity: { subject: string; issuer: string; clientId: string },
): Promise<Response> {
  if (call.id === undefined || call.id === null) return new Response(null, { status: 202, headers: QUEUE_PULSE_HEADERS });
  const args = call.args;
  const shapeless = args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args));
  const handle = shapeless ? undefined : (args as { handle?: unknown } | undefined)?.handle;
  // Only an optional handle is accepted. Anything else cannot name one of our leases.
  const malformed = shapeless
    || Object.keys(args ?? {}).some(key => key !== "handle")
    || (handle !== undefined && !validQueueWatchHandle(handle));
  const reply = await readQueuePulse(actionCtx, identity, null, malformed ? undefined : handle as string | undefined, malformed);
  return new Response(JSON.stringify({
    jsonrpc: "2.0", id: call.id,
    result: { resultType: "complete", content: [{ type: "text", text: queuePulseBody(reply) }], isError: !reply.ok },
  }), { status: 200, headers: QUEUE_PULSE_HEADERS });
}

/* ------------------------------------------------------------ HTTP handling */

function refusalResult(refusal: AccessRefusal) {
  const payload = { code: refusal.code, message: refusal.message, recovery: refusal.recovery };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    structuredContent: { error: payload },
  };
}

/**
 * Refuse a `tools/call` the resolved grant does not permit, before the MCP
 * server ever sees it. Discovery hides the tool; this makes the call itself
 * answer with an actionable machine error instead of "unknown tool", so an AI
 * knows to ask the person rather than retry.
 */
function grantRefusalResponse(body: unknown, resolution: GrantResolution): Response | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const message = body as { id?: unknown; method?: unknown; params?: { name?: unknown } };
  if (message.id === undefined || message.id === null) return null;

  if (message.method !== "tools/call") return null;
  const name = typeof message.params?.name === "string" ? message.params.name : "";
  if ([...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS].some(tool => tool.name === name)) return null;
  const decision = decideToolAccess({ toolName: name, resolution, now: Date.now(), input: undefined });
  if (decision.allowed) return null;
  return Response.json(
    {
      jsonrpc: "2.0",
      id: message.id,
      // This refusal is written straight onto the wire, bypassing the MCP server
      // that would normally stamp the revision's required discriminator. Without
      // it a conforming 2026-07-28 client rejects the whole response as
      // malformed and the person's AI sees a broken server instead of the
      // actionable "ask them to approve this" message we wrote for it.
      result: { resultType: "complete", ...refusalResult(decision) },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * One browser policy for the preflight and every actual response, including the
 * anonymous 401. A browser-origin client can only start OAuth discovery if it
 * may read `WWW-Authenticate` on the challenge, and the challenge must allow the
 * same origins the preflight already allowed. Authority comes from the bearer
 * token and the durable grant, never from cookies or the Origin, so the
 * existing wildcard stays the approved-origin policy (no credentials mode).
 */
const MCP_CORS_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": ["authorization", "content-type", "mcp-protocol-version", "mcp-method", "mcp-name", ...REPORTED_MODEL_HEADERS].join(","),
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Expose-Headers": "www-authenticate,mcp-protocol-version,content-type",
});

function withMcpCors(response: Response, method: string) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(MCP_CORS_HEADERS)) headers.set(name, value);
  // The pulse sets its own private, no-store; every other POST is no-store.
  if (method === "POST" && headers.get("Cache-Control") !== QUEUE2_PULSE_CACHE_CONTROL) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function handleMcp(actionCtx: ActionCtx, request: Request) {
  return withMcpCors(await handleMcpRequest(actionCtx, request), request.method);
}

async function handleMcpRequest(actionCtx: ActionCtx, request: Request) {
  const resource = requiredUrl("MCP_RESOURCE_URL");
  const issuer = requiredUrl("MCP_AUTH_SERVER_URL");
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
  }
  if (
    url.pathname === "/.well-known/oauth-protected-resource/mcp" ||
    url.pathname === "/.well-known/oauth-protected-resource"
  ) {
    return request.method === "GET" ? protectedResourceMetadata(resource, issuer) : new Response("Method not allowed", { status: 405, headers: { Allow: "GET,OPTIONS" } });
  }
  if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST,OPTIONS" } });
  const auth = await verifyOAuth(request, resource, issuer);
  if (auth instanceof Response) return auth;
  const subject = auth.extra?.subject;
  const principalIssuer = auth.extra?.issuer;
  if (typeof subject !== "string" || typeof principalIssuer !== "string") return challenge(resource);
  const rawBody = await request.clone().arrayBuffer();
  if (rawBody.byteLength > FAMILY_HISTORY_MCP_LIMITS.requestBytes) {
    return new Response(JSON.stringify({ error: "request_too_large", error_description: "Family History MCP requests are limited to 256 KiB." }), { status: 413, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  // Parsed before the grant is resolved because the client's self-declared name
  // travels in the body, not in a header.
  let parsedBody: unknown = null;
  try {
    parsedBody = JSON.parse(new TextDecoder().decode(rawBody));
  } catch {
    parsedBody = null;
  }

  // queue_pulse is served before grant resolution can write and before any
  // touch, activity row or scheduled call: zero mutations, zero scheduling.
  if (batchesQueuePulse(parsedBody)) {
    return new Response(JSON.stringify({
      error: "invalid_request", error_description: "Send queue_pulse as a single call, not in a batch.",
    }), { status: 400, headers: QUEUE_PULSE_HEADERS });
  }
  const pulseCall = queuePulseCall(parsedBody);
  if (pulseCall) {
    return await serveQueuePulse(actionCtx, pulseCall, { subject, issuer: principalIssuer, clientId: auth.clientId });
  }

  // Resolve the product grant on EVERY request. The transport is stateless, so
  // this is what makes revocation immediate: an already-issued Clerk access
  // token stops mattering the moment the grant leaves `active`. We never wait
  // for a JWT to expire, and we never trust the token's lifetime as a grant.
  //
  // Read-only first: an established connection resolves in a query and never
  // takes a write lock. Only a request that would actually change a grant row
  // (first connect, an automatic upgrade, a new client name...) runs the
  // mutation, which re-decides everything inside its own transaction.
  const resolveArgs = {
    issuer: principalIssuer,
    subject,
    clientId: auth.clientId,
    observedClientName: observedClientName(parsedBody),
  };
  const fast = await actionCtx.runQuery(grants.resolveActiveReadOnly, resolveArgs);
  const resolution: GrantResolution = fast.needsWrite
    ? await actionCtx.runMutation(grants.resolveForRequest, resolveArgs)
    : fast.resolution;

  const reportedModel = reportedModelFromCall(parsedBody, request.headers);
  const refusal = grantRefusalResponse(parsedBody, resolution);
  if (refusal) {
    const method = (parsedBody as { method?: unknown })?.method;
    const name = (parsedBody as { params?: { name?: unknown } })?.params?.name;
    if (method !== "tools/call") return refusal;
    try {
      await actionCtx.runMutation(grants.recordGrantActivity, {
        vaultOwnerId: subject,
        requestId: `denied:${Date.now()}`,
        grantId: resolution.state === "active" ? (resolution.grant.grantId as any) : undefined,
        clientId: auth.clientId,
        toolName: typeof name === "string" ? name : "unknown_tool",
        outcome: "denied",
        reportedModel,
        statusCode: 200,
        detail: `Refused: ${resolution.state === "active" ? "outside the approved permission" : `connection ${resolution.state}`}.`,
      });
    } catch {
      /* activity is never allowed to change the answer */
    }
    return refusal;
  }

  const principal: VerifiedPrincipal = {
    issuer: principalIssuer,
    subject,
    clientId: auth.clientId,
    scopes: auth.scopes,
  };
  const call = parsedBody as { method?: unknown; params?: { name?: unknown } } | null;
  const includeSiteBrief = call?.method === "server/discover" || call?.method === "initialize";
  // Old names are callable with the exact same schema, authorization, and
  // idempotency envelope, but only canonical registrations enter tools/list.
  const requested = call?.method === "tools/call" && typeof call.params?.name === "string" ? call.params.name : undefined;
  const canonical = requested && findTool(requested);
  const usesAlias = canonical && canonical.name !== requested;
  const batchHeaderModel = Array.isArray(parsedBody) ? reportedModelFromHeaders(request.headers) : undefined;
  const handler = createMcpHandler(
    () => createFamilyHistoryServer(actionCtx, principal, resolution, includeSiteBrief, auth.token,
      // The existing compatibility row owns the label for an alias call.
      usesAlias ? undefined : ({ mcpReq }) => reportedModel ?? reportedModelFromMeta(mcpReq._meta, mcpReq.envelope) ?? batchHeaderModel),
    { legacy: "stateless", responseMode: "json", maxRequestBodySize: FAMILY_HISTORY_MCP_LIMITS.requestBytes, onerror: () => console.error("[MCP] Family History protocol error") },
  );
  if (!usesAlias) return await normalizeToolResponse(await handler.fetch(request, { authInfo: auth }));

  const headers = new Headers(request.headers);
  headers.delete("content-length");
  if (headers.get("mcp-name") === requested) headers.set("mcp-name", canonical.name);
  const canonicalRequest = new Request(request.url, {
    method: request.method, headers,
    body: JSON.stringify({ ...call, params: { ...call?.params, name: canonical.name } }),
  });
  const response = await normalizeToolResponse(await handler.fetch(canonicalRequest, { authInfo: auth }));
  try {
    const body = await response.clone().json();
    const outcome = response.ok && !body.error && !body.result?.isError ? "ok" as const : "error" as const;
    const activity = {
      vaultOwnerId: subject, requestId: `legacy-tool:${crypto.randomUUID()}`,
      grantId: resolution.state === "active" ? (resolution.grant.grantId as Id<"mcpGrants">) : undefined,
      clientId: auth.clientId, toolName: requested, outcome,
      statusCode: response.status, reportedModel, detail: "Compatibility alias called.",
    };
    // A successful read alias stays as write-free as its canonical read: the
    // usage row is scheduled, never a mutation held open on the request path.
    if (outcome === "ok" && !canonical.writes) await actionCtx.scheduler.runAfter(0, grants.recordGrantActivity, activity);
    else await actionCtx.runMutation(grants.recordGrantActivity, activity);
  } catch { /* Compatibility usage tracking must not disrupt calls. */ }
  return response;
}

/**
 * The SDK refuses a call whose arguments fail the input schema with text only.
 * Every other refusal carries the same machine error in structuredContent and
 * content[0].text, so schema refusals are rewritten to that shape too.
 */
async function normalizeToolResponse(response: Response): Promise<Response> {
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("application/json")) return response;
  let body: { result?: { isError?: boolean; structuredContent?: unknown; content?: { type?: string; text?: unknown }[] } } | null;
  try { body = await response.clone().json(); } catch { return response; }
  const result = body?.result;
  const text = result?.content?.[0]?.text;
  if (!result?.isError || result.structuredContent !== undefined || typeof text !== "string") return response;
  const detail = /Input validation error:?\s*([\s\S]*)/.exec(text)?.[1];
  if (detail === undefined) return response;
  const payload = {
    code: "VALIDATION_ERROR",
    message: `The arguments do not match this tool's input schema. ${detail.slice(0, 2_000)}`.trim(),
    recovery: "Call family_history_describe_tools with this tool name for the full schema, fix the arguments, and retry with the same operationId.",
  };
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify({ ...body, result: { ...result, content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: { error: payload } } }), {
    status: response.status, statusText: response.statusText, headers,
  });
}

/** Only initialize may supply a reported name. Per-request metadata, tool
 * arguments and User-Agent are not a connection identity. The grant resolver
 * prefers a validated server-side OAuth registration name when available. */
function observedClientName(body: unknown): string | undefined {
  const message = body as { method?: unknown; params?: { clientInfo?: { name?: unknown } } } | null;
  if (message?.method !== "initialize") return undefined;
  const name = message.params?.clientInfo?.name;
  return typeof name === "string" ? name.trim().slice(0, 120) || undefined : undefined;
}

export function registerMcpRoutes(http: HttpRouter) {
  http.route({ path: "/mcp", method: "POST", handler: httpAction(handleMcp) });
  http.route({ path: "/mcp", method: "OPTIONS", handler: httpAction(handleMcp) });
  http.route({ path: "/.well-known/oauth-protected-resource", method: "GET", handler: httpAction(handleMcp) });
  http.route({ path: "/.well-known/oauth-protected-resource", method: "OPTIONS", handler: httpAction(handleMcp) });
  http.route({ path: "/.well-known/oauth-protected-resource/mcp", method: "GET", handler: httpAction(handleMcp) });
  http.route({ path: "/.well-known/oauth-protected-resource/mcp", method: "OPTIONS", handler: httpAction(handleMcp) });
}
