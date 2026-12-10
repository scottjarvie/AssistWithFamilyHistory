/**
 * "On This Day": real anniversaries drawn from the vault's Atlas snapshot.
 *
 * Privacy rule: only people recorded as deceased (`!living && !livingStatusUnknown`)
 * ever contribute a date. A marriage or event that involves any living or
 * unknown-status person is skipped entirely, so their private dates never
 * surface. Only exact day-month-year dates count; approximate, ranged or
 * partial dates ("abt 1850", "Mar 1850", "bet 1850 and 1852") are ignored,
 * because an anniversary needs a real day.
 */
import type { AtlasPerson, AtlasSnapshot } from "@/lib/atlas/types";

export type AnniversaryPerson = { id: string; name: string };

export type Anniversary = {
  key: string;
  /** Plain event kind for display, e.g. "Birth", "Marriage", "Burial". */
  kind: string;
  year: number;
  month: number;
  day: number;
  /** Whole years between the event and this anniversary. */
  yearsAgo: number;
  /** Days from the reference date to this anniversary (0 today, negative already passed). */
  offsetDays: number;
  people: AnniversaryPerson[];
  place: string | null;
};

export type OnThisDayResult = {
  mode: "today" | "week" | "none";
  items: Anniversary[];
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

const UNCERTAIN = /\b(abt|about|approx|approximately|bef|before|aft|after|est|estimated|cal|calculated|bet|between|and|from|to|circa|ca|or|int|interpreted)\b|[~?<>]|\bc\.\s/i;

const DAY_MS = 86_400_000;
export const ON_THIS_DAY_WINDOW_DAYS = 3;
const MAX_ITEMS = 6;

function validDay(year: number, month: number, day: number): boolean {
  if (year < 1000 || year > 2200 || month < 1 || month > 12 || day < 1) return false;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= last;
}

/** Parse an exact recorded day ("12 Mar 1850", "March 12, 1850", "1850-03-12"). Anything less precise returns null. */
export function parseExactDate(text: string | null | undefined): { year: number; month: number; day: number } | null {
  const value = text?.trim();
  if (!value || value.length > 60 || UNCERTAIN.test(value)) return null;
  let year: number, month: number | undefined, day: number;
  let match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else if ((match = value.match(/^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})$/))) {
    day = Number(match[1]);
    month = MONTHS[match[2].toLowerCase()];
    year = Number(match[3]);
  } else if ((match = value.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
    month = MONTHS[match[1].toLowerCase()];
    day = Number(match[2]);
    year = Number(match[3]);
  } else {
    return null;
  }
  if (!month || !validDay(year, month, day)) return null;
  return { year, month, day };
}

/** Confirmed deceased only: living and unknown-status people never contribute dates. */
export function isConfirmedDeceased(person: AtlasPerson | null | undefined): person is AtlasPerson {
  return Boolean(person && !person.living && !person.livingStatusUnknown);
}

function displayName(person: AtlasPerson): string {
  return `${person.given} ${person.surname}`.trim() || "Unnamed person";
}

function titleCase(value: string): string {
  const clean = value.replace(/[_-]+/g, " ").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() : "Event";
}

/** Nearest anniversary of month/day to the reference day, across the year boundary. */
function nearestAnniversary(month: number, day: number, reference: Date): { offsetDays: number; anniversaryYear: number } {
  const refYear = reference.getUTCFullYear();
  const refDay = Date.UTC(refYear, reference.getUTCMonth(), reference.getUTCDate());
  let best = { offsetDays: Number.POSITIVE_INFINITY, anniversaryYear: refYear };
  for (const year of [refYear - 1, refYear, refYear + 1]) {
    // A 29 February anniversary falls on 28 February in common years.
    const safeDay = month === 2 && day === 29 && !validDay(year, 2, 29) ? 28 : day;
    const offsetDays = Math.round((Date.UTC(year, month - 1, safeDay) - refDay) / DAY_MS);
    if (Math.abs(offsetDays) < Math.abs(best.offsetDays)) best = { offsetDays, anniversaryYear: year };
  }
  return best;
}

type Candidate = { key: string; kind: string; date: string | null; people: AtlasPerson[]; place: string | null };

/**
 * Find anniversaries on the reference day; if none, within ±3 days. Never
 * invents anything: an empty vault or one without exact dates returns "none".
 */
export function findOnThisDayAnniversaries(snapshot: AtlasSnapshot | null | undefined, referenceDate: Date): OnThisDayResult {
  if (!snapshot || Number.isNaN(referenceDate.getTime())) return { mode: "none", items: [] };
  const people = new Map(snapshot.people.map((person) => [person.id, person]));
  const places = new Map(snapshot.places.map((place) => [place.id, place]));
  const placeName = (id: string | null, fallback: string | null) => (id ? places.get(id)?.fullName : null) ?? fallback ?? null;
  const candidates: Candidate[] = [];

  for (const person of snapshot.people) {
    if (!isConfirmedDeceased(person)) continue;
    candidates.push({ key: `birth:${person.id}`, kind: "Birth", date: person.birthDate, people: [person], place: placeName(person.birthPlaceId, person.birthPlaceName) });
    candidates.push({ key: `death:${person.id}`, kind: "Death", date: person.deathDate, people: [person], place: placeName(person.deathPlaceId, person.deathPlaceName) });
  }

  for (const relationship of snapshot.relationships) {
    if (relationship.type !== "Couple" || relationship.reviewStatus === "proposed") continue;
    const pair = [people.get(relationship.person1), people.get(relationship.person2)];
    if (!pair.every(isConfirmedDeceased)) continue;
    relationship.facts.forEach((fact, index) => {
      candidates.push({
        key: `rel:${relationship.id}:${index}`,
        kind: titleCase(fact.type || "Marriage"),
        date: fact.date,
        people: pair as AtlasPerson[],
        place: placeName(fact.placeId, fact.placeName),
      });
    });
  }

  const linked = new Map<string, string[]>();
  for (const row of snapshot.personEvents) {
    const list = linked.get(row.eventId);
    if (list) list.push(row.personId);
    else linked.set(row.eventId, [row.personId]);
  }
  for (const event of snapshot.events) {
    const ids = [...new Set(linked.get(event.id) ?? [])];
    // An event must belong to recorded people, and every one of them must be confirmed deceased.
    if (!ids.length) continue;
    const eventPeople = ids.map((id) => people.get(id));
    if (!eventPeople.every(isConfirmedDeceased)) continue;
    candidates.push({
      key: `event:${event.id}`,
      kind: titleCase(event.label || event.type),
      date: event.date,
      people: eventPeople as AtlasPerson[],
      place: placeName(event.placeId, event.placeName),
    });
  }

  const seen = new Set<string>();
  const all: Anniversary[] = [];
  for (const candidate of candidates) {
    const exact = parseExactDate(candidate.date);
    if (!exact) continue;
    const dedupe = `${candidate.kind.toLowerCase()}|${exact.year}-${exact.month}-${exact.day}|${candidate.people.map((p) => p.id).sort().join(",")}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const { offsetDays, anniversaryYear } = nearestAnniversary(exact.month, exact.day, referenceDate);
    if (Math.abs(offsetDays) > ON_THIS_DAY_WINDOW_DAYS) continue;
    const yearsAgo = anniversaryYear - exact.year;
    if (yearsAgo < 1) continue;
    all.push({
      key: candidate.key,
      kind: candidate.kind,
      year: exact.year,
      month: exact.month,
      day: exact.day,
      yearsAgo,
      offsetDays,
      people: candidate.people.map((person) => ({ id: person.id, name: displayName(person) })),
      place: candidate.place,
    });
  }

  const today = all.filter((item) => item.offsetDays === 0).sort((a, b) => a.year - b.year || a.key.localeCompare(b.key));
  if (today.length) return { mode: "today", items: today.slice(0, MAX_ITEMS) };
  const week = all.sort((a, b) => a.offsetDays - b.offsetDays || a.year - b.year || a.key.localeCompare(b.key));
  if (week.length) return { mode: "week", items: week.slice(0, MAX_ITEMS) };
  return { mode: "none", items: [] };
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function formatAnniversaryDate(item: Pick<Anniversary, "day" | "month" | "year">): string {
  return `${item.day} ${MONTH_NAMES[item.month - 1]} ${item.year}`;
}

export function formatOffset(offsetDays: number): string {
  if (offsetDays === 0) return "Today";
  if (offsetDays === 1) return "Tomorrow";
  if (offsetDays === -1) return "Yesterday";
  return offsetDays > 0 ? `In ${offsetDays} days` : `${-offsetDays} days ago`;
}
