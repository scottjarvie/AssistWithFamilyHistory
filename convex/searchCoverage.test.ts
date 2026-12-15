import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { hashMcpInput } from "../lib/mcp/contract";
import type { FamilyHistoryScope } from "../lib/mcp/catalog";
import type { GrantBoundary } from "../lib/mcp/authorize";
import { seedGrant as seedMcpGrant } from "../lib/mcp/testSupport";

const modules = import.meta.glob("./**/*.ts");

const OWNER = "user_f2a_owner";
const STRANGER = "user_f2a_stranger";
const ISSUER = "https://clerk.example.com";

const makePrincipal = (subject: string, clientId: string) => ({
  issuer: ISSUER,
  subject,
  clientId,
  scopes: ["openid", "profile"],
});

async function seedGrant(
  t: ReturnType<typeof convexTest>,
  opts: {
    owner?: string;
    clientId: string;
    scopes: FamilyHistoryScope[];
    boundary: GrantBoundary;
  },
): Promise<string> {
  return await seedMcpGrant(t as never, {
    vaultOwnerId: opts.owner ?? OWNER,
    clientId: opts.clientId,
    issuer: ISSUER,
    scopes: opts.scopes,
    boundary: opts.boundary,
    observedClientName: `client-${opts.clientId}`,
  });
}

async function seedPerson(
  t: ReturnType<typeof convexTest>,
  owner: string,
  given: string,
  surname: string,
): Promise<Id<"persons">> {
  return await t.run(async ({ db }) => {
    const now = Date.now();
    return await db.insert("persons", {
      vaultOwnerId: owner,
      name: { given, surname },
      sex: "unknown",
      living: false,
      researchStatus: "not_started",
      createdAt: now,
      updatedAt: now,
    });
  });
}

async function callReserve(
  t: ReturnType<typeof convexTest>,
  principal: ReturnType<typeof makePrincipal>,
  grantId: string,
  operationId: string,
  input: Record<string, unknown>,
) {
  const requestHash = await hashMcpInput({ tool: "family_history_reserve_search", input });
  return await t.mutation(internal.searchCoverage.reserveSearch, {
    principal,
    grantId,
    operationId,
    requestHash,
    input,
  });
}

async function callRecord(
  t: ReturnType<typeof convexTest>,
  principal: ReturnType<typeof makePrincipal>,
  grantId: string,
  operationId: string,
  input: Record<string, unknown>,
) {
  const requestHash = await hashMcpInput({ tool: "family_history_record_search", input });
  return await t.mutation(internal.searchCoverage.recordSearch, {
    principal,
    grantId,
    operationId,
    requestHash,
    input,
  });
}

test("reservation lifecycle: reuse, deliberate repeat, busy concurrency, expired lease recovery, and idempotency", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "Robert", "Jarvie");
  const p1 = makePrincipal(OWNER, "ai_client_1");
  const p2 = makePrincipal(OWNER, "ai_client_2");
  const fullScopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grant1 = await seedGrant(t, { clientId: p1.clientId, scopes: fullScopes, boundary: { kind: "whole_workspace" } });
  const grant2 = await seedGrant(t, { clientId: p2.clientId, scopes: fullScopes, boundary: { kind: "whole_workspace" } });

  const searchSpec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Find 1880-1885 parish baptism",
    site: "FamilySearch",
    collectionId: "FS-1880-BAPT",
    url: "https://www.familysearch.org/search/record/results?q.surname=Jarvie&utm_source=test",
    query: '"Jarvie" AND baptism',
    eventYears: { from: 1880, to: 1885 },
    searchMethod: "index_query",
    indexVersion: "2026.1",
  };

  // 1. First AI reserves -> proceed with lease
  const res1 = await callReserve(t, p1, grant1, "op_res_1", searchSpec);
  expect(res1.status).toBe("proceed");
  expect(res1.leaseId).toBeTruthy();
  expect(res1.revision).toBe(1);
  expect(res1.deduplicated).toBe(false);

  // 2. Identical operationId replay returns exact receipt with deduplicated: true
  const res1Replay = await callReserve(t, p1, grant1, "op_res_1", searchSpec);
  expect(res1Replay.deduplicated).toBe(true);
  expect(res1Replay.leaseId).toBe(res1.leaseId);

  // 3. Mutated payload with same operationId -> IDEMPOTENCY_CONFLICT
  await expect(
    callReserve(t, p1, grant1, "op_res_1", { ...searchSpec, question: "Different question" }),
  ).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);

  // 4. Concurrent second AI sees busy while lease is active
  const resBusy = await callReserve(t, p2, grant2, "op_res_busy", searchSpec);
  expect(resBusy.status).toBe("busy");
  expect(resBusy.retryAfter).toBeTruthy();

  // 5. Simulate lease expiration (first AI crashed before recording) -> second AI recovers expired lease cleanly
  await t.run(async ({ db }) => {
    const row = await db
      .query("searchReservations")
      .withIndex("by_owner_fingerprint", (q) => q.eq("vaultOwnerId", OWNER).eq("fingerprint", res1.fingerprint as string))
      .unique();
    await db.patch(row!._id, { leaseExpiresAt: Date.now() - 5_000 });
  });

  const resRecovered = await callReserve(t, p2, grant2, "op_res_recover", searchSpec);
  expect(resRecovered.status).toBe("proceed");
  expect(resRecovered.recoveredExpiredLease).toBe(true);
  expect(resRecovered.revision).toBe(2);

  // 6. Second AI records complete not_found attempt
  const recInput = {
    ...searchSpec,
    leaseId: resRecovered.leaseId,
    expectedRevision: resRecovered.revision,
    searchedAt: "2026-12-15T11:30:00-07:00",
    outcome: "not_found",
    completeness: "complete",
    inspectedCount: 42,
    summary: "Checked all 42 indexed Glasgow parish entries for 1880-1885; no Jarvie baptism found.",
    coverageConfidence: 9,
    coverageConfidenceBasis: "Complete index sweep of collection FS-1880-BAPT.",
  };
  const rec1 = await callRecord(t, p2, grant2, "op_rec_1", recInput);
  expect(rec1.attemptId).toBeTruthy();
  expect(rec1.outcome).toBe("not_found");
  expect(rec1.deduplicated).toBe(false);

  // Record replay idempotency + mutated payload rejection
  const rec1Replay = await callRecord(t, p2, grant2, "op_rec_1", recInput);
  expect(rec1Replay.deduplicated).toBe(true);
  expect(rec1Replay.attemptId).toBe(rec1.attemptId);
  await expect(
    callRecord(t, p2, grant2, "op_rec_1", { ...recInput, summary: "Changed summary" }),
  ).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);

  // 7. Identical fresh reservation by another AI -> reuse!
  const resReuse = await callReserve(t, p1, grant1, "op_res_reuse", searchSpec);
  expect(resReuse.status).toBe("reuse");
  expect(resReuse.priorAttemptId).toBe(rec1.attemptId);

  // 8. Deliberate repeat with explicit repeatReason -> proceed!
  const resRepeat = await callReserve(t, p1, grant1, "op_res_repeat", {
    ...searchSpec,
    repeatReason: "Conflicting church marriage record points to 1882",
  });
  expect(resRepeat.status).toBe("proceed");
  expect(resRepeat.priorAttemptId).toBe(rec1.attemptId);

  // 9. Spelling variant ("Jarvey"), wider year range, or newer indexVersion -> eligible (not skipped)
  for (const [label, override] of [
    ["spelling_variant", { query: '"Jarvey" AND baptism' }],
    ["wider_years", { eventYears: { from: 1875, to: 1890 } }],
    ["newer_index", { indexVersion: "2026.2" }],
  ] as const) {
    const res = await callReserve(t, p2, grant2, `op_res_${label}`, { ...searchSpec, ...override });
    expect(res.status, label).toBe("proceed");
  }
});

test("partial scan resumes at nextPage 41 and paywalled/error/unavailable never count as covered", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "Mary", "Jarvie");
  const p1 = makePrincipal(OWNER, "ai_scan_1");
  const p2 = makePrincipal(OWNER, "ai_scan_2");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grant1 = await seedGrant(t, { clientId: p1.clientId, scopes, boundary: { kind: "whole_workspace" } });
  const grant2 = await seedGrant(t, { clientId: p2.clientId, scopes, boundary: { kind: "whole_workspace" } });

  const registerSpec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Browse 1880-1885 parish register images under Jarvie",
    site: "ScotlandsPeople",
    collectionId: "OPR-644",
    query: '"Jarvie"',
    eventYears: { from: 1880, to: 1885 },
    searchMethod: "image_browse",
    range: { kind: "images", start: 1, end: 120, total: 120 },
  };

  const lease1 = await callReserve(t, p1, grant1, "op_part_res_1", registerSpec);
  expect(lease1.status).toBe("proceed");

  await callRecord(t, p1, grant1, "op_part_rec_1", {
    ...registerSpec,
    leaseId: lease1.leaseId,
    expectedRevision: lease1.revision,
    searchedAt: "2026-12-15T10:00:00Z",
    outcome: "partial",
    completeness: "partial",
    inspectedStart: 1,
    inspectedEnd: 40,
    inspectedCount: 40,
    nextPage: 41,
    summary: "Read images 1-40 of 120; paused before completing register.",
    coverageConfidence: 4,
    coverageConfidenceBasis: "Only first third of film inspected.",
  });

  // Second AI checks coverage with proposedSearch -> resumes at 41!
  const coverage = await t.query(internal.searchCoverage.searchCoverage, {
    principal: p2,
    grantId: grant2,
    input: { personId: String(personId), proposedSearch: registerSpec },
  });
  expect(coverage.proposedMatch).toMatchObject({
    decision: "proceed",
    countedAsCoverage: false,
    resumeFromPage: 41,
  });

  const lease2 = await callReserve(t, p2, grant2, "op_part_res_2", registerSpec);
  expect(lease2.status).toBe("proceed");
  expect(lease2.resumeFromPage).toBe(41);

  // Paywalled attempt never counts as covered and returns retry_after while backoff is active
  const paywallSpec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Check newspaper obituary",
    site: "Newspapers.com",
    query: '"Mary Jarvie"',
    searchMethod: "full_text",
  };
  const pwLease = await callReserve(t, p1, grant1, "op_pw_res_1", paywallSpec);
  const futureRetry = new Date(Date.now() + 86_400_000).toISOString();
  await callRecord(t, p1, grant1, "op_pw_rec_1", {
    ...paywallSpec,
    leaseId: pwLease.leaseId,
    expectedRevision: pwLease.revision,
    searchedAt: "2026-12-15T10:05:00Z",
    outcome: "paywalled",
    summary: "Blocked by Publisher Extra paywall.",
    coverageConfidence: 1,
    coverageConfidenceBasis: "Access blocked; zero articles readable.",
    retryAfter: futureRetry,
    retryReason: "Requires subscription access",
  });

  const pwRetry = await callReserve(t, p2, grant2, "op_pw_res_2", paywallSpec);
  expect(pwRetry.status).toBe("retry_after");
  expect(pwRetry.retryAfter).toBe(futureRetry);

  const pwCoverage = await t.query(internal.searchCoverage.searchCoverage, {
    principal: p2,
    grantId: grant2,
    input: { personId: String(personId), proposedSearch: paywallSpec },
  });
  expect(pwCoverage.proposedMatch).toMatchObject({
    decision: "retry_after",
    countedAsCoverage: false,
  });
});

test("security, grant isolation, mixed-scope denial, redaction, pagination, Gap Radar exclusion, and saveResearchWork linkage", async () => {
  const t = convexTest(schema, modules);
  const allowedPerson = await seedPerson(t, OWNER, "Allowed", "Ancestor");
  const excludedPerson = await seedPerson(t, OWNER, "Excluded", "Ancestor");

  // Create a mixed-scope research line containing both allowedPerson and excludedPerson
  const mixedLineId = await t.run(async ({ db }) => {
    const now = Date.now();
    const lineId = await db.insert("researchLines", {
      vaultOwnerId: OWNER,
      label: "Paternal Glasgow Branch",
      rootPersonId: allowedPerson,
      relationshipPath: "explicit_branch",
      membershipRevision: 1,
      memberCount: 2,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert("lineMembers", {
      vaultOwnerId: OWNER,
      lineId,
      membershipRevision: 1,
      personId: allowedPerson,
      addedAt: now,
    });
    await db.insert("lineMembers", {
      vaultOwnerId: OWNER,
      lineId,
      membershipRevision: 1,
      personId: excludedPerson,
      addedAt: now,
    });
    return lineId;
  });

  const pFull = makePrincipal(OWNER, "ai_full");
  const pSelected = makePrincipal(OWNER, "ai_selected");
  const pQueueOnly = makePrincipal(OWNER, "ai_queue_only");
  const pWriteNoRead = makePrincipal(OWNER, "ai_write_only");
  const pStranger = makePrincipal(STRANGER, "ai_stranger");

  const grantFull = await seedGrant(t, {
    clientId: pFull.clientId,
    scopes: ["family_history:context:read", "family_history:research:write", "family_history:evidence:read"],
    boundary: { kind: "whole_workspace" },
  });
  const grantSelected = await seedGrant(t, {
    clientId: pSelected.clientId,
    scopes: ["family_history:context:read", "family_history:research:write"],
    boundary: { kind: "selected_people", personIds: [String(allowedPerson)] },
  });
  const grantQueueOnly = await seedGrant(t, {
    clientId: pQueueOnly.clientId,
    scopes: ["family_history:queue:read", "family_history:context:read", "family_history:research:write"],
    boundary: { kind: "queue_only" },
  });
  const grantWriteOnly = await seedGrant(t, {
    clientId: pWriteNoRead.clientId,
    scopes: ["family_history:research:write"],
    boundary: { kind: "whole_workspace" },
  });
  const grantStranger = await seedGrant(t, {
    owner: STRANGER,
    clientId: pStranger.clientId,
    scopes: ["family_history:context:read", "family_history:research:write"],
    boundary: { kind: "whole_workspace" },
  });

  // Record 3 attempts for allowedPerson + 1 mixed-scope line attempt using full grant
  const recordedAttemptIds: string[] = [];
  for (let i = 1; i <= 3; i += 1) {
    const spec = {
      subject: { kind: "person", personId: String(allowedPerson) },
      question: `Question ${i}`,
      site: `Archive${i}`,
      query: `SECRET_RAW_QUERY_TOKEN_${i}`,
      searchMethod: "index_query",
    };
    const lease = await callReserve(t, pFull, grantFull, `op_page_res_${i}`, spec);
    const rec = await callRecord(t, pFull, grantFull, `op_page_rec_${i}`, {
      ...spec,
      leaseId: lease.leaseId,
      expectedRevision: lease.revision,
      searchedAt: `2026-12-1${i}T12:00:00Z`,
      outcome: "not_found",
      summary: `Safe summary ${i} mentioning Private Cousin`,
      coverageConfidence: 8,
      coverageConfidenceBasis: `Checked archive ${i}`,
      restrictedDetails: i === 1,
      privateThirdPartyNames: ["Private Cousin"],
      createFinding: i === 1,
    });
    recordedAttemptIds.push(rec.attemptId as string);
  }

  // Record mixed-scope line attempt (covers both allowedPerson and excludedPerson)
  const mixedSpec = {
    subject: { kind: "line", lineId: String(mixedLineId), membershipRevision: 1 },
    question: "Branch probate check",
    site: "NationalRecords",
    query: "MIXED_LINE_QUERY",
    searchMethod: "catalog_lookup",
  };
  const mixedLease = await callReserve(t, pFull, grantFull, "op_mixed_res", mixedSpec);
  const mixedRec = await callRecord(t, pFull, grantFull, "op_mixed_rec", {
    ...mixedSpec,
    leaseId: mixedLease.leaseId,
    expectedRevision: mixedLease.revision,
    searchedAt: "2026-12-14T12:00:00Z",
    outcome: "not_found",
    summary: "No probate index match for mixed branch.",
    coverageConfidence: 8,
    coverageConfidenceBasis: "Checked probate catalog.",
  });

  // 1. Selected-people grant: mixed-scope attempt is filtered BEFORE counting & paging!
  // Total authorized for allowedPerson under grantSelected is 3 (NOT 4!), and pagination works cleanly.
  const page1 = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pSelected,
    grantId: grantSelected,
    input: {
      personId: String(allowedPerson),
      limit: 2,
      // Point lookup for attempt 1 (which is on page 2!) works independently of page 1!
      proposedSearch: {
        subject: { kind: "person", personId: String(allowedPerson) },
        question: "Question 1",
        site: "Archive1",
        query: "SECRET_RAW_QUERY_TOKEN_1",
        searchMethod: "index_query",
      },
    },
  });
  expect(page1.totalCount).toBe(3);
  expect(page1.attempts).toHaveLength(2);
  expect(page1.nextCursor).toBeTruthy();
  expect(page1.proposedMatch).toMatchObject({ decision: "reuse", priorAttemptId: recordedAttemptIds[0] });
  // Compact listing omits raw query text and redacts private third parties
  expect(JSON.stringify(page1.attempts)).not.toContain("SECRET_RAW_QUERY_TOKEN");
  expect(JSON.stringify(page1.attempts)).not.toContain("Private Cousin");

  const page2 = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pSelected,
    grantId: grantSelected,
    input: { personId: String(allowedPerson), limit: 2, cursor: page1.nextCursor },
  });
  expect(page2.totalCount).toBe(3);
  expect(page2.attempts).toHaveLength(1);
  expect(page2.nextCursor).toBeNull();

  // Cursor bound to scope & filters: changing site rejects cursor
  await expect(
    t.query(internal.searchCoverage.searchCoverage, {
      principal: pSelected,
      grantId: grantSelected,
      input: { personId: String(allowedPerson), site: "Archive1", cursor: page1.nextCursor },
    }),
  ).rejects.toThrow(/scope and filters/i);

  // 2. Selected-people grant denied on mixed-scope line & mixed-scope attempt detail
  await expect(
    t.query(internal.searchCoverage.getSearchAttempt, {
      principal: pSelected,
      grantId: grantSelected,
      attemptId: mixedRec.attemptId as string,
    }),
  ).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

  await expect(
    callReserve(t, pSelected, grantSelected, "op_sel_mixed", mixedSpec),
  ).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

  // 3. Restricted attempt details redacted without evidence:read, permitted with evidence:read
  const redactedDetail = await t.query(internal.searchCoverage.getSearchAttempt, {
    principal: pSelected,
    grantId: grantSelected,
    attemptId: recordedAttemptIds[0],
  });
  expect(redactedDetail.restrictedFieldsRedacted).toBe(true);
  expect(redactedDetail.query).toBeUndefined();
  expect(redactedDetail.result.summary).toBe("[REDACTED_RESTRICTED_EVIDENCE]");

  const fullDetail = await t.query(internal.searchCoverage.getSearchAttempt, {
    principal: pFull,
    grantId: grantFull,
    attemptId: recordedAttemptIds[0],
  });
  expect(fullDetail.restrictedFieldsRedacted).toBeUndefined();
  expect(fullDetail.query).toBe("SECRET_RAW_QUERY_TOKEN_1");
  expect(fullDetail.result.summary).not.toContain("Private Cousin");
  expect(fullDetail.privateThirdPartiesRedacted).toBe(true);

  // 4. Queue-only grant denied on all search coverage tools
  await expect(
    t.query(internal.searchCoverage.searchCoverage, {
      principal: pQueueOnly,
      grantId: grantQueueOnly,
      input: { personId: String(allowedPerson) },
    }),
  ).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

  // 5. Research write without context read denied on reserve_search
  await expect(
    callReserve(t, pWriteNoRead, grantWriteOnly, "op_no_read", {
      subject: { kind: "person", personId: String(allowedPerson) },
      question: "Test",
      site: "FamilySearch",
    }),
  ).rejects.toThrow(/SCOPE_NOT_GRANTED/);

  // 6. Cross-owner / stranger denied
  await expect(
    t.query(internal.searchCoverage.getSearchAttempt, {
      principal: pStranger,
      grantId: grantStranger,
      attemptId: recordedAttemptIds[0],
    }),
  ).rejects.toThrow(/NOT_FOUND/);

  // 7. Raw query text excluded from broad family_history_search and Gap Radar
  const broadSearch = await t.query(internal.mcpFamilyHistory.search, {
    principal: pFull,
    query: "SECRET_RAW_QUERY_TOKEN_1",
  });
  expect(broadSearch.results).toHaveLength(0);
  expect(broadSearch.totalCount).toBe(0);

  const gapRadar = await t.query(internal.mcpFamilyHistory.getGapRadar, {
    principal: pFull,
    grantId: grantFull,
    personId: String(allowedPerson),
  });
  expect(JSON.stringify(gapRadar)).not.toContain("SECRET_RAW_QUERY_TOKEN_1");

  // 8. Backwards-compatible family_history_save_research_work with optional searchAttemptId
  const saveWorkInput = {
    finding: {
      mode: "create",
      createKey: "finding_linked_attempt_1",
      entityType: "person",
      entityId: String(allowedPerson),
      summary: "Linked research finding from search attempt",
      searchAttemptId: recordedAttemptIds[0],
    },
  };
  const savedWork = await t.mutation(internal.mcpFamilyHistory.saveResearchWork, {
    principal: pFull,
    grantId: grantFull,
    operationId: "op_save_work_link",
    requestHash: await hashMcpInput(saveWorkInput),
    input: saveWorkInput,
  });
  expect(savedWork.research?.finding?.id).toBeTruthy();
  const savedFindingRow = await t.run(async ({ db }) =>
    db.get(savedWork.research.finding.id as Id<"researchLog">),
  );
  expect(savedFindingRow?.outputRefs).toContain(`searchAttempt:${recordedAttemptIds[0]}`);
});

test("Blocker 1: incomplete not_found scan (images 1-40 of 120, nextPage 41) is never complete and resumes at 41", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "James", "Jarvie");
  const p1 = makePrincipal(OWNER, "ai_b1_1");
  const p2 = makePrincipal(OWNER, "ai_b1_2");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grant1 = await seedGrant(t, { clientId: p1.clientId, scopes, boundary: { kind: "whole_workspace" } });
  const grant2 = await seedGrant(t, { clientId: p2.clientId, scopes, boundary: { kind: "whole_workspace" } });

  const spec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Inspect parish register film images 1-120",
    site: "ScotlandsPeople",
    collectionId: "OPR-644-B1",
    query: '"Jarvie"',
    searchMethod: "image_browse",
    range: { kind: "images", start: 1, end: 120, total: 120 },
  };

  const lease1 = await callReserve(t, p1, grant1, "op_b1_res_1", spec);
  expect(lease1.status).toBe("proceed");

  // Explicitly marking an incomplete scan complete is rejected.
  await expect(
    callRecord(t, p1, grant1, "op_b1_bad_complete", {
      ...spec,
      leaseId: lease1.leaseId,
      expectedRevision: lease1.revision,
      searchedAt: "2026-12-15T10:00:00Z",
      outcome: "not_found",
      completeness: "complete",
      inspectedStart: 1,
      inspectedEnd: 40,
      inspectedCount: 40,
      nextPage: 41,
      summary: "Checked images 1-40 of 120; no hit yet.",
      coverageConfidence: 4,
      coverageConfidenceBasis: "First 40 images inspected.",
    }),
  ).rejects.toThrow(/VALIDATION_ERROR/);

  // Omitting completeness on not_found with images 1-40 of 120 + nextPage 41 normalizes to partial.
  const rec = await callRecord(t, p1, grant1, "op_b1_rec_1", {
    ...spec,
    leaseId: lease1.leaseId,
    expectedRevision: lease1.revision,
    searchedAt: "2026-12-15T10:00:00Z",
    outcome: "not_found",
    inspectedStart: 1,
    inspectedEnd: 40,
    inspectedCount: 40,
    nextPage: 41,
    summary: "Checked images 1-40 of 120; no match so far.",
    coverageConfidence: 4,
    coverageConfidenceBasis: "First 40 images inspected.",
  });
  expect(rec.completeness).toBe("partial");
  expect(rec.nextPage).toBe(41);
  expect(rec.nextAction).toBe("resume_from_page_41");

  // Next reservation MUST proceed at page 41 (NOT reuse!).
  const lease2 = await callReserve(t, p2, grant2, "op_b1_res_2", spec);
  expect(lease2.status).toBe("proceed");
  expect(lease2.resumeFromPage).toBe(41);
});

test("Blocker 2: fixed-edition search re-recorded as mutable_index honors exact 90-day refresh window", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "Agnes", "Jarvie");
  const p1 = makePrincipal(OWNER, "ai_b2_1");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grant1 = await seedGrant(t, { clientId: p1.clientId, scopes, boundary: { kind: "whole_workspace" } });

  const baseSpec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Check printed marriage index",
    site: "NationalRecords",
    title: "Lanarkshire Marriage Index",
    edition: "1st ed.",
    searchMethod: "book_scan",
  };

  // First attempt recorded as fixed_edition.
  const lease1 = await callReserve(t, p1, grant1, "op_b2_res_1", { ...baseSpec, sourceStability: "fixed_edition" });
  expect(lease1.status).toBe("proceed");
  await callRecord(t, p1, grant1, "op_b2_rec_1", {
    ...baseSpec,
    sourceStability: "fixed_edition",
    leaseId: lease1.leaseId,
    expectedRevision: lease1.revision,
    searchedAt: "2026-01-01T12:00:00Z",
    outcome: "not_found",
    completeness: "complete",
    summary: "Initial check of edition.",
    coverageConfidence: 9,
    coverageConfidenceBasis: "Checked all pages.",
  });

  // Deliberate repeat subsequently recorded as mutable_index (100 days old).
  const lease2 = await callReserve(t, p1, grant1, "op_b2_res_2", {
    ...baseSpec,
    sourceStability: "mutable_index",
    repeatReason: "Collection is actually a continuously updated online index",
  });
  expect(lease2.status).toBe("proceed");
  const hundredDaysAgoIso = new Date(Date.now() - 100 * 86_400_000).toISOString();
  await callRecord(t, p1, grant1, "op_b2_rec_2", {
    ...baseSpec,
    sourceStability: "mutable_index",
    leaseId: lease2.leaseId,
    expectedRevision: lease2.revision,
    searchedAt: hundredDaysAgoIso,
    outcome: "not_found",
    completeness: "complete",
    summary: "Checked updated mutable index.",
    coverageConfidence: 9,
    coverageConfidenceBasis: "Full index checked.",
  });

  // 100-day-old mutable attempt MUST proceed with staleReason (NOT reuse with fixed-edition guidance!).
  const coverage100d = await t.query(internal.searchCoverage.searchCoverage, {
    principal: p1,
    grantId: grant1,
    input: { personId: String(personId), proposedSearch: baseSpec },
  });
  expect(coverage100d.proposedMatch).toMatchObject({
    decision: "proceed",
    sourceStability: "mutable_index",
    staleReason: "mutable_index_refresh_window_elapsed",
  });

  const lease3 = await callReserve(t, p1, grant1, "op_b2_res_3", baseSpec);
  expect(lease3.status).toBe("proceed");
  expect(lease3.staleReason).toBe("mutable_index_refresh_window_elapsed");

  // Record at 89 days ago -> still fresh -> reuse!
  const eightyNineDaysAgoIso = new Date(Date.now() - 89 * 86_400_000).toISOString();
  await callRecord(t, p1, grant1, "op_b2_rec_3", {
    ...baseSpec,
    sourceStability: "mutable_index",
    leaseId: lease3.leaseId,
    expectedRevision: lease3.revision,
    searchedAt: eightyNineDaysAgoIso,
    outcome: "not_found",
    completeness: "complete",
    summary: "Checked mutable index 89 days ago.",
    coverageConfidence: 9,
    coverageConfidenceBasis: "Full index checked.",
  });
  const reuse89d = await callReserve(t, p1, grant1, "op_b2_res_4", baseSpec);
  expect(reuse89d.status).toBe("reuse");
});

test("Blocker 3: large history uses bounded keyset pagination and exact O(1) indexed counts without duplicates or skips", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "LargeHistory", "Ancestor");
  const otherPersonId = await seedPerson(t, OWNER, "Other", "Ancestor");
  const pFull = makePrincipal(OWNER, "ai_b3_full");
  const pSel = makePrincipal(OWNER, "ai_b3_sel");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grantFull = await seedGrant(t, { clientId: pFull.clientId, scopes, boundary: { kind: "whole_workspace" } });
  const grantSel = await seedGrant(t, {
    clientId: pSel.clientId,
    scopes,
    boundary: { kind: "selected_people", personIds: [String(personId)] },
  });

  // Seed 260 single-person attempts (including identical timestamps to test keyset tie-breaking!) + 1 mixed-scope line attempt.
  const TOTAL_SOLO = 260;
  const lineId = await t.run(async ({ db }) => {
    const now = Date.now();
    const lid = await db.insert("researchLines", {
      vaultOwnerId: OWNER, label: "Mixed Large Branch", rootPersonId: personId,
      membershipRevision: 1, memberCount: 2, createdAt: now, updatedAt: now,
    });
    await db.insert("lineMembers", { vaultOwnerId: OWNER, lineId: lid, membershipRevision: 1, personId, addedAt: now });
    await db.insert("lineMembers", { vaultOwnerId: OWNER, lineId: lid, membershipRevision: 1, personId: otherPersonId, addedAt: now });

    const tiedTs = Date.parse("2026-12-10T12:00:00Z");
    const counterMap = new Map<string, number>();
    const bump = (k: string) => counterMap.set(k, (counterMap.get(k) ?? 0) + 1);

    for (let i = 0; i < TOTAL_SOLO; i += 1) {
      // Cluster 10 identical timestamps per group to exercise keyset tie-breaking thoroughly.
      const searchedAtMs = tiedTs + Math.floor(i / 10) * 60_000;
      const site = i % 2 === 0 ? "familysearch" : "ancestry";
      const outcome = i % 3 === 0 ? "found" : "not_found";
      const attemptId = await db.insert("searchAttempts", {
        vaultOwnerId: OWNER,
        fingerprint: `v1_large_${i}`,
        fingerprintVersion: "v1",
        subjectKind: "person",
        personId,
        coveredPersonIds: [personId],
        question: `bulk question ${i}`,
        site,
        sourceStability: "mutable_index",
        searchMethod: "index_query",
        searchedAt: new Date(searchedAtMs).toISOString(),
        searchedAtMs,
        timezoneOffset: "Z",
        serverReceivedAt: now,
        actorKind: "chosen_ai",
        actorId: pFull.clientId,
        operationId: `op_large_${i}`,
        outcome,
        completeness: "complete",
        summary: `Bulk summary ${i}`,
        coverageConfidence: 8,
        coverageConfidenceBasis: "Bulk test.",
      });
      await db.insert("attemptSubjects", {
        vaultOwnerId: OWNER,
        personId,
        attemptId,
        coveredPersonIds: [personId],
        isMultiPerson: false,
        question: `bulk question ${i}`,
        site,
        outcome,
        fingerprint: `v1_large_${i}`,
        searchedAtMs,
      });
      for (const prefix of ["all", `person:${String(personId)}`, `person_solo:${String(personId)}`]) {
        bump(prefix);
        bump(`${prefix}|site:${site}`);
        bump(`${prefix}|outcome:${outcome}`);
        bump(`${prefix}|site:${site}|outcome:${outcome}`);
      }
    }

    // Add 1 mixed-scope line attempt covering [personId, otherPersonId]
    const mixedAttemptId = await db.insert("searchAttempts", {
      vaultOwnerId: OWNER,
      fingerprint: "v1_large_mixed",
      fingerprintVersion: "v1",
      subjectKind: "line",
      lineId: lid,
      membershipRevision: 1,
      coveredPersonIds: [personId, otherPersonId],
      question: "mixed branch search",
      site: "familysearch",
      sourceStability: "mutable_index",
      searchMethod: "index_query",
      searchedAt: new Date(tiedTs + 999_000_000).toISOString(),
      searchedAtMs: tiedTs + 999_000_000,
      timezoneOffset: "Z",
      serverReceivedAt: now,
      actorKind: "chosen_ai",
      actorId: pFull.clientId,
      operationId: "op_large_mixed",
      outcome: "not_found",
      completeness: "complete",
      summary: "Mixed branch summary",
      coverageConfidence: 8,
      coverageConfidenceBasis: "Mixed test.",
    });
    for (const pid of [personId, otherPersonId]) {
      await db.insert("attemptSubjects", {
        vaultOwnerId: OWNER,
        personId: pid,
        attemptId: mixedAttemptId,
        lineId: lid,
        coveredPersonIds: [personId, otherPersonId],
        isMultiPerson: true,
        question: "mixed branch search",
        site: "familysearch",
        outcome: "not_found",
        fingerprint: "v1_large_mixed",
        searchedAtMs: tiedTs + 999_000_000,
      });
      for (const prefix of [`person:${String(pid)}`, `person_line:${String(pid)}:${String(lid)}`]) {
        bump(prefix);
        bump(`${prefix}|site:familysearch`);
        bump(`${prefix}|outcome:not_found`);
        bump(`${prefix}|site:familysearch|outcome:not_found`);
      }
    }
    for (const prefix of ["all", `line:${String(lid)}`, `line_rev:${String(lid)}:1`]) {
      bump(prefix);
      bump(`${prefix}|site:familysearch`);
      bump(`${prefix}|outcome:not_found`);
      bump(`${prefix}|site:familysearch|outcome:not_found`);
    }

    for (const [bucketKey, count] of counterMap.entries()) {
      await db.insert("searchCoverageCounters", { vaultOwnerId: OWNER, bucketKey, count, updatedAt: now });
    }
    return lid;
  });

  // Selected-people grant sees exact 260 (excludes the 1 mixed-scope line attempt!) and traverses all 260 cleanly across pages.
  const seenIds = new Set<string>();
  let cursor: string | null = null;
  let pages = 0;
  do {
    const res: { attempts: Array<{ attemptId: string }>; totalCount: number; nextCursor: string | null } = await t.query(
      internal.searchCoverage.searchCoverage,
      {
        principal: pSel,
        grantId: grantSel,
        input: { personId: String(personId), limit: 50, ...(cursor ? { cursor } : {}) },
      },
    );
    expect(res.totalCount).toBe(TOTAL_SOLO);
    for (const a of res.attempts) {
      expect(seenIds.has(a.attemptId)).toBe(false);
      seenIds.add(a.attemptId);
    }
    cursor = res.nextCursor;
    pages += 1;
  } while (cursor);
  expect(seenIds.size).toBe(TOTAL_SOLO);
  expect(pages).toBe(6);

  // Whole-workspace grant sees 261 (260 solo + 1 mixed line), and filtered site=familysearch returns exact 131.
  const fullFirst = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pFull,
    grantId: grantFull,
    input: { personId: String(personId), site: "FamilySearch", limit: 1 },
  });
  expect(fullFirst.totalCount).toBe(131);
  expect(fullFirst.attempts).toHaveLength(1);
  expect(fullFirst.nextCursor).toBeTruthy();

  const lineCheck = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pFull,
    grantId: grantFull,
    input: { lineId: String(lineId), limit: 5 },
  });
  expect(lineCheck.totalCount).toBe(1);
});

test("Blocker 5: createFinding persists bidirectional findingId link atomically and receipt matches detail", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "Bidirectional", "Jarvie");
  const p1 = makePrincipal(OWNER, "ai_b5");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grant1 = await seedGrant(t, { clientId: p1.clientId, scopes, boundary: { kind: "whole_workspace" } });

  const spec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Check 1891 Scotland census",
    site: "ScotlandsPeople",
    query: '"Bidirectional Jarvie"',
    searchMethod: "index_query",
  };
  const lease = await callReserve(t, p1, grant1, "op_b5_res", spec);
  const rec = await callRecord(t, p1, grant1, "op_b5_rec", {
    ...spec,
    leaseId: lease.leaseId,
    expectedRevision: lease.revision,
    searchedAt: "2026-12-15T11:00:00Z",
    outcome: "not_found",
    summary: "No 1891 census entry found in Glasgow.",
    coverageConfidence: 9,
    coverageConfidenceBasis: "Complete 1891 index checked.",
    createFinding: true,
  });

  expect(rec.findingId).toBeTruthy();
  const detail = await t.query(internal.searchCoverage.getSearchAttempt, {
    principal: p1,
    grantId: grant1,
    attemptId: rec.attemptId as string,
  });
  expect(detail.findingId).toBe(rec.findingId);

  const findingRow = await t.run(async ({ db }) => db.get(rec.findingId as Id<"researchLog">));
  expect(findingRow?.outputRefs).toContain(`searchAttempt:${rec.attemptId}`);
  // Raw query text must NEVER be written into researchLog!
  expect(findingRow?.summary).not.toContain('"Bidirectional Jarvie"');
});

test("Blocker 6: line attempts allow explicit coveredPersonIds within frozen membership and never credit untouched members", async () => {
  const t = convexTest(schema, modules);
  const memberA = await seedPerson(t, OWNER, "MemberA", "Jarvie");
  const memberB = await seedPerson(t, OWNER, "MemberB", "Jarvie");
  const outsider = await seedPerson(t, OWNER, "Outsider", "Smith");
  const p1 = makePrincipal(OWNER, "ai_b6");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grant1 = await seedGrant(t, { clientId: p1.clientId, scopes, boundary: { kind: "whole_workspace" } });

  const lineId = await t.run(async ({ db }) => {
    const now = Date.now();
    const lid = await db.insert("researchLines", {
      vaultOwnerId: OWNER, label: "Two-Member Line", rootPersonId: memberA,
      membershipRevision: 1, memberCount: 2, createdAt: now, updatedAt: now,
    });
    await db.insert("lineMembers", { vaultOwnerId: OWNER, lineId: lid, membershipRevision: 1, personId: memberA, addedAt: now });
    await db.insert("lineMembers", { vaultOwnerId: OWNER, lineId: lid, membershipRevision: 1, personId: memberB, addedAt: now });
    return lid;
  });

  const lineSpec = {
    subject: { kind: "line", lineId: String(lineId), membershipRevision: 1 },
    question: "Check parish births for branch",
    site: "FamilySearch",
    query: '"Jarvie"',
    searchMethod: "index_query",
  };

  // Passing a non-member in subject.coveredPersonIds is rejected.
  await expect(
    callReserve(t, p1, grant1, "op_b6_bad_member", {
      ...lineSpec,
      subject: { kind: "line", lineId: String(lineId), membershipRevision: 1, coveredPersonIds: [String(outsider)] },
    }),
  ).rejects.toThrow(/VALIDATION_ERROR/);

  const lease = await callReserve(t, p1, grant1, "op_b6_res", lineSpec);
  expect(lease.status).toBe("proceed");

  // Marking complete when only memberA of [memberA, memberB] was inspected is rejected.
  await expect(
    callRecord(t, p1, grant1, "op_b6_bad_complete", {
      ...lineSpec,
      leaseId: lease.leaseId,
      expectedRevision: lease.revision,
      searchedAt: "2026-12-15T11:10:00Z",
      outcome: "not_found",
      completeness: "complete",
      coveredPersonIds: [String(memberA)],
      summary: "Checked only MemberA so far.",
      coverageConfidence: 5,
      coverageConfidenceBasis: "MemberB not checked yet.",
    }),
  ).rejects.toThrow(/VALIDATION_ERROR/);

  // Partial search covering ONLY memberA indexes ONLY memberA (untouched memberB stays at 0!).
  const rec = await callRecord(t, p1, grant1, "op_b6_rec", {
    ...lineSpec,
    leaseId: lease.leaseId,
    expectedRevision: lease.revision,
    searchedAt: "2026-12-15T11:10:00Z",
    outcome: "partial",
    coveredPersonIds: [String(memberA)],
    summary: "Checked MemberA only; MemberB remains uninspected.",
    coverageConfidence: 5,
    coverageConfidenceBasis: "Only MemberA inspected.",
  });
  expect(rec.completeness).toBe("partial");

  const covA = await t.query(internal.searchCoverage.searchCoverage, {
    principal: p1, grantId: grant1, input: { personId: String(memberA) },
  });
  const covB = await t.query(internal.searchCoverage.searchCoverage, {
    principal: p1, grantId: grant1, input: { personId: String(memberB) },
  });
  expect(covA.totalCount).toBe(1);
  expect(covA.attempts).toHaveLength(1);
  expect(covB.totalCount).toBe(0);
  expect(covB.attempts).toHaveLength(0);

  const detail = await t.query(internal.searchCoverage.getSearchAttempt, {
    principal: p1, grantId: grant1, attemptId: rec.attemptId as string,
  });
  expect(detail.coveredPersonIds).toEqual([String(memberA)]);
});

test("Blocker 7 & Lifecycle: idempotent legacy negativeSearch backfill preserves finding IDs as incomplete + grant revocation/archive handling", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "LegacyMiss", "Jarvie");
  const p1 = makePrincipal(OWNER, "ai_b7");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const grant1 = await seedGrant(t, { clientId: p1.clientId, scopes, boundary: { kind: "whole_workspace" } });

  const seeded = await t.run(async ({ db }) => {
    const missId = await db.insert("researchLog", {
      vaultOwnerId: OWNER,
      entityType: "person",
      entityId: personId,
      activityType: "tier3_deep_research",
      status: "done",
      summary: "Checked 1871 census without match",
      negativeSearch: {
        searchedTarget: "ScotlandsPeople",
        queryUsed: '"LegacyMiss Jarvie"',
        resultKind: "not_found",
      },
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_000_000,
      completedAt: 1_765_000_000_000,
    });
    const paywalledId = await db.insert("researchLog", {
      vaultOwnerId: OWNER,
      entityType: "person",
      entityId: personId,
      activityType: "tier3_deep_research",
      status: "blocked",
      summary: "Newspaper obituary behind paywall",
      negativeSearch: {
        searchedTarget: "Newspapers.com",
        queryUsed: '"LegacyMiss"',
        resultKind: "paywalled",
        retryAfter: "2027-01-01T00:00:00Z",
      },
      createdAt: 1_765_100_000_000,
      updatedAt: 1_765_100_000_000,
    });
    return { missId, paywalledId };
  });

  // Run idempotent migration twice -> first run backfills 2, second run backfills 0!
  const pass1 = await t.mutation(internal.searchCoverage.backfillLegacyNegativeSearchesStep, {
    vaultOwnerId: OWNER,
  });
  expect(pass1.backfilled).toBe(2);
  expect(pass1.isDone).toBe(true);

  const pass2 = await t.mutation(internal.searchCoverage.backfillLegacyNegativeSearchesStep, {
    vaultOwnerId: OWNER,
  });
  expect(pass2.backfilled).toBe(0);
  expect(pass2.isDone).toBe(true);

  const cov = await t.query(internal.searchCoverage.searchCoverage, {
    principal: p1,
    grantId: grant1,
    input: { personId: String(personId) },
  });
  expect(cov.totalCount).toBe(2);
  const missAttempt = cov.attempts.find((a: { findingId?: string }) => a.findingId === String(seeded.missId));
  const paywalledAttempt = cov.attempts.find((a: { findingId?: string }) => a.findingId === String(seeded.paywalledId));
  expect(missAttempt).toMatchObject({ outcome: "not_found", completeness: "partial" });
  expect(paywalledAttempt).toMatchObject({ outcome: "paywalled", completeness: "unknown" });

  // Original legacy researchLog rows and IDs remain untouched.
  const origMiss = await t.run(async ({ db }) => db.get(seeded.missId));
  expect(origMiss?.summary).toBe("Checked 1871 census without match");

  // Because undocumented legacy miss is marked partial, reserving the same scope MUST proceed (NOT reuse!).
  const reserveLegacy = await callReserve(t, p1, grant1, "op_b7_res_legacy", {
    subject: { kind: "person", personId: String(personId) },
    question: "Checked 1871 census without match",
    site: "ScotlandsPeople",
    query: '"LegacyMiss Jarvie"',
    searchMethod: "other",
  });
  expect(reserveLegacy.status).toBe("proceed");

  // Grant revocation mid-lease blocks recordSearch immediately!
  await t.run(async ({ db }) => {
    const gId = db.normalizeId("mcpGrants", grant1)!;
    await db.patch(gId, { status: "revoked", revokedAt: Date.now() });
  });
  await expect(
    callRecord(t, p1, grant1, "op_b7_rec_revoked", {
      subject: { kind: "person", personId: String(personId) },
      question: "Checked 1871 census without match",
      site: "ScotlandsPeople",
      query: '"LegacyMiss Jarvie"',
      searchMethod: "other",
      leaseId: reserveLegacy.leaseId,
      expectedRevision: reserveLegacy.revision,
      searchedAt: "2026-12-15T12:00:00Z",
      outcome: "not_found",
      summary: "Should fail because grant was revoked.",
      coverageConfidence: 8,
      coverageConfidenceBasis: "Revoked test.",
    }),
  ).rejects.toThrow(/GRANT_REVOKED/);

  // Archiving a person makes MCP searchCoverage reject with NOT_FOUND while vault export keeps historical attempts.
  const grant2 = await seedGrant(t, { clientId: "ai_b7_after", scopes, boundary: { kind: "whole_workspace" } });
  const p2 = makePrincipal(OWNER, "ai_b7_after");
  await t.run(async ({ db }) => {
    await db.patch(personId, { archivedAt: Date.now() });
  });
  await expect(
    t.query(internal.searchCoverage.searchCoverage, {
      principal: p2,
      grantId: grant2,
      input: { personId: String(personId) },
    }),
  ).rejects.toThrow(/NOT_FOUND/);

  const exported = await t.query(internal.yourData.exportPageInternal, {
    vaultOwnerId: OWNER,
    table: "searchAttempts",
    cursor: null,
  });
  expect(exported.rows).toHaveLength(2);
});

test("R2 Blocker 1: restrictedDetails and privateThirdPartyNames are redacted consistently in both search_coverage listing and get_search_attempt detail", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "Redaction", "Jarvie");
  const pFull = makePrincipal(OWNER, "ai_r2_full");
  const pNoEv = makePrincipal(OWNER, "ai_r2_no_ev");
  const grantFull = await seedGrant(t, {
    clientId: pFull.clientId,
    scopes: ["family_history:context:read", "family_history:research:write", "family_history:evidence:read"],
    boundary: { kind: "whole_workspace" },
  });
  const grantNoEv = await seedGrant(t, {
    clientId: pNoEv.clientId,
    scopes: ["family_history:context:read", "family_history:research:write"],
    boundary: { kind: "whole_workspace" },
  });

  const spec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Find record mentioning Private Cousin in Glasgow",
    site: "ScotlandsPeople",
    archive: "Private Cousin Archive Note",
    title: "Diary of Private Cousin",
    place: "Private Cousin Street",
    query: '"Private Cousin" AND Jarvie',
    variants: ["Private Cousin", "Jarvie"],
    filters: { witness: "Private Cousin", parish: "Glasgow" },
    searchMethod: "index_query",
  };
  const lease = await callReserve(t, pFull, grantFull, "op_r2_b1_res", spec);
  const rec = await callRecord(t, pFull, grantFull, "op_r2_b1_rec", {
    ...spec,
    leaseId: lease.leaseId,
    expectedRevision: lease.revision,
    searchedAt: "2026-12-15T12:00:00Z",
    outcome: "paywalled",
    summary: "RESTRICTED_SECRET_SUMMARY about Private Cousin",
    coverageConfidence: 1,
    coverageConfidenceBasis: "Restricted evidence check mentioning Private Cousin",
    retryAfter: "2099-01-01T00:00:00Z",
    retryReason: "RESTRICTED_SECRET waiting on Private Cousin consent",
    restrictedDetails: true,
    privateThirdPartyNames: ["Private Cousin"],
  });

  // Connection WITHOUT evidence:read sees redacted restricted summary AND zero leaks across the ENTIRE
  // search_coverage response (both attempts AND proposedMatch) AND reserve_search response!
  const listNoEv = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pNoEv,
    grantId: grantNoEv,
    input: { personId: String(personId), proposedSearch: spec },
  });
  expect(listNoEv.attempts).toHaveLength(1);
  expect(listNoEv.attempts[0]).toMatchObject({
    summary: "[REDACTED_RESTRICTED_EVIDENCE]",
    restrictedFieldsRedacted: true,
    privateThirdPartiesRedacted: true,
  });
  expect(listNoEv.proposedMatch).toMatchObject({ decision: "retry_after" });
  expect((listNoEv.proposedMatch as { retryReason?: string }).retryReason).toBeUndefined();
  const fullListNoEvJson = JSON.stringify(listNoEv);
  expect(fullListNoEvJson).not.toContain("RESTRICTED_SECRET");
  expect(fullListNoEvJson).not.toMatch(/private cousin/i);

  const reserveNoEv = await callReserve(t, pNoEv, grantNoEv, "op_r2_b1_res_noev", spec);
  expect(reserveNoEv.status).toBe("retry_after");
  expect(reserveNoEv.retryReason).toBeUndefined();
  const reserveNoEvJson = JSON.stringify(reserveNoEv);
  expect(reserveNoEvJson).not.toContain("RESTRICTED_SECRET");
  expect(reserveNoEvJson).not.toMatch(/private cousin/i);

  // Connection WITH evidence:read sees restricted retryReason in proposedMatch & reserve, but Private Cousin is STILL redacted!
  const listFull = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pFull,
    grantId: grantFull,
    input: { personId: String(personId), proposedSearch: spec },
  });
  expect((listFull.proposedMatch as { retryReason?: string }).retryReason).toBe(
    "RESTRICTED_SECRET waiting on [REDACTED_PRIVATE_PERSON] consent",
  );
  expect(JSON.stringify(listFull)).not.toMatch(/private cousin/i);

  const reserveFull = await callReserve(t, pFull, grantFull, "op_r2_b1_res_full_check", spec);
  expect(reserveFull.status).toBe("retry_after");
  expect(reserveFull.retryReason).toBe("RESTRICTED_SECRET waiting on [REDACTED_PRIVATE_PERSON] consent");
  expect(JSON.stringify(reserveFull)).not.toMatch(/private cousin/i);

  // Probing question filter for a redacted private third-party name does not match.
  const probeNoEv = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pNoEv,
    grantId: grantNoEv,
    input: { personId: String(personId), question: "Private Cousin" },
  });
  expect(probeNoEv.attempts).toHaveLength(0);
  expect(probeNoEv.totalCount).toBe(0);

  const detailNoEv = await t.query(internal.searchCoverage.getSearchAttempt, {
    principal: pNoEv,
    grantId: grantNoEv,
    attemptId: rec.attemptId as string,
  });
  const detailNoEvJson = JSON.stringify(detailNoEv);
  expect(detailNoEvJson).not.toContain("RESTRICTED_SECRET_SUMMARY");
  expect(detailNoEvJson).not.toMatch(/private cousin/i);
  expect(detailNoEv.query).toBeUndefined();
  expect(detailNoEv.variants).toBeUndefined();
  expect(detailNoEv.filters).toBeUndefined();

  // Connection WITH evidence:read sees restricted summary, but Private Cousin is STILL redacted across ALL free-text fields!
  const detailFull = await t.query(internal.searchCoverage.getSearchAttempt, {
    principal: pFull,
    grantId: grantFull,
    attemptId: rec.attemptId as string,
  });
  expect(detailFull.result.summary).toContain("RESTRICTED_SECRET_SUMMARY");
  expect(detailFull.variants).toEqual(["Jarvie", "[REDACTED_PRIVATE_PERSON]"]);
  expect(detailFull.filters).toEqual({ parish: "Glasgow", witness: "[REDACTED_PRIVATE_PERSON]" });
  expect(JSON.stringify(detailFull)).not.toMatch(/private cousin/i);
});

test("R2 Blocker 2: cross-AI 1-40 then 41-120 handoff completes cleanly and subsequent AI gets reuse (never page 121)", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "Handoff", "Jarvie");
  const p1 = makePrincipal(OWNER, "ai_r2_b2_1");
  const p2 = makePrincipal(OWNER, "ai_r2_b2_2");
  const p3 = makePrincipal(OWNER, "ai_r2_b2_3");
  const scopes: FamilyHistoryScope[] = ["family_history:context:read", "family_history:research:write"];
  const g1 = await seedGrant(t, { clientId: p1.clientId, scopes, boundary: { kind: "whole_workspace" } });
  const g2 = await seedGrant(t, { clientId: p2.clientId, scopes, boundary: { kind: "whole_workspace" } });
  const g3 = await seedGrant(t, { clientId: p3.clientId, scopes, boundary: { kind: "whole_workspace" } });

  const registerSpec = {
    subject: { kind: "person", personId: String(personId) },
    question: "Browse 1880-1885 parish register images under Jarvie",
    site: "ScotlandsPeople",
    collectionId: "OPR-644-HANDOFF",
    query: '"Jarvie"',
    searchMethod: "image_browse",
    range: { kind: "images", start: 1, end: 120, total: 120 },
  };

  // AI #1 inspects images 1-40 of 120
  const l1 = await callReserve(t, p1, g1, "op_ho_res_1", registerSpec);
  expect(l1.status).toBe("proceed");
  const r1 = await callRecord(t, p1, g1, "op_ho_rec_1", {
    ...registerSpec,
    leaseId: l1.leaseId,
    expectedRevision: l1.revision,
    searchedAt: "2026-12-15T10:00:00Z",
    outcome: "not_found",
    inspectedStart: 1,
    inspectedEnd: 40,
    inspectedCount: 40,
    nextPage: 41,
    summary: "Inspected images 1-40 of 120; no Jarvie entry yet.",
    coverageConfidence: 4,
    coverageConfidenceBasis: "First third of film inspected.",
  });
  expect(r1.completeness).toBe("partial");
  expect(r1.nextPage).toBe(41);

  // AI #2 resumes at 41 and inspects images 41-120 -> marked complete!
  const l2 = await callReserve(t, p2, g2, "op_ho_res_2", registerSpec);
  expect(l2.status).toBe("proceed");
  expect(l2.resumeFromPage).toBe(41);

  const r2 = await callRecord(t, p2, g2, "op_ho_rec_2", {
    ...registerSpec,
    leaseId: l2.leaseId,
    expectedRevision: l2.revision,
    searchedAt: "2026-12-15T10:30:00Z",
    outcome: "not_found",
    completeness: "complete",
    inspectedStart: 41,
    inspectedEnd: 120,
    inspectedCount: 80,
    summary: "Resumed at 41 and inspected remaining images 41-120; no Jarvie entry in register.",
    coverageConfidence: 9,
    coverageConfidenceBasis: "Full 1-120 register now inspected across two passes.",
  });
  expect(r2.completeness).toBe("complete");
  expect(r2.nextPage).toBeUndefined();
  expect(r2.nextAction).toBe("coverage_recorded");

  // AI #3 checks coverage and reserves -> MUST get reuse (NOT proceed at page 121!)
  const cov3 = await t.query(internal.searchCoverage.searchCoverage, {
    principal: p3,
    grantId: g3,
    input: { personId: String(personId), proposedSearch: registerSpec },
  });
  expect(cov3.proposedMatch).toMatchObject({
    decision: "reuse",
    countedAsCoverage: true,
    priorAttemptId: r2.attemptId,
  });

  const l3 = await callReserve(t, p3, g3, "op_ho_res_3", registerSpec);
  expect(l3.status).toBe("reuse");
  expect(l3.priorAttemptId).toBe(r2.attemptId);

  // R3 Blocker 1: start-gap regression (11-40 then 41-120 leaves pages 1-10 unexamined -> NEVER complete!).
  const gapSpec = {
    ...registerSpec,
    collectionId: "OPR-644-STARTGAP",
  };
  const gl1 = await callReserve(t, p1, g1, "op_sg_res_1", gapSpec);
  const gr1 = await callRecord(t, p1, g1, "op_sg_rec_1", {
    ...gapSpec,
    leaseId: gl1.leaseId,
    expectedRevision: gl1.revision,
    searchedAt: "2026-12-15T11:00:00Z",
    outcome: "not_found",
    inspectedStart: 11,
    inspectedEnd: 40,
    inspectedCount: 30,
    summary: "Checked images 11-40 (images 1-10 still unexamined).",
    coverageConfidence: 3,
    coverageConfidenceBasis: "Skipped images 1-10.",
  });
  expect(gr1.completeness).toBe("partial");
  expect(gr1.nextPage).toBe(1);

  const gl2 = await callReserve(t, p2, g2, "op_sg_res_2", gapSpec);
  expect(gl2.status).toBe("proceed");
  expect(gl2.resumeFromPage).toBe(1);

  // Claiming complete on 41-120 MUST be rejected because 1-10 were never examined!
  await expect(
    callRecord(t, p2, g2, "op_sg_rec_2_bad", {
      ...gapSpec,
      leaseId: gl2.leaseId,
      expectedRevision: gl2.revision,
      searchedAt: "2026-12-15T11:10:00Z",
      outcome: "not_found",
      completeness: "complete",
      inspectedStart: 41,
      inspectedEnd: 120,
      inspectedCount: 80,
      summary: "Checked 41-120 without checking 1-10.",
      coverageConfidence: 6,
      coverageConfidenceBasis: "Only 41-120 checked.",
    }),
  ).rejects.toThrow(/VALIDATION_ERROR/);

  // Omitting completeness on 41-120 after 11-40 normalizes to partial with nextPage: 1!
  const gr2 = await callRecord(t, p2, g2, "op_sg_rec_2_ok", {
    ...gapSpec,
    leaseId: gl2.leaseId,
    expectedRevision: gl2.revision,
    searchedAt: "2026-12-15T11:10:00Z",
    outcome: "not_found",
    inspectedStart: 41,
    inspectedEnd: 120,
    inspectedCount: 80,
    summary: "Checked 41-120; images 1-10 still unexamined.",
    coverageConfidence: 6,
    coverageConfidenceBasis: "Only 41-120 checked.",
  });
  expect(gr2.completeness).toBe("partial");
  expect(gr2.nextPage).toBe(1);

  const gl3 = await callReserve(t, p3, g3, "op_sg_res_3", gapSpec);
  expect(gl3.status).toBe("proceed");
  expect(gl3.resumeFromPage).toBe(1);
});

test("R2 Blocker 3: >2,000 non-matching newer rows return continuation nextCursor and never silently return totalCount 0", async () => {
  const t = convexTest(schema, modules);
  const personId = await seedPerson(t, OWNER, "DeepNeedle", "Jarvie");
  const pFull = makePrincipal(OWNER, "ai_r2_b3");
  const grantFull = await seedGrant(t, {
    clientId: pFull.clientId,
    scopes: ["family_history:context:read"],
    boundary: { kind: "whole_workspace" },
  });

  const needleId = await t.run(async ({ db }) => {
    const baseMs = Date.parse("2026-01-01T00:00:00Z");
    // 1 older matching needle
    const nid = await db.insert("searchAttempts", {
      vaultOwnerId: OWNER,
      fingerprint: "v1_needle",
      fingerprintVersion: "v1",
      subjectKind: "person",
      personId,
      coveredPersonIds: [personId],
      question: "find the golden needle baptism",
      site: "familysearch",
      sourceStability: "mutable_index",
      searchMethod: "index_query",
      searchedAt: new Date(baseMs).toISOString(),
      searchedAtMs: baseMs,
      timezoneOffset: "Z",
      serverReceivedAt: baseMs,
      actorKind: "chosen_ai",
      actorId: pFull.clientId,
      operationId: "op_needle",
      outcome: "not_found",
      completeness: "complete",
      summary: "Needle summary.",
      coverageConfidence: 8,
      coverageConfidenceBasis: "Needle check.",
    });

    // 2,005 newer non-matching rows (exceeds MAX_PAGE_SCAN = 2,000)
    for (let i = 1; i <= 2_005; i += 1) {
      const ts = baseMs + i * 1_000;
      await db.insert("searchAttempts", {
        vaultOwnerId: OWNER,
        fingerprint: `v1_hay_${i}`,
        fingerprintVersion: "v1",
        subjectKind: "person",
        personId,
        coveredPersonIds: [personId],
        question: `unrelated haystack entry ${i}`,
        site: "familysearch",
        sourceStability: "mutable_index",
        searchMethod: "index_query",
        searchedAt: new Date(ts).toISOString(),
        searchedAtMs: ts,
        timezoneOffset: "Z",
        serverReceivedAt: ts,
        actorKind: "chosen_ai",
        actorId: pFull.clientId,
        operationId: `op_hay_${i}`,
        outcome: "not_found",
        completeness: "complete",
        summary: `Haystack ${i}`,
        coverageConfidence: 8,
        coverageConfidenceBasis: "Haystack check.",
      });
    }
    return nid;
  });

  // First call hits MAX_PAGE_SCAN on 2,000 non-matching rows -> MUST return non-null nextCursor and accurate totalCount: 1!
  const page1 = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pFull,
    grantId: grantFull,
    input: { question: "needle", limit: 10 },
  });
  expect(page1.attempts).toHaveLength(0);
  expect(page1.nextCursor).toBeTruthy();
  expect(page1.totalCount).toBe(1);
  expect(page1.totalCountExact).toBe(true);

  // Following nextCursor finds the needle cleanly on page 2!
  const page2 = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pFull,
    grantId: grantFull,
    input: { question: "needle", limit: 10, cursor: page1.nextCursor },
  });
  expect(page2.attempts).toHaveLength(1);
  expect(page2.attempts[0]!.attemptId).toBe(String(needleId));
  expect(page2.nextCursor).toBeNull();
  expect(page2.totalCount).toBe(1);
  expect(page2.totalCountExact).toBe(true);

  // Add 2,005 more non-matching rows (total 4,011 > MAX_FILTERED_COUNT_SCAN=4,000) -> count honestly reports totalCountExact: false!
  await t.run(async ({ db }) => {
    const baseMs = Date.parse("2026-01-01T00:00:00Z");
    for (let i = 2_006; i <= 4_010; i += 1) {
      const ts = baseMs + i * 1_000;
      await db.insert("searchAttempts", {
        vaultOwnerId: OWNER,
        fingerprint: `v1_hay_${i}`,
        fingerprintVersion: "v1",
        subjectKind: "person",
        personId,
        coveredPersonIds: [personId],
        question: `unrelated haystack entry ${i}`,
        site: "familysearch",
        sourceStability: "mutable_index",
        searchMethod: "index_query",
        searchedAt: new Date(ts).toISOString(),
        searchedAtMs: ts,
        timezoneOffset: "Z",
        serverReceivedAt: ts,
        actorKind: "chosen_ai",
        actorId: pFull.clientId,
        operationId: `op_hay_${i}`,
        outcome: "not_found",
        completeness: "complete",
        summary: `Haystack ${i}`,
        coverageConfidence: 8,
        coverageConfidenceBasis: "Haystack check.",
      });
    }
  });
  const capped = await t.query(internal.searchCoverage.searchCoverage, {
    principal: pFull,
    grantId: grantFull,
    input: { question: "needle", limit: 10 },
  });
  expect(capped.nextCursor).toBeTruthy();
  expect(capped.totalCountExact).toBe(false);
});
