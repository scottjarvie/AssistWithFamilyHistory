import { madeBySchema } from "./madeBy";
import { duplicateCandidatePidsSchema, hasPersonName } from "./personNames";
import { SOURCE_TYPES } from "../vault/sourceTypes";
import { confidenceSchemaFields } from "./confidenceSchema";
import { z } from "zod";
import {
  CAPTURE_COVERAGE_MAX_COUNT,
  CAPTURE_COVERAGE_MAX_NOTE,
  SOURCE_ORIGINAL_AVAILABILITIES,
} from "../vault/captureCompleteness";
import { EVIDENCE_VALUATIONS, PROOF_LEVELS } from "../vault/proofLadder";

export const TREE_IMPORT_LIMIT = 500;
export const IMPORT_TREE_BATCH_TOOL = "family_history_import_tree_batch";
export const GET_TREE_IMPORT_TOOL = "family_history_get_tree_import";
export const IMPORT_GEDCOM_TOOL = "family_history_import_gedcom";
export const GEDCOM_MCP_MAX_PART_BYTES = 200_000;
export const GEDCOM_MCP_MAX_PARTS = 16;

const importKey = z.string().trim().min(1).max(100);
const personFsId = z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9-]+$/).toUpperCase()
  .describe("FamilySearch PID (letters, digits, hyphens; normalized to uppercase).");
const placeIdRef = z.string().trim().min(1).max(120)
  .describe("Optional existing vault place ID to link directly.");
const namePart = z.string().trim().max(100);
const name = z.object({ given: namePart, surname: namePart, inferred: z.boolean().optional() }).strict();
const nonBlankName = { message: "Supply a given name or surname." };
const note = z.string().trim().min(1).max(4_000);
const detail = z.string().trim().min(1).max(500);
const modelHint = z.string().trim().min(1).max(100);
const harvestProofLevel = z.enum([PROOF_LEVELS[0], PROOF_LEVELS[1]]);
const vital = z.object({ date: detail.optional(), place: detail.optional(), placeId: placeIdRef.optional() }).strict()
  .refine(value => Boolean(value.date || value.place || value.placeId), { message: "Give a date, place, or placeId." });
const captureCount = z.number().int().min(0).max(CAPTURE_COVERAGE_MAX_COUNT);
const captureCoverage = z.object({
  expectedSources: captureCount.optional(),
  capturedSources: captureCount.optional(),
  expectedMemories: captureCount.optional(),
  capturedMemories: captureCount.optional(),
  deferredMediaCount: captureCount.optional(),
  knownGapCount: captureCount.optional(),
  note: z.string().trim().min(1).max(CAPTURE_COVERAGE_MAX_NOTE).optional(),
}).strict().refine(
  value => value.expectedSources !== undefined || value.capturedSources !== undefined ||
    value.expectedMemories !== undefined || value.capturedMemories !== undefined ||
    value.deferredMediaCount !== undefined || value.knownGapCount !== undefined || Boolean(value.note),
  { message: "Supply at least one expected/captured/deferred/known-gap count or a note." },
);

export const treePersonSchema = z.object({
  fsId: personFsId,
  name,
  sex: z.enum(["male", "female", "unknown"]).optional(),
  living: z.boolean().optional(),
  deceasedEvidenceNote: z.string().trim().min(12).max(4_000).optional(),
  birth: vital.optional(),
  death: vital.optional(),
  alternateNames: z.array(name.extend({
    type: detail, suffix: namePart.optional(), prefix: namePart.optional(),
  }).refine(hasPersonName, nonBlankName)).max(24).optional(),
  duplicateCandidatePids: duplicateCandidatePidsSchema.optional(),
  spellingVariants: z.array(z.object({ variant: detail, note: detail.optional() }).strict()).max(24).optional(),
  captureCoverage: captureCoverage.optional(),
  notes: note.optional(),
  tags: z.array(detail).max(24).optional(),
  researchStatus: z.enum(["not_started", "basic", "in_progress", "thorough", "complete"]).optional(),
  proofLevel: harvestProofLevel.optional(),
  proofAuditNote: z.string().trim().min(8).max(1_000).optional(),
  model: modelHint.optional(),
}).strict().superRefine((input, ctx) => {
  const hasDeathEvidence = Boolean(input.death?.date || input.death?.place);
  if (input.living === false && !hasDeathEvidence && !input.deceasedEvidenceNote) {
    ctx.addIssue({
      code: "custom",
      message: "Mark a person deceased only with explicit death date/place text or deceasedEvidenceNote.",
      path: ["living"],
    });
  }
  if (input.proofLevel === "audited" && !input.proofAuditNote) {
    ctx.addIssue({
      code: "custom",
      message: "Marking a person audited requires a proofAuditNote (at least 8 characters) summarizing what evidence was cross-checked.",
      path: ["proofAuditNote"],
    });
  }
  if (input.proofAuditNote && input.proofLevel !== "audited") {
    ctx.addIssue({
      code: "custom",
      message: "proofAuditNote applies only when setting proofLevel to audited.",
      path: ["proofAuditNote"],
    });
  }
});

export const treeRelationshipSchema = z.object({
  ...confidenceSchemaFields,
  citationIds: z.array(z.string().min(1).max(120)).max(12).optional(),
  fsId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  type: z.enum(["Couple", "ParentChild"]),
  person1FsId: personFsId,
  person2FsId: personFsId,
  parentSlot: z.enum(["parent1", "parent2"]).optional(),
  childRelationType: z.enum(["Biological", "Adopted", "Step", "Foster", "Guardianship", "Unknown"]).optional(),
}).strict();

export const treeEventSchema = z.object({
  importKey,
  personFsId,
  role: z.enum(["primary", "witness", "officiant", "family", "other"]).optional(),
  type: z.enum(["birth", "death", "burial", "baptism", "christening", "marriage", "divorce", "immigration", "emigration", "residence", "occupation", "military", "census", "naturalization", "probate", "land_record", "adoption", "engagement", "confirmation", "ordination", "religious_ordinance", "religious_membership", "education", "graduation", "retirement", "funeral", "cremation", "custom"]),
  customType: detail.optional(),
  date: detail.optional(),
  place: detail.optional(),
  placeId: placeIdRef.optional(),
  description: note.optional(),
  notes: note.optional(),
}).strict();

const citation = z.object({
  ...confidenceSchemaFields,
  importKey,
  personFsId: personFsId.optional(),
  eventImportKey: importKey.optional(),
  field: detail.optional(),
  page: detail.optional(),
  extractedText: z.string().max(8_000).optional(),
  url: z.url({ protocol: /^https?$/ }).max(2_000).optional(),
}).strict();
const sourceContent = z.object({
  importKey,
  kind: z.enum(["indexed_fields", "indexed_text", "transcription", "extract", "full_text"]),
  text: z.string().min(1).max(100_000).optional(),
  fields: z.array(z.object({ label: detail, value: z.string().max(8_000) }).strict()).min(1).max(32).optional(),
  language: detail.optional(),
  location: detail.optional(),
  madeBy: madeBySchema.optional(),
}).strict().refine(
  item => (item.text === undefined || item.text.trim().length > 0) && Boolean(item.text?.trim() || item.fields?.length),
  { message: "Supply non-blank verbatim text or indexed fields." },
);
const sourceFact = z.object({
  ...confidenceSchemaFields,
  importKey,
  personFsId,
  citationImportKey: importKey,
  factType: z.enum(["name", "sex", "birth", "death", "burial", "marriage", "census_residence", "residence", "occupation", "other"]),
  label: detail,
  value: detail,
  date: detail.optional(),
  place: detail.optional(),
  originalText: z.string().max(8_000).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  proofLevel: harvestProofLevel.optional(),
  evidenceValuation: z.enum(EVIDENCE_VALUATIONS).optional(),
  whyLeading: note.optional(),
  model: modelHint.optional(),
}).strict();

export const treeSourceSchema = z.object({
  fsId: z.string().trim().min(1).max(100).optional(),
  importKey: importKey.optional(),
  title: detail,
  overwrite: z.boolean().optional(),
  type: z.enum(SOURCE_TYPES).optional(),
  repository: detail.optional(),
  author: detail.optional(),
  publicationDate: detail.optional(),
  recordDate: detail.optional(),
  recordPlace: detail.optional(),
  citationText: note.optional(),
  originalAvailability: z.enum(SOURCE_ORIGINAL_AVAILABILITIES).optional(),
  notes: note.optional(),
  url: z.url({ protocol: /^https?$/ }).max(2_000).optional(),
  citations: z.array(citation).max(24).optional(),
  sourceContents: z.array(sourceContent).max(12).optional(),
  sourceFacts: z.array(sourceFact).max(24).optional(),
}).strict().refine(item => Boolean(item.fsId || item.importKey || item.url), { message: "Supply fsId, importKey, or URL." });

export const treeImportStatusSchema = z.object({ importKey }).strict();
export const treeImportBatchSchema = z.object({
  importKey,
  batchIndex: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
  cursor: z.string().max(500).optional(),
  dryRun: z.boolean().optional(),
  people: z.array(treePersonSchema).max(TREE_IMPORT_LIMIT).describe("People identified by a FamilySearch PID.").optional(),
  relationships: z.array(treeRelationshipSchema).max(TREE_IMPORT_LIMIT).describe("Couple and parent-child links between FamilySearch PIDs.").optional(),
  sources: z.array(treeSourceSchema).max(TREE_IMPORT_LIMIT).describe("Sources, citations, original text and candidate claims.").optional(),
  events: z.array(treeEventSchema).max(TREE_IMPORT_LIMIT).describe("Events linked to a FamilySearch PID with a participant role.").optional(),
}).strict().refine(input => {
  const size = treeImportItemCount(input);
  return size > 0 && size <= TREE_IMPORT_LIMIT;
}, { message: "Send 1 to 500 rows combined, including citations, contents and claims." });

type ImportRows = {
  people?: unknown[]; relationships?: unknown[]; events?: unknown[];
  sources?: { citations?: unknown[]; sourceContents?: unknown[]; sourceFacts?: unknown[] }[];
};
export function treeImportItemCount(input: ImportRows) {
  return (input.people?.length ?? 0) + (input.relationships?.length ?? 0) + (input.events?.length ?? 0)
    + (input.sources ?? []).reduce((count, row) =>
      count + 1 + (row.citations?.length ?? 0) + (row.sourceContents?.length ?? 0) + (row.sourceFacts?.length ?? 0), 0);
}

export type TreeImportBatch = z.infer<typeof treeImportBatchSchema>;

export const gedcomImportInputSchema = z.object({
  importKey: z.string().trim().min(3).max(120),
  text: z.string().min(1).max(GEDCOM_MCP_MAX_PART_BYTES),
  partIndex: z.number().int().min(0).max(GEDCOM_MCP_MAX_PARTS - 1).optional(),
  totalParts: z.number().int().min(1).max(GEDCOM_MCP_MAX_PARTS).optional(),
}).strict().superRefine((value, ctx) => {
  const hasPart = value.partIndex !== undefined;
  const hasTotal = value.totalParts !== undefined;
  if (hasPart !== hasTotal) {
    ctx.addIssue({
      code: "custom",
      message: "Provide both partIndex and totalParts together, or omit both for a single-call import.",
      path: ["partIndex"],
    });
  } else if (hasPart && hasTotal && value.partIndex! >= value.totalParts!) {
    ctx.addIssue({
      code: "custom",
      message: "partIndex must be less than totalParts.",
      path: ["partIndex"],
    });
  }
});

export type GedcomImportInput = z.infer<typeof gedcomImportInputSchema>;
