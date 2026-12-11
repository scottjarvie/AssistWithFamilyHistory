import { z } from "zod";

const kind = z.enum(["record_creator", "indexer", "person", "chosen_ai", "other"]);
export const madeBySchema = z.union([
  kind,
  z.object({ kind, name: z.string().max(160).optional() }).strict(),
]);

export function normalizeMadeBy(value: z.infer<typeof madeBySchema> = "other") {
  if (typeof value === "string") return { kind: value };
  const name = value.name?.trim();
  return { kind: value.kind, ...(name ? { name } : {}) };
}
