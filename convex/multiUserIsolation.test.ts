// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { generateKeyPairSync } from "node:crypto";
import { SignJWT, exportJWK } from "jose";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { decideToolAccess, permittedTools } from "../lib/mcp/authorize";
import { seedGrant as baseSeedGrant, type SeedGrantOptions } from "../lib/mcp/testSupport";

const modules = import.meta.glob("./**/*.ts");
const ISSUER = "https://oauth.isolation.example.test";
const CLERK_ISSUER = "https://clerk.isolation.example.test";
const RESOURCE = "https://assistwithfamilyhistory.com/mcp";
const CLIENT_ID = "client-isolation-test";
const OWNER_A = "user_isolation_owner_A";
const OWNER_B = "user_isolation_owner_B";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEY_ID = "isolation-key-1";

async function mintAccessToken(subject: string, clientId = CLIENT_ID) {
  return await new SignJWT({ client_id: clientId, scope: "family_history:read family_history:write" })
    .setProtectedHeader({ alg: "RS256", kid: KEY_ID, typ: "at+jwt" })
    .setIssuer(ISSUER)
    .setSubject(subject)
    .setAudience(RESOURCE)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

async function stubJwks() {
  const jwk = await exportJWK(publicKey);
  const jwks = JSON.stringify({ keys: [{ ...jwk, kid: KEY_ID, use: "sig", alg: "RS256" }] });
  const originalFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(`${ISSUER}/`)) {
      return new Response(jwks, { status: 200, headers: { "content-type": "application/json" } });
    }
    return originalFetch(input as never, init);
  });
}

function setup() {
  const t = convexTest(schema, modules);
  return { t };
}

type Test = ReturnType<typeof setup>["t"];

async function seedGrant(
  t: Test,
  opts: Omit<SeedGrantOptions, "issuer" | "clientId"> & { clientId?: string; issuer?: string; scopeChoice?: "all" | "chosen" },
): Promise<Id<"mcpGrants">> {
  const id = (await baseSeedGrant(t as never, {
    ...opts,
    clientId: opts.clientId ?? CLIENT_ID,
    issuer: opts.issuer ?? ISSUER,
  })) as Id<"mcpGrants">;
  if (opts.scopeChoice) {
    await t.run(ctx => ctx.db.patch(id, { scopeChoice: opts.scopeChoice }));
  }
  return id;
}

async function seedPerson(t: Test, owner: string, given: string, living = false) {
  return await t.run(ctx =>
    ctx.db.insert("persons", {
      vaultOwnerId: owner,
      name: { given, surname: "Isolation" },
      sex: "unknown",
      living,
      birth: living ? undefined : { date: { original: "1840", year: 1840 } },
      death: living ? undefined : { date: { original: "1910", year: 1910 } },
      researchStatus: "basic",
      createdAt: 1,
      updatedAt: 1,
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", CLERK_ISSUER);
  vi.stubEnv("MCP_AUTH_SERVER_URL", ISSUER);
  vi.stubEnv("MCP_RESOURCE_URL", RESOURCE);
  vi.stubEnv("CLERK_SECRET_KEY", "");
  vi.stubEnv("TRUST_BOUNDARY_MODE", "enforce");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("multi-user account isolation (fail-closed across owners)", () => {
  test.each(["enforce", "shadow"] as const)("Owner B and anonymous callers cannot read or mutate Owner A's vault in %s mode while Owner A remains seamless", async (mode) => {
    vi.stubEnv("TRUST_BOUNDARY_MODE", mode);
    const { t } = setup();
    const personA = await seedPerson(t, OWNER_A, "Alice");
    const personB = await seedPerson(t, OWNER_B, "Bob");
    const mediaA = await t.run(ctx => ctx.db.insert("media", {
      vaultOwnerId: OWNER_A,
      type: "photo",
      title: "Private Photo A",
      personIds: [personA],
      privacyLevel: "private",
      reviewStatus: "unreviewed",
      aiUseAllowed: false,
      createdAt: 1,
      updatedAt: 1,
    }));
    const storyA = await t.run(ctx => ctx.db.insert("stories", {
      vaultOwnerId: OWNER_A,
      personId: personA,
      type: "biography",
      title: "Private Story A",
      content: "Secret family history A.",
      status: "draft",
      generatedBy: "human",
      citationIds: [],
      createdAt: 1,
      updatedAt: 1,
    }));

    const clientA = t.withIdentity({ subject: OWNER_A, issuer: CLERK_ISSUER });
    const clientB = t.withIdentity({ subject: OWNER_B, issuer: CLERK_ISSUER });

    // Owner A works seamlessly
    const overviewA = await clientA.action(api.vaultReads.getPersonOverview, {
      vaultOwnerId: OWNER_A,
      personIdentifier: String(personA),
    });
    expect(overviewA?.person._id).toBe(personA);

    // Owner B cannot read Owner A's workspace, overview, stories, or media
    await expect(clientB.action(api.vaultReads.getPersonOverview, {
      vaultOwnerId: OWNER_A,
      personIdentifier: String(personA),
    })).rejects.toThrow(/Trust boundary denied/);
    await expect(clientB.action(api.vaultReads.getOwnedMediaFile, {
      vaultOwnerId: OWNER_A,
      mediaId: String(mediaA),
    })).rejects.toThrow(/Trust boundary denied/);
    // Owner B passing their own ownerId with Owner A's record ID gets null (no existence oracle)
    expect(await clientB.action(api.vaultReads.getPersonOverview, {
      vaultOwnerId: OWNER_B,
      personIdentifier: String(personA),
    })).toBeNull();
    expect(await clientB.action(api.vaultReads.getOwnedMediaFile, {
      vaultOwnerId: OWNER_B,
      mediaId: String(mediaA),
    })).toBeNull();

    // Owner B cannot mutate Owner A's person or story
    await expect(clientB.mutation(api.vaultMutations.upsertPerson, {
      vaultOwnerId: OWNER_A,
      name: { given: "Hijacked", surname: "Evil" },
      sex: "unknown",
      living: false,
    })).rejects.toThrow(/Trust boundary denied/);
    await expect(clientB.mutation(api.vaultMutations.updateStoryStatus, {
      vaultOwnerId: OWNER_A,
      storyId: storyA,
      status: "published",
      humanReviewConfirmed: true,
    })).rejects.toThrow(/Trust boundary denied/);

    // Anonymous caller denied everywhere
    await expect(t.action(api.vaultReads.getPersonOverview, {
      vaultOwnerId: OWNER_A,
      personIdentifier: String(personA),
    })).rejects.toThrow(/Trust boundary denied/);
    await expect(t.mutation(api.vaultMutations.upsertPerson, {
      vaultOwnerId: OWNER_B,
      name: { given: "Anon", surname: "Write" },
      sex: "unknown",
      living: false,
    })).rejects.toThrow(/Trust boundary denied/);

    // Owner B's own vault remains isolated and functional
    const overviewB = await clientB.action(api.vaultReads.getPersonOverview, {
      vaultOwnerId: OWNER_B,
      personIdentifier: String(personB),
    });
    expect(overviewB?.person._id).toBe(personB);
  });
});

describe("narrow AI grant enforcement (selected_people & queue_only)", () => {
  test("family_history_unpublish_story respects queue_only and selected_people boundaries while staying scope-exempt", async () => {
    const { t } = setup();
    const personA = await seedPerson(t, OWNER_A, "Approved");
    const personB = await seedPerson(t, OWNER_A, "Outside");
    const relAB = await t.run(ctx => ctx.db.insert("relationships", {
      vaultOwnerId: OWNER_A,
      type: "Couple",
      person1: personA,
      person2: personB,
      createdAt: 1,
      updatedAt: 1,
    }));
    const storyA = await t.run(ctx => ctx.db.insert("stories", {
      vaultOwnerId: OWNER_A, personId: personA, type: "biography", title: "Story A", content: "Text A",
      status: "published", publicSlug: "story-a", generatedBy: "human", citationIds: [], createdAt: 1, updatedAt: 10,
    }));
    const storyB = await t.run(ctx => ctx.db.insert("stories", {
      vaultOwnerId: OWNER_A, personId: personB, type: "biography", title: "Story B", content: "Text B",
      status: "published", publicSlug: "story-b", generatedBy: "human", citationIds: [], createdAt: 1, updatedAt: 10,
    }));
    const storyCouple = await t.run(ctx => ctx.db.insert("stories", {
      vaultOwnerId: OWNER_A, personId: personA, relationshipId: relAB, type: "family_narrative", title: "Couple Story",
      content: "Text AB", status: "published", publicSlug: "story-ab", generatedBy: "human", citationIds: [], createdAt: 1, updatedAt: 10,
    }));

    // 1) queue_only grant: unpublish_story is NOT in permittedTools and refused in Convex
    const queueGrantId = await seedGrant(t, {
      vaultOwnerId: OWNER_A,
      clientId: "queue-client",
      boundary: { kind: "queue_only" },
    });
    const queueRes = await t.mutation(internal.mcpGrants.resolveForRequest, {
      subject: OWNER_A,
      issuer: ISSUER,
      clientId: "queue-client",
    });
    expect(permittedTools(queueRes, Date.now()).map(x => x.name)).not.toContain("family_history_unpublish_story");
    expect(decideToolAccess({
      toolName: "family_history_unpublish_story",
      resolution: queueRes,
      now: Date.now(),
      input: { storyId: storyA, expectedUpdatedAt: 10 },
    })).toMatchObject({ allowed: false, code: "OUTSIDE_GRANT_BOUNDARY" });

    await expect(t.mutation(internal.mcpFamilyHistory.unpublishStory, {
      principal: { subject: OWNER_A, issuer: ISSUER, clientId: "queue-client", scopes: [] },
      grantId: String(queueGrantId),
      operationId: "unpub-queue-denied",
      requestHash: "unpub-queue-denied",
      input: { storyId: storyA, expectedUpdatedAt: 10 },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    // 2) selected_people([personA]) with ALL scopes removed:
    //    can unpublish storyA, CANNOT unpublish storyB or couple story involving personB
    const narrowGrantId = await seedGrant(t, {
      vaultOwnerId: OWNER_A,
      clientId: "narrow-unpub-client",
      scopes: [],
      scopeChoice: "chosen",
      boundary: { kind: "selected_people", personIds: [String(personA)] },
    });
    const principal = { subject: OWNER_A, issuer: ISSUER, clientId: "narrow-unpub-client", scopes: [] };

    await expect(t.mutation(internal.mcpFamilyHistory.unpublishStory, {
      principal,
      grantId: String(narrowGrantId),
      operationId: "unpub-outside-person",
      requestHash: "unpub-outside-person",
      input: { storyId: storyB, expectedUpdatedAt: 10 },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);
    expect((await t.run(ctx => ctx.db.get(storyB)))?.status).toBe("published");

    await expect(t.mutation(internal.mcpFamilyHistory.unpublishStory, {
      principal,
      grantId: String(narrowGrantId),
      operationId: "unpub-outside-couple",
      requestHash: "unpub-outside-couple",
      input: { storyId: storyCouple, expectedUpdatedAt: 10 },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);
    expect((await t.run(ctx => ctx.db.get(storyCouple)))?.status).toBe("published");

    const ok = await t.mutation(internal.mcpFamilyHistory.unpublishStory, {
      principal,
      grantId: String(narrowGrantId),
      operationId: "unpub-inside-person",
      requestHash: "unpub-inside-person",
      input: { storyId: storyA, expectedUpdatedAt: 10 },
    });
    expect(ok).toMatchObject({ story: { id: storyA, status: "draft" } });
    expect((await t.run(ctx => ctx.db.get(storyA)))?.status).toBe("draft");
  });

  test("selected_people blocks unattributed creates, brand-new people, out-of-boundary createKey reuse, and saveRecords vault-wide source dedupe", async () => {
    const { t } = setup();
    const personA = await seedPerson(t, OWNER_A, "Approved");
    const personB = await seedPerson(t, OWNER_A, "Outside");
    const personC = await seedPerson(t, OWNER_A, "Outside2");
    const principal = { subject: OWNER_A, issuer: ISSUER, clientId: CLIENT_ID, scopes: [] };
    const grantId = await seedGrant(t, { vaultOwnerId: OWNER_A, boundary: { kind: "whole_workspace" } });

    // Seed full suite of records on personB under whole_workspace before narrowing
    const relB = await t.mutation(internal.mcpFamilyHistory.saveRelationship, {
      principal, grantId: String(grantId), operationId: "seed-rel-b", requestHash: "seed-rel-b",
      input: { mode: "create", createKey: "rel-b", type: "Couple", person1: personB, person2: personC },
    });
    const evB = await t.mutation(internal.mcpFamilyHistory.saveEvent, {
      principal, grantId: String(grantId), operationId: "seed-ev-b", requestHash: "seed-ev-b",
      input: { mode: "create", createKey: "ev-b", type: "census", personRoles: [{ personId: personB, role: "primary" }] },
    });
    const srcUrl = "https://familysearch.org/ark:/61903/1:1:ISOLATION-TEST-1";
    const evdB = await t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "seed-evd-b", requestHash: "seed-evd-b",
      input: {
        source: { mode: "create", createKey: "src-b", title: "1900 Census B", type: "census", url: srcUrl },
        citation: { mode: "create", createKey: "cit-b", isEvidence: true, confidence: "high" },
        links: [{ targetType: "person", targetId: personB }],
        facts: [{ factKey: "fact-b", personId: personB, factType: "occupation", label: "Occupation", value: "Carpenter", status: "candidate" }],
      },
    });
    // Mark fact-b as accepted to confirm createKey probe does NOT leak FORBIDDEN oracle
    await t.run(async ctx => {
      const factId = (evdB as { evidence: { factIds: Id<"sourceFacts">[] } }).evidence.factIds[0];
      await ctx.db.patch(factId, { status: "accepted", humanEditedAt: Date.now() });
    });
    const resB = await t.mutation(internal.mcpFamilyHistory.saveResearchWork, {
      principal, grantId: String(grantId), operationId: "seed-res-b", requestHash: "seed-res-b",
      input: {
        task: { mode: "create", createKey: "task-b", personId: personB, type: "record_search", title: "Find B" },
        finding: { mode: "create", createKey: "find-b", entityType: "person", entityId: personB, summary: "Found B" },
      },
    });
    const storyB = await t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
      principal, grantId: String(grantId), operationId: "seed-story-b", requestHash: "seed-story-b",
      input: { mode: "create", createKey: "story-b", personId: personB, type: "biography", title: "Bio B", content: "Story about B." },
    });

    // Also seed in-boundary records for personA so we verify positive in-boundary replay still works
    await t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "seed-evd-a", requestHash: "seed-evd-a",
      input: {
        source: { mode: "create", createKey: "src-a", title: "1900 Census A", type: "census" },
        citation: { mode: "create", createKey: "cit-a", isEvidence: true, confidence: "high" },
        links: [{ targetType: "person", targetId: personA }],
      },
    });

    // Now narrow the grant to selected_people([personA])
    await t.run(ctx => ctx.db.patch(grantId, {
      boundary: { kind: "selected_people", personIds: [String(personA)] },
    }));

    // 1) Brand-new person create under selected_people is refused
    await expect(t.mutation(internal.mcpFamilyHistory.savePerson, {
      principal, grantId: String(grantId), operationId: "new-person-narrow", requestHash: "new-person-narrow",
      input: { mode: "create", createKey: "brand-new-person", name: { given: "New", surname: "Outsider" }, sex: "unknown", living: false },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    // 2) Unattributed creates refused for event, source evidence, research work, and story
    await expect(t.mutation(internal.mcpFamilyHistory.saveEvent, {
      principal, grantId: String(grantId), operationId: "unattr-ev", requestHash: "unattr-ev",
      input: { mode: "create", createKey: "unattr-ev", type: "census", personRoles: [] },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "unattr-evd", requestHash: "unattr-evd",
      input: {
        source: { mode: "create", createKey: "unattr-src", title: "Orphan Source", type: "census" },
        citation: { mode: "create", createKey: "unattr-cit", isEvidence: true, confidence: "medium" },
        links: [],
        facts: [],
      },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveResearchWork, {
      principal, grantId: String(grantId), operationId: "unattr-task", requestHash: "unattr-task",
      input: { task: { mode: "create", createKey: "unattr-task", type: "record_search", title: "Vault-wide task" } },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
      principal, grantId: String(grantId), operationId: "unattr-story", requestHash: "unattr-story",
      input: { mode: "create", createKey: "unattr-story", type: "biography", title: "Orphan Story", content: "No person." },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    // 3) Out-of-boundary createKey reuse refused across EVERY record type (no metadata/conflict/FORBIDDEN oracle!)
    await expect(t.mutation(internal.mcpFamilyHistory.saveEvent, {
      principal, grantId: String(grantId), operationId: "reuse-ev-b", requestHash: "reuse-ev-b",
      input: { mode: "create", createKey: "ev-b", type: "census", personRoles: [{ personId: personA, role: "primary" }] },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "reuse-src-b", requestHash: "reuse-src-b",
      input: {
        source: { mode: "create", createKey: "src-b", title: "Different Title Probe", type: "census" },
        citation: { mode: "create", createKey: "cit-new-a", isEvidence: true, confidence: "high" },
        links: [{ targetType: "person", targetId: personA }],
      },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "reuse-cit-b", requestHash: "reuse-cit-b",
      input: {
        source: { mode: "create", createKey: "src-new-a", title: "Fresh Source A", type: "census" },
        citation: { mode: "create", createKey: "cit-b", isEvidence: true, confidence: "high" },
        links: [{ targetType: "person", targetId: personA }],
      },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "reuse-fact-b", requestHash: "reuse-fact-b",
      input: {
        source: { mode: "create", createKey: "src-fact-probe", title: "Fresh Source A", type: "census" },
        citation: { mode: "create", createKey: "cit-fact-probe", isEvidence: true, confidence: "high" },
        links: [{ targetType: "person", targetId: personA }],
        facts: [{ factKey: "fact-b", personId: personA, factType: "occupation", label: "Occupation", value: "Probe" }],
      },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveResearchWork, {
      principal, grantId: String(grantId), operationId: "reuse-task-b", requestHash: "reuse-task-b",
      input: { task: { mode: "create", createKey: "task-b", personId: personA, type: "record_search", title: "Probe" } },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveResearchWork, {
      principal, grantId: String(grantId), operationId: "reuse-find-b", requestHash: "reuse-find-b",
      input: { finding: { mode: "create", createKey: "find-b", entityType: "person", entityId: personA, summary: "Probe" } },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
      principal, grantId: String(grantId), operationId: "reuse-story-b", requestHash: "reuse-story-b",
      input: { mode: "create", createKey: "story-b", personId: personA, type: "biography", title: "Probe", content: "Probe" },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    // 4) saveRecords batch passes grant.boundary so same ARK URL does NOT merge/collide with personB's source!
    const batchRes = await t.mutation(internal.mcpFamilyHistory.saveRecords, {
      principal, grantId: String(grantId), operationId: "batch-evd-a", requestHash: "batch-evd-a",
      input: {
        summary: "Save evidence for approved person A with same ARK URL as outside person B",
        evidence: [{
          source: { mode: "create", createKey: "src-a-same-ark", title: "1900 Census A Independent", type: "census", url: srcUrl },
          citation: { mode: "create", createKey: "cit-a-same-ark", isEvidence: true, confidence: "high" },
          links: [{ targetType: "person", targetId: personA }],
        }],
      },
    }) as { results: { evidence: Array<{ status: string; sourceId: string; sourceReused: boolean }> } };
    expect(batchRes.results.evidence[0].status).toBe("created");
    expect(batchRes.results.evidence[0].sourceReused).toBe(false);
    expect(batchRes.results.evidence[0].sourceId).not.toBe((evdB as { evidence: { sourceId: string } }).evidence.sourceId);

    // 5) Replaying pre-narrowing operationIds belonging to personB is blocked across ALL write tools!
    await expect(t.mutation(internal.mcpFamilyHistory.saveRelationship, {
      principal, grantId: String(grantId), operationId: "seed-rel-b", requestHash: "seed-rel-b",
      input: { mode: "create", createKey: "rel-b", type: "Couple", person1: personB, person2: personC },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveEvent, {
      principal, grantId: String(grantId), operationId: "seed-ev-b", requestHash: "seed-ev-b",
      input: { mode: "create", createKey: "ev-b", type: "census", personRoles: [{ personId: personB, role: "primary" }] },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "seed-evd-b", requestHash: "seed-evd-b",
      input: {
        source: { mode: "create", createKey: "src-b", title: "1900 Census B", type: "census", url: srcUrl },
        citation: { mode: "create", createKey: "cit-b", isEvidence: true, confidence: "high" },
        links: [{ targetType: "person", targetId: personB }],
        facts: [{ factKey: "fact-b", personId: personB, factType: "occupation", label: "Occupation", value: "Carpenter", status: "candidate" }],
      },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveResearchWork, {
      principal, grantId: String(grantId), operationId: "seed-res-b", requestHash: "seed-res-b",
      input: {
        task: { mode: "create", createKey: "task-b", personId: personB, type: "record_search", title: "Find B" },
        finding: { mode: "create", createKey: "find-b", entityType: "person", entityId: personB, summary: "Found B" },
      },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.mutation(internal.mcpFamilyHistory.saveStoryWork, {
      principal, grantId: String(grantId), operationId: "seed-story-b", requestHash: "seed-story-b",
      input: { mode: "create", createKey: "story-b", personId: personB, type: "biography", title: "Bio B", content: "Story about B." },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    // 6) In-boundary operation replay and in-boundary createKey reuse STILL succeed!
    const replayedA = await t.mutation(internal.mcpFamilyHistory.saveSourceEvidence, {
      principal, grantId: String(grantId), operationId: "seed-evd-a", requestHash: "seed-evd-a",
      input: {
        source: { mode: "create", createKey: "src-a", title: "1900 Census A", type: "census" },
        citation: { mode: "create", createKey: "cit-a", isEvidence: true, confidence: "high" },
        links: [{ targetType: "person", targetId: personA }],
      },
    });
    expect(replayedA).toMatchObject({ deduplicated: true });

    // 7) Replaying Grant 1's operationId under a DIFFERENT Grant 2 fails with IDEMPOTENCY_CONFLICT!
    const grant2Id = await seedGrant(t, {
      vaultOwnerId: OWNER_A,
      clientId: "other-mcp-client",
      boundary: { kind: "whole_workspace" },
    });
    await expect(t.mutation(internal.mcpFamilyHistory.saveEvent, {
      principal: { subject: OWNER_A, issuer: ISSUER, clientId: "other-mcp-client", scopes: [] },
      grantId: String(grant2Id),
      operationId: "seed-ev-b",
      requestHash: "seed-ev-b",
      input: { mode: "create", createKey: "ev-b", type: "census", personRoles: [{ personId: personB, role: "primary" }] },
    })).rejects.toThrow(/IDEMPOTENCY_CONFLICT/);

    // Confirm seeded IDs stayed untouched
    expect(relB).toBeTruthy();
    expect(evB).toBeTruthy();
    expect(resB).toBeTruthy();
    expect(storyB).toBeTruthy();
  });

  test("Convex reads (getBrief, getRecordContext, getPersonSummary, getPersonOriginals, archiveRecord) and compactPersonWorkspace enforce selected_people defense-in-depth", async () => {
    await stubJwks();
    const { t } = setup();
    const personA = await seedPerson(t, OWNER_A, "Approved");
    const personB = await seedPerson(t, OWNER_A, "Outside");
    const relAB = await t.run(ctx => ctx.db.insert("relationships", {
      vaultOwnerId: OWNER_A,
      type: "Couple",
      person1: personA,
      person2: personB,
      createdAt: 1,
      updatedAt: 1,
    }));
    const sourceA = await t.run(ctx => ctx.db.insert("sources", {
      vaultOwnerId: OWNER_A,
      title: "Private Source",
      type: "other",
      createdAt: 1,
      updatedAt: 1,
    }));
    // Media tagged ONLY with personA (allowed) vs group photo tagged with personA + personB (must be filtered out!)
    const soloMedia = await t.run(ctx => ctx.db.insert("media", {
      vaultOwnerId: OWNER_A,
      type: "photo",
      title: "Solo Portrait A",
      personIds: [personA],
      privacyLevel: "family_review",
      reviewStatus: "reviewed",
      aiUseAllowed: true,
      createdAt: 1,
      updatedAt: 1,
    }));
    const groupMedia = await t.run(ctx => ctx.db.insert("media", {
      vaultOwnerId: OWNER_A,
      type: "photo",
      title: "Group Photo A and B",
      personIds: [personA, personB],
      privacyLevel: "family_review",
      reviewStatus: "reviewed",
      aiUseAllowed: true,
      createdAt: 1,
      updatedAt: 1,
    }));
    const coupleStory = await t.run(ctx => ctx.db.insert("stories", {
      vaultOwnerId: OWNER_A,
      personId: personA,
      relationshipId: relAB,
      type: "family_narrative",
      title: "Story Mentioning B",
      content: "Details about A and B.",
      status: "draft",
      generatedBy: "human",
      citationIds: [],
      createdAt: 1,
      updatedAt: 1,
    }));
    const soloStory = await t.run(ctx => ctx.db.insert("stories", {
      vaultOwnerId: OWNER_A,
      personId: personA,
      type: "biography",
      title: "Solo Story A",
      content: "Details about A only.",
      status: "draft",
      generatedBy: "human",
      citationIds: [],
      createdAt: 1,
      updatedAt: 1,
    }));

    const narrowGrantId = await seedGrant(t, {
      vaultOwnerId: OWNER_A,
      boundary: { kind: "selected_people", personIds: [String(personA)] },
    });
    const principal = { subject: OWNER_A, issuer: ISSUER, clientId: CLIENT_ID, scopes: [] };

    // Direct Convex defense-in-depth checks:
    await expect(t.query(internal.mcpFamilyHistory.getBrief, {
      principal,
      grantId: String(narrowGrantId),
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.query(internal.mcpFamilyHistory.getRecordContext, {
      principal,
      grantId: String(narrowGrantId),
      kind: "source",
      id: String(sourceA),
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    await expect(t.query(internal.mcpFamilyHistory.getRecordContext, {
      principal,
      grantId: String(narrowGrantId),
      kind: "person",
      id: String(personB),
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    const personCtx = await t.query(internal.mcpFamilyHistory.getRecordContext, {
      principal,
      grantId: String(narrowGrantId),
      kind: "person",
      id: String(personA),
    }) as { relationships: Array<{ _id: string }>; stories: Array<{ _id: string }> };
    expect(personCtx.relationships).toHaveLength(0);
    expect(personCtx.stories.map(s => s._id)).toEqual([soloStory]);

    // getPersonSummary & getPersonOriginals reject out-of-boundary people directly
    expect(await t.query(internal.mcpFamilyHistory.getPersonSummary, {
      principal,
      personIdentifier: String(personB),
      personIds: [String(personA)],
    })).toBeNull();
    await expect(t.query(internal.mcpFamilyHistory.getPersonOriginals, {
      principal,
      personId: String(personB),
      personIds: [String(personA)],
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    // archiveRecord enforces boundary directly in Convex
    await expect(t.mutation(internal.mcpFamilyHistory.archiveRecord, {
      principal,
      grantId: String(narrowGrantId),
      operationId: "archive-outside-person",
      requestHash: "archive-outside-person",
      input: { kind: "person", id: String(personB), action: "archive", expectedUpdatedAt: 1 },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);
    await expect(t.mutation(internal.mcpFamilyHistory.archiveRecord, {
      principal,
      grantId: String(narrowGrantId),
      operationId: "archive-source-narrow",
      requestHash: "archive-source-narrow",
      input: { kind: "source", id: String(sourceA), action: "archive", expectedUpdatedAt: 1 },
    })).rejects.toThrow(/OUTSIDE_GRANT_BOUNDARY/);

    // Full MCP HTTP transport: compactPersonWorkspace filters out group media, couple stories, and outside relatives!
    const token = await mintAccessToken(OWNER_A);
    const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
      authProvider: { token: async () => token },
      fetch: async (input, init) => {
        const req = new Request(input, init);
        const url = new URL(req.url);
        return await t.fetch(url.pathname + url.search, {
          method: req.method,
          headers: req.headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
        });
      },
    });
    const client = new Client({ name: "isolation-test-client", version: "1.0.0" });
    await client.connect(transport);
    try {
      const full = await client.callTool({
        name: "family_history_get_context",
        arguments: { kind: "person", id: String(personA), view: "full" },
      });
      expect(full.isError).not.toBe(true);
      const data = full.structuredContent as {
        media: Array<{ _id: string; personIds: string[] }>;
        stories: Array<{ _id: string }>;
        relationships: Array<{ _id: string }>;
      };
      expect(data.media.map(m => m._id)).toEqual([soloMedia]);
      expect(data.media.map(m => m._id)).not.toContain(groupMedia);
      expect(data.stories.map(s => s._id)).toEqual([soloStory]);
      expect(data.stories.map(s => s._id)).not.toContain(coupleStory);
      expect(data.relationships).toHaveLength(0);
      // Zero leak of personB's ID anywhere in the serialized workspace response
      expect(JSON.stringify(data)).not.toContain(String(personB));
    } finally {
      await client.close();
    }
  });
});
