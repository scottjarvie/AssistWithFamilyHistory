import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PersonStorageTable } from "../components/vault/PersonStorageTable";
import { AdminPersonStoragePanel } from "../components/admin/AdminPersonStoragePanel";
import type { PersonStorageStats } from "../convex/yourData";
import type { Id } from "../convex/_generated/dataModel";
import { EMPTY_STORAGE_BREAKDOWN, type FleetStorage } from "../lib/admin/storageBreakdown";

const owner: PersonStorageStats = {
  preparing: false,
  summary: {
    peopleWithMedia: 1, totalFiles: 3, originalBytes: 800_000, viewingCopyBytes: 200_000, convexBytes: 0,
    allocatedBytes: 1_000_000, dedupeSavedBytes: 200_000, externalOriginalCount: 1,
    externalOriginalSavedBytes: 4_000_000, avgBytesPerPerson: 1_000_000, projected1000PeopleBytes: 1_000_000_000,
  },
  rows: [{
    personId: "ancestor-fixture" as Id<"persons">, displayName: "Synthetic Ancestor", lifespanLabel: "1870–1938", fileCount: 3,
    originalBytes: 800_000, viewingCopyBytes: 200_000, convexBytes: 0, sharedFileCount: 2, externalOriginalCount: 1,
    externalOriginalSavedBytes: 4_000_000, allocatedBytes: 1_000_000,
  }],
  nextCursor: "another-page",
  totalCount: 1,
};

const totals = { ...EMPTY_STORAGE_BREAKDOWN, originalBytes: 800_000, viewingCopyBytes: 200_000, peopleWithMedia: 1 };
const fleet: FleetStorage = {
  generatedAt: 1, peopleReady: true, fleet: totals, totalAccounts: 1, nextCursor: null,
  accounts: [{ accountLabel: "Account …0991", ...totals }],
  topPeople: [{ accountLabel: "Account …0991", personLabel: "Person …0110", fileCount: 3,
    sharedFileCount: 2, externalOriginalCount: 1, originalBytes: 800_000, viewingCopyBytes: 200_000, allocatedBytes: 1_000_000 }],
};
const loadOwner = async () => owner;

test("owner storage renders links, controls, sharing and a labeled projection", () => {
  const markup = renderToStaticMarkup(<PersonStorageTable initial={owner} load={loadOwner} />);
  for (const value of ["Synthetic Ancestor", "/app/people/ancestor-fixture", "1870–1938", "1,000 similar ancestors", "2 shared",
    "Largest", "Most files", "Load more", "Viewing copies", "Allocated", "min-h-11", "tabular-nums"]) assert.ok(markup.includes(value), value);
  assert.doesNotMatch(markup, /overflow-x-auto/);
});

test("admin storage renders an anonymous fleet and a separately supplied owner list", () => {
  const markup = renderToStaticMarkup(<AdminPersonStoragePanel initial={fleet} owner={owner} loadOwner={loadOwner} loadAccounts={async () => fleet} />);
  for (const value of ["Fleet storage breakdown", "95th percentile", "Account …0991", "Person …0110", "Storage by account",
    "Your vault — per-person breakdown"]) assert.ok(markup.includes(value), value);
  assert.ok(markup.indexOf("Person …0110") < markup.indexOf("Synthetic Ancestor"));
  assert.equal(markup.match(/Synthetic Ancestor/g)?.length, 1);
});
