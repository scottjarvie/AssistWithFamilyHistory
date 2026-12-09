"use client";
/**
 * The operator's "Give 1-Year Friend & Tester Pro Pass" card, driven through
 * /api/usage-limits/pro-passes (Family History has no browser Convex client).
 *
 * Paging keeps every loaded page's own cursor range. After any change the card
 * re-reads exactly those ranges (cursor to endCursor), so nothing is skipped or
 * shown twice when a pass moves, and a page the server asks to split is read in
 * two halves. Filter and search run on the server. No timers anywhere: requests
 * start from user actions and state changes only, and a stale reply (an older
 * filter, say) is dropped by its generation number.
 */
import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import { ProPassAdminPanel } from "@/components/admin/proPasses/ProPassAdminPanel";
import type { ProPassAdminRow, ProPassCounts, ProPassFilter } from "@/components/admin/proPasses/pro-pass-admin";

const ENDPOINT = "/api/usage-limits/pro-passes";
export const PRO_PASS_CARD_PAGE_SIZE = 50;
const MAX_SPLIT_DEPTH = 4;

type ServerPage = {
  page: ProPassAdminRow[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string | null;
  pageStatus?: "SplitRecommended" | "SplitRequired" | null;
};
/** One loaded range: from `cursor` (null = the newest grant) up to `endCursor`. */
type LoadedPage = { cursor: string | null; endCursor: string; rows: ProPassAdminRow[]; isDone: boolean };

/** A refusal shaped like a ConvexError, so the panel reads `data.message`. */
class ProPassRequestError extends Error {
  readonly data: { code: string; message: string };
  constructor(data: { code: string; message: string }) {
    super(data.message);
    this.data = data;
  }
}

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

function listUrl(status: ProPassFilter, search: string, cursor: string | null, endCursor?: string) {
  const params = new URLSearchParams({ status, search, numItems: String(PRO_PASS_CARD_PAGE_SIZE) });
  if (cursor !== null) params.set("cursor", cursor);
  if (endCursor !== undefined) params.set("endCursor", endCursor);
  return `${ENDPOINT}?${params}`;
}

async function fetchPage(status: ProPassFilter, search: string, cursor: string | null, endCursor?: string): Promise<ServerPage> {
  return readJson<ServerPage>(await fetch(listUrl(status, search, cursor, endCursor), { cache: "no-store" }));
}

/** Re-read one loaded range exactly, splitting it when the server says it is too big to read at once. */
async function rereadRange(status: ProPassFilter, search: string, page: LoadedPage, last: boolean, depth = 0): Promise<LoadedPage[]> {
  const result = await fetchPage(status, search, page.cursor, page.endCursor);
  if (result.pageStatus === "SplitRequired" && result.splitCursor && depth < MAX_SPLIT_DEPTH) {
    const split = result.splitCursor;
    return [
      ...(await rereadRange(status, search, { ...page, endCursor: split, isDone: false }, false, depth + 1)),
      ...(await rereadRange(status, search, { ...page, cursor: split }, last, depth + 1)),
    ];
  }
  return [{ cursor: page.cursor, endCursor: page.endCursor, rows: result.page, isDone: last ? result.isDone : false }];
}

/** Every loaded row once, in server order (a pass that moved between ranges keeps its first place). */
export function flattenProPassPages(pages: readonly LoadedPage[]): ProPassAdminRow[] {
  const seen = new Set<string>();
  const rows: ProPassAdminRow[] = [];
  for (const page of pages) for (const row of page.rows) if (!seen.has(row.id)) { seen.add(row.id); rows.push(row); }
  return rows;
}

export function FriendProPasses() {
  const [filter, setFilter] = useState<ProPassFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const search = useDeferredValue(searchInput);
  const [pages, setPages] = useState<LoadedPage[] | undefined>(undefined);
  const [counts, setCounts] = useState<ProPassCounts | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const generation = useRef(0);
  const pagesRef = useRef<LoadedPage[] | undefined>(undefined);
  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  const loadCounts = useCallback(async (gen: number, status: ProPassFilter, text: string) => {
    try {
      const params = new URLSearchParams({ kind: "count", status, search: text });
      const result = await readJson<ProPassCounts>(await fetch(`${ENDPOINT}?${params}`, { cache: "no-store" }));
      if (gen === generation.current) setCounts({ counts: result.counts, exact: result.exact });
    } catch {
      // Chips keep showing "–"; the list still works.
    }
  }, []);

  // A new filter or search starts from the newest grant again.
  useEffect(() => {
    const gen = ++generation.current;
    setPages(undefined);
    setCounts(undefined);
    setLoadError(null);
    void (async () => {
      try {
        const first = await fetchPage(filter, search, null);
        if (gen === generation.current) {
          setPages([{ cursor: null, endCursor: first.continueCursor, rows: first.page, isDone: first.isDone }]);
        }
      } catch (error) {
        if (gen === generation.current) setLoadError(error instanceof ProPassRequestError ? error.data.message : "Pro passes could not load.");
      }
    })();
    void loadCounts(gen, filter, search);
  }, [filter, search, loadCounts]);

  const loadMore = useCallback(() => {
    const current = pagesRef.current;
    const last = current?.at(-1);
    if (!current || !last || last.isDone || loadingMore) return;
    const gen = generation.current;
    setLoadingMore(true);
    void (async () => {
      try {
        const next = await fetchPage(filter, search, last.endCursor);
        if (gen === generation.current) {
          setPages((existing) => existing && [...existing, { cursor: last.endCursor, endCursor: next.continueCursor, rows: next.page, isDone: next.isDone }]);
        }
      } catch (error) {
        if (gen === generation.current) setLoadError(error instanceof ProPassRequestError ? error.data.message : "More passes could not load.");
      } finally {
        if (gen === generation.current) setLoadingMore(false);
      }
    })();
  }, [filter, search, loadingMore]);

  /** After a change: re-read exactly the loaded ranges, and the counts. */
  const refresh = useCallback(async () => {
    const gen = generation.current;
    const current = pagesRef.current;
    void loadCounts(gen, filter, search);
    if (!current?.length) return;
    try {
      const reread: LoadedPage[] = [];
      for (let index = 0; index < current.length; index += 1) {
        reread.push(...(await rereadRange(filter, search, current[index], index === current.length - 1)));
      }
      if (gen === generation.current) setPages(reread);
    } catch {
      // Keep the rows already shown; the next change or reload reads again.
    }
  }, [filter, search, loadCounts]);

  const act = useCallback((action: "grant" | "extend" | "revoke" | "regrant") => async (args: unknown) => {
    const result = await readJson<unknown>(await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, args }),
    }));
    await refresh();
    return result;
  }, [refresh]);

  const last = pages?.at(-1);
  return (
    <>
      {loadError ? <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-400">{loadError}</p> : null}
      <ProPassAdminPanel
        title="Give 1-Year Friend & Tester Pro Pass"
        passes={pages ? flattenProPassPages(pages) : undefined}
        hasMore={Boolean(last && !last.isDone)}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        filter={filter}
        onFilterChange={setFilter}
        search={searchInput}
        onSearchChange={setSearchInput}
        counts={counts}
        onGrant={act("grant")}
        onExtend={act("extend")}
        onRevoke={act("revoke")}
        onRegrant={act("regrant")}
      />
    </>
  );
}
