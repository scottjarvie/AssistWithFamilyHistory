"use client";
import { loadPeoplePage } from "@/app/app/people/actions";
import { useListOrder, usePagedList } from "@/components/collections/usePagedList";
import { PeopleExplorerView, peopleSortKeys } from "./PeopleExplorerView";
type Page = Awaited<ReturnType<typeof loadPeoplePage>>;
type Request = Parameters<typeof loadPeoplePage>[0];
export function PaginatedPeopleExplorer({initial, initialTarget = 50, firstStartEligible, query, status, preferenceKey, vaultOwnerId}: {initial: Page; initialTarget?: number; firstStartEligible: boolean; query?: string; status?: Request["researchStatus"]; preferenceKey: string; vaultOwnerId: string}) {
  const {result, error, busy, loadingMore, more, retry} = usePagedList<Page["page"][number], Page>({
    initial, order: useListOrder(preferenceKey, peopleSortKeys), rowKey: person => person._id, atLeast: initialTarget,
    load: ({cursor, sort, descending}) => loadPeoplePage({expectedOwner: vaultOwnerId, search: query, researchStatus: status, cursor, sort: sort as Request["sort"], descending}),
  });
  return <>
    <PeopleExplorerView people={result.page} total={result.total} totalIsExact={result.totalIsExact} incomplete={result.incomplete} hasMore={result.nextCursor !== null} stateCounts={result.facets.status} firstStartEligible={firstStartEligible} query={query} status={status} preferenceKey={preferenceKey} loadMoreHref={null} onLoadMore={more} busy={busy}/>
    {(busy || loadingMore) && <p role="status" className="px-4 pb-6 sm:px-8">Loading people…</p>}
    {error && <p role="alert" className="px-4 pb-6 sm:px-8">Could not finish loading. Reload if you changed trees, or <button className="underline" onClick={retry}>Try again</button></p>}
  </>;
}
