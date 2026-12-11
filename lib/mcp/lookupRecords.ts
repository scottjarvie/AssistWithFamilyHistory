import { z } from "zod";
import { FAMILY_HISTORY_MCP_LIMITS } from "./contract";
import { extractSourceArkKey } from "../vault/sourceIdentity";

export const LOOKUP_RECORD_TABLES = {
  person: "persons",
  relationship: "relationships",
  event: "events",
  source: "sources",
  citation: "citations",
  source_fact: "sourceFacts",
  media: "media",
  research_task: "researchTasks",
  research_log: "researchLog",
  story: "stories",
  place: "places",
  topic: "topics",
  connection: "connections",
  source_content: "sourceContents",
  persona: "recordPersonas",
} as const;

export type LookupRecordType = keyof typeof LOOKUP_RECORD_TABLES;

const key = z.string().trim().min(1).max(FAMILY_HISTORY_MCP_LIMITS.recordKey);
const lookupQuery = z.object({
  recordType: z.enum(Object.keys(LOOKUP_RECORD_TABLES) as LookupRecordType[]).optional(),
  importKey: key.optional(),
  ark: key.refine(ark => Boolean(extractSourceArkKey({ fsId: ark })), "Supply a FamilySearch ARK.").optional(),
  url: z.url({ protocol: /^https?$/ }).max(2_000).optional(),
  fsId: key.optional(),
  createKey: key.optional(),
}).strict().refine(query => Boolean(query.importKey || query.ark || query.url || query.fsId || query.createKey), {
  message: "Supply an importKey, ARK, URL, FamilySearch ID, or createKey.",
});

export const lookupRecordsSchema = z.object({
  queries: z.array(lookupQuery).min(1).max(FAMILY_HISTORY_MCP_LIMITS.lookupRecordQueries),
}).strict();
export type LookupRecordQuery = z.infer<typeof lookupQuery>;
