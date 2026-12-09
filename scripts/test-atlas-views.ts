/**
 * Visual Atlas engine tests: server-boundary projections, bounded paging, and
 * every pure view builder over one invented family. No real people or places
 * from any vault appear here.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  assembleAtlasSnapshot,
  collectPages,
  deriveProofState,
  emptyAtlasSnapshot,
  projectCitation,
  projectConnection,
  projectEvent,
  projectPersonBase,
  projectPlace,
  projectSource,
  yearFromText,
  type AtlasPersonBase,
  type PersonInput,
} from "../lib/atlas/snapshot";
import { defaultFocusPersonId, immediateFamilyIds, indexAtlas, searchPeople } from "../lib/atlas/graph";
import {
  buildDescendancyTree,
  buildFamilyGroupSheet,
  buildFanChartArcs,
  buildPedigreeTree,
  layoutPedigree,
  regionOfPlaceName,
} from "../lib/atlas/family";
import { buildComparativeTimeline, detectSourceGaps } from "../lib/atlas/timeline";
import { buildMigrationMap, presetViewBox, projectLngLat, MAP_WIDTH, MAP_HEIGHT } from "../lib/atlas/geo";
import { buildDetectiveBoard, buildEvidenceXRay, buildFanClubNetwork, buildPlaceTimeMachine, placeOptions } from "../lib/atlas/research";
import { sectorPath } from "../lib/atlas/geometry";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

describe("server-boundary projections", () => {
  test("person projection keeps only the allowlist; notes, storage and provider fields never pass", () => {
    const raw = {
      _id: "p1", fsId: "KWCJ-RN4", name: { given: "Invented", surname: "Person", nickname: "secret-nick" },
      sex: "female", living: false, livingStatusUnknown: true, researchStatus: "basic",
      birth: { date: { original: "abt 1843" }, place: { original: "Invented Town", placeId: "pl1" } },
      notes: "PRIVATE-NOTE", tags: ["PRIVATE-TAG"], storageId: "STORAGE-ID", searchText: "SEARCH-TEXT",
      creationProvenance: { evidenceStatus: "unsourced", actorId: "ACTOR-ID", operationId: "OP-ID" },
      proofLevel: "Proven by GPS",
    } as unknown as PersonInput;
    const projected = projectPersonBase(raw);
    const json = JSON.stringify(projected);
    for (const secret of ["PRIVATE-NOTE", "PRIVATE-TAG", "STORAGE-ID", "SEARCH-TEXT", "ACTOR-ID", "OP-ID", "secret-nick"]) assert.ok(!json.includes(secret), secret);
    assert.deepEqual(Object.keys(projected).sort(), [
      "alternateNames", "birthDate", "birthPlaceId", "birthPlaceName", "birthYear", "deathDate", "deathPlaceId", "deathPlaceName",
      "deathYear", "evidenceStatus", "fsId", "given", "id", "living", "proofLevel", "researchStatus", "sex", "surname",
    ]);
    assert.equal(projected.birthYear, 1843);
    assert.equal(projected.living, true, "unknown living status stays behind the living gate");
    assert.equal(projected.proofLevel, "Proven by GPS");
  });

  test("event, source, citation, place and connection projections drop notes, URLs and free text", () => {
    const eventRow = projectEvent({ _id: "e", type: "custom", customType: "Voyage", description: "x".repeat(400), notes: "EVENT-NOTE" } as never);
    assert.ok(eventRow && !JSON.stringify(eventRow).includes("EVENT-NOTE"));
    assert.equal(eventRow?.label, "Voyage");
    assert.ok((eventRow?.description?.length ?? 0) <= 200);
    const sourceRow = projectSource({ _id: "s", title: "T", type: "census", url: "https://provider.example/record", imageUrl: "https://img.example/1", notes: "SRC-NOTE", citationText: "CITE" } as never);
    assert.ok(sourceRow && !/provider\.example|img\.example|SRC-NOTE|CITE/.test(JSON.stringify(sourceRow)));
    const citationRow = projectCitation({ _id: "c", sourceId: "s", confidence: "high", isEvidence: true, url: "https://provider.example/c", extractedText: "EXTRACT", notes: "CIT-NOTE" } as never);
    assert.ok(!/provider\.example|EXTRACT|CIT-NOTE/.test(JSON.stringify(citationRow)));
    assert.equal(projectPlace({ _id: "pl", name: "N", fullName: "N", type: "city", latitude: 95, longitude: 10 } as never)?.latitude, null, "invalid coordinates are not plotted");
    assert.equal(projectPlace({ _id: "pl", name: "N", fullName: "N", type: "city", archivedAt: 1 } as never), null);
    assert.equal(projectConnection({ _id: "k", from: { kind: "media", id: "m" }, to: { kind: "person", id: "p" }, relation: "depicts", state: "accepted" }), null);
    assert.equal(projectConnection({ _id: "k", from: { kind: "person", id: "a" }, to: { kind: "person", id: "b" }, relation: "related", state: "rejected" }), null);
    const kept = projectConnection({ _id: "k", from: { kind: "person", id: "a" }, to: { kind: "person", id: "b" }, relation: "related", state: "accepted", reason: "REASON-TEXT" } as never);
    assert.ok(kept && !JSON.stringify(kept).includes("REASON-TEXT"));
  });

  test("collectPages reports truncation only when rows exist beyond the cap", async () => {
    const pages = (total: number, size: number) => async (cursor: string | null) => {
      const start = cursor ? Number(cursor) : 0;
      const rows = Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, i) => start + i);
      return { rows, continueCursor: String(start + rows.length), isDone: start + rows.length >= total };
    };
    assert.deepEqual(await collectPages(pages(10, 4), 20).then((r) => [r.rows.length, r.capped]), [10, false]);
    assert.deepEqual(await collectPages(pages(30, 4), 20).then((r) => [r.rows.length, r.capped]), [20, true]);
    assert.deepEqual(await collectPages(pages(20, 4), 20).then((r) => [r.rows.length, r.capped]), [20, false]);
    assert.deepEqual(await collectPages(pages(21, 5), 20).then((r) => [r.rows.length, r.capped]), [20, true]);
  });

  test("proof state is derived honestly from stored evidence", () => {
    const base = { proofLevel: null, researchStatus: "basic", evidenceStatus: null, accepted: 0, candidate: 0, conflict: 0, linkedSources: 0 };
    assert.equal(deriveProofState(base), "unsourced");
    assert.equal(deriveProofState({ ...base, candidate: 2 }), "candidate");
    assert.equal(deriveProofState({ ...base, linkedSources: 1 }), "sourced");
    assert.equal(deriveProofState({ ...base, accepted: 1, researchStatus: "complete" }), "well_sourced");
    assert.equal(deriveProofState({ ...base, accepted: 3, conflict: 1 }), "conflicted");
    assert.equal(deriveProofState({ ...base, proofLevel: "proven" }), "proven");
    assert.equal(deriveProofState({ ...base, proofLevel: "unrecognized words", linkedSources: 1 }), "sourced");
  });

  test("assembly drops dangling links and derives counts", () => {
    const snapshot = fixture();
    assert.equal(snapshot.relationships.some((row) => row.id === "orphan"), false);
    assert.equal(snapshot.personEvents.some((row) => row.personId === "ghost"), false);
    assert.equal(snapshot.citations.some((row) => row.id === "c-orphan"), false);
    const tom = snapshot.people.find((row) => row.id === "tom")!;
    assert.deepEqual([tom.sourceCount, tom.claimCount, tom.conflictCount, tom.proofState], [2, 2, 1, "conflicted"]);
    const ada = snapshot.people.find((row) => row.id === "ada")!;
    assert.equal(ada.sourceCount, 1, "census citation on Ada's primary event counts");
    assert.equal(snapshot.people.find((row) => row.id === "john")!.proofState, "well_sourced");
    assert.equal(snapshot.capped, false);
    assert.equal(emptyAtlasSnapshot().people.length, 0);
    assert.equal(assembleAtlasSnapshot({ ...emptySlices(), persons: [person("x", "X", "Y")] }, { persons: true }, 0).capped, true);
  });
});

describe("graph helpers", () => {
  test("search finds names and exact FamilySearch IDs; default focus has ancestry", () => {
    const snapshot = fixture();
    assert.equal(searchPeople(snapshot, "abcd-123")[0]?.id, "ada");
    assert.deepEqual(searchPeople(snapshot, "john reed").map((row) => row.id), ["john", "john2"]);
    assert.equal(defaultFocusPersonId(snapshot), "zed", "the youngest person with the deepest ancestry");
    assert.equal(defaultFocusPersonId(emptyAtlasSnapshot()), null);
    assert.deepEqual(new Set(immediateFamilyIds(indexAtlas(snapshot), "ada")), new Set(["ada", "tom", "mary", "ben", "fred", "dora", "carl", "eve"]));
  });
});

describe("family views", () => {
  test("pedigree uses Ahnentafel slots, father first, gaps kept", () => {
    const tree = buildPedigreeTree(fixture(), "ada", 4);
    const at = (n: number) => tree.nodes.find((node) => node.ahnentafel === n)?.person?.id ?? null;
    assert.deepEqual([at(1), at(2), at(3), at(4), at(5), at(6)], ["ada", "tom", "mary", "john", "jane", null]);
    assert.equal(tree.nodes.length, 15);
    assert.deepEqual(tree.knownByGeneration, [1, 2, 2, 0]);
    assert.equal(tree.deepestGeneration, 2);
    const layout = layoutPedigree(tree);
    assert.equal(layout.nodes.length, 15, "one empty generation beyond the deepest is shown");
    assert.ok(layout.width > 0 && layout.height > 0);
    assert.equal(buildPedigreeTree(fixture(), "nobody", 4).nodes.length, 0);
  });

  test("pedigree collapse repeats the shared line, a cycle stops", () => {
    const snapshot = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [person("a", "A", "X"), person("b", "B", "X", { sex: "male" }), person("c", "C", "X", { sex: "female" }), person("g", "G", "X", { sex: "male" })],
      relationships: [["b", "a"], ["c", "a"], ["g", "b"], ["g", "c"], ["a", "g"]].map(([p, c], i) => ({ id: `r${i}`, type: "ParentChild" as const, person1: p, person2: c, childRelationType: null, reviewStatus: null, facts: [] })),
    }, {}, 0);
    const tree = buildPedigreeTree(snapshot, "a", 5);
    const g = tree.nodes.filter((node) => node.person?.id === "g");
    assert.equal(g.length, 2);
    assert.equal(g[1].repeated, true);
    const cyc = tree.nodes.filter((node) => node.cyclic);
    assert.ok(cyc.length >= 1 && cyc.every((node) => node.person?.id === "a"));
  });

  test("fan chart arcs, angles and colour lenses", () => {
    const fan = buildFanChartArcs(fixture(), "ada", 3, { lens: "proofStatus", span: 180 });
    assert.equal(fan.arcs.length, 7);
    const tom = fan.arcs.find((arc) => arc.person?.id === "tom")!;
    assert.deepEqual([tom.startAngle, tom.endAngle], [-90, 0]);
    assert.equal(tom.lens.key, "proof-conflicted");
    assert.ok(fan.legend.some((row) => row.key === "empty"));
    const region = buildFanChartArcs(fixture(), "ada", 2, { lens: "birthRegion" });
    assert.equal(region.arcs.find((arc) => arc.person?.id === "tom")?.lens.label, "England");
    assert.equal(region.arcs.find((arc) => arc.person?.id === "ada")?.lens.label, "United States");
    const gaps = buildFanChartArcs(fixture(), "ada", 3, { lens: "gapHeatmap" });
    assert.ok(gaps.legend.every((row) => row.count > 0));
    assert.equal(buildFanChartArcs(fixture(), "ada", 99).generations, 6);
    assert.equal(regionOfPlaceName("Springfield, Illinois, USA"), "United States");
    assert.match(sectorPath(0, 0, 10, 20, -90, 0), /^M.*A20 20 0 0 1.*A10 10 0 0 0.*Z$/);
    assert.equal((sectorPath(0, 0, 0, 20, -180, 180).match(/M/g) ?? []).length, 2);
  });

  test("descendancy groups children by spouse in birth order", () => {
    const tree = buildDescendancyTree(fixture(), "ada", 3);
    const families = tree.root!.families;
    assert.equal(families[0].spouse?.id, "ben");
    assert.equal(families[0].marriageYear, 1922);
    assert.deepEqual(families[0].children.map((child) => child.person.id), ["dora", "carl"]);
    assert.equal(families[1].spouse, null);
    assert.deepEqual(families[1].children.map((child) => child.person.id), ["eve"]);
    assert.equal(tree.totalDescendants, 4);
    const shallow = buildDescendancyTree(fixture(), "ada", 2);
    assert.equal(shallow.root!.families[0].children[1].truncated, true, "Carl's child lies beyond the limit");
  });

  test("family group sheet has parents, marriages, children and citations", () => {
    const sheet = buildFamilyGroupSheet(fixture(), "ada");
    assert.deepEqual(sheet.parents.map((row) => [row.role, row.person.id]), [["Father", "tom"], ["Mother", "mary"]]);
    assert.equal(sheet.families[0].marriage?.year, 1922);
    assert.equal(sheet.families[0].marriage?.place, "Boston, Massachusetts, United States");
    assert.deepEqual(sheet.families[0].children.map((row) => row.person.id), ["dora", "carl"]);
    assert.deepEqual(sheet.families[1].children.map((row) => row.person.id), ["eve"]);
    assert.deepEqual(sheet.siblings.map((row) => row.id), ["fred"]);
    assert.ok(sheet.citations.some((row) => row.citation.id === "c1" && row.supports.some((label) => label.startsWith("Census"))));
    assert.ok(sheet.citations.some((row) => row.citation.id === "c2"), "father's citation appears");
    assert.equal(buildFamilyGroupSheet(fixture(), null).focus, null);
  });
});

describe("timeline", () => {
  test("source gaps longer than ten years are detected at the edges and between sources", () => {
    assert.deepEqual(detectSourceGaps(1900, 1950, [1910]), [{ fromYear: 1910, toYear: 1950, years: 40 }]);
    assert.deepEqual(detectSourceGaps(1900, 1950, []), [{ fromYear: 1900, toYear: 1950, years: 50 }]);
    assert.deepEqual(detectSourceGaps(1900, 1915, [1905, 1912]), []);
  });

  test("comparative rows, estimated bounds and local context bands", () => {
    const timeline = buildComparativeTimeline(fixture(), ["ada", "tom", "zed", "mary2", "ada"], { currentYear: 2026 });
    assert.deepEqual(timeline.rows.map((row) => row.person.id), ["tom", "ada", "zed"]);
    const ada = timeline.rows.find((row) => row.person.id === "ada")!;
    assert.equal(ada.endEstimated, true);
    assert.ok(ada.events.some((mark) => mark.label === "Census" && mark.sourced));
    assert.ok(ada.gaps.length >= 1);
    const zed = timeline.rows.find((row) => row.person.id === "zed")!;
    assert.equal(zed.endYear, 2026);
    assert.deepEqual(timeline.undatedPeople.map((row) => row.id), ["mary2"]);
    assert.equal(timeline.contexts.find((row) => row.id === "h1")?.local, true);
    assert.ok(timeline.ticks.length > 3 && timeline.startYear <= 1865);
  });
});

describe("migration map", () => {
  test("geocoded stops become ordered arcs; the rest are summarised", () => {
    const map = buildMigrationMap(fixture());
    const tomArcs = map.arcs.filter((arc) => arc.personId === "tom");
    assert.deepEqual(tomArcs.map((arc) => [arc.fromPlaceId, arc.toPlaceId]), [["leeds", "boston"]]);
    assert.ok(map.ungeocoded.some((row) => row.name.startsWith("Unmapped Parish")));
    assert.equal(map.points[0].placeId, "boston");
    const windowed = buildMigrationMap(fixture(), { personIds: ["tom"], fromYear: 1890, toYear: 1950 });
    assert.equal(windowed.arcs.length, 0);
    assert.deepEqual(windowed.points.map((point) => point.placeId), ["boston"]);
    assert.deepEqual(projectLngLat(-180, 84), { x: 0, y: 0 });
    assert.equal(projectLngLat(180, -58).x, MAP_WIDTH);
    assert.equal(Math.round(projectLngLat(180, -58).y), MAP_HEIGHT);
    const europe = presetViewBox("europe");
    assert.ok(europe.width < MAP_WIDTH / 4 && europe.height > 0);
  });
});

describe("explorer lab", () => {
  test("evidence x-ray opens the conflicted source and shows competing claims", () => {
    const xray = buildEvidenceXRay(fixture());
    assert.equal(xray.sources[0].source.id, "s1");
    assert.equal(xray.selected?.source.id, "s1");
    assert.equal(xray.selected?.claimsByStatus.conflict, 1);
    assert.deepEqual(xray.selected?.competing.map((row) => [row.personId, row.claims.length]), [["tom", 2]]);
    assert.ok(xray.selected?.people.some((row) => row.person.id === "ada"), "people linked through cited events appear");
    assert.equal(buildEvidenceXRay(fixture(), "s2").selected?.source.id, "s2");
    assert.equal(buildEvidenceXRay(emptyAtlasSnapshot()).selected, null);
  });

  test("FAN club finds family, friends, associates and neighbours", () => {
    const network = buildFanClubNetwork(fixture(), "ada");
    const ring = (id: string) => network.nodes.find((node) => node.person.id === id)?.ring;
    assert.equal(ring("tom"), "family");
    assert.equal(ring("ben"), "family");
    assert.equal(ring("hank"), "associate");
    assert.equal(ring("gus"), "friend", "a recorded connection outranks a shared place");
    assert.ok(network.nodes.find((node) => node.person.id === "gus")!.reasons.some((reason) => reason.startsWith("Boston")));
    assert.ok(network.nodes.every((node) => node.radius > 0 && node.radius < 1));
    assert.equal(buildFanClubNetwork(fixture(), null).focus, null);
  });

  test("detective board clusters conflicts, duplicates and missing records", () => {
    const board = buildDetectiveBoard(fixture());
    assert.deepEqual(board.conflicts.map((row) => [row.personId, row.claims.length]), [["tom", 2]]);
    assert.ok(board.duplicates.some((row) => row.connectionId === "k1"));
    assert.ok(board.duplicates.some((row) => row.state === "suggested" && new Set([row.a.id, row.b.id]).has("john2")));
    assert.equal(board.missing.some((row) => row.person.id === "zed"), false, "living people are not triage targets");
    assert.ok(board.missing.find((row) => row.person.id === "fred")?.gaps.includes("Census"));
  });

  test("place time-machine includes places within, and only the chosen window", () => {
    const machine = buildPlaceTimeMachine(fixture(), "mass", 1920, 1920);
    assert.deepEqual(machine.window, { start: 1920, end: 1929 });
    assert.deepEqual(machine.events.map((row) => row.event.id), ["e-marriage"]);
    assert.deepEqual(new Set(machine.people.map((row) => row.person.id)), new Set(["ada", "ben", "hank"]));
    assert.deepEqual(machine.contexts.map((row) => row.id), ["h1"]);
    assert.ok(machine.decades.length > 2 && machine.range!.minYear <= 1895);
    assert.equal(buildPlaceTimeMachine(fixture(), "nowhere", 1900, 1910).place, null);
    assert.equal(placeOptions(fixture())[0].placeId, "boston");
  });
});
