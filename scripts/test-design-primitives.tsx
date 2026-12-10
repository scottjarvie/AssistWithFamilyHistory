/**
 * Shared design primitives (components/design): semantics, Ink & Pencil trust
 * grammar, the locked inline filter and view-switch patterns, the display
 * face, the pre-paint theme and the new tokens.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ATLAS_VIEWS } from "../components/atlas/atlasViews";
import {
  ATLAS_GLYPHS,
  AtlasGlyph,
  ChartStage,
  Fact,
  HelpToggle,
  IconAction,
  InlineFilterRows,
  LIST_GRID_TABLE,
  PedigreeSketch,
  ProvenanceIcon,
  SECTION_GLYPH_KINDS,
  SectionGlyph,
  TrustMark,
  ViewSwitch,
  activeFilterCount,
  activityGlyphKind,
  findFilterOptions,
  nextViewIndex,
  orderFilterCategories,
  summarizeFilterSelection,
  toggleFilterValue,
  trustSummary,
  type FilterCategory,
} from "../components/design";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const count = (text: string, pattern: RegExp) => text.match(new RegExp(pattern, "g"))?.length ?? 0;
const noop = () => {};

const CATEGORIES: FilterCategory[] = [
  { id: "status", label: "Status", usage: 1, multiple: false, options: [{ value: "draft", label: "Draft", count: 3 }, { value: "done", label: "Done", count: 9 }] },
  {
    id: "place", label: "Place", usage: 5, options: [
      { value: "eng", label: "England", count: 1204, children: [{ value: "eng-yorks", label: "Yorkshire", count: 40 }, { value: "eng-kent", label: "Kent", count: 12 }] },
      { value: "usa", label: "United States", count: 810, children: [{ value: "usa-ut", label: "Utah", count: 90 }, { value: "usa-id", label: "Idaho", count: 22 }] },
      ...["Wales", "Scotland", "Ireland", "Québec", "Ontario", "Norway", "Denmark"].map((label, index) => ({ value: `p${index}`, label, count: index })),
    ],
  },
  { id: "born", label: "Born", options: [{ value: "1880s", label: "1880s" }, { value: "1890s", label: "1890s" }] },
];

test("filter categories sort most-used first and keep caller order on ties", () => {
  assert.deepEqual(orderFilterCategories(CATEGORIES).map(category => category.id), ["place", "status", "born"]);
});

test("toggling filter values: multi adds, single replaces, clearing a parent clears its sub-options", () => {
  const [status, place] = CATEGORIES;
  let selection = toggleFilterValue({}, status, "draft");
  assert.deepEqual(selection, { status: ["draft"] });
  selection = toggleFilterValue(selection, status, "done");
  assert.deepEqual(selection.status, ["done"], "single-choice replaces");
  selection = toggleFilterValue(selection, place, "eng");
  selection = toggleFilterValue(selection, place, "eng-kent");
  selection = toggleFilterValue(selection, place, "p1");
  assert.deepEqual(selection.place, ["eng", "eng-kent", "p1"]);
  assert.equal(activeFilterCount(selection), 4);
  selection = toggleFilterValue(selection, place, "eng");
  assert.deepEqual(selection.place, ["p1"], "parent removal drops its children");
  selection = toggleFilterValue(selection, place, "p1");
  assert.equal("place" in selection, false, "empty categories are removed");
});

test("the inline finder folds case and accents", () => {
  assert.deepEqual(findFilterOptions(CATEGORIES[1].options, "quebec").map(option => option.label), ["Québec"]);
  assert.equal(findFilterOptions(CATEGORIES[1].options, "  ").length, CATEGORIES[1].options.length);
});

test("active filter summary reads labels, including sub-options", () => {
  assert.equal(summarizeFilterSelection(CATEGORIES, { place: ["eng", "eng-yorks"], born: ["1880s"] }), "Place: England, Yorkshire · Born: 1880s");
});

test("InlineFilterRows: region, no Clear without filters, no pop-up", () => {
  const markup = html(<InlineFilterRows label="Filter people" categories={CATEGORIES} selected={{}} onChange={noop} />);
  assert.match(markup, /role="region" aria-label="Filter people"/);
  assert.doesNotMatch(markup, />Clear</);
  assert.doesNotMatch(markup, /role="dialog"|aria-modal/);
  assert.equal(count(markup, /id="[^"]+-category-[a-z]+" type="button" aria-expanded="false"/), 3, "each category toggles the inline options row");
  assert.ok(markup.indexOf(">Place<") < markup.indexOf(">Status<"), "most-used first");
  assert.match(markup, /min-h-11 pointer-fine:min-h-8/, "44px targets on coarse pointers, compact on fine");
});

test("InlineFilterRows: Clear and summary appear only with active filters; row 2 has counts and a finder; row 3 shows sub-options", () => {
  const markup = html(<InlineFilterRows categories={CATEGORIES} selected={{ place: ["eng"] }} onChange={noop} defaultOpenCategory="place" />);
  assert.match(markup, /aria-label="Clear 1 filter"[^>]*>.*Clear<\/span>/);
  assert.match(markup, /Place: England/);
  const optionsId = markup.match(/id="([^"]+-options)" role="group" aria-label="Place options"/)?.[1];
  assert.ok(optionsId, "row 2 opens inline below the strip");
  assert.match(markup, new RegExp(`aria-expanded="true" aria-controls="${optionsId}"`));
  assert.match(markup, /role="status">Filtered by Place: England</);
  assert.match(markup, /aria-pressed="true"[^>]*><span>England<\/span><span[^>]*>1,204<\/span>/);
  assert.match(markup, /type="search"[^>]*aria-label="Find place"/, "long lists get an inline finder");
  assert.match(markup, /role="group" aria-label="England options"/, "row 3 for the selected option's children");
  assert.match(markup, /Yorkshire/);
  assert.ok(count(markup, /role="group"/) <= 3, "never more than three rows");
  const multiParent = html(<InlineFilterRows categories={CATEGORIES} selected={{ place: ["eng", "eng-kent", "usa"] }} onChange={noop} defaultOpenCategory="place" />);
  assert.match(multiParent, /aria-label="Show England sub-options"/, "row 3 lets users switch between selected parents without deselecting them");
  assert.match(multiParent, /aria-label="Show United States sub-options"/);
  assert.ok(count(multiParent, /role="group"/) <= 3, "parent switcher stays inside row 3");
  const short = html(<InlineFilterRows categories={CATEGORIES} selected={{}} onChange={noop} defaultOpenCategory="born" />);
  assert.doesNotMatch(short, /type="search"/, "short lists have no finder");
});

test("ViewSwitch always shows icon AND word with radio semantics", () => {
  const markup = html(<ViewSwitch options={LIST_GRID_TABLE} value="grid" onChange={noop} />);
  assert.match(markup, /role="radiogroup" aria-label="View"/);
  assert.equal(count(markup, /role="radio"/), 3);
  for (const word of ["List", "Grid", "Table"]) assert.match(markup, new RegExp(`<svg[^]*?</svg></span><span>${word}</span>`));
  assert.match(markup, /role="radio" aria-checked="true" tabindex="0"[^>]*>[^]*?Grid/);
  assert.equal(count(markup, /aria-checked="false" tabindex="-1"/), 2);
  assert.doesNotMatch(markup, /sr-only/, "words are never hidden");
  // Runtime fallback guarantees custom options (even false/empty/plain-object/prototype keys) never render an empty slot or throw.
  const custom = html(
    <ViewSwitch
      options={[
        { value: "cards", label: "Cards", icon: false } as unknown as { value: "cards"; label: string; icon: React.ReactElement },
        { value: "constructor", label: "Builder" } as unknown as { value: "constructor"; label: string; icon: React.ReactElement },
        { value: "emptyArr", label: "EmptyArr", icon: [] } as unknown as { value: "emptyArr"; label: string; icon: React.ReactElement },
        { value: "emptyFrag", label: "EmptyFrag", icon: <></> } as unknown as { value: "emptyFrag"; label: string; icon: React.ReactElement },
        { value: "plainObj", label: "PlainObj", icon: {} } as unknown as { value: "plainObj"; label: string; icon: React.ReactElement },
      ]}
      value="cards"
      onChange={noop}
    />
  );
  for (const label of ["Cards", "Builder", "EmptyArr", "EmptyFrag", "PlainObj"]) {
    assert.match(custom, new RegExp(`<svg[^]*?</svg></span><span>${label}</span>`));
  }
});

test("ViewSwitch keyboard: arrows wrap, Home/End jump", () => {
  assert.equal(nextViewIndex(2, "ArrowRight", 3), 0);
  assert.equal(nextViewIndex(0, "ArrowLeft", 3), 2);
  assert.equal(nextViewIndex(1, "ArrowDown", 3), 2);
  assert.equal(nextViewIndex(1, "Home", 3), 0);
  assert.equal(nextViewIndex(0, "End", 3), 2);
  assert.equal(nextViewIndex(0, "Enter", 3), null);
});

test("HelpToggle is a quiet ? closed by default, wired with aria-expanded/controls", () => {
  const markup = html(<HelpToggle label="How to read this chart" title="Reading the fan" legend={[{ mark: <TrustMark status="sourced" tip={false} />, label: "Sourced" }]}>Each ring is a generation.</HelpToggle>);
  const controls = markup.match(/aria-controls="([^"]+)"/)?.[1];
  assert.ok(controls);
  assert.match(markup, /aria-label="How to read this chart" aria-expanded="false"/);
  assert.match(markup, new RegExp(`id="${controls}" role="region" aria-label="Reading the fan" hidden=""`));
  assert.match(markup, /aria-hidden="true"[^>]*>How to read this chart</, "the tip repeats the name but is hidden from assistive tech");
  assert.match(markup, /aria-label="Legend"/);
  const open = html(<HelpToggle defaultOpen>Help text</HelpToggle>);
  assert.match(open, /aria-expanded="true"/);
  assert.doesNotMatch(open, /hidden=""/);
});

test("TrustMark: each status has a distinct shape and an accessible label", () => {
  const expected = { sourced: "Sourced", unsourced: "Not sourced yet", conflict: "Competing claims", hearsay: "Family memory / hearsay" } as const;
  const shapes = new Set<string>();
  for (const [status, label] of Object.entries(expected)) {
    const markup = html(<TrustMark status={status as keyof typeof expected} />);
    assert.match(markup, new RegExp(`role="img" aria-label="${label}"`));
    assert.match(markup, new RegExp(`data-trust="${status}"`));
    shapes.add(markup.match(/<svg[^]*<\/svg>/)?.[0].replace(/data-trust="[^"]+"|class="[^"]*"/g, "") ?? "");
  }
  assert.equal(shapes.size, 4);
  assert.match(html(<TrustMark status="unsourced" />), /stroke-dasharray/, "unsourced is a dashed pencil stroke");
  assert.match(html(<TrustMark status="conflict" />), /text-red-pencil/);
  assert.match(html(<TrustMark status="hearsay" />), /text-hearsay/);
});

test("trust summaries", () => {
  assert.equal(trustSummary("sourced", 1), "Verified by 1 source");
  assert.equal(trustSummary("sourced", 3), "Verified by 3 sources");
  assert.equal(trustSummary("unsourced"), "Not sourced yet");
  assert.equal(trustSummary("conflict", 2), "Competing claims");
  assert.equal(trustSummary("hearsay"), "Family memory / hearsay");
});

test("ProvenanceIcon explains how a record got here", () => {
  const markup = html(<ProvenanceIcon origin="familysearch" detail="Copied 12 Mar 2025" />);
  assert.match(markup, /aria-label="How this got here: From FamilySearch" aria-expanded="false"/);
  assert.match(markup, /role="dialog" aria-label="How this got here" tabindex="-1" hidden=""/);
  assert.match(markup, /Copied 12 Mar 2025/);
  assert.doesNotMatch(markup, /Harvested|Proposed/);
});

test("Fact: a button that opens the Source Loupe with trust state, citations and claims link", () => {
  const closed = html(<Fact label="Born" value="1890" status="sourced" citations={[{ id: "a", title: "1900 Census" }]} />);
  assert.match(closed, /aria-expanded="false" aria-controls="[^"]+" aria-haspopup="dialog"/);
  assert.match(closed, /<span class="sr-only">, Sourced. Show sources<\/span>/);
  assert.match(closed, /role="dialog" aria-label="Sources for Born 1890" tabindex="-1" hidden=""/);

  const open = html(<Fact label="Born" value="1890" status="sourced" defaultOpen claimsHref="/app/people/p1#record-section-sources" citations={[
    { id: "a", title: "1900 U.S. Census", href: "/app/sources/s1", thumbnailUrl: "/thumb.png", thumbnailAlt: "Census page", excerpt: "born Mar 1890", detail: "Image 12" },
    { id: "b", title: "Parish register", href: "https://example.org/record/9" },
  ]} />);
  assert.doesNotMatch(open, /hidden=""/);
  assert.match(open, /data-fact-summary="">Verified by 2 sources</);
  assert.match(open, /href="\/app\/sources\/s1"[^>]*>1900 U.S. Census</);
  assert.match(open, /href="https:\/\/example.org\/record\/9" target="_blank" rel="noreferrer noopener"/);
  assert.match(open, /<img src="\/thumb.png" alt="Census page"/);
  assert.equal(count(open, /<q /), 1, "an excerpt renders only for the citation that provides one");
  assert.match(open, /href="\/app\/people\/p1#record-section-sources"[^>]*>All sources and claims</);
});

test("Fact: unsourced, conflicting and hearsay values carry their pencil marks", () => {
  const unsourced = html(<Fact value="Salt Lake City, Utah" status="unsourced" defaultOpen />);
  assert.match(unsourced, /decoration-dashed decoration-pencil-stroke/);
  assert.match(unsourced, />Not sourced yet</);
  const conflict = html(<Fact label="Died" value="1931" status="conflict" competingValues={["1932", "1933"]} defaultOpen />);
  assert.match(conflict, /data-trust="conflict"/);
  assert.match(conflict, />Competing claims</);
  assert.match(conflict, /Also recorded as 1932, 1933\./);
  const hearsay = html(<Fact value="Sailed from Liverpool" status="hearsay" note="Told by Aunt May" defaultOpen />);
  assert.match(hearsay, /data-trust="hearsay"/);
  assert.match(hearsay, /Family memory \/ hearsay/);
  assert.match(hearsay, /Told by Aunt May/);
});

test("AtlasGlyph covers every Atlas view and is decorative unless titled", () => {
  for (const view of ATLAS_VIEWS) {
    assert.ok(ATLAS_GLYPHS[view.id], view.id);
    const markup = html(<AtlasGlyph view={view.id} />);
    assert.match(markup, /aria-hidden="true"/, view.id);
    assert.match(markup, new RegExp(`data-atlas-glyph="${view.id}"`));
  }
  assert.equal(Object.keys(ATLAS_GLYPHS).length, ATLAS_VIEWS.length);
  assert.match(html(<AtlasGlyph view="fan" title="Fan Chart" />), /role="img" aria-label="Fan Chart"/);
});

test("IconAction: icon + aria-label + tip on phones, words from md up", () => {
  const button = html(<IconAction icon={<svg />} label="Export chart" shortLabel="Export" onClick={noop} />);
  assert.match(button, /<button type="button" aria-label="Export chart"[^>]*min-h-11 min-w-11/);
  assert.match(button, /class="sr-only md:not-sr-only[^"]*">Export</);
  assert.match(button, /aria-hidden="true" data-icon-tip=""[^>]*md:hidden[^>]*>Export chart</);
  assert.match(button, /data-state="closed"[^>]*class="[^"]*\bhidden\b/, "closed tip stays hidden so off-edge controls never cause horizontal overflow");
  assert.match(button, /max-w-\[calc\(100vw-1rem\)\]/, "open tip stays bounded to the viewport width");
  assert.match(button, /--tip-shift-x/, "open tip supports viewport-edge horizontal clamping");
  const link = html(<IconAction icon={<svg />} label="Open timeline" href="/app/timeline" alwaysLabel />);
  assert.match(link, /<a [^>]*href="\/app\/timeline"/);
  assert.doesNotMatch(link, /data-icon-tip/);
  assert.match(link, /class="whitespace-nowrap">Open timeline</);
});

test("ChartStage floats Focus, controls and bottom bar over a labelled stage", () => {
  const markup = html(<ChartStage label="Fan chart" focus={<span>Focus: Mary</span>} controls={<button type="button">Zoom</button>} bottomBar={<span>Year Lens</span>}><svg /></ChartStage>);
  assert.match(markup, /<section aria-label="Fan chart"/);
  for (const slot of ["focus", "controls", "bottom"]) assert.match(markup, new RegExp(`data-chart-slot="${slot}"`));
  assert.doesNotMatch(html(<ChartStage label="Bare"><svg /></ChartStage>), /data-chart-slot/);
});

test("PedigreeSketch draws three generations with theme tokens only", () => {
  const markup = html(<PedigreeSketch />);
  assert.equal(count(markup, /<rect [^>]*height="34"/), 7, "1 + 2 + 4 cards");
  assert.match(markup, /stroke-primary/);
  assert.match(markup, /fill-evidence/);
  assert.match(markup, /aria-hidden="true"/);
  assert.match(html(<PedigreeSketch title="Three generations" />), /role="img" aria-label="Three generations"/);
});

test("SectionGlyph keeps its kinds and falls back to sources", () => {
  for (const kind of SECTION_GLYPH_KINDS) assert.match(html(<SectionGlyph kind={kind} />), new RegExp(`data-section-glyph="${kind}"`));
  assert.match(html(<SectionGlyph kind="unknown-kind" />), /data-section-glyph="sources"/);
  assert.equal(activityGlyphKind("place_import"), "imports");
  assert.equal(activityGlyphKind("memories.photo"), "memories");
  assert.equal(activityGlyphKind("narrative"), "stories");
});

test("design primitives use theme tokens, never hard-coded palette classes or hex colours", () => {
  for (const file of readdirSync("components/design")) {
    const source = readFileSync(`components/design/${file}`, "utf8");
    assert.doesNotMatch(source, /\b(?:text|bg|border|fill|stroke|ring|decoration)-(?:stone|amber|zinc|gray|slate|neutral)-\d/, file);
    assert.doesNotMatch(source, /#[0-9a-f]{6}\b/i, file);
  }
});

const tokenBlock = (css: string, selector: RegExp) => Object.fromEntries([...(css.match(selector)?.[1] ?? "").matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(m => [m[1], m[2]]));
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test("Ink & Pencil and lineage tokens exist in both themes with readable contrast", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const light = tokenBlock(css, /:root[^{]*\{([^}]*)\}/);
  const dark = tokenBlock(css, /\r?\n\.dark\s*\{([^}]*)\}/);
  const text = ["ink", "pencil", "red-pencil", "hearsay"];
  const strokes = ["pencil-stroke", "line-pat-pat", "line-pat-mat", "line-mat-pat", "line-mat-mat"];
  for (const [name, theme] of [["light", light], ["dark", dark]] as const) {
    for (const token of [...text, ...strokes, "red-pencil-surface"]) assert.ok(theme[token], `${name} --${token}`);
    for (const surface of ["background", "card", "surface-2"]) {
      for (const token of text) assert.ok(contrast(theme[token], theme[surface]) >= 4.5, `${name} ${token} on ${surface}`);
      for (const token of strokes) assert.ok(contrast(theme[token], theme[surface]) >= 3, `${name} ${token} on ${surface}`);
    }
    assert.ok(contrast(theme["red-pencil"], theme["red-pencil-surface"]) >= 4.5, `${name} red pencil on its surface`);
  }
  for (const token of [...text, ...strokes, "red-pencil-surface"]) assert.match(css, new RegExp(`--color-${token}: var\\(--${token}\\);`));
});

test("Newsreader is the display face and Dark is applied before first paint", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  assert.match(layout, /Newsreader\(\{\s*variable: "--font-newsreader"/);
  assert.match(layout, /weight: \["400", "500", "600", "700"\]/);
  assert.doesNotMatch(layout, /Cormorant_Garamond/);
  assert.match(layout, /<html lang="en" suppressHydrationWarning>\s*<head>\s*<script dangerouslySetInnerHTML=\{\{ __html: THEME_BOOTSTRAP \}\} \/>/);
  assert.match(layout, /localStorage\.getItem\("family-history-home-theme"\)\?\?localStorage\.getItem\("theme"\)/);
  assert.match(layout, /prefers-color-scheme: dark/);
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /--font-display: var\(--font-newsreader\);/);
  assert.match(css, /--font-cormorant-garamond: var\(--font-newsreader\);/, "legacy display references resolve to Newsreader");
  const theme = readFileSync("components/marketing/drawn/HomeTheme.tsx", "utf8");
  assert.doesNotMatch(theme, /classList\.remove\("dark"\)/, "unmounting must not flash light between routes");
});

test("the pre-paint script applies the saved or device theme", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  const script = layout.match(/const THEME_BOOTSTRAP = `([^`]+)`/)?.[1];
  assert.ok(script);
  const run = (saved: Record<string, string>, deviceDark: boolean) => {
    const classes = new Set<string>();
    const root = { classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); } }, style: { colorScheme: "" } };
    const storage = { getItem: (key: string) => saved[key] ?? null };
    new Function("document", "localStorage", "matchMedia", script)({ documentElement: root }, storage, () => ({ matches: deviceDark }));
    return { dark: classes.has("dark"), scheme: root.style.colorScheme };
  };
  assert.deepEqual(run({ "family-history-home-theme": "dark" }, false), { dark: true, scheme: "dark" });
  assert.deepEqual(run({ "family-history-home-theme": "light" }, true), { dark: false, scheme: "light" });
  assert.deepEqual(run({ "family-history-home-theme": "device" }, true), { dark: true, scheme: "dark" });
  assert.deepEqual(run({ theme: "dark" }, false), { dark: true, scheme: "dark" });
  assert.deepEqual(run({}, false), { dark: false, scheme: "light" });
});
