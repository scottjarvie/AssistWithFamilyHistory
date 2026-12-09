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
import { ATLAS_VIEWS, LAB_ATLAS_VIEWS, PRIMARY_ATLAS_VIEWS, atlasHref, parseAtlasView } from "../components/atlas/atlasViews";
import { emptyAtlasSnapshot } from "../lib/atlas/snapshot";
import { fixture } from "./lib/atlasFixture";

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
  assert.equal(parseAtlasView("<script>"), "pedigree");
  assert.equal(atlasHref("map", "abc"), "/app/atlas?view=map&person=abc");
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

test("the standalone Timeline links to the full Atlas", () => {
  const markup = renderToStaticMarkup(<TimelineWorkspace snapshot={fixture()} initialPersonId="ada" />);
  assert.match(markup, />Comparative Timeline</);
  assert.match(markup, /href="\/app\/atlas\?view=timeline&amp;person=ada"/);
  assert.doesNotMatch(markup, /Coming soon/i);
});
