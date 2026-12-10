/**
 * Render smoke test for every Visual Atlas view, the standalone Timeline and
 * the honest empty state, over the invented fixture family.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisualAtlas } from "../components/atlas/VisualAtlas";
import { TimelineWorkspace } from "../components/atlas/TimelineWorkspace";
import { VisualizationLaunchBar, getVisualizationLaunchItems } from "../components/atlas/VisualizationLaunchBar";
import {
  ATLAS_VIEWS,
  LAB_ATLAS_VIEWS,
  PRIMARY_ATLAS_VIEWS,
  atlasHref,
  atlasMapHref,
  isHeatmapViewAlias,
  parseAtlasView,
  sanitizeAtlasPlaceParam,
  sanitizeAtlasSourceParam,
} from "../components/atlas/atlasViews";
import { lensSwatch } from "../components/atlas/palette";
import {
  buildFanChartExportSvg,
  buildPedigreeExportSvg,
  chartExportFilename,
} from "../lib/atlas/chartExport";
import { buildFanChartArcs, buildPedigreeTree, layoutPedigree } from "../lib/atlas/family";
import { assembleAtlasSnapshot, emptyAtlasSnapshot } from "../lib/atlas/snapshot";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

const HEADINGS: Record<string, string> = {
  pedigree: "Pedigree",
  fan: "Fan Chart",
  descendancy: "Descendancy",
  family: "Family Group Sheet",
  timeline: "Comparative Timeline",
  map: "Migration Map",
  xray: "Evidence X-Ray",
  fanclub: "FAN-Club Web",
  detective: "Detective Board",
  place: "Place Time-Machine",
};

test("the registry keeps six primary views and four Lab views with shareable links", () => {
  assert.deepEqual(PRIMARY_ATLAS_VIEWS.map((view) => view.id), ["pedigree", "fan", "descendancy", "family", "timeline", "map"]);
  assert.deepEqual(LAB_ATLAS_VIEWS.map((view) => view.id), ["xray", "fanclub", "detective", "place"]);
  assert.equal(parseAtlasView("fanclub"), "fanclub");
  assert.equal(parseAtlasView("heatmap"), "map");
  assert.equal(isHeatmapViewAlias("heatmap"), true);
  assert.equal(isHeatmapViewAlias("map"), false);
  assert.equal(parseAtlasView("<script>"), "pedigree");
  assert.equal(atlasHref("map", "abc"), "/app/atlas?view=map&person=abc");
  assert.equal(
    atlasMapHref({ view: "heatmap", personId: "ada", placeId: "boston", layer: "birth" }),
    "/app/atlas?view=heatmap&person=ada&place=boston&layer=birth",
  );
  assert.equal(
    atlasMapHref({ view: "map", personId: "ada", placeId: "name:private street, utah" }),
    "/app/atlas?view=map&person=ada",
    "private text-only place keys are never emitted into URLs",
  );
});

for (const view of ATLAS_VIEWS) {
  test(`${view.label} renders over the fixture family`, () => {
    const markup = renderToStaticMarkup(<VisualAtlas snapshot={fixture()} initialView={view.id} initialPersonId="ada" />);
    assert.match(markup, new RegExp(`>${HEADINGS[view.id]}<`));
    assert.match(markup, /Visual Atlas/);
    assert.match(markup, /aria-selected="true"/);
    if (view.tier === "lab") assert.match(markup, />Lab</, "Lab views are labelled");
    assert.doesNotMatch(markup, /undefined|NaN/);
  });
}

test("a FamilySearch ID in the URL resolves to its person", () => {
  const markup = renderToStaticMarkup(<VisualAtlas snapshot={fixture()} initialView="pedigree" initialPersonId="ABCD-123" />);
  assert.match(markup, /Pedigree of Ada Reed/);
});

test("empty vaults get an honest empty state with real next steps", () => {
  const markup = renderToStaticMarkup(<VisualAtlas snapshot={emptyAtlasSnapshot()} initialView="pedigree" initialPersonId={null} />);
  assert.match(markup, /has no people yet/);
  assert.match(markup, /href="\/app\/people\/new"/);
  assert.match(markup, /href="\/app\/imports"/);
});

test("the standalone Timeline links to the full Atlas and exposes 44px dated-event buttons", () => {
  const markup = renderToStaticMarkup(<TimelineWorkspace snapshot={fixture()} initialPersonId="ada" />);
  assert.match(markup, />Comparative Timeline</);
  assert.match(markup, /href="\/app\/atlas\?view=timeline&amp;person=ada"/);
  assert.match(markup, /Dated events/);
  assert.doesNotMatch(markup, /Coming soon/i);
});

test("Family Group Sheet renders a sole mother once with Father not recorded, and preserves livingStatusUnknown", () => {
  const snap = assembleAtlasSnapshot({
    ...emptySlices(),
    persons: [
      person("child", "Child", "Solo", { living: true, livingStatusUnknown: true, birthYear: 1950 }),
      person("mom", "Martha", "Solo", { sex: "female", birthYear: 1925, deathYear: 1995 }),
    ],
    relationships: [
      { id: "r1", type: "ParentChild", person1: "mom", person2: "child", childRelationType: null, reviewStatus: "accepted", facts: [] },
    ],
  }, {}, 0);
  const markup = renderToStaticMarkup(<VisualAtlas snapshot={snap} initialView="family" initialPersonId="child" />);
  // Martha Solo appears once in the Mother panel and once in the Dossier Parents list (never duplicated into Father).
  const fatherBlock = markup.match(/<p[^>]*>Father<\/p>.*?<\/div>/)?.[0] ?? "";
  assert.match(fatherBlock, /Not recorded/);
  assert.doesNotMatch(fatherBlock, /Martha Solo/);
  assert.match(markup, /Living status unknown/);
});

test("Detective Board scopes living-person exclusion to Missing records and Atlas cap notice distinguishes scan vs byte trim", () => {
  const scanStopped = assembleAtlasSnapshot(
    { ...emptySlices(), persons: [person("p1", "One", "Person", { birthYear: 1880 })] },
    { persons: { capped: true, scanIncomplete: true } },
    1,
  );
  const detective = renderToStaticMarkup(<VisualAtlas snapshot={scanStopped} initialView="detective" initialPersonId="p1" />);
  assert.match(detective, /excluded from the Missing records column/);
  assert.match(detective, /Scanning stopped before every table finished/);
  assert.match(detective, /Loaded <span><span class="font-mono">1<\/span> people<\/span>/);
  assert.doesNotMatch(detective, /1,500<\/span> people/);

  const byteTrimmed = assembleAtlasSnapshot(
    { ...emptySlices(), persons: [person("p1", "One", "Person", { birthYear: 1880 })] },
    { sources: { capped: true, byteTrimmed: true } },
    1,
  );
  const xray = renderToStaticMarkup(<VisualAtlas snapshot={byteTrimmed} initialView="xray" initialPersonId="p1" />);
  assert.match(xray, /trimmed to fit/);
  assert.doesNotMatch(xray, /Scanning stopped/);
  assert.match(xray, /because the sources table hit the Atlas read or size cap/);

  const peopleOnlyCapped = assembleAtlasSnapshot(
    { ...emptySlices(), persons: [person("p1", "One", "Person", { birthYear: 1880 })] },
    { persons: true },
    1,
  );
  const xrayPeopleCap = renderToStaticMarkup(<VisualAtlas snapshot={peopleOnlyCapped} initialView="xray" initialPersonId="p1" />);
  assert.match(xrayPeopleCap, /No sources are recorded yet\. Other Atlas tables hit the read or size cap/);
});

test("fresh proposed-only harvest offers explicit proposed-links opt-in and renders labeled proposed tree", () => {
  const harvest = assembleAtlasSnapshot({
    ...emptySlices(),
    persons: [
      person("scott", "Scott", "Harvest", { birthYear: 1980, birthPlaceName: "Provo, Utah" }),
      person("dad", "Dad", "Harvest", { sex: "male", birthYear: 1950, birthPlaceName: "Salt Lake City, Utah" }),
    ],
    relationships: [
      { id: "r1", type: "ParentChild", person1: "dad", person2: "scott", childRelationType: null, reviewStatus: "proposed", facts: [] },
    ],
  }, {}, 1);
  const defaultRender = renderToStaticMarkup(<VisualAtlas snapshot={harvest} initialView="pedigree" initialPersonId={null} />);
  assert.match(defaultRender, /Show proposed links in views/);
  assert.match(defaultRender, /0<\/span> accepted relationships/);
  assert.match(defaultRender, /1<\/span> proposed/);

  const proposedRender = renderToStaticMarkup(<VisualAtlas snapshot={harvest} initialView="pedigree" initialPersonId={null} initialIncludeProposed />);
  assert.match(proposedRender, /Showing proposed links/);
  assert.match(proposedRender, /Dad Harvest/);
  assert.match(proposedRender, /· proposed/);

  const mapRender = renderToStaticMarkup(<VisualAtlas snapshot={harvest} initialView="map" initialPersonId="scott" initialIncludeProposed />);
  assert.match(mapRender, /Provo, Utah/);
  assert.doesNotMatch(mapRender, /No recorded places for these people yet/);
});

test("legacy unreviewed links never count as accepted, keep opt-in banner visible, and Migration Map opens ungeocoded places alongside geocoded stops", () => {
  const mixed = assembleAtlasSnapshot({
    ...emptySlices(),
    persons: [
      person("p1", "Legacy", "Person", { birthYear: 1920, birthPlaceId: "pl-geo", birthPlaceName: "Boston, MA" }),
      person("p2", "Parent", "Legacy", { sex: "male", birthYear: 1895 }),
      person("p3", "Parent", "Proposed", { sex: "female", birthYear: 1898 }),
    ],
    places: [
      { id: "pl-geo", name: "Boston", fullName: "Boston, Massachusetts", type: "city", latitude: 42.36, longitude: -71.06, parentId: null },
    ],
    relationships: [
      { id: "r-leg", type: "ParentChild", person1: "p2", person2: "p1", childRelationType: null, reviewStatus: null, facts: [] },
      { id: "r-prop", type: "ParentChild", person1: "p3", person2: "p1", childRelationType: null, reviewStatus: "proposed", facts: [] },
    ],
    events: [
      { id: "e-b", type: "birth", label: "Birth", year: 1895, date: "1895", endYear: null, placeId: null, placeName: "Ogden, Utah", description: null },
    ],
    personEvents: [
      { personId: "p2", eventId: "e-b", role: "primary" },
    ],
  }, {}, 1);

  const atlasMarkup = renderToStaticMarkup(<VisualAtlas snapshot={mixed} initialView="pedigree" initialPersonId="p1" />);
  assert.doesNotMatch(atlasMarkup, /1<\/span> accepted relationship/);
  assert.match(atlasMarkup, /0<\/span> accepted, <span[^>]*>1<\/span> unreviewed relationship/);
  assert.match(atlasMarkup, /Show proposed links in views/);

  const timelineMarkup = renderToStaticMarkup(<TimelineWorkspace snapshot={mixed} initialPersonId="p1" />);
  assert.match(timelineMarkup, /Show proposed family/);

  // Both geocoded Boston AND text-only Ogden exist -> Places without coordinates starts open.
  const mapMixed = renderToStaticMarkup(<VisualAtlas snapshot={mixed} initialView="map" initialPersonId="p1" />);
  assert.match(mapMixed, /<details open=""[^>]*>[\s\S]*Places without coordinates[\s\S]*Ogden, Utah/);

  // Person with ONLY a primary birth event text-only place shows it instead of empty-state copy.
  const mapEventBirth = renderToStaticMarkup(<VisualAtlas snapshot={mixed} initialView="map" initialPersonId="p2" />);
  assert.match(mapEventBirth, /Ogden, Utah/);
  assert.doesNotMatch(mapEventBirth, /No recorded places for these people yet/);
});

test("Geographic Heat Map renders real country/US state vector layers, event layer switcher, origin summary, and deep-linked place/layer", () => {
  const markup = renderToStaticMarkup(
    <VisualAtlas
      snapshot={fixture()}
      initialView="map"
      initialPersonId="ada"
      initialHeatmapMode
      initialLayer="birth"
      initialPlaceId="boston"
    />,
  );
  assert.match(markup, /Event Heat Map/);
  assert.match(markup, /aria-label="Countries"/);
  assert.match(markup, /aria-label="United States regions"/);
  assert.match(markup, /Origins \/ Births/);
  assert.match(markup, /Deaths/);
  assert.match(markup, /Burials/);
  assert.match(markup, /Residences &amp; Censuses/);
  assert.match(markup, /Marriages/);
  assert.match(markup, /Boston, Massachusetts, United States/);
  assert.match(markup, /href="\/app\/places\/boston"/);
  assert.match(markup, /href="\/app\/places"/);
  assert.match(markup, /Massachusetts/);
  assert.doesNotMatch(markup, /undefined|NaN/);

  // Living status unknown and proposed marriages are labelled honestly in the map inspector.
  const statusSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("u1", "Pat", "Unknown", { living: true, livingStatusUnknown: true, birthYear: 1955, birthPlaceId: "pl-u", birthPlaceName: "Logan, Utah" }),
        person("u2", "Lee", "Spouse", { birthYear: 1954 }),
      ],
      places: [{ id: "pl-u", name: "Logan", fullName: "Logan, Cache, Utah", type: "city", latitude: 41.73, longitude: -111.83, parentId: null }],
      relationships: [
        {
          id: "r-prop-m",
          type: "Couple",
          person1: "u1",
          person2: "u2",
          childRelationType: null,
          reviewStatus: "proposed",
          facts: [{ type: "Marriage", year: 1978, date: "1978", placeId: "pl-u", placeName: "Logan, Cache, Utah" }],
        },
      ],
    },
    {},
    1,
  );
  const statusMarkup = renderToStaticMarkup(
    <VisualAtlas
      snapshot={statusSnap}
      initialView="map"
      initialPersonId="u1"
      initialPlaceId="pl-u"
      initialLayer="marriage"
      initialIncludeProposed
    />,
  );
  assert.match(statusMarkup, /Living status unknown/);
  assert.match(statusMarkup, />Proposed</);
});

test("atlasHref supports place, source, layer and proposed deep links while rejecting private text keys", () => {
  assert.equal(atlasHref("place", null, { placeId: "boston" }), "/app/atlas?view=place&place=boston");
  assert.equal(atlasHref("xray", "ada", { sourceId: "s2" }), "/app/atlas?view=xray&person=ada&source=s2");
  assert.equal(
    atlasHref("heatmap", "ada", { placeId: "boston", layer: "birth", includeProposed: true }),
    "/app/atlas?view=heatmap&person=ada&place=boston&layer=birth&proposed=1",
  );
  assert.equal(atlasHref("place", null, { placeId: "text:private street, utah" }), "/app/atlas?view=place");
  assert.equal(atlasHref("xray", "ada", { sourceId: "bad source id" }), "/app/atlas?view=xray&person=ada");
  assert.equal(atlasHref("pedigree", "ada", { placeId: "boston", sourceId: "s1", layer: "birth" }), "/app/atlas?view=pedigree&person=ada");
  assert.equal(sanitizeAtlasPlaceParam("text:123 main st"), null);
  assert.equal(sanitizeAtlasSourceParam("s2"), "s2");
  assert.equal(sanitizeAtlasSourceParam("has space"), null);
});

test("VisualizationLaunchBar builds context-aware one-tap Atlas launchers across every workspace surface", () => {
  const personItems = getVisualizationLaunchItems({
    context: "person",
    personId: "ada",
    personName: "Ada Reed",
    includeProposed: true,
  });
  assert.deepEqual(
    personItems.map((item) => item.id),
    ["pedigree", "fan", "descendancy", "family", "timeline", "map", "heatmap", "fanclub"],
  );
  assert.equal(personItems[0].href, "/app/atlas?view=pedigree&person=ada&proposed=1");
  assert.equal(personItems[1].href, "/app/atlas?view=fan&person=ada&proposed=1");
  assert.equal(personItems[6].href, "/app/atlas?view=heatmap&person=ada&proposed=1");

  const placeItems = getVisualizationLaunchItems({ context: "place", placeId: "boston", placeName: "Boston" });
  assert.equal(placeItems.find((item) => item.id === "map")?.href, "/app/atlas?view=map&place=boston");
  assert.equal(placeItems.find((item) => item.id === "heatmap")?.href, "/app/atlas?view=heatmap&place=boston");
  assert.equal(placeItems.find((item) => item.id === "origins")?.href, "/app/atlas?view=heatmap&place=boston&layer=birth");
  assert.equal(placeItems.find((item) => item.id === "place")?.href, "/app/atlas?view=place&place=boston");

  const sourceItems = getVisualizationLaunchItems({ context: "source", personId: "ada", sourceId: "s2" });
  assert.equal(sourceItems[0].href, "/app/atlas?view=xray&person=ada&source=s2");
  assert.equal(sourceItems[1].href, "/app/atlas?view=detective&person=ada");

  const dashboardMarkup = renderToStaticMarkup(<VisualizationLaunchBar context="dashboard" />);
  assert.match(dashboardMarkup, /href="\/app\/atlas\?view=pedigree"/);
  assert.match(dashboardMarkup, /href="\/app\/atlas\?view=fan"/);
  assert.match(dashboardMarkup, /href="\/app\/atlas\?view=map"/);
  assert.match(dashboardMarkup, /href="\/app\/atlas\?view=heatmap"/);
  assert.match(dashboardMarkup, /href="\/app\/atlas\?view=timeline"/);
  assert.doesNotMatch(dashboardMarkup, /undefined|NaN/);

  const compactMarkup = renderToStaticMarkup(
    <VisualizationLaunchBar context="person" variant="compact" personId="ada" personName="Ada Reed" />,
  );
  assert.match(compactMarkup, /href="\/app\/atlas\?view=pedigree&amp;person=ada"/);
  assert.match(compactMarkup, /href="\/app\/atlas\?view=fanclub&amp;person=ada"/);
  assert.match(compactMarkup, />Lab</);
});

test("VisualAtlas deep-links initialPlaceId into Place Time-Machine and initialSourceId into Evidence X-Ray", () => {
  const placeMarkup = renderToStaticMarkup(
    <VisualAtlas snapshot={fixture()} initialView="place" initialPersonId="ada" initialPlaceId="leeds" />,
  );
  assert.match(placeMarkup, /<option value="leeds" selected=""/);
  assert.match(placeMarkup, /href="\/app\/places\/leeds"/);

  const xrayMarkup = renderToStaticMarkup(
    <VisualAtlas snapshot={fixture()} initialView="xray" initialPersonId="ada" initialSourceId="s2" />,
  );
  assert.match(xrayMarkup, /<h3[^>]*>Invented parish register<\/h3>/);
});

test("Pedigree and Fan Chart SVG export and print redact living people by default and resolve all theme tokens", () => {
  const snap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("living-focus", "Secret", "Livington", {
          living: true,
          birthYear: 1991,
          birthPlaceName: "Hidden Town, Atlantis",
          fsId: "LIVE-999",
        }),
        person("unknown-parent", "Mystery", "Unknowns", {
          sex: "female",
          living: true,
          livingStatusUnknown: true,
          birthYear: 1962,
          birthPlaceName: "Private Valley, Wakanda",
        }),
        person("deceased-parent", "Arthur & Sons", "Elder", {
          sex: "male",
          living: false,
          birthYear: 1930,
          deathYear: 2005,
          birthPlaceName: "Leeds, England",
        }),
      ],
      relationships: [
        { id: "r1", type: "ParentChild", person1: "deceased-parent", person2: "living-focus", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r2", type: "ParentChild", person1: "unknown-parent", person2: "living-focus", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
    },
    {},
    1,
  );

  const tree = buildPedigreeTree(snap, "living-focus", 3);
  const layout = layoutPedigree(tree, { nodeWidth: 200, nodeHeight: 60 });
  const redactedPedigree = buildPedigreeExportSvg(tree, layout, { redactLiving: true });
  assert.match(redactedPedigree, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(redactedPedigree, />Living</);
  assert.match(redactedPedigree, /Arthur &amp; Sons Elder/);
  assert.doesNotMatch(redactedPedigree, /Secret|Livington|1991|LIVE-999|Mystery|Unknowns|1962/);
  assert.doesNotMatch(redactedPedigree, /var\(--/, "exported SVG must resolve all CSS variables");

  const privatePedigree = buildPedigreeExportSvg(tree, layout, { redactLiving: false });
  assert.match(privatePedigree, /Secret Livington/);
  assert.match(privatePedigree, /Mystery Unknowns/);

  const fan = buildFanChartArcs(snap, "living-focus", 3, { lens: "birthRegion", span: 180 });
  const legendIndex = new Map(fan.legend.map((entry, idx) => [entry.key, idx]));
  const redactedFan = buildFanChartExportSvg(fan, {
    redactLiving: true,
    lens: "birthRegion",
    lensLabel: "Birth region",
    legendIndex,
    lensSwatch,
  });
  assert.match(redactedFan, />Living</);
  assert.match(redactedFan, /Living \(private\)/);
  assert.match(redactedFan, /England/);
  assert.doesNotMatch(redactedFan, /Secret|Livington|1991|Atlantis|Mystery|Unknowns|1962|Wakanda/);
  assert.doesNotMatch(redactedFan, /var\(--/, "exported Fan Chart SVG must resolve all CSS variables");

  const focusPerson = snap.people.find((p) => p.id === "living-focus");
  const deceasedPerson = snap.people.find((p) => p.id === "deceased-parent");
  assert.equal(chartExportFilename("pedigree", focusPerson, true), "ancestor-pedigree.svg");
  assert.equal(chartExportFilename("fan", focusPerson, true), "ancestor-fan-chart.svg");
  assert.equal(chartExportFilename("pedigree", deceasedPerson, true), "arthur-sons-elder-pedigree.svg");
  assert.equal(chartExportFilename("fan", focusPerson, false), "secret-livington-fan-chart.svg");

  // Print-isolated markup rendered in PedigreeView and FanChartView redacts living people by default.
  const pedigreeMarkup = renderToStaticMarkup(<VisualAtlas snapshot={snap} initialView="pedigree" initialPersonId="living-focus" />);
  assert.match(pedigreeMarkup, /Download SVG/);
  assert.match(pedigreeMarkup, /Living hidden in export/);
  const printPedigree = pedigreeMarkup.match(/<div class="atlas-print-chart[\s\S]*?<\/svg><\/div>/)?.[0] ?? "";
  assert.ok(printPedigree.length > 0, "Pedigree print chart container is rendered");
  assert.match(printPedigree, />Living</);
  assert.doesNotMatch(printPedigree, /Secret|Livington|1991|Mystery|Unknowns|1962/);

  const fanMarkup = renderToStaticMarkup(<VisualAtlas snapshot={snap} initialView="fan" initialPersonId="living-focus" />);
  assert.match(fanMarkup, /Download SVG/);
  assert.match(fanMarkup, /Living hidden in export/);
  const printFan = fanMarkup.match(/<div class="atlas-print-chart[\s\S]*?<\/div><\/section>/)?.[0] ?? "";
  assert.ok(printFan.length > 0, "Fan Chart print chart container is rendered");
  assert.match(printFan, />Living</);
  assert.doesNotMatch(printFan, /Secret|Livington|1991|Mystery|Unknowns|1962/);
});
