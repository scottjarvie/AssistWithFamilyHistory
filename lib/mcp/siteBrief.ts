import { MCP_CONNECTION_URL, STORY_PUBLICATION_SUMMARY } from "./setupCopy";

export const HARVEST_STORAGE_GUIDANCE =
  "Archive scans over 250 KiB can keep originals offsite. Vault-wide dedupe adds zero bytes. Check storageWarning.";

export const EVIDENCE_UPLOAD_GUIDANCE =
  "Attach ChatGPT files or HTTPS photos with family_history_attach_evidence. On CHAT_ATTACHMENT_BYTES_UNAVAILABLE, ask the person to upload the original in their Vault. Check readBack before reporting an attachment.";

export const PLACE_REFERENCE_GUIDANCE =
  "Use family_history_lookup_historical_place for public place text only. Wikidata (CC0) provides research leads and the U.S. Census Geocoder (U.S. Public Domain) uses current address ranges.";

/** Public orientation shared by MCP discovery and the AI guides. */
export const SITE_BRIEF = [
  "A private family history workspace for evidence, research and stories.",
  `Connect at ${MCP_CONNECTION_URL} over Streamable HTTP with OAuth.`,
  "Check tools/list and family_history_connection for access. Start with family_history_get_brief if listed.",
  "Separate evidence from claims. Auto-acceptance is reversible and requires supported, deceased-only evidence.",
  "Correct identity and vitals on confirmed deceased AI imports only. Preserve owner edits and living status.",
  "AI media access follows review, permission, and rights rules. Eligible cleaned images can be read back only by the uploading connection. Publishing requires permission and privacy checks.",
  STORY_PUBLICATION_SUMMARY,
].join(" ");
