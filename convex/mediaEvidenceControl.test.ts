import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { seedGrant } from "../lib/mcp/testSupport";
import schema from "./schema";
import { internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const OWNER = "user_media_control_AAAAAAAAAA";

const plan = makeFunctionReference<"mutation">("mediaEvidenceControl:planMcpEvidenceUpload");
const claim = makeFunctionReference<"mutation">("mediaEvidenceControl:claimSessionForFinish");
const commit = makeFunctionReference<"mutation">("mediaEvidenceControl:commitMcpEvidenceUpload");

async function confirmSyntheticTransfer(t: ReturnType<typeof convexTest>, uploadRef: string, relayTokenHash: string) {
  const transfer = { uploadRef, relayTokenHash };
  await t.mutation(internal.mediaEvidenceControl.relayAuthorization, transfer);
  await t.mutation(internal.mediaEvidenceControl.settleEvidencePut, { ...transfer, succeeded: true, uncertain: false });
}

function principal() {
  return {
    issuer: "https://identity.example.test",
    subject: OWNER,
    clientId: "synthetic-media-client",
    scopes: [],
  };
}

function exact(slot: string, metadataClean: boolean) {
  return {
    bucketClass: "private" as const,
    bucketName: "family-private",
    objectKey: `private/v1/development/family-evidence/ref/${slot}`,
    versionId: `${slot}-v1`,
    sha256: slot === "original" ? "a".repeat(64) : "b".repeat(64),
    contentType: "image/jpeg",
    sizeBytes: 100,
    width: 10,
    height: 10,
    metadataClean,
    verifiedAt: "2026-09-02T00:00:00.000Z",
    transformation: metadataClean ? "decoded and re-encoded without metadata" : undefined,
    sourceSha256: metadataClean ? "a".repeat(64) : undefined,
  };
}

describe("connected-AI family evidence sessions", () => {
  test("replays one operation without duplicating its durable session", async () => {
    const t = convexTest(schema, modules);
    const personId = await t.run((ctx) => ctx.db.insert("persons", {
      vaultOwnerId: OWNER,
      name: { given: "Synthetic", surname: "Ancestor" },
      sex: "unknown",
      living: false,
      researchStatus: "basic",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    const grantId = await seedGrant(t, {
      vaultOwnerId: OWNER,
      clientId: "synthetic-media-client",
      scopes: ["family_history:evidence:write"],
      boundary: { kind: "selected_people", personIds: [String(personId)] },
    });
    const input = {
      personId: String(personId),
      title: "Synthetic scan",
      fileName: "scan.jpg",
      contentType: "image/jpeg",
      sizeBytes: 100,
      sha256: "a".repeat(64),
    };
    const first = await t.mutation(plan, {
      principal: principal(),
      grantId,
      operationId: "operation-media-001",
      requestHash: "request-hash-one",
      uploadRef: "family_evidence_one",
      relayTokenHash: "token-one",
      objectKey: "private/v1/development/family-evidence/family_evidence_one/original",
      expiresAt: Date.now() + 60_000,
      input,
    });
    const replay = await t.mutation(plan, {
      principal: principal(),
      grantId,
      operationId: "operation-media-001",
      requestHash: "request-hash-one",
      uploadRef: "family_evidence_unused",
      relayTokenHash: "token-two",
      objectKey: "private/v1/development/family-evidence/family_evidence_unused/original",
      expiresAt: Date.now() + 60_000,
      input,
    });
    expect(first.replayed).toBe(false);
    expect(replay).toMatchObject({ replayed: true, uploadRef: "family_evidence_one" });
    expect(await t.run((ctx) => ctx.db.query("mediaUploadSessions").collect())).toHaveLength(1);
  });

  test.each([false, true])("commits verified manifests and restricts automatic read-back (supported: %s)", async (supported) => {
    const t = convexTest(schema, modules);
    const personId = await t.run((ctx) => ctx.db.insert("persons", {
      vaultOwnerId: OWNER,
      name: { given: "Synthetic", surname: "Ancestor" },
      sex: "unknown",
      living: false,
      researchStatus: "basic",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    const sourceId = supported ? await t.run(async ctx => {
      const base = { vaultOwnerId: OWNER, createdAt: 1, updatedAt: 1 };
      const sourceId = await ctx.db.insert("sources", { ...base, title: "Synthetic registry", type: "vital_record" });
      const citationId = await ctx.db.insert("citations", { ...base, sourceId, isEvidence: true, confidence: "high" });
      await ctx.db.insert("citationLinks", { vaultOwnerId: OWNER, citationId, targetType: "person", targetId: personId, createdAt: 1 });
      return sourceId;
    }) : undefined;
    const grantId = await seedGrant(t, {
      vaultOwnerId: OWNER,
      clientId: "synthetic-media-client",
      scopes: ["family_history:evidence:write", "family_history:evidence:read"],
    });
    await t.mutation(plan, {
      principal: principal(),
      grantId,
      operationId: "operation-media-002",
      requestHash: "request-hash-two",
      uploadRef: "family_evidence_two",
      relayTokenHash: "token",
      objectKey: "private/v1/development/family-evidence/family_evidence_two/original",
      expiresAt: Date.now() + 60_000,
      input: {
        personId: String(personId), sourceId, title: "Synthetic scan", fileName: "scan.jpg",
        confidenceScore: 9, confidenceBasis: "Image of a cited registry page.",
        contentType: "image/jpeg", sizeBytes: 100, sha256: "a".repeat(64),
      },
    });
    await confirmSyntheticTransfer(t, "family_evidence_two", "token");
    await t.mutation(claim, {
      principal: principal(),
      grantId,
      uploadRef: "family_evidence_two",
      operationId: "operation-media-002",
    });
    const result = await t.mutation(commit, {
      principal: principal(),
      grantId,
      uploadRef: "family_evidence_two",
      original: { ...exact("original", false), objectKey: "private/v1/development/family-evidence/family_evidence_two/original" },
      tiny: exact("tiny", true),
      medium: exact("medium", true),
      large: exact("large", true),
      metadataProposal: {
        temporal: { uploadTime: "2026-09-02T00:00:00.000Z" },
        location: {
          latitude: 40.7608,
          longitude: -111.891,
          source: "embedded_gps",
          status: "proposed",
          association: "person_media",
          precision: "exact_private",
          disclosurePrecision: "withheld",
        },
        extractedFromOriginalSha256: "a".repeat(64),
        extractedAt: "2026-09-02T00:00:00.000Z",
        reversible: true,
        decision: "pending",
      },
    });
    expect(result.autoAccepted).toBe(supported);
    const media = await t.run((ctx) => ctx.db.get(result.mediaId));
    expect(media).toMatchObject({
      privacyLevel: supported ? "family_review" : "private",
      reviewStatus: supported ? "ai_accepted" : "unreviewed",
      rightsStatus: "unknown",
      aiUseAllowed: false,
      mediaState: "ready",
      renditionState: "ready",
    });
    expect(media?.b2Original?.metadataClean).toBe(false);
    expect(media?.b2Renditions?.medium.metadataClean).toBe(true);
    expect(media?.metadataProposal?.location).toMatchObject({
      association: "person_media",
      disclosurePrecision: "withheld",
    });
    const items = [{ kind: "media" as const, id: result.mediaId }];
    const read = () => t.query(internal.mcpEvidence.getEvidenceBatch, { principal: principal(), grantId, items });
    if (supported) {
      const approved = await read();
      expect(approved.b2Stored).toMatchObject([{ confidenceScore: 9, copies: [{ slot: "medium" }, { slot: "tiny" }] }]);
      const otherClient = "other-synthetic-ai";
      const otherGrant = await seedGrant(t, { vaultOwnerId: OWNER, clientId: otherClient, scopes: ["family_history:evidence:read"] });
      const forbidden = await t.query(internal.mcpEvidence.getEvidenceBatch, {
        principal: { ...principal(), clientId: otherClient }, grantId: otherGrant, items,
      });
      expect(forbidden.b2Stored).toEqual([]);
      expect(await t.mutation(internal.mcpEvidence.mintOriginalLink, {
        principal: principal(), grantId, mediaId: result.mediaId, tokenHash: "synthetic-token",
      })).toBeNull();
      await t.run(ctx => ctx.db.patch(personId, { living: true }));
    }
    expect((await read()).b2Stored).toEqual([]);
  });

  test("allows only one concurrent finalizer and rechecks revocation before a finish", async () => {
    const t = convexTest(schema, modules);
    const personId = await t.run((ctx) => ctx.db.insert("persons", {
      vaultOwnerId: OWNER,
      name: { given: "Concurrency", surname: "Fixture" },
      sex: "unknown",
      living: false,
      researchStatus: "basic",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    const grantId = await seedGrant(t, {
      vaultOwnerId: OWNER,
      clientId: "synthetic-media-client",
      scopes: ["family_history:evidence:write"],
    });
    const common = {
      principal: principal(),
      grantId,
      operationId: "operation-media-003",
      uploadRef: "family_evidence_three",
    };
    await t.mutation(plan, {
      ...common,
      requestHash: "request-hash-three",
      relayTokenHash: "token",
      objectKey: "private/v1/development/family-evidence/family_evidence_three/original",
      expiresAt: Date.now() + 60_000,
      input: {
        personId: String(personId), title: "Concurrency scan", fileName: "scan.jpg",
        contentType: "image/jpeg", sizeBytes: 100, sha256: "a".repeat(64),
      },
    });
    await confirmSyntheticTransfer(t, common.uploadRef, "token");
    await expect(t.mutation(claim, common)).resolves.toMatchObject({ state: "uploaded", replayed: false });
    await expect(t.mutation(claim, common)).rejects.toThrow(/UPLOAD_IN_PROGRESS/);

    const secondGrant = await seedGrant(t, {
      vaultOwnerId: OWNER,
      clientId: "synthetic-media-client",
      scopes: ["family_history:evidence:write"],
    });
    await t.mutation(plan, {
      principal: principal(),
      grantId: secondGrant,
      operationId: "operation-media-004",
      requestHash: "request-hash-four",
      uploadRef: "family_evidence_four",
      relayTokenHash: "token",
      objectKey: "private/v1/development/family-evidence/family_evidence_four/original",
      expiresAt: Date.now() + 60_000,
      input: {
        personId: String(personId), title: "Revoked scan", fileName: "scan.jpg",
        contentType: "image/jpeg", sizeBytes: 100, sha256: "a".repeat(64),
      },
    });
    await t.run(async (ctx) => ctx.db.patch(secondGrant as never, { status: "revoked", revokedAt: Date.now() }));
    await expect(t.mutation(claim, {
      principal: principal(),
      grantId: secondGrant,
      operationId: "operation-media-004",
      uploadRef: "family_evidence_four",
    })).rejects.toThrow(/GRANT_REVOKED/);
  });
});

test("attaches private Markdown transcription to its source once and gates MCP reading", async () => {
  const t = convexTest(schema, modules);
  const { personId, sourceId } = await t.run(async ctx => {
    const base = { vaultOwnerId: OWNER, createdAt: 1, updatedAt: 1 };
    return {
      personId: await ctx.db.insert("persons", { ...base, name: { given: "", surname: "Fixture" },
        living: false, sex: "unknown", researchStatus: "basic" }),
      sourceId: await ctx.db.insert("sources", { ...base, title: "Synthetic Markdown notes", type: "other" }),
    };
  });
  const grantId = await seedGrant(t, { vaultOwnerId: OWNER, clientId: "synthetic-media-client" });
  const uploadRef = "synthetic-upload-text";
  const operationId = "synthetic-upload-text-op";
  await t.mutation(plan, {
    principal: principal(), grantId, uploadRef, operationId, requestHash: operationId,
    relayTokenHash: "text-token", objectKey: exact("original", false).objectKey,
    expiresAt: Date.now() + 60_000,
    input: { personId, sourceId, title: "Synthetic Markdown", fileName: "fixture.md", contentType: "text/markdown",
      sizeBytes: 100, sha256: "a".repeat(64) },
  });
  await confirmSyntheticTransfer(t, uploadRef, "text-token");
  await t.mutation(claim, { principal: principal(), grantId, uploadRef, operationId });
  const args = {
    principal: principal(), grantId, uploadRef, original: { ...exact("original", false), contentType: "text/markdown" },
    metadataProposal: { temporal: { uploadTime: "2026-09-02T00:00:00.000Z" },
      extractedFromOriginalSha256: "a".repeat(64), extractedAt: "2026-09-02T00:00:00.000Z", reversible: true, decision: "pending" },
    decodedText: { text: "# Synthetic\nExact text\r\n", truncated: true },
  };
  const saved = await t.mutation(commit, args);
  expect(saved).toMatchObject({ replayed: false, autoAccepted: false, sourceContentId: expect.any(String), textTruncated: true });
  expect(await t.mutation(commit, args)).toMatchObject({ replayed: true, sourceContentId: saved.sourceContentId, textTruncated: true });
  const stored = await t.run(ctx => ctx.db.query("sourceContents").collect());
  expect(stored).toEqual([expect.objectContaining({
    sourceId, fromMediaId: saved.mediaId, kind: "transcription", text: args.decodedText.text,
    importKey: `media-text:${uploadRef}`, madeBy: { kind: "chosen_ai" },
    creationProvenance: expect.objectContaining({ operationId, actorKind: "chosen_ai" }),
  })]);
  const read = () => t.query(internal.mcpFamilyHistory.getRecordContext, {
    principal: principal(), grantId, kind: "source_content", id: saved.sourceContentId,
  });
  expect(await read()).toBeNull();
  await t.run(ctx => ctx.db.patch(ctx.db.normalizeId("media", saved.mediaId)!, {
    reviewStatus: "reviewed", rightsStatus: "owned", aiUseAllowed: true,
  }));
  expect(await read()).toMatchObject({ content: { text: args.decodedText.text } });
  await t.run(ctx => ctx.db.patch(personId, { living: true }));
  expect(await read()).toBeNull();
});

for (const reviewStatus of ["ai_accepted", "reviewed", "unreviewed"] as const) {
  test(`vault-wide dedupe shares ${reviewStatus} evidence across independent sources`, async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const owner = principal().subject;
    const grantId = await seedGrant(t, { vaultOwnerId: owner, clientId: principal().clientId });
    const originals = { original: exact("original", false), tiny: exact("tiny", true), medium: exact("medium", true) };
    const { left, right, leftSource, rightSource, mediaId } = await t.run(async ctx => {
      const base = { vaultOwnerId: owner, createdAt: 1, updatedAt: 1 };
      const left = await ctx.db.insert("persons", { ...base, name: { given: "Left", surname: "Fixture" }, sex: "unknown", living: false, researchStatus: "basic" });
      const right = await ctx.db.insert("persons", { ...base, name: { given: "Right", surname: "Fixture" }, sex: "unknown", living: true, researchStatus: "basic" });
      const leftSource = await ctx.db.insert("sources", { ...base, type: "census", title: "Left source" });
      const rightSource = await ctx.db.insert("sources", { ...base, type: "census", title: "Right source" });
      const mediaId = await ctx.db.insert("media", {
        ...base, type: "scan", title: "Left scan", personIds: [left], sourceId: leftSource,
        reviewStatus, privacyLevel: reviewStatus === "unreviewed" ? "private" : "family_review",
        mediaState: "ready", b2Original: originals.original, b2Renditions: { tiny: originals.tiny, medium: originals.medium },
      });
      return { left, right, leftSource, rightSource, mediaId };
    });
    const args = {
      principal: principal(), grantId, operationId: "household-fixture-002", requestHash: "household-fixture",
      uploadRef: "synthetic-upload", relayTokenHash: "synthetic", objectKey: "other/original", expiresAt: Date.now() + 60_000,
      input: { personId: right, sourceId: rightSource, title: "Right scan", fileName: "scan.jpg",
        contentType: "image/jpeg", sizeBytes: 100, sha256: originals.original.sha256, confidenceScore: 10 },
    };
    const linked = await t.mutation(internal.mediaEvidenceControl.planMcpEvidenceUpload, args);
    expect(linked).toMatchObject({ state: "deduplicated", sharedBlob: true, savedBytes: 300, linkedPersonIds: [right] });
    if (linked.state !== "deduplicated") throw new Error("Expected shared evidence");
    expect(linked.mediaId).not.toBe(mediaId);
    expect(await t.mutation(internal.mediaEvidenceControl.planMcpEvidenceUpload, args))
      .toMatchObject({ mediaId: linked.mediaId, replayed: true, sharedBlob: true });
    const stored = await t.run(async ctx => ({
      canonical: await ctx.db.get(mediaId), linked: await ctx.db.get(linked.mediaId),
      reservations: await ctx.db.query("uploadReservations").collect(),
      receipts: await ctx.db.query("mediaDeduplicationReceipts").collect(),
      perPerson: await ctx.db.query("personStorageRows").collect(),
    }));
    expect(stored.canonical).toMatchObject({ sourceId: leftSource, personIds: [left], reviewStatus });
    expect(stored.linked).toMatchObject({
      sourceId: rightSource, personIds: [right], title: "Right scan", reviewStatus: "unreviewed",
      privacyLevel: "private", aiUseAllowed: false, sharedBlobOfMediaId: mediaId, b2Original: { objectKey: originals.original.objectKey, versionId: originals.original.versionId },
    });
    expect(stored.reservations).toHaveLength(0);
    expect(stored.receipts).toMatchObject([{ savedBytes: 300, mediaId: linked.mediaId }]);
    expect(stored.perPerson).toHaveLength(2);
    expect(stored.perPerson.map(row => row.allocatedBytes)).toEqual([150, 150]);
    for (let step = 0; step < 2; step++) await t.mutation(internal.usageLimits.recomputeStep, { ownerId: owner });
    expect(await t.query(internal.usageLimits.storageInternal, { ownerId: owner })).toMatchObject({ usedBytes: 300 });
    const manifestRows = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof listManifest>> = await listManifest(cursor);
      manifestRows.push(...page.rows);
      cursor = page.nextCursor;
    } while (cursor);
    expect(manifestRows).toHaveLength(3);
    function listManifest(cursor: string | null) {
      return t.query(internal.storageCheck.manifestPage, { cursor, limit: 3 });
    }
  });
}

test("registers a non-image at its archive immediately and keeps a vault-original override", async () => {
  const t = convexTest(schema, modules);
  const base = { vaultOwnerId: OWNER, createdAt: 1, updatedAt: 1 };
  const { personId, sourceId } = await t.run(async ctx => ({
    personId: await ctx.db.insert("persons", { ...base, name: { given: "External", surname: "Fixture" }, sex: "unknown", living: false, researchStatus: "basic" }),
    sourceId: await ctx.db.insert("sources", {
      ...base, type: "other", title: "External document", url: "https://archive.example.test/document", originalAvailability: "external_only",
    }),
  }));
  const grantId = await seedGrant(t, { vaultOwnerId: OWNER, clientId: principal().clientId });
  const args = {
    principal: principal(), grantId, operationId: "external-pdf-fixture", requestHash: "pdf-fixture",
    input: { personId, sourceId, title: "External PDF", fileName: "scan.pdf", contentType: "application/pdf",
      sizeBytes: 30 * 1024 * 1024, sha256: "c".repeat(64) },
  };
  const registered = await t.action(internal.mediaEvidenceStorage.beginMcpEvidenceUpload, args);
  expect(registered).toMatchObject({ state: "registered_external", storageMode: "external_original", stored: { totalBytes: 0 } });
  expect(registered).not.toHaveProperty("upload");
  if (!("mediaId" in registered) || !registered.mediaId) throw new Error("Expected registered media");
  const media = await t.run(ctx => ctx.db.get(ctx.db.normalizeId("media", registered.mediaId!)!));
  expect(media?.externalOriginal).toMatchObject({ checksumSource: "client_declared", canonicalUrl: "https://archive.example.test/document" });
  expect(media?.b2Original).toBeUndefined();
  expect(await t.action(internal.mediaEvidenceStorage.beginMcpEvidenceUpload, args)).toMatchObject({ mediaId: registered.mediaId, replayed: true });
  expect(await t.run(ctx => ctx.db.query("uploadReservations").first())).toBeNull();
  await expect(t.mutation(internal.mediaEvidenceControl.planMcpEvidenceUpload, {
    ...args, operationId: "vault-pdf-fixture", uploadRef: "vault-pdf-fixture", relayTokenHash: "synthetic",
    objectKey: "synthetic/original", expiresAt: Date.now() + 60_000, input: { ...args.input, storageMode: "vault_original" },
  })).resolves.toMatchObject({ state: "authorized", storageMode: "vault_original" });
  await expect(t.action(internal.mediaEvidenceStorage.beginMcpEvidenceUpload, {
    ...args, operationId: "external-pdf-dedupe",
  })).resolves.toMatchObject({ status: "deduplicated", mediaId: registered.mediaId, savedBytes: 0 });
});

test("auto storageMode keeps personal photos in the vault unless an external original image is declared or available", async () => {
  const t = convexTest(schema, modules);
  const base = { vaultOwnerId: OWNER, createdAt: 1, updatedAt: 1 };
  const personId = await t.run(ctx => ctx.db.insert("persons", {
    ...base, name: { given: "Personal", surname: "Photo" }, sex: "unknown", living: false, researchStatus: "basic",
  }));
  const grantId = await seedGrant(t, { vaultOwnerId: OWNER, clientId: principal().clientId });
  const largeBytes = 512 * 1024;
  const planWithSource = async (
    tag: string,
    sourceFields: { url?: string; imageUrl?: string; originalAvailability?: "attached" | "pending_upload" | "external_only" | "unavailable" },
    extraInput: { externalOriginalUrl?: string; storageMode?: "auto" | "vault_original" | "external_original"; sizeBytes?: number } = {},
    type: "headstone" | "family_memory" | "family_bible" | "oral_history" | "journal" = "headstone",
  ) => {
    const sourceId = await t.run(ctx => ctx.db.insert("sources", {
      ...base, type, title: `Source ${tag}`, ...sourceFields,
    }));
    return t.mutation(internal.mediaEvidenceControl.planMcpEvidenceUpload, {
      principal: principal(), grantId, operationId: `auto-mode-${tag}`, requestHash: `hash-${tag}`,
      uploadRef: `ref-${tag}`, relayTokenHash: `relay-${tag}`, objectKey: `synthetic/${tag}/original`,
      expiresAt: Date.now() + 60_000,
      input: {
        personId, sourceId, title: `Photo ${tag}`, fileName: "IMG_0001.jpg", contentType: "image/jpeg",
        sizeBytes: largeBytes, sha256: `${tag.slice(0, 1).repeat(64)}`, ...extraInput,
      },
    });
  };

  // Plain citation page URL (no imageUrl) MUST stay vault_original for every non-external_only availability.
  for (const [tag, availability] of [
    ["a-unavail", "unavailable"],
    ["b-pending", "pending_upload"],
    ["c-attached", "attached"],
    ["d-unset", undefined],
  ] as const) {
    const res = await planWithSource(tag, { url: "https://memorials.example.test/123", originalAvailability: availability });
    expect(res).toMatchObject({ state: "authorized", storageMode: "vault_original" });
  }

  // Even with imageUrl, unavailable or pending_upload MUST stay vault_original.
  for (const [tag, availability] of [
    ["e-img-unavail", "unavailable"],
    ["f-img-pending", "pending_upload"],
  ] as const) {
    const res = await planWithSource(tag, {
      url: "https://memorials.example.test/123",
      imageUrl: "https://images.example.test/scan.jpg",
      originalAvailability: availability,
    });
    expect(res).toMatchObject({ state: "authorized", storageMode: "vault_original" });
  }

  // Qualified auto external_original cases: imageUrl (not unavailable/pending_upload), external_only, or explicit externalOriginalUrl.
  expect(await planWithSource("1-img-ok", {
    url: "https://memorials.example.test/123",
    imageUrl: "https://images.example.test/scan.jpg",
  })).toMatchObject({ state: "authorized", storageMode: "external_original" });
  expect(await planWithSource("2-ext-only", {
    url: "https://archive.example.test/page/9",
    originalAvailability: "external_only",
  })).toMatchObject({ state: "authorized", storageMode: "external_original" });
  expect(await planWithSource("3-declared", {
    url: "https://memorials.example.test/123",
    originalAvailability: "unavailable",
  }, { externalOriginalUrl: "https://familysearch.org/ark:/61903/3:1:fixture" })).toMatchObject({
    state: "authorized", storageMode: "external_original",
  });
  const imageUrl = "https://archive.example.test/scan.jpg";
  for (const type of ["family_memory", "journal", "family_bible", "oral_history"] as const) {
    expect(await planWithSource(type, { imageUrl }, {}, type)).toMatchObject({ storageMode: "vault_original" });
    expect(await planWithSource(`${type}-linked`, { imageUrl, originalAvailability: "external_only" },
      { externalOriginalUrl: imageUrl }, type)).toMatchObject({ storageMode: "vault_original" });
  }
  expect(await planWithSource("4-at-threshold", { imageUrl }, { sizeBytes: 250 * 1024 }))
    .toMatchObject({ storageMode: "vault_original" });
  expect(await planWithSource("5-explicit-vault", { imageUrl }, { storageMode: "vault_original", externalOriginalUrl: imageUrl }))
    .toMatchObject({ storageMode: "vault_original" });
  expect(await planWithSource("6-external-small", { url: imageUrl, originalAvailability: "external_only" }, { sizeBytes: 50 }))
    .toMatchObject({ storageMode: "external_original" });
});

test("archive scans reserve at most 512 KiB each and still validate the declared original size", async () => {
  const t = convexTest(schema, modules);
  const personId = await t.run(async ctx => {
    await ctx.db.insert("usageLimitSettings", {
      key: "site", enforcement: "on", backfillCompletedAt: 1, planStoredBytes: { free: 1_150_000 },
      maxFileBytes: { image: 3_000_000 }, updatedAt: 0, updatedBy: "synthetic",
    });
    await ctx.db.insert("usageCounters", {
      ownerId: OWNER, dayKey: new Date().toISOString().slice(0, 10), storedBytes: 100_000,
      reservedBytes: 0, inFlight: 0, hourKey: "", hourUploads: 0, dayUploads: 0,
      dayUploadBytes: 0, dayDownloadBytes: 0, ready: true, revision: 1, updatedAt: 0,
    });
    return ctx.db.insert("persons", {
      vaultOwnerId: OWNER, name: { given: "Synthetic", surname: "Ancestor" },
      sex: "unknown", living: false, researchStatus: "basic", createdAt: 1, updatedAt: 1,
    });
  });
  const grantId = await seedGrant(t, { vaultOwnerId: OWNER, clientId: principal().clientId });
  const start = (id: string, sizeBytes: number, storageMode: "auto" | "vault_original" = "auto") =>
    t.mutation(internal.mediaEvidenceControl.planMcpEvidenceUpload, {
      principal: principal(), grantId, operationId: id, requestHash: id, uploadRef: id, relayTokenHash: id,
      objectKey: `synthetic/${id}/original`, expiresAt: Date.now() + 60_000,
      input: { personId, title: "Archive scan", fileName: "archive.jpg", contentType: "image/jpeg",
        sizeBytes, storageMode, sha256: "a".repeat(64), externalOriginalUrl: "https://archive.example.test/scan.jpg" },
    });
  expect(await start("external-1", 2_000_000)).toMatchObject({ storageMode: "external_original" });
  expect(await start("external-2", 2_000_000)).toMatchObject({ storageMode: "external_original" });
  expect(await start("too-big", 3_000_001)).toMatchObject({ refusal: { code: "FILE_TOO_LARGE" } });
  expect(await start("kept", 2_000_000, "vault_original")).toMatchObject({ refusal: { code: "USAGE_LIMIT_REACHED" } });
  const reservations = await t.run(ctx => ctx.db.query("uploadReservations").collect());
  expect(reservations.map(row => row.bytes)).toEqual([512 * 1024, 512 * 1024]);
});

test("large external-only documents and owner dedupe skip file caps, while upload reservations enforce them", async () => {
  const t = convexTest(schema, modules);
  const sizeBytes = 600 * 1024 * 1024;
  const sha256 = "c".repeat(64);
  const { personId, sourceId } = await t.run(async ctx => {
    const base = { vaultOwnerId: OWNER, createdAt: 1, updatedAt: 1 };
    const personId = await ctx.db.insert("persons", { ...base, name: { given: "Archive", surname: "Fixture" },
      sex: "unknown", living: false, researchStatus: "basic" });
    const sourceId = await ctx.db.insert("sources", { ...base, title: "Archive fixture", type: "vital_record",
      originalAvailability: "external_only", url: "https://archive.example.test/large.pdf" });
    return { personId, sourceId };
  });
  const grantId = await seedGrant(t, { vaultOwnerId: OWNER, clientId: principal().clientId, scopes: ["family_history:evidence:write"] });
  const request = (operationId: string, input: { storageMode: "external_original" | "vault_original"; sha256?: string }) => t.mutation(plan, {
    principal: principal(), grantId, operationId, requestHash: operationId, uploadRef: operationId,
    relayTokenHash: operationId, objectKey: operationId, expiresAt: Date.now() + 60_000,
    input: { personId, sourceId, title: "Archive document", fileName: "archive.pdf", contentType: "application/pdf",
      sizeBytes, sha256, ...input },
  });
  expect(await request("fixture-register", { storageMode: "external_original" })).toMatchObject({ state: "registered_external" });
  expect(await request("fixture-register", { storageMode: "external_original" })).toMatchObject({ state: "registered_external", replayed: true });
  expect(await request("fixture-dedupe", { storageMode: "external_original" })).toMatchObject({ state: "deduplicated", savedBytes: 0 });
  expect(await request("fixture-dedupe", { storageMode: "external_original" })).toMatchObject({ state: "deduplicated", replayed: true });
  expect(await request("fixture-reserve", { storageMode: "vault_original" })).toMatchObject({ refusal: { code: "FILE_TOO_LARGE" } });
  expect(await t.run(ctx => ctx.db.query("uploadReservations").collect())).toEqual([]);
});
