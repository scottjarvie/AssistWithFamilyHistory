import type { TableNames } from "../../convex/_generated/dataModel";

/**
 * What the export carries, table by table. Left out on purpose: hashed API
 * keys, replay receipts and internal key maps (machinery, not the person's
 * records), and the evidence-upload sessions (expiring tokens).
 */
export const EXPORT_TABLES = [
  "persons", "personHistory", "relationships", "events", "personEvents", "places", "sources", "sourceMetadataHistory", "citations", "citationLinks",
  "sourceFacts", "sourceContents", "recordPersonas", "topics", "connections", "media", "contextItems",
  "treeImports", "treeImportBatches", "vaultInstructions",
  "importRuns", "familySearchSync", "researchTasks", "researchLog",
  "evidenceDecisions", "evidenceDecisionEvents",
  "queueItems", "queueActivity", "documents", "stories", "storyReviewEvents", "provisionalRelatives",
  "researchChecks", "historicalContext", "agentActivity", "mcpGrants", "mcpGrantHistory", "mcpCarriedRestrictions",
  "researchLines", "lineMembers", "searchAttempts",
] as const satisfies readonly TableNames[];

export type ExportTable = (typeof EXPORT_TABLES)[number];
