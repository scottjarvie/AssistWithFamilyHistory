import { FAMILY_HISTORY_CONTROL_TOOLS, FAMILY_HISTORY_DISCOVERY_TOOLS, FAMILY_HISTORY_TOOLS } from "@/lib/mcp/catalog";
import { AI_SETUP_PATH, MCP_CONNECTION_URL, STORY_PUBLICATION_SUMMARY } from "@/lib/mcp/setupCopy";
import { SUPPORT_EMAIL } from "@/lib/site/support";

const firstRead = FAMILY_HISTORY_TOOLS.find(tool => tool.name === "family_history_get_brief");

const body = [
  "# Assist With Family History",
  "",
  "> A private workspace for family history evidence, research, and stories.",
  "",
  "## Start here",
  `- [Connect your AI](${AI_SETUP_PATH}): setup and permissions.`,
  "- [Tool guide](/ai.txt): workflow, access limits, and canonical tool names.",
  "- [Context schema](/context-schema): where different kinds of records belong.",
  "- [Privacy](/privacy): account, research, and publication boundaries.",
  "",
  "## Remote connection",
  `- ${MCP_CONNECTION_URL}: Streamable HTTP with OAuth. The catalog has ${FAMILY_HISTORY_TOOLS.length + FAMILY_HISTORY_CONTROL_TOOLS.length + FAMILY_HISTORY_DISCOVERY_TOOLS.length} canonical tools. The tools/list response is authoritative for your connection.`,
  firstRead && `- Start with ${firstRead.name} if it appears in tools/list.`,
  "- Writes are owner-scoped. AI interpretations and evidence are kept separate. Reviewed media also requires rights and AI permission.",
  `- ${STORY_PUBLICATION_SUMMARY}`,
  `- Support: ${SUPPORT_EMAIL}`,
  "",
].filter(line => line !== undefined).join("\n");

export function GET() {
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
