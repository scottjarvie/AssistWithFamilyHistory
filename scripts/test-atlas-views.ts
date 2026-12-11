import { buildOriginsReport } from "../lib/atlas/origins";
/**
 * Visual Atlas engine tests: server-boundary projections, bounded paging, and
 * every pure view builder over one invented family. No real people or places
 * from any vault appear here.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  assembleAtlasSnapshot,
  atlasSnapshotByteSize,
  collectPages,
  deriveProofState,
  emptyAtlasSnapshot,
  projectCitation,
  projectConnection,
  projectContext,
  projectEvent,
  projectPersonBase,
  projectPlace,
  projectSource,
  type PersonInput,
} from "../lib/atlas/snapshot";
import { ATLAS_CAPS, ATLAS_MAX_ARRAY_LENGTH, ATLAS_MAX_SNAPSHOT_BYTES } from "../lib/atlas/types";
import { defaultFocusPersonId, immediateFamilyIds, indexAtlas, lifespanLabel, searchPeople } from "../lib/atlas/graph";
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
import {
  buildDecadeHistogramBuckets,
  buildDetectiveBoard,
  buildEvidenceXRay,
  buildFanClubNetwork,
  buildPlaceTimeMachine,
  placeOptions,
} from "../lib/atlas/research";
import { sectorPath } from "../lib/atlas/geometry";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

describe("server-boundary projections", () => {
  test("person projection keeps only the allowlist; notes, storage and provider fields never pass", () => {
    const raw = {
      _id: "p1", fsId: "KWCJ-RN4", name: { given: "Invented", surname: "Person", nickname: "secret-nick" },
      sex: "female", living: false, livingStatusUnknown: true, researchStatus: "basic",
      birth: { date: { original: "abt 1843" }, place: { original: "Invented Town", placeId: "pl1" } },
      notes: "PRIVATE-NOTE", tags: ["PRIVATE-TAG"], storageId: "STORAGE-ID", searchText: "SEARCH-TEXT",
      spellingVariants: [{ variant: "Persson", note: "VARIANT-PRIVATE-NOTE" }, { variant: "persson", note: "DUP-NOTE" }],
      creationProvenance: { evidenceStatus: "unsourced", actorId: "ACTOR-ID", operationId: "OP-ID" },
      proofLevel: "proof_ready",
    } as unknown as PersonInput;
    const projected = projectPersonBase(raw);
    const json = JSON.stringify(projected);
    for (const secret of ["PRIVATE-NOTE", "PRIVATE-TAG", "STORAGE-ID", "SEARCH-TEXT", "ACTOR-ID", "OP-ID", "secret-nick", "VARIANT-PRIVATE-NOTE", "DUP-NOTE"]) assert.ok(!json.includes(secret), secret);
    assert.deepEqual(projected.spellingVariants, ["Persson"]);
    assert.deepEqual(Object.keys(projected).sort(), [
      "alternateNames", "birthDate", "birthPlaceId", "birthPlaceName", "birthYear", "deathDate", "deathPlaceId", "deathPlaceName",
      "deathYear", "evidenceStatus", "fsId", "given", "id", "living", "livingStatusUnknown", "proofLevel", "researchStatus", "sex", "spellingVariants", "surname",
    ]);
    assert.equal(projected.birthYear, 1843);
    assert.equal(projected.living, true, "unknown living status stays behind the living gate");
    assert.equal(projected.livingStatusUnknown, true, "unknown status is preserved for display");
    assert.equal(projected.proofLevel, "proof_ready");
    // Unrecognized or padded proofLevel strings (including "unproven" and " audited ") are rejected.
    assert.equal(projectPersonBase({ ...raw, proofLevel: "unproven" } as unknown as PersonInput).proofLevel, null);
    assert.equal(projectPersonBase({ ...raw, proofLevel: "Proven by GPS" } as unknown as PersonInput).proofLevel, null);
    assert.equal(projectPersonBase({ ...raw, proofLevel: " audited " } as unknown as PersonInput).proofLevel, null);
    // Out-of-range and fractional numeric years are dropped at projection.
    const badYear = projectPersonBase({ ...raw, birth: { date: { year: -1e20 } }, death: { date: { year: 1e30 } } } as unknown as PersonInput);
    assert.equal(badYear.birthYear, null);
    assert.equal(badYear.deathYear, null);
    assert.equal(projectPersonBase({ ...raw, birth: { date: { year: 2200.9, original: "2200.9" } }, death: { date: { year: -5000.9, original: "-5000.9" } } } as unknown as PersonInput).birthYear, null);
    assert.equal(projectPersonBase({ ...raw, birth: { date: { year: 1843.5, original: "1843.5" } } } as unknown as PersonInput).birthYear, null);
    assert.equal(projectPersonBase({ ...raw, birth: { date: { original: "2200.9" } } } as unknown as PersonInput).birthYear, null);
    assert.equal(projectPersonBase({ ...raw, birth: { date: { original: "Born in 1843." } } } as unknown as PersonInput).birthYear, 1843);
    assert.equal(projectContext({ _id: "ctx", title: "Bad", topic: "war", timePeriod: { startYear: -1e20, endYear: 1900 } }), null);
    assert.equal(projectContext({ _id: "ctx2", title: "Frac", topic: "war", timePeriod: { startYear: 1850, endYear: 2200.9 } }), null);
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

  test("collectPages reports truncation only when active rows exist beyond the cap", async () => {
    const pages = (total: number, size: number) => async (cursor: string | null) => {
      const start = cursor ? Number(cursor) : 0;
      const rows = Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, i) => start + i);
      return { rows, continueCursor: String(start + rows.length), isDone: start + rows.length >= total };
    };
    assert.deepEqual(await collectPages(pages(10, 4), 20).then((r) => [r.rows.length, r.capped, r.scanIncomplete]), [10, false, false]);
    assert.deepEqual(await collectPages(pages(30, 4), 20).then((r) => [r.rows.length, r.capped, r.scanIncomplete]), [20, true, false]);
    assert.deepEqual(await collectPages(pages(20, 4), 20).then((r) => [r.rows.length, r.capped, r.scanIncomplete]), [20, false, false]);
    assert.deepEqual(await collectPages(pages(21, 5), 20).then((r) => [r.rows.length, r.capped, r.scanIncomplete]), [20, true, false]);
    // Trailing archived-only pages return empty arrays before isDone=true; must NOT report capped.
    let call = 0;
    const archivedTail = await collectPages(async () => {
      call += 1;
      if (call === 1) return { rows: [1, 2, 3], continueCursor: "c1", isDone: false };
      if (call === 2) return { rows: [], continueCursor: "c2", isDone: false };
      return { rows: [], continueCursor: "c3", isDone: true };
    }, 3);
    assert.deepEqual(archivedTail, { rows: [1, 2, 3], capped: false, scanIncomplete: false });
    // Stopping due to maxCalls sets scanIncomplete=true.
    let neverDoneCall = 0;
    const incomplete = await collectPages(async () => ({ rows: [], continueCursor: `c${++neverDoneCall}`, isDone: false }), 3, 2);
    assert.equal(incomplete.capped, true);
    assert.equal(incomplete.scanIncomplete, true);
  });

  test("proof state follows the exact four-rung ladder and keeps conflicts visible", () => {
    const base = { proofLevel: null, researchStatus: "basic", evidenceStatus: null, accepted: 0, candidate: 0, conflict: 0, linkedSources: 0 };
    assert.equal(deriveProofState(base), "unsourced");
    assert.equal(deriveProofState({ ...base, candidate: 2 }), "harvested");
    assert.equal(deriveProofState({ ...base, candidate: 2, proofLevel: "audited" }), "audited", "explicit audited rung matches Gap Radar even with candidate claims");
    assert.equal(deriveProofState({ ...base, candidate: 2, proofLevel: "proof_ready" }), "harvested", "candidate-only never promotes to proof_ready");
    assert.equal(deriveProofState({ ...base, candidate: 2, proofLevel: "accepted" }), "harvested");
    assert.equal(deriveProofState({ ...base, linkedSources: 1 }), "harvested");
    assert.equal(deriveProofState({ ...base, accepted: 1, researchStatus: "complete" }), "accepted", "never fabricates audited or proof_ready");
    assert.equal(deriveProofState({ ...base, proofLevel: "audited" }), "audited");
    assert.equal(deriveProofState({ ...base, proofLevel: "proof_ready", accepted: 1 }), "proof_ready");
    assert.equal(deriveProofState({ ...base, proofLevel: "proof_ready" }), "unsourced", "proof_ready without evidence does not overstate");
    assert.equal(deriveProofState({ ...base, proofLevel: "proof_ready", accepted: 1, conflict: 1 }), "conflicted", "open conflicts always stay visible");
    assert.equal(deriveProofState({ ...base, proofLevel: "accepted", accepted: 1, knownConflict: true }), "conflicted", "pre-trim conflict stays visible");
  });

  test("assembly drops all dangling endpoints and enforces the Convex value byte ceiling", () => {
    const snapshot = fixture();
    assert.equal(snapshot.relationships.some((row) => row.id === "orphan"), false);
    assert.equal(snapshot.personEvents.some((row) => row.personId === "ghost"), false);
    assert.equal(snapshot.citations.some((row) => row.id === "c-orphan"), false);
    const tom = snapshot.people.find((row) => row.id === "tom")!;
    assert.deepEqual([tom.sourceCount, tom.claimCount, tom.conflictCount, tom.proofState], [2, 2, 1, "conflicted"]);
    const ada = snapshot.people.find((row) => row.id === "ada")!;
    assert.equal(ada.sourceCount, 1, "census citation on Ada's primary event counts");
    assert.equal(snapshot.people.find((row) => row.id === "john")!.proofState, "accepted");
    assert.equal(snapshot.capped, false);
    assert.equal(emptyAtlasSnapshot().people.length, 0);
    assert.equal(assembleAtlasSnapshot({ ...emptySlices(), persons: [person("x", "X", "Y")] }, { persons: true }, 0).capped, true);

    // Dangling citation link target, claim missing citation, and connection to unloaded record are dropped.
    const pruned = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [person("p1", "A", "B")],
      sources: [{ id: "s1", title: "S", type: "census", repository: null, recordDate: null, recordYear: null, startYear: null, endYear: null, recordPlaceId: null }],
      citations: [{ id: "c1", sourceId: "s1", page: null, confidence: "high", isEvidence: true, conflictsWith: ["archived-cit"] }],
      citationLinks: [
        { citationId: "c1", targetType: "event", targetId: "archived-event" },
        { citationId: "c1", targetType: "person", targetId: "p1" },
      ],
      sourceFacts: [
        { id: "f-bad", personId: "p1", sourceId: "s1", citationId: "archived-cit", factType: "birth", label: "Birth", value: "1850", date: "1850", year: 1850, place: null, confidence: "high", status: "accepted" },
      ],
      connections: [
        { id: "k-bad", fromKind: "person", fromId: "p1", toKind: "event", toId: "archived-event", relation: "related", state: "accepted" },
      ],
    }, {}, 0);
    assert.equal(pruned.citationLinks.length, 1);
    assert.equal(pruned.claims.length, 0);
    assert.equal(pruned.connections.length, 0);
    assert.deepEqual(pruned.citations[0].conflictsWith, []);

    // Every configured cap stays strictly below Convex's 8,192 array element limit.
    for (const [table, cap] of Object.entries(ATLAS_CAPS)) {
      assert.ok(cap <= ATLAS_MAX_ARRAY_LENGTH && cap < 8192, `${table} cap ${cap} must stay under 8192`);
    }

    // Oversized synthetic vault enforces BOTH array-length (< 8192) and Convex byte (< 10 MiB) ceilings,
    // preserves known conflicts after trimming, and never marks dangling-only tables as byteTrimmed.
    const densePeople = Array.from({ length: 1500 }, (_, i) =>
      person(`p${i}`, `Given${i} ${"A".repeat(40)}`, `Surname${i} ${"B".repeat(40)}`, {
        birthYear: 1850 + (i % 100),
        birthPlaceName: `Place ${i}, ${"County ".repeat(15)}`,
      }),
    );
    const denseSources = Array.from({ length: 4000 }, (_, i) => ({
      id: `s${i}`, title: `Source ${i} ${"T".repeat(160)}`, type: "census", repository: "Archive".repeat(12),
      recordDate: "1880", recordYear: 1880, startYear: 1880, endYear: 1880, recordPlaceId: null,
    }));
    const denseCitations = Array.from({ length: 6000 }, (_, i) => ({
      id: `c${i}`, sourceId: `s${i % 4000}`, page: `Page ${i} ${"P".repeat(50)}`, confidence: "high" as const, isEvidence: true, conflictsWith: [],
    }));
    const denseClaims = Array.from({ length: 7500 }, (_, i) => ({
      id: `f${i}`, personId: i === 7499 ? "p0" : `p${i % 1500}`, sourceId: `s${i % 4000}`, citationId: `c${i % 6000}`,
      factType: "residence", label: "Residence claim", value: `Value ${i} ${"V".repeat(150)}`,
      date: "1880", year: 1880, place: `Town ${"N".repeat(100)}`, confidence: "high" as const,
      status: i === 7499 ? ("conflict" as const) : ("accepted" as const),
    }));
    const denseEvents = Array.from({ length: 9000 }, (_, i) => ({
      id: `e${i}`, type: "residence", label: "Residence", year: 1880, date: "1880", endYear: null,
      placeId: null, placeName: `Place ${"P".repeat(100)}`, description: `Desc ${"D".repeat(180)}`,
    }));
    const densePersonEvents = Array.from({ length: 12000 }, (_, i) => ({
      personId: `p${i % 1500}`, eventId: `e${i % 9000}`, role: "primary" as const,
    }));
    const densePlaces = Array.from({ length: 4000 }, (_, i) => ({
      id: `pl${i}`, name: `Place ${i} ${"L".repeat(80)}`, fullName: `Full Place ${i}, ${"Region ".repeat(24)}`,
      type: "city", latitude: 40, longitude: -70, parentId: null,
    }));
    const denseCitationLinks = Array.from({ length: 8000 }, (_, i) => ({
      citationId: `c${i % 6000}`, targetType: "person" as const, targetId: `p${i % 1500}`,
    }));
    const denseSlices = {
      ...emptySlices(),
      persons: densePeople,
      places: densePlaces,
      sources: denseSources,
      citations: denseCitations,
      citationLinks: denseCitationLinks,
      sourceFacts: denseClaims,
      events: denseEvents,
      personEvents: densePersonEvents,
      // Dangling-only connection must not trigger byteTrimmed on connections.
      connections: [{ id: "k-dangling", fromKind: "person" as const, fromId: "missing", toKind: "person" as const, toId: "p0", relation: "related", state: "accepted" as const }],
    };
    const bounded = assembleAtlasSnapshot(denseSlices, {}, 0);
    assert.ok(atlasSnapshotByteSize(bounded) <= ATLAS_MAX_SNAPSHOT_BYTES, "assembled snapshot stays under 10 MiB Convex value budget");
    assert.ok(bounded.events.length <= ATLAS_MAX_ARRAY_LENGTH);
    assert.ok(bounded.personEvents.length <= ATLAS_MAX_ARRAY_LENGTH);
    assert.equal(bounded.capped, true);
    assert.equal(bounded.limits.connections.byteTrimmed, undefined, "dangling-only table is not falsely marked byteTrimmed");
    assert.equal(bounded.people.find((p) => p.id === "p0")?.proofState, "conflicted", "trimming never downgrades a known open conflict");
    assert.ok(Object.values(bounded.limits).some((limit) => limit.byteTrimmed === true));
    // Even if an aggressive byte budget drops every claim, p0 remains conflicted and a candidate-only
    // person with a linked source + recorded proof_ready stays harvested (never rises to proof_ready).
    const candSlices = {
      ...denseSlices,
      persons: [
        person("cand1", "Cand", "Only", { proofLevel: "proof_ready", alternateNames: Array.from({ length: 8300 }, (_, i) => `Alt ${i}`) }),
        ...densePeople.slice(0, 1499),
      ],
      citationLinks: [{ citationId: "c0", targetType: "person" as const, targetId: "cand1" }, ...denseCitationLinks.slice(1)],
      sourceFacts: [
        { id: "f-cand1", personId: "cand1", sourceId: "s0", citationId: "c0", factType: "birth", label: "Birth", value: "1880", date: "1880", year: 1880, place: null, confidence: "medium" as const, status: "candidate" as const },
        ...denseClaims.slice(1),
      ],
    };
    const clampedDirect = assembleAtlasSnapshot(candSlices, {}, 0, { maxBytes: 50_000_000, maxArrayLength: 10000 });
    assert.ok(atlasSnapshotByteSize(clampedDirect) <= ATLAS_MAX_SNAPSHOT_BYTES, "maxBytes option cannot exceed 10 MiB hard ceiling");
    assert.equal(clampedDirect.people.find((p) => p.id === "cand1")?.alternateNames.length, 6, "nested alternateNames stay bounded");
    const nanClamped = assembleAtlasSnapshot(candSlices, {}, 0, { maxBytes: Number.NaN, maxArrayLength: Number.NaN });
    assert.ok(atlasSnapshotByteSize(nanClamped) <= ATLAS_MAX_SNAPSHOT_BYTES, "NaN maxBytes falls back to hard ceiling");
    assert.ok(nanClamped.events.length <= ATLAS_MAX_ARRAY_LENGTH && nanClamped.personEvents.length <= ATLAS_MAX_ARRAY_LENGTH, "NaN maxArrayLength falls back to hard array cap");

    const tightlyTrimmed = assembleAtlasSnapshot(candSlices, {}, 0, { maxBytes: 1_500_000 });
    assert.ok(atlasSnapshotByteSize(tightlyTrimmed) <= 1_500_000);
    assert.equal(tightlyTrimmed.claims.length, 0);
    assert.equal(tightlyTrimmed.people.find((p) => p.id === "p0")?.proofState, "conflicted");
    assert.equal(tightlyTrimmed.people.find((p) => p.id === "cand1")?.proofState, "harvested", "candidate-only stays harvested even after claims are trimmed");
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
    assert.equal(regionOfPlaceName("Constructor"), "Constructor", "prototype property names never crash region lookup");
    assert.equal(regionOfPlaceName("__proto__"), "__proto__");
    assert.match(sectorPath(0, 0, 10, 20, -90, 0), /^M.*A20 20 0 0 1.*A10 10 0 0 0.*Z$/);
    assert.equal((sectorPath(0, 0, 0, 20, -180, 180).match(/M/g) ?? []).length, 2);
  });

  test("proposed relationships stay out by default and appear labeled when includeProposed is enabled", () => {
    const snapshot = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [
        person("child", "Child", "One", { birthYear: 1960 }),
        person("proposedDad", "Proposed", "Dad", { sex: "male", birthYear: 1930 }),
        person("acceptedMom", "Accepted", "Mom", { sex: "female", birthYear: 1932 }),
      ],
      relationships: [
        { id: "r-prop", type: "ParentChild", person1: "proposedDad", person2: "child", childRelationType: null, reviewStatus: "proposed", facts: [] },
        { id: "r-acc", type: "ParentChild", person1: "acceptedMom", person2: "child", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r-couple", type: "Couple", person1: "proposedDad", person2: "acceptedMom", childRelationType: null, reviewStatus: "proposed", facts: [] },
      ],
      events: [
        { id: "e-wed", type: "marriage", label: "Marriage", year: 1955, date: "1955", endYear: null, placeId: null, placeName: "Boise, Idaho", description: null },
      ],
      personEvents: [
        { personId: "proposedDad", eventId: "e-wed", role: "primary" },
        { personId: "acceptedMom", eventId: "e-wed", role: "primary" },
      ],
    }, {}, 0);
    const ped = buildPedigreeTree(snapshot, "child", 2);
    assert.equal(ped.nodes.find((n) => n.ahnentafel === 2)?.person, null, "proposed father does not occupy established slot");
    assert.equal(ped.nodes.find((n) => n.ahnentafel === 3)?.person?.id, "acceptedMom");
    const sheet = buildFamilyGroupSheet(snapshot, "child");
    assert.deepEqual(sheet.parents.map((p) => [p.role, p.person.id]), [["Mother", "acceptedMom"]]);
    assert.deepEqual(sheet.proposedRelatives.parents.map((p) => p.id), ["proposedDad"]);

    // Opting in shows proposed links clearly labeled across Pedigree, Fan Chart, Descendancy, and Family Group Sheet.
    const pedProposed = buildPedigreeTree(snapshot, "child", 2, { includeProposed: true });
    assert.equal(pedProposed.nodes.find((n) => n.ahnentafel === 2)?.person?.id, "proposedDad");
    assert.equal(pedProposed.nodes.find((n) => n.ahnentafel === 2)?.edgeProposed, true);
    assert.equal(pedProposed.nodes.find((n) => n.ahnentafel === 3)?.edgeProposed, false);
    const fanProposed = buildFanChartArcs(snapshot, "child", 2, { includeProposed: true });
    assert.equal(fanProposed.arcs.find((a) => a.person?.id === "proposedDad")?.edgeProposed, true);
    const descProposed = buildDescendancyTree(snapshot, "proposedDad", 2, { includeProposed: true });
    assert.equal(descProposed.totalDescendants, 1);
    assert.equal(descProposed.root!.families[0].spouseProposed, true);
    assert.equal(descProposed.root!.families[0].children[0].edgeProposed, true);
    const sheetProposed = buildFamilyGroupSheet(snapshot, "proposedDad", { includeProposed: true });
    assert.equal(sheetProposed.includesProposed, true);
    assert.equal(sheetProposed.families[0].spouseProposed, true);
    assert.equal(sheetProposed.families[0].marriage?.year, 1955, "falls back to shared marriage event when relationship facts are absent");
    assert.equal(sheetProposed.families[0].marriage?.place, "Boise, Idaho");
  });

  test("Atlas includes AI-accepted parent and spouse links by default", () => {
    const snapshot = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [person("child", "Child", "One"), person("parent", "Parent", "One"), person("partner", "Partner", "One")],
      relationships: [
        { id: "r-parent", type: "ParentChild", person1: "parent", person2: "child", childRelationType: null, reviewStatus: "ai_accepted", facts: [] },
        { id: "r-partner", type: "Couple", person1: "parent", person2: "partner", childRelationType: null, reviewStatus: "ai_accepted", facts: [] },
      ],
    }, {}, 0);
    const index = indexAtlas(snapshot);
    assert.deepEqual(index.parents.get("child"), ["parent"]);
    assert.equal(index.spouses.get("parent")?.[0]?.spouseId, "partner");
    assert.equal(index.spouses.get("parent")?.[0]?.proposed, false);
  });

  test("proposed parent never displaces accepted parent, co-parent proposed links stay labeled, and marriage fallback requires primary roles", () => {
    const snap = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [
        person("child", "Child", "One", { birthYear: 1925 }),
        person("zed", "Zed", "Accepted", { sex: "male", birthYear: 1895 }),
        person("a", "Aaron", "Proposed", { sex: "male", birthYear: 1894 }),
        person("mom", "Mary", "Spouse", { sex: "female", birthYear: 1898 }),
      ],
      relationships: [
        { id: "r-zed", type: "ParentChild", person1: "zed", person2: "child", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r-a", type: "ParentChild", person1: "a", person2: "child", childRelationType: null, reviewStatus: "proposed", facts: [] },
        { id: "r-mom", type: "ParentChild", person1: "mom", person2: "child", childRelationType: null, reviewStatus: "proposed", facts: [] },
        { id: "r-couple", type: "Couple", person1: "zed", person2: "mom", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
      events: [
        { id: "e-other-wed", type: "marriage", label: "Marriage", year: 1905, date: "1905", endYear: null, placeId: null, placeName: "Wrong Town", description: null },
        { id: "e-real-wed", type: "marriage", label: "Marriage", year: 1920, date: "1920", endYear: null, placeId: null, placeName: "Right Town", description: null },
      ],
      personEvents: [
        { personId: "zed", eventId: "e-other-wed", role: "primary" },
        { personId: "mom", eventId: "e-other-wed", role: "witness" },
        { personId: "zed", eventId: "e-real-wed", role: "primary" },
        { personId: "mom", eventId: "e-real-wed", role: "primary" },
      ],
    }, {}, 0);

    // Accepted father `zed` is never displaced by proposed father `a` (even though "a" < "zed").
    const ped = buildPedigreeTree(snap, "child", 2, { includeProposed: true });
    assert.equal(ped.nodes.find((n) => n.ahnentafel === 2)?.person?.id, "zed");
    assert.equal(ped.nodes.find((n) => n.ahnentafel === 2)?.edgeProposed, false);
    assert.equal(ped.nodes.find((n) => n.ahnentafel === 3)?.person?.id, "mom");
    assert.equal(ped.nodes.find((n) => n.ahnentafel === 3)?.edgeProposed, true);
    const fan = buildFanChartArcs(snap, "child", 2, { includeProposed: true });
    assert.equal(fan.arcs.find((arc) => arc.ahnentafel === 2)?.person?.id, "zed");
    assert.equal(fan.arcs.find((arc) => arc.ahnentafel === 2)?.edgeProposed, false);

    // Without mother, proposed competing father `a` still must not displace accepted `zed` or take Mother slot.
    const noMomSnap = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [
        person("child", "Child", "One", { birthYear: 1925 }),
        person("zed", "Zed", "Accepted", { sex: "male", birthYear: 1895 }),
        person("a", "Aaron", "Proposed", { sex: "male", birthYear: 1894 }),
      ],
      relationships: [
        { id: "r-zed", type: "ParentChild", person1: "zed", person2: "child", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r-a", type: "ParentChild", person1: "a", person2: "child", childRelationType: null, reviewStatus: "proposed", facts: [] },
      ],
    }, {}, 0);
    const pedNoMom = buildPedigreeTree(noMomSnap, "child", 2, { includeProposed: true });
    assert.equal(pedNoMom.nodes.find((n) => n.ahnentafel === 2)?.person?.id, "zed");
    assert.equal(pedNoMom.nodes.find((n) => n.ahnentafel === 3)?.person, null);

    // Proposed co-parent link (`mom > child`) stays marked proposed in both Descendancy and Family Group Sheet.
    const desc = buildDescendancyTree(snap, "zed", 2, { includeProposed: true });
    assert.equal(desc.root!.families[0].spouse?.id, "mom");
    assert.equal(desc.root!.families[0].marriageYear, 1920, "ignores witness marriage event in Descendancy");
    assert.equal(desc.root!.families[0].children[0].person.id, "child");
    assert.equal(desc.root!.families[0].children[0].edgeProposed, true);

    const sheet = buildFamilyGroupSheet(snap, "zed", { includeProposed: true });
    assert.equal(sheet.families[0].spouse?.person.id, "mom");
    assert.equal(sheet.families[0].marriage?.year, 1920, "ignores 1905 wedding where spouse was witness");
    assert.equal(sheet.families[0].marriage?.place, "Right Town");
    assert.equal(sheet.families[0].children[0].person.id, "child");
    assert.equal(sheet.families[0].children[0].proposed, true);

    // Accepted unknown-sex parent must not displace a legacy recorded father/mother by sex.
    const mixedEstablished = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [
        person("child", "Child", "One", { birthYear: 1925 }),
        person("u", "Unknown", "Parent", { sex: "unknown", birthYear: 1895 }),
        person("dad", "Legacy", "Dad", { sex: "male", birthYear: 1894 }),
        person("mom", "Legacy", "Mom", { sex: "female", birthYear: 1897 }),
      ],
      relationships: [
        { id: "r-u", type: "ParentChild", person1: "u", person2: "child", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r-dad", type: "ParentChild", person1: "dad", person2: "child", childRelationType: null, reviewStatus: null, facts: [] },
      ],
    }, {}, 0);
    const pedMixed = buildPedigreeTree(mixedEstablished, "child", 2);
    assert.equal(pedMixed.nodes.find((n) => n.ahnentafel === 2)?.person?.id, "dad");
    assert.equal(pedMixed.nodes.find((n) => n.ahnentafel === 3)?.person?.id, "u");

    const mixedWithMom = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [
        person("child", "Child", "One", { birthYear: 1925 }),
        person("u", "Unknown", "Parent", { sex: "unknown", birthYear: 1895 }),
        person("dad", "Legacy", "Dad", { sex: "male", birthYear: 1894 }),
        person("mom", "Legacy", "Mom", { sex: "female", birthYear: 1897 }),
      ],
      relationships: [
        { id: "r-u", type: "ParentChild", person1: "u", person2: "child", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r-dad", type: "ParentChild", person1: "dad", person2: "child", childRelationType: null, reviewStatus: null, facts: [] },
        { id: "r-mom", type: "ParentChild", person1: "mom", person2: "child", childRelationType: null, reviewStatus: null, facts: [] },
      ],
    }, {}, 0);
    const pedMixedMom = buildPedigreeTree(mixedWithMom, "child", 2);
    assert.equal(pedMixedMom.nodes.find((n) => n.ahnentafel === 2)?.person?.id, "dad");
    assert.equal(pedMixedMom.nodes.find((n) => n.ahnentafel === 3)?.person?.id, "mom");
  });

  test("descendancy groups children by spouse, excludes anchor from cycles, and expands shallower shared paths", () => {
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

    // Two-person cycle A -> B -> A must NOT count A as its own descendant.
    const cyclicSnap = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [person("a", "A", "X"), person("b", "B", "X")],
      relationships: [
        { id: "r1", type: "ParentChild", person1: "a", person2: "b", childRelationType: null, reviewStatus: null, facts: [] },
        { id: "r2", type: "ParentChild", person1: "b", person2: "a", childRelationType: null, reviewStatus: null, facts: [] },
      ],
    }, {}, 0);
    const cyc = buildDescendancyTree(cyclicSnap, "a", 4);
    assert.equal(cyc.totalDescendants, 1);
    assert.equal(cyc.deepestGeneration, 1);
    assert.equal(cyc.root!.families[0].children[0].families[0].children[0].cyclic, true);

    // Shared descendant reached at gen limit via older sibling B->X->Shared, then at gen 2 via C->Shared->Leaf.
    const diamondSnap = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [
        person("anc", "Anchor", "X", { birthYear: 1800 }),
        person("b", "B", "X", { birthYear: 1820 }),
        person("c", "C", "X", { birthYear: 1825 }),
        person("x", "X", "X", { birthYear: 1845 }),
        person("shared", "Shared", "X", { birthYear: 1870 }),
        person("leaf", "Leaf", "X", { birthYear: 1895 }),
      ],
      relationships: [["anc", "b"], ["anc", "c"], ["b", "x"], ["x", "shared"], ["c", "shared"], ["shared", "leaf"]].map(([p, ch], i) => ({
        id: `d${i}`, type: "ParentChild" as const, person1: p, person2: ch, childRelationType: null, reviewStatus: null, facts: [],
      })),
    }, {}, 0);
    const diamond = buildDescendancyTree(diamondSnap, "anc", 4);
    assert.equal(diamond.totalDescendants, 5, "unique descendants include Leaf expanded on shallower path");
    const cNode = diamond.root!.families[0].children.find((n) => n.person.id === "c")!;
    const sharedUnderC = cNode.families[0].children.find((n) => n.person.id === "shared")!;
    assert.equal(sharedUnderC.repeated, false);
    assert.deepEqual(sharedUnderC.families[0].children.map((n) => n.person.id), ["leaf"]);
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

  test("timeline ignores candidate/conflict claims for gaps, flags vital conflicts, and bounds extreme ticks", () => {
    const snap = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [
        person("p1", "Cand", "Only", { birthYear: 1850, deathYear: 1900 }),
        person("p2", "Conflict", "Vital", { living: true, birthYear: 1920, deathYear: 1980 }),
        person("p3", "Unknown", "Status", { living: true, livingStatusUnknown: true, birthYear: 1900 }),
      ],
      sources: [{ id: "s1", title: "S", type: "census", repository: null, recordDate: "1875", recordYear: 1875, startYear: null, endYear: null, recordPlaceId: null }],
      citations: [{ id: "c1", sourceId: "s1", page: null, confidence: "medium", isEvidence: true, conflictsWith: [] }],
      sourceFacts: [
        { id: "f1", personId: "p1", sourceId: "s1", citationId: "c1", factType: "residence", label: "Res", value: "1875", date: "1875", year: 1875, place: null, confidence: "medium", status: "candidate" },
        { id: "f2", personId: "p1", sourceId: "s1", citationId: "c1", factType: "residence", label: "Res", value: "1885", date: "1885", year: 1885, place: null, confidence: "medium", status: "conflict" },
      ],
    }, {}, 0);
    const tl = buildComparativeTimeline(snap, ["p1", "p2", "p3"], { currentYear: 2026 });
    const p1 = tl.rows.find((r) => r.person.id === "p1")!;
    assert.deepEqual(p1.sourcedYears, [], "candidate and conflict claims never close source gaps");
    assert.deepEqual(p1.candidateYears, [1875, 1885]);
    assert.deepEqual(p1.gaps, [{ fromYear: 1850, toYear: 1900, years: 50 }]);
    const p2 = tl.rows.find((r) => r.person.id === "p2")!;
    assert.equal(p2.vitalConflict, true);
    assert.match(lifespanLabel(p2.person), /living flag conflict/);
    const p3 = tl.rows.find((r) => r.person.id === "p3")!;
    assert.match(lifespanLabel(p3.person), /status unknown/);

    // Direct extreme span still terminates with bounded ticks.
    const extreme = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [person("e1", "Old", "One", { birthYear: -5000, deathYear: 2000 })],
    }, {}, 0);
    const extremeTl = buildComparativeTimeline(extreme, ["e1"], { currentYear: 2026 });
    assert.ok(extremeTl.ticks.length <= 25 && extremeTl.ticks.length > 0);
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

    // Primary birth/death events populate stops when person.birth/death place fields are empty.
    const eventOnlyBirth = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [person("p1", "Event", "Birth", { birthYear: 1875 })],
      events: [
        { id: "e-b", type: "birth", label: "Birth", year: 1875, date: "1875", endYear: null, placeId: null, placeName: "Logan, Utah", description: null },
      ],
      personEvents: [{ personId: "p1", eventId: "e-b", role: "primary" }],
    }, {}, 0);
    const eventMap = buildMigrationMap(eventOnlyBirth, { personIds: ["p1"] });
    assert.equal(eventMap.peopleWithStops, 1);
    assert.deepEqual(eventMap.ungeocoded.map((row) => row.name), ["Logan, Utah"]);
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
    const peopleCapped = assembleAtlasSnapshot({ ...emptySlices(), persons: [person("p1", "A", "B")] }, { persons: true }, 0);
    assert.equal(buildEvidenceXRay(peopleCapped).evidenceIncomplete, true, "people or events cap marks X-Ray evidence incomplete");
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
    // Wide date spans stay bounded to <= 60 histogram bars.
    const buckets = buildDecadeHistogramBuckets([{ decade: -4000, count: 1 }, { decade: 2000, count: 3 }], -4000, 2000);
    assert.ok(buckets.length <= 60 && buckets.length > 0);
    assert.equal(buckets.reduce((sum, b) => sum + b.count, 0), 4);
    // Imported text-only places populate Place Time-Machine even without catalogued placeIds.
    const textOnly = assembleAtlasSnapshot({
      ...emptySlices(),
      persons: [person("t1", "Text", "Ancestor", { birthYear: 1882, birthPlaceName: "Salt Lake City, Utah" })],
    }, {}, 0);
    const textOpts = placeOptions(textOnly);
    assert.equal(textOpts.length, 1);
    assert.equal(textOpts[0].catalogued, false);
    const textMachine = buildPlaceTimeMachine(textOnly, textOpts[0].placeId, 1880, 1880);
    assert.equal(textMachine.place?.catalogued, false);
    assert.equal(textMachine.people.length, 1);
  });
});

test("Atlas projects deceased candidate PIDs and clusters linked spelling variants outside the FAN ring", () => {
  const candidate = (overrides: Partial<PersonInput>): PersonInput => ({
    _id: "spelling-a", name: { given: "Ada", surname: "Bargery", inferred: true }, sex: "unknown",
    living: false, birth: { date: { year: 1852 } }, researchStatus: "basic",
    duplicateCandidatePids: [{ fsId: "OTHER-1", note: "Check the index" }], ...overrides,
  });
  const snapshot = assembleAtlasSnapshot({
    ...emptySlices(),
    persons: [
      projectPersonBase(candidate({})),
      person("spelling-b", "Mary", "Barjery", { birthYear: 1853 }),
      projectPersonBase(candidate({ _id: "spelling-c", name: { given: "Unknown", surname: "Fixture" },
        livingStatusUnknown: true, duplicateCandidatePids: [{ fsId: "PRIVATE-1", note: "Private" }] })),
    ],
    connections: [{ id: "variant-1", fromKind: "person", fromId: "spelling-a", toKind: "person", toId: "spelling-b",
      relation: "spelling_variant", state: "proposed" }],
  }, {}, 0);
  const a = snapshot.people.find(row => row.id === "spelling-a")!;
  assert.equal(a.nameInferred, true);
  assert.equal(lifespanLabel(a), "1852 · deceased, date unknown");
  assert.equal(snapshot.people.find(row => row.id === "spelling-c")?.duplicateCandidatePids, undefined);
  assert.deepEqual(buildDetectiveBoard(snapshot).candidatePids.map(({ fsId }) => fsId), ["OTHER-1"]);
  assert.equal(buildFanClubNetwork(snapshot, "spelling-a").nodes.some(row => row.person.id === "spelling-b"), false);
  assert.equal(buildOriginsReport(snapshot, "spelling-a", { scope: "vault" }).surnames.some(row => row.count === 2), true);
});
