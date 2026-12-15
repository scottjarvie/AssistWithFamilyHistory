/// <reference types="vite/client" />
/**
 * Wire budgets and write-free reads for the Family History MCP surface.
 *
 * These pin the speed work as contract: summary-first context, one-round-trip
 * batch hydration, paginated search with totals, a slim tools/list, two-tier
 * discovery, zero database writes on established read calls, and /llms.txt ↔
 * /ai.txt ↔ catalog parity. Every payload is synthetic.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from "jose";
import schema from "./schema";
import { internal } from "./_generated/api";
import { proPassAccountHash } from "./lib/proPassAccess";
import { withSearchWrites } from "./searchWrites";
import {
  FAMILY_HISTORY_CONTROL_TOOLS,
  FAMILY_HISTORY_DISCOVERY_TOOLS,
  FAMILY_HISTORY_TOOLS,
} from "../lib/mcp/catalog";
import { PLACE_REFERENCE_TOOL } from "../lib/placeReference";
import { seedGrant } from "../lib/mcp/testSupport";
import { GET as aiTxtGet } from "../app/ai.txt/route";
import { GET as llmsTxtGet } from "../app/llms.txt/route";

const modules = import.meta.glob("./**/*.ts");
const RESOURCE = "https://family-history.example.test/mcp";
const ISSUER = "https://identity.example.test";
const SUBJECT = "user_mcp_latency_AAAAAAAAAAA";
const CLIENT_ID = "synthetic-latency-client";
const PROTOCOL_VERSION = "2026-07-28";

let privateKey: KeyLike;
let jwk: JsonWebKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: "synthetic-key", use: "sig", alg: "RS256" };
});

beforeEach(() => {
  vi.stubEnv("MCP_RESOURCE_URL", RESOURCE);
  vi.stubEnv("MCP_AUTH_SERVER_URL", ISSUER);
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== `${ISSUER}/.well-known/jwks.json`) throw new Error(`Unexpected external fetch: ${url}`);
    return Response.json({ keys: [jwk] });
  }));
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function accessToken() {
  return new SignJWT({ client_id: CLIENT_ID })
    .setProtectedHeader({ alg: "RS256", kid: "synthetic-key", typ: "at+jwt" })
    .setIssuer(ISSUER).setSubject(SUBJECT).setAudience(RESOURCE)
    .setIssuedAt().setExpirationTime("5m").sign(privateKey);
}

function rpc(method: string, token: string, params: Record<string, unknown> = {}, name?: string): RequestInit {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": method,
      ...(name ? { "mcp-name": name } : {}),
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: "family-history-latency-proof", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  };
}

type Harness = ReturnType<typeof convexTest>;

async function callTool(t: Harness, name: string, args: Record<string, unknown> = {}) {
  const response = await t.fetch("/mcp", rpc("tools/call", await accessToken(), { name, arguments: args }, name));
  const raw = await response.text();
  const body = JSON.parse(raw);
  expect(body.error, name).toBeUndefined();
  return { raw, bytes: Buffer.byteLength(raw), result: body.result as { isError?: boolean; content: { text: string }[]; structuredContent: ToolJson } };
}

async function ok(t: Harness, name: string, args: Record<string, unknown> = {}) {
  const call = await callTool(t, name, args);
  expect(call.result.isError, `${name}: ${call.result.content?.[0]?.text}`).not.toBe(true);
  // Hour-4 wire standard: valid JSON stays in content[0].text by default.
  expect(JSON.parse(call.result.content[0].text)).toEqual(call.result.structuredContent);
  return call;
}

// Tool results are arbitrary JSON; each assertion names the fields it reads.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolJson = any;

const base = { vaultOwnerId: SUBJECT, createdAt: 1, updatedAt: 1 };

/** One richly researched deceased person: what made the old default 100 KB+. */
async function seedRichPerson(t: Harness, label: string) {
  return await t.run(async (ctx) => {
    const longNote = `Synthetic research note for ${label}. `.repeat(60);
    const personId = await ctx.db.insert("persons", {
      ...base, name: { given: label, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "in_progress",
      birth: { date: { original: "1 Jan 1820", year: 1820 }, place: { original: "Invented Parish" } },
      death: { date: { original: "2 Feb 1890", year: 1890 }, place: { original: "Invented Town" } },
      notes: longNote,
    });
    for (let i = 0; i < 12; i++) {
      const relative = await ctx.db.insert("persons", { ...base, name: { given: `${label} Kin ${i}`, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic", notes: longNote });
      await ctx.db.insert("relationships", { ...base, type: i < 2 ? "ParentChild" : i < 3 ? "Couple" : "ParentChild", person1: i < 2 ? relative : personId, person2: i < 2 ? personId : relative });
    }
    for (let i = 0; i < 30; i++) {
      const eventId = await ctx.db.insert("events", { ...base, type: "residence", date: { original: `${1830 + i}`, year: 1830 + i }, place: { original: `Invented Street ${i}` }, description: `Synthetic residence ${i}. ${longNote}` });
      await ctx.db.insert("personEvents", { vaultOwnerId: SUBJECT, createdAt: 1, personId, eventId, role: "primary" });
      const sourceId = await ctx.db.insert("sources", { ...base, type: "census", title: `Synthetic census ${label} ${i}`, notes: longNote });
      const citationId = await ctx.db.insert("citations", { ...base, sourceId, confidence: "medium", extractedText: longNote, isEvidence: true });
      await ctx.db.insert("citationLinks", { vaultOwnerId: SUBJECT, createdAt: 1, citationId, targetType: "person", targetId: String(personId) });
    }
    for (let i = 0; i < 15; i++) {
      await ctx.db.insert("researchTasks", { ...base, personId, type: "record_search", title: `Synthetic search ${i}`, description: longNote, status: "todo", priority: "medium", aiSuggested: false });
      await ctx.db.insert("researchLog", { ...base, entityType: "person", entityId: String(personId), activityType: "context_research", status: "done", summary: `Synthetic finding ${i}`, details: longNote });
    }
    return String(personId);
  });
}

/** Everything a read could write: the grant, its ledger, history and scheduled jobs. */
async function writeFootprint(t: Harness) {
  return await t.run(async (ctx) => JSON.stringify({
    grants: await ctx.db.query("mcpGrants").collect(),
    carried: await ctx.db.query("mcpCarriedRestrictions").collect(),
    history: (await ctx.db.query("mcpGrantHistory").collect()).length,
    activity: (await ctx.db.query("agentActivity").collect()).length,
    scheduled: (await ctx.db.system.query("_scheduled_functions").collect()).length,
  }));
}

describe("Family History MCP wire budgets and write-free reads", () => {
  test("person context is summary-first: ~43x smaller by default with full detail still one flag away", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const personId = await seedRichPerson(t, "Rich");

    const summary = await ok(t, "family_history_get_context", { kind: "person", id: personId });
    const full = await ok(t, "family_history_get_context", { kind: "person", id: personId, view: "full" });
    const card = summary.result.structuredContent;
    expect(card).toMatchObject({ kind: "person", view: "summary", person: { _id: personId }, counts: { relationships: 12, events: 30, citations: 30, researchTasks: 15, researchLog: 15 } });
    expect(card.person.notes).toBeUndefined();
    expect(card.relatives).toHaveLength(12);
    expect(card.sections).toEqual(expect.arrayContaining(["relationships", "events", "sources", "citations", "media", "connections"]));
    // Full detail is unchanged and complete.
    expect(full.result.structuredContent.events).toHaveLength(30);
    expect(full.result.structuredContent.person.notes).toContain("Synthetic research note");
    const json = (call: { result: { content: { text: string }[] } }) => Buffer.byteLength(call.result.content[0].text);
    console.info(`[budget] person context: full ${full.bytes} B wire / ${json(full)} B json; summary ${summary.bytes} B wire / ${json(summary)} B json`);
    expect(json(summary)).toBeLessThanOrEqual(3_000);
    expect(full.bytes / summary.bytes).toBeGreaterThanOrEqual(20);

    const sections = await ok(t, "family_history_get_context", { kind: "person", id: personId, sections: ["events"] });
    expect(sections.result.structuredContent).toMatchObject({ view: "sections", counts: { events: 30 } });
    expect(sections.result.structuredContent.events).toHaveLength(30);
    expect(sections.result.structuredContent.citations).toBeUndefined();

    const unknown = await callTool(t, "family_history_get_context", { kind: "person", id: personId, sections: ["passwords"] });
    expect(unknown.result.isError).toBe(true);
    expect(unknown.result.structuredContent.error.code).toBe("VALIDATION_ERROR");
  }, 20_000);

  test("ten ancestors hydrate in one round trip within 30 KB, each item boundary-checked", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push(await seedRichPerson(t, `Ancestor${i}`));
    const batch = await ok(t, "family_history_get_contexts", {
      items: [...ids.map(id => ({ kind: "person", id })), { kind: "source", id: "synthetic-missing-source" }],
    });
    const { results, counts } = batch.result.structuredContent;
    expect(counts).toEqual({ ok: 10, failed: 1 });
    expect(results.slice(0, 10).every((result: { ok: boolean; context: { view: string } }) => result.ok && result.context.view === "summary")).toBe(true);
    expect(results[10]).toMatchObject({ index: 10, ok: false, error: { code: expect.any(String) } });
    console.info(`[budget] 10 ancestors + 1 miss in one round trip: ${batch.bytes} B wire`);
    expect(batch.bytes).toBeLessThanOrEqual(30_000);

    // A selected-people connection gets only its approved person; others refuse per item.
    const narrow = convexTest(schema, modules);
    const allowed = await seedRichPerson(narrow, "Allowed");
    const hidden = await seedRichPerson(narrow, "Hidden");
    await seedGrant(narrow, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: [allowed] } });
    const scoped = await ok(narrow, "family_history_get_contexts", { items: [{ kind: "person", id: allowed }, { kind: "person", id: hidden }, { kind: "source", id: "any" }] });
    expect(scoped.result.structuredContent.results.map((result: { ok: boolean; error?: { code: string } }) => result.ok ? "ok" : result.error!.code))
      .toEqual(["ok", "OUTSIDE_GRANT_BOUNDARY", "OUTSIDE_GRANT_BOUNDARY"]);
    expect(scoped.raw).not.toContain("Hidden Synthetic");
  });

  test("search reads kinds together and pages with nextCursor and totalCount, never silently truncating", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) await ctx.db.insert("persons", { ...base, name: { given: `Pager${i}`, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      for (let i = 0; i < 5; i++) await ctx.db.insert("sources", { ...base, type: "census", title: `Synthetic source ${i}` });
    });
    const seen = new Set<string>();
    let cursor: string | undefined;
    let last: ToolJson;
    for (let page = 0; page < 5; page++) {
      last = (await ok(t, "family_history_search", { query: "synthetic", kinds: ["person", "source"], limit: 25, ...(cursor ? { cursor } : {}) })).result.structuredContent;
      for (const result of last.results) seen.add(`${result.kind}:${result.id}`);
      expect(last).toHaveProperty("totalCount");
      expect(last.nextRecommendedTool).toBe("family_history_get_contexts");
      cursor = last.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(seen.size).toBe(65);
    expect(last).toMatchObject({ nextCursor: null, totalCount: 65, totalCountExact: true, truncated: false });

    const mismatched = await callTool(t, "family_history_search", { query: "different", kinds: ["person", "source"], cursor: "s1.25.zzzz" });
    expect(mismatched.result.isError).toBe(true);
    expect(mismatched.result.structuredContent.error.code).toBe("VALIDATION_ERROR");
  });

  test("established read calls write nothing; a stale last-used stamp schedules one debounced touch", async () => {
    const t = convexTest(schema, modules);
    const grantId = await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, expiresAt: null });
    const personId = await seedRichPerson(t, "Quiet");
    // Warm up: the first request may legitimately upgrade an untouched automatic grant.
    await ok(t, "family_history_get_brief");
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(job._id);
      await ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!, { lastUsedAt: Date.now() });
    });
    const scheduledBefore = await t.run(async ctx => (await ctx.db.system.query("_scheduled_functions").collect()).length);
    const before = await writeFootprint(t);
    await ok(t, "family_history_get_brief");
    await ok(t, "family_history_search", { query: "Quiet" });
    await ok(t, "family_history_get_context", { kind: "person", id: personId });
    await ok(t, "family_history_get_contexts", { items: [{ kind: "person", id: personId }] });
    await ok(t, "family_history_get_queue", { action: "list" });
    await ok(t, "family_history_list_tools");
    await ok(t, "family_history_describe_tools", { names: ["family_history_search"] });
    const listed = await t.fetch("/mcp", rpc("tools/list", await accessToken()));
    expect(listed.status).toBe(200);
    expect(await writeFootprint(t)).toBe(before);
    expect(scheduledBefore).toBe(await t.run(async ctx => (await ctx.db.system.query("_scheduled_functions").collect()).length));

    // A stale stamp is refreshed off the read path: scheduled, not written inline.
    await t.run(async (ctx) => ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!, { lastUsedAt: Date.now() - 60_000 }));
    const grantBefore = await t.run(async ctx => ctx.db.get(ctx.db.normalizeId("mcpGrants", grantId)!));
    await ok(t, "family_history_search", { query: "Quiet" });
    const grantAfter = await t.run(async ctx => ctx.db.get(ctx.db.normalizeId("mcpGrants", grantId)!));
    expect(grantAfter).toEqual(grantBefore);
    const jobs = await t.run(async ctx => ctx.db.system.query("_scheduled_functions").collect());
    // The warm-up job was cancelled above; exactly one new touch is pending.
    expect(jobs.filter(job => job.name.includes("touchGrantUse") && job.state.kind === "pending")).toHaveLength(1);
  });

  test("tools/list stays under 65 KB and two-tier discovery describes only permitted tools", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const response = await t.fetch("/mcp", rpc("tools/list", await accessToken()));
    const raw = await response.text();
    console.info(`[budget] tools/list: ${Buffer.byteLength(raw)} B`);
    expect(Buffer.byteLength(raw)).toBeLessThan(65 * 1024);
    const names = JSON.parse(raw).result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining([
      ...FAMILY_HISTORY_CONTROL_TOOLS.map(tool => tool.name),
      ...FAMILY_HISTORY_DISCOVERY_TOOLS.map(tool => tool.name),
      ...FAMILY_HISTORY_TOOLS.map(tool => tool.name),
    ]));

    const index = await ok(t, "family_history_list_tools");
    expect(index.result.structuredContent.count).toBe(FAMILY_HISTORY_TOOLS.length);
    const newUploadRows = index.result.structuredContent.tools.filter((tool: { name: string }) =>
      ["family_history_list_evidence", "family_history_attach_evidence", "family_history_evidence_upload_control"].includes(tool.name));
    const uploadJson = JSON.stringify(newUploadRows);
    // Each new row is present in structuredContent and in the text for legacy clients.
    const addedBytes = Buffer.byteLength(uploadJson) + Buffer.byteLength(JSON.stringify(uploadJson)) - 6;
    const searchCoverageRows = index.result.structuredContent.tools.filter((tool: { name: string }) =>
      ["family_history_search_coverage", "family_history_get_search_attempt", "family_history_reserve_search", "family_history_record_search"].includes(tool.name));
    const searchCoverageJson = JSON.stringify(searchCoverageRows);
    const searchCoverageAddedBytes = Buffer.byteLength(searchCoverageJson) + Buffer.byteLength(JSON.stringify(searchCoverageJson)) - 6;
    expect(addedBytes).toBeLessThanOrEqual(900);
    expect(searchCoverageAddedBytes).toBeLessThanOrEqual(1_400);
    expect(index.bytes - addedBytes - searchCoverageAddedBytes).toBeLessThanOrEqual(9_600);
    const described = await ok(t, "family_history_describe_tools", { names: ["family_history_save_records", "save_person", "family_history_delete_everything"] });
    const [records, alias, invented] = described.result.structuredContent.tools;
    expect(records.inputSchema.properties).toHaveProperty("atomic");
    expect(alias).toMatchObject({ name: "family_history_save_person", alias: "save_person" });
    expect(invented).toMatchObject({ available: false });

    // A read-only connection is never described a write tool.
    const readOnly = convexTest(schema, modules);
    await seedGrant(readOnly, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, scopes: ["family_history:context:read"] });
    const narrowed = await ok(readOnly, "family_history_describe_tools", { names: ["family_history_save_records"] });
    expect(narrowed.result.structuredContent.tools[0]).toMatchObject({ available: false });
  });

  test("public place reference calls require context read and make only the requested upstream call", async () => {
    const t = convexTest(schema, modules);
    const network = fetch;
    const geocoder = vi.fn(() => Response.json({ result: { addressMatches: [] } }));
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.hostname === "geocoding.geo.census.gov") return geocoder();
      return network(input, init);
    });
    const args = { usAddress: "4600 Silver Hill Rd, Washington, DC" };
    const restricted = convexTest(schema, modules);
    await seedGrant(restricted, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, scopes: ["family_history:queue:read"] });
    const refused = await callTool(restricted, PLACE_REFERENCE_TOOL, args);
    expect(refused.result.structuredContent).toMatchObject({ error: { code: "SCOPE_NOT_GRANTED" } });
    expect(geocoder).not.toHaveBeenCalled();
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, scopes: ["family_history:context:read"] });
    const result = await ok(t, PLACE_REFERENCE_TOOL, args);
    expect(result.result.structuredContent).toMatchObject({
      sources: [{ status: "ok", source: "census", matches: [], cached: false }],
      provenance: { census: { license: "U.S. Public Domain" }, wikidata: { license: "CC0" } },
    });
    const cached = await ok(t, PLACE_REFERENCE_TOOL, args);
    expect(cached.result.structuredContent.sources[0].cached).toBe(true);
    expect(geocoder).toHaveBeenCalledOnce();
  });

  test.each(["deleted account", "paused grant", "revoked grant"] as const)(
    "place reference lookup refuses a %s before a cache hit or outbound call", async state => {
      const t = convexTest(schema, modules);
      const network = fetch;
      const geocoder = vi.fn(() => Response.json({ result: { addressMatches: [] } }));
      vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        return url.origin === "https://geocoding.geo.census.gov" ? geocoder() : network(input, init);
      });
      const grantId = await seedGrant(t, {
        vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, scopes: ["family_history:context:read"],
      });
      const args = { usAddress: "4600 Silver Hill Rd, Washington, DC" };
      await ok(t, PLACE_REFERENCE_TOOL, args);
      const snapshot = () => t.run(ctx => ctx.db.query("placeReferenceCache").collect());
      const before = await snapshot();
      await t.run(async ctx => {
        if (state === "deleted account") {
          await ctx.db.insert("proPassDeletedAccounts", {
            userIdHash: await proPassAccountHash(SUBJECT), deletedAt: Date.now(),
          });
        } else {
          const id = ctx.db.normalizeId("mcpGrants", grantId)!;
          await ctx.db.patch(id, state === "paused grant" ? { pausedAt: Date.now() } : { status: "revoked", revokedAt: Date.now() });
        }
      });
      for (const usAddress of [args.usAddress, "1 Library Plaza, Anytown, VA"]) {
        const call = await callTool(t, PLACE_REFERENCE_TOOL, { usAddress });
        expect(call.result.structuredContent).toMatchObject({
          error: { code: state === "deleted account" ? "FORBIDDEN" : "GRANT_REVOKED" },
        });
      }
      expect(geocoder).toHaveBeenCalledOnce();
      expect(await snapshot()).toEqual(before);
    },
  );

  test("save_records atomic: true commits every row together or nothing at all", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const people = Array.from({ length: 20 }, (_, i) => ({ mode: "create", createKey: `atomic-person-${i}`, name: { given: `Atomic${i}`, surname: "Synthetic" }, sex: "unknown", living: false }));
    const saved = await ok(t, "family_history_save_records", {
      operationId: "atomic-operation-ok", summary: "Synthetic atomic batch", atomic: true, people,
      relationships: [{ mode: "create", createKey: "atomic-rel", type: "Couple", person1CreateKey: "atomic-person-0", person2CreateKey: "atomic-person-1" }],
    });
    expect(saved.result.structuredContent).toMatchObject({ atomic: true, counts: { created: 21, failed: 0 } });

    const refused = await callTool(t, "family_history_save_records", {
      operationId: "atomic-operation-bad", summary: "Synthetic atomic failure", atomic: true,
      people: [{ mode: "create", createKey: "atomic-new", name: { given: "Never", surname: "Saved" }, sex: "unknown", living: false }],
      relationships: [{ mode: "create", createKey: "atomic-bad-rel", type: "Couple", person1CreateKey: "atomic-new", person2CreateKey: "atomic-missing" }],
    });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.error.message).toContain("relationships[0]");
    const never = await t.run(async ctx => (await ctx.db.query("persons").collect()).filter(row => row.name.given === "Never"));
    expect(never).toEqual([]);
  });

  test("Queue and archive batches apply each item on its own and report per-item results", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const [first, second] = await t.run(async ctx => Promise.all([0, 1].map(i => ctx.db.insert("persons", { ...base, name: { given: `Archive${i}`, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" }))));
    const archived = await ok(t, "family_history_archive_records_batch", {
      operationId: "archive-batch-operation",
      items: [
        { kind: "person", id: String(first), expectedUpdatedAt: 1, action: "archive" },
        { kind: "person", id: String(second), expectedUpdatedAt: 999, action: "archive" },
      ],
    });
    expect(archived.result.structuredContent.counts).toEqual({ ok: 1, failed: 1 });
    expect(archived.result.structuredContent.results[1]).toMatchObject({ index: 1, ok: false });
    const rows = await t.run(async ctx => Promise.all([ctx.db.get(first), ctx.db.get(second)]));
    expect(rows[0]?.archivedAt).toEqual(expect.any(Number));
    expect(rows[1]?.archivedAt).toBeUndefined();

    const added = await ok(t, "family_history_add_queue", { operationId: "queue-add-operation", directive: "Synthetic directive", addedBy: "ai_on_request" });
    const item = added.result.structuredContent.item;
    const updated = await ok(t, "family_history_update_queue_batch", {
      operationId: "queue-batch-operation",
      items: [
        { action: "claim", queueItemId: item._id, expectedVersion: item.version, leaseMs: 600_000, nextStep: "Synthetic first step" },
        { action: "checkpoint", queueItemId: item._id, expectedVersion: item.version + 1, leaseMs: 600_000, nextStep: "Synthetic second step" },
        { action: "complete", queueItemId: item._id, expectedVersion: 1, resultSummary: "Stale version" },
      ],
    });
    const results = updated.result.structuredContent.results;
    expect(results.map((result: { ok: boolean }) => result.ok)).toEqual([true, true, false]);
  });

  test("/llms.txt, /ai.txt and the catalog publish the same tool set", async () => {
    const [aiTxt, llmsTxt] = await Promise.all([aiTxtGet().text(), llmsTxtGet().text()]);
    const catalog = [...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS, ...FAMILY_HISTORY_TOOLS].map(tool => tool.name);
    const indexed = [...aiTxt.matchAll(/^- ([a-z_]+)$/gm)].map(match => match[1]);
    expect(new Set(indexed)).toEqual(new Set(catalog));
    expect(indexed).toHaveLength(catalog.length);
    expect(llmsTxt).toContain(`${catalog.length} canonical tools`);
    expect(llmsTxt).toContain(PLACE_REFERENCE_TOOL);
    expect(llmsTxt).toContain("send_feedback");
    expect(aiTxt).toContain("Wikidata (CC0)");
    expect(aiTxt).toContain("U.S. Census Geocoder (U.S. Public Domain)");
    for (const name of new Set(llmsTxt.match(/\bfamily_history_[a-z_]+\b/g) ?? [])) expect(catalog).toContain(name);
  });
});

describe("audit R1 regressions", () => {
  test("a living person's summary withholds dates, places and tags, and relatives keep their review state", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const { personId, confirmed, proposed } = await t.run(async (ctx) => {
      const personId = await ctx.db.insert("persons", {
        ...base, name: { given: "Living", surname: "Synthetic" }, sex: "unknown", living: true, researchStatus: "basic",
        birth: { date: { original: "1 Jan 1990", year: 1990 }, place: { original: "Invented Hospital" } }, tags: ["synthetic-private-tag"],
      });
      const parent = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const [confirmed, proposed, rejected] = [await parent("Confirmed"), await parent("Proposed"), await parent("Rejected")];
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: rejected, person2: personId, reviewStatus: "rejected" });
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: proposed, person2: personId, reviewStatus: "proposed" });
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: confirmed, person2: personId });
      return { personId: String(personId), confirmed: String(confirmed), proposed: String(proposed) };
    });
    const summary = await ok(t, "family_history_get_context", { kind: "person", id: personId });
    expect(summary.raw).not.toContain("Invented Hospital");
    expect(summary.raw).not.toContain("synthetic-private-tag");
    const card = summary.result.structuredContent;
    expect(card.person).not.toHaveProperty("birth");
    expect(card.relatives).toEqual([
      expect.objectContaining({ personId: confirmed, role: "parent" }),
      expect.objectContaining({ personId: proposed, role: "parent", reviewStatus: "proposed" }),
    ]);
    expect(card.relatives[0]).not.toHaveProperty("reviewStatus");
    expect(summary.raw).not.toContain("Rejected Synthetic");
    expect(card).toMatchObject({ counts: { relationships: 2 }, relationshipReview: { proposed: 1, rejected: 1 } });
    // The deliberate full view is unchanged.
    const full = await ok(t, "family_history_get_context", { kind: "person", id: personId, view: "full" });
    expect(full.result.structuredContent.person.birth.place.original).toBe("Invented Hospital");
  });

  test("a selected-people boundary filters relatives before the cap, so hidden links never crowd out allowed ones", async () => {
    const t = convexTest(schema, modules);
    const { personId, allowedParent } = await t.run(async (ctx) => {
      const person = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const personId = await person("Center");
      for (let i = 0; i < 6; i++) await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: await person(`HiddenParent${i}`), person2: personId });
      const allowedParent = await person("AllowedParent");
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: allowedParent, person2: personId });
      return { personId: String(personId), allowedParent: String(allowedParent) };
    });
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: [personId, allowedParent] } });
    const batch = await ok(t, "family_history_get_contexts", { items: [{ kind: "person", id: personId }] });
    const context = batch.result.structuredContent.results[0].context;
    expect(context.relatives).toEqual([expect.objectContaining({ personId: allowedParent })]);
    expect(context.counts.relationships).toBe(1);
    expect(batch.raw).not.toContain("HiddenParent");
  });

  test("indexed search pages through every match, and totalCount is only ever exact", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    await t.run(async (ctx) => {
      const db = withSearchWrites(ctx).db;
      for (let i = 0; i < 300; i++) await db.insert("persons", { ...base, name: { given: "Indexed", surname: `Synthetic${i}` }, sex: "unknown", living: false, researchStatus: "basic" });
    });
    while (!await t.mutation(internal.searchBackfill.step, { table: "persons" })) { /* finish the index build */ }
    const seen = new Set<string>();
    let cursor: string | undefined;
    let page: ToolJson;
    for (let i = 0; i < 10; i++) {
      page = (await ok(t, "family_history_search", { query: "indexed", kinds: ["person"], limit: 50, ...(cursor ? { cursor } : {}) })).result.structuredContent;
      expect(page.coverage.visitedKinds[0].source).toBe("text_index");
      for (const result of page.results) seen.add(result.id);
      if (page.nextCursor) expect(page).toMatchObject({ totalCount: null, totalCountExact: false, totalCountAtLeast: expect.any(Number) });
      cursor = page.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(seen.size).toBe(300);
    expect(page).toMatchObject({ nextCursor: null, totalCount: 300, totalCountExact: true, truncated: false });
  });

  test("reading the connection never writes the grant inline", async () => {
    const t = convexTest(schema, modules);
    const grantId = await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, expiresAt: null });
    await ok(t, "family_history_get_brief");
    const grant = () => t.run(ctx => ctx.db.get(ctx.db.normalizeId("mcpGrants", grantId)!));
    const pendingTouches = () => t.run(async ctx => (await ctx.db.system.query("_scheduled_functions").collect())
      .filter(job => job.name.includes("touchCallingConnection") && job.state.kind === "pending").length);
    await t.run(async (ctx) => ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!, { lastUsedAt: Date.now() }));
    const fresh = await grant();
    await ok(t, "family_history_connection");
    expect(await grant()).toEqual(fresh);
    expect(await pendingTouches()).toBe(0);

    await t.run(async (ctx) => ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!, { lastUsedAt: Date.now() - 60_000 }));
    const stale = await grant();
    await ok(t, "family_history_connection");
    expect(await grant()).toEqual(stale);
    expect(await pendingTouches()).toBe(1);
  });

  test("describe_tools describes every callable tool and publishes the research rule the server enforces", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const names = [...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS].map(tool => tool.name);
    const described = (await ok(t, "family_history_describe_tools", { names: [...names, "family_history_save_complete_result"] })).result.structuredContent.tools;
    for (const [index, name] of names.entries()) {
      expect(described[index]).toMatchObject({ name, inputSchema: expect.objectContaining({ type: "object" }) });
      expect(described[index]).not.toHaveProperty("available");
    }
    expect(JSON.stringify(described.at(-1).inputSchema)).toContain("\"minProperties\":1");
  });

  test("a story summary previews long text; view full returns all of it", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const storyId = await t.run(async (ctx) => {
      const personId = await ctx.db.insert("persons", { ...base, name: { given: "Storied", surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      return String(await ctx.db.insert("stories", { ...base, personId, title: "Synthetic long draft", content: "s".repeat(50_999), type: "biography", status: "draft", generatedBy: "human", citationIds: [] }));
    });
    const summary = await ok(t, "family_history_get_context", { kind: "story", id: storyId });
    console.info(`[budget] 50,999-char story: summary ${summary.bytes} B wire`);
    expect(summary.bytes).toBeLessThanOrEqual(12_000);
    expect(summary.result.structuredContent.shortenedText).toEqual(expect.arrayContaining([expect.objectContaining({ chars: 50_999 })]));
    const full = await ok(t, "family_history_get_context", { kind: "story", id: storyId, view: "full" });
    expect(full.raw).toContain("s".repeat(50_999));
  });
});

describe("audit R2 regressions", () => {
  test("51 hidden child links ahead of one approved link never starve the approved relative", async () => {
    const t = convexTest(schema, modules);
    const { personId, allowedChild } = await t.run(async (ctx) => {
      const person = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const personId = await person("Center");
      // Inserted first, so the by_person1 index returns every hidden link before the approved one.
      for (let i = 0; i < 51; i++) await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: personId, person2: await person(`HiddenChild${i}`) });
      const allowedChild = await person("ApprovedChild");
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: personId, person2: allowedChild });
      return { personId: String(personId), allowedChild: String(allowedChild) };
    });
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: [personId, allowedChild] } });
    for (const call of [
      () => ok(t, "family_history_get_contexts", { items: [{ kind: "person", id: personId }] }).then(r => ({ raw: r.raw, context: r.result.structuredContent.results[0].context })),
      () => ok(t, "family_history_get_context", { kind: "person", id: personId }).then(r => ({ raw: r.raw, context: r.result.structuredContent })),
    ]) {
      const { raw, context } = await call();
      expect(context.relatives).toEqual([expect.objectContaining({ personId: allowedChild, role: "child" })]);
      expect(context.counts.relationships).toBe(1);
      expect(context.countsCapped ?? []).not.toContain("relationships");
      expect(raw).not.toContain("HiddenChild");
    }
  });

  test("252 un-indexed people then 50 sources at limit 50: no page ever claims an exact total", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    await t.run(async (ctx) => {
      // Plain inserts and no backfill: search falls back to the 251-row recent window.
      for (let i = 0; i < 252; i++) await ctx.db.insert("persons", { ...base, name: { given: "Windowed", surname: `Synthetic${i}` }, sex: "unknown", living: false, researchStatus: "basic" });
      for (let i = 0; i < 50; i++) await ctx.db.insert("sources", { ...base, type: "census", title: `Windowed census ${i}` });
    });
    const pages: ToolJson[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 12; i++) {
      const page = (await ok(t, "family_history_search", { query: "windowed", kinds: ["person", "source"], limit: 50, ...(cursor ? { cursor } : {}) })).result.structuredContent;
      pages.push(page);
      cursor = page.nextCursor ?? undefined;
      if (!cursor) break;
    }
    const last = pages.at(-1);
    expect(last.nextCursor).toBeNull();
    expect(pages.flatMap((page: ToolJson) => page.results).filter((row: ToolJson) => row.kind === "source")).toHaveLength(50);
    // The people window hid at least one match, so no page may report an exact total.
    for (const page of pages) expect(page).toMatchObject({ totalCount: null, totalCountExact: false, truncated: true });
    expect(last).toMatchObject({ earlierKindsIncomplete: true, totalCountAtLeast: 301 });
  });

  test("tools/list outlines keep every object constraint, so research: {} is refused by the advertised schema", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const listed: { name: string; inputSchema: ToolJson }[] = JSON.parse(await (await t.fetch("/mcp", rpc("tools/list", await accessToken()))).text()).result.tools;
    const outlined = listed.filter(tool => JSON.stringify(tool.inputSchema).includes("family_history_describe_tools"));
    expect(outlined.map(tool => tool.name)).toEqual(expect.arrayContaining(["family_history_save_complete_result", "family_history_save_records", "family_history_save_source_evidence"]));
    const full: { inputSchema: ToolJson }[] = [];
    for (let i = 0; i < outlined.length; i += 10) {
      const batch = outlined.slice(i, i + 10);
      full.push(...(await ok(t, "family_history_describe_tools", { names: batch.map(tool => tool.name) })).result.structuredContent.tools);
    }
    for (const [index, tool] of outlined.entries()) {
      expect(tool.inputSchema.required ?? []).toEqual(full[index].inputSchema.required ?? []);
      for (const [key, property] of Object.entries<ToolJson>(full[index].inputSchema.properties)) {
        const outline = tool.inputSchema.properties[key];
        expect(outline, `${tool.name}.${key}`).toBeDefined();
        if (property.type !== "object") continue;
        for (const constraint of ["required", "minProperties", "maxProperties"]) expect(outline[constraint], `${tool.name}.${key}.${constraint}`).toEqual(property[constraint]);
        if (property.additionalProperties === false) expect(outline.propertyNames, `${tool.name}.${key}`).toEqual({ enum: Object.keys(property.properties) });
      }
    }
    const research = outlined.find(tool => tool.name === "family_history_save_complete_result")!.inputSchema.properties.research;
    expect(research).toMatchObject({ type: "object", minProperties: 1 });
    // The same rule the server enforces: an empty research object is refused.
    const refused = await callTool(t, "family_history_save_complete_result", { research: {} });
    expect(refused.result.isError).toBe(true);
  });
});

describe("audit R3 regressions", () => {
  test("501 hidden links ahead of one approved link never starve it in either summary tool", async () => {
    const t = convexTest(schema, modules);
    const { personId, allowedChild } = await t.run(async (ctx) => {
      const person = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const personId = await person("Center");
      // More hidden links than the whole scan window, all ahead of the approved one in the index.
      for (let i = 0; i < 501; i++) await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: personId, person2: await person(`HiddenChild${i}`) });
      const allowedChild = await person("ApprovedChild");
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: personId, person2: allowedChild });
      return { personId: String(personId), allowedChild: String(allowedChild) };
    });
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: [personId, allowedChild] } });
    for (const call of [
      () => ok(t, "family_history_get_contexts", { items: [{ kind: "person", id: personId }] }).then(r => ({ raw: r.raw, context: r.result.structuredContent.results[0].context })),
      () => ok(t, "family_history_get_context", { kind: "person", id: personId }).then(r => ({ raw: r.raw, context: r.result.structuredContent })),
    ]) {
      const { raw, context } = await call();
      expect(context.relatives).toEqual([expect.objectContaining({ personId: allowedChild, role: "child" })]);
      expect(context.counts.relationships).toBe(1);
      expect(context.countsCapped ?? []).not.toContain("relationships");
      expect(raw).not.toContain("HiddenChild");
    }
  }, 60_000);

  test("501 rejected links never crowd a confirmed relative out of the window, and are counted apart", async () => {
    const t = convexTest(schema, modules);
    const { personId, confirmed } = await t.run(async (ctx) => {
      const person = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const personId = await person("Center");
      for (let i = 0; i < 501; i++) await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: personId, person2: await person(`RejectedChild${i}`), reviewStatus: "rejected" });
      const confirmed = await person("ConfirmedChild");
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: personId, person2: confirmed });
      return { personId: String(personId), confirmed: String(confirmed) };
    });
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const context = (await ok(t, "family_history_get_context", { kind: "person", id: personId })).result.structuredContent;
    expect(context.relatives).toEqual([expect.objectContaining({ personId: confirmed, role: "child" })]);
    expect(context.counts.relationships).toBe(1);
    expect(context.countsCapped ?? []).not.toContain("relationships");
    expect(context.relationshipReview).toEqual({ proposed: 0, rejected: 500, rejectedCapped: true });
  }, 60_000);

  test("a search cursor issued for three approved people is refused after the grant narrows to one", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => Promise.all(["A", "B", "C"].map(async letter =>
      String(await ctx.db.insert("persons", { ...base, name: { given: `Cursor${letter}`, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" })))));
    const grantId = await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: ids } });
    const first = (await ok(t, "family_history_search", { query: "synthetic", kinds: ["person"], limit: 1 })).result.structuredContent;
    expect(first).toMatchObject({ totalCount: 3, totalCountExact: true, nextCursor: expect.any(String) });
    // The same set in another order is the same scope: the cursor still resumes.
    await t.run(async (ctx) => ctx.db.patch(grantId as never, { boundary: { kind: "selected_people", personIds: [...ids].reverse() } }));
    expect((await ok(t, "family_history_search", { query: "synthetic", kinds: ["person"], limit: 1, cursor: first.nextCursor })).result.structuredContent.results).toHaveLength(1);
    await t.run(async (ctx) => ctx.db.patch(grantId as never, { boundary: { kind: "selected_people", personIds: [ids[2]] } }));
    const stale = await callTool(t, "family_history_search", { query: "synthetic", kinds: ["person"], limit: 1, cursor: first.nextCursor });
    expect(stale.result.isError).toBe(true);
    expect(stale.result.structuredContent.error.code).toBe("VALIDATION_ERROR");
    const fresh = (await ok(t, "family_history_search", { query: "synthetic", kinds: ["person"], limit: 1 })).result.structuredContent;
    expect(fresh).toMatchObject({ results: [{ id: ids[2] }], totalCount: 1, totalCountExact: true, nextCursor: null });
  });

  test("tools/list outlines save_complete_result.person with its mode rules, and schema refusals carry a machine error", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    const listed: { name: string; inputSchema: ToolJson }[] = JSON.parse(await (await t.fetch("/mcp", rpc("tools/list", await accessToken()))).text()).result.tools;
    const person = listed.find(tool => tool.name === "family_history_save_complete_result")!.inputSchema.properties.person;
    expect(person).toMatchObject({ type: "object", required: ["mode"], minProperties: expect.any(Number) });
    const branches: ToolJson[] = person.oneOf ?? person.anyOf;
    expect(branches.map(branch => branch.properties.mode.const).sort()).toEqual(["create", "update"]);
    for (const branch of branches) expect(branch.required).toContain("mode");
    expect(branches.find(branch => branch.properties.mode.const === "create").required).toEqual(expect.arrayContaining(["createKey", "name", "sex", "living"]));
    // An envelope the outline now refuses is refused live with the standard machine error.
    const refused = await callTool(t, "family_history_save_complete_result", { operationId: "r3-empty-person", summary: "Synthetic", person: {} });
    expect(refused.result.isError).toBe(true);
    expect(refused.result.structuredContent.error).toMatchObject({ code: "VALIDATION_ERROR", message: expect.any(String), recovery: expect.any(String) });
    expect(JSON.parse(refused.result.content[0].text)).toEqual(refused.result.structuredContent.error);
  });

  test("a successful read alias holds no activity mutation on the request path", async () => {
    const t = convexTest(schema, modules);
    const grantId = await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, expiresAt: null });
    await ok(t, "family_history_search", { query: "warm" });
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(job._id);
      await ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!, { lastUsedAt: Date.now() });
    });
    const footprint = () => t.run(async (ctx) => JSON.stringify({ grants: await ctx.db.query("mcpGrants").collect(), activity: await ctx.db.query("agentActivity").collect() }));
    const before = await footprint();
    const response = await t.fetch("/mcp", rpc("tools/call", await accessToken(), { name: "search_family_history", arguments: { query: "anyone" } }, "search_family_history"));
    expect((await response.json()).result.isError).not.toBe(true);
    expect(await footprint()).toBe(before);
    // Alias usage is still recorded, off the request path.
    const jobs = await t.run(async ctx => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter(job => job.name.includes("recordGrantActivity") && job.state.kind === "pending")).toHaveLength(1);
  });
});

describe("audit R5 regressions", () => {
  test("reordering the same approved people between pages neither repeats nor skips anyone", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => Promise.all(["A", "B", "C", "D"].map(async letter =>
      String(await ctx.db.insert("persons", { ...base, name: { given: `Order${letter}`, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" })))));
    const grantId = await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: ids } });
    const orders = [[...ids].reverse(), [ids[2], ids[0], ids[3], ids[1]], [ids[1], ids[3], ids[0], ids[2]]];
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 6; page++) {
      const result = (await ok(t, "family_history_search", { query: "synthetic", kinds: ["person"], limit: 1, ...(cursor ? { cursor } : {}) })).result.structuredContent;
      seen.push(...result.results.map((row: ToolJson) => row.id));
      cursor = result.nextCursor ?? undefined;
      if (!cursor) break;
      // The same approved set, listed in a different order before the next page.
      await t.run(async (ctx) => ctx.db.patch(grantId as never, { boundary: { kind: "selected_people", personIds: orders[page % orders.length] } }));
    }
    expect(seen).toHaveLength(4);
    expect(new Set(seen)).toEqual(new Set(ids));
  });

  test("four rejected rows for an approved pair never crowd out its confirmed link", async () => {
    const t = convexTest(schema, modules);
    const { personId, allowed } = await t.run(async (ctx) => {
      const person = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const personId = await person("Center");
      const allowed = await person("ApprovedParent");
      for (let i = 0; i < 4; i++) await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: allowed, person2: personId, reviewStatus: "rejected" });
      await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: allowed, person2: personId, reviewStatus: "accepted" });
      return { personId: String(personId), allowed: String(allowed) };
    });
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: [personId, allowed] } });
    for (const call of [
      () => ok(t, "family_history_get_contexts", { items: [{ kind: "person", id: personId }] }).then(r => r.result.structuredContent.results[0].context),
      () => ok(t, "family_history_get_context", { kind: "person", id: personId }).then(r => r.result.structuredContent),
    ]) {
      const context = await call();
      expect(context.relatives).toEqual([expect.objectContaining({ personId: allowed, role: "parent" })]);
      expect(context.counts.relationships).toBe(1);
      expect(context.countsCapped ?? []).not.toContain("relationships");
      expect(context.relationshipReview).toMatchObject({ proposed: 0, rejected: 4 });
    }
  });

  test("hidden people's connections never fill the connection count or flip countsCapped", async () => {
    const t = convexTest(schema, modules);
    const { personId, allowed } = await t.run(async (ctx) => {
      const person = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const personId = String(await person("Center"));
      const link = (to: string) => ctx.db.insert("connections", { ...base, from: { kind: "person", id: personId }, to: { kind: "person", id: to }, relation: "related", state: "accepted" });
      // More hidden links than the whole connection window, all ahead of the approved one.
      for (let i = 0; i < 60; i++) await link(String(await person(`HiddenKin${i}`)));
      const allowed = String(await person("ApprovedKin"));
      await link(allowed);
      return { personId, allowed };
    });
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, boundary: { kind: "selected_people", personIds: [personId, allowed] } });
    for (const call of [
      () => ok(t, "family_history_get_contexts", { items: [{ kind: "person", id: personId }] }).then(r => ({ raw: r.raw, context: r.result.structuredContent.results[0].context })),
      () => ok(t, "family_history_get_context", { kind: "person", id: personId }).then(r => ({ raw: r.raw, context: r.result.structuredContent })),
    ]) {
      const { raw, context } = await call();
      expect(context.counts.connections).toBe(1);
      expect(context.countsCapped ?? []).not.toContain("connections");
      expect(raw).not.toContain("HiddenKin");
    }
  });
});

describe("audit R6 regressions", () => {
  test("501 legacy unreviewed child links never hide an accepted spouse in a whole-workspace summary", async () => {
    const t = convexTest(schema, modules);
    const { personId, spouse } = await t.run(async (ctx) => {
      const person = (given: string) => ctx.db.insert("persons", { ...base, name: { given, surname: "Synthetic" }, sex: "unknown", living: false, researchStatus: "basic" });
      const personId = await person("Center");
      for (let i = 0; i < 501; i++) await ctx.db.insert("relationships", { ...base, type: "ParentChild", person1: personId, person2: await person(`LegacyChild${i}`) });
      const spouse = await person("AcceptedSpouse");
      await ctx.db.insert("relationships", { ...base, type: "Couple", person1: personId, person2: spouse, reviewStatus: "accepted" });
      return { personId: String(personId), spouse: String(spouse) };
    });
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
    for (const call of [
      () => ok(t, "family_history_get_contexts", { items: [{ kind: "person", id: personId }] }).then(r => r.result.structuredContent.results[0].context),
      () => ok(t, "family_history_get_context", { kind: "person", id: personId }).then(r => r.result.structuredContent),
    ]) {
      const context = await call();
      expect(context.relatives).toContainEqual(expect.objectContaining({ personId: spouse, role: "spouse" }));
      // The unreviewed range filled, so the count says more may exist.
      expect(context.countsCapped).toContain("relationships");
    }
  }, 60_000);
});
