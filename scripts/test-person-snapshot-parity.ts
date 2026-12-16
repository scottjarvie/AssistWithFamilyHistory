/**
 * GEN-92 per-person loader parity test.
 *
 * The single-person Convex consumers (getPersonWorkspace, getContextPack,
 * getPersonResearchChecks) used to load the ENTIRE vault via getVaultSnapshot
 * just to assemble ONE person's workspace. GEN-92 adds loadPersonScopedSnapshot,
 * which fetches only that person's related rows and feeds them into the SAME
 * assembly helper (assemblePersonWorkspaceFromSnapshot).
 *
 * This test PROVES the optimization is behavior-preserving: it seeds an
 * in-memory fixture vault (multiple people with relationships, events, media,
 * citations, stories, context, etc.), then runs BOTH assembly paths for a
 * target person and deep-equals the two outputs. They MUST be byte-identical.
 *
 * It uses a hand-rolled fake QueryCtx (no Convex runtime), mirroring the
 * dependency-injection style of scripts/test-vault-migration.ts. The fake db
 * orders index reads by `_creationTime` ascending, matching real Convex
 * `withIndex(...).collect()` ordering — which is the invariant the scoped
 * loader relies on for identical output.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getVaultSnapshot,
  loadPersonScopedSnapshot,
  assemblePersonWorkspaceFromSnapshot,
} from "@/convex/vault";
import { makeFakeCtx, makeParityRows, OWNER, TARGET, STRANGER } from "../tests/fixtures/parityRows";

const tables = makeParityRows((row, t) => ({
  stories: [
  row("stories:1", { personId: TARGET, type: "biography", title: "John's Life", content: "...", citationIds: ["citations:1"], status: "draft", generatedBy: "ai", createdAt: t(), updatedAt: t() }),
  row("stories:2", { personId: STRANGER, type: "biography", title: "Stranger Story", content: "...", citationIds: [], status: "draft", generatedBy: "ai", createdAt: t(), updatedAt: t() }),
  ],
  storyReviewEvents: [
  row("storyReviewEvents:1", { storyId: "stories:1", eventType: "draft_edit", actorRole: "first_party_owner", createdAt: t(), updatedAt: t() }),
  ],
}));

// ---------------------------------------------------------------------------
// Run both paths and deep-equal
// ---------------------------------------------------------------------------

for (const identifier of [TARGET, "KWCJ-RN4"]) {
  test(`per-person loader is byte-identical to full snapshot for ${identifier}`, async () => {
    const ctx = makeFakeCtx(tables);

    const fullSnapshot = await getVaultSnapshot(ctx, OWNER);
    const fullResult = assemblePersonWorkspaceFromSnapshot(fullSnapshot, identifier);

    const scopedSnapshot = await loadPersonScopedSnapshot(ctx, OWNER, identifier);
    assert.ok(scopedSnapshot, `scoped snapshot should resolve for ${identifier}`);
    const scopedResult = assemblePersonWorkspaceFromSnapshot(scopedSnapshot, identifier);

    assert.deepEqual(
      scopedResult,
      fullResult,
      `per-person loader output must be byte-identical to full-snapshot assembly for ${identifier}`
    );

    // Sanity: the workspace is non-trivial and excludes the stranger's data.
    assert.ok(fullResult, "full result should be non-null");
    assert.equal(fullResult!.relationships.length, 2, "two relationships for target");
    assert.equal(fullResult!.events.length, 3, "three events for target");
    // media:1 (target only), media:2 (target+spouse), media:4 (spouse+target+child);
    // media:3 (stranger only), media:5 (spouse+child) and media:6 (foreign owner) excluded.
    assert.equal(fullResult!.media.length, 3, "three media items for target");
    // contextItems:1 (target only) + contextItems:3 (spouse+target); others excluded.
    assert.equal(fullResult!.contextItems.length, 2, "two context items for target");
    assert.equal(fullResult!.stories.length, 1, "one story for target");
    assert.equal(fullResult!.importRuns.length, 2, "two import runs (personId + personFsId union)");
    assert.equal(fullResult!.provisionalRelatives.length, 1, "one provisional relative");
    assert.equal(fullResult!.researchTasks.length, 1, "one research task");
    assert.equal(fullResult!.researchLog.length, 1, "one research log entry");
    assert.equal(fullResult!.documents.length, 1, "one document (matched by fsId)");
    assert.equal(fullResult!.places.length, 2, "two related places");
    assert.equal(fullResult!.contextCoverage.count, 2, "two overlapping context entries");
    assert.ok(
      fullResult!.relatedPeople.every((p) => p._id !== STRANGER),
      "stranger must not appear in relatedPeople"
    );

    // GEN-92FU: the by_person index narrowing must (a) include rows where TARGET
    // is one of several people, (b) exclude other-people-only rows, and
    // (c) never leak a foreign-owner row that happens to name TARGET. Assert on
    // the SCOPED result so we prove the by_person path itself is correct.
    const scopedMediaIds = scopedResult!.media.map((m) => m._id);
    assert.deepEqual(
      [...scopedMediaIds].sort(),
      ["media:1", "media:2", "media:4"],
      "scoped media = target's owned media (multi-person included, others/foreign excluded)"
    );
    const scopedContextIds = scopedResult!.contextItems.map((c) => c._id);
    assert.deepEqual(
      [...scopedContextIds].sort(),
      ["contextItems:1", "contextItems:3"],
      "scoped context items = target's owned items (multi-person included, others/foreign excluded)"
    );
    assert.ok(
      !scopedMediaIds.includes("media:6") && !scopedContextIds.includes("contextItems:5"),
      "foreign-owner rows naming the target must never leak"
    );
  });
}

test("a missing identifier returns null from the scoped loader", async () => {
  const ctx = makeFakeCtx(tables);
  // A missing identifier returns null from both paths.
  const nullScoped = await loadPersonScopedSnapshot(ctx, OWNER, "persons:999");
  assert.equal(nullScoped, null, "unknown person → null scoped snapshot");
});
