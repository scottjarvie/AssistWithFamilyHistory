"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ListGap } from "@/lib/collections/serverList";
import { useCollectionPreferences } from "./useCollectionPreferences";

export type ListOrderChoice = { sort?: string; descending?: boolean };
export type ServerListPage<Row> = { page: Row[]; nextCursor: string | null; total: number; totalIsExact: boolean; incomplete?: ListGap };

/** The person's remembered order, for lists the server sorts. Unknown keys mean the list's own order. */
export function useListOrder(preferenceKey: string, sortable: readonly string[]): ListOrderChoice {
  const [{ sort, descending }] = useCollectionPreferences(preferenceKey);
  return { ...(sort && sortable.includes(sort) ? { sort } : {}), ...(descending ? { descending: true } : {}) };
}

/**
 * Pages of one server-ordered list. Changing the order starts again from the
 * first page, because the server sorts the whole collection. Remount (with a
 * React key) when a search or filter changes.
 */
export function usePagedList<Row, Page extends ServerListPage<Row>>({ initial, order, load, rowKey, atLeast = 0 }: {
  /** The first page in the list's own order. */ initial: Page;
  order: ListOrderChoice; rowKey: (row: Row) => string;
  load: (request: ListOrderChoice & { cursor: string | null }) => Promise<Page>;
  /** Keep reading until this many rows are shown, for links that ask for several pages. */ atLeast?: number;
}) {
  const orderKey = JSON.stringify(order);
  const [state, setState] = useState({ orderKey: "{}", result: initial });
  const [failed, setFailed] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);
  const latest = useRef({ load, rowKey });
  useEffect(() => { latest.current = { load, rowKey }; });
  useEffect(() => () => { request.current++; }, []);

  const read = useCallback(async (cursor: string | null) => {
    const current = ++request.current;
    try {
      const next = await latest.current.load({ ...JSON.parse(orderKey) as ListOrderChoice, cursor });
      if (current !== request.current) return;
      const key = latest.current.rowKey;
      setFailed(null);
      setState(previous => ({ orderKey, result: cursor
        ? { ...next, page: [...new Map([...previous.result.page, ...next.page].map(row => [key(row), row])).values()] } : next }));
    } catch {
      if (current === request.current) setFailed(orderKey);
    } finally {
      if (current === request.current) setLoadingMore(false);
    }
  }, [orderKey]);

  const reordering = state.orderKey !== orderKey, error = failed === orderKey;
  const { nextCursor, page } = state.result;
  const filling = !reordering && nextCursor !== null && page.length < atLeast;
  useEffect(() => { if (reordering && !error) void read(null); }, [reordering, error, read]);
  useEffect(() => { if (filling && !error) void read(nextCursor); }, [filling, error, nextCursor, read]);

  return {
    result: state.result, error, busy: (reordering || filling) && !error, loadingMore,
    more: !reordering && !filling && !loadingMore && nextCursor !== null
      ? () => { setFailed(null); setLoadingMore(true); void read(nextCursor); } : undefined,
    retry: () => setFailed(null),
  };
}
