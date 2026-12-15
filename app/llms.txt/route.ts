import { FAMILY_HISTORY_CONTROL_TOOLS, FAMILY_HISTORY_DISCOVERY_TOOLS, FAMILY_HISTORY_TOOLS } from "@/lib/mcp/catalog";
import { AI_SETUP_PATH, MCP_FEEDBACK_GUIDANCE } from "@/lib/mcp/setupCopy";
import { HARVEST_STORAGE_GUIDANCE, SITE_BRIEF } from "@/lib/mcp/siteBrief";
import { SUPPORT_EMAIL } from "@/lib/site/support";

const body = [
  "# Assist With Family History",
  "",
  SITE_BRIEF,
  "",
  "## Start here",
  `- [Connect your AI](${AI_SETUP_PATH}): setup.`,
  `- [Tool guide](/ai.txt): limits and ${FAMILY_HISTORY_CONTROL_TOOLS[0].name} identity.`,
  "- [Context schema](/context-schema): records.",
  "- [Privacy](/privacy): research and publishing.",
  "",
  `- ${FAMILY_HISTORY_TOOLS.length + FAMILY_HISTORY_CONTROL_TOOLS.length + FAMILY_HISTORY_DISCOVERY_TOOLS.length} canonical tools.`,
  `- ${HARVEST_STORAGE_GUIDANCE}`,
  `- ${MCP_FEEDBACK_GUIDANCE}`,
  "- Photos use family_history_attach_evidence.",
  "- Public places use family_history_lookup_historical_place.",
  `- [Support](/support): ${SUPPORT_EMAIL}`,
  "",
].join("\n");

export function GET() {
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
