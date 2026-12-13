/**
 * One paging rule for every list that searches or sorts on the server.
 *
 * Opening a list reads its whole collection once, in bounded steps, and puts the
 * matches in order. That order is saved (`convex/listOrders.ts`), and every later
 * page reads only its own piece of it. So an edit between two pages can never skip
 * or repeat a record, and a later page costs the same however long the list is.
 * This module is pure: no database, no clock.
 */

import { ConvexError } from "convex/values";

type SortValue = string | number;
export type ListRow = {
  id: string;
  facets?: Record<string, string[]>;
  /** The chosen sort value. Absent when the list keeps its stored order. */
  sort?: SortValue;
};
/**
 * Why an answer does not cover the whole collection yet.
 * - `limit`: the collection is too large to read at once. The list comes in parts,
 *   each searched and ordered on its own, and `nextCursor` reaches the next part.
 */
export type ListGap = "limit" | "updating";
export type ListSummary = {
  /** Pass back with the same search and sort. Null when the list is finished.
   * A page can be empty and still have one: keep going until it is null. */
  nextCursor: string | null;
  /** Records matching the search. */
  total: number;
  /** False when `total` is only the number proven so far. */
  totalIsExact: boolean;
  /** Present when the list is not the whole, finally ordered collection. */
  incomplete?: ListGap;
  refineRequired?: boolean;
};

const compare = (left: SortValue, right: SortValue): number =>
  typeof left === "number" && typeof right === "number" ? left - right : String(left) < String(right) ? -1 : String(left) > String(right) ? 1 : 0;
/** Sorted rows, with equal values in id order. Rows without a sort value keep the order they were read in. */
export const orderRows = <Row extends ListRow>(rows: Row[], { sorted, descending }: { sorted: boolean; descending: boolean }): Row[] =>
  sorted ? [...rows].sort((a, b) => (descending ? -1 : 1) * compare(a.sort ?? "", b.sort ?? "") || (a.id < b.id ? -1 : 1)) : rows;

const CURSOR = "l2:";
const scopeTag = (scope: unknown) => {
  const text = JSON.stringify(scope);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
};
export const STALE_LIST_CURSOR = "This list changed while you were reading it. Reload the list to continue.";
/** A ConvexError so the reader sees this sentence instead of a masked server error. */
export const staleListCursor = () => new ConvexError(STALE_LIST_CURSOR);

/** Where a reader is. */
export type ListPosition = {
  /** Where this part of the collection starts in the stored order. Null is the beginning. */ start: string | null;
  /** The saved order being read and the next row in it. Null opens the part. */ saved: { key: string; at: number; size: number; next: string | null } | null;
  /** Matches up to the end of this part, without any that were gone when their page was read. */ matched: number;
  /** Records of any kind up to the end of this part. */ read: number;
  facets?: FacetCounts;
  updating?: boolean;
  /** How the first page counted. A list never changes its meaning halfway. */ mode: string;
};
/** Everything that decides membership and order is in `scope`. A cursor only works with the scope that made it. */
export const listCursor = (scope: unknown, { start, saved, matched, read, mode, facets, updating }: ListPosition) =>
  `${CURSOR}${JSON.stringify([scopeTag(scope), start, saved && [saved.key, saved.at, saved.size, saved.next], matched, read, mode, facets, updating])}`;
export const isListCursor = (cursor: string | null | undefined) => !!cursor?.startsWith(CURSOR);
export function openList(cursor: string | null | undefined, scope: unknown): ListPosition | null {
  if (!cursor) return null;
  try {
    if (!cursor.startsWith(CURSOR)) throw new Error();
    const [tag, start, saved, matched, read, mode, facets, updating] = JSON.parse(cursor.slice(CURSOR.length)) as [string, string | null, [string, number, number, string | null] | null, number, number, string, FacetCounts | null, boolean | null];
    const place = (value: unknown) => value === null || typeof value === "string", count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
    if (tag !== scopeTag(scope) || !place(start) || !count(matched) || !count(read) || typeof mode !== "string") throw new Error();
    if (saved && !(typeof saved[0] === "string" && count(saved[1]) && count(saved[2]) && place(saved[3]))) throw new Error();
    if (facets && Object.values(facets).some(group => !group || typeof group !== "object" || !Object.values(group).every(count))) throw new Error();
    return { ...(facets ? { facets } : {}), ...(updating ? { updating: true } : {}), start, saved: saved && { key: saved[0], at: saved[1], size: saved[2], next: saved[3] }, matched, read, mode };
  } catch {
    throw staleListCursor();
  }
}

/** Read limits for opening a list. Past either total the list continues in another part. */
export const LIST_SCAN = { maxRows: 50_000, maxBytes: 250_000_000, pageRows: 4_000, pageBytes: 4_000_000 };
/** Collect index pages from `start`, one bounded transaction at a time, within one shared
 * row and byte budget. `next` is where the unread records begin, or null at the end. */
export async function scanList<Page extends { scanned: number; bytes: number; continueCursor: string; isDone: boolean }>(
  read: (cursor: string | null) => Promise<Page>, start: string | null = null, full?: () => boolean,
): Promise<{ pages: Page[]; scanned: number; next: string | null }> {
  const pages: Page[] = [];
  let cursor = start, scanned = 0, bytes = 0;
  do {
    const page = await read(cursor);
    pages.push(page); scanned += page.scanned; bytes += page.bytes; cursor = page.continueCursor;
    if (page.isDone) return { pages, scanned, next: null };
  } while (scanned < LIST_SCAN.maxRows && bytes < LIST_SCAN.maxBytes && !full?.());
  return { pages, scanned, next: cursor };
}

export type FacetCounts = Record<string, Record<string, number>>;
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
