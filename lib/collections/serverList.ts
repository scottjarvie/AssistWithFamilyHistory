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
export type ListSummary = {
  /** Pass back with the same filters and sort. Null when the list is finished. */
  nextCursor: string | null;
  /** Records matching the search and every filter, across the whole collection. */
  total: number;
  /** False only when a read limit was reached. `total` is then a proven minimum. */
  totalIsExact: boolean;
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
export function readCursor(cursor: string, scope: unknown): Position {
  try {
    if (!cursor.startsWith(CURSOR)) throw new Error();
    const [tag, id, at, sort] = JSON.parse(cursor.slice(CURSOR.length)) as [string, string, OrderPart[], OrderPart | null];
    if (tag !== scopeTag(scope) || typeof id !== "string" || !Array.isArray(at)) throw new Error();
    return { id, at, ...(sort === null ? {} : { sort }) };
  } catch {
    throw staleListCursor();
  }
}

/** Order the matching rows and cut the page that follows `cursor`. */
export function sliceList(rows: ListRow[], options: {
  order: ListOrder; cursor: string | null | undefined; limit: number;
  /** Everything that decides membership and order. A cursor only works with the scope that made it. */
  scope: unknown;
}): { ids: string[]; nextCursor: string | null } {
  const { order, cursor, limit, scope } = options;
  const start = cursor ? readCursor(cursor, scope) : null;
  const rest = (start ? rows.filter(row => comparePositions(row, start, order) > 0) : [...rows])
    .sort((a, b) => comparePositions(a, b, order));
  const page = rest.slice(0, limit), last = page.at(-1);
  return {
    ids: page.map(row => row.id),
    nextCursor: last && rest.length > page.length
      ? `${CURSOR}${JSON.stringify([scopeTag(scope), last.id, last.at, last.sort ?? null])}` : null,
  };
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

/** Read limits for one list request. Past the cap a total is reported as a minimum. */
export const LIST_SCAN = { maxRows: 50_000, pageRows: 4_000, pageBytes: 4_000_000 } as const;
/** Collect every index page of a scan, one bounded transaction at a time. */
export async function scanList<Page extends { scanned: number; continueCursor: string; isDone: boolean }>(
  read: (cursor: string | null) => Promise<Page>, maxRows: number = LIST_SCAN.maxRows,
): Promise<{ pages: Page[]; complete: boolean }> {
  const pages: Page[] = [];
  let cursor: string | null = null, scanned = 0;
  while (scanned < maxRows) {
    const page: Page = await read(cursor);
    pages.push(page); scanned += page.scanned; cursor = page.continueCursor;
    if (page.isDone) return { pages, complete: true };
  }
  return { pages, complete: false };
}

/** Totals, facets and one page from the rows that already passed the search. */
export function finishList(rows: ListRow[], options: Parameters<typeof sliceList>[1] & {
  facetKeys: readonly string[]; selected: Record<string, string | undefined>; complete: boolean;
}): ListSummary & { ids: string[]; facets: FacetCounts } {
  const matching = rows.filter(row => matchesFacets(row.facets, options.selected));
  return {
    ...sliceList(matching, options), total: matching.length, totalIsExact: options.complete,
    facets: countFacets(rows, options.facetKeys, options.selected),
  };
}
