import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { AdminPageHeader, AdminUsageHeader } from "../components/admin/commandCenter/AdminCommandCenter";
import type { AdminUsageData } from "../components/admin/commandCenter/contract";
import { AdminUsageReport } from "../components/admin/AdminUsageReport";
import { ActivityLedger } from "../components/activity/ActivityLedger";
import { FamilySheetPage } from "../components/atlas/FamilySheetPage";
import { VisualAtlas } from "../components/atlas/VisualAtlas";
import { ProvenanceIcon, subscribeProvenanceTime } from "../components/design/ProvenanceMark";
import { UtcDate } from "../components/design/UtcDate";
import { formatQueueWatchExpiry } from "../components/layout/queueCapture/QueueWatchDialog";
import { QueueOriginRecordView } from "../components/queue/QueueOriginRecordView";
import { formatPersonHistoryTimestamp } from "../components/vault/PersonHistory";
import { periodLabel } from "../lib/activity/history";
import { activityDate } from "../lib/activity/window";
import {
  MAX_VALID_DATE_MS,
  isValidTimestampMs,
  safeDate,
  safeFormatTimestamp,
  safeIsoDate,
  safeIsoString,
} from "../lib/timestamps";
import type { ResearchLogRow } from "../lib/vault/collectionRows";
import { fixture } from "./lib/atlasFixture";

const VALID_TS = Date.UTC(2025, 0, 15, 12, 30, 0);
const BAD_TIMESTAMPS = [1e16, -1e16, MAX_VALID_DATE_MS + 1, -MAX_VALID_DATE_MS - 1, NaN, Infinity, -Infinity];

const STUB_ROUTER: AppRouterInstance = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
};

function makeUsageData(generatedAt: number): AdminUsageData {
  return {
    generatedAt,
    storage: {
      convexBytes: 1_024,
      b2Bytes: 2_048,
      quotaBytes: 10_000,
      dedupeSavedBytes: 0,
    },
    recordsByType: [],
    daily: [
      {
        metric: "people",
        label: "People",
        points: [
          { day: "2024-12-01", value: 10 },
          { day: "2025-01-10", value: 25 },
          { day: "2025-01-15", value: 30 },
        ],
      },
    ],
    topAccounts: [],
    failingUploads: [
      {
        id: "u-1",
        accountLabel: "Example",
        bytes: 128,
        startedAt: generatedAt,
        state: "failed",
      },
    ],
  };
}

test("lib/timestamps validates range boundaries and safely formats dates", () => {
  const utcFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

  for (const valid of [0, VALID_TS, MAX_VALID_DATE_MS, -MAX_VALID_DATE_MS]) {
    assert.equal(isValidTimestampMs(valid), true);
    assert.ok(safeDate(valid) instanceof Date);
    assert.equal(typeof safeIsoString(valid), "string");
    assert.equal(typeof safeIsoDate(valid), "string");
  }
  assert.equal(safeIsoString(VALID_TS), "2025-01-15T12:30:00.000Z");
  assert.equal(safeIsoDate(VALID_TS), "2025-01-15");
  assert.equal(safeFormatTimestamp(VALID_TS, utcFormat), "Jan 15, 2025");

  for (const bad of [...BAD_TIMESTAMPS, null, undefined, "2025-01-15"]) {
    assert.equal(isValidTimestampMs(bad), false);
    assert.equal(safeDate(bad), null);
    assert.equal(safeIsoString(bad), null);
    assert.equal(safeIsoDate(bad), null);
    assert.equal(safeFormatTimestamp(bad, utcFormat), "Not recorded");
    assert.equal(safeFormatTimestamp(bad, utcFormat, "Custom fallback"), "Custom fallback");
  }
});

test("AdminPageHeader, AdminUsageHeader, and AdminUsageReport guard out-of-range timestamps", () => {
  const validPageHeader = renderToStaticMarkup(
    <AdminPageHeader title="Site Admin" generatedAt={VALID_TS} now={VALID_TS} />,
  );
  assert.match(validPageHeader, /<time dateTime="2025-01-15T12:30:00\.000Z">/);

  const validUsageHeader = renderToStaticMarkup(
    <AdminUsageHeader generatedAt={VALID_TS} now={VALID_TS} period="30d" />,
  );
  assert.match(validUsageHeader, /<time dateTime="2025-01-15T12:30:00\.000Z">/);

  const validReport = renderToStaticMarkup(
    <AppRouterContext.Provider value={STUB_ROUTER}>
      <AdminUsageReport data={makeUsageData(VALID_TS)} measured={{ storage: true, week: true, month: true }} />
    </AppRouterContext.Provider>,
  );
  assert.match(validReport, /<time dateTime="2025-01-15T12:30:00\.000Z">/);

  for (const bad of [...BAD_TIMESTAMPS, -MAX_VALID_DATE_MS]) {
    const pageHeader = renderToStaticMarkup(
      <AdminPageHeader title="Site Admin" generatedAt={bad} now={VALID_TS} />,
    );
    const usageHeader = renderToStaticMarkup(
      <AdminUsageHeader generatedAt={bad} now={VALID_TS} period="30d" />,
    );
    const report = renderToStaticMarkup(
      <AppRouterContext.Provider value={STUB_ROUTER}>
        <AdminUsageReport data={makeUsageData(bad)} measured={{ storage: true, week: true, month: true }} />
      </AppRouterContext.Provider>,
    );
    if (!isValidTimestampMs(bad)) {
      assert.doesNotMatch(pageHeader, /<time\b/);
      assert.doesNotMatch(usageHeader, /<time\b/);
      assert.doesNotMatch(report, /acc-updated/);
      assert.doesNotMatch(report, /dateTime=/);
    } else {
      assert.match(report, /<time\b/);
    }
  }
});

test("UtcDate and ProvenanceIcon guard invalid timestamps while rendering valid ones", () => {
  const validUtcDate = renderToStaticMarkup(<UtcDate value={VALID_TS} />);
  assert.match(validUtcDate, /<time dateTime="2025-01-15T12:30:00\.000Z" title="2025-01-15T12:30:00\.000Z">Jan 15, 2025<\/time>/);
  const validUtcDateTime = renderToStaticMarkup(<UtcDate value={VALID_TS} withTime />);
  assert.match(validUtcDateTime, /<time dateTime="2025-01-15T12:30:00\.000Z"/);
  assert.match(validUtcDateTime, /UTC<\/time>/);

  const validProvenance = renderToStaticMarkup(<ProvenanceIcon origin="manual" timestamp={VALID_TS} />);
  assert.match(validProvenance, /<time [^>]*dateTime="2025-01-15T12:30:00\.000Z"/);

  for (const bad of BAD_TIMESTAMPS) {
    assert.equal(renderToStaticMarkup(<UtcDate value={bad} />), "<span>Not recorded</span>");
    assert.equal(renderToStaticMarkup(<UtcDate value={bad} withTime />), "<span>Not recorded</span>");
    const badProvenance = renderToStaticMarkup(<ProvenanceIcon origin="manual" timestamp={bad} />);
    assert.doesNotMatch(badProvenance, /<time\b/);
  }
});

test("ProvenanceTime timer skips historical timestamps and releases intervals at the 30-day cutoff", (t) => {
  const baseNow = Date.UTC(2026, 11, 15, 12, 0, 0);
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const origDateNow = Date.now;
  let fakeNow = baseNow;
  let nextId = 1;
  const active = new Map<number, () => void>();

  Date.now = () => fakeNow;
  globalThis.setInterval = ((fn: () => void) => {
    const id = nextId++;
    active.set(id, fn);
    return id as unknown as ReturnType<typeof setInterval>;
  }) as typeof setInterval;
  globalThis.clearInterval = ((id: ReturnType<typeof setInterval>) => {
    active.delete(id as unknown as number);
  }) as typeof clearInterval;

  t.after(() => {
    Date.now = origDateNow;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  });

  // Invalid timestamps schedule zero timers
  for (const bad of BAD_TIMESTAMPS) {
    const unsub = subscribeProvenanceTime(bad, () => {});
    assert.equal(active.size, 0);
    unsub();
  }

  // 31-day-old historical timestamp schedules zero timers
  const unsubOld = subscribeProvenanceTime(baseNow - 31 * 86_400_000, () => {});
  assert.equal(active.size, 0);
  unsubOld();

  // 29d 23h 59m timestamp schedules 1 timer, fires once at 30d cutoff, and clears itself
  const nearCutoff = baseNow - (30 * 1440 - 1) * 60_000;
  let updates = 0;
  const unsubNear = subscribeProvenanceTime(nearCutoff, () => {
    updates += 1;
  });
  assert.equal(active.size, 1);

  fakeNow = baseNow + 60_000;
  for (const cb of [...active.values()]) cb();
  assert.equal(updates, 1);
  assert.equal(active.size, 0);
  unsubNear();

  // Recent timestamp cleans up on unmount before cutoff
  const unsubRecent = subscribeProvenanceTime(baseNow - 5 * 60_000, () => {});
  assert.equal(active.size, 1);
  unsubRecent();
  assert.equal(active.size, 0);
});

test("ActivityLedger, activityDate, and periodLabel handle invalid and mixed timestamps without throwing", () => {
  assert.equal(activityDate(VALID_TS), "2025-01-15");
  for (const bad of BAD_TIMESTAMPS) {
    assert.equal(activityDate(bad), "");
    for (const grain of ["Day", "Week", "Month", "Year"] as const) {
      assert.equal(periodLabel(bad, grain), "Not recorded");
    }
  }

  const base = {
    method: null,
    modelHint: null,
    person: null,
    kind: "tier2_sources",
    authorKind: "user",
    summary: "Source attached",
  } as const;

  const allBadEntries: ResearchLogRow[] = BAD_TIMESTAMPS.map((bad, idx) => ({
    ...base,
    id: `bad-${idx}`,
    updatedAt: bad,
  }));
  const allBadMarkup = renderToStaticMarkup(<ActivityLedger entries={allBadEntries} />);
  assert.match(allBadMarkup, /Date not recorded/);
  assert.match(allBadMarkup, /<span>Not recorded<\/span>/);

  const mixedEntries: ResearchLogRow[] = [
    { ...base, id: "valid-1", updatedAt: VALID_TS },
    { ...base, id: "bad-1", updatedAt: 1e16 },
    { ...base, id: "bad-2", updatedAt: NaN },
  ];
  const mixedMarkup = renderToStaticMarkup(<ActivityLedger entries={mixedEntries} />);
  assert.match(mixedMarkup, /January 2025/);
  assert.match(mixedMarkup, /Date not recorded/);
  assert.match(mixedMarkup, /2025-01-15T12:30:00\.000Z/);
});

test("QueueOriginRecordView, PersonHistory, and QueueWatchDialog helpers guard invalid timestamps", () => {
  const validRecord = renderToStaticMarkup(
    <QueueOriginRecordView
      queueItemId="q-1"
      record={{
        title: "Birth record",
        kind: "source_record",
        description: null,
        value: null,
        status: null,
        updatedAt: VALID_TS,
        href: null,
      }}
    />,
  );
  assert.match(validRecord, /Updated 2025-01-15/);

  for (const bad of [...BAD_TIMESTAMPS, null]) {
    const markup = renderToStaticMarkup(
      <QueueOriginRecordView
        queueItemId="q-1"
        record={{
          title: "Birth record",
          kind: "source_record",
          description: null,
          value: null,
          status: null,
          updatedAt: bad,
          href: null,
        }}
      />,
    );
    assert.doesNotMatch(markup, /Updated /);
  }

  const validHistory = formatPersonHistoryTimestamp(VALID_TS);
  assert.ok(validHistory);
  assert.equal(validHistory.iso, "2025-01-15T12:30:00.000Z");
  assert.ok(validHistory.label.length > 0);

  const validExpiry = formatQueueWatchExpiry(VALID_TS);
  assert.ok(validExpiry);
  assert.equal(validExpiry.iso, "2025-01-15T12:30:00.000Z");
  assert.ok(validExpiry.label.length > 0);

  for (const bad of BAD_TIMESTAMPS) {
    assert.equal(formatPersonHistoryTimestamp(bad), null);
    assert.equal(formatQueueWatchExpiry(bad), null);
  }
});

test("VisualAtlas and FamilySheetPage handle out-of-range snapshot.generatedAt without throwing", () => {
  const baseSnapshot = fixture();
  const focusId = baseSnapshot.people[0].id;

  const validAtlas = renderToStaticMarkup(
    <VisualAtlas snapshot={{ ...baseSnapshot, generatedAt: VALID_TS }} initialView="pedigree" initialPersonId={focusId} />,
  );
  assert.match(validAtlas, /Read 2025-01-15 12:30 UTC/);

  const validSheet = renderToStaticMarkup(
    <FamilySheetPage snapshot={{ ...baseSnapshot, generatedAt: VALID_TS }} focusId={focusId} />,
  );
  assert.match(validSheet, /Prepared 2025-01-15 UTC/);

  for (const bad of BAD_TIMESTAMPS) {
    const badAtlas = renderToStaticMarkup(
      <VisualAtlas snapshot={{ ...baseSnapshot, generatedAt: bad }} initialView="pedigree" initialPersonId={focusId} />,
    );
    assert.doesNotMatch(badAtlas, /Read \d{4}-/);

    const badSheet = renderToStaticMarkup(
      <FamilySheetPage snapshot={{ ...baseSnapshot, generatedAt: bad }} focusId={focusId} />,
    );
    assert.match(badSheet, /Prepared date not recorded/);
  }
});
