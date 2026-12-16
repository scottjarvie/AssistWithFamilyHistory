import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { TimeAgo, isValidTimestampMs, relativeTime, subscribeTimeAgo } from "../components/ui/TimeAgo";
import { StatsTabs } from "../app/app/me/StatsTabs";
import { HeritageActivity } from "../components/activity/HeritageActivity";
import { ActivityLedger } from "../components/activity/ActivityLedger";
import { activityRows, periodLabel } from "../lib/activity/history";
import type { ResearchLogRow } from "../lib/vault/collectionRows";

const day = 86_400_000;
const now = Date.UTC(2025, 0, 1, 12);

test("relative timestamps change unit at the exact boundary and localize from 30 days", () => {
  for (const [age, label] of [
    [-1, "just now"], [0, "just now"], [4_999, "just now"], [5_000, "5s ago"], [59_999, "59s ago"],
    [60_000, "1m ago"], [180_000, "3m ago"], [3_599_999, "59m ago"], [3_600_000, "1h ago"],
    [7_200_000, "2h ago"], [day - 1, "23h ago"], [day, "1d ago"], [4 * day, "4d ago"], [30 * day - 1, "29d ago"],
  ] as const) assert.equal(relativeTime(now - age, now), label);
  for (const age of [30 * day, 400 * day]) {
    assert.equal(relativeTime(now - age, now), new Date(now - age).toLocaleDateString(undefined, {
      year: "numeric", month: "short", day: "numeric",
    }));
  }
});

test("TimeAgo server markup is deterministic, semantic and safe for missing dates", () => {
  const markup = renderToStaticMarkup(<TimeAgo value={now} />);
  assert.match(markup, /<button [^>]*data-relative-time=""/);
  assert.match(markup, /<time dateTime="2025-01-01T12:00:00.000Z">2025-01-01<\/time>/);
  assert.doesNotMatch(markup, /autofocus|role="tooltip"/i);
  assert.equal(renderToStaticMarkup(<TimeAgo value={NaN} />), "<span>Not recorded</span>");
});

test("TimeAgo guards out-of-range and non-finite timestamps without throwing or scheduling timers", () => {
  const MAX_DATE_MS = 8_640_000_000_000_000;
  for (const valid of [0, now, MAX_DATE_MS, -MAX_DATE_MS]) {
    assert.equal(isValidTimestampMs(valid), true);
  }
  for (const invalid of [MAX_DATE_MS + 1, -MAX_DATE_MS - 1, 1e16, -1e16, NaN, Infinity, -Infinity, "2025-01-01", null, undefined]) {
    assert.equal(isValidTimestampMs(invalid), false);
  }

  const badTimestamps = [1e16, -1e16, NaN, Infinity, -Infinity];
  for (const bad of badTimestamps) {
    assert.equal(relativeTime(bad, now), "Not recorded");
    assert.equal(renderToStaticMarkup(<TimeAgo value={bad} />), "<span>Not recorded</span>");
  }

  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let scheduled = 0;
  let cleared = 0;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    scheduled += 1;
    return origSetTimeout(...args);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: Parameters<typeof clearTimeout>[0]) => {
    cleared += 1;
    return origClearTimeout(id);
  }) as typeof clearTimeout;

  try {
    for (const bad of badTimestamps) {
      const unsubscribe = subscribeTimeAgo(bad, () => {});
      unsubscribe();
    }
    assert.equal(scheduled, 0, "invalid/out-of-range timestamps must schedule zero timers");

    // Control: a valid recent timestamp schedules a timer and cleans it up on unsubscribe.
    const unsubscribeValid = subscribeTimeAgo(Date.now() - 1_000, () => {});
    assert.equal(scheduled, 1, "valid recent timestamp should schedule a timer");
    unsubscribeValid();
    assert.equal(cleared, 1, "unsubscribe should clear the scheduled timer");
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("stats has one selected tab, matching panel and overview fallback", () => {
  for (const [query, content] of [["", "Counts"], ["view=bad", "Counts"], ["view=overview", "Counts"],
    ["view=storage", "Files"], ["view=activity", "History"]]) {
    const markup = renderToStaticMarkup(
      <SearchParamsContext.Provider value={new URLSearchParams(query)}>
        <StatsTabs overview="Counts" storage="Files" activity="History" />
      </SearchParamsContext.Provider>,
    );
    assert.match(markup, /role="tablist"/);
    assert.equal(markup.match(/role="tab"/g)?.length, 3);
    assert.equal(markup.match(/aria-selected="true"/g)?.length, 1);
    assert.equal(markup.match(/role="tabpanel"/g)?.length, 3);
    assert.match(markup, new RegExp('role="tabpanel"(?![^>]*hidden=)[^>]+>' + content + '<'));
  }
});

const base = { method: null, modelHint: null, person: null, kind: "tier2_sources", summary: "Source attached" } as const;
const entries: ResearchLogRow[] = [
  { ...base, id: "b", authorKind: "chosen_ai", updatedAt: now - day, modelHint: "ExampleModel" },
  { ...base, id: "a", authorKind: "user", updatedAt: now, person: { name: "Ada Example", href: "/app/people/ada" } },
  { ...base, id: "c", authorKind: "first_party_ai", updatedAt: now - day, kind: "tier2_notes", summary: "Notes filed" },
  { ...base, id: "d", authorKind: "system", updatedAt: now - 90 * day, kind: "other" },
  { ...base, id: "e", authorKind: null, updatedAt: now - 100 * day },
];

test("history composes authors, kinds, inclusive dates and search with stable sorting", () => {
  const ids = (overrides: Partial<Parameters<typeof activityRows>[1]>) =>
    activityRows(entries, { query: "", author: "all", sort: "Newest", ...overrides }).map(e => e.id).join("");
  assert.equal(ids({}), "abcde");
  assert.equal(ids({ sort: "Oldest" }), "edbca");
  assert.equal(ids({ sort: "Kind" }), "cdabe");
  assert.equal(ids({ author: "ai" }), "bc");
  assert.equal(ids({ author: "you", query: "  ADA " }), "a");
  assert.equal(ids({ author: "ai", kind: "tier2_sources", query: "model", start: now - day, end: now - day }), "b");
  assert.equal(ids({ query: "filed" }), "c");
  assert.equal(ids({ query: "system" }), "d");
  assert.equal(ids({ query: "sources" }), "abe");
  assert.equal(ids({ start: now + 1 }), "");
  assert.equal(entries.map(e => e.id).join(""), "bacde");
});

test("period labels distinguish calendar years and show Monday through Sunday", () => {
  const start = Date.UTC(2024, 11, 30);
  assert.match(periodLabel(start, "Week"), /Dec 30, 2024.*Jan 5, 2025/);
  assert.equal(periodLabel(start, "Day"), "Dec 30, 2024");
  assert.equal(periodLabel(start, "Month"), "December 2024");
  assert.equal(periodLabel(start, "Year"), "2024");
});

test("both views use interactive timestamps, retain attribution, person links and partial-history truth", () => {
  const stats = renderToStaticMarkup(<HeritageActivity entries={entries} now={now} more />);
  assert.match(stats, /partial history/);
  assert.match(stats, /3 entries · in progress/);
  assert.equal(stats.match(/aria-label="All activity · /g)?.length, 8);
  assert.match(stats, /\/app\/research#research-log-title/);
  const research = renderToStaticMarkup(<ActivityLedger entries={entries} />);
  for (const markup of [stats, research]) {
    assert.equal(markup.match(/data-relative-time=""/g)?.length, entries.length);
    assert.match(markup, /Self-reported model hint: ExampleModel/);
    assert.match(markup, /\/app\/people\/ada/);
    assert.match(markup, /Not attributed/);
  }
  for (const control of ["Activity range start", "Activity range end", "Activity lanes", "Activity author"]) {
    assert.ok(research.includes(control));
  }
});
