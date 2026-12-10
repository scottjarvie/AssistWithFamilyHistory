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

/** Calendar date in the viewer's local calendar (1-based month and day). */
export type CalendarDay = { year: number; month: number; day: number };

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

function resolveCalendarDay(reference: Date | CalendarDay): CalendarDay | null {
  if (reference instanceof Date) {
    if (Number.isNaN(reference.getTime())) return null;
    return {
      year: reference.getFullYear(),
      month: reference.getMonth() + 1,
      day: reference.getDate(),
    };
  }
  if (!validDay(reference.year, reference.month, reference.day)) return null;
  return reference;
}

/** Nearest anniversary of month/day to the reference calendar day, across the year boundary. */
function nearestAnniversary(month: number, day: number, reference: CalendarDay): { offsetDays: number; anniversaryYear: number } {
  const refYear = reference.year;
  const refDay = Date.UTC(refYear, reference.month - 1, reference.day);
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
 *
 * When a `Date` is passed, it is read in the caller's local calendar so "today"
 * follows the viewer's timezone rather than UTC midnight. Multi-participant
 * events fail closed when `persons`, `personEvents`, or `connections` are capped
 * so a trimmed living or unknown-status witness can never leak a shared date.
 */
export function findOnThisDayAnniversaries(
  snapshot: AtlasSnapshot | null | undefined,
  referenceDate: Date | CalendarDay,
): OnThisDayResult {
  const refDay = resolveCalendarDay(referenceDate);
  if (!snapshot || !refDay) return { mode: "none", items: [] };
  const people = new Map(snapshot.people.map((person) => [person.id, person]));
  const places = new Map(snapshot.places.map((place) => [place.id, place]));
  const placeName = (id: string | null, fallback: string | null) => (id ? places.get(id)?.fullName : null) ?? fallback ?? null;
  const candidates: Candidate[] = [];

  for (const person of snapshot.people) {
    if (!isConfirmedDeceased(person)) continue;
    if (!person.birthDateImprecise) {
      candidates.push({ key: `birth:${person.id}`, kind: "Birth", date: person.birthDate, people: [person], place: placeName(person.birthPlaceId, person.birthPlaceName) });
    }
    if (!person.deathDateImprecise) {
      candidates.push({ key: `death:${person.id}`, kind: "Death", date: person.deathDate, people: [person], place: placeName(person.deathPlaceId, person.deathPlaceName) });
    }
  }

  // Collect every person linked to an event or relationship via connections too (e.g. `participated_in`).
  const eventConnectionPeople = new Map<string, string[]>();
  const relationshipConnectionPeople = new Map<string, string[]>();
  for (const connection of snapshot.connections ?? []) {
    if (connection.fromKind === "person" && connection.toKind === "event") {
      const list = eventConnectionPeople.get(connection.toId);
      if (list) list.push(connection.fromId);
      else eventConnectionPeople.set(connection.toId, [connection.fromId]);
    } else if (connection.fromKind === "event" && connection.toKind === "person") {
      const list = eventConnectionPeople.get(connection.fromId);
      if (list) list.push(connection.toId);
      else eventConnectionPeople.set(connection.fromId, [connection.toId]);
    } else if (connection.fromKind === "person" && connection.toKind === "relationship") {
      const list = relationshipConnectionPeople.get(connection.toId);
      if (list) list.push(connection.fromId);
      else relationshipConnectionPeople.set(connection.toId, [connection.fromId]);
    } else if (connection.fromKind === "relationship" && connection.toKind === "person") {
      const list = relationshipConnectionPeople.get(connection.fromId);
      if (list) list.push(connection.toId);
      else relationshipConnectionPeople.set(connection.fromId, [connection.toId]);
    }
  }

  // Fail closed on shared events and couple facts when any participant/connection slice is capped
  // so a dropped living or unknown-status witness can never expose a shared event or marriage date.
  const eventPrivacyGraphCapped = Boolean(
    snapshot.limits?.persons?.capped ||
      snapshot.limits?.personEvents?.capped ||
      snapshot.limits?.connections?.capped,
  );
  const linked = new Map<string, string[]>();
  for (const row of snapshot.personEvents) {
    const list = linked.get(row.eventId);
    if (list) list.push(row.personId);
    else linked.set(row.eventId, [row.personId]);
  }
  const privacyBlockedEventKeys = new Set<string>();
  const eventKindKey = (raw: string | null | undefined) => titleCase(raw || "Event").toLowerCase();
  const couplePairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const privacyBlockedCoupleFactKeys = new Set<string>();
  const privacyBlockedCoupleKinds = new Set<string>();

  for (const relationship of snapshot.relationships) {
    if (relationship.type !== "Couple" || relationship.reviewStatus === "proposed") continue;
    const pair = [people.get(relationship.person1), people.get(relationship.person2)];
    const connectedRelPeople = (relationshipConnectionPeople.get(relationship.id) ?? []).map((id) => people.get(id));
    const relPrivacyBlocked =
      relationship.hasOmittedParticipant === true ||
      !pair.every(isConfirmedDeceased) ||
      !connectedRelPeople.every(isConfirmedDeceased);
    if (!relPrivacyBlocked) continue;
    const pk = couplePairKey(relationship.person1, relationship.person2);
    // Block any matching standalone marriage/union event for this couple too.
    privacyBlockedCoupleKinds.add(`${pk}|marriage`);
    privacyBlockedCoupleKinds.add(`${pk}|divorce`);
    privacyBlockedCoupleKinds.add(`${pk}|annulment`);
    privacyBlockedCoupleKinds.add(`${pk}|engagement`);
    for (const fact of relationship.facts) {
      const factKindKey = eventKindKey(fact.type || "Marriage");
      privacyBlockedCoupleKinds.add(`${pk}|${factKindKey}`);
      const exact = parseExactDate(fact.date);
      if (exact) {
        privacyBlockedCoupleFactKeys.add(`${pk}|${factKindKey}|${exact.year}-${exact.month}-${exact.day}`);
      }
    }
  }

  for (const event of snapshot.events) {
    const participantIds = [...new Set(linked.get(event.id) ?? [])];
    const connectedIds = [...new Set(eventConnectionPeople.get(event.id) ?? [])];
    const allIds = [...new Set([...participantIds, ...connectedIds])];
    const allPeople = allIds.map((id) => people.get(id));
    const typeKey = eventKindKey(event.type);
    const labelKey = eventKindKey(event.label || event.type);
    const exactEvent = parseExactDate(event.date);
    let coupleBlocked = false;
    if (allIds.length >= 2) {
      for (let i = 0; i < allIds.length && !coupleBlocked; i++) {
        for (let j = i + 1; j < allIds.length; j++) {
          const pk = couplePairKey(allIds[i]!, allIds[j]!);
          if (
            privacyBlockedCoupleKinds.has(`${pk}|${typeKey}`) ||
            privacyBlockedCoupleKinds.has(`${pk}|${labelKey}`) ||
            (exactEvent &&
              (privacyBlockedCoupleFactKeys.has(`${pk}|${typeKey}|${exactEvent.year}-${exactEvent.month}-${exactEvent.day}`) ||
                privacyBlockedCoupleFactKeys.has(`${pk}|${labelKey}|${exactEvent.year}-${exactEvent.month}-${exactEvent.day}`)))
          ) {
            coupleBlocked = true;
            break;
          }
        }
      }
    }
    const privacyBlocked = event.hasOmittedParticipant === true || !allPeople.every(isConfirmedDeceased) || coupleBlocked;
    if (privacyBlocked) {
      if (exactEvent && allIds.length) {
        for (const id of allIds) {
          privacyBlockedEventKeys.add(`${id}|${typeKey}|${exactEvent.year}-${exactEvent.month}-${exactEvent.day}`);
          privacyBlockedEventKeys.add(`${id}|${labelKey}|${exactEvent.year}-${exactEvent.month}-${exactEvent.day}`);
        }
      }
      continue;
    }
    if (!allIds.length || eventPrivacyGraphCapped || event.dateImprecise || event.endYear !== null) continue;
    const displayPeople = (participantIds.length ? participantIds : connectedIds).map((id) => people.get(id)!);
    candidates.push({
      key: `event:${event.id}`,
      kind: titleCase(event.label || event.type),
      date: event.date,
      people: displayPeople,
      place: placeName(event.placeId, event.placeName),
    });
  }

  if (!eventPrivacyGraphCapped) {
    for (const relationship of snapshot.relationships) {
      if (relationship.type !== "Couple" || relationship.reviewStatus === "proposed") continue;
      if (relationship.hasOmittedParticipant === true) continue;
      const pair = [people.get(relationship.person1), people.get(relationship.person2)];
      if (!pair.every(isConfirmedDeceased)) continue;
      const connectedRelPeople = (relationshipConnectionPeople.get(relationship.id) ?? []).map((id) => people.get(id));
      if (!connectedRelPeople.every(isConfirmedDeceased)) continue;
      relationship.facts.forEach((fact, index) => {
        if (fact.dateImprecise) return;
        const factKind = titleCase(fact.type || "Marriage");
        const factKindKey = factKind.toLowerCase();
        const exact = parseExactDate(fact.date);
        if (
          exact &&
          (privacyBlockedEventKeys.has(`${relationship.person1}|${factKindKey}|${exact.year}-${exact.month}-${exact.day}`) ||
            privacyBlockedEventKeys.has(`${relationship.person2}|${factKindKey}|${exact.year}-${exact.month}-${exact.day}`))
        ) {
          return;
        }
        candidates.push({
          key: `rel:${relationship.id}:${index}`,
          kind: factKind,
          date: fact.date,
          people: pair as AtlasPerson[],
          place: placeName(fact.placeId, fact.placeName),
        });
      });
    }
  }

  const seen = new Set<string>();
  const all: Anniversary[] = [];
  for (const candidate of candidates) {
    const exact = parseExactDate(candidate.date);
    if (!exact) continue;
    const dedupe = `${candidate.kind.toLowerCase()}|${exact.year}-${exact.month}-${exact.day}|${candidate.people.map((p) => p.id).sort().join(",")}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const { offsetDays, anniversaryYear } = nearestAnniversary(exact.month, exact.day, refDay);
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
