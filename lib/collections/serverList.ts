/**
 * One paging rule for every list that filters, searches or sorts on the server.
 *
 * A Convex read turns each record in scope into a small `ListRow`. This module
 * then counts, orders and slices those rows, so a total, a facet count and a
 * page always describe the same collection. It is pure: no database, no clock.
 */

import { ConvexError } from "convex/values";

type OrderPart = string | number;
export type ListRow = {
  id: string;
  /** The collection's stored order, ascending. Negate a number to put it newest first. */
  at: OrderPart[];
  /** Values this row counts under, per facet. A row can sit under more than one. */
  facets?: Record<string, string[]>;
  /** The chosen sort value. Absent when the list keeps its stored order. */
  sort?: OrderPart;
};
export type FacetCounts = Record<string, Record<string, number>>;
export type ListOrder = { sorted: boolean; descending: boolean };
/**
 * Why an answer does not cover the whole collection yet.
 * - `limit`: the collection is too large to read at once. The list comes in parts,
 *   each searched and ordered on its own, and `nextCursor` reaches the next part.
 * - `updating`: records are still being recalculated, so some may be missing or old.
 */
export type ListGap = "limit" | "updating";
export type ListSummary = {
  /** Pass back with the same filters and sort. Null when the list is finished.
   * A page can be empty and still have one: keep going until it is null. */
  nextCursor: string | null;
  /** Records matching the search and every filter. */
  total: number;
  /** False when `total` is only the number proven so far. */
  totalIsExact: boolean;
  /** Present when the list is not the whole, finally ordered collection. */
  incomplete?: ListGap;
};

const CURSOR = "l1:";
const KEY_LENGTH = 160;
/** Root-collation order for ASCII marks; all of them sort before digits and letters. */
const MARKS = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

/**
 * A plain string whose code-unit order matches `localeCompare(…, {numeric: true})`
 * for names: accents and case are ignored first, and numbers compare by value.
 * Convex functions do not ship the browser's collation tables.
 */
export function sortKey(value: string): string {
  const folded = value.normalize("NFD");
  let primary = "";
  for (const part of folded.replace(/\p{M}/gu, "").toLowerCase().slice(0, KEY_LENGTH).match(/\d+|\D/g) ?? []) {
    if (/^\d/.test(part)) {
      const digits = part.replace(/^0+(?=\d)/, "");
      // Length first, so 9 < 10 without padding every number.
      primary += `0${String.fromCharCode(48 + Math.min(digits.length, 70))}${digits}`;
    } else {
      const mark = MARKS.indexOf(part);
      primary += mark < 0 ? part : String.fromCharCode(2 + mark);
    }
  }
  // Accents, then lower case before upper, settle names that are otherwise equal.
  const accents = folded.toLowerCase().slice(0, KEY_LENGTH);
  const upper = [...folded.slice(0, KEY_LENGTH)].map(c => c === c.toLowerCase() ? "0" : "1").join("");
  return `${primary}\u0001${accents === primary ? "" : accents}\u0001${/1/.test(upper) ? upper : ""}`;
}

const compare = (left: OrderPart, right: OrderPart): number => {
  if (typeof left === "number" && typeof right === "number") return left - right;
  const a = String(left), b = String(right);
  return a < b ? -1 : a > b ? 1 : 0;
};
function compareParts(left: OrderPart[], right: OrderPart[]) {
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const order = compare(left[i] ?? "", right[i] ?? "");
    if (order) return order;
  }
  return 0;
}
type Position = Pick<ListRow, "id" | "at" | "sort">;
function comparePositions(left: Position, right: Position, order: ListOrder) {
  const main = order.sorted ? compare(left.sort ?? "", right.sort ?? "") : compareParts(left.at, right.at);
  return (order.descending ? -main : main) || compare(left.id, right.id);
}

const scopeTag = (scope: unknown) => {
  const text = JSON.stringify(scope);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
};
export const STALE_LIST_CURSOR = "This list changed while you were reading it. Reload the list to continue.";
/** A ConvexError so the reader sees this sentence instead of a masked server error. */
export const staleListCursor = () => new ConvexError(STALE_LIST_CURSOR);
/** One resumable part of a collection too large for a single request. */
export type ListWindow = {
  /** Where reading starts in the stored order. Null is the beginning. */ start: string | null;
  /** Matches, and records of any kind, in the parts already finished. */ matched: number; read: number;
};
const WHOLE: ListWindow = { start: null, matched: 0, read: 0 };
export type ListPosition = { window: ListWindow; after: Position | null };
/** The part a request belongs to, and the last record already shown from it. */
export function openList(cursor: string | null | undefined, scope: unknown): ListPosition {
  if (!cursor) return { window: WHOLE, after: null };
  try {
    if (!cursor.startsWith(CURSOR)) throw new Error();
    const [tag, start, matched, read, row] = JSON.parse(cursor.slice(CURSOR.length)) as [string, string | null, number, number, [string, OrderPart[], OrderPart | null] | null];
    if (tag !== scopeTag(scope) || !(start === null || typeof start === "string") || ![matched, read].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error();
    const window = { start, matched, read };
    if (row === null) return { window, after: null };
    const [id, at, sort] = row;
    if (typeof id !== "string" || !Array.isArray(at)) throw new Error();
    return { window, after: { id, at, ...(sort === null ? {} : { sort }) } };
  } catch {
    throw staleListCursor();
  }
}
/** Resume right after `row`, or at the start of the window when there is none. */
export const positionCursor = (scope: unknown, { start, matched, read }: ListWindow, row: Position | null) =>
  `${CURSOR}${JSON.stringify([scopeTag(scope), start, matched, read, row && [row.id, row.at, row.sort ?? null]])}`;

/** Order the matching rows and cut the page that follows the position. */
export function sliceList(rows: ListRow[], options: {
  order: ListOrder; from: ListPosition; limit: number;
  /** Everything that decides membership and order. A cursor only works with the scope that made it. */
  scope: unknown;
}): { ids: string[]; nextCursor: string | null } {
  const { order, from: { window, after }, limit, scope } = options;
  const rest = (after ? rows.filter(row => comparePositions(row, after, order) > 0) : [...rows])
    .sort((a, b) => comparePositions(a, b, order));
  const page = rest.slice(0, limit), last = page.at(-1);
  return { ids: page.map(row => row.id), nextCursor: last && rest.length > page.length ? positionCursor(scope, window, last) : null };
}

export const matchesFacets = (facets: ListRow["facets"], selected: Record<string, string | undefined>) =>
  Object.entries(selected).every(([key, value]) => !value || !!facets?.[key]?.includes(value));

/** Each facet's counts apply every other filter but ignore that facet's own choice. */
export function countFacets(
  rows: { facets?: ListRow["facets"]; count?: number }[],
  keys: readonly string[],
  selected: Record<string, string | undefined>,
): FacetCounts {
  const counts: FacetCounts = Object.fromEntries(keys.map(key => [key, {}]));
  for (const row of rows) for (const key of keys) {
    if (!matchesFacets(row.facets, { ...selected, [key]: undefined })) continue;
    for (const value of row.facets?.[key] ?? []) counts[key][value] = (counts[key][value] ?? 0) + (row.count ?? 1);
  }
  return counts;
}

/** Read limits for one list request. Past the cap the list continues in another part. */
export const LIST_SCAN = { maxRows: 50_000, pageRows: 4_000, pageBytes: 4_000_000 };
/** Collect index pages from `start`, one bounded transaction at a time. `next` is
 * where the unread records begin, or null once the collection is finished. */
export async function scanList<Page extends { scanned: number; continueCursor: string; isDone: boolean }>(
  read: (cursor: string | null) => Promise<Page>, start: string | null = null, isFull: (scanned: number) => boolean = scanned => scanned >= LIST_SCAN.maxRows,
): Promise<{ pages: Page[]; scanned: number; next: string | null }> {
  const pages: Page[] = [];
  let cursor = start, scanned = 0;
  do {
    const page = await read(cursor);
    pages.push(page); scanned += page.scanned; cursor = page.continueCursor;
    if (page.isDone) return { pages, scanned, next: null };
  } while (!isFull(scanned));
  return { pages, scanned, next: cursor };
}

/** Totals, facets and one page from the rows that already passed the search. */
export function finishList(rows: ListRow[], options: Parameters<typeof sliceList>[1] & {
  facetKeys: readonly string[]; selected: Record<string, string | undefined>;
  /** What `scanList` read for this part. */ scan: { scanned: number; next: string | null };
  updating?: boolean;
}): ListSummary & { ids: string[]; facets: FacetCounts } {
  const { from: { window }, scan, scope } = options;
  const matching = rows.filter(row => matchesFacets(row.facets, options.selected));
  const { ids, nextCursor } = sliceList(matching, options);
  const matched = window.matched + matching.length;
  // A collection read in parts was never counted or ordered at one moment, even at its end.
  const incomplete = window.start !== null || scan.next !== null ? "limit" : options.updating ? "updating" : undefined;
  return {
    ids, total: matched, totalIsExact: !incomplete, ...(incomplete ? { incomplete } : {}),
    nextCursor: nextCursor ?? (scan.next === null ? null : positionCursor(scope, { start: scan.next, matched, read: window.read + scan.scanned }, null)),
    facets: countFacets(rows, options.facetKeys, options.selected),
  };
}
