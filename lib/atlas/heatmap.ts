/**
 * Client-side geographic heat map, event-category density, and country/region
 * origin aggregator over an allowlisted AtlasSnapshot.
 *
 * Privacy: runs 100% client-side with zero network calls and reads only the
 * server-projected AtlasSnapshot allowlist (never private notes, storage IDs,
 * or raw provider URLs). Un-geocoded text places are ALWAYS preserved in
 * country and region origin totals so nothing is silently dropped.
 */
import { indexAtlas, personName, placeLabel, type AtlasIndex } from "./graph";
import type { AtlasPerson, AtlasPlace, AtlasSnapshot } from "./types";
import { mercatorArcPath, projectMercator } from "./worldMap";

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

export type ParsedPlaceRegion = {
  /** Top-level country (e.g., "United States", "United Kingdom", "Germany"). */
  country: string;
  /** Most meaningful origin region (e.g., "Utah", "England", "Scotland", "Germany"). */
  region: string;
  /** Canonical country name matching worldMap.ts polygons, if recognized. */
  mapCountry: string | null;
  /** Canonical U.S. state name matching usStates polygons, if in the U.S. */
  mapUsState: string | null;
};

const US_STATES: readonly [string, string[]][] = [
  ["Alabama", ["al", "ala", "ala."]],
  ["Alaska", ["ak"]],
  ["Arizona", ["az", "ariz", "ariz."]],
  ["Arkansas", ["ar", "ark", "ark."]],
  ["California", ["ca", "calif", "calif.", "cal", "cal."]],
  ["Colorado", ["co", "colo", "colo."]],
  ["Connecticut", ["ct", "conn", "conn."]],
  ["Delaware", ["de", "del", "del."]],
  ["District of Columbia", ["dc", "d.c.", "washington d.c.", "washington, d.c."]],
  ["Florida", ["fl", "fla", "fla."]],
  ["Georgia", ["ga", "ga."]],
  ["Hawaii", ["hi"]],
  ["Idaho", ["id", "ida", "ida."]],
  ["Illinois", ["il", "ill", "ill."]],
  ["Indiana", ["in", "ind", "ind."]],
  ["Iowa", ["ia"]],
  ["Kansas", ["ks", "kan", "kan.", "kans", "kans."]],
  ["Kentucky", ["ky", "ky."]],
  ["Louisiana", ["la", "la."]],
  ["Maine", ["me"]],
  ["Maryland", ["md", "md."]],
  ["Massachusetts", ["ma", "mass", "mass."]],
  ["Michigan", ["mi", "mich", "mich."]],
  ["Minnesota", ["mn", "minn", "minn."]],
  ["Mississippi", ["ms", "miss", "miss."]],
  ["Missouri", ["mo", "mo."]],
  ["Montana", ["mt", "mont", "mont."]],
  ["Nebraska", ["ne", "neb", "neb.", "nebr", "nebr."]],
  ["Nevada", ["nv", "nev", "nev."]],
  ["New Hampshire", ["nh", "n.h."]],
  ["New Jersey", ["nj", "n.j."]],
  ["New Mexico", ["nm", "n.m."]],
  ["New York", ["ny", "n.y."]],
  ["North Carolina", ["nc", "n.c."]],
  ["North Dakota", ["nd", "n.d."]],
  ["Ohio", ["oh"]],
  ["Oklahoma", ["ok", "okla", "okla."]],
  ["Oregon", ["or", "ore", "ore.", "oreg", "oreg."]],
  ["Pennsylvania", ["pa", "pa.", "penn", "penn.", "penna", "penna."]],
  ["Rhode Island", ["ri", "r.i."]],
  ["South Carolina", ["sc", "s.c."]],
  ["South Dakota", ["sd", "s.d."]],
  ["Tennessee", ["tn", "tenn", "tenn."]],
  ["Texas", ["tx", "tex", "tex."]],
  ["Utah", ["ut", "utah territory"]],
  ["Vermont", ["vt", "vt."]],
  ["Virginia", ["va", "va."]],
  ["Washington", ["wa", "wash", "wash."]],
  ["West Virginia", ["wv", "w.va.", "w. va."]],
  ["Wisconsin", ["wi", "wis", "wis.", "wisc", "wisc."]],
  ["Wyoming", ["wy", "wyo", "wyo."]],
];

const US_STATE_LOOKUP = new Map<string, string>();
for (const [canonical, aliases] of US_STATES) {
  US_STATE_LOOKUP.set(canonical.toLowerCase(), canonical);
  US_STATE_LOOKUP.set(`${canonical.toLowerCase()} territory`, canonical);
  for (const alias of aliases) US_STATE_LOOKUP.set(alias.toLowerCase(), canonical);
}

const UK_NATION_LOOKUP = new Map<string, string>([
  ["england", "England"],
  ["scotland", "Scotland"],
  ["wales", "Wales"],
  ["northern ireland", "Northern Ireland"],
]);

const CANADIAN_PROVINCES = new Map<string, string>([
  ["ontario", "Ontario"],
  ["quebec", "Quebec"],
  ["québec", "Quebec"],
  ["nova scotia", "Nova Scotia"],
  ["new brunswick", "New Brunswick"],
  ["british columbia", "British Columbia"],
  ["alberta", "Alberta"],
  ["saskatchewan", "Saskatchewan"],
  ["manitoba", "Manitoba"],
  ["prince edward island", "Prince Edward Island"],
  ["newfoundland", "Newfoundland and Labrador"],
  ["newfoundland and labrador", "Newfoundland and Labrador"],
  ["yukon", "Yukon"],
  ["northwest territories", "Northwest Territories"],
]);

const COUNTRY_ALIASES = new Map<string, string>([
  ["usa", "United States"],
  ["us", "United States"],
  ["u.s.", "United States"],
  ["u.s.a.", "United States"],
  ["united states", "United States"],
  ["united states of america", "United States"],
  ["america", "United States"],
  ["uk", "United Kingdom"],
  ["u.k.", "United Kingdom"],
  ["united kingdom", "United Kingdom"],
  ["great britain", "United Kingdom"],
  ["britain", "United Kingdom"],
  ["canada", "Canada"],
  ["mexico", "Mexico"],
  ["méxico", "Mexico"],
  ["ireland", "Ireland"],
  ["éire", "Ireland"],
  ["republic of ireland", "Ireland"],
  ["germany", "Germany"],
  ["deutschland", "Germany"],
  ["prussia", "Germany"],
  ["bavaria", "Germany"],
  ["france", "France"],
  ["italy", "Italy"],
  ["italia", "Italy"],
  ["spain", "Spain"],
  ["españa", "Spain"],
  ["portugal", "Portugal"],
  ["sweden", "Sweden"],
  ["sverige", "Sweden"],
  ["norway", "Norway"],
  ["norge", "Norway"],
  ["denmark", "Denmark"],
  ["danmark", "Denmark"],
  ["finland", "Finland"],
  ["suomi", "Finland"],
  ["iceland", "Iceland"],
  ["netherlands", "Netherlands"],
  ["the netherlands", "Netherlands"],
  ["holland", "Netherlands"],
  ["nederland", "Netherlands"],
  ["belgium", "Belgium"],
  ["switzerland", "Switzerland"],
  ["schweiz", "Switzerland"],
  ["suisse", "Switzerland"],
  ["austria", "Austria"],
  ["österreich", "Austria"],
  ["poland", "Poland"],
  ["polska", "Poland"],
  ["czech republic", "Czech Republic"],
  ["czechia", "Czech Republic"],
  ["bohemia", "Czech Republic"],
  ["russia", "Russia"],
  ["ukraine", "Ukraine"],
  ["australia", "Australia"],
  ["new zealand", "New Zealand"],
  ["south africa", "South Africa"],
  ["japan", "Japan"],
  ["china", "China"],
  ["india", "India"],
  ["brazil", "Brazil"],
  ["argentina", "Argentina"],
  ["chile", "Chile"],
  ["greece", "Greece"],
  ["hungary", "Hungary"],
  ["romania", "Romania"],
  ["slovakia", "Slovakia"],
  ["slovenia", "Slovenia"],
  ["croatia", "Croatia"],
  ["serbia", "Serbia"],
  ["lithuania", "Lithuania"],
  ["latvia", "Latvia"],
  ["estonia", "Estonia"],
  ["belarus", "Belarus"],
  ["turkey", "Turkey"],
  ["israel", "Israel"],
  ["egypt", "Egypt"],
  ["philippines", "Philippines"],
  ["south korea", "South Korea"],
  ["korea", "South Korea"],
  ["vietnam", "Vietnam"],
  ["thailand", "Thailand"],
  ["indonesia", "Indonesia"],
  ["cuba", "Cuba"],
  ["jamaica", "Jamaica"],
  ["peru", "Peru"],
  ["colombia", "Colombia"],
  ["venezuela", "Venezuela"],
]);

/** Build the full comma-separated hierarchy from a catalogued place + its parents. */
function resolveFullPlaceText(index: AtlasIndex, placeId: string | null, fallbackName: string | null): string {
  const parts: string[] = [];
  if (placeId) {
    const visited = new Set<string>();
    let cursor: AtlasPlace | undefined = index.places.get(placeId);
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      const segment = cursor.fullName || cursor.name;
      if (segment) parts.push(segment);
      cursor = cursor.parentId ? index.places.get(cursor.parentId) : undefined;
    }
  }
  if (!parts.length && fallbackName) parts.push(fallbackName);
  return parts.join(", ");
}

/**
 * Parse a free-text or hierarchical place name into normalized Country +
 * State/Region buckets suitable for origin rankings and map polygon matching.
 */
export function parsePlaceRegion(placeText: string | null | undefined): ParsedPlaceRegion {
  if (!placeText || !placeText.trim()) {
    return { country: "Unknown", region: "Unknown", mapCountry: null, mapUsState: null };
  }
  const tokens = placeText
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!tokens.length) {
    return { country: "Unknown", region: "Unknown", mapCountry: null, mapUsState: null };
  }

  // Scan from most-general (right) to most-specific (left) for recognized countries/subdivisions.
  const lastLower = tokens[tokens.length - 1].toLowerCase();
  const secondLastLower = tokens.length >= 2 ? tokens[tokens.length - 2].toLowerCase() : null;

  // 1. Check UK constituent nation explicitly (e.g. "Beaminster, Dorset, England" or "Leeds, England, United Kingdom").
  for (let i = tokens.length - 1; i >= 0; i--) {
    const ukNation = UK_NATION_LOOKUP.get(tokens[i].toLowerCase());
    if (ukNation) {
      return { country: "United Kingdom", region: ukNation, mapCountry: "United Kingdom", mapUsState: null };
    }
  }

  // 2. Check explicit U.S. country tail + state, or U.S. state directly at the tail (e.g. "Cache, Utah", "Provo, UT").
  const lastCountry = COUNTRY_ALIASES.get(lastLower) ?? null;
  if (lastCountry === "United States") {
    for (let i = tokens.length - 2; i >= 0; i--) {
      const state = US_STATE_LOOKUP.get(tokens[i].toLowerCase());
      if (state) {
        return { country: "United States", region: state, mapCountry: "United States", mapUsState: state };
      }
    }
    return { country: "United States", region: "United States", mapCountry: "United States", mapUsState: null };
  }

  // Avoid mistaking "Georgia" (country) when alone, or 2-letter codes like "IN"/"OR"/"ME" unless preceded by a town.
  const directState = US_STATE_LOOKUP.get(lastLower);
  if (directState && !(lastLower === "georgia" && tokens.length === 1) && (lastLower.length > 2 || tokens.length >= 2)) {
    return { country: "United States", region: directState, mapCountry: "United States", mapUsState: directState };
  }

  // 3. Check Canada + Canadian provinces.
  if (lastCountry === "Canada") {
    for (let i = tokens.length - 2; i >= 0; i--) {
      const prov = CANADIAN_PROVINCES.get(tokens[i].toLowerCase());
      if (prov) {
        return { country: "Canada", region: prov, mapCountry: "Canada", mapUsState: null };
      }
    }
    return { country: "Canada", region: "Canada", mapCountry: "Canada", mapUsState: null };
  }
  const directProv = CANADIAN_PROVINCES.get(lastLower);
  if (directProv) {
    return { country: "Canada", region: directProv, mapCountry: "Canada", mapUsState: null };
  }

  // 4. Recognized country at the tail (e.g. "Germany", "Ireland", "Sweden", "United Kingdom").
  if (lastCountry) {
    return { country: lastCountry, region: lastCountry, mapCountry: lastCountry, mapUsState: null };
  }

  // 5. Fallback: check second-to-last token in case of trailing postal/note text.
  if (secondLastLower) {
    const prevCountry = COUNTRY_ALIASES.get(secondLastLower);
    if (prevCountry) {
      return { country: prevCountry, region: prevCountry, mapCountry: prevCountry, mapUsState: null };
    }
    const prevState = US_STATE_LOOKUP.get(secondLastLower);
    if (prevState && secondLastLower.length > 2) {
      return { country: "United States", region: prevState, mapCountry: "United States", mapUsState: prevState };
    }
  }

  // 6. Unclassified free-text place (e.g. "Unmapped Parish"): preserve honestly under its own label!
  const fallback = tokens[tokens.length - 1];
  return { country: fallback, region: fallback, mapCountry: null, mapUsState: null };
}

export type OccurrenceCategory = Exclude<HeatmapLayer, "all"> | "other";

export function classifyEventCategory(eventType: string): OccurrenceCategory {
  const normalized = eventType.trim().toLowerCase();
  if (normalized === "birth" || normalized === "baptism" || normalized === "christening") return "birth";
  if (normalized === "death") return "death";
  if (normalized === "burial" || normalized === "funeral" || normalized === "cremation") return "burial";
  if (
    normalized === "residence" ||
    normalized === "census" ||
    normalized === "immigration" ||
    normalized === "emigration" ||
    normalized === "naturalization" ||
    normalized === "land_record"
  ) {
    return "residence";
  }
  if (normalized === "marriage" || normalized === "engagement") return "marriage";
  return "other";
}

export type HeatmapEventRef = {
  label: string;
  category: OccurrenceCategory;
  year: number | null;
};

export type HeatmapPersonEntry = {
  id: string;
  name: string;
  living: boolean;
  events: HeatmapEventRef[];
};

export type HeatmapHotspot = {
  placeId: string;
  name: string;
  country: string;
  region: string;
  mapCountry: string | null;
  mapUsState: string | null;
  latitude: number;
  longitude: number;
  x: number;
  y: number;
  count: number;
  personCount: number;
  /** Kernel-smoothed spatial heat intensity in [0.15, 1]. */
  intensity: number;
  bucket: HeatmapDensityBucket;
  firstYear: number | null;
  lastYear: number | null;
  layerCounts: Record<Exclude<HeatmapLayer, "all">, number>;
  people: HeatmapPersonEntry[];
};

export type HeatmapUngeocodedPlace = {
  key: string;
  placeId: string | null;
  name: string;
  country: string;
  region: string;
  count: number;
  personIds: string[];
  people: HeatmapPersonEntry[];
  firstYear: number | null;
  lastYear: number | null;
};

export type HeatmapRegionSummary = {
  name: string;
  country: string;
  mapCountry: string | null;
  mapUsState: string | null;
  count: number;
  geocodedCount: number;
  ungeocodedCount: number;
  personCount: number;
  intensity: number;
  bucket: HeatmapDensityBucket;
};

export type HeatmapMigrationArc = {
  personId: string;
  personName: string;
  fromPlaceId: string;
  toPlaceId: string;
  fromYear: number | null;
  toYear: number | null;
  path: string;
};

export type AtlasHeatmapFilter = {
  personIds?: string[] | null;
  includeProposed?: boolean;
  layer?: HeatmapLayer;
  fromYear?: number | null;
  toYear?: number | null;
  /** Optional filter matching either a region (e.g. "Utah", "England") or country (e.g. "United States"). */
  regionFilter?: string | null;
  /** When true, living people (and livingStatusUnknown) are omitted from all results. */
  excludeLiving?: boolean;
};

export type AtlasHeatmapResult = {
  layer: HeatmapLayer;
  hotspots: HeatmapHotspot[];
  ungeocoded: HeatmapUngeocodedPlace[];
  regions: HeatmapRegionSummary[];
  countries: HeatmapRegionSummary[];
  arcs: HeatmapMigrationArc[];
  layerCounts: Record<HeatmapLayer, number>;
  /** Choropleth heat intensity by canonical country name (includes ungeocoded!). */
  countryHeat: Record<string, { count: number; geocodedCount: number; ungeocodedCount: number; intensity: number; bucket: HeatmapDensityBucket }>;
  /** Choropleth heat intensity by canonical US state name (includes ungeocoded!). */
  usStateHeat: Record<string, { count: number; geocodedCount: number; ungeocodedCount: number; intensity: number; bucket: HeatmapDensityBucket }>;
  totalEvents: number;
  geocodedEvents: number;
  ungeocodedEvents: number;
  peopleWithEvents: number;
  /** Observed year bounds across all scoped stops (before era filter) for slider limits. */
  yearBounds: { minYear: number; maxYear: number } | null;
};

type RawStop = {
  person: AtlasPerson;
  category: OccurrenceCategory;
  eventLabel: string;
  year: number | null;
  order: number;
  placeId: string | null;
  placeName: string;
  parsed: ParsedPlaceRegion;
  latitude: number | null;
  longitude: number | null;
};

export function classifyDensityBucket(intensity: number): HeatmapDensityBucket {
  if (intensity >= 0.82) return "peak";
  if (intensity >= 0.56) return "high";
  if (intensity >= 0.32) return "medium";
  return "low";
}

function matchesLayer(category: OccurrenceCategory, layer: HeatmapLayer): boolean {
  if (layer === "all") return true;
  return category === layer;
}

function matchesRegion(parsed: ParsedPlaceRegion, regionFilter: string | null | undefined): boolean {
  if (!regionFilter) return true;
  const target = regionFilter.trim().toLowerCase();
  if (!target) return true;
  return parsed.region.toLowerCase() === target || parsed.country.toLowerCase() === target;
}

function emptyLayerCounts(): Record<Exclude<HeatmapLayer, "all">, number> {
  return { birth: 0, death: 0, burial: 0, residence: 0, marriage: 0 };
}

function collectPersonStops(index: AtlasIndex, person: AtlasPerson): RawStop[] {
  const stops: RawStop[] = [];
  const makeStop = (
    category: OccurrenceCategory,
    eventLabel: string,
    placeId: string | null,
    placeNameRaw: string | null,
    year: number | null,
    order: number,
  ): RawStop | null => {
    const label = placeLabel(index, placeId, placeNameRaw);
    if (!label) return null;
    const place = placeId ? index.places.get(placeId) : undefined;
    const fullHierarchy = resolveFullPlaceText(index, placeId, label);
    const parsed = parsePlaceRegion(fullHierarchy || label);
    return {
      person,
      category,
      eventLabel,
      year,
      order,
      placeId,
      placeName: label,
      parsed,
      latitude: place?.latitude ?? null,
      longitude: place?.longitude ?? null,
    };
  };

  const hasPersonBirthPlace = Boolean(person.birthPlaceId || person.birthPlaceName);
  const hasPersonDeathPlace = Boolean(person.deathPlaceId || person.deathPlaceName);

  if (hasPersonBirthPlace) {
    const s = makeStop("birth", "Birth", person.birthPlaceId, person.birthPlaceName, person.birthYear, 0);
    if (s) stops.push(s);
  }

  const primaryEvents = (index.eventsByPerson.get(person.id) ?? [])
    .filter((link) => link.role === "primary" && Boolean(link.event.placeId || link.event.placeName))
    .map((link) => link.event)
    .sort(
      (a, b) =>
        (a.placeId ? 0 : 1) - (b.placeId ? 0 : 1) ||
        (a.year ?? Number.POSITIVE_INFINITY) - (b.year ?? Number.POSITIVE_INFINITY) ||
        a.id.localeCompare(b.id),
    );

  let addedEventBirth = false;
  let addedEventDeath = false;
  const seenMarriageKeys = new Set<string>();

  for (const event of primaryEvents) {
    const category = classifyEventCategory(event.type);
    if (event.type === "birth") {
      if (hasPersonBirthPlace || addedEventBirth) continue;
      addedEventBirth = true;
      const s = makeStop("birth", event.label || "Birth", event.placeId, event.placeName, event.year ?? person.birthYear, 0);
      if (s) stops.push(s);
      continue;
    }
    if ((event.type === "baptism" || event.type === "christening") && (hasPersonBirthPlace || addedEventBirth)) {
      // Avoid double-counting christening as a second "birth" in the same town; keep if distinct place.
      const label = placeLabel(index, event.placeId, event.placeName)?.toLowerCase();
      const birthLabel = placeLabel(index, person.birthPlaceId, person.birthPlaceName)?.toLowerCase();
      if (label && birthLabel && label === birthLabel) continue;
    }
    if (event.type === "death") {
      if (hasPersonDeathPlace || addedEventDeath) continue;
      addedEventDeath = true;
      const s = makeStop("death", event.label || "Death", event.placeId, event.placeName, event.year ?? person.deathYear, 2);
      if (s) stops.push(s);
      continue;
    }
    const order = category === "burial" ? 3 : 1;
    const s = makeStop(category, event.label || event.type, event.placeId, event.placeName, event.year, order);
    if (s) {
      if (category === "marriage") {
        seenMarriageKeys.add(`${s.placeId ?? s.placeName.toLowerCase()}|${s.year ?? ""}`);
      }
      stops.push(s);
    }
  }

  // Include Couple relationship marriage facts (respecting index.includeProposed via index.spouses!).
  for (const spouseLink of index.spouses.get(person.id) ?? []) {
    for (const fact of spouseLink.facts) {
      if (!fact.placeId && !fact.placeName) continue;
      const factType = fact.type.trim().toLowerCase();
      if (!factType.includes("marriage") && !factType.includes("marry")) continue;
      const label = placeLabel(index, fact.placeId, fact.placeName);
      if (!label) continue;
      const dedupeKey = `${fact.placeId ?? label.toLowerCase()}|${fact.year ?? ""}`;
      if (seenMarriageKeys.has(dedupeKey)) continue;
      seenMarriageKeys.add(dedupeKey);
      const s = makeStop("marriage", "Marriage", fact.placeId, fact.placeName, fact.year, 1);
      if (s) stops.push(s);
    }
  }

  if (hasPersonDeathPlace) {
    const s = makeStop("death", "Death", person.deathPlaceId, person.deathPlaceName, person.deathYear, 2);
    if (s) stops.push(s);
  }

  return stops;
}

/**
 * Spatial Gaussian kernel density accumulation over projected Mercator points.
 * Nearby hotspots reinforce each other so dense clusters rise into hotter bands.
 */
function applyKernelDensity(hotspots: HeatmapHotspot[], sigma = 18): void {
  if (!hotspots.length) return;
  const twoSigmaSq = 2 * sigma * sigma;
  const scores = hotspots.map((a) => {
    let acc = 0;
    for (const b of hotspots) {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > twoSigmaSq * 6) continue;
      acc += b.count * Math.exp(-distSq / twoSigmaSq);
    }
    return acc;
  });
  const maxScore = scores.reduce((m, v) => Math.max(m, v), 1);
  for (let i = 0; i < hotspots.length; i++) {
    const normalized = maxScore > 0 ? scores[i] / maxScore : 0;
    const intensity = Math.round(Math.max(0.15, Math.min(1, normalized)) * 1000) / 1000;
    hotspots[i].intensity = intensity;
    hotspots[i].bucket = classifyDensityBucket(intensity);
  }
}

function summarizeRegions(
  stops: RawStop[],
  keyFn: (stop: RawStop) => { key: string; name: string; country: string; mapCountry: string | null; mapUsState: string | null },
): HeatmapRegionSummary[] {
  const map = new Map<
    string,
    {
      name: string;
      country: string;
      mapCountry: string | null;
      mapUsState: string | null;
      count: number;
      geocodedCount: number;
      ungeocodedCount: number;
      people: Set<string>;
    }
  >();

  for (const stop of stops) {
    const meta = keyFn(stop);
    let row = map.get(meta.key);
    if (!row) {
      row = {
        name: meta.name,
        country: meta.country,
        mapCountry: meta.mapCountry,
        mapUsState: meta.mapUsState,
        count: 0,
        geocodedCount: 0,
        ungeocodedCount: 0,
        people: new Set(),
      };
      map.set(meta.key, row);
    }
    row.count += 1;
    if (stop.latitude !== null && stop.longitude !== null) row.geocodedCount += 1;
    else row.ungeocodedCount += 1;
    row.people.add(stop.person.id);
  }

  const rows = [...map.values()];
  const maxCount = rows.reduce((m, r) => Math.max(m, r.count), 1);
  return rows
    .map((r) => {
      const intensity = Math.round(Math.max(0.15, r.count / maxCount) * 1000) / 1000;
      return {
        name: r.name,
        country: r.country,
        mapCountry: r.mapCountry,
        mapUsState: r.mapUsState,
        count: r.count,
        geocodedCount: r.geocodedCount,
        ungeocodedCount: r.ungeocodedCount,
        personCount: r.people.size,
        intensity,
        bucket: classifyDensityBucket(intensity),
      };
    })
    .sort((a, b) => b.count - a.count || b.personCount - a.personCount || a.name.localeCompare(b.name));
}

export function buildAtlasHeatmap(snapshot: AtlasSnapshot, filter: AtlasHeatmapFilter = {}): AtlasHeatmapResult {
  const includeProposed = filter.includeProposed === true;
  const layer: HeatmapLayer = filter.layer ?? "all";
  const index = indexAtlas(snapshot, includeProposed);
  const allowed = filter.personIds ? new Set(filter.personIds) : null;
  const hasYearFilter = filter.fromYear != null || filter.toYear != null;

  const inWindow = (year: number | null) => {
    if (!hasYearFilter) return true;
    if (year === null) return false;
    if (filter.fromYear != null && year < filter.fromYear) return false;
    if (filter.toYear != null && year > filter.toYear) return false;
    return true;
  };

  const people = snapshot.people
    .filter((person) => (!allowed || allowed.has(person.id)) && (!filter.excludeLiving || !person.living))
    .sort((a, b) => a.id.localeCompare(b.id));

  let minYear = Infinity;
  let maxYear = -Infinity;
  const allWindowStops: RawStop[] = [];
  const stopsByPerson = new Map<string, RawStop[]>();

  for (const person of people) {
    const rawStops = collectPersonStops(index, person);
    for (const stop of rawStops) {
      if (stop.year !== null) {
        if (stop.year < minYear) minYear = stop.year;
        if (stop.year > maxYear) maxYear = stop.year;
      }
    }
    const windowed = rawStops.filter((stop) => inWindow(stop.year));
    if (windowed.length) {
      stopsByPerson.set(person.id, windowed);
      for (const stop of windowed) allWindowStops.push(stop);
    }
  }

  // Layer counts respect person scope, year window, and region filter so tab badges stay accurate.
  const layerCounts: Record<HeatmapLayer, number> = {
    all: 0,
    birth: 0,
    death: 0,
    burial: 0,
    residence: 0,
    marriage: 0,
  };
  for (const stop of allWindowStops) {
    if (!matchesRegion(stop.parsed, filter.regionFilter)) continue;
    layerCounts.all += 1;
    if (stop.category !== "other") layerCounts[stop.category] += 1;
  }

  // Layer-filtered stops (before regionFilter) drive the ranked Regions & Countries summary + choropleth.
  const layerStops = allWindowStops.filter((stop) => matchesLayer(stop.category, layer));
  const regions = summarizeRegions(layerStops, (stop) => ({
    key: `region:${stop.parsed.region.toLowerCase()}`,
    name: stop.parsed.region,
    country: stop.parsed.country,
    mapCountry: stop.parsed.mapCountry,
    mapUsState: stop.parsed.mapUsState,
  }));
  const countries = summarizeRegions(layerStops, (stop) => ({
    key: `country:${stop.parsed.country.toLowerCase()}`,
    name: stop.parsed.country,
    country: stop.parsed.country,
    mapCountry: stop.parsed.mapCountry,
    mapUsState: null,
  }));

  const countryHeat: AtlasHeatmapResult["countryHeat"] = {};
  for (const row of countries) {
    if (!row.mapCountry) continue;
    countryHeat[row.mapCountry] = {
      count: row.count,
      geocodedCount: row.geocodedCount,
      ungeocodedCount: row.ungeocodedCount,
      intensity: row.intensity,
      bucket: row.bucket,
    };
  }
  const usStateHeat: AtlasHeatmapResult["usStateHeat"] = {};
  for (const row of regions) {
    if (!row.mapUsState) continue;
    usStateHeat[row.mapUsState] = {
      count: row.count,
      geocodedCount: row.geocodedCount,
      ungeocodedCount: row.ungeocodedCount,
      intensity: row.intensity,
      bucket: row.bucket,
    };
  }

  // Active stops after both layer and optional regionFilter.
  const activeStops = layerStops.filter((stop) => matchesRegion(stop.parsed, filter.regionFilter));

  const hotspotMap = new Map<string, { hotspot: HeatmapHotspot; peopleById: Map<string, HeatmapPersonEntry> }>();
  const ungeocodedMap = new Map<string, { place: HeatmapUngeocodedPlace; peopleById: Map<string, HeatmapPersonEntry> }>();
  const activePeopleIds = new Set<string>();
  let geocodedEvents = 0;
  let ungeocodedEvents = 0;

  for (const stop of activeStops) {
    activePeopleIds.add(stop.person.id);
    const eventRef: HeatmapEventRef = { label: stop.eventLabel, category: stop.category, year: stop.year };

    if (stop.placeId && stop.latitude !== null && stop.longitude !== null) {
      geocodedEvents += 1;
      let entry = hotspotMap.get(stop.placeId);
      if (!entry) {
        const projected = projectMercator(stop.longitude, stop.latitude);
        entry = {
          hotspot: {
            placeId: stop.placeId,
            name: stop.placeName,
            country: stop.parsed.country,
            region: stop.parsed.region,
            mapCountry: stop.parsed.mapCountry,
            mapUsState: stop.parsed.mapUsState,
            latitude: stop.latitude,
            longitude: stop.longitude,
            x: projected.x,
            y: projected.y,
            count: 0,
            personCount: 0,
            intensity: 0,
            bucket: "low",
            firstYear: null,
            lastYear: null,
            layerCounts: emptyLayerCounts(),
            people: [],
          },
          peopleById: new Map(),
        };
        hotspotMap.set(stop.placeId, entry);
      }
      entry.hotspot.count += 1;
      if (stop.category !== "other") entry.hotspot.layerCounts[stop.category] += 1;
      if (stop.year !== null) {
        entry.hotspot.firstYear = entry.hotspot.firstYear === null ? stop.year : Math.min(entry.hotspot.firstYear, stop.year);
        entry.hotspot.lastYear = entry.hotspot.lastYear === null ? stop.year : Math.max(entry.hotspot.lastYear, stop.year);
      }
      let pEntry = entry.peopleById.get(stop.person.id);
      if (!pEntry) {
        pEntry = { id: stop.person.id, name: personName(stop.person), living: stop.person.living, events: [] };
        entry.peopleById.set(stop.person.id, pEntry);
      }
      pEntry.events.push(eventRef);
    } else {
      ungeocodedEvents += 1;
      const key = stop.placeId ?? `name:${stop.placeName.toLowerCase()}`;
      let entry = ungeocodedMap.get(key);
      if (!entry) {
        entry = {
          place: {
            key,
            placeId: stop.placeId,
            name: stop.placeName,
            country: stop.parsed.country,
            region: stop.parsed.region,
            count: 0,
            personIds: [],
            people: [],
            firstYear: null,
            lastYear: null,
          },
          peopleById: new Map(),
        };
        ungeocodedMap.set(key, entry);
      }
      entry.place.count += 1;
      if (!entry.place.personIds.includes(stop.person.id)) entry.place.personIds.push(stop.person.id);
      if (stop.year !== null) {
        entry.place.firstYear = entry.place.firstYear === null ? stop.year : Math.min(entry.place.firstYear, stop.year);
        entry.place.lastYear = entry.place.lastYear === null ? stop.year : Math.max(entry.place.lastYear, stop.year);
      }
      let pEntry = entry.peopleById.get(stop.person.id);
      if (!pEntry) {
        pEntry = { id: stop.person.id, name: personName(stop.person), living: stop.person.living, events: [] };
        entry.peopleById.set(stop.person.id, pEntry);
      }
      pEntry.events.push(eventRef);
    }
  }

  const hotspots: HeatmapHotspot[] = [];
  for (const { hotspot, peopleById } of hotspotMap.values()) {
    hotspot.people = [...peopleById.values()].sort((a, b) => a.name.localeCompare(b.name));
    hotspot.personCount = hotspot.people.length;
    hotspots.push(hotspot);
  }
  applyKernelDensity(hotspots);
  hotspots.sort((a, b) => b.count - a.count || b.intensity - a.intensity || a.name.localeCompare(b.name));

  const ungeocoded: HeatmapUngeocodedPlace[] = [];
  for (const { place, peopleById } of ungeocodedMap.values()) {
    place.people = [...peopleById.values()].sort((a, b) => a.name.localeCompare(b.name));
    ungeocoded.push(place);
  }
  ungeocoded.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  // Build chronological migration arcs across geocoded stops in Mercator space.
  const arcs: HeatmapMigrationArc[] = [];
  for (const person of people) {
    const personStops = (stopsByPerson.get(person.id) ?? [])
      .filter((stop) => stop.placeId && stop.latitude !== null && stop.longitude !== null)
      .sort(
        (a, b) =>
          (a.year ?? (a.order === 0 ? -Infinity : Infinity)) - (b.year ?? (b.order === 0 ? -Infinity : Infinity)) ||
          a.order - b.order,
      );
    let prev: { placeId: string; x: number; y: number; year: number | null; parsed: ParsedPlaceRegion } | null = null;
    for (const stop of personStops) {
      const projected = projectMercator(stop.longitude!, stop.latitude!);
      if (prev && prev.placeId !== stop.placeId) {
        if (matchesRegion(prev.parsed, filter.regionFilter) || matchesRegion(stop.parsed, filter.regionFilter)) {
          arcs.push({
            personId: person.id,
            personName: personName(person),
            fromPlaceId: prev.placeId,
            toPlaceId: stop.placeId!,
            fromYear: prev.year,
            toYear: stop.year,
            path: mercatorArcPath(prev, projected),
          });
        }
      }
      prev = { placeId: stop.placeId!, x: projected.x, y: projected.y, year: stop.year, parsed: stop.parsed };
    }
  }

  return {
    layer,
    hotspots,
    ungeocoded,
    regions,
    countries,
    arcs,
    layerCounts,
    countryHeat,
    usStateHeat,
    totalEvents: activeStops.length,
    geocodedEvents,
    ungeocodedEvents,
    peopleWithEvents: activePeopleIds.size,
    yearBounds: Number.isFinite(minYear) && Number.isFinite(maxYear) ? { minYear, maxYear } : null,
  };
}
