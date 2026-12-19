/**
 * Life-arc helpers for the person Timeline and Places tabs: ages at events,
 * sources that back an event, places grouped by the role they played, and the
 * migration path through them. Pure and display-only.
 */

export type LifeEvent = { _id: string; type: string; customType?: string; date?: { original?: string; year?: number; month?: number; day?: number; approximate?: boolean }; place?: { fullName?: string; name?: string; original?: string; placeId?: string } };
export type LifeFact = { sourceId?: string; factType: string; date?: string; place?: string; status?: string };
export type LifePlace = { _id: string; fullName?: string; name?: string; type?: string; alternateNames?: string[] };

const YEAR = /\b(1[0-9]{3}|20[0-9]{2})\b/;
export const yearOf = (text?: string) => { const match = text?.match(YEAR); return match ? Number(match[1]) : undefined; };
export const eventYear = (event: LifeEvent) => event.date?.year ?? yearOf(event.date?.original);
const placeText = (event: LifeEvent) => event.place?.fullName || event.place?.name || event.place?.original;
export const shortPlace = (place?: string) => place?.split(",").map(part => part.trim()).filter(Boolean).slice(0, 2).join(", ") || undefined;

type DateLike = { year?: number; month?: number; day?: number; original?: string; approximate?: boolean };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const QUALIFIED = /\b(abt|about|bef|before|aft|after|circa|ca|est|estimated|bet|between|or|calc|calculated)\b|[?~]/i;
/** "20 Nov 1825" as a day, month and year, only when the text gives all three and no qualifier. */
function fullDate(text?: string) {
  if (!text || QUALIFIED.test(text)) return undefined;
  const match = text.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(1[0-9]{3}|20[0-9]{2})\b/i);
  return match ? { year: Number(match[3]), month: MONTHS.indexOf(match[2].toLowerCase()), day: Number(match[1]) } : undefined;
}
const resolvedYear = (date?: DateLike) => date?.year ?? yearOf(date?.original);
const ISO = /\b(1[0-9]{3}|20[0-9]{2})-(\d{1,2})(?:-(\d{1,2}))?\b/;
/** US-style numeric dates, "02/18/1850". */
const NUMERIC = /\b(\d{1,2})\/(\d{1,2})\/(1[0-9]{3}|20[0-9]{2})\b/;
/** Month 0–11 from "Feb 1850", "1850-02-18" or "02/18/1850". */
const monthOf = (text?: string) => {
  const iso = text?.match(ISO); if (iso) return Number(iso[2]) - 1;
  const numeric = text?.match(NUMERIC); if (numeric) return Number(numeric[1]) - 1;
  const match = text?.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i); return match ? MONTHS.indexOf(match[1].toLowerCase()) : undefined;
};
const dayOf = (text?: string) => {
  const iso = text?.match(ISO); if (iso?.[3]) return Number(iso[3]);
  const numeric = text?.match(NUMERIC); if (numeric) return Number(numeric[2]);
  const match = text?.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i); if (match) return Number(match[1]);
  // "February 18, 1850" or "Feb. 18 1850".
  const written = text?.match(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\d)/i); return written ? Number(written[1]) : undefined;
};
/** A stored month (1–12) wins over the date text. */
const dateMonth = (date?: DateLike) => date?.month ? date.month - 1 : monthOf(date?.original);

/** Orders events by year, then month and day (stored, or from the date text). Undated events sort first. */
export function eventSortKey(date?: DateLike) {
  const year = resolvedYear(date);
  if (year === undefined) return -Infinity;
  return year * 10000 + ((dateMonth(date) ?? -1) + 1) * 100 + (date?.day ?? dayOf(date?.original) ?? 0);
}

/**
 * Age at an event. Exact only when both dates are written in full with no qualifier;
 * otherwise worked out from the years, which can be a year out, so it is marked approximate.
 */
export function ageAt(birth: DateLike | undefined, event: DateLike | undefined): { age: number; exact: boolean } | undefined {
  const from = birth?.approximate ? undefined : fullDate(birth?.original), to = event?.approximate ? undefined : fullDate(event?.original);
  if (from && to) {
    const age = to.year - from.year - (to.month < from.month || (to.month === from.month && to.day < from.day) ? 1 : 0);
    return age >= 0 && age <= 120 ? { age, exact: true } : undefined;
  }
  const start = resolvedYear(birth), end = resolvedYear(event);
  if (start === undefined || end === undefined) return undefined;
  const age = end - start;
  return age > 0 && age <= 120 ? { age, exact: false } : undefined;
}

/** Which source-fact types describe each event type. */
const FACT_FOR_EVENT: Record<string, string[]> = {
  birth: ["birth"], baptism: ["birth"], christening: ["birth"],
  marriage: ["marriage"], census: ["census_residence"], residence: ["residence", "census_residence"],
  occupation: ["occupation"], death: ["death"], burial: ["burial"], funeral: ["burial"],
};

/** Town and the next level up ("springfield|illinois"), so two Springfields stay apart. */
const town = (place?: string) => place?.split(",").map(part => part.normalize("NFKC").toLocaleLowerCase().trim()).filter(Boolean).slice(0, 2).join("|") || undefined;
/** When the event names a place, the claim must name the same town and region. */
const samePlace = (eventPlace?: string, factPlace?: string) => { const left = town(eventPlace); return !left || left === town(factPlace); };
/** When both dates name a month, it must match. */
const sameMonth = (event?: DateLike, factDate?: string) => { const left = dateMonth(event), right = monthOf(factDate); return left === undefined || right === undefined || left === right; };
/** Days are compared only when both dates give an exact one: a range or "about" date never rules a source out. */
const exactDay = (text?: string) => (text && QUALIFIED.test(text) ? undefined : dayOf(text));
const sameDay = (event?: DateLike, factDate?: string) => {
  const left = event?.approximate ? undefined : event?.day ?? exactDay(event?.original), right = exactDay(factDate);
  return left === undefined || right === undefined || left === right;
};

/**
 * How many distinct sources carry a non-rejected claim of the same kind, year and
 * (when both name one) town as each event. Events carry no source links yet, so this
 * is a match, not proof: the timeline labels it "matching".
 */
export function eventSourceCounts(events: readonly LifeEvent[], facts: readonly LifeFact[]) {
  const counts: Record<string, number> = {};
  const usable = facts.filter(fact => fact.status !== "rejected");
  for (const event of events) {
    const kinds = FACT_FOR_EVENT[event.type];
    const year = eventYear(event);
    if (!kinds || year === undefined) continue;
    const sources = new Set(usable.filter(fact => kinds.includes(fact.factType) && yearOf(fact.date) === year && sameMonth(event.date, fact.date) && sameDay(event.date, fact.date) && samePlace(placeText(event), fact.place)).map(fact => fact.sourceId ?? `${fact.factType}:${fact.date}`));
    if (sources.size) counts[event._id] = sources.size;
  }
  return counts;
}

export const PLACE_ROLES = [
  { id: "birth", label: "Birth & christening", types: ["birth", "baptism", "christening"] },
  { id: "marriage", label: "Marriage", types: ["marriage", "engagement", "divorce"] },
  { id: "residence", label: "Residences & census", types: ["residence", "census", "occupation", "land_record", "education", "military"] },
  { id: "migration", label: "Migration", types: ["immigration", "emigration", "naturalization"] },
  { id: "death", label: "Death & burial", types: ["death", "burial", "funeral", "cremation", "probate"] },
] as const;

export type PlaceRoleGroup = { id: string; label: string; places: Array<{ key: string; label: string; placeId?: string; years: number[]; linked: boolean; names: string[] }> };

/**
 * Places grouped by the role they played in the life. Linked place records
 * come from event placeIds; places only written on a record still show, marked
 * as not linked yet. Places from events with no listed role (adoption, a custom
 * event) land in "Other events"; place records with no event at all in "Also linked".
 */
export function placeRoleGroups(events: readonly LifeEvent[], places: readonly LifePlace[]): PlaceRoleGroup[] {
  const byId = new Map(places.map(place => [String(place._id), place]));
  const used = new Set<string>();
  const groups: PlaceRoleGroup[] = PLACE_ROLES.map(role => {
    const rows = new Map<string, PlaceRoleGroup["places"][number]>();
    for (const event of events) {
      if (!(role.types as readonly string[]).includes(event.type)) continue;
      const placeId = event.place?.placeId ? String(event.place.placeId) : undefined;
      const record = placeId ? byId.get(placeId) : undefined;
      const label = record?.fullName || record?.name || placeText(event);
      if (!label) continue;
      const key = placeId ?? label.toLowerCase();
      const row = rows.get(key) ?? { key, label, placeId: record ? placeId : undefined, years: [], linked: Boolean(record), names: [] };
      for (const name of [record?.fullName, record?.name, ...(record?.alternateNames ?? []), placeText(event)]) if (name && !row.names.includes(name)) row.names.push(name);
      const year = eventYear(event);
      if (year !== undefined && !row.years.includes(year)) row.years.push(year);
      rows.set(key, row);
      if (record) used.add(placeId!);
    }
    return { id: role.id, label: role.label, places: [...rows.values()].map(row => ({ ...row, years: row.years.sort((a, b) => a - b) })) };
  });
  const known = new Set<string>(PLACE_ROLES.flatMap(role => [...role.types]));
  const others = new Map<string, PlaceRoleGroup["places"][number]>();
  for (const event of events) {
    if (known.has(event.type)) continue;
    const placeId = event.place?.placeId ? String(event.place.placeId) : undefined;
    const record = placeId ? byId.get(placeId) : undefined;
    const label = record?.fullName || record?.name || placeText(event);
    if (!label) continue;
    const key = placeId ?? label.toLowerCase();
    const row = others.get(key) ?? { key, label, placeId: record ? placeId : undefined, years: [], linked: Boolean(record), names: [] };
    for (const name of [record?.fullName, record?.name, ...(record?.alternateNames ?? []), placeText(event)]) if (name && !row.names.includes(name)) row.names.push(name);
    const year = eventYear(event);
    if (year !== undefined && !row.years.includes(year)) row.years.push(year);
    others.set(key, row);
    if (record) used.add(placeId!);
  }
  if (others.size) groups.push({ id: "events", label: "Other events", places: [...others.values()].map(row => ({ ...row, years: row.years.sort((a, b) => a - b) })) });
  const rest = places.filter(place => !used.has(String(place._id)));
  if (rest.length) groups.push({ id: "other", label: "Also linked", places: rest.map(place => ({ key: String(place._id), label: place.fullName || place.name || "Unknown place", placeId: String(place._id), years: [], linked: true, names: [place.fullName, place.name, ...(place.alternateNames ?? [])].filter((name): name is string => Boolean(name)) })) });
  return groups.filter(group => group.places.length);
}

/** Dated places in life order, with repeats collapsed: "Bettiscombe, Dorset → Salt Lake City, Salt Lake". */
export function migrationPath(events: readonly LifeEvent[]) {
  const stops: Array<{ place: string; year: number }> = [];
  const dated = events.map(event => ({ event, year: eventYear(event), place: shortPlace(placeText(event)) }))
    .filter((row): row is { event: LifeEvent; year: number; place: string } => row.year !== undefined && Boolean(row.place))
    .sort((a, b) => eventSortKey(a.event.date) - eventSortKey(b.event.date));
  for (const row of dated) if (stops.at(-1)?.place !== row.place) stops.push({ place: row.place, year: row.year });
  return stops;
}
