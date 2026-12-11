import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ManageOriginalsPanel } from "../components/vault/ManageOriginalsPanel";
import { CleanupBreakdown, VaultStorageCleanupCard } from "../components/vault/VaultStorageCleanupCard";
import type { Id } from "../convex/_generated/dataModel";
import type { CleanupPreview, OwnerStorageList } from "../convex/storageCleanup";

test("owner media shows the file controls, accessible filters and links", () => {
  const base = { title: "Archive scan", type: "photo" as const, mimeType: "image/jpeg", personLinks: [],
    originalBytes: 2_000_000, viewingCopyBytes: 120_000, convexBytes: 0, hasVaultOriginal: true,
    canTrimOriginal: true, isSharedBlob: false, sharedPeerCount: 0, externalOriginalUrl: null,
    externalOriginalBytes: 0, createdAt: 1 };
  const initial: OwnerStorageList = {
    rows: [
      { ...base, mediaId: "scan-fixture" as Id<"media">, previewUrl: "/api/media/scan-fixture/file?rendition=tiny",
        personLinks: [{ personId: "ancestor-fixture" as Id<"persons">, displayName: "Synthetic Ancestor" }] },
      { ...base, mediaId: "document-fixture" as Id<"media">, title: "PDF fixture", type: "document",
        mimeType: "application/pdf", canTrimOriginal: false, previewUrl: null, isSharedBlob: true, sharedPeerCount: 1 },
    ],
    nextCursor: "next-page", totalWithOriginals: 2,
  };
  const html = renderToStaticMarkup(<ManageOriginalsPanel initial={initial} load={async () => initial} updateFile={async () => ({})} />);
  for (const text of ["Manage originals", "All files", "With originals", "External only", "Largest", "Newest", "Load more",
    "Original 2 MB", "Viewing copies 120 KB", "Shared with 1 other file", "Delete file", "Remove original (free 2 MB)",
    "/app/people/ancestor-fixture", "/api/media/scan-fixture/file?rendition=tiny", "min-h-11", "tabular-nums"]) {
    assert.ok(html.includes(text), text);
  }
  assert.equal(html.match(/Remove original/g)?.length, 1);
  assert.doesNotMatch(html, /overflow-x-auto/);
});

test("cleanup names each selectable task and always displays original protection", () => {
  const plan: CleanupPreview = {
    unusedLargeCopies: { count: 2, bytes: 2_000_000 },
    legacyJpegCopies: { count: 5, currentBytes: 1_000_000, estimatedSavingsBytes: 350_000 },
    duplicateBlobs: { duplicateRowCount: 3, reclaimableBytes: 10_000_000, uniqueGroups: 2 },
    totalEstimatedSavingsBytes: 12_350_000, originalsDeleted: 0,
  };
  const card = renderToStaticMarkup(<VaultStorageCleanupCard preview={async () => plan}
    runStep={async () => { throw new Error("render only"); }} />);
  assert.match(card, /Preview cleanup/);
  assert.match(card, /0 originals will be deleted/);
  const breakdown = renderToStaticMarkup(<CleanupBreakdown plan={plan} tasks={{ dropLarge: true, convertWebp: true,
    dedupeDuplicates: true }} disabled={false} onChange={() => undefined} />);
  assert.equal(breakdown.match(/type="checkbox"/g)?.length, 3);
  assert.equal(breakdown.match(/checked=""/g)?.length, 3);
  for (const text of ["Remove unused large viewing copies", "2 copies", "Convert older viewing copies to WebP",
    "5 older copies", "350 KB", "Link byte-identical duplicates", "3 files in 2 groups", "Estimated savings", "min-h-11"]) {
    assert.ok(breakdown.includes(text), text);
  }
  assert.doesNotMatch(breakdown, /overflow-x-auto/);
});
