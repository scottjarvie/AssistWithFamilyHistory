/**
 * Geographic heat map, event-layer filtering, region/country origin parsing,
 * un-geocoded preservation, bundled TopoJSON basemap, and privacy tests.
 * Uses synthetic invented families only.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildAtlasHeatmap,
  classifyDensityBucket,
  classifyEventCategory,
  parseHeatmapLayer,
  parsePlaceRegion,
} from "../lib/atlas/heatmap";
import {
  fitViewBoxToPoints,
  getWorldMapGeometry,
  mercatorArcPath,
  projectMercator,
  regionZoomViewBox,
  WORLD_MAP_HEIGHT,
  WORLD_MAP_WIDTH,
  worldPresetViewBox,
} from "../lib/atlas/worldMap";
import { assembleAtlasSnapshot, projectPersonBase, type PersonInput } from "../lib/atlas/snapshot";
import { emptySlices, person } from "./lib/atlasFixture";

describe("worldMap bundled TopoJSON geometry", () => {
  test("decodes Natural Earth countries and U.S. states offline with zero NaNs", () => {
    const geom = getWorldMapGeometry();
    assert.ok(geom.countries.length >= 170, `expected >= 170 countries, got ${geom.countries.length}`);
    assert.ok(geom.usStates.length >= 50, `expected >= 50 US states, got ${geom.usStates.length}`);
    assert.equal(geom.countries.some((c) => c.path.includes("NaN")), false);
    assert.equal(geom.usStates.some((s) => s.path.includes("NaN")), false);
    assert.ok(geom.countryByName.has("united states"), "United States canonical alias exists");
    assert.ok(geom.countryByName.has("united kingdom"), "United Kingdom exists");
    assert.ok(geom.usStateByName.has("utah"), "Utah state exists");
    assert.equal(geom.usStateByName.get("utah")?.code, "UT");
    assert.equal(geom.usStateByName.get("iowa")?.code, "IA");
  });

  test("projects coordinates in Mercator space and resolves region zoom boxes", () => {
    const slc = projectMercator(-111.89, 40.76);
    assert.ok(slc.x > 0 && slc.x < WORLD_MAP_WIDTH);
    assert.ok(slc.y > 0 && slc.y < WORLD_MAP_HEIGHT);

    const utahBox = regionZoomViewBox("Utah", "United States");
    assert.ok(utahBox && utahBox.width > 0 && utahBox.height > 0);
    assert.ok(slc.x >= utahBox.x && slc.x <= utahBox.x + utahBox.width, "Salt Lake City lies inside Utah zoom box");
    assert.ok(slc.y >= utahBox.y && slc.y <= utahBox.y + utahBox.height);

    const englandBox = regionZoomViewBox("England", "United Kingdom");
    const scotlandBox = regionZoomViewBox("Scotland", "United Kingdom");
    assert.ok(englandBox && scotlandBox);
    assert.ok(scotlandBox.y < englandBox.y, "Scotland is north of England in Mercator y");

    const fitSingle = fitViewBoxToPoints([slc]);
    assert.ok(fitSingle.width >= 70 && fitSingle.height >= 40, "single point keeps readable framing");

    const arc = mercatorArcPath(slc, projectMercator(-2.74, 50.81));
    assert.match(arc, /^M[\d.]+ [\d.]+Q[\d.]+ [\d.]+ [\d.]+ [\d.]+$/);

    // Trans-Pacific arc wraps across the antimeridian in two edge-connected segments.
    const transPac = mercatorArcPath(projectMercator(179, -18), projectMercator(-179, -18));
    assert.equal((transPac.match(/M/g) ?? []).length, 2, "trans-Pacific arc wraps cleanly across map edges");

    // World preset includes Suva, Fiji; U.S. States preset includes Honolulu and Anchorage.
    const worldBox = worldPresetViewBox("world");
    const suva = projectMercator(178.44, -18.14);
    assert.ok(suva.x >= worldBox.x && suva.x <= worldBox.x + worldBox.width, "World preset includes Suva");
    const usBox = worldPresetViewBox("us");
    const honolulu = projectMercator(-157.86, 21.31);
    const anchorage = projectMercator(-149.9, 61.22);
    const adak = projectMercator(-176.65, 51.88);
    assert.ok(honolulu.x >= usBox.x && honolulu.x <= usBox.x + usBox.width && honolulu.y >= usBox.y && honolulu.y <= usBox.y + usBox.height, "US preset includes Honolulu");
    assert.ok(anchorage.x >= usBox.x && anchorage.x <= usBox.x + usBox.width && anchorage.y >= usBox.y && anchorage.y <= usBox.y + usBox.height, "US preset includes Anchorage");
    assert.ok(adak.x >= usBox.x && adak.x <= usBox.x + usBox.width && adak.y >= usBox.y && adak.y <= usBox.y + usBox.height, "US preset includes Adak (western Alaska)");

    // Georgia (country in Caucasus) vs Georgia (U.S. state) zoom to opposite hemispheres.
    const gaCountry = regionZoomViewBox("Georgia", "Georgia");
    const gaState = regionZoomViewBox("Georgia", "United States");
    assert.ok(gaCountry && gaState);
    assert.ok(gaCountry.x > 500, "Country Georgia zooms to eastern hemisphere");
    assert.ok(gaState.x < 350, "U.S. state Georgia zooms to western hemisphere");
  });
});

describe("place region & layer parsing", () => {
  test("normalizes US states, abbreviations, territories, UK nations, and countries", () => {
    assert.deepEqual(parsePlaceRegion("Cache, Utah"), {
      country: "United States",
      region: "Utah",
      mapCountry: "United States",
      mapUsState: "Utah",
    });
    assert.deepEqual(parsePlaceRegion("Provo, UT, USA"), {
      country: "United States",
      region: "Utah",
      mapCountry: "United States",
      mapUsState: "Utah",
    });
    assert.deepEqual(parsePlaceRegion("Salt Lake City, Utah Territory"), {
      country: "United States",
      region: "Utah",
      mapCountry: "United States",
      mapUsState: "Utah",
    });
    assert.deepEqual(parsePlaceRegion("Des Moines, Polk, Iowa"), {
      country: "United States",
      region: "Iowa",
      mapCountry: "United States",
      mapUsState: "Iowa",
    });
    assert.deepEqual(parsePlaceRegion("Beaminster, Dorset, England"), {
      country: "United Kingdom",
      region: "England",
      mapCountry: "United Kingdom",
      mapUsState: null,
    });
    assert.deepEqual(parsePlaceRegion("Leeds, Yorkshire, England, United Kingdom"), {
      country: "United Kingdom",
      region: "England",
      mapCountry: "United Kingdom",
      mapUsState: null,
    });
    assert.deepEqual(parsePlaceRegion("Edinburgh, Midlothian, Scotland"), {
      country: "United Kingdom",
      region: "Scotland",
      mapCountry: "United Kingdom",
      mapUsState: null,
    });
    assert.deepEqual(parsePlaceRegion("Toronto, Ontario, Canada"), {
      country: "Canada",
      region: "Ontario",
      mapCountry: "Canada",
      mapUsState: null,
    });
    assert.deepEqual(parsePlaceRegion("Unmapped Parish"), {
      country: "Unmapped Parish",
      region: "Unmapped Parish",
      mapCountry: null,
      mapUsState: null,
    });
    // Ambiguous country/state disambiguation and bundled Natural Earth country lookup.
    assert.deepEqual(parsePlaceRegion("Tbilisi, Georgia"), {
      country: "Georgia",
      region: "Georgia",
      mapCountry: "Georgia",
      mapUsState: null,
    });
    assert.deepEqual(parsePlaceRegion("Atlanta, Georgia"), {
      country: "United States",
      region: "Georgia",
      mapCountry: "United States",
      mapUsState: "Georgia",
    });
    assert.deepEqual(parsePlaceRegion("Berlin, DE"), {
      country: "Germany",
      region: "Germany",
      mapCountry: "Germany",
      mapUsState: null,
    });
    assert.deepEqual(parsePlaceRegion("Wilmington, DE"), {
      country: "United States",
      region: "Delaware",
      mapCountry: "United States",
      mapUsState: "Delaware",
    });
    assert.deepEqual(parsePlaceRegion("England, Arkansas, United States"), {
      country: "United States",
      region: "Arkansas",
      mapCountry: "United States",
      mapUsState: "Arkansas",
    });
    assert.deepEqual(parsePlaceRegion("Accra, Ghana"), {
      country: "Ghana",
      region: "Ghana",
      mapCountry: "Ghana",
      mapUsState: null,
    });
  });

  test("parses heatmap layers and density buckets deterministically", () => {
    assert.equal(parseHeatmapLayer("birth"), "birth");
    assert.equal(parseHeatmapLayer("origins"), "birth");
    assert.equal(parseHeatmapLayer("deaths"), "death");
    assert.equal(parseHeatmapLayer("burials"), "burial");
    assert.equal(parseHeatmapLayer("census"), "residence");
    assert.equal(parseHeatmapLayer("marriages"), "marriage");
    assert.equal(parseHeatmapLayer("invalid-layer"), "all");
    assert.equal(parseHeatmapLayer(undefined), "all");

    assert.equal(classifyEventCategory("christening"), "birth");
    assert.equal(classifyEventCategory("cremation"), "burial");
    assert.equal(classifyEventCategory("census"), "residence");
    assert.equal(classifyEventCategory("land_record"), "residence");
    assert.equal(classifyEventCategory("marriage"), "marriage");
    assert.equal(classifyEventCategory("engagement"), "other", "engagement never inflates or suppresses marriages");

    assert.equal(classifyDensityBucket(0.2), "low");
    assert.equal(classifyDensityBucket(0.45), "medium");
    assert.equal(classifyDensityBucket(0.7), "high");
    assert.equal(classifyDensityBucket(0.95), "peak");
  });
});

describe("buildAtlasHeatmap", () => {
  function sampleHeritageSnapshot() {
    return assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("p1", "Arthur", "Miller", {
            sex: "male",
            birthYear: 1835,
            birthPlaceId: "pl-dorset",
            birthPlaceName: "Beaminster, Dorset, England",
            deathYear: 1905,
            deathPlaceId: "pl-logan",
            deathPlaceName: "Logan, Cache, Utah, United States",
          }),
          person("p2", "Clara", "Miller", {
            sex: "female",
            birthYear: 1840,
            birthPlaceName: "Beaminster, Dorset, England", // un-geocoded text only!
            deathYear: 1912,
            deathPlaceId: "pl-smithfield",
            deathPlaceName: "Smithfield, Cache, Utah, United States",
          }),
          person("p3", "David", "Miller", {
            sex: "male",
            birthYear: 1868,
            birthPlaceName: "Cache, Utah", // un-geocoded US state text!
            deathYear: 1945,
            deathPlaceId: "pl-logan",
            deathPlaceName: "Logan, Cache, Utah, United States",
          }),
          person("p4", "Fiona", "Campbell", {
            sex: "female",
            birthYear: 1872,
            birthPlaceId: "pl-edin",
            birthPlaceName: "Edinburgh, Midlothian, Scotland",
            deathYear: 1950,
            deathPlaceId: "pl-desmoines",
            deathPlaceName: "Des Moines, Polk, Iowa, United States",
          }),
          person("p5", "Sam", "Livingston", {
            sex: "male",
            living: true,
            birthYear: 1990,
            birthPlaceId: "pl-logan",
            birthPlaceName: "Logan, Cache, Utah, United States",
          }),
        ],
        places: [
          { id: "pl-dorset", name: "Beaminster", fullName: "Beaminster, Dorset, England", type: "town", latitude: 50.81, longitude: -2.74, parentId: null },
          { id: "pl-edin", name: "Edinburgh", fullName: "Edinburgh, Midlothian, Scotland", type: "city", latitude: 55.95, longitude: -3.19, parentId: null },
          { id: "pl-utah", name: "Utah", fullName: "Utah, United States", type: "state", latitude: null, longitude: null, parentId: null },
          { id: "pl-logan", name: "Logan", fullName: "Logan, Cache, Utah", type: "city", latitude: 41.73, longitude: -111.83, parentId: "pl-utah" },
          { id: "pl-smithfield", name: "Smithfield", fullName: "Smithfield, Cache, Utah", type: "town", latitude: 41.84, longitude: -111.83, parentId: "pl-utah" },
          { id: "pl-desmoines", name: "Des Moines", fullName: "Des Moines, Polk, Iowa", type: "city", latitude: 41.59, longitude: -93.62, parentId: null },
        ],
        relationships: [
          {
            id: "rel-accepted",
            type: "Couple",
            person1: "p1",
            person2: "p2",
            childRelationType: null,
            reviewStatus: "accepted",
            facts: [{ type: "Marriage", year: 1862, date: "1862", placeId: "pl-logan", placeName: "Logan, Cache, Utah" }],
          },
          {
            id: "rel-proposed",
            type: "Couple",
            person1: "p3",
            person2: "p4",
            childRelationType: null,
            reviewStatus: "proposed",
            facts: [{ type: "Marriage", year: 1894, date: "1894", placeId: "pl-desmoines", placeName: "Des Moines, Polk, Iowa" }],
          },
        ],
        events: [
          // Duplicate birth event for p1 must not double-count.
          { id: "e-b1", type: "birth", label: "Birth", year: 1835, date: "1835", endYear: null, placeId: "pl-dorset", placeName: "Beaminster, Dorset, England", description: null },
          // Burial in Logan.
          { id: "e-bur1", type: "burial", label: "Burial", year: 1905, date: "1905", endYear: null, placeId: "pl-logan", placeName: "Logan, Cache, Utah", description: null },
          // Census / residence in Logan & Smithfield.
          { id: "e-cen1", type: "census", label: "1880 Census", year: 1880, date: "1880", endYear: null, placeId: "pl-logan", placeName: "Logan, Cache, Utah", description: null },
          { id: "e-res1", type: "residence", label: "Residence", year: 1900, date: "1900", endYear: null, placeId: "pl-smithfield", placeName: "Smithfield, Cache, Utah", description: null },
          // Duplicate marriage event matching rel-accepted for p1 at Logan in 1862 (must deduplicate!).
          { id: "e-mar1", type: "marriage", label: "Marriage", year: 1862, date: "1862", endYear: null, placeId: "pl-logan", placeName: "Logan, Cache, Utah", description: null },
        ],
        personEvents: [
          { personId: "p1", eventId: "e-b1", role: "primary" },
          { personId: "p1", eventId: "e-bur1", role: "primary" },
          { personId: "p1", eventId: "e-cen1", role: "primary" },
          { personId: "p2", eventId: "e-res1", role: "primary" },
          { personId: "p1", eventId: "e-mar1", role: "primary" },
        ],
      },
      {},
      1,
    );
  }

  test("filters cleanly by every event layer and deduplicates births and marriages", () => {
    const snap = sampleHeritageSnapshot();

    const births = buildAtlasHeatmap(snap, { layer: "birth" });
    assert.equal(births.totalEvents, 5, "5 births total (no double-count of p1 birth event)");
    assert.equal(births.geocodedEvents, 3, "Beaminster (p1), Edinburgh (p4), Logan (p5)");
    assert.equal(births.ungeocodedEvents, 2, "text-only Beaminster (p2) and Cache, Utah (p3)");
    assert.equal(births.layerCounts.birth, 5);
    assert.equal(births.layerCounts.death, 4);
    assert.equal(births.layerCounts.burial, 1);
    assert.equal(births.layerCounts.residence, 2);
    assert.equal(births.layerCounts.marriage, 2, "accepted marriage for p1 and p2 (p1 event+fact deduplicated)");

    const deaths = buildAtlasHeatmap(snap, { layer: "death" });
    assert.equal(deaths.totalEvents, 4);
    assert.equal(deaths.hotspots[0].placeId, "pl-logan", "Logan leads deaths with 2");
    assert.equal(deaths.hotspots[0].count, 2);

    const burials = buildAtlasHeatmap(snap, { layer: "burial" });
    assert.equal(burials.totalEvents, 1);
    assert.equal(burials.hotspots[0].placeId, "pl-logan");

    const residences = buildAtlasHeatmap(snap, { layer: "residence" });
    assert.equal(residences.totalEvents, 2);
    assert.deepEqual(new Set(residences.hotspots.map((h) => h.placeId)), new Set(["pl-logan", "pl-smithfield"]));

    const marriagesDefault = buildAtlasHeatmap(snap, { layer: "marriage", includeProposed: false });
    assert.equal(marriagesDefault.totalEvents, 2, "proposed marriage excluded by default");
    const marriagesProposed = buildAtlasHeatmap(snap, { layer: "marriage", includeProposed: true });
    assert.equal(marriagesProposed.totalEvents, 4, "proposed marriage included when opted in");
  });

  test("preserves un-geocoded places in Country/Region origin totals and choropleth heat", () => {
    const snap = sampleHeritageSnapshot();
    const births = buildAtlasHeatmap(snap, { layer: "birth" });

    const england = births.regions.find((r) => r.name === "England");
    assert.ok(england, "England region present");
    assert.equal(england.count, 2, "counts both geocoded p1 and un-geocoded p2 in England");
    assert.equal(england.geocodedCount, 1);
    assert.equal(england.ungeocodedCount, 1);

    const utah = births.regions.find((r) => r.name === "Utah");
    assert.ok(utah, "Utah region present");
    assert.equal(utah.count, 2, "counts both geocoded Logan and un-geocoded Cache, Utah");
    assert.equal(utah.geocodedCount, 1);
    assert.equal(utah.ungeocodedCount, 1);

    const uk = births.countries.find((c) => c.name === "United Kingdom");
    assert.equal(uk?.count, 3, "England (2) + Scotland (1) aggregate to United Kingdom (3)");

    assert.equal(births.usStateHeat["Utah"]?.count, 2);
    assert.equal(births.usStateHeat["Utah"]?.ungeocodedCount, 1);
    assert.equal(births.countryHeat["United Kingdom"]?.count, 3);
    assert.deepEqual(
      births.ungeocoded.map((u) => u.name).sort(),
      ["Beaminster, Dorset, England", "Cache, Utah"],
    );
  });

  test("spatial kernel density reinforces nearby hotspots and regionFilter narrows results", () => {
    const snap = sampleHeritageSnapshot();
    const all = buildAtlasHeatmap(snap, { layer: "all" });

    // Logan and Smithfield are ~12km apart in Cache Valley, Utah, while Des Moines is far away.
    const logan = all.hotspots.find((h) => h.placeId === "pl-logan")!;
    const smithfield = all.hotspots.find((h) => h.placeId === "pl-smithfield")!;
    const desMoines = all.hotspots.find((h) => h.placeId === "pl-desmoines")!;
    assert.equal(logan.bucket, "peak");
    assert.ok(
      smithfield.intensity > desMoines.intensity,
      `Smithfield (${smithfield.intensity}) near Logan should have higher kernel heat than isolated Des Moines (${desMoines.intensity})`,
    );

    const utahOnly = buildAtlasHeatmap(snap, { layer: "birth", regionFilter: "Utah" });
    assert.equal(utahOnly.totalEvents, 2);
    assert.equal(utahOnly.activeRegionCount, 1, "activeRegionCount reflects filtered region");
    assert.equal(utahOnly.hotspots.length, 1);
    assert.equal(utahOnly.ungeocoded.length, 1);
    assert.equal(utahOnly.ungeocoded[0].name, "Cache, Utah");
    // Full regions list remains populated so the user can switch regions in 1 click.
    assert.ok(utahOnly.regions.length >= 3);
  });

  test("reconciles linked marriage events with text-only facts, preserves proposed status, supports interval overlap and undated vital backfill", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("m1", "Morgan", "Reed", {
            birthYear: null,
            birthPlaceName: "Logan, Utah", // undated profile birth text
            living: true,
            livingStatusUnknown: true,
          }),
          person("m2", "Jordan", "Reed", { birthYear: 1880 }),
        ],
        places: [
          { id: "pl-logan", name: "Logan", fullName: "Logan, Cache, Utah", type: "city", latitude: 41.73, longitude: -111.83, parentId: null },
        ],
        relationships: [
          {
            id: "r-acc",
            type: "Couple",
            person1: "m1",
            person2: "m2",
            childRelationType: null,
            reviewStatus: "accepted",
            // Text-only marriage fact matching linked marriage event at Logan in 1905.
            facts: [{ type: "Marriage", year: 1905, date: "1905", placeId: null, placeName: "Logan, Cache, Utah" }],
          },
          {
            id: "r-prop",
            type: "Couple",
            person1: "m1",
            person2: "m2",
            childRelationType: null,
            reviewStatus: "proposed",
            facts: [{ type: "Marriage", year: 1908, date: "1908", placeId: "pl-logan", placeName: "Logan, Cache, Utah" }],
          },
        ],
        events: [
          // Dated primary birth event backfills undated profile birth.
          { id: "e-b", type: "birth", label: "Birth", year: 1882, date: "1882", endYear: null, placeId: "pl-logan", placeName: "Logan, Cache, Utah", description: null },
          // Linked marriage event matching text-only Couple fact.
          { id: "e-m", type: "marriage", label: "Marriage", year: 1905, date: "1905", endYear: null, placeId: "pl-logan", placeName: "Logan, Cache, Utah", description: null },
          // Engagement in 1904 must not suppress a 1905 marriage or count as marriage.
          { id: "e-eng", type: "engagement", label: "Engagement", year: 1905, date: "1905", endYear: null, placeId: "pl-logan", placeName: "Logan, Cache, Utah", description: null },
          // Multi-year residence 1900-1930 must overlap 1910-1920 window!
          { id: "e-res", type: "residence", label: "Residence", year: 1900, date: "1900", endYear: 1930, placeId: "pl-logan", placeName: "Logan, Cache, Utah", description: null },
        ],
        personEvents: [
          { personId: "m1", eventId: "e-b", role: "primary" },
          { personId: "m1", eventId: "e-m", role: "primary" },
          { personId: "m1", eventId: "e-eng", role: "primary" },
          { personId: "m1", eventId: "e-res", role: "primary" },
        ],
      },
      {},
      1,
    );

    // Undated profile birth backfills year=1882 and placeId=pl-logan from primary birth event.
    const birth1880s = buildAtlasHeatmap(snap, { layer: "birth", fromYear: 1880, toYear: 1890 });
    assert.equal(birth1880s.totalEvents, 1);
    assert.equal(birth1880s.hotspots[0].placeId, "pl-logan");
    assert.equal(birth1880s.hotspots[0].people[0].livingStatusUnknown, true);

    // Multi-year 1900-1930 residence matches both ordered and reversed 1910-1920 era bounds!
    const resMid = buildAtlasHeatmap(snap, { layer: "residence", fromYear: 1920, toYear: 1910 });
    assert.equal(resMid.totalEvents, 1);

    // Linked marriage event + text-only Couple fact deduplicate cleanly for m1.
    const marAcc = buildAtlasHeatmap(snap, { layer: "marriage", includeProposed: false });
    const m1Events = marAcc.hotspots[0].people.find((p) => p.id === "m1")!.events;
    assert.equal(m1Events.length, 1, "linked marriage event and text-only fact deduplicate to 1");
    assert.equal(m1Events[0].proposed, undefined);

    // Proposed Couple marriage fact keeps proposed=true when includeProposed is enabled (distinct couple).
    const propSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [person("x1", "Alex", "One"), person("x2", "Casey", "Two")],
        places: [{ id: "pl-logan", name: "Logan", fullName: "Logan, Cache, Utah", type: "city", latitude: 41.73, longitude: -111.83, parentId: null }],
        relationships: [
          {
            id: "r-p",
            type: "Couple",
            person1: "x1",
            person2: "x2",
            childRelationType: null,
            reviewStatus: "proposed",
            facts: [{ type: "Marriage", year: 1910, date: "1910", placeId: "pl-logan", placeName: "Logan, Cache, Utah" }],
          },
        ],
      },
      {},
      1,
    );
    const marProp = buildAtlasHeatmap(propSnap, { layer: "marriage", includeProposed: true });
    assert.equal(marProp.hotspots[0].people[0].events[0].proposed, true);

    // Non-matching vital event never grafts Boston onto a 1900 Leeds profile; matching vital event preserves endYear.
    const vitalSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("v1", "Mismatch", "Profile", { birthYear: 1900, birthPlaceName: "Leeds, England" }),
          person("v2", "Ranged", "Birth", { birthYear: 1900, birthPlaceName: "Logan, Utah" }),
        ],
        places: [
          { id: "pl-bos", name: "Boston", fullName: "Boston, Massachusetts, United States", type: "city", latitude: 42.36, longitude: -71.06, parentId: null },
          { id: "pl-log", name: "Logan", fullName: "Logan, Cache, Utah", type: "city", latitude: 41.73, longitude: -111.83, parentId: null },
        ],
        events: [
          { id: "eb-mis", type: "birth", label: "Birth", year: 1901, date: "1901", endYear: null, placeId: "pl-bos", placeName: "Boston, Massachusetts", description: null },
          { id: "eb-rng", type: "birth", label: "Birth", year: 1900, date: "1900-1910", endYear: 1910, placeId: "pl-log", placeName: "Logan, Cache, Utah", description: null },
        ],
        personEvents: [
          { personId: "v1", eventId: "eb-mis", role: "primary" },
          { personId: "v2", eventId: "eb-rng", role: "primary" },
        ],
      },
      {},
      1,
    );
    const v1Map = buildAtlasHeatmap(vitalSnap, { personIds: ["v1"], layer: "birth" });
    assert.equal(v1Map.hotspots.length, 0, "must not invent a 1900 Boston pin from a 1900 Leeds profile");
    assert.equal(v1Map.ungeocoded[0].name, "Leeds, England");
    const v2Range = buildAtlasHeatmap(vitalSnap, { personIds: ["v2"], layer: "birth", fromYear: 1905, toYear: 1910 });
    assert.equal(v2Range.totalEvents, 1, "matching birth event backfill preserves endYear for 1905-1910 overlap");

    // Same-year marriages in distinct Springfields (distinct catalog placeIds) must NOT collapse.
    const springfieldSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [person("sp1", "Sam", "Traveler"), person("sp2", "Pat", "One"), person("sp3", "Kim", "Two")],
        places: [
          { id: "pl-sp-ut", name: "Springfield", fullName: "Springfield, Utah, United States", type: "town", latitude: 40.16, longitude: -111.61, parentId: null },
          { id: "pl-sp-il", name: "Springfield", fullName: "Springfield, Illinois, United States", type: "city", latitude: 39.78, longitude: -89.65, parentId: null },
        ],
        relationships: [
          {
            id: "r-il",
            type: "Couple",
            person1: "sp1",
            person2: "sp3",
            childRelationType: null,
            reviewStatus: "accepted",
            facts: [{ type: "Marriage", year: 1905, date: "1905", placeId: "pl-sp-il", placeName: "Springfield, Illinois, United States" }],
          },
        ],
        events: [
          { id: "em-ut", type: "marriage", label: "Marriage", year: 1905, date: "1905", endYear: null, placeId: "pl-sp-ut", placeName: "Springfield, Utah, United States", description: null },
        ],
        personEvents: [{ personId: "sp1", eventId: "em-ut", role: "primary" }],
      },
      {},
      1,
    );
    const spMar = buildAtlasHeatmap(springfieldSnap, { personIds: ["sp1"], layer: "marriage" });
    assert.equal(spMar.totalEvents, 2, "distinct Springfields in same year both remain");

    // Two Georgias (Tbilisi, Georgia + Atlanta, Georgia) stay separate in regions and filtering.
    const georgiasSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("g1", "Nino", "K", { birthYear: 1890, birthPlaceName: "Tbilisi, Georgia" }),
          person("g2", "Clara", "B", { birthYear: 1892, birthPlaceName: "Atlanta, Georgia" }),
        ],
      },
      {},
      1,
    );
    const bothGa = buildAtlasHeatmap(georgiasSnap, { layer: "birth" });
    assert.equal(bothGa.regions.length, 2, "country Georgia and US state Georgia remain two distinct region rows");
    assert.equal(bothGa.activeRegionCount, 2);
    const onlyGaCountry = buildAtlasHeatmap(georgiasSnap, { layer: "birth", regionFilter: "georgia::georgia" });
    assert.equal(onlyGaCountry.totalEvents, 1);
    assert.equal(onlyGaCountry.ungeocoded[0].name, "Tbilisi, Georgia");
    const onlyGaState = buildAtlasHeatmap(georgiasSnap, { layer: "birth", regionFilter: "united states::georgia" });
    assert.equal(onlyGaState.totalEvents, 1);
    assert.equal(onlyGaState.ungeocoded[0].name, "Atlanta, Georgia");

    // Broad profile place "Georgia" never inherits Atlanta coordinates, conflicting earlier event
    // never hides a later date-compatible birth event, and hierarchical catalogued "Springfield"
    // under Illinois does not absorb an unqualified text-only "Springfield" marriage.
    const edgeSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("ed1", "Broad", "Georgia", { birthYear: 1900, birthPlaceName: "Georgia" }),
          person("ed2", "TwoBirths", "Compatible", { birthYear: 1900, birthPlaceName: "Logan, Utah" }),
          person("ed3", "Hier", "Springfield"),
          person("ed4", "Spouse", "Springfield"),
        ],
        places: [
          { id: "pl-atl", name: "Atlanta", fullName: "Atlanta, Georgia, United States", type: "city", latitude: 33.75, longitude: -84.39, parentId: null },
          { id: "pl-log", name: "Logan", fullName: "Logan, Cache, Utah", type: "city", latitude: 41.73, longitude: -111.83, parentId: null },
          { id: "pl-il", name: "Illinois", fullName: "Illinois, United States", type: "state", latitude: null, longitude: null, parentId: null },
          { id: "pl-sp-hier", name: "Springfield", fullName: "Springfield", type: "city", latitude: 39.78, longitude: -89.65, parentId: "pl-il" },
        ],
        relationships: [
          {
            id: "r-sp-text",
            type: "Couple",
            person1: "ed3",
            person2: "ed4",
            childRelationType: null,
            reviewStatus: "accepted",
            facts: [{ type: "Marriage", year: 1910, date: "1910", placeId: null, placeName: "Springfield" }],
          },
        ],
        events: [
          { id: "eb-atl", type: "birth", label: "Birth", year: 1900, date: "1900", endYear: null, placeId: "pl-atl", placeName: "Atlanta, Georgia, United States", description: null },
          // Earlier conflicting 1898 birth must NOT block compatible 1900-1910 birth event!
          { id: "eb-conf", type: "birth", label: "Birth", year: 1898, date: "1898", endYear: null, placeId: "pl-log", placeName: "Logan, Cache, Utah", description: null },
          { id: "eb-compat", type: "birth", label: "Birth", year: 1900, date: "1900-1910", endYear: 1910, placeId: "pl-log", placeName: "Logan, Cache, Utah", description: null },
          { id: "em-hier", type: "marriage", label: "Marriage", year: 1910, date: "1910", endYear: null, placeId: "pl-sp-hier", placeName: "Springfield", description: null },
        ],
        personEvents: [
          { personId: "ed1", eventId: "eb-atl", role: "primary" },
          { personId: "ed2", eventId: "eb-conf", role: "primary" },
          { personId: "ed2", eventId: "eb-compat", role: "primary" },
          { personId: "ed3", eventId: "em-hier", role: "primary" },
        ],
      },
      {},
      1,
    );
    const ed1Map = buildAtlasHeatmap(edgeSnap, { personIds: ["ed1"], layer: "birth" });
    assert.equal(ed1Map.hotspots.length, 0, "broad profile 'Georgia' must not inherit Atlanta coordinates");
    const ed2Map = buildAtlasHeatmap(edgeSnap, { personIds: ["ed2"], layer: "birth", fromYear: 1905, toYear: 1910 });
    assert.equal(ed2Map.totalEvents, 1, "later date-compatible birth event supplies endYear despite earlier conflict");
    const ed3Mar = buildAtlasHeatmap(edgeSnap, { personIds: ["ed3"], layer: "marriage" });
    assert.equal(ed3Mar.totalEvents, 2, "hierarchical Springfield (Illinois) must not absorb unqualified text-only Springfield");

    // When both catalogued place (with parentId) and text-only fact carry "Springfield, Illinois, United States",
    // resolveHierarchyLabel deduplicates overlapping parent segments so the marriage counts once.
    const dupParentSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [person("dp1", "Alex", "Parent"), person("dp2", "Sam", "Parent")],
        places: [
          { id: "pl-il-p", name: "Illinois", fullName: "Illinois, United States", type: "state", latitude: null, longitude: null, parentId: null },
          { id: "pl-sp-full", name: "Springfield", fullName: "Springfield, Illinois, United States", type: "city", latitude: 39.78, longitude: -89.65, parentId: "pl-il-p" },
        ],
        relationships: [
          {
            id: "r-dp",
            type: "Couple",
            person1: "dp1",
            person2: "dp2",
            childRelationType: null,
            reviewStatus: "accepted",
            facts: [{ type: "Marriage", year: 1912, date: "1912", placeId: null, placeName: "Springfield, Illinois, United States" }],
          },
        ],
        events: [
          { id: "em-dp", type: "marriage", label: "Marriage", year: 1912, date: "1912", endYear: null, placeId: "pl-sp-full", placeName: "Springfield, Illinois, United States", description: null },
        ],
        personEvents: [{ personId: "dp1", eventId: "em-dp", role: "primary" }],
      },
      {},
      1,
    );
    assert.equal(buildAtlasHeatmap(dupParentSnap, { personIds: ["dp1"], layer: "marriage" }).totalEvents, 1);
  });

  test("respects era window, excludes living people when requested, and never leaks private fields", () => {
    const snap = sampleHeritageSnapshot();
    const pre1900 = buildAtlasHeatmap(snap, { layer: "all", fromYear: 1800, toYear: 1899 });
    assert.ok(pre1900.hotspots.every((h) => (h.lastYear ?? 0) <= 1899));
    assert.ok(pre1900.yearBounds && pre1900.yearBounds.minYear === 1835 && pre1900.yearBounds.maxYear === 1990);

    const deceasedOnly = buildAtlasHeatmap(snap, { layer: "birth", excludeLiving: true });
    assert.equal(deceasedOnly.totalEvents, 4, "living person p5 excluded");
    assert.equal(
      deceasedOnly.hotspots.some((h) => h.people.some((p) => p.id === "p5")),
      false,
    );

    // End-to-end projection + heatmap never leaks private notes, storage IDs, or tags.
    const projected = projectPersonBase({
      _id: "priv1",
      name: { given: "Private", surname: "Ancestor" },
      sex: "female",
      living: false,
      researchStatus: "basic",
      birth: { date: { year: 1850 }, place: { original: "Cache, Utah" } },
      notes: "SECRET-VAULT-NOTE",
      tags: ["SECRET-TAG"],
      storageId: "SECRET-STORAGE",
    } as unknown as PersonInput);
    const privSnap = assembleAtlasSnapshot({ ...emptySlices(), persons: [projected] }, {}, 1);
    const privHeat = buildAtlasHeatmap(privSnap, { layer: "all" });
    const serialized = JSON.stringify(privHeat);
    for (const secret of ["SECRET-VAULT-NOTE", "SECRET-TAG", "SECRET-STORAGE"]) {
      assert.ok(!serialized.includes(secret), `must not leak ${secret}`);
    }
  });
});
