"use client";
/**
 * The operator's "Give 1-Year Friend & Tester Pro Pass" card, driven through
 * /api/usage-limits/pro-passes (Family History has no browser Convex client).
 *
 * Paging keeps every loaded page's own cursor range. After any change the card
 * re-reads exactly those ranges (cursor to endCursor), so nothing is skipped or
 * shown twice when a pass moves, and a page the server asks to split is read in
 * two halves. Filter and search run on the server.
 *
 * Every request is bound to the view (generation, filter, search) it was made
 * for, and the reducer in proPassPages.ts drops a reply for any other view, so
 * changing the filter mid-request can neither mix old rows in nor leave "Show
 * more" stuck. No timers anywhere: requests start from user actions and state
 * changes only.
 */
import { useCallback, useDeferredValue, useEffect, useReducer, useRef, useState } from "react";
import { ProPassAdminPanel } from "@/components/admin/proPasses/ProPassAdminPanel";
import type { ProPassCounts, ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";
import {
  flattenProPassPages,
  initialProPassPages,
  proPassPagesReducer,
  type ProPassLoadedPage,
  type ProPassPagesState,
  type ProPassServerPage,
} from "./proPassPages";

const ENDPOINT = "/api/usage-limits/pro-passes";
export const PRO_PASS_CARD_PAGE_SIZE = 50;
const MAX_SPLIT_DEPTH = 4;

/** A refusal shaped like a ConvexError, so the panel reads `data.message`. */
class ProPassRequestError extends Error {
  readonly data: { code: string; message: string };
  constructor(data: { code: string; message: string }) {
    super(data.message);
    this.data = data;
  }
}

const messageOf = (error: unknown, fallback: string) => (error instanceof ProPassRequestError ? error.data.message : fallback);

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body && typeof body === "object" ? (body as { error?: { code?: unknown; message?: unknown } }).error : undefined;
    throw new ProPassRequestError({
      code: typeof error?.code === "string" ? error.code : "unavailable",
      message: typeof error?.message === "string" ? error.message : "That did not work. Try again.",
    });
  }
  return body as T;
}

type View = Pick<ProPassPagesState, "filter" | "search">;

async function fetchPage(view: View, cursor: string | null, endCursor?: string): Promise<ProPassServerPage> {
  const params = new URLSearchParams({ status: view.filter, search: view.search, numItems: String(PRO_PASS_CARD_PAGE_SIZE) });
  if (cursor !== null) params.set("cursor", cursor);
  if (endCursor !== undefined) params.set("endCursor", endCursor);
  return readJson<ProPassServerPage>(await fetch(`${ENDPOINT}?${params}`, { cache: "no-store" }));
}

async function fetchCounts(view: View): Promise<ProPassCounts> {
  const params = new URLSearchParams({ kind: "count", status: view.filter, search: view.search });
  const result = await readJson<ProPassCounts>(await fetch(`${ENDPOINT}?${params}`, { cache: "no-store" }));
  return { counts: result.counts, exact: result.exact };
}

/** Re-read one loaded range exactly, splitting it when the server says it is too big to read at once. */
async function rereadRange(view: View, page: ProPassLoadedPage, last: boolean, depth = 0): Promise<ProPassLoadedPage[]> {
  const result = await fetchPage(view, page.cursor, page.endCursor);
  if (result.pageStatus === "SplitRequired" && result.splitCursor && depth < MAX_SPLIT_DEPTH) {
    const split = result.splitCursor;
    return [
      ...(await rereadRange(view, { ...page, endCursor: split, isDone: false }, false, depth + 1)),
      ...(await rereadRange(view, { ...page, cursor: split }, last, depth + 1)),
    ];
  }
  return [{ cursor: page.cursor, endCursor: page.endCursor, rows: result.page, isDone: last ? result.isDone : false }];
}

export function FriendProPasses() {
  const [filter, setFilter] = useState<ProPassFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const search = useDeferredValue(searchInput);
  const [state, dispatch] = useReducer(proPassPagesReducer, undefined, () => initialProPassPages());
  // The latest view, for callbacks that start a request; replies are still checked by the reducer.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const genRef = useRef(0);
  const seqRef = useRef(0);

  const loadCounts = useCallback((gen: number, view: View) => {
    const seq = (seqRef.current += 1);
    void fetchCounts(view).then(
      (counts) => dispatch({ type: "counts", gen, seq, counts }),
      () => undefined, // Chips keep showing "–"; the list still works.
    );
  }, []);

  // A new filter or search starts a new view from the newest grant.
  useEffect(() => {
    const gen = (genRef.current += 1);
    const view = { filter, search };
    dispatch({ type: "reset", gen, filter, search });
    void fetchPage(view, null).then(
      (page) => dispatch({ type: "first", gen, page }),
      (error) => dispatch({ type: "failed", gen, message: messageOf(error, "Pro passes could not load.") }),
    );
    loadCounts(gen, view);
  }, [filter, search, loadCounts]);

  const loadMore = useCallback(() => {
    const current = stateRef.current;
    const last = current.pages?.at(-1);
    if (!last || last.isDone || current.loadingFrom !== null) return;
    const { gen } = current;
    const from = last.endCursor;
    dispatch({ type: "more_start", gen, from });
    void fetchPage(current, from).then(
      (page) => dispatch({ type: "more_done", gen, from, page }),
      (error) => dispatch({ type: "more_failed", gen, from, message: messageOf(error, "More passes could not load.") }),
    );
  }, []);

  /** After a change: re-read exactly the loaded ranges of the view shown now, and its counts. */
  const refresh = useCallback(async () => {
    const current = stateRef.current;
    const { gen } = current;
    loadCounts(gen, current);
    const snapshot = current.pages;
    if (!snapshot?.length) return;
    const seq = (seqRef.current += 1);
    dispatch({ type: "refresh_start", gen, seq });
    try {
      const pages: ProPassLoadedPage[] = [];
      for (let index = 0; index < snapshot.length; index += 1) {
        pages.push(...(await rereadRange(current, snapshot[index], index === snapshot.length - 1)));
      }
      dispatch({ type: "refresh_done", gen, seq, snapshotLength: snapshot.length, pages });
    } catch {
      // Keep the rows already shown; the next change or reload reads again.
    }
  }, [loadCounts]);

  const act = useCallback((action: "grant" | "extend" | "revoke" | "regrant") => async (args: unknown) => {
    const result = await readJson<unknown>(await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, args }),
    }));
    await refresh();
    return result;
  }, [refresh]);

  const last = state.pages?.at(-1);
  return (
    <>
      {state.error ? <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-400">{state.error}</p> : null}
      <ProPassAdminPanel
        title="Give 1-Year Friend & Tester Pro Pass"
        passes={state.pages ? flattenProPassPages(state.pages) : undefined}
        hasMore={Boolean(last && !last.isDone)}
        loadingMore={state.loadingFrom !== null}
        onLoadMore={loadMore}
        filter={filter}
        onFilterChange={setFilter}
        search={searchInput}
        onSearchChange={setSearchInput}
        counts={state.counts}
        onGrant={act("grant")}
        onExtend={act("extend")}
        onRevoke={act("revoke")}
        onRegrant={act("regrant")}
      />
    </>
  );
}
