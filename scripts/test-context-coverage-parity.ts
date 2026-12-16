/**
 * GEN-92FU-COV per-person/per-story loader parity test.
 *
 * This proves two narrowing optimizations are byte-identical to the prior
 * whole-vault path:
 *
 *   1. getContextCoverage — switched from getVaultSnapshot to
 *      loadPersonScopedSnapshot. It runs the exact pipeline
 *      buildSnapshotIndex -> buildPersonOperations -> buildContextCoverage,
 *      which is the same pipeline assemblePersonWorkspaceFromSnapshot runs to
 *      produce its `contextCoverage` field. We deep-equal the coverage output
 *      built on the SCOPED snapshot against the coverage output built on the
 *      FULL snapshot for the same person.
 *
 *   2. getStoryReview / buildStoryBundle — switched from getVaultSnapshot to
 *      loadStoryScopedSnapshot. The bundle reads only the story, its person's
 *      scoped data, the person's other stories (relatedStories), and this
 *      story's storyReviewEvents (by_story). We deep-equal the bundle built on
 *      the STORY-SCOPED snapshot against the bundle built on the FULL snapshot
 *      for the same story.
 *
 * It shares a hand-rolled fake QueryCtx and common rows with
 * scripts/test-person-snapshot-parity.ts: index reads are ordered by
 * `_creationTime` ascending (matching real Convex `withIndex(...).collect()`),
 * which is the ordering invariant the scoped loaders rely on for identical
 * output. Array-element indexes (media/contextItems.personIds, plus by_story on
 * storyReviewEvents and by_person on stories) are matched with eq()-contains
 * semantics, mirroring the real index runtime behavior.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  getVaultSnapshot,
  loadPersonScopedSnapshot,
  loadStoryScopedSnapshot,
  getPersonByIdentifier,
  buildSnapshotIndex,
  buildPersonOperations,
  buildContextCoverage,
  buildStoryBundle,
} from "@/convex/vault";
import { makeFakeCtx, makeParityRows, OWNER, TARGET, STRANGER, type AnyRow } from "../tests/fixtures/parityRows";

const STORY_MAIN = "stories:1"; // TARGET's biography (the story under review)
const STORY_OTHER = "stories:2"; // TARGET's second story (relatedStories)
const STORY_STRANGER = "stories:3"; // STRANGER's story (must not leak)

const tables = makeParityRows((row, t) => ({
  stories: [
  row(STORY_MAIN, { personId: TARGET, type: "biography", title: "John's Life", content: "...", citationIds: ["citations:1"], status: "draft", generatedBy: "ai", publicSlug: "johns-life", createdAt: t(), updatedAt: t() }),
  row(STORY_OTHER, { personId: TARGET, type: "anecdote", title: "John's Anecdote", content: "...", citationIds: [], status: "review", generatedBy: "ai", createdAt: t(), updatedAt: t() }),
  row(STORY_STRANGER, { personId: STRANGER, type: "biography", title: "Stranger Story", content: "...", citationIds: [], status: "draft", generatedBy: "ai", createdAt: t(), updatedAt: t() }),
  ],
  storyReviewEvents: [
  row("storyReviewEvents:1", { storyId: STORY_MAIN, eventType: "draft_edit", actorRole: "first_party_owner", createdAt: t(), updatedAt: t() }),
  row("storyReviewEvents:2", { storyId: STORY_MAIN, eventType: "status_change", fromStatus: "draft", toStatus: "review", actorRole: "reviewer", createdAt: t(), updatedAt: t() }),
  // events for OTHER stories must NOT appear in STORY_MAIN's reviewHistory.
  row("storyReviewEvents:3", { storyId: STORY_OTHER, eventType: "draft_edit", actorRole: "first_party_owner", createdAt: t(), updatedAt: t() }),
  row("storyReviewEvents:4", { storyId: STORY_STRANGER, eventType: "draft_edit", actorRole: "first_party_owner", createdAt: t(), updatedAt: t() }),
  // DIFFERENT owner but names STORY_MAIN — by_story surfaces it, owner filter must drop it.
  { _id: "storyReviewEvents:5", _creationTime: t(), vaultOwnerId: "other-owner", storyId: STORY_MAIN, eventType: "draft_edit", actorRole: "first_party_owner", createdAt: t(), updatedAt: t() } as AnyRow,
  ],
}));

type Snapshot = Awaited<ReturnType<typeof getVaultSnapshot>>;

// Reproduce the exact getContextCoverage handler pipeline on a snapshot.
function coverageFromSnapshot(snapshot: Snapshot, identifier: string) {
  const person = getPersonByIdentifier(snapshot, identifier);
  if (!person) return null;
  const index = buildSnapshotIndex(snapshot);
  const operations = buildPersonOperations(snapshot, index, person);
  return buildContextCoverage(snapshot, person, operations);
}

// ---------------------------------------------------------------------------
// Run both paths and deep-equal
// ---------------------------------------------------------------------------

// --- getContextCoverage parity (per-person loader) ---------------------
describe("getContextCoverage scoped-loader parity", () => {
  for (const identifier of [TARGET, "KWCJ-RN4"]) {
    test(`coverage is byte-identical to full snapshot for ${identifier}`, async () => {
      const ctx = makeFakeCtx(tables);
      const fullSnapshot = await getVaultSnapshot(ctx, OWNER);
      const fullCoverage = coverageFromSnapshot(fullSnapshot, identifier);

      const scopedSnapshot = await loadPersonScopedSnapshot(ctx, OWNER, identifier);
      assert.ok(scopedSnapshot, `scoped snapshot should resolve for ${identifier}`);
      const scopedCoverage = coverageFromSnapshot(scopedSnapshot, identifier);

      assert.deepEqual(
        scopedCoverage,
        fullCoverage,
        `getContextCoverage scoped output must be byte-identical to full-snapshot output for ${identifier}`
      );

      // Sanity: coverage is non-trivial and excludes off-place / off-year context.
      assert.ok(fullCoverage, "full coverage should be non-null");
      assert.equal(fullCoverage!.count, 2, "two overlapping context entries (hc:1 place match + hc:2 no-place)");
      assert.equal(fullCoverage!.relatedPlaceCount, 2, "two related places");
    });
  }

  test("unknown person → null scoped snapshot", async () => {
    const ctx = makeFakeCtx(tables);
    // Unknown person → null from both paths (handler returns null).
    const missingScoped = await loadPersonScopedSnapshot(ctx, OWNER, "persons:999");
    assert.equal(missingScoped, null, "unknown person → null scoped snapshot");
  });
});

// --- getStoryReview / buildStoryBundle parity (story-scoped loader) -----
describe("getStoryReview / buildStoryBundle scoped-loader parity", () => {
  for (const storyId of [STORY_MAIN, STORY_OTHER]) {
    test(`story bundle is byte-identical to full snapshot for ${storyId}`, async () => {
      const ctx = makeFakeCtx(tables);
      const fullSnapshot = await getVaultSnapshot(ctx, OWNER);
      const fullStory = fullSnapshot.stories.find((s) => s._id === storyId)!;
      const fullBundle = buildStoryBundle(fullSnapshot, fullStory);

      const scopedSnapshot = await loadStoryScopedSnapshot(ctx, OWNER, storyId as never);
      assert.ok(scopedSnapshot, `story-scoped snapshot should resolve for ${storyId}`);
      const scopedStory = scopedSnapshot!.stories.find((s) => s._id === storyId)!;
      const scopedBundle = buildStoryBundle(scopedSnapshot!, scopedStory);

      assert.deepEqual(
        scopedBundle,
        fullBundle,
        `getStoryReview scoped bundle must be byte-identical to full-snapshot bundle for ${storyId}`
      );

      // Also prove the public view (publishView=true) path matches — buildStoryBundle
      // reads the same snapshot fields, just with stricter filters.
      const fullPublic = buildStoryBundle(fullSnapshot, fullStory, { publicView: true });
      const scopedPublic = buildStoryBundle(scopedSnapshot!, scopedStory, { publicView: true });
      assert.deepEqual(
        scopedPublic,
        fullPublic,
        `getStoryReview scoped public bundle must be byte-identical for ${storyId}`
      );
    });
  }

  test("scoped main-story bundle narrows reviewHistory + relatedStories correctly", async () => {
    const ctx = makeFakeCtx(tables);
    // Targeted assertions on the SCOPED main-story bundle: the by_story narrowing
    // must (a) include only this story's events, (b) exclude other stories' and
    // the stranger's events, and (c) never leak a foreign-owner event that names
    // this story. relatedStories must contain the person's OTHER story only.
    const scopedMain = await loadStoryScopedSnapshot(ctx, OWNER, STORY_MAIN as never);
    assert.ok(scopedMain, "scoped main story snapshot");
    const mainStory = scopedMain!.stories.find((s) => s._id === STORY_MAIN)!;
    const mainBundle = buildStoryBundle(scopedMain!, mainStory);

    const reviewIds = mainBundle.reviewHistory.map((e) => e._id).sort();
    assert.deepEqual(
      reviewIds,
      ["storyReviewEvents:1", "storyReviewEvents:2"],
      "reviewHistory = this story's owned review events (others + foreign-owner excluded)"
    );
    assert.ok(
      !reviewIds.includes("storyReviewEvents:5"),
      "foreign-owner review event naming this story must never leak"
    );
    const relatedStoryIds = mainBundle.relatedStories.map((s) => s._id);
    assert.deepEqual(
      relatedStoryIds,
      [STORY_OTHER],
      "relatedStories = the person's OTHER stories only (stranger excluded, self excluded)"
    );
    assert.ok(mainBundle.person, "story bundle resolves the person");
    assert.equal(mainBundle.person!._id, TARGET, "story bundle person is the target");
    assert.ok(mainBundle.contextCoverage, "story bundle carries context coverage");
    assert.equal(mainBundle.contextCoverage!.count, 2, "story bundle coverage matches person coverage");
  });

  test("missing / foreign-owner story → null scoped snapshot", async () => {
    const ctx = makeFakeCtx(tables);
    // Missing / foreign-owner story → null.
    const missingStory = await loadStoryScopedSnapshot(ctx, OWNER, "stories:999" as never);
    assert.equal(missingStory, null, "unknown story → null scoped snapshot");
    const foreignStory = await loadStoryScopedSnapshot(ctx, "other-owner", STORY_MAIN as never);
    assert.equal(foreignStory, null, "story owned by another vault → null for this owner");
  });
});
