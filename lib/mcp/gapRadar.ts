import { GAP_RADAR_MAX_BYTES } from "./contract";
import type { ProofLevel } from "../vault/proofLadder";

export const GAP_RADAR_SCHEMA = "family-history-gap-radar@1" as const;
export const GAP_FACETS = ["birth", "death", "parents", "spouses", "census", "burial", "places", "sources"] as const;
export type GapFacet = typeof GAP_FACETS[number];
export type FacetStatus = "ok" | "missing" | "contested" | "unverified";
export type Facets = Record<GapFacet, FacetStatus>;

export const unverifiedFacets = (): Facets => ({
  birth: "unverified", death: "unverified", parents: "unverified", spouses: "unverified",
  census: "unverified", burial: "unverified", places: "unverified", sources: "unverified",
});

const encoder = new TextEncoder();
export const jsonUtf8Bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;

// Bound both JSON-escaping overhead and multibyte text, without splitting a code point.
export function radarText(value: string, maxBytes: number) {
  if (jsonUtf8Bytes(value) <= maxBytes) return value;
  let bytes = jsonUtf8Bytes("…");
  let result = "";
  for (const character of value) {
    bytes += jsonUtf8Bytes(character) - 2;
    if (bytes > maxBytes) break;
    result += character;
  }
  return result + "…";
}

type DeadEnd = {
  researchLogId?: string;
  resultKind: "not_found" | "paywalled" | "unavailable";
  retryAfter?: string;
};
type PersonRadar = {
  subject: { kind: "person"; id: string; name?: string; living: boolean; redacted?: true };
  proofLevel: ProofLevel | null;
  provenance: { actorKind: "human" | "ai"; model?: string; clientName?: string; recordedAt: number } | null;
  facets: Facets;
  gaps: GapFacet[];
  awaitingReview?: GapFacet[];
  conflicts: GapFacet[];
  spellingVariants: { variant: string }[];
  activeDeadEnds: DeadEnd[];
  evidenceScanCapped?: true;
};
type VaultRadar = {
  subject: { kind: "vault" | "selected_people" };
  priorities: { id: string; name: string; proofLevel: ProofLevel | null; gaps: GapFacet[]; awaitingReview?: GapFacet[]; conflicts: GapFacet[] }[];
  candidatesCapped?: true;
  emptyVault?: true;
  hint?: string;
  nextRecommendedTool?: string;
};
type RadarBody = PersonRadar | VaultRadar;

export function activeDeadEnd(search: { retryAfter?: string }, now: number) {
  if (!search.retryAfter) return true;
  const retry = Date.parse(search.retryAfter);
  return Number.isFinite(retry) && retry > now;
}

export function packGapRadar(radar: RadarBody) {
  // Every variable-length input is bounded before the deterministic shedding pass.
  const boundedFacets = (facets: GapFacet[]) => GAP_FACETS.filter(facet => facets.includes(facet));
  const clipped = (value?: string) => value === undefined ? undefined : radarText(value, 144);
  if ("priorities" in radar) {
    const out = {
      schema: GAP_RADAR_SCHEMA, ...radar, priorities: radar.priorities.map(row => ({
        id: radarText(row.id, 110), name: radarText(row.name, 144), proofLevel: row.proofLevel,
        gaps: boundedFacets(row.gaps), awaitingReview: boundedFacets(row.awaitingReview ?? []), conflicts: boundedFacets(row.conflicts),
      })),
      ...(radar.hint !== undefined ? { hint: radarText(radar.hint, 280) } : {}),
      ...(radar.nextRecommendedTool !== undefined ? { nextRecommendedTool: radarText(radar.nextRecommendedTool, 64) } : {}),
      truncated: false,
    };
    while (jsonUtf8Bytes(out) > GAP_RADAR_MAX_BYTES) {
      out.truncated = true;
      if (out.priorities.length > 0) out.priorities.pop();
      else if (out.hint !== undefined) delete out.hint;
      else break;
    }
    return out;
  }
  const out = {
    schema: GAP_RADAR_SCHEMA, ...radar,
    gaps: boundedFacets(radar.gaps),
    awaitingReview: boundedFacets(radar.awaitingReview ?? []),
    conflicts: boundedFacets(radar.conflicts),
    subject: { ...radar.subject, id: radarText(radar.subject.id, 110), name: clipped(radar.subject.name) },
    provenance: radar.provenance ? {
      ...radar.provenance, model: clipped(radar.provenance.model), clientName: clipped(radar.provenance.clientName),
    } : null,
    spellingVariants: radar.spellingVariants.map(row => ({ variant: radarText(row.variant, 144) })),
    activeDeadEnds: radar.activeDeadEnds.map(row => ({
      ...(row.researchLogId ? { researchLogId: radarText(row.researchLogId, 110) } : {}),
      resultKind: row.resultKind,
      ...(row.retryAfter !== undefined ? { retryAfter: clipped(row.retryAfter) } : {}),
    })),
    truncated: false,
  };
  while (jsonUtf8Bytes(out) > GAP_RADAR_MAX_BYTES) {
    out.truncated = true;
    if (out.spellingVariants.length >= out.activeDeadEnds.length) out.spellingVariants.pop();
    else out.activeDeadEnds.pop();
  }
  return out;
}
