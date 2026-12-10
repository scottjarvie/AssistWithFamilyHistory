export const autoAcceptReasons = {
  conflict: "Competing evidence needs your judgment.",
  low_confidence: "The evidence has low or unconfirmed confidence.",
  missing_evidence: "A linked source or citation is needed.",
  living_person: "A person is living or their status is uncertain.",
  privacy: "This item needs a privacy, rights, or sensitivity review.",
  human_override: "A person previously made or requested this decision.",
  duplicate: "These records may describe the same person.",
  publishing: "This story needs a human publishing decision.",
  undone: "AI acceptance was undone.",
} as const;

export type AutoAcceptReason = keyof typeof autoAcceptReasons;
export type AutoAcceptInput = {
  kind: "claim" | "relationship" | "media" | "duplicate" | "publishing";
  confidenceScore?: number;
  hasLinkedEvidence: boolean;
  corroborated?: boolean;
  verifiedPrimaryEvidence?: boolean;
  conflict?: boolean;
  livingOrUnknown?: boolean;
  privateVaultRelationship?: boolean;
  privacyRisk?: boolean;
  humanOverride?: boolean;
};

export function evaluateAutoAccept(input: AutoAcceptInput): { accepted: true } | { accepted: false; reason: AutoAcceptReason } {
  if (input.kind === "duplicate" || input.kind === "publishing") return { accepted: false, reason: input.kind };
  if (input.humanOverride) return { accepted: false, reason: "human_override" };
  if (input.conflict) return { accepted: false, reason: "conflict" };
  if (input.livingOrUnknown && !(input.kind === "relationship" && input.privateVaultRelationship)) return { accepted: false, reason: "living_person" };
  if (input.privacyRisk) return { accepted: false, reason: "privacy" };
  if (input.confidenceScore === undefined ? !input.corroborated :
    !Number.isInteger(input.confidenceScore) || input.confidenceScore < 7 || input.confidenceScore > 10) {
    return { accepted: false, reason: "low_confidence" };
  }
  if (!input.hasLinkedEvidence && !input.verifiedPrimaryEvidence) return { accepted: false, reason: "missing_evidence" };
  return { accepted: true };
}
