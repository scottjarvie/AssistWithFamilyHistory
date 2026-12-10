import { z } from "zod";
import { CONFIDENCE_BASIS_LIMIT } from "../vault/confidence";

export const confidenceSchemaFields = {
  confidenceScore: z.number().int().min(1).max(10).optional(),
  confidenceBasis: z.string().trim().min(1).max(CONFIDENCE_BASIS_LIMIT).optional(),
};
