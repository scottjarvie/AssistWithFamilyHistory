export const CONFIDENCE_BASIS_LIMIT = 300;

const legacyScores = { very_low: 1, low: 2, medium: 6, high: 9, very_high: 10 } as const;
export type LegacyConfidence = keyof typeof legacyScores;

export function confidenceBand(score: number): "low" | "medium" | "high" {
  if (score <= 3) return "low";
  if (score <= 7) return "medium";
  return "high";
}

export function effectiveConfidence(input: { confidenceScore?: number; confidence?: LegacyConfidence }) {
  return input.confidenceScore ?? (input.confidence ? legacyScores[input.confidence] : undefined);
}

export type ConfidenceScore = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

function isConfidenceScore(score: number): score is ConfidenceScore {
  return Number.isInteger(score) && score >= 1 && score <= 10;
}

export function confidenceDetails(input: { confidenceScore?: number; confidenceBasis?: string }) {
  const { confidenceScore, confidenceBasis } = input;
  if (confidenceScore !== undefined && !isConfidenceScore(confidenceScore)) {
    throw new Error("Confidence score must be a whole number from 1 to 10.");
  }
  if (confidenceBasis !== undefined && (typeof confidenceBasis !== "string" || confidenceBasis.trim().length > CONFIDENCE_BASIS_LIMIT)) {
    throw new Error("Confidence basis must be 300 characters or fewer.");
  }
  return {
    ...(confidenceScore !== undefined ? { confidenceScore } : {}),
    ...(confidenceBasis !== undefined ? { confidenceBasis: confidenceBasis.trim() || undefined } : {}),
  };
}
