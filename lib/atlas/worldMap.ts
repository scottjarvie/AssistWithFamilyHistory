/**
 * Self-contained Natural Earth + US Atlas vector basemap (zero external tiles,
 * zero API keys, zero network requests). Decoded once client- or server-side
 * from bundled TopoJSON into conformal Web Mercator SVG paths.
 */
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import countriesTopology from "world-atlas/countries-110m.json";
import usStatesTopology from "us-atlas/states-10m.json";

export const WORLD_MAP_WIDTH = 1000;
export const WORLD_MAP_NORTH = 78;
export const WORLD_MAP_SOUTH = -56;

const DEG_TO_RAD = Math.PI / 180;

function mercatorYRaw(lat: number): number {
  const clamped = Math.max(WORLD_MAP_SOUTH, Math.min(WORLD_MAP_NORTH, lat));
  return Math.log(Math.tan(Math.PI / 4 + (clamped * DEG_TO_RAD) / 2));
}

const MERC_NORTH = mercatorYRaw(WORLD_MAP_NORTH);
const MERC_SOUTH = mercatorYRaw(WORLD_MAP_SOUTH);
const MERC_SPAN = MERC_NORTH - MERC_SOUTH;

export const WORLD_MAP_HEIGHT = Math.round((WORLD_MAP_WIDTH * MERC_SPAN) / (2 * Math.PI));

export type MapBox = { x: number; y: number; width: number; height: number };

export function projectMercator(lng: number, lat: number): { x: number; y: number } {
  const clampedLng = Math.max(-180, Math.min(180, lng));
  const x = ((clampedLng + 180) / 360) * WORLD_MAP_WIDTH;
  const y = ((MERC_NORTH - mercatorYRaw(lat)) / MERC_SPAN) * WORLD_MAP_HEIGHT;
  return {
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
  };
}

export function boundsToViewBox(
  bounds: { west: number; east: number; north: number; south: number },
  padRatio = 0,
): MapBox {
  const tl = projectMercator(bounds.west, bounds.north);
  const br = projectMercator(bounds.east, bounds.south);
  const rawW = Math.max(8, br.x - tl.x);
  const rawH = Math.max(6, br.y - tl.y);
  const padX = rawW * padRatio;
  const padY = rawH * padRatio;
  const x = Math.max(0, tl.x - padX);
  const y = Math.max(0, tl.y - padY);
  const maxX = Math.min(WORLD_MAP_WIDTH, br.x + padX);
  const maxY = Math.min(WORLD_MAP_HEIGHT, br.y + padY);
  return {
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    width: Math.round(Math.max(12, maxX - x) * 10) / 10,
    height: Math.round(Math.max(8, maxY - y) * 10) / 10,
  };
}

export type WorldMapPreset = "fit" | "world" | "northAmerica" | "us" | "europe" | "uk";

export const WORLD_MAP_PRESETS: readonly { id: WorldMapPreset; label: string }[] = [
  { id: "fit", label: "Fit data" },
  { id: "world", label: "World" },
  { id: "northAmerica", label: "North America" },
  { id: "us", label: "U.S. States" },
  { id: "europe", label: "Europe" },
  { id: "uk", label: "British Isles" },
];

const STATIC_PRESET_BOUNDS: Record<Exclude<WorldMapPreset, "fit">, { west: number; east: number; north: number; south: number }> = {
  // Full -180..180 longitude so Pacific islands (Fiji/Suva, Samoa, New Zealand) are never clipped.
  world: { west: -180, east: 180, north: 76, south: -54 },
  northAmerica: { west: -168, east: -52, north: 72, south: 15 },
  // Includes all 50 states: western Aleutians/Alaska (Adak, Anchorage), Hawaii (Honolulu), and lower 48.
  us: { west: -179.5, east: -65, north: 71.5, south: 18 },
  europe: { west: -14, east: 36, north: 66, south: 35 },
  uk: { west: -11.5, east: 2.8, north: 60.5, south: 49.5 },
};

export function worldPresetViewBox(preset: Exclude<WorldMapPreset, "fit">): MapBox {
  return boundsToViewBox(STATIC_PRESET_BOUNDS[preset]);
}

/** Fit a viewBox cleanly around projected points with readable framing. */
export function fitViewBoxToPoints(
  points: readonly { x: number; y: number }[],
  fallback: Exclude<WorldMapPreset, "fit"> = "world",
): MapBox {
  if (!points.length) return worldPresetViewBox(fallback);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  const spanX = Math.max(45, maxX - minX);
  const spanY = Math.max(28, maxY - minY);
  const targetRatio = 1.75;
  let width = spanX * 1.45;
  let height = spanY * 1.55;
  if (width / height < targetRatio) width = height * targetRatio;
  else height = width / targetRatio;
  width = Math.min(WORLD_MAP_WIDTH, Math.max(70, width));
  height = Math.min(WORLD_MAP_HEIGHT, Math.max(40, height));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const x = Math.max(0, Math.min(WORLD_MAP_WIDTH - width, cx - width / 2));
  const y = Math.max(0, Math.min(WORLD_MAP_HEIGHT - height, cy - height / 2));
  return {
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    width: Math.round(width * 10) / 10,
    height: Math.round(height * 10) / 10,
  };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

function singleCurveSegment(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const bow = Math.min(54, distance * 0.22);
  const cx = (from.x + to.x) / 2 - (dy / distance) * bow;
  const cy = (from.y + to.y) / 2 + (dx / distance) * bow;
  return `M${round1(from.x)} ${round1(from.y)}Q${round1(cx)} ${round1(cy)} ${round1(to.x)} ${round1(to.y)}`;
}

/**
 * Smooth quadratic migration curve in Mercator space. When two stops are
 * shorter across the antimeridian (e.g. 179°E -> 179°W), splits cleanly across
 * the map edges rather than slashing across Eurasia and Africa.
 */
export function mercatorArcPath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = to.x - from.x;
  if (Math.abs(dx) <= WORLD_MAP_WIDTH / 2) {
    return singleCurveSegment(from, to);
  }
  // Wrap across the antimeridian along the shorter direction.
  const wrappedDx = dx > 0 ? dx - WORLD_MAP_WIDTH : dx + WORLD_MAP_WIDTH;
  const exitX = wrappedDx < 0 ? 0 : WORLD_MAP_WIDTH;
  const enterX = wrappedDx < 0 ? WORLD_MAP_WIDTH : 0;
  const distToEdge = Math.abs(exitX - from.x);
  const totalDist = Math.abs(wrappedDx) || 1;
  const t = Math.max(0, Math.min(1, distToEdge / totalDist));
  const seamY = round1(from.y + (to.y - from.y) * t);
  const seg1 = singleCurveSegment(from, { x: exitX, y: seamY });
  const seg2 = singleCurveSegment({ x: enterX, y: seamY }, to);
  return `${seg1} ${seg2}`;
}

export const US_STATE_ABBREVIATIONS: Readonly<Record<string, string>> = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA",
  Colorado: "CO", Connecticut: "CT", Delaware: "DE", "District of Columbia": "DC",
  Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL",
  Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA",
  Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN",
  Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV",
  "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY",
  "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR",
  Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD",
  Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA",
  Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY",
};

/** Canonical map name normalization (e.g. TopoJSON "United States of America" -> "United States"). */
const TOPO_COUNTRY_CANONICAL: Readonly<Record<string, string>> = {
  "United States of America": "United States",
  "Czechia": "Czech Republic",
  "Bosnia and Herz.": "Bosnia and Herzegovina",
  "Dominican Rep.": "Dominican Republic",
  "Central African Rep.": "Central African Republic",
  "Dem. Rep. Congo": "Democratic Republic of the Congo",
  "S. Sudan": "South Sudan",
  "Eq. Guinea": "Equatorial Guinea",
  "Solomon Is.": "Solomon Islands",
  "Falkland Is.": "Falkland Islands",
};

/** Curated zoom bounds for sub-national nations & overseas-territory countries. */
const SPECIAL_REGION_BOUNDS: Readonly<Record<string, { west: number; east: number; north: number; south: number }>> = {
  "United States": { west: -127, east: -65, north: 51, south: 23 },
  "United Kingdom": { west: -9.5, east: 2.5, north: 59.5, south: 49.5 },
  England: { west: -6.5, east: 2.2, north: 56.0, south: 49.8 },
  Scotland: { west: -8.0, east: -0.5, north: 60.2, south: 54.5 },
  Wales: { west: -5.8, east: -2.4, north: 53.6, south: 51.2 },
  "Northern Ireland": { west: -8.5, east: -5.2, north: 55.4, south: 53.9 },
  France: { west: -5.5, east: 9.8, north: 51.5, south: 41.2 },
  Netherlands: { west: 3.0, east: 7.5, north: 53.7, south: 50.6 },
  Norway: { west: 4.0, east: 31.5, north: 71.2, south: 57.8 },
  Russia: { west: 25.0, east: 175.0, north: 74.0, south: 41.0 },
  Canada: { west: -142.0, east: -52.0, north: 72.0, south: 41.0 },
};

/** Countries whose labels appear at world zoom without cluttering the map. */
export const WORLD_LABEL_COUNTRIES = new Set([
  "United States", "Canada", "Mexico", "Brazil", "Argentina", "United Kingdom",
  "Ireland", "France", "Spain", "Germany", "Italy", "Poland", "Sweden", "Norway",
  "Finland", "Ukraine", "Russia", "China", "India", "Japan", "Australia",
  "New Zealand", "South Africa", "Egypt", "Turkey", "Denmark", "Netherlands", "Switzerland",
]);

export type VectorFeature = {
  id: string;
  name: string;
  canonicalName: string;
  code: string | null;
  path: string;
  bbox: MapBox;
  labelPoint: { x: number; y: number };
  area: number;
};

export type WorldMapGeometry = {
  countries: VectorFeature[];
  usStates: VectorFeature[];
  countryByName: Map<string, VectorFeature>;
  usStateByName: Map<string, VectorFeature>;
  graticulePath: string;
};

type Position = [number, number];
type LinearRing = Position[];

/**
 * Split a ring across the antimeridian (±180°) with exact seam interpolation
 * and clean closure along the meridian edge, so Fiji and Russia render as
 * closed polygons with zero horizontal streaks or stray chords.
 */
function clipAntimeridianRing(ring: LinearRing): LinearRing[] {
  if (ring.length < 3) return [];
  let crosses = false;
  for (let i = 1; i < ring.length; i++) {
    if (Math.abs(ring[i][0] - ring[i - 1][0]) > 180) {
      crosses = true;
      break;
    }
  }
  if (!crosses) return [ring];

  const eastChains: Position[][] = [];
  const westChains: Position[][] = [];
  let current: Position[] = [ring[0]];
  let side: "east" | "west" = ring[0][0] >= 0 ? "east" : "west";

  const pushChain = (chain: Position[], s: "east" | "west") => {
    if (chain.length >= 2) (s === "east" ? eastChains : westChains).push(chain);
  };

  for (let i = 1; i < ring.length; i++) {
    const prev = ring[i - 1];
    const curr = ring[i];
    const dlng = curr[0] - prev[0];
    if (Math.abs(dlng) > 180) {
      // Unwrap curr longitude to interpolate crossing latitude at ±180°.
      const unwrappedCurrLng = dlng > 0 ? curr[0] - 360 : curr[0] + 360;
      const seamLngPrev = dlng > 0 ? -180 : 180;
      const seamLngNext = dlng > 0 ? 180 : -180;
      const denom = unwrappedCurrLng - prev[0];
      const t = denom === 0 ? 0.5 : (seamLngPrev - prev[0]) / denom;
      const crossLat = prev[1] + (curr[1] - prev[1]) * Math.max(0, Math.min(1, t));
      current.push([seamLngPrev, crossLat]);
      pushChain(current, side);
      side = seamLngNext >= 0 ? "east" : "west";
      current = [[seamLngNext, crossLat], curr];
    } else {
      current.push(curr);
    }
  }
  pushChain(current, side);

  // Merge wrap-around first/last chain on the same side when the ring started/ended away from the seam.
  const stitch = (chains: Position[][]): LinearRing[] => {
    if (chains.length >= 2) {
      const first = chains[0];
      const last = chains[chains.length - 1];
      const f0 = first[0];
      const lEnd = last[last.length - 1];
      if (Math.abs(f0[0] - lEnd[0]) < 1e-4 && Math.abs(f0[1] - lEnd[1]) < 1e-4) {
        chains[0] = [...last, ...first.slice(1)];
        chains.pop();
      }
    }
    return chains.filter((c) => c.length >= 3);
  };

  return [...stitch(eastChains), ...stitch(westChains)];
}

function projectClosedRing(ring: LinearRing): { points: { x: number; y: number }[]; area: number } {
  const points = ring.map(([lng, lat]) => projectMercator(lng, lat));
  if (points.length < 3) return { points: [], area: 0 };
  let ringArea = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    ringArea += a.x * b.y - b.x * a.y;
  }
  return { points, area: Math.abs(ringArea) / 2 };
}

function pointsToClosedPath(points: { x: number; y: number }[]): string {
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    d += `L${points[i].x} ${points[i].y}`;
  }
  return `${d}Z`;
}

function ringBoundsAndCenter(seg: { x: number; y: number }[]): { bbox: MapBox; center: { x: number; y: number } } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of seg) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    bbox: {
      x: round1(minX),
      y: round1(minY),
      width: round1(Math.max(1, maxX - minX)),
      height: round1(Math.max(1, maxY - minY)),
    },
    center: {
      x: round1((minX + maxX) / 2),
      y: round1((minY + maxY) / 2),
    },
  };
}

function buildFeatureList(
  topology: unknown,
  objectKey: string,
  options: { excludeIds?: Set<string>; mapCode?: (name: string) => string | null; canonicalizeCountry?: boolean } = {},
): VectorFeature[] {
  const topo = topology as Topology<Record<string, GeometryCollection<{ name?: string }>>>;
  const collection = feature(topo, topo.objects[objectKey]);
  const out: VectorFeature[] = [];

  for (const feat of collection.features) {
    const id = String(feat.id ?? "");
    if (options.excludeIds?.has(id)) continue;
    const rawName = String(feat.properties?.name ?? "").trim();
    if (!rawName || rawName === "Antarctica") continue;
    const geom = feat.geometry;
    if (!geom || (geom.type !== "Polygon" && geom.type !== "MultiPolygon")) continue;
    const polygons: LinearRing[][] =
      geom.type === "Polygon" ? [geom.coordinates as LinearRing[]] : (geom.coordinates as LinearRing[][]);

    const parts: string[] = [];
    let totalArea = 0;
    let bestRing: { points: { x: number; y: number }[]; area: number } | null = null;

    for (const poly of polygons) {
      for (let ringIdx = 0; ringIdx < poly.length; ringIdx++) {
        const clippedRings = clipAntimeridianRing(poly[ringIdx]);
        for (const subRing of clippedRings) {
          const { points, area } = projectClosedRing(subRing);
          if (points.length < 3) continue;
          parts.push(pointsToClosedPath(points));
          if (ringIdx === 0) {
            totalArea += area;
            if (!bestRing || area > bestRing.area) {
              bestRing = { points, area };
            }
          }
        }
      }
    }

    if (!parts.length || !bestRing) continue;
    const canonicalName = options.canonicalizeCountry ? (TOPO_COUNTRY_CANONICAL[rawName] ?? rawName) : rawName;
    const { bbox, center } = ringBoundsAndCenter(bestRing.points);
    const special = SPECIAL_REGION_BOUNDS[canonicalName];
    const finalBbox = special ? boundsToViewBox(special, 0.08) : bbox;
    const finalCenter =
      canonicalName === "United States"
        ? projectMercator(-98.5, 39.5)
        : canonicalName === "Canada"
          ? projectMercator(-105, 57)
          : canonicalName === "Russia"
            ? projectMercator(95, 61)
            : canonicalName === "Norway"
              ? projectMercator(9.5, 61.5)
              : canonicalName === "France"
                ? projectMercator(2.3, 46.8)
                : center;

    out.push({
      id,
      name: rawName,
      canonicalName,
      code: options.mapCode ? options.mapCode(canonicalName) : null,
      path: parts.join(""),
      bbox: finalBbox,
      labelPoint: finalCenter,
      area: round1(totalArea),
    });
  }
  return out;
}

function buildGraticule(): string {
  const lines: string[] = [];
  for (let lng = -150; lng <= 150; lng += 30) {
    const top = projectMercator(lng, WORLD_MAP_NORTH);
    const bottom = projectMercator(lng, WORLD_MAP_SOUTH);
    lines.push(`M${top.x} ${top.y}V${bottom.y}`);
  }
  for (let lat = -30; lat <= 60; lat += 30) {
    const y = projectMercator(0, lat).y;
    lines.push(`M0 ${y}H${WORLD_MAP_WIDTH}`);
  }
  return lines.join("");
}

let cachedGeometry: WorldMapGeometry | null = null;

export function getWorldMapGeometry(): WorldMapGeometry {
  if (cachedGeometry) return cachedGeometry;
  const countries = buildFeatureList(countriesTopology, "countries", {
    excludeIds: new Set(["010"]),
    canonicalizeCountry: true,
  });
  const usStates = buildFeatureList(usStatesTopology, "states", {
    excludeIds: new Set(["60", "66", "69", "72", "78"]),
    mapCode: (name) => US_STATE_ABBREVIATIONS[name] ?? null,
  });
  const countryByName = new Map<string, VectorFeature>();
  for (const country of countries) {
    countryByName.set(country.canonicalName.toLowerCase(), country);
    countryByName.set(country.name.toLowerCase(), country);
  }
  const usStateByName = new Map<string, VectorFeature>();
  for (const state of usStates) {
    usStateByName.set(state.canonicalName.toLowerCase(), state);
  }
  cachedGeometry = {
    countries,
    usStates,
    countryByName,
    usStateByName,
    graticulePath: buildGraticule(),
  };
  return cachedGeometry;
}

/** Resolve any recognized country name directly against the bundled Natural Earth dataset. */
export function lookupBundledCountry(name: string): string | null {
  const match = getWorldMapGeometry().countryByName.get(name.trim().toLowerCase());
  return match ? match.canonicalName : null;
}

/** Resolve a padded Mercator viewBox for a clicked country, US state, or UK nation. */
export function regionZoomViewBox(regionName: string, countryName?: string | null): MapBox | null {
  const special = SPECIAL_REGION_BOUNDS[regionName];
  if (special) return boundsToViewBox(special, 0.12);
  const geom = getWorldMapGeometry();
  const isUsContext = !countryName || countryName.toLowerCase() === "united states";
  if (isUsContext) {
    const state = geom.usStateByName.get(regionName.toLowerCase());
    if (state) return padMapBox(state.bbox, 0.65, 55, 34);
  }
  const country =
    geom.countryByName.get(regionName.toLowerCase()) ??
    (countryName ? geom.countryByName.get(countryName.toLowerCase()) : undefined);
  if (country) return padMapBox(country.bbox, 0.35, 70, 44);
  return null;
}

function padMapBox(box: MapBox, padRatio: number, minWidth: number, minHeight: number): MapBox {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  let width = Math.max(minWidth, box.width * (1 + padRatio * 2));
  let height = Math.max(minHeight, box.height * (1 + padRatio * 2));
  const ratio = 1.65;
  if (width / height < ratio) width = height * ratio;
  else height = width / ratio;
  width = Math.min(WORLD_MAP_WIDTH, width);
  height = Math.min(WORLD_MAP_HEIGHT, height);
  const x = Math.max(0, Math.min(WORLD_MAP_WIDTH - width, cx - width / 2));
  const y = Math.max(0, Math.min(WORLD_MAP_HEIGHT - height, cy - height / 2));
  return {
    x: round1(x),
    y: round1(y),
    width: round1(width),
    height: round1(height),
  };
}
