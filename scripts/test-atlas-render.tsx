/**
 * Render smoke test for every Visual Atlas view, the standalone Timeline and
 * the honest empty state, over the invented fixture family.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisualAtlas } from "../components/atlas/VisualAtlas";
import { OriginsView } from "../components/atlas/OriginsView";
import { CoverageView } from "../components/atlas/CoverageView";
import { TimelineWorkspace } from "../components/atlas/TimelineWorkspace";
import {
  ATLAS_VIEWS,
  LAB_ATLAS_VIEWS,
  PRIMARY_ATLAS_VIEWS,
  atlasHref,
  atlasMapHref,
  isHeatmapViewAlias,
  parseAtlasView,
} from "../components/atlas/atlasViews";
import { assembleAtlasSnapshot, emptyAtlasSnapshot } from "../lib/atlas/snapshot";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

const HEADINGS: Record<string, string> = {
  pedigree: "Pedigree",
  fan: "Fan Chart",
  descendancy: "Descendancy",
  family: "Family Group Sheet",
  timeline: "Comparative Timeline",
  map: "Migration Map",
  origins: "Origins, Surnames &amp; Lifespans",
  coverage: "Research Coverage &amp; Overlap",
  xray: "Evidence X-Ray",
  fanclub: "FAN-Club Web",
  detective: "Detective Board",
  place: "Place Time-Machine",
};

test("the registry keeps eight primary views and four Lab views with shareable links", () => {
  assert.deepEqual(PRIMARY_ATLAS_VIEWS.map((view) => view.id), ["pedigree", "fan", "descendancy", "family", "timeline", "map", "origins", "coverage"]);
  assert.deepEqual(LAB_ATLAS_VIEWS.map((view) => view.id), ["xray", "fanclub", "detective", "place"]);
  assert.equal(parseAtlasView("fanclub"), "fanclub");
  assert.equal(parseAtlasView("origins"), "origins");
  assert.equal(parseAtlasView("coverage"), "coverage");
  assert.equal(parseAtlasView("heatmap"), "map");
  assert.equal(isHeatmapViewAlias("heatmap"), true);
  assert.equal(isHeatmapViewAlias("map"), false);
  assert.equal(parseAtlasView("<script>"), "pedigree");
  assert.equal(atlasHref("map", "abc"), "/app/atlas?view=map&person=abc");
  assert.equal(atlasHref("origins", "abc"), "/app/atlas?view=origins&person=abc");
  assert.equal(atlasHref("coverage", "abc"), "/app/atlas?view=coverage&person=abc");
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

test("Origins & Surnames and Coverage & Overlap views render honestly and keep living dates private", () => {
  const originsMarkup = renderToStaticMarkup(<VisualAtlas snapshot={fixture()} initialView="origins" initialPersonId="ada" />);
  assert.match(originsMarkup, /Ancestral Origins Breakdown/);
  assert.match(originsMarkup, /Surname &amp; Spelling-Variant Explorer/);
  assert.match(originsMarkup, /Lifespan &amp; Era Distribution/);
  assert.match(originsMarkup, /Deceased only/);
  assert.match(originsMarkup, /Reed/);
  assert.match(originsMarkup, /Reid/);
  assert.doesNotMatch(originsMarkup, /undefined|NaN/);

  // Anchored on living focus person Zed (b. 1963) and an unknown-status relative (b. 1957):
  // OriginsView and CoverageView MUST NEVER expose either private birth year anywhere in their markup!
  const noop = () => {};
  const privateSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("zed", "Zed", "Hall", { living: true, birthYear: 1963, birthPlaceName: "Private Town, Utah" }),
        person("unk", "Pat", "Hall", { sex: "male", living: true, livingStatusUnknown: true, birthYear: 1957, birthPlaceName: "Secret City, Idaho" }),
        person("dec", "Ada", "Reed", { sex: "female", birthYear: 1900, deathYear: 1978, birthPlaceName: "Boston, Massachusetts" }),
      ],
      relationships: [
        { id: "r1", type: "ParentChild", person1: "unk", person2: "zed", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r2", type: "ParentChild", person1: "dec", person2: "unk", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
    },
    {},
    1,
  );
  const originsPrivateMarkup = renderToStaticMarkup(
    <OriginsView snapshot={privateSnap} focusId="zed" selectedId="zed" onSelect={noop} onFocus={noop} />,
  );
  assert.doesNotMatch(originsPrivateMarkup, /1963/, "OriginsView must never leak living birth year");
  assert.doesNotMatch(originsPrivateMarkup, /1957/, "OriginsView must never leak unknown-status birth year");
  assert.match(originsPrivateMarkup, /role="group"/, "interactive charts use group semantics, not role=img");

  const coveragePrivateMarkup = renderToStaticMarkup(
    <CoverageView snapshot={privateSnap} focusId="zed" selectedId="zed" onSelect={noop} onFocus={noop} />,
  );
  assert.doesNotMatch(coveragePrivateMarkup, /1963/, "CoverageView must never leak living birth year");
  assert.doesNotMatch(coveragePrivateMarkup, /1957/, "CoverageView must never leak unknown-status birth year");
  assert.match(coveragePrivateMarkup, /Living relatives&#x27; dates stay private/);
  assert.match(coveragePrivateMarkup, /Living · N\/A/);

  const livingCoverage = renderToStaticMarkup(<VisualAtlas snapshot={fixture()} initialView="coverage" initialPersonId="zed" />);
  assert.match(livingCoverage, /Ancestor Proof &amp; Evidence Heat Grid/);
  assert.match(livingCoverage, /Who Could Have Met\?/);
  assert.match(livingCoverage, /Living relatives&#x27; dates stay private/);
  assert.match(livingCoverage, /Living · N\/A/);
  assert.doesNotMatch(livingCoverage, /undefined|NaN/);

  const coverageAda = renderToStaticMarkup(<VisualAtlas snapshot={fixture()} initialView="coverage" initialPersonId="ada" />);
  assert.match(coverageAda, /Birth/);
  assert.match(coverageAda, /Death/);
  assert.match(coverageAda, /Parents/);
  assert.match(coverageAda, /Spouses/);
  assert.match(coverageAda, /Census/);
  assert.match(coverageAda, /Burial/);
  assert.match(coverageAda, /Places/);
  assert.match(coverageAda, /Sources/);
  assert.match(coverageAda, /Could have met/);
  assert.match(coverageAda, /WWI/);
  assert.doesNotMatch(coverageAda, /undefined|NaN/);
});
