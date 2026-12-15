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
