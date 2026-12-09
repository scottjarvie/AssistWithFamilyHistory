/**
 * Comparative multi-person timeline: lifespan bars, dated events, overlapping
 * historical context bands and source gaps longer than the gap threshold.
 */
import { immediateFamilyIds, indexAtlas, personName, placeLabel, targetKey, type AtlasIndex } from "./graph";
import type { AtlasPerson, AtlasSnapshot } from "./types";

export const SOURCE_GAP_YEARS = 10;
const MAX_LIFESPAN = 110;

export type TimelineEventMark = {
  eventId: string;
  label: string;
  year: number;
  endYear: number | null;
  place: string | null;
  role: string;
  sourced: boolean;
};

export type TimelineGap = { fromYear: number; toYear: number; years: number };

export type TimelineRow = {
  person: AtlasPerson;
  name: string;
  startYear: number | null;
  endYear: number | null;
  /** True when a bound was inferred from events or the present, not a recorded vital. */
  startEstimated: boolean;
  endEstimated: boolean;
  events: TimelineEventMark[];
  sourcedYears: number[];
  gaps: TimelineGap[];
};

export type TimelineContextBand = {
  id: string;
  title: string;
  topic: string;
  startYear: number;
  endYear: number;
  place: string | null;
  /** True when the context is tied to a place one of the rows touched. */
  local: boolean;
};

export type ComparativeTimeline = {
  rows: TimelineRow[];
  startYear: number;
  endYear: number;
  ticks: number[];
  contexts: TimelineContextBand[];
  undatedPeople: AtlasPerson[];
};

function sourcedYearsFor(index: AtlasIndex, person: AtlasPerson, events: TimelineEventMark[]): number[] {
  const years = new Set<number>();
  for (const claim of index.claimsByPerson.get(person.id) ?? []) {
    if (claim.status === "rejected") continue;
    if (claim.year !== null) years.add(claim.year);
    else {
      const source = index.sources.get(claim.sourceId);
      const year = source?.recordYear ?? source?.startYear ?? null;
      if (year !== null) years.add(year);
    }
  }
  for (const mark of events) if (mark.sourced) years.add(mark.year);
  for (const citationId of index.citationIdsByTarget.get(targetKey("person", person.id)) ?? []) {
    const citation = index.citations.get(citationId);
    const source = citation ? index.sources.get(citation.sourceId) : undefined;
    const year = source?.recordYear ?? source?.startYear ?? null;
    if (year !== null) years.add(year);
  }
  return [...years].sort((a, b) => a - b);
}

/** Gaps longer than `threshold` years between sourced years, including the lifespan edges. */
export function detectSourceGaps(start: number | null, end: number | null, sourcedYears: number[], threshold = SOURCE_GAP_YEARS): TimelineGap[] {
  if (start === null || end === null || end < start) return [];
  const inside = sourcedYears.filter((year) => year >= start && year <= end);
  const anchors = [start, ...inside, end];
  const gaps: TimelineGap[] = [];
  for (let i = 1; i < anchors.length; i++) {
    const years = anchors[i] - anchors[i - 1];
    if (years > threshold) gaps.push({ fromYear: anchors[i - 1], toYear: anchors[i], years });
  }
  return gaps;
}

function niceTicks(start: number, end: number): number[] {
  const span = Math.max(1, end - start);
  const step = span > 300 ? 50 : span > 150 ? 25 : span > 60 ? 10 : 5;
  const ticks: number[] = [];
  for (let year = Math.ceil(start / step) * step; year <= end; year += step) ticks.push(year);
  return ticks;
}

/** Focus person plus immediate family, in a sensible comparison order. */
export function defaultTimelinePeople(snapshot: AtlasSnapshot, focusPersonId: string | null): string[] {
  if (!focusPersonId) return [];
  return immediateFamilyIds(indexAtlas(snapshot), focusPersonId).slice(0, 24);
}

export function buildComparativeTimeline(
  snapshot: AtlasSnapshot,
  personIds: string[],
  options: { gapYears?: number; currentYear?: number } = {},
): ComparativeTimeline {
  const index = indexAtlas(snapshot);
  const currentYear = options.currentYear ?? new Date().getUTCFullYear();
  const rows: TimelineRow[] = [];
  const undatedPeople: AtlasPerson[] = [];
  const touchedPlaces = new Set<string>();
  const seen = new Set<string>();
  for (const id of personIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const person = index.people.get(id);
    if (!person) continue;
    const events: TimelineEventMark[] = (index.eventsByPerson.get(id) ?? [])
      .filter((link) => link.event.year !== null)
      .map((link) => {
        if (link.event.placeId) touchedPlaces.add(link.event.placeId);
        return {
          eventId: link.event.id,
          label: link.event.label,
          year: link.event.year as number,
          endYear: link.event.endYear,
          place: placeLabel(index, link.event.placeId, link.event.placeName),
          role: link.role,
          sourced: (index.citationIdsByTarget.get(targetKey("event", link.event.id)) ?? []).length > 0,
        };
      })
      .sort((a, b) => a.year - b.year || a.label.localeCompare(b.label));
    if (person.birthPlaceId) touchedPlaces.add(person.birthPlaceId);
    if (person.deathPlaceId) touchedPlaces.add(person.deathPlaceId);
    const eventYears = events.map((mark) => mark.year);
    let startYear = person.birthYear;
    let startEstimated = false;
    if (startYear === null && eventYears.length) {
      startYear = Math.min(...eventYears);
      startEstimated = true;
    }
    let endYear = person.deathYear;
    let endEstimated = false;
    if (endYear === null) {
      endEstimated = true;
      if (person.living) endYear = currentYear;
      else if (eventYears.length) endYear = Math.max(...eventYears, startYear ?? -Infinity);
      else if (startYear !== null) endYear = Math.min(currentYear, startYear + 70);
    }
    if (startYear !== null && endYear !== null && endYear - startYear > MAX_LIFESPAN && endEstimated) endYear = startYear + MAX_LIFESPAN;
    if (startYear === null && endYear !== null && !endEstimated) {
      startYear = endYear;
      startEstimated = true;
    }
    if (startYear === null || endYear === null) {
      undatedPeople.push(person);
      continue;
    }
    const sourcedYears = sourcedYearsFor(index, person, events);
    rows.push({
      person,
      name: personName(person),
      startYear,
      endYear,
      startEstimated,
      endEstimated,
      events,
      sourcedYears,
      gaps: detectSourceGaps(startYear, endYear, sourcedYears, options.gapYears ?? SOURCE_GAP_YEARS),
    });
  }
  rows.sort((a, b) => (a.startYear ?? 0) - (b.startYear ?? 0) || a.name.localeCompare(b.name));
  const starts = rows.map((row) => row.startYear as number);
  const ends = rows.map((row) => row.endYear as number);
  const startYear = rows.length ? Math.floor((Math.min(...starts) - 5) / 10) * 10 : currentYear - 100;
  const endYear = rows.length ? Math.min(currentYear + 5, Math.ceil((Math.max(...ends) + 5) / 10) * 10) : currentYear;
  const contexts: TimelineContextBand[] = snapshot.contexts
    .filter((context) => context.endYear >= startYear && context.startYear <= endYear)
    .map((context) => ({
      id: context.id,
      title: context.title,
      topic: context.topic,
      startYear: Math.max(context.startYear, startYear),
      endYear: Math.min(context.endYear, endYear),
      place: placeLabel(index, context.placeId, null),
      local: context.placeId ? touchedPlaces.has(context.placeId) : false,
    }))
    .sort((a, b) => Number(b.local) - Number(a.local) || a.startYear - b.startYear || a.title.localeCompare(b.title))
    .slice(0, 12)
    .sort((a, b) => a.startYear - b.startYear || a.title.localeCompare(b.title));
  return { rows, startYear, endYear, ticks: niceTicks(startYear, endYear), contexts, undatedPeople };
}
