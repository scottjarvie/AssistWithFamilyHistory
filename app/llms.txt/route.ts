import { FAMILY_HISTORY_CONTROL_TOOLS, FAMILY_HISTORY_DISCOVERY_TOOLS, FAMILY_HISTORY_TOOLS } from "@/lib/mcp/catalog";
import { AI_SETUP_PATH } from "@/lib/mcp/setupCopy";
import { HARVEST_STORAGE_GUIDANCE, SITE_BRIEF } from "@/lib/mcp/siteBrief";
import { SUPPORT_EMAIL } from "@/lib/site/support";

const body = [
  "# Assist With Family History",
  "",
  SITE_BRIEF,
  "",
  "## Start here",
  `- [Connect your AI](${AI_SETUP_PATH}): setup and permissions.`,
  "- [Tool guide](/ai.txt): workflow, access limits, and canonical tool names.",
  "- [Context schema](/context-schema): where different kinds of records belong.",
  "- [Privacy](/privacy): account, research, and publication boundaries.",
  "",
  "## Remote connection",
  `- The catalog has ${FAMILY_HISTORY_TOOLS.length + FAMILY_HISTORY_CONTROL_TOOLS.length + FAMILY_HISTORY_DISCOVERY_TOOLS.length} canonical tools.`,
  "- family_history_get_gap_radar returns a compact overview of gaps or contested facets within the connection’s approved reach.",
  "- Writes are owner-scoped.",
  `- ${HARVEST_STORAGE_GUIDANCE}`,
  `- Support: ${SUPPORT_EMAIL}`,
  "",
].join("\n");

export function GET() {
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
