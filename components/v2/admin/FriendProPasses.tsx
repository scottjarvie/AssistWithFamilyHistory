"use client";
/**
 * The operator's "Give 1-Year Friend & Tester Pro Pass" card, driven through
 * /api/usage-limits/pro-passes (Family History has no browser Convex client).
 *
 * Paging follows the server's cursors only (never an endCursor range, which
 * could read past the server's row and byte budgets). After any change the
 * card re-reads from the newest grant, chaining each page's continueCursor, for
 * as many pages as were loaded, so "Show more" always continues from the
 * cursor the last re-read page returned. Filter and search run on the server.
 *
 * Every request is bound to the view (generation, filter, search) it was made
 * for, and the reducer in proPassPages.ts drops a reply for any other view, so
 * changing the filter mid-request can neither mix old rows in nor leave "Show
 * more" stuck. One timer only: while the card is open it re-reads itself just
 * after the next moment a shown pass turns "expiring soon" or ends, so statuses
 * and counts never go stale. It is at least a second away, re-armed only when
 * the rows change, and cleared on unmount, so it never spins.
 */
import { useCallback, useDeferredValue, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ProPassAdminPanel } from "@/components/admin/proPasses/ProPassAdminPanel";
import type { ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";
import {
  flattenProPassPages,
  initialProPassPages,
  nextProPassStatusChangeDelay,
  proPassGrantBody,
  proPassSearchSummary,
  proPassPagesReducer,
  rereadFromStart,
  type ProPassCardCounts,
  type ProPassPagesState,
  type ProPassServerPage,
} from "./proPassPages";

const ENDPOINT = "/api/usage-limits/pro-passes";
export const PRO_PASS_CARD_PAGE_SIZE = 50;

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

async function fetchPage(view: View, cursor: string | null): Promise<ProPassServerPage> {
  const params = new URLSearchParams({ status: view.filter, search: view.search, numItems: String(PRO_PASS_CARD_PAGE_SIZE) });
  if (cursor !== null) params.set("cursor", cursor);
  return readJson<ProPassServerPage>(await fetch(`${ENDPOINT}?${params}`, { cache: "no-store" }));
}

async function fetchCounts(view: View): Promise<ProPassCardCounts> {
  const params = new URLSearchParams({ kind: "count", status: view.filter, search: view.search });
  const result = await readJson<ProPassCardCounts>(await fetch(`${ENDPOINT}?${params}`, { cache: "no-store" }));
  const next = result.nextStatusChangeAt;
  return { counts: result.counts, exact: result.exact, nextStatusChangeAt: typeof next === "number" && Number.isFinite(next) ? next : null };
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
  // Bumped by "Try again" after the first page failed, to load this view again.
  const [reloads, setReloads] = useState(0);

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
  }, [filter, search, reloads, loadCounts]);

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

  /** After a change: re-read as many pages as are shown, from the newest grant, and the counts. */
  const refresh = useCallback(async () => {
    const current = stateRef.current;
    const { gen } = current;
    loadCounts(gen, current);
    const snapshot = current.pages;
    if (!snapshot?.length) return;
    const seq = (seqRef.current += 1);
    dispatch({ type: "refresh_start", gen, seq });
    try {
      const pages = await rereadFromStart((cursor) => fetchPage(current, cursor), snapshot.length);
      dispatch({ type: "refresh_done", gen, seq, snapshotLength: snapshot.length, pages });
    } catch (error) {
      // Keep the rows shown, but say they may be out of date, with Try again.
      dispatch({ type: "refresh_failed", gen, seq, message: messageOf(error, "The list could not refresh, so it may be out of date.") });
    }
  }, [loadCounts]);

  const act = useCallback((action: "grant" | "extend" | "revoke" | "regrant") => async (args: unknown) => {
    const result = await readJson<unknown>(await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, args: action === "grant" ? proPassGrantBody(args) : args }),
    }));
    await refresh();
    return result;
  }, [refresh]);

  const rows = useMemo(() => (state.pages ? flattenProPassPages(state.pages) : undefined), [state.pages]);

  // Re-read when the next live pass (shown or only counted) changes status, so
  // statuses, the Expired view and the chips never go stale while the card is open.
  const nextStatusChangeAt = state.counts?.nextStatusChangeAt ?? null;
  useEffect(() => {
    if (!rows) return;
    const delay = nextProPassStatusChangeDelay(rows, Date.now(), nextStatusChangeAt);
    if (delay === null) return;
    const timer = window.setTimeout(() => void refresh(), delay);
    return () => window.clearTimeout(timer);
  }, [rows, nextStatusChangeAt, refresh]);

  const last = state.pages?.at(-1);
  return (
    <>
      {state.error ? (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 text-sm text-red-700 dark:text-red-400">
          <p>{state.stale ? `${state.error} The list may be out of date.` : state.error}</p>
          {state.loadFailed || state.stale ? (
            <button
              type="button"
              className="rounded-md border border-current px-2 py-1 font-medium"
              onClick={() => (state.loadFailed ? setReloads((count) => count + 1) : void refresh())}
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : null}
      {state.search.trim() && state.counts ? (
        <p aria-live="polite" className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">
          {proPassSearchSummary(state.counts, filter, state.search.trim())}
        </p>
      ) : null}
      {/* After a failed first load the error above says so; the panel would only say "Loading". */}
      {state.loadFailed ? null : <ProPassAdminPanel
        title="Give 1-Year Friend & Tester Pro Pass"
        passes={rows}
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
      />}
    </>
  );
}
