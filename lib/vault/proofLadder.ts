import { v, type Infer } from "convex/values";

export const PROOF_LEVELS = ["harvested", "audited", "accepted", "proof_ready"] as const;
export const EVIDENCE_VALUATIONS = ["primary_original", "primary_derivative", "secondary", "authored", "family_lore"] as const;
export const NEGATIVE_SEARCH_RESULTS = ["not_found", "paywalled", "unavailable"] as const;
export const MAX_PROOF_AUDIT_ENTRIES = 24;

export const proofLevelValidator = v.union(...PROOF_LEVELS.map(level => v.literal(level)));
export const evidenceValuationValidator = v.union(...EVIDENCE_VALUATIONS.map(value => v.literal(value)));
const actor = {
  actorKind: v.union(v.literal("human"), v.literal("ai")),
  // Unverified display hint. Use server-derived creationProvenance for attribution.
  model: v.optional(v.string()),
  recordedAt: v.number(),
};
export const proofProvenanceValidator = v.object({
  ...actor,
  clientName: v.optional(v.string()),
  evidenceValuation: v.optional(evidenceValuationValidator),
  whyLeading: v.optional(v.string()),
});
export const proofFields = {
  proofLevel: v.optional(proofLevelValidator),
  proofProvenance: v.optional(proofProvenanceValidator),
};
export const proofAuditEntryValidator = v.object({
  ...actor, level: proofLevelValidator, note: v.optional(v.string()),
});
export const spellingVariantValidator = v.object({ variant: v.string(), note: v.optional(v.string()) });
export const negativeSearchValidator = v.object({
  searchedTarget: v.string(),
  queryUsed: v.optional(v.string()),
  resultKind: v.union(...NEGATIVE_SEARCH_RESULTS.map(kind => v.literal(kind))),
  retryAfter: v.optional(v.string()),
});

export type ProofLevel = Infer<typeof proofLevelValidator>;
export type EvidenceValuation = Infer<typeof evidenceValuationValidator>;
export type ProofProvenance = Infer<typeof proofProvenanceValidator>;
export type ProofAuditEntry = Infer<typeof proofAuditEntryValidator>;

export function appendProofAudit(entries: readonly ProofAuditEntry[], entry: ProofAuditEntry) {
  return [...entries.slice(1 - MAX_PROOF_AUDIT_ENTRIES), entry];
}
