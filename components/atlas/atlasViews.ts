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

export const ATLAS_VIEWS: readonly AtlasViewDefinition[] = [
  { id: "pedigree", label: "Pedigree", tier: "primary", summary: "Ancestor tree you can zoom, pan and recentre." },
  { id: "fan", label: "Fan Chart", tier: "primary", summary: "Up to six generations, coloured by the lens you choose." },
  { id: "descendancy", label: "Descendancy", tier: "primary", summary: "Every recorded descendant, through each spouse." },
  { id: "family", label: "Family Group Sheet", tier: "primary", summary: "Parents, marriages, children in birth order and citations." },
  { id: "timeline", label: "Timeline", tier: "primary", summary: "Lives side by side with events, eras and source gaps." },
  { id: "map", label: "Migration Map", tier: "primary", summary: "Geocoded places and the moves between them." },
  { id: "xray", label: "Evidence X-Ray", tier: "lab", summary: "Each source with its people, citations and competing claims." },
  { id: "fanclub", label: "FAN-Club Web", tier: "lab", summary: "Friends, associates and neighbours around one person." },
  { id: "detective", label: "Detective Board", tier: "lab", summary: "Open conflicts, possible duplicates and missing records." },
  { id: "place", label: "Place Time-Machine", tier: "lab", summary: "One place, one decade window: who and what was there." },
] as const;

export const PRIMARY_ATLAS_VIEWS = ATLAS_VIEWS.filter((view) => view.tier === "primary");
export const LAB_ATLAS_VIEWS = ATLAS_VIEWS.filter((view) => view.tier === "lab");

export function parseAtlasView(value: string | string[] | undefined | null): AtlasViewId {
  const raw = Array.isArray(value) ? value[0] : value;
  return ATLAS_VIEWS.some((view) => view.id === raw) ? (raw as AtlasViewId) : "pedigree";
}

/** Shareable workspace link for a view and focus person. */
export function atlasHref(view: AtlasViewId, personId?: string | null): string {
  const params = new URLSearchParams({ view });
  if (personId) params.set("person", personId);
  return `/app/atlas?${params.toString()}`;
}
