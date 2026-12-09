/**
 * The Pro pass card's paging state, as a pure reducer (no React, no fetch).
 *
 * Every request carries the generation of the view it was made for. A new
 * filter or search starts a new generation and clears paging, "Show more" and
 * errors, so a reply for an older view is dropped instead of mixing its rows
 * in or leaving "Show more" stuck. Refreshes and counts also carry a sequence
 * number: only the newest one applies, and a page appended while a refresh was
 * in flight is kept.
 */
import type { ProPassAdminRow, ProPassCounts, ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";

export type ProPassServerPage = {
  page: ProPassAdminRow[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string | null;
  pageStatus?: "SplitRecommended" | "SplitRequired" | null;
};
/** One loaded range: from `cursor` (null = the newest grant) up to `endCursor`. */
export type ProPassLoadedPage = { cursor: string | null; endCursor: string; rows: ProPassAdminRow[]; isDone: boolean };

export type ProPassPagesState = {
  gen: number;
  filter: ProPassFilter;
  search: string;
  pages: ProPassLoadedPage[] | undefined;
  counts: ProPassCounts | undefined;
  /** The cursor "Show more" is loading from, or null when idle. */
  loadingFrom: string | null;
  error: string | null;
  refreshSeq: number;
  countSeq: number;
};

export type ProPassPagesAction =
  | { type: "reset"; gen: number; filter: ProPassFilter; search: string }
  | { type: "first"; gen: number; page: ProPassServerPage }
  | { type: "more_start"; gen: number; from: string }
  | { type: "more_done"; gen: number; from: string; page: ProPassServerPage }
  | { type: "more_failed"; gen: number; from: string; message: string }
  | { type: "failed"; gen: number; message: string }
  | { type: "refresh_start"; gen: number; seq: number }
  | { type: "refresh_done"; gen: number; seq: number; snapshotLength: number; pages: ProPassLoadedPage[] }
  | { type: "counts"; gen: number; seq: number; counts: ProPassCounts };

export function initialProPassPages(gen = 0, filter: ProPassFilter = "all", search = ""): ProPassPagesState {
  return { gen, filter, search, pages: undefined, counts: undefined, loadingFrom: null, error: null, refreshSeq: 0, countSeq: 0 };
}

export function proPassPagesReducer(state: ProPassPagesState, action: ProPassPagesAction): ProPassPagesState {
  if (action.type === "reset") return action.gen > state.gen ? initialProPassPages(action.gen, action.filter, action.search) : state;
  // A reply for an older filter or search never touches this view.
  if (action.gen !== state.gen) return state;
  switch (action.type) {
    case "first":
      if (state.pages) return state;
      return { ...state, pages: [{ cursor: null, endCursor: action.page.continueCursor, rows: action.page.page, isDone: action.page.isDone }] };
    case "more_start": {
      const last = state.pages?.at(-1);
      if (state.loadingFrom !== null || !last || last.isDone || last.endCursor !== action.from) return state;
      return { ...state, loadingFrom: action.from, error: null };
    }
    case "more_done": {
      const last = state.pages?.at(-1);
      if (!state.pages || state.loadingFrom !== action.from || !last || last.endCursor !== action.from) return { ...state, loadingFrom: null };
      return {
        ...state,
        loadingFrom: null,
        pages: [...state.pages, { cursor: action.from, endCursor: action.page.continueCursor, rows: action.page.page, isDone: action.page.isDone }],
      };
    }
    case "more_failed":
      return state.loadingFrom === action.from ? { ...state, loadingFrom: null, error: action.message } : state;
    case "failed":
      return { ...state, error: action.message };
    case "refresh_start":
      return action.seq > state.refreshSeq ? { ...state, refreshSeq: action.seq } : state;
    case "refresh_done": {
      if (action.seq !== state.refreshSeq || !state.pages) return state;
      // Keep any page "Show more" appended after the refresh took its snapshot.
      const appended = state.pages.slice(action.snapshotLength);
      const pages = [...action.pages, ...appended];
      if (appended.length && pages.length > appended.length) {
        // The re-read last range is no longer the last one.
        const index = action.pages.length - 1;
        pages[index] = { ...pages[index], isDone: false };
      }
      return { ...state, pages };
    }
    case "counts":
      return action.seq >= state.countSeq ? { ...state, counts: action.counts, countSeq: action.seq } : state;
    default:
      return state;
  }
}

/** Every loaded row once, in server order (a pass that moved between ranges keeps its first place). */
export function flattenProPassPages(pages: readonly ProPassLoadedPage[]): ProPassAdminRow[] {
  const seen = new Set<string>();
  const rows: ProPassAdminRow[] = [];
  for (const page of pages) for (const row of page.rows) if (!seen.has(row.id)) { seen.add(row.id); rows.push(row); }
  return rows;
}
