"use client";
import { loadPlaces } from "@/app/app/places/actions";
import { useListOrder, usePagedList } from "@/components/collections/usePagedList";
import { HistoricalPlaceLookup } from "./HistoricalPlaceLookup";
import { PlaceCollectionView, placeSortKeys } from "./PlaceCollectionView";
type Page = Awaited<ReturnType<typeof loadPlaces>>;
type Request = Parameters<typeof loadPlaces>[0];
export function PaginatedPlaces({initial, query, vaultOwnerId, preferenceKey}: {initial: Page; query?: string; vaultOwnerId: string; preferenceKey: string}) {
  const {result, error, busy, loadingMore, more, retry} = usePagedList<Page["page"][number], Page>({
    initial, order: useListOrder(preferenceKey, placeSortKeys), rowKey: place => place.id,
    load: ({cursor, sort, descending}) => loadPlaces({expectedOwner: vaultOwnerId, cursor, search: query, sort: sort as Request["sort"], descending}),
  });
  return <>
    <PlaceCollectionView action={<HistoricalPlaceLookup vaultOwnerId={vaultOwnerId}/>} places={result.page} query={query} preferenceKey={preferenceKey} total={result.total} totalIsExact={result.totalIsExact} incomplete={result.incomplete} hasMore={result.nextCursor !== null} collectionTotal={result.collectionTotal} mediaMode={result.mediaMode} busy={busy} onLoadMore={more}/>
    {(busy || loadingMore) && <p role="status" className="px-4 pb-6 sm:px-8">Loading places…</p>}
    {error && <p role="alert" className="px-4 pb-6 sm:px-8">Could not continue. Reload if you changed trees or left this page open for hours, or <button className="underline" onClick={retry}>Try again</button>.</p>}
  </>;
}
