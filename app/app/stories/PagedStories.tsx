"use client";
import {StoriesCollectionView, storySortKeys} from "@/components/vault/StoriesCollectionView";
import {useListOrder, usePagedList} from "@/components/collections/usePagedList";
import {loadStories, loadStoryPreviewText} from "./actions";

type Page = Awaited<ReturnType<typeof loadStories>>;
type Request = Parameters<typeof loadStories>[0];
export function PagedStories({initial, owner, query, status, workflow, preferenceKey}: {initial: Page; owner: string; query?: string; status?: Request["status"]; workflow?: Request["workflow"]; preferenceKey: string}) {
  const {result, error, busy, loadingMore, more, retry} = usePagedList<Page["page"][number], Page>({
    initial, order: useListOrder(preferenceKey, storySortKeys), rowKey: story => story.id,
    load: ({cursor, sort, descending}) => loadStories({expectedOwner: owner, cursor, q: query, status, workflow, sort: sort as Request["sort"], descending}),
  });
  return <><StoriesCollectionView stories={result.page} query={query} status={status} workflow={workflow} preferenceKey={preferenceKey}
      loadFullText={storyId => loadStoryPreviewText({storyId, expectedOwner: owner})}
      total={result.total} totalIsExact={result.totalIsExact} incomplete={result.incomplete} hasMore={result.nextCursor !== null} collectionTotal={result.collectionTotal} facetCounts={result.facets} busy={busy} onLoadMore={more}/>
    {(busy || loadingMore) && <p role="status" className="px-4 pb-6 sm:px-8">Loading stories…</p>}
    {error && <p role="alert" className="px-4 pb-6 sm:px-8">Could not load stories. Reload if you changed trees, or <button className="underline" onClick={retry}>Try again</button>.</p>}
  </>;
}
