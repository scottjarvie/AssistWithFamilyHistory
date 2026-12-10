export const PLACE_REFERENCE_TOOL = "family_history_lookup_historical_place";
export const PLACE_REFERENCE_INPUT_MAX = 160;

export const PLACE_REFERENCE_SOURCES = {
  wikidata: {
    name: "Wikidata",
    license: "CC0",
    url: "https://www.wikidata.org/wiki/Wikidata:Data_access",
    note: "Community-maintained place and jurisdiction claims are research leads. Check the linked statements and their dates against records from the period.",
  },
  census: {
    name: "U.S. Census Geocoder",
    license: "U.S. Public Domain",
    url: "https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html",
    note: "Public_AR_Current estimates coordinates from current U.S. address ranges. Use period records to establish historical addresses and boundaries.",
  },
} as const;

export const isWikidataItemId = (value: unknown): value is string =>
  typeof value === "string" && /^Q[1-9][0-9]{0,15}$/.test(value);

export const PLACE_REFERENCE_API_ORIGINS = new Set([
  "https://www.wikidata.org",
  "https://geocoding.geo.census.gov",
]);

export const PLACE_REFERENCE_LINK_ORIGINS = new Set([
  ...PLACE_REFERENCE_API_ORIGINS,
  "https://www.census.gov",
]);

export function allowedPlaceReferenceUrl(value: string, origins: ReadonlySet<string>) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && origins.has(url.origin) && !url.username && !url.password
      ? url : undefined;
  } catch {
    return undefined;
  }
}

export type PlaceReferenceInput = { placeName?: string; usAddress?: string };

export function normalizePlaceReferenceText(value: string): string {
  if (value.length > PLACE_REFERENCE_INPUT_MAX
    || /[^\p{L}\p{M}\p{N}\p{Zs}.,'’ʻ\-‐‑–&()/\u00b7#]/u.test(value)) {
    throw new Error("Enter a public place name or U.S. street address using letters, numbers, spaces, and address punctuation.");
  }
  const text = value.normalize("NFC").trim().replace(/\p{Zs}+/gu, " ");
  if (text && !/[\p{L}\p{N}]/u.test(text)) {
    throw new Error("Enter a public place name or U.S. street address.");
  }
  return text;
}

export function parsePlaceReferenceInput(input: PlaceReferenceInput) {
  const placeName = normalizePlaceReferenceText(input.placeName ?? "");
  const usAddress = normalizePlaceReferenceText(input.usAddress ?? "");
  if (!placeName && !usAddress) throw new Error("Enter a place name or a U.S. street address.");
  return { placeName, usAddress };
}
