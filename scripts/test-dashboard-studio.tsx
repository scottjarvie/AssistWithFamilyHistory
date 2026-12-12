/**
 * Wave 3B dashboard studio: On This Day anniversaries (with the living and
 * unknown-status privacy rule), the live mini fan hero and its fallback, the
 * six-figure ledger and the onboarding screens. Invented people only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardView, dashboardLedger, type DashboardSummary } from "../components/vault/DashboardView";
import { DashboardFanHero, lineageHue, resolveDashboardFan } from "../components/vault/DashboardFanHero";
import { OnThisDayCard } from "../components/vault/OnThisDayCard";
import { PrivateFamilyStart, PrivateFirstStartIntro } from "../components/vault/PrivateFamilyStart";
import {
  assembleAtlasSnapshot,
  atlasSnapshotByteSize,
  emptyAtlasSnapshot,
  projectEvent,
  projectPersonBase,
  projectRelationship,
} from "../lib/atlas/snapshot";
import type { AtlasEvent, AtlasSnapshot } from "../lib/atlas/types";
import { findOnThisDayAnniversaries, parseExactDate } from "../lib/vault/onThisDay";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const count = (text: string, pattern: RegExp) => text.match(new RegExp(pattern, "g"))?.length ?? 0;

const event = (id: string, type: string, date: string): AtlasEvent => ({
  id, type, label: type.charAt(0).toUpperCase() + type.slice(1), year: null, date, endYear: null, placeId: null, placeName: null, description: null,
});

/** Deceased ancestors with exact December dates, plus living and unknown-status relatives who share them. */
function anniversaryVault(): AtlasSnapshot {
  return assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("abel", "Abel", "Marsh", { birthDate: "10 Dec 1850", birthYear: 1850, deathDate: "3 March 1921", deathYear: 1921, birthPlaceId: "ash" }),
        person("bea", "Bea", "Marsh", { birthDate: "1855-06-01", birthYear: 1855, deathDate: "December 14, 1930", deathYear: 1930 }),
        person("cora", "Cora", "Fenn", { birthDate: "abt 10 Dec 1870", birthYear: 1870, deathYear: 1940 }),
        person("lena", "Lena", "Livingston", { living: true, birthDate: "10 Dec 1980", birthYear: 1980 }),
        person("uma", "Uma", "Unknown-Status", { livingStatusUnknown: true, birthDate: "10 December 1931", birthYear: 1931 }),
        person("otto", "Otto", "Fenn", { birthDate: "2 Jan 1900", birthYear: 1900, deathDate: "Mar 1960", deathYear: 1960 }),
      ],
      relationships: [
        { id: "m-dead", type: "Couple", person1: "abel", person2: "bea", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Marriage", year: 1875, date: "10 Dec 1875", placeId: "ash", placeName: null }] },
        { id: "m-living", type: "Couple", person1: "abel", person2: "lena", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Marriage", year: 2001, date: "10 Dec 2001", placeId: null, placeName: null }] },
        { id: "m-unknown", type: "Couple", person1: "bea", person2: "uma", childRelationType: null, reviewStatus: "accepted", facts: [{ type: "Marriage", year: 1950, date: "10 Dec 1950", placeId: null, placeName: null }] },
      ],
      events: [
        event("burial-abel", "burial", "Dec 10, 1921"),
        event("event-living", "graduation", "10 Dec 1999"),
        event("event-unknown", "residence", "10 Dec 1955"),
        event("event-orphan", "census", "10 Dec 1910"),
      ],
      personEvents: [
        { personId: "abel", eventId: "burial-abel", role: "primary" },
        { personId: "lena", eventId: "event-living", role: "primary" },
        { personId: "abel", eventId: "event-unknown", role: "primary" },
        { personId: "uma", eventId: "event-unknown", role: "witness" },
      ],
      places: [{ id: "ash", name: "Ashford", fullName: "Ashford, Invented County", type: "town", latitude: null, longitude: null, parentId: null }],
    },
    {},
    1,
  );
}

function summary(overrides: Partial<DashboardSummary> = {}): DashboardSummary {
  return {
    firstStartEligible: false,
    firstAiSetupEligible: false,
    counts: { people: 15, places: 4, stories: 2, documents: 7, imports: 3, openTasks: 5, provisionalRelatives: 2 },
    recentPeople: [{ _id: "p1", routeId: "ABCD-123", displayName: "Ada Reed", birth: { date: { year: 1900 } }, death: undefined, researchStatus: "in_progress", researchPriority: 2 }],
    recentImports: [{ _id: "r1", personName: "Ada Reed", personFsId: "ABCD-123", counts: {}, warnings: [], pageTypes: ["person", "sources"], importedAt: Date.UTC(2026, 10, 1), mergeStatus: "merged", personRouteId: "ABCD-123" }],
    operationsHighlights: [{ _id: "p2", routeId: "tom", displayName: "Tom Reed", birth: { date: { year: 1870 } }, death: { date: { year: 1940 } }, researchStatus: "basic", researchPriority: 3 }],
    waitingTasks: [{ _id: "t1", title: "Find Tom's baptism", status: "in_progress", updatedAt: 1, person: { routeId: "tom", name: "Tom Reed" } }],
    priorityScope: "Up to five people by assigned research priority.",
    ...overrides,
  } as unknown as DashboardSummary;
}

test("parseExactDate accepts exact days only", () => {
  assert.deepEqual(parseExactDate("10 Dec 1850"), { year: 1850, month: 12, day: 10 });
  assert.deepEqual(parseExactDate("December 14, 1930"), { year: 1930, month: 12, day: 14 });
  assert.deepEqual(parseExactDate("1875-12-10"), { year: 1875, month: 12, day: 10 });
  for (const vague of ["abt 10 Dec 1870", "Dec 1850", "1850", "bet 1 Jan 1850 and 3 Jan 1850", "31 Feb 1850", "10 Dec 1850?", "", null]) {
    assert.equal(parseExactDate(vague), null, String(vague));
  }
});

test("On This Day finds exact-day anniversaries for deceased ancestors only", () => {
  const result = findOnThisDayAnniversaries(anniversaryVault(), day("2026-12-10"));
  assert.equal(result.mode, "today");
  const rows = result.items.map((item) => `${item.kind}:${item.year}:${item.people.map((p) => p.id).join("+")}`);
  assert.deepEqual(rows, ["Birth:1850:abel", "Marriage:1875:abel+bea", "Burial:1921:abel"]);
  assert.equal(result.items[0].yearsAgo, 176);
  assert.equal(result.items[0].place, "Ashford, Invented County");
  assert.equal(result.items[1].place, "Ashford, Invented County");
  const ids = result.items.flatMap((item) => item.people.map((p) => p.id));
  assert.ok(!ids.includes("lena"), "living people never contribute a date");
  assert.ok(!ids.includes("uma"), "unknown-status people never contribute a date");
  assert.ok(!ids.includes("cora"), "approximate dates are not anniversaries");
  assert.ok(!result.items.some((item) => /graduation|residence|census/i.test(item.kind)), "events with living, unknown or no people are skipped");
});

test("On This Day falls back to the coming week, across the year boundary, and says nothing when nothing matches", () => {
  const week = findOnThisDayAnniversaries(anniversaryVault(), day("2026-12-12"));
  assert.equal(week.mode, "week");
  assert.deepEqual(week.items.map((item) => [item.kind, item.offsetDays]), [["Birth", -2], ["Marriage", -2], ["Burial", -2], ["Death", 2]]);
  assert.ok(week.items.every((item) => item.people.every((p) => p.id === "abel" || p.id === "bea")));

  const newYear = findOnThisDayAnniversaries(anniversaryVault(), day("2026-12-30"));
  assert.equal(newYear.mode, "week");
  assert.deepEqual(newYear.items.map((item) => [item.people[0].id, item.offsetDays, item.yearsAgo]), [["otto", 3, 127]]);

  assert.deepEqual(findOnThisDayAnniversaries(anniversaryVault(), day("2026-07-15")), { mode: "none", items: [] });
  assert.deepEqual(findOnThisDayAnniversaries(null, day("2026-12-10")), { mode: "none", items: [] });

  const onlyLiving = assembleAtlasSnapshot({ ...emptySlices(), persons: [
    person("x", "Lena", "Livingston", { living: true, birthDate: "10 Dec 1980" }),
    person("y", "Uma", "Unknown", { livingStatusUnknown: true, birthDate: "10 Dec 1931" }),
  ] }, {}, 1);
  assert.equal(findOnThisDayAnniversaries(onlyLiving, day("2026-12-10")).mode, "none");
});

test("OnThisDayCard renders an archival ledger or one calm line", () => {
  const ledger = html(<OnThisDayCard result={findOnThisDayAnniversaries(anniversaryVault(), day("2026-12-10"))} />);
  assert.match(ledger, />On this day</);
  assert.match(ledger, /176 years ago/);
  assert.match(ledger, /href="\/app\/people\/abel"/);
  assert.match(ledger, /10 December 1850 · Ashford, Invented County/);
  assert.doesNotMatch(ledger, /Livingston|Unknown-Status/);

  const week = html(<OnThisDayCard result={findOnThisDayAnniversaries(anniversaryVault(), day("2026-12-12"))} />);
  assert.match(week, />Coming up this week</);
  assert.match(week, /In 2 days/);

  const none = html(<OnThisDayCard result={{ mode: "none", items: [] }} />);
  assert.match(none, /No recorded anniversaries fall this week/);
  assert.equal(count(none, /<li/), 0);
});

test("DashboardFanHero draws real wedges that link to people and the Atlas", () => {
  const markup = html(<DashboardFanHero snapshot={fixture()} />);
  const resolved = resolveDashboardFan(fixture());
  assert.ok(resolved);
  assert.equal(resolved.includeProposed, false);
  assert.ok(resolved.ancestorsShown >= 4, "the fixture family has parents and grandparents");
  assert.ok(Math.max(...resolved.fan.arcs.map((arc) => arc.generation)) === 3, "four generations: focus plus three rings");
  assert.ok(count(markup, /data-fan-wedge=/) >= 5);
  assert.match(markup, /<path d="M/);
  assert.match(markup, /href="\/app\/people\/tom"/);
  assert.match(markup, /href="\/app\/atlas\?view=fan&amp;person=[^"&]+"/);
  assert.doesNotMatch(markup, /proposed=1/);
  assert.match(markup, /Open Visual Atlas/);
  assert.match(markup, /var\(--line-pat-pat\)/);
  assert.doesNotMatch(markup, /undefined|NaN/);
  assert.equal(lineageHue({ generation: 2, slot: 3 }), "var(--line-mat-mat)");
  assert.equal(lineageHue({ generation: 3, slot: 2 }), "var(--line-pat-mat)");
  assert.equal(lineageHue({ generation: 0, slot: 0 }), null);
});

test("DashboardFanHero shows a fresh harvest's proposed links instead of an empty fan", () => {
  const base = fixture();
  const proposedOnly: AtlasSnapshot = { ...base, relationships: base.relationships.map((row) => ({ ...row, reviewStatus: "proposed" as const })) };
  const resolved = resolveDashboardFan(proposedOnly);
  assert.ok(resolved);
  assert.equal(resolved.includeProposed, true);
  assert.ok(resolved.ancestorsShown >= 2);
  const markup = html(<DashboardFanHero snapshot={proposedOnly} />);
  assert.ok(count(markup, /data-fan-wedge=/) >= 3);
  assert.match(markup, /proposed=1/);
  assert.match(markup, /includes proposed links/);
  assert.match(markup, /stroke-dasharray="3 2"/);
});

test("DashboardFanHero falls back to the pedigree sketch without a snapshot", () => {
  for (const snapshot of [null, emptyAtlasSnapshot()]) {
    const markup = html(<DashboardFanHero snapshot={snapshot} />);
    assert.equal(count(markup, /data-fan-wedge=/), 0);
    assert.match(markup, /aria-label="Archival pedigree sketch"/);
    assert.match(markup, /href="\/app\/atlas\?view=fan"/);
    assert.doesNotMatch(markup, /undefined|NaN/);
  }
  assert.equal(resolveDashboardFan(null), null);
});

test("DashboardView renders the studio: ledger, fan, anniversaries and every working section", () => {
  const markup = html(<DashboardView summary={summary()} snapshot={anniversaryVault()} referenceDate={day("2026-12-10")} />);
  assert.match(markup, /<h1[^>]*>Your family <em>workspace<\/em><\/h1>/);
  assert.equal(count(markup, /data-ledger-figure=/), 6);
  for (const [key, href] of [["people", "/app/people"], ["places", "/app/places"], ["sources", "/app/atlas?view=xray"], ["imports", "/app/imports"], ["stories", "/app/stories"], ["research", "/app/research"]]) {
    assert.match(markup, new RegExp(`data-ledger-figure="${key}" href="${href.replace(/[?]/g, "\\?")}"`), key);
  }
  for (const heading of ["On this day", "Recently touched", "Research priorities", "Recent imports", "With your AI", "Everything in your workspace"]) {
    assert.match(markup, new RegExp(`>${heading}<`), heading);
  }
  assert.match(markup, /Find Tom&#x27;s baptism/);
  assert.match(markup, /provisional relatives await review/);
  assert.match(markup, /Choose a person for Story Writer/);
  assert.match(markup, /Visual Atlas/);
  assert.doesNotMatch(markup, /undefined|NaN|Vault · read-only/);
  assert.doesNotMatch(markup, /Livingston|Unknown-Status/);
});

test("DashboardView stays clean without a snapshot and shows a dash, not a guess, for Sources", () => {
  const ledger = dashboardLedger(summary(), null);
  assert.deepEqual(ledger.map((item) => item.value), ["15", "4", "—", "3", "2", "5"]);
  const markup = html(<DashboardView summary={summary({ recentPeople: [], recentImports: [], operationsHighlights: [], waitingTasks: [] })} snapshot={null} referenceDate={day("2026-12-10")} />);
  assert.match(markup, /Archival pedigree sketch/);
  assert.match(markup, /Anniversaries appear here once your family records can be read/);
  assert.match(markup, /No people yet/);
  assert.match(markup, /No assigned person priorities yet/);
  assert.doesNotMatch(markup, /undefined|NaN/);
});

test("the empty workspace keeps its onboarding promise and actions", () => {
  const markup = html(<DashboardView summary={summary({ firstStartEligible: true })} />);
  assert.match(markup, /Begin with someone you know\. Build the evidence from there\./);
  assert.match(markup, /href="\/app\/people\/new"/);
  assert.match(markup, /href="\/app\/imports"/);
  assert.match(markup, /Nothing is imported, researched, or published automatically/);
  assert.match(markup, /font-display/);
  assert.equal(count(markup, /data-ledger-figure=/), 0);
  assert.doesNotMatch(markup, /undefined|NaN|Vault · read-only|#[0-9a-f]{6}/i);
});

test("the private first start keeps every field, consent notice and action, with tokenized colour", () => {
  const intro = html(<PrivateFirstStartIntro />);
  assert.match(intro, /Begin with two people who belong together\./);
  assert.match(intro, /font-display/);
  const form = html(<PrivateFamilyStart />);
  for (const text of ["Given name", "Family or last name", "Are they living?", "Their known relationship", "Create an optional Queue handoff.", "Review this connection", "Known is not yet proven.", "never inferred, shared, published, or handed to an AI"]) {
    assert.ok(form.includes(text), text);
  }
  assert.equal(count(form, /type="radio"/), 7);
  assert.doesNotMatch(`${intro}${form}`, /#[0-9a-f]{6}|rgba\(|stone-\d|rose-\d|cormorant/i);
});

test("Wave 3B audit regressions: capped/connection privacy, approximate & ranged dates, local calendar day, and 44px links", () => {
  // 1a. Uncapped snapshot: event with deceased primary + living/unknown `participated_in` connection must be skipped.
  const connSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("abel", "Abel", "Marsh", { birthDate: "10 Dec 1850", birthYear: 1850 }),
        person("uma", "Uma", "Unknown-Status", { livingStatusUnknown: true }),
      ],
      events: [event("ev-conn", "marriage", "10 Dec 1875")],
      personEvents: [{ personId: "abel", eventId: "ev-conn", role: "primary" }],
      connections: [
        { id: "c1", fromKind: "person", fromId: "uma", toKind: "event", toId: "ev-conn", relation: "participated_in", state: "accepted" },
      ],
    },
    {},
    1,
  );
  const connResult = findOnThisDayAnniversaries(connSnap, { year: 2026, month: 12, day: 10 });
  assert.deepEqual(connResult.items.map((item) => item.kind), ["Birth"]);

  // 1b. Capped persons/personEvents/connections must fail closed on BOTH shared events AND embedded couple facts.
  for (const cappedTable of ["persons", "personEvents", "connections"] as const) {
    const cappedSnap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("abel", "Abel", "Marsh", { birthDate: "10 Dec 1850", birthYear: 1850 }),
          person("bea", "Bea", "Marsh", { birthDate: "12 Jun 1855", birthYear: 1855 }),
        ],
        relationships: [
          {
            id: "rel-cap",
            type: "Couple",
            person1: "abel",
            person2: "bea",
            childRelationType: null,
            reviewStatus: "accepted",
            facts: [{ type: "Marriage", year: 1875, date: "10 Dec 1875", placeId: null, placeName: "Ashford" }],
          },
        ],
        events: [event("ev-mar", "marriage", "10 Dec 1875")],
        personEvents: [{ personId: "abel", eventId: "ev-mar", role: "primary" }],
      },
      { [cappedTable]: { capped: true, scanIncomplete: true } },
      1,
    );
    const cappedResult = findOnThisDayAnniversaries(cappedSnap, { year: 2026, month: 12, day: 10 });
    assert.deepEqual(cappedResult.items.map((item) => item.kind), ["Birth"], `${cappedTable} cap hides shared event and embedded couple fact`);
  }

  // 1c. Uncapped snapshot where Atlas assembly drops a link to a missing participant flags hasOmittedParticipant and hides the event & matching couple fact.
  const omittedWitnessSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("abel", "Abel", "Marsh", { birthDate: "10 Dec 1850", birthYear: 1850 }),
        person("bea", "Bea", "Marsh", { birthDate: "12 Jun 1855", birthYear: 1855 }),
      ],
      relationships: [
        {
          id: "rel-omit",
          type: "Couple",
          person1: "abel",
          person2: "bea",
          childRelationType: null,
          reviewStatus: "accepted",
          facts: [{ type: "Marriage", year: 1875, date: "10 Dec 1875", placeId: null, placeName: "Ashford" }],
        },
      ],
      events: [event("ev-omit", "marriage", "10 Dec 1875")],
      personEvents: [
        { personId: "abel", eventId: "ev-omit", role: "primary" },
        { personId: "bea", eventId: "ev-omit", role: "primary" },
        { personId: "missing-witness", eventId: "ev-omit", role: "witness" },
      ],
    },
    {},
    1,
  );
  const omittedResult = findOnThisDayAnniversaries(omittedWitnessSnap, { year: 2026, month: 12, day: 10 });
  assert.deepEqual(omittedResult.items.map((item) => item.kind), ["Birth"]);

  // 1d. Unrelated redacted residence event on the same day NEVER suppresses a valid exact marriage between two deceased spouses.
  const sameDayDifferentKindSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [
        person("abel", "Abel", "Marsh", { birthDate: "10 Dec 1850", birthYear: 1850 }),
        person("bea", "Bea", "Marsh", { birthDate: "12 Jun 1855", birthYear: 1855 }),
        person("lena", "Lena", "Living", { living: true }),
      ],
      relationships: [
        {
          id: "rel-ok",
          type: "Couple",
          person1: "abel",
          person2: "bea",
          childRelationType: null,
          reviewStatus: "accepted",
          facts: [{ type: "Marriage", year: 1875, date: "10 Dec 1875", placeId: null, placeName: "Ashford" }],
        },
      ],
      events: [event("ev-res", "residence", "10 Dec 1875")],
      personEvents: [
        { personId: "abel", eventId: "ev-res", role: "primary" },
        { personId: "lena", eventId: "ev-res", role: "witness" },
      ],
    },
    {},
    1,
  );
  const diffKindResult = findOnThisDayAnniversaries(sameDayDifferentKindSnap, { year: 2026, month: 12, day: 10 });
  assert.deepEqual(diffKindResult.items.map((item) => item.kind), ["Birth", "Marriage"]);

  // 1e. Omitted witness on a couple relationship (both accepted and proposed, both connection directions) hides BOTH the embedded fact AND a standalone marriage event.
  for (const reviewStatus of ["accepted", "proposed"] as const) {
    for (const dir of ["p2r", "r2p"] as const) {
      const coupleOmitSnap = assembleAtlasSnapshot(
        {
          ...emptySlices(),
          persons: [
            person("abel", "Abel", "Marsh", { birthDate: "10 Dec 1850", birthYear: 1850 }),
            person("bea", "Bea", "Marsh", { birthDate: "12 Jun 1855", birthYear: 1855 }),
          ],
          relationships: [
            {
              id: "rel-co",
              type: "Couple",
              person1: "abel",
              person2: "bea",
              childRelationType: null,
              reviewStatus,
              facts: [{ type: "Marriage", year: 1875, date: "10 Dec 1875", placeId: null, placeName: "Ashford" }],
            },
          ],
          events: [event("ev-co", "marriage", "10 Dec 1875")],
          personEvents: [
            { personId: "abel", eventId: "ev-co", role: "primary" },
            { personId: "bea", eventId: "ev-co", role: "primary" },
          ],
          connections: [
            dir === "p2r"
              ? { id: "c-co", fromKind: "person", fromId: "missing-wit", toKind: "relationship", toId: "rel-co", relation: "witnessed", state: "accepted" }
              : { id: "c-co", fromKind: "relationship", fromId: "rel-co", toKind: "person", toId: "missing-wit", relation: "witnessed", state: "accepted" },
          ],
        },
        {},
        1,
      );
      const coupleOmitRes = findOnThisDayAnniversaries(coupleOmitSnap, { year: 2026, month: 12, day: 10 });
      assert.deepEqual(coupleOmitRes.items.map((item) => item.kind), ["Birth"], `omitted couple witness (${reviewStatus}, ${dir}) hides standalone marriage`);
    }
  }

  // 1f. Byte-trimming dangling connections preserves hasOmittedParticipant so the marriage stays hidden even when visible row count doesn't drop.
  const trimBaseSlices = {
    ...emptySlices(),
    persons: [
      person("abel", "Abel", "Marsh", { birthDate: "10 Dec 1850", birthYear: 1850 }),
      person("bea", "Bea", "Marsh", { birthDate: "12 Jun 1855", birthYear: 1855 }),
    ],
    relationships: [
      {
        id: "rel-trim",
        type: "Couple" as const,
        person1: "abel",
        person2: "bea",
        childRelationType: null,
        reviewStatus: "accepted" as const,
        facts: [{ type: "Marriage", year: 1875, date: "10 Dec 1875", placeId: null, placeName: "Ashford" }],
      },
    ],
    events: [event("ev-trim", "marriage", "10 Dec 1875")],
    personEvents: [
      { personId: "abel", eventId: "ev-trim", role: "primary" as const },
      { personId: "bea", eventId: "ev-trim", role: "primary" as const },
    ],
    connections: [
      { id: "c-live", fromKind: "person" as const, fromId: "abel", toKind: "event" as const, toId: "ev-trim", relation: "participated_in", state: "accepted" as const },
      { id: "c-dangling", fromKind: "person" as const, fromId: "missing-wit", toKind: "event" as const, toId: "ev-trim", relation: "participated_in", state: "accepted" as const },
    ],
  };
  const fullSnap = assembleAtlasSnapshot(trimBaseSlices, {}, 1);
  // Trigger byte trim just below full size so TRIM_ORDER trims `connections` while retaining `events`.
  const trimmedSnap = assembleAtlasSnapshot(trimBaseSlices, {}, 1, { maxBytes: atlasSnapshotByteSize(fullSnap) - 10 });
  assert.equal(fullSnap.events[0]?.hasOmittedParticipant, true);
  assert.equal(trimmedSnap.events.length, 1);
  assert.equal(trimmedSnap.events[0]?.hasOmittedParticipant, true, "byte trimming never erases hasOmittedParticipant");
  assert.deepEqual(
    findOnThisDayAnniversaries(trimmedSnap, { year: 2026, month: 12, day: 10 }).items.map((item) => item.kind),
    ["Birth"],
  );

  // 2. Structured approximate / range / endDate qualifiers survive Atlas projection and exclude anniversaries.
  const approxPerson = projectPersonBase({
    _id: "p-approx",
    name: { given: "Cora", surname: "Fenn" },
    sex: "female",
    living: false,
    birth: { date: { original: "10 Dec 1850", year: 1850, approximate: true } },
    death: { date: { original: "10 Dec 1920", year: 1920, formal: "A+1920-12-10" } },
    researchStatus: "basic",
  });
  const exactPartner = projectPersonBase({
    _id: "p-exact",
    name: { given: "Abel", surname: "Marsh" },
    sex: "male",
    living: false,
    birth: { date: { original: "10 Dec 1848", year: 1848 } },
    researchStatus: "basic",
  });
  const approxRel = projectRelationship({
    _id: "r-approx",
    type: "Couple",
    person1: "p-approx",
    person2: "p-exact",
    reviewStatus: "accepted",
    facts: [{ type: "Marriage", date: { original: "10 Dec 1875", year: 1875, approximate: true } }],
  });
  const rangedEvent = projectEvent({
    _id: "e-range",
    type: "residence",
    date: { original: "10 Dec 1880", year: 1880, range: true },
    endDate: { original: "15 Dec 1885", year: 1885 },
  });
  assert.ok(approxRel && rangedEvent);
  const qualifierSnap = assembleAtlasSnapshot(
    {
      ...emptySlices(),
      persons: [approxPerson, exactPartner],
      relationships: [approxRel],
      events: [rangedEvent],
      personEvents: [{ personId: "p-exact", eventId: "e-range", role: "primary" }],
    },
    {},
    1,
  );
  const qualifierResult = findOnThisDayAnniversaries(qualifierSnap, { year: 2026, month: 12, day: 10 });
  assert.deepEqual(
    qualifierResult.items.map((item) => `${item.kind}:${item.year}:${item.people[0]?.id}`),
    ["Birth:1848:p-exact"],
  );

  // 3. CalendarDay evaluates local dates cleanly and SSR without referenceDate defers to browser local date.
  const jan1 = findOnThisDayAnniversaries(anniversaryVault(), { year: 2027, month: 1, day: 1 });
  assert.equal(jan1.mode, "week");
  assert.equal(jan1.items[0]?.offsetDays, 1);
  const ssrDefer = html(<OnThisDayCard snapshot={anniversaryVault()} available />);
  assert.match(ssrDefer, /Checking recorded anniversaries for your local date/);

  // 4. Mobile 44px touch targets on fallback fan link and inline anniversary person links.
  const fallbackHtml = html(<DashboardFanHero snapshot={null} />);
  assert.match(fallbackHtml, /min-h-11[^>]*>Open Visual Atlas/);
  const cardHtml = html(<OnThisDayCard result={findOnThisDayAnniversaries(anniversaryVault(), { year: 2026, month: 12, day: 10 })} />);
  assert.match(cardHtml, /min-h-11[^>]*>Abel Marsh/);
});
