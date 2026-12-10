import { confidenceBand, effectiveConfidence, type LegacyConfidence } from "@/lib/vault/confidence";
import { Badge } from "@/components/ui/badge";

export function ConfidenceBadge(input: { confidence?: LegacyConfidence; confidenceScore?: number; confidenceBasis?: string }) {
  const score = effectiveConfidence(input);
  if (score === undefined) return null;
  const band = confidenceBand(score);
  const detail = [`${score}/10`, input.confidenceBasis].filter(Boolean).join(" · ");
  return <Badge variant="outline" className="cursor-help capitalize" title={detail} aria-label={`${band} confidence, ${detail}`} tabIndex={0}>{band}</Badge>;
}
