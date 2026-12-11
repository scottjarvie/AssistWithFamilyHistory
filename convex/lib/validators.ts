import { SOURCE_TYPES } from "../../lib/vault/sourceTypes";
import { v } from "convex/values";

const genealogyDateFields = {
  original: v.string(), // User-entered, e.g. "1 Jan 1900"
  formal: v.optional(v.string()), // GEDCOM X format, e.g. "+1900-01-01"
  year: v.optional(v.number()),
  month: v.optional(v.number()),
  day: v.optional(v.number()),
};

const genealogyDateValidator = v.object({
  ...genealogyDateFields,
  approximate: v.optional(v.boolean()),
});

export const eventDateValidator = v.object({
  ...genealogyDateValidator.fields,
  range: v.optional(v.boolean()),
});

export const eventEndDateValidator = v.object(genealogyDateFields);

export const placeRefValidator = v.object({
  original: v.string(),
  placeId: v.optional(v.id("places")),
});

export const factValidator = v.object({
  date: v.optional(genealogyDateValidator),
  place: v.optional(placeRefValidator),
  description: v.optional(v.string()),
});

export const relationshipFactValidator = v.object({
  type: v.string(), // "Marriage", "Divorce", "Annulment", etc.
  ...factValidator.fields,
});

export const confidenceFields = {
  confidenceScore: v.optional(v.union(
    v.literal(1), v.literal(2), v.literal(3), v.literal(4), v.literal(5),
    v.literal(6), v.literal(7), v.literal(8), v.literal(9), v.literal(10),
  )),
  confidenceBasis: v.optional(v.string()),
};

export const acceptanceTarget = v.union(
  v.id("sourceFacts"), v.id("relationships"), v.id("media"),
  v.id("connections"), v.id("persons"), v.id("stories"),
);

export const sourceOriginalAvailabilityValidator = v.union(
  v.literal("attached"),
  v.literal("pending_upload"),
  v.literal("external_only"),
  v.literal("unavailable"),
);

export const captureCoverageValidator = v.object({
  expectedSources: v.optional(v.number()),
  capturedSources: v.optional(v.number()),
  expectedMemories: v.optional(v.number()),
  capturedMemories: v.optional(v.number()),
  deferredMediaCount: v.optional(v.number()),
  knownGapCount: v.optional(v.number()),
  note: v.optional(v.string()),
  checkedAt: v.optional(v.number()),
});

export const sourceFactFields = {
  ...confidenceFields,
  personId: v.id("persons"),
  sourceId: v.id("sources"),
  citationId: v.id("citations"),
  importKey: v.string(),
  factType: v.union(
    v.literal("name"),
    v.literal("sex"),
    v.literal("birth"),
    v.literal("death"),
    v.literal("burial"),
    v.literal("marriage"),
    v.literal("census_residence"),
    v.literal("residence"),
    v.literal("occupation"),
    v.literal("other")
  ),
  label: v.string(),
  value: v.string(),
  date: v.optional(v.string()),
  place: v.optional(v.string()),
  confidence: v.union(v.literal("high"), v.literal("medium"), v.literal("low")),
  status: v.union(
    v.literal("candidate"),
    v.literal("accepted"),
    v.literal("conflict"),
    v.literal("rejected")
  ),
  conflictReason: v.optional(v.string()),
};

export const sourceTypeValidator = v.union(...SOURCE_TYPES.map(type => v.literal(type)));
export const personNameFields = {
  given: v.string(),
  surname: v.string(),
  inferred: v.optional(v.boolean()),
};
export const alternatePersonNameValidator = v.object({
  type: v.string(),
  ...personNameFields,
  suffix: v.optional(v.string()),
  prefix: v.optional(v.string()),
});
export const duplicateCandidatePidsValidator = v.array(v.object({
  fsId: v.string(),
  note: v.optional(v.string()),
}));
