/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";
import { api, internal } from "./_generated/api";
import { seedGrant } from "../lib/mcp/testSupport";
import { RESEARCH_CHECK_DEFINITIONS } from "./vaultCore";

const modules = import.meta.glob("./**/*.ts");
const OWNER = "user_secondReviewSafety";
const PRINCIPAL = {
  subject: OWNER,
  issuer: "https://identity.example.test",
  clientId: "synthetic-mcp-client",
  scopes: [],
};
const NARRATIVE =
  "Synthetic ancestor Samuel Alder lived in Meadowbrook Parish, documented by reviewed parish registers and contextual era notes. ".repeat(
    5,
  );

async function getReviewHash(t: ReturnType<typeof convexTest>, storyId: Id<"stories">) {
  const review = await t.query(internal.vault.getStoryReview, { vaultOwnerId: OWNER, storyId });
  return review!.reviewContentHash;
}

async function setupPublishableStory() {
  const t = convexTest(schema, modules);
  const grantId = await seedGrant(t, { vaultOwnerId: OWNER, expiresAt: null });
  const owner = t.withIdentity({ subject: OWNER });

  const seeded = await t.run(async (ctx) => {
    const personId = await ctx.db.insert("persons", {
      vaultOwnerId: OWNER,
      fsId: "SYN-SR-001",
      name: { given: "Samuel", surname: "Alder" },
      sex: "male",
      living: false,
      birth: { date: { original: "1815", year: 1815 } },
      death: { date: { original: "1885", year: 1885 } },
      researchStatus: "thorough",
      createdAt: 1,
      updatedAt: 1,
    });
    const spouseId = await ctx.db.insert("persons", {
      vaultOwnerId: OWNER,
      fsId: "SYN-SR-002",
      name: { given: "Clara", surname: "Alder" },
      sex: "female",
      living: false,
      birth: { date: { original: "1818", year: 1818 } },
      death: { date: { original: "1890", year: 1890 } },
      researchStatus: "thorough",
      createdAt: 1,
      updatedAt: 1,
    });
    const sourceId = await ctx.db.insert("sources", {
      vaultOwnerId: OWNER,
      title: "Meadowbrook Parish Register 1840",
      type: "church_record",
      createdAt: 1,
      updatedAt: 1,
    });
    const citationId = await ctx.db.insert("citations", {
      vaultOwnerId: OWNER,
      sourceId,
      isEvidence: true,
      confidence: "high",
      extractedText: "Samuel Alder recorded in parish register.",
      createdAt: 1,
      updatedAt: 1,
    });
    const extraCitationId = await ctx.db.insert("citations", {
      vaultOwnerId: OWNER,
      sourceId,
      isEvidence: true,
      confidence: "medium",
      extractedText: "Second synthetic citation.",
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("citationLinks", {
      vaultOwnerId: OWNER,
      citationId,
      targetType: "person",
      targetId: String(personId),
      field: "imported_source",
      createdAt: 1,
    });
    const contextId = await ctx.db.insert("historicalContext", {
      vaultOwnerId: OWNER,
      timePeriod: { startYear: 1810, endYear: 1890 },
      topic: "daily_life",
      title: "Meadowbrook Parish Context",
      content: "Reviewed historical setting for Meadowbrook Parish.",
      sources: ["Local Gazetteer"],
      privacyLevel: "publish_candidate",
      reviewStatus: "reviewed",
      aiUseAllowed: true,
      createdAt: 1,
      updatedAt: 1,
    });
    for (const check of RESEARCH_CHECK_DEFINITIONS) {
      await ctx.db.insert("researchChecks", {
        vaultOwnerId: OWNER,
        personId,
        checkKey: check.key,
        status: "complete",
        applicability: "required",
        completionSource: "user",
        confidence: 1,
        createdAt: 1,
        updatedAt: 1,
      });
    }
    const storyId = await ctx.db.insert("stories", {
      vaultOwnerId: OWNER,
      personId,
      type: "biography",
      title: "Samuel Alder of Meadowbrook",
      content: NARRATIVE,
      citationIds: [citationId],
      contextPackIds: [contextId],
      status: "review",
      generatedBy: "human",
      publicSlug: "samuel-alder-of-meadowbrook",
      publicIndexing: "noindex",
      createdAt: 1,
      updatedAt: 1,
    });
    return { personId, spouseId, sourceId, citationId, extraCitationId, contextId, storyId };
  });

  // Mark story as requiring second review and approve it cleanly.
  await owner.mutation(api.vaultMutations.assignStoryReviewer, {
    vaultOwnerId: OWNER,
    storyId: seeded.storyId,
    assignedReviewer: "Primary Editor",
    secondReviewRequired: true,
    secondReviewer: "Second Editor",
    secondReviewApproved: true,
    expectedReviewContentHash: await getReviewHash(t, seeded.storyId),
    actorRole: "reviewer",
    note: "Verified all facts and living-person privacy.",
  });

  const approvedStory = (await t.run((ctx) => ctx.db.get(seeded.storyId)))!;
  expect(approvedStory.secondReviewedAt).toBeDefined();
  expect(approvedStory.secondReviewContentHash).toMatch(/^[0-9a-f]{64}$/);

  return { t, owner, grantId, ...seeded, approvedStory };
}

async function expectStaleApproval({
  t, owner, grantId, storyId,
}: Awaited<ReturnType<typeof setupPublishableStory>>) {
  const row = (await t.run(ctx => ctx.db.get(storyId)))!;
  expect(row.secondReviewedAt).toBeDefined();
  const review = await t.query(internal.vault.getStoryReview, { vaultOwnerId: OWNER, storyId });
  expect(review?.reviewContentHash).not.toBe(row.secondReviewContentHash);
  await expect(owner.mutation(api.vaultMutations.updateStoryStatus, {
    vaultOwnerId: OWNER,
    storyId,
    status: "published",
    humanReviewConfirmed: true,
    humanReviewNote: "Attempted publication after an edit.",
  })).rejects.toThrow(/publish_gate_failed/);
  await expect(t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
    principal: PRINCIPAL,
    grantId,
    operationId: "check-stale-approval",
    requestHash: "check-stale-approval",
    input: { mode: "update", storyId, expectedUpdatedAt: row.updatedAt, status: "published" },
  })).rejects.toThrow(/Second review required/i);
}

describe("Issue #100: second-review approval invalidation and publish gates", () => {
  test("approved story passes both publish gates when unchanged, including after publish_preview", async () => {
    const { t, owner, storyId, approvedStory } = await setupPublishableStory();

    // Recording a publish preview updates story.updatedAt without editing content/links.
    await owner.mutation(api.vaultMutations.recordStoryReviewEvent, {
      vaultOwnerId: OWNER,
      storyId,
      eventType: "publish_preview",
      actorRole: "reviewer",
    });

    // Re-saving reviewer assignment with same reviewer and unchanged content keeps the approval timestamp.
    await owner.mutation(api.vaultMutations.assignStoryReviewer, {
      vaultOwnerId: OWNER,
      storyId,
      assignedReviewer: "Primary Editor",
      secondReviewRequired: true,
      secondReviewer: "Second Editor",
      secondReviewApproved: true,
      expectedReviewContentHash: await getReviewHash(t, storyId),
      actorRole: "reviewer",
    });
    const afterAssign = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(afterAssign.secondReviewedAt).toBe(approvedStory.secondReviewedAt);

    await owner.mutation(api.vaultMutations.updateStoryStatus, {
      vaultOwnerId: OWNER,
      storyId,
      status: "published",
      humanReviewConfirmed: true,
      humanReviewNote: "Second review verified and ready for publication.",
    });
    expect((await t.run((ctx) => ctx.db.get(storyId)))!.status).toBe("published");
  });

  test("web updateStoryDraft clears secondReviewedAt and blocks both web and MCP publish", async () => {
    const { t, owner, grantId, storyId } = await setupPublishableStory();

    await owner.mutation(api.vaultMutations.updateStoryDraft, {
      vaultOwnerId: OWNER,
      storyId,
      title: "Samuel Alder of Meadowbrook",
      content: `${NARRATIVE} Added an unreviewed paragraph after approval.`,
    });

    const edited = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(edited.secondReviewedAt).toBeUndefined();
    expect(edited.secondReviewContentHash).toBeUndefined();

    // Web publish gate refuses.
    await expect(
      owner.mutation(api.vaultMutations.updateStoryStatus, {
        vaultOwnerId: OWNER,
        storyId,
        status: "published",
        humanReviewConfirmed: true,
        humanReviewNote: "Trying to publish with cleared second review.",
      }),
    ).rejects.toThrow(/publish_gate_failed/);

    // MCP publish gate refuses.
    await expect(
      t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-publish-after-web-edit",
        requestHash: "mcp-publish-after-web-edit",
        input: {
          mode: "update",
          storyId,
          expectedUpdatedAt: edited.updatedAt,
          status: "published",
        },
      }),
    ).rejects.toThrow(/Second review/);
  });

  test("web upsertStoryDraft clears secondReviewedAt when updating an existing review story", async () => {
    const { t, owner, personId, storyId } = await setupPublishableStory();

    await owner.mutation(api.vaultMutations.upsertStoryDraft, {
      vaultOwnerId: OWNER,
      personId,
      type: "biography",
      title: "Samuel Alder of Meadowbrook",
      content: `${NARRATIVE} Rewritten through upsertStoryDraft.`,
      status: "review",
      generatedBy: "ai_edited",
    });

    const edited = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(edited.secondReviewedAt).toBeUndefined();
    expect(edited.secondReviewContentHash).toBeUndefined();
  });

  test("assignStoryReviewer never preserves a stale secondReviewedAt timestamp after an edit", async () => {
    const { t, owner, storyId, approvedStory } = await setupPublishableStory();

    // Simulate a legacy row where content changed while an old secondReviewedAt remained.
    const oldTimestamp = 1_600_000_000_000;
    await t.run((ctx) =>
      ctx.db.patch(storyId, {
        content: `${NARRATIVE} Edited outside reviewer flow.`,
        secondReviewedAt: oldTimestamp,
        secondReviewContentHash: approvedStory.secondReviewContentHash,
      }),
    );

    // Calling assignStoryReviewer without re-approving clears the stale timestamp.
    await owner.mutation(api.vaultMutations.assignStoryReviewer, {
      vaultOwnerId: OWNER,
      storyId,
      assignedReviewer: "Primary Editor",
      secondReviewRequired: true,
      secondReviewer: "Second Editor",
      secondReviewApproved: false,
      actorRole: "reviewer",
    });
    let story = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(story.secondReviewedAt).toBeUndefined();
    expect(story.secondReviewContentHash).toBeUndefined();

    // Even if a legacy stale timestamp survived and someone re-approves, it stamps a fresh timestamp & new hash.
    await t.run((ctx) =>
      ctx.db.patch(storyId, {
        secondReviewedAt: oldTimestamp,
        secondReviewContentHash: approvedStory.secondReviewContentHash,
      }),
    );
    await owner.mutation(api.vaultMutations.assignStoryReviewer, {
      vaultOwnerId: OWNER,
      storyId,
      assignedReviewer: "Primary Editor",
      secondReviewRequired: true,
      secondReviewer: "Second Editor",
      secondReviewApproved: true,
      expectedReviewContentHash: await getReviewHash(t, storyId),
      actorRole: "reviewer",
    });
    story = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(story.secondReviewedAt).toBeGreaterThan(oldTimestamp);
    expect(story.secondReviewContentHash).not.toBe(approvedStory.secondReviewContentHash);
  });

  test("web edits to linked people and evidence invalidate approval at both gates", async () => {
    // 1. Linked person edit via upsertPerson
    {
      const fixture = await setupPublishableStory();
      const { owner } = fixture;
      await owner.mutation(api.vaultMutations.upsertPerson, {
        vaultOwnerId: OWNER,
        fsId: "SYN-SR-001",
        name: { given: "Samuel", surname: "Alder" },
        sex: "male",
        living: false,
        notes: "Updated person notes after approval.",
      });
      await expectStaleApproval(fixture);
    }

    // 2. Linked relationship edit via upsertRelationship
    {
      const fixture = await setupPublishableStory();
      const { owner, personId, spouseId } = fixture;
      await owner.mutation(api.vaultMutations.upsertRelationship, {
        vaultOwnerId: OWNER,
        type: "Couple",
        person1: personId,
        person2: spouseId,
      });
      await expectStaleApproval(fixture);
    }

    // 3. Linked citation link/unlink via citations.linkToTarget & unlinkFromTarget
    {
      const fixture = await setupPublishableStory();
      const { t, owner, personId, extraCitationId, storyId } = fixture;
      await owner.mutation(api.citations.linkToTarget, {
        vaultOwnerId: OWNER,
        citationId: extraCitationId,
        targetType: "person",
        targetId: String(personId),
        field: "birth",
      });
      await expectStaleApproval(fixture);

      // Re-approve, then unlink
      await owner.mutation(api.vaultMutations.assignStoryReviewer, {
        vaultOwnerId: OWNER,
        storyId,
        assignedReviewer: "Primary Editor",
        secondReviewRequired: true,
        secondReviewer: "Second Editor",
        secondReviewApproved: true,
        expectedReviewContentHash: await getReviewHash(t, storyId),
        actorRole: "reviewer",
      });
      expect((await t.run((ctx) => ctx.db.get(storyId)))!.secondReviewedAt).toBeDefined();

      await owner.mutation(api.citations.unlinkFromTarget, {
        vaultOwnerId: OWNER,
        citationId: extraCitationId,
        targetType: "person",
        targetId: String(personId),
      });
      await expectStaleApproval(fixture);
    }

    // 4. Linked historicalContext edit
    {
      const fixture = await setupPublishableStory();
      const { owner } = fixture;
      await owner.mutation(api.vaultMutations.upsertHistoricalContext, {
        vaultOwnerId: OWNER,
        timePeriod: { startYear: 1810, endYear: 1890 },
        topic: "daily_life",
        title: "Meadowbrook Parish Context",
        content: "Edited historical setting after second review.",
        sources: ["Local Gazetteer"],
        privacyLevel: "publish_candidate",
        reviewStatus: "reviewed",
        aiUseAllowed: true,
      });
      await expectStaleApproval(fixture);
    }
  });

  test("MCP saveStoryWork edits clear secondReviewedAt and block publishing in the same or later call", async () => {
    const { t, owner, grantId, storyId, extraCitationId, approvedStory } = await setupPublishableStory();

    // 1. Editing content in review clears secondReviewedAt.
    const edited = await t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
      principal: PRINCIPAL,
      grantId,
      operationId: "mcp-edit-draft-content",
      requestHash: "mcp-edit-draft-content",
      input: {
        mode: "update",
        storyId,
        expectedUpdatedAt: approvedStory.updatedAt,
        content: `${NARRATIVE} Edited by connected AI.`,
      },
    });
    const afterEdit = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(afterEdit.secondReviewedAt).toBeUndefined();
    expect(afterEdit.secondReviewContentHash).toBeUndefined();

    // Later publish via MCP is blocked.
    await expect(
      t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-publish-after-mcp-edit",
        requestHash: "mcp-publish-after-mcp-edit",
        input: {
          mode: "update",
          storyId,
          expectedUpdatedAt: edited.story.updatedAt,
          status: "published",
        },
      }),
    ).rejects.toThrow(/Second review/);

    // Re-approve cleanly.
    await owner.mutation(api.vaultMutations.assignStoryReviewer, {
      vaultOwnerId: OWNER,
      storyId,
      assignedReviewer: "Primary Editor",
      secondReviewRequired: true,
      secondReviewer: "Second Editor",
      secondReviewApproved: true,
      expectedReviewContentHash: await getReviewHash(t, storyId),
      actorRole: "reviewer",
    });
    const reapproved = (await t.run((ctx) => ctx.db.get(storyId)))!;

    // 2. Editing citationIds + publishing in the same MCP call is blocked and rolled back.
    await expect(
      t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-edit-citations-and-publish",
        requestHash: "mcp-edit-citations-and-publish",
        input: {
          mode: "update",
          storyId,
          expectedUpdatedAt: reapproved.updatedAt,
          citationIds: [extraCitationId],
          status: "published",
        },
      }),
    ).rejects.toThrow(/Second review/);

    // 3. Status-only publish with no content/link edits succeeds under valid second review.
    await t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
      principal: PRINCIPAL,
      grantId,
      operationId: "mcp-status-only-publish",
      requestHash: "mcp-status-only-publish",
      input: {
        mode: "update",
        storyId,
        expectedUpdatedAt: reapproved.updatedAt,
        status: "published",
      },
    });
    const published = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(published.status).toBe("published");

    // 4. Editing an already-published story via MCP clears secondReviewedAt and is blocked!
    await expect(
      t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-edit-published-content",
        requestHash: "mcp-edit-published-content",
        input: {
          mode: "update",
          storyId,
          expectedUpdatedAt: published.updatedAt,
          content: `${published.content} Sneaky post-publish edit.`,
        },
      }),
    ).rejects.toThrow(/Second review/);
  });

  test("MCP edits to linked people and evidence invalidate approval at both gates", async () => {
    // 1. MCP savePerson (notes)
    {
      const fixture = await setupPublishableStory();
      const { t, grantId, personId } = fixture;
      const person = (await t.run((ctx) => ctx.db.get(personId)))!;
      await t.mutation(internal.mcpFamilyHistory.savePerson, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-edit-person-notes",
        requestHash: "mcp-edit-person-notes",
        input: {
          mode: "update",
          personId,
          expectedUpdatedAt: person.updatedAt,
          notes: "New AI research note on linked person.",
        },
      });
      await expectStaleApproval(fixture);
    }

    // 2. MCP saveRelationship
    {
      const fixture = await setupPublishableStory();
      const { grantId, personId, spouseId, t } = fixture;
      await t.mutation(internal.mcpFamilyHistory.saveRelationship, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-add-rel",
        requestHash: "mcp-add-rel",
        input: {
          mode: "create",
          createKey: "rel:samuel-clara",
          type: "Couple",
          person1: personId,
          person2: spouseId,
        },
      });
      await expectStaleApproval(fixture);
    }

    // 3. MCP saveSourceEvidence (source update)
    {
      const fixture = await setupPublishableStory();
      const { t, grantId, sourceId, citationId } = fixture;
      const source = (await t.run((ctx) => ctx.db.get(sourceId)))!;
      const citation = (await t.run((ctx) => ctx.db.get(citationId)))!;
      await t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-edit-source",
        requestHash: "mcp-edit-source",
        input: {
          source: {
            mode: "update",
            sourceId,
            expectedUpdatedAt: source.updatedAt,
            title: "Meadowbrook Parish Register 1840 (Revised)",
          },
          citation: {
            mode: "update",
            citationId,
            expectedUpdatedAt: citation.updatedAt,
          },
        },
      });
      await expectStaleApproval(fixture);
    }
  });

  test("both gates require a new approval for legacy timestamps", async () => {
    const fixture = await setupPublishableStory();
    await fixture.t.run(ctx => ctx.db.patch(fixture.storyId, { secondReviewContentHash: undefined }));
    await expectStaleApproval(fixture);
  });

  test("a reviewer cannot approve from a page opened before linked evidence changed", async () => {
    const { t, owner, storyId, citationId, approvedStory } = await setupPublishableStory();
    await t.run(ctx => ctx.db.patch(citationId, { editedText: "Revised after the review page loaded." }));
    await expect(owner.mutation(api.vaultMutations.assignStoryReviewer, {
      vaultOwnerId: OWNER,
      storyId,
      assignedReviewer: "Primary Editor",
      secondReviewRequired: true,
      secondReviewer: "Second Editor",
      secondReviewApproved: true,
      expectedReviewContentHash: approvedStory.secondReviewContentHash,
      actorRole: "reviewer",
    })).rejects.toThrow(/linked material changed/);
    expect((await t.run(ctx => ctx.db.get(storyId)))?.secondReviewContentHash)
      .toBe(approvedStory.secondReviewContentHash);
  });

  test("both publish gates independently block a stale hash even if secondReviewedAt was not cleared", async () => {
    const { t, owner, grantId, storyId, approvedStory } = await setupPublishableStory();

    // Directly mutate content in DB without clearing secondReviewedAt, simulating any bypass.
    await t.run((ctx) =>
      ctx.db.patch(storyId, {
        content: `${NARRATIVE} Unapproved content bypassing edit hooks.`,
        updatedAt: approvedStory.updatedAt + 10,
      }),
    );
    const mutated = (await t.run((ctx) => ctx.db.get(storyId)))!;
    expect(mutated.secondReviewedAt).toBe(approvedStory.secondReviewedAt);

    // Web publish gate blocks on stale hash.
    await expect(
      owner.mutation(api.vaultMutations.updateStoryStatus, {
        vaultOwnerId: OWNER,
        storyId,
        status: "published",
        humanReviewConfirmed: true,
        humanReviewNote: "Attempting to publish with stale hash.",
      }),
    ).rejects.toThrow(/publish_gate_failed/);

    // MCP publish gate blocks on stale hash.
    await expect(
      t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
        principal: PRINCIPAL,
        grantId,
        operationId: "mcp-stale-hash-publish",
        requestHash: "mcp-stale-hash-publish",
        input: {
          mode: "update",
          storyId,
          expectedUpdatedAt: mutated.updatedAt,
          status: "published",
        },
      }),
    ).rejects.toThrow(/Second review/);
  });
});
