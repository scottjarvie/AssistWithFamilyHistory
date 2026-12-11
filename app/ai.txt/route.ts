import { AI_SETTINGS_URL, CONNECTION_IDENTITY_GUIDANCE } from "@/lib/mcp/accessCopy";
import {
  FAMILY_HISTORY_CONTROL_TOOLS,
  FAMILY_HISTORY_DISCOVERY_TOOLS,
  FAMILY_HISTORY_SCOPE_INFO,
  FAMILY_HISTORY_TOOLS,
} from "@/lib/mcp/catalog";
import { AI_SETUP_PATH, MCP_CONNECTION_URL, MCP_FEEDBACK_GUIDANCE } from "@/lib/mcp/setupCopy";
import { HARVEST_STORAGE_GUIDANCE, PLACE_REFERENCE_GUIDANCE, SITE_BRIEF } from "@/lib/mcp/siteBrief";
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
    `Use family_history_limit_connection to narrow, pause or revoke only at the person's request. Only the person can restore access at ${AI_SETTINGS_URL}.`,
    "On GRANT_REQUIRED, GRANT_EXPIRED, GRANT_REVOKED, SCOPE_NOT_GRANTED or OUTSIDE_GRANT_BOUNDARY, stop and explain the refusal. Living-person records and private memories require review.",
    CONNECTION_IDENTITY_GUIDANCE,
    "",
    "## Work with records",
    "1. Use family_history_get_gap_radar for an overview or pass a personId.",
    "2. Search before creating and follow nextCursor. Use family_history_lookup_records for IDs by ARK, URL, or key, and family_history_get_contexts for current updatedAt. Reuse createKey for the same record and operationId for a retry.",
    "3. Keep originals and interpretations separate. Record conflicts and use confidenceScore (1–10) with a short confidenceBasis. Automatic acceptance can be undone in the Queue.",
    "4. Use family_history_save_records for per-item results or atomic: true. Use _batch tools for Queue updates, archives, uploads, and source text.",
    "5. Uploaded media can deliver real bytes. Reference-only media can return BYTES_NOT_AVAILABLE. Eligible originals use short-lived links.",
    "6. Queue work requested by the person uses ai_on_request. Your suggestions use ai_suggestion and a reason. Only the person accepts or dismisses them. Queue work never grants record authority.",
    "7. Check uploadFileCaps.image and uploadFileCaps.original in the brief.",
    "8. When the person starts Watch my queue and gives you its prompt, poll queue_pulse through this connection only. Each reply is at most 93 bytes. Stop on stopped, expired, unauthorized or lane_unavailable.",
    "Images use tiny and medium WebP copies. Auto keeps personal files and plain citations in the vault by default. Linked external-only sources and scans over 250 KiB with an archive image URL or an explicit external URL use external_original. Use vault_original for exact bytes. On deduplicated or registered_external, use mediaId and skip transfer.",
    PLACE_REFERENCE_GUIDANCE,
    HARVEST_STORAGE_GUIDANCE,
    "",
    "## Publishing",
    "Publishing requires permission and privacy review. Family History checks the submitted content for credential-shaped values and refuses matches. Contact details require exact counts in acknowledgeContactDetails. You can edit the draft before publishing. An active connection can unpublish.",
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
