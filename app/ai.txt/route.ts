import { MCP_AUTHORITY_INSTRUCTIONS } from "@/lib/mcp/accessCopy";
import {
  FAMILY_HISTORY_CONTROL_TOOLS,
  FAMILY_HISTORY_DISCOVERY_TOOLS,
  FAMILY_HISTORY_SCOPE_INFO,
  FAMILY_HISTORY_TOOLS,
} from "@/lib/mcp/catalog";
import { AI_SETUP_PATH, MCP_CONNECTION_URL } from "@/lib/mcp/setupCopy";
import { HARVEST_STORAGE_GUIDANCE, PLACE_REFERENCE_GUIDANCE, SITE_BRIEF } from "@/lib/mcp/siteBrief";
import { SUPPORT_EMAIL } from "@/lib/site/support";

export function GET() {
  const body = [
    "# Assist With Family History",
    "",
    SITE_BRIEF,
    `Setup: ${new URL(AI_SETUP_PATH, MCP_CONNECTION_URL)}`,
    `Support: ${SUPPORT_EMAIL}`,
    "",
    "## Access and safety",
    "Use only tools/list for this connection. Ask the provider for identity scopes, never family_history:* OAuth scopes. The server derives the owner from verified OAuth.",
    MCP_AUTHORITY_INSTRUCTIONS,
    "Call family_history_connection for actual powers, limits and revision. GRANT_REQUIRED, GRANT_EXPIRED, GRANT_REVOKED, SCOPE_NOT_GRANTED and OUTSIDE_GRANT_BOUNDARY are refusals. Stop that operation and explain it.",
    "",
    "## Work with records",
    "1. Start with family_history_get_brief if listed. Use family_history_get_gap_radar for an overview or pass a personId.",
    "2. Search before creating and follow nextCursor. Use family_history_get_contexts for IDs and current updatedAt. Reuse createKey for the same record and operationId for a retry.",
    "3. Keep originals and interpretations separate. Record conflicts and use confidenceScore (1–10) with a short confidenceBasis. Automatic acceptance can be undone in the Queue.",
    "4. Use family_history_save_records for per-item results (atomic: true for one fast all-or-nothing transaction) and family_history_save_complete_result for an atomic pass. Batch Queue updates and archives with their _batch tools.",
    "5. Use family_history_get_evidence for approved evidence or eligible cleaned uploads. Uploaded media can deliver real bytes. Reference-only media can return BYTES_NOT_AVAILABLE. An eligible exact original uses a short-lived link.",
    "6. Queue work requested by the person uses ai_on_request. Your suggestions use ai_suggestion and a reason. Only the person accepts or dismisses them. Queue work never grants record authority.",
    "7. Check uploadFileCaps.image and uploadFileCaps.original in the brief. Automatic read-back covers only eligible cleaned images from this connection’s own uploads.",
    PLACE_REFERENCE_GUIDANCE,
    HARVEST_STORAGE_GUIDANCE,
    "",
    "## Publishing",
    "Publication requires the right permission and current review and privacy checks. Secrets are refused. Provide the exact acknowledgeContactDetails counts for the batch when needed. An active connection can unpublish without publish permission.",
    "",
    "## Product permissions",
    ...FAMILY_HISTORY_SCOPE_INFO.map(({ scope, label }) => `- ${scope}: ${label}`),
    "",
    "## Tool index",
    ...FAMILY_HISTORY_CONTROL_TOOLS.map(({ name, title }) => `- ${name}: ${title} (connection control)`),
    ...FAMILY_HISTORY_DISCOVERY_TOOLS.map(({ name, title }) => `- ${name}: ${title} (tool discovery)`),
    ...FAMILY_HISTORY_TOOLS.map(tool => `- ${tool.name}: ${tool.title} (${tool.activeGrantOnly ? "active connection" : tool.requiredScope})`),
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
