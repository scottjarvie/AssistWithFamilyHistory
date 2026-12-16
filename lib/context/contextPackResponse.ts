// GEN-94: Single source of truth for the /api/people/[id]/context-pack
// response contract consumed by the Story Writer client. Convex
// `getContextPack` (convex/vault.ts) returns a large structured object; the
// client only relies on the subset modeled below. We validate the
// load-bearing fields strictly (so server/client drift throws visibly and the
// privacy gate cannot silently disable itself) while allowing the many extra
// structured fields to pass through untouched.
import * as z from "zod/mini";
import "@/lib/zodMessages";

const MediaNeedingPrivacyReviewSchema = z.object({
  title: z.string(),
  privacyLevel: z.string(),
  reviewStatus: z.string(),
  rightsStatus: z.string(),
  aiUseAllowed: z.boolean(),
});

const HistoricalContextEntrySchema = z.looseObject({
  _id: z.string(),
  title: z.string(),
  packType: z.optional(z.string()),
  templateVersion: z.optional(z.string()),
  privacyLevel: z.optional(z.string()),
  reviewStatus: z.optional(z.string()),
  aiUseAllowed: z.optional(z.boolean()),
});

const StoryClaimReadinessSchema = z.looseObject({
  unresolvedProvisionalRelatives: z.optional(z.number()),
  unresolvedImportWarnings: z.optional(z.array(z.string())),
  mediaNeedingPrivacyReview: z.optional(z.array(MediaNeedingPrivacyReviewSchema)),
});

const StructuredSchema = z.looseObject({
  person: z.looseObject({
    displayName: z.string(),
    fsId: z.optional(z.string()),
    living: z.optional(z.boolean()),
  }),
  stats: z.looseObject({
    sources: z.number(),
    memories: z.number(),
    places: z.number(),
    imports: z.number(),
  }),
  historicalContext: z.optional(z.array(HistoricalContextEntrySchema)),
  storyClaimReadiness: z.optional(StoryClaimReadinessSchema),
});

export const ContextPackResponseSchema = z.looseObject({
  success: z.boolean(),
  structured: StructuredSchema,
  markdown: z.string(),
});

export type ContextPackResponse = z.infer<typeof ContextPackResponseSchema>;
