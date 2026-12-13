"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { PagedList, pagedListView, type ListOrderChoice, type ServerListPage } from "@/lib/collections/pagedList";
import { useCollectionPreferences } from "./useCollectionPreferences";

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
  const [list] = useState(() => new PagedList<Row, Page>({ initial, load, rowKey }));
  const orderKey = JSON.stringify(order);
  const state = useSyncExternalStore(list.subscribe, list.snapshot, list.snapshot);
  useEffect(() => { list.setLoader(load); list.advance(orderKey, atLeast); });
  useEffect(() => list.stop, [list]);
  const { canLoadMore, ...view } = pagedListView(state, orderKey, atLeast);
  return { ...view, more: canLoadMore ? list.more : undefined, retry: list.retry };
}
