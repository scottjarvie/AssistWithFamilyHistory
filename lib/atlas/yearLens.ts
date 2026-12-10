/**
 * Year Lens: one shared "who was alive in this year?" reading of the Atlas
 * snapshot, used by the Fan Chart, Migration & Heat Map and Timeline.
 *
 * Honesty rules (never invent life dates, never claim living status):
 * - A person needs a recorded `birthYear` at or before the lens year.
 * - With a recorded `deathYear`, the lens year must fall on or before it.
 * - Without a recorded `deathYear`:
 *   - confirmed living (`living === true` and not `livingStatusUnknown`) counts
 *     while the person would be at most {@link CONFIRMED_LIVING_MAX_AGE};
 *   - confirmed deceased (`living === false`) with no recorded death year
 *     counts only within {@link UNRECORDED_DEATH_MAX_AGE} years of birth, a
 *     cautious historical bound rather than a guessed death date;
 *   - unknown living status never counts as alive.
 * The lens only reads years already in the private vault; it adds no dates to
 * any export or printout.
 */
import type { AtlasPerson, AtlasSnapshot } from "./types";

export const CONFIRMED_LIVING_MAX_AGE = 115;
export const UNRECORDED_DEATH_MAX_AGE = 100;
/** Ignore obviously broken years so one typo cannot stretch the scrubber to year 12. */
const MIN_PLAUSIBLE_YEAR = 1000;

export type YearLensBounds = { minYear: number; maxYear: number; defaultYear: number };

export type YearLensResult = {
  year: number;
  aliveIds: Set<string>;
  aliveCount: number;
  countryCount: number;
  summary: string;
};

function plausibleYear(year: number | null | undefined, ceiling: number): year is number {
  return typeof year === "number" && Number.isInteger(year) && year >= MIN_PLAUSIBLE_YEAR && year <= ceiling;
}

function currentYear(): number {
  return new Date().getUTCFullYear();
}

/**
 * Scrubber range from recorded birth, death, event and relationship-fact years.
 * The default year sits a generation after the median recorded birth, which
 * lands on a year where the most-recorded people overlap. Returns `null` when
 * the vault holds no usable year.
 */
export function computeYearLensBounds(snapshot: AtlasSnapshot, now: number = currentYear()): YearLensBounds | null {
  const years: number[] = [];
  const births: number[] = [];
  for (const person of snapshot.people) {
    if (plausibleYear(person.birthYear, now)) {
      years.push(person.birthYear);
      births.push(person.birthYear);
    }
    if (plausibleYear(person.deathYear, now)) years.push(person.deathYear);
  }
  for (const event of snapshot.events) {
    if (plausibleYear(event.year, now)) years.push(event.year);
    if (plausibleYear(event.endYear, now)) years.push(event.endYear);
  }
  for (const relationship of snapshot.relationships) {
    for (const fact of relationship.facts) if (plausibleYear(fact.year, now)) years.push(fact.year);
  }
  if (!years.length) return null;
  let minYear = years[0];
  let maxYear = years[0];
  for (const year of years) {
    if (year < minYear) minYear = year;
    if (year > maxYear) maxYear = year;
  }
  let defaultYear: number;
  if (births.length) {
    const sorted = [...births].sort((a, b) => a - b);
    defaultYear = sorted[Math.floor((sorted.length - 1) / 2)] + 25;
  } else {
    defaultYear = Math.round((minYear + maxYear) / 2);
  }
  defaultYear = Math.min(maxYear, Math.max(minYear, defaultYear));
  return { minYear, maxYear, defaultYear };
}

/** Clamp a requested year (for example from `?year=`) into the bounds; `null` when it is not a whole number. */
export function clampLensYear(raw: unknown, bounds: YearLensBounds | null): number | null {
  if (!bounds) return null;
  const value = typeof raw === "string" ? (/^-?\d{1,4}$/.test(raw.trim()) ? Number(raw.trim()) : NaN) : typeof raw === "number" ? raw : NaN;
  if (!Number.isInteger(value)) return null;
  return Math.min(bounds.maxYear, Math.max(bounds.minYear, value));
}

/** Confirmed living means the vault says living and does not mark the status unknown. */
function confirmedLiving(person: AtlasPerson): boolean {
  return person.living === true && !person.livingStatusUnknown;
}

/** True only when the recorded years show this person alive in `year` (see the module rules). */
export function isAliveInYear(person: AtlasPerson, year: number): boolean {
  if (person.birthYear === null || person.birthYear > year) return false;
  if (person.deathYear !== null) return year <= person.deathYear;
  const age = year - person.birthYear;
  if (confirmedLiving(person)) return age <= CONFIRMED_LIVING_MAX_AGE;
  if (person.living === false && !person.livingStatusUnknown) return age <= UNRECORDED_DEATH_MAX_AGE;
  return false;
}

/** Age reached during `year`, only when the birth year is recorded and not after `year`. */
export function ageInYear(person: Pick<AtlasPerson, "birthYear">, year: number): number | null {
  if (person.birthYear === null || year < person.birthYear) return null;
  return year - person.birthYear;
}

const COUNTRY_ALIASES: Record<string, string> = {
  usa: "united states",
  "u.s.a.": "united states",
  "u.s.a": "united states",
  "u.s.": "united states",
  us: "united states",
  "united states of america": "united states",
  uk: "united kingdom",
  "great britain": "united kingdom",
};

/** The last comma-separated part of a place name, normalised (for example "Leith, Midlothian, Scotland" → "scotland"). */
export function countryKeyOf(placeName: string | null | undefined): string | null {
  if (!placeName) return null;
  const parts = placeName.split(",").map((part) => part.trim()).filter(Boolean);
  const last = parts[parts.length - 1];
  if (!last) return null;
  const key = last.toLowerCase().replace(/\s+/g, " ");
  return COUNTRY_ALIASES[key] ?? key;
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** "1890 · 14 people alive across 3 countries"; the country clause is left out when none are recorded. */
export function yearLensSummary(year: number, aliveCount: number, countryCount: number): string {
  const head = `${year} · ${plural(aliveCount, "person", "people")} alive`;
  return countryCount > 0 ? `${head} across ${plural(countryCount, "country", "countries")}` : head;
}

/**
 * Who was alive in `year`, plus the number of distinct countries among their
 * recorded birthplaces and the places of their events dated on or before
 * `year`. `focusId` is accepted so callers can share one call signature; the
 * reading covers the whole loaded vault.
 */
export function evaluateYearLens(snapshot: AtlasSnapshot, year: number, focusId?: string | null): YearLensResult {
  void focusId;
  const aliveIds = new Set<string>();
  for (const person of snapshot.people) if (isAliveInYear(person, year)) aliveIds.add(person.id);

  const placeName = new Map(snapshot.places.map((place) => [place.id, place.fullName || place.name]));
  const countries = new Set<string>();
  const addPlace = (placeId: string | null, fallback: string | null) => {
    const key = countryKeyOf((placeId && placeName.get(placeId)) || fallback);
    if (key) countries.add(key);
  };
  for (const person of snapshot.people) {
    if (aliveIds.has(person.id)) addPlace(person.birthPlaceId, person.birthPlaceName);
  }
  if (aliveIds.size) {
    const events = new Map(snapshot.events.map((event) => [event.id, event]));
    for (const link of snapshot.personEvents) {
      if (!aliveIds.has(link.personId)) continue;
      const event = events.get(link.eventId);
      if (!event || event.year === null || event.year > year) continue;
      addPlace(event.placeId, event.placeName);
    }
  }
  return {
    year,
    aliveIds,
    aliveCount: aliveIds.size,
    countryCount: countries.size,
    summary: yearLensSummary(year, aliveIds.size, countries.size),
  };
}

/** Map routes and pins: crisp when the recorded year is on or before the lens year. Unknown years dim. */
export function isRecordedByYear(recordedYear: number | null | undefined, lensYear: number): boolean {
  return typeof recordedYear === "number" && recordedYear <= lensYear;
}

/** Short accessible phrase for a person under the lens ("alive in 1890, age 16"). */
export function yearLensPersonPhrase(person: AtlasPerson, year: number, alive: boolean): string {
  if (!alive) return `not shown alive in ${year}`;
  const age = ageInYear(person, year);
  return age === null ? `alive in ${year}` : `alive in ${year}, age ${age}`;
}
