/**
 * Focused unit tests for Wave 2F:
 * - Visual Family Card (`FamilyGroupSheetView`) inside Visual Atlas
 * - Dedicated printable Family Group Sheet (`FamilySheetPage`) & loading skeleton
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FamilyGroupSheetView } from "../components/atlas/FamilyGroupSheetView";
import { FamilySheetPage, collectFamilyCitations, familySheetHref, personSourcesHref } from "../components/atlas/FamilySheetPage";
import { buildFamilyGroupSheet } from "../lib/atlas/family";
import { assembleAtlasSnapshot } from "../lib/atlas/snapshot";
import type { AtlasCitation, AtlasCitationLink, AtlasClaim, AtlasSource } from "../lib/atlas/types";
import { emptySlices, fixture, person } from "./lib/atlasFixture";
import FamilySheetLoading from "../app/app/families/[familyId]/loading";

const noop = () => {};

/** Builds a family with 120 individual person/census citations plus 2 family/marriage citations. */
function richFamilySnapshot() {
  const individualSources: AtlasSource[] = [];
  const individualCitations: AtlasCitation[] = [];
  const individualLinks: AtlasCitationLink[] = [];
  const individualClaims: AtlasClaim[] = [];

  for (let i = 1; i <= 120; i += 1) {
    const sid = `ind-src-${i}`;
    const cid = `ind-cit-${i}`;
    individualSources.push({
      id: sid,
      title: `Individual Census Roll ${i}`,
      type: "census",
      repository: "County Archives",
      recordDate: String(1850 + (i % 60)),
      recordYear: 1850 + (i % 60),
      startYear: null,
      endYear: null,
      recordPlaceId: null,
    });
    individualCitations.push({
      id: cid,
      sourceId: sid,
      page: `Individual Folio ${i}`,
      confidence: "high",
      isEvidence: true,
      conflictsWith: [],
    });
    individualLinks.push({
      citationId: cid,
      targetType: "person",
      targetId: i % 2 === 0 ? "ada" : "tom",
    });
    individualClaims.push({
      id: `ind-cl-${i}`,
      personId: i % 2 === 0 ? "ada" : "tom",
      sourceId: sid,
      citationId: cid,
      factType: "residence",
      label: "Residence",
      value: `Town ${i}`,
      date: null,
      year: null,
      place: null,
      confidence: "high",
      status: "candidate",
    });
  }

  return assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("ada", "Ada", "Reed", {
          sex: "female",
          birthYear: 1900,
          birthDate: "14 Apr 1900",
          birthPlaceName: "Boston, Massachusetts",
          deathYear: 1982,
          deathDate: "9 Nov 1982",
          deathPlaceName: "Cambridge, Massachusetts",
          fsId: "ABCD-123",
          proofLevel: "harvested",
          evidenceStatus: "source_linked",
        }),
        person("tom", "Tom", "Reed", {
          sex: "male",
          birthYear: 1870,
          deathYear: 1940,
          birthPlaceName: "Leeds, England",
          proofLevel: "harvested",
          evidenceStatus: "source_linked",
        }),
        person("mary", "Mary", "Lane", {
          sex: "female",
          birthYear: 1874,
          deathYear: 1951,
        }),
        person("ben", "Ben", "Hall", {
          sex: "male",
          birthYear: 1898,
          deathYear: 1970,
          birthPlaceName: "Salem, Massachusetts",
          fsId: "BENH-456",
        }),
        person("dora", "Dora", "Hall", {
          sex: "female",
          birthYear: 1923,
          deathYear: 2001,
        }),
        person("carl", "Carl", "Hall", {
          sex: "male",
          birthYear: 1925,
          deathYear: 1998,
        }),
        person("step-boy", "Owen", "Marsh", {
          sex: "male",
          birthYear: 1921,
          deathYear: 1995,
        }),
        person("carl-spouse", "Nora", "Vane", {
          sex: "female",
          birthYear: 1927,
          deathYear: 2004,
        }),
        person("carl-kid-1", "Leo", "Hall", {
          sex: "male",
          birthYear: 1950,
          deathYear: 2015,
        }),
        person("carl-kid-2", "Eva", "Hall", {
          sex: "female",
          birthYear: 1953,
          deathYear: 2018,
        }),
        person("prop-spouse", "Hugh", "Bram", {
          sex: "male",
          birthYear: 1897,
          deathYear: 1966,
        }),
      ],
      relationships: [
        { id: "pc-dad", type: "ParentChild", person1: "tom", person2: "ada", childRelationType: "Step", reviewStatus: "accepted", facts: [] },
        { id: "pc-mom", type: "ParentChild", person1: "mary", person2: "ada", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "pc-dora-a", type: "ParentChild", person1: "ada", person2: "dora", childRelationType: "Adopted", reviewStatus: "accepted", facts: [] },
        { id: "pc-dora-b", type: "ParentChild", person1: "ben", person2: "dora", childRelationType: "Adopted", reviewStatus: "accepted", facts: [] },
        { id: "pc-carl-a", type: "ParentChild", person1: "ada", person2: "carl", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "pc-carl-b", type: "ParentChild", person1: "ben", person2: "carl", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "pc-owen-a", type: "ParentChild", person1: "ada", person2: "step-boy", childRelationType: "Step", reviewStatus: "accepted", facts: [] },
        { id: "pc-owen-b", type: "ParentChild", person1: "ben", person2: "step-boy", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "pc-ck1", type: "ParentChild", person1: "carl", person2: "carl-kid-1", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "pc-ck2", type: "ParentChild", person1: "carl", person2: "carl-kid-2", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "m-carl", type: "Couple", person1: "carl", person2: "carl-spouse", childRelationType: null, reviewStatus: "accepted", facts: [] },
        {
          id: "m-ada-ben",
          type: "Couple",
          person1: "ada",
          person2: "ben",
          childRelationType: null,
          reviewStatus: "accepted",
          facts: [
            { type: "Marriage", year: 1922, date: "12 Jun 1922", placeId: null, placeName: "Boston, Massachusetts" },
            { type: "Divorce", year: 1938, date: "3 Oct 1938", placeId: null, placeName: "Suffolk County, Massachusetts" },
          ],
        },
        {
          id: "m-ada-hugh",
          type: "Couple",
          person1: "ada",
          person2: "prop-spouse",
          childRelationType: null,
          reviewStatus: "proposed",
          facts: [{ type: "Partnership", year: 1942, date: "1942", placeId: null, placeName: "Providence, Rhode Island" }],
        },
      ],
      events: [
        {
          id: "ev-marr",
          type: "marriage",
          label: "Marriage",
          year: 1922,
          date: "12 Jun 1922",
          endYear: null,
          placeId: null,
          placeName: "Boston, Massachusetts",
          description: null,
        },
      ],
      personEvents: [
        { personId: "ada", eventId: "ev-marr", role: "primary" },
        { personId: "ben", eventId: "ev-marr", role: "primary" },
      ],
      sources: [
        ...individualSources,
        {
          id: "fam-src-1",
          title: "Massachusetts Marriage Register 1922",
          type: "vital_record",
          repository: "State Archives",
          recordDate: "1922",
          recordYear: 1922,
          startYear: null,
          endYear: null,
          recordPlaceId: null,
        },
        {
          id: "fam-src-2",
          title: "Boston Parish Marriage Banns",
          type: "church_record",
          repository: "Trinity Parish",
          recordDate: "1922",
          recordYear: 1922,
          startYear: null,
          endYear: null,
          recordPlaceId: null,
        },
      ],
      citations: [
        ...individualCitations,
        { id: "fam-cit-1", sourceId: "fam-src-1", page: "Vol. 8, p. 41", confidence: "very_high", isEvidence: true, conflictsWith: [] },
        { id: "fam-cit-2", sourceId: "fam-src-2", page: "Entry 19", confidence: "high", isEvidence: true, conflictsWith: [] },
      ],
      citationLinks: [
        ...individualLinks,
        { citationId: "fam-cit-1", targetType: "relationship", targetId: "m-ada-ben" },
        { citationId: "fam-cit-2", targetType: "event", targetId: "ev-marr" },
      ],
      sourceFacts: individualClaims,
    },
    {},
    Date.UTC(2026, 5, 15, 12, 0, 0),
  );
}

test("FamilyGroupSheetView renders a crisp 3-tier Visual Family Card with zero citation dump and zero ProofBadge/Harvested clutter", () => {
  const snap = richFamilySnapshot();
  const markup = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={snap} focusId="ada" selectedId="ada" onSelect={noop} onFocus={noop} />,
  );

  // Accessibility & test-atlas-render heading contract: single sr-only h2, no duplicate visible h2.
  assert.match(markup, /<h2 id="family-heading" class="sr-only">Family Group Sheet<\/h2>/);
  assert.equal((markup.match(/<h2\b/g) ?? []).length, 1, "only the single sr-only h2 is emitted");

  // Strips the 120-citation individual dump out of Visual Atlas.
  assert.doesNotMatch(markup, /Individual Census Roll 1\b/);
  assert.doesNotMatch(markup, /Individual Census Roll 120/);
  assert.doesNotMatch(markup, /Individual Folio/);
  assert.ok(markup.length < 30_000, `Visual Family Card stays compact (got ${markup.length} chars)`);

  // Zero ProofBadge / Harvested pills; uses Ink & Pencil trust marks + closed HelpToggle.
  assert.doesNotMatch(markup, />Harvested</);
  assert.match(markup, /data-trust-mark="/);
  assert.match(markup, /aria-label="About this Family Card and Ink &amp; Pencil marks"/);
  assert.match(markup, /aria-expanded="false"/);
  assert.match(markup, /Solid ink: person backed by recorded sources/);
  assert.match(markup, /Dashed pencil: unsourced person or proposed link/);

  // True human roles from relationshipRole() across all 3 tiers.
  assert.match(markup, />Stepfather</);
  assert.match(markup, />Mother</);
  assert.match(markup, />Husband</);
  assert.match(markup, />Adopted daughter</);
  assert.match(markup, />Son</);
  assert.match(markup, />Stepson</);

  // Marriage & child count cues on children (Carl Hall has 1 marriage and 2 children).
  assert.match(markup, /1 marriage · 2 children/);

  // Links to dedicated printable page and individual person sources.
  assert.match(markup, /href="\/app\/families\/ada"/);
  assert.match(markup, /Full printable sheet/);
  assert.match(markup, /href="\/app\/people\/ada#record-section-sources"/);
  assert.match(markup, /href="\/app\/people\/dora"/);

  // Quiet footer summary counts (2 parents, 1 marriage, 3 children, 2 family citations).
  assert.match(markup, /2 parents · 1 marriage · 3 children · 2 family citations/);
  assert.doesNotMatch(markup, /undefined|NaN/);
});

test("FamilyGroupSheetView preserves Father Not recorded for sole mother, Living status unknown, and dashed pencil styling for proposed links", () => {
  const soleMotherSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("child", "Child", "Solo", { living: true, livingStatusUnknown: true, birthYear: 1950 }),
        person("mom", "Martha", "Solo", { sex: "female", birthYear: 1925, deathYear: 1995 }),
      ],
      relationships: [
        { id: "r1", type: "ParentChild", person1: "mom", person2: "child", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
    },
    {},
    1,
  );
  const soleMarkup = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={soleMotherSnap} focusId="child" selectedId="child" onSelect={noop} onFocus={noop} />,
  );
  const fatherBlock = soleMarkup.match(/<p[^>]*>Father<\/p>.*?<\/div>/)?.[0] ?? "";
  assert.match(fatherBlock, /Not recorded/);
  assert.doesNotMatch(fatherBlock, /Martha Solo/);
  assert.match(soleMarkup, /Living status unknown/);

  // With includeProposed=true, proposed partner link gets dashed pencil border and ?proposed=1 flows to /app/families link.
  const rich = richFamilySnapshot();
  const proposedMarkup = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={rich} focusId="ada" selectedId="ada" includeProposed onSelect={noop} onFocus={noop} />,
  );
  assert.match(proposedMarkup, /href="\/app\/families\/ada\?proposed=1"/);
  assert.match(proposedMarkup, /border-dashed border-pencil-stroke/);
  assert.match(proposedMarkup, />Partner</);
  assert.match(proposedMarkup, /Hugh Bram/);
});

test("FamilySheetPage renders archival printable sheet with true roles, marriage/divorce facts, and ONLY family/marriage citations", () => {
  const snap = richFamilySnapshot();
  const sheet = buildFamilyGroupSheet(snap, "ada", { includeProposed: false });
  const collected = collectFamilyCitations(snap, sheet, { includeProposed: false, redactLiving: true });
  assert.equal(collected.citations.length, 2, "collects only the 2 family/marriage citations, never 120 individual citations");

  const markup = renderToStaticMarkup(<FamilySheetPage snapshot={snap} focusId="ada" />);

  // Header, nav links, privacy default and print CSS.
  assert.match(markup, /<h1[^>]*>Ada Reed<\/h1>/);
  assert.match(markup, /href="\/app\/atlas\?view=family&amp;person=ada"/);
  assert.match(markup, /href="\/app\/people\/ada"/);
  assert.match(markup, /aria-pressed="true"[^>]*>[\s\S]*?Living hidden in print/);
  assert.match(markup, /Print sheet/);
  assert.match(markup, /@media print/);
  assert.match(markup, /\.family-print-sheet/);

  // True human roles across parents, spouse and children table.
  assert.match(markup, /Stepfather/);
  assert.match(markup, /Mother/);
  assert.match(markup, /Husband/);
  assert.match(markup, />Adopted daughter</);
  assert.match(markup, />Son</);
  assert.match(markup, />Stepson</);

  // Marriage & divorce facts displayed cleanly.
  assert.match(markup, /12 Jun 1922 · Boston, Massachusetts/);
  assert.match(markup, />Divorced</);
  assert.match(markup, /3 Oct 1938 · Suffolk County, Massachusetts/);

  // Family & Marriage Citations section includes ONLY family citations, NOT the 120 individual census rolls.
  assert.match(markup, /Family &amp; Marriage Citations/);
  assert.match(markup, /Massachusetts Marriage Register 1922/);
  assert.match(markup, /Vol\. 8, p\. 41/);
  assert.match(markup, /Boston Parish Marriage Banns/);
  assert.match(markup, /Entry 19/);
  assert.doesNotMatch(markup, /Individual Census Roll 1\b/);
  assert.doesNotMatch(markup, /Individual Census Roll 120/);

  // Direct links to each person's individual source section.
  assert.match(markup, /href="\/app\/people\/ada#record-section-sources"/);
  assert.match(markup, /href="\/app\/people\/tom#record-section-sources"/);
  assert.match(markup, /href="\/app\/people\/ben#record-section-sources"/);
  assert.match(markup, /href="\/app\/people\/dora#record-section-sources"/);
  assert.doesNotMatch(markup, /undefined|NaN/);
});

test("FamilySheetPage redacts BOTH living and livingStatusUnknown relatives by default, and reveals them when defaultRedactLiving=false", () => {
  const privateSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("focus-living", "Secret", "Livington", {
          sex: "male",
          living: true,
          birthYear: 1988,
          birthDate: "5 May 1988",
          birthPlaceName: "Hidden Hollow, Utah",
          fsId: "LIVE-888",
        }),
        person("dad-deceased", "Arthur", "Elder", {
          sex: "male",
          living: false,
          birthYear: 1932,
          deathYear: 2008,
          birthPlaceName: "Leeds, England",
          fsId: "DEAD-111",
        }),
        person("mom-unknown", "Mystery", "Unknowns", {
          sex: "female",
          living: false,
          livingStatusUnknown: true,
          birthYear: 1958,
          birthDate: "19 Aug 1958",
          birthPlaceName: "Private Valley, Idaho",
          fsId: "UNKN-222",
        }),
        person("wife-living", "Clara", "Privatewife", {
          sex: "female",
          living: true,
          birthYear: 1990,
          birthPlaceName: "Quiet Cove, Oregon",
          fsId: "WIFE-333",
        }),
        person("kid-unknown", "Sam", "Mysterykid", {
          sex: "male",
          living: true,
          livingStatusUnknown: true,
          birthYear: 2014,
          birthDate: "2 Feb 2014",
          birthPlaceName: "Secret Town, Nevada",
          fsId: "KIDU-444",
        }),
      ],
      relationships: [
        { id: "pc1", type: "ParentChild", person1: "dad-deceased", person2: "focus-living", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "pc2", type: "ParentChild", person1: "mom-unknown", person2: "focus-living", childRelationType: null, reviewStatus: "accepted", facts: [] },
        {
          id: "c1",
          type: "Couple",
          person1: "focus-living",
          person2: "wife-living",
          childRelationType: null,
          reviewStatus: "accepted",
          facts: [{ type: "Marriage", year: 2012, date: "10 Oct 2012", placeId: null, placeName: "Private Chapel, Utah" }],
        },
        { id: "pc3", type: "ParentChild", person1: "focus-living", person2: "kid-unknown", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "pc4", type: "ParentChild", person1: "wife-living", person2: "kid-unknown", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
      sources: [
        {
          id: "src-private-marr",
          title: "Private Livington Marriage Certificate 2012",
          type: "vital_record",
          repository: null,
          recordDate: "2012",
          recordYear: 2012,
          startYear: null,
          endYear: null,
          recordPlaceId: null,
        },
      ],
      citations: [
        { id: "cit-private-marr", sourceId: "src-private-marr", page: "Cert 77", confidence: "high", isEvidence: true, conflictsWith: [] },
      ],
      citationLinks: [
        { citationId: "cit-private-marr", targetType: "relationship", targetId: "c1" },
      ],
    },
    {},
    Date.UTC(2026, 5, 15, 12, 0, 0),
  );

  // Default render: redactLiving = true.
  const redacted = renderToStaticMarkup(<FamilySheetPage snapshot={privateSnap} focusId="focus-living" />);
  assert.match(redacted, /Living hidden in print/);
  assert.match(redacted, /aria-pressed="true"/);
  assert.match(redacted, /<h1[^>]*>Living<\/h1>/);
  assert.match(redacted, /Arthur Elder/, "deceased father stays visible");
  assert.match(redacted, /Leeds, England/, "deceased father's birth place stays visible");
  assert.match(redacted, /Details withheld \(living\)/, "marriage details involving living partners are withheld");
  assert.match(redacted, /1 family citation is withheld while living details are hidden/);

  // Neither living nor livingStatusUnknown names, dates, places, FS IDs or private marriage sources may appear.
  assert.doesNotMatch(
    redacted,
    /Secret|Livington|1988|Hidden Hollow|LIVE-888|Mystery|Unknowns|1958|Private Valley|UNKN-222|Clara|Privatewife|1990|Quiet Cove|WIFE-333|Sam|Mysterykid|2014|Secret Town|KIDU-444|Private Chapel|2012|Cert 77/,
  );

  // Private copy render: defaultRedactLiving = false.
  const privateCopy = renderToStaticMarkup(
    <FamilySheetPage snapshot={privateSnap} focusId="focus-living" defaultRedactLiving={false} />,
  );
  assert.match(privateCopy, /Living shown in print/);
  assert.match(privateCopy, /aria-pressed="false"/);
  assert.match(privateCopy, /Secret Livington/);
  assert.match(privateCopy, /Mystery Unknowns/);
  assert.match(privateCopy, /Living status unknown/);
  assert.match(privateCopy, /Clara Privatewife/);
  assert.match(privateCopy, /Sam Mysterykid/);
  assert.match(privateCopy, /10 Oct 2012 · Private Chapel, Utah/);
  assert.match(privateCopy, /Private Livington Marriage Certificate 2012/);
});

test("helper URLs and FamilySheetLoading skeleton match archival tokens and route conventions", () => {
  assert.equal(familySheetHref("ada"), "/app/families/ada");
  assert.equal(familySheetHref("ada", true), "/app/families/ada?proposed=1");
  assert.equal(personSourcesHref("ada"), "/app/people/ada#record-section-sources");

  // Also smoke-test fixture() through FamilyGroupSheetView + FamilySheetPage.
  const cardMarkup = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={fixture()} focusId="ada" selectedId="ada" onSelect={noop} onFocus={noop} />,
  );
  assert.match(cardMarkup, /Children with Ben Hall/);
  assert.match(cardMarkup, /Children \(other parent not recorded\)/);
  assert.match(cardMarkup, /1 child/, "Carl Hall shows his child count cue");
  assert.doesNotMatch(cardMarkup, /undefined|NaN/);

  const skeleton = renderToStaticMarkup(<FamilySheetLoading />);
  assert.match(skeleton, /<p role="status" aria-live="polite" aria-atomic="true" class="sr-only">Loading Family Group Sheet…<\/p>/);
  assert.match(skeleton, /data-family-sheet-skeleton="" aria-hidden="true"[^>]*motion-safe:animate-pulse/);
  assert.match(skeleton, /bg-surface-2/);
  assert.match(skeleton, /border-border-subtle/);
});

test("Wave 2F audit regressions: shared/witness citation redaction, proposed marriage scoping, duplicate accepted child, engagement/divorce facts, 44px targets, recorded events, and capped snapshot notice", () => {
  // 1 & 2. Shared citation touching an unknown-status child + witness on a marriage event + proposed marriage event excluded when includeProposed=false.
  const auditSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("p-ada", "Ada", "Reed", { sex: "female", birthYear: 1895, deathYear: 1970 }),
        person("p-ben", "Ben", "Hall", { sex: "male", birthYear: 1893, deathYear: 1965 }),
        person("p-unk-kid", "Sam", "Hall", { sex: "male", living: false, livingStatusUnknown: true, birthYear: 1930 }),
        person("p-unk-wit", "Pat", "Witness", { sex: "male", living: false, livingStatusUnknown: true, birthYear: 1932 }),
        person("p-prop-sp", "Hugh", "Proposed", { sex: "male", birthYear: 1894, deathYear: 1960 }),
        person("p-kid-dup", "Dora", "Hall", { sex: "female", birthYear: 1924, deathYear: 1998 }),
      ],
      relationships: [
        { id: "rel-couple", type: "Couple", person1: "p-ada", person2: "p-ben", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Engaged", year: 1921, date: "1921", placeId: null, placeName: "Boston" }] },
        { id: "rel-unk-child", type: "ParentChild", person1: "p-ada", person2: "p-unk-kid", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "rel-prop-sp", type: "Couple", person1: "p-ada", person2: "p-prop-sp", childRelationType: null, reviewStatus: "proposed", facts: [] },
        // Duplicate child rows: older proposed Step + newer accepted Adopted.
        { id: "rel-dup-prop", type: "ParentChild", person1: "p-ada", person2: "p-kid-dup", childRelationType: "Step", reviewStatus: "proposed", facts: [] },
        { id: "rel-dup-acc", type: "ParentChild", person1: "p-ada", person2: "p-kid-dup", childRelationType: "Adopted", reviewStatus: "accepted", facts: [] },
      ],
      events: [
        { id: "ev-witness-marr", type: "marriage", label: "Marriage", year: 1922, date: "1922", endYear: null, placeId: null, placeName: "Boston", description: null },
        { id: "ev-prop-marr", type: "marriage", label: "Proposed Marriage", year: 1925, date: "1925", endYear: null, placeId: null, placeName: "Salem", description: null },
        { id: "ev-census", type: "census", label: "1930 U.S. Census", year: 1930, date: "1930", endYear: null, placeId: null, placeName: "Boston", description: null },
      ],
      personEvents: [
        { personId: "p-ada", eventId: "ev-witness-marr", role: "primary" },
        { personId: "p-ben", eventId: "ev-witness-marr", role: "primary" },
        { personId: "p-unk-wit", eventId: "ev-witness-marr", role: "witness" },
        { personId: "p-ada", eventId: "ev-prop-marr", role: "primary" },
        { personId: "p-prop-sp", eventId: "ev-prop-marr", role: "primary" },
        { personId: "p-ada", eventId: "ev-census", role: "primary" },
      ],
      sources: [
        { id: "src-shared", title: "Shared Couple & Unknown Child Ledger", type: "vital_record", repository: "State Archives", recordDate: null, recordYear: null, startYear: null, endYear: null, recordPlaceId: null },
        { id: "src-witness", title: "Marriage Cert Naming Unknown Witness", type: "vital_record", repository: null, recordDate: null, recordYear: null, startYear: null, endYear: null, recordPlaceId: null },
        { id: "src-prop-marr", title: "Proposed Marriage Register 1925", type: "vital_record", repository: null, recordDate: null, recordYear: null, startYear: null, endYear: null, recordPlaceId: null },
      ],
      citations: [
        { id: "cit-shared", sourceId: "src-shared", page: "p. 12", confidence: "high", isEvidence: true, conflictsWith: [] },
        { id: "cit-witness", sourceId: "src-witness", page: "p. 34", confidence: "high", isEvidence: true, conflictsWith: [] },
        { id: "cit-prop-marr", sourceId: "src-prop-marr", page: "p. 56", confidence: "high", isEvidence: true, conflictsWith: [] },
      ],
      citationLinks: [
        { citationId: "cit-shared", targetType: "relationship", targetId: "rel-couple" },
        { citationId: "cit-shared", targetType: "relationship", targetId: "rel-unk-child" },
        { citationId: "cit-witness", targetType: "event", targetId: "ev-witness-marr" },
        { citationId: "cit-prop-marr", targetType: "event", targetId: "ev-prop-marr" },
      ],
    },
    {},
    1,
  );

  // Sheet with default redactLiving=true and includeProposed=false must withhold shared & witness citations AND exclude proposed marriage citation.
  const sheetHtml = renderToStaticMarkup(<FamilySheetPage snapshot={auditSnap} focusId="p-ada" />);
  assert.doesNotMatch(sheetHtml, /Shared Couple &amp; Unknown Child Ledger/);
  assert.doesNotMatch(sheetHtml, /State Archives/);
  assert.doesNotMatch(sheetHtml, /Marriage Cert Naming Unknown Witness/);
  assert.doesNotMatch(sheetHtml, /Proposed Marriage Register 1925/);
  // Recorded events render on the dedicated sheet (census kept, witness-tainted marriage event withheld).
  assert.match(sheetHtml, /Recorded events/);
  assert.match(sheetHtml, /1930 U\.S\. Census/);

  // Card: duplicate accepted Adopted daughter must NOT appear under Pending review; recorded events appear; 44px touch targets present.
  const cardHtml = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={auditSnap} focusId="p-ada" selectedId="p-ada" onSelect={noop} onFocus={noop} />,
  );
  assert.match(cardHtml, />Adopted daughter</);
  const pendingSection = cardHtml.match(/Pending review \(excluded above\):[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.doesNotMatch(pendingSection, /Dora Hall/, "accepted child is never also listed under Pending review");
  assert.match(cardHtml, /Recorded events/);
  assert.match(cardHtml, /1930 U\.S\. Census/);
  assert.match(cardHtml, /min-h-11 w-full items-center/, "person-select button meets 44px touch target");

  // 4. Engagement-only couple prints Partner + Engaged (never Wife or Married with engagement date); divorce-only prints Divorced without duplicating as Married.
  const unionFactsSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("u-focus", "Leo", "Stone", { sex: "male", birthYear: 1900, deathYear: 1975 }),
        person("u-eng", "Nora", "Vane", { sex: "female", birthYear: 1902, deathYear: 1980 }),
        person("u-div", "Vera", "Hale", { sex: "female", birthYear: 1901, deathYear: 1979 }),
      ],
      relationships: [
        { id: "r-eng", type: "Couple", person1: "u-focus", person2: "u-eng", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Engaged", year: 1923, date: "Jun 1923", placeId: null, placeName: "Denver" }] },
        { id: "r-div", type: "Couple", person1: "u-focus", person2: "u-div", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Divorce", year: 1939, date: "May 1939", placeId: null, placeName: "Reno" }] },
      ],
    },
    {},
    1,
  );
  const unionHtml = renderToStaticMarkup(<FamilySheetPage snapshot={unionFactsSnap} focusId="u-focus" />);
  assert.match(unionHtml, />Partner</, "engagement-only couple renders as Partner, not Wife");
  assert.match(unionHtml, />Engaged<\/dt><dd[^>]*>Jun 1923 · Denver/);
  assert.doesNotMatch(unionHtml, />Married<\/dt><dd[^>]*>Jun 1923/, "engagement date never prints under Married");
  assert.match(unionHtml, />Divorced<\/dt><dd[^>]*>May 1939 · Reno/);
  assert.doesNotMatch(unionHtml, />Married<\/dt><dd[^>]*>May 1939/, "divorce date never prints under Married");

  // 7. Capped snapshot shows honest Partial snapshot notice instead of claiming no spouse/children are recorded.
  const cappedSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [person("c-focus", "Solo", "Capped", { birthYear: 1880, deathYear: 1950 })],
    },
    { relationships: { capped: true, scanIncomplete: true } },
    1,
  );
  const cappedHtml = renderToStaticMarkup(<FamilySheetPage snapshot={cappedSnap} focusId="c-focus" />);
  assert.match(cappedHtml, /Partial snapshot:/);
  assert.match(cappedHtml, /No spouse or children appear in this partial snapshot/);
  assert.doesNotMatch(cappedHtml, /No spouse or children are recorded\./);

  // Round 2 regressions:
  // (a) Capped relationships snapshot withholds couple citation while redactLiving=true (fail-closed privacy).
  const cappedCitSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("cc-a", "Ada", "Cap", { sex: "female", birthYear: 1890, deathYear: 1960 }),
        person("cc-b", "Ben", "Cap", { sex: "male", birthYear: 1888, deathYear: 1955 }),
      ],
      relationships: [
        { id: "cc-r1", type: "Couple", person1: "cc-a", person2: "cc-b", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
      sources: [
        { id: "cc-s1", title: "Capped Shared Citation Secret", type: "vital_record", repository: null, recordDate: null, recordYear: null, startYear: null, endYear: null, recordPlaceId: null },
      ],
      citations: [
        { id: "cc-c1", sourceId: "cc-s1", page: "p. 9", confidence: "high", isEvidence: true, conflictsWith: [] },
      ],
      citationLinks: [
        { citationId: "cc-c1", targetType: "relationship", targetId: "cc-r1" },
      ],
    },
    { relationships: { capped: true, scanIncomplete: true } },
    1,
  );
  const cappedCitSheet = renderToStaticMarkup(<FamilySheetPage snapshot={cappedCitSnap} focusId="cc-a" />);
  assert.doesNotMatch(cappedCitSheet, /Capped Shared Citation Secret/, "capped snapshot withholds citation under redactLiving=true");
  // Card with 1 spouse + 0 loaded children on capped snapshot shows Partial snapshot notice and never claims complete empty children.
  const cappedCitCard = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={cappedCitSnap} focusId="cc-a" selectedId="cc-a" onSelect={noop} onFocus={noop} />,
  );
  assert.match(cappedCitCard, /Partial snapshot:/);
  assert.match(cappedCitCard, /No children appear for this couple in this partial snapshot/);
  assert.doesNotMatch(cappedCitCard, /No children recorded for this couple\./);

  // (b) Shared engagement event without embedded fact renders Partner + Engaged; explicit Unmarried fact never renders Married;
  //     undated divorce in 2nd union renders Divorced (never Marriage 2); witness-tainted marriage event date is withheld under Union facts.
  const round2UnionSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("r2-focus", "Eli", "Reed", { sex: "male", birthYear: 1895, deathYear: 1970 }),
        person("r2-eng-ev", "May", "Firth", { sex: "female", birthYear: 1897, deathYear: 1975 }),
        person("r2-unm", "Bea", "Wren", { sex: "female", birthYear: 1898, deathYear: 1972 }),
        person("r2-div", "Flo", "Moss", { sex: "female", birthYear: 1896, deathYear: 1968 }),
        person("r2-wit", "Sam", "Witness", { sex: "male", living: false, livingStatusUnknown: true, birthYear: 1935 }),
        person("r2-sib", "Bo", "Reed", { sex: "male", birthYear: 1899, deathYear: 1971 }),
        person("r2-kid", "Li", "Reed", { sex: "female", birthYear: 1925, deathYear: 2000 }),
        person("r2-mom", "Ann", "Reed", { sex: "female", birthYear: 1870, deathYear: 1945 }),
      ],
      relationships: [
        { id: "r2-p1", type: "ParentChild", person1: "r2-mom", person2: "r2-focus", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r2-p2", type: "ParentChild", person1: "r2-mom", person2: "r2-sib", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r2-c-eng", type: "Couple", person1: "r2-focus", person2: "r2-eng-ev", childRelationType: null, reviewStatus: "accepted", facts: [] },
        { id: "r2-c-unm", type: "Couple", person1: "r2-focus", person2: "r2-unm", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Unmarried", year: null, date: null, placeId: null, placeName: null }] },
        { id: "r2-c-div", type: "Couple", person1: "r2-focus", person2: "r2-div", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Divorce", year: null, date: null, placeId: null, placeName: null }] },
        { id: "r2-k1", type: "ParentChild", person1: "r2-focus", person2: "r2-kid", childRelationType: null, reviewStatus: "accepted", facts: [] },
      ],
      events: [
        { id: "r2-ev-eng", type: "engagement", label: "Engagement", year: 1919, date: "May 1919", endYear: null, placeId: null, placeName: "York", description: null },
        { id: "r2-ev-marr-wit", type: "marriage", label: "Marriage", year: 1924, date: "7 Jul 1924", endYear: null, placeId: null, placeName: "Hull", description: null },
      ],
      personEvents: [
        { personId: "r2-focus", eventId: "r2-ev-eng", role: "primary" },
        { personId: "r2-eng-ev", eventId: "r2-ev-eng", role: "primary" },
        { personId: "r2-focus", eventId: "r2-ev-marr-wit", role: "primary" },
        { personId: "r2-div", eventId: "r2-ev-marr-wit", role: "primary" },
        { personId: "r2-wit", eventId: "r2-ev-marr-wit", role: "witness" },
      ],
    },
    {},
    1,
  );
  const r2Sheet = renderToStaticMarkup(<FamilySheetPage snapshot={round2UnionSnap} focusId="r2-focus" />);
  assert.match(r2Sheet, />Partnership \d+<[\s\S]*?May Firth/, "shared engagement event without marriage fact renders as Partnership");
  assert.match(r2Sheet, />Engaged<\/dt><dd[^>]*>May 1919 · York/);
  assert.match(r2Sheet, />Unmarried<\/dt>/, "explicit Unmarried fact renders as Unmarried, not Married");
  assert.doesNotMatch(r2Sheet, /7 Jul 1924/, "witness-tainted marriage event date is withheld under Union facts while redactLiving=true");

  const r2Card = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={round2UnionSnap} focusId="r2-focus" selectedId="r2-focus" onSelect={noop} onFocus={noop} />,
  );
  assert.match(r2Card, /Divorced/, "undated divorce in multi-union card renders Divorced instead of falling back to Marriage N");
  assert.doesNotMatch(r2Card, /Marriage \d+/, "multi-union card with real union facts does not fall back to generic Marriage N");
  assert.match(r2Card, /min-h-11 min-w-11[^"]*"[^>]*><span>Li Reed</, "short child link has min-w-11 min-h-11 touch target");
  assert.match(r2Card, /min-h-11 min-w-11[^"]*"[^>]*>Bo Reed<\/button>/, "short sibling button has min-w-11 min-h-11 touch target");
  assert.match(r2Card, /3 unions/, "card footer counts engagements and unmarried partnerships as unions, not marriages");
  assert.doesNotMatch(r2Card, /3 marriages/);

  // Round 3 regressions:
  // (1) Embedded marriage relationship fact is ALSO withheld when a shared marriage event has a living/unknown witness
  //     or when `personEvents` is capped.
  const embeddedLeakSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("r3-a", "Arthur", "Dean", { sex: "male", birthYear: 1890, deathYear: 1965 }),
        person("r3-b", "Clara", "Dean", { sex: "female", birthYear: 1892, deathYear: 1970 }),
        person("r3-wit", "Sam", "Witness", { sex: "male", living: false, livingStatusUnknown: true, birthYear: 1930 }),
      ],
      relationships: [
        {
          id: "r3-rel",
          type: "Couple",
          person1: "r3-a",
          person2: "r3-b",
          childRelationType: null,
          reviewStatus: "accepted",
          facts: [{ type: "Marriage", year: 1924, date: "7 Jul 1924", placeId: null, placeName: "Secret Chapel, Hull" }],
        },
      ],
      events: [
        { id: "r3-ev", type: "marriage", label: "Marriage", year: 1924, date: "7 Jul 1924", endYear: null, placeId: null, placeName: "Secret Chapel, Hull", description: null },
      ],
      personEvents: [
        { personId: "r3-a", eventId: "r3-ev", role: "primary" },
        { personId: "r3-b", eventId: "r3-ev", role: "primary" },
        { personId: "r3-wit", eventId: "r3-ev", role: "witness" },
      ],
    },
    {},
    1,
  );
  const embeddedLeakSheet = renderToStaticMarkup(<FamilySheetPage snapshot={embeddedLeakSnap} focusId="r3-a" />);
  assert.doesNotMatch(embeddedLeakSheet, /Secret Chapel, Hull/, "embedded marriage fact withheld when shared marriage event has unknown-status witness");

  const cappedEventsOnlySnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("r3-c1", "Arthur", "Cap", { sex: "male", birthYear: 1890, deathYear: 1965 }),
        person("r3-c2", "Clara", "Cap", { sex: "female", birthYear: 1892, deathYear: 1970 }),
      ],
      relationships: [
        {
          id: "r3-crel",
          type: "Couple",
          person1: "r3-c1",
          person2: "r3-c2",
          childRelationType: null,
          reviewStatus: "accepted",
          facts: [{ type: "Marriage", year: 1920, date: "4 May 1920", placeId: null, placeName: "Capped Chapel" }],
        },
      ],
    },
    { events: { capped: true, scanIncomplete: true } },
    1,
  );
  const eventsCapCard = renderToStaticMarkup(
    <FamilyGroupSheetView snapshot={cappedEventsOnlySnap} focusId="r3-c1" selectedId="r3-c1" onSelect={noop} onFocus={noop} />,
  );
  assert.match(eventsCapCard, /Partial snapshot:/);
  assert.match(eventsCapCard, /No children appear for this couple in this partial snapshot/);
  assert.doesNotMatch(eventsCapCard, /No children recorded for this couple\./);

  const cappedPersonEventsSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("r3-p1", "Arthur", "Cap", { sex: "male", birthYear: 1890, deathYear: 1965 }),
        person("r3-p2", "Clara", "Cap", { sex: "female", birthYear: 1892, deathYear: 1970 }),
      ],
      relationships: [
        {
          id: "r3-prel",
          type: "Couple",
          person1: "r3-p1",
          person2: "r3-p2",
          childRelationType: null,
          reviewStatus: "accepted",
          facts: [{ type: "Marriage", year: 1920, date: "4 May 1920", placeId: null, placeName: "Capped Chapel" }],
        },
      ],
    },
    { personEvents: { capped: true, scanIncomplete: true } },
    1,
  );
  const personEventsCapSheet = renderToStaticMarkup(<FamilySheetPage snapshot={cappedPersonEventsSnap} focusId="r3-p1" />);
  assert.doesNotMatch(personEventsCapSheet, /Capped Chapel/, "embedded marriage fact withheld when personEvents is capped under redactLiving=true");

  // (2) Source directory agrees with union panel: engagement-only May Firth is labeled Partner, never Wife.
  const directoryStart = r2Sheet.indexOf("Individual life-record citations");
  assert.ok(directoryStart > -1);
  const directoryHtml = r2Sheet.slice(directoryStart);
  assert.match(directoryHtml, />Partner:<\/span><span[^>]*>May Firth</);
  assert.doesNotMatch(directoryHtml, />Wife:<\/span><span[^>]*>May Firth</);
});
