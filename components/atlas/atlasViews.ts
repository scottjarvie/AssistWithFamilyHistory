/**
 * The Visual Atlas view registry. Primary views sit on the main view bar;
 * Explorer Lab views are bolder experiments that can earn promotion or be
 * retired without crowding the primary bar.
 */
export type AtlasViewId =
  | "pedigree"
  | "fan"
  | "descendancy"
  | "family"
  | "timeline"
  | "map"
  | "origins"
  | "coverage"
  | "xray"
  | "fanclub"
  | "detective"
  | "place";

export type AtlasViewTier = "primary" | "lab";

export type AtlasViewDefinition = {
  id: AtlasViewId;
  label: string;
  tier: AtlasViewTier;
  summary: string;
};

import type { HeatmapLayer } from "@/lib/atlas/heatmapLayer";

export const ATLAS_VIEWS: readonly AtlasViewDefinition[] = [
  { id: "pedigree", label: "Pedigree", tier: "primary", summary: "Ancestor tree you can zoom, pan and recentre." },
  { id: "fan", label: "Fan Chart", tier: "primary", summary: "Up to six generations, coloured by the lens you choose." },
  { id: "descendancy", label: "Descendancy", tier: "primary", summary: "Every recorded descendant, through each spouse." },
  { id: "family", label: "Family Group Sheet", tier: "primary", summary: "Parents, marriages, children in birth order and citations." },
  { id: "timeline", label: "Timeline", tier: "primary", summary: "Lives side by side with events, eras and source gaps." },
  { id: "map", label: "Migration Map", tier: "primary", summary: "Interactive world & U.S. map with event heat maps, origins and migration paths." },
  { id: "origins", label: "Origins & Surnames", tier: "primary", summary: "Ancestral country and state roots, surname clusters with spelling variants, and deceased lifespan eras." },
  { id: "coverage", label: "Coverage & Overlap", tier: "primary", summary: "Eight-facet ancestor evidence heat grid and generational lifespan overlap with historical eras." },
  { id: "xray", label: "Evidence X-Ray", tier: "lab", summary: "Each source with its people, citations and competing claims." },
  { id: "fanclub", label: "FAN-Club Web", tier: "lab", summary: "Friends, associates and neighbours around one person." },
  { id: "detective", label: "Detective Board", tier: "lab", summary: "Open conflicts, possible duplicates and missing records." },
  { id: "place", label: "Place Time-Machine", tier: "lab", summary: "One place, one decade window: who and what was there." },
] as const;

export const PRIMARY_ATLAS_VIEWS = ATLAS_VIEWS.filter((view) => view.tier === "primary");
export const LAB_ATLAS_VIEWS = ATLAS_VIEWS.filter((view) => view.tier === "lab");

export function isHeatmapViewAlias(value: string | string[] | undefined | null): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim().toLowerCase() === "heatmap";
}

export function parseAtlasView(value: string | string[] | undefined | null): AtlasViewId {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw?.trim().toLowerCase() === "heatmap") return "map";
  return ATLAS_VIEWS.some((view) => view.id === raw) ? (raw as AtlasViewId) : "pedigree";
}

/** Shareable workspace link for a view and focus person. */
export function atlasHref(view: AtlasViewId, personId?: string | null): string {
  const params = new URLSearchParams({ view });
  if (personId) params.set("person", personId);
  return `/app/atlas?${params.toString()}`;
}

/** Only allow safe, catalogued place IDs in Atlas URLs (never private text `name:...` keys). */
export function sanitizeAtlasPlaceParam(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("name:") || trimmed.length > 64) return null;
  return trimmed;
}

/** Shareable deep link into the Migration & Heat Map view with optional place and event layer. */
export function atlasMapHref(options: {
  view?: "map" | "heatmap";
  personId?: string | null;
  placeId?: string | null;
  layer?: HeatmapLayer | null;
  includeProposed?: boolean;
} = {}): string {
  const params = new URLSearchParams({ view: options.view ?? "map" });
  if (options.personId) params.set("person", options.personId);
  const safePlace = sanitizeAtlasPlaceParam(options.placeId);
  if (safePlace) params.set("place", safePlace);
  if (options.layer && options.layer !== "all") params.set("layer", options.layer);
  if (options.includeProposed) params.set("proposed", "1");
  return `/app/atlas?${params.toString()}`;
}
