/**
 * The Pro pass card's paging state, as a pure reducer (no React, no fetch).
 *
 * Every request carries the generation of the view it was made for. A new
 * filter or search starts a new generation and clears paging, "Show more" and
 * errors, so a reply for an older view is dropped instead of mixing its rows
 * in or leaving "Show more" stuck. Refreshes and counts also carry a sequence
 * number: only the newest one applies, and a page appended while a refresh was
 * in flight is kept only when it starts exactly where the refreshed pages end.
 */
import { proPassChipCount, type ProPassAdminRow, type ProPassCounts, type ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";
import { DAY_MS, PRO_PASS_EXPIRING_SOON_DAYS } from "@/components/admin/proPasses/pro-passes";

export type ProPassServerPage = {
  page: ProPassAdminRow[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string | null;
  pageStatus?: "SplitRecommended" | "SplitRequired" | null;
};
/** The chip counts plus the next moment any counted live pass changes status (from the server). */
export type ProPassCardCounts = ProPassCounts & { nextStatusChangeAt: number | null };

/** One loaded page: read from `cursor` (null = the newest grant); `endCursor` is the continueCursor it returned. */
export type ProPassLoadedPage = { cursor: string | null; endCursor: string; rows: ProPassAdminRow[]; isDone: boolean };

export type ProPassPagesState = {
  gen: number;
  filter: ProPassFilter;
  search: string;
  pages: ProPassLoadedPage[] | undefined;
  counts: ProPassCardCounts | undefined;
  /** The cursor "Show more" is loading from, or null when idle. */
  loadingFrom: string | null;
  error: string | null;
  /** The first page of this view could not load: show the error and Try again, never "Loading". */
  loadFailed: boolean;
  /** The last re-read after a change failed: the rows shown may be out of date until Try again. */
  stale: boolean;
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
  | { type: "refresh_failed"; gen: number; seq: number; message: string }
  | { type: "counts"; gen: number; seq: number; counts: ProPassCardCounts };

export function initialProPassPages(gen = 0, filter: ProPassFilter = "all", search = ""): ProPassPagesState {
  return { gen, filter, search, pages: undefined, counts: undefined, loadingFrom: null, error: null, loadFailed: false, stale: false, refreshSeq: 0, countSeq: 0 };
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
      return state.pages ? state : { ...state, error: action.message, loadFailed: true };
    case "refresh_start":
      return action.seq > state.refreshSeq ? { ...state, refreshSeq: action.seq } : state;
    case "refresh_done": {
      if (action.seq !== state.refreshSeq || !state.pages) return state;
      // Keep a page "Show more" appended after the refresh took its snapshot, but
      // only when it continues from the cursor the refreshed pages end on; else
      // drop it (nothing is lost: "Show more" reads on from the refreshed end).
      const appended = state.pages.slice(action.snapshotLength);
      const end = action.pages.at(-1);
      const lined = appended.length > 0 && end !== undefined && !end.isDone && appended[0].cursor === end.endCursor;
      return { ...state, pages: lined ? [...action.pages, ...appended] : action.pages, stale: false, error: state.stale ? null : state.error };
    }
    case "refresh_failed":
      return action.seq === state.refreshSeq && state.pages ? { ...state, stale: true, error: action.message } : state;
    case "counts":
      return action.seq >= state.countSeq ? { ...state, counts: action.counts, countSeq: action.seq } : state;
    default:
      return state;
  }
}

/**
 * The grant request as sent to the server: a blank note box sends no note at
 * all, so +1 year or "Give Pro again" through a grant keeps the pass's note
 * (a new pass still starts with none). A typed note is sent as written.
 */
export function proPassGrantBody(args: unknown): unknown {
  if (!args || typeof args !== "object" || !("note" in args)) return args;
  const note = (args as { note?: unknown }).note;
  if (note !== null && note !== undefined && !(typeof note === "string" && note.trim() === "")) return args;
  return Object.fromEntries(Object.entries(args).filter(([key]) => key !== "note"));
}

/** Every loaded row once, in server order (a pass that moved between ranges keeps its first place). */
export function flattenProPassPages(pages: readonly ProPassLoadedPage[]): ProPassAdminRow[] {
  const seen = new Set<string>();
  const rows: ProPassAdminRow[] = [];
  for (const page of pages) for (const row of page.rows) if (!seen.has(row.id)) { seen.add(row.id); rows.push(row); }
  return rows;
}

/** Re-read `pageCount` pages from the newest grant, each from the cursor the one before returned. */
export async function rereadFromStart(
  read: (cursor: string | null) => Promise<ProPassServerPage>, pageCount: number,
): Promise<ProPassLoadedPage[]> {
  const pages: ProPassLoadedPage[] = [];
  let cursor: string | null = null;
  for (let index = 0; index < pageCount; index += 1) {
    const result = await read(cursor);
    pages.push({ cursor, endCursor: result.continueCursor, rows: result.page, isDone: result.isDone });
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
  return pages;
}

/** Never re-check sooner than this, so the expiry refresh can never spin. */
export const PRO_PASS_REFRESH_MIN_MS = 1_000;
/** Read a moment after the boundary, so the server already sees the new status. */
const PRO_PASS_REFRESH_SLACK_MS = 1_000;
/** The largest delay a browser timer accepts. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * Milliseconds until the card should re-read itself: the next moment a shown
 * live pass, or any live pass the server counted (`nextStatusChangeAt`, so an
 * Expired view or a chip updates too), turns "expiring soon" or ends. Null
 * when nothing will change. Boundaries already passed are ignored, and the
 * delay is at least PRO_PASS_REFRESH_MIN_MS, so it can never fire back to back.
 */
export function nextProPassStatusChangeDelay(
  rows: readonly Pick<ProPassAdminRow, "status" | "expiresAt">[], now: number, nextStatusChangeAt: number | null = null,
): number | null {
  let next = nextStatusChangeAt !== null && nextStatusChangeAt > now ? nextStatusChangeAt : Infinity;
  for (const row of rows) {
    if (row.status !== "active" && row.status !== "expiring_soon") continue;
    for (const boundary of [row.expiresAt - PRO_PASS_EXPIRING_SOON_DAYS * DAY_MS, row.expiresAt]) {
      if (boundary > now && boundary < next) next = boundary;
    }
  }
  if (!Number.isFinite(next)) return null;
  return Math.min(MAX_TIMER_MS, Math.max(PRO_PASS_REFRESH_MIN_MS, next - now + PRO_PASS_REFRESH_SLACK_MS));
}

/**
 * The line shown while a search is active: how many passes match it in the
 * chosen filter, and that the chips count only matching passes (the server
 * scopes every chip to the search).
 */
export function proPassSearchSummary(counts: ProPassCounts, filter: ProPassFilter, search: string): string {
  const shown = proPassChipCount(counts, filter);
  const noun = shown === "1" ? "pass matches" : "passes match";
  return `${shown} ${noun} “${search}”. The counts on each filter are for this search.`;
}
