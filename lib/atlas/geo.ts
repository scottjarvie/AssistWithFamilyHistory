/**
 * Built-in migration map: a hand-simplified equirectangular land outline (no
 * tiles, no API key, no network) and the migration builder that places a
 * person's dated, geocoded stops in order and draws arcs between moves.
 */
import { indexAtlas, personName, placeLabel } from "./graph";
import type { AtlasSnapshot } from "./types";

export const MAP_WIDTH = 1000;
export const MAP_NORTH = 84;
export const MAP_SOUTH = -58;
export const MAP_HEIGHT = Math.round((MAP_WIDTH * (MAP_NORTH - MAP_SOUTH)) / 360);

export function projectLngLat(lng: number, lat: number): { x: number; y: number } {
  const clampedLat = Math.max(MAP_SOUTH, Math.min(MAP_NORTH, lat));
  return {
    x: Math.round(((lng + 180) / 360) * MAP_WIDTH * 10) / 10,
    y: Math.round(((MAP_NORTH - clampedLat) / (MAP_NORTH - MAP_SOUTH)) * MAP_HEIGHT * 10) / 10,
  };
}

export type MapPreset = "world" | "northAmerica" | "europe";

const PRESET_BOUNDS: Record<MapPreset, { west: number; east: number; north: number; south: number }> = {
  world: { west: -180, east: 180, north: MAP_NORTH, south: MAP_SOUTH },
  northAmerica: { west: -170, east: -50, north: 72, south: 12 },
  europe: { west: -25, east: 45, north: 72, south: 34 },
};

export const MAP_PRESETS: { id: MapPreset; label: string }[] = [
  { id: "world", label: "World" },
  { id: "northAmerica", label: "North America" },
  { id: "europe", label: "Europe" },
];

export function presetViewBox(preset: MapPreset): { x: number; y: number; width: number; height: number } {
  const bounds = PRESET_BOUNDS[preset];
  const topLeft = projectLngLat(bounds.west, bounds.north);
  const bottomRight = projectLngLat(bounds.east, bounds.south);
  return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
}

type Ring = [number, number][];

/** Rough land outlines as [lng, lat] rings. Shapes are stylized, not survey-accurate. */
export const LAND_RINGS: Ring[] = [
  // North America
  [[-168,66],[-162,70],[-156,71.3],[-140,69.6],[-128,70],[-115,68.5],[-95,71.5],[-85,69.5],[-80,73],[-68,70],[-62,66.5],[-64,60],[-56,53],[-60,47],[-66,44.5],[-70,41.5],[-74,40.5],[-76,35],[-81,31],[-80,25.5],[-82.5,28],[-84.5,30],[-89.5,30],[-94,29.5],[-97.5,26],[-97.5,21.5],[-95,18.5],[-91,19],[-90.5,21],[-87,21.5],[-88,16],[-83.5,15],[-83.5,11],[-79.5,9],[-77.5,8],[-80,7.5],[-83,8.5],[-86,11.5],[-88,13.5],[-91.5,14],[-95,16],[-100,17],[-105.5,20],[-105.5,23],[-109.5,25.5],[-112.5,29],[-114.5,31.5],[-112,26],[-110,23],[-114,28],[-117,32.5],[-120.5,34.5],[-124,40.5],[-124.5,47],[-123,49],[-127.5,51],[-131,54.5],[-135,57.5],[-140,59.8],[-147,61],[-152,59],[-157,57.5],[-162,55],[-158,58.5],[-162,60],[-165,62.5],[-164.5,64.5],[-168,66]],
  // South America
  [[-77.5,8],[-72,12],[-63,10.7],[-60,8.5],[-52,4.5],[-50,0],[-44,-2.5],[-35,-5.5],[-35,-9],[-39,-13],[-39.5,-18],[-41,-22],[-48,-26],[-48.5,-28.5],[-53,-34],[-57.5,-35],[-56.7,-36.5],[-62,-39],[-65,-41],[-65,-45],[-67.5,-46.5],[-69,-51],[-68.5,-52.5],[-71,-54],[-74.5,-52],[-75.5,-46],[-73.5,-42],[-73.5,-37],[-71.5,-30],[-70.5,-23],[-70.3,-18.3],[-75.5,-15],[-78,-10],[-81,-6],[-80,-2],[-80,1],[-78.5,2.5],[-77.5,4],[-77.5,8]],
  // Eurasia
  [[-9.5,37],[-9.3,43],[-1.5,43.5],[-1.2,46],[-4.5,48],[-1.5,48.7],[1.5,50],[4,51.5],[5,53.4],[8.5,53.8],[8.2,56.5],[10.5,57.6],[10.5,54.5],[14,54],[19,54.5],[21.5,57],[24,57.5],[23.5,59.5],[29.5,60],[23,60],[21.3,61],[21.5,63.5],[25.3,65],[22,65.8],[17.5,62.5],[18.8,60],[16.5,57],[14.5,56],[12.5,56],[11,58.8],[8,58],[5.5,59],[5,62],[10,64],[14,67],[18,69.5],[23,70.5],[28,71],[31,70],[40,67.5],[41,66.5],[33.5,66.5],[35,64.5],[38,64.5],[44,66],[44,68.5],[53,68.5],[60,69.5],[68,68.5],[69,73],[73,72],[80,73.5],[87,75],[100,77.5],[106,77],[113,73.7],[124,73],[131,71],[140,72.5],[150,71.5],[160,69.5],[170,70],[180,69],[180,65],[178,64.5],[172,64.5],[178,62],[171,60],[163,59.5],[163,56],[156,51],[156,57.5],[163,62],[160,61.5],[155,59.3],[143,59.3],[135,54.5],[141,53],[140,48],[135,43.5],[130,42.5],[129.5,40],[126.5,37.5],[126.5,34.5],[129,35.2],[129.5,37],[128.5,38.5],[127.5,39.8],[124.5,39.8],[121.5,40.8],[122,39],[118,39],[119,37.2],[122.5,37],[120,34.5],[121.8,31],[122,29],[119.5,25.5],[116.5,22.9],[113,22],[110,21],[109.5,18.5],[106.5,20.5],[106.5,17],[109,11.5],[105,8.6],[103,10.5],[100.5,13.5],[99,10],[100.5,7],[103.4,4],[104,1.3],[101.5,2.5],[98.5,8],[98.2,13],[97.5,16.5],[94.5,16],[94,19],[92,21.5],[90.5,22],[88,21.5],[86.5,20],[80.2,15.5],[80.2,13],[77.5,8],[76.5,9],[73.5,16],[72.8,21],[70,22.5],[68.5,23.5],[66.5,25.4],[61.5,25.2],[57.5,25.7],[56.5,27],[54.5,26.5],[51.5,27.9],[50,30],[48,30],[48.5,28.5],[50.5,26.2],[51.6,24.3],[56,26],[56.5,24],[59.8,22.5],[57.8,19],[55,17],[52,15.8],[45,12.8],[43.3,12.7],[42.7,16],[39,21.5],[35,28],[34.5,29.5],[32.5,30],[33.5,31.2],[35,32.5],[36,35],[35.8,36.8],[30.5,36.2],[28,36.7],[26.5,38.4],[26.2,40],[29,41],[26,40.8],[23.5,40],[24,38],[22.5,36.5],[21,38.5],[19.5,41.5],[18.5,42.5],[15.5,44],[13.7,45.6],[12.3,45.3],[13.6,43.5],[16,41.5],[18.5,40.1],[16.5,38.5],[15.7,38],[16.2,39.5],[15.5,40.2],[12.5,41.8],[10.5,43],[8.8,44.4],[7,43.6],[4,43.4],[3.2,42],[0.8,41],[-0.3,39.5],[0,38.7],[-0.8,37.6],[-2.2,36.7],[-5.6,36],[-7.4,37.2],[-8.9,37],[-9.5,37]],
  // Africa
  [[-17,21],[-16.5,24],[-13.5,27.5],[-9.8,29.8],[-9.5,32.5],[-6.5,34],[-5.9,35.8],[-2,35.1],[1,36.5],[10,37.3],[11,35.5],[10.2,34],[11.5,33],[15.3,32.3],[19,30.4],[20,32],[23,32.6],[25.2,31.6],[29,30.9],[32.3,31.3],[34.2,31.2],[34.5,29.5],[32.6,29.8],[33.5,27.5],[35.6,23.8],[37.4,18.7],[39.2,15.5],[43.2,12.4],[44.4,10.4],[51,11.8],[51.2,10.4],[48,5],[46,2],[42,-1],[40,-3.5],[39.2,-6.8],[39.5,-10],[40.5,-14.8],[37,-17.5],[35,-22],[35.5,-24],[32.6,-26],[32.4,-28.6],[29,-32],[25.6,-34],[20,-34.8],[18.3,-34],[17.8,-31],[16.4,-28.5],[15,-26.8],[14.3,-22.5],[11.7,-17.3],[12.3,-13.5],[13.6,-11],[12.2,-6],[9.3,-1.5],[9.5,1],[9.8,3.5],[8.5,4.5],[5.9,4.3],[4.5,6.3],[1.5,6.1],[-2,4.8],[-7.5,4.4],[-11.5,6.9],[-13.3,8.8],[-15,10.9],[-16.7,12.4],[-17.5,14.7],[-16.5,16.2],[-16.2,19.1],[-17,21]],
  // Australia
  [[113.5,-22],[114,-26.5],[115,-34],[118,-35],[123.5,-34],[129,-31.6],[131.5,-31.5],[135.5,-34.8],[138,-34.5],[138.5,-35.6],[140.5,-38],[143.5,-38.8],[146.3,-39],[150,-37.5],[153.2,-30],[153.2,-25.5],[150.8,-22.5],[146.3,-19],[145.3,-14.8],[142.5,-10.7],[141.5,-13],[141.5,-16.8],[140.5,-17.5],[136.5,-15.5],[135.5,-12.2],[132.5,-11.4],[130,-13],[128,-15],[126,-14],[122.2,-17.5],[121,-19.5],[117,-20.7],[113.5,-22]],
  // Greenland
  [[-73,78],[-66,80.5],[-56,82.2],[-40,83.3],[-25,82.5],[-20,80],[-18,77],[-22,72],[-22,70],[-26,68.2],[-32,68],[-40,65],[-43,60],[-48,61],[-52,64.5],[-54,67],[-55,71],[-58,75.5],[-67,76.2],[-73,78]],
  // Great Britain, Ireland, Iceland
  [[-5.7,50],[1.4,51.2],[1.7,52.7],[0.2,53.5],[-0.5,54.5],[-1.6,55.6],[-2,57.6],[-3.3,58.6],[-5,58.6],[-6.2,56.7],[-5.6,55.3],[-4.8,54.8],[-3.1,54],[-3,53.4],[-4.6,53.3],[-4.2,52.3],[-5.3,51.7],[-3.2,51.4],[-5.7,50]],
  [[-6,52.2],[-6,53.9],[-5.5,54.5],[-7.3,55.3],[-8.5,54.6],[-10,54.2],[-9.5,53],[-10.3,51.8],[-8.5,51.6],[-6,52.2]],
  [[-22.5,64],[-24,65.5],[-22,66.4],[-16,66.5],[-13.5,65],[-15,64.3],[-18.5,63.4],[-22.5,64]],
  // Japan
  [[130,31.2],[131.5,31.5],[132,33.8],[135,33.5],[136.8,34.3],[139.8,35],[140.8,35.7],[140.9,38],[142,39.5],[141.4,41.4],[140,40.5],[139.8,38.5],[137.5,37.2],[136,35.7],[133,35.5],[131,34.5],[130,33.5],[130,31.2]],
  [[140,41.5],[141.5,42.5],[143.3,42],[145.5,43.3],[144.5,44],[141.8,45.4],[141.3,43.3],[140,41.5]],
  // New Zealand
  [[172.7,-34.5],[174.5,-36.5],[175.9,-37.5],[178.5,-37.7],[177,-39.5],[175,-41.5],[174.6,-39.8],[173.8,-39],[174.5,-37],[172.7,-34.5]],
  [[172.7,-40.5],[174.3,-41.5],[173.2,-43],[171.2,-44.5],[170.6,-45.9],[169,-46.6],[166.5,-46],[168.3,-44],[170.5,-43],[172.7,-40.5]],
  // Islands of Southeast Asia and the Indian Ocean
  [[95.3,5.6],[98,4],[103.8,-1],[106,-3.2],[105.8,-5.8],[104.5,-5.9],[101.5,-3],[98.6,1.8],[95.3,5.6]],
  [[105.2,-6.8],[108,-6.3],[111,-6.5],[114.5,-7.7],[112,-8.4],[108,-7.8],[105.2,-6.8]],
  [[109,1.5],[110,-1.5],[111,-3],[114.5,-3.8],[116.5,-2.5],[118,1],[119,5],[117,7],[115.5,5],[113,3],[111,1.8],[109,1.5]],
  [[131,-1],[134,-0.8],[138,-1.6],[141,-2.6],[145,-4.5],[148,-8],[150.5,-10.6],[147.5,-10],[146,-8],[143.5,-9],[141,-9],[138.5,-8.3],[137.5,-5],[135,-4.4],[132.5,-4],[131,-1]],
  [[120,18.5],[122.3,18.5],[122,16],[124,13],[126,9],[126,6.5],[124,7],[122,7],[123,10],[121.5,13.5],[120.6,14.5],[120,18.5]],
  [[79.8,9.8],[81.8,7.5],[81.2,6.2],[80,6],[79.8,9.8]],
  [[44.3,-25],[43.3,-22],[44.4,-16.2],[47,-15.4],[49.5,-12],[50.5,-15.5],[47.2,-25],[44.3,-25]],
  // Caribbean and Newfoundland
  [[-85,21.9],[-82,23.2],[-77,22],[-74.2,20.2],[-77.7,19.9],[-81,21.6],[-85,21.9]],
  [[-74.4,19.8],[-72.8,19.9],[-69.9,19.6],[-68.4,18.6],[-71.4,17.6],[-74.4,18.4],[-74.4,19.8]],
  [[-59.3,47.6],[-55.5,51.6],[-53,49.3],[-52.7,46.8],[-56,47],[-59.3,47.6]],
];

/** Inland seas drawn over the land in the water colour. */
export const WATER_RINGS: Ring[] = [
  // Hudson Bay
  [[-95,58.5],[-92.5,57],[-87,55.5],[-82.5,55],[-82,52.5],[-79,51.5],[-78.5,56],[-77,59],[-78,62.5],[-85,63],[-88,64],[-94,61],[-95,58.5]],
  // Black Sea
  [[27.5,42],[28.5,44],[30.5,46.5],[33.5,44.5],[36.5,45.3],[39,47],[38,44.5],[41.5,41.5],[36,41.6],[31,41.1],[29,41.2],[27.5,42]],
  // Caspian Sea
  [[47,44.5],[49,46.5],[53,47],[53.5,45],[51,44],[52.7,41.7],[54,38],[53.8,37],[50.5,37],[49,38.5],[49.5,40.5],[47.5,43],[47,44.5]],
  // Baltic Sea (Gulf of Bothnia)
  [[17.8,60.5],[19.5,63.5],[22,65.5],[25,65],[21.5,63],[21.5,61],[17.8,60.5]],
];

export function ringPath(ring: Ring): string {
  return ring
    .map(([lng, lat], i) => {
      const { x, y } = projectLngLat(lng, lat);
      return `${i ? "L" : "M"}${x} ${y}`;
    })
    .join("") + "Z";
}

export type MigrationPoint = {
  placeId: string;
  name: string;
  x: number;
  y: number;
  latitude: number;
  longitude: number;
  visits: number;
  personIds: string[];
  firstYear: number | null;
  lastYear: number | null;
};

export type MigrationArc = {
  personId: string;
  personName: string;
  fromPlaceId: string;
  toPlaceId: string;
  fromYear: number | null;
  toYear: number | null;
  path: string;
};

export type UngeocodedPlace = { key: string; placeId: string | null; name: string; visits: number; personIds: string[] };

export type MigrationMap = {
  points: MigrationPoint[];
  arcs: MigrationArc[];
  ungeocoded: UngeocodedPlace[];
  peopleWithStops: number;
};

type Stop = { placeId: string | null; name: string; year: number | null; order: number };

/** A gentle quadratic curve that bows to the left of travel, so return moves do not overlap. */
export function arcPathBetween(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const bow = Math.min(60, distance * 0.25);
  const cx = (from.x + to.x) / 2 - (dy / distance) * bow;
  const cy = (from.y + to.y) / 2 + (dx / distance) * bow;
  const round = (value: number) => Math.round(value * 10) / 10;
  return `M${round(from.x)} ${round(from.y)}Q${round(cx)} ${round(cy)} ${round(to.x)} ${round(to.y)}`;
}

export function buildMigrationMap(
  snapshot: AtlasSnapshot,
  filter: { personIds?: string[] | null; fromYear?: number | null; toYear?: number | null } = {},
): MigrationMap {
  const index = indexAtlas(snapshot);
  const allowed = filter.personIds ? new Set(filter.personIds) : null;
  const inWindow = (year: number | null) =>
    year === null ? filter.fromYear == null && filter.toYear == null : (filter.fromYear == null || year >= filter.fromYear) && (filter.toYear == null || year <= filter.toYear);
  const points = new Map<string, MigrationPoint>();
  const ungeocoded = new Map<string, UngeocodedPlace>();
  const arcs: MigrationArc[] = [];
  let peopleWithStops = 0;
  const people = snapshot.people.filter((person) => !allowed || allowed.has(person.id)).sort((a, b) => a.id.localeCompare(b.id));
  for (const person of people) {
    const stops: Stop[] = [];
    const hasPersonBirthPlace = Boolean(person.birthPlaceId || person.birthPlaceName);
    const hasPersonDeathPlace = Boolean(person.deathPlaceId || person.deathPlaceName);
    if (hasPersonBirthPlace) {
      stops.push({ placeId: person.birthPlaceId, name: placeLabel(index, person.birthPlaceId, person.birthPlaceName) ?? "Unnamed place", year: person.birthYear, order: 0 });
    }
    const primaryEvents = (index.eventsByPerson.get(person.id) ?? [])
      .filter((link) => link.role === "primary" && Boolean(link.event.placeId || link.event.placeName))
      .map((link) => link.event)
      .sort((a, b) => (a.placeId ? 0 : 1) - (b.placeId ? 0 : 1) || (a.year ?? Number.POSITIVE_INFINITY) - (b.year ?? Number.POSITIVE_INFINITY) || a.id.localeCompare(b.id));
    let addedEventBirth = false;
    let addedEventDeath = false;
    for (const event of primaryEvents) {
      if (event.type === "birth") {
        if (hasPersonBirthPlace || addedEventBirth) continue;
        addedEventBirth = true;
        stops.push({ placeId: event.placeId, name: placeLabel(index, event.placeId, event.placeName) ?? "Unnamed place", year: event.year ?? person.birthYear, order: 0 });
        continue;
      }
      if (event.type === "death") {
        if (hasPersonDeathPlace || addedEventDeath) continue;
        addedEventDeath = true;
        stops.push({ placeId: event.placeId, name: placeLabel(index, event.placeId, event.placeName) ?? "Unnamed place", year: event.year ?? person.deathYear, order: 2 });
        continue;
      }
      stops.push({ placeId: event.placeId, name: placeLabel(index, event.placeId, event.placeName) ?? "Unnamed place", year: event.year, order: 1 });
    }
    if (hasPersonDeathPlace) {
      stops.push({ placeId: person.deathPlaceId, name: placeLabel(index, person.deathPlaceId, person.deathPlaceName) ?? "Unnamed place", year: person.deathYear, order: 2 });
    }
    const visible = stops
      .filter((stop) => inWindow(stop.year))
      .sort((a, b) => (a.year ?? (a.order === 0 ? -Infinity : Infinity)) - (b.year ?? (b.order === 0 ? -Infinity : Infinity)) || a.order - b.order);
    if (!visible.length) continue;
    peopleWithStops += 1;
    let previous: MigrationPoint | null = null;
    let previousYear: number | null = null;
    for (const stop of visible) {
      const place = stop.placeId ? index.places.get(stop.placeId) : undefined;
      if (!place || place.latitude === null || place.longitude === null) {
        const key = stop.placeId ?? `name:${stop.name.toLowerCase()}`;
        const row = ungeocoded.get(key) ?? { key, placeId: stop.placeId, name: stop.name, visits: 0, personIds: [] };
        row.visits += 1;
        if (!row.personIds.includes(person.id)) row.personIds.push(person.id);
        ungeocoded.set(key, row);
        continue;
      }
      let point = points.get(place.id);
      if (!point) {
        const { x, y } = projectLngLat(place.longitude, place.latitude);
        point = { placeId: place.id, name: place.fullName, x, y, latitude: place.latitude, longitude: place.longitude, visits: 0, personIds: [], firstYear: null, lastYear: null };
        points.set(place.id, point);
      }
      point.visits += 1;
      if (!point.personIds.includes(person.id)) point.personIds.push(person.id);
      if (stop.year !== null) {
        point.firstYear = point.firstYear === null ? stop.year : Math.min(point.firstYear, stop.year);
        point.lastYear = point.lastYear === null ? stop.year : Math.max(point.lastYear, stop.year);
      }
      if (previous && previous.placeId !== point.placeId) {
        arcs.push({
          personId: person.id,
          personName: personName(person),
          fromPlaceId: previous.placeId,
          toPlaceId: point.placeId,
          fromYear: previousYear,
          toYear: stop.year,
          path: arcPathBetween(previous, point),
        });
      }
      previous = point;
      previousYear = stop.year;
    }
  }
  return {
    points: [...points.values()].sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name)),
    arcs,
    ungeocoded: [...ungeocoded.values()].sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name)),
    peopleWithStops,
  };
}
