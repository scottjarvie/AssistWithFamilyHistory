/**
 * Reads a place's jurisdiction from its full name ("Bettiscombe, Dorset, England"):
 * the place itself, the places it sits within, its region and its country.
 * Display-only. The full name is the genealogist's own record and is never rewritten.
 */
export type PlaceHierarchy = {
  /** The place itself: "Bettiscombe". */
  locality: string;
  /** What it sits within, nearest first: ["Dorset", "England"]. */
  within: string[];
  /** The jurisdiction just below the country, when the name gives one. */
  region?: string;
  country?: string;
};

export const NO_COUNTRY = "No country given";
export const NO_REGION = "No region given";
const REGION_KINDS = new Set(["state", "county", "region", "province", "district"]);

export function placeHierarchy(fullName: string, name?: string): PlaceHierarchy {
  const parts = fullName.split(",").map(part => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!parts.length) return { locality: name?.trim() || fullName.trim(), within: [] };
  const [locality, ...within] = parts;
  // A one-part name is a country on its own ("England") or an unplaced name ("Mill Farm"): no country or region is read from it.
  if (!within.length) return { locality, within };
  return { locality, within, country: parts[parts.length - 1], region: parts[parts.length - 2] };
}

/** Group label for the Country grouping. A place that is itself a country groups under its own name. */
export function countryGroup(fullName: string, kind?: string): string {
  const { country, locality } = placeHierarchy(fullName);
  if (country) return country;
  return kind === "country" ? locality : NO_COUNTRY;
}

/** Group label for the Region grouping, with its country so two regions of the same name stay apart. */
export function regionGroup(fullName: string, kind?: string): string {
  const { region, country, within } = placeHierarchy(fullName);
  if (kind === "country" || !country || !region) return NO_REGION;
  // "Dorset, England" (a county) is itself the region, so it groups with the towns inside it;
  // "London, England" (a city) names no region.
  if (within.length === 1 && kind && !REGION_KINDS.has(kind)) return NO_REGION;
  return `${region}, ${country}`;
}

/** Alphabetical, with the "not given" bucket last. */
export function groupOrder(empty: string) {
  return (a: string, b: string) => (a === empty ? 1 : 0) - (b === empty ? 1 : 0) || a.localeCompare(b, "en", { sensitivity: "base" });
}

/** The most common countries among the given places, most places first: shortcuts into a vault-wide search. */
export function leadingCountries(places: readonly { name: string; kind?: string }[], limit = 6): string[] {
  const counts = new Map<string, number>();
  for (const place of places) {
    const country = countryGroup(place.name, place.kind);
    if (country !== NO_COUNTRY) counts.set(country, (counts.get(country) ?? 0) + 1);
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, limit).map(([country]) => country);
}
