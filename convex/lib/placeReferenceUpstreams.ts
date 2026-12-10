import { v, type Infer } from "convex/values";
import {
  allowedPlaceReferenceUrl, isWikidataItemId, PLACE_REFERENCE_API_ORIGINS, PLACE_REFERENCE_SOURCES,
} from "../../lib/placeReference";

const wikidataUrl = "https://www.wikidata.org/w/api.php";
const censusUrl = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
const userAgent = "AssistWithFamilyHistory/1.0 (https://assistwithfamilyhistory.com)";
const benchmark = "Public_AR_Current";
const candidateLimit = 5;
const historicalProperties = ["P625", "P17", "P571", "P576", "P131"];
export const PLACE_REFERENCE_RESPONSE_BYTES = 256 * 1024;
export const PLACE_REFERENCE_DEADLINE_MS = 8_000;

const coordinates = v.object({ latitude: v.number(), longitude: v.number() });
const wikiDate = v.object({ time: v.string(), precision: v.number(), calendar: v.string() });
const wikiItem = v.object({ id: v.string(), label: v.optional(v.string()) });
const jurisdiction = v.object({
  ...wikiItem.fields,
  start: v.optional(wikiDate),
  end: v.optional(wikiDate),
});
const wikidataCandidate = v.object({
  id: v.string(),
  label: v.string(),
  description: v.optional(v.string()),
  detailsLimited: v.optional(v.literal(true)),
  coordinates: v.optional(coordinates),
  country: v.optional(wikiItem),
  inception: v.optional(wikiDate),
  dissolved: v.optional(wikiDate),
  jurisdictions: v.array(jurisdiction),
});
const censusCandidate = v.object({ address: v.string(), coordinates, tigerLineId: v.optional(v.string()) });

const wikidataResult = v.object({ source: v.literal("wikidata"), matches: v.array(wikidataCandidate) });
const censusResult = v.object({ source: v.literal("census"), matches: v.array(censusCandidate) });
export const placeReferenceData = v.union(wikidataResult, censusResult);
export type PlaceReferenceData = Infer<typeof placeReferenceData>;
export type WikiDate = Infer<typeof wikiDate>;
export type PlaceReferenceResult = {
  sources: ({
    status: "ok";
    retrievedAt: number;
    cached: boolean;
  } & PlaceReferenceData | {
    status: "unavailable";
    source: PlaceReferenceData["source"];
  })[];
  provenance: Record<keyof typeof PLACE_REFERENCE_SOURCES, {
    name: string; license: string; url: string; note: string;
  }>;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const shortText = (value: unknown, max = 160) =>
  typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, max) || undefined : undefined;
const itemId = (value: unknown) =>
  isWikidataItemId(value) ? value : undefined;

function parseCoordinates(latitude: unknown, longitude: unknown) {
  if (typeof latitude !== "number" || typeof longitude !== "number"
    || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return undefined;
  return { latitude, longitude };
}

function parseDate(value: unknown): WikiDate | undefined {
  const { time, precision, calendarmodel } = record(value);
  if (typeof time !== "string" || !/^[+-]\d{4,16}-\d{2}-\d{2}T00:00:00Z$/.test(time)
    || typeof precision !== "number" || !Number.isInteger(precision) || precision < 0 || precision > 11
    || typeof calendarmodel !== "string") return undefined;
  const calendar = itemId(calendarmodel.match(/^https?:\/\/www\.wikidata\.org\/entity\/(Q\d+)$/)?.[1]);
  return calendar ? { time, precision, calendar } : undefined;
}

function statements(claims: Record<string, unknown>, property: string) {
  return array(claims[property]).map(record)
    .filter(statement => statement.rank !== "deprecated")
    .sort((a, b) => Number(b.rank === "preferred") - Number(a.rank === "preferred"));
}

function claimValue(snak: unknown, datatype: string) {
  const data = record(record(snak).datavalue);
  return data.type === datatype ? data.value : undefined;
}

function firstClaim<T>(
  claims: Record<string, unknown>, property: string, datatype: string, parse: (value: unknown) => T | undefined,
) {
  for (const statement of statements(claims, property)) {
    const value = parse(claimValue(statement.mainsnak, datatype));
    if (value !== undefined) return value;
  }
}

class ReferenceResponseTooLarge extends Error {
  constructor() {
    super("Reference response exceeded the size limit.");
  }
}

export function placeReferenceRequestUrl(endpoint: string, params: Record<string, string>) {
  const url = allowedPlaceReferenceUrl(`${endpoint}?${new URLSearchParams(params)}`, PLACE_REFERENCE_API_ORIGINS);
  if (!url) throw new Error("Invalid reference provider URL.");
  return url.href;
}

async function fetchJson(endpoint: string, params: Record<string, string>, signal: AbortSignal) {
  const url = placeReferenceRequestUrl(endpoint, params);
  const abortError = () => new Error("Reference response timed out.");
  if (signal.aborted) throw abortError();
  let onAbort: () => void = () => {};
  const deadline = new Promise<never>((_, reject) => {
    onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const response = await Promise.race([
    fetch(url, {
      headers: { Accept: "application/json", "User-Agent": userAgent },
      redirect: "error",
      credentials: "omit",
      signal,
    }),
    deadline,
  ]).finally(() => signal.removeEventListener("abort", onAbort));
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Reference response unavailable.");
  }
  if (Number(response.headers.get("content-length")) > PLACE_REFERENCE_RESPONSE_BYTES) {
    void response.body.cancel().catch(() => {});
    throw new ReferenceResponseTooLarge();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  // Cancel the reader too: an upstream can send headers and then stall.
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PLACE_REFERENCE_RESPONSE_BYTES) throw new ReferenceResponseTooLarge();
      json += decoder.decode(value, { stream: true });
    }
    if (signal.aborted) throw abortError();
    const data = record(JSON.parse(json + decoder.decode()));
    if (data.error) throw new Error("Reference provider returned an error.");
    return data;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

async function lookupCensus(address: string, signal: AbortSignal): Promise<Infer<typeof censusResult>> {
  const data = await fetchJson(censusUrl, { address, benchmark, format: "json" }, signal);
  const rows = record(data.result).addressMatches;
  if (!Array.isArray(rows)) throw new Error("Unexpected Census response.");
  const matches = rows.slice(0, candidateLimit).flatMap(value => {
    const row = record(value);
    const address = shortText(row.matchedAddress);
    const { x, y } = record(row.coordinates);
    const coordinates = parseCoordinates(y, x);
    const rawId = record(row.tigerLine).tigerLineId;
    const tigerLineId = typeof rawId === "string" && /^\d{1,16}$/.test(rawId) ? rawId : undefined;
    return address && coordinates ? [{ address, coordinates, tigerLineId }] : [];
  });
  return { source: "census", matches };
}

function parseWikiCandidate(
  id: string, row: Record<string, unknown>, claims: Record<string, unknown> | undefined,
): Infer<typeof wikidataCandidate> | undefined {
  const label = shortText(row.label);
  if (!label) return;
  const description = shortText(row.description, 120);
  if (!claims) return { id, label, description, jurisdictions: [], detailsLimited: true };
  const coordinates = firstClaim(claims, "P625", "globecoordinate", value => {
    const { latitude, longitude, globe } = record(value);
    return globe === "http://www.wikidata.org/entity/Q2" || globe === "https://www.wikidata.org/entity/Q2"
      ? parseCoordinates(latitude, longitude) : undefined;
  });
  const countryId = firstClaim(claims, "P17", "wikibase-entityid", value => itemId(record(value).id));
  const jurisdictions = statements(claims, "P131").flatMap(statement => {
    const id = itemId(record(claimValue(statement.mainsnak, "wikibase-entityid")).id);
    const qualifiers = record(statement.qualifiers);
    const start = parseDate(claimValue(array(qualifiers.P580)[0], "time"));
    const end = parseDate(claimValue(array(qualifiers.P582)[0], "time"));
    return id ? [{ id, start, end }] : [];
  }).slice(0, candidateLimit);
  if (!coordinates && !jurisdictions.length) return;
  return {
    id, label, coordinates, jurisdictions,
    description,
    country: countryId ? { id: countryId } : undefined,
    inception: firstClaim(claims, "P571", "time", parseDate),
    dissolved: firstClaim(claims, "P576", "time", parseDate),
  };
}

async function getWikiClaims(ids: string[], signal: AbortSignal) {
  const claims = new Map<string, Record<string, unknown>>();
  try {
    const details = await fetchJson(wikidataUrl, {
      format: "json", action: "wbgetentities", ids: ids.join("|"), props: "claims",
    }, signal);
    if (!details.entities) throw new Error("Unexpected Wikidata claims response.");
    const entities = record(details.entities);
    for (const id of ids) {
      const item = record(entities[id]);
      if (item.claims || "missing" in item) claims.set(id, record(item.claims));
    }
    return claims;
  } catch (error) {
    if (!(error instanceof ReferenceResponseTooLarge)) return claims;
  }

  // Large cities can exceed the cap even individually. Fetch claims without
  // references, then narrow to the requested properties if still oversized.
  for (const id of ids) {
    if (signal.aborted) break;
    const params = { format: "json", action: "wbgetclaims", entity: id, props: "" };
    try {
      const data = await fetchJson(wikidataUrl, params, signal);
      if (data.claims) claims.set(id, record(data.claims));
    } catch (error) {
      if (!(error instanceof ReferenceResponseTooLarge)) continue;
      const selected: Record<string, unknown> = {};
      try {
        for (const property of historicalProperties) {
          const data = await fetchJson(wikidataUrl, { ...params, property }, signal);
          Object.assign(selected, record(data.claims));
        }
        claims.set(id, selected);
      } catch {
        // The linked search candidate is still available.
      }
    }
  }
  return claims;
}

async function lookupWikidata(search: string, signal: AbortSignal): Promise<Infer<typeof wikidataResult>> {
  // This lookup runs only while a caller is waiting for the result.
  const params = { format: "json" };
  const data = await fetchJson(wikidataUrl, {
    ...params, action: "wbsearchentities", search, language: "en", limit: String(candidateLimit),
  }, signal);
  if (!Array.isArray(data.search)) throw new Error("Unexpected Wikidata search response.");
  const rows = new Map(data.search.slice(0, candidateLimit).flatMap(value => {
    const row = record(value);
    const id = itemId(row.id);
    return id ? [[id, row] as const] : [];
  }));
  if (!rows.size) return { source: "wikidata", matches: [] };

  const claims = await getWikiClaims([...rows.keys()], signal);
  const candidates = [...rows].flatMap(([id, row]) => {
    const match = parseWikiCandidate(id, row, claims.get(id));
    return match ? [match] : [];
  });

  const ids = [...new Set(candidates.flatMap(({ country, jurisdictions }) =>
    [...(country ? [country.id] : []), ...jurisdictions.map(item => item.id)]))];
  // Labels are an optional convenience. Entity IDs remain usable links.
  const labels: Record<string, unknown> = ids.length ? await fetchJson(wikidataUrl, {
    ...params, action: "wbgetentities", ids: ids.join("|"), props: "labels", languages: "en",
  }, signal).then(data => record(data.entities)).catch(() => ({})) : {};
  const labelFor = (id: string) => shortText(record(record(record(labels[id]).labels).en).value);
  const matches = candidates.map(match => ({
    ...match,
    country: match.country && { ...match.country, label: labelFor(match.country.id) },
    jurisdictions: match.jurisdictions.map(item => ({ ...item, label: labelFor(item.id) })),
  }));
  return { source: "wikidata", matches };
}

export async function fetchPlaceReference(source: PlaceReferenceData["source"], text: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PLACE_REFERENCE_DEADLINE_MS);
  try {
    return await (source === "wikidata" ? lookupWikidata : lookupCensus)(text, controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}
