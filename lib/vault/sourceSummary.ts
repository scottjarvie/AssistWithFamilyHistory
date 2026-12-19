/**
 * Turns a person's attached sources into scannable rows: what happened, when,
 * where and who else is named, so five rows from one FamilySearch collection
 * no longer look identical. Pure and display-only.
 */

export type SourceSummaryFact = {
  sourceId: string;
  factType: string;
  label: string;
  value: string;
  date?: string;
  place?: string;
  /** Rejected claims never describe a record. */
  status?: string;
};

export type SourceSummaryEntry = {
  source: {
    _id: string;
    title: string;
    type: string;
    url?: string;
    recordDate?: string;
    recordPlace?: { original?: string } | null;
    citationText?: string;
  };
  citations: Array<{ page?: string; extractedText?: string; editedText?: string }>;
};

export type SourceSummary = {
  /** e.g. "Christening", "Marriage". */
  event?: string;
  year?: string;
  place?: string;
  /** The full place text, normalized, for comparing two records (the shown place is shortened). */
  placeKey?: string;
  /** Other people named on the record, e.g. "Father: John Spurdle" (the first three, for display). */
  people: string[];
  /** Everyone named, sorted, for the duplicate check. */
  peopleKey?: string;
  /** A short line of text when nothing structured is available. */
  snippet?: string;
  /** True when the record has indexed facts, a date/place, or any text. */
  hasContent: boolean;
};

const EVENT_TYPES = ["birth", "death", "burial", "marriage", "census_residence", "residence", "occupation"];
const EVENT_NAMES: Record<string, string> = {
  birth: "Birth",
  death: "Death",
  burial: "Burial",
  marriage: "Marriage",
  census_residence: "Census",
  residence: "Residence",
  occupation: "Occupation",
};
const RELATED = /\b(father|mother|parent|spouse|husband|wife|bride|groom|child|son|daughter|witness|informant|sibling|brother|sister)\b/i;

function yearOf(text?: string) {
  return text?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[1];
}

function shortPlace(place?: string) {
  if (!place) return undefined;
  const parts = place.split(",").map(part => part.trim()).filter(Boolean);
  return parts.slice(0, 2).join(", ") || undefined;
}

function firstLine(text?: string, max = 120) {
  const line = text?.replace(/\s+/g, " ").trim();
  if (!line) return undefined;
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** Place text that names no place at all. */
const NO_PLACE = /^(unknown|not stated|not given|none|n\/?a|-+|\?+)$/i;
const realPlace = (place?: string) => { const text = place?.trim(); return text && !NO_PLACE.test(text) ? text : undefined; };

/**
 * `showText`: may a record's own text become the row's snippet? Only for people confirmed
 * deceased, matching how claim excerpts are withheld for living or unknown-status people.
 */
export type SummaryOptions = { showText?: boolean };

export function summarizeSource(entry: SourceSummaryEntry, facts: readonly SourceSummaryFact[], { showText = false }: SummaryOptions = {}): SourceSummary {
  const own = facts.filter(fact => fact.sourceId === String(entry.source._id) && fact.status !== "rejected");
  const eventFact = own.find(fact => EVENT_TYPES.includes(fact.factType)) ?? own.find(fact => fact.factType === "other" && !RELATED.test(fact.label));
  const label = eventFact?.label?.trim();
  const event = label && !/^(event|fact|other)$/i.test(label) ? label : eventFact ? EVENT_NAMES[eventFact.factType] : undefined;
  const year = yearOf(eventFact?.date) ?? yearOf(entry.source.recordDate) ?? yearOf(own.find(fact => fact.date)?.date);
  const rawPlace = realPlace(eventFact?.place) ?? realPlace(entry.source.recordPlace?.original) ?? realPlace(own.find(fact => realPlace(fact.place))?.place);
  const place = shortPlace(rawPlace);
  const placeKey = rawPlace?.normalize("NFKC").toLocaleLowerCase().replace(/[\s,]+/g, " ").trim() || undefined;
  const named = [...new Set(own.filter(fact => RELATED.test(fact.label) && fact.value.trim()).map(fact => `${fact.label}: ${fact.value.trim()}`))];
  const people = named.slice(0, 3);
  const text = entry.citations.map(citation => citation.extractedText?.trim() || citation.editedText?.trim()).find(Boolean) || entry.source.citationText?.trim();
  const snippet = showText && !event && !year && !place && people.length === 0 ? firstLine(text) : undefined;
  return {
    event,
    year,
    place,
    placeKey,
    people,
    peopleKey: [...new Set([...named].map(name => name.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase()))].sort().join("|"),
    snippet,
    hasContent: own.length > 0 || Boolean(entry.source.recordDate || entry.source.recordPlace?.original || text),
  };
}

/** One readable line: "Christening · 1825 · Bettiscombe, Dorset". */
export function sourceSummaryLine(summary: SourceSummary) {
  return [summary.event, summary.year, summary.place].filter(Boolean).join(" · ");
}

function duplicateSignature(summary: SourceSummary) {
  if (!summary.event || !summary.year || !summary.placeKey) return undefined;
  return [summary.event, summary.year, summary.placeKey, summary.peopleKey ?? summary.people.join("|")].join("·").toLocaleLowerCase();
}

export type SourceGroup<T> = {
  title: string;
  rows: Array<{ entry: T; summary: SourceSummary; duplicateOf?: number }>;
};

/**
 * Groups sources sharing a collection title, keeping first-seen order, and
 * flags a row as a possible duplicate only when its event, year, full place
 * and named people all match an earlier row in the same group. Event, year and
 * place must all be known: two records with no place are not proof of anything.
 */
export function groupSources<T extends SourceSummaryEntry>(entries: readonly T[], facts: readonly SourceSummaryFact[], options: SummaryOptions = {}): SourceGroup<T>[] {
  const groups = new Map<string, SourceGroup<T>>();
  for (const entry of entries) {
    const key = entry.source.title.trim().toLowerCase();
    const group = groups.get(key) ?? { title: entry.source.title, rows: [] };
    groups.set(key, group);
    const summary = summarizeSource(entry, facts, options);
    const signature = duplicateSignature(summary);
    const earlier = signature ? group.rows.findIndex(row => duplicateSignature(row.summary) === signature) : -1;
    group.rows.push({ entry, summary, duplicateOf: earlier >= 0 ? earlier : undefined });
  }
  return [...groups.values()];
}
