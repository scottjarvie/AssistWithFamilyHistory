/* eslint-disable @typescript-eslint/no-explicit-any */
import { getDocumentSize } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { searchText, type SearchTable } from "./searchWrites";

export type SearchRowCoverage =
  | { source: "text_index"; capped?: true }
  | { source: "recent_window"; windowReached: boolean; matchesOmitted: boolean };

/** Old substring semantics until migration completes; indexed word/prefix search afterwards. */
export async function searchRows<T extends SearchTable>(ctx: QueryCtx, table: T, owner: string, needle: string, limit: number): Promise<{ rows: Doc<T>[]; coverage: SearchRowCoverage }> {
  const state = await ctx.db.query("searchBuildState").withIndex("by_table", (q: any) => q.eq("table", table)).unique();
  // All listed source tables share these field/index definitions.
  const base: any = ctx.db.query(table);
  if (state?.complete && needle) {
    const index = (text: string) => base.withSearchIndex("search_text", (q: any) =>
      q.search("searchText", text).eq("vaultOwnerId", owner).eq("archivedAt", undefined));
    const terms = needle.match(/[\p{L}\p{N}]+/gu) ?? [];
    if (terms.length < 2) {
      const rows: Doc<T>[] = await index(needle).take(limit);
      return { rows, coverage: { source: "text_index" } };
    }
    // The ranked index can also return partial matches. Require every word,
    // allowing a prefix only for the last one. A rare final term can prove
    // completeness without walking thousands of partial hits.
    const prefix = terms.pop()!;
    const matches = (row: Doc<T>) => {
      const words: string[] = row.searchText?.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      return terms.every(term => words.includes(term)) && words.some(word => word.startsWith(prefix));
    };
    const rows: Doc<T>[] = [];
    let bytes = 0, checked = 0;
    for await (const candidate of index(prefix)) {
      const row = candidate as Doc<T>;
      checked++;
      bytes += getDocumentSize(row);
      if (matches(row)) rows.push(row);
      if (rows.length >= limit) break;
      if (checked >= 1_024 || bytes >= 900_000) return { rows, coverage: { source: "text_index", capped: true } };
    }
    return { rows, coverage: { source: "text_index" } };
  }
  const windowSize = 251;
  const candidates: Doc<T>[] = await base.withIndex("by_owner", (q: any) => q.eq("vaultOwnerId", owner)).order("desc").filter((q: any) => q.eq(q.field("archivedAt"), undefined)).take(windowSize);
  const matches = candidates.filter(row => searchText(table, row).toLowerCase().includes(needle));
  return {
    rows: matches.slice(0, limit),
    // A full window cannot tell whether there are older eligible rows.
    coverage: { source: "recent_window", windowReached: candidates.length === windowSize, matchesOmitted: matches.length > limit },
  };
}
