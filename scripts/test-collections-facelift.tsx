import assert from "node:assert/strict";
import { test } from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CollectionFilters, type CollectionFacet } from "../components/collections/CollectionFilters";
import { CollectionWorkspace } from "../components/collections/CollectionWorkspace";
import { PeopleExplorerView, type PeopleExplorerRow } from "../components/vault/PeopleExplorerView";
import { StoriesCollectionView } from "../components/vault/StoriesCollectionView";
import type { StoryCollectionRow } from "../lib/vault/collectionRows";

const noop = () => {};
const router: AppRouterInstance = {
  push: noop, back: noop, forward: noop, replace: noop, refresh: noop, prefetch: noop, bfcacheId: "test",
};
const html = (element: React.ReactElement) => renderToStaticMarkup(
  <AppRouterContext.Provider value={router}>{element}</AppRouterContext.Provider>,
);
const textContent = (markup: string) => markup.replace(/<[^>]+>/g, "");
const header = (markup: string) => markup.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0] ?? "";

const stories: StoryCollectionRow[] = [
  {
    id: "jane-draft", title: "Jane’s journey", content: "An account of the Atlantic crossing.", person: "Jane Smith",
    kind: "biography", workflow: "needs_genealogy_evidence", status: "draft",
    sources: 0, places: 1, context: 0, ready: 29, warnings: 2, publicHref: null,
  },
  {
    id: "maria-story", title: "Maria’s home", content: "Letters from the new farm.", person: "Maria Jones",
    kind: "biography", workflow: "published", status: "published",
    sources: 3, places: 1, context: 1, ready: 100, warnings: 0, publicHref: "/stories/maria",
  },
];
const people: PeopleExplorerRow[] = [
  {
    _id: "jane", routeId: "jane", displayName: "Jane Smith", living: false, researchStatus: "basic",
    stats: { sources: 0, documents: 0, memories: 0, stories: 1, imports: 0 }, latestImport: null,
    creationProvenance: { evidenceStatus: "unsourced" },
  },
  {
    _id: "maria", routeId: "maria", displayName: "Maria Jones", living: false, researchStatus: "complete",
    stats: { sources: 3, documents: 1, memories: 1, stories: 1, imports: 2 }, latestImport: { importedAt: Date.UTC(2025, 9, 15) },
    birth: { date: { year: 1864 } }, death: { date: { year: 1950 } },
  },
];

function filters(props: Partial<React.ComponentProps<typeof CollectionFilters>> = {}) {
  return <CollectionFilters path="/app/stories" noun="stories" query="" queryLabel="Search stories" placeholder="Title" {...props} />;
}

test("workspace view choices show icons and words with roving radio semantics", () => {
  const markup = html(<StoriesCollectionView stories={stories} preferenceKey="test.stories" />);
  const group = markup.match(/<div role="radiogroup" aria-label="View"[^>]*>(.*?)<\/div>/)?.[1] ?? "";
  const radios = [...group.matchAll(/<button[^>]*role="radio"[^>]*>(.*?)<\/button>/g)];
  assert.deepEqual(radios.map(([, label]) => textContent(label)), ["List", "Grid", "Table"]);
  for (const [index, [button, label]] of radios.entries()) {
    assert.match(label, /<svg\b/);
    assert.match(button, new RegExp(`aria-checked="${index === 0}" tabindex="${index === 0 ? 0 : -1}"`));
  }
});

test("Clear is offered for committed search, visible facets and hidden facets only when active", () => {
  const facets: CollectionFacet[] = [
    { key: "workflow", label: "Workflow", options: [{ value: "ready", label: "Ready" }] },
    { key: "status", label: "Status", picker: false, options: [{ value: "draft", label: "Draft" }] },
  ];
  assert.doesNotMatch(html(filters({ facets })), /Clear all|aria-disabled/);
  assert.doesNotMatch(html(filters()), /Clear all/);
  const ordering: CollectionFacet = { key: "order", label: "Sort", kind: "order", options: [{ value: "recent", label: "Recent" }] };
  const sorted = html(filters({ facets: [ordering], values: { order: "recent" } }));
  assert.doesNotMatch(sorted, /Clear all/);
  assert.match(sorted, /Remove Sort ordering/);
  assert.match(html(filters({ query: "Jane" })), /href="\/app\/stories"[^>]*>Clear all<span[^>]*>\d+<span class="sr-only"> active<\/span><\/span><\/a>/);
  assert.match(html(filters({ facets, values: { workflow: "ready" } })), /href="\/app\/stories"[^>]*>Clear all<span[^>]*>\d+<span class="sr-only"> active<\/span><\/span><\/a>/);
  const hidden = html(filters({ facets, values: { status: "draft" }, query: "Jane" }));
  assert.match(hidden, /href="\/app\/stories"[^>]*>Clear all<span[^>]*>\d+<span class="sr-only"> active<\/span><\/span><\/a>/);
  assert.match(hidden, /aria-label="Status: Draft — remove Status filter" href="\/app\/stories\?q=Jane"/);
});

test("long facet lists keep a counted options rail, finder and shareable GET links", () => {
  const options = Array.from({ length: 9 }, (_, index) => ({ value: `${index + 1}`, label: `Branch ${index + 1}`, count: index * 2 }));
  const values = { branch: "1", status: "draft" };
  const facets = [{ key: "branch", label: "Branch", count: 42, options }];
  const markup = html(filters({ facets, values, query: "Smith" }));
  assert.match(markup, /<form[^>]*action="\/app\/stories" method="get"/);
  assert.match(markup, /aria-label="Branch options"[^>]*overflow-x-auto/);
  assert.match(markup, /aria-label="Find branch options"/);
  assert.match(markup, /href="\/app\/stories\?q=Smith&amp;branch=9&amp;status=draft">[^<]*<span[^>]*>Branch 9<\/span><span[^>]*>16<\/span>/);
  assert.doesNotMatch(textContent(markup), /(?:All|Any Branch)\s*42/);
  assert.doesNotMatch(html(filters({ facets: [{ ...facets[0], options: options.slice(0, 8) }], values })), /Find branch options/);
});

test("People only shows facet counts the server proved for the whole tree", () => {
  const view = (props: Partial<React.ComponentProps<typeof PeopleExplorerView>>) =>
    html(<PeopleExplorerView people={people.slice(0, 1)} status="basic" firstStartEligible={false} loadMoreHref={null} {...props} />)
      .match(/aria-label="Research state options"[\s\S]*?<\/div>/)?.[0] ?? "";
  const proved = view({ total: 260, stateCounts: { basic: 260, complete: 7 } });
  assert.match(proved, />Basic<\/span><span[^>]*>260<\/span>/);
  assert.match(proved, />Complete<\/span><span[^>]*>7<\/span>/);
  for (const options of [view({}), view({ total: 50_000, totalIsExact: false, stateCounts: { basic: 50_000 } })])
    assert.match(options, />Basic<\/span><\/a>/);
});

test("People and Stories give one whole-collection count attached to their heading", () => {
  const explorer = html(<PeopleExplorerView people={people} total={260} firstStartEligible={false} loadMoreHref="/app/people?page=2" />);
  assert.match(header(explorer), /font-display[^"]*font-bold[^"]*">People<\/h1>/);
  assert.match(textContent(header(explorer)), /2 of 260 people/);
  assert.equal((textContent(explorer).match(/2 of 260 people/g) ?? []).length, 1);
  assert.match(explorer, /aria-label="Sort all records"/);
  const filtered = html(<PeopleExplorerView people={people.slice(0, 1)} query="Jane" firstStartEligible={false} loadMoreHref={null} />);
  assert.match(textContent(header(filtered)), /1 person matching filters/);
  const capped = html(<PeopleExplorerView people={people} total={50_000} totalIsExact={false} firstStartEligible={false} loadMoreHref={null} />);
  assert.match(textContent(header(capped)), /2 of 50,000\+ people/);

  const studio = html(<StoriesCollectionView stories={stories} total={45} preferenceKey="test.stories" />);
  assert.match(textContent(header(studio)), /Story Studio2 of 45 stories/);
  assert.equal((textContent(studio).match(/2 of 45 stories/g) ?? []).length, 1);
  const filteredStudio = html(<StoriesCollectionView stories={stories.slice(0, 1)} total={12} collectionTotal={45} query="Atlantic" preferenceKey="test.stories" />);
  assert.match(textContent(header(filteredStudio)), /1 of 12 stories matching filters/);
});

test("collection presentation retains table, list, grid, sorting, selection, columns and pagination", () => {
  for (const view of ["table", "list", "grid"] as const) {
    const markup = html(<CollectionWorkspace
      rows={stories} columns={[{ key: "sources", label: "Sources", render: row => row.sources, sortValue: row => row.sources }]}
      preferenceKey={`test.workspace.${view}`} defaultView={view} loadMoreHref="/app/stories?page=2"
      groups={[{ key: "status", label: "Status", value: row => row.status }]}
      rowKey={row => row.id} rowTitle={row => row.title} rowHref={() => "/app/stories"}
      renderIdentity={row => row.title} searchControls={filters()}
      emptyState={null}
    />);
    assert.doesNotMatch(markup, /Compact density|>Density</);
    assert.match(markup, /aria-label="Sort loaded records"/);
    assert.match(markup, /aria-label="Group records"/);
    assert.match(markup, /Select all loaded/);
    assert.match(markup, /Columns · identity always visible/);
    assert.match(markup, /Show all columns/);
    assert.match(markup, /Manage views/);
    assert.match(markup, /href="\/app\/stories\?page=2">Load more records/);
    assert.match(markup, /role="search"/);
    assert.match(markup, /data-row="jane-draft"/);
    if (view === "table") {
      assert.match(markup, /<table\b[^>]*collection-table/);
      assert.match(markup, /<button[^>]*aria-label="Sources"/);
    } else {
      assert.match(markup, view === "grid" ? /<ul class="grid\b/ : /<ul class="collection-rows divide-y\b/);
      assert.doesNotMatch(markup, /<table\b/);
    }
  }
});

test("People and Stories render sparse projected rows with quiet trust cues and working destinations", () => {
  const explorer = html(<PeopleExplorerView people={people} firstStartEligible={false} loadMoreHref={null} />);
  const studio = html(<StoriesCollectionView stories={stories} preferenceKey="test.stories" />);
  for (const markup of [explorer, studio]) {
    assert.doesNotMatch(markup, /\b(?:undefined|NaN|Harvested|Proposed)\b/);
    assert.match(markup, /data-trust-mark="unsourced"/);
  }
  assert.match(explorer, /href="\/app\/people\/jane"/);
  assert.match(explorer, /Starting statement needs a source/);
  assert.match(studio, /2 publish warnings before sharing/);
  assert.match(studio, /Read full preview/);
  assert.match(studio, /href="\/app\/stories\/jane-draft">Review story/);
  assert.match(studio, /href="\/stories\/maria">Open published story/);
});

test("an unfinished search says so instead of claiming nothing matches", () => {
  const search = (props: Partial<React.ComponentProps<typeof StoriesCollectionView>>) => textContent(html(
    <StoriesCollectionView stories={[]} preferenceKey="test.unfinished" query="lighthouse" total={0} collectionTotal={4_001} {...props} />,
  ));
  const unfinished = search({ totalIsExact: false, incomplete: "limit", hasMore: true });
  assert.match(unfinished, /Nothing found in the part searched so far\. Load more to keep searching\./);
  assert.doesNotMatch(unfinished, /No stories match/i);
  const finished = search({ totalIsExact: true });
  assert.doesNotMatch(finished, /Nothing found in the part searched so far/);
  assert.match(finished, /No stories match/i);
});

test("People columns: saved date text fills lifespan, sourced people lose the starting-statement note, legacy columns start off", () => {
  const eliza: PeopleExplorerRow = {
    _id: "eliza", routeId: "TEST-ELZ1", displayName: "TEST Eliza Spurdle", living: false, researchStatus: "thorough",
    stats: { sources: 59, documents: 0, memories: 4, stories: 1, imports: 0 }, latestImport: null,
    creationProvenance: { evidenceStatus: "unsourced" },
    birth: { date: { original: "14 September 1823" }, place: "Bettiscombe, Dorset, England" },
    death: { date: { original: "14 January 1909", recorded: true }, place: "Salt Lake City, Salt Lake, Utah, United States" },
  };
  const markup = html(<PeopleExplorerView people={[eliza]} firstStartEligible={false} loadMoreHref={null} preferenceKey="test.people.columns" />);
  const text = textContent(markup);
  assert.match(text, /1823–1909/);
  assert.doesNotMatch(text, /Dates unknown/);
  assert.match(text, /Bettiscombe, Dorset → Salt Lake City, Salt Lake/);
  assert.match(text, /TEST-ELZ1/);
  assert.doesNotMatch(text, /Starting statement needs a source/);
  assert.doesNotMatch(text, /Never imported/);
  // Columns with no data in any loaded row are not offered at all.
  const bare = textContent(html(<PeopleExplorerView people={people} firstStartEligible={false} loadMoreHref={null} preferenceKey="test.people.bare" />));
  assert.doesNotMatch(bare, /Timeline events|Proof level|\bLine\b/);
});
