/**
 * Focused unit & render tests for Wave 2C Comparative Timeline and Standalone Timeline:
 * collision clustering, distinct genealogical event icons, Ink & Pencil trust grammar,
 * InlineFilterRows (Who/People/Events/Overlays), HelpToggle legend, sr-only heading,
 * living-person honesty, and TimelineWorkspace links/controls.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TIMELINE_CLUSTER_THRESHOLD_PCT,
  TimelineEventIcon,
  TimelineView,
  buildTimelineEventFilterOptions,
  classifyTimelineEventKind,
  clusterTimelineEvents,
  nextTimelineEventActivation,
  type TimelineEventKind,
} from "../components/atlas/TimelineView";
import { TimelineWorkspace } from "../components/atlas/TimelineWorkspace";
import { indexAtlas, lifespanLabel } from "../lib/atlas/graph";
import { assembleAtlasSnapshot, emptyAtlasSnapshot } from "../lib/atlas/snapshot";
import { buildComparativeTimeline, type TimelineEventMark } from "../lib/atlas/timeline";
import type { AtlasEvent } from "../lib/atlas/types";
import { emptySlices, fixture, person } from "./lib/atlasFixture";

const noop = () => {};
const html = (node: React.ReactElement) => renderToStaticMarkup(node);

function mark(
  eventId: string,
  label: string,
  year: number,
  extra: Partial<TimelineEventMark> = {},
): TimelineEventMark {
  return {
    eventId,
    label,
    year,
    endYear: null,
    place: null,
    role: "primary",
    sourced: false,
    ...extra,
  };
}

function makeEvent(
  id: string,
  type: string,
  year: number | null,
  extra: Partial<AtlasEvent> = {},
): AtlasEvent {
  return {
    id,
    type,
    label: type.charAt(0).toUpperCase() + type.slice(1).replaceAll("_", " "),
    year,
    date: year !== null ? String(year) : null,
    endYear: null,
    placeId: null,
    placeName: null,
    description: null,
    ...extra,
  };
}

describe("collision clustering (clusterTimelineEvents)", () => {
  test("groups nearby events within threshold and keeps distant events separate", () => {
    assert.deepEqual(clusterTimelineEvents([], 1850, 1950), []);

    // Span = 100 years, default threshold = 7.6% (7.6 years, >= 44px center-to-center on min-w-[820px] track).
    const events: TimelineEventMark[] = [
      mark("e-late", "Death", 1940, { sourced: true }),
      mark("e-b", "Census", 1901, { sourced: true }),
      mark("e-a", "Marriage", 1900, { sourced: true }),
      mark("e-c", "Residence", 1902, { sourced: false }),
      mark("e-early", "Birth", 1860, { sourced: true }),
    ];
    const snapshotBefore = events.map((item) => item.eventId);
    const clusters = clusterTimelineEvents(events, 1850, 1950);

    // Caller array is never mutated.
    assert.deepEqual(events.map((item) => item.eventId), snapshotBefore);
    assert.equal(clusters.length, 3);

    // Singleton Birth at 1860 -> 10%.
    assert.deepEqual(clusters[0]!.marks.map((item) => item.eventId), ["e-early"]);
    assert.equal(clusters[0]!.positionPct, 10);
    assert.equal(clusters[0]!.allSourced, true);
    assert.equal(clusters[0]!.anySourced, true);

    // Clustered 1900 + 1901 + 1902 -> 1 cluster of 3, mixed sourcing.
    assert.deepEqual(clusters[1]!.marks.map((item) => item.eventId), ["e-a", "e-b", "e-c"]);
    assert.equal(clusters[1]!.id, "e-a+e-b+e-c");
    assert.equal(clusters[1]!.anchorYear, 1901);
    assert.equal(clusters[1]!.allSourced, false);
    assert.equal(clusters[1]!.anySourced, true);

    // Singleton Death at 1940 -> 90%.
    assert.deepEqual(clusters[2]!.marks.map((item) => item.eventId), ["e-late"]);
    assert.equal(clusters[2]!.positionPct, 90);
    assert.equal(clusters[2]!.allSourced, true);
  });

  test("guarantees non-overlapping cluster separation on dense multi-year runs and safe clamping", () => {
    const dense = [1900, 1901, 1902, 1904, 1905, 1907, 1908, 1912, 1913, 1930].map((year, idx) =>
      mark(`e${idx}`, "Residence", year, { sourced: idx % 2 === 0 }),
    );
    const clusters = clusterTimelineEvents(dense, 1880, 1980, TIMELINE_CLUSTER_THRESHOLD_PCT);
    assert.ok(clusters.length >= 2 && clusters.length < dense.length, "dense events compress into clean clusters");
    for (let i = 1; i < clusters.length; i++) {
      const gap = clusters[i]!.positionPct - clusters[i - 1]!.positionPct;
      assert.ok(
        gap > TIMELINE_CLUSTER_THRESHOLD_PCT,
        `cluster ${i} (${clusters[i]!.positionPct.toFixed(2)}%) and ${i - 1} (${clusters[i - 1]!.positionPct.toFixed(2)}%) stay separated beyond threshold`,
      );
    }

    // Degenerate zero-year span clamps cleanly without NaN or Infinity.
    const degenerate = clusterTimelineEvents([mark("a", "Birth", 1900), mark("b", "Baptism", 1900)], 1900, 1900);
    assert.equal(degenerate.length, 1);
    assert.equal(degenerate[0]!.marks.length, 2);
    assert.ok(Number.isFinite(degenerate[0]!.positionPct) && degenerate[0]!.positionPct >= 0 && degenerate[0]!.positionPct <= 100);

    // 1760-1935 track with 1835 Census+Residence and 1841 Marriage merges into one cluster so 44px touch targets never collide.
    const closeTouch = clusterTimelineEvents(
      [mark("c1", "Census", 1835), mark("r1", "Residence", 1835), mark("m1", "Marriage", 1841)],
      1760,
      1935,
    );
    assert.equal(closeTouch.length, 1);
    assert.equal(closeTouch[0]!.marks.length, 3);
  });

  test("1st tap inspects an event, 2nd tap on the same event focuses the person, and switching events inspects the new event", () => {
    const census = mark("e-census", "Census", 1910, { sourced: true });
    const marriage = mark("e-marriage", "Marriage", 1922, { sourced: false });

    const first = nextTimelineEventActivation(null, "ada", census);
    assert.equal(first.action, "inspect");
    assert.deepEqual(first.nextActive, { kind: "event", personId: "ada", mark: census });

    const secondSame = nextTimelineEventActivation(first.nextActive, "ada", census);
    assert.equal(secondSame.action, "focus");

    const switchEvent = nextTimelineEventActivation(first.nextActive, "ada", marriage);
    assert.equal(switchEvent.action, "inspect");
    assert.deepEqual(switchEvent.nextActive, { kind: "event", personId: "ada", mark: marriage });

    const fromCluster = nextTimelineEventActivation(
      { kind: "cluster", personId: "ada", clusterId: "e-census+e-marriage" },
      "ada",
      census,
    );
    assert.equal(fromCluster.action, "inspect");
  });
});

describe("distinct genealogical event icons and Ink & Pencil trust grammar", () => {
  test("classifies genealogical event types and renders 7 visually distinct SVG glyphs", () => {
    assert.equal(classifyTimelineEventKind("birth", "Birth"), "birth");
    assert.equal(classifyTimelineEventKind("marriage", "Marriage"), "marriage");
    assert.equal(classifyTimelineEventKind("death", "Death"), "death");
    assert.equal(classifyTimelineEventKind("burial", "Burial"), "burial");
    assert.equal(classifyTimelineEventKind("funeral", "Funeral"), "burial");
    assert.equal(classifyTimelineEventKind("cremation", "Cremation"), "burial");
    assert.equal(classifyTimelineEventKind("census", "Census"), "census");
    assert.equal(classifyTimelineEventKind("residence", "Residence"), "residence");
    assert.equal(classifyTimelineEventKind("immigration", "Immigration"), "residence");
    assert.equal(classifyTimelineEventKind("arrival", "Arrival"), "residence");
    assert.equal(classifyTimelineEventKind("migration", "Migration"), "residence");
    assert.equal(classifyTimelineEventKind("land_record", "Land record"), "residence");
    assert.equal(classifyTimelineEventKind("baptism", "Baptism"), "other");
    assert.equal(classifyTimelineEventKind("custom", "Ship arrival"), "residence");
    assert.equal(classifyTimelineEventKind(null, "Marriage"), "marriage");

    const kinds: TimelineEventKind[] = ["birth", "marriage", "death", "burial", "census", "residence", "other"];
    const shapes = new Set<string>();
    for (const kind of kinds) {
      const svg = html(<TimelineEventIcon kind={kind} />);
      assert.match(svg, new RegExp(`data-event-kind="${kind}"`));
      assert.match(svg, /aria-hidden="true"/);
      shapes.add(svg.replace(/data-event-kind="[^"]+"/, ""));
    }
    assert.equal(shapes.size, 7, "every genealogical event kind draws a distinct icon shape");
  });

  test("TimelineView renders distinct event icons, numbered clusters, Ink & Pencil trust styling, and 44px targets without raw titles", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("elena", "Elena", "Vance", { sex: "female", birthYear: 1840, deathYear: 1920 }),
          person("marco", "Marco", "Vance", { sex: "male", birthYear: 1842, deathYear: 1915 }),
        ],
        relationships: [
          { id: "r1", type: "Couple", person1: "elena", person2: "marco", childRelationType: null, reviewStatus: "accepted", facts: [] },
        ],
        events: [
          makeEvent("ev-birth", "birth", 1840, { date: "14 Apr 1840", placeName: "York, England" }),
          makeEvent("ev-census", "census", 1855, { placeName: "York, England" }),
          makeEvent("ev-marriage", "marriage", 1868, { placeName: "Boston, Massachusetts" }),
          makeEvent("ev-res", "residence", 1885, { placeName: "Salem, Massachusetts" }),
          makeEvent("ev-death", "death", 1920, { placeName: "Boston, Massachusetts" }),
          makeEvent("ev-burial", "burial", 1920, { placeName: "Mount Auburn Cemetery" }),
          // Cluster of 3 events for Marco in 1880-1881.
          makeEvent("ev-m1", "census", 1880, { placeName: "Boston, Massachusetts" }),
          makeEvent("ev-m2", "residence", 1880, { placeName: "Boston, Massachusetts" }),
          makeEvent("ev-m3", "immigration", 1881, { placeName: "Boston, Massachusetts" }),
        ],
        personEvents: [
          { personId: "elena", eventId: "ev-birth", role: "primary" },
          { personId: "elena", eventId: "ev-census", role: "primary" },
          { personId: "elena", eventId: "ev-marriage", role: "primary" },
          { personId: "elena", eventId: "ev-res", role: "primary" },
          { personId: "elena", eventId: "ev-death", role: "primary" },
          { personId: "elena", eventId: "ev-burial", role: "primary" },
          { personId: "marco", eventId: "ev-m1", role: "primary" },
          { personId: "marco", eventId: "ev-m2", role: "primary" },
          { personId: "marco", eventId: "ev-m3", role: "primary" },
        ],
        sources: [
          { id: "s1", title: "Parish register", type: "church_record", repository: null, recordDate: "1840", recordYear: 1840, startYear: null, endYear: null, recordPlaceId: null },
        ],
        citations: [
          { id: "c1", sourceId: "s1", page: "p. 12", confidence: "high", isEvidence: true, conflictsWith: [] },
        ],
        citationLinks: [
          { citationId: "c1", targetType: "event", targetId: "ev-birth" },
          { citationId: "c1", targetType: "event", targetId: "ev-census" },
        ],
      },
      {},
      1,
    );

    const markup = html(
      <TimelineView snapshot={snap} focusId="elena" selectedId="elena" onSelect={noop} onFocus={noop} />,
    );

    // Distinct single-event icons rendered on Elena's track (death + burial in 1920 cluster into 2).
    assert.match(markup, /data-timeline-marker="event" data-event-kind="birth" data-trust="sourced"/);
    assert.match(markup, /data-timeline-marker="event" data-event-kind="census" data-trust="sourced"/);
    assert.match(markup, /data-timeline-marker="event" data-event-kind="marriage" data-trust="unsourced"/);
    assert.match(markup, /data-timeline-marker="event" data-event-kind="residence" data-trust="unsourced"/);

    // Death + Burial in 1920 collapse cleanly into a cluster of 2, and Marco's 1880-1881 events into a cluster of 3.
    assert.match(markup, /data-timeline-marker="cluster" data-cluster-count="2"/);
    assert.match(markup, /aria-label="2 events \(1920\): Burial 1920; Death 1920\. Activate to inspect\."/);
    assert.match(markup, /data-timeline-marker="cluster" data-cluster-count="3"/);
    assert.match(markup, /aria-label="3 events \(1880–1881\): Census 1880; Residence 1880; Immigration 1881\. Activate to inspect\."/);

    // Ink & Pencil trust styling: solid ink for sourced, dashed pencil for unsourced.
    assert.match(markup, /border-solid border-ink/);
    assert.match(markup, /border-dashed border-pencil-stroke/);
    assert.match(markup, /data-lifespan-trust="ink"/, "Elena has sourced events -> solid ink lifespan");
    assert.match(markup, /data-lifespan-trust="pencil"/, "Marco has no citations -> dashed pencil lifespan");

    // 44px touch targets on track buttons + IconTip preview, zero rotated diamonds, zero native title tooltips.
    assert.match(markup, /data-timeline-marker="event"[^>]*min-h-11 min-w-11/);
    assert.match(markup, /data-icon-tip=""/);
    assert.doesNotMatch(markup, /rotate-45/, "identical rotated diamonds are gone");
    assert.doesNotMatch(markup, /\stitle=/, "never renders raw clipped title= tooltips");
    assert.doesNotMatch(markup, /undefined|NaN/);
  });

  test("burial and death render individually when separated on the track", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [person("p1", "Clara", "Stone", { birthYear: 1850, deathYear: 1920 })],
        events: [
          makeEvent("e1", "death", 1915),
          makeEvent("e2", "burial", 1922),
        ],
        personEvents: [
          { personId: "p1", eventId: "e1", role: "primary" },
          { personId: "p1", eventId: "e2", role: "primary" },
        ],
      },
      {},
      1,
    );
    const markup = html(<TimelineView snapshot={snap} focusId="p1" selectedId="p1" onSelect={noop} onFocus={noop} />);
    assert.match(markup, /data-timeline-marker="event" data-event-kind="death"/);
    assert.match(markup, /data-timeline-marker="event" data-event-kind="burial"/);
  });
});

describe("InlineFilterRows, dynamic Events filter, HelpToggle, and sr-only heading", () => {
  test("Events filter category only shows event kinds actually present in the timeline", () => {
    const birthCensusOnly = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [person("p1", "Nora", "Gray", { birthYear: 1880, deathYear: 1950 })],
        events: [
          makeEvent("eb", "birth", 1880),
          makeEvent("ec", "census", 1900),
          makeEvent("ec2", "census", 1910),
        ],
        personEvents: [
          { personId: "p1", eventId: "eb", role: "primary" },
          { personId: "p1", eventId: "ec", role: "primary" },
          { personId: "p1", eventId: "ec2", role: "primary" },
        ],
      },
      {},
      1,
    );

    const tl = buildComparativeTimeline(birthCensusOnly, ["p1"]);
    const options = buildTimelineEventFilterOptions(tl.rows, indexAtlas(birthCensusOnly).events);
    assert.deepEqual(options, [
      { value: "birth", label: "Birth", count: 1 },
      { value: "census", label: "Census", count: 2 },
    ]);

    const openEvents = html(
      <TimelineView
        snapshot={birthCensusOnly}
        focusId="p1"
        selectedId="p1"
        onSelect={noop}
        onFocus={noop}
        defaultOpenFilter="events"
      />,
    );
    const eventsRow = openEvents.match(/role="group" aria-label="Events options"[\s\S]*?<\/div>/)?.[0] ?? "";
    assert.ok(eventsRow, "Events options row renders");
    assert.match(eventsRow, />Birth</);
    assert.match(eventsRow, />Census</);
    assert.doesNotMatch(eventsRow, />Marriage<|>Death<|>Burial<|>Residence</, "absent event kinds never appear");

    // Snapshot with zero dated events omits the Events category entirely.
    const noEvents = assembleAtlasSnapshot(
      { ...emptySlices(), persons: [person("p1", "Quiet", "Life", { birthYear: 1880, deathYear: 1940 })] },
      {},
      1,
    );
    const noEventsMarkup = html(
      <TimelineView snapshot={noEvents} focusId="p1" selectedId="p1" onSelect={noop} onFocus={noop} />,
    );
    assert.doesNotMatch(noEventsMarkup, /category-events/, "no empty Events category when timeline has 0 events");
  });

  test("renders InlineFilterRows in usage order, HelpToggle legend, sr-only heading, and zero wrapping pill wall", () => {
    const markup = html(
      <TimelineView snapshot={fixture()} focusId="ada" selectedId="ada" onSelect={noop} onFocus={noop} />,
    );

    // Exact sr-only heading preserved; no visible duplicate <h2> or 2-line prose wall.
    assert.match(markup, /<h2 id="timeline-heading" class="sr-only">Comparative Timeline<\/h2>/);
    assert.equal((markup.match(/<h2\b/g) ?? []).length, 1, "no duplicate <h2>");
    assert.doesNotMatch(markup, /Lives side by side with dated events/);
    assert.doesNotMatch(markup, /id="timeline-add"/, "old wrapping pill wall search input is gone");

    // InlineFilterRows region renders categories ordered by usage: Who -> People -> Events -> Overlays.
    assert.match(markup, /role="region" aria-label="Filters"/);
    assert.doesNotMatch(markup, />Clear</, "Clear stays hidden until a filter is active");
    const whoPos = markup.indexOf("category-who");
    const peoplePos = markup.indexOf("category-people");
    const eventsPos = markup.indexOf("category-events");
    const overlaysPos = markup.indexOf("category-overlays");
    assert.ok(whoPos > 0 && whoPos < peoplePos && peoplePos < eventsPos && eventsPos < overlaysPos, "usage order Who > People > Events > Overlays");

    // HelpToggle starts closed and holds the reading guide + icon & Ink/Pencil legend.
    assert.match(markup, /aria-label="How to read the timeline and symbol key" aria-expanded="false"/);
    assert.match(markup, /Solid ink: sourced, established/);
    assert.match(markup, /Dashed pencil: unsourced, estimated or proposed/);
    assert.match(markup, /Clustered events on one track \(tap to expand\)/);

    // Open Who, People, Overlays rows verify exact options & inline finder.
    const whoOpen = html(
      <TimelineView snapshot={fixture()} focusId="ada" selectedId="ada" onSelect={noop} onFocus={noop} defaultOpenFilter="who" />,
    );
    assert.match(whoOpen, /Immediate family/);
    assert.match(whoOpen, /Ancestors/);
    assert.match(whoOpen, /Descendants/);

    const peopleOpen = html(
      <TimelineView snapshot={fixture()} focusId="ada" selectedId="ada" onSelect={noop} onFocus={noop} defaultOpenFilter="people" />,
    );
    assert.match(peopleOpen, /type="search"[^>]*aria-label="Find people"/, "inline finder appears for snapshot people");
    assert.match(peopleOpen, /Ada Reed/);
    assert.match(peopleOpen, /Gus Penn/, "non-scoped snapshot people are selectable via People finder");

    const overlaysOpen = html(
      <TimelineView snapshot={fixture()} focusId="ada" selectedId="ada" onSelect={noop} onFocus={noop} defaultOpenFilter="overlays" />,
    );
    assert.match(overlaysOpen, /Historical eras/);
    assert.match(overlaysOpen, /Source gaps/);
  });

  test("TimelineView and TimelineWorkspace use theme tokens only (no hard-coded palette classes)", () => {
    for (const file of ["components/atlas/TimelineView.tsx", "components/atlas/TimelineWorkspace.tsx"]) {
      const source = readFileSync(file, "utf8");
      assert.doesNotMatch(source, /\b(?:text|bg|border|fill|stroke|ring)-(?:stone|amber|zinc|gray|slate|neutral)-\d/, file);
      assert.doesNotMatch(source, /light-island/, file);
    }
  });
});

describe("living-person privacy and TimelineWorkspace integration", () => {
  test("displays living, livingStatusUnknown, vitalConflict, and proposed relatives honestly", () => {
    const snap = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("liv", "Sam", "Living", { living: true, birthYear: 1965 }),
          person("unk", "Pat", "Mystery", { living: true, livingStatusUnknown: true, birthYear: 1957 }),
          person("con", "Val", "Conflict", { living: true, birthYear: 1920, deathYear: 1988 }),
          person("prop", "Mae", "Proposed", { sex: "female", birthYear: 1938, deathYear: 2010 }),
        ],
        relationships: [
          { id: "r1", type: "ParentChild", person1: "unk", person2: "liv", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r2", type: "Couple", person1: "liv", person2: "con", childRelationType: null, reviewStatus: "accepted", facts: [] },
          { id: "r3", type: "ParentChild", person1: "prop", person2: "liv", childRelationType: null, reviewStatus: "proposed", facts: [] },
        ],
      },
      {},
      1,
    );

    const establishedMarkup = html(
      <TimelineView snapshot={snap} focusId="liv" selectedId="liv" includeProposed={false} onSelect={noop} onFocus={noop} />,
    );
    assert.match(establishedMarkup, /b\. 1965/, "living person shows birth year honestly without fabricated death year");
    assert.match(establishedMarkup, /b\. 1957 · status unknown/, "livingStatusUnknown is labelled honestly");
    assert.match(establishedMarkup, /1920–1988 \(living flag conflict\)/);
    assert.match(establishedMarkup, /data-lifespan-trust="conflict"/);
    assert.doesNotMatch(establishedMarkup, /Mae Proposed/, "proposed relative stays hidden until opted in");

    const proposedMarkup = html(
      <TimelineView snapshot={snap} focusId="liv" selectedId="liv" includeProposed onSelect={noop} onFocus={noop} />,
    );
    assert.match(proposedMarkup, /Mae Proposed/);
    assert.match(proposedMarkup, /proposed/);
    assert.match(proposedMarkup, /data-lifespan-trust="pencil"/);
  });

  test("TimelineWorkspace keeps compact header, Focus chip, Atlas links, proposed opt-in, and empty state", () => {
    const defaultMarkup = html(<TimelineWorkspace snapshot={fixture()} initialPersonId="ABCD-123" />);
    assert.match(defaultMarkup, /<h1[^>]*>Timeline<\/h1>/);
    assert.match(defaultMarkup, /data-focus-chip=""/);
    assert.match(defaultMarkup, /Ada Reed/, "FamilySearch ID resolves to Ada Reed");
    assert.match(defaultMarkup, /href="\/app\/atlas\?view=timeline&amp;person=ada"/);
    assert.match(defaultMarkup, /<h2 id="timeline-heading" class="sr-only">Comparative Timeline<\/h2>/);
    assert.match(defaultMarkup, /Dated events/);
    assert.doesNotMatch(defaultMarkup, /Story Studio · read-only/, "old kicker removed");
    assert.doesNotMatch(defaultMarkup, /Compare lives side by side, see the eras/, "old prose wall removed");

    // Proposed-only vault shows the compact opt-in strip with "Show proposed family"; opting in updates Atlas link.
    const harvest = assembleAtlasSnapshot(
      {
        ...emptySlices(),
        persons: [
          person("a1", "Ana", "Tree", { birthYear: 1960 }),
          person("a2", "Ben", "Tree", { sex: "male", birthYear: 1930, deathYear: 2005 }),
        ],
        relationships: [
          { id: "rp1", type: "ParentChild", person1: "a2", person2: "a1", childRelationType: null, reviewStatus: "proposed", facts: [] },
        ],
      },
      {},
      1,
    );
    const harvestDefault = html(<TimelineWorkspace snapshot={harvest} initialPersonId="a1" />);
    assert.match(harvestDefault, /Show proposed family/);
    assert.match(harvestDefault, /href="\/app\/atlas\?view=timeline&amp;person=a1"/);

    const harvestProposed = html(<TimelineWorkspace snapshot={harvest} initialPersonId="a1" initialIncludeProposed />);
    assert.doesNotMatch(harvestProposed, /Show proposed family/, "opt-in strip hides once proposed links are shown");
    assert.match(harvestProposed, /href="\/app\/atlas\?view=timeline&amp;person=a1&amp;proposed=1"/);
    assert.match(harvestProposed, /Ben Tree/);

    // Empty vault falls back honestly to AtlasEmptyState.
    const emptyMarkup = html(<TimelineWorkspace snapshot={emptyAtlasSnapshot()} initialPersonId={null} />);
    assert.match(emptyMarkup, /has no people yet/);
    assert.match(emptyMarkup, /href="\/app\/people\/new"/);

    // Standalone timeline and view both apply min-w-0 grid-cols-[minmax(0,1fr)] so 390px viewports never clip Add or Help.
    assert.match(defaultMarkup, /grid min-w-0 grid-cols-\[minmax\(0,1fr\)\]/);
  });
});

test("timeline lifespan labels distinguish undated death from unknown status", () => {
  const undated = { birthYear: 1852, deathYear: null, living: false };
  assert.equal(lifespanLabel(undated), "1852 · deceased, date unknown");
  assert.equal(lifespanLabel({ ...undated, birthYear: null }), "Deceased, date unknown");
  assert.equal(lifespanLabel({ ...undated, livingStatusUnknown: true }), "b. 1852 · status unknown");
});
