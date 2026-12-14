import { AI_SETTINGS_URL, CONNECTION_IDENTITY_GUIDANCE } from "@/lib/mcp/accessCopy";
import {
  FAMILY_HISTORY_CONTROL_TOOLS,
  FAMILY_HISTORY_DISCOVERY_TOOLS,
  FAMILY_HISTORY_SCOPE_INFO,
  FAMILY_HISTORY_TOOLS,
} from "@/lib/mcp/catalog";
import { AI_SETUP_PATH, MCP_CONNECTION_URL, MCP_FEEDBACK_GUIDANCE } from "@/lib/mcp/setupCopy";
import { EVIDENCE_UPLOAD_GUIDANCE, HARVEST_STORAGE_GUIDANCE, PLACE_REFERENCE_GUIDANCE, SITE_BRIEF } from "@/lib/mcp/siteBrief";
import { SUPPORT_EMAIL } from "@/lib/site/support";

export function GET() {
  const body = [
    "# Assist With Family History",
    "",
    SITE_BRIEF,
    `Setup: ${new URL(AI_SETUP_PATH, MCP_CONNECTION_URL)}`,
    `Support: ${SUPPORT_EMAIL}`,
    MCP_FEEDBACK_GUIDANCE,
    "",
    "## Access and safety",
    "Request OAuth identity scopes only. Full access has no end date by default. Existing clients keep their limits and new clients inherit the narrowest unreleased limits.",
    `Use family_history_limit_connection to narrow, pause or revoke only at the person's request. Only the person restores access at ${AI_SETTINGS_URL}.`,
    "On GRANT_REQUIRED, GRANT_EXPIRED, GRANT_REVOKED, SCOPE_NOT_GRANTED or OUTSIDE_GRANT_BOUNDARY, stop and explain the refusal. Review living-person records and private memories.",
    CONNECTION_IDENTITY_GUIDANCE,
    "",
    "## Work with records",
    "Search first and follow nextCursor. Use family_history_lookup_records for ARKs, URLs, or keys, and family_history_get_contexts for updatedAt. Reuse createKey for the same record and operationId for retries.",
    "Separate originals and interpretations. Record conflicts and confidenceScore (1–10) with confidenceBasis. Undo automatic acceptance in the Queue.",
    "Use family_history_save_records for per-item results or atomic: true. Queue requested work as ai_on_request and suggestions as ai_suggestion with a reason. Only the person accepts or dismisses them. Queue work never grants record authority.",
    "For Watch my queue, poll queue_pulse. Stop on stopped, expired, unauthorized or lane_unavailable.",
    PLACE_REFERENCE_GUIDANCE,
    "",
    "## Evidence uploads",
    EVIDENCE_UPLOAD_GUIDANCE,
    "For raw PUT, check uploadFileCaps.image and uploadFileCaps.original in the brief. Use the declared exact bytes, SHA-256 and operationId. Finish verified transfers. Use family_history_evidence_upload_control to check status, close admission or cancel. Skip transfer on deduplicated or registered_external.",
    "Use vault_original to keep exact bytes. Page media with family_history_list_evidence and nextCursor. Uploaded media can deliver real bytes through family_history_get_evidence. References may report BYTES_NOT_AVAILABLE.",
    "Auto keeps personal files and plain citations in the vault.",
    HARVEST_STORAGE_GUIDANCE,
    "",
    "## Publishing",
    "Publishing requires permission and privacy review. Credential-shaped values in submitted content block publication. Contact details require exact counts in acknowledgeContactDetails. Edit drafts before publishing. Active connections can unpublish.",
    "",
    "## Tools by permission",
    "### Connection control and discovery",
    ...[...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS].map(({ name }) => `- ${name}`),
    "### Active connection",
    ...FAMILY_HISTORY_TOOLS.filter(tool => tool.activeGrantOnly).map(({ name }) => `- ${name}`),
    ...FAMILY_HISTORY_SCOPE_INFO.flatMap(({ scope, label }) => [
      `### ${scope}: ${label}`,
      ...FAMILY_HISTORY_TOOLS.filter(tool => !tool.activeGrantOnly && tool.requiredScope === scope).map(({ name }) => `- ${name}`),
    ]),
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
