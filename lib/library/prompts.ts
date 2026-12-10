/**
 * The Prompts shelf of the Library: prompts this product ships for a person
 * to copy into their own AI. A prompt is shown only when every tool it names
 * is in the live catalogue (lib/mcp/catalog.ts): true or absent (Core §10).
 */
import { findTool } from "../mcp/catalog";
import { analyzePrompt } from "../prompts/analyzePrompt";

export type LibraryPrompt = {
  id: string;
  title: string;
  useWhen: string;
  text: string;
  /** Family History tools the prompt asks the AI to use. */
  tools: readonly string[];
};

export const LIBRARY_PROMPTS: readonly LibraryPrompt[] = [
  {
    id: "start-with-what-you-know",
    title: "Start with what you know",
    useWhen: "You have a few family details, a photo, or a record and want your AI’s help getting started.",
    tools: ["family_history_get_brief", "family_history_search", "family_history_save_records"],
    text: `Help me begin with what I already know about my parents and grandparents. Ask me to share whatever I have: journals, family Bibles, letters, personal records, or old photos. One name, place, or remembered detail is enough to start. A FamilySearch tree is optional.

Read family_history_get_brief and search before making new people. Save what I share in my private vault with family_history_save_records. Keep names as written and distinguish what a record says from what my family remembers. For a claim, include a 1–10 confidenceScore and a short confidenceBasis when you can explain the evidence. Keep living people private, leave possible matches and conflicting evidence for my decision, and tell me what you can research next.`,
  },
  {
    id: "import-whole-tree",
    title: "Harvest 4 Generations + All Descendants from FamilySearch",
    useWhen: "Give your AI a starting FamilySearch person and save an evidence-rich private tree.",
    tools: [
      "family_history_get_brief", "family_history_get_playbooks", "family_history_import_gedcom", "family_history_import_tree_batch", "family_history_get_tree_import",
      "family_history_save_records", "family_history_save_research_work", "family_history_begin_evidence_upload", "family_history_finish_evidence_upload",
      "family_history_get_gap_radar", "family_history_search", "family_history_add_queue", "family_history_get_queue",
    ],
    text: `Assist With Family History does not currently proxy the FamilySearch API directly (familySearchAccess: "browser_required"). Read FamilySearch through my signed-in browser with my direction—or, if you only have MCP without browser access, tell me in one sentence that FamilySearch has no direct GEDCOM export so I can sync via RootsMagic Essentials or Ancestral Quest Free, export a GEDCOM 5.5.1/7.0 file, and hand it to family_history_import_gedcom (or give you a browser session so you can gather sources and scans too). Pause if you hit login, 2FA, a CAPTCHA/human check, or an identity question. Leave the shared FamilySearch tree untouched.

1. Read family_history_get_brief for my homePerson.fsId, research instructions, vaultCounts, and upload limits. If homePerson is unset, ask me for my starting FamilySearch PID. Choose one stable importKey for this walk, call family_history_get_tree_import with that key, and start at batchIndex 0 if no session exists.
2. Starting at generation zero, walk four generations up (parents through great-great-grandparents), then follow all descendant branches of the starting person and every ancestor encountered, including collateral lines (unless I ask to stop at spouses and children first). Keep a visited PID set and a frontier of unvisited branches. Record partners, one ParentChild link per parent, and explicitly named biological, adoptive, step, foster, or guardian lineage. Leave uncertain matches and relationships for review.
3. For each reachable person, capture every name and spelling variant, sex if stated, vital dates and places as written, other dated events and places, notes relevant to the research, and source references. Preserve partial dates, ranges, and historical place names. Declare living: false only with explicit death evidence. Leave living status unset when unknown, whatever the birth year. If a person page explicitly says "Deceased" with no death year, send living: false with deceasedEvidenceNote: "Marked Deceased on FamilySearch person page (PID ...)" and replace the ellipsis with the actual PID. Leave the death date unset unless the page gives it. When you inspect a person's FamilySearch totals, record captureCoverage (expectedSources, capturedSources, expectedMemories, capturedMemories, deferredMediaCount, knownGapCount) so their dossier displays accurate completeness.
4. Open every attached source you can access. Capture the record ID and URL, collection, repository, citation, page or image locator, and original indexed fields, unstructured indexed_text (for layouts such as Scottish statutory civil-registration indexes), and transcriptions verbatim, including conflicting readings. Set originalAvailability on each source ("attached" once uploaded, "pending_upload" if deferred, "external_only" for licensed/external-only originals such as findmypast or The National Archives, or "unavailable"). In cemetery and burial databases, keep each explicitly labeled field as written—save a labeled Burial Date as a burial event and factType: "burial" claim, and a labeled Death Date as death evidence without turning one into the other, leaving burial undated when no burial date is recorded. Save original wording separately from candidate claims and explain why any reading leads. For a FamilySearch ** mis-attachment flag, save a research audit finding with the PID, record ID or URL, and reason for doubt using family_history_save_research_work. Hold the citation link and any claims about that person until the attachment is verified. Keep uncertainty, records you could not access, and work left to do in your report. Use family_history_save_records for additional record personas, original content, and linked evidence, using previously returned IDs when adding to saved records.
5. Send people before dependent links in family_history_import_tree_batch (each saved person result returns fsId and personId/recordId directly, so you can upload media without a separate search). Save or look up geocoded places via family_history_save_records or family_history_search first, then pass placeId on birth, death, and events. For relatives without a FamilySearch PID (such as children or spouses named only in obituaries or censuses), save them via family_history_save_records using createKey (no fsId needed). In a batch, events are saved before sources. Use personFsId on event and citation links and stable keys for events and source children. Send at most 500 combined rows including citations, sourceContents, and sourceFacts, and split before the request byte limit. Use harvested initially; promote to audited only with a proofAuditNote summarizing what evidence was cross-checked. Keep the exact current payload and store the walk frontier in your local checkpoint. Send a compact cursor that identifies that checkpoint. After interruption, check family_history_get_tree_import and resend the identical pending payload. Put corrected or newly resolvable rows in the next batchIndex.
6. When you can lawfully save a scan, photo, or page image, download the actual original. Use the personId returned by family_history_import_tree_batch (or family_history_search for existing people). Pass personId plus additionalPersonIds (for household censuses or group photos), sourceId, confidenceScore and confidenceBasis when supported, file byte length, MIME type, and SHA-256 to family_history_begin_evidence_upload. If the response is deduplicated, record the returned mediaId and continue. Otherwise PUT the file to the supplied relay or upload the parts it returns, then call family_history_finish_evidence_upload with the same operation ID and uploadRef. Check storageWarning before continuing with more scans. If FamilySearch lists a higher Memories count than visible items (for example, 15 of 16 visible due to private uploads), record a known-gap note with family_history_save_research_work and reflect it in captureCoverage.knownGapCount instead of claiming 100% completeness. Track unavailable scans and originals awaiting private review.
7. Use family_history_get_gap_radar for a compact overview (gaps lists truly missing facets; awaitingReview lists facets already saved awaiting human review; conflicts lists contested evidence) and check free archives from family_history_get_playbooks (includeArchives: true, noting needsLogin/needsBrowserJS/freeImages flags) for corroborating evidence and honest negative searches. When an archive rate-limits requests (such as WikiTree HTTP 429), schedule a delayed follow-up with family_history_add_queue (addedBy: "ai_on_request", nextRetryAt) and list waiting items whose retry cooldown has elapsed with family_history_get_queue (action: "list", state: "waiting_for_your_ai", readyOnly: true). Report the four-generation coverage, descendant branches completed, saved records and scans, failures, and the next stopping point. Leave merges, conflicting or sensitive evidence, and publishing decisions to me. The vault keeps a reversible history of evidence it accepts automatically.`,
  },
  {
    id: "census-household",
    title: "Save a census page or family group sheet",
    useWhen: "One record names a whole household.",
    tools: ["family_history_search", "family_history_save_records"],
    text: `Here is a record that names several people. Please save it to Family History with family_history_save_records in one call.

Search first so you reuse people who are already there. Store the record's own words first: the indexed fields or a transcription, and each person exactly as the record names them. Then add the claims, each quoting the original text. Keep your interpretation separate, as an ai_reading. Leave any link between a person in the record and a person in my tree as a proposal for me.`,
  },
  {
    id: "brick-wall",
    title: "Work a brick wall",
    useWhen: "You are stuck on one ancestor.",
    tools: ["family_history_get_context", "family_history_save_research_work"],
    text: `Read everything Family History has on this person with family_history_get_context (view "full"). List what is proven, what is only claimed, and what conflicts. Suggest three to five specific records to look for next and why each could break the wall. Save the plan with family_history_save_research_work, and record dead ends honestly.`,
  },
  {
    id: "story-draft",
    title: "Draft a story from the evidence",
    useWhen: "A person's life is well sourced and you want it told.",
    tools: ["family_history_get_context", "family_history_save_story_work"],
    text: `Using only what Family History holds for this person (read it with family_history_get_context), write a short private story draft. Say where the evidence is thin rather than inventing detail, and keep living people out. Save it as a draft with family_history_save_story_work for me to review. Do not publish.`,
  },
  {
    id: "research-dossier",
    title: "Write a research dossier",
    useWhen: "You want a biography, timeline, relations and next steps from a person's sources.",
    tools: ["family_history_get_context"],
    text: `Read this person's sources with family_history_get_context (sections ["sources","citations","sourceFacts"]), then follow these instructions.\n\n${analyzePrompt}`,
  },
];

/** The prompts whose tools all exist right now. */
export function availableLibraryPrompts(): LibraryPrompt[] {
  return LIBRARY_PROMPTS.filter((prompt) => prompt.tools.every((tool) => Boolean(findTool(tool))));
}
