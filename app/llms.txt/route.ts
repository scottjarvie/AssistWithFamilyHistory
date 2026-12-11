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
  `- [Connect your AI](${AI_SETUP_PATH}): permissions and setup.`,
  `- [Tool guide](/ai.txt): limits, tools, and ${FAMILY_HISTORY_CONTROL_TOOLS[0].name} identity.`,
  "- [Context schema](/context-schema): record types.",
  "- [Privacy](/privacy): account, research, and publishing.",
  "",
  "## Remote connection",
  `- The catalog has ${FAMILY_HISTORY_TOOLS.length + FAMILY_HISTORY_CONTROL_TOOLS.length + FAMILY_HISTORY_DISCOVERY_TOOLS.length} canonical tools.`,
  "- family_history_lookup_historical_place is for public places.",
  `- ${MCP_FEEDBACK_GUIDANCE}`,
  `- ${HARVEST_STORAGE_GUIDANCE}`,
  `- [Support](/support): ${SUPPORT_EMAIL}`,
  "",
].join("\n");

export function GET() {
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
