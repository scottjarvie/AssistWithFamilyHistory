import { PLACE_REFERENCE_TOOL } from "../placeReference";
import { GAP_RADAR_MAX_BYTES } from "./contract";
import { CONNECTION_IDENTITY_GUIDANCE } from "./accessCopy";
import { siteDefaults } from "../media/siteDefaults";
import { EVIDENCE_RELAY_BODY_BYTES } from "../media/evidenceStandard";
import { AI_STORAGE_NOTE, formatBytes } from "../../convex/lib/usageLimits/core";
import { sendFeedbackTool } from "../../convex/lib/feedbackKit/feedbackMcp";
import { QUEUE2_PULSE_TOOL } from "../../convex/lib/queue2Kit/contract";
/**
 * Family History MCP catalog.
 *
 * This module is the single source of truth consumed by:
 *   - the MCP transport (`convex/httpRoutes/mcp.ts`) for registration and
 *     scope-filtered discovery,
 *   - the grant/consent surface (`convex/mcpGrants.ts` and the connection
 *     centre UI) for plain-language scope labels,
 *   - `/ai.txt` for the published tool list, and
 *   - `scripts/check-mcp-contract.ts` plus the vitest suites for parity.
 *
 * Shared kit imports are platform-neutral so person-facing surfaces can read
 * the catalog without pulling in the Convex runtime.
 */

/* ------------------------------------------------------------------ scopes */

/**
 * The hard server-side ceiling. A grant may hold a subset of these and nothing
 * else; anything above them has no tool and no code path.
 */
export const FAMILY_HISTORY_SCOPES = [
  "family_history:context:read",
  "family_history:evidence:read",
  "family_history:evidence:write",
  "family_history:research:write",
  "family_history:story:draft",
  "family_history:queue:read",
  "family_history:queue:work",
  "family_history:records:archive",
  "family_history:queue:suggest",
] as const;

export type FamilyHistoryScope = (typeof FAMILY_HISTORY_SCOPES)[number];

export function isFamilyHistoryScope(value: string): value is FamilyHistoryScope {
  return (FAMILY_HISTORY_SCOPES as readonly string[]).includes(value);
}

/** Drop anything outside the ceiling and de-duplicate, preserving ceiling order. */
export function clampToScopeCeiling(scopes: readonly string[]): FamilyHistoryScope[] {
  const requested = new Set(scopes);
  return FAMILY_HISTORY_SCOPES.filter((scope) => requested.has(scope));
}

export type ScopeInfo = {
  scope: FamilyHistoryScope;
  /** Person-facing name shown on the consent screen. */
  label: string;
  /** What approving this actually lets the AI do, in plain language. */
  grants: string;
  /** Whether approving it lets the AI change anything. */
  writes: boolean;
  /** The boundary that still holds after approval. */
  limit: string;
};

export const FAMILY_HISTORY_SCOPE_INFO: readonly ScopeInfo[] = [
 {scope:"family_history:queue:suggest",label:"Propose suggestions",grants:"Propose work ideas in the person’s private Queue.",writes:true,limit:"Only the person accepts or dismisses. The AI may withdraw its own suggestion before the person acts."},
  {
    scope: "family_history:context:read",
    label: "Read your research context",
    grants:
      "Read bounded briefs, search summaries, and the details of people, sources, events, stories, and research notes inside the boundary you choose.",
    writes: false,
    limit:
      "No files or images, no changes, no living-person private notes, and nothing outside the record boundary you choose.",
  },
  {
    scope: "family_history:evidence:read",
    label: "Open your reviewed evidence files",
    grants:
      "Read reviewed, AI-allowed evidence and eligible cleaned copies from this connection’s own uploads.",
    writes: false,
    limit:
      "Human-reviewed evidence follows its AI-use and rights settings. Automatic read-back is limited to cleaned, source-linked, deceased-only images uploaded by this connection.",
  },
  {
    scope: "family_history:evidence:write",
    label: "Place new evidence in your private review queue",
    grants:
      "Upload an attributed record into private evidence storage. Items needing your judgment appear in your Queue.",
    writes: true,
    limit:
      "Uploads preserve rights and metadata review. Eligible images can be read back only as cleaned copies by the uploading connection.",
  },
  {
    scope: "family_history:research:write",
    label: "Save proposed research findings",
    grants:
      "Save people, relationships, events, sources, citations, candidate facts, and research tasks or findings as proposed work you can review. Send feedback to Assist With Life at your request.",
    writes: true,
    limit:
      "Research changes are proposals only. This power cannot accept a conclusion for you, merge identities, publish, delete, or export anything.",
  },
  {
    scope: "family_history:story:draft",
    label: "Write and publish stories",
    grants:
      "Create, correct, publish or unpublish stories, including unlisted links.",
    writes: true,
    limit: "Draft, edit, publish or unpublish stories. Publishing checks the submitted content for credential-shaped values and refuses matches. Contact details require acknowledgement of the exact counts. You can edit the draft before publishing. One acknowledgement covers the batch and can be included on the first call. Unpublishing needs only an active connection.",
  },
  {
    scope: "family_history:queue:read",
    label: "See the work you assigned",
    grants: "List and open the Queue directives you assigned to a chosen AI.",
    writes: false,
    limit:
      "Reading Queue work does not grant any permission over the records that work mentions.",
  },
  {
    scope: "family_history:queue:work",
    label: "Work the Queue items you assigned",
    grants:
      "Claim assigned Queue work, checkpoint progress, ask you a question, complete it, or report an honest failure.",
    writes: true,
    limit:
      "Only items you explicitly assigned to a chosen AI. Changing records still needs its own permission above.",
  },
  { scope: "family_history:records:archive", label: "Archive and restore research records", writes: true,
    grants: "Move records into Archive and recover them, preserving their evidence and AI attribution.",
    limit: "Reversible only. Never permanently deletes or purges records or files; public restoration repeats publishing checks; restoreAsPrivate recovers without public exposure." },
];

/* ---------------------------------------------------------- the never lists */

/**
 * Capabilities that have no tool in this surface at all. Nothing in the catalog
 * may implement them, and no grant can turn them on.
 */
export const NEVER_EXPOSED: readonly string[] = [
  "Raw storage URLs or signed storage-provider links for private media",
  "Another vault owner's records, in any form, including their existence",
  "Living-person private notes in broad discovery",
  "Whole-vault export or bulk download",
  "Provider sessions, cookies, credentials, or access tokens",
  "Internal record tables, schema dumps, or raw database access",
];

export const NEVER_PERMITTED: readonly string[] = [
  "Exporting the vault",
  "Permanently deleting anything",
  "Merging or splitting person identities",
  "Inviting new people or changing another person’s access",
  "Acting on FamilySearch or any other outside provider",
  "Billing, account, or subscription changes",
];

/* ------------------------------------------------------------------- tools */

export type ConditionalScope = {
  /** Top-level input key whose presence pulls in an extra required scope. */
  whenInputHas: string;
  whenInputEquals?: string;
  scope: FamilyHistoryScope;
  /** Why the extra permission is needed, for the refusal message. */
  because: string;
};

/** The shared Queue 2.0 pulse keeps its kit name; it is read-only and whole-Queue only. */
export const QUEUE_PULSE_TOOL_NAME = QUEUE2_PULSE_TOOL.name;

export type CatalogTool = {
  /** Canonical, product-namespaced name. */
  name: string;
  /**
   * Pre-namespace name dispatched to the same canonical handler so a client that
   * connected before the rename keeps working. Deprecated, never removed
   * without a real sunset decision.
   */
  alias?: string;
  requiredScope: FamilyHistoryScope;
  /** Exposure reduction only: active grant and ownership suffice. */
  activeGrantOnly?: boolean;
  /** This tool cannot narrow its work to selected records. */
  wholeWorkspaceOnly?: boolean;
  /** Extra scopes required only when the call carries certain input. */
  conditionalScopes?: readonly ConditionalScope[];
  writes: boolean;
  title: string;
  /** Model-facing description. Says what it does and when to reach for it. */
  description: string;
  /** "module.function" so a reader can check the claim against real code. */
  implementedBy: string;
  deprecatedAlias?: boolean;
  sunsetNote?: string;
};

const ALIAS_SUNSET =
  "Hidden compatibility alias with the same handler and scope. Retire it after 30 days without a recorded call.";

export const FAMILY_HISTORY_TOOLS: readonly CatalogTool[] = [
  {
    name: sendFeedbackTool.name,
    title: "Send feedback",
    description: sendFeedbackTool.description,
    requiredScope: "family_history:research:write",
    writes: true,
    implementedBy: "convex/lib/feedbackKit/feedbackMcp.sendFeedbackFromMcp",
  },
  { name: "family_history_archive_record", requiredScope: "family_history:records:archive", writes: true,
    title: "Archive or restore a record", description: "Move a record into Archive or restore it. This is a reversible soft delete; never purges records, files or evidence. Use context to read updatedAt first. Restoring a public item repeats publishing checks, including current publish power. Use restoreAsPrivate: true to recover without exposing it.",
    implementedBy: "convex/mcpFamilyHistory.archiveRecord" },
  { name: "family_history_archive_records_batch", requiredScope: "family_history:records:archive", writes: true,
    title: "Archive/restore records", description: "BATCH. Archive or restore up to 25 records in one call, each exactly as family_history_archive_record (kind, id, expectedUpdatedAt, action, optional restoreAsPrivate). Reversible only. Each item is checked and saved on its own under operationId:index; per-item results report what changed and what was refused.",
    implementedBy: "convex/mcpFamilyHistory.archiveRecord" },
  {
    name: "family_history_lookup_records",
    requiredScope: "family_history:context:read",
    wholeWorkspaceOnly: true,
    writes: false,
    title: "Look up vault record IDs",
    description: "Resolve up to 50 owner-scoped queries by importKey, createKey, FamilySearch ID, ARK, or URL. Filter by recordType. Archived rows are omitted.",
    implementedBy: "convex/mcpFamilyHistory.lookupRecords",
  },
  {
    name: "family_history_get_brief",
    alias: "get_family_history_brief",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Get workspace brief",
    description:
      "Start here on a whole-workspace connection with context read permission. Returns a bounded map of recent people, stories, open research, findings, vault counts, personal AI instructions if saved, and any Queue work this connection can read.",
    implementedBy: "convex/mcpFamilyHistory.getBrief",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_get_gap_radar",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Get gap radar",
    description: `Get up to ${GAP_RADAR_MAX_BYTES} UTF-8 bytes of research gaps and contested facets. Use personId for a person, or omit it for a priority overview within the grant. Living details are withheld. limit caps the overview or each optional detail list.`,
    implementedBy: "convex/mcpFamilyHistory.getGapRadar",
  },
  {
    name: PLACE_REFERENCE_TOOL,
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Verify historical place",
    description: "Look up an explicitly requested public place name in Wikidata (CC0) or public current U.S. street address in the U.S. Census Geocoder (U.S. Public Domain), or provide both. Only send public location text. Returns up to five candidates per source with provenance. Check claims and dates against period records. Census uses current address ranges.",
    implementedBy: "convex/placeReference.resolvePlaceReference",
  },
  {
    name: "family_history_get_playbooks",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Get playbooks & archives",
    description: "Read built-in research playbooks, genealogy skills, and external archive links without opening the website. Returns compact summaries by default; pass playbookId for full text or includeArchives: true for the archive directory.",
    implementedBy: "convex/mcpFamilyHistory.getPlaybooks",
  },
  {
    name: "family_history_search",
    alias: "search_family_history",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Search vault",
    description:
      "Search owner-scoped summaries across people (including alternate names, tags and FamilySearch IDs), sources, places, topics, stories, research tasks/findings, and events. All requested kinds are searched together. After search migration completes, uses word matching with final-word prefix matching across all records; during migration uses substring matching in the newest 251 per type. Selected-people connections search only their approved people using substring matching. Accepts at most 16 terms. Returns at most 50 summaries per page with totalCount; pass nextCursor back as cursor (same query and kinds) for the next page. Hydrate returned IDs with family_history_get_contexts before editing.",
    implementedBy: "convex/mcpFamilyHistory.search",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_get_context",
    alias: "get_family_history_context",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Get record context",
    description:
      "Hydrate one person, story, source, source_content, place, topic, event, relationship, research task, or research finding. Returns a compact summary by default: the record, section counts and the section names. Pass sections (e.g. [\"relationships\",\"events\"]) for just those parts, or view \"full\" for everything. A full source includes its original content (labelled with who made it), the people as the record names them, its claims and connections; a long text is cut and can be read whole as kind source_content. Living-person notes stay withheld and only reviewed AI-allowed loose context and media metadata are included.",
    implementedBy: "convex/mcpFamilyHistory.getRecordContext",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_get_contexts",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Get several contexts",
    description:
      "BATCH. Hydrate up to 15 records in one call, each {kind,id} with optional view and sections exactly as family_history_get_context. Summaries by default. Each item is checked against this connection's record boundary on its own; a refused or missing item comes back with its error while the others still return.",
    implementedBy: "convex/mcpFamilyHistory.getRecordContext",
  },
  {
    name: "family_history_get_evidence",
    requiredScope: "family_history:evidence:read",
    writes: false,
    title: "Get evidence files",
    description:
      "BATCH. Read up to 10 approved evidence items by {kind,id}, including eligible cleaned copies of your own uploads. Request delivery original for one media item to get an eligible link that expires within one minute and rechecks access. Check skipped for refusals and next steps.",
    implementedBy: "convex/mcpEvidence.getEvidenceBatch",
  },
  {
    name: "family_history_list_evidence",
    requiredScope: "family_history:evidence:read",
    writes: false,
    title: "List evidence for a person or source",
    description: "Page compact evidence metadata for a person or source with nextCursor and totalCount. Fetch detail or bytes by ID with family_history_get_evidence. mainThumbUrl is an owner-signed-in viewing copy when eligible.",
    implementedBy: "convex/mcpEvidence.listEvidenceMedia",
  },
  {
    name: "family_history_attach_evidence",
    requiredScope: "family_history:evidence:write",
    writes: true,
    title: "Attach an original photo",
    description: "Attach photos from ChatGPT file or files inputs or a public HTTPS URL (fetch_url). Use the same operationId to retry. Check readBack and report human handoff when chat bytes are unavailable.",
    implementedBy: "convex/mediaEvidenceStorage.pullMcpEvidencePhoto",
  },
  {
    name: "family_history_evidence_upload_control",
    requiredScope: "family_history:evidence:write",
    writes: true,
    title: "Check, close or cancel evidence uploads",
    description: "Use upload_status with uploadRef or batchRef, cancel_upload with uploadRef, and cancel_batch or close_batch with batchRef. Closing stops new batch lanes. Check counts and finish any received uploads you want to keep.",
    implementedBy: "convex/mediaEvidenceControl.controlEvidenceUploads",
  },
  {
    name: "family_history_begin_evidence_upload",
    requiredScope: "family_history:evidence:write",
    writes: true,
    title: "Begin evidence upload",
    description:
      `Authorize one replay-safe upload. Photos up to ${formatBytes(siteDefaults.image)} by default (read uploadFileCaps.image from family_history_get_brief for the current limit); originals up to ${formatBytes(siteDefaults.original)} by default (read uploadFileCaps.original from family_history_get_brief for the current limit). Set vault_original to override external storage. Skip PUT and finish on deduplicated or registered_external. Otherwise PUT file or parts above ${formatBytes(EVIDENCE_RELAY_BODY_BYTES)}, then finish. Retry begin on interruption; skip PUT if alreadyUploaded; use a new operationId after UPLOAD_ATTEMPT_CLOSED. ` + AI_STORAGE_NOTE,
    implementedBy: "convex/mediaEvidenceStorage.beginMcpEvidenceUpload",
  },
  {
    name: "family_history_finish_evidence_upload",
    requiredScope: "family_history:evidence:write",
    writes: true,
    title: "Finish evidence upload",
    description:
      "Join any uploaded parts, verify length and SHA-256, make tiny and medium WebP copies, and save camera date and GPS as private proposals. Eligible cleaned copies can be read by the uploading AI. Read stored for bytes retained. " + AI_STORAGE_NOTE,
    implementedBy: "convex/mediaEvidenceStorage.finishMcpEvidenceUpload",
  },
  {
    name: "family_history_begin_evidence_uploads_batch",
    requiredScope: "family_history:evidence:write",
    writes: true,
    title: "Begin evidence uploads",
    description: "Begin up to 15 uploads. Use operationId:index and uploadRef at finish. Skip transfer on deduplicated or registered_external.",
    implementedBy: "convex/mediaEvidenceStorage.beginMcpEvidenceUpload",
  },
  {
    name: "family_history_finish_evidence_uploads_batch",
    requiredScope: "family_history:evidence:write",
    writes: true,
    title: "Finish evidence uploads",
    description: "Finish up to 10 uploads with the begin batch's operationId and each uploadRef. Supply beginIndex when finishing a subset.",
    implementedBy: "convex/mediaEvidenceStorage.finishMcpEvidenceUpload",
  },
  {
    name: "family_history_save_person",
    alias: "save_person",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Save person",
    description:
      "Replay-safely create one person or optimistically correct an existing one. Name, sex, living and dates can be corrected only on a person an AI created; for a person the owner entered or imported, propose the change as a candidate source fact. For more than a couple of people, prefer family_history_save_records.",
    implementedBy: "convex/mcpFamilyHistory.savePerson",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_save_relationship",
    alias: "save_relationship",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Save relationship",
    description:
      "Replay-safely create or optimistically correct one direct person-to-person relationship with optional dated facts. Both people must already belong to this vault.",
    implementedBy: "convex/mcpFamilyHistory.saveRelationship",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_save_event",
    alias: "save_event",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Save event",
    description:
      "Create an event, correct an AI-created event or add roles. For an unlinked imported event of deceased people, update with only eventId, expectedUpdatedAt and place {original unchanged, placeId}. Existing roles and imported text stay locked.",
    implementedBy: "convex/mcpFamilyHistory.saveEvent",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_save_source_evidence",
    alias: "save_source_evidence",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Save source evidence",
    description:
      "Save a source plus one citation, target links, and candidate or conflicting source facts in one replay-safe call. Supply confidenceScore (1–10) and confidenceBasis with a short reason. The vault can accept supported, non-conflicting deceased-person evidence privately. Evidence never overwrites a person's canonical conclusions.",
    implementedBy: "convex/mcpFamilyHistory.saveSourceEvidence",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_save_research_work",
    alias: "save_research_work",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Save research work",
    description:
      "Create or correct a research task, a durable research finding, or both (optionally linking a searchAttemptId). Record blocked and uncertain outcomes honestly instead of omitting them. Research tasks are record-level research steps, not Queue suggestions. Put your own ideas for new work in family_history_add_queue with addedBy ai_suggestion.",
    implementedBy: "convex/mcpFamilyHistory.saveResearchWork",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_search_coverage",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Check search coverage",
    description:
      "Check prior private searches for a person or line (server-side filters, cursor pagination, exact totalCount). Supply proposedSearch for an independent reuse/resume/retry lookup.",
    implementedBy: "convex/searchCoverage.searchCoverage",
  },
  {
    name: "family_history_get_search_attempt",
    requiredScope: "family_history:context:read",
    writes: false,
    title: "Get search attempt",
    description:
      "Read one search attempt by attemptId (query, filters, coverage, result, dates, confidence basis, references, provenance). Redacts private third parties and restricted fields.",
    implementedBy: "convex/searchCoverage.getSearchAttempt",
  },
  {
    name: "family_history_reserve_search",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Reserve a search",
    description:
      "Atomically check coverage and acquire a short lease before searching (requires context read + research write). Returns proceed, reuse, busy, or retry_after; pass repeatReason to repeat.",
    implementedBy: "convex/searchCoverage.reserveSearch",
  },
  {
    name: "family_history_record_search",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Record a search",
    description:
      "Atomically commit an immutable search attempt (found, not_found, partial with nextPage, paywalled, unavailable, error), update subject indexes, and release the lease. Replay-safe by operationId.",
    implementedBy: "convex/searchCoverage.recordSearch",
  },
  {
    name: "family_history_save_story_work",
    alias: "save_story_work",
    requiredScope: "family_history:story:draft",
    writes: true,
    title: "Save story work",
    description:
      "Create or edit a story. Drafts enter review before publishing. Publishing and public edits repeat living-person, readiness, and second-review checks. Publishing refuses credential-shaped matches. Contact details require exact acknowledgeContactDetails counts (emails, phones, addresses), accepted for the batch on the first call. Set status published with publicIndexing noindex for unlisted or index for public. Unpublishing via family_history_unpublish_story needs only an active grant. History attributes changes to your AI.",
    implementedBy: "convex/mcpFamilyHistory.saveStoryWork",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_unpublish_story",
    requiredScope: "family_history:story:draft",
    activeGrantOnly: true,
    writes: true,
    title: "Unpublish a story",
    description: "Unpublish one of this person's stories by setting it to a private draft. Requires only an active connection, not the story or publish power. Pass the storyId and current expectedUpdatedAt. Cannot edit content or publish anything.",
    implementedBy: "convex/mcpFamilyHistory.unpublishStory",
  },
  {
    name: "family_history_save_records",
    requiredScope: "family_history:research:write",
    conditionalScopes: [
      {
        whenInputHas: "stories",
        scope: "family_history:story:draft",
        because: "the batch includes story writing or publishing",
      },
    ],
    writes: true,
    title: "Save records batch",
    description:
      "Save original content and personas as written. Give claims originalText and optional personaKey. Save interpretations as ai_reading or research findings. Use createKey to link records created earlier in the batch, placeCreateKey for place references, and parentCreateKey to nest places. Persona links and other proposed connections await the person's acceptance. Evidence results return sourceId for source connections and citationId for citation connections (id also means citationId). An explicit source update keeps the prior title and notes in history. Per-item results report failed rows and reasons while successful rows are saved; atomic: true instead saves every row in one fast all-or-nothing transaction. Keep living-person records private. Story publishing requires the person's direction and refuses credential-shaped matches. Exact contact counts in one top-level acknowledgeContactDetails cover the batch and are accepted on the first call.",
    implementedBy: "convex/mcpFamilyHistory.saveRecords",
  },
  {
    name: "family_history_import_tree_batch",
    requiredScope: "family_history:research:write",
    wholeWorkspaceOnly: true,
    writes: true,
    title: "Import tree batch",
    description: "Save up to 500 combined people, relationship, event, source and evidence rows. Send people before links. People return fsId and personId/recordId. Birth, death and events accept placeId. Use save_records with createKey for relatives without a FamilySearch PID. When FamilySearch says Deceased without a year, send living: false and deceasedEvidenceNote: \"Marked Deceased on FamilySearch person page (PID ...)\" with the actual PID. Leave the date unset and keep unknown living status private. Record ** mis-attachment flags in family_history_save_research_work and hold links and claims until verified. Relationships are proposed. Conflicting source metadata returns SOURCE_METADATA_DIFFERS. Start at batchIndex 0 with a stable importKey and replay the identical payload. Check storageWarning.",
    implementedBy: "convex/treeImport.importBatch",
  },
  {
    name: "family_history_get_tree_import",
    requiredScope: "family_history:context:read",
    wholeWorkspaceOnly: true,
    writes: false,
    title: "Read tree import status",
    description: "Look up an importKey on this connection to recover its next batch index and last saved cursor. If pendingRowsApplied is positive, resend that index with its original payload before continuing.",
    implementedBy: "convex/treeImport.getImport",
  },
  {
    name: "family_history_import_gedcom",
    requiredScope: "family_history:research:write",
    wholeWorkspaceOnly: true,
    writes: true,
    title: "Import GEDCOM file",
    description: "Import a GEDCOM 5.5.1 or 7.0 text file directly into the private vault as harvested people, events, sources, and proposed relationships. Files up to 200 KB UTF-8 import in one call; larger files up to 3 MiB send sequential parts with the same importKey plus partIndex (0..totalParts-1) and totalParts. Re-importing the same GEDCOM is replay-safe.",
    implementedBy: "convex/treeImport.importGedcom",
  },
  {
    name: "family_history_add_source_content",
    requiredScope: "family_history:research:write",
    writes: true,
    title: "Add source content",
    description:
      "Append a transcription, translation, extract, full text, indexed fields, unstructured indexed_text (for example Scottish statutory civil-registration rows), or your own ai_reading to a source that already exists. Append-only: earlier content is never changed. To correct one, add a new content with supersedesId; both stay readable so any later AI can compare.",
    implementedBy: "convex/mcpFamilyHistory.addSourceContent",
  },
  {
    name: "family_history_add_source_contents_batch",
    requiredScope: "family_history:research:write",
    wholeWorkspaceOnly: true,
    writes: true,
    title: "Attach source text in batches",
    description: "Append contents to up to 25 sources under the 256 KiB request limit. Each item has sourceId and contents and uses operationId:index.",
    implementedBy: "convex/mcpFamilyHistory.addSourceContent",
  },
  {
    name: "family_history_save_complete_result",
    alias: "save_complete_result",
    requiredScope: "family_history:research:write",
    conditionalScopes: [
      {
        whenInputHas: "stories",
        scope: "family_history:story:draft",
        because: "the result includes story drafts",
      },
    ],
    writes: true,
    title: "Save complete result",
    description:
      "ATOMIC ALTERNATIVE. Save one finished research pass all-or-nothing: optional person correction, relationships, events, source evidence, task/finding state, and story work including publication or unpublication. Publishing refuses credential-shaped matches. Exact contact counts in one top-level acknowledgeContactDetails cover the batch and are accepted on the first call. Any single failure discards the whole call. Use family_history_save_records instead when you would rather keep the rows that succeeded and see exactly which ones did not.",
    implementedBy: "convex/mcpFamilyHistory.saveCompleteResult",
    sunsetNote: ALIAS_SUNSET,
  },
  {name:"family_history_add_queue",alias:"add_queue",requiredScope:"family_history:queue:work",conditionalScopes:[{whenInputHas:"addedBy",whenInputEquals:"ai_suggestion",scope:"family_history:queue:suggest",because:"the AI is raising its own idea"}],writes:true,title:"Add to Queue",description:"Add work the person requested with addedBy ai_on_request, or your own idea with addedBy ai_suggestion and a reason. Missing addedBy is refused. Suggestions need Propose suggestions power and cannot be worked until the person accepts. Optional options, evidence and fromRecord preserve context.",implementedBy:"convex/queue.agentAddQueueItem",sunsetNote:ALIAS_SUNSET},
  {name:"family_history_withdraw_suggestion",alias:"withdraw_suggestion",requiredScope:"family_history:queue:work",writes:true,title:"Withdraw your own suggestion",description:"Withdraw only your own open suggestion before the person has acted. Never accept, dismiss or edit-accept.",implementedBy:"convex/queue.agentWithdrawSuggestion",sunsetNote:ALIAS_SUNSET},
  {
    name: QUEUE2_PULSE_TOOL.name,
    requiredScope: "family_history:queue:read",
    wholeWorkspaceOnly: true,
    writes: false,
    title: "Read the active Queue watch",
    // The shared kit's wording, identical on every Assist site.
    description: QUEUE2_PULSE_TOOL.description,
    implementedBy: "convex/queuePulse.readForMcp",
  },
  {
    name: "family_history_get_queue",
    alias: "get_queue",
    requiredScope: "family_history:queue:read",
    writes: false,
    title: "Get Queue",
    description:
      "List compact Queue items assigned to a chosen AI with a total and nextCursor (action: \"list\"; keep paging until nextCursor is null, even after an empty page, and read total as \"at least\" when totalIsExact is false), or hydrate one item and its attributable activity (action: \"detail\" with queueItemId). Queue context does not grant domain-record authority.",
    implementedBy: "convex/queue.agentListQueueItems",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_update_queue",
    alias: "update_queue",
    requiredScope: "family_history:queue:work",
    writes: true,
    title: "Update Queue",
    description:
      "Update assigned Queue work (action: \"claim\" | \"checkpoint\" | \"request_user_action\" | \"complete\" | \"fail\" | \"archive\" | \"restore\") for the OAuth chosen-AI identity. Needs your input is a flag: asking keeps the state and releases your claim and lease; only the person can answer or clear it, including after Answered. Archive/restore also require archive power; flagged items cannot be archived. Requires expectedVersion and operationId. Include signed-in paths like /app/people/{id} in resultRefs.",
    implementedBy: "convex/queue.agentClaimQueueItem",
    sunsetNote: ALIAS_SUNSET,
  },
  {
    name: "family_history_update_queue_batch",
    requiredScope: "family_history:queue:work",
    writes: true,
    title: "Update Queue batch",
    description:
      "BATCH. Apply up to 25 Queue updates in one call, each exactly as family_history_update_queue (action, queueItemId, expectedVersion and that action's fields). Each item is checked and applied on its own under operationId:index; per-item results report the new version or the refusal.",
    implementedBy: "convex/queue.writeFromConnection",
  },
];

/**
 * Permission-free progressive discovery. They describe only what this
 * connection's tools/list already permits, so they never widen anything.
 */
export const FAMILY_HISTORY_DISCOVERY_TOOLS = [
  { name: "family_history_list_tools", title: "List this connection's tools", description: "Compact index of the tools this connection may call: name, title, permission, whether it writes, and its compatibility alias. Call family_history_describe_tools for the full description and input schema of the ones you need." },
  { name: "family_history_describe_tools", title: "Describe tools in full", description: "Full description and JSON input schema for up to 10 named tools this connection may call." },
] as const;

/** Canonical names, in catalog order. */
export const FAMILY_HISTORY_CANONICAL_TOOL_NAMES = FAMILY_HISTORY_TOOLS.map((tool) => tool.name);

/** Grant-governed workflow names, canonical then aliases. Permission-free connection controls are listed separately below. */
export const FAMILY_HISTORY_ALL_TOOL_NAMES = [
  ...FAMILY_HISTORY_CANONICAL_TOOL_NAMES,
  ...FAMILY_HISTORY_TOOLS.flatMap((tool) => (tool.alias ? [tool.alias] : [])),
];

const BY_NAME = new Map<string, CatalogTool>();
for (const tool of FAMILY_HISTORY_TOOLS) {
  BY_NAME.set(tool.name, tool);
  if (tool.alias) BY_NAME.set(tool.alias, tool);
}

/** Resolve a canonical name or a compatibility alias to the same catalog entry. */
export function findTool(name: string): CatalogTool | undefined {
  return BY_NAME.get(name);
}

/** Power grouping for a known tool. activeGrantOnly tools do not require it. */
export function scopeForTool(name: string): FamilyHistoryScope | null {
  return BY_NAME.get(name)?.requiredScope ?? null;
}

export function isAlias(name: string): boolean {
  const tool = BY_NAME.get(name);
  return Boolean(tool && tool.alias === name);
}

/* ------------------------------------------------------- contract assertion */

/**
 * Structural invariants of the catalog. Called by `scripts/check-mcp-contract.ts`
 * (wired into `pnpm verify`) and by the vitest parity suite.
 */
export function assertFamilyHistoryCatalogContract(): void {
  const forbidden = /delete|publish|invite|export|merge|share/i;

  const seen = new Set<string>();
  for (const name of FAMILY_HISTORY_ALL_TOOL_NAMES) {
    if (seen.has(name)) throw new Error(`Duplicate Family History MCP tool name: ${name}`);
    seen.add(name);
  }

  for (const tool of FAMILY_HISTORY_TOOLS) {
    if (!tool.name.startsWith("family_history_") && tool.name !== sendFeedbackTool.name && tool.name !== QUEUE2_PULSE_TOOL.name) {
      throw new Error(`Canonical tool must be Family History namespaced: ${tool.name}`);
    }
    if (tool.name !== "family_history_unpublish_story" && forbidden.test(tool.name)) {
      throw new Error(`Tool name implies an action outside the scope ceiling: ${tool.name}`);
    }
    if (tool.activeGrantOnly && tool.name !== "family_history_unpublish_story") throw new Error("Only unpublishing may bypass removed powers");
    if (!isFamilyHistoryScope(tool.requiredScope)) {
      throw new Error(`Tool ${tool.name} requires a scope outside the ceiling`);
    }
    // A read scope must never be able to change anything.
    if (tool.writes && tool.requiredScope.endsWith(":read")) {
      throw new Error(`Tool ${tool.name} writes but only requires a read scope`);
    }
    if (!tool.writes && tool.conditionalScopes?.length) {
      throw new Error(`Read-only tool ${tool.name} must not carry conditional write scopes`);
    }
    for (const conditional of tool.conditionalScopes ?? []) {
      if (!isFamilyHistoryScope(conditional.scope)) {
        throw new Error(`Tool ${tool.name} names a conditional scope outside the ceiling`);
      }
    }
    if (!/^[a-zA-Z0-9_/.]+\.[a-zA-Z0-9_]+$/.test(tool.implementedBy)) {
      throw new Error(`Tool ${tool.name} must name its implementation as module.function`);
    }
    if (tool.alias && !tool.sunsetNote) {
      throw new Error(`Alias ${tool.alias} must carry a sunset note`);
    }
  }

  // Every scope in the ceiling must be reachable and explained.
  for (const scope of FAMILY_HISTORY_SCOPES) {
    if (!FAMILY_HISTORY_SCOPE_INFO.some((info) => info.scope === scope)) {
      throw new Error(`Scope ${scope} has no person-facing consent copy`);
    }
    const usedBy = FAMILY_HISTORY_TOOLS.filter((tool) => tool.requiredScope === scope || tool.conditionalScopes?.some(conditional=>conditional.scope===scope));
    if (usedBy.length === 0) throw new Error(`Scope ${scope} grants no tool and must not exist`);
    const info = FAMILY_HISTORY_SCOPE_INFO.find((entry) => entry.scope === scope)!;
    if (info.writes !== usedBy.some((tool) => tool.writes)) {
      throw new Error(`Scope ${scope} mislabels whether it lets an AI change anything`);
    }
  }

  if (FAMILY_HISTORY_SCOPE_INFO.length !== FAMILY_HISTORY_SCOPES.length) {
    throw new Error("Scope consent copy must cover the ceiling exactly");
  }

  if (!BY_NAME.has("family_history_save_records")) {
    throw new Error("Family History MCP requires a batch-first save");
  }
  if (!BY_NAME.has("family_history_save_complete_result")) {
    throw new Error("Family History MCP requires an atomic complete-result save");
  }
  if (NEVER_EXPOSED.length === 0 || NEVER_PERMITTED.length === 0) {
    throw new Error("The never-lists must stay published");
  }
}

/** Connection controls have no domain permission and remain available after shutdown. */
export const FAMILY_HISTORY_CONTROL_TOOLS = [
  { name: "family_history_connection", title: "Inspect this AI connection", description: `Shows this connection's state, revision, tools, withheld powers, end date and Settings link. ${CONNECTION_IDENTITY_GUIDANCE}` },
  { name: "family_history_limit_connection", title: "Limit this AI connection", description: "Removes powers, shortens an end date, pauses or revokes this connection. Never widens; requires revision and opId." },
] as const;
