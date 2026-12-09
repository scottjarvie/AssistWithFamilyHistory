"use client";

import { useMemo, useState } from "react";
import { buildPedigreeTree } from "@/lib/atlas/family";
import { indexAtlas, immediateFamilyIds, personName } from "@/lib/atlas/graph";
import {
  buildMigrationMap,
  LAND_RINGS,
  MAP_HEIGHT,
  MAP_PRESETS,
  MAP_WIDTH,
  presetViewBox,
  projectLngLat,
  ringPath,
  WATER_RINGS,
  type MapPreset,
} from "@/lib/atlas/geo";
import { personHref, Segmented, type AtlasViewProps } from "./AtlasParts";
import { personColor } from "./palette";
import { ZoomPanSvg } from "./ZoomPanSvg";
import { SafeLink } from "@/components/layout/SafeLink";

type Scope = "focus" | "family" | "ancestors" | "everyone";
const SCOPES = [
  { value: "focus" as const, label: "Focus" },
  { value: "family" as const, label: "Family" },
  { value: "ancestors" as const, label: "Ancestors" },
  { value: "everyone" as const, label: "Everyone" },
];

const LAND_PATH = LAND_RINGS.map(ringPath).join("");
const WATER_PATH = WATER_RINGS.map(ringPath).join("");
const GRATICULE = (() => {
  const lines: string[] = [];
  for (let lng = -150; lng <= 150; lng += 30) {
    const top = projectLngLat(lng, 84);
    const bottom = projectLngLat(lng, -58);
    lines.push(`M${top.x} ${top.y}V${bottom.y}`);
  }
  for (let lat = -30; lat <= 60; lat += 30) {
    const y = projectLngLat(0, lat).y;
    lines.push(`M0 ${y}H${MAP_WIDTH}`);
  }
  return lines.join("");
})();

export function MigrationMapView({ snapshot, focusId, selectedId, includeProposed = false, onSelect }: AtlasViewProps) {
  const [scope, setScope] = useState<Scope>("family");
  const [preset, setPreset] = useState<MapPreset>("world");
  const [activePlace, setActivePlace] = useState<string | null>(null);
  const index = indexAtlas(snapshot, includeProposed);
  const personIds = useMemo(() => {
    if (scope === "everyone") return null;
    if (scope === "focus") return [focusId];
    if (scope === "family") return immediateFamilyIds(index, focusId);
    return buildPedigreeTree(snapshot, focusId, 5, { includeProposed }).nodes.flatMap((node) => (node.person ? [node.person.id] : []));
  }, [scope, focusId, index, snapshot, includeProposed]);
  const map = useMemo(() => buildMigrationMap(snapshot, { personIds }), [snapshot, personIds]);
  const colorByPerson = useMemo(() => {
    const ids = [...new Set(map.arcs.map((arc) => arc.personId))].sort();
    return new Map(ids.map((id, i) => [id, personColor(i)]));
  }, [map.arcs]);
  const fewPeople = colorByPerson.size <= 10;
  const place = map.points.find((point) => point.placeId === activePlace) ?? null;
  const viewBox = presetViewBox(preset);
  const maxVisits = map.points.reduce((max, point) => Math.max(max, point.visits), 1);

  return (
    <section aria-labelledby="map-heading" className="grid gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="map-heading" className="font-display text-2xl font-semibold text-foreground">Migration Map</h2>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono tabular-nums text-foreground">{map.points.length}</span> mapped places and <span className="font-mono tabular-nums text-foreground">{map.arcs.length}</span> moves for {map.peopleWithStops} people. Built-in map: no tiles, no tracking.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Segmented label="People" value={scope} options={SCOPES} onChange={setScope} />
          <Segmented label="Region" value={preset} options={MAP_PRESETS.map((row) => ({ value: row.id, label: row.label }))} onChange={setPreset} />
        </div>
      </header>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <ZoomPanSvg key={preset} initialViewBox={viewBox} label="Migration map" aspectRatio={Math.max(1.2, viewBox.width / viewBox.height)}>
          {(presetZoom) => {
            const zoom = presetZoom * (MAP_WIDTH / viewBox.width);
            return (
            <g>
              <defs>
                <marker id="atlas-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10Z" fill="var(--muted-foreground)" />
                </marker>
              </defs>
              <rect x={0} y={0} width={MAP_WIDTH} height={MAP_HEIGHT} fill="var(--surface-wash)" opacity={0.45} />
              <path d={GRATICULE} stroke="var(--border)" strokeWidth={0.6} vectorEffect="non-scaling-stroke" fill="none" />
              <path d={LAND_PATH} fill="var(--card)" stroke="var(--muted-foreground)" strokeOpacity={0.45} strokeWidth={0.8} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              <path d={WATER_PATH} fill="var(--surface-wash)" fillOpacity={0.6} stroke="var(--muted-foreground)" strokeOpacity={0.35} strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
              {map.arcs.map((arc, i) => {
                const highlighted = arc.personId === selectedId;
                return (
                  <path
                    key={`${arc.personId}-${i}`}
                    d={arc.path}
                    fill="none"
                    stroke={fewPeople ? colorByPerson.get(arc.personId) : "var(--primary)"}
                    strokeOpacity={highlighted ? 0.95 : fewPeople ? 0.75 : 0.35}
                    strokeWidth={highlighted ? 3 : 1.6}
                    vectorEffect="non-scaling-stroke"
                    markerEnd="url(#atlas-arrow)"
                  >
                    <title>{`${arc.personName}: ${arc.fromYear ?? "?"} → ${arc.toYear ?? "?"}`}</title>
                  </path>
                );
              })}
              {map.points.map((point) => {
                const r = (4 + 6 * Math.sqrt(point.visits / maxVisits)) / zoom;
                const active = point.placeId === activePlace;
                return (
                  <g
                    key={point.placeId}
                    role="button"
                    tabIndex={0}
                    aria-label={`${point.name}, ${point.visits} recorded ${point.visits === 1 ? "visit" : "visits"}`}
                    className="cursor-pointer outline-none"
                    onClick={() => setActivePlace(point.placeId)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setActivePlace(point.placeId);
                      }
                    }}
                  >
                    <circle cx={point.x} cy={point.y} r={Math.max(r, 10 / zoom)} fill="transparent" />
                    <circle cx={point.x} cy={point.y} r={r} fill="var(--accent)" fillOpacity={0.85} stroke={active ? "var(--foreground)" : "var(--card)"} strokeWidth={active ? 2 : 1} vectorEffect="non-scaling-stroke" />
                    <title>{`${point.name} · ${point.firstYear ?? "?"}–${point.lastYear ?? "?"}`}</title>
                  </g>
                );
              })}
            </g>
            );
          }}
        </ZoomPanSvg>
        <div className="grid content-start gap-3">
          <div className="folio-tray p-3" aria-live="polite">
            <p className="font-mono text-[11px] text-muted-foreground">Place</p>
            {place ? (
              <>
                <p className="font-display text-xl font-semibold text-foreground">{place.name}</p>
                <p className="font-mono text-xs text-muted-foreground">{place.firstYear ?? "?"}–{place.lastYear ?? "?"} · {place.latitude.toFixed(2)}, {place.longitude.toFixed(2)}</p>
                <ul className="mt-2 grid gap-1">
                  {place.personIds.slice(0, 12).map((id) => (
                    <li key={id}>
                      <button type="button" onClick={() => onSelect(id)} className="min-h-9 text-left text-sm text-foreground hover:underline">{personName(index.people.get(id))}</button>
                    </li>
                  ))}
                </ul>
                <SafeLink href={`/app/places/${encodeURIComponent(place.placeId)}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">Open place →</SafeLink>
              </>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">Select a marker to see who was there.</p>
            )}
          </div>
          {fewPeople && colorByPerson.size > 0 && (
            <div className="folio-tray p-3">
              <p className="font-mono text-[11px] text-muted-foreground">Routes</p>
              <ul className="mt-2 grid gap-1">
                {[...colorByPerson.entries()].map(([id, color]) => (
                  <li key={id} className="flex items-center gap-2 text-sm">
                    <span className="h-1 w-5 rounded" style={{ background: color }} aria-hidden="true" />
                    <button type="button" onClick={() => onSelect(id)} className="min-h-9 truncate text-left text-foreground hover:underline">{personName(index.people.get(id))}</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <details open={map.points.length === 0 && map.ungeocoded.length > 0} className="folio-tray p-3">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-medium text-foreground">
              Places without coordinates
              <span className="font-mono text-xs text-muted-foreground">{map.ungeocoded.length}</span>
            </summary>
            {map.ungeocoded.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every recorded place here has coordinates.</p>
            ) : (
              <ul className="mt-1 grid max-h-72 gap-1 overflow-auto text-sm">
                {map.ungeocoded.slice(0, 80).map((row) => (
                  <li key={row.key} className="flex items-baseline justify-between gap-2">
                    {row.placeId ? (
                      <SafeLink href={`/app/places/${encodeURIComponent(row.placeId)}`} className="min-w-0 truncate text-primary hover:underline">{row.name}</SafeLink>
                    ) : (
                      <span className="min-w-0 truncate text-foreground">{row.name}</span>
                    )}
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{row.visits}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-muted-foreground">Imported text places appear here until coordinates are linked on a catalogued place record.</p>
          </details>
          {map.peopleWithStops === 0 && map.ungeocoded.length === 0 && (
            <p className="text-sm text-muted-foreground">No recorded places for these people yet. <SafeLink href={personHref(focusId)} className="text-primary hover:underline">Add events with places</SafeLink>.</p>
          )}
        </div>
      </div>
    </section>
  );
}
