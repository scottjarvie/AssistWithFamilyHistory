/**
 * Wave 4D: the synchronized Year Lens (pure helper, bottom bar, Fan Chart,
 * Migration & Heat Map, Timeline, Atlas shell) and Heirloom Prints poster mode
 * (poster SVG builder, export popover, privacy defaults).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CONFIRMED_LIVING_MAX_AGE,
  UNRECORDED_DEATH_MAX_AGE,
  ageInYear,
  clampLensYear,
  computeYearLensBounds,
  countryKeyOf,
  evaluateYearLens,
  isAliveInYear,
  isRecordedByYear,
  yearLensSummary,
} from "../lib/atlas/yearLens";
import { buildPedigreeExportSvg } from "../lib/atlas/chartExport";
import { buildPedigreeTree, layoutPedigree } from "../lib/atlas/family";
import { assembleAtlasSnapshot } from "../lib/atlas/snapshot";
import type { AtlasPerson } from "../lib/atlas/types";
import { YearLensBar } from "../components/atlas/YearLensBar";
import { FanChartView } from "../components/atlas/FanChartView";
import { TimelineView } from "../components/atlas/TimelineView";
import { MigrationMapView } from "../components/atlas/MigrationMapView";
import { PedigreeView } from "../components/atlas/PedigreeView";
import { VisualAtlas } from "../components/atlas/VisualAtlas";
import {
  ChartExportControls,
  HEIRLOOM_PROVENANCE,
  buildHeirloomPosterSvg,
  heirloomFilename,
  heirloomKeyEntries,
  heirloomSubtitle,
  heirloomTitle,
} from "../components/atlas/ChartExportControls";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

const noop = () => {};

function atlasPerson(extra: Partial<AtlasPerson>): AtlasPerson {
  const snap = assembleAtlasSnapshot({ ...emptySlices(), persons: [person("x", "Test", "Person")] }, {}, 1);
  return { ...snap.people[0], ...extra };
}

test("Year Lens bounds come from recorded years and are null for a vault with no years", () => {
  const bounds = computeYearLensBounds(fixture(), 2026);
  assert.ok(bounds);
  assert.equal(bounds.minYear, 1840);
  assert.equal(bounds.maxYear, 1970);
  assert.ok(bounds.defaultYear >= bounds.minYear && bounds.defaultYear <= bounds.maxYear);

  const empty = assembleAtlasSnapshot({ ...emptySlices(), persons: [person("a", "No", "Dates")] }, {}, 1);
  assert.equal(computeYearLensBounds(empty), null);

  const typo = assembleAtlasSnapshot({ ...emptySlices(), persons: [person("a", "Typo", "Year", { birthYear: 12 }), person("b", "Real", "Year", { birthYear: 1880 })] }, {}, 1);
  assert.deepEqual(computeYearLensBounds(typo, 2026), { minYear: 1880, maxYear: 1880, defaultYear: 1880 }, "implausible years never stretch the scrubber");
});

test("alive rules never invent dates or claim living status when it is unknown", () => {
  const recorded = atlasPerson({ birthYear: 1870, deathYear: 1940, living: false });
  assert.equal(isAliveInYear(recorded, 1869), false);
  assert.equal(isAliveInYear(recorded, 1870), true);
  assert.equal(isAliveInYear(recorded, 1940), true);
  assert.equal(isAliveInYear(recorded, 1941), false);

  const deceasedNoDeathYear = atlasPerson({ birthYear: 1845, deathYear: null, living: false, livingStatusUnknown: false });
  assert.equal(isAliveInYear(deceasedNoDeathYear, 1845 + UNRECORDED_DEATH_MAX_AGE), true);
  assert.equal(isAliveInYear(deceasedNoDeathYear, 1845 + UNRECORDED_DEATH_MAX_AGE + 1), false);

  const confirmedLiving = atlasPerson({ birthYear: 1960, living: true, livingStatusUnknown: false });
  assert.equal(isAliveInYear(confirmedLiving, 2020), true);
  assert.equal(isAliveInYear(confirmedLiving, 1960 + CONFIRMED_LIVING_MAX_AGE + 1), false);

  const unknownStatus = atlasPerson({ birthYear: 1950, living: true, livingStatusUnknown: true });
  assert.equal(isAliveInYear(unknownStatus, 1990), false, "unknown living status is never counted as alive");
  const unknownWithDeath = atlasPerson({ birthYear: 1900, deathYear: 1960, living: true, livingStatusUnknown: true });
  assert.equal(isAliveInYear(unknownWithDeath, 1930), true, "recorded birth and death years still read honestly");

  const noBirth = atlasPerson({ birthYear: null, deathYear: 1900, living: false });
  assert.equal(isAliveInYear(noBirth, 1890), false, "no recorded birth year means no claim");

  assert.equal(ageInYear(recorded, 1886), 16);
  assert.equal(ageInYear(recorded, 1869), null);
  assert.equal(ageInYear(noBirth, 1890), null);
});

test("evaluateYearLens counts people and countries with an honest summary", () => {
  const snap = fixture();
  const reading = evaluateYearLens(snap, 1890, "ada");
  assert.deepEqual([...reading.aliveIds].sort(), ["hank", "jane", "john", "john2", "mary", "tom"]);
  assert.equal(reading.aliveCount, 6);
  assert.equal(reading.countryCount, 1, "Tom's Leeds birth and 1880 residence share one country");
  assert.equal(reading.summary, "1890 · 6 people alive across 1 country");

  const later = evaluateYearLens(snap, 1925);
  assert.ok(later.aliveIds.has("ada") && later.aliveIds.has("dora"));
  assert.ok(!later.aliveIds.has("john"), "John died in 1910");
  assert.equal(later.countryCount, 2, "Boston (United States) joins England");

  assert.equal(yearLensSummary(1800, 0, 0), "1800 · 0 people alive");
  assert.equal(yearLensSummary(1800, 1, 0), "1800 · 1 person alive", "no “across 0 countries”");
  assert.equal(yearLensSummary(1890, 14, 3), "1890 · 14 people alive across 3 countries");

  assert.equal(countryKeyOf("Boston, Massachusetts, USA"), "united states");
  assert.equal(countryKeyOf("Leeds, Yorkshire, England"), "england");
  assert.equal(countryKeyOf("  "), null);
  assert.equal(isRecordedByYear(1880, 1890), true);
  assert.equal(isRecordedByYear(1895, 1890), false);
  assert.equal(isRecordedByYear(null, 1890), false, "unknown years dim rather than claim");
});

test("clampLensYear accepts whole years from the URL and clamps them into range", () => {
  const bounds = { minYear: 1840, maxYear: 1970, defaultYear: 1900 };
  assert.equal(clampLensYear("1890", bounds), 1890);
  assert.equal(clampLensYear("3000", bounds), 1970);
  assert.equal(clampLensYear("1200", bounds), 1840);
  assert.equal(clampLensYear("18x0", bounds), null);
  assert.equal(clampLensYear("1890.5", bounds), null);
  assert.equal(clampLensYear(null, bounds), null);
  assert.equal(clampLensYear("1890", null), null);
});

test("YearLensBar is a single compact pill when off and an accessible scrubber when on", () => {
  const bounds = { minYear: 1840, maxYear: 1970, defaultYear: 1900 };
  const off = renderToStaticMarkup(<YearLensBar bounds={bounds} year={null} summary={null} onChange={noop} />);
  assert.match(off, /data-year-lens="off"/);
  assert.match(off, /aria-pressed="false"[^>]*min-h-11[^"]*border-edge|border-edge[^"]*min-h-11/);
  assert.match(off, />Year Lens</);
  assert.doesNotMatch(off, /type="range"/, "no scrubber, no extra height, while off");

  const on = renderToStaticMarkup(
    <YearLensBar bounds={bounds} year={1890} summary="1890 · 6 people alive across 1 country" onChange={noop} />,
  );
  assert.match(on, /role="group" aria-label="Year Lens"/);
  assert.match(on, /type="range" min="1840" max="1970"/);
  assert.match(on, /aria-label="Year Lens" aria-valuetext="1890 · 6 people alive across 1 country"/);
  assert.match(on, /aria-label="Back 10 years"/);
  assert.match(on, /aria-label="Forward 10 years"/);
  assert.match(on, /aria-label="Clear Year Lens"/);
  assert.match(on, /font-display[^"]*tabular-nums/);
  assert.match(on, /aria-live="polite"[^>]*>1890 · 6 people alive across 1 country</);
  for (const control of on.match(/<button[^>]*>/g) ?? []) {
    assert.match(control, /min-h-11/, "44px targets");
    assert.match(control, /border-edge/, "3:1 control borders");
    assert.match(control, /pointer-coarse:min-h-11/);
  }
  assert.match(on, /min-w-0/, "the scrubber row can shrink to a 390px phone");
  assert.doesNotMatch(on, /w-\[(4|5|6|7|8|9)\d\dpx\]/, "no fixed widths over 390px");

  assert.equal(renderToStaticMarkup(<YearLensBar bounds={null} year={null} summary={null} onChange={noop} />), "", "vaults without years get no control");
});

test("Fan Chart keeps people alive in the lens year crisp and dims everyone else", () => {
  const snap = fixture();
  const plain = renderToStaticMarkup(<FanChartView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} />);
  assert.doesNotMatch(plain, /data-year-lens=/, "no lens, no change");

  const lensed = renderToStaticMarkup(<FanChartView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} lensYear={1886} />);
  assert.match(lensed, /aria-label="Tom Reed, [^"]*alive in 1886, age 16"/);
  assert.match(lensed, /aria-label="Ada Reed, [^"]*not shown alive in 1886"/);
  const tom = lensed.slice(lensed.lastIndexOf("<g", lensed.indexOf('aria-label="Tom Reed')), lensed.indexOf('aria-label="Tom Reed'));
  assert.match(tom, /data-year-lens="alive"/);
  const adaAt = lensed.indexOf('aria-label="Ada Reed');
  const ada = lensed.slice(lensed.lastIndexOf("<g", adaAt), lensed.indexOf(">", adaAt));
  assert.match(ada, /data-year-lens="dim"[^>]*opacity="0.35"/);
  assert.match(ada, /opacity-35/);
});

test("Timeline draws an ink rule at the lens year and highlights who was alive", () => {
  const snap = fixture();
  const plain = renderToStaticMarkup(<TimelineView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} />);
  assert.doesNotMatch(plain, /data-year-lens/);

  const lensed = renderToStaticMarkup(<TimelineView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} lensYear={1925} />);
  assert.match(lensed, /data-year-lens-rule="1925"[^>]*border-l-2 border-foreground/);
  assert.match(lensed, /data-year-lens="alive"[^>]*ring-edge/);
  assert.match(lensed, /alive in 1925, age 25/, "Ada's row says her age");

  const outside = renderToStaticMarkup(<TimelineView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} lensYear={1500} />);
  assert.doesNotMatch(outside, /data-year-lens-rule=/, "no rule outside the visible span");
});

test("Migration map keeps routes and places recorded by the lens year crisp without dropping the Era filter", () => {
  const snap = fixture();
  const plain = renderToStaticMarkup(<MigrationMapView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} />);
  assert.doesNotMatch(plain, /data-year-lens=/);
  const lensed = renderToStaticMarkup(<MigrationMapView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} lensYear={1890} />);
  assert.match(lensed, /data-year-lens="(later|by-then)"/);
  assert.match(lensed, /Era/, "the Era filter stays available");
  const pins = [...lensed.matchAll(/<g role="button"[^>]*data-year-lens="(later|by-then)"/g)].map((m) => m[0]);
  for (const pin of pins) {
    if (pin.includes('"later"')) assert.match(pin, /opacity="0.35"/);
    else assert.match(pin, /opacity="1"/);
  }
  const heat1840 = renderToStaticMarkup(<MigrationMapView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} mode="heatmap" lensYear={1840} />);
  const heat1970 = renderToStaticMarkup(<MigrationMapView snapshot={snap} focusId="ada" selectedId={null} onSelect={noop} onFocus={noop} mode="heatmap" lensYear={1970} />);
  const heatSlice = (markup: string) => {
    const start = markup.indexOf('aria-label="Geographic heat density"');
    return start < 0 ? "" : markup.slice(start, markup.indexOf("</g>", start));
  };
  assert.notEqual(heatSlice(heat1840), heatSlice(heat1970), "Year Lens updates Heat Map density shading");
});

test("Visual Atlas holds one Year Lens across Fan, Map and Timeline and leaves other views alone", () => {
  const snap = fixture();
  for (const view of ["fan", "map", "timeline"] as const) {
    const markup = renderToStaticMarkup(<VisualAtlas snapshot={snap} initialView={view} initialPersonId="ada" initialLensYear={1890} />);
    assert.match(markup, /data-year-lens="on"/, `${view} shows the active lens`);
    assert.match(markup, /aria-valuetext="1890 · 6 people alive across 1 country"/);
  }
  const off = renderToStaticMarkup(<VisualAtlas snapshot={snap} initialView="fan" initialPersonId="ada" />);
  assert.match(off, /data-year-lens="off"/);
  const pedigree = renderToStaticMarkup(<VisualAtlas snapshot={snap} initialView="pedigree" initialPersonId="ada" initialLensYear={1890} />);
  assert.doesNotMatch(pedigree, /data-year-lens-slot/);
  const clamped = renderToStaticMarkup(<VisualAtlas snapshot={snap} initialView="timeline" initialPersonId="ada" initialLensYear={2500} />);
  assert.match(clamped, /aria-valuetext="1970 · /, "out-of-range years clamp to the vault's last recorded year");
});

function livingSnapshot() {
  return assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("living-focus", "Secret", "Livington", { living: true, birthYear: 1991, birthPlaceName: "Hidden Town, Atlantis", fsId: "LIVE-999" }),
        person("unknown-parent", "Mystery", "Unknowns", { sex: "female", living: false, livingStatusUnknown: true, birthYear: 1962 }),
        person("deceased-parent", "Arthur", "Elder", { sex: "male", living: false, birthYear: 1930, deathYear: 2005 }),
      ],
      relationships: [
        { id: "r1", type: "ParentChild", person1: "deceased-parent", person2: "living-focus", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r2", type: "ParentChild", person1: "unknown-parent", person2: "living-focus", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
    },
    {},
    1,
  );
}

test("Heirloom poster wraps the redacted chart on parchment and leaks no living names or dates", () => {
  const snap = livingSnapshot();
  const tree = buildPedigreeTree(snap, "living-focus", 3);
  const layout = layoutPedigree(tree, { nodeWidth: 200, nodeHeight: 60 });
  const focus = snap.people.find((p) => p.id === "living-focus");
  const people = layout.nodes.map((node) => node.person);

  const title = heirloomTitle(focus, true, "Family Pedigree");
  assert.equal(title, "Family Pedigree", "a living focus is never named while hidden");
  const subtitle = heirloomSubtitle({ generations: tree.generations, chartLabel: "Pedigree", people, redactLiving: true });
  assert.doesNotMatch(subtitle, /1991|1962/, "hidden people never widen the year span");
  assert.match(subtitle, /1930–2005/);

  const poster = buildHeirloomPosterSvg(buildPedigreeExportSvg(tree, layout, { redactLiving: true }), {
    title,
    subtitle,
    keyEntries: heirloomKeyEntries({ lineage: true, livingRedacted: true }),
  });
  assert.match(poster, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.equal((poster.match(/<\?xml/g) ?? []).length, 1, "only one XML prolog");
  assert.match(poster, /fill="#f7f3e8"/, "parchment margins");
  assert.equal((poster.match(/<rect x="(24|30)" y="(24|30)"[^>]*fill="none"/g) ?? []).length, 2, "double hairline frame");
  assert.match(poster, /font-family="Newsreader[^"]*"[^>]*>Family Pedigree</);
  assert.match(poster, />Ink: sourced</);
  assert.match(poster, />Pencil: unsourced or proposed</);
  assert.match(poster, />Father&apos;s father&apos;s line</);
  assert.match(poster, new RegExp(`>${HEIRLOOM_PROVENANCE}<`));
  assert.match(poster, /<svg x="\d+" y="\d+" width="[\d.]+" height="[\d.]+" viewBox="[^"]+">/, "the chart is nested, not re-drawn");
  assert.match(poster, />Living</);
  assert.doesNotMatch(poster, /Secret|Livington|1991|LIVE-999|Atlantis|Mystery|Unknowns|1962/);
  assert.doesNotMatch(poster, /var\(--/);

  assert.equal(heirloomFilename("pedigree", focus, true), "heirloom-pedigree-poster.svg");
  const unknown = snap.people.find((p) => p.id === "unknown-parent");
  assert.equal(heirloomTitle(unknown, true, "Family Pedigree"), "Family Pedigree", "unknown status is privacy-gated too");
  const deceased = snap.people.find((p) => p.id === "deceased-parent");
  assert.equal(heirloomTitle(deceased, true, "Family Pedigree"), "Ancestry of Arthur Elder");
  assert.equal(heirloomFilename("fan", deceased, true), "arthur-elder-fan-chart-poster.svg");
  assert.equal(heirloomTitle(focus, false, "Family Pedigree"), "Ancestry of Secret Livington", "private copy only when living are shown");
});

test("Export strip keeps its compact icons and tucks the heirloom actions into one popover", () => {
  const plain = renderToStaticMarkup(
    <ChartExportControls chartLabel="Pedigree chart" redactLiving livingCount={1} onToggleRedactLiving={noop} onDownloadSvg={noop} onPrint={noop} />,
  );
  assert.doesNotMatch(plain, /Heirloom/, "no poster entry without handlers");

  const markup = renderToStaticMarkup(
    <ChartExportControls
      chartLabel="Pedigree chart"
      redactLiving
      livingCount={1}
      onToggleRedactLiving={noop}
      onDownloadSvg={noop}
      onPrint={noop}
      heirloom={{ onDownload: noop, onPrint: noop }}
    />,
  );
  assert.match(markup, /aria-pressed="true" aria-label="Living hidden in export \(1 living\)"/, "living stay hidden by default");
  assert.match(markup, /aria-label="Download SVG"/);
  assert.match(markup, /aria-label="Print"/);
  assert.match(markup, /aria-label="Export and heirloom poster" aria-expanded="false"/);
  assert.match(markup, /data-heirloom-menu=""[^>]*|hidden=""[^>]*data-heirloom-menu/);
  assert.match(markup, /<div id="[^"]+" role="group" aria-label="Export and heirloom poster" hidden=""/, "popover closed on load");
  assert.match(markup, />Download Heirloom SVG</);
  assert.match(markup, />Print Heirloom Poster</);
  assert.match(markup, /Living people stay hidden as “Living”/);
  assert.match(markup, /max-w-\[calc\(100vw-2rem\)\]/, "popover never overflows a phone");
  const menu = markup.slice(markup.indexOf("data-heirloom-menu"));
  for (const control of menu.match(/<button[^>]*>/g) ?? []) {
    assert.match(control, /min-h-11/);
    assert.match(control, /border-edge/);
  }
  assert.doesNotMatch(markup, /\stitle=/, "no native tooltips");
});

test("Pedigree and Fan Chart offer the heirloom poster and frame their in-page printout", () => {
  const snap = livingSnapshot();
  for (const markup of [
    renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="living-focus" selectedId={null} onSelect={noop} onFocus={noop} />),
    renderToStaticMarkup(<FanChartView snapshot={snap} focusId="living-focus" selectedId={null} onSelect={noop} onFocus={noop} />),
  ]) {
    assert.match(markup, /aria-label="Export and heirloom poster"/);
    assert.match(markup, new RegExp(`data-heirloom-frame="" data-provenance="${HEIRLOOM_PROVENANCE}"`));
    const at = markup.indexOf("data-heirloom-frame");
    const printout = markup.slice(at, markup.indexOf("</svg>", at));
    assert.doesNotMatch(printout, /Secret|Livington|1991|Mystery|Unknowns|1962/, "framed printout keeps living redaction");
  }

  // Missing `living` boolean with absent `livingStatusUnknown` MUST fail closed in exports, titles, filenames and subtitles.
  const missingFlagPerson = {
    ...person("missing-flag", "Hidden", "MissingFlag", { birthYear: 1988, deathYear: null }),
    living: undefined as unknown as boolean,
    livingStatusUnknown: undefined,
  };
  const missingSnap = assembleAtlasSnapshot({ ...emptySlices(), persons: [missingFlagPerson] }, {}, 1);
  const missingTree = buildPedigreeTree(missingSnap, "missing-flag", 2);
  const missingLayout = layoutPedigree(missingTree, { nodeWidth: 200, nodeHeight: 60 });
  assert.equal(heirloomTitle(missingFlagPerson, true, "Family Fan Chart"), "Family Fan Chart");
  assert.equal(heirloomFilename("fan", missingFlagPerson, true), "heirloom-fan-chart-poster.svg");
  assert.doesNotMatch(
    heirloomSubtitle({ generations: 2, chartLabel: "Fan Chart", people: [missingFlagPerson], redactLiving: true }),
    /1988/,
  );
  assert.doesNotMatch(
    buildPedigreeExportSvg(missingTree, missingLayout, { redactLiving: true }),
    /Hidden|MissingFlag|1988/,
  );
});
