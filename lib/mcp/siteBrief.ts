import { MCP_CONNECTION_URL, STORY_PUBLICATION_SUMMARY } from "./setupCopy";

export const HARVEST_STORAGE_GUIDANCE =
  "A deduplicated upload reuses the existing mediaId. Check storageWarning at 75% and 90% during a harvest.";

/** Public orientation shared by MCP discovery and the AI guides. */
export const SITE_BRIEF = [
  "Assist With Family History is a private workspace for family history evidence, research, and stories.",
  `Connect at ${MCP_CONNECTION_URL} over Streamable HTTP with OAuth.`,
  "Use tools/list for available tools and family_history_connection for current access. Start with family_history_get_brief if listed.",
  "Keep source evidence separate from proposed claims. Only the person accepts proposed findings.",
  "AI access to media requires review, permission, and rights. Publishing requires permission and privacy checks.",
  STORY_PUBLICATION_SUMMARY,
].join(" ");
