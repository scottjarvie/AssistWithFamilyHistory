/**
 * Equirectangular projection and regional view boxes for the Atlas map.
 * The migration builder orders a person's dated, geocoded stops
 * and draws arcs between moves.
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

export function presetViewBox(preset: MapPreset): { x: number; y: number; width: number; height: number } {
  const bounds = PRESET_BOUNDS[preset];
  const topLeft = projectLngLat(bounds.west, bounds.north);
  const bottomRight = projectLngLat(bounds.east, bounds.south);
  return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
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
