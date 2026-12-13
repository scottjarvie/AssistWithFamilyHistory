/* eslint-disable @typescript-eslint/no-explicit-any */
import { getDocumentSize } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { searchText, type SearchTable } from "./searchWrites";

// Eight kinds share a transaction. Allow room for the last document (up to
// 1 MiB) in each kind even when all eight stop at their byte budget.
const KIND_BYTES = 900_000;

export type SearchRowCoverage =
  | { source: "text_index"; capped?: true }
  | { source: "recent_window"; windowReached: boolean; matchesOmitted: boolean };

/** Old substring semantics until migration completes; indexed word/prefix search afterwards. */
export async function searchRows<T extends SearchTable>(ctx: QueryCtx, table: T, owner: string, needle: string, limit: number): Promise<{ rows: Doc<T>[]; coverage: SearchRowCoverage }> {
  const state = await ctx.db.query("searchBuildState").withIndex("by_table", (q: any) => q.eq("table", table)).unique();
  // All listed source tables share these field/index definitions.
  const base: any = ctx.db.query(table);
  async function recent(maxRows: number, maxBytes: number, matches: (row: Doc<T>) => boolean) {
    const candidates = base.withIndex("by_owner", (q: any) => q.eq("vaultOwnerId", owner)).order("desc")
      .filter((q: any) => q.eq(q.field("archivedAt"), undefined));
    const rows: Doc<T>[] = [];
    let checked = 0, bytes = 0;
    for await (const candidate of candidates) {
      const row = candidate as Doc<T>;
      checked++;
      bytes += getDocumentSize(row);
      if (matches(row)) rows.push(row);
      if (checked >= maxRows || bytes >= maxBytes) return { rows, windowReached: true };
    }
    return { rows, windowReached: false };
  }
  if (state?.complete && needle) {
    const index = (text: string) => base.withSearchIndex("search_text", (q: any) =>
      q.search("searchText", text).eq("vaultOwnerId", owner).eq("archivedAt", undefined));
    const terms = needle.match(/[\p{L}\p{N}]+/gu) ?? [];
    if (terms.length < 2) {
      const rows: Doc<T>[] = await index(needle).take(limit);
      return { rows, coverage: { source: "text_index" } };
    }
    // Rank with the full query, then reject partial matches. Only the last
    // word may be a prefix. A common surname alone is a poor ranking key.
    const prefix = terms.pop()!;
    const matches = (row: Doc<T>) => {
      const words: string[] = row.searchText?.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      return terms.every(term => words.includes(term)) && words.some(word => word.startsWith(prefix));
    };
    const rows: Doc<T>[] = [];
    let bytes = 0, checked = 0;
    for await (const candidate of index(needle)) {
      const row = candidate as Doc<T>;
      checked++;
      bytes += getDocumentSize(row);
      if (matches(row)) rows.push(row);
      if (rows.length >= limit) break;
      if (checked >= 1_024 || bytes >= KIND_BYTES) return { rows, coverage: { source: "text_index", capped: true } };
      // Only when the ranked window has yielded no full match, reserve up
      // to 24 reads for new records crowded out by common words.
      if (!rows.length && (checked >= 1_000 || bytes >= 800_000)) {
        const latest = await recent(24, KIND_BYTES - bytes, matches);
        return { rows: latest.rows.slice(0, limit), coverage: { source: "text_index", capped: true } };
      }
    }
    return { rows, coverage: { source: "text_index" } };
  }
  const { rows, windowReached } = await recent(251, KIND_BYTES, row => searchText(table, row).toLowerCase().includes(needle));
  return {
    rows: rows.slice(0, limit),
    coverage: { source: "recent_window", windowReached, matchesOmitted: rows.length > limit },
  };
}
