"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check, ChevronDown, ChevronRight, Flame, Route, X } from "lucide-react";
import {
  HelpToggle,
  InlineFilterRows,
  ViewSwitch,
  type FilterCategory,
  type FilterOption,
  type FilterSelection,
  type HelpLegendItem,
  type ViewSwitchOption,
} from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { buildPedigreeTree } from "@/lib/atlas/family";
import { indexAtlas, immediateFamilyIds, personName } from "@/lib/atlas/graph";
import {
  buildAtlasHeatmap,
  HEATMAP_LAYERS,
  parsePlaceRegion,
  resolveFullPlaceText,
  type AtlasHeatmapResult,
  type HeatmapDensityBucket,
  type HeatmapLayer,
} from "@/lib/atlas/heatmap";
import {
  fitViewBoxToPoints,
  getWorldMapGeometry,
  projectMercator,
  regionZoomViewBox,
  WORLD_LABEL_COUNTRIES,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_PRESETS,
  WORLD_MAP_WIDTH,
  worldPresetViewBox,
  type MapBox,
  type WorldMapPreset,
} from "@/lib/atlas/worldMap";
import { isRecordedByYear } from "@/lib/atlas/yearLens";
import { personHref, type AtlasViewProps } from "./AtlasParts";
import { personColor } from "./palette";
import { ZoomPanSvg } from "./ZoomPanSvg";

type Scope = "everyone" | "ancestors" | "family" | "focus";
type BreakdownMode = "regions" | "countries";
type MapMode = "heatmap" | "migration";
type EraChoice = "all" | "pre-1850" | "1850-1900" | "1901-plus" | "custom";

type RegionSelection = {
  key: string;
  label: string;
  country: string;
  mapCountry: string | null;
  mapUsState: string | null;
};

export const GENERATION_OPTIONS = [
  { value: 2, label: "Gen 1–2" },
  { value: 4, label: "Gen 1–4" },
  { value: 6, label: "Gen 1–6" },
  { value: 8, label: "Gen 1–8" },
] as const;

export const MAP_ZOOM_PRESET_OPTIONS: readonly { id: WorldMapPreset; label: string; shortLabel: string }[] =
  WORLD_MAP_PRESETS.map((row) =>
    row.id === "fit"
      ? { id: "fit", label: "Fit to activity", shortLabel: "Fit" }
      : { id: row.id, label: row.label, shortLabel: row.label },
  );

const MAP_MODE_OPTIONS: readonly ViewSwitchOption<MapMode>[] = [
  { value: "heatmap", label: "Heat Map", icon: <Flame /> },
  { value: "migration", label: "Migration & Pins", icon: <Route /> },
];

const LAYER_FILTER_IDS = new Set<string>(HEATMAP_LAYERS.filter((l) => l.id !== "all").map((l) => l.id));

const BUCKET_HEAT_COLOR: Record<HeatmapDensityBucket, string> = {
  low: "#d99b43",
  medium: "#d4732d",
  high: "#c64e2b",
  peak: "#a82d25",
};

const BUCKET_LABEL: Record<HeatmapDensityBucket, string> = {
  low: "Light",
  medium: "Moderate",
  high: "Dense",
  peak: "Peak",
};

const MAP_HELP_LEGEND: HelpLegendItem[] = [
  { mark: <span className="size-3 rounded-full" style={{ backgroundColor: BUCKET_HEAT_COLOR.low }} />, label: "Light density" },
  { mark: <span className="size-3 rounded-full" style={{ backgroundColor: BUCKET_HEAT_COLOR.medium }} />, label: "Moderate density" },
  { mark: <span className="size-3 rounded-full" style={{ backgroundColor: BUCKET_HEAT_COLOR.high }} />, label: "Dense activity" },
  { mark: <span className="size-3 rounded-full" style={{ backgroundColor: BUCKET_HEAT_COLOR.peak }} />, label: "Peak activity" },
  {
    mark: (
      <svg viewBox="0 0 20 8" className="h-2 w-5 text-primary">
        <path d="M1 6 Q10 0 18 6" fill="none" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    ),
    label: "Migration path (Migration & Pins)",
  },
];

/** Build the ordered inline filter categories for the Map / Heat Map view. */
export function buildMapFilterCategories({
  heatmap,
  heatmapMode,
  travelerOptions,
  hasYearSpan,
}: {
  heatmap: Pick<AtlasHeatmapResult, "layerCounts" | "regions" | "countries">;
  heatmapMode: boolean;
  travelerOptions: readonly FilterOption[];
  hasYearSpan: boolean;
}): FilterCategory[] {
  const categories: FilterCategory[] = [
    {
      id: "layer",
      label: "Layer",
      multiple: false,
      usage: 40,
      options: HEATMAP_LAYERS.filter((opt) => opt.id !== "all").map((opt) => ({
        value: opt.id,
        label: opt.label,
        count: heatmap.layerCounts[opt.id],
      })),
    },
    {
      id: "who",
      label: "Who",
      multiple: false,
      usage: 30,
      options: [
        { value: "everyone", label: "Everyone" },
        {
          value: "ancestors",
          label: "Ancestors",
          children: GENERATION_OPTIONS.map((opt) => ({
            value: `gen-${opt.value}`,
            label: opt.label,
          })),
        },
        { value: "family", label: "Family" },
        { value: "focus", label: "Focus" },
      ],
    },
    {
      id: "groupby",
      label: "Group by",
      multiple: false,
      usage: 20,
      options: [
        { value: "regions", label: "Regions", count: heatmap.regions.length },
        { value: "countries", label: "Countries", count: heatmap.countries.length },
      ],
    },
    {
      id: "era",
      label: "Era",
      multiple: false,
      usage: 15,
      options: [
        { value: "all", label: "All years" },
        { value: "pre-1850", label: "Before 1850" },
        { value: "1850-1900", label: "1850–1900" },
        { value: "1901-plus", label: "1901+" },
        ...(hasYearSpan ? [{ value: "custom", label: "Custom range" }] : []),
      ],
    },
  ];
  if (!heatmapMode && travelerOptions.length > 0) {
    categories.push({
      id: "people",
      label: "People",
      multiple: true,
      usage: 10,
      options: [...travelerOptions],
    });
  }
  return categories;
}

function heatFillOpacity(intensity: number, isState: boolean): number {
  const base = isState ? 0.24 : 0.18;
  const span = isState ? 0.56 : 0.44;
  return Math.round((base + intensity * span) * 100) / 100;
}

function livingBadgeText(entry: { living: boolean; livingStatusUnknown: boolean }): string | null {
  if (entry.livingStatusUnknown) return "Living status unknown";
  if (entry.living) return "Living";
  return null;
}

function formatEventRef(ev: { label: string; year: number | null; endYear: number | null }): string {
  if (ev.year !== null && ev.endYear !== null && ev.endYear !== ev.year) {
    return `${ev.label} (${ev.year}–${ev.endYear})`;
  }
  return ev.year !== null ? `${ev.label} (${ev.year})` : ev.label;
}

function shortCountryTag(country: string): string {
  if (country === "United States") return "US";
  if (country === "United Kingdom") return "UK";
  return country;
}

function hierarchicalPlaceLabel(
  places: Map<string, { id: string; name: string; fullName: string; parentId: string | null }>,
  place: { id: string; name: string; fullName: string; parentId: string | null },
): string {
  const parts: string[] = [];
  const seenTokens = new Set<string>();
  const seen = new Set<string>();
  let current: { id: string; name: string; fullName: string; parentId: string | null } | undefined = place;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const label = (current.fullName || current.name).trim();
    for (const token of label
      .split(",")
      .map((segment) => segment.trim())
      .filter(Boolean)) {
      const normalized = token.toLowerCase();
      if (!seenTokens.has(normalized)) {
        seenTokens.add(normalized);
        parts.push(token);
      }
    }
    current = current.parentId ? places.get(current.parentId) : undefined;
  }
  return parts.join(", ");
}

function descendantPlaceIds(placeChildren: Map<string, string[]>, rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  const queue = [...(placeChildren.get(rootId) ?? [])];
  while (queue.length) {
    const id = queue.shift()!;
    if (result.has(id)) continue;
    result.add(id);
    for (const child of placeChildren.get(id) ?? []) queue.push(child);
  }
  return result;
}

export function MigrationMapView({
  snapshot,
  focusId,
  includeProposed = false,
  initialPlaceId = null,
  initialLayer = "all",
  initialHeatmapMode = false,
  onMapRouteChange,
  onSelect,
  lensYear = null,
}: AtlasViewProps & { lensYear?: number | null }) {
  const svgPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const presetMenuId = useId();

  // When hosted inside VisualAtlas, VisualAtlas is the single owner of URL route state.
  // Standalone fallback state keeps direct component renders working cleanly too.
  const [localRoute, setLocalRoute] = useState({
    layer: initialLayer,
    placeId: initialPlaceId,
    heatmapMode: initialHeatmapMode,
  });
  const layer = onMapRouteChange ? initialLayer : localRoute.layer;
  const activePlaceId = onMapRouteChange ? initialPlaceId : localRoute.placeId;
  const heatmapMode = onMapRouteChange ? initialHeatmapMode : localRoute.heatmapMode;
  const showArcs = !heatmapMode;

  // Text-only un-geocoded place selection stays strictly local (never leaked into the URL).
  const [activeTextPlaceKey, setActiveTextPlaceKey] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>("everyone");
  const [maxGenerations, setMaxGenerations] = useState<number>(4);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);
  const [showPins, setShowPins] = useState<boolean>(true);
  const [preset, setPreset] = useState<WorldMapPreset>("fit");
  const [presetMenuOpen, setPresetMenuOpen] = useState<boolean>(false);
  const [fitNonce, setFitNonce] = useState<number>(0);
  const [customCamera, setCustomCamera] = useState<{ key: string; box: MapBox } | null>(null);
  const [regionFilter, setRegionFilter] = useState<RegionSelection | null>(null);
  const [breakdownMode, setBreakdownMode] = useState<BreakdownMode>("regions");
  const [showAllRegions, setShowAllRegions] = useState<boolean>(false);
  const [eraChoice, setEraChoice] = useState<EraChoice>("all");
  const [fromYear, setFromYear] = useState<number | null>(null);
  const [toYear, setToYear] = useState<number | null>(null);
  const [highlightedPersonIds, setHighlightedPersonIds] = useState<string[]>([]);

  const presetContainerRef = useRef<HTMLDivElement>(null);
  const presetTriggerRef = useRef<HTMLButtonElement>(null);
  const presetItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const focusPresetOnOpen = useRef<"first" | "last" | null>(null);

  const patchRoute = (patch: { layer?: HeatmapLayer; placeId?: string | null; heatmapMode?: boolean }) => {
    if (onMapRouteChange) {
      onMapRouteChange(patch);
    } else {
      setLocalRoute((prev) => ({
        layer: patch.layer !== undefined ? patch.layer : prev.layer,
        placeId: patch.placeId !== undefined ? patch.placeId : prev.placeId,
        heatmapMode: patch.heatmapMode !== undefined ? patch.heatmapMode : prev.heatmapMode,
      }));
    }
  };

  useEffect(() => {
    if (!presetMenuOpen) return;
    if (focusPresetOnOpen.current) {
      const target = focusPresetOnOpen.current;
      focusPresetOnOpen.current = null;
      const items = presetItemRefs.current.filter((item): item is HTMLButtonElement => item !== null);
      if (target === "last") items[items.length - 1]?.focus();
      else items[0]?.focus();
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!presetContainerRef.current?.contains(event.target)) {
        setPresetMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setPresetMenuOpen(false);
      presetTriggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [presetMenuOpen]);

  const index = useMemo(() => indexAtlas(snapshot, includeProposed), [snapshot, includeProposed]);
  const geometry = useMemo(() => getWorldMapGeometry(), []);

  const personIds = useMemo(() => {
    if (scope === "everyone") return null;
    if (scope === "focus") return [focusId];
    if (scope === "family") return immediateFamilyIds(index, focusId);
    return buildPedigreeTree(snapshot, focusId, maxGenerations, { includeProposed }).nodes.flatMap((node) =>
      node.person ? [node.person.id] : [],
    );
  }, [scope, focusId, maxGenerations, index, snapshot, includeProposed]);

  // Base (pre-era) heatmap gives exact scoped yearBounds synchronously with zero effect-based state syncing.
  const baseHeatmap = useMemo(
    () =>
      buildAtlasHeatmap(snapshot, {
        personIds,
        includeProposed,
        layer,
        regionFilter: regionFilter?.key ?? null,
      }),
    [snapshot, personIds, includeProposed, layer, regionFilter],
  );

  const boundsMin = baseHeatmap.yearBounds?.minYear ?? 1700;
  const boundsMax = baseHeatmap.yearBounds?.maxYear ?? 2025;
  const hasYearSpan = Boolean(baseHeatmap.yearBounds && boundsMax > boundsMin);
  const clampedFrom = Math.min(boundsMax, Math.max(boundsMin, fromYear ?? boundsMin));
  const clampedTo = Math.min(boundsMax, Math.max(clampedFrom, toYear ?? boundsMax));
  const effectiveFrom = eraChoice === "custom" ? clampedFrom : (fromYear ?? boundsMin);
  const effectiveTo = eraChoice === "custom" ? clampedTo : (toYear ?? boundsMax);

  const heatmap = useMemo(() => {
    if (eraChoice === "all") return baseHeatmap;
    return buildAtlasHeatmap(snapshot, {
      personIds,
      includeProposed,
      layer,
      fromYear: eraChoice === "custom" ? clampedFrom : fromYear,
      toYear: eraChoice === "custom" ? clampedTo : toYear,
      regionFilter: regionFilter?.key ?? null,
    });
  }, [baseHeatmap, eraChoice, snapshot, personIds, includeProposed, layer, clampedFrom, clampedTo, fromYear, toYear, regionFilter]);

  // Year Lens caps the choropleth and continuous heat density layer to events recorded by `lensYear`,
  // intersected with the active Era filter (while Migration & Pins still dims later routes/pins).
  const heatLayerHeatmap = useMemo(() => {
    if (lensYear === null) return heatmap;
    const eraFrom = eraChoice === "all" ? null : (eraChoice === "custom" ? clampedFrom : (fromYear ?? null));
    const eraTo = eraChoice === "all" ? null : (eraChoice === "custom" ? clampedTo : (toYear ?? null));
    if (eraFrom !== null && eraFrom > lensYear) {
      return {
        ...heatmap,
        hotspots: [],
        countryHeat: {},
        usStateHeat: {},
        usCountryOnlyCount: 0,
      };
    }
    return buildAtlasHeatmap(snapshot, {
      personIds,
      includeProposed,
      layer,
      fromYear: eraFrom,
      toYear: eraTo !== null ? Math.min(eraTo, lensYear) : lensYear,
      regionFilter: regionFilter?.key ?? null,
    });
  }, [lensYear, heatmap, eraChoice, clampedFrom, clampedTo, fromYear, toYear, snapshot, personIds, includeProposed, layer, regionFilter]);

  const colorByPerson = useMemo(() => {
    const ids = [...new Set(heatmap.arcs.map((arc) => arc.personId))].sort();
    return new Map(ids.map((id, i) => [id, personColor(i)]));
  }, [heatmap.arcs]);
  const fewPeople = colorByPerson.size <= 10;

  // Travelers for the Migration & Pins `People` filter (inline finder when > 6 travelers).
  // Union BOTH migration arcs and pin-only hotspots so pin-only people stay searchable alongside travelers.
  const travelerOptions = useMemo<FilterOption[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const arc of heatmap.arcs) {
      const prev = counts.get(arc.personId);
      if (prev) prev.count += 1;
      else counts.set(arc.personId, { label: arc.personName, count: 1 });
    }
    for (const spot of heatmap.hotspots) {
      for (const entry of spot.people) {
        const prev = counts.get(entry.id);
        if (prev) prev.count += 1;
        else counts.set(entry.id, { label: entry.name, count: 1 });
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
      .map(([id, info]) => ({
        value: id,
        label: info.label || personName(index.people.get(id)),
        count: info.count,
      }));
  }, [heatmap.arcs, heatmap.hotspots, index.people]);

  const mapHelpLegend = useMemo<HelpLegendItem[]>(() => {
    if (heatmapMode || !fewPeople || colorByPerson.size === 0) return MAP_HELP_LEGEND;
    const personSwatches: HelpLegendItem[] = [...colorByPerson.entries()].map(([id, color]) => ({
      mark: <span className="h-1 w-4 rounded-full" style={{ backgroundColor: color }} />,
      label: `${personName(index.people.get(id))} route`,
    }));
    return [...MAP_HELP_LEGEND, ...personSwatches];
  }, [heatmapMode, fewPeople, colorByPerson, index.people]);

  const { countryPolygonSet, statePolygonSet } = useMemo(
    () => ({
      countryPolygonSet: new Set(geometry.countries.map((c) => c.canonicalName)),
      statePolygonSet: new Set(geometry.usStates.map((s) => s.canonicalName)),
    }),
    [geometry],
  );

  const highlightedSet = useMemo(() => {
    if (heatmapMode || highlightedPersonIds.length === 0) return null;
    const valid = new Set(travelerOptions.map((opt) => opt.value));
    const active = highlightedPersonIds.filter((id) => valid.has(id));
    return active.length > 0 ? new Set(active) : null;
  }, [heatmapMode, highlightedPersonIds, travelerOptions]);

  const activeHotspot = useMemo(
    () => (activePlaceId ? heatmap.hotspots.find((h) => h.placeId === activePlaceId) ?? null : null),
    [heatmap.hotspots, activePlaceId],
  );

  const activeUngeocoded = useMemo(() => {
    if (activeHotspot) return null;
    if (activeTextPlaceKey) {
      return heatmap.ungeocoded.find((u) => u.key === activeTextPlaceKey) ?? null;
    }
    if (activePlaceId) {
      return heatmap.ungeocoded.find((u) => u.placeId === activePlaceId) ?? null;
    }
    return null;
  }, [heatmap.ungeocoded, activeHotspot, activeTextPlaceKey, activePlaceId]);

  const activeCatalogPlace = useMemo(() => {
    if (!activePlaceId || activeHotspot || activeUngeocoded) return null;
    const place = index.places.get(activePlaceId);
    if (!place) return null;
    const subtree = descendantPlaceIds(index.placeChildren, place.id);
    const childHotspots = heatmap.hotspots.filter((h) => h.placeId && subtree.has(h.placeId));
    const childUngeocoded = heatmap.ungeocoded.filter((u) => u.placeId && subtree.has(u.placeId));
    const totalEvents =
      childHotspots.reduce((sum, h) => sum + h.count, 0) +
      childUngeocoded.reduce((sum, u) => sum + u.count, 0);
    return { place, childHotspots, childUngeocoded, totalEvents };
  }, [
    activePlaceId,
    activeHotspot,
    activeUngeocoded,
    index.places,
    index.placeChildren,
    heatmap.hotspots,
    heatmap.ungeocoded,
  ]);

  const missingRequestedPlace = Boolean(
    activePlaceId && !activeHotspot && !activeUngeocoded && !activeCatalogPlace,
  );

  // Capture any deep-linked place from initial route load so camera frames it cleanly
  // and stays completely independent of interactive pin clicks (never remounting SVG or stealing focus).
  const [deepLinkPlace, setDeepLinkPlace] = useState<string | null>(() => initialPlaceId ?? null);

  // Derive camera framing from data/region/preset — never from interactive pin clicks, so activating a pin never remounts SVG or steals focus.
  const { cameraBox, cameraKey } = useMemo(() => {
    if (customCamera) return { cameraBox: customCamera.box, cameraKey: customCamera.key };
    if (preset === "fit") {
      if (deepLinkPlace && !regionFilter) {
        const linkedPlace = index.places.get(deepLinkPlace);
        if (linkedPlace) {
          // Prefer the linked place's own saved coordinates even if the active layer has 0 events there.
          if (linkedPlace.latitude !== null && linkedPlace.longitude !== null) {
            const pt = projectMercator(linkedPlace.longitude, linkedPlace.latitude);
            const box = fitViewBoxToPoints([pt], "world");
            return {
              cameraBox: box,
              cameraKey: `fit-place:${deepLinkPlace}:${box.x},${box.y},${box.width},${box.height}:${fitNonce}`,
            };
          }
          const subtree = descendantPlaceIds(index.placeChildren, linkedPlace.id);
          const subtreeHotspots = heatmap.hotspots.filter((h) => h.placeId && subtree.has(h.placeId));
          if (subtreeHotspots.length > 0) {
            const box = fitViewBoxToPoints(subtreeHotspots, "world");
            return {
              cameraBox: box,
              cameraKey: `fit-parent:${deepLinkPlace}:${box.x},${box.y},${box.width},${box.height}:${fitNonce}`,
            };
          }
          const subtreeCoords = snapshot.places
            .filter((p) => subtree.has(p.id) && p.latitude !== null && p.longitude !== null)
            .map((p) => projectMercator(p.longitude!, p.latitude!));
          if (subtreeCoords.length > 0) {
            const box = fitViewBoxToPoints(subtreeCoords, "world");
            return {
              cameraBox: box,
              cameraKey: `fit-parent-coords:${deepLinkPlace}:${box.x},${box.y},${box.width},${box.height}:${fitNonce}`,
            };
          }
          const parsed = parsePlaceRegion(hierarchicalPlaceLabel(index.places, linkedPlace));
          const regionBox = regionZoomViewBox(
            parsed.mapUsState ?? parsed.region,
            parsed.mapCountry ?? parsed.country,
          );
          if (regionBox) {
            return {
              cameraBox: regionBox,
              cameraKey: `fit-parent-region:${deepLinkPlace}:${fitNonce}`,
            };
          }
        }
      }
      if (heatmap.hotspots.length > 0) {
        const box = fitViewBoxToPoints(heatmap.hotspots, "world");
        return {
          cameraBox: box,
          cameraKey: `fit:${box.x},${box.y},${box.width},${box.height}:${fitNonce}`,
        };
      }
      const topRegion = heatmap.regions.find((r) => r.mapUsState || r.mapCountry);
      if (topRegion) {
        const box = regionZoomViewBox(topRegion.name, topRegion.mapCountry ?? topRegion.country);
        if (box) return { cameraBox: box, cameraKey: `fit-region:${topRegion.key}:${fitNonce}` };
      }
      return { cameraBox: worldPresetViewBox("world"), cameraKey: `fit:world:${fitNonce}` };
    }
    return { cameraBox: worldPresetViewBox(preset), cameraKey: `preset:${preset}:${fitNonce}` };
  }, [
    customCamera,
    preset,
    deepLinkPlace,
    regionFilter,
    index.places,
    index.placeChildren,
    snapshot.places,
    heatmap.hotspots,
    heatmap.regions,
    fitNonce,
  ]);

  const maxHotspotCount = heatmap.hotspots.reduce((m, h) => Math.max(m, h.count), 1);
  const summaryRows = breakdownMode === "regions" ? heatmap.regions : heatmap.countries;
  const visibleSummaryRows = showAllRegions ? summaryRows : summaryRows.slice(0, 24);
  const maxSummaryCount = summaryRows.reduce((m, r) => Math.max(m, r.count), 1);
  const activeLayerMeta = HEATMAP_LAYERS.find((l) => l.id === layer) ?? HEATMAP_LAYERS[0];

  const hasUsStateHeat = Object.keys(heatLayerHeatmap.usStateHeat).length > 0;

  const shadedUngeocodedCount = useMemo(() => {
    if (!showHeatmap) return 0;
    let count = 0;
    for (const row of heatmap.ungeocoded) {
      const fullPlace = resolveFullPlaceText(index, row.placeId, row.name);
      const parsed = parsePlaceRegion(fullPlace);
      const shadedState = Boolean(
        parsed.mapUsState && statePolygonSet.has(parsed.mapUsState) && heatLayerHeatmap.usStateHeat[parsed.mapUsState],
      );
      const shadedCountry = Boolean(
        parsed.mapCountry && countryPolygonSet.has(parsed.mapCountry) && heatLayerHeatmap.countryHeat[parsed.mapCountry],
      );
      if (shadedState || shadedCountry) count += 1;
    }
    return count;
  }, [showHeatmap, index, heatmap.ungeocoded, heatLayerHeatmap.usStateHeat, heatLayerHeatmap.countryHeat, statePolygonSet, countryPolygonSet]);

  const filterCategories = useMemo(
    () =>
      buildMapFilterCategories({
        heatmap,
        heatmapMode,
        travelerOptions,
        hasYearSpan: hasYearSpan || eraChoice === "custom",
      }),
    [heatmap, heatmapMode, travelerOptions, hasYearSpan, eraChoice],
  );

  const filterSelection = useMemo<FilterSelection>(() => {
    const next: FilterSelection = {};
    if (layer !== "all") next.layer = [layer];
    if (scope === "ancestors") next.who = ["ancestors", `gen-${maxGenerations}`];
    else if (scope !== "everyone") next.who = [scope];
    if (breakdownMode === "countries") next.groupby = ["countries"];
    if (eraChoice !== "all") next.era = [eraChoice];
    if (highlightedSet) next.people = [...highlightedSet];
    return next;
  }, [layer, scope, maxGenerations, breakdownMode, eraChoice, highlightedSet]);

  const handleSelectLayer = (next: HeatmapLayer) => {
    patchRoute({ layer: next });
  };

  const handleSelectCatalogPlace = (placeId: string | null) => {
    setActiveTextPlaceKey(null);
    patchRoute({ placeId });
  };

  const handleSelectTextPlace = (key: string) => {
    setActiveTextPlaceKey(key);
    patchRoute({ placeId: null });
  };

  const handleSelectPreset = (next: WorldMapPreset) => {
    setDeepLinkPlace(null);
    setPreset(next);
    setCustomCamera(null);
    setFitNonce((n) => n + 1);
  };

  const handleSelectRegion = (selection: RegionSelection) => {
    setDeepLinkPlace(null);
    if (regionFilter && regionFilter.key === selection.key) {
      setRegionFilter(null);
      setCustomCamera(null);
      return;
    }
    setRegionFilter(selection);
    handleSelectCatalogPlace(null);
    const zoomBox = regionZoomViewBox(selection.label, selection.mapCountry ?? selection.country);
    if (zoomBox) {
      const nextNonce = fitNonce + 1;
      setFitNonce(nextNonce);
      setCustomCamera({ key: `region:${selection.key}:${nextNonce}`, box: zoomBox });
    } else {
      setCustomCamera(null);
    }
  };

  const clearRegionFilter = () => {
    setDeepLinkPlace(null);
    setRegionFilter(null);
    setCustomCamera(null);
  };

  const applyEraChoice = (nextEra: EraChoice) => {
    setEraChoice(nextEra);
    if (nextEra === "all") {
      setFromYear(null);
      setToYear(null);
    } else if (nextEra === "pre-1850") {
      setFromYear(Math.min(boundsMin, 1600));
      setToYear(1849);
    } else if (nextEra === "1850-1900") {
      setFromYear(1850);
      setToYear(1900);
    } else if (nextEra === "1901-plus") {
      setFromYear(1901);
      setToYear(Math.max(boundsMax, 2026));
    } else if (nextEra === "custom") {
      const nextFrom = Math.min(boundsMax, Math.max(boundsMin, fromYear ?? boundsMin));
      const nextTo = Math.min(boundsMax, Math.max(nextFrom, toYear ?? boundsMax));
      setFromYear(nextFrom);
      setToYear(nextTo);
    }
  };

  const handleFilterChange = (next: FilterSelection) => {
    const isClearAll = Object.keys(next).length === 0;

    // 1. Layer
    const nextLayerRaw = next.layer?.[0];
    const nextLayer: HeatmapLayer =
      nextLayerRaw && LAYER_FILTER_IDS.has(nextLayerRaw) ? (nextLayerRaw as HeatmapLayer) : "all";
    if (nextLayer !== layer) handleSelectLayer(nextLayer);

    // 2. Who + Ancestor Generations (Row 3)
    const whoVals = next.who ?? [];
    if (isClearAll || whoVals.length === 0 || whoVals.includes("everyone")) {
      if (scope !== "everyone") setScope("everyone");
      if (isClearAll && maxGenerations !== 4) setMaxGenerations(4);
    } else if (whoVals.includes("ancestors")) {
      if (scope !== "ancestors") setScope("ancestors");
      const genVals = whoVals.filter((v) => v.startsWith("gen-"));
      const newlyPicked = genVals.find((v) => v !== `gen-${maxGenerations}`);
      if (newlyPicked) {
        const parsed = Number(newlyPicked.slice(4));
        if (GENERATION_OPTIONS.some((opt) => opt.value === parsed)) setMaxGenerations(parsed);
      } else if (genVals.length === 0 && scope === "ancestors" && maxGenerations !== 4) {
        setMaxGenerations(4);
      }
    } else if (whoVals.includes("family")) {
      if (scope !== "family") setScope("family");
    } else if (whoVals.includes("focus")) {
      if (scope !== "focus") setScope("focus");
    }

    // 3. Group by
    const nextBreakdown: BreakdownMode = next.groupby?.[0] === "countries" ? "countries" : "regions";
    if (nextBreakdown !== breakdownMode) {
      setBreakdownMode(nextBreakdown);
      setShowAllRegions(false);
    }

    // 4. Era
    const rawEra = next.era?.[0];
    const nextEra: EraChoice =
      rawEra === "pre-1850" || rawEra === "1850-1900" || rawEra === "1901-plus" || rawEra === "custom"
        ? rawEra
        : "all";
    if (nextEra !== eraChoice) applyEraChoice(nextEra);

    // 5. People (Migration & Pins traveler highlighting)
    // Preserve selections across Who scope switches; only clear on explicit Clear or chip removal.
    if (isClearAll) {
      if (highlightedPersonIds.length > 0) setHighlightedPersonIds([]);
    } else if (!heatmapMode) {
      const prevVisible = filterSelection.people ?? [];
      const nextVisible = next.people ?? [];
      const peopleChanged =
        prevVisible.length !== nextVisible.length || prevVisible.some((id, idx) => id !== nextVisible[idx]);
      if (peopleChanged) {
        const removedSet = new Set(prevVisible.filter((id) => !nextVisible.includes(id)));
        const added = nextVisible.filter((id) => !highlightedPersonIds.includes(id));
        setHighlightedPersonIds([
          ...highlightedPersonIds.filter((id) => !removedSet.has(id)),
          ...added,
        ]);
        if (added.length > 0) onSelect(added[0]!);
      }
    }
  };

  const handleFromYearChange = (nextFrom: number) => {
    setFromYear(nextFrom);
    if (toYear !== null && nextFrom > toYear) setToYear(nextFrom);
  };

  const handleToYearChange = (nextTo: number) => {
    setToYear(nextTo);
    if (fromYear !== null && nextTo < fromYear) setFromYear(nextTo);
  };

  const handlePresetMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = presetItemRefs.current.filter((item): item is HTMLButtonElement => item !== null);
    if (!items.length) return;
    const currentIndex = items.findIndex((item) => item === document.activeElement);
    let nextIndex = -1;
    if (event.key === "ArrowDown") nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % items.length;
    else if (event.key === "ArrowUp") nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    else if (event.key === "Tab") {
      setPresetMenuOpen(false);
      return;
    }
    if (nextIndex === -1) return;
    event.preventDefault();
    items[nextIndex]?.focus();
  };

  const regionMatchesCountry = (countryCanonical: string) => {
    if (!regionFilter) return true;
    const c = countryCanonical.toLowerCase();
    if (regionFilter.mapCountry) return regionFilter.mapCountry.toLowerCase() === c;
    return regionFilter.country.toLowerCase() === c;
  };

  const regionMatchesUsState = (stateCanonical: string) => {
    if (!regionFilter) return true;
    if (regionFilter.mapUsState) return regionFilter.mapUsState.toLowerCase() === stateCanonical.toLowerCase();
    return regionFilter.key === "country::united states" || regionFilter.key === "united states::united states";
  };

  const activePresetMeta =
    MAP_ZOOM_PRESET_OPTIONS.find((opt) => !customCamera && opt.id === preset) ?? MAP_ZOOM_PRESET_OPTIONS[0];
  const hasInspectorSelection = Boolean(
    activeHotspot || activeUngeocoded || activeCatalogPlace || missingRequestedPlace || regionFilter,
  );

  return (
    <section aria-labelledby="map-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5">
      <h2 id="map-heading" className="sr-only">
        Migration Map
      </h2>
      {heatmapMode && <span className="sr-only">Event Heat Map</span>}

      {/* Compact single-line mode switch, honest scope summary, and quiet ? help */}
      <div data-map-toolbar="" className="flex min-w-0 flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <ViewSwitch
            label="Map mode"
            value={heatmapMode ? "heatmap" : "migration"}
            options={MAP_MODE_OPTIONS}
            onChange={(next) => patchRoute({ heatmapMode: next === "heatmap" })}
          />
          <p data-map-summary="" className="min-w-0 truncate text-xs text-muted-foreground">
            {heatmapMode || heatmap.hotspots.length === 0 ? (
              <>
                <span className="figure font-mono text-foreground">{heatmap.totalEvents}</span>{" "}
                {heatmap.totalEvents === 1 ? "event" : "events"}
                <span aria-hidden="true"> · </span>
                <span className="figure font-mono text-foreground">{heatmap.activeRegionCount}</span>{" "}
                {heatmap.activeRegionCount === 1 ? "region" : "regions"}
                <span aria-hidden="true"> · </span>
                <span className="figure font-mono text-foreground">{heatmap.peopleWithEvents}</span>{" "}
                {heatmap.peopleWithEvents === 1 ? "person" : "people"}
              </>
            ) : (
              <>
                <span className="figure font-mono text-foreground">{heatmap.hotspots.length}</span>{" "}
                {heatmap.hotspots.length === 1 ? "pin" : "pins"}
                <span aria-hidden="true"> · </span>
                <span className="figure font-mono text-foreground">{heatmap.arcs.length}</span>{" "}
                {heatmap.arcs.length === 1 ? "path" : "paths"}
                <span aria-hidden="true"> · </span>
                <span className="figure font-mono text-foreground">{heatmap.peopleWithEvents}</span>{" "}
                {heatmap.peopleWithEvents === 1 ? "person" : "people"}
              </>
            )}
          </p>
        </div>

        <HelpToggle
          label="How to read the map and heat scale"
          title={heatmapMode ? "Event Heat Map" : "Migration & Pins"}
          legend={mapHelpLegend}
        >
          <p>
            Shaded countries and U.S. states include every recorded place in that region, even before exact pin coordinates are added.
          </p>
          <p>
            Select a region, pin, or ledger row to inspect people and events. Drag to pan; pinch, ⌘/Ctrl-scroll, or use + / − and Fit to zoom. Built-in Natural Earth &amp; U.S. map with zero external tiles.
          </p>
        </HelpToggle>
      </div>

      {/* Inline horizontal filter rows (max 3 rows, collapsible on mobile) */}
      <div className="min-w-0 print:hidden">
        <InlineFilterRows
          key={heatmapMode ? "heatmap" : "migration"}
          label="Map filters"
          categories={filterCategories}
          selected={filterSelection}
          onChange={handleFilterChange}
          finderThreshold={6}
          defaultOpenCategory={heatmapMode || initialLayer !== "all" ? "layer" : null}
        />
      </div>

      {/* Custom Era range sliders (shown only when Era → Custom range is selected) */}
      {eraChoice === "custom" && hasYearSpan && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-y border-border-subtle py-1.5 text-xs print:hidden">
          <label className="flex items-center gap-2">
            <span className="font-mono text-muted-foreground">From</span>
            <input
              type="range"
              min={boundsMin}
              max={boundsMax}
              value={effectiveFrom}
              onChange={(e) => handleFromYearChange(Number(e.target.value))}
              aria-label="Start year"
              className="w-28 accent-primary"
            />
            <span className="figure w-10 font-mono text-foreground">{effectiveFrom}</span>
          </label>
          <label className="flex items-center gap-2">
            <span className="font-mono text-muted-foreground">To</span>
            <input
              type="range"
              min={boundsMin}
              max={boundsMax}
              value={effectiveTo}
              onChange={(e) => handleToYearChange(Number(e.target.value))}
              aria-label="End year"
              className="w-28 accent-primary"
            />
            <span className="figure w-10 font-mono text-foreground">{effectiveTo}</span>
          </label>
          <span className="text-muted-foreground">
            Events overlapping {effectiveFrom}–{effectiveTo}
          </span>
        </div>
      )}

      {/* Full-bleed Map Stage + Archival Region Ledger & Place Inspector */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="relative min-w-0">
          {/* Floating top-left Fit ⌄ zoom preset popover + active region chip */}
          <div
            ref={presetContainerRef}
            className="pointer-events-none absolute left-2 top-2 z-20 flex max-w-[calc(100%-4rem)] flex-wrap items-center gap-1.5 print:hidden"
          >
            <div className="pointer-events-auto relative">
              <button
                ref={presetTriggerRef}
                type="button"
                data-map-zoom-preset=""
                aria-haspopup="menu"
                aria-expanded={presetMenuOpen}
                aria-controls={presetMenuOpen ? presetMenuId : undefined}
                aria-label={`Map zoom preset: ${activePresetMeta.label}`}
                onClick={(event) => {
                  if (!presetMenuOpen && event.detail === 0) focusPresetOnOpen.current = "first";
                  setPresetMenuOpen((open) => !open);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    if (!presetMenuOpen) {
                      focusPresetOnOpen.current = event.key === "ArrowUp" ? "last" : "first";
                      setPresetMenuOpen(true);
                    } else {
                      const items = presetItemRefs.current.filter((item): item is HTMLButtonElement => item !== null);
                      if (event.key === "ArrowUp") items[items.length - 1]?.focus();
                      else items[0]?.focus();
                    }
                  }
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border-subtle bg-card/90 px-3 text-sm font-medium text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
              >
                <span>{activePresetMeta.shortLabel}</span>
                <ChevronDown
                  className={`size-3.5 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none ${
                    presetMenuOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {presetMenuOpen && (
                <div
                  id={presetMenuId}
                  role="menu"
                  aria-label="Map zoom presets and overlays"
                  onKeyDown={handlePresetMenuKeyDown}
                  className="absolute left-0 top-full z-30 mt-1.5 max-h-[min(56dvh,22rem)] w-52 overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
                >
                  {MAP_ZOOM_PRESET_OPTIONS.map((opt, idx) => {
                    const checked = !customCamera && preset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        ref={(el) => {
                          presetItemRefs.current[idx] = el;
                        }}
                        type="button"
                        role="menuitemradio"
                        aria-checked={checked}
                        onClick={() => {
                          handleSelectPreset(opt.id);
                          setPresetMenuOpen(false);
                          presetTriggerRef.current?.focus();
                        }}
                        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-primary md:min-h-8 pointer-coarse:min-h-11 ${
                          checked ? "bg-secondary font-medium text-foreground" : "text-foreground hover:bg-muted"
                        }`}
                      >
                        <span>{opt.label}</span>
                        {checked && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
                      </button>
                    );
                  })}
                  <div role="separator" className="my-1 h-px bg-border-subtle" />
                  <button
                    ref={(el) => {
                      presetItemRefs.current[MAP_ZOOM_PRESET_OPTIONS.length] = el;
                    }}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showHeatmap}
                    onClick={() => setShowHeatmap((v) => !v)}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-8 pointer-coarse:min-h-11"
                  >
                    <span>Heat shading</span>
                    {showHeatmap && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
                  </button>
                  <button
                    ref={(el) => {
                      presetItemRefs.current[MAP_ZOOM_PRESET_OPTIONS.length + 1] = el;
                    }}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={showPins}
                    onClick={() => setShowPins((v) => !v)}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-8 pointer-coarse:min-h-11"
                  >
                    <span>Place pins</span>
                    {showPins && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
                  </button>
                </div>
              )}
            </div>

            {regionFilter && (
              <button
                type="button"
                onClick={clearRegionFilter}
                aria-label={`Clear region filter: ${regionFilter.label}`}
                className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-primary/50 bg-card/95 px-2.5 text-xs font-medium text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
              >
                <span className="max-w-44 truncate">
                  {regionFilter.label}
                  {regionFilter.country !== regionFilter.label ? `, ${regionFilter.country}` : ""}
                </span>
                <X className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            )}
          </div>

          <ZoomPanSvg
            key={cameraKey}
            initialViewBox={cameraBox}
            label={`Interactive ${activeLayerMeta.label.toLowerCase()} geographic map`}
            height="min(70dvh, 720px)"
          >
            {(presetZoom) => {
              const zoom = presetZoom * (WORLD_MAP_WIDTH / cameraBox.width);
              const showStateLabels = zoom >= 2.2;
              const showCountryLabels = zoom >= 1.0 && zoom < 5.5;

              return (
                <g>
                  <defs>
                    <marker
                      id={`${svgPrefix}-arrow`}
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto-start-reverse"
                    >
                      <path d="M0 0L10 5L0 10Z" fill="var(--muted-foreground)" />
                    </marker>
                    <radialGradient id={`${svgPrefix}-heat-low`} cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#e3a13b" stopOpacity="0.65" />
                      <stop offset="55%" stopColor="#e3a13b" stopOpacity="0.24" />
                      <stop offset="100%" stopColor="#e3a13b" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id={`${svgPrefix}-heat-medium`} cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#d4732d" stopOpacity="0.78" />
                      <stop offset="48%" stopColor="#e3a13b" stopOpacity="0.34" />
                      <stop offset="100%" stopColor="#e3a13b" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id={`${svgPrefix}-heat-high`} cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#c64e2b" stopOpacity="0.88" />
                      <stop offset="42%" stopColor="#d4732d" stopOpacity="0.46" />
                      <stop offset="75%" stopColor="#e3a13b" stopOpacity="0.16" />
                      <stop offset="100%" stopColor="#e3a13b" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id={`${svgPrefix}-heat-peak`} cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#a82d25" stopOpacity="0.94" />
                      <stop offset="35%" stopColor="#c64e2b" stopOpacity="0.58" />
                      <stop offset="68%" stopColor="#e3a13b" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#e3a13b" stopOpacity="0" />
                    </radialGradient>
                  </defs>

                  {/* Ocean backdrop & subtle cartographic graticule */}
                  <rect x={0} y={0} width={WORLD_MAP_WIDTH} height={WORLD_MAP_HEIGHT} fill="var(--surface-wash)" opacity={0.55} />
                  <path
                    d={geometry.graticulePath}
                    stroke="var(--border)"
                    strokeOpacity={0.6}
                    strokeWidth={0.55}
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                  />

                  {/* Natural Earth Country Polygons */}
                  <g aria-label="Countries">
                    {geometry.countries.map((country) => {
                      const heat = heatLayerHeatmap.countryHeat[country.canonicalName];
                      const inRegion = regionMatchesCountry(country.canonicalName);
                      const isUsWithStatesOnly =
                        country.canonicalName === "United States" && hasUsStateHeat && heatLayerHeatmap.usCountryOnlyCount === 0;
                      const isFiltered =
                        regionFilter !== null &&
                        regionFilter.key === `country::${country.canonicalName.toLowerCase()}`;
                      const tinted = showHeatmap && Boolean(heat) && inRegion && !isUsWithStatesOnly;
                      const usCountryOnlyTint =
                        country.canonicalName === "United States" && hasUsStateHeat && heatLayerHeatmap.usCountryOnlyCount > 0;
                      return (
                        <path
                          key={country.id}
                          d={country.path}
                          fill={tinted && heat ? BUCKET_HEAT_COLOR[heat.bucket] : "var(--card)"}
                          fillOpacity={
                            tinted && heat
                              ? usCountryOnlyTint
                                ? 0.16
                                : heatFillOpacity(heat.intensity, false)
                              : 0.96
                          }
                          stroke={isFiltered ? "var(--primary)" : "var(--muted-foreground)"}
                          strokeOpacity={isFiltered ? 0.95 : 0.45}
                          strokeWidth={isFiltered ? 1.6 : 0.7}
                          vectorEffect="non-scaling-stroke"
                          strokeLinejoin="round"
                          className={heat ? "cursor-pointer transition-opacity hover:opacity-90" : undefined}
                          onClick={
                            heat
                              ? () =>
                                  handleSelectRegion({
                                    key: `country::${country.canonicalName.toLowerCase()}`,
                                    label: country.canonicalName,
                                    country: country.canonicalName,
                                    mapCountry: country.canonicalName,
                                    mapUsState: null,
                                  })
                              : undefined
                          }
                        >
                          <title>
                            {heat
                              ? `${country.canonicalName}: ${heat.count} ${activeLayerMeta.shortLabel.toLowerCase()} ${heat.count === 1 ? "event" : "events"}`
                              : country.canonicalName}
                          </title>
                        </path>
                      );
                    })}
                  </g>

                  {/* U.S. State Polygons (crisp state borders + state-level origin heat choropleth) */}
                  <g aria-label="United States regions">
                    {geometry.usStates.map((state) => {
                      const heat = heatLayerHeatmap.usStateHeat[state.canonicalName];
                      const inRegion = regionMatchesUsState(state.canonicalName);
                      const isFiltered =
                        regionFilter !== null &&
                        regionFilter.mapUsState?.toLowerCase() === state.canonicalName.toLowerCase();
                      const tinted = showHeatmap && Boolean(heat) && inRegion;
                      return (
                        <path
                          key={`us-${state.id}`}
                          d={state.path}
                          fill={tinted && heat ? BUCKET_HEAT_COLOR[heat.bucket] : "var(--card)"}
                          fillOpacity={
                            tinted && heat
                              ? heatFillOpacity(heat.intensity, true)
                              : heatLayerHeatmap.usCountryOnlyCount > 0 && showHeatmap && regionMatchesCountry("United States")
                                ? 0.45
                                : 0.85
                          }
                          stroke={isFiltered ? "var(--primary)" : "var(--muted-foreground)"}
                          strokeOpacity={isFiltered ? 0.95 : zoom >= 1.8 ? 0.55 : 0.3}
                          strokeWidth={isFiltered ? 1.6 : 0.6}
                          vectorEffect="non-scaling-stroke"
                          strokeLinejoin="round"
                          className={heat ? "cursor-pointer transition-opacity hover:opacity-90" : undefined}
                          onClick={
                            heat
                              ? () =>
                                  handleSelectRegion({
                                    key: `united states::${state.canonicalName.toLowerCase()}`,
                                    label: state.canonicalName,
                                    country: "United States",
                                    mapCountry: "United States",
                                    mapUsState: state.canonicalName,
                                  })
                              : undefined
                          }
                        >
                          <title>
                            {heat
                              ? `${state.canonicalName}, United States: ${heat.count} ${activeLayerMeta.shortLabel.toLowerCase()} ${heat.count === 1 ? "event" : "events"}`
                              : `${state.canonicalName}, United States`}
                          </title>
                        </path>
                      );
                    })}
                  </g>

                  {/* Continuous Radial Heat Map Layer over geocoded hotspots */}
                  {showHeatmap && heatLayerHeatmap.hotspots.length > 0 && (
                    <g aria-label="Geographic heat density" pointerEvents="none">
                      {heatLayerHeatmap.hotspots.map((spot) => {
                        const baseRadius = (16 + 28 * spot.intensity) / Math.pow(zoom, 0.72);
                        const radius = Math.max(4 / zoom, Math.min(68, baseRadius));
                        return (
                          <circle
                            key={`heat-${spot.placeId}`}
                            cx={spot.x}
                            cy={spot.y}
                            r={radius}
                            fill={`url(#${svgPrefix}-heat-${spot.bucket})`}
                          />
                        );
                      })}
                    </g>
                  )}

                  {/* Semantic Cartographic Labels */}
                  {showCountryLabels && (
                    <g pointerEvents="none" aria-hidden="true">
                      {geometry.countries.map((country) => {
                        const hasHeat = Boolean(heatLayerHeatmap.countryHeat[country.canonicalName]) && regionMatchesCountry(country.canonicalName);
                        if (!hasHeat && !WORLD_LABEL_COUNTRIES.has(country.canonicalName)) return null;
                        if (country.canonicalName === "United States" && showStateLabels) return null;
                        const fontSize = Math.max(2.2, 8.5 / zoom);
                        return (
                          <text
                            key={`lbl-c-${country.id}`}
                            x={country.labelPoint.x}
                            y={country.labelPoint.y}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={fontSize}
                            fill={hasHeat ? "var(--foreground)" : "var(--muted-foreground)"}
                            fillOpacity={hasHeat ? 0.82 : 0.55}
                            fontWeight={hasHeat ? 600 : 400}
                            letterSpacing={0.3 / zoom}
                          >
                            {country.canonicalName === "United Kingdom" ? "UK" : country.canonicalName}
                          </text>
                        );
                      })}
                    </g>
                  )}

                  {showStateLabels && (
                    <g pointerEvents="none" aria-hidden="true">
                      {geometry.usStates.map((state) => {
                        if (!state.code) return null;
                        const hasHeat = Boolean(heatmap.usStateHeat[state.canonicalName]) && regionMatchesUsState(state.canonicalName);
                        if (!hasHeat && state.area < 8) return null;
                        const fontSize = Math.max(1.8, 7.5 / zoom);
                        return (
                          <text
                            key={`lbl-s-${state.id}`}
                            x={state.labelPoint.x}
                            y={state.labelPoint.y}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={fontSize}
                            fill={hasHeat ? "var(--foreground)" : "var(--muted-foreground)"}
                            fillOpacity={hasHeat ? 0.88 : 0.55}
                            fontWeight={hasHeat ? 600 : 400}
                          >
                            {state.code}
                          </text>
                        );
                      })}
                    </g>
                  )}

                  {/* Migration Arcs (Migration & Pins mode) */}
                  {showArcs && heatmap.arcs.length > 0 && (
                    <g aria-label="Migration paths">
                      {heatmap.arcs.map((arc, i) => {
                        const isHighlighted = highlightedSet !== null && highlightedSet.has(arc.personId);
                        // Year Lens: a route is "by then" once its arrival (or, failing that, departure) year has passed.
                        const lensLater = lensYear !== null && !isRecordedByYear(arc.toYear ?? arc.fromYear, lensYear);
                        const isDimmed = (highlightedSet !== null && !isHighlighted) || lensLater;
                        const stroke =
                          (highlightedSet && isHighlighted) || fewPeople
                            ? (colorByPerson.get(arc.personId) ?? "var(--primary)")
                            : "var(--primary)";
                        return (
                          <path
                            key={`${arc.personId}-${arc.fromPlaceId}-${arc.toPlaceId}-${i}`}
                            d={arc.path}
                            fill="none"
                            stroke={stroke}
                            strokeOpacity={isDimmed ? 0.1 : isHighlighted ? 0.95 : fewPeople ? 0.72 : 0.36}
                            strokeWidth={isHighlighted ? 2.8 : isDimmed ? 1.1 : 1.5}
                            vectorEffect="non-scaling-stroke"
                            markerEnd={`url(#${svgPrefix}-arrow)`}
                            data-year-lens={lensYear !== null ? (lensLater ? "later" : "by-then") : undefined}
                          >
                            <title>{`${arc.personName}: ${arc.fromYear ?? "?"} → ${arc.toYear ?? "?"}`}</title>
                          </path>
                        );
                      })}
                    </g>
                  )}

                  {/* Clickable Hotspot Pins with visible keyboard focus */}
                  {showPins && heatmap.hotspots.length > 0 && (
                    <g aria-label="Mapped place hotspots">
                      {heatmap.hotspots.map((spot) => {
                        const r = (4 + 6.5 * Math.sqrt(spot.count / maxHotspotCount)) / zoom;
                        const active = spot.placeId === activePlaceId;
                        const showCountBadge = spot.count >= 2 && r * zoom >= 6.5;
                        const lensLater = lensYear !== null && !isRecordedByYear(spot.firstYear, lensYear);
                        const dimmed =
                          (highlightedSet !== null && !spot.people.some((entry) => highlightedSet.has(entry.id))) || lensLater;
                        return (
                          <g
                            key={spot.placeId}
                            role="button"
                            tabIndex={0}
                            aria-label={`${spot.name}, ${spot.count} ${activeLayerMeta.shortLabel.toLowerCase()} person-${spot.count === 1 ? "event" : "events"}, ${BUCKET_LABEL[spot.bucket]} density`}
                            className="cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                            opacity={dimmed ? 0.35 : 1}
                            data-year-lens={lensYear !== null ? (lensLater ? "later" : "by-then") : undefined}
                            onClick={() => handleSelectCatalogPlace(spot.placeId)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                handleSelectCatalogPlace(spot.placeId);
                              }
                            }}
                          >
                            <circle cx={spot.x} cy={spot.y} r={Math.max(r, 11 / zoom)} fill="transparent" />
                            {active && (
                              <circle
                                cx={spot.x}
                                cy={spot.y}
                                r={r + 3.5 / zoom}
                                fill="none"
                                stroke="var(--foreground)"
                                strokeWidth={1.6}
                                vectorEffect="non-scaling-stroke"
                              />
                            )}
                            <circle
                              cx={spot.x}
                              cy={spot.y}
                              r={r}
                              fill={showHeatmap ? BUCKET_HEAT_COLOR[spot.bucket] : "var(--accent)"}
                              fillOpacity={0.92}
                              stroke={active ? "var(--foreground)" : "var(--card)"}
                              strokeWidth={active ? 2 : 1.1}
                              vectorEffect="non-scaling-stroke"
                            />
                            {showCountBadge && (
                              <text
                                x={spot.x}
                                y={spot.y}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fontSize={Math.max(2, 7.5 / zoom)}
                                fill="#fffaf2"
                                fontWeight={700}
                                pointerEvents="none"
                              >
                                {spot.count}
                              </text>
                            )}
                            <title>
                              {`${spot.name} · ${spot.count} ${spot.count === 1 ? "event" : "events"} (${spot.personCount} ${spot.personCount === 1 ? "person" : "people"}) · ${spot.firstYear ?? "?"}–${spot.lastYear ?? "?"}`}
                            </title>
                          </g>
                        );
                      })}
                    </g>
                  )}
                </g>
              );
            }}
          </ZoomPanSvg>

          {/* Compact person-to-color route key in Migration & Pins mode when few travelers have distinct route colors */}
          {!heatmapMode && fewPeople && colorByPerson.size > 0 && (
            <ul
              data-map-route-key=""
              aria-label="Migration route colors"
              className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
            >
              {[...colorByPerson.entries()].map(([id, color]) => {
                const active = highlightedSet === null || highlightedSet.has(id);
                return (
                  <li key={id} className={`inline-flex items-center gap-1.5 ${active ? "text-foreground" : "opacity-45"}`}>
                    <span className="h-1 w-4 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                    <span>{personName(index.people.get(id))}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right / Below Column: Active Place Inspector + 1-Line Archival Ledger + Quiet Coordinates Disclosure */}
        <div className="grid min-w-0 content-start gap-3">
          {/* Place / Region Inspector (shown only when a place, region, or deep link is active) */}
          {hasInspectorSelection && (
            <div
              data-map-inspector=""
              aria-live="polite"
              className="rounded-lg border border-border-subtle bg-card p-3"
            >
              {activeHotspot ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-display text-lg font-semibold leading-snug text-foreground">
                      {activeHotspot.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleSelectCatalogPlace(null)}
                      aria-label="Clear selected place"
                      className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:size-9 pointer-coarse:size-11"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">
                    {activeHotspot.firstYear ?? "?"}–{activeHotspot.lastYear ?? "?"} ·{" "}
                    {activeHotspot.latitude.toFixed(2)}, {activeHotspot.longitude.toFixed(2)} ·{" "}
                    {BUCKET_LABEL[activeHotspot.bucket]}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(Object.entries(activeHotspot.layerCounts) as [Exclude<HeatmapLayer, "all">, number][])
                      .filter(([, count]) => count > 0)
                      .map(([cat, count]) => (
                        <span
                          key={cat}
                          className="figure rounded-full border border-border-subtle bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground"
                        >
                          {cat}: {count}
                        </span>
                      ))}
                  </div>
                  <ul className="mt-2 max-h-60 divide-y divide-border-subtle overflow-auto">
                    {activeHotspot.people.slice(0, 20).map((entry) => {
                      const statusTag = livingBadgeText(entry);
                      return (
                        <li key={entry.id} className="flex items-start justify-between gap-2 py-1.5">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSelect(entry.id)}
                                className="text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                              >
                                {entry.name}
                              </button>
                              {statusTag && (
                                <span className="rounded-full border border-border-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                  {statusTag}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1 font-mono text-[11px] text-muted-foreground">
                              {entry.events.slice(0, 3).map((ev, idx) => (
                                <span key={`${ev.label}-${ev.year ?? "u"}-${idx}`} className="inline-flex items-center gap-1">
                                  {idx > 0 && <span aria-hidden="true">·</span>}
                                  <span>{formatEventRef(ev)}</span>
                                  {ev.proposed && (
                                    <span className="rounded-sm border border-dashed border-annotation/70 bg-annotation-surface px-1 text-[10px] text-annotation">
                                      Proposed
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          </div>
                          <SafeLink
                            href={personHref(entry.id)}
                            className="shrink-0 text-xs font-medium text-primary hover:underline"
                          >
                            Profile →
                          </SafeLink>
                        </li>
                      );
                    })}
                  </ul>
                  <SafeLink
                    href={`/app/places/${encodeURIComponent(activeHotspot.placeId)}`}
                    className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline md:min-h-9 pointer-coarse:min-h-11"
                  >
                    Open place →
                  </SafeLink>
                </>
              ) : activeUngeocoded ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-display text-lg font-semibold leading-snug text-foreground">
                      {activeUngeocoded.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTextPlaceKey(null);
                        handleSelectCatalogPlace(null);
                      }}
                      aria-label="Clear selected place"
                      className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:size-9 pointer-coarse:size-11"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">
                    No exact coordinates yet · {activeUngeocoded.count}{" "}
                    {activeUngeocoded.count === 1 ? "event" : "events"}
                  </p>
                  <ul className="mt-2 max-h-48 divide-y divide-border-subtle overflow-auto">
                    {activeUngeocoded.people.slice(0, 15).map((entry) => {
                      const statusTag = livingBadgeText(entry);
                      return (
                        <li key={entry.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelect(entry.id)}
                              className="min-w-0 truncate text-left text-foreground hover:underline"
                            >
                              {entry.name}
                            </button>
                            {statusTag && (
                              <span className="shrink-0 rounded-full border border-border-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                {statusTag}
                              </span>
                            )}
                            {entry.events.some((ev) => ev.proposed) && (
                              <span className="shrink-0 rounded-sm border border-dashed border-annotation/70 bg-annotation-surface px-1 font-mono text-[10px] text-annotation">
                                Proposed
                              </span>
                            )}
                          </span>
                          <SafeLink
                            href={personHref(entry.id)}
                            className="shrink-0 text-xs text-primary hover:underline"
                          >
                            Profile →
                          </SafeLink>
                        </li>
                      );
                    })}
                  </ul>
                  <SafeLink
                    href={
                      activeUngeocoded.placeId
                        ? `/app/places/${encodeURIComponent(activeUngeocoded.placeId)}`
                        : "/app/places"
                    }
                    className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline md:min-h-9 pointer-coarse:min-h-11"
                  >
                    {activeUngeocoded.placeId ? "Add coordinates on place →" : "Manage places →"}
                  </SafeLink>
                </>
              ) : activeCatalogPlace ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-display text-lg font-semibold leading-snug text-foreground">
                      {activeCatalogPlace.place.fullName}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleSelectCatalogPlace(null)}
                      aria-label="Clear selected place"
                      className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:size-9 pointer-coarse:size-11"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">
                    {activeCatalogPlace.totalEvents > 0
                      ? `${activeCatalogPlace.totalEvents} recorded ${activeCatalogPlace.totalEvents === 1 ? "event" : "events"} across places within this region`
                      : `No ${activeLayerMeta.shortLabel.toLowerCase()} events recorded in this place for the current scope`}
                  </p>
                  {activeCatalogPlace.childHotspots.length > 0 && (
                    <ul className="mt-2 max-h-48 divide-y divide-border-subtle overflow-auto text-sm">
                      {activeCatalogPlace.childHotspots.slice(0, 12).map((spot) => (
                        <li key={spot.placeId}>
                          <button
                            type="button"
                            onClick={() => handleSelectCatalogPlace(spot.placeId)}
                            className="flex min-h-11 w-full items-center justify-between gap-2 py-1 text-left transition-colors hover:bg-muted/60 md:min-h-9 pointer-coarse:min-h-11"
                          >
                            <span className="min-w-0 truncate text-primary hover:underline">{spot.name}</span>
                            <span className="flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                              <span className="figure">{spot.count}</span>
                              <ChevronRight className="size-3.5" aria-hidden="true" />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <SafeLink
                    href={`/app/places/${encodeURIComponent(activeCatalogPlace.place.id)}`}
                    className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline md:min-h-9 pointer-coarse:min-h-11"
                  >
                    Open place →
                  </SafeLink>
                </>
              ) : missingRequestedPlace ? (
                <p role="status" className="text-sm text-annotation">
                  The linked place is not in this loaded Atlas snapshot
                  {snapshot.limits.places.capped ? " (places hit the Atlas snapshot cap)" : ""}.
                </p>
              ) : regionFilter ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-display text-lg font-semibold leading-snug text-foreground">
                      {regionFilter.label}
                      {regionFilter.country !== regionFilter.label ? `, ${regionFilter.country}` : ""}
                    </p>
                    <button
                      type="button"
                      onClick={clearRegionFilter}
                      aria-label="Clear selected region"
                      className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:size-9 pointer-coarse:size-11"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">
                    {heatmap.totalEvents} {heatmap.totalEvents === 1 ? "event" : "events"} · {heatmap.peopleWithEvents}{" "}
                    {heatmap.peopleWithEvents === 1 ? "person" : "people"}
                    {heatmap.hotspots.length > 0 && (
                      <>
                        {" "}· {heatmap.hotspots.length} {heatmap.hotspots.length === 1 ? "pin" : "pins"}
                      </>
                    )}
                    {!heatmapMode && heatmap.ungeocoded.length > 0 && (
                      <> · {heatmap.ungeocoded.length} without coordinates</>
                    )}
                  </p>
                  {heatmap.hotspots.length > 0 ? (
                    <ul className="mt-2 max-h-48 divide-y divide-border-subtle overflow-auto text-sm">
                      {heatmap.hotspots.slice(0, 12).map((spot) => (
                        <li key={spot.placeId}>
                          <button
                            type="button"
                            onClick={() => handleSelectCatalogPlace(spot.placeId)}
                            className="flex min-h-11 w-full items-center justify-between gap-2 py-1 text-left transition-colors hover:bg-muted/60 md:min-h-9 pointer-coarse:min-h-11"
                          >
                            <span className="min-w-0 truncate text-primary hover:underline">{spot.name}</span>
                            <span className="flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                              <span className="figure">{spot.count}</span>
                              <ChevronRight className="size-3.5" aria-hidden="true" />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : heatmap.ungeocoded.length > 0 ? (
                    <ul className="mt-2 max-h-48 divide-y divide-border-subtle overflow-auto text-sm">
                      {heatmap.ungeocoded.slice(0, 12).map((row) => (
                        <li key={row.key}>
                          <button
                            type="button"
                            onClick={() =>
                              row.placeId ? handleSelectCatalogPlace(row.placeId) : handleSelectTextPlace(row.key)
                            }
                            className="flex min-h-11 w-full items-center justify-between gap-2 py-1 text-left transition-colors hover:bg-muted/60 md:min-h-9 pointer-coarse:min-h-11"
                          >
                            <span className="min-w-0 truncate text-foreground hover:underline">{row.name}</span>
                            <span className="flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                              <span className="figure">{row.count}</span>
                              <ChevronRight className="size-3.5" aria-hidden="true" />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          )}

          {/* 1-Line Archival Region / Country Ledger */}
          <div data-map-ledger="" className="min-w-0">
            <div className="flex items-baseline justify-between gap-2 border-b border-border-subtle pb-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                {activeLayerMeta.shortLabel} by {breakdownMode === "regions" ? "region" : "country"}
              </p>
              <span className="figure font-mono text-[11px] text-muted-foreground">
                {summaryRows.length}{" "}
                {summaryRows.length === 1 ? (breakdownMode === "regions" ? "region" : "country") : breakdownMode}
              </span>
            </div>

            {summaryRows.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                No {activeLayerMeta.shortLabel.toLowerCase()} places recorded in this scope.
              </p>
            ) : (
              <>
                <ul className="max-h-[min(54dvh,460px)] divide-y divide-border-subtle overflow-auto">
                  {visibleSummaryRows.map((row) => {
                    const pct = Math.max(8, Math.round((row.count / maxSummaryCount) * 100));
                    const isActive = regionFilter !== null && regionFilter.key === row.key;
                    return (
                      <li key={`${breakdownMode}-${row.key}`}>
                        <button
                          type="button"
                          data-map-ledger-row=""
                          onClick={() =>
                            handleSelectRegion({
                              key: row.key,
                              label: row.name,
                              country: row.country,
                              mapCountry: row.mapCountry,
                              mapUsState: row.mapUsState,
                            })
                          }
                          aria-pressed={isActive}
                          className={`group flex min-h-11 w-full items-center gap-2.5 px-1.5 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11 ${
                            isActive ? "bg-primary/10 text-foreground" : "hover:bg-muted/60"
                          }`}
                        >
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                            {row.name}
                            {breakdownMode === "regions" && row.country !== row.name && (
                              <span className="ml-1 text-xs font-normal text-muted-foreground">
                                {shortCountryTag(row.country)}
                              </span>
                            )}
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-11 shrink-0 overflow-hidden rounded-full bg-border-subtle"
                          >
                            <span
                              className="block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: BUCKET_HEAT_COLOR[row.bucket],
                              }}
                            />
                          </span>
                          <span className="figure shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">{row.count}</span>
                            <span className="sr-only"> {row.count === 1 ? "event" : "events"}, </span>
                            <span aria-hidden="true"> · </span>
                            <span>
                              {row.personCount} {row.personCount === 1 ? "person" : "people"}
                            </span>
                          </span>
                          <ChevronRight
                            className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                            aria-hidden="true"
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {summaryRows.length > 24 && (
                  <button
                    type="button"
                    onClick={() => setShowAllRegions((v) => !v)}
                    className="mt-1.5 inline-flex min-h-11 w-full items-center justify-center rounded-md border border-border-subtle bg-card px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
                  >
                    {showAllRegions ? "Show top 24" : `Show all ${summaryRows.length} ${breakdownMode}`}
                  </button>
                )}
                {heatmap.usCountryOnlyCount > 0 && hasUsStateHeat && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Includes <span className="figure font-mono text-foreground">{heatmap.usCountryOnlyCount}</span> United States{" "}
                    {heatmap.usCountryOnlyCount === 1 ? "record" : "records"} without a named state.
                  </p>
                )}
              </>
            )}
          </div>

          {/* Places without coordinates: open in Migration & Pins mode; quietly collapsed in Heat Map mode; never called "unmapped" */}
          {heatmap.ungeocoded.length > 0 && (
            <details
              open={!heatmapMode}
              data-map-coordinates-disclosure=""
              className="border-t border-border-subtle pt-2"
            >
              <summary className="disclosure flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground md:min-h-9 pointer-coarse:min-h-11">
                <span>Places without coordinates</span>
                <span className="figure font-mono text-foreground">{heatmap.ungeocoded.length}</span>
              </summary>
              <p className="mt-1 text-xs text-muted-foreground">
                {heatmapMode
                  ? !showHeatmap
                    ? "Heat shading is turned off, and these places have no coordinates for pins yet. Add coordinates to plot exact pins. "
                    : shadedUngeocodedCount === heatmap.ungeocoded.length
                      ? "Included in shaded regions on the heat map. Add coordinates to plot exact pins. "
                      : shadedUngeocodedCount > 0
                        ? `${shadedUngeocodedCount} of ${heatmap.ungeocoded.length} included in shaded regions on the heat map; places without a recognized country or state appear below. Add coordinates to plot exact pins. `
                        : "Not shaded on the heat map (no recognized country or state polygon) and without pin coordinates yet. Add coordinates to plot exact pins. "
                  : "Included in region totals where a country or state is recognized. Add coordinates to plot pins on the map. "}
                <SafeLink href="/app/places" className="font-medium text-primary hover:underline">
                  Open Places →
                </SafeLink>
              </p>
              <ul className="mt-1.5 max-h-56 divide-y divide-border-subtle overflow-auto text-sm">
                {heatmap.ungeocoded.slice(0, 80).map((row) => (
                  <li key={row.key} className="flex items-center justify-between gap-2 py-1">
                    {row.placeId ? (
                      <SafeLink
                        href={`/app/places/${encodeURIComponent(row.placeId)}`}
                        className="min-w-0 truncate text-primary hover:underline"
                      >
                        {row.name}
                      </SafeLink>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSelectTextPlace(row.key)}
                        className="min-w-0 truncate text-left text-foreground hover:underline"
                      >
                        {row.name}
                      </button>
                    )}
                    <span className="figure shrink-0 font-mono text-xs text-muted-foreground">{row.count}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {heatmap.totalEvents === 0 && (
            <p className="text-sm text-muted-foreground">
              No recorded places for these people yet.{" "}
              <SafeLink href={personHref(focusId)} className="text-primary hover:underline">
                Add events with places
              </SafeLink>
              .
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
