/**
 * Lightweight event heat-map layer definitions and URL parser.
 * Kept separate from TopoJSON geometry so non-map Atlas routes never pull map assets.
 */
export const HEATMAP_LAYERS = [
  { id: "all", label: "All Events", shortLabel: "All", description: "Every dated or placed life event in this scope." },
  { id: "birth", label: "Origins / Births", shortLabel: "Origins", description: "Birthplaces and christening origins." },
  { id: "death", label: "Deaths", shortLabel: "Deaths", description: "Recorded places of death." },
  { id: "burial", label: "Burials", shortLabel: "Burials", description: "Burial, cemetery, funeral and cremation places." },
  { id: "residence", label: "Residences & Censuses", shortLabel: "Residences", description: "Homes, censuses, land records and migrations." },
  { id: "marriage", label: "Marriages", shortLabel: "Marriages", description: "Marriage events and couple relationship places." },
] as const;

export type HeatmapLayer = (typeof HEATMAP_LAYERS)[number]["id"];

export type HeatmapDensityBucket = "low" | "medium" | "high" | "peak";

const LAYER_SET = new Set<string>(HEATMAP_LAYERS.map((l) => l.id));

export function parseHeatmapLayer(value: string | string[] | undefined | null): HeatmapLayer {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim().toLowerCase();
  if (!raw) return "all";
  if (raw === "origins" || raw === "births") return "birth";
  if (raw === "deaths") return "death";
  if (raw === "burials") return "burial";
  if (raw === "residences" || raw === "census") return "residence";
  if (raw === "marriages") return "marriage";
  return LAYER_SET.has(raw) ? (raw as HeatmapLayer) : "all";
}
