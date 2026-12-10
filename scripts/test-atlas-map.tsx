/**
 * Focused unit & SSR render tests for Wave 2D: MigrationMapView & Event Heat Map.
 * Covers honest state/country heat shading (zero "unmapped" warnings), compact
 * full-bleed stage, floating Fit zoom preset menu, InlineFilterRows (including
 * Who → Ancestors → Generations Row 3 and Migration People finder), HelpToggle
 * heat legend, 1-line archival ledger rows, and deep-linked camera framing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MAP_ZOOM_PRESET_OPTIONS,
  MigrationMapView,
  buildMapFilterCategories,
} from "../components/atlas/MigrationMapView";
import { VisualAtlas } from "../components/atlas/VisualAtlas";
import { InlineFilterRows, orderFilterCategories } from "../components/design";
import { buildAtlasHeatmap } from "../lib/atlas/heatmap";
import { assembleAtlasSnapshot } from "../lib/atlas/snapshot";
import { WORLD_MAP_PRESETS } from "../lib/atlas/worldMap";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

const noop = () => {};

test("Heat Map mode never shows a misleading 'unmapped' warning when US states and countries are shaded", () => {
  const stateAndCountrySnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("p1", "Clara", "Snow", { birthYear: 1872, birthPlaceName: "Provo, Utah" }),
        person("p2", "Elias", "Snow", { birthYear: 1875, birthPlaceName: "Salt Lake City, Utah" }),
        person("p3", "Maren", "Olsen", { birthYear: 1848, birthPlaceName: "Edinburgh, Scotland" }),
      ],
    },
    {},
    1,
  );

  const heatMarkup = renderToStaticMarkup(
    <MigrationMapView
      snapshot={stateAndCountrySnap}
      focusId="p1"
      selectedId="p1"
      initialHeatmapMode
      onSelect={noop}
      onFocus={noop}
    />,
  );

  // Shaded state/country regions are already shown on the map — never labeled "unmapped".
  assert.doesNotMatch(heatMarkup, /unmapped/i, "Heat Map mode must never emit an 'unmapped' warning");
  assert.match(heatMarkup, /aria-label="United States regions"/);
  assert.match(heatMarkup, /aria-label="Countries"/);
  assert.match(heatMarkup, /Utah/);
  assert.match(heatMarkup, /Scotland/);

  // Coordinates disclosure stays quietly collapsed in Heat Map mode (no open="" warning box).
  const disclosure = heatMarkup.match(/<details[^>]*data-map-coordinates-disclosure=""[^>]*>/)?.[0] ?? "";
  assert.ok(disclosure, "quiet coordinates disclosure renders for text-only places");
  assert.doesNotMatch(disclosure, /\bopen=""/, "coordinates disclosure starts collapsed in Heat Map mode");

  // In Migration & Pins mode, the same text-only places open cleanly under "Places without coordinates".
  const migrationMarkup = renderToStaticMarkup(
    <MigrationMapView
      snapshot={stateAndCountrySnap}
      focusId="p1"
      selectedId="p1"
      initialHeatmapMode={false}
      onSelect={noop}
      onFocus={noop}
    />,
  );
  assert.doesNotMatch(migrationMarkup, /unmapped/i);
  assert.match(
    migrationMarkup,
    /<details open=""[^>]*data-map-coordinates-disclosure=""[^>]*>[\s\S]*Places without coordinates[\s\S]*Provo, Utah/,
  );
});

test("InlineFilterRows renders Layer, Who (with Generations Row 3), Group by, Era, and People finder; HelpToggle holds heat legend", () => {
  const heatMarkup = renderToStaticMarkup(
    <MigrationMapView
      snapshot={fixture()}
      focusId="ada"
      selectedId="ada"
      initialHeatmapMode
      onSelect={noop}
      onFocus={noop}
    />,
  );

  // Zero duplicate visible <h2>, zero prose wall, zero decorative "Heat layer" or "Legend ·" kickers.
  assert.match(heatMarkup, /<h2 id="map-heading" class="sr-only">Migration Map<\/h2>/);
  assert.match(heatMarkup, /<span class="sr-only">Event Heat Map<\/span>/);
  assert.doesNotMatch(heatMarkup, />Heat layer</);
  assert.doesNotMatch(heatMarkup, /Legend ·/);
  assert.doesNotMatch(heatMarkup, /aria-label="Heat map density scale"/, "permanent floating scale strip moved into HelpToggle");

  // Single-line compact mode switch (Heat Map / Migration & Pins).
  assert.match(heatMarkup, /role="radiogroup" aria-label="Map mode"/);
  assert.match(heatMarkup, /Heat Map/);
  assert.match(heatMarkup, /Migration &amp; Pins/);

  // HelpToggle (`?`) is closed by default and carries the reading guide + Light/Moderate/Dense/Peak legend.
  assert.match(heatMarkup, /aria-label="How to read the map and heat scale" aria-expanded="false"/);
  const helpControlsId = heatMarkup.match(/aria-label="How to read the map and heat scale"[^>]*aria-controls="([^"]+)"/)?.[1];
  assert.ok(helpControlsId, "HelpToggle wires aria-controls");
  const helpRegion = heatMarkup.match(new RegExp(`id="${helpControlsId}" role="region"[^>]*hidden=""[\\s\\S]*?<\\/ul><\\/span>`))?.[0] ?? "";
  assert.ok(helpRegion, "HelpToggle panel starts hidden with legend list");
  for (const stop of ["Light density", "Moderate density", "Dense activity", "Peak activity"]) {
    assert.match(helpRegion, new RegExp(stop));
  }

  // InlineFilterRows in Heat Map mode starts with Layer open (showing all 5 event layers) and orders Layer > Who > Group by > Era.
  assert.match(heatMarkup, /role="region" aria-label="Map filters"/);
  assert.ok(heatMarkup.indexOf(">Layer<") < heatMarkup.indexOf(">Who<"), "Layer precedes Who by usage");
  assert.ok(heatMarkup.indexOf(">Who<") < heatMarkup.indexOf(">Group by<"), "Who precedes Group by by usage");
  for (const label of ["Origins / Births", "Deaths", "Burials", "Residences &amp; Censuses", "Marriages"]) {
    assert.match(heatMarkup, new RegExp(label));
  }

  // Verify Who → Ancestors exposes Row 3 Generations sub-options (Gen 1–2 .. Gen 1–8) cleanly via InlineFilterRows.
  const heatData = buildAtlasHeatmap(fixture(), { layer: "all" });
  const heatCategories = orderFilterCategories(
    buildMapFilterCategories({
      heatmap: heatData,
      heatmapMode: true,
      travelerOptions: [],
      hasYearSpan: true,
    }),
  );
  assert.deepEqual(
    heatCategories.map((c) => c.id),
    ["layer", "who", "groupby", "era"],
  );
  const whoOpen = renderToStaticMarkup(
    <InlineFilterRows
      label="Map filters"
      categories={heatCategories}
      selected={{ who: ["ancestors", "gen-4"] }}
      onChange={noop}
      defaultOpenCategory="who"
    />,
  );
  assert.match(whoOpen, /aria-label="Who options"[\s\S]*Everyone[\s\S]*Ancestors[\s\S]*Family[\s\S]*Focus/);
  assert.match(whoOpen, /aria-label="Ancestors options"[\s\S]*Gen 1–2[\s\S]*Gen 1–4[\s\S]*Gen 1–6[\s\S]*Gen 1–8/);
  assert.ok((whoOpen.match(/role="group"/g) ?? []).length <= 3, "InlineFilterRows stays within the 3-row ceiling");

  // Verify Migration & Pins mode includes People category with an inline finder when traveler count exceeds threshold.
  const manyTravelers = Array.from({ length: 8 }, (_, idx) => ({
    value: `p-${idx}`,
    label: `Traveler ${idx + 1}`,
    count: idx + 1,
  }));
  const migrationCategories = buildMapFilterCategories({
    heatmap: heatData,
    heatmapMode: false,
    travelerOptions: manyTravelers,
    hasYearSpan: true,
  });
  assert.ok(migrationCategories.some((c) => c.id === "people"), "Migration & Pins mode exposes People category");
  const peopleOpen = renderToStaticMarkup(
    <InlineFilterRows
      label="Map filters"
      categories={migrationCategories}
      selected={{}}
      onChange={noop}
      finderThreshold={6}
      defaultOpenCategory="people"
    />,
  );
  assert.match(peopleOpen, /type="search"[^>]*aria-label="Find people"/, "long traveler list gets an inline finder");
});

test("Full-bleed map stage uses min(70dvh, 720px) and replaces the multi-row zoom preset bar with a compact floating Fit menu", () => {
  const markup = renderToStaticMarkup(
    <MigrationMapView
      snapshot={fixture()}
      focusId="ada"
      selectedId="ada"
      initialHeatmapMode
      onSelect={noop}
      onFocus={noop}
    />,
  );

  // Full-bleed responsive map height via ZoomPanSvg.
  assert.match(markup, /<svg[^>]*role="group"[^>]*style="height:min\(70dvh, 720px\)"/);

  // Compact floating Fit button with 44px mobile target and menu semantics, closed by default.
  const fitButton = markup.match(/<button[^>]*data-map-zoom-preset=""[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.ok(fitButton, "floating Fit zoom preset button renders");
  assert.match(fitButton, /aria-haspopup="menu"/);
  assert.match(fitButton, /aria-expanded="false"/);
  assert.match(fitButton, /min-h-11/);
  assert.match(fitButton, />Fit</);

  // No multi-row region zoom button wall rendered above the map.
  assert.doesNotMatch(markup, /role="radiogroup" aria-label="Zoom"/);
  assert.doesNotMatch(markup, />North America</);
  assert.doesNotMatch(markup, />British Isles</);

  // Preset menu definition offers "Fit to activity" plus every WORLD_MAP_PRESETS region.
  assert.equal(MAP_ZOOM_PRESET_OPTIONS.length, WORLD_MAP_PRESETS.length);
  assert.equal(MAP_ZOOM_PRESET_OPTIONS[0].id, "fit");
  assert.equal(MAP_ZOOM_PRESET_OPTIONS[0].label, "Fit to activity");
  for (const preset of WORLD_MAP_PRESETS) {
    assert.ok(
      MAP_ZOOM_PRESET_OPTIONS.some((opt) => opt.id === preset.id),
      `preset ${preset.id} is present in Fit menu`,
    );
  }
});

test("1-line archival ledger rows render cleanly and inspector preserves /app/places links, Living status unknown, and Proposed labels", () => {
  const statusSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("u1", "Pat", "Unknown", {
          living: true,
          livingStatusUnknown: true,
          birthYear: 1955,
          birthPlaceId: "pl-logan",
          birthPlaceName: "Logan, Cache, Utah",
        }),
        person("u2", "Lee", "Spouse", { birthYear: 1954 }),
      ],
      places: [
        {
          id: "pl-logan",
          name: "Logan",
          fullName: "Logan, Cache, Utah, United States",
          type: "city",
          latitude: 41.73,
          longitude: -111.83,
          parentId: null,
        },
      ],
      relationships: [
        {
          id: "r-prop-m",
          type: "Couple",
          person1: "u1",
          person2: "u2",
          childRelationType: null,
          reviewStatus: "proposed",
          facts: [{ type: "Marriage", year: 1978, date: "1978", placeId: "pl-logan", placeName: "Logan, Cache, Utah" }],
        },
      ],
    },
    {},
    1,
  );

  const markup = renderToStaticMarkup(
    <VisualAtlas
      snapshot={statusSnap}
      initialView="map"
      initialPersonId="u1"
      initialPlaceId="pl-logan"
      initialLayer="marriage"
      initialHeatmapMode
      initialIncludeProposed
    />,
  );

  // 1-line archival ledger row: flex horizontal row with place name, inline density bar, count, and chevron.
  const ledgerRow = markup.match(/<button[^>]*data-map-ledger-row=""[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.ok(ledgerRow, "1-line archival ledger row renders");
  assert.match(ledgerRow, /\bflex\b[^"]*items-center/, "ledger row uses compact single-line horizontal layout");
  assert.match(ledgerRow, /Utah/);
  assert.match(ledgerRow, /width:\d+%/, "compact inline density bar renders inside the 1-line row");
  assert.doesNotMatch(ledgerRow, /unmapped/i);

  // Inspector preserves deep place link, Living status unknown, and Proposed labels.
  const inspector = markup.match(/<div data-map-inspector=""[\s\S]*?<\/div><div data-map-ledger=""/)?.[0] ?? "";
  assert.ok(inspector, "active place inspector renders");
  assert.match(inspector, /href="\/app\/places\/pl-logan"/);
  assert.match(inspector, /Living status unknown/);
  assert.match(inspector, />Proposed</);
});

test("Deep-linked initialPlaceId (pin, parent place, coordinate-free hierarchy, empty layer) and initialLayer framing stay intact", () => {
  const general = renderToStaticMarkup(
    <VisualAtlas snapshot={fixture()} initialView="map" initialPersonId="ada" initialHeatmapMode />,
  );
  const bostonBirth = renderToStaticMarkup(
    <VisualAtlas
      snapshot={fixture()}
      initialView="map"
      initialPersonId="ada"
      initialHeatmapMode
      initialPlaceId="boston"
      initialLayer="birth"
    />,
  );
  const generalBox = general.match(/<svg[^>]*role="group"[^>]*viewBox="([^"]+)"/)?.[1];
  const bostonBox = bostonBirth.match(/<svg[^>]*role="group"[^>]*viewBox="([^"]+)"/)?.[1];
  assert.ok(generalBox && bostonBox && generalBox !== bostonBox, "Boston deep-link frames differently from general view");
  assert.match(bostonBirth, /aria-pressed="true"[^>]*><span>Origins \/ Births<\/span>/, "initialLayer highlights its chip");
  assert.match(bostonBirth, /href="\/app\/places\/boston"/);

  // Parent place ("mass") preserves descendant rollup and place deep link.
  const massMap = renderToStaticMarkup(
    <VisualAtlas snapshot={fixture()} initialView="map" initialPersonId="ada" initialHeatmapMode initialPlaceId="mass" />,
  );
  assert.match(massMap, /Massachusetts, United States/);
  assert.match(massMap, /across places within this region/);
  assert.match(massMap, /href="\/app\/places\/mass"/);

  // Empty-layer deep link ("leeds" on death layer) still frames on Leeds coordinates.
  const leedsDeath = renderToStaticMarkup(
    <VisualAtlas
      snapshot={fixture()}
      initialView="map"
      initialPersonId="ada"
      initialHeatmapMode
      initialPlaceId="leeds"
      initialLayer="death"
    />,
  );
  const bostonDeath = renderToStaticMarkup(
    <VisualAtlas
      snapshot={fixture()}
      initialView="map"
      initialPersonId="ada"
      initialHeatmapMode
      initialPlaceId="boston"
      initialLayer="death"
    />,
  );
  const leedsDeathBox = leedsDeath.match(/<svg[^>]*role="group"[^>]*viewBox="([^"]+)"/)?.[1];
  const bostonDeathBox = bostonDeath.match(/<svg[^>]*role="group"[^>]*viewBox="([^"]+)"/)?.[1];
  assert.ok(leedsDeathBox && bostonDeathBox && leedsDeathBox !== bostonDeathBox, "Leeds empty-layer deep link frames on Leeds");

  // Coordinate-free hierarchy ("yorkshire" -> "England") frames via parent hierarchy rather than Boston.
  const hierarchySnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [person("p1", "Ada", "Reed", { birthYear: 1900, birthPlaceId: "boston" })],
      places: [
        { id: "boston", name: "Boston", fullName: "Boston, Massachusetts, United States", type: "city", latitude: 42.36, longitude: -71.06, parentId: null },
        { id: "eng", name: "England", fullName: "England", type: "country", latitude: null, longitude: null, parentId: null },
        { id: "yorkshire", name: "Yorkshire", fullName: "Yorkshire", type: "county", latitude: null, longitude: null, parentId: "eng" },
      ],
    },
    {},
    1,
  );
  const yorkshireBox = renderToStaticMarkup(
    <VisualAtlas snapshot={hierarchySnap} initialView="map" initialPersonId="p1" initialHeatmapMode initialPlaceId="yorkshire" />,
  ).match(/<svg[^>]*role="group"[^>]*viewBox="([^"]+)"/)?.[1];
  const bostonOnlyBox = renderToStaticMarkup(
    <VisualAtlas snapshot={hierarchySnap} initialView="map" initialPersonId="p1" initialHeatmapMode />,
  ).match(/<svg[^>]*role="group"[^>]*viewBox="([^"]+)"/)?.[1];
  assert.ok(yorkshireBox && bostonOnlyBox && yorkshireBox !== bostonOnlyBox, "Yorkshire resolves England hierarchy bounds");
});

test("Wave 2D audit regressions: min-w-0 overflow guard, honest unresolved-region disclosure copy, and Migration route key", () => {
  // Unrecognized text-only place must never claim "Already shaded by region and country".
  const unknownPlaceSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [person("p1", "Mystery", "Traveler", { birthYear: 1850, birthPlaceName: "Atlantis Township" })],
    },
    {},
    1,
  );
  const unknownHeat = renderToStaticMarkup(
    <MigrationMapView
      snapshot={unknownPlaceSnap}
      focusId="p1"
      selectedId="p1"
      initialHeatmapMode
      onSelect={noop}
      onFocus={noop}
    />,
  );
  assert.match(unknownHeat, /grid min-w-0 grid-cols-\[minmax\(0,1fr\)\]/);
  assert.doesNotMatch(unknownHeat, /Already shaded by region and country/);
  assert.match(unknownHeat, /Not shaded on the heat map/);

  // Short place name whose parent place supplies the state/country ("Greenville" -> "Utah, United States")
  // is already shaded on the heat map and must be disclosed honestly as already shaded.
  const inheritedPlaceSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [person("p1", "Ada", "Reed", { birthYear: 1890, birthPlaceId: "greenville" })],
      places: [
        { id: "utah", name: "Utah", fullName: "Utah, United States", type: "state", latitude: null, longitude: null, parentId: null },
        { id: "greenville", name: "Greenville", fullName: "Greenville", type: "town", latitude: null, longitude: null, parentId: "utah" },
      ],
    },
    {},
    1,
  );
  const inheritedHeat = renderToStaticMarkup(
    <MigrationMapView
      snapshot={inheritedPlaceSnap}
      focusId="p1"
      selectedId="p1"
      initialHeatmapMode
      onSelect={noop}
      onFocus={noop}
    />,
  );
  assert.match(inheritedHeat, /Included in shaded regions on the heat map/);
  assert.doesNotMatch(inheritedHeat, /Not shaded on the heat map/);

  // Migration & Pins mode renders the compact person-to-color route key when travelers have distinct colors.
  const migrationHtml = renderToStaticMarkup(
    <MigrationMapView
      snapshot={fixture()}
      focusId="ada"
      selectedId="ada"
      initialHeatmapMode={false}
      onSelect={noop}
      onFocus={noop}
    />,
  );
  assert.match(migrationHtml, /data-map-route-key=""/);
  assert.match(migrationHtml, /aria-label="Migration route colors"/);
});
