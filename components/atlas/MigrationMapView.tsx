"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Flame, Layers, MapPin, Route, SlidersHorizontal, X } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import { buildPedigreeTree } from "@/lib/atlas/family";
import { indexAtlas, immediateFamilyIds, personName } from "@/lib/atlas/graph";
import {
  buildAtlasHeatmap,
  HEATMAP_LAYERS,
  parsePlaceRegion,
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
import { personHref, Segmented, type AtlasViewProps } from "./AtlasParts";
import { personColor } from "./palette";
import { ZoomPanSvg } from "./ZoomPanSvg";

type Scope = "everyone" | "ancestors" | "family" | "focus";
type BreakdownMode = "regions" | "countries";
type RegionSelection = {
  key: string;
  label: string;
  country: string;
  mapCountry: string | null;
  mapUsState: string | null;
};

const SCOPES = [
  { value: "everyone" as const, label: "Everyone" },
  { value: "ancestors" as const, label: "Ancestors" },
  { value: "family" as const, label: "Family" },
  { value: "focus" as const, label: "Focus" },
];

const GENERATION_OPTIONS = [
  { value: 2, label: "Gen 1–2" },
  { value: 4, label: "Gen 1–4" },
  { value: 6, label: "Gen 1–6" },
  { value: 8, label: "Gen 1–8" },
] as const;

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

function hierarchicalPlaceLabel(places: Map<string, { id: string; name: string; fullName: string; parentId: string | null }>, place: { id: string; name: string; fullName: string; parentId: string | null }): string {
  const parts: string[] = [];
  const seenTokens = new Set<string>();
  const seen = new Set<string>();
  let current: { id: string; name: string; fullName: string; parentId: string | null } | undefined = place;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const label = (current.fullName || current.name).trim();
    for (const token of label.split(",").map((segment) => segment.trim()).filter(Boolean)) {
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
  selectedId,
  includeProposed = false,
  initialPlaceId = null,
  initialLayer = "all",
  initialHeatmapMode = false,
  onMapRouteChange,
  onSelect,
}: AtlasViewProps) {
  const svgPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");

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
  const [fitNonce, setFitNonce] = useState<number>(0);
  const [customCamera, setCustomCamera] = useState<{ key: string; box: MapBox } | null>(null);
  const [regionFilter, setRegionFilter] = useState<RegionSelection | null>(null);
  const [breakdownMode, setBreakdownMode] = useState<BreakdownMode>("regions");
  const [showAllRegions, setShowAllRegions] = useState<boolean>(false);
  const [fromYear, setFromYear] = useState<number | null>(null);
  const [toYear, setToYear] = useState<number | null>(null);
  const [eraOpen, setEraOpen] = useState<boolean>(false);
  const layerButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);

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

  const index = indexAtlas(snapshot, includeProposed);
  const geometry = useMemo(() => getWorldMapGeometry(), []);

  const personIds = useMemo(() => {
    if (scope === "everyone") return null;
    if (scope === "focus") return [focusId];
    if (scope === "family") return immediateFamilyIds(index, focusId);
    return buildPedigreeTree(snapshot, focusId, maxGenerations, { includeProposed }).nodes.flatMap((node) =>
      node.person ? [node.person.id] : [],
    );
  }, [scope, focusId, maxGenerations, index, snapshot, includeProposed]);

  const heatmap = useMemo(
    () =>
      buildAtlasHeatmap(snapshot, {
        personIds,
        includeProposed,
        layer,
        fromYear,
        toYear,
        regionFilter: regionFilter?.key ?? null,
      }),
    [snapshot, personIds, includeProposed, layer, fromYear, toYear, regionFilter],
  );

  const colorByPerson = useMemo(() => {
    const ids = [...new Set(heatmap.arcs.map((arc) => arc.personId))].sort();
    return new Map(ids.map((id, i) => [id, personColor(i)]));
  }, [heatmap.arcs]);
  const fewPeople = colorByPerson.size <= 10;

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
  }, [activePlaceId, activeHotspot, activeUngeocoded, index.places, index.placeChildren, heatmap.hotspots, heatmap.ungeocoded]);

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
  }, [customCamera, preset, deepLinkPlace, regionFilter, index.places, index.placeChildren, snapshot.places, heatmap.hotspots, heatmap.regions, fitNonce]);

  const maxHotspotCount = heatmap.hotspots.reduce((m, h) => Math.max(m, h.count), 1);
  const summaryRows = breakdownMode === "regions" ? heatmap.regions : heatmap.countries;
  const visibleSummaryRows = showAllRegions ? summaryRows : summaryRows.slice(0, 24);
  const maxSummaryCount = summaryRows.reduce((m, r) => Math.max(m, r.count), 1);
  const activeLayerMeta = HEATMAP_LAYERS.find((l) => l.id === layer) ?? HEATMAP_LAYERS[0];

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

  const applyEraPreset = (from: number | null, to: number | null) => {
    setFromYear(from);
    setToYear(to);
  };

  const hasUsStateHeat = Object.keys(heatmap.usStateHeat).length > 0;
  const boundsMin = heatmap.yearBounds?.minYear ?? 1700;
  const boundsMax = heatmap.yearBounds?.maxYear ?? 2025;
  const effectiveFrom = fromYear ?? boundsMin;
  const effectiveTo = toYear ?? boundsMax;
  const hasEraFilter = fromYear !== null || toYear !== null;

  const handleFromYearChange = (nextFrom: number) => {
    setFromYear(nextFrom);
    if (toYear !== null && nextFrom > toYear) setToYear(nextFrom);
  };

  const handleToYearChange = (nextTo: number) => {
    setToYear(nextTo);
    if (fromYear !== null && nextTo < fromYear) setFromYear(nextTo);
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

  return (
    <section aria-labelledby="map-heading" className="grid gap-3">
      {/* Header & honest summary */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="map-heading" className="font-display text-2xl font-semibold text-foreground">
              Migration Map
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-accent/50 bg-annotation-surface px-2.5 py-0.5 font-mono text-[11px] font-medium text-annotation">
              <Flame className="size-3.5" aria-hidden="true" />
              Event Heat Map
            </span>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">{heatmap.hotspots.length}</span> mapped{" "}
            {heatmap.hotspots.length === 1 ? "place" : "places"},{" "}
            <span className="font-mono tabular-nums text-foreground">{heatmap.totalEvents}</span>{" "}
            {activeLayerMeta.shortLabel.toLowerCase()} person-{heatmap.totalEvents === 1 ? "event" : "events"} across{" "}
            <span className="font-mono tabular-nums text-foreground">{heatmap.activeRegionCount}</span>{" "}
            {heatmap.activeRegionCount === 1 ? "region" : "regions"} ({heatmap.peopleWithEvents}{" "}
            {heatmap.peopleWithEvents === 1 ? "person" : "people"}). Built-in Natural Earth &amp; U.S. map: zero external tiles or tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="People" value={scope} options={SCOPES} onChange={setScope} />
          {scope === "ancestors" && (
            <Segmented
              label="Depth"
              value={maxGenerations}
              options={GENERATION_OPTIONS}
              onChange={setMaxGenerations}
            />
          )}
        </div>
      </header>

      {/* 1-tap Event-Type Heat Map Filter Bar */}
      <div
        role="radiogroup"
        aria-label="Event heat map layer"
        className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-muted/50 p-1.5"
      >
        <span className="px-2 text-xs font-medium text-muted-foreground">Heat layer</span>
        {HEATMAP_LAYERS.map((opt, idx) => {
          const active = opt.id === layer;
          const count = heatmap.layerCounts[opt.id];
          return (
            <button
              key={opt.id}
              ref={(el) => {
                layerButtonRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              title={opt.description}
              onClick={() => handleSelectLayer(opt.id)}
              onKeyDown={(event) => {
                let next = -1;
                if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (idx + 1) % HEATMAP_LAYERS.length;
                else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (idx - 1 + HEATMAP_LAYERS.length) % HEATMAP_LAYERS.length;
                else if (event.key === "Home") next = 0;
                else if (event.key === "End") next = HEATMAP_LAYERS.length - 1;
                if (next === -1) return;
                event.preventDefault();
                handleSelectLayer(HEATMAP_LAYERS[next].id);
                layerButtonRefs.current[next]?.focus();
              }}
              className={`inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                active
                  ? "bg-card text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:bg-card/70 hover:text-foreground"
              }`}
            >
              <span>{opt.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                  active ? "bg-accent/20 text-foreground" : "bg-muted text-muted-foreground"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Display Toggles, Region Presets & Era Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Map overlays">
          <button
            type="button"
            aria-pressed={showHeatmap}
            onClick={() => setShowHeatmap((v) => !v)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
              showHeatmap
                ? "border-accent/70 bg-annotation-surface text-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <Flame className="size-4" aria-hidden="true" /> Heat Map
          </button>
          <button
            type="button"
            aria-pressed={showPins}
            onClick={() => setShowPins((v) => !v)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
              showPins
                ? "border-primary/60 bg-primary/10 text-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <MapPin className="size-4" aria-hidden="true" /> Pins
          </button>
          <button
            type="button"
            aria-pressed={showArcs}
            onClick={() => patchRoute({ heatmapMode: showArcs })}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
              showArcs
                ? "border-primary/60 bg-primary/10 text-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <Route className="size-4" aria-hidden="true" /> Migration Paths
            {heatmap.arcs.length > 0 && (
              <span className="font-mono text-xs text-muted-foreground">{heatmap.arcs.length}</span>
            )}
          </button>
          <button
            type="button"
            aria-expanded={eraOpen}
            onClick={() => setEraOpen((v) => !v)}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
              hasEraFilter || eraOpen
                ? "border-primary/60 bg-primary/10 text-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            {hasEraFilter ? `Era: ${effectiveFrom}–${effectiveTo}` : "Era filter"}
          </button>
        </div>

        <Segmented
          label="Zoom"
          value={preset}
          options={WORLD_MAP_PRESETS.map((row) => ({ value: row.id, label: row.label }))}
          onChange={handleSelectPreset}
        />
      </div>

      {/* Collapsible Era Slider Bar */}
      {eraOpen && (
        <div className="folio-tray grid gap-2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">Era window</span>
              <button
                type="button"
                onClick={() => applyEraPreset(null, null)}
                className={`min-h-9 rounded-md border px-2.5 text-xs font-medium ${
                  !hasEraFilter ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                All years
              </button>
              <button
                type="button"
                onClick={() => applyEraPreset(Math.min(boundsMin, 1600), 1849)}
                className={`min-h-9 rounded-md border px-2.5 text-xs font-medium ${
                  toYear === 1849 ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                Before 1850
              </button>
              <button
                type="button"
                onClick={() => applyEraPreset(1850, 1900)}
                className={`min-h-9 rounded-md border px-2.5 text-xs font-medium ${
                  fromYear === 1850 && toYear === 1900 ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                1850–1900
              </button>
              <button
                type="button"
                onClick={() => applyEraPreset(1901, Math.max(boundsMax, 2026))}
                className={`min-h-9 rounded-md border px-2.5 text-xs font-medium ${
                  fromYear === 1901 ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                1901+
              </button>
            </div>
            {heatmap.yearBounds && boundsMax > boundsMin && (
              <div className="flex flex-wrap items-center gap-3 text-xs">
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
                  <span className="w-10 font-mono tabular-nums text-foreground">{effectiveFrom}</span>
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
                  <span className="w-10 font-mono tabular-nums text-foreground">{effectiveTo}</span>
                </label>
              </div>
            )}
          </div>
          {hasEraFilter && (
            <p className="text-xs text-muted-foreground">
              Showing events overlapping {effectiveFrom}–{effectiveTo}. Undated events reappear when you select “All years”.
            </p>
          )}
        </div>
      )}

      {/* Active Region Filter Banner */}
      {regionFilter && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
          <p className="text-foreground">
            Filtered to{" "}
            <span className="font-semibold">
              {regionFilter.label}
              {regionFilter.country !== regionFilter.label ? `, ${regionFilter.country}` : ""}
            </span>{" "}
            · <span className="font-mono tabular-nums">{heatmap.totalEvents}</span>{" "}
            {activeLayerMeta.shortLabel.toLowerCase()} person-{heatmap.totalEvents === 1 ? "event" : "events"}
            {heatmap.ungeocodedEvents > 0 && (
              <> ({heatmap.ungeocodedEvents} without exact coordinates)</>
            )}
          </p>
          <button
            type="button"
            onClick={clearRegionFilter}
            className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <X className="size-3.5" aria-hidden="true" /> Clear region filter
          </button>
        </div>
      )}

      {/* Main Map + Side Origin/Inspector Panel */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="relative min-w-0">
          <ZoomPanSvg
            key={cameraKey}
            initialViewBox={cameraBox}
            label={`Interactive ${activeLayerMeta.label.toLowerCase()} geographic map`}
            aspectRatio={Math.max(1.35, Math.min(2.0, cameraBox.width / cameraBox.height))}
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
                      const heat = heatmap.countryHeat[country.canonicalName];
                      const inRegion = regionMatchesCountry(country.canonicalName);
                      // When US states have heat and there are no country-only US events, defer to state polygons;
                      // if country-only US events exist, keep a subtle country tint behind state polygons.
                      const isUsWithStatesOnly =
                        country.canonicalName === "United States" && hasUsStateHeat && heatmap.usCountryOnlyCount === 0;
                      const isFiltered =
                        regionFilter !== null &&
                        regionFilter.key === `country::${country.canonicalName.toLowerCase()}`;
                      const tinted = showHeatmap && Boolean(heat) && inRegion && !isUsWithStatesOnly;
                      const usCountryOnlyTint =
                        country.canonicalName === "United States" && hasUsStateHeat && heatmap.usCountryOnlyCount > 0;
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
                              ? `${country.canonicalName}: ${heat.count} ${activeLayerMeta.shortLabel.toLowerCase()} person-${heat.count === 1 ? "event" : "events"}${heat.ungeocodedCount > 0 ? ` (${heat.ungeocodedCount} without coordinates)` : ""}`
                              : country.canonicalName}
                          </title>
                        </path>
                      );
                    })}
                  </g>

                  {/* U.S. State Polygons (crisp state borders + state-level origin heat choropleth) */}
                  <g aria-label="United States regions">
                    {geometry.usStates.map((state) => {
                      const heat = heatmap.usStateHeat[state.canonicalName];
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
                              : heatmap.usCountryOnlyCount > 0 && showHeatmap && regionMatchesCountry("United States")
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
                              ? `${state.canonicalName}, United States: ${heat.count} ${activeLayerMeta.shortLabel.toLowerCase()} person-${heat.count === 1 ? "event" : "events"}${heat.ungeocodedCount > 0 ? ` (${heat.ungeocodedCount} without coordinates)` : ""}`
                              : `${state.canonicalName}, United States`}
                          </title>
                        </path>
                      );
                    })}
                  </g>

                  {/* Continuous Radial Heat Map Layer over geocoded hotspots */}
                  {showHeatmap && heatmap.hotspots.length > 0 && (
                    <g aria-label="Geographic heat density" pointerEvents="none">
                      {heatmap.hotspots.map((spot) => {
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
                        const hasHeat = Boolean(heatmap.countryHeat[country.canonicalName]) && regionMatchesCountry(country.canonicalName);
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

                  {/* Toggleable Migration Arcs */}
                  {showArcs && heatmap.arcs.length > 0 && (
                    <g aria-label="Migration paths">
                      {heatmap.arcs.map((arc, i) => {
                        const highlighted = arc.personId === selectedId;
                        return (
                          <path
                            key={`${arc.personId}-${arc.fromPlaceId}-${arc.toPlaceId}-${i}`}
                            d={arc.path}
                            fill="none"
                            stroke={fewPeople ? colorByPerson.get(arc.personId) : "var(--primary)"}
                            strokeOpacity={highlighted ? 0.95 : fewPeople ? 0.72 : 0.34}
                            strokeWidth={highlighted ? 2.8 : 1.5}
                            vectorEffect="non-scaling-stroke"
                            markerEnd={`url(#${svgPrefix}-arrow)`}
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
                        return (
                          <g
                            key={spot.placeId}
                            role="button"
                            tabIndex={0}
                            aria-label={`${spot.name}, ${spot.count} ${activeLayerMeta.shortLabel.toLowerCase()} person-${spot.count === 1 ? "event" : "events"}, ${BUCKET_LABEL[spot.bucket]} density`}
                            className="cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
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
                              {`${spot.name} · ${spot.count} person-${spot.count === 1 ? "event" : "events"} (${spot.personCount} ${spot.personCount === 1 ? "person" : "people"}) · ${spot.firstYear ?? "?"}–${spot.lastYear ?? "?"}`}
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

          {/* Compact Heat Scale Legend */}
          {showHeatmap && (
            <div
              aria-label="Heat map density scale"
              className="pointer-events-none absolute bottom-2 right-2 z-10 hidden items-center gap-2 rounded-md border border-border bg-card/90 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur-xs sm:flex print:hidden"
            >
              <span className="font-mono">Light</span>
              <span
                className="h-2 w-20 rounded-full"
                style={{
                  background: "linear-gradient(90deg, #e3a13b 0%, #d4732d 38%, #c64e2b 70%, #a82d25 100%)",
                }}
                aria-hidden="true"
              />
              <span className="font-mono">Peak ({maxHotspotCount})</span>
            </div>
          )}
        </div>

        {/* Right Sidebar: Ranked Origins + Hotspot Inspector + Un-geocoded Notice */}
        <div className="grid content-start gap-3">
          {/* Country & Region Origin Summary Panel (keyboard-accessible route to every region) */}
          <div className="folio-tray p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <p className="font-mono text-[11px] font-medium text-muted-foreground">
                  {activeLayerMeta.shortLabel} by {breakdownMode === "regions" ? "region" : "country"}
                </p>
              </div>
              <div className="inline-flex rounded-md border border-border bg-muted/60 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setBreakdownMode("regions");
                    setShowAllRegions(false);
                  }}
                  className={`rounded px-2 py-0.5 font-medium ${
                    breakdownMode === "regions" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Regions
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBreakdownMode("countries");
                    setShowAllRegions(false);
                  }}
                  className={`rounded px-2 py-0.5 font-medium ${
                    breakdownMode === "countries" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Countries
                </button>
              </div>
            </div>

            {summaryRows.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                No {activeLayerMeta.shortLabel.toLowerCase()} places recorded in this scope.
              </p>
            ) : (
              <>
                <ul className="mt-2 grid max-h-64 gap-1.5 overflow-auto pr-0.5">
                  {visibleSummaryRows.map((row) => {
                    const pct = Math.max(8, Math.round((row.count / maxSummaryCount) * 100));
                    const isActive = regionFilter !== null && regionFilter.key === row.key;
                    return (
                      <li key={`${breakdownMode}-${row.key}`}>
                        <button
                          type="button"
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
                          className={`group grid w-full gap-1 rounded-md border px-2.5 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                            isActive
                              ? "border-primary bg-primary/10"
                              : "border-transparent bg-muted/40 hover:border-border hover:bg-muted/80"
                          }`}
                        >
                          <div className="flex items-baseline justify-between gap-2 text-sm">
                            <span className="min-w-0 truncate font-medium text-foreground">
                              {row.name}
                              {breakdownMode === "regions" && row.country !== row.name && (
                                <span className="ml-1 text-xs font-normal text-muted-foreground">
                                  {row.country === "United States" ? "US" : row.country === "United Kingdom" ? "UK" : row.country}
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 font-mono text-xs tabular-nums text-foreground">
                              {row.count}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60">
                            <div
                              className="h-full rounded-full transition-[width] duration-300"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: BUCKET_HEAT_COLOR[row.bucket],
                              }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span>
                              {row.personCount} {row.personCount === 1 ? "person" : "people"}
                            </span>
                            {row.ungeocodedCount > 0 && (
                              <span className="font-mono text-annotation">
                                {row.ungeocodedCount} unmapped
                              </span>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {summaryRows.length > 24 && (
                  <button
                    type="button"
                    onClick={() => setShowAllRegions((v) => !v)}
                    className="mt-2 inline-flex min-h-9 w-full items-center justify-center rounded-md border border-border bg-card px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    {showAllRegions ? "Show top 24" : `Show all ${summaryRows.length} ${breakdownMode}`}
                  </button>
                )}
                {heatmap.usCountryOnlyCount > 0 && hasUsStateHeat && (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Includes <span className="font-mono text-foreground">{heatmap.usCountryOnlyCount}</span> United States{" "}
                    {heatmap.usCountryOnlyCount === 1 ? "record" : "records"} without a named state.
                  </p>
                )}
              </>
            )}
          </div>

          {/* Hotspot / Place / Region Inspector */}
          <div className="folio-tray p-3" aria-live="polite">
            <p className="font-mono text-[11px] text-muted-foreground">Place</p>
            {activeHotspot ? (
              <>
                <div className="mt-0.5 flex items-start justify-between gap-2">
                  <p className="font-display text-xl font-semibold leading-snug text-foreground">
                    {activeHotspot.name}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleSelectCatalogPlace(null)}
                    aria-label="Clear selected place"
                    className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
                <p className="font-mono text-xs text-muted-foreground">
                  {activeHotspot.firstYear ?? "?"}–{activeHotspot.lastYear ?? "?"} ·{" "}
                  {activeHotspot.latitude.toFixed(2)}, {activeHotspot.longitude.toFixed(2)} ·{" "}
                  {BUCKET_LABEL[activeHotspot.bucket]} heat
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(Object.entries(activeHotspot.layerCounts) as [Exclude<HeatmapLayer, "all">, number][])
                    .filter(([, count]) => count > 0)
                    .map(([cat, count]) => (
                      <span
                        key={cat}
                        className="rounded-full border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground"
                      >
                        {cat}: {count}
                      </span>
                    ))}
                </div>
                <ul className="mt-2.5 grid max-h-60 gap-1.5 overflow-auto">
                  {activeHotspot.people.slice(0, 20).map((entry) => {
                    const statusTag = livingBadgeText(entry);
                    return (
                      <li
                        key={entry.id}
                        className="flex items-start justify-between gap-2 rounded-md border border-border/60 bg-card/70 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelect(entry.id)}
                              className="text-left text-sm font-medium text-foreground hover:underline"
                            >
                              {entry.name}
                            </button>
                            {statusTag && (
                              <span className="rounded-full border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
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
                  className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline"
                >
                  Open place →
                </SafeLink>
              </>
            ) : activeUngeocoded ? (
              <>
                <div className="mt-0.5 flex items-start justify-between gap-2">
                  <p className="font-display text-xl font-semibold text-foreground">{activeUngeocoded.name}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTextPlaceKey(null);
                      handleSelectCatalogPlace(null);
                    }}
                    aria-label="Clear selected place"
                    className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
                <p className="font-mono text-xs text-annotation">
                  Needs coordinates · {activeUngeocoded.count} person-{activeUngeocoded.count === 1 ? "event" : "events"}
                </p>
                <ul className="mt-2 grid max-h-48 gap-1 overflow-auto">
                  {activeUngeocoded.people.slice(0, 15).map((entry) => {
                    const statusTag = livingBadgeText(entry);
                    return (
                      <li key={entry.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelect(entry.id)}
                            className="min-w-0 truncate text-left text-foreground hover:underline"
                          >
                            {entry.name}
                          </button>
                          {statusTag && (
                            <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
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
                  href={activeUngeocoded.placeId ? `/app/places/${encodeURIComponent(activeUngeocoded.placeId)}` : "/app/places"}
                  className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline"
                >
                  {activeUngeocoded.placeId ? "Add coordinates on place →" : "Manage places →"}
                </SafeLink>
              </>
            ) : activeCatalogPlace ? (
              <>
                <div className="mt-0.5 flex items-start justify-between gap-2">
                  <p className="font-display text-xl font-semibold text-foreground">
                    {activeCatalogPlace.place.fullName}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleSelectCatalogPlace(null)}
                    aria-label="Clear selected place"
                    className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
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
                  <ul className="mt-2 grid max-h-48 gap-1 overflow-auto text-sm">
                    {activeCatalogPlace.childHotspots.slice(0, 12).map((spot) => (
                      <li key={spot.placeId} className="flex items-baseline justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleSelectCatalogPlace(spot.placeId)}
                          className="min-w-0 truncate text-left text-primary hover:underline"
                        >
                          {spot.name}
                        </button>
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">{spot.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <SafeLink
                  href={`/app/places/${encodeURIComponent(activeCatalogPlace.place.id)}`}
                  className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline"
                >
                  Open place →
                </SafeLink>
              </>
            ) : missingRequestedPlace ? (
              <p role="status" className="mt-1 text-sm text-annotation">
                The linked place is not in this loaded Atlas snapshot
                {snapshot.limits.places.capped ? " (places hit the Atlas snapshot cap)" : ""}.
              </p>
            ) : regionFilter ? (
              <>
                <div className="mt-0.5 flex items-start justify-between gap-2">
                  <p className="font-display text-xl font-semibold text-foreground">
                    {regionFilter.label}
                    {regionFilter.country !== regionFilter.label ? ` (${regionFilter.country})` : ""}
                  </p>
                  <button
                    type="button"
                    onClick={clearRegionFilter}
                    aria-label="Clear selected region"
                    className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
                <p className="font-mono text-xs text-muted-foreground">
                  {heatmap.hotspots.length} mapped · {heatmap.ungeocoded.length} without coordinates · {heatmap.peopleWithEvents}{" "}
                  {heatmap.peopleWithEvents === 1 ? "person" : "people"}
                </p>
                {heatmap.hotspots.length > 0 && (
                  <ul className="mt-2 grid max-h-48 gap-1 overflow-auto text-sm">
                    {heatmap.hotspots.slice(0, 12).map((spot) => (
                      <li key={spot.placeId} className="flex items-baseline justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleSelectCatalogPlace(spot.placeId)}
                          className="min-w-0 truncate text-left text-primary hover:underline"
                        >
                          {spot.name}
                        </button>
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">{spot.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">
                Select a hotspot marker or choose any region above to inspect who and what happened there.
              </p>
            )}
          </div>

          {/* Migration Routes Legend */}
          {showArcs && fewPeople && colorByPerson.size > 0 && (
            <div className="folio-tray p-3">
              <p className="font-mono text-[11px] text-muted-foreground">Routes</p>
              <ul className="mt-2 grid gap-1">
                {[...colorByPerson.entries()].map(([id, color]) => (
                  <li key={id} className="flex items-center gap-2 text-sm">
                    <span className="h-1 w-5 rounded" style={{ background: color }} aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => onSelect(id)}
                      className="min-h-9 truncate text-left text-foreground hover:underline"
                    >
                      {personName(index.people.get(id))}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Un-geocoded Places Notice (never silently dropped!) */}
          <details open={heatmap.ungeocoded.length > 0} className="folio-tray p-3">
            <summary className="disclosure flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
              Places without coordinates
              <span className="font-mono text-xs text-muted-foreground">{heatmap.ungeocoded.length}</span>
            </summary>
            {heatmap.ungeocoded.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every recorded place here has coordinates.</p>
            ) : (
              <>
                <p className="mt-1 rounded-md border border-accent/40 bg-annotation-surface px-2.5 py-1.5 text-xs text-foreground">
                  <span className="font-mono font-semibold">{heatmap.ungeocoded.length}</span>{" "}
                  {heatmap.ungeocoded.length === 1 ? "place needs" : "places need"} coordinates to plot pins on the map.
                  They are already counted in your Region &amp; Country origin totals above.{" "}
                  <SafeLink href="/app/places" className="font-medium text-primary hover:underline">
                    Open Places →
                  </SafeLink>
                </p>
                <ul className="mt-2 grid max-h-60 gap-1 overflow-auto text-sm">
                  {heatmap.ungeocoded.slice(0, 80).map((row) => (
                    <li key={row.key} className="flex items-baseline justify-between gap-2">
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
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">{row.count}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Imported text places appear here until coordinates are linked on a catalogued place record.
            </p>
          </details>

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
