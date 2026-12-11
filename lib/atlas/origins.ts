import { deceasedDateUnknownLabel } from "../vault/lifespan";
import type { AtlasConnection } from "./types";
/**
 * Ancestral Origins, Surname & Spelling-Variant Explorer, and Deceased Lifespan
 * & Era Distribution builders over an allowlisted AtlasSnapshot.
 *
 * Pure, deterministic, zero network calls, and strictly privacy-safe:
 * - Respects `includeProposed` consistently across all ancestor walks.
 * - Lifespan & era distributions include strictly deceased people
 *   (`!person.living && !person.livingStatusUnknown`); living and unknown-status
 *   relatives are excluded and counted honestly without exposing any dates.
 */
import { buildPedigreeTree, MAX_FAN_GENERATIONS } from "./family";
import { compareByBirth, indexAtlas, personName, type AtlasIndex } from "./graph";
import { parsePlaceRegion, resolveFullPlaceText } from "./heatmap";
import type { AtlasPerson, AtlasSnapshot } from "./types";

export const MAX_ORIGINS_GENERATIONS = MAX_FAN_GENERATIONS; // Gen 1–6

export type OriginLineageFilter = "all" | "paternal" | "maternal";
export type OriginScope = "ancestors" | "vault";
export type LineageTag = "focus" | "paternal" | "maternal";

export type OriginPersonRef = {
  id: string;
  person: AtlasPerson;
  name: string;
  /** 1-based generation from focus person (1 = focus, 2 = parents, ..., 6 = 3× great-grandparents); null in vault scope. */
  generation: number | null;
  generations: number[];
  lineages: LineageTag[];
  edgeProposed: boolean;
  originCountry: string | null;
  originRegion: string | null;
  originPlaceText: string | null;
};

export type OriginBucket = {
  key: string;
  label: string;
  country: string;
  count: number;
  /** Share of people with a known origin in the active filter (0..1). */
  share: number;
  paternalCount: number;
  maternalCount: number;
  people: OriginPersonRef[];
};

export type OriginGenerationSlice = {
  key: string;
  label: string;
  count: number;
};

export type OriginGenerationRow = {
  /** 1-based generation number (1..6). */
  generation: number;
  label: string;
  totalSlots: number;
  knownPeople: number;
  knownOrigins: number;
  unknownOrigins: number;
  countrySlices: OriginGenerationSlice[];
  regionSlices: OriginGenerationSlice[];
};

export type SurnameCluster = {
  id: string;
  primaryLabel: string;
  /** Distinct canonical surname spellings recorded on people in this cluster. */
  canonicalSpellings: string[];
  /** Distinct spelling variants (excluding exact match to primaryLabel) grouped into this cluster. */
  variants: string[];
  /** Raw spellingVariants strings attached to people in this cluster (preserving full labels). */
  recordedVariants: string[];
  count: number;
  paternalCount: number;
  maternalCount: number;
  /** Sorted 1-based generations where this surname appears. */
  generations: number[];
  /** Earliest and latest recorded birth years among strictly DECEASED members only. */
  earliestYear: number | null;
  latestYear: number | null;
  people: OriginPersonRef[];
};

export type BirthDecadeBucket = {
  decade: number;
  endYear: number;
  label: string;
  count: number;
  personIds: string[];
};

export type AgeBracketBucket = {
  id: string;
  label: string;
  minAge: number;
  maxAge: number | null;
  count: number;
  personIds: string[];
};

export type EraLifespanRow = {
  id: string;
  label: string;
  count: number;
  averageAge: number;
  minAge: number;
  maxAge: number;
  personIds: string[];
};

export type LifespanDistribution = {
  deceasedCount: number;
  excludedLivingCount: number;
  datedBirthCount: number;
  knownLifespanCount: number;
  anomalousDateCount: number;
  averageLifespan: number | null;
  medianLifespan: number | null;
  minLifespan: number | null;
  maxLifespan: number | null;
  birthDecades: BirthDecadeBucket[];
  ageBuckets: AgeBracketBucket[];
  eraAverages: EraLifespanRow[];
};

export type OriginsAtlasReport = {
  scope: OriginScope;
  focusPerson: AtlasPerson | null;
  maxGenerations: number;
  generationFilter: number | null;
  lineage: OriginLineageFilter;
  includeProposed: boolean;
  totalPeople: number;
  knownOriginCount: number;
  unknownOriginCount: number;
  unknownOriginPeople: OriginPersonRef[];
  /** Per-generation people counts (1..maxGenerations) for generation filter badges. */
  generationCounts: { generation: number; label: string; count: number }[];
  countries: OriginBucket[];
  regions: OriginBucket[];
  byGeneration: OriginGenerationRow[];
  surnames: SurnameCluster[];
  unnamedSurnameCount: number;
  lifespans: LifespanDistribution;
};

export type BuildOriginsOptions = {
  scope?: OriginScope;
  maxGenerations?: number;
  /** Optional 1-based generation filter (1..6). Null means all generations up to maxGenerations. */
  generationFilter?: number | null;
  lineage?: OriginLineageFilter;
  includeProposed?: boolean;
};

const GENERATION_LABELS: readonly string[] = [
  "Gen 1 · Focus",
  "Gen 2 · Parents",
  "Gen 3 · Grandparents",
  "Gen 4 · Great-grandparents",
  "Gen 5 · 2× Great-grandparents",
  "Gen 6 · 3× Great-grandparents",
];

export function generationLabel(gen1Based: number): string {
  return GENERATION_LABELS[gen1Based - 1] ?? `Gen ${gen1Based}`;
}

/** Privacy-safe lifespan string that NEVER exposes a living or unknown-status person's birth year. */
export function privacySafeLifespan(
  person: Pick<AtlasPerson, "birthYear" | "deathYear" | "living" | "livingStatusUnknown"> & Partial<Pick<AtlasPerson, "deathDate">>,
): string {
  if (person.livingStatusUnknown) return "Living status unknown";
  if (person.living) return "Living";
  if (person.deathYear === null && !person.deathDate) return deceasedDateUnknownLabel(person.birthYear);
  return `${person.birthYear ?? "?"}–${person.deathYear ?? person.deathDate ?? "?"}`;
}

const SURNAME_PARTICLES = new Set([
  "da", "de", "del", "della", "der", "di", "du", "la", "le", "mac", "mc", "o", "st", "van", "von",
]);

/** Normalize a surname for deterministic case/diacritic/punctuation-insensitive clustering. */
export function normalizeSurnameKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

/**
 * Extract the surname portion of a recorded `spellingVariant` entry for clustering.
 * - Single-word variants are returned directly.
 * - Full-name variants whose leading token(s) match the person's given name strip the given-name prefix,
 *   preserving compound surnames (e.g. "Mary Smyth Jones" -> "Smyth Jones").
 * - Multi-word variants matching the word count of a compound canonical surname (e.g. "Smyth Jones" for
 *   "Smith Jones") or starting with a known surname particle (e.g. "Van Der Berg") are kept whole.
 * - Ambiguous multi-word variants return null so they stay visible as display labels without over-merging.
 */
export function extractSurnameFromVariant(
  variant: string,
  givenName: string,
  canonicalSurname = "",
): string | null {
  const cleaned = variant.trim().replace(/\s+/g, " ");
  if (!cleaned) return null;
  const tokens = cleaned.split(" ");

  const givenTokens = givenName.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const surnameTokens = canonicalSurname.trim().split(/\s+/).filter(Boolean);
  const lowerGivenSet = new Set(givenTokens);
  const lowerSurnameSet = new Set(surnameTokens.map((tok) => tok.toLowerCase()));

  // A variant composed solely of the person's given/middle name tokens (and not their surname)
  // is a given-name variant, never a surname cluster link.
  if (
    givenTokens.length > 0 &&
    tokens.every((tok) => lowerGivenSet.has(tok.toLowerCase()) && !lowerSurnameSet.has(tok.toLowerCase()))
  ) {
    return null;
  }

  if (tokens.length === 1) return cleaned;

  const minSurnameWords = Math.max(1, surnameTokens.length);

  if (givenTokens.length > 0 && tokens.length >= givenTokens.length) {
    const matchesFullGiven = givenTokens.every((tok, idx) => tokens[idx].toLowerCase() === tok);
    if (matchesFullGiven) {
      const remainder = tokens.slice(givenTokens.length);
      return remainder.length >= minSurnameWords ? remainder.join(" ") : null;
    }
  }
  if (
    givenTokens.length > 1 &&
    tokens.length === 1 + minSurnameWords &&
    tokens[0].toLowerCase() === givenTokens[0] &&
    !givenTokens.slice(1).includes(tokens[1].toLowerCase())
  ) {
    return tokens.slice(1).join(" ");
  }

  // Leading surname particle prefix (e.g. "Van Der Berg", "De La Cruz").
  if (SURNAME_PARTICLES.has(tokens[0].toLowerCase().replace(/\.$/, ""))) {
    return cleaned;
  }

  // Compound canonical surname of the same word count (e.g. "Smyth Jones" for "Smith Jones").
  if (surnameTokens.length >= 2 && tokens.length === surnameTokens.length) {
    return cleaned;
  }

  // Ambiguous multi-word variant: keep as display label without collapsing to the last word.
  return null;
}

function resolvePersonOrigin(
  index: AtlasIndex,
  person: AtlasPerson,
): { country: string | null; region: string | null; placeText: string | null } {
  let placeId = person.birthPlaceId;
  let fallbackName = person.birthPlaceName;

  if (!placeId && !fallbackName) {
    const birthEvent = (index.eventsByPerson.get(person.id) ?? [])
      .filter((link) => link.role === "primary" && link.event.type === "birth" && Boolean(link.event.placeId || link.event.placeName))
      .map((link) => link.event)
      .sort((a, b) => (a.placeId ? 0 : 1) - (b.placeId ? 0 : 1) || a.id.localeCompare(b.id))[0];
    if (birthEvent) {
      placeId = birthEvent.placeId;
      fallbackName = birthEvent.placeName;
    }
  }

  const fullText = resolveFullPlaceText(index, placeId, fallbackName);
  if (!fullText) return { country: null, region: null, placeText: null };

  const placeObj = placeId ? index.places.get(placeId) : undefined;
  const parsed = parsePlaceRegion(
    fullText,
    placeObj ? { latitude: placeObj.latitude, longitude: placeObj.longitude } : undefined,
  );
  if (parsed.country === "Unknown" && parsed.region === "Unknown") {
    return { country: null, region: null, placeText: fullText };
  }
  return {
    country: parsed.country === "Unknown" ? null : parsed.country,
    region: parsed.region === "Unknown" ? null : parsed.region,
    placeText: fullText,
  };
}

function compareOriginPeople(a: OriginPersonRef, b: OriginPersonRef): number {
  const genA = a.generation ?? 999;
  const genB = b.generation ?? 999;
  if (genA !== genB) return genA - genB;
  // Never sort living people by birth year so relative order cannot hint at living dates.
  const yearA = a.person.living || a.person.livingStatusUnknown ? Number.POSITIVE_INFINITY : (a.person.birthYear ?? Number.POSITIVE_INFINITY);
  const yearB = b.person.living || b.person.livingStatusUnknown ? Number.POSITIVE_INFINITY : (b.person.birthYear ?? Number.POSITIVE_INFINITY);
  if (yearA !== yearB) return yearA - yearB;
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

const AGE_BRACKETS: readonly { id: string; label: string; minAge: number; maxAge: number | null }[] = [
  { id: "0-9", label: "0–9", minAge: 0, maxAge: 9 },
  { id: "10-19", label: "10–19", minAge: 10, maxAge: 19 },
  { id: "20-29", label: "20–29", minAge: 20, maxAge: 29 },
  { id: "30-39", label: "30–39", minAge: 30, maxAge: 39 },
  { id: "40-49", label: "40–49", minAge: 40, maxAge: 49 },
  { id: "50-59", label: "50–59", minAge: 50, maxAge: 59 },
  { id: "60-69", label: "60–69", minAge: 60, maxAge: 69 },
  { id: "70-79", label: "70–79", minAge: 70, maxAge: 79 },
  { id: "80-89", label: "80–89", minAge: 80, maxAge: 89 },
  { id: "90+", label: "90+", minAge: 90, maxAge: null },
];

const BIRTH_ERAS: readonly { id: string; label: string; minYear: number; maxYear: number }[] = [
  { id: "pre-1750", label: "Before 1750", minYear: -5000, maxYear: 1749 },
  { id: "1750-1799", label: "1750–1799", minYear: 1750, maxYear: 1799 },
  { id: "1800-1849", label: "1800–1849", minYear: 1800, maxYear: 1849 },
  { id: "1850-1899", label: "1850–1899", minYear: 1850, maxYear: 1899 },
  { id: "1900-1949", label: "1900–1949", minYear: 1900, maxYear: 1949 },
  { id: "1950+", label: "1950 & later", minYear: 1950, maxYear: 2200 },
];

const MAX_DECADE_BARS = 30;
const MAX_VALID_LIFESPAN = 120;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function buildLifespanDistribution(entries: OriginPersonRef[]): LifespanDistribution {
  const deceased: AtlasPerson[] = [];
  let excludedLivingCount = 0;

  for (const entry of entries) {
    if (entry.person.living || entry.person.livingStatusUnknown) {
      excludedLivingCount += 1;
      continue;
    }
    deceased.push(entry.person);
  }

  // Strictly deceased people only from here down.
  deceased.sort(compareByBirth);

  const decadeMap = new Map<number, string[]>();
  let datedBirthCount = 0;
  let anomalousDateCount = 0;
  const validLifespans: { personId: string; birthYear: number; age: number }[] = [];

  for (const person of deceased) {
    if (person.birthYear !== null) {
      datedBirthCount += 1;
      const decade = Math.floor(person.birthYear / 10) * 10;
      const ids = decadeMap.get(decade) ?? [];
      ids.push(person.id);
      decadeMap.set(decade, ids);
    }
    if (person.birthYear !== null && person.deathYear !== null) {
      const age = person.deathYear - person.birthYear;
      if (age < 0 || age > MAX_VALID_LIFESPAN) {
        anomalousDateCount += 1;
      } else {
        validLifespans.push({ personId: person.id, birthYear: person.birthYear, age });
      }
    }
  }

  // Build decade histogram (coalescing wide spans into bounded buckets so DOM never explodes).
  const birthDecades: BirthDecadeBucket[] = [];
  if (decadeMap.size > 0) {
    const rawDecades = [...decadeMap.keys()].sort((a, b) => a - b);
    const minDecade = rawDecades[0];
    const maxDecade = rawDecades[rawDecades.length - 1];
    const spanDecades = Math.floor((maxDecade - minDecade) / 10) + 1;
    const decadesPerBar = Math.max(1, Math.ceil(spanDecades / MAX_DECADE_BARS));
    const barCount = Math.ceil(spanDecades / decadesPerBar);
    for (let i = 0; i < barCount; i++) {
      const start = minDecade + i * decadesPerBar * 10;
      const end = start + decadesPerBar * 10 - 1;
      birthDecades.push({
        decade: start,
        endYear: end,
        label: decadesPerBar === 1 ? `${start}s` : `${start}–${end}`,
        count: 0,
        personIds: [],
      });
    }
    for (const [decade, ids] of decadeMap.entries()) {
      const idx = Math.min(birthDecades.length - 1, Math.floor((decade - minDecade) / (decadesPerBar * 10)));
      if (idx >= 0) {
        birthDecades[idx].count += ids.length;
        birthDecades[idx].personIds.push(...ids);
      }
    }
  }

  // Age-at-death brackets.
  const ageBuckets: AgeBracketBucket[] = AGE_BRACKETS.map((bracket) => ({
    ...bracket,
    count: 0,
    personIds: [],
  }));
  for (const row of validLifespans) {
    const bucket = ageBuckets.find(
      (b) => row.age >= b.minAge && (b.maxAge === null || row.age <= b.maxAge),
    );
    if (bucket) {
      bucket.count += 1;
      bucket.personIds.push(row.personId);
    }
  }

  // Era averages (50-year birth eras).
  const eraAverages: EraLifespanRow[] = [];
  for (const era of BIRTH_ERAS) {
    const members = validLifespans.filter((row) => row.birthYear >= era.minYear && row.birthYear <= era.maxYear);
    if (!members.length) continue;
    const ages = members.map((row) => row.age);
    const sum = ages.reduce((acc, age) => acc + age, 0);
    eraAverages.push({
      id: era.id,
      label: era.label,
      count: members.length,
      averageAge: round1(sum / members.length),
      minAge: Math.min(...ages),
      maxAge: Math.max(...ages),
      personIds: members.map((row) => row.personId),
    });
  }

  // Summary stats.
  let averageLifespan: number | null = null;
  let medianLifespan: number | null = null;
  let minLifespan: number | null = null;
  let maxLifespan: number | null = null;
  if (validLifespans.length > 0) {
    const sortedAges = validLifespans.map((row) => row.age).sort((a, b) => a - b);
    const sum = sortedAges.reduce((acc, age) => acc + age, 0);
    averageLifespan = round1(sum / sortedAges.length);
    const mid = Math.floor(sortedAges.length / 2);
    medianLifespan =
      sortedAges.length % 2 === 1
        ? sortedAges[mid]
        : round1((sortedAges[mid - 1] + sortedAges[mid]) / 2);
    minLifespan = sortedAges[0];
    maxLifespan = sortedAges[sortedAges.length - 1];
  }

  return {
    deceasedCount: deceased.length,
    excludedLivingCount,
    datedBirthCount,
    knownLifespanCount: validLifespans.length,
    anomalousDateCount,
    averageLifespan,
    medianLifespan,
    minLifespan,
    maxLifespan,
    birthDecades,
    ageBuckets,
    eraAverages,
  };
}

export function buildSurnameClusters(entries: OriginPersonRef[], connections: readonly AtlasConnection[] = []): {
  clusters: SurnameCluster[];
  unnamedCount: number;
} {
  let unnamedCount = 0;
  const namedEntries: { entry: OriginPersonRef; surname: string; key: string }[] = [];

  for (const entry of entries) {
    const surname = entry.person.surname.trim();
    const key = normalizeSurnameKey(surname);
    if (!surname || !key) {
      unnamedCount += 1;
      continue;
    }
    namedEntries.push({ entry, surname, key });
  }

  // Deterministic Union-Find linking canonical surnames that share explicit `spellingVariants`.
  const parent = new Map<string, string>();
  const ensure = (k: string) => {
    if (!parent.has(k)) parent.set(k, k);
  };
  const find = (k: string): string => {
    ensure(k);
    let cur = k;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    let walker = k;
    while (walker !== cur) {
      const next = parent.get(walker)!;
      parent.set(walker, cur);
      walker = next;
    }
    return cur;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  };

  for (const row of namedEntries) {
    ensure(row.key);
    for (const rawVariant of row.entry.person.spellingVariants ?? []) {
      const extracted = extractSurnameFromVariant(rawVariant, row.entry.person.given, row.surname);
      if (!extracted) continue;
      const vKey = normalizeSurnameKey(extracted);
      if (vKey) union(row.key, vKey);
    }
  }

  const byPerson = new Map(namedEntries.map(row => [row.entry.person.id, row.key]));
  for (const connection of connections) {
    if (connection.relation !== "spelling_variant" || connection.fromKind !== "person" || connection.toKind !== "person") continue;
    const from = byPerson.get(connection.fromId);
    const to = byPerson.get(connection.toId);
    if (from && to) union(from, to);
  }

  type Acc = {
    entries: OriginPersonRef[];
    canonicalCounts: Map<string, number>;
    variantLabels: Map<string, string>;
    recordedVariants: Map<string, string>;
  };
  const groups = new Map<string, Acc>();

  for (const row of namedEntries) {
    const root = find(row.key);
    let acc = groups.get(root);
    if (!acc) {
      acc = {
        entries: [],
        canonicalCounts: new Map(),
        variantLabels: new Map(),
        recordedVariants: new Map(),
      };
      groups.set(root, acc);
    }
    acc.entries.push(row.entry);
    acc.canonicalCounts.set(row.surname, (acc.canonicalCounts.get(row.surname) ?? 0) + 1);
    for (const rawVariant of row.entry.person.spellingVariants ?? []) {
      const trimmed = rawVariant.trim();
      if (!trimmed) continue;
      const rawLower = trimmed.toLowerCase();
      if (!acc.recordedVariants.has(rawLower)) acc.recordedVariants.set(rawLower, trimmed);
      const extracted = extractSurnameFromVariant(trimmed, row.entry.person.given, row.surname) ?? trimmed;
      if (extracted) {
        const exLower = extracted.toLowerCase();
        if (!acc.variantLabels.has(exLower)) acc.variantLabels.set(exLower, extracted);
      }
    }
  }

  const clusters: SurnameCluster[] = [];
  for (const [root, acc] of groups.entries()) {
    const sortedCanonical = [...acc.canonicalCounts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const primaryLabel = sortedCanonical[0][0];
    const primaryLower = primaryLabel.toLowerCase();
    const canonicalSpellings = sortedCanonical.map(([label]) => label);

    const variantSet = new Map<string, string>();
    for (const spelling of canonicalSpellings) {
      if (spelling.toLowerCase() !== primaryLower) {
        variantSet.set(spelling.toLowerCase(), spelling);
      }
    }
    for (const [lower, label] of acc.variantLabels.entries()) {
      if (lower !== primaryLower && !variantSet.has(lower)) {
        variantSet.set(lower, label);
      }
    }
    const variants = [...variantSet.values()].sort((a, b) => a.localeCompare(b));
    const recordedVariants = [...acc.recordedVariants.values()].sort((a, b) => a.localeCompare(b));

    let paternalCount = 0;
    let maternalCount = 0;
    const genSet = new Set<number>();
    let earliestYear: number | null = null;
    let latestYear: number | null = null;

    for (const entry of acc.entries) {
      if (entry.lineages.includes("paternal")) paternalCount += 1;
      if (entry.lineages.includes("maternal")) maternalCount += 1;
      for (const g of entry.generations) genSet.add(g);
      // Strictly deceased only for earliest/latest birth years.
      if (!entry.person.living && !entry.person.livingStatusUnknown && entry.person.birthYear !== null) {
        earliestYear = earliestYear === null ? entry.person.birthYear : Math.min(earliestYear, entry.person.birthYear);
        latestYear = latestYear === null ? entry.person.birthYear : Math.max(latestYear, entry.person.birthYear);
      }
    }

    const sortedPeople = [...acc.entries].sort(compareOriginPeople);

    clusters.push({
      id: root,
      primaryLabel,
      canonicalSpellings,
      variants,
      recordedVariants,
      count: sortedPeople.length,
      paternalCount,
      maternalCount,
      generations: [...genSet].sort((a, b) => a - b),
      earliestYear,
      latestYear,
      people: sortedPeople,
    });
  }

  clusters.sort(
    (a, b) =>
      b.count - a.count ||
      b.variants.length - a.variants.length ||
      a.primaryLabel.localeCompare(b.primaryLabel),
  );

  return { clusters, unnamedCount };
}

function buildOriginBuckets(
  entries: OriginPersonRef[],
  mode: "country" | "region",
): OriginBucket[] {
  const knownTotal = entries.filter((e) => (mode === "country" ? e.originCountry : e.originRegion) !== null).length;
  const map = new Map<string, { label: string; country: string; paternalCount: number; maternalCount: number; people: OriginPersonRef[] }>();

  for (const entry of entries) {
    const label = mode === "country" ? entry.originCountry : entry.originRegion;
    if (!label) continue;
    const country = entry.originCountry ?? label;
    const key = mode === "country" ? `country::${label.toLowerCase()}` : `${label.toLowerCase()}::${country.toLowerCase()}`;
    let acc = map.get(key);
    if (!acc) {
      acc = { label, country, paternalCount: 0, maternalCount: 0, people: [] };
      map.set(key, acc);
    }
    acc.people.push(entry);
    if (entry.lineages.includes("paternal")) acc.paternalCount += 1;
    if (entry.lineages.includes("maternal")) acc.maternalCount += 1;
  }

  return [...map.entries()]
    .map(([key, acc]) => ({
      key,
      label: acc.label,
      country: acc.country,
      count: acc.people.length,
      share: knownTotal > 0 ? acc.people.length / knownTotal : 0,
      paternalCount: acc.paternalCount,
      maternalCount: acc.maternalCount,
      people: [...acc.people].sort(compareOriginPeople),
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function slicesForGeneration(entries: OriginPersonRef[], mode: "country" | "region"): OriginGenerationSlice[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const entry of entries) {
    const label = mode === "country" ? entry.originCountry : entry.originRegion;
    if (!label) continue;
    const country = entry.originCountry ?? label;
    const key = mode === "country" ? `country::${label.toLowerCase()}` : `${label.toLowerCase()}::${country.toLowerCase()}`;
    const existing = counts.get(key);
    if (existing) existing.count += 1;
    else counts.set(key, { label, count: 1 });
  }
  return [...counts.entries()]
    .map(([key, row]) => ({ key, label: row.label, count: row.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Build the complete Origins, Surnames & Lifespans report over an Atlas snapshot.
 */
export function buildOriginsReport(
  snapshot: AtlasSnapshot,
  focusPersonId: string | null,
  options: BuildOriginsOptions = {},
): OriginsAtlasReport {
  const scope: OriginScope = options.scope ?? "ancestors";
  const maxGenerations = Math.max(
    1,
    Math.min(MAX_ORIGINS_GENERATIONS, Number.isFinite(options.maxGenerations) ? Math.trunc(options.maxGenerations!) : MAX_ORIGINS_GENERATIONS),
  );
  const rawGenFilter = options.generationFilter ?? null;
  const generationFilter =
    scope === "ancestors" && rawGenFilter !== null && Number.isInteger(rawGenFilter) && rawGenFilter >= 1 && rawGenFilter <= maxGenerations
      ? rawGenFilter
      : null;
  const lineage: OriginLineageFilter = scope === "ancestors" ? (options.lineage ?? "all") : "all";
  const includeProposed = options.includeProposed === true;

  const index = indexAtlas(snapshot, includeProposed);
  const focusPerson = focusPersonId ? index.people.get(focusPersonId) ?? null : null;

  // Collect candidate people with generation & lineage metadata.
  const allScoped: OriginPersonRef[] = [];
  const generationCounts: { generation: number; label: string; count: number }[] = [];
  const byGeneration: OriginGenerationRow[] = [];

  if (scope === "ancestors" && focusPerson) {
    const tree = buildPedigreeTree(snapshot, focusPerson.id, maxGenerations, { includeProposed });

    // Per-person aggregated info (handling pedigree collapse cleanly):
    // `personAcc` covers all generations (for generationCounts & byGeneration),
    // while `filteredAcc` aggregates strictly within `generationFilter` so a
    // proposed path in Gen 3 never borrows an established path from Gen 4.
    type PersonAcc = {
      person: AtlasPerson;
      generations: Set<number>;
      lineages: Set<LineageTag>;
      anyEstablished: boolean;
    };
    const personAcc = new Map<string, PersonAcc>();
    const filteredAcc = new Map<string, PersonAcc>();
    const peopleByGen = new Map<number, Set<string>>();
    const pathProposedByAhn = new Set<number>();

    const recordAcc = (
      target: Map<string, PersonAcc>,
      person: AtlasPerson,
      gen1: number,
      tag: LineageTag,
      pathProposed: boolean,
    ) => {
      let acc = target.get(person.id);
      if (!acc) {
        acc = {
          person,
          generations: new Set(),
          lineages: new Set(),
          anyEstablished: false,
        };
        target.set(person.id, acc);
      }
      acc.generations.add(gen1);
      acc.lineages.add(tag);
      if (!pathProposed) acc.anyEstablished = true;
    };

    for (const node of tree.nodes) {
      const pathProposed =
        node.edgeProposed ||
        (node.ahnentafel > 1 && pathProposedByAhn.has(Math.floor(node.ahnentafel / 2)));
      if (pathProposed) pathProposedByAhn.add(node.ahnentafel);
      if (!node.person || node.cyclic) continue;
      const gen1 = node.generation + 1;
      const tag: LineageTag =
        node.generation === 0
          ? "focus"
          : node.slot < 2 ** (node.generation - 1)
            ? "paternal"
            : "maternal";

      if (lineage !== "all" && tag !== lineage) continue;

      recordAcc(personAcc, node.person, gen1, tag, pathProposed);
      if (generationFilter === null || gen1 === generationFilter) {
        recordAcc(filteredAcc, node.person, gen1, tag, pathProposed);
      }

      let genSet = peopleByGen.get(gen1);
      if (!genSet) {
        genSet = new Set();
        peopleByGen.set(gen1, genSet);
      }
      genSet.add(node.person.id);
    }

    const originByPersonId = new Map<string, { country: string | null; region: string | null; placeText: string | null }>();
    const toOriginRef = (id: string, acc: PersonAcc): OriginPersonRef => {
      let origin = originByPersonId.get(id);
      if (!origin) {
        origin = resolvePersonOrigin(index, acc.person);
        originByPersonId.set(id, origin);
      }
      const gens = [...acc.generations].sort((a, b) => a - b);
      return {
        id,
        person: acc.person,
        name: personName(acc.person),
        generation: gens[0] ?? null,
        generations: gens,
        lineages: [...acc.lineages].sort() as LineageTag[],
        edgeProposed: !acc.anyEstablished,
        originCountry: origin.country,
        originRegion: origin.region,
        originPlaceText: origin.placeText,
      };
    };

    const refById = new Map<string, OriginPersonRef>();
    for (const [id, acc] of personAcc.entries()) {
      refById.set(id, toOriginRef(id, acc));
    }

    for (let g = 1; g <= maxGenerations; g++) {
      const idsInGen = [...(peopleByGen.get(g) ?? [])];
      const refsInGen = idsInGen.map((id) => refById.get(id)!).filter(Boolean);
      const totalSlots = g === 1 ? (lineage === "all" ? 1 : 0) : lineage === "all" ? 2 ** (g - 1) : 2 ** (g - 2);
      generationCounts.push({ generation: g, label: generationLabel(g), count: refsInGen.length });
      if (refsInGen.length > 0) {
        const knownOrigins = refsInGen.filter((r) => r.originCountry !== null).length;
        byGeneration.push({
          generation: g,
          label: generationLabel(g),
          totalSlots,
          knownPeople: refsInGen.length,
          knownOrigins,
          unknownOrigins: refsInGen.length - knownOrigins,
          countrySlices: slicesForGeneration(refsInGen, "country"),
          regionSlices: slicesForGeneration(refsInGen, "region"),
        });
      }
    }

    for (const [id, acc] of filteredAcc.entries()) {
      allScoped.push(toOriginRef(id, acc));
    }
  } else if (scope === "vault") {
    for (const person of snapshot.people) {
      const origin = resolvePersonOrigin(index, person);
      allScoped.push({
        id: person.id,
        person,
        name: personName(person),
        generation: null,
        generations: [],
        lineages: person.id === focusPerson?.id ? ["focus"] : [],
        edgeProposed: false,
        originCountry: origin.country,
        originRegion: origin.region,
        originPlaceText: origin.placeText,
      });
    }
  }

  allScoped.sort(compareOriginPeople);

  const countries = buildOriginBuckets(allScoped, "country");
  const regions = buildOriginBuckets(allScoped, "region");
  const unknownOriginPeople = allScoped.filter((entry) => entry.originCountry === null);
  const knownOriginCount = allScoped.length - unknownOriginPeople.length;
  const { clusters: surnames, unnamedCount: unnamedSurnameCount } = buildSurnameClusters(allScoped, snapshot.connections);
  const lifespans = buildLifespanDistribution(allScoped);

  return {
    scope,
    focusPerson,
    maxGenerations,
    generationFilter,
    lineage,
    includeProposed,
    totalPeople: allScoped.length,
    knownOriginCount,
    unknownOriginCount: unknownOriginPeople.length,
    unknownOriginPeople,
    generationCounts,
    countries,
    regions,
    byGeneration,
    surnames,
    unnamedSurnameCount,
    lifespans,
  };
}
