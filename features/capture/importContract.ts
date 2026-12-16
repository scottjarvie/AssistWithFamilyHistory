import * as z from "zod/mini";
import "@/lib/zodMessages";

const PAGE_TYPE = z.enum(["sources", "memories", "person"]);

const CaptureImportValidationSchema = z.looseObject({
  canImport: z.boolean(),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
});

export const CaptureImportReviewSchema = z.looseObject({
  reportVersion: z.string(),
  reviewedAt: z.string(),
  canImport: z.boolean(),
  recommendedAction: z.enum(["merge", "fix_package", "human_review"]),
  summary: z.string(),
  package: z.looseObject({
    captureId: z.string(),
    schemaVersion: z.string(),
    compatibilityMode: z.boolean(),
    personId: z.string(),
    personName: z.string(),
    pageType: PAGE_TYPE,
    pageUrl: z.string(),
    sourceCount: z.number(),
    memoryCount: z.number(),
    diagnosticsMode: z.enum(["standard", "admin"]),
  }),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
});

export const CaptureImportPreviewResponseSchema = z.looseObject({
  success: z.literal(true),
  preview: z.literal(true),
  canImport: z.boolean(),
  compatibilityMode: z.boolean(),
  personId: z.string(),
  personName: z.string(),
  pageType: PAGE_TYPE,
  sourceCount: z.number(),
  memoryCount: z.number(),
  validation: CaptureImportValidationSchema,
  review: z.optional(CaptureImportReviewSchema),
});

export const CaptureImportMergeResponseSchema = z.looseObject({
  success: z.literal(true),
  compatibilityMode: z.boolean(),
  personId: z.string(),
  runId: z.string(),
  pageType: PAGE_TYPE,
  sourceCount: z.number(),
  memoryCount: z.number(),
  importRunId: z.nullable(z.string()),
  mergeStatus: z.string(),
  warnings: z.array(z.string()),
  validation: CaptureImportValidationSchema,
  review: CaptureImportReviewSchema,
  backendState: z.enum(["ready", "missing", "stale", "error"]),
  backendTitle: z.string(),
  backendDescription: z.string(),
  vaultMerged: z.boolean(),
});

const CaptureImportErrorResponseSchema = z.looseObject({
  error: z.optional(z.string()),
  details: z.optional(z.string()),
  validation: z.optional(
    z.looseObject({
      errors: z.optional(z.array(z.string())),
      warnings: z.optional(z.array(z.string())),
    }),
  ),
});

export type CaptureImportReview = z.infer<typeof CaptureImportReviewSchema>;
export type CaptureImportPreviewResponse = z.infer<typeof CaptureImportPreviewResponseSchema>;
export type CaptureImportMergeResponse = z.infer<typeof CaptureImportMergeResponseSchema>;

export type CaptureImportMergeResponseOutcome =
  | {
      status: "verified";
      data: CaptureImportMergeResponse;
    }
  | {
      status: "rejected";
      payload: unknown;
    }
  | {
      status: "accepted_unverifiable";
    };

/**
 * Classify the merge response before the UI decides whether another mutation is
 * safe. Any 2xx whose body cannot be parsed and verified may already have
 * committed, so callers must invalidate the reviewed package and refresh
 * import history instead of offering a blind retry.
 */
export async function classifyCaptureImportMergeResponse(
  response: Pick<Response, "ok" | "json">,
): Promise<CaptureImportMergeResponseOutcome> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    if (response.ok) {
      return {
        status: "accepted_unverifiable",
      };
    }

    return { status: "rejected", payload: null };
  }

  if (!response.ok) return { status: "rejected", payload };

  const parsedResponse = CaptureImportMergeResponseSchema.safeParse(payload);
  if (!parsedResponse.success) {
    return {
      status: "accepted_unverifiable",
    };
  }

  return { status: "verified", data: parsedResponse.data };
}

export function getCaptureImportErrorMessage(payload: unknown, fallback: string) {
  const result = CaptureImportErrorResponseSchema.safeParse(payload);
  if (!result.success) return fallback;

  const validationErrors = result.data.validation?.errors?.join(" ") ?? "";
  return [result.data.error || result.data.details || fallback, validationErrors].filter(Boolean).join(": ");
}
