/**
 * Unit tests for Visual Atlas VIZ 3 builders:
 * - lib/atlas/origins.ts (Ancestral Origins, Surnames & Spelling Variants, Deceased Lifespans & Eras)
 * - lib/atlas/coverage.ts (8-Facet Evidence Heat Grid & "Who Could Have Met?" Generational Overlap)
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyOriginsFilterSelection,
  DEFAULT_ORIGINS_FILTERS,
  OriginsView,
  originsFilterSelection,
} from "../components/atlas/OriginsView";
import {
  applyCoverageFilterSelection,
  CoverageView,
  coverageFilterSelection,
} from "../components/atlas/CoverageView";
import { assembleAtlasSnapshot } from "../lib/atlas/snapshot";
import {
  buildOriginsReport,
  extractSurnameFromVariant,
  normalizeSurnameKey,
  privacySafeLifespan,
} from "../lib/atlas/origins";
import {
  buildCoverageMatrix,
  buildGenerationalOverlap,
  COVERAGE_FACETS,
} from "../lib/atlas/coverage";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

describe("Origins, Surnames & Lifespans builder", () => {
  test("breaks down ancestral origins by country, state/region, generation, and paternal/maternal lineage", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("focus", "Alex", "Reed", { sex: "male", birthYear: 1920, deathYear: 1995, birthPlaceId: "pl-ut" }),
          person("dad", "Arthur", "Reed", { sex: "male", birthYear: 1890, deathYear: 1962, birthPlaceId: "pl-leeds", spellingVariants: ["Reid"] }),
          person("mom", "Clara", "Lane", { sex: "female", birthYear: 1894, deathYear: 1978, birthPlaceId: "pl-dublin", spellingVariants: ["Layne"] }),
          person("pgf", "Thomas", "Reid", { sex: "male", birthYear: 1860, deathYear: 1930, birthPlaceName: "Edinburgh, Scotland" }),
          person("pgm", "Hannah", "Shaw", { sex: "female", birthYear: 1864, deathYear: 1940 }), // unknown birthplace
          person("mgf", "Patrick", "Lane", { sex: "male", birthYear: 1865, deathYear: 1915, birthPlaceId: "pl-dublin" }),
          person("mgm", "Bridget", "Kelly", { sex: "female", birthYear: 1868, deathYear: 1945, birthPlaceName: "Cork, Ireland" }),
          person("prop-ggf", "William", "Reed", { sex: "male", birthYear: 1830, deathYear: 1895, birthPlaceName: "Cardiff, Wales" }),
        ],
        places: [
          { id: "pl-us", name: "United States", fullName: "United States", type: "country", latitude: null, longitude: null, parentId: null },
          { id: "pl-ut", name: "Provo", fullName: "Provo, Utah", type: "city", latitude: 40.23, longitude: -111.65, parentId: "pl-us" },
          { id: "pl-leeds", name: "Leeds", fullName: "Leeds, Yorkshire, England", type: "city", latitude: 53.8, longitude: -1.55, parentId: null },
          { id: "pl-dublin", name: "Dublin", fullName: "Dublin, Ireland", type: "city", latitude: 53.35, longitude: -6.26, parentId: null },
        ],
        relationships: [
          { id: "r1", type: "ParentChild", person1: "dad", person2: "focus", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r2", type: "ParentChild", person1: "mom", person2: "focus", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r3", type: "ParentChild", person1: "pgf", person2: "dad", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r4", type: "ParentChild", person1: "pgm", person2: "dad", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r5", type: "ParentChild", person1: "mgf", person2: "mom", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r6", type: "ParentChild", person1: "mgm", person2: "mom", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r7", type: "ParentChild", person1: "prop-ggf", person2: "pgf", childRelationType: null, reviewStatus: "proposed", facts: [] },
        ],
      },
      {},
      1,
    );

    const all = buildOriginsReport(snap, "focus", { includeProposed: false });
    assert.equal(all.totalPeople, 7, "proposed Gen 4 ancestor excluded by default");
    assert.equal(all.knownOriginCount, 6);
    assert.equal(all.unknownOriginCount, 1);
    assert.deepEqual(all.unknownOriginPeople.map((p) => p.id), ["pgm"]);

    // Countries: Ireland (3: mom, mgf, mgm), United Kingdom (2: dad, pgf), United States (1: focus).
    assert.deepEqual(
      all.countries.map((b) => [b.label, b.count]),
      [
        ["Ireland", 3],
        ["United Kingdom", 2],
        ["United States", 1],
      ],
    );
    // Regions split UK into England & Scotland and US into Utah.
    assert.deepEqual(
      all.regions.map((b) => [b.label, b.count]),
      [
        ["Ireland", 3],
        ["England", 1],
        ["Scotland", 1],
        ["Utah", 1],
      ],
    );

    // Paternal lineage filter excludes focus and maternal line.
    const paternal = buildOriginsReport(snap, "focus", { lineage: "paternal", includeProposed: false });
    assert.equal(paternal.totalPeople, 3);
    assert.deepEqual(paternal.regions.map((b) => b.label), ["England", "Scotland"]);
    assert.equal(paternal.unknownOriginCount, 1);

    // Maternal lineage filter keeps Ireland only.
    const maternal = buildOriginsReport(snap, "focus", { lineage: "maternal", includeProposed: false });
    assert.equal(maternal.totalPeople, 3);
    assert.deepEqual(maternal.countries.map((b) => [b.label, b.count]), [["Ireland", 3]]);

    // Single generation filter (Gen 3 = Grandparents).
    const gen3 = buildOriginsReport(snap, "focus", { generationFilter: 3, includeProposed: false });
    assert.equal(gen3.totalPeople, 4);
    assert.deepEqual(gen3.countries.map((b) => [b.label, b.count]), [["Ireland", 2], ["United Kingdom", 1]]);

    // Enabling includeProposed brings in Wales (Gen 4) marked edgeProposed.
    const withProposed = buildOriginsReport(snap, "focus", { includeProposed: true });
    assert.equal(withProposed.totalPeople, 8);
    assert.ok(withProposed.regions.some((r) => r.label === "Wales" && r.people[0].edgeProposed === true));
  });

  test("clusters surnames deterministically across recorded spellingVariants without over-merging", () => {
    assert.equal(normalizeSurnameKey("O'Brien"), "obrien");
    assert.equal(normalizeSurnameKey("Müller"), "muller");
    assert.equal(extractSurnameFromVariant("Reid", "Tom", "Reed"), "Reid");
    assert.equal(extractSurnameFromVariant("Tom Reid", "Tom", "Reed"), "Reid");
    assert.equal(extractSurnameFromVariant("Jan Van Der Berg", "Jan", "Van Der Berg"), "Van Der Berg");
    assert.equal(extractSurnameFromVariant("Smyth Jones", "Arthur", "Smith Jones"), "Smyth Jones");
    assert.equal(extractSurnameFromVariant("Unrelated Two Words", "Arthur", "Reed"), null);

    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("p1", "Ada", "Reed", { birthYear: 1900, deathYear: 1980, spellingVariants: ["Reid", "Ada Read"] }),
          person("p2", "Thomas", "Reid", { birthYear: 1870, deathYear: 1940 }),
          person("p3", "Samuel", "Read", { birthYear: 1840, deathYear: 1910 }),
          person("p4", "Mary", "Lane", { birthYear: 1875, deathYear: 1950, alternateNames: ["Mary Reed"], spellingVariants: ["Layne"] }),
          person("p5", "Living", "Reed", { living: true, birthYear: 2005 }),
        ],
      },
      {},
      1,
    );

    const report = buildOriginsReport(snap, "p1", { scope: "vault" });
    const reedCluster = report.surnames.find((c) => c.primaryLabel === "Reed");
    assert.ok(reedCluster, "Reed cluster exists");
    // p1 (Reed), p2 (Reid), p3 (Read), p5 (Living Reed) grouped together; Mary Lane stays separate despite married alternateName!
    assert.equal(reedCluster.count, 4);
    assert.deepEqual(reedCluster.variants, ["Read", "Reid"]);
    // Earliest/latest years strictly ignore living person p5 (b. 2005).
    assert.equal(reedCluster.earliestYear, 1840);
    assert.equal(reedCluster.latestYear, 1900);

    const laneCluster = report.surnames.find((c) => c.primaryLabel === "Lane");
    assert.ok(laneCluster);
    assert.equal(laneCluster.count, 1);
    assert.deepEqual(laneCluster.variants, ["Layne"]);

    // Compound surname variant ("Smyth Jones" for "Smith Jones") must NOT collapse to "Jones" and over-merge.
    const compoundSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("c1", "Arthur", "Smith Jones", { birthYear: 1880, spellingVariants: ["Smyth Jones"] }),
          person("c2", "Ellen", "Jones", { birthYear: 1882 }),
          person("c3", "Rose Marie", "Smith Jones", { birthYear: 1885, spellingVariants: ["Rose Jones", "Rose Marie Jones", "Rose Marie", "Rose"] }),
          person("c4", "Clara", "Marie Jones", { birthYear: 1888 }),
          person("c5", "Edith", "Rose Marie", { birthYear: 1890 }),
          person("c6", "Lillian", "Rose", { birthYear: 1891 }),
        ],
      },
      {},
      1,
    );
    const compoundReport = buildOriginsReport(compoundSnap, "c1", { scope: "vault" });
    assert.equal(compoundReport.surnames.length, 5, "Smith Jones, Jones, Marie Jones, Rose Marie, and Rose remain separate clusters");
    const sj = compoundReport.surnames.find((c) => c.primaryLabel === "Smith Jones")!;
    assert.ok(sj.variants.includes("Smyth Jones"));
    assert.ok(sj.variants.includes("Rose Marie"));
  });

  test("lifespan & era distributions strictly exclude living and unknown-status people and reject anomalous spans", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("d1", "Deceased", "One", { birthYear: 1840, deathYear: 1910 }), // 70 yrs, era 1800-1849
          person("d2", "Deceased", "Two", { birthYear: 1870, deathYear: 1940 }), // 70 yrs, era 1850-1899
          person("d3", "Deceased", "Three", { birthYear: 1875, deathYear: 1955 }), // 80 yrs, era 1850-1899
          person("d-bad", "Anomalous", "Span", { birthYear: 1900, deathYear: 1890 }), // negative span
          person("d-old", "TooOld", "Span", { birthYear: 1700, deathYear: 1900 }), // 200 yrs > 120
          person("liv", "Living", "Relative", { living: true, birthYear: 1992 }),
          person("unk", "Unknown", "Status", { living: true, livingStatusUnknown: true, birthYear: 1958, deathYear: 2020 }),
        ],
      },
      {},
      1,
    );

    const report = buildOriginsReport(snap, "d1", { scope: "vault" });
    const { lifespans } = report;

    assert.equal(lifespans.deceasedCount, 5);
    assert.equal(lifespans.excludedLivingCount, 2);
    assert.equal(lifespans.knownLifespanCount, 3);
    assert.equal(lifespans.anomalousDateCount, 2);
    assert.equal(lifespans.averageLifespan, 73.3);
    assert.equal(lifespans.medianLifespan, 70);
    assert.equal(lifespans.minLifespan, 70);
    assert.equal(lifespans.maxLifespan, 80);

    // Living (1992) and unknown-status (1958) birth years MUST NEVER appear in any decade bucket or era!
    const allDecadeIds = lifespans.birthDecades.flatMap((b) => b.personIds);
    assert.ok(!allDecadeIds.includes("liv"));
    assert.ok(!allDecadeIds.includes("unk"));
    assert.ok(!lifespans.birthDecades.some((b) => b.decade === 1990 || b.decade === 1950));
    assert.deepEqual(
      lifespans.eraAverages.map((e) => [e.id, e.averageAge, e.count]),
      [
        ["1800-1849", 70, 1],
        ["1850-1899", 75, 2],
      ],
    );

    // Privacy-safe lifespan helper never exposes living/unknown birth years.
    assert.equal(privacySafeLifespan(snap.people.find((p) => p.id === "liv")!), "Living");
    assert.equal(privacySafeLifespan(snap.people.find((p) => p.id === "unk")!), "Living status unknown");
    assert.equal(privacySafeLifespan(snap.people.find((p) => p.id === "d1")!), "1840–1910");
  });
});

describe("Research-Coverage Matrix & Generational Overlap builder", () => {
  test("evaluates all 8 evidence facets accurately across verified, recorded, missing, conflict, and exempt", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("liv", "Living", "Focus", { living: true, birthYear: 1985, birthPlaceName: "Private City" }),
          person("dad", "Tom", "Reed", { sex: "male", birthYear: 1870, deathYear: 1940, birthPlaceId: "pl1", proofLevel: "accepted" }),
          person("mom", "Mary", "Lane", { sex: "female", birthYear: 1875 }),
          person("gf", "John", "Reed", { sex: "male", birthYear: 1840, deathYear: 1910, birthPlaceId: "pl1", proofLevel: "proof_ready" }),
          person("gm", "Jane", "Doe", { sex: "female" }),
        ],
        places: [
          { id: "pl1", name: "Boston", fullName: "Boston, Massachusetts", type: "city", latitude: 42.36, longitude: -71.06, parentId: null },
        ],
        relationships: [
          { id: "r1", type: "ParentChild", person1: "dad", person2: "liv", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r2", type: "ParentChild", person1: "mom", person2: "liv", childRelationType: null, reviewStatus: "proposed", facts: [] },
          { id: "r3", type: "ParentChild", person1: "gf", person2: "dad", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r4", type: "ParentChild", person1: "gm", person2: "dad", childRelationType: null, reviewStatus: "ai_accepted", facts: [] },
          { id: "m1", type: "Couple", person1: "dad", person2: "mom", childRelationType: null, reviewStatus: "accepted", facts: [] },
        ],
        events: [
          { id: "ev-cen", type: "census", label: "Census", year: 1910, date: "1910", endYear: null, placeId: "pl1", placeName: null, description: null },
          { id: "ev-bur", type: "burial", label: "Burial", year: 1910, date: "1910", endYear: null, placeId: "pl1", placeName: null, description: null },
        ],
        personEvents: [
          { personId: "dad", eventId: "ev-cen", role: "primary" },
          { personId: "gf", eventId: "ev-bur", role: "primary" },
        ],
        sources: [
          { id: "s1", title: "1910 Census", type: "census", repository: null, recordDate: "1910", recordYear: 1910, startYear: null, endYear: null, recordPlaceId: "pl1" },
        ],
        citations: [
          { id: "c1", sourceId: "s1", page: "p.4", confidence: "high", isEvidence: true, conflictsWith: [] },
        ],
        citationLinks: [
          { citationId: "c1", targetType: "event", targetId: "ev-cen" },
          { citationId: "c1", targetType: "event", targetId: "ev-bur" },
          { citationId: "c1", targetType: "person", targetId: "gf" },
        ],
        sourceFacts: [
          { id: "f1", personId: "dad", sourceId: "s1", citationId: "c1", factType: "birth", label: "Birth", value: "1872", date: "1872", year: 1872, place: null, confidence: "high", status: "conflict" },
          { id: "f2", personId: "gf", sourceId: "s1", citationId: "c1", factType: "birth", label: "Birth", value: "1840", date: "1840", year: 1840, place: null, confidence: "high", status: "accepted" },
          { id: "f3", personId: "gf", sourceId: "s1", citationId: "c1", factType: "death", label: "Death", value: "1910", date: "1910", year: 1910, place: null, confidence: "high", status: "accepted" },
        ],
      },
      {},
      1,
    );

    assert.equal(COVERAGE_FACETS.length, 8);

    // Without proposed links: mom (proposed) is excluded, so liv has 1 of 2 parents (recorded).
    const established = buildCoverageMatrix(snap, "liv", { maxGenerations: 4, includeProposed: false });
    assert.equal(established.rows.length, 4); // liv, dad, gf, gm
    assert.ok(!established.rows.some((r) => r.person.id === "mom"));

    const livRow = established.rows.find((r) => r.person.id === "liv")!;
    assert.equal(livRow.cells.birth.status, "recorded");
    assert.ok(!livRow.cells.birth.detail.includes("1985"), "living birth year must never leak into cell detail");
    assert.equal(livRow.cells.death.status, "exempt");
    assert.equal(livRow.cells.census.status, "exempt");
    assert.equal(livRow.cells.burial.status, "exempt");
    assert.equal(livRow.cells.parents.status, "recorded");
    assert.equal(livRow.cells.places.status, "recorded");

    const dadRow = established.rows.find((r) => r.person.id === "dad")!;
    assert.equal(dadRow.cells.birth.status, "conflict");
    assert.equal(dadRow.cells.death.status, "recorded");
    assert.equal(dadRow.cells.parents.status, "verified", "accepted + ai_accepted parents both count as verified");
    assert.equal(dadRow.cells.spouses.status, "verified");
    assert.equal(dadRow.cells.census.status, "verified", "cited census event counts as verified");
    assert.equal(dadRow.cells.burial.status, "missing");
    assert.equal(dadRow.cells.places.status, "verified");
    assert.equal(dadRow.cells.sources.status, "conflict");

    const gfRow = established.rows.find((r) => r.person.id === "gf")!;
    assert.equal(gfRow.cells.birth.status, "verified");
    assert.equal(gfRow.cells.death.status, "verified");
    assert.equal(gfRow.cells.burial.status, "verified");
    assert.equal(gfRow.cells.sources.status, "verified");

    // With proposed links enabled: mom enters Gen 2 marked edgeProposed.
    const withProposed = buildCoverageMatrix(snap, "liv", { maxGenerations: 4, includeProposed: true });
    assert.equal(withProposed.rows.length, 5);
    const momRow = withProposed.rows.find((r) => r.person.id === "mom")!;
    assert.equal(momRow.edgeProposed, true);
  });

  test("Generational Overlap computes exact overlap windows, historical eras, and never exposes living dates", () => {
    const snap = fixture();

    // Anchored on Ada (b. 1900, est end 1972): Tom (1870–1940), Mary (1875–1950), John (1840–1910) all overlapped!
    const overlapAda = buildGenerationalOverlap(snap, "ada", { currentYear: 2026 });
    assert.equal(overlapAda.anchor?.person.id, "ada");
    assert.equal(overlapAda.anchorFallbackFromLiving, false);
    assert.equal(overlapAda.excludedLivingCount, 0);

    const johnRow = overlapAda.rows.find((r) => r.person.id === "john")!;
    assert.equal(johnRow.overlapped, true);
    assert.equal(johnRow.overlapStart, 1900);
    assert.equal(johnRow.overlapEnd, 1910);
    assert.equal(johnRow.overlapYears, 10);
    assert.equal(johnRow.anchorAgeRange, "Ada age 0–10");

    // Historical era markers (Civil War 1861–1865, WWI 1914–1918, 1918 Flu, WWII 1939–1945) + vault context appear.
    assert.ok(overlapAda.eras.some((e) => e.id === "era-civil-war"));
    assert.ok(overlapAda.eras.some((e) => e.id === "era-1918-flu"));
    assert.ok(overlapAda.eras.some((e) => e.id === "era-ww2"));
    assert.ok(overlapAda.eras.some((e) => e.kind === "vault"));

    // Anchored on LIVING focus person Zed (b. 1960): Zed is excluded and fallback selects nearest dated deceased ancestor (Carl, b. 1925).
    const overlapZed = buildGenerationalOverlap(snap, "zed", { currentYear: 2026 });
    assert.equal(overlapZed.anchorFallbackFromLiving, true);
    assert.equal(overlapZed.excludedLivingCount, 1);
    assert.ok(!overlapZed.rows.some((r) => r.person.id === "zed"), "living focus person never enters overlap rows");
    assert.ok(!overlapZed.anchorCandidates.some((c) => c.id === "zed"));
    assert.equal(overlapZed.anchor?.person.id, "carl");

    // Switching anchor to Tom (1870–1940) compares everyone against Tom.
    const overlapTom = buildGenerationalOverlap(snap, "ada", { anchorPersonId: "tom", currentYear: 2026 });
    assert.equal(overlapTom.anchor?.person.id, "tom");
    const johnVsTom = overlapTom.rows.find((r) => r.person.id === "john")!;
    assert.equal(johnVsTom.overlapStart, 1870);
    assert.equal(johnVsTom.overlapEnd, 1910);
    assert.equal(johnVsTom.overlapYears, 40);
  });

  test("Generational Overlap identifies non-overlapping distant ancestors with honest gap years", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("f", "Young", "Descendant", { birthYear: 1920, deathYear: 1995 }),
          person("p", "Parent", "Mid", { sex: "male", birthYear: 1890, deathYear: 1960 }),
          person("gp", "Grand", "Elder", { sex: "male", birthYear: 1840, deathYear: 1905 }),
        ],
        relationships: [
          { id: "r1", type: "ParentChild", person1: "p", person2: "f", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r2", type: "ParentChild", person1: "gp", person2: "p", childRelationType: null, reviewStatus: "accepted", facts: [] },
        ],
      },
      {},
      1,
    );
    const res = buildGenerationalOverlap(snap, "f", { currentYear: 2026 });
    assert.equal(res.overlappedCount, 1);
    assert.equal(res.nonOverlappedCount, 1);
    const gp = res.rows.find((r) => r.person.id === "gp")!;
    assert.equal(gp.overlapped, false);
    assert.equal(gp.gapYears, 15);
    assert.match(gp.overlapSummary, /Died 15 yrs before Young was born/);
  });

  test("audit regressions: shared living events, unreviewed contexts, proposed anchor bypass, transitive proposed, cycles, spouse wording, and era bounds", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("f", "Focus", "Deceased", { birthYear: 1920, deathYear: 1995 }),
          person("p-prop", "Proposed", "Parent", { sex: "male", birthYear: 1890, deathYear: 1960 }),
          person("gp-via-prop", "Grandparent", "ViaProposed", { sex: "male", birthYear: 1860, deathYear: 1930 }),
          person("shared-parent", "Undated", "Parent", { sex: "female" }), // deceased, no birth/death, only shared wedding with living stepparent
          person("living-step", "Living", "Stepparent", { living: true, birthYear: 1975 }),
          person("sp-acc", "Accepted", "Spouse", { sex: "female", birthYear: 1922 }),
          person("sp-prop", "Proposed", "Spouse", { sex: "female", birthYear: 1924 }),
        ],
        relationships: [
          { id: "r1", type: "ParentChild", person1: "p-prop", person2: "f", childRelationType: null, reviewStatus: "proposed", facts: [] },
          { id: "r2", type: "ParentChild", person1: "gp-via-prop", person2: "p-prop", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r3", type: "ParentChild", person1: "shared-parent", person2: "f", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "c-acc", type: "Couple", person1: "f", person2: "sp-acc", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "c-prop", type: "Couple", person1: "f", person2: "sp-prop", childRelationType: null, reviewStatus: "proposed", facts: [] },
        ],
        events: [
          { id: "ev-wed-liv", type: "marriage", label: "Marriage", year: 2013, date: "2013", endYear: null, placeId: null, placeName: null, description: null },
          { id: "ev-wed-solo", type: "marriage", label: "Marriage", year: 1915, date: "1915", endYear: null, placeId: null, placeName: null, description: null },
        ],
        personEvents: [
          { personId: "shared-parent", eventId: "ev-wed-liv", role: "primary" },
          { personId: "living-step", eventId: "ev-wed-liv", role: "primary" },
          { personId: "p-prop", eventId: "ev-wed-solo", role: "primary" },
        ],
        historicalContext: [
          { id: "ctx-unrev", title: "Private Unreviewed Note", topic: "other", startYear: 1925, endYear: 1935, placeId: null, reviewStatus: "unreviewed" },
          { id: "ctx-rev", title: "Reviewed Local Era", topic: "economy", startYear: 1925, endYear: 1935, placeId: null, reviewStatus: "reviewed" },
        ],
      },
      {},
      1,
    );

    // 1. Shared event with a living co-participant MUST NOT date `shared-parent` in Overlap (2013 must not appear).
    const overlapOff = buildGenerationalOverlap(snap, "f", { anchorPersonId: "p-prop", includeProposed: false, currentYear: 2026 });
    assert.ok(!overlapOff.rows.some((r) => r.person.id === "shared-parent"), "event shared with living person cannot date deceased parent");
    assert.equal(overlapOff.undatedDeceasedCount, 1);

    // 2. Unreviewed historical context never enters Overlap eras; reviewed context does.
    assert.ok(!overlapOff.eras.some((e) => e.label === "Private Unreviewed Note"));
    assert.ok(overlapOff.eras.some((e) => e.label === "Reviewed Local Era"));

    // 3. Turning off includeProposed MUST NOT keep proposed-only anchor `p-prop` in Overlap.
    assert.ok(!overlapOff.rows.some((r) => r.person.id === "p-prop"));
    assert.equal(overlapOff.anchor?.person.id, "f");

    // 4. Turning on includeProposed marks BOTH `p-prop` AND `gp-via-prop` (transitive!) as edgeProposed=true.
    const covOn = buildCoverageMatrix(snap, "f", { maxGenerations: 4, includeProposed: true });
    assert.equal(covOn.rows.find((r) => r.person.id === "gp-via-prop")?.edgeProposed, true);
    const originsOn = buildOriginsReport(snap, "f", { includeProposed: true });
    assert.equal(originsOn.unknownOriginPeople.find((p) => p.id === "gp-via-prop")?.edgeProposed, true);

    // 5. Spouse facet wording never overstates verified count or prints "0 proposed spouse link(s)".
    const fRow = covOn.rows.find((r) => r.person.id === "f")!;
    assert.match(fRow.cells.spouses.detail, /^1 verified spouse link \(1 proposed pending review\)$/);
    const pPropRow = covOn.rows.find((r) => r.person.id === "p-prop")!;
    assert.equal(pPropRow.cells.spouses.status, "recorded");
    assert.doesNotMatch(pPropRow.cells.spouses.detail, /^0 proposed/);

    // 6. Reciprocal parent cycle MUST NOT assign focus person into deeper paternal/maternal generations.
    const cycleSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("a", "Alpha", "Cycle", { sex: "male", birthYear: 1850, deathYear: 1920, birthPlaceName: "Boston, MA" }),
          person("b", "Beta", "Cycle", { sex: "male", birthYear: 1820, deathYear: 1890, birthPlaceName: "Leeds, England" }),
        ],
        relationships: [
          { id: "cy1", type: "ParentChild", person1: "b", person2: "a", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "cy2", type: "ParentChild", person1: "a", person2: "b", childRelationType: null, reviewStatus: "accepted", facts: [] },
        ],
      },
      {},
      1,
    );
    const cyclePaternal = buildOriginsReport(cycleSnap, "a", { lineage: "paternal" });
    assert.deepEqual(cyclePaternal.regions.flatMap((r) => r.people.map((p) => p.id)), ["b"]);
    assert.equal(cyclePaternal.totalPeople, 1, "cyclic slot does not assign focus into paternal branch");

    // 7. Future dates never invert the timeline axis, and era legend retains true historical dates (1845–1852).
    const futureSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [person("fut", "Future", "Test", { birthYear: 2100, deathYear: 2160 })],
      },
      {},
      1,
    );
    const futureOverlap = buildGenerationalOverlap(futureSnap, "fut", { currentYear: 2026 });
    assert.ok(futureOverlap.timelineEnd > futureOverlap.timelineStart, "timeline axis is never inverted");
    assert.ok(futureOverlap.timelineEnd >= 2160);

    const famineSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [person("mid", "Mid", "Century", { birthYear: 1855, deathYear: 1920 })],
      },
      {},
      1,
    );
    const famineOverlap = buildGenerationalOverlap(famineSnap, "mid", { currentYear: 2026 });
    const famine = famineOverlap.eras.find((e) => e.id === "era-irish-famine");
    assert.ok(famine);
    assert.equal(famine.startYear, 1845, "historical start year is never rewritten to clipped draw bound");
    assert.equal(famine.endYear, 1852);
    assert.equal(famine.drawStartYear, famineOverlap.timelineStart);

    // 8. Even on an UNCAPPED snapshot (e.g. archived living co-participant omitted), Overlap never borrows shared event dates.
    const uncappedOmittedSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("cf", "Focus", "Uncapped", { birthYear: 1920, deathYear: 1995 }),
          person("cp", "Undated", "Spouse", { sex: "female" }), // deceased, undated; living co-participant was archived/omitted
        ],
        relationships: [
          { id: "cr1", type: "ParentChild", person1: "cp", person2: "cf", childRelationType: null, reviewStatus: "accepted", facts: [] },
        ],
        events: [
          { id: "cev", type: "marriage", label: "Marriage", year: 2013, date: "2013", endYear: null, placeId: null, placeName: null, description: null },
        ],
        personEvents: [
          { personId: "cp", eventId: "cev", role: "primary" },
        ],
      },
      {},
      1,
    );
    const uncappedOmittedOverlap = buildGenerationalOverlap(uncappedOmittedSnap, "cf", { currentYear: 2026 });
    assert.ok(!uncappedOmittedOverlap.rows.some((r) => r.person.id === "cp"), "Overlap relies strictly on personal vital years, never shared events");

    // 9. Origins generationFilter keeps edgeProposed & lineages scoped strictly to the filtered generation.
    const collapseSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("r", "Root", "Person", { birthYear: 1920 }),
          person("d", "Dad", "Person", { sex: "male", birthYear: 1890 }),
          person("m", "Mom", "Person", { sex: "female", birthYear: 1892 }),
          person("mgf", "MatGF", "Person", { sex: "male", birthYear: 1865 }),
          person("shared", "Shared", "Ancestor", { sex: "male", birthYear: 1840, birthPlaceName: "Cork, Ireland" }),
        ],
        relationships: [
          { id: "x1", type: "ParentChild", person1: "d", person2: "r", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "x2", type: "ParentChild", person1: "m", person2: "r", childRelationType: null, reviewStatus: "accepted", facts: [] },
          // Proposed Gen 3 paternal path to `shared`
          { id: "x3", type: "ParentChild", person1: "shared", person2: "d", childRelationType: null, reviewStatus: "proposed", facts: [] },
          // Established Gen 4 maternal path to `shared`
          { id: "x4", type: "ParentChild", person1: "mgf", person2: "m", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "x5", type: "ParentChild", person1: "shared", person2: "mgf", childRelationType: null, reviewStatus: "accepted", facts: [] },
        ],
      },
      {},
      1,
    );
    const gen3Only = buildOriginsReport(collapseSnap, "r", { generationFilter: 3, includeProposed: true });
    const sharedGen3 = gen3Only.countries[0]?.people.find((p) => p.id === "shared");
    assert.ok(sharedGen3);
    assert.equal(sharedGen3.edgeProposed, true, "Gen 3 slice keeps proposed marker even when an established Gen 4 path exists");
    assert.deepEqual(sharedGen3.lineages, ["paternal"], "Gen 3 slice keeps only Gen 3 lineage");
  });
});

describe("Origins & Coverage compact layout (facelift Wave 2E)", () => {
  const noop = () => {};

  /** Instructional prose appears once, inside the help panel that starts hidden, before the first chart section. */
  function assertProseOnlyInClosedHelp(markup: string, prose: string, firstSection: string) {
    const panel = markup.indexOf('role="region"', markup.indexOf('aria-expanded="false" aria-controls'));
    const panelTag = markup.slice(panel, markup.indexOf(">", panel));
    assert.match(panelTag, /hidden=""/, "help panel starts closed");
    const at = markup.indexOf(prose);
    assert.ok(at > panel && at < markup.indexOf(firstSection), "prose sits inside the closed help panel, above the chart");
    assert.equal(markup.split(prose).length, 2, "prose is not repeated in the visible layout");
  }

  test("Origins filters select only non-default choices, so Clear appears only when something differs", () => {
    assert.deepEqual(originsFilterSelection(DEFAULT_ORIGINS_FILTERS), {});
    const paternalGen3 = applyOriginsFilterSelection(DEFAULT_ORIGINS_FILTERS, { lineage: ["paternal"], generation: ["3"] });
    assert.deepEqual(paternalGen3, { scope: "ancestors", lineage: "paternal", generationFilter: 3, granularity: "regions" });
    assert.deepEqual(originsFilterSelection(paternalGen3), { lineage: ["paternal"], generation: ["3"] });

    // The focus person (Gen 1) sits on neither line: a lineage slice drops a Gen 1 filter, as the old toggles did.
    const gen1 = applyOriginsFilterSelection(DEFAULT_ORIGINS_FILTERS, { generation: ["1"] });
    assert.equal(gen1.generationFilter, 1);
    assert.equal(applyOriginsFilterSelection(gen1, { generation: ["1"], lineage: ["maternal"] }).generationFilter, null);

    // Whole vault hides lineage/generation chips but keeps their values when toggling back to Ancestors; Clear uses onClear to reset everything.
    const vaultOnly = applyOriginsFilterSelection(paternalGen3, { ...originsFilterSelection(paternalGen3), scope: ["vault"] });
    assert.deepEqual(vaultOnly, { scope: "vault", lineage: "paternal", generationFilter: 3, granularity: "regions" });
    assert.deepEqual(originsFilterSelection(vaultOnly), { scope: ["vault"] });
    assert.deepEqual(
      applyOriginsFilterSelection(vaultOnly, {}),
      { scope: "ancestors", lineage: "paternal", generationFilter: 3, granularity: "regions" },
      "toggling Whole vault off restores paused lineage and generation filters",
    );

    const vault = applyOriginsFilterSelection(paternalGen3, { ...originsFilterSelection(paternalGen3), scope: ["vault"], group: ["countries"] });
    assert.deepEqual(vault, { scope: "vault", lineage: "paternal", generationFilter: 3, granularity: "countries" });
    assert.deepEqual(originsFilterSelection(vault), { scope: ["vault"], group: ["countries"] });
    assert.deepEqual(applyOriginsFilterSelection(vault, { scope: ["vault"] }), { ...vault, granularity: "regions" });
    assert.deepEqual(applyOriginsFilterSelection(vault, { group: ["countries"] }), {
      scope: "ancestors",
      lineage: "paternal",
      generationFilter: 3,
      granularity: "countries",
    });
  });

  test("Coverage filters map generations, lineage and row filter with Gen 1–4 · All lines · All as defaults", () => {
    assert.deepEqual(coverageFilterSelection({ maxGenerations: 4, lineage: "all", rowFilter: "all" }), {});
    assert.deepEqual(applyCoverageFilterSelection({}), { maxGenerations: 4, lineage: "all", rowFilter: "all" });
    const narrowed = applyCoverageFilterSelection({ generations: ["6"], lineage: ["maternal"], show: ["conflicts"] });
    assert.deepEqual(narrowed, { maxGenerations: 6, lineage: "maternal", rowFilter: "conflicts" });
    assert.deepEqual(coverageFilterSelection(narrowed), { generations: ["6"], lineage: ["maternal"], show: ["conflicts"] });
    assert.deepEqual(applyCoverageFilterSelection({ generations: ["99"], show: ["bogus"] }), { maxGenerations: 4, lineage: "all", rowFilter: "all" });
  });

  test("Origins leads with the chart: sr-only view heading, one filter row, help closed, no boxed trays", () => {
    const markup = renderToStaticMarkup(
      createElement(OriginsView, { snapshot: fixture(), focusId: "ada", selectedId: "ada", onSelect: noop, onFocus: noop }),
    );
    assert.match(markup, /<h2 id="origins-heading" class="sr-only">Origins, Surnames &amp; Lifespans<\/h2>/);
    assert.doesNotMatch(markup, /folio-tray/, "no card-in-card trays");
    assertProseOnlyInClosedHelp(markup, "Click any slice or bar", '<section aria-labelledby="origins-breakdown-heading"');
    assert.doesNotMatch(markup, /Clear \d+ filter/, "Clear is hidden while every filter is at its default");
    assert.match(markup, /aria-label="How to read Origins, Surnames &amp; Lifespans"/);
    assert.match(markup, /role="region" aria-label="Filters"/);
    for (const category of ["Scope", "Lineage", "Generation", "Group by"]) assert.match(markup, new RegExp(`<span>${category}</span>`));

    const order = [
      markup.indexOf('role="region" aria-label="Filters"'),
      markup.indexOf("Ancestral Origins Breakdown"),
      markup.indexOf("Ancestral origins donut chart"),
      markup.indexOf("Surname &amp; Spelling-Variant Explorer"),
      markup.indexOf("Lifespan &amp; Era Distribution"),
    ];
    assert.ok(order.every((index) => index >= 0), "every section renders");
    assert.deepEqual([...order].sort((a, b) => a - b), order, "filters → origins chart → surnames → lifespans");
  });

  test("Coverage leads with the heat grid: sr-only heading, one filter row, privacy note and legend stay visible", () => {
    const markup = renderToStaticMarkup(
      createElement(CoverageView, { snapshot: fixture(), focusId: "zed", selectedId: "zed", onSelect: noop, onFocus: noop }),
    );
    assert.match(markup, /<h2 id="coverage-heading" class="sr-only">Research Coverage &amp; Overlap<\/h2>/);
    assert.doesNotMatch(markup, /folio-tray/);
    assertProseOnlyInClosedHelp(markup, "Click any cell to open", '<section aria-labelledby="heatgrid-heading"');
    assert.doesNotMatch(markup, /Clear \d+ filter/);
    for (const category of ["Generations", "Lineage", "Show"]) assert.match(markup, new RegExp(`<span>${category}</span>`));
    assert.match(markup, /Living relatives&#x27; dates stay private/);
    assert.match(markup, /Living · N\/A/);
    assert.match(markup, /catalogued place link for Places/);
    assert.doesNotMatch(markup, /a reviewed source proves it/);
    assert.match(markup, /id="overlap-anchor-select"[^>]*min-h-11/);
    assert.match(markup, /Anchor overlap lens on [^"]*"[^>]*size-11/);
    assert.match(markup, /min-h-11 w-full min-w-11/);
    const grid = markup.indexOf("<table");
    const overlap = markup.indexOf('id="overlap-heading"');
    assert.ok(grid > 0 && overlap > grid, "the heat grid renders before the overlap lens");
    assert.ok(markup.indexOf('role="region" aria-label="Filters"') < grid);
  });
});
