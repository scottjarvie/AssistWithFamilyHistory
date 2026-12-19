/**
 * Wave 2B tree views: Pedigree, Fan Chart and Descendancy under the Living
 * Archival Studio grammar. Compact control bar with a closed `?`, sr-only
 * headings, Ink & Pencil trust strokes instead of proof pills, lineage hues,
 * compact child counts, auto-fitted stages and living-person redaction.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PedigreeView, fitAspectRatio, pedigreeDetailLine } from "../components/atlas/PedigreeView";
import { FanChartView } from "../components/atlas/FanChartView";
import { DescendancyView, childCountLabel } from "../components/atlas/DescendancyView";
import { PersonDossier, compactLifespan } from "../components/atlas/AtlasParts";
import {
  LINEAGE_BRANCHES,
  PROOF_TONE,
  categoricalSwatch,
  hasConflict,
  lensSwatch,
  lineageOf,
  lineageSwatch,
  personColor,
  treeTrust,
  trustStroke,
} from "../components/atlas/palette";
import { buildFanChartArcs } from "../lib/atlas/family";
import { buildFanChartExportSvg } from "../lib/atlas/chartExport";
import { assembleAtlasSnapshot } from "../lib/atlas/snapshot";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

const noop = () => {};

/** Drop closed `?` panels so assertions only see what is visible on load. */
function visible(markup: string): string {
  return markup.replace(/<span id="[^"]+" role="region"[^>]*hidden=""[\s\S]*?<\/ul><\/span>/g, "");
}

/** The `<g …>…</g>` node whose accessible name starts with `name`. */
function nodeFor(markup: string, name: string): string {
  const at = markup.indexOf(`aria-label="${name}`);
  assert.ok(at > 0, `${name} node renders`);
  const start = markup.lastIndexOf("<g ", at);
  const end = markup.indexOf("</g>", at);
  return markup.slice(start, end);
}

function proposedSnapshot() {
  return assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("kid", "Kit", "Moss", { birthYear: 1900, deathYear: 1980 }),
        person("dad", "Dale", "Moss", { sex: "male", birthYear: 1870, deathYear: 1940 }),
        person("mom", "Mae", "Moss", { sex: "female", birthYear: 1872, deathYear: 1950 }),
      ],
      relationships: [
        { id: "r1", type: "ParentChild", person1: "dad", person2: "kid", childRelationType: null, reviewStatus: "proposed", facts: [] },
        { id: "r2", type: "ParentChild", person1: "mom", person2: "kid", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
    },
    {},
    1,
  );
}

function livingSnapshot() {
  return assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("me", "Secret", "Livington", { living: true, birthYear: 1991 }),
        person("pa", "Arthur", "Elder", { sex: "male", birthYear: 1920, deathYear: 1990 }),
      ],
      relationships: [{ id: "r1", type: "ParentChild", person1: "pa", person2: "me", childRelationType: null, reviewStatus: "accepted", facts: [] }],
    },
    {},
    1,
  );
}

test("palette keeps every existing export and adds lineage and Ink & Pencil helpers", () => {
  assert.equal(lensSwatch("gen-2", 0).fill, "var(--primary)");
  assert.equal(lensSwatch("empty", 0).dashed, true);
  assert.equal(categoricalSwatch(0).fill, "var(--primary)");
  assert.equal(personColor(1), "var(--accent)");
  assert.match(PROOF_TONE.harvested, /border-accent/);

  assert.equal(lineageOf(1), null);
  assert.equal(lineageOf(3), null);
  assert.deepEqual([4, 5, 6, 7].map((n) => lineageOf(n)?.key), ["pat-pat", "pat-mat", "mat-pat", "mat-mat"]);
  assert.equal(lineageOf(9)?.key, "pat-pat");
  assert.equal(lineageOf(13)?.key, "mat-pat");
  assert.equal(lineageOf(63)?.key, "mat-mat");
  assert.deepEqual(LINEAGE_BRANCHES.map((line) => line.cssVar), ["var(--line-pat-pat)", "var(--line-pat-mat)", "var(--line-mat-pat)", "var(--line-mat-mat)"]);
  for (const line of LINEAGE_BRANCHES) assert.match(line.label, /'s line$/, "every hue has words");
  assert.equal(lineageSwatch(6, 2)?.fill, "var(--line-mat-pat)");
  assert.match(lineageSwatch(6, 2, { forExport: true })?.fill ?? "", /^#[0-9a-f]{6}$/);
  assert.ok((lineageSwatch(12, 3)?.opacity ?? 1) < (lineageSwatch(6, 2)?.opacity ?? 0), "lines fade outward");

  const sourced = { sourceCount: 2, proofState: "harvested" as const };
  const accepted = { sourceCount: 0, proofState: "accepted" as const };
  const bare = { sourceCount: 0, proofState: "harvested" as const };
  assert.equal(treeTrust(sourced), "ink");
  assert.equal(treeTrust(accepted), "ink");
  assert.equal(treeTrust(bare), "pencil");
  assert.equal(treeTrust(sourced, true), "pencil", "proposed links are pencilled in even when sourced");
  assert.equal(treeTrust(null), "pencil");
  assert.deepEqual(trustStroke("ink"), { kind: "ink", stroke: "var(--ink)", strokeWidth: 1.25 });
  assert.equal(trustStroke("pencil").stroke, "var(--pencil-stroke)");
  assert.equal(trustStroke("pencil").dasharray, "4 3");
  assert.doesNotMatch(trustStroke("ink", { forExport: true }).stroke, /var\(/);
  assert.equal(hasConflict({ conflictCount: 1, proofState: "harvested" }), true);
  assert.equal(hasConflict({ conflictCount: 0, proofState: "conflicted" }), true);
  assert.equal(hasConflict({ conflictCount: 0, proofState: "accepted" }), false);
});

test("each tree keeps one sr-only h2, a single control bar and a closed `?` instead of a prose wall", () => {
  const snap = fixture();
  const views = [
    { id: "pedigree", heading: "Pedigree", help: "How to read the pedigree", markup: renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />) },
    { id: "fan", heading: "Fan Chart", help: "How to read the fan chart", markup: renderToStaticMarkup(<FanChartView snapshot={snap} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />) },
    { id: "descendancy", heading: "Descendancy", help: "How to read the descendancy", markup: renderToStaticMarkup(<DescendancyView snapshot={snap} focusId="tom" selectedId="tom" onSelect={noop} onFocus={noop} />) },
  ];
  for (const view of views) {
    const { markup } = view;
    assert.match(markup, new RegExp(`<h2 id="${view.id}-heading" class="sr-only">${view.heading}</h2>`));
    assert.equal((markup.match(/<h2/g) ?? []).length, 1, `${view.id} has exactly one h2`);
    assert.equal((markup.match(/data-tree-controls=/g) ?? []).length, 1, `${view.id} has one control bar`);
    assert.match(markup, new RegExp(`aria-label="${view.help}" aria-expanded="false"`), `${view.id} help is a closed ?`);
    const shown = visible(markup);
    assert.doesNotMatch(shown, /double-click/i, `${view.id} keeps reading instructions behind ?`);
    assert.doesNotMatch(shown, /<p class="text-sm text-muted-foreground">/, `${view.id} has no instructional paragraph`);
    // The help panel carries the Ink & Pencil key.
    assert.match(markup, /Solid ink: sourced or accepted/);
    assert.match(markup, /Grey dashed pencil: person not sourced yet/);
    assert.match(markup, /Rust long dash ✎: proposed link, pending review/);
    assert.match(markup, /Red pencil ≠: sources disagree/);
  }
  assert.match(views[0].markup, /Father&#x27;s father&#x27;s line/, "pedigree help names the four lineage hues");
});

test("tree cards drop Harvested and Proposed pills and draw trust in ink, pencil and red pencil", () => {
  const snap = fixture();
  const pedigree = renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />);
  const descendancy = renderToStaticMarkup(<DescendancyView snapshot={snap} focusId="tom" selectedId="tom" onSelect={noop} onFocus={noop} />);
  const fan = renderToStaticMarkup(<FanChartView snapshot={snap} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />);
  for (const markup of [pedigree, descendancy]) {
    assert.doesNotMatch(markup, />(Harvested|Unsourced|Accepted|Proof ready|Audited|Conflicted)</, "no proof pills");
    assert.doesNotMatch(markup, /rounded-full border px-2 py-0\.5/, "no pill chrome");
    assert.doesNotMatch(markup, />Proposed</);
  }

  // Pedigree of Dora: John (sourced) is inked, Jane (no sources) is pencilled, Tom carries the red-pencil ≠.
  const john = nodeFor(pedigree, "John Reed");
  assert.match(john, /data-trust="ink"/);
  assert.match(john, /stroke="var\(--ink\)"/);
  assert.doesNotMatch(john, /<rect[^>]*stroke-dasharray/);
  const jane = nodeFor(pedigree, "Jane Doe");
  assert.match(jane, /data-trust="pencil"/);
  assert.match(jane, /stroke="var\(--pencil-stroke\)"[^>]*stroke-dasharray="4 3"/);
  assert.match(jane, /not sourced yet/);
  const tom = nodeFor(pedigree, "Tom Reed");
  assert.match(tom, /data-conflict-mark=""/);
  assert.match(tom, /data-trust="conflict"[^>]*text-red-pencil/);
  assert.match(tom, /competing claims/);
  assert.match(tom, /data-lineage="mat-pat"/);
  assert.match(tom, /fill="var\(--line-mat-pat\)"/);
  assert.match(pedigree, /<path[^>]*data-trust="ink" stroke="var\(--ink\)"/);
  assert.match(pedigree, /<path[^>]*data-trust="pencil" stroke="var\(--pencil-stroke\)"[^>]*stroke-dasharray="4 3"/);

  // Fan wedges: trust strokes, conflict mark and lineage fills on the Generations lens.
  assert.match(fan, /data-trust="ink"/);
  assert.match(fan, /data-trust="pencil"/);
  assert.match(fan, /data-conflict-mark=""/);
  assert.match(fan, /fill="var\(--line-mat-pat\)"/);
  assert.match(fan, /Mother&#x27;s father&#x27;s line/, "lineage legend keeps words beside colour");
  assert.doesNotMatch(fan, /Proposed relationship \(pending review\)/);

  // Descendancy rows: one quiet trust mark per person, labelled for assistive tech.
  assert.match(descendancy, /role="img" aria-label="Competing claims" data-trust-mark="conflict"/);
  assert.match(descendancy, /data-trust-mark="unsourced"/);
});

test("proposed links stay truthful for screen readers without a visible pill", () => {
  const snap = proposedSnapshot();
  const pedigree = renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="kid" selectedId="kid" includeProposed onSelect={noop} onFocus={noop} />);
  const dale = nodeFor(pedigree, "Dale Moss");
  assert.match(dale, /data-trust="pencil"/);
  // Proposed links get their own rust long dash, distinct from the grey unsourced pencil.
  assert.match(dale, /stroke="var\(--annotation\)"[^>]*stroke-dasharray="8 3"/);
  assert.match(dale, /<title>Dale Moss, [^<]*· proposed relationship/);
  assert.match(pedigree, /· proposed/);

  const fan = renderToStaticMarkup(<FanChartView snapshot={snap} focusId="kid" selectedId="kid" includeProposed onSelect={noop} onFocus={noop} />);
  assert.match(nodeFor(fan, "Dale Moss"), /· proposed relationship/);

  const descendancy = renderToStaticMarkup(<DescendancyView snapshot={snap} focusId="dad" selectedId="dad" includeProposed onSelect={noop} onFocus={noop} />);
  assert.doesNotMatch(descendancy, />Proposed</);
});

test("Descendancy shows a compact child count with a children glyph and full accessible words", () => {
  assert.equal(childCountLabel(1), "1 child");
  assert.equal(childCountLabel(5), "5 children");
  const markup = renderToStaticMarkup(<DescendancyView snapshot={fixture()} focusId="ada" selectedId="ada" onSelect={noop} onFocus={noop} />);
  assert.match(markup, /role="img" aria-label="2 children" data-child-count="2"[^>]*><span aria-hidden="true">2<\/span><svg[^>]*lucide-users[^>]*size-3\.5/);
  assert.match(markup, /aria-label="1 child" data-child-count="1"/);
  assert.match(markup, /data-icon-tip=""[^>]*>2 children</, "IconTip repeats the words for pointer users");
  assert.doesNotMatch(visible(markup).replace(/aria-label="[^"]*"/g, "").replace(/data-icon-tip=""[^>]*>[^<]*</g, ""), />\d+ (child|children)</, "no verbose count text");
  assert.match(markup, />Expand all</);
  assert.match(markup, />Collapse all</);
});

test("Pedigree and Fan stages fit the drawing instead of a fixed tall box", () => {
  assert.equal(fitAspectRatio(1000, 500), 2);
  assert.equal(fitAspectRatio(400, 2000), 0.55, "very tall pedigrees clamp to a phone-friendly column");
  assert.equal(fitAspectRatio(6000, 100), 3);
  assert.equal(fitAspectRatio(0, 0), 1);
  const snap = fixture();
  for (const markup of [
    renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />),
    renderToStaticMarkup(<FanChartView snapshot={snap} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />),
  ]) {
    assert.match(markup, /<svg[^>]*role="group"[^>]*class="[^"]*min-h-\[180px\][^"]*"[^>]*style="aspect-ratio:\d+(\.\d+)?;max-height:72vh"/);
    assert.doesNotMatch(markup, /720px|height:\s*\d+px/);
  }
  const fan = renderToStaticMarkup(<FanChartView snapshot={snap} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />);
  const strip = fan.match(/<div role="radiogroup" aria-label="Colour lens"[^>]*>/)?.[0] ?? "";
  assert.match(strip, /overflow-x-auto/, "the lens selector scrolls sideways");
  assert.equal((fan.match(/role="radio" aria-checked="(true|false)"[^>]*class="[^"]*shrink-0/g) ?? []).length, 5, "all five lenses stay");
  assert.match(fan, /aria-label="Shape"/);
  assert.match(fan, />Half</);
  assert.match(fan, />Full</);
});

test("living people stay redacted in print and export by default", () => {
  const snap = livingSnapshot();
  const pedigree = renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="me" selectedId="me" onSelect={noop} onFocus={noop} />);
  const fan = renderToStaticMarkup(<FanChartView snapshot={snap} focusId="me" selectedId="me" onSelect={noop} onFocus={noop} />);
  for (const markup of [pedigree, fan]) {
    assert.match(markup, /Living hidden in export/);
    const print = markup.match(/<div class="atlas-print-chart[\s\S]*<\/svg>/)?.[0] ?? "";
    assert.match(print, /atlas-print-chart-svg/);
    assert.match(print, />Living</);
    assert.match(print, /Arthur Elder|A\. Elder|Arthur/);
    assert.doesNotMatch(print, /Secret|Livington|1991/);
    assert.doesNotMatch(print, /var\(--/, "print markup uses concrete colours");
  }
  const fanChart = buildFanChartArcs(snap, "me", 3, { lens: "generation", span: 180 });
  const svg = buildFanChartExportSvg(fanChart, {
    redactLiving: true,
    lens: "generation",
    lensLabel: "Generations",
    legendIndex: new Map(fanChart.legend.map((entry, i) => [entry.key, i])),
    lensSwatch,
  });
  assert.doesNotMatch(svg, /var\(--/, "exported Fan Chart SVG resolves every colour");
  assert.doesNotMatch(svg, /Secret|Livington|1991/);
});

test("Wave 2B audit regressions: print evidence redaction, sparse stage min-height, closed IconTip hidden, Fan dashed active wedge, conflicted spouse mark", () => {
  // 1. Pedigree browser print never leaks private evidence status on living or livingStatusUnknown people.
  const makePrintSnap = (sourceCount: number) =>
    assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("p-live", "Secret", "Live", { living: true, birthYear: 1985 }),
          person("p-unk", "Secret", "Unknown", { living: false, livingStatusUnknown: true, birthYear: 1955 }),
        ],
        relationships: [
          { id: "r-lu", type: "ParentChild", person1: "p-unk", person2: "p-live", childRelationType: null, reviewStatus: "accepted", facts: [] },
        ],
        sources: sourceCount > 0 ? [{ id: "s1", title: "Private Doc", type: "document", repository: null, recordDate: null, recordYear: null, startYear: null, endYear: null, recordPlaceId: null }] : [],
        citations: sourceCount > 0 ? [{ id: "c1", sourceId: "s1", page: null, confidence: "high", isEvidence: true, conflictsWith: [] }] : [],
        citationLinks: sourceCount > 0 ? [
          { citationId: "c1", targetType: "person", targetId: "p-live" },
          { citationId: "c1", targetType: "person", targetId: "p-unk" },
        ] : [],
      },
      {},
      1,
    );
  const extractPrint = (m: string) => m.match(/<div class="atlas-print-chart[\s\S]*<\/svg>/)?.[0] ?? "";
  const unsourcedPrint = extractPrint(
    renderToStaticMarkup(<PedigreeView snapshot={makePrintSnap(0)} focusId="p-live" selectedId="p-live" onSelect={noop} onFocus={noop} />),
  );
  const sourcedPrint = extractPrint(
    renderToStaticMarkup(<PedigreeView snapshot={makePrintSnap(1)} focusId="p-live" selectedId="p-live" onSelect={noop} onFocus={noop} />),
  );
  assert.equal(unsourcedPrint, sourcedPrint, "changing evidence status on living/unknown people never changes redacted print strokes");

  // 2. Closed IconTip applies `hidden` so off-screen tooltips never cause 390px horizontal overflow.
  const ped = renderToStaticMarkup(<PedigreeView snapshot={fixture()} focusId="dora" selectedId="dora" onSelect={noop} onFocus={noop} />);
  assert.match(ped, /data-icon-tip=""[^>]*data-state="closed"[^>]*class="[^"]*\bhidden\b/);

  // 3. Fan Chart preserves dashed pencil stroke even when an unsourced wedge (Jane Doe) is selected/active.
  const fanActiveUnsourced = renderToStaticMarkup(
    <FanChartView snapshot={fixture()} focusId="dora" selectedId="jane" onSelect={noop} onFocus={noop} />,
  );
  const janeWedge = nodeFor(fanActiveUnsourced, "Jane Doe");
  assert.match(janeWedge, /stroke="var\(--foreground\)"[^>]*stroke-dasharray="3 3"/);

  // 4. Descendancy spouse button is 44px on touch and shows red-pencil ≠ for a conflicted spouse (Tom Reed when starting from Mary Lane).
  const descMary = renderToStaticMarkup(
    <DescendancyView snapshot={fixture()} focusId="mary" selectedId="mary" onSelect={noop} onFocus={noop} />,
  );
  assert.match(descMary, /min-h-11[^>]*><span[^>]*>Tom Reed</);
  assert.match(descMary, /Tom Reed[\s\S]*?data-conflict-mark=""/);
});

test("tree counts name their link scope; short years and living tags never repeat", () => {
  const snap = proposedSnapshot();
  const hidden = visible(renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="kid" selectedId="kid" onSelect={noop} onFocus={noop} />));
  assert.match(hidden, /ancestors? shown · accepted links only/);
  const text = (markup: string) => markup.replace(/<[^>]+>/g, "");
  const shown = visible(renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="kid" selectedId="kid" includeProposed onSelect={noop} onFocus={noop} />));
  assert.match(text(shown), /2 ancestors shown · incl\. proposed links/);
  const descendants = visible(renderToStaticMarkup(<DescendancyView snapshot={snap} focusId="dad" selectedId="dad" onSelect={noop} onFocus={noop} />));
  assert.match(text(descendants), /0 descendants · accepted links only/);

  assert.equal(compactLifespan({ birthYear: 1917, deathYear: null, living: false }), "1917–unknown");
  assert.equal(compactLifespan({ birthYear: null, deathYear: null, living: false }), "Dates unknown");
  const living = { ...snap, people: snap.people.map((row) => (row.id === "kid" ? { ...row, living: true, birthYear: null, deathYear: null, deathDate: null } : row)) };
  const dossier = visible(renderToStaticMarkup(<PersonDossier snapshot={living} personId="kid" focusId="kid" onSelect={noop} onFocus={noop} />));
  assert.doesNotMatch(dossier, /Living · Living/);
});

test("pedigree detail line keeps the repeat marker and proposed pencil, shortening only years and sources", () => {
  const ancestor = { birthYear: 1917, deathYear: 1977, living: false, sourceCount: 0 };
  const repeated = pedigreeDetailLine(ancestor, { proposed: false, repeated: true });
  assert.match(repeated, /· repeat$/);
  assert.match(repeated, /^1917–1977/);
  assert.ok(repeated.length <= 23, repeated);
  const both = pedigreeDetailLine(ancestor, { proposed: true, repeated: true });
  assert.match(both, / ✎ · repeat$/);
  assert.match(both, /^1917–1977/);
  assert.ok(both.length <= 23, both);
  assert.equal(pedigreeDetailLine({ ...ancestor, sourceCount: 3 }, { proposed: false, repeated: false }), "1917–1977 · 3 src");

  // Rendered: a repeated, unsourced, proposed ancestor shows the repeat indicator on its card.
  const snap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("kid", "Kit", "Moss", { birthYear: 1950, deathYear: 2000 }),
        person("dad", "Dale", "Moss", { sex: "male", birthYear: 1920, deathYear: 1990 }),
        person("mom", "Mae", "Moss", { sex: "female", birthYear: 1922, deathYear: 1995 }),
        person("gp", "Gus", "Moss", { sex: "male", birthYear: 1917, deathYear: 1977 }),
      ],
      relationships: [
        { id: "r1", type: "ParentChild", person1: "dad", person2: "kid", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r2", type: "ParentChild", person1: "mom", person2: "kid", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r3", type: "ParentChild", person1: "gp", person2: "dad", childRelationType: null, reviewStatus: "proposed", facts: [] },
        { id: "r4", type: "ParentChild", person1: "gp", person2: "mom", childRelationType: null, reviewStatus: "proposed", facts: [] },
      ],
    },
    {},
    1,
  );
  const markup = renderToStaticMarkup(<PedigreeView snapshot={snap} focusId="kid" selectedId="kid" includeProposed onSelect={noop} onFocus={noop} />);
  assert.match(markup, /1917–1977 ✎ · repeat<\/text>/);
  assert.doesNotMatch(markup, /data-trust[^>]*>[^<]*1917–1977 · no sources · re…/);
});
