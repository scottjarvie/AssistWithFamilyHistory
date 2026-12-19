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
    /** Optional backend hint; otherwise inferred from the title and facts. */
    recordType?: string;
    /** Optional backend-supplied count of indexed fields / short preview. */
    claimCount?: number;
    contentPreview?: string;
  };
  /** `withheld`: this citation has text, kept out of the page because the person may be living. */
  citations: Array<{ page?: string; extractedText?: string; editedText?: string; withheld?: boolean }>;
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
  kind: SourceKind;
  /** Up to ~240 characters of extracted text or indexed fields. */
  preview?: string;
  /** Claims (indexed facts) read from this source. */
  claimCount: number;
  /** Year used for chronological sorting. */
  sortYear?: number;
};

export const SOURCE_KINDS = ["Census", "Church", "Vital", "Immigration", "Headstone", "Tree", "Other"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const KIND_PATTERNS: [SourceKind, RegExp][] = [
  ["Census", /\bcensus|\benumeration/],
  ["Headstone", /\bgraves?\b|find a grave|billiongraves|\bcemeter|\bheadstones?\b|burial ground|\binterments?\b|\btombstones?\b/],
  ["Immigration", /\bpassengers?\b|\bimmigra|\bemigra|\bnaturali[sz]|\bships?\b|\bcrossings?\b|\bpioneers?\b|\barrivals?\b|\bborder\b/],
  ["Tree", /family ?trees?|ancestral file|\bpedigree|\bgenealogies\b|international genealogical index|\bigi\b|online trees?|member trees?|compiled trees?/],
  ["Church", /\bparish|\bbaptis|\bchristening|\bchurch|\bbishop|\bcatholic|\bmethodist|\bcongregational|\bpresbyter|\bchapel|\bdiocese|ward records?|\blds\b/],
  ["Vital", /\bbirths?\b|\bdeaths?\b|\bmarriages?\b|\bvital\b|civil registration|\bcertificates?\b|\bregistrar|\bobituar|\bprobate|\bwills?\b/],
];
const kindOf = (text?: string) => { const words = text?.toLowerCase().replace(/[_-]+/g, " "); return words ? KIND_PATTERNS.find(([, pattern]) => pattern.test(words))?.[0] : undefined; };

/**
 * Census, parish register, civil vital record, passenger list, grave or online tree.
 * A backend record-type hint wins over the collection title; whole words only, so
 * "Hargrave" is not a grave and "Goodwill" is not a will.
 */
export function sourceKind(title: string, recordType?: string, factTypes: readonly string[] = [], storedType?: string): SourceKind {
  const hinted = kindOf(recordType);
  if (hinted) return hinted;
  const titled = kindOf(title);
  if (titled) return titled;
  // The stored source type (e.g. "church_record") is a last word before the facts.
  const typed = kindOf(storedType);
  if (typed) return typed;
  if (factTypes.includes("census_residence")) return "Census";
  return "Other";
}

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
  const citationText = entry.citations.map(citation => citation.extractedText?.trim() || citation.editedText?.trim()).find(Boolean);
  const text = citationText || entry.source.citationText?.trim();
  // Indexed facts already show as the summary line and people, so the preview is real text only.
  // The citation's own extracted text first, then the stored content preview, then the source's citation line.
  const previewSource = citationText || entry.source.contentPreview?.trim() || entry.source.citationText?.trim();
  const snippet = showText && !event && !year && !place && people.length === 0 ? firstLine(previewSource) : undefined;
  // The record's own date orders the list; the event year is the fallback.
  const sortYear = Number(yearOf(entry.source.recordDate) ?? year) || undefined;
  return {
    event,
    year,
    place,
    placeKey,
    people,
    peopleKey: [...new Set([...named].map(name => name.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase()))].sort().join("|"),
    snippet,
    hasContent: own.length > 0 || Boolean(entry.source.recordDate || entry.source.recordPlace?.original || text || entry.source.contentPreview || entry.source.claimCount || entry.citations.some(citation => citation.withheld)),
    kind: sourceKind(entry.source.title, entry.source.recordType, own.map(fact => fact.factType), entry.source.type),
    preview: snippet || !showText ? undefined : firstLine(previewSource, 240),
    claimCount: Math.max(own.length, entry.source.claimCount ?? 0),
    sortYear,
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

type SourceCitation = { page?: string; extractedText?: string; editedText?: string; withheld?: boolean };
/** One drawn row of a person's Sources list: display fields only. */
export type SourceRow = { id: string; title: string; url?: string; type?: string; summary: SourceSummary; duplicateOf?: number; position: number; size: number; citations: SourceCitation[] };
type SourceDoc = SourceSummaryEntry["source"];

/**
 * Server-side projection for the Sources list, so only what the list draws reaches the browser:
 * no notes, metadata or claim excerpts. Rejected claims do not count or summarize a record.
 * The source's own citation text and content preview are shown only for people confirmed
 * deceased, matching how claim excerpts are withheld for living or unknown-status people.
 */
export function projectSourceRows(
  entries: readonly { source: SourceDoc; citations: readonly SourceCitation[] }[],
  facts: readonly (SourceSummaryFact & { status?: string })[],
  person: { living?: boolean; livingStatusUnknown?: boolean },
): SourceRow[] {
  const deceased = person.living === false && !person.livingStatusUnknown;
  const usable = facts.filter(fact => fact.status !== "rejected").map(fact => ({ sourceId: String(fact.sourceId), factType: fact.factType, label: fact.label, value: fact.value, date: fact.date, place: fact.place }));
  const safe = entries.map(({ source, citations }) => ({
    source: {
      _id: String(source._id), title: source.title, type: source.type, url: source.url, recordDate: source.recordDate,
      recordPlace: source.recordPlace?.original ? { original: source.recordPlace.original } : undefined,
      recordType: source.recordType, claimCount: source.claimCount,
      citationText: deceased ? source.citationText : undefined,
      contentPreview: deceased ? source.contentPreview : undefined,
    },
    // Citation bodies reach the page only for people confirmed deceased; otherwise the row only knows text exists.
    citations: citations.map(citation => deceased
      ? { page: citation.page, extractedText: citation.extractedText, editedText: citation.editedText }
      : { page: citation.page, withheld: Boolean(citation.extractedText?.trim() || citation.editedText?.trim()) || undefined }),
  }));
  return groupSources(safe, usable, { showText: deceased }).flatMap(group => group.rows.map((row, position) => ({
    id: row.entry.source._id, title: row.entry.source.title, url: row.entry.source.url, type: row.entry.source.type, summary: row.summary,
    duplicateOf: row.duplicateOf, position, size: group.rows.length, citations: row.entry.citations,
  })));
}
