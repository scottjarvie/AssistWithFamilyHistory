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
  assert.match(source, /\n {6}<div className="[^"]*\bflex\b[^"]*" aria-label="Active filters and ordering">/);
  const places = readFileSync("components/vault/PlaceCollectionView.tsx", "utf8");
  const filters = places.match(/<CollectionFilters [^>]*\/>/)?.[0] ?? "";
  assert.ok(filters, "PlaceCollectionView renders CollectionFilters");
  assert.doesNotMatch(filters, /facets=/, "places is the zero-facet configuration this guards");
});

const tokens = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(m => [m[1], m[2]]));
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test("disabled Clear all reaches 4.5:1 on the app background in Light and Dark", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const light = tokens(css.match(/:root[^{]*\{([^}]*)\}/)![1]);
  const dark = tokens(css.match(/\r?\n\.dark\s*\{([^}]*)\}/)![1]);
  assert.ok(light.background && light["muted-foreground"] && dark.background && dark["muted-foreground"], "theme tokens found");
  for (const [name, theme] of [["light", light], ["dark", dark]] as const) {
    for (const surface of ["background", "card"]) {
      const ratio = contrast(theme["muted-foreground"], theme[surface]);
      assert.ok(ratio >= 4.5, `${name} muted-foreground on ${surface} is ${ratio.toFixed(2)}:1`);
    }
  }
  // The workspace shell must follow the theme; a hard-coded light surface left
  // dark-mode text on a light page (1.64:1).
  const shell = readFileSync("app/app/layout.tsx", "utf8");
  assert.match(shell, /<div className="min-h-screen min-w-0 overflow-x-clip bg-background text-foreground">/);
  // Horizontal overflow stays inside the workspace (clip keeps sticky headers working).
  assert.match(shell, /<main className="min-h-screen min-w-0 overflow-x-clip [^"]*md:ml-64">/);
  assert.doesNotMatch(shell, /min-h-screen bg-stone-/);
  const filters = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  assert.match(filters, /aria-disabled="true" className="[^"]*\btext-muted-foreground"[^>]*>Clear all/);
});

test("older hard-coded light pages keep the light tokens inside the dark workspace", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /:root,\s*\.dark \.light-island \{/);
  assert.match(css, /\.light-island \{[^}]*background-color: var\(--background\);[^}]*color: var\(--foreground\);/);
  for (const page of ["settings/data", "experiments"]) {
    assert.match(readFileSync(`app/app/${page}/page.tsx`, "utf8"), /className="light-island /, page);
  }
});

const LIGHT_ISLAND_FILES = [
  "app/app/settings/data/page.tsx", "app/app/experiments/page.tsx", "app/app/people/[personId]/ai/page.tsx",
  "app/app/people/[personId]/contextualized/page.tsx", "app/app/people/[personId]/raw/page.tsx",
  "app/app/people/[personId]/story-writer/page.tsx", "components/vault/StoryWriterStudio.tsx",
];

test("the workspace follows the device or saved theme, including portals", () => {
  const theme = readFileSync("components/marketing/drawn/HomeTheme.tsx", "utf8");
  assert.match(theme, /document\.documentElement/);
  assert.match(theme, /classList\.toggle\("dark", theme === "dark"\)/);
  const shell = readFileSync("app/app/layout.tsx", "utf8");
  assert.match(shell, /<HomeTheme>[\s\S]*<QueueNavCountsProvider[\s\S]*<\/QueueNavCountsProvider>[\s\S]*<\/HomeTheme>/);
});

test("dark: utilities switch off inside light islands; dark-ready pages are not islands", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /@custom-variant dark \(&:is\(\.dark \*\):not\(\.light-island, \.light-island \*\)\);/);
  assert.doesNotMatch(readFileSync("app/app/people/new/page.tsx", "utf8"), /light-island/);
  // The live Timeline, Visual Atlas, Library, Imports and Your stats use theme tokens throughout.
  for (const file of [
    "app/app/timeline/page.tsx", "app/app/atlas/page.tsx", "components/atlas/VisualAtlas.tsx", "components/atlas/TimelineWorkspace.tsx",
    "app/app/library/page.tsx", "app/app/library/CopyPrompt.tsx", "app/app/library/InstructionsEditor.tsx",
    "app/app/imports/page.tsx", "app/app/imports/GedcomImportCard.tsx", "app/app/me/page.tsx",
  ]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /light-island|(?:text|bg|border|divide)-(?:stone|amber|emerald|red)-\d|bg-white\b/, file);
  }
});

test("light-island labels clear 4.5:1 on parchment, white and stone-50", () => {
  const stone600 = "#57534e";
  for (const surface of ["#f7f3e8", "#ffffff", "#fafaf9", "#fdf9f0"]) {
    const ratio = contrast(stone600, surface);
    assert.ok(ratio >= 4.5, `stone-600 on ${surface} is ${ratio.toFixed(2)}:1`);
  }
  for (const file of LIGHT_ISLAND_FILES) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /(?<![:\w-])text-stone-(300|400|500)(?![^"]*bg-stone-9)/, file);
  }
});

test("compact (drawer) collection options open inline so View radios stay inside the drawer", () => {
  const source = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  assert.match(source, /className=\{compactPanel\?"mt-2 w-full min-w-0 rounded-lg border border-border bg-card p-4":"fixed inset-x-4/);
});

test("person loading states outside the light island use theme text (>= 4.5:1 in both themes)", () => {
  for (const page of ["ai", "contextualized", "raw"]) {
    const source = readFileSync(`app/app/people/[personId]/${page}/page.tsx`, "utf8");
    assert.match(source, /<div className="p-8 text-center text-muted-foreground">/, page);
    assert.doesNotMatch(source, /<div className="p-8 text-center text-stone-/, page);
  }
});

test("80-character saved-view names wrap in full inside the pill at 390px", () => {
  const source = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  // Button's base classes are h-9 + whitespace-nowrap + shrink-0 + justify-center. A saved-view
  // pill must override each (twMerge resolves the later class) so an accepted 80-character name
  // wraps across lines inside the pill, shown in full with no ellipsis and no hover, and the pill
  // never exceeds the row width (the workspace shell clips x-overflow) at any breakpoint.
  const pill = source.match(/\{saved\.map\(\(value\) => <Button [^]*?<\/Button>\)\}/)?.[0] ?? "";
  assert.ok(pill, "saved-view pill not found");
  const pillClass = pill.match(/<Button [^>]*?className="([^"]*)"/)?.[1] ?? "";
  for (const cls of ["h-auto", "min-h-11", "min-w-0", "max-w-full", "shrink", "justify-start", "whitespace-normal", "rounded-xl", "text-left", "leading-snug"]) {
    assert.ok(pillClass.split(" ").includes(cls), `pill missing ${cls}`);
  }
  assert.match(pill, /<span className="min-w-0 max-w-full whitespace-normal break-words text-left leading-snug">\{value\.name\}<\/span>/);
  // No single-line truncation or overflow-hiding anywhere in the pill.
  assert.doesNotMatch(pill, /truncate|text-ellipsis|line-clamp|whitespace-nowrap[^"]*">\{value\.name|overflow-hidden|overflow-x-/);
  assert.match(pill, /<span className="shrink-0 whitespace-nowrap">· edited<\/span>/);
  assert.match(source, /<Input id=\{`\$\{id\}-name`\}.*?maxLength=\{80\}/);
  assert.match(source, /aria-label="Saved views" className="[^"]*flex-wrap/);
  // Manage views and the save confirmation wrap long unbroken names instead of overflowing.
  assert.match(source, /<span className="min-w-0 text-sm \[overflow-wrap:anywhere\]">\{value\.name\}<\/span>/);
  assert.match(source, /role="status" className="mb-3 text-sm text-annotation \[overflow-wrap:anywhere\]"/);
});

test("the search bar keeps a real GET form with an accessible inline submit", () => {
  const source = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  assert.match(source, /<form role="search" aria-label=\{`Find \$\{noun\}`\}[^>]*action=\{path\} method="get">/);
  assert.match(source, /<button type="submit" aria-label=\{searchLabel\} title=\{searchLabel\}/);
  assert.match(source, /<Input ref=\{inputRef\} name="q" defaultValue=\{query\} aria-label=\{queryLabel\}/);
  // No separate full-width Search button on phones.
  assert.doesNotMatch(source, /<Button type="submit"/);
});

test("toolbar controls are icon-first with names, and keep every capability", () => {
  const source = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  assert.match(source, /role="group" aria-label="View">\{viewOptions\.map/);
  assert.match(source, /aria-pressed=\{shownView === option\} aria-label=\{label\} title=\{label\}/);
  assert.match(source, /aria-label="Reverse sort direction" title=\{directionLabel\} aria-pressed=/);
  for (const contract of ['aria-label="Group records"', 'aria-label="Sort loaded records"', "Compact density", "Manage views", "Show all columns", "Columns · identity always visible"]) {
    assert.ok(source.includes(contract), contract);
  }
  // A standard search shares its rows with the presentation controls.
  assert.match(source, /searchControls\.type === CollectionFilters/);
});

test("no selection chrome on an empty collection", () => {
  const source = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  assert.match(source, /<div className=\{rows\.length===0\|\|\(compactPanel&&selected\.length===0\)\?"hidden":/);
});
