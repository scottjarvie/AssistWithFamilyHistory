import { z } from "zod";

export const TREE_IMPORT_LIMIT = 500;
export const IMPORT_TREE_BATCH_TOOL = "family_history_import_tree_batch";
export const GET_TREE_IMPORT_TOOL = "family_history_get_tree_import";

const importKey = z.string().trim().min(1).max(100);
const personFsId = z.string().trim().min(1).max(32).regex(/^[a-z0-9-]+$/i).toUpperCase();
const namePart = z.string().trim().max(100);

export const treeImportStatusSchema = z.object({ importKey }).strict();
export const treeImportBatchSchema = z.object({
  importKey,
  batchIndex: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
  cursor: z.string().max(500).optional(),
  dryRun: z.boolean().optional(),
  people: z.array(z.object({
    fsId: personFsId,
    name: z.object({ given: namePart, surname: namePart }).strict(),
  }).strict()).max(TREE_IMPORT_LIMIT).optional(),
  relationships: z.array(z.object({
    fsId: z.string().trim().min(1).max(64).regex(/^[a-z0-9_-]+$/i),
    type: z.enum(["Couple", "ParentChild"]),
    person1FsId: personFsId,
    person2FsId: personFsId,
    parentSlot: z.enum(["parent1", "parent2"]).optional(),
    childRelationType: z.enum(["Biological", "Adopted", "Step", "Foster", "Guardianship", "Unknown"]).optional(),
  }).strict()).max(TREE_IMPORT_LIMIT).optional(),
}).strict().refine(({ people, relationships }) => {
  const size = (people?.length ?? 0) + (relationships?.length ?? 0);
  return size > 0 && size <= TREE_IMPORT_LIMIT;
}, { message: "Send 1 to 500 people and relationships combined." });

export type TreeImportBatch = z.infer<typeof treeImportBatchSchema>;
