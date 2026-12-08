import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collectionFilterHref } from "../components/collections/filterHref";

test("selecting a facet keeps search text typed but not yet submitted", () => {
  const url = new URL(collectionFilterHref("/app/people", "smith", { status: "" }, { status: "in_progress" }, "  Jane Smith 1880 "), "https://x.invalid");
  assert.equal(url.pathname, "/app/people");
  assert.equal(url.searchParams.get("q"), "Jane Smith 1880");
  assert.equal(url.searchParams.get("status"), "in_progress");
});

test("removing a facet keeps typed search text and other facets", () => {
  const url = new URL(collectionFilterHref("/app/stories", "old", { status: "draft", workflow: "ready" }, { workflow: "" }, "new words"), "https://x.invalid");
  assert.equal(url.searchParams.get("q"), "new words");
  assert.equal(url.searchParams.get("status"), "draft");
  assert.equal(url.searchParams.has("workflow"), false);
});

test("without typed text the committed search is kept; clearing the box drops it", () => {
  assert.equal(collectionFilterHref("/app/people", "smith", {}, { status: "basic" }), "/app/people?q=smith&status=basic");
  assert.equal(collectionFilterHref("/app/people", "smith", {}, { status: "basic" }, "   "), "/app/people?status=basic");
});

test("removing the search chip still clears the search", () => {
  assert.equal(collectionFilterHref("/app/people", "smith", { status: "basic" }, { q: "" }, "typed"), "/app/people?status=basic");
});

test("every facet link in CollectionFilters routes through the typed-search guard", () => {
  const source = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  const facetLinks = source.match(/<SafeLink[^\n]*?href=\{href\(\{ \[[^\n]*/g) ?? [];
  assert.ok(facetLinks.length >= 4, "expected facet links");
  for (const link of facetLinks) assert.match(link, /onClick=\{keepTyped\(/);
  assert.doesNotMatch(source, /muted-foreground\/\d+/, "inactive Clear all must keep full muted contrast");
});

test("collection page headers render no kicker above the headline", () => {
  const page = readFileSync("components/collections/CollectionPage.tsx", "utf8");
  assert.doesNotMatch(page, /\{eyebrow\}/);
  assert.doesNotMatch(page, /uppercase|tracking-\[/);
});

test("Clear all stays rendered with no facet pickers (PlaceCollectionView)", () => {
  const source = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  assert.doesNotMatch(source, /\(pickers\.length > 0 \|\| anyActive\) &&/, "the Clear all row must not depend on pickers");
  assert.match(source, /\n {4}<div className="flex min-w-0 items-center gap-2" aria-label="Active filters and ordering">/);
  const places = readFileSync("components/vault/PlaceCollectionView.tsx", "utf8");
  const filters = places.match(/<CollectionFilters [^>]*\/>/)?.[0] ?? "";
  assert.ok(filters, "PlaceCollectionView renders CollectionFilters");
  assert.doesNotMatch(filters, /facets=/, "places is the zero-facet configuration this guards");
});
