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
import {
  HEATMAP_LAYERS,
  parseHeatmapLayer,
  type HeatmapDensityBucket,
  type HeatmapLayer,
} from "./heatmapLayer";
import type { AtlasPerson, AtlasPlace, AtlasSnapshot } from "./types";
import { lookupBundledCountry, mercatorArcPath, projectMercator } from "./worldMap";

export { HEATMAP_LAYERS, parseHeatmapLayer, type HeatmapDensityBucket, type HeatmapLayer };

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

/** Non-US ISO-2 codes (used when unambiguous or when coordinates are outside the US). */
const ISO2_COUNTRY_CODES = new Map<string, string>([
  ["gb", "United Kingdom"],
  ["fr", "France"],
  ["it", "Italy"],
  ["es", "Spain"],
  ["pt", "Portugal"],
  ["nl", "Netherlands"],
  ["be", "Belgium"],
  ["se", "Sweden"],
  ["no", "Norway"],
  ["dk", "Denmark"],
  ["fi", "Finland"],
  ["is", "Iceland"],
  ["ie", "Ireland"],
  ["ch", "Switzerland"],
  ["at", "Austria"],
  ["pl", "Poland"],
  ["cz", "Czech Republic"],
  ["ru", "Russia"],
  ["ua", "Ukraine"],
  ["au", "Australia"],
  ["nz", "New Zealand"],
  ["mx", "Mexico"],
  ["br", "Brazil"],
  ["cl", "Chile"],
  ["za", "South Africa"],
  ["jp", "Japan"],
  ["cn", "China"],
  ["kr", "South Korea"],
  ["gh", "Ghana"],
  ["ke", "Kenya"],
  ["ng", "Nigeria"],
  ["eg", "Egypt"],
  ["tr", "Turkey"],
  ["gr", "Greece"],
  ["hu", "Hungary"],
  ["ro", "Romania"],
  ["hr", "Croatia"],
  ["de", "Germany"],
  ["ca", "Canada"],
  ["in", "India"],
  ["id", "Indonesia"],
  ["al", "Albania"],
  ["ar", "Argentina"],
  ["co", "Colombia"],
  ["ga", "Gabon"],
  ["il", "Israel"],
  ["la", "Laos"],
  ["md", "Moldova"],
  ["me", "Montenegro"],
  ["mt", "Malta"],
  ["ne", "Niger"],
  ["pa", "Panama"],
  ["sd", "Sudan"],
  ["tn", "Tunisia"],
]);

const COUNTRY_GEORGIA_HINTS = new Set([
  "tbilisi", "batumi", "kutaisi", "rustavi", "gori", "zugdidi", "poti",
  "sukhumi", "kakheti", "imereti", "adjara", "kartli", "samegrelo", "caucasus", "georgian ssr",
]);

const GERMANY_DE_HINTS = new Set([
  "berlin", "munich", "münchen", "hamburg", "frankfurt", "cologne", "köln",
  "stuttgart", "dresden", "leipzig", "nuremberg", "nürnberg", "hannover", "hanover",
  "bremen", "düsseldorf", "dusseldorf", "dortmund", "essen", "bonn", "heidelberg",
  "baden", "bavaria", "bayern", "saxony", "sachsen", "prussia", "preußen",
  "hesse", "hessen", "rhineland", "württemberg", "wurttemberg", "westphalia", "schleswig", "holstein",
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

function isLikelyUsCoordinates(coords?: { latitude: number | null; longitude: number | null }): boolean | null {
  if (!coords || coords.latitude === null || coords.longitude === null) return null;
  const { latitude: lat, longitude: lng } = coords;
  // Contiguous US, Alaska, or Hawaii.
  const inContiguous = lat >= 24 && lat <= 50 && lng >= -126 && lng <= -66;
  const inAlaska = lat >= 51 && lat <= 72 && lng >= -179 && lng <= -129;
  const inHawaii = lat >= 18.5 && lat <= 23 && lng >= -161 && lng <= -154;
  return inContiguous || inAlaska || inHawaii;
}

function resolveCountryToken(tokenLower: string): string | null {
  const aliased = COUNTRY_ALIASES.get(tokenLower);
  if (aliased) return aliased;
  // Avoid matching Georgia here so Georgia (country vs US state) gets explicit disambiguation.
  if (tokenLower === "georgia") return null;
  return lookupBundledCountry(tokenLower);
}

/** Build the full comma-separated hierarchy from a catalogued place + its parents. */
export function resolveFullPlaceText(index: AtlasIndex, placeId: string | null, fallbackName: string | null): string {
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
 * Explicit country context at the tail always wins before state/nation heuristics.
 */
export function parsePlaceRegion(
  placeText: string | null | undefined,
  coords?: { latitude: number | null; longitude: number | null },
): ParsedPlaceRegion {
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

  const lastLower = tokens[tokens.length - 1].toLowerCase();
  const secondLastLower = tokens.length >= 2 ? tokens[tokens.length - 2].toLowerCase() : null;
  const usCoords = isLikelyUsCoordinates(coords);

  // 1. Explicit country at the tail takes precedence (e.g. "England, Arkansas, United States" -> Arkansas, US; "Accra, Ghana" -> Ghana).
  const lastCountry = resolveCountryToken(lastLower);
  if (lastCountry === "United States") {
    for (let i = tokens.length - 2; i >= 0; i--) {
      const state = US_STATE_LOOKUP.get(tokens[i].toLowerCase());
      if (state) {
        return { country: "United States", region: state, mapCountry: "United States", mapUsState: state };
      }
    }
    return { country: "United States", region: "United States", mapCountry: "United States", mapUsState: null };
  }
  if (lastCountry === "United Kingdom") {
    for (let i = tokens.length - 2; i >= 0; i--) {
      const ukNation = UK_NATION_LOOKUP.get(tokens[i].toLowerCase());
      if (ukNation) {
        return { country: "United Kingdom", region: ukNation, mapCountry: "United Kingdom", mapUsState: null };
      }
    }
    return { country: "United Kingdom", region: "United Kingdom", mapCountry: "United Kingdom", mapUsState: null };
  }
  if (lastCountry === "Canada") {
    for (let i = tokens.length - 2; i >= 0; i--) {
      const prov = CANADIAN_PROVINCES.get(tokens[i].toLowerCase());
      if (prov) {
        return { country: "Canada", region: prov, mapCountry: "Canada", mapUsState: null };
      }
    }
    return { country: "Canada", region: "Canada", mapCountry: "Canada", mapUsState: null };
  }
  if (lastCountry) {
    return { country: lastCountry, region: lastCountry, mapCountry: lastCountry, mapUsState: null };
  }

  // 2. Direct UK constituent nation at the tail (e.g. "Beaminster, Dorset, England", "Edinburgh, Scotland").
  const tailUkNation = UK_NATION_LOOKUP.get(lastLower);
  if (tailUkNation) {
    return { country: "United Kingdom", region: tailUkNation, mapCountry: "United Kingdom", mapUsState: null };
  }

  // 3. Disambiguate "Georgia" (country vs U.S. state) using coordinates or known Georgian cities.
  if (lastLower === "georgia") {
    const hasGeorgianHint = tokens.slice(0, -1).some((tok) => COUNTRY_GEORGIA_HINTS.has(tok.toLowerCase()));
    if (usCoords === false || hasGeorgianHint || tokens.length === 1) {
      return { country: "Georgia", region: "Georgia", mapCountry: "Georgia", mapUsState: null };
    }
    return { country: "United States", region: "Georgia", mapCountry: "United States", mapUsState: "Georgia" };
  }

  // 4. Disambiguate 2-letter codes like "DE" (Germany vs Delaware) or ISO-2 countries.
  if (lastLower.length === 2) {
    const isoCountry = ISO2_COUNTRY_CODES.get(lastLower);
    const usStateFromCode = US_STATE_LOOKUP.get(lastLower);
    if (isoCountry && !usStateFromCode) {
      return { country: isoCountry, region: isoCountry, mapCountry: isoCountry, mapUsState: null };
    }
    if (isoCountry && usStateFromCode) {
      if (usCoords === false) {
        return { country: isoCountry, region: isoCountry, mapCountry: isoCountry, mapUsState: null };
      }
      if (lastLower === "de" && tokens.slice(0, -1).some((tok) => GERMANY_DE_HINTS.has(tok.toLowerCase()))) {
        return { country: "Germany", region: "Germany", mapCountry: "Germany", mapUsState: null };
      }
    }
    if (usStateFromCode && tokens.length >= 2 && usCoords !== false) {
      return { country: "United States", region: usStateFromCode, mapCountry: "United States", mapUsState: usStateFromCode };
    }
  }

  // 5. Direct U.S. state name or abbreviation at the tail (e.g. "Cache, Utah", "Salt Lake City, Utah Territory").
  const directState = US_STATE_LOOKUP.get(lastLower);
  if (directState && lastLower.length > 2 && usCoords !== false) {
    return { country: "United States", region: directState, mapCountry: "United States", mapUsState: directState };
  }

  // 6. Direct Canadian province at the tail.
  const directProv = CANADIAN_PROVINCES.get(lastLower);
  if (directProv) {
    return { country: "Canada", region: directProv, mapCountry: "Canada", mapUsState: null };
  }

  // 7. Fallback: check second-to-last token in case of trailing postal/note text.
  if (secondLastLower) {
    const prevCountry = resolveCountryToken(secondLastLower);
    if (prevCountry) {
      return { country: prevCountry, region: prevCountry, mapCountry: prevCountry, mapUsState: null };
    }
    const prevUk = UK_NATION_LOOKUP.get(secondLastLower);
    if (prevUk) {
      return { country: "United Kingdom", region: prevUk, mapCountry: "United Kingdom", mapUsState: null };
    }
    const prevState = US_STATE_LOOKUP.get(secondLastLower);
    if (prevState && secondLastLower.length > 2 && usCoords !== false) {
      return { country: "United States", region: prevState, mapCountry: "United States", mapUsState: prevState };
    }
  }

  // 8. Unclassified free-text place (e.g. "Unmapped Parish"): preserve honestly under its own label.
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
  if (normalized === "marriage") return "marriage";
  return "other";
}

export type HeatmapEventRef = {
  label: string;
  category: OccurrenceCategory;
  year: number | null;
  endYear: number | null;
  proposed?: boolean;
};

export type HeatmapPersonEntry = {
  id: string;
  name: string;
  living: boolean;
  livingStatusUnknown: boolean;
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
  /** Composite disambiguated key (e.g. "united states::georgia" vs "georgia::georgia" or "country::georgia"). */
  key: string;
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
  /** Full layer-level region ranking (used for navigation and quick region jumping). */
  regions: HeatmapRegionSummary[];
  /** Full layer-level country ranking (used for navigation and country choropleth). */
  countries: HeatmapRegionSummary[];
  arcs: HeatmapMigrationArc[];
  layerCounts: Record<HeatmapLayer, number>;
  /** Choropleth heat intensity by canonical country name (includes ungeocoded!). */
  countryHeat: Record<string, { count: number; geocodedCount: number; ungeocodedCount: number; intensity: number; bucket: HeatmapDensityBucket }>;
  /** Choropleth heat intensity by canonical US state name (includes ungeocoded!). */
  usStateHeat: Record<string, { count: number; geocodedCount: number; ungeocodedCount: number; intensity: number; bucket: HeatmapDensityBucket }>;
  /** U.S. events without an identified state (so country-only activity stays visible). */
  usCountryOnlyCount: number;
  totalEvents: number;
  geocodedEvents: number;
  ungeocodedEvents: number;
  peopleWithEvents: number;
  /** Count of distinct regions present in the active (possibly region-filtered) stops. */
  activeRegionCount: number;
  /** Observed year bounds across all scoped stops (before era filter) for slider limits. */
  yearBounds: { minYear: number; maxYear: number } | null;
};

type RawStop = {
  person: AtlasPerson;
  category: OccurrenceCategory;
  eventLabel: string;
  year: number | null;
  endYear: number | null;
  order: number;
  placeId: string | null;
  placeName: string;
  parsed: ParsedPlaceRegion;
  latitude: number | null;
  longitude: number | null;
  proposed: boolean;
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
  if (target.startsWith("country::")) {
    return parsed.country.toLowerCase() === target.slice("country::".length);
  }
  const sep = target.indexOf("::");
  if (sep >= 0) {
    const fCountry = target.slice(0, sep);
    const fRegion = target.slice(sep + 2);
    return parsed.country.toLowerCase() === fCountry && parsed.region.toLowerCase() === fRegion;
  }
  return parsed.region.toLowerCase() === target || parsed.country.toLowerCase() === target;
}

function emptyLayerCounts(): Record<Exclude<HeatmapLayer, "all">, number> {
  return { birth: 0, death: 0, burial: 0, residence: 0, marriage: 0 };
}

function normalizePlaceKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9,\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveHierarchyLabel(index: AtlasIndex, placeId: string | null, fallbackName: string | null): string {
  const raw = resolveFullPlaceText(index, placeId, fallbackName);
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  // Deduplicate any segment already present in a child's fullName (e.g. "Springfield, Illinois, United States" + parent "Illinois, United States").
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(part);
    }
  }
  return deduped.join(", ");
}

function placeTokenSubsequenceMatch(a: string, b: string): boolean {
  const ta = a.split(",").map((s) => s.trim()).filter(Boolean);
  const tb = b.split(",").map((s) => s.trim()).filter(Boolean);
  if (ta.length < 2 || tb.length < 2) return false;
  // Require the most-specific (first) locality token to match so a broad country/state
  // like "Georgia" never matches a specific city like "Atlanta, Georgia, United States".
  if (ta[0] !== tb[0]) return false;
  const [shorter, longer] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  let idx = 0;
  for (const tok of longer) {
    if (tok === shorter[idx]) idx += 1;
    if (idx === shorter.length) return true;
  }
  return false;
}

function vitalPlaceMatches(
  index: AtlasIndex,
  profilePlaceId: string | null,
  profilePlaceName: string | null,
  eventPlaceId: string | null,
  eventPlaceName: string | null,
): boolean {
  if (profilePlaceId && eventPlaceId) return profilePlaceId === eventPlaceId;
  const profileFull = resolveHierarchyLabel(index, profilePlaceId, profilePlaceName);
  const evFull = resolveHierarchyLabel(index, eventPlaceId, eventPlaceName);
  if (!profileFull || !evFull) return false;
  const normProfile = normalizePlaceKey(profileFull);
  const normEv = normalizePlaceKey(evFull);
  if (normProfile === normEv) return true;
  if (!placeTokenSubsequenceMatch(normProfile, normEv)) return false;
  const pReg = parsePlaceRegion(profileFull);
  const eReg = parsePlaceRegion(evFull);
  return pReg.country.toLowerCase() === eReg.country.toLowerCase() && pReg.region.toLowerCase() === eReg.region.toLowerCase();
}

function collectPersonStops(index: AtlasIndex, person: AtlasPerson): RawStop[] {
  const stops: RawStop[] = [];
  const makeStop = (
    category: OccurrenceCategory,
    eventLabel: string,
    placeId: string | null,
    placeNameRaw: string | null,
    year: number | null,
    endYear: number | null,
    order: number,
    proposed = false,
  ): RawStop | null => {
    const label = placeLabel(index, placeId, placeNameRaw);
    if (!label) return null;
    const place = placeId ? index.places.get(placeId) : undefined;
    const fullHierarchy = resolveFullPlaceText(index, placeId, label);
    const latitude = place?.latitude ?? null;
    const longitude = place?.longitude ?? null;
    const parsed = parsePlaceRegion(fullHierarchy || label, { latitude, longitude });
    return {
      person,
      category,
      eventLabel,
      year,
      endYear,
      order,
      placeId,
      placeName: label,
      parsed,
      latitude,
      longitude,
      proposed,
    };
  };

  const primaryEvents = (index.eventsByPerson.get(person.id) ?? [])
    .filter((link) => link.role === "primary" && Boolean(link.event.placeId || link.event.placeName))
    .map((link) => link.event)
    .sort(
      (a, b) =>
        (a.placeId ? 0 : 1) - (b.placeId ? 0 : 1) ||
        (a.year ?? Number.POSITIVE_INFINITY) - (b.year ?? Number.POSITIVE_INFINITY) ||
        a.id.localeCompare(b.id),
    );

  // Backfill missing vital year, endYear, or catalogued placeId ONLY from a primary event
  // referring to the SAME place (never grafting a different place onto the profile year).
  const hasPersonBirthPlace = Boolean(person.birthPlaceId || person.birthPlaceName);
  const hasPersonDeathPlace = Boolean(person.deathPlaceId || person.deathPlaceName);

  const isDateCompatible = (profileYear: number | null, eventYear: number | null) =>
    profileYear === null || eventYear === null || profileYear === eventYear;

  const matchingBirthEvent = hasPersonBirthPlace
    ? primaryEvents.find(
        (ev) =>
          ev.type === "birth" &&
          isDateCompatible(person.birthYear, ev.year) &&
          vitalPlaceMatches(index, person.birthPlaceId, person.birthPlaceName, ev.placeId, ev.placeName),
      )
    : undefined;
  const matchingDeathEvent = hasPersonDeathPlace
    ? primaryEvents.find(
        (ev) =>
          ev.type === "death" &&
          isDateCompatible(person.deathYear, ev.year) &&
          vitalPlaceMatches(index, person.deathPlaceId, person.deathPlaceName, ev.placeId, ev.placeName),
      )
    : undefined;

  if (hasPersonBirthPlace) {
    const resolvedBirthPlaceId = person.birthPlaceId ?? matchingBirthEvent?.placeId ?? null;
    const resolvedBirthYear = person.birthYear ?? matchingBirthEvent?.year ?? null;
    const resolvedBirthEndYear = matchingBirthEvent?.endYear ?? null;
    const s = makeStop(
      "birth",
      "Birth",
      resolvedBirthPlaceId,
      person.birthPlaceName ?? matchingBirthEvent?.placeName ?? null,
      resolvedBirthYear,
      resolvedBirthEndYear,
      0,
    );
    if (s) stops.push(s);
  }

  let addedEventBirth = false;
  let addedEventDeath = false;
  const seenMarriages: { placeId: string | null; normNames: Set<string>; year: number | null }[] = [];

  const marriageNamesFor = (placeId: string | null, label: string): Set<string> => {
    const names = new Set<string>();
    // Always key on the resolved place hierarchy so a catalogued "Springfield" under "Illinois"
    // never collides with an unqualified text-only "Springfield".
    const resolved = resolveHierarchyLabel(index, placeId, label);
    const normResolved = normalizePlaceKey(resolved);
    if (normResolved) names.add(normResolved);
    return names;
  };

  const isDuplicateMarriage = (placeId: string | null, normNames: Set<string>, year: number | null): boolean => {
    for (const prev of seenMarriages) {
      if (prev.year !== year) continue;
      if (placeId && prev.placeId) {
        if (placeId === prev.placeId) return true;
        continue;
      }
      for (const name of normNames) {
        if (prev.normNames.has(name)) return true;
      }
    }
    return false;
  };

  for (const event of primaryEvents) {
    const category = classifyEventCategory(event.type);
    if (event.type === "birth") {
      if (hasPersonBirthPlace || addedEventBirth) continue;
      addedEventBirth = true;
      const s = makeStop("birth", event.label || "Birth", event.placeId, event.placeName, event.year ?? person.birthYear, event.endYear, 0);
      if (s) stops.push(s);
      continue;
    }
    if ((event.type === "baptism" || event.type === "christening") && (hasPersonBirthPlace || addedEventBirth)) {
      const label = placeLabel(index, event.placeId, event.placeName)?.toLowerCase();
      const birthLabel = placeLabel(index, person.birthPlaceId, person.birthPlaceName)?.toLowerCase();
      if (label && birthLabel && label === birthLabel) continue;
    }
    if (event.type === "death") {
      if (hasPersonDeathPlace || addedEventDeath) continue;
      addedEventDeath = true;
      const s = makeStop("death", event.label || "Death", event.placeId, event.placeName, event.year ?? person.deathYear, event.endYear, 2);
      if (s) stops.push(s);
      continue;
    }
    const order = category === "burial" ? 3 : 1;
    const s = makeStop(category, event.label || event.type, event.placeId, event.placeName, event.year, event.endYear, order);
    if (s) {
      if (category === "marriage") {
        seenMarriages.push({ placeId: s.placeId, normNames: marriageNamesFor(s.placeId, s.placeName), year: s.year });
      }
      stops.push(s);
    }
  }

  // Include Couple relationship marriage facts (respecting index.includeProposed via index.spouses!),
  // deduplicated by exact placeId (when both catalogued) or exact full normalized place name (never short town name),
  // and preserving `proposed`.
  for (const spouseLink of index.spouses.get(person.id) ?? []) {
    for (const fact of spouseLink.facts) {
      if (!fact.placeId && !fact.placeName) continue;
      const factType = fact.type.trim().toLowerCase();
      if (!factType.includes("marriage") && !factType.includes("marry")) continue;
      const label = placeLabel(index, fact.placeId, fact.placeName);
      if (!label) continue;
      const normNames = marriageNamesFor(fact.placeId, label);
      if (isDuplicateMarriage(fact.placeId, normNames, fact.year)) continue;
      seenMarriages.push({ placeId: fact.placeId, normNames, year: fact.year });
      const s = makeStop("marriage", "Marriage", fact.placeId, fact.placeName, fact.year, null, 1, spouseLink.proposed);
      if (s) stops.push(s);
    }
  }

  if (hasPersonDeathPlace) {
    const resolvedDeathPlaceId = person.deathPlaceId ?? matchingDeathEvent?.placeId ?? null;
    const resolvedDeathYear = person.deathYear ?? matchingDeathEvent?.year ?? null;
    const resolvedDeathEndYear = matchingDeathEvent?.endYear ?? null;
    const s = makeStop(
      "death",
      "Death",
      resolvedDeathPlaceId,
      person.deathPlaceName ?? matchingDeathEvent?.placeName ?? null,
      resolvedDeathYear,
      resolvedDeathEndYear,
      2,
    );
    if (s) stops.push(s);
  }

  return stops;
}

/**
 * Cell-aggregated Gaussian kernel density over projected Mercator points.
 * Aggregates hotspot weights into a fine spatial grid first so even 4,000+
 * tightly clustered hotspots run in O(N + C) time (~5ms) instead of O(N²).
 */
function applyKernelDensity(hotspots: HeatmapHotspot[], sigma = 18): void {
  if (!hotspots.length) return;
  const twoSigmaSq = 2 * sigma * sigma;
  const cutoffSq = 9 * sigma * sigma; // 3*sigma radius (exp(-4.5) ≈ 0.011)
  const cellSize = Math.max(4, sigma / 3); // 6 Mercator units -> 3*sigma = 9 cells
  const cellRadius = Math.ceil((3 * sigma) / cellSize);

  const cells = new Map<string, { gx: number; gy: number; cx: number; cy: number; weight: number }>();
  const hotspotCellKeys: string[] = new Array(hotspots.length);

  for (let i = 0; i < hotspots.length; i++) {
    const h = hotspots[i];
    const gx = Math.floor(h.x / cellSize);
    const gy = Math.floor(h.y / cellSize);
    const key = `${gx},${gy}`;
    hotspotCellKeys[i] = key;
    const cell = cells.get(key);
    if (cell) {
      cell.weight += h.count;
    } else {
      cells.set(key, {
        gx,
        gy,
        cx: (gx + 0.5) * cellSize,
        cy: (gy + 0.5) * cellSize,
        weight: h.count,
      });
    }
  }

  const cellScores = new Map<string, number>();
  let maxScore = 1;

  for (const [key, cell] of cells.entries()) {
    let acc = 0;
    for (let dxCell = -cellRadius; dxCell <= cellRadius; dxCell++) {
      for (let dyCell = -cellRadius; dyCell <= cellRadius; dyCell++) {
        const neighbor = cells.get(`${cell.gx + dxCell},${cell.gy + dyCell}`);
        if (!neighbor) continue;
        const dx = cell.cx - neighbor.cx;
        const dy = cell.cy - neighbor.cy;
        const distSq = dx * dx + dy * dy;
        if (distSq > cutoffSq) continue;
        acc += neighbor.weight * Math.exp(-distSq / twoSigmaSq);
      }
    }
    cellScores.set(key, acc);
    if (acc > maxScore) maxScore = acc;
  }

  for (let i = 0; i < hotspots.length; i++) {
    const score = cellScores.get(hotspotCellKeys[i]) ?? 0;
    const normalized = maxScore > 0 ? score / maxScore : 0;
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
      key: string;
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
        key: meta.key,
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
        key: r.key,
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
    .sort((a, b) => b.count - a.count || b.personCount - a.personCount || a.name.localeCompare(b.name) || a.country.localeCompare(b.country));
}

export function buildAtlasHeatmap(snapshot: AtlasSnapshot, filter: AtlasHeatmapFilter = {}): AtlasHeatmapResult {
  const includeProposed = filter.includeProposed === true;
  const layer: HeatmapLayer = filter.layer ?? "all";
  const index = indexAtlas(snapshot, includeProposed);
  const allowed = filter.personIds ? new Set(filter.personIds) : null;

  // Normalize era bounds defensively so reversed inputs still form a valid ordered interval.
  let winFrom = filter.fromYear ?? null;
  let winTo = filter.toYear ?? null;
  if (winFrom !== null && winTo !== null && winFrom > winTo) {
    [winFrom, winTo] = [winTo, winFrom];
  }
  const hasYearFilter = winFrom !== null || winTo !== null;

  const overlapsWindow = (startYear: number | null, endYear: number | null) => {
    if (!hasYearFilter) return true;
    if (startYear === null && endYear === null) return false;
    const lo = startYear ?? endYear!;
    const hi = Math.max(lo, endYear ?? lo);
    if (winFrom !== null && hi < winFrom) return false;
    if (winTo !== null && lo > winTo) return false;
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
      if (stop.endYear !== null) {
        if (stop.endYear < minYear) minYear = stop.endYear;
        if (stop.endYear > maxYear) maxYear = stop.endYear;
      }
    }
    const windowed = rawStops.filter((stop) => overlapsWindow(stop.year, stop.endYear));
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
    key: `${stop.parsed.country.toLowerCase()}::${stop.parsed.region.toLowerCase()}`,
    name: stop.parsed.region,
    country: stop.parsed.country,
    mapCountry: stop.parsed.mapCountry,
    mapUsState: stop.parsed.mapUsState,
  }));
  const countries = summarizeRegions(layerStops, (stop) => ({
    key: `country::${stop.parsed.country.toLowerCase()}`,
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

  const usCountryOnlyCount = layerStops.filter(
    (stop) => stop.parsed.country === "United States" && stop.parsed.mapUsState === null,
  ).length;

  // Active stops after both layer and optional regionFilter.
  const activeStops = layerStops.filter((stop) => matchesRegion(stop.parsed, filter.regionFilter));
  const activeRegionSet = new Set<string>();

  const hotspotMap = new Map<string, { hotspot: HeatmapHotspot; peopleById: Map<string, HeatmapPersonEntry> }>();
  const ungeocodedMap = new Map<string, { place: HeatmapUngeocodedPlace; peopleById: Map<string, HeatmapPersonEntry> }>();
  const activePeopleIds = new Set<string>();
  let geocodedEvents = 0;
  let ungeocodedEvents = 0;

  for (const stop of activeStops) {
    activePeopleIds.add(stop.person.id);
    activeRegionSet.add(`${stop.parsed.country.toLowerCase()}::${stop.parsed.region.toLowerCase()}`);
    const eventRef: HeatmapEventRef = {
      label: stop.eventLabel,
      category: stop.category,
      year: stop.year,
      endYear: stop.endYear,
      ...(stop.proposed ? { proposed: true } : {}),
    };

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
      const stopLo = stop.year ?? stop.endYear;
      const stopHi = stop.endYear ?? stop.year;
      if (stopLo !== null) {
        entry.hotspot.firstYear = entry.hotspot.firstYear === null ? stopLo : Math.min(entry.hotspot.firstYear, stopLo);
      }
      if (stopHi !== null) {
        entry.hotspot.lastYear = entry.hotspot.lastYear === null ? stopHi : Math.max(entry.hotspot.lastYear, stopHi);
      }
      let pEntry = entry.peopleById.get(stop.person.id);
      if (!pEntry) {
        pEntry = {
          id: stop.person.id,
          name: personName(stop.person),
          living: stop.person.living,
          livingStatusUnknown: stop.person.livingStatusUnknown,
          events: [],
        };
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
      const stopLo = stop.year ?? stop.endYear;
      const stopHi = stop.endYear ?? stop.year;
      if (stopLo !== null) {
        entry.place.firstYear = entry.place.firstYear === null ? stopLo : Math.min(entry.place.firstYear, stopLo);
      }
      if (stopHi !== null) {
        entry.place.lastYear = entry.place.lastYear === null ? stopHi : Math.max(entry.place.lastYear, stopHi);
      }
      let pEntry = entry.peopleById.get(stop.person.id);
      if (!pEntry) {
        pEntry = {
          id: stop.person.id,
          name: personName(stop.person),
          living: stop.person.living,
          livingStatusUnknown: stop.person.livingStatusUnknown,
          events: [],
        };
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
    usCountryOnlyCount,
    totalEvents: activeStops.length,
    geocodedEvents,
    ungeocodedEvents,
    peopleWithEvents: activePeopleIds.size,
    activeRegionCount: activeRegionSet.size,
    yearBounds: Number.isFinite(minYear) && Number.isFinite(maxYear) ? { minYear, maxYear } : null,
  };
}
