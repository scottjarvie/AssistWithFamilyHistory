import { FAMILY_HISTORY_CONTROL_TOOLS, FAMILY_HISTORY_DISCOVERY_TOOLS } from "../lib/mcp/catalog";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
/// <reference types="vite/client" />

import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from "jose";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { FAMILY_HISTORY_CANONICAL_TOOL_NAMES, FAMILY_HISTORY_SCOPES, FAMILY_HISTORY_TOOLS } from "../lib/mcp/catalog";
import { seedGrant } from "../lib/mcp/testSupport";
import { SITE_BRIEF } from "../lib/mcp/siteBrief";
import { assertConnectorContract } from "./lib/mcpConnector/contract";
import { QUEUE2_PULSE_TOOL } from "./lib/queue2Kit/contract";
import { hasEmbeddedImageMetadata } from "../lib/media/evidenceStandard";
import { AI_COPY_MAX_BYTES } from "./lib/mcpConnector/mediaRead";
import { proPassAccountHash } from "./lib/proPassAccess";
import { sendFeedbackTool } from "./lib/feedbackKit/feedbackMcp";
import { verifyFeedbackSignature } from "./lib/feedbackKit/contract";
import { createFamilyHistoryServer } from "./httpRoutes/mcp";
import type { ActionCtx } from "./_generated/server";
import sharp from "sharp";

const modules = import.meta.glob("./**/*.ts");
const RESOURCE = "https://family-history.example.test/mcp";
const ISSUER = "https://identity.example.test";
const SUBJECT = "user_mcp_transport_AAAAAAAAA";
const PROTOCOL_VERSION = "2026-07-28";
const CLIENT_ID = "synthetic-client";

/** Put an approved connection in place; every tool now requires one. */
async function approvedConnection(t: ReturnType<typeof convexTest>) {
  return await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER });
}

let privateKey: KeyLike;
let jwk: JsonWebKey;

function modernRequest(
  method: string,
  token?: string,
  params: Record<string, unknown> = {},
  name?: string,
): RequestInit {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": method,
      ...(name ? { "mcp-name": name } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: "family-history-synthetic-client", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  };
}

async function accessToken(clientId = "synthetic-client", audience = RESOURCE, subject = SUBJECT, scope = "family_history:read family_history:write") {
  return new SignJWT({ scope, client_id: clientId })
    .setProtectedHeader({ alg: "RS256", kid: "synthetic-key", typ: "at+jwt" })
    .setIssuer(ISSUER)
    .setSubject(subject)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

async function connectOfficialClient(t: ReturnType<typeof convexTest>, token: string) {
  const client = new Client(
    { name: "family-history-official-client-proof", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: PROTOCOL_VERSION } } },
  );
  await client.connect(new StreamableHTTPClientTransport(new URL(RESOURCE), {
    authProvider: { token: async () => token },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
      return t.fetch(new URL(request.url).pathname, { method: request.method, headers: request.headers, body });
    },
  }));
  return client;
}

function parseWire(body: string) {
  return JSON.parse(
    body.startsWith("event:") ? body.split("\n").find(line => line.startsWith("data: "))!.slice(6) : body,
  );
}

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: "synthetic-key", use: "sig", alg: "RS256" };
});

beforeEach(() => {
  vi.stubEnv("MCP_RESOURCE_URL", RESOURCE);
  vi.stubEnv("MCP_AUTH_SERVER_URL", ISSUER);
  vi.stubEnv("CLERK_SECRET_KEY", "");
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== `${ISSUER}/.well-known/jwks.json`) throw new Error(`Unexpected external fetch: ${url}`);
    return Response.json({ keys: [jwk] }, { headers: { "cache-control": "no-store" } });
  }));
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("stateless Family History MCP transport", () => {
  test("send_feedback uses the synced contract and signs the verified account's message", async () => {
    const t = convexTest(schema, modules);
    const grantId = await approvedConnection(t);
    const token = await accessToken();
    const secret = "synthetic-mcp-feedback-secret-at-least-32";
    const endpoint = "https://hub.example.test/api/feedback";
    vi.stubEnv("FEEDBACK_HUB_SHARED_SECRET", secret);
    vi.stubEnv("FEEDBACK_HUB_URL", endpoint);
    const originalFetch = fetch;
    const hub = vi.fn<typeof fetch>(async () => Response.json({ ticketNumber: "AWL-42" }));
    vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      String(input) === endpoint ? hub(input, init) : originalFetch(input, init));

    const call = async (name: string, args: object) =>
      (await (await t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: args }, name))).json()).result;
    const listed = (await (await t.fetch("/mcp", modernRequest("tools/list", token))).json()).result.tools;
    const tool = listed.find((entry: { name: string }) => entry.name === sendFeedbackTool.name);
    expect(tool.description).toBe(sendFeedbackTool.description);
    expect(tool.inputSchema).toEqual(sendFeedbackTool.inputSchema);
    const described = await call("family_history_describe_tools", { names: [sendFeedbackTool.name] });
    expect(described.structuredContent.tools).toMatchObject([{
      ...sendFeedbackTool,
      power: "family_history:research:write",
      writes: true,
      annotations: { openWorldHint: true, idempotentHint: false, readOnlyHint: false },
    }]);

    const message = { kind: "idea", message: "Improve synthetic feedback", replyEmail: "asked@example.test" };
    expect((await call(sendFeedbackTool.name, { ...message, sender: { subject: "user_other" } })).isError).toBe(true);
    expect(hub).not.toHaveBeenCalled();
    expect((await call(sendFeedbackTool.name, message)).structuredContent).toEqual({ ticketNumber: "AWL-42" });
    const [, request] = hub.mock.calls[0];
    const body = request?.body as string;
    const headers = new Headers(request?.headers);
    expect(JSON.parse(body)).toEqual({
      ...message,
      sourceProductId: "assist-with-family-history",
      sourceRouteKey: "mcp",
      submissionChannel: "mcp",
      submissionId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      sender: { provider: "clerk", subject: SUBJECT },
    });
    await expect(verifyFeedbackSignature(secret, body, headers.get("x-feedback-timestamp")!, headers.get("x-feedback-signature")!)).resolves.toBe(true);

    hub.mockRejectedValueOnce(new Error("synthetic private hub failure"));
    const failure = await call(sendFeedbackTool.name, message);
    expect(failure.structuredContent.error.recovery).toContain("support@assistwithlife.com");
    expect(JSON.stringify(failure)).not.toContain("synthetic private hub failure");

    await t.run(async ctx => {
      const id = ctx.db.normalizeId("mcpGrants", grantId)!;
      await ctx.db.patch(id, { status: "revoked" });
    });
    expect((await call(sendFeedbackTool.name, message)).structuredContent.error.code).toBe("GRANT_REVOKED");
    expect(hub).toHaveBeenCalledTimes(2);
  });

  test("a read-only grant cannot discover or call send_feedback", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, issuer: ISSUER, clientId: CLIENT_ID, scopes: ["family_history:context:read"] });
    const token = await accessToken();
    const listed = (await (await t.fetch("/mcp", modernRequest("tools/list", token))).json()).result.tools;
    expect(listed.map((tool: { name: string }) => tool.name)).not.toContain(sendFeedbackTool.name);
    const response = await t.fetch("/mcp", modernRequest("tools/call", token, {
      name: sendFeedbackTool.name,
      arguments: { kind: "general", message: "Synthetic feedback" },
    }, sendFeedbackTool.name));
    expect((await response.json()).result.structuredContent.error.code).toBe("SCOPE_NOT_GRANTED");
  });

  test("send_feedback refuses when revocation lands after the request resolved its grant", async () => {
    const runQuery = vi.fn().mockResolvedValue({ needsWrite: false, resolution: { state: "revoked" } });
    const ctx = { runQuery } as unknown as ActionCtx;
    const handler = createMcpHandler(() => createFamilyHistoryServer(
      ctx,
      { subject: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, scopes: [] },
      { state: "active", grant: {
        grantId: "old-grant", clientId: CLIENT_ID, issuer: ISSUER,
        scopes: ["family_history:research:write"], boundary: { kind: "whole_workspace" },
      } },
    ), { legacy: "stateless", responseMode: "json" });
    const response = await handler.fetch(new Request(RESOURCE, modernRequest("tools/call", undefined, {
      name: sendFeedbackTool.name,
      arguments: { kind: "general", message: "Synthetic feedback" },
    }, sendFeedbackTool.name)));
    expect((await response.json()).result.structuredContent.error.code).toBe("GRANT_REVOKED");
    expect(runQuery).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  test.each([PROTOCOL_VERSION, "2025-11-25"])("wire catalog budget and contract for %s", async version => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const token = await accessToken();
    const request = (method: string): RequestInit => version === PROTOCOL_VERSION
      ? modernRequest(method, token)
      : {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": version,
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
        };
    const response = await t.fetch("/mcp", request("tools/list"));
    expect(response.status).toBe(200);
    const raw = await response.text();
    // Two-tier discovery keeps the full list under 65 KB with all 43 canonical tools present.
    expect(Buffer.byteLength(raw)).toBeLessThan(65 * 1024);
    const { result } = parseWire(raw);
    const allowedKeys = ["tools", "nextCursor", "_meta", "instructions"];
    // The modern wire codec requires these standard result/cache fields.
    if (version === PROTOCOL_VERSION) allowedKeys.push("resultType", "ttlMs", "cacheScope");
    expect(Object.keys(result).filter(key => !allowedKeys.includes(key))).toEqual([]);
    const tools = result.tools as {
      name: string;
      description: string;
      annotations: Record<string, boolean>;
      inputSchema: Record<string, unknown> & { $defs?: Record<string, unknown> };
    }[];
    const treeTools = new Set(["family_history_import_tree_batch", "family_history_get_tree_import"]);
    const treeBytes = tools.filter(tool => treeTools.has(tool.name))
      .reduce((bytes, tool) => bytes + Buffer.byteLength(JSON.stringify(tool)) + 1, 0);
    expect(treeBytes).toBeLessThanOrEqual(2_700);
    expect(Buffer.byteLength(raw) - treeBytes).toBeLessThan(65 * 1024 - 2_000);
    const catalog: [string, boolean][] = [
      ["family_history_connection", true],
      ["family_history_limit_connection", false],
      ["family_history_list_tools", true],
      ["family_history_describe_tools", true],
      ["send_feedback", false],
      ["family_history_archive_record", false],
      ["family_history_archive_records_batch", false],
      ["family_history_lookup_records", true],
      ["family_history_get_brief", true],
      ["family_history_get_gap_radar", true],
      ["family_history_lookup_historical_place", true],
      ["family_history_get_playbooks", true],
      ["family_history_search", true],
      ["family_history_get_context", true],
      ["family_history_get_contexts", true],
      ["family_history_get_evidence", true],
      ["family_history_list_evidence", true],
      ["family_history_evidence_upload_control", false],
      ["family_history_attach_evidence", false],
      ["family_history_begin_evidence_upload", false],
      ["family_history_finish_evidence_upload", false],
      ["family_history_begin_evidence_uploads_batch", false],
      ["family_history_finish_evidence_uploads_batch", false],
      ["family_history_save_person", false],
      ["family_history_save_relationship", false],
      ["family_history_save_event", false],
      ["family_history_save_source_evidence", false],
      ["family_history_save_research_work", false],
      ["family_history_search_coverage", true],
      ["family_history_get_search_attempt", true],
      ["family_history_reserve_search", false],
      ["family_history_record_search", false],
      ["family_history_save_story_work", false],
      ["family_history_unpublish_story", false],
      ["family_history_save_records", false],
      ["family_history_import_tree_batch", false],
      ["family_history_get_tree_import", true],
      ["family_history_import_gedcom", false],
      ["family_history_add_source_content", false],
      ["family_history_add_source_contents_batch", false],
      ["family_history_save_complete_result", false],
      ["family_history_add_queue", false],
      ["family_history_withdraw_suggestion", false],
      ["queue_pulse", true],
      ["family_history_get_queue", true],
      ["family_history_update_queue_batch", false],
      ["family_history_update_queue", false],
    ];
    expect(tools.map(({ name, annotations }) => [name, annotations.readOnlyHint])).toEqual(catalog);

    const schemaDigests: Record<string, string> = {};
    for (const tool of tools) {
      expect(tool.description.length).toBeLessThanOrEqual(1_024);
      // Every tool must expose a top-level object schema (never bare oneOf) so generic MCP clients render its properties.
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.properties).toBeDefined();
      expect(tool.annotations).toEqual({
        readOnlyHint: catalog.find(([name]) => name === tool.name)?.[1],
        destructiveHint: false,
        idempotentHint: tool.name !== sendFeedbackTool.name,
        ...((tool.name === "family_history_lookup_historical_place" || tool.name === sendFeedbackTool.name) && { openWorldHint: true }),
        // The shared Queue 2.0 kit publishes its own closed-world annotation.
        ...(tool.name === QUEUE2_PULSE_TOOL.name && { openWorldHint: false }),
      });
      const { $defs, ...root } = tool.inputSchema;
      const expanded = JSON.stringify(root, (key, value) => {
        if (key === "$schema" || (key === "description" && typeof value === "string")) return undefined;
        if (value?.$ref) {
          expect(value.$ref).toMatch(/^#\/\$defs\/[a-z0-9]+$/);
          const definition = $defs?.[value.$ref.slice("#/$defs/".length)];
          expect(definition).toBeDefined();
          return definition;
        }
        return value;
      });
      if (!treeTools.has(tool.name)) schemaDigests[tool.name] = createHash("sha256").update(expanded).digest("hex");
    }
    // The largest write tools publish an outline; pin their full schemas from
    // family_history_describe_tools so every constraint stays fingerprinted.
    const outlined = tools.filter(tool => typeof tool.inputSchema.description === "string" && tool.inputSchema.description.startsWith("Outline:")).map(tool => tool.name);
    expect(outlined.sort()).toEqual(["family_history_add_source_content", "family_history_add_source_contents_batch",
      "family_history_begin_evidence_uploads_batch", "family_history_import_tree_batch", "family_history_lookup_records",
      "family_history_record_search", "family_history_reserve_search",
      "family_history_save_complete_result", "family_history_save_records", "family_history_save_research_work", "family_history_save_source_evidence",
      "family_history_search_coverage"]);
    for (let i = 0; i < outlined.length; i += 10) {
      const described = await t.fetch("/mcp", modernRequest("tools/call", token, { name: "family_history_describe_tools", arguments: { names: outlined.slice(i, i + 10) } }, "family_history_describe_tools"));
      for (const full of (await described.json()).result.structuredContent.tools as { name: string; inputSchema: Record<string, unknown> & { $defs?: Record<string, unknown> } }[]) {
        const { $defs, ...root } = full.inputSchema;
        const expanded = JSON.stringify(root, (key, value) => {
          if (key === "$schema" || (key === "description" && typeof value === "string")) return undefined;
          return value?.$ref ? $defs?.[value.$ref.slice("#/$defs/".length)] : value;
        });
        schemaDigests[full.name] = createHash("sha256").update(expanded).digest("hex");
      }
    }
    // Fingerprint of all pre-compaction inputs, excluding prose and expanding
    // local references. This pins required keys, enums, and every constraint.
    expect(createHash("sha256").update(JSON.stringify(schemaDigests)).digest("hex"))
      .toBe("86e77ddee045b57561ddde4ca01fcc6ecd6e0f53fa8a7d9de159dea17d0f90d1");

    const discover = await t.fetch("/mcp", request("server/discover"));
    expect(discover.status).toBe(200);
    const discovery = parseWire(await discover.text());
    if (version === PROTOCOL_VERSION) {
      expect(discovery.result).toMatchObject({ supportedVersions: [PROTOCOL_VERSION] });
      expect(discovery.result.tools).toBeUndefined();
    } else {
      expect(discovery).toMatchObject({ error: { code: -32601, message: "Method not found" } });
    }
  });

  test.each(["full", "limited", "pending", "paused", "revoked", "expired"] as const)(
    "initialize and tools/list satisfy the family connector contract in the %s state", async state => {
      const t = convexTest(schema, modules);
      const grantId = await seedGrant(t, {
        vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER,
        status: state === "pending" || state === "revoked" ? state : "active",
        expiresAt: state === "full" ? null : state === "expired" ? Date.now() - 1 : Date.now() + 10_000_000,
        ...(state === "limited" ? { scopes: ["family_history:context:read" as const], boundary: { kind: "selected_people" as const, personIds: ["synthetic-person"] } } : {}),
      });
      if (state === "paused" || state === "revoked") await t.run(async ctx => {
        const id = ctx.db.normalizeId("mcpGrants", grantId)!;
        await ctx.db.patch(id, state === "paused" ? { pausedAt: Date.now() } : { revokedAt: Date.now() });
      });
      const client = await connectOfficialClient(t, await accessToken());
      const text = client.getInstructions();
      const { tools } = await client.listTools();
      await client.close();
      const authorityMarkers = ["ACCESS.", "Only the person can give access back", "You can never widen", "Permanent deletion", "Living-person records", "reviewed, AI-allowed media", "rights that permit AI use", "media-review"];
      // send_feedback and queue_pulse are shared, unprefixed names on every Assist site.
      const crossSite = new Set([sendFeedbackTool.name, QUEUE2_PULSE_TOOL.name]);
      const productTools = tools.filter(tool => !crossSite.has(tool.name));
      assertConnectorContract(text ?? "", authorityMarkers, productTools, "family_history_");
      expect(tools.length - productTools.length).toBe(state === "full" ? 2 : 0);
      expect(text).toContain(`Actual connection: ${state === "full" || state === "limited" ? "active" : state}`);
      expect(tools.length).toBeGreaterThan(0);
      const descriptions = new Map([...FAMILY_HISTORY_TOOLS, ...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS].map(tool => [tool.name, tool.description]));
      for (const tool of tools) expect(tool.description).toBe(descriptions.get(tool.name));
    },
  );

  test("save_records accepts numeric claim confidence without requiring a legacy band", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const token = await accessToken();
    const personId = await t.run(ctx => ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT, name: { given: "Synthetic", surname: "Ancestor" },
      sex: "unknown", living: false, researchStatus: "basic", createdAt: 1, updatedAt: 1,
    }));
    const name = "family_history_save_records";
    const response = await t.fetch("/mcp", modernRequest("tools/call", token, {
      name, arguments: {
        operationId: "batch-numeric-confidence", summary: "Save a cited year",
        evidence: [{
          source: { mode: "create", createKey: "synthetic-register", type: "vital_record", title: "Synthetic register" },
          citation: { mode: "create", createKey: "synthetic-page", confidenceScore: 9 },
          facts: [{ personId, factKey: "synthetic-birth", factType: "birth", label: "Birth year", value: "1834",
            confidenceScore: 8, confidenceBasis: "The register records the year." }],
        }],
      },
    }, name));
    expect((await response.json()).result.isError).not.toBe(true);
    expect(await t.run(ctx => ctx.db.query("sourceFacts").unique())).toMatchObject({
      personId, confidenceScore: 8, confidenceBasis: "The register records the year.", status: "ai_accepted",
    });
  });

  test("site_brief matches public discovery for different accounts and grants", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const secondSubject = "user_site_brief_synthetic";
    await seedGrant(t, {
      vaultOwnerId: secondSubject, clientId: CLIENT_ID, issuer: ISSUER,
      scopes: ["family_history:context:read"],
    });
    const metadata = await t.fetch("/.well-known/oauth-protected-resource/mcp");
    const publicBrief = (await metadata.json())["x-assistwithfamilyhistory.site_brief"];
    expect(publicBrief).toBe(SITE_BRIEF);
    expect(Buffer.byteLength(JSON.stringify({ site_brief: publicBrief }))).toBeLessThan(1_500);

    for (const subject of [SUBJECT, secondSubject]) {
      const token = await accessToken(CLIENT_ID, RESOURCE, subject);
      const response = await t.fetch("/mcp", modernRequest("server/discover", token));
      expect(response.status).toBe(200);
      const { result } = await response.json();
      expect(result._meta["io.modelcontextprotocol/serverInfo"].description).toBe(publicBrief);
    }

    const version = "2025-11-25";
    const legacy = await t.fetch("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": version,
        authorization: `Bearer ${await accessToken()}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: version, capabilities: {}, clientInfo: { name: "synthetic-legacy", version: "1.0.0" } },
      }),
    });
    expect(legacy.status).toBe(200);
    expect(parseWire(await legacy.text()).result.serverInfo.description).toBe(publicBrief);
  });

  test("publishes protected-resource metadata and a real anonymous OAuth challenge", async () => {
    const t = convexTest(schema, modules);
    const metadata = await t.fetch("/.well-known/oauth-protected-resource/mcp");
    expect(metadata.status).toBe(200);
    await expect(metadata.json()).resolves.toMatchObject({
      resource: RESOURCE,
      resource_name: "Assist With Family History",
      authorization_servers: [ISSUER],
      bearer_methods_supported: ["header"],
      scopes_supported: ["openid", "email", "profile", "offline_access"],
    });

    const anonymous = await t.fetch("/mcp", modernRequest("tools/list"));
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://family-history.example.test/.well-known/oauth-protected-resource/mcp"',
    );
    await expect(anonymous.json()).resolves.toMatchObject({ error: "invalid_token" });
  });

  describe("browser-origin clients can read the OAuth challenge", () => {
    const BROWSER_ORIGINS = ["https://claude.ai", "https://chatgpt.com", "https://assistwithfamilyhistory.com"];

    function exposed(response: Response) {
      return (response.headers.get("access-control-expose-headers") ?? "")
        .split(",").map((name) => name.trim().toLowerCase());
    }

    test.each(BROWSER_ORIGINS)("preflight and the anonymous POST challenge agree for %s", async (origin) => {
      const t = convexTest(schema, modules);
      const preflight = await t.fetch("/mcp", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization,content-type,mcp-protocol-version,mcp-method,mcp-name",
        },
      });
      expect(preflight.status).toBe(204);
      const allowedOrigin = preflight.headers.get("access-control-allow-origin");
      expect(allowedOrigin === "*" || allowedOrigin === origin).toBe(true);
      expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
      for (const header of ["authorization", "content-type", "mcp-protocol-version", "mcp-method", "mcp-name"]) {
        expect(preflight.headers.get("access-control-allow-headers")).toContain(header);
      }

      const init = modernRequest("initialize");
      const anonymous = await t.fetch("/mcp", { ...init, headers: { ...(init.headers as Record<string, string>), origin } });
      expect(anonymous.status).toBe(401);
      expect(anonymous.headers.get("access-control-allow-origin")).toBe(allowedOrigin);
      expect(exposed(anonymous)).toContain("www-authenticate");
      expect(anonymous.headers.get("www-authenticate")).toContain(
        'resource_metadata="https://family-history.example.test/.well-known/oauth-protected-resource/mcp"',
      );
      await expect(anonymous.json()).resolves.toMatchObject({ error: "invalid_token" });
    });

    test("an invalid bearer challenge and an authenticated response carry the same browser policy", async () => {
      const t = convexTest(schema, modules);
      const origin = "https://claude.ai";
      const invalid = await t.fetch("/mcp", {
        ...modernRequest("tools/list", "not-a-jwt"),
        headers: { ...(modernRequest("tools/list", "not-a-jwt").headers as Record<string, string>), origin },
      });
      expect(invalid.status).toBe(401);
      expect(invalid.headers.get("access-control-allow-origin")).toBe("*");
      expect(exposed(invalid)).toContain("www-authenticate");

      const token = await accessToken();
      const listed = await t.fetch("/mcp", {
        ...modernRequest("tools/list", token),
        headers: { ...(modernRequest("tools/list", token).headers as Record<string, string>), origin },
      });
      expect(listed.headers.get("access-control-allow-origin")).toBe("*");
      expect(exposed(listed)).toContain("www-authenticate");
    });

    test("the metadata preflight shares the browser policy", async () => {
      const t = convexTest(schema, modules);
      const metadataPreflight = await t.fetch("/.well-known/oauth-protected-resource/mcp", { method: "OPTIONS", headers: { origin: "https://claude.ai" } });
      expect(metadataPreflight.status).toBe(204);
      expect(exposed(metadataPreflight)).toContain("www-authenticate");
    });
  });

  test("publishes the same protected-resource metadata at the root compatibility path", async () => {
    const t = convexTest(schema, modules);
    const canonical = await t.fetch("/.well-known/oauth-protected-resource/mcp");
    const compatibility = await t.fetch("/.well-known/oauth-protected-resource");

    expect(compatibility.status).toBe(200);
    expect(compatibility.headers.get("location")).toBeNull();
    expect(await compatibility.json()).toEqual(await canonical.json());
  });

  /**
   * Standard OIDC/OAuth identity scopes are advertised in RFC 9728
   * `scopes_supported` so OAuth clients (including ChatGPT/Codex) discover
   * `openid`, `profile`, `email`, and `offline_access`.
   *
   * The product scope vocabulary (`family_history:*`) stays under the
   * vendor-prefixed key and must NEVER appear in `scopes_supported`, because
   * Clerk cannot issue product scopes and would refuse the request with
   * `invalid_scope` before consent.
   */
  describe("the product scope vocabulary is discoverable without instructing a client", () => {
    test("publishes the seven enforced permissions under the vendor-prefixed key", async () => {
      const t = convexTest(schema, modules);
      const metadata = await t.fetch("/.well-known/oauth-protected-resource/mcp");
      const document = (await metadata.json()) as Record<string, unknown>;

      const published = document["x-assistwithfamilyhistory.productScopes"];
      expect(published).toEqual([...FAMILY_HISTORY_SCOPES]);
      expect(published).toHaveLength(FAMILY_HISTORY_SCOPES.length);
      // Nothing outside the ceiling may be published, ever. A published scope
      // with no tool and no code path is a promise the server cannot keep.
      for (const scope of published as string[]) {
        expect(scope.startsWith("family_history:")).toBe(true);
      }
    });

    test("advertises standard OIDC scopes_supported and never leaks product scopes into it", async () => {
      const t = convexTest(schema, modules);
      const metadata = await t.fetch("/.well-known/oauth-protected-resource/mcp");
      const document = (await metadata.json()) as Record<string, unknown>;

      expect(document.scopes_supported).toEqual(["openid", "email", "profile", "offline_access"]);
      for (const scope of document.scopes_supported as string[]) {
        expect(scope.startsWith("family_history:")).toBe(false);
      }
      // Nor under any non-standard spelling a future edit might reach for.
      expect(Object.keys(document)).not.toContain("scope");
      expect(Object.keys(document)).not.toContain("scopes");
    });
  });

  /**
   * The audience posture, pinned by test so it stays a decision rather than an
   * accident. `aud` is validated when present and accepted when absent; the
   * reasoning lives beside the check in `convex/httpRoutes/mcp.ts`.
   */
  describe("audience posture: validated when present, accepted when absent", () => {
    async function tokenWithAudience(audience: string | undefined) {
      const jwt = new SignJWT({ client_id: CLIENT_ID })
        .setProtectedHeader({ alg: "RS256", kid: "synthetic-key", typ: "at+jwt" })
        .setIssuer(ISSUER)
        .setSubject(SUBJECT)
        .setIssuedAt()
        .setExpirationTime("5m");
      if (audience !== undefined) jwt.setAudience(audience);
      return jwt.sign(privateKey);
    }

    test("a token whose audience names this resource is accepted", async () => {
      const t = convexTest(schema, modules);
      await approvedConnection(t);
      const response = await t.fetch("/mcp", modernRequest("tools/list", await tokenWithAudience(RESOURCE)));
      expect(response.status).toBe(200);
      expect((await response.json()).error).toBeUndefined();
    });

    test("a token minted for a different resource is refused", async () => {
      const t = convexTest(schema, modules);
      await approvedConnection(t);
      const response = await t.fetch(
        "/mcp",
        modernRequest("tools/list", await tokenWithAudience("https://some-other-assist-product.example.test/mcp")),
      );
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toMatchObject({ error: "invalid_token" });
    });

    test("a token with no audience claim at all is accepted, because the issuer pin and the grant carry it", async () => {
      const t = convexTest(schema, modules);
      await approvedConnection(t);
      const response = await t.fetch("/mcp", modernRequest("tools/list", await tokenWithAudience(undefined)));
      expect(response.status).toBe(200);
      expect((await response.json()).error).toBeUndefined();
    });

    test("an audience-less token from another issuer is still refused", async () => {
      const t = convexTest(schema, modules);
      await approvedConnection(t);
      const foreign = await new SignJWT({ client_id: CLIENT_ID })
        .setProtectedHeader({ alg: "RS256", kid: "synthetic-key", typ: "at+jwt" })
        .setIssuer("https://identity.some-other-product.example.test")
        .setSubject(SUBJECT)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
      const response = await t.fetch("/mcp", modernRequest("tools/list", foreign));
      expect(response.status).toBe(401);
    });
  });

  test("normalizes only the retired production resource and issuer hosts", async () => {
    vi.stubEnv("MCP_RESOURCE_URL", "https://discovertheirstories.com/mcp");
    vi.stubEnv("MCP_AUTH_SERVER_URL", "https://clerk.discovertheirstories.com");
    const t = convexTest(schema, modules);

    const metadata = await t.fetch("/.well-known/oauth-protected-resource/mcp");
    await expect(metadata.json()).resolves.toMatchObject({
      resource: "https://assistwithfamilyhistory.com/mcp",
      authorization_servers: ["https://clerk.assistwithfamilyhistory.com"],
    });
  });

  test("an authenticated modern client lists the complete bounded tool catalog without a session", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const response = await t.fetch("/mcp", modernRequest("tools/list", await accessToken()));
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();
    const payload = await response.json();
    expect(payload.error).toBeUndefined();
    expect(payload.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(
      [...FAMILY_HISTORY_CANONICAL_TOOL_NAMES, ...FAMILY_HISTORY_CONTROL_TOOLS.map(t => t.name), ...FAMILY_HISTORY_DISCOVERY_TOOLS.map(t => t.name)].sort(),
    );
    for (const tool of payload.result.tools) {
      expect(tool.inputSchema?.properties?.ownerId).toBeUndefined();
      expect(tool.inputSchema?.properties?.vaultOwnerId).toBeUndefined();
    }
  });

  test("single-record write tools publish one object with every field, not an allOf a client flattens away", async () => {
    // Claude rendered the old `allOf: [{operationId}, oneOf[...]]` shape as
    // `{operationId}` alone, so the AI never saw `mode`, `name` or `personId`.
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const response = await t.fetch("/mcp", modernRequest("tools/list", await accessToken()));
    type PublishedSchema = {
      type?: string;
      allOf?: unknown;
      additionalProperties?: unknown;
      required?: string[];
      properties: Record<string, { enum?: string[] }>;
    };
    const tools = (await response.json()).result.tools as Array<{ name: string; inputSchema: PublishedSchema }>;
    const byName = new Map(tools.map((tool) => [tool.name, tool.inputSchema]));
    const expected: Record<string, string[]> = {
      family_history_save_person: ["operationId", "mode", "createKey", "personId", "expectedUpdatedAt", "name", "sex", "living"],
      family_history_save_relationship: ["operationId", "mode", "createKey", "relationshipId", "type", "person1", "person2"],
      family_history_save_event: ["operationId", "mode", "createKey", "eventId", "type", "personRoles"],
      family_history_save_source_evidence: ["operationId", "source", "citation", "facts"],
      family_history_save_research_work: ["operationId", "task", "finding"],
      family_history_save_story_work: ["operationId", "mode", "createKey", "storyId", "title", "content"],
    };
    for (const [name, keys] of Object.entries(expected)) {
      const inputSchema = byName.get(name)!;
      expect(inputSchema, name).toBeDefined();
      expect(inputSchema.type, name).toBe("object");
      expect(inputSchema.allOf, name).toBeUndefined();
      expect(inputSchema.additionalProperties, name).toBe(false);
      expect(inputSchema.required, name).toContain("operationId");
      for (const key of keys) expect(Object.keys(inputSchema.properties), `${name}.${key}`).toContain(key);
    }
    expect(byName.get("family_history_save_person")!.properties.mode.enum).toEqual(["create", "update"]);
  });

  test("the object envelope still enforces each mode's own rules on the server", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const call = async (args: Record<string, unknown>) => {
      const response = await t.fetch("/mcp", modernRequest("tools/call", await accessToken(), {
        name: "family_history_save_person",
        arguments: args,
      }, "family_history_save_person"));
      return (await response.json());
    };
    const refusedOutcome = (payload: { error?: unknown; result?: { isError?: boolean } }) => payload.error !== undefined || payload.result?.isError === true;
    // A create without the create-only required name and sex.
    expect(refusedOutcome(await call({ operationId: "envelope-missing", mode: "create", createKey: "person:envelope:missing", living: false }))).toBe(true);
    // An update field on a create.
    expect(refusedOutcome(await call({ operationId: "envelope-mixed", mode: "create", createKey: "person:envelope:mixed", name: { given: "A", surname: "B" }, sex: "unknown", living: false, personId: "abc", expectedUpdatedAt: 1 }))).toBe(true);
    // An unknown key.
    expect(refusedOutcome(await call({ operationId: "envelope-unknown", mode: "create", createKey: "person:envelope:unknown", name: { given: "A", surname: "B" }, sex: "unknown", living: false, species: "x" }))).toBe(true);
    const ok = await call({ operationId: "envelope-valid", mode: "create", createKey: "person:envelope:valid", name: { given: "Envelope", surname: "Valid" }, sex: "unknown", living: false });
    expect(refusedOutcome(ok)).toBe(false);
  });

  test("the official v2 MCP client negotiates, lists tools, and saves through the stateless handler", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const client = await connectOfficialClient(t, await accessToken());
    const catalog = await client.listTools();
    expect(catalog.tools.map((tool) => tool.name).sort()).toEqual([...FAMILY_HISTORY_CANONICAL_TOOL_NAMES, ...FAMILY_HISTORY_CONTROL_TOOLS.map(t => t.name), ...FAMILY_HISTORY_DISCOVERY_TOOLS.map(t => t.name)].sort());
    const result = await client.callTool({
      name: "save_person",
      arguments: {
        operationId: "official-client-save-person",
        mode: "create",
        createKey: "person:official-client:synthetic",
        name: { given: "Official", surname: "Client" },
        sex: "unknown",
        living: false,
      },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ person: { created: true } });
    await client.close();
  });

  test("gap radar transport caps UTF-8 output, withholds living data, and honors selected people", async () => {
    const t = convexTest(schema, modules);
    const [deceased, living, hidden] = await t.run(async ctx => {
      const person = (name: string, living: boolean) => ctx.db.insert("persons", {
        vaultOwnerId: SUBJECT, name: { given: name, surname: "Synthetic" },
        sex: "unknown", living, researchStatus: "basic", createdAt: 1, updatedAt: 1,
        proofLevel: "harvested", spellingVariants: Array.from({ length: 12 }, () => ({ variant: "É𠮷".repeat(250), note: "LIVING-RELATIVE-NOTE" })),
      });
      const deceased = await person("Allowed person", false);
      const living = await person("Living name withheld", true);
      const hidden = await person("Outside selection", false);
      for (const [searchedTarget, retryAfter] of [["Expired research", "2000-01-01"], ["LIVING-RELATIVE-TARGET", undefined]]) {
        await ctx.db.insert("researchLog", {
          vaultOwnerId: SUBJECT, entityType: "person", entityId: deceased, activityType: "other", status: "done",
          summary: "Synthetic negative search",
          negativeSearch: { searchedTarget: searchedTarget!, queryUsed: "LIVING-RELATIVE-QUERY", resultKind: "not_found", retryAfter },
          createdAt: 1, updatedAt: 1,
        });
      }
      return [deceased, living, hidden];
    });
    await approvedConnection(t);
    const restrictedClientId = "radar-restricted";
    await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: restrictedClientId, issuer: ISSUER,
      boundary: { kind: "selected_people", personIds: [String(deceased), String(living)] } });
    const whole = await connectOfficialClient(t, await accessToken());
    const selected = await connectOfficialClient(t, await accessToken(restrictedClientId));
    try {
      const name = "family_history_get_gap_radar";
      const radar = await whole.callTool({ name, arguments: { personId: deceased, limit: 10 } });
      expect(radar.structuredContent).toMatchObject({
        schema: "family-history-gap-radar@1", subject: { id: deceased, living: false },
        facets: { birth: "missing" }, activeDeadEnds: [{ resultKind: "not_found" }],
      });
      const radarJson = JSON.stringify(radar.structuredContent);
      expect(radarJson).not.toContain("LIVING-RELATIVE-NOTE");
      expect(radarJson).not.toContain("LIVING-RELATIVE-TARGET");
      expect(radarJson).not.toContain("LIVING-RELATIVE-QUERY");
      expect(new TextEncoder().encode(radarJson).byteLength).toBeLessThanOrEqual(2_048);
      const privateRadar = await selected.callTool({ name, arguments: { personId: living } });
      expect(privateRadar.structuredContent).toMatchObject({ subject: { id: living, redacted: true }, spellingVariants: [], activeDeadEnds: [] });
      expect(JSON.stringify(privateRadar.structuredContent)).not.toContain("Living name withheld");
      const outside = await selected.callTool({ name, arguments: { personId: hidden } });
      expect(outside.structuredContent).toMatchObject({ error: { code: "OUTSIDE_GRANT_BOUNDARY" } });
      const overview = await selected.callTool({ name, arguments: {} });
      expect(overview.structuredContent).toMatchObject({ subject: { kind: "selected_people" }, priorities: [{ id: deceased }] });
      expect(JSON.stringify(overview.structuredContent)).not.toContain("Outside selection");
    } finally {
      await Promise.all([whole.close(), selected.close()]);
    }
  });

  test("tree import discovery, dry run, combined limit and resume work through the official client", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const client = await connectOfficialClient(t, await accessToken());
    try {
      const batch = "family_history_import_tree_batch";
      const progress = "family_history_get_tree_import";
      const tools = await client.listTools();
      expect(tools.tools.find(tool => tool.name === batch)?.inputSchema).toMatchObject({
        type: "object", properties: { people: { maxItems: 500 }, relationships: { maxItems: 500 } },
      });
      const input = {
        importKey: "synthetic-transport", batchIndex: 0, cursor: "after-transport",
        people: [{ fsId: "test-client", name: { given: "Synthetic", surname: "Client" } }],
      };
      const preview = await client.callTool({ name: batch, arguments: { ...input, dryRun: true } });
      expect(preview.structuredContent).toMatchObject({ dryRun: true, results: [{ status: "created" }] });
      expect(await t.run(ctx => ctx.db.query("treeImports").collect())).toEqual([]);

      const invalid = await client.callTool({ name: batch, arguments: {
        ...input, people: Array(500).fill(input.people[0]),
        relationships: [{ fsId: "edge", type: "Couple", person1FsId: "TEST-A", person2FsId: "TEST-B" }],
      } });
      expect(invalid.isError).toBe(true);

      const saved = await client.callTool({ name: batch, arguments: input });
      expect(saved.structuredContent).toMatchObject({ nextBatchIndex: 1, results: [{ status: "created" }] });
      const cursor = await client.callTool({ name: progress, arguments: { importKey: input.importKey } });
      expect(cursor.structuredContent).toMatchObject({ nextBatchIndex: 1, cursor: input.cursor, pendingRowsApplied: 0 });
      const replay = await client.callTool({ name: batch, arguments: input });
      expect(replay.structuredContent).toMatchObject({ replayed: true, results: [{ status: "created" }] });
      const conflict = await client.callTool({ name: batch, arguments: { ...input, cursor: "different-cursor" } });
      expect(conflict.structuredContent).toMatchObject({ error: { code: "IDEMPOTENCY_CONFLICT" } });
      expect(await t.run(ctx => ctx.db.query("persons").collect())).toEqual([
        expect.objectContaining({ fsId: "TEST-CLIENT", livingStatusUnknown: true }),
      ]);
    } finally {
      await client.close();
    }
  });

  test("an authenticated modern client writes a canonical person without supplying tenant identity", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const response = await t.fetch("/mcp", modernRequest("tools/call", await accessToken(), {
      name: "save_person",
      arguments: {
        operationId: "transport-save-person",
        mode: "create",
        createKey: "person:transport:synthetic",
        name: { given: "Transport", surname: "Proof" },
        sex: "unknown",
        living: false,
        researchStatus: "basic",
        tags: ["synthetic-mcp-proof"],
      },
    }, "save_person"));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.error).toBeUndefined();
    expect(payload.result.isError).not.toBe(true);
    const saved = JSON.parse(payload.result.content[0].text);
    expect(saved).toMatchObject({ deduplicated: false, person: { created: true } });

    const briefResponse = await t.fetch("/mcp", modernRequest("tools/call", await accessToken(), {
      name: "get_family_history_brief",
      arguments: {},
    }, "get_family_history_brief"));
    const briefPayload = await briefResponse.json();
    const brief = JSON.parse(briefPayload.result.content[0].text);
    expect(brief.recentPeople).toEqual([
      expect.objectContaining({ name: "Transport Proof", living: false }),
    ]);
  });

  test("the OAuth chosen-AI identity claims Queue work and the normal product read sees it", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const created = await t.withIdentity({ subject: SUBJECT }).mutation(api.queue.createQueueItem, {
      vaultOwnerId: SUBJECT,
      directive: "Review the synthetic census clue and preserve a sourced finding.",
      chosenAiId: "oauth-chosen-ai",
      idempotencyKey: "transport-queue-create",
    });
    expect(created.item).toMatchObject({ state: "waiting_for_your_ai", condition: "ready", version: 1 });

    const listResponse = await t.fetch("/mcp", modernRequest("tools/call", await accessToken(), {
      name: "get_queue",
      arguments: { action: "list", state: "waiting_for_your_ai", limit: 10 },
    }, "get_queue"));
    const listPayload = await listResponse.json();
    const list = JSON.parse(listPayload.result.content[0].text);
    expect(list.page).toEqual([
      expect.objectContaining({ _id: created.item._id, state: "waiting_for_your_ai" }),
    ]);

    const claimResponse = await t.fetch("/mcp", modernRequest("tools/call", await accessToken(), {
      name: "update_queue",
      arguments: {
        action: "claim",
        operationId: "transport-queue-claim",
        queueItemId: created.item._id,
        expectedVersion: 1,
        leaseMs: 120_000,
        nextStep: "Read the attached person and source context.",
      },
    }, "update_queue"));
    const claimPayload = await claimResponse.json();
    expect(claimPayload.result.isError).not.toBe(true);

    const productRead = await t.withIdentity({ subject: SUBJECT }).action(api.queue.getQueueItem, {
      vaultOwnerId: SUBJECT,
      queueItemId: created.item._id,
      activityPagination: { numItems: 20, cursor: null },
    });
    expect(productRead?.item).toMatchObject({ state: "working", condition: "active", version: 2 });
    expect(productRead?.activity.page.some((entry) => entry.eventType === "claimed")).toBe(true);
  });

  test("rejects a signed Clerk session-shaped JWT instead of treating it as chosen-AI authority", async () => {
    const token = await new SignJWT({ sid: "session_synthetic" })
      .setProtectedHeader({ alg: "RS256", kid: "synthetic-key", typ: "JWT" })
      .setIssuer(ISSUER)
      .setSubject(SUBJECT)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    const t = convexTest(schema, modules);
    const response = await t.fetch("/mcp", modernRequest("tools/list", token));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_token" });
  });

  test("rejects an access-token JWT without Clerk's OAuth client identifier", async () => {
    const token = await new SignJWT({ scope: "family_history:read" })
      .setProtectedHeader({ alg: "RS256", kid: "synthetic-key", typ: "at+jwt" })
      .setIssuer(ISSUER)
      .setSubject(SUBJECT)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    const t = convexTest(schema, modules);
    const response = await t.fetch("/mcp", modernRequest("tools/list", token));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_token" });
  });
});

test("selected-person search and its alias keep coverage independent of hidden rows", async () => {
  const t = convexTest(schema, modules);
  const person = {
    vaultOwnerId: SUBJECT, name: { given: "Synthetic", surname: "Selected" },
    sex: "unknown" as const, living: false, researchStatus: "basic" as const, createdAt: 1, updatedAt: 1,
  };
  const personId = await t.run(async ctx => {
    await ctx.db.insert("persons", { ...person, vaultOwnerId: "user_other_synthetic" });
    await ctx.db.insert("persons", { ...person, archivedAt: 1 });
    return ctx.db.insert("persons", person);
  });
  await seedGrant(t, {
    vaultOwnerId: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER,
    boundary: { kind: "selected_people", personIds: [personId] },
  });
  const token = await accessToken();
  const search = async (name: string, args: { query: string; kinds: string[]; limit?: number }) => {
    const response = await t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: args }, name));
    const body = await response.json();
    expect(body.error).toBeUndefined();
    expect(body.result.isError).not.toBe(true);
    return body.result.structuredContent;
  };
  const kinds = ["source", "person"];
  const canonical = "family_history_search";
  const alias = "search_family_history";
  const allowed = await search(canonical, { query: "Synthetic", kinds });
  const hidden = await search(canonical, { query: "Hidden", kinds });
  expect(allowed).toMatchObject({
    results: [{ kind: "person", id: personId, name: "Synthetic Selected" }],
    coverage: { status: "unavailable" }, truncated: false,
  });
  expect(hidden).toMatchObject({ results: [], coverage: { status: "unavailable" }, truncated: false });
  await t.run(async ctx => {
    for (let i = 0; i < 251; i++) {
      await ctx.db.insert("persons", { ...person, name: { given: "Synthetic", surname: "Hidden" } });
    }
    await ctx.db.insert("sources", { vaultOwnerId: SUBJECT, type: "census", title: "Synthetic Hidden", createdAt: 1, updatedAt: 1 });
  });
  expect(await search(alias, { query: "Synthetic", kinds })).toEqual(allowed);
  expect(await search(alias, { query: "Hidden", kinds })).toEqual(hidden);
  expect(await search(alias, { query: "Synthetic", kinds: ["source"] })).toMatchObject({
    results: [], coverage: { status: "unavailable" }, truncated: false,
  });
  // One allowed match fills a one-row page exactly: nothing more exists, and hidden rows change nothing.
  expect(await search(alias, { query: "Synthetic", kinds, limit: 1 })).toMatchObject({
    results: [{ id: personId }], coverage: { status: "unavailable" }, truncated: false, nextCursor: null, totalCount: 1,
  });
});

test("MCP model reports are optional, per call, and visible only as admin display data", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const token = await accessToken();
  const tool = "family_history_save_person";
  const save = async (operationId: string, meta?: Record<string, unknown>, header?: string) => {
    const request = modernRequest("tools/call", token, {
      name: tool,
      arguments: { operationId, mode: "create", createKey: operationId, name: { given: "Synthetic", surname: "Fixture" }, sex: "unknown", living: false },
    }, tool);
    const body = JSON.parse(request.body as string);
    Object.assign(body.params._meta, meta);
    const headers = new Headers(request.headers);
    if (header) headers.set("x-ai-model", header);
    const response = await t.fetch("/mcp", { ...request, headers, body: JSON.stringify(body) });
    const { result } = await response.json();
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.structuredContent;
  };

  expect(await save("model-report-1", { model: "Claude Opus 5.5" }, "gpt-6.2-sol")).toMatchObject({ deduplicated: false });
  expect(await save("model-report-1", { model: "Gemini 4 Neon" })).toMatchObject({ deduplicated: true });
  await save("model-report-2", { model: "Bearer secret" }, "gpt-6.2-sol");
  await save("model-report-3", { model: "https://identity.example.test" });
  const rows = await t.run((ctx) => ctx.db.query("agentActivity").collect());
  expect(rows.map((row) => [row.requestId, row.reportedModel])).toEqual([
    ["model-report-1", "Claude Opus 5.5"],
    ["model-report-2", "gpt-6.2-sol"],
    ["model-report-3", undefined],
  ]);

  const priorIssuer = process.env.CLERK_JWT_ISSUER_DOMAIN;
  const priorAllowlist = process.env.TRUST_BOUNDARY_SUPER_ADMIN_IDS;
  try {
    vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", ISSUER);
    vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", SUBJECT);
    const admin = t.withIdentity({ subject: SUBJECT, issuer: ISSUER });
    const ai = await admin.query(api.adminCommandCenter.ai, {});
    expect(ai.reportedModels).toEqual([{ label: "Claude Opus 5.5", reports: 1 }, { label: "gpt-6.2-sol", reports: 1 }]);
    expect(JSON.stringify(await admin.query(api.adminCommandCenter.overview, {}))).not.toContain("Claude Opus");
  } finally {
    vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", priorIssuer);
    vi.stubEnv("TRUST_BOUNDARY_SUPER_ADMIN_IDS", priorAllowlist);
  }
  const listResponse = await t.fetch("/mcp", modernRequest("tools/list", token));
  expect(await listResponse.text()).not.toContain("reportedModel");
});

test("all 14 hidden compatibility names still run canonical tools and record their use", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const token = await accessToken();
  const used: string[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: args }, name));
    const body = await response.json();
    expect(body.error, name).toBeUndefined();
    expect(body.result.isError, name).not.toBe(true);
    used.push(name);
    return body.result.structuredContent;
  };
  const person = (prefix: string) => ({ mode: "create", createKey: `legacy-${prefix}`, name: { given: prefix, surname: "Synthetic" }, sex: "unknown", living: false });
  const saved = await call("save_person", { operationId: "alias-person-operation", ...person("Legacy") });
  const person1 = saved.person.id;
  const person2 = (await call("save_person", { operationId: "alias-second-person", ...person("Related") })).person.id;
  await call("get_family_history_brief");
  expect(await call("search_family_history", { query: "Legacy", kinds: ["person"] })).toMatchObject({
    results: [{ kind: "person", id: person1 }],
    coverage: { visitedKinds: [{ kind: "person", source: "recent_window" }] },
  });
  expect((await call("get_family_history_context", { kind: "person", id: person1 })).person._id).toBe(person1);
  await call("save_relationship", { operationId: "alias-relationship", mode: "create", createKey: "legacy-relationship", type: "Couple", person1, person2 });
  await call("save_event", { operationId: "alias-event", mode: "create", createKey: "legacy-event", type: "census", personRoles: [{ personId: person1, role: "primary" }] });
  await call("save_source_evidence", { operationId: "alias-source", source: { mode: "create", createKey: "legacy-source", type: "census", title: "Synthetic census" }, citation: { mode: "create", createKey: "legacy-citation", confidence: "high" } });
  await call("save_research_work", { operationId: "alias-research", task: { mode: "create", createKey: "legacy-task", personId: person1, type: "record_search", title: "Synthetic task" } });
  await call("save_story_work", { operationId: "alias-story", mode: "create", createKey: "legacy-story", personId: person1, type: "biography", title: "Synthetic draft", content: "A draft." });
  await call("save_complete_result", { operationId: "alias-complete", summary: "Synthetic research pass", person: person("Complete") });
  const suggestion = (await call("add_queue", { operationId: "alias-suggestion", addedBy: "ai_suggestion", directive: "Find another source", reason: "One is missing" })).item;
  await call("withdraw_suggestion", { operationId: "alias-withdraw", expectedVersion: 1, queueItemId: suggestion._id });
  const requested = (await call("add_queue", { operationId: "alias-requested", addedBy: "ai_on_request", directive: "Look for a source" })).item;
  await call("get_queue", { action: "list" });
  await call("update_queue", { action: "request_user_action", operationId: "alias-update", expectedVersion: 1, queueItemId: requested._id, requiredAction: "Which source?" });

  const aliases = FAMILY_HISTORY_TOOLS.flatMap(tool => tool.alias ? [tool.alias] : []);
  expect(aliases).toHaveLength(14);
  expect(new Set(used)).toEqual(new Set(aliases));
  // Successful read aliases record usage in a scheduled job, off the request path.
  await vi.waitFor(async () => {
    const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter(job => job.name.includes("recordGrantActivity") && job.state.kind !== "success")).toEqual([]);
  }, { timeout: 10_000, interval: 25 });
  const activity = await t.run(ctx => ctx.db.query("agentActivity").collect());
  expect(new Set(activity.filter(row => row.detail === "Compatibility alias called.").map(row => row.scope))).toEqual(new Set(aliases));
});

/**
 * Malformed JSON-RPC envelopes.
 *
 * There was no coverage here at all, which meant the difference between "your
 * message was broken" and "your permission was refused" was untested — and
 * those two answers send a client in opposite directions. A client told 401
 * retries authorization forever; a client told 400 fixes its message.
 *
 * These lock in three things for every case: it is a 4xx, it is **not** a 401,
 * and it is a well-formed JSON-RPC error rather than a crash.
 */
describe("a malformed envelope gets a straight answer, not an auth challenge", () => {
  /**
   * Bypasses `modernRequest` on purpose: the point is to send bad bytes.
   *
   * No `mcp-protocol-version` header, deliberately — this is what an ordinary
   * HTTP client or a half-implemented one actually sends, and it is the path
   * where a wrong `Accept` is still caught at the transport layer.
   */
  function rawRequest(body: string, token: string, accept = "application/json, text/event-stream"): RequestInit {
    return {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept,
        authorization: `Bearer ${token}`,
      },
      body,
    };
  }

  test("body that is not JSON returns 400 with JSON-RPC parse error -32700", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const response = await t.fetch("/mcp", rawRequest("{ this is not json", await accessToken()));

    expect(response.status).toBe(400);
    expect(response.status).not.toBe(401);
    const payload = await response.json();
    expect(payload).toMatchObject({ jsonrpc: "2.0", error: { code: -32700 } });
    expect(payload.error.message).toMatch(/parse error/i);
    // A parse failure must never be dressed up as an authorization problem.
    expect(response.headers.get("www-authenticate")).toBeNull();
  });

  test("a JSON body with no method returns 400 with invalid-request -32600", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const response = await t.fetch(
      "/mcp",
      rawRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, params: {} }), await accessToken()),
    );

    expect(response.status).toBe(400);
    expect(response.status).not.toBe(401);
    await expect(response.json()).resolves.toMatchObject({ jsonrpc: "2.0", error: { code: -32600 } });
    expect(response.headers.get("www-authenticate")).toBeNull();
  });

  test("a body missing its jsonrpc version returns 400 and echoes the id back", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const response = await t.fetch(
      "/mcp",
      rawRequest(JSON.stringify({ id: 7, method: "tools/list" }), await accessToken()),
    );

    expect(response.status).toBe(400);
    // Echoing the id is what lets a client match the error to the call it made.
    await expect(response.json()).resolves.toMatchObject({ error: { code: -32600 }, id: 7 });
  });

  test("an Accept header that does not include both media types returns 406, not 401", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const response = await t.fetch(
      "/mcp",
      rawRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }), await accessToken(), "text/html"),
    );

    expect(response.status).toBe(406);
    expect(response.status).not.toBe(401);
    const payload = await response.json();
    expect(payload.error.message).toMatch(/application\/json and text\/event-stream/);
    expect(response.headers.get("www-authenticate")).toBeNull();
  });

  test("a broken body with no bearer at all is still a 401 — authorization is checked first", async () => {
    const t = convexTest(schema, modules);
    const response = await t.fetch("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: "{ this is not json",
    });

    // Deliberate ordering, asserted so nobody "fixes" it later: an anonymous
    // caller learns nothing about our parser, not even whether its body parsed.
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_token" });
  });
});

/**
 * Reconnect after a deploy, and the tool list refreshing with it.
 *
 * What already existed was stale-*write* rejection (`assertFresh` in
 * `convex/mcpFamilyHistory.test.ts`) and stale framing headers
 * (`features/mcp/proxy.test.ts`). Neither is this. This is the case in the
 * published guidance: "If tools look stale after a deploy: disconnect the MCP
 * server, reconnect it, sign in again, and confirm the family_history_* names
 * appear." That instruction was never tested.
 *
 * Because the transport is stateless, a reconnect is simply the next request —
 * so the property to prove is that a fresh connection on the same token always
 * gets the current catalog, and that a narrowed or revoked grant changes the
 * list on the very next `tools/list` with no reconnect ritual needed.
 */
describe("reconnecting refreshes the tool list without a session to reset", () => {
  test("a second connection on the same token lists the current catalog, identically", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const token = await accessToken();

    const first = await t.fetch("/mcp", modernRequest("tools/list", token));
    const second = await t.fetch("/mcp", modernRequest("tools/list", token));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // No session id in either direction: there is no handshake state that could
    // be holding an old catalog.
    expect(first.headers.get("mcp-session-id")).toBeNull();
    expect(second.headers.get("mcp-session-id")).toBeNull();

    const firstNames = (await first.json()).result.tools.map((tool: { name: string }) => tool.name).sort();
    const secondNames = (await second.json()).result.tools.map((tool: { name: string }) => tool.name).sort();
    expect(firstNames).toEqual([...FAMILY_HISTORY_CANONICAL_TOOL_NAMES, ...FAMILY_HISTORY_CONTROL_TOOLS.map(t => t.name), ...FAMILY_HISTORY_DISCOVERY_TOOLS.map(t => t.name)].sort());
    expect(secondNames).toEqual(firstNames);
  });

  test("narrowing the approved permissions shrinks the very next tools/list, with no reconnect", async () => {
    const t = convexTest(schema, modules);
    const grantId = await approvedConnection(t);
    const token = await accessToken();

    const before = (await (await t.fetch("/mcp", modernRequest("tools/list", token))).json()).result.tools;
    expect(before.length).toBe(FAMILY_HISTORY_CANONICAL_TOOL_NAMES.length + FAMILY_HISTORY_CONTROL_TOOLS.length + FAMILY_HISTORY_DISCOVERY_TOOLS.length);

    // The person narrows the connection to reading only.
    await t.run(async (ctx) => {
      await (ctx.db as unknown as { patch(id: unknown, value: unknown): Promise<void> }).patch(
        (ctx.db as unknown as { normalizeId(table: string, id: string): unknown }).normalizeId("mcpGrants", grantId),
        { scopes: ["family_history:context:read"] },
      );
    });

    const after = (await (await t.fetch("/mcp", modernRequest("tools/list", token))).json()).result.tools;
    expect(after.length).toBeLessThan(before.length);
    for (const tool of after) {
      // Every remaining name must be a read tool. A write name surviving a
      // narrowing is the exact bug this test exists to catch.
      expect(tool.name).not.toMatch(/save|update_queue/);
    }
  });

  test.each(["selected_people", "queue_only"] as const)("narrowing to %s blocks both brief names before private reads on the same token", async kind => {
    // Convex-test calls this loader when dispatching a function in mcpFamilyHistory.
    const loadFamilyHistory = vi.fn(modules["./mcpFamilyHistory.ts"]);
    const t = convexTest(schema, { ...modules, "./mcpFamilyHistory.ts": loadFamilyHistory });
    const grantId = await approvedConnection(t);
    const token = await accessToken();
    const brief = "family_history_get_brief";
    const listTools = async () => {
      const response = await t.fetch("/mcp", modernRequest("tools/list", token));
      const body = await response.json();
      return body.result.tools.map((tool: { name: string }) => tool.name);
    };
    const callBrief = async (name: string) => {
      const response = await t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: {} }, name));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.error).toBeUndefined();
      return body.result;
    };

    expect(await listTools()).toContain(brief);
    expect(await callBrief(brief)).toMatchObject({
      structuredContent: { workspace: "Assist With Family History", recentPeople: [] },
    });
    expect(loadFamilyHistory).toHaveBeenCalled();
    loadFamilyHistory.mockClear();

    await t.run(async ctx => {
      const id = ctx.db.normalizeId("mcpGrants", grantId)!;
      await ctx.db.patch(id, { boundary: kind === "selected_people" ? { kind, personIds: ["synthetic-person"] } : { kind } });
    });
    const names = await listTools();
    expect(names).not.toContain(brief);
    expect(names).not.toContain("get_family_history_brief");
    expect(names).toContain("family_history_get_queue");
    if (kind === "selected_people") expect(names).toContain("family_history_search");

    const denied = await callBrief(brief);
    expect(denied).toMatchObject({
      resultType: "complete",
      isError: true,
      structuredContent: { error: { code: "OUTSIDE_GRANT_BOUNDARY", message: expect.any(String), recovery: expect.any(String) } },
    });
    expect(JSON.parse(denied.content[0].text)).toEqual(denied.structuredContent.error);
    expect(await callBrief("get_family_history_brief")).toEqual(denied);
    expect(loadFamilyHistory).not.toHaveBeenCalled();
  });

  test("a tools/list after revocation returns the refusal, not a cached catalog", async () => {
    const t = convexTest(schema, modules);
    const grantId = await approvedConnection(t);
    const token = await accessToken();

    expect((await (await t.fetch("/mcp", modernRequest("tools/list", token))).json()).result.tools.length).toBeGreaterThan(0);

    await t.run(async (ctx) => {
      await (ctx.db as unknown as { patch(id: unknown, value: unknown): Promise<void> }).patch(
        (ctx.db as unknown as { normalizeId(table: string, id: string): unknown }).normalizeId("mcpGrants", grantId),
        { status: "revoked" },
      );
    });

    const after = await t.fetch("/mcp", modernRequest("tools/list", token));
    const payload = await after.json();
    const tools = payload.result?.tools ?? [];
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual(FAMILY_HISTORY_CONTROL_TOOLS.map(t => t.name).sort());
  });
});

test.each(["person", "story"] as const)("%s context exports current media without provider coordinates or replacement history", async kind => {
  const t = convexTest(schema, modules); await approvedConnection(t);
  const { personId, mediaId, storyId } = await t.run(async ctx => {
    const personId = await ctx.db.insert("persons", { vaultOwnerId: SUBJECT, name: { given: "Synthetic", surname: "Replacement" }, sex: "unknown", living: false, researchStatus: "basic", createdAt: 1, updatedAt: 1 });
    const mediaId = await ctx.db.insert("media", { vaultOwnerId: SUBJECT, title: "Current reviewed replacement", type: "document", personIds: [personId], reviewStatus: "reviewed", privacyLevel: "family_review", rightsStatus: "owned", aiUseAllowed: true, url: "https://synthetic-storage.convex.cloud/api/storage/synthetic", createdAt: 1, updatedAt: 1,
      b2Original: { bucketClass: "private", bucketName: "synthetic-current-bucket", objectKey: "synthetic-current-key", versionId: "synthetic-current-version", sha256: "b".repeat(64), contentType: "image/jpeg", sizeBytes: 2, metadataClean: false, verifiedAt: "2026-10-03T00:00:00Z" },
      replacedB2Files: [{ replacedAt: 1, original: { bucketClass: "private", bucketName: "synthetic-old-private-bucket", objectKey: "synthetic-old-private-original", versionId: "old-version", sha256: "a".repeat(64), contentType: "image/jpeg", sizeBytes: 1, metadataClean: false, verifiedAt: "2026-10-01T00:00:00Z" }, metadataProposal: { temporal: { uploadTime: "2026-10-01T00:00:00Z" }, location: { latitude: 1.25, longitude: 2.5, source: "embedded_gps", status: "proposed", association: "person_media", precision: "exact_private", disclosurePrecision: "withheld" }, extractedFromOriginalSha256: "a".repeat(64), extractedAt: "2026-10-01T00:00:00Z", reversible: true, decision: "declined", declinedAt: "2026-10-02T00:00:00Z" } }],
    });
    const storyId = await ctx.db.insert("stories", { vaultOwnerId: SUBJECT, personId, title: "Synthetic draft", content: "Synthetic story content.", type: "biography", status: "draft", generatedBy: "human", citationIds: [], createdAt: 1, updatedAt: 1 });
    return { personId, mediaId, storyId };
  });
  const ownerReview = await t.withIdentity({ subject: SUBJECT }).action(api.vaultReads.getStoryReview, { vaultOwnerId: SUBJECT, storyId });
  expect(ownerReview?.media).toEqual([expect.objectContaining({
    _id: mediaId, b2Original: { sha256: "b".repeat(64), contentType: "image/jpeg", sizeBytes: 2, metadataClean: false },
  })]);
  expect(JSON.stringify(ownerReview?.media)).not.toMatch(/replacedB2Files|synthetic-old-private|synthetic-current-|verifiedAt/);
  expect((await t.run(ctx => ctx.db.get(mediaId)))?.replacedB2Files).toHaveLength(1);
  const response = await t.fetch("/mcp", modernRequest("tools/call", await accessToken(), { name: "family_history_get_context", arguments: { kind, id: String(kind === "person" ? personId : storyId), view: "full" } }, "family_history_get_context"));
  expect(response.status).toBe(200); const payload = await response.json(); expect(payload.result.isError).not.toBe(true);
  const context = JSON.parse(payload.result.content[0].text); expect(context.media).toEqual([expect.objectContaining({ _id: mediaId, title: "Current reviewed replacement" })]);
  const text = JSON.stringify(payload); expect(text).not.toContain("replacedB2Files"); expect(text).not.toContain("synthetic-old-private"); expect(text).not.toContain("exact_private");
  expect(text).not.toContain("synthetic-current-");
  expect(text).not.toContain("synthetic-storage.convex.cloud");
});

test.each(["expired", "paused", "revoked", "narrowed", "scope removed", "media re-reviewed", "media replaced"] as const)(
  "exact original links pass bytes on the product domain and stop working when %s", async change => {
    const resource = "https://assistwithfamilyhistory.com/mcp";
    vi.stubEnv("MCP_RESOURCE_URL", resource);
    const t = convexTest(schema, modules);
    const grantId = await approvedConnection(t);
    const bytes = Uint8Array.from(await sharp({
      create: { width: 12, height: 8, channels: 3, background: "#145789" },
    }).png().toBuffer());
    const mediaId = await t.run(async ctx => {
      const storageId = await ctx.storage.store(new Blob([bytes], { type: "image/png" }));
      return ctx.db.insert("media", { vaultOwnerId: SUBJECT, storageId, mimeType: "image/png", sizeBytes: bytes.length,
        title: "Original scan", type: "scan", personIds: [], reviewStatus: "reviewed", aiUseAllowed: true, rightsStatus: "owned", createdAt: 1, updatedAt: 1 });
    });
    const token = await accessToken(CLIENT_ID, resource);
    const read = (delivery?: "original") => t.fetch("/mcp", modernRequest("tools/call", token, {
      name: "family_history_get_evidence", arguments: { items: [{ kind: "media", id: mediaId }], delivery },
    }, "family_history_get_evidence"));
    const inline = await (await read()).json();
    expect(inline.result.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(JSON.stringify(inline)).not.toMatch(/mcp-evidence-original|\.convex\.(cloud|site)|backblazeb2/);

    const started = Date.now();
    const reply = await (await read("original")).json();
    expect(reply.result.isError).not.toBe(true);
    expect(JSON.stringify(reply)).not.toMatch(/\.convex\.(cloud|site)|backblazeb2/);
    const { url, expiresAt } = reply.result.structuredContent.original;
    const link = new URL(url);
    expect(link.origin).toBe("https://assistwithfamilyhistory.com");
    expect(expiresAt).toBeGreaterThan(started);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
    const download = await t.fetch(link.pathname);
    expect(download.status).toBe(200);
    expect(download.headers.get("location")).toBeNull();
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    expect(download.headers.get("content-disposition")).toBe("attachment");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);

    if (change === "expired") {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(expiresAt);
    } else {
      await t.run(async ctx => {
        const grant = ctx.db.normalizeId("mcpGrants", grantId)!;
        if (change === "paused") await ctx.db.patch(grant, { pausedAt: Date.now() });
        if (change === "revoked") await ctx.db.patch(grant, { status: "revoked", revokedAt: Date.now() });
        if (change === "narrowed") await ctx.db.patch(grant, { boundary: { kind: "selected_people", personIds: ["different-person"] } });
        if (change === "scope removed") await ctx.db.patch(grant, { scopes: ["family_history:context:read"] });
        if (change === "media re-reviewed") await ctx.db.patch(mediaId, { aiUseAllowed: false });
        if (change === "media replaced") await ctx.db.patch(mediaId, { storageId: await ctx.storage.store(new Blob(["different bytes"])) });
      });
    }
    try {
      const denied = await t.fetch(link.pathname);
      expect(denied.status).toBe(404);
      expect(await denied.text()).toBe("Evidence is unavailable.");
    } finally {
      if (change === "expired") vi.useRealTimers();
    }
  },
);

test("the exact-original relay uses Backblaze server-side and respects a cleaned-copy-only approval", async () => {
  const resource = "https://assistwithfamilyhistory.com/mcp";
  vi.stubEnv("MCP_RESOURCE_URL", resource);
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "development");
  for (const kind of ["PRIVATE", "PUBLIC"]) {
    vi.stubEnv(`B2_${kind}_ENDPOINT`, "https://b2.synthetic.example.test");
    vi.stubEnv(`B2_${kind}_REGION`, "us-west-000");
    vi.stubEnv(`B2_${kind}_BUCKET`, `synthetic-${kind.toLowerCase()}`);
    vi.stubEnv(`B2_${kind}_KEY_ID`, "not-a-real-key-id");
    vi.stubEnv(`B2_${kind}_APPLICATION_KEY`, "not-a-real-application-key");
  }
  const existingFetch = fetch;
  const tinyBytes = Uint8Array.from(await sharp({
    create: { width: 6, height: 4, channels: 3, background: "#254689" },
  }).jpeg().toBuffer());
  const webpBytes = Uint8Array.from(await sharp(Buffer.from(tinyBytes)).webp().toBuffer());
  const { sha256Hex } = await import("../lib/media/evidenceB2");
  const onTiny = vi.fn<() => Promise<void>>();
  const b2Reads: string[] = [];
  let returnWrongMediumBytes = false;
  const relayFetch = vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname.endsWith("b2.synthetic.example.test")) {
      expect(options?.redirect).toBe("error");
      const object = url.pathname.split("/").at(-1)!;
      b2Reads.push(object);
      if (object === "external-medium") return new Response(webpBytes);
      if (object === "medium") {
        if (!returnWrongMediumBytes) return new Response("Missing copy", { status: 404 });
        const wrongBytes = tinyBytes.slice();
        wrongBytes[wrongBytes.length - 1] ^= 1;
        return new Response(wrongBytes);
      }
      if (object === "tiny") {
        await onTiny();
        return new Response(tinyBytes);
      }
      return new Response("exact B2 synthetic bytes");
    }
    return existingFetch(input, options);
  });
  vi.stubGlobal("fetch", relayFetch);
  const t = convexTest(schema, modules);
  const grantId = await approvedConnection(t);
  const manifest = { bucketClass: "private" as const, bucketName: "synthetic-private", objectKey: "private-object",
    versionId: "pinned-version", sha256: "a".repeat(64), sizeBytes: 24, contentType: "application/pdf", metadataClean: false,
    verifiedAt: "2026-11-24T00:00:00Z" };
  const mediaId = await t.run(ctx => ctx.db.insert("media", { vaultOwnerId: SUBJECT, title: "Synthetic original", type: "scan",
    personIds: [], b2Original: manifest, mediaState: "ready", reviewStatus: "reviewed", aiUseAllowed: true, rightsStatus: "owned", createdAt: 1, updatedAt: 1 }));
  const token = await accessToken(CLIENT_ID, resource);
  const read = () => t.fetch("/mcp", modernRequest("tools/call", token, { name: "family_history_get_evidence",
    arguments: { items: [{ kind: "media", id: mediaId }], delivery: "original" },
  }, "family_history_get_evidence"));
  const reply = await (await read()).json();
  expect(JSON.stringify(reply)).not.toContain("b2.synthetic.example.test");
  const link = new URL(reply.result.structuredContent.original.url);
  const response = await t.fetch(link.pathname);
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
  expect(await response.text()).toBe("exact B2 synthetic bytes");

  await t.run(ctx => ctx.db.patch(mediaId, { b2Original: { ...manifest, contentType: "image/tiff" } }));
  b2Reads.length = 0;
  const noCopy = (await (await t.fetch("/mcp", modernRequest("tools/call", token, {
    name: "family_history_get_evidence", arguments: { items: [{ kind: "media", id: mediaId }] },
  }, "family_history_get_evidence"))).json()).result;
  expect(noCopy.structuredContent.skipped).toMatchObject([{ reason: "CLEAN_COPY_UNAVAILABLE" }]);
  expect(noCopy.content.every((block: { type: string }) => block.type === "text")).toBe(true);
  expect(b2Reads).toEqual([]);
  const explicitOriginal = (await (await read()).json()).result.structuredContent.original.url;
  expect(new URL(explicitOriginal).hostname).toBe(new URL(resource).hostname);

  await t.run(ctx => ctx.db.patch(mediaId, { b2Renditions: { tiny: manifest, medium: manifest, large: manifest } }));
  expect((await t.fetch(link.pathname)).status).toBe(404);
  const refused = await (await read()).json();
  expect(refused.result.structuredContent.skipped).toMatchObject([{ reason: "ORIGINAL_UNAVAILABLE" }]);

  const tiny = { ...manifest, objectKey: "tiny", sizeBytes: tinyBytes.byteLength, sha256: sha256Hex(tinyBytes),
    contentType: "image/jpeg", metadataClean: true };
  const medium = { ...tiny, objectKey: "medium", sizeBytes: AI_COPY_MAX_BYTES + 1 };
  const inline = async () => (await t.fetch("/mcp", modernRequest("tools/call", token, {
    name: "family_history_get_evidence", arguments: { items: [{ kind: "media", id: mediaId }] },
  }, "family_history_get_evidence"))).json();
  await t.run(ctx => ctx.db.patch(mediaId, { b2Renditions: { tiny, medium, large: medium } }));
  b2Reads.length = 0;
  const fallback = (await inline()).result;
  expect(b2Reads).toEqual(["tiny"]);
  expect(fallback.structuredContent.delivered).toMatchObject([{ id: mediaId, label: "Smaller copy." }]);
  expect(fallback.content[0]).toMatchObject({ type: "image", data: Buffer.from(tinyBytes).toString("base64") });
  expect(JSON.stringify(fallback)).not.toMatch(/synthetic-private|pinned-version|private-object/);

  await t.run(ctx => ctx.db.patch(mediaId, { b2Renditions: { tiny, medium: { ...medium, sizeBytes: tiny.sizeBytes }, large: medium } }));
  b2Reads.length = 0;
  expect((await inline()).result.structuredContent.delivered).toMatchObject([{ label: "Smaller copy." }]);
  expect(b2Reads).toEqual(["medium", "tiny"]);
  returnWrongMediumBytes = true;
  b2Reads.length = 0;
  const wrongVersion = (await inline()).result;
  expect(b2Reads).toEqual(["medium", "tiny"]);
  expect(wrongVersion.structuredContent.delivered).toMatchObject([{ label: "Smaller copy." }]);
  expect(wrongVersion.content[0]).toMatchObject({ type: "image", data: Buffer.from(tinyBytes).toString("base64") });
  const externalCopy = { ...tiny, contentType: "image/webp", objectKey: "external-medium",
    sizeBytes: webpBytes.byteLength, sha256: sha256Hex(webpBytes), sourceSha256: manifest.sha256 };
  await t.run(ctx => ctx.db.patch(mediaId, {
    b2Original: undefined,
    externalOriginal: { locationKind: "archive_url", canonicalUrl: "https://example.test/registry", localHint: "private disk path",
      sha256: manifest.sha256, sizeBytes: 4_000_000, contentType: "image/jpeg", checksumSource: "server_verified", verifiedAt: manifest.verifiedAt },
    b2Renditions: { tiny: externalCopy, medium: externalCopy },
  }));
  const external = (await inline()).result;
  expect(external.content[0]).toMatchObject({ type: "image", mimeType: "image/webp", data: Buffer.from(webpBytes).toString("base64") });
  expect(external.structuredContent.delivered).toMatchObject([{ externalOriginal: { checksumSource: "server_verified", sizeBytes: 4_000_000 } }]);
  expect(JSON.stringify(external)).not.toMatch(/private disk path|external-medium|pinned-version/);
  await t.run(ctx => ctx.db.patch(mediaId, { externalOriginal: undefined, b2Original: manifest, b2Renditions: { tiny, medium } }));
  onTiny.mockImplementation(async () => t.run(ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!, { pausedAt: Date.now() })));
  const interrupted = (await inline()).result;
  expect(interrupted.isError).toBe(true);
  expect(interrupted.content.every((block: { type: string }) => block.type === "text")).toBe(true);
  expect(interrupted.structuredContent.nextCursor).toBeUndefined();
});

test("website photos are cleaned on demand and paged with inline documents and files", async () => {
  const t = convexTest(schema, modules);
  const grantId = await approvedConnection(t);
  const original = Uint8Array.from(await sharp({
    create: { width: 80, height: 40, channels: 3, background: "#254689" },
  }).withExif({ IFD0: { Artist: "Synthetic metadata marker" } }).jpeg().toBuffer());
  expect(hasEmbeddedImageMetadata(original, "image/jpeg")).toBe(true);
  const pdfBytes = "%PDF-1.7\nSynthetic evidence fixture.\n";
  const { items, mediaId, personId, originalId, unapprovedId, pdfId } = await t.run(async ctx => {
    const fields = { vaultOwnerId: SUBJECT, createdAt: 1, updatedAt: 1 };
    const personId = await ctx.db.insert("persons", {
      ...fields, name: { given: "Synthetic", surname: "Ancestor" }, sex: "unknown", living: false, researchStatus: "basic",
    });
    const livingId = await ctx.db.insert("persons", {
      ...fields, name: { given: "Synthetic", surname: "Living" }, sex: "unknown", living: true, researchStatus: "basic",
    });
    const docs = await Promise.all([personId, personId, personId, livingId].map((ownerPerson, index) =>
      ctx.db.insert("documents", {
        ...fields, personId: ownerPerson, type: "PS", title: `Synthetic document ${index}`,
        contentMarkdown: "",
        contentText: index === 3 ? "Synthetic living person's private document." : "a".repeat(900_000),
      })));
    const originalId = await ctx.storage.store(new Blob([original], { type: "image/jpeg" }));
    const photo = { ...fields, type: "photo" as const, title: "Synthetic photo", personIds: [personId],
      mimeType: "image/jpeg", rightsStatus: "owned" as const };
    const mediaId = await ctx.db.insert("media", {
      ...photo, storageId: originalId, reviewStatus: "reviewed", aiUseAllowed: true,
    });
    const unapprovedId = await ctx.db.insert("media", {
      ...photo, storageId: await ctx.storage.store(new Blob([original], { type: "image/jpeg" })),
      reviewStatus: "unreviewed", aiUseAllowed: false,
    });
    const pdfId = await ctx.db.insert("media", {
      ...photo, type: "document", title: "Synthetic PDF", mimeType: "application/pdf",
      storageId: await ctx.storage.store(new Blob([pdfBytes], { type: "application/pdf" })),
      reviewStatus: "reviewed", aiUseAllowed: true,
    });
    return { personId, mediaId, originalId, unapprovedId, pdfId, items: [
      ...docs.map(id => ({ kind: "document", id })),
      { kind: "media", id: mediaId }, { kind: "media", id: unapprovedId }, { kind: "media", id: pdfId },
    ] };
  });
  const token = await accessToken();
  const read = async (selection = items, cursor?: string) => (await t.fetch("/mcp", modernRequest("tools/call", token, {
    name: "family_history_get_evidence", arguments: { items: selection, ...(cursor === undefined ? {} : { cursor }) },
  }, "family_history_get_evidence"))).json();
  const storedObjects = () => t.run(ctx => ctx.db.system.query("_storage").collect());
  const before = await storedObjects();
  expect((await read(items, "")).result.structuredContent.error.code).toBe("INVALID_MEDIA_CURSOR");

  const first = (await read()).result;
  const cursor = first.structuredContent.nextCursor;
  expect(cursor).toMatch(/^e2\.2\./);
  expect(first.structuredContent.delivered.map((item: { id: string }) => item.id)).toEqual(items.slice(0, 2).map(item => item.id));
  expect(first.structuredContent.skipped).toMatchObject([
    { id: items[3].id, reason: "AI_USE_NOT_ALLOWED" }, { id: unapprovedId, reason: "NOT_REVIEWED" },
  ]);
  const second = (await read(items, cursor)).result;
  expect(second.structuredContent.nextCursor).toBeUndefined();
  expect(second.structuredContent.delivered).toMatchObject([
    { id: items[2].id, mimeType: "text/markdown" }, { id: mediaId, mimeType: "image/jpeg", label: "Cleaned copy." },
    { id: pdfId, mimeType: "application/pdf" },
  ]);
  const image = second.content.find((block: { type: string }) => block.type === "image");
  const cleaned = Buffer.from(image.data, "base64");
  expect(hasEmbeddedImageMetadata(cleaned, "image/jpeg")).toBe(false);
  expect((await sharp(cleaned).metadata()).exif).toBeUndefined();
  expect(cleaned).not.toEqual(Buffer.from(original));
  expect(JSON.stringify(second)).not.toContain(originalId);
  expect(JSON.stringify(second)).not.toContain("private document");
  expect(second.content).toContainEqual({
    type: "resource", resource: { uri: `familyhistory://media/${pdfId}`, mimeType: "application/pdf",
      blob: Buffer.from(pdfBytes).toString("base64") },
  });
  expect((await read([{ kind: "media", id: mediaId }])).result.content[0]).toEqual(image);
  expect(await storedObjects()).toEqual(before);
  expect((await read([...items].reverse(), cursor)).result.structuredContent.error.code).toBe("INVALID_MEDIA_CURSOR");
  const altered = cursor.slice(0, -1) + (cursor.endsWith("0") ? "1" : "0");
  expect((await read(items, altered)).result.structuredContent.error.code).toBe("INVALID_MEDIA_CURSOR");

  await t.run(async ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!, {
    boundary: { kind: "selected_people", personIds: [String(personId)] },
  }));
  expect((await read(items, cursor)).result.structuredContent.error.code).toBe("INVALID_MEDIA_CURSOR");
  await t.run(ctx => ctx.db.patch(mediaId, { aiUseAllowed: false }));
  const denied = (await read([{ kind: "media", id: mediaId }])).result;
  expect(denied.structuredContent).toMatchObject({ delivered: [], skipped: [{ reason: "AI_USE_NOT_ALLOWED" }] });
  expect(denied.content.every((block: { type: string }) => block.type === "text")).toBe(true);
});

test("website WebM and UTF-16 evidence keeps its exact bytes after type checks", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const fixture = readFileSync("lib/media/fixtures/audio/video.webm");
  const video = Uint8Array.from(fixture);
  const segmentSizeAt = fixture.indexOf(Buffer.from("18538067", "hex")) + 4;
  const clusterSizeAt = fixture.indexOf(Buffer.from("1f43b675", "hex")) + 4;
  const streamingVideo = video.slice();
  // Keep the fixture's existing size-field widths, but mark both masters unknown.
  streamingVideo.set([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], segmentSizeAt);
  streamingVideo.set([0x7f, 0xff], clusterSizeAt);
  const files = [
    { type: "video", mimeType: "video/webm;codecs=vp9", bytes: video, allowed: true },
    { type: "video", mimeType: "video/webm;codecs=vp9", bytes: streamingVideo, allowed: true },
    { type: "video", mimeType: "video/webm;codecs=vp9", bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]), allowed: false },
    { type: "video", mimeType: "video/webm;codecs=vp9", bytes: video.slice(0, -1), allowed: false },
    { type: "video", mimeType: "video/webm;codecs=vp9", bytes: streamingVideo.slice(0, clusterSizeAt + 12), allowed: false },
    { type: "document", mimeType: "text/plain", bytes: new Uint8Array([0xff, 0xfe, 0x41, 0, 0x0a, 0]), allowed: true },
    { type: "document", mimeType: "text/plain", bytes: new Uint8Array([0xfe, 0xff, 0, 0x41, 0, 0x0a]), allowed: true },
    { type: "document", mimeType: "text/plain", bytes: new Uint8Array([0xff, 0xfe, 0, 0]), allowed: false },
    { type: "document", mimeType: "text/plain", bytes: new Uint8Array([0xfe, 0xff, 0x41]), allowed: false },
    { type: "video", mimeType: "video/webm;codecs=vp9", bytes: new TextEncoder().encode("not WebM"), allowed: false },
  ] as const;
  const items = await t.run(async ctx => Promise.all(files.map(async file => ({
    kind: "media",
    id: await ctx.db.insert("media", {
      vaultOwnerId: SUBJECT, type: file.type, title: "Synthetic website evidence", personIds: [],
      storageId: await ctx.storage.store(new Blob([file.bytes], { type: file.mimeType })),
      mimeType: file.mimeType, reviewStatus: "reviewed", aiUseAllowed: true, rightsStatus: "owned", createdAt: 1, updatedAt: 1,
    }),
  }))));
  const token = await accessToken();
  const read = async () => (await t.fetch("/mcp", modernRequest("tools/call", token, {
    name: "family_history_get_evidence", arguments: { items },
  }, "family_history_get_evidence"))).json();
  const { result } = await read();

  const resources = result.content.filter((block: { type: string }) => block.type === "resource");
  expect(resources).toEqual(files.flatMap((file, index) => file.allowed ? [{
    type: "resource",
    resource: {
      uri: `familyhistory://media/${items[index].id}`,
      mimeType: file.mimeType,
      blob: Buffer.from(file.bytes).toString("base64"),
    },
  }] : []));
  expect(result.structuredContent.skipped).toMatchObject(files.flatMap((file, index) =>
    file.allowed ? [] : [{ id: items[index].id, reason: "BYTES_NOT_AVAILABLE" }],
  ));

  await t.run(async ctx => {
    for (const [index, item] of items.entries()) {
      if (files[index].allowed) await ctx.db.patch(item.id, { aiUseAllowed: false });
    }
  });
  const denied = (await read()).result;
  expect(denied.structuredContent.delivered).toEqual([]);
  expect(denied.structuredContent.skipped).toEqual(expect.arrayContaining(files.flatMap((file, index) =>
    file.allowed ? [expect.objectContaining({ id: items[index].id, reason: "AI_USE_NOT_ALLOWED" })] : [],
  )));
  expect(denied.content.every((block: { type: string }) => block.type === "text")).toBe(true);
});

test("website-uploaded Markdown evidence delivers exact bytes and refuses spoofed binary bytes", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const files = [
    { mimeType: "text/markdown", bytes: new TextEncoder().encode("# Synthetic heading\n\nBorn 1871.\n"), allowed: true },
    { mimeType: "text/markdown", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), allowed: false },
  ] as const;
  const items = await t.run(async ctx => Promise.all(files.map(async file => ({
    kind: "media",
    id: await ctx.db.insert("media", {
      vaultOwnerId: SUBJECT, type: "document", title: "Synthetic Markdown upload", personIds: [],
      storageId: await ctx.storage.store(new Blob([file.bytes], { type: file.mimeType })),
      mimeType: file.mimeType, reviewStatus: "reviewed", aiUseAllowed: true, rightsStatus: "owned", createdAt: 1, updatedAt: 1,
    }),
  }))));
  const token = await accessToken();
  const { result } = await (await t.fetch("/mcp", modernRequest("tools/call", token, {
    name: "family_history_get_evidence", arguments: { items },
  }, "family_history_get_evidence"))).json();
  expect(result.content.filter((block: { type: string }) => block.type === "resource")).toEqual([{
    type: "resource",
    resource: {
      uri: `familyhistory://media/${items[0].id}`,
      mimeType: "text/markdown",
      blob: Buffer.from(files[0].bytes).toString("base64"),
    },
  }]);
  expect(result.structuredContent.skipped).toMatchObject([{ id: items[1].id, reason: "BYTES_NOT_AVAILABLE" }]);
});

test("an invalid website image returns no bytes, and a reviewed replacement can retry", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const mediaId = await t.run(async ctx => ctx.db.insert("media", {
    vaultOwnerId: SUBJECT, type: "photo", title: "Synthetic invalid photo", personIds: [],
    storageId: await ctx.storage.store(new Blob(["not an image"], { type: "image/jpeg" })),
    mimeType: "image/jpeg", reviewStatus: "reviewed", aiUseAllowed: true, rightsStatus: "owned", createdAt: 1, updatedAt: 1,
  }));
  const token = await accessToken();
  const read = async () => (await t.fetch("/mcp", modernRequest("tools/call", token, {
    name: "family_history_get_evidence", arguments: { items: [{ kind: "media", id: mediaId }] },
  }, "family_history_get_evidence"))).json();
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = (await read()).result;
    expect(failed.structuredContent).toMatchObject({ delivered: [], skipped: [{ reason: "CLEAN_COPY_UNAVAILABLE" }] });
    expect(failed.content).toHaveLength(1);
  }
  const corrected = Uint8Array.from(await sharp({
    create: { width: 4, height: 7, channels: 3, background: "#254689" },
  }).jpeg().toBuffer());
  await t.run(async ctx => ctx.db.patch(mediaId, {
    storageId: await ctx.storage.store(new Blob([corrected], { type: "image/jpeg" })),
  }));
  expect((await read()).result.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
});

test("whole-person context keeps working drafts and withholds private review detail", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const { personId, storyId } = await t.run(async ctx => {
    const fields = { vaultOwnerId: SUBJECT, createdAt: 1, updatedAt: 1 };
    const personId = await ctx.db.insert("persons", {
      ...fields, name: { given: "Synthetic", surname: "Ancestor" }, sex: "unknown", living: false, researchStatus: "basic",
    });
    const storyId = await ctx.db.insert("stories", {
      ...fields, personId, title: "Synthetic draft", content: "Approved working draft", type: "biography",
      status: "draft", generatedBy: "human", citationIds: [], unpublishReason: "private unpublish reason",
      assignedReviewer: "private assigned reviewer", secondReviewer: "private second reviewer", promptUsed: "private prompt",
    });
    await ctx.db.insert("researchChecks", {
      ...fields, personId, checkKey: "birth_record", status: "needs_review", applicability: "required",
      completionSource: "user", confidence: 0.5, notes: "private check memo", summary: "private check summary",
    });
    return { personId, storyId };
  });
  const owner = t.withIdentity({ subject: SUBJECT });
  const workspace = await owner.action(api.vaultReads.getPersonWorkspace, { vaultOwnerId: SUBJECT, personIdentifier: personId });
  expect(workspace?.stories[0]).toMatchObject({ assignedReviewer: "private assigned reviewer" });
  expect(workspace?.operations.nextActions).toContain("private check summary");

  const token = await accessToken();
  const read = async () => {
    const response = await t.fetch("/mcp", modernRequest("tools/call", token, {
      name: "family_history_get_context", arguments: { kind: "person", id: personId, view: "full" },
    }, "family_history_get_context"));
    const { result } = await response.json();
    expect(result.isError).not.toBe(true);
    return JSON.parse(result.content[0].text);
  };
  const context = await read();
  expect(context.stories).toEqual([expect.objectContaining({ _id: storyId, content: "Approved working draft" })]);
  expect(context.researchChecks).toContainEqual(expect.objectContaining({ checkKey: "birth_record", status: "needs_review" }));
  expect(JSON.stringify(context)).not.toMatch(/private (unpublish reason|assigned reviewer|second reviewer|prompt|check memo|check summary)/);
  await t.run(ctx => ctx.db.patch(personId, { living: true }));
  expect((await read()).stories).toEqual([]);
});

test("story context includes approved material and withholds the human review bundle", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const { personId, storyId } = await t.run(async ctx => {
    const personId = await ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT, name: { given: "Synthetic", surname: "Ancestor" },
      sex: "unknown", living: false, researchStatus: "basic", notes: "private subject memo", createdAt: 1, updatedAt: 1,
    });
    const storyId = await ctx.db.insert("stories", {
      vaultOwnerId: SUBJECT, personId, title: "Synthetic draft", content: "Approved working draft",
      type: "biography", status: "draft", generatedBy: "human", citationIds: [], createdAt: 1, updatedAt: 1,
    });
    const livingRelative = await ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT, name: { given: "InventedLivingRelative", surname: "Synthetic" },
      sex: "unknown", living: true, researchStatus: "basic", createdAt: 1, updatedAt: 1,
    });
    await ctx.db.insert("relationships", {
      vaultOwnerId: SUBJECT, type: "ParentChild", person1: personId, person2: livingRelative, createdAt: 1, updatedAt: 1,
    });
    await ctx.db.insert("storyReviewEvents", {
      vaultOwnerId: SUBJECT, storyId, eventType: "draft_edit", actorRole: "reviewer",
      humanReviewNote: "private reviewer memo", createdAt: 1, updatedAt: 1,
    });
    for (const approved of [false, true]) {
      await ctx.db.insert("historicalContext", {
        vaultOwnerId: SUBJECT, title: approved ? "Reviewed context" : "private historical note",
        timePeriod: { startYear: 1700, endYear: 2000 }, topic: "daily_life",
        content: "Invented background", sources: [], privacyLevel: approved ? "family_review" : "private",
        reviewStatus: approved ? "reviewed" : "unreviewed", aiUseAllowed: approved, createdAt: 1, updatedAt: 1,
      });
    }
    return { personId, storyId };
  });
  const ownerReview = await t.withIdentity({ subject: SUBJECT }).action(api.vaultReads.getStoryReview, {
    vaultOwnerId: SUBJECT, storyId,
  });
  expect(ownerReview?.reviewHistory[0].humanReviewNote).toBe("private reviewer memo");
  expect(ownerReview?.relationships[0]).toMatchObject({ relatedName: "InventedLivingRelative Synthetic" });
  const token = await accessToken();
  const read = async () => {
    const response = await t.fetch("/mcp", modernRequest("tools/call", token, {
      name: "family_history_get_context", arguments: { kind: "story", id: String(storyId), view: "full" },
    }, "family_history_get_context"));
    return JSON.parse((await response.json()).result.content[0].text);
  };
  const context = await read();
  expect(context).toMatchObject({
    story: { content: "Approved working draft" },
    historicalContext: [{ title: "Reviewed context" }],
  });
  expect(JSON.stringify(context)).not.toMatch(/private subject memo|private reviewer memo|private historical note|InventedLivingRelative/);
  await t.run(ctx => ctx.db.patch(personId, { living: true }));
  expect(await read()).toBeNull();
});


describe("AWL-0015 controls through the authenticated wire", () => {
  test("narrow, pause, describe, revoke and re-register without regaining authority", async () => {
    const t = convexTest(schema, modules);
    const token = await accessToken();
    const call = async (name: string, args: Record<string, unknown>, bearer = token) => {
      const response = await t.fetch("/mcp", modernRequest("tools/call", bearer, { name, arguments: args }, name));
      return (await response.json()).result;
    };
    const first = await call("family_history_connection", {});
    expect(first.structuredContent).toMatchObject({ state: "active", revision: 0, endsAt: null });
    expect((await call("family_history_limit_connection", { action: "limit", revision: 0, opId: "wire-read-only", removeScopes: FAMILY_HISTORY_SCOPES.filter(s => !s.endsWith(":read")) })).isError).not.toBe(true);
    const refused = await call("family_history_save_person", { operationId: "refused-write" });
    expect(refused.structuredContent.error).toMatchObject({ code: "SCOPE_NOT_GRANTED", message: expect.stringContaining("family_history:research:write"), recovery: expect.stringContaining("https://assistwithfamilyhistory.com/settings/ai") });
    await call("family_history_limit_connection", { action: "pause", revision: 1, opId: "wire-pause" });
    expect((await call("family_history_connection", {})).structuredContent.state).toBe("paused");
    const stale = await call("family_history_limit_connection", { action: "revoke", revision: 0, opId: "wire-stale" });
    expect(stale.structuredContent.error.code).toBe("STALE_VERSION");
    await call("family_history_limit_connection", { action: "revoke", revision: 2, opId: "wire-revoke" });
    const newer = await accessToken("re-registered-synthetic-client");
    expect((await call("family_history_connection", {}, newer)).structuredContent.state).toBe("revoked");
    const catalog = await t.fetch("/mcp", modernRequest("tools/list", newer));
    expect((await catalog.json()).result.tools.map((tool: { name: string }) => tool.name)).toEqual(FAMILY_HISTORY_CONTROL_TOOLS.map(tool => tool.name));
    expect((await call("family_history_connection", {})).structuredContent.state).toBe("revoked");
    const selfRestore = await call("family_history_limit_connection", { action: "restore", revision: 3, opId: "wire-self-restore" });
    expect(selfRestore?.isError).toBe(true);
  });
});

describe("signed-in owner identity on the connection check", () => {
  const name = "family_history_connection";
  const profile = {
    id: SUBJECT,
    first_name: "Synthetic",
    last_name: "Owner",
    primary_email_address_id: "primary",
    email_addresses: [
      { id: "secondary", email_address: "secondary@example.test" },
      { id: "primary", email_address: "owner@example.test" },
    ],
  };
  const identityKeys = ["email", "displayName", "siteUserId", "note"];

  function mockClerkProfile(read: () => Response | Promise<Response> = () => Response.json(profile)) {
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_synthetic_connection_profile");
    const fetchJwks = fetch;
    const fetchProfile = vi.fn(read);
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit) => {
      if (input !== `https://api.clerk.com/v1/users/${SUBJECT}`) return fetchJwks(input, init);
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer sk_test_synthetic_connection_profile");
      return fetchProfile();
    }));
    return fetchProfile;
  }

  const connection = (t: ReturnType<typeof convexTest>, token?: string) =>
    t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: {} }, name));

  test.each([
    { stored: profile, email: "owner@example.test", displayName: "Synthetic Owner" },
    { stored: { id: SUBJECT, primary_email_address_id: null, first_name: null, last_name: null }, email: null, displayName: null },
  ])("reports the active owner with email $email", async ({ stored, email, displayName }) => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const fetchProfile = mockClerkProfile(() => Response.json(stored));
    const response = await connection(t, await accessToken());
    const { result } = await response.json();
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      state: "active", revision: 0, settingsUrl: "https://assistwithfamilyhistory.com/settings/ai",
      email, displayName, siteUserId: SUBJECT, note: "Each Assist With site uses its own separate login ID.",
    });
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchProfile).toHaveBeenCalledTimes(1);
  });

  test("reads the OAuth profile without a Clerk backend key", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const token = await accessToken(CLIENT_ID, RESOURCE, SUBJECT, "openid email profile");
    const fetchJwks = fetch;
    const fetchUserInfo = vi.fn(() => Response.json({ sub: SUBJECT, email: "owner@example.test", name: "Synthetic Owner" }));
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit) => {
      if (input.toString() !== `${ISSUER}/oauth/userinfo`) return fetchJwks(input, init);
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${token}`);
      return fetchUserInfo();
    }));
    const { result } = await (await connection(t, token)).json();
    expect(result.structuredContent).toMatchObject({ state: "active", siteUserId: SUBJECT, email: "owner@example.test", displayName: "Synthetic Owner" });
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(fetchUserInfo).toHaveBeenCalledTimes(1);
  });

  test.each(["paused", "revoked"] as const)("withholds identity on a %s connection", async state => {
    const t = convexTest(schema, modules);
    const grantId = await approvedConnection(t);
    await t.run(ctx => ctx.db.patch(ctx.db.normalizeId("mcpGrants", grantId)!,
      state === "paused" ? { pausedAt: Date.now() } : { status: "revoked" }));
    const fetchProfile = mockClerkProfile();
    const { result } = await (await connection(t, await accessToken())).json();
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent.state).toBe(state);
    for (const key of identityKeys) expect(result.structuredContent).not.toHaveProperty(key);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(fetchProfile).not.toHaveBeenCalled();
  });

  test("refuses a connection check without a bearer", async () => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const fetchProfile = mockClerkProfile();
    const response = await connection(t);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "invalid_token", error_description: "A valid Family History OAuth token is required.",
    });
    expect(fetchProfile).not.toHaveBeenCalled();
  });

  test.each(["erasure recorded", "erasure during lookup", "Clerk account missing"])("denies identity when %s", async scenario => {
    const t = convexTest(schema, modules);
    await approvedConnection(t);
    const userIdHash = await proPassAccountHash(SUBJECT);
    const startErasure = () => t.run(ctx => ctx.db.insert("proPassDeletedAccounts", { userIdHash, deletedAt: Date.now() }));
    const fetchProfile = mockClerkProfile(() => {
      if (scenario === "erasure during lookup") return startErasure().then(() => Response.json(profile));
      return scenario === "Clerk account missing" ? new Response(null, { status: 404 }) : Response.json(profile);
    });
    if (scenario === "erasure recorded") await startErasure();

    const { result } = await (await connection(t, await accessToken())).json();
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ error: {
      code: "FORBIDDEN", message: "This Family History account is unavailable.", recovery: "Sign in with an active Family History account.",
    } });
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent.error);
    expect(fetchProfile).toHaveBeenCalledTimes(scenario === "erasure recorded" ? 0 : 1);
  });
});

describe("Decision 4: reported identity is initialize-only", () => {
  test("no name, a Claude User-Agent and per-request clientInfo cannot evade a revoked predecessor", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, issuer: ISSUER, clientId: "revoked-claude", observedClientName: "Claude", status: "revoked", expiresAt: null });
    const token = await accessToken("anonymous-registration");
    const request = modernRequest("tools/call", token, { name: "family_history_save_person", arguments: { operationId: "must-not-save" } }, "family_history_save_person");
    request.headers = { ...request.headers, "user-agent": "Claude-User/1.0" };
    const response = await t.fetch("/mcp", request);
    const body = await response.json();
    expect(body.result.structuredContent.error.code).toBe("GRANT_REVOKED");
    const grants = await t.run(ctx => ctx.db.query("mcpGrants").collect());
    expect(grants).toHaveLength(2);
    expect(grants.find(g => g.observedClientName === "Claude")).toBeDefined();
  });

  test("tool arguments and per-request names never merge otherwise unrestricted installations", async () => {
    const t = convexTest(schema, modules);
    await seedGrant(t, { vaultOwnerId: SUBJECT, issuer: ISSUER, clientId: "named-full-client", observedClientName: "family-history-synthetic-client", expiresAt: null });
    const token = await accessToken("new-full-client");
    const request = modernRequest("tools/call", token, { name: "family_history_connection", arguments: {} }, "family_history_connection");
    request.headers = { ...request.headers, "user-agent": "family-history-synthetic-client" };
    const response = await t.fetch("/mcp", request);
    expect((await response.json()).result.structuredContent.powers).toEqual([...FAMILY_HISTORY_SCOPES]);
    const separate = await t.run(ctx => ctx.db.query("mcpClientAliases").collect());
    expect(new Set(separate.map(row => row.grantId)).size).toBe(2);
    const unnamed = (await t.run(ctx => ctx.db.query("mcpGrants").collect())).find(row => row.clientId === "new-full-client")!;
    expect(unnamed.observedClientName).toBeUndefined();
    // A later actual initialize may contribute the name, even with an existing row.
    const initialize = modernRequest("initialize", token, { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "family-history-synthetic-client", version: "1.0" } });
    await t.fetch("/mcp", initialize);
    const aliases = await t.run(ctx => ctx.db.query("mcpClientAliases").collect());
    expect(aliases.map(row => row.clientId).sort()).toEqual(["named-full-client", "new-full-client"]);
    const named = await t.withIdentity({ subject: SUBJECT }).action(api.mcpGrants.listConnections, { vaultOwnerId: SUBJECT });
    expect(named.connections).toHaveLength(2);
    expect(named.connections.every(row => !row.linkedByName)).toBe(true);
  });
});

// AWL-0016: aliases and canonical names enter the same real transport handlers.
test("Queue suggestion authority holds through canonical MCP and compatibility aliases",async()=>{
 const t=convexTest(schema,modules);await approvedConnection(t);const token=await accessToken();
 async function call(name:string,args:Record<string,unknown>){const response=await t.fetch("/mcp",modernRequest("tools/call",token,{name,arguments:args},name));const body=await response.json();return body.result;}
 for(const name of ["family_history_add_queue","add_queue"]){
  const missing=await call(name,{operationId:`missing-${name}`,directive:"Research a gap"});expect(missing.isError).toBe(true);expect(JSON.stringify(missing)).toContain("addedBy");
 }
 const created=await call("family_history_add_queue",{operationId:"suggestion-add",directive:"Research a gap",addedBy:"ai_suggestion",reason:"A record is missing"});expect(created.isError).not.toBe(true);
 const data=created.structuredContent??JSON.parse(created.content[0].text),item=data.item;
 for(const name of ["family_history_update_queue","update_queue"]){
  for(const [action,extra] of [["claim",{leaseMs:60000,nextStep:"Start"}],["checkpoint",{leaseMs:60000,nextStep:"Work"}],["complete",{resultSummary:"Done"}],["request_user_action",{requiredAction:"Which?"}],["fail",{failureCode:"STOP",failureSummary:"No",retryable:false}]] as const){
   const result=await call(name,{action,operationId:`${name}-${action}`,queueItemId:item._id,expectedVersion:1,...extra});expect(result.isError).toBe(true);
  }
  for(const action of ["accept","dismiss","edit_accept"]){const result=await call(name,{action,operationId:`${name}-${action}`,queueItemId:item._id,expectedVersion:1,directive:"Edit"});expect(result.isError).toBe(true);}
 }
 const list=await call("get_queue",{action:"list"});expect((list.structuredContent??JSON.parse(list.content[0].text)).page).toHaveLength(0);
 const own=await call("family_history_get_queue",{action:"list",suggestions:true});expect((own.structuredContent??JSON.parse(own.content[0].text)).page[0]._id).toBe(item._id);
});

test("AI cannot clear input or hide it through canonical, alias or generic archive calls",async()=>{
 const t=convexTest(schema,modules);await approvedConnection(t);const token=await accessToken();
 async function call(name:string,args:Record<string,unknown>){const r=await t.fetch("/mcp",modernRequest("tools/call",token,{name,arguments:args},name));return (await r.json()).result;}
 const added=await call("family_history_add_queue",{operationId:"flag-archive-create",directive:"Research what the person asked",addedBy:"ai_on_request"});const item=(added.structuredContent??JSON.parse(added.content[0].text)).item;
 const asked=await call("family_history_update_queue",{action:"request_user_action",operationId:"flag-archive-question",queueItemId:item._id,expectedVersion:1,requiredAction:"Which source?"});expect(asked.isError).not.toBe(true);
 for(const name of ["family_history_update_queue","update_queue"]){
  const archive=await call(name,{action:"archive",operationId:`flag-archive-${name}`,queueItemId:item._id,expectedVersion:2});expect(archive.isError).toBe(true);expect(JSON.stringify(archive)).toContain("Only the person can clear Needs your input");
  const clear=await call(name,{action:"clear_input",operationId:`flag-clear-${name}`,queueItemId:item._id,expectedVersion:2});expect(clear.isError).toBe(true);
  const revise=await call(name,{action:"checkpoint",operationId:`flag-revise-${name}`,queueItemId:item._id,expectedVersion:2,leaseMs:60000,nextStep:"Revise",needsInput:false,archivedAt:123});expect(revise.isError).toBe(true);
 }
 for(const name of ["family_history_archive_record","archive_record"]){const generic=await call(name,{operationId:`flag-generic-${name}`,kind:"queue",id:item._id,action:"archive",expectedUpdatedAt:123});expect(generic.isError).toBe(true);}
 const saved=await t.run(ctx=>ctx.db.get(item._id));expect(saved?.needsInput?.question).toBe("Which source?");expect(saved?.archivedAt).toBeUndefined();
});

// Explicit website JWT issuer for synthetic person identities; never an auth bypass.
beforeEach(()=>vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN","https://convex.test"));

test("storage refusal is structured and the same AI token still reads the brief",async()=>{
 const t=convexTest(schema,modules);
 await approvedConnection(t);
 vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT","development");
 for(const kind of ["PRIVATE","PUBLIC"]){
  for(const [key,value] of Object.entries({ENDPOINT:"https://storage.example.test",REGION:"synthetic",BUCKET:`synthetic-${kind.toLowerCase()}`,KEY_ID:"synthetic-test-key",APPLICATION_KEY:"synthetic-test-value"}))vi.stubEnv(`B2_${kind}_${key}`,value);
 }
 const personId=await t.run(async ctx=>{
  await ctx.db.insert("usageLimitSettings",{key:"site",planStoredBytes:{free:0},enforcement:"on",backfillCompletedAt:1,updatedAt:0,updatedBy:"synthetic-admin"});
  return ctx.db.insert("persons",{vaultOwnerId:SUBJECT,name:{given:"Invented",surname:"Ancestor"},sex:"unknown",living:false,researchStatus:"basic",createdAt:0,updatedAt:0});
 });
 const token=await accessToken();
 const refused=await t.fetch("/mcp",modernRequest("tools/call",token,{name:"family_history_begin_evidence_upload",arguments:{operationId:"synthetic-cap-refusal",personId:String(personId),title:"Invented evidence",fileName:"invented.jpg",contentType:"image/jpeg",sizeBytes:1,sha256:"a".repeat(64)}},"family_history_begin_evidence_upload"));
 const body=await refused.json();
 expect(body.result.isError).toBe(true);
 expect(body.result.structuredContent).toMatchObject({code:"USAGE_LIMIT_REACHED",remaining:0,error:{code:"USAGE_LIMIT_REACHED",recovery:expect.any(String)}});
 expect(body.result.content[0].text).toMatch(/^Upload refused/);
 const next=await t.fetch("/mcp",modernRequest("tools/call",token,{name:"family_history_get_brief",arguments:{}},"family_history_get_brief"));
 const nextBody=await next.json();expect(nextBody.result.isError).not.toBe(true);
 expect(nextBody.result.structuredContent.storage.capBytes).toBe(0);
 vi.stubEnv("CONVEX_SITE_URL","https://relay.example.test");
 await t.run(async ctx=>{const settings=await ctx.db.query("usageLimitSettings").first();await ctx.db.patch(settings!._id,{planStoredBytes:{free:10}});});
 const argumentsAgain={operationId:"synthetic-cap-refusal",personId:String(personId),title:"Invented evidence",fileName:"invented.jpg",contentType:"image/jpeg",sizeBytes:1,sha256:"a".repeat(64)};
 const retry=await (await t.fetch("/mcp",modernRequest("tools/call",token,{name:"family_history_begin_evidence_upload",arguments:argumentsAgain},"family_history_begin_evidence_upload"))).json();
 expect(retry.result.isError).not.toBe(true);
 await t.run(async ctx=>{const settings=await ctx.db.query("usageLimitSettings").first();await ctx.db.patch(settings!._id,{maxFileBytes:{image:1}});});
 const tooLarge=await (await t.fetch("/mcp",modernRequest("tools/call",token,{name:"family_history_begin_evidence_upload",arguments:{...argumentsAgain,operationId:"synthetic-file-refusal",sizeBytes:2}},"family_history_begin_evidence_upload"))).json();
 expect(tooLarge.result).toMatchObject({isError:true,structuredContent:{code:"FILE_TOO_LARGE",error:{code:"FILE_TOO_LARGE",recovery:expect.any(String)}}});
 expect(tooLarge.result.content[0].text).toMatch(/^This file/);

});

test("uncertain upload recovery reaches the AI as structured expiry and room advice", async () => {
 const t=convexTest(schema,modules);await approvedConnection(t);
 vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT","development");vi.stubEnv("CONVEX_SITE_URL","https://relay.example.test");
 for(const kind of ["PRIVATE","PUBLIC"])for(const [key,value] of Object.entries({ENDPOINT:"https://storage.example.test",REGION:"synthetic",BUCKET:`synthetic-${kind.toLowerCase()}`,KEY_ID:"synthetic-test-key",APPLICATION_KEY:"synthetic-test-value"}))vi.stubEnv(`B2_${kind}_${key}`,value);
 const personId=await t.run(async ctx=>{
  await ctx.db.insert("usageLimitSettings",{key:"site",planStoredBytes:{free:1},enforcement:"on",backfillCompletedAt:1,updatedAt:0,updatedBy:"synthetic-admin"});
  return ctx.db.insert("persons",{vaultOwnerId:SUBJECT,name:{given:"Synthetic",surname:"Fixture"},sex:"unknown",living:false,researchStatus:"basic",createdAt:0,updatedAt:0});
 });
 const token=await accessToken(),name="family_history_begin_evidence_upload",args={operationId:"synthetic-recovery",personId:String(personId),title:"Synthetic evidence",fileName:"fixture",contentType:"text/plain",sizeBytes:1,sha256:"a".repeat(64)};
 const call=()=>t.fetch("/mcp",modernRequest("tools/call",token,{name,arguments:args},name));
 await call();const expiresAt=await t.run(async ctx=>{const session=await ctx.db.query("mediaUploadSessions").first();await ctx.db.patch(session!._id,{putState:"failed",putUncertain:true});return session!.expiresAt;});
 const {EvidenceB2Store}=await import("../lib/media/evidenceB2");const head=vi.spyOn(EvidenceB2Store.prototype,"head").mockRejectedValue(new Error("Synthetic unavailable"));
 try {
  const result=(await (await call()).json()).result;
  expect(result).toMatchObject({isError:true,structuredContent:{code:"UPLOAD_ATTEMPT_CLOSED",remaining:0,resetsAt:new Date(expiresAt).toISOString(),error:{code:"UPLOAD_ATTEMPT_CLOSED",recovery:expect.stringContaining("new upload now")}}});
  expect(result.content[0].text).toContain("same operation ID");expect(result.content[0].text).toContain("keeps its reserved room");
 }finally{head.mockRestore();}
});

test("zero-click MCP flow: playbooks, GEDCOM import, search fsId/proofLevel, audit promotion, and multi-person upload boundary", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "development");
  vi.stubEnv("CONVEX_SITE_URL", "https://relay.example.test");
  for (const kind of ["PRIVATE", "PUBLIC"]) {
    for (const [key, value] of Object.entries({ ENDPOINT: "https://storage.example.test", REGION: "synthetic", BUCKET: `synthetic-${kind.toLowerCase()}`, KEY_ID: "synthetic-test-key", APPLICATION_KEY: "synthetic-test-value" })) {
      vi.stubEnv(`B2_${kind}_${key}`, value);
    }
  }
  const token = await accessToken();
  const call = async (name: string, args: Record<string, unknown>, bearer = token) =>
    (await (await t.fetch("/mcp", modernRequest("tools/call", bearer, { name, arguments: args }, name))).json()).result;

  // 1. Built-in playbooks & archives are readable over MCP (compact by default, opt-in full text + archives).
  const playbookIndex = await call("family_history_get_playbooks", {});
  expect(playbookIndex.isError).not.toBe(true);
  expect(playbookIndex.structuredContent.totalCount).toBeGreaterThanOrEqual(5);
  expect(playbookIndex.structuredContent.playbooks[0].text).toBeUndefined();
  expect(playbookIndex.structuredContent.archives).toBeUndefined();

  const fullPlaybook = await call("family_history_get_playbooks", { playbookId: "import-whole-tree", includeArchives: true });
  expect(fullPlaybook.isError).not.toBe(true);
  expect(fullPlaybook.structuredContent.playbook.text).toContain("family_history_import_tree_batch");
  expect(fullPlaybook.structuredContent.archives.length).toBeGreaterThanOrEqual(3);

  const missingPlaybook = await call("family_history_get_playbooks", { playbookId: "does-not-exist" });
  expect(missingPlaybook.isError).toBe(true);
  expect(missingPlaybook.structuredContent.error.code).toBe("NOT_FOUND");

  // 2. GEDCOM import over MCP works in one call without website clicks.
  const gedcom = [
    "0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8",
    "0 @I1@ INDI", "1 NAME Nora /Alcott/", "1 SEX F", "1 BIRT", "2 DATE 1885", "1 DEAT", "2 DATE 1952",
    "0 @I2@ INDI", "1 NAME Caleb /Alcott/", "1 SEX M", "1 BIRT", "2 DATE 1883", "1 DEAT", "2 DATE 1948",
    "0 @F1@ FAM", "1 HUSB @I2@", "1 WIFE @I1@",
    "0 TRLR",
  ].join("\n");
  const imported = await call("family_history_import_gedcom", { importKey: "wire-ged-1", text: gedcom });
  expect(imported.isError).not.toBe(true);
  expect(imported.structuredContent).toMatchObject({ status: "imported", added: { person: 2, relationship: 1, event: 4, source: 0 } });

  // 3. Search returns proofLevel on GEDCOM people and fsId on FamilySearch people.
  const fsSaved = await call("family_history_save_person", {
    operationId: "fs-person-search-1",
    mode: "create",
    createKey: "fs-person-search-1",
    fsId: "KWCJ-RN4",
    name: { given: "Martha", surname: "Alcott" },
    sex: "female",
    living: false,
    proofLevel: "harvested",
  });
  expect(fsSaved.isError).not.toBe(true);
  const searched = await call("family_history_search", { query: "Alcott", kinds: ["person"] });
  expect(searched.isError).not.toBe(true);
  expect(searched.structuredContent.results).toHaveLength(3);
  const nora = searched.structuredContent.results.find((row: { name: string }) => row.name === "Nora Alcott");
  const caleb = searched.structuredContent.results.find((row: { name: string }) => row.name === "Caleb Alcott");
  const martha = searched.structuredContent.results.find((row: { name: string }) => row.name === "Martha Alcott");
  expect(martha.fsId).toBe("KWCJ-RN4");
  expect(nora.proofLevel).toBe("harvested");

  // 4. AI can record spellingVariants and promote harvested -> audited ONLY with a proofAuditNote,
  // records personHistory for proof/spelling edits, and cannot set accepted or downgrade human-accepted.
  const missingNote = await call("family_history_save_person", {
    operationId: "audit-nora-no-note",
    mode: "update",
    personId: nora.id,
    expectedUpdatedAt: nora.updatedAt,
    proofLevel: "audited",
  });
  expect(missingNote.isError).toBe(true);
  expect(missingNote.structuredContent.error.code).toBe("VALIDATION_ERROR");

  const harvestedWithNote = await call("family_history_save_person", {
    operationId: "audit-nora-harvested-note",
    mode: "update",
    personId: nora.id,
    expectedUpdatedAt: nora.updatedAt,
    proofLevel: "harvested",
    proofAuditNote: "Should not be accepted on harvested",
  });
  expect(harvestedWithNote.isError).toBe(true);
  expect(harvestedWithNote.structuredContent.error.code).toBe("VALIDATION_ERROR");

  const promoted = await call("family_history_save_person", {
    operationId: "audit-nora-1",
    mode: "update",
    personId: nora.id,
    expectedUpdatedAt: nora.updatedAt,
    proofLevel: "audited",
    proofAuditNote: "Cross-checked 1900 US Census and 1952 Utah death certificate; birth year matches within 1 year.",
    spellingVariants: [{ variant: "Allcott", note: "1900 US Census" }],
  });
  expect(promoted.isError).not.toBe(true);
  const afterAudit = await call("family_history_search", { query: "Nora Alcott", kinds: ["person"] });
  expect(afterAudit.structuredContent.results[0].proofLevel).toBe("audited");
  const noraDoc = await t.run(ctx => ctx.db.get(ctx.db.normalizeId("persons", nora.id)!));
  expect(noraDoc?.proofProvenance?.whyLeading).toContain("1900 US Census");
  const noraHistory1 = await t.run(ctx => ctx.db.query("personHistory")
    .withIndex("by_person_sequence", q => q.eq("personId", ctx.db.normalizeId("persons", nora.id)!))
    .collect());
  expect(noraHistory1).toHaveLength(1);
  expect(noraHistory1[0].fields).toEqual(expect.arrayContaining(["proofLevel", "proofProvenance", "spellingVariants"]));

  // Updating spellingVariants alone also writes personHistory.
  const spellingOnly = await call("family_history_save_person", {
    operationId: "spelling-nora-2",
    mode: "update",
    personId: nora.id,
    expectedUpdatedAt: promoted.structuredContent.person.updatedAt,
    spellingVariants: [{ variant: "Allcott", note: "1900 US Census" }, { variant: "Alcot", note: "1910 US Census" }],
  });
  expect(spellingOnly.isError).not.toBe(true);
  const noraHistory2 = await t.run(ctx => ctx.db.query("personHistory")
    .withIndex("by_person_sequence", q => q.eq("personId", ctx.db.normalizeId("persons", nora.id)!))
    .collect());
  expect(noraHistory2).toHaveLength(2);
  expect(noraHistory2[1].fields).toEqual(["spellingVariants"]);

  // Updating proofAuditNote on an already-audited person writes personHistory for proofProvenance.
  const noteRefresh = await call("family_history_save_person", {
    operationId: "audit-note-nora-3",
    mode: "update",
    personId: nora.id,
    expectedUpdatedAt: spellingOnly.structuredContent.person.updatedAt,
    proofLevel: "audited",
    proofAuditNote: "Added 1910 and 1920 census cross-checks confirming Alcot spelling variant.",
  });
  expect(noteRefresh.isError).not.toBe(true);
  const noraHistory3 = await t.run(ctx => ctx.db.query("personHistory")
    .withIndex("by_person_sequence", q => q.eq("personId", ctx.db.normalizeId("persons", nora.id)!))
    .collect());
  expect(noraHistory3).toHaveLength(3);
  expect(noraHistory3[2].fields).toEqual(["proofProvenance"]);

  // Refuses human-only proof rungs.
  const badRung = await call("family_history_save_person", {
    operationId: "audit-nora-bad",
    mode: "update",
    personId: nora.id,
    expectedUpdatedAt: noteRefresh.structuredContent.person.updatedAt,
    proofLevel: "accepted",
  });
  expect(badRung.isError).toBe(true);

  // Refuses changing proofLevel once the human accepted the person.
  await t.run(async ctx => {
    await ctx.db.patch(ctx.db.normalizeId("persons", nora.id)!, { proofLevel: "accepted" });
  });
  const locked = await call("family_history_save_person", {
    operationId: "audit-nora-locked",
    mode: "update",
    personId: nora.id,
    expectedUpdatedAt: noteRefresh.structuredContent.person.updatedAt,
    proofLevel: "audited",
    proofAuditNote: "Attempting to alter a human-accepted person must be forbidden.",
  });
  expect(locked.isError).toBe(true);
  expect(locked.structuredContent.error.code).toBe("FORBIDDEN");

  // 5. Multi-person evidence upload links multiple household people in one upload, enforces selected_people
  // boundaries at transport entry, and refuses completion if any attached person is archived mid-flight.
  const multiUpload = await call("family_history_begin_evidence_upload", {
    operationId: "census-household-upload-1",
    personId: nora.id,
    additionalPersonIds: [caleb.id, nora.id],
    title: "1900 Census Household",
    fileName: "1900-census.jpg",
    contentType: "image/jpeg",
    sizeBytes: 1024,
    sha256: "b".repeat(64),
  });
  expect(multiUpload.isError).not.toBe(true);
  const session = await t.run(ctx => ctx.db.query("mediaUploadSessions").withIndex("by_owner_operation", q => q.eq("vaultOwnerId", SUBJECT).eq("operationId", "census-household-upload-1")).unique());
  expect(session?.personIds.map(String)).toEqual([nora.id, caleb.id]);

  // Narrow grant permitting ONLY Nora refuses additionalPersonIds containing Caleb before creating any session.
  await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: "narrow-media-client", boundary: { kind: "selected_people", personIds: [nora.id] } });
  const narrowToken = await accessToken("narrow-media-client");
  const blockedUpload = await call("family_history_begin_evidence_upload", {
    operationId: "census-household-blocked-1",
    personId: nora.id,
    additionalPersonIds: [caleb.id],
    title: "Blocked Census Household",
    fileName: "1900-census.jpg",
    contentType: "image/jpeg",
    sizeBytes: 1024,
    sha256: "c".repeat(64),
  }, narrowToken);
  expect(blockedUpload.isError).toBe(true);
  expect(blockedUpload.structuredContent.error.code).toBe("OUTSIDE_GRANT_BOUNDARY");
  const blockedSession = await t.run(ctx => ctx.db.query("mediaUploadSessions").withIndex("by_owner_operation", q => q.eq("vaultOwnerId", SUBJECT).eq("operationId", "census-household-blocked-1")).unique());
  expect(blockedSession).toBeNull();

  // If an additional attached person is archived mid-upload, finish refuses with NOT_FOUND,
  // while settling an in-flight multipart part still releases activeParts cleanly so restoring allows retry.
  await t.run(async ctx => {
    await ctx.db.patch(session!._id, { multipartUploadId: "mp-test-1", partSizeBytes: 5_242_880, activeParts: [1] });
    await ctx.db.patch(ctx.db.normalizeId("persons", caleb.id)!, { archivedAt: Date.now() });
  });
  const archivedFinish = await call("family_history_finish_evidence_upload", {
    operationId: "census-household-upload-1",
    uploadRef: session!.ref,
  });
  expect(archivedFinish.isError).toBe(true);
  expect(archivedFinish.structuredContent.error.code).toBe("NOT_FOUND");
  // Settle in-flight part while Caleb is archived -> clears activeParts instead of stranding part 1.
  await t.mutation(internal.mediaEvidenceControl.settleEvidencePut, {
    uploadRef: session!.ref,
    relayTokenHash: session!.relayTokenHash,
    partNumber: 1,
    succeeded: false,
    uncertain: false,
  });
  const settledSession = await t.run(ctx => ctx.db.get(session!._id));
  expect(settledSession?.activeParts).toEqual([]);
  // Restoring Caleb allows relayAuthorization for part 1 to retry cleanly.
  await t.run(async ctx => {
    await ctx.db.patch(ctx.db.normalizeId("persons", caleb.id)!, { archivedAt: undefined });
  });
  const retriedRelay = await t.mutation(internal.mediaEvidenceControl.relayAuthorization, {
    uploadRef: session!.ref,
    relayTokenHash: session!.relayTokenHash,
    partNumber: 1,
  });
  expect(retriedRelay?.multipartUploadId).toBe("mp-test-1");
});

test("empty-vault onboarding, homePerson PID resolution, truthful familySearchAccess, queue object schemas, and Gap Radar hint", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const token = await accessToken();
  const call = async (name: string, args: Record<string, unknown>) =>
    (await (await t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: args }, name))).json()).result;

  // 1. Connection & empty-vault brief surface explicit onboarding and browser_required FamilySearch status.
  const conn = await call("family_history_connection", {});
  expect(conn.isError).not.toBe(true);
  expect(conn.structuredContent.familySearchAccess).toBe("browser_required");

  const emptyBrief = await call("family_history_get_brief", {});
  expect(emptyBrief.isError).not.toBe(true);
  expect(emptyBrief.structuredContent).toMatchObject({
    emptyVault: true,
    homePerson: null,
    familySearchAccess: "browser_required",
    nextRecommendedTool: "family_history_get_playbooks",
    onboarding: {
      status: "empty_vault",
      homePersonConfigured: false,
      recommendedPlaybookId: "start-with-what-you-know",
      familySearchAccess: "browser_required",
    },
  });
  expect(emptyBrief.structuredContent.onboarding.askPerson.length).toBeGreaterThanOrEqual(2);
  expect(emptyBrief.structuredContent.onboarding.familySearchNote).toContain("RootsMagic");

  // 2. Empty-vault Gap Radar returns an actionable hint under 2,048 bytes.
  const emptyRadar = await call("family_history_get_gap_radar", {});
  expect(emptyRadar.isError).not.toBe(true);
  expect(emptyRadar.structuredContent).toMatchObject({
    emptyVault: true,
    nextRecommendedTool: "family_history_get_playbooks",
    priorities: [],
  });
  expect(emptyRadar.structuredContent.hint).toContain("import-whole-tree");
  expect(new TextEncoder().encode(JSON.stringify(emptyRadar.structuredContent)).byteLength).toBeLessThanOrEqual(2_048);

  // 3. Configuring Home Person PID updates brief before and after that person is imported.
  const owner = t.withIdentity({ subject: SUBJECT });
  const badPid = await owner.mutation(api.yourData.saveVaultInstructions, {
    vaultOwnerId: SUBJECT, homePersonFsId: "bad pid with spaces!",
    instructionsMarkdown: "", citationStyle: "", priorityLines: [], storyVoice: "", expectedUpdatedAt: null,
  });
  expect(badPid.ok).toBe(false);
  const savedPid = await owner.mutation(api.yourData.saveVaultInstructions, {
    vaultOwnerId: SUBJECT, homePersonFsId: "kwcj-rn4",
    instructionsMarkdown: "Focus on 4 generations first.", citationStyle: "", priorityLines: [], storyVoice: "", expectedUpdatedAt: null,
  });
  expect(savedPid.ok).toBe(true);

  const briefWithHomePid = await call("family_history_get_brief", {});
  expect(briefWithHomePid.structuredContent).toMatchObject({
    emptyVault: true,
    homePerson: { fsId: "KWCJ-RN4", vaultPersonId: null },
    onboarding: { homePersonConfigured: true },
  });
  expect(briefWithHomePid.structuredContent.onboarding.askPerson).toHaveLength(2);

  // Legacy mixed-case fsId buried behind 15 newer profiles + 9 archived duplicates still resolves homePerson.
  const legacyMixedId = await t.run(async ctx => {
    for (let i = 0; i < 9; i++) {
      await ctx.db.insert("persons", {
        vaultOwnerId: SUBJECT, fsId: "KWCJ-RN4", name: { given: `Archived ${i}`, surname: "Reed" },
        sex: "unknown", living: false, researchStatus: "basic", archivedAt: 100 + i, createdAt: 100 + i, updatedAt: 100 + i,
      });
    }
    const id = await ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT, fsId: "KwCj-Rn4", name: { given: "Morgan", surname: "Reed" },
      sex: "unknown", living: true, researchStatus: "basic", createdAt: 200, updatedAt: 200,
    });
    for (let i = 0; i < 15; i++) {
      await ctx.db.insert("persons", {
        vaultOwnerId: SUBJECT, name: { given: `Newer ${i}`, surname: "Reed" },
        sex: "unknown", living: true, researchStatus: "basic", createdAt: 300 + i, updatedAt: 300 + i,
      });
    }
    return id;
  });
  const briefLegacyMixed = await call("family_history_get_brief", {});
  expect(briefLegacyMixed.structuredContent).toMatchObject({
    emptyVault: false,
    homePerson: { fsId: "KWCJ-RN4", vaultPersonId: String(legacyMixedId) },
    nextRecommendedTool: "family_history_search",
  });
  expect(briefLegacyMixed.structuredContent.onboarding).toBeUndefined();

  // Saving a newer person with lowercase fsId normalizes to uppercase and takes precedence by updatedAt.
  const createdHome = await call("family_history_save_person", {
    operationId: "home-person-create",
    mode: "create",
    createKey: "home-person-create",
    fsId: "kwcj-rn4",
    name: { given: "Morgan", surname: "Reed" },
    sex: "unknown",
    living: true,
  });
  expect(createdHome.isError).not.toBe(true);
  const homeId = createdHome.structuredContent.person.id;
  const savedHomeDoc = await t.run(ctx => ctx.db.get(ctx.db.normalizeId("persons", homeId)!));
  expect(savedHomeDoc?.fsId).toBe("KWCJ-RN4");

  const briefPopulated = await call("family_history_get_brief", {});
  expect(briefPopulated.structuredContent).toMatchObject({
    emptyVault: false,
    homePerson: { fsId: "KWCJ-RN4", vaultPersonId: homeId },
    nextRecommendedTool: "family_history_search",
  });
  expect(briefPopulated.structuredContent.onboarding).toBeUndefined();

  // Restricted internal brief must not leak homePersonFsId inside vaultInstructions.
  const restrictedBrief = await t.query(internal.mcpFamilyHistory.getBrief, {
    principal: { subject: SUBJECT, issuer: ISSUER, clientId: CLIENT_ID, scopes: [] },
    wholeWorkspace: false,
    suggestionPersonIds: [],
  });
  expect(restrictedBrief.homePerson).toBeNull();
  expect(restrictedBrief.vaultInstructions?.homePersonFsId).toBeUndefined();

  // Read-only grant on an empty vault never recommends write tools in get_brief or get_gap_radar.
  const tReadOnly = convexTest(schema, modules);
  await seedGrant(tReadOnly, { vaultOwnerId: SUBJECT, clientId: "ro-onboard", issuer: ISSUER, scopes: ["family_history:context:read"] });
  const roToken = await accessToken("ro-onboard");
  const roCall = async (name: string, args: Record<string, unknown>) =>
    (await (await tReadOnly.fetch("/mcp", modernRequest("tools/call", roToken, { name, arguments: args }, name))).json()).result;
  const roBrief = await roCall("family_history_get_brief", {});
  expect(roBrief.structuredContent).toMatchObject({
    emptyVault: true,
    nextRecommendedTool: "family_history_connection",
    onboarding: { canImport: false },
  });
  expect(roBrief.structuredContent.onboarding.familySearchNote).not.toContain("family_history_import_gedcom");
  const roRadar = await roCall("family_history_get_gap_radar", {});
  expect(roRadar.structuredContent).toMatchObject({ emptyVault: true, nextRecommendedTool: "family_history_connection" });
  expect(roRadar.structuredContent.hint).not.toContain("family_history_import_gedcom");

  const livingOnlyRadar = await call("family_history_get_gap_radar", {});
  expect(livingOnlyRadar.structuredContent.emptyVault).toBeUndefined();
  expect(livingOnlyRadar.structuredContent.hint).toContain("living");

  // 4. Queue tools expose top-level type: "object" with action enums in tools/list,
  // while family_history_describe_tools exposes exact per-action branch schemas.
  const listed = await (await t.fetch("/mcp", modernRequest("tools/list", token))).json();
  const tools = listed.result.tools as Array<{ name: string; inputSchema: Record<string, unknown> }>;
  const getQueueTool = tools.find(tool => tool.name === "family_history_get_queue")!;
  const updateQueueTool = tools.find(tool => tool.name === "family_history_update_queue")!;
  expect(getQueueTool.inputSchema).toMatchObject({
    type: "object",
    required: ["action"],
    properties: { action: { enum: ["list", "detail"] } },
  });
  expect(updateQueueTool.inputSchema).toMatchObject({
    type: "object",
    required: expect.arrayContaining(["action", "operationId", "queueItemId", "expectedVersion"]),
    properties: { action: { enum: expect.arrayContaining(["archive", "restore", "claim", "checkpoint", "request_user_action", "complete", "fail"]) } },
  });
  const describedQueue = await call("family_history_describe_tools", { names: ["family_history_get_queue", "family_history_update_queue"] });
  expect(describedQueue.isError).not.toBe(true);
  const describedGetQueue = describedQueue.structuredContent.tools[0].inputSchema;
  const describedUpdateQueue = describedQueue.structuredContent.tools[1].inputSchema;
  expect(Array.isArray(describedGetQueue.oneOf)).toBe(true);
  expect(Array.isArray(describedUpdateQueue.oneOf)).toBe(true);

  // Valid list without explicit limit succeeds using default 25; list with limit > 50 or foreign queueItemId fails; empty {} fails.
  const queueOk = await call("family_history_get_queue", { action: "list" });
  expect(queueOk.isError).not.toBe(true);
  const queueEmpty = await call("family_history_get_queue", {});
  expect(queueEmpty.isError).toBe(true);
  const queueBadLimit = await call("family_history_get_queue", { action: "list", limit: 60 });
  expect(queueBadLimit.isError).toBe(true);
  const queueWrongField = await call("family_history_get_queue", { action: "list", queueItemId: homeId });
  expect(queueWrongField.isError).toBe(true);
  // Playbook text spells out browser requirement, RootsMagic fallback, all descendants, and closing report.
  const playbook = await call("family_history_get_playbooks", { playbookId: "import-whole-tree" });
  expect(playbook.structuredContent.playbook.text).toContain("familySearchAccess");
  expect(playbook.structuredContent.playbook.text).toContain("RootsMagic");
  expect(playbook.structuredContent.playbook.text).toContain("all descendant branches");
  expect(playbook.structuredContent.playbook.text).toContain("Report the four-generation coverage");
  expect(playbook.structuredContent.playbook.tools).toContain("family_history_get_playbooks");
});

test("Round 2 ergonomics: Gap Radar gaps vs awaitingReview, tree batch personId/placeId/auto-place/uppercase PID regex, archive flags, and upload storageNote", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  vi.stubEnv("MEDIA_STORAGE_ENVIRONMENT", "development");
  vi.stubEnv("CONVEX_SITE_URL", "https://relay.example.test");
  for (const kind of ["PRIVATE", "PUBLIC"]) {
    for (const [key, value] of Object.entries({ ENDPOINT: "https://storage.example.test", REGION: "synthetic", BUCKET: `synthetic-${kind.toLowerCase()}`, KEY_ID: "synthetic-test-key", APPLICATION_KEY: "synthetic-test-value" })) {
      vi.stubEnv(`B2_${kind}_${key}`, value);
    }
  }
  const token = await accessToken();
  const call = async (name: string, args: Record<string, unknown>) =>
    (await (await t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: args }, name))).json()).result;

  // 1. Published JSON Schema for import_tree_batch accepts uppercase PIDs like KWCJ-4XD.
  const described = await call("family_history_describe_tools", { names: ["family_history_import_tree_batch"] });
  type SchemaNode = { $ref?: string; pattern?: string; items?: SchemaNode; properties?: Record<string, SchemaNode>; $defs?: Record<string, SchemaNode> };
  const batchSchema = described.structuredContent.tools[0].inputSchema as SchemaNode;
  const resolveSchema = (node: SchemaNode | undefined): SchemaNode =>
    node?.$ref && batchSchema.$defs ? batchSchema.$defs[node.$ref.slice("#/$defs/".length)] : (node ?? {});
  const personSchema = resolveSchema(resolveSchema(batchSchema.properties?.people).items);
  const fsIdPattern = resolveSchema(personSchema.properties?.fsId).pattern!;
  expect(new RegExp(fsIdPattern).test("KWCJ-4XD")).toBe(true);
  expect(new RegExp(fsIdPattern).test("kwcj-4xd")).toBe(true);

  // 2. Archive directory includes high-yield free sources with truthful capability flags & URLs.
  const playbooksWithArchives = await call("family_history_get_playbooks", { includeArchives: true });
  type ArchiveEntry = { name: string; era: string; href: string; needsLogin: boolean; needsBrowserJS: boolean; freeImages: boolean };
  const allArchiveEntries = (playbooksWithArchives.structuredContent.archives as Array<{ entries: ArchiveEntry[] }>).flatMap(g => g.entries);
  const byName = new Map(allArchiveEntries.map(e => [e.name, e]));
  expect([...byName.keys()]).toEqual(expect.arrayContaining([
    "Find a Grave",
    "BillionGraves",
    "NARA 1950 U.S. Census",
    "Chronicling America (Library of Congress)",
    "Utah State Archives — Death Certificates",
    "Missouri Digital Heritage — Death Certificates",
  ]));
  expect(byName.get("BillionGraves")).toMatchObject({ needsLogin: true, freeImages: false });
  expect(byName.get("Chronicling America (Library of Congress)")?.href).toContain("www.loc.gov/collections/chronicling-america");
  expect(byName.get("Missouri Digital Heritage — Death Certificates")).toMatchObject({
    era: "1910–1975",
    href: "https://s1.sos.mo.gov/records/Archives/ArchivesMvc/DeathCertificates",
  });
  expect(byName.get("Utah State Archives — Death Certificates")).toMatchObject({
    era: "1905–1970",
    href: "https://archives.utah.gov/research/index-death/",
  });
  expect(byName.get("National Archives of Ireland genealogy collections")?.freeImages).toBe(false);
  for (const entry of allArchiveEntries) {
    expect(typeof entry.needsLogin).toBe("boolean");
    expect(typeof entry.needsBrowserJS).toBe("boolean");
    expect(typeof entry.freeImages).toBe("boolean");
  }

  // 3. Seed two owned geocoded places linked explicitly via placeId on birth, death, and events.
  const [explicitPlaceId, cemeteryPlaceId] = await t.run(async ctx => {
    const p1 = await ctx.db.insert("places", {
      vaultOwnerId: SUBJECT, name: "Logan", fullName: "Logan, Cache, Utah, United States", type: "city",
      latitude: 41.737, longitude: -111.8338, createdAt: 1, updatedAt: 1,
    });
    const p2 = await ctx.db.insert("places", {
      vaultOwnerId: SUBJECT, name: "Salt Lake City Cemetery", fullName: "Salt Lake City Cemetery, Salt Lake, Utah", type: "cemetery",
      latitude: 40.774, longitude: -111.860, createdAt: 1, updatedAt: 1,
    });
    return [String(p1), String(p2)];
  });

  // 4. import_tree_batch returns fsId + personId/recordId on people and links explicit placeId on vitals & events.
  const imported = await call("family_history_import_tree_batch", {
    importKey: "r2-ergonomics",
    batchIndex: 0,
    people: [
      {
        fsId: "KWCJ-4XD",
        name: { given: "John", surname: "Jarvie" },
        sex: "male",
        living: false,
        birth: { date: "1870", placeId: explicitPlaceId },
        death: { date: "1945", place: "Logan, Cache, Utah, United States", placeId: explicitPlaceId },
      },
      {
        fsId: "KWCJ-5XE",
        name: { given: "Jennie", surname: "Jarvie" },
        sex: "female",
        living: false,
        death: { date: "1950" },
      },
    ],
    relationships: [
      { fsId: "rel-couple-1", type: "Couple", person1FsId: "KWCJ-4XD", person2FsId: "KWCJ-5XE" },
    ],
    events: [
      { importKey: "burial-1", personFsId: "KWCJ-4XD", type: "burial", date: "1945", place: "Salt Lake City Cemetery, Salt Lake, Utah", placeId: cemeteryPlaceId },
    ],
    sources: [
      { importKey: "fg-1", title: "Find a Grave Memorial", type: "headstone", citations: [{ importKey: "fg-c1", personFsId: "KWCJ-4XD" }] },
    ],
  });
  expect(imported.isError).not.toBe(true);
  const johnRes = (imported.structuredContent.results as Array<{ kind: string; fsId?: string; personId?: string; recordId?: string }>)
    .find(r => r.kind === "person" && r.fsId === "KWCJ-4XD")!;
  expect(johnRes.personId).toBeTruthy();
  expect(johnRes.recordId).toBe(johnRes.personId);

  const [johnDoc, burialEvent] = await t.run(async ctx => [
    await ctx.db.get(ctx.db.normalizeId("persons", johnRes.personId!)!),
    await ctx.db.query("events").withIndex("by_owner_import_key", q => q.eq("vaultOwnerId", SUBJECT).eq("importKey", "burial-1")).unique(),
  ]);
  expect(johnDoc?.birth?.place).toEqual({ original: "Logan, Cache, Utah, United States", placeId: explicitPlaceId });
  expect(johnDoc?.death?.place).toEqual({ original: "Logan, Cache, Utah, United States", placeId: explicitPlaceId });
  expect(burialEvent?.place).toEqual({ original: "Salt Lake City Cemetery, Salt Lake, Utah", placeId: cemeteryPlaceId });

  // 5. Gap Radar splits truly missing (`gaps`) vs recorded awaiting review (`awaitingReview`).
  const johnRadar = await call("family_history_get_gap_radar", { personId: johnRes.personId });
  expect(johnRadar.isError).not.toBe(true);
  expect(johnRadar.structuredContent.facets).toMatchObject({
    birth: "unverified",
    death: "unverified",
    spouses: "unverified",
    burial: "unverified",
    places: "ok",
    sources: "ok",
    parents: "missing",
    census: "missing",
  });
  expect(johnRadar.structuredContent.gaps).toEqual(["parents", "census"]);
  expect(johnRadar.structuredContent.awaitingReview).toEqual(["birth", "death", "spouses", "burial"]);
  expect(johnRadar.structuredContent.conflicts).toEqual([]);

  const overviewRadar = await call("family_history_get_gap_radar", {});
  const johnOverview = (overviewRadar.structuredContent.priorities as Array<{ id: string; gaps: string[]; awaitingReview: string[]; conflicts: string[] }>)
    .find(p => p.id === johnRes.personId);
  expect(johnOverview).toMatchObject({
    gaps: ["parents", "census"],
    awaitingReview: ["birth", "death", "spouses", "burial"],
    conflicts: [],
  });

  // 5b. Selected-people grant must NOT fabricate awaitingReview for zero-relationship facets marked unverified by scope.
  const isolatedDeceasedId = await t.run(async ctx =>
    String(await ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT,
      name: { given: "Solo", surname: "Ancestor" },
      sex: "male",
      living: false,
      death: { date: { original: "1920", year: 1920 } },
      researchStatus: "basic",
      createdAt: 1,
      updatedAt: 1,
    })),
  );
  await seedGrant(t, {
    vaultOwnerId: SUBJECT,
    clientId: "r2-selected-scope",
    issuer: ISSUER,
    boundary: { kind: "selected_people", personIds: [isolatedDeceasedId] },
  });
  const scopedClient = await connectOfficialClient(t, await accessToken("r2-selected-scope"));
  try {
    const scopedRadar = await scopedClient.callTool({ name: "family_history_get_gap_radar", arguments: { personId: isolatedDeceasedId } });
    expect(scopedRadar.structuredContent).toMatchObject({
      facets: { parents: "unverified", spouses: "unverified" },
    });
    expect(scopedRadar.structuredContent.awaitingReview).not.toContain("parents");
    expect(scopedRadar.structuredContent.awaitingReview).not.toContain("spouses");
    expect(scopedRadar.structuredContent.awaitingReview).toContain("death");
  } finally {
    await scopedClient.close();
  }

  // 5c. Whole-workspace deceased person with ONE accepted biological parent and zero other parent links still flags parents as a missing gap.
  const oneParentChildId = await t.run(async ctx => {
    const parentId = await ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT,
      name: { given: "Accepted", surname: "Father" },
      sex: "male",
      living: false,
      death: { date: { original: "1910", year: 1910 } },
      researchStatus: "basic",
      createdAt: 1,
      updatedAt: 1,
    });
    const childId = await ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT,
      name: { given: "Half", surname: "Linked" },
      sex: "female",
      living: false,
      death: { date: { original: "1950", year: 1950 } },
      researchStatus: "basic",
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("relationships", {
      vaultOwnerId: SUBJECT,
      type: "ParentChild",
      person1: parentId,
      person2: childId,
      reviewStatus: "accepted",
      createdAt: 1,
      updatedAt: 1,
    });
    return String(childId);
  });
  const oneParentRadar = await call("family_history_get_gap_radar", { personId: oneParentChildId });
  expect(oneParentRadar.structuredContent.facets).toMatchObject({ parents: "missing" });
  expect(oneParentRadar.structuredContent.gaps).toContain("parents");
  expect(oneParentRadar.structuredContent.awaitingReview).not.toContain("parents");

  // 6. Media upload replies include storageNote explaining originals + cleaned viewing copies + in-flight holds.
  const uploadBegin = await call("family_history_begin_evidence_upload", {
    operationId: "r2-upload-note-1",
    personId: johnRes.personId,
    title: "Headstone Photo",
    fileName: "headstone.jpg",
    contentType: "image/jpeg",
    sizeBytes: 2048,
    sha256: "d".repeat(64),
  });
  expect(uploadBegin.isError).not.toBe(true);
  expect(uploadBegin.structuredContent.storageNote).toContain("viewing copies");
  expect(uploadBegin.structuredContent.storageNote).toContain("in-flight");
});

test("Round 3 harvest guidance, archive access and research search work through MCP", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const token = await accessToken();
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await t.fetch("/mcp", modernRequest("tools/call", token, { name, arguments: args }, name));
    const { result } = await response.json();
    expect(result.isError, name).not.toBe(true);
    return result.structuredContent;
  };
  const playbooks = await call("family_history_get_playbooks", { playbookId: "import-whole-tree", includeArchives: true });
  expect(playbooks.playbook.text).toContain('deceasedEvidenceNote: "Marked Deceased on FamilySearch person page (PID ...)"');
  expect(playbooks.playbook.text).toMatch(/\*\* mis-attachment flag.*research audit finding.*Hold the citation link/);
  expect(playbooks.playbook.tools).toContain("family_history_save_research_work");
  const archives = new Map<string, unknown>(playbooks.archives.flatMap(
    (region: { entries: Array<{ name: string }> }) => region.entries.map(entry => [entry.name, entry]),
  ));
  for (const [name, host] of [["FreeBMD", "freebmd"], ["FreeCEN", "freecen"], ["FreeREG", "freereg"]]) {
    expect(archives.get(name)).toMatchObject({ href: `https://www.${host}.org.uk/`, needsLogin: false, needsBrowserJS: false, freeImages: false });
  }
  expect(archives.get("ScotlandsPeople")).toMatchObject({
    href: "https://www.scotlandspeople.gov.uk/", needsLogin: true, needsBrowserJS: true, freeImages: false,
  });
  expect(archives.get("BillionGraves")).toMatchObject({
    needsLogin: true, needsBrowserJS: true, freeImages: false, focus: expect.stringMatching(/signed-in browser.*reCAPTCHA/),
  });
  const { tools: [tool] } = await call("family_history_describe_tools", { names: ["family_history_import_tree_batch"] });
  expect(tool.description).toContain('deceasedEvidenceNote: "Marked Deceased on FamilySearch person page (PID ...)"');
  expect(tool.description).toContain("** mis-attachment flags");
  const deceasedEvidenceNote = "Marked Deceased on FamilySearch person page (PID TEST-R3A)";
  const imported = await call("family_history_import_tree_batch", {
    importKey: "round-three-fixture", batchIndex: 0,
    people: [{
      fsId: "TEST-R3A", name: { given: "Synthetic", surname: "Example" }, living: false, deceasedEvidenceNote,
      alternateNames: [{ given: "Altgiven", surname: "Altfamily", type: "married" }],
      spellingVariants: [{ variant: "Oldspelling" }],
    }],
  });
  const personId = imported.results[0].personId;
  const person = await t.run(ctx => ctx.db.get(ctx.db.normalizeId("persons", personId)!));
  expect(person).toMatchObject({ living: false, deceasedEvidenceNote });
  expect(person).not.toHaveProperty("death");

  const saved = await call("family_history_save_records", {
    operationId: "round-three-evidence", summary: "Synthetic evidence",
    evidence: [{
      source: { mode: "create", createKey: "r3-source", title: "Invented register", type: "church_record", repository: null },
      citation: { mode: "create", createKey: "r3-citation", confidence: "high", page: null },
      links: [{ targetType: "person", targetId: personId }],
    }],
  });
  expect(saved.results.evidence[0]).toMatchObject({ status: "created", sourceId: expect.any(String), citationId: expect.any(String) });

  const { research } = await call("family_history_save_research_work", {
    operationId: "round-three-research",
    task: { mode: "create", createKey: "r3-task", personId, title: "Verify the record", type: "verification", description: "Registerpassage" },
    finding: { mode: "create", createKey: "r3-audit", entityType: "person", entityId: personId, summary: "Attachment needs review", details: "Suspectattachment flagged on the source" },
  });
  for (const [query, kind, id] of [
    ["Oldspelling", "person", personId],
    ["Altfamily", "person", personId],
    ["Registerpassage", "research_task", research.task.id],
    ["Suspectattachment", "research_finding", research.finding.id],
  ]) {
    expect(await call("family_history_search", { query })).toMatchObject({ results: [{ kind, id }], totalCount: 1, nextCursor: null });
  }
});

test("Gen 3 milestone fixes: Gap Radar headstone burial source detection, indexed_text source content, Utah Burials archive, and partial-visibility playbook guidance", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await approvedConnection(t);
  const client = await connectOfficialClient(t, await accessToken());
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    expect(res.isError).not.toBe(true);
    return res.structuredContent as Record<string, unknown>;
  };

  try {
    // 1. Archive directory includes Utah Cemeteries & Burials Database (Utah SHPO), and playbook includes indexed_text + partial-visibility Memories notes.
    const playbooks = await call("family_history_get_playbooks", { includeArchives: true });
    type ArchiveEntry = { name: string; href: string; needsLogin: boolean; needsBrowserJS: boolean; freeImages: boolean };
    const archives = (playbooks.archives as Array<{ entries: ArchiveEntry[] }>).flatMap(g => g.entries);
    expect(archives.find(a => a.name === "Utah Cemeteries & Burials Database (Utah SHPO)")).toMatchObject({
      era: "19th century–present",
      href: "https://ushpo.utah.gov/cemetery/",
      needsLogin: false,
      needsBrowserJS: true,
      freeImages: false,
    });
    const wholeTreeReply = await call("family_history_get_playbooks", { playbookId: "import-whole-tree" });
    const wholeTree = wholeTreeReply.playbook as { id: string; text: string };
    expect(wholeTree.text).toContain("indexed_text");
    expect(wholeTree.text).toContain("15 of 16 visible");
    expect(wholeTree.text).toContain("leaving burial undated when no burial date is recorded");
    expect(wholeTree.text).not.toContain("1–3 days");

    // 2. import_tree_batch rejects whitespace-only indexed_text and accepts valid indexed_text + headstone source.
    const blankImportRes = await client.callTool({
      name: "family_history_import_tree_batch",
      arguments: {
        importKey: "gen3-blank-indexed-text",
        batchIndex: 0,
        sources: [
          {
            importKey: "blank-src",
            title: "Blank Scottish Row",
            sourceContents: [{ importKey: "blank-row", kind: "indexed_text", text: " \t\n ", madeBy: "indexer" }],
          },
        ],
      },
    });
    expect(blankImportRes.isError).toBe(true);

    const imported = await call("family_history_import_tree_batch", {
      importKey: "gen3-milestone-check",
      batchIndex: 0,
      people: [
        { fsId: "GEN3-HEAD", name: { given: "Jennie", surname: "BurialSource" }, living: false, death: { date: "1948" } },
        { fsId: "GEN3-REJ", name: { given: "Rejected", surname: "HeadstoneOnly" }, living: false, death: { date: "1940" } },
      ],
      sources: [
        {
          importKey: "fag-jennie",
          title: "Find a Grave Memorial — Jennie",
          type: "headstone",
          citations: [{ importKey: "fag-c1", personFsId: "GEN3-HEAD" }],
          sourceContents: [
            { importKey: "scottish-idx-1", kind: "indexed_text", text: "1871 BARGERY, MARY JANE (Statutory registers Births 644/1 123)", madeBy: "indexer" },
          ],
        },
      ],
    });
    const results = imported.results as Array<{ kind: string; fsId?: string; personId?: string; recordId?: string }>;
    const jennieId = results.find(r => r.kind === "person" && r.fsId === "GEN3-HEAD")!.personId!;
    const rejectedOnlyId = results.find(r => r.kind === "person" && r.fsId === "GEN3-REJ")!.personId!;
    const sourceId = results.find(r => r.kind === "source")!.recordId!;

    // 3. family_history_add_source_content and family_history_save_records preserve verbatim whitespace/CRLF on indexed_text,
    // reject empty/whitespace-only payloads even when reusing contentKey, and stay idempotent for valid replays.
    const verbatimRow = "  1892 STRATHEARN, ISABELLA\r\nStatutory registers Marriages\n";
    const appended = await call("family_history_add_source_content", {
      operationId: "gen3-add-indexed-text",
      sourceId,
      contents: [
        { contentKey: "scot-row-2", kind: "indexed_text", text: verbatimRow, madeBy: { kind: "indexer" } },
      ],
    });
    expect((appended.contentIds as string[]).length).toBe(1);
    const savedContentId = (appended.contentIds as string[])[0];
    const storedAddRow = await t.run(async ctx => ctx.db.get(ctx.db.normalizeId("sourceContents", savedContentId)!));
    expect(storedAddRow?.text).toBe(verbatimRow);

    const emptyReuseAdd = await client.callTool({
      name: "family_history_add_source_content",
      arguments: {
        operationId: "gen3-add-indexed-text-empty-reuse",
        sourceId,
        contents: [
          { contentKey: "scot-row-2", kind: "indexed_text", madeBy: { kind: "indexer" } },
        ],
      },
    });
    expect(emptyReuseAdd.isError).toBe(true);

    const blankReuseAdd = await client.callTool({
      name: "family_history_add_source_content",
      arguments: {
        operationId: "gen3-add-indexed-text-blank-reuse",
        sourceId,
        contents: [
          { contentKey: "scot-row-2", kind: "indexed_text", text: " \t\n ", madeBy: { kind: "indexer" } },
        ],
      },
    });
    expect(blankReuseAdd.isError).toBe(true);

    const validReuseAdd = await call("family_history_add_source_content", {
      operationId: "gen3-add-indexed-text-valid-reuse",
      sourceId,
      contents: [
        { contentKey: "scot-row-2", kind: "indexed_text", text: verbatimRow, madeBy: { kind: "indexer" } },
      ],
    });
    expect(validReuseAdd.contentIds).toEqual([savedContentId]);

    const sourceUpdatedAt = await t.run(async ctx => (await ctx.db.get(ctx.db.normalizeId("sources", sourceId)!))!.updatedAt);
    const emptyReuseSave = await call("family_history_save_records", {
      operationId: "gen3-save-records-empty-reuse",
      summary: "Attempt reusing contentKey without text or fields",
      evidence: [
        {
          source: { mode: "update", sourceId, expectedUpdatedAt: sourceUpdatedAt },
          citation: { mode: "create", createKey: "gen3-empty-reuse-cit", confidence: "low" },
          contents: [{ contentKey: "scot-row-2", kind: "indexed_text", madeBy: { kind: "indexer" } }],
        },
      ],
    });
    const evidenceResults = (emptyReuseSave.results as { evidence: Array<{ status: string; reason?: string }> }).evidence;
    expect(evidenceResults).toEqual([
      expect.objectContaining({ status: "failed", reason: expect.stringContaining("VALIDATION_ERROR") }),
    ]);

    const verbatimSaveText = "  Exact text\r\nSecond line\n";
    const saveVerbatim = await call("family_history_save_records", {
      operationId: "gen3-save-records-verbatim",
      summary: "Save indexed_text with verbatim whitespace and CRLF",
      evidence: [
        {
          source: { mode: "update", sourceId, expectedUpdatedAt: sourceUpdatedAt },
          citation: { mode: "create", createKey: "gen3-verbatim-cit", confidence: "high" },
          contents: [{ contentKey: "scot-row-3", kind: "indexed_text", text: verbatimSaveText, madeBy: { kind: "indexer" } }],
        },
      ],
    });
    const savedEvidence = (saveVerbatim.results as { evidence: Array<{ status: string }> }).evidence;
    expect(savedEvidence[0]?.status).toBe("created");
    const storedSaveRow = await t.run(async ctx =>
      ctx.db.query("sourceContents").withIndex("by_source_import_key", q =>
        q.eq("sourceId", ctx.db.normalizeId("sources", sourceId)!).eq("importKey", "mcp:scot-row-3"),
      ).first(),
    );
    expect(storedSaveRow?.text).toBe(verbatimSaveText);

    // 4. Gap Radar sees Jennie's active linked headstone source -> burial moves from gaps into awaitingReview!
    const jennieRadar = await call("family_history_get_gap_radar", { personId: jennieId });
    expect(jennieRadar.facets).toMatchObject({ burial: "unverified" });
    expect(jennieRadar.gaps).not.toContain("burial");
    expect(jennieRadar.awaitingReview).toContain("burial");

    // 5. A headstone source referenced ONLY via a rejected sourceFact (no citationLinks) must still leave burial in gaps!
    await t.run(async ctx => {
      const personObjId = ctx.db.normalizeId("persons", rejectedOnlyId)!;
      const headstoneId = await ctx.db.insert("sources", {
        vaultOwnerId: SUBJECT, title: "Wrong Headstone", type: "headstone", createdAt: 1, updatedAt: 1,
      });
      const citId = await ctx.db.insert("citations", {
        vaultOwnerId: SUBJECT, sourceId: headstoneId, isEvidence: true, confidence: "low", createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("sourceFacts", {
        vaultOwnerId: SUBJECT, personId: personObjId, sourceId: headstoneId, citationId: citId,
        importKey: "rej-headstone-claim", factType: "other", label: "Burial", value: "Wrong cemetery",
        confidence: "low", status: "rejected", createdAt: 1, updatedAt: 1,
      });
    });
    const rejRadar = await call("family_history_get_gap_radar", { personId: rejectedOnlyId });
    expect(rejRadar.facets).toMatchObject({ burial: "missing" });
    expect(rejRadar.gaps).toContain("burial");
    expect(rejRadar.awaitingReview).not.toContain("burial");
  } finally {
    await client.close();
  }
});

test("Gen 4 milestone fixes: captureCoverage, originalAvailability external_only/pending_upload, burial sourceFacts without death conflict, WikiTree archive, and rate-limit-aware Queue cooldown", async () => {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await approvedConnection(t);
  const client = await connectOfficialClient(t, await accessToken());
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    expect(res.isError).not.toBe(true);
    return res.structuredContent as Record<string, unknown>;
  };

  try {
    // 1. Archive directory includes WikiTree with truthful WAF/429 flags and playbook covers Gen 4 workflows.
    const playbooks = await call("family_history_get_playbooks", { includeArchives: true });
    type ArchiveEntry = { name: string; href: string; needsLogin: boolean; needsBrowserJS: boolean; freeImages: boolean };
    const archives = (playbooks.archives as Array<{ entries: ArchiveEntry[] }>).flatMap(g => g.entries);
    expect(archives.find(a => a.name === "WikiTree")).toMatchObject({
      href: "https://www.wikitree.com/",
      needsLogin: false,
      needsBrowserJS: true,
      freeImages: true,
    });
    const wholeTree = (await call("family_history_get_playbooks", { playbookId: "import-whole-tree" })).playbook as { text: string; tools: string[] };
    expect(wholeTree.text).toContain("originalAvailability");
    expect(wholeTree.text).toContain("captureCoverage");
    expect(wholeTree.text).toContain('factType: "burial"');
    expect(wholeTree.text).toContain("readyOnly: true");
    expect(wholeTree.tools).toEqual(expect.arrayContaining(["family_history_add_queue", "family_history_get_queue"]));

    // 2. import_tree_batch persists captureCoverage, originalAvailability, and first-class burial sourceFacts without conflicting with death dates.
    const emptyCoverageErr = await client.callTool({
      name: "family_history_import_tree_batch",
      arguments: {
        importKey: "gen4-bad-cov",
        batchIndex: 0,
        people: [{ fsId: "GEN4-BAD", name: { given: "Bad", surname: "Coverage" }, captureCoverage: {} }],
      },
    });
    expect(emptyCoverageErr.isError).toBe(true);

    const imported = await call("family_history_import_tree_batch", {
      importKey: "gen4-milestone",
      batchIndex: 0,
      people: [
        {
          fsId: "GEN4-MERCY",
          name: { given: "Mercy", surname: "Tolton" },
          sex: "female",
          living: false,
          death: { date: "17 Mar 1899", place: "Beaver, Utah" },
          captureCoverage: { expectedSources: 2, expectedMemories: 3, deferredMediaCount: 1, knownGapCount: 1, note: "1 private memory on FS" },
        },
        {
          fsId: "GEN4-LIV",
          name: { given: "Living", surname: "Descendant" },
          living: true,
          captureCoverage: { expectedSources: 1, expectedMemories: 2, knownGapCount: 0, note: "Private living note must stay redacted in summary" },
        },
      ],
      sources: [
        {
          importKey: "fmp-census-1851",
          title: "1851 England Census (findmypast)",
          type: "census",
          originalAvailability: "external_only",
          citations: [{ importKey: "fmp-c1", personFsId: "GEN4-MERCY" }],
        },
        {
          importKey: "utah-burial-mercy",
          title: "Utah Cemeteries & Burials Database — Mercy Tolton",
          type: "headstone",
          originalAvailability: "pending_upload",
          citations: [{ importKey: "ub-c1", personFsId: "GEN4-MERCY", confidenceScore: 8 }],
          sourceFacts: [
            {
              importKey: "ub-burial-fact",
              citationImportKey: "ub-c1",
              personFsId: "GEN4-MERCY",
              factType: "burial",
              label: "Burial Date",
              value: "20 Mar 1899",
              date: "20 Mar 1899",
              place: "Mountain View Cemetery, Beaver, Utah",
              confidenceScore: 8,
            },
          ],
        },
      ],
    });
    const rows = imported.results as Array<{ kind: string; status: string; fsId?: string; personId?: string; recordId?: string }>;
    const mercyId = rows.find(r => r.kind === "person" && r.fsId === "GEN4-MERCY")!.personId!;
    const livingId = rows.find(r => r.kind === "person" && r.fsId === "GEN4-LIV")!.personId!;
    const utahSourceId = rows.find(r => r.kind === "source" && r.recordId && rows.filter(x => x.kind === "source").indexOf(r) === 1)!.recordId!;

    // Re-importing identical captureCoverage + originalAvailability is unchanged; changing either updates in both dryRun and write.
    const unchangedPreview = await call("family_history_import_tree_batch", {
      importKey: "gen4-milestone",
      batchIndex: 1,
      dryRun: true,
      people: [
        {
          fsId: "GEN4-MERCY",
          name: { given: "Mercy", surname: "Tolton" },
          captureCoverage: { expectedSources: 2, expectedMemories: 3, deferredMediaCount: 1, knownGapCount: 1, note: "1 private memory on FS" },
        },
      ],
      sources: [
        { importKey: "utah-burial-mercy", title: "Utah Cemeteries & Burials Database — Mercy Tolton", originalAvailability: "pending_upload" },
      ],
    });
    expect((unchangedPreview.results as Array<{ status: string }>).map(r => r.status)).toEqual(["unchanged", "unchanged"]);

    const updatedPreview = await call("family_history_import_tree_batch", {
      importKey: "gen4-milestone",
      batchIndex: 1,
      dryRun: true,
      people: [
        {
          fsId: "GEN4-MERCY",
          name: { given: "Mercy", surname: "Tolton" },
          captureCoverage: { expectedSources: 2, expectedMemories: 3, deferredMediaCount: 0, knownGapCount: 1, note: "1 private memory on FS" },
        },
      ],
      sources: [
        { importKey: "utah-burial-mercy", title: "Utah Cemeteries & Burials Database — Mercy Tolton", originalAvailability: "attached" },
      ],
    });
    expect((updatedPreview.results as Array<{ status: string }>).map(r => r.status)).toEqual(["updated", "updated"]);

    const updatedWrite = await call("family_history_import_tree_batch", {
      importKey: "gen4-milestone",
      batchIndex: 1,
      people: [
        {
          fsId: "GEN4-MERCY",
          name: { given: "Mercy", surname: "Tolton" },
          captureCoverage: { expectedSources: 2, expectedMemories: 3, deferredMediaCount: 0, knownGapCount: 1, note: "1 private memory on FS" },
        },
      ],
      sources: [
        { importKey: "utah-burial-mercy", title: "Utah Cemeteries & Burials Database — Mercy Tolton", originalAvailability: "attached" },
      ],
    });
    expect((updatedWrite.results as Array<{ status: string }>).map(r => r.status)).toEqual(["updated", "updated"]);

    // Verify stored source originalAvailability + burial fact auto-accepted WITHOUT conflicting against death 17 Mar 1899.
    const storedCheck = await t.run(async ctx => {
      const fmp = await ctx.db.query("sources").withIndex("by_owner_import_key", q => q.eq("vaultOwnerId", SUBJECT).eq("importKey", "fmp-census-1851")).first();
      const utah = await ctx.db.get(ctx.db.normalizeId("sources", utahSourceId)!);
      const facts = await ctx.db.query("sourceFacts").withIndex("by_owner_person", q => q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", mercyId)!)).collect();
      return { fmp, utah, facts };
    });
    expect(storedCheck.fmp?.originalAvailability).toBe("external_only");
    expect(storedCheck.utah?.originalAvailability).toBe("attached");
    expect(storedCheck.facts).toHaveLength(1);
    expect(storedCheck.facts[0]).toMatchObject({ factType: "burial", status: "ai_accepted", date: "20 Mar 1899" });

    // Gap Radar sees burial as ok and death is NOT contested by the burial date!
    const mercyRadar = await call("family_history_get_gap_radar", { personId: mercyId });
    expect(mercyRadar.facets).toMatchObject({ burial: "ok" });
    expect(mercyRadar.conflicts).not.toContain("death");
    expect(mercyRadar.conflicts).not.toContain("burial");

    // 3. Context summary exposes captureCoverage (redacting free-text note on living people).
    const mercySummary = await call("family_history_get_context", { kind: "person", id: mercyId, view: "summary" });
    expect((mercySummary.person as { captureCoverage?: Record<string, unknown> }).captureCoverage).toMatchObject({
      expectedSources: 2,
      expectedMemories: 3,
      deferredMediaCount: 0,
      knownGapCount: 1,
      note: "1 private memory on FS",
    });
    const livingSummary = await call("family_history_get_context", { kind: "person", id: livingId, view: "summary" });
    const livingCov = (livingSummary.person as { captureCoverage?: Record<string, unknown> }).captureCoverage;
    expect(livingCov).toMatchObject({ expectedSources: 1, expectedMemories: 2, knownGapCount: 0 });
    expect(livingCov?.note).toBeUndefined();

    // Full view and deceased-relative relationships section must ALSO redact living/unknown captureCoverage.note!
    const livingFull = await call("family_history_get_context", { kind: "person", id: livingId, view: "full" });
    expect((livingFull.person as { captureCoverage?: Record<string, unknown> }).captureCoverage?.note).toBeUndefined();
    await t.run(async ctx => {
      await ctx.db.insert("relationships", {
        vaultOwnerId: SUBJECT,
        type: "ParentChild",
        person1: ctx.db.normalizeId("persons", mercyId)!,
        person2: ctx.db.normalizeId("persons", livingId)!,
        reviewStatus: "accepted",
        createdAt: 1,
        updatedAt: 1,
      });
      // Seed an unknown-status row where living=false + livingStatusUnknown=true.
      await ctx.db.insert("persons", {
        vaultOwnerId: SUBJECT,
        fsId: "GEN4-UNK",
        name: { given: "Unknown", surname: "Status" },
        sex: "unknown",
        living: false,
        livingStatusUnknown: true,
        researchStatus: "basic",
        captureCoverage: { expectedSources: 2, note: "Unknown status note must stay private" },
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const mercyRels = await call("family_history_get_context", { kind: "person", id: mercyId, sections: ["relationships"] });
    const livingRel = (mercyRels.relationships as Array<{ relatedPerson: { _id: string; captureCoverage?: Record<string, unknown> } }>)
      .find(r => r.relatedPerson._id === livingId);
    expect(livingRel?.relatedPerson.captureCoverage?.note).toBeUndefined();
    const unknownSummary = await call("family_history_get_context", { kind: "person", id: "GEN4-UNK", view: "summary" });
    expect((unknownSummary.person as { captureCoverage?: Record<string, unknown> }).captureCoverage?.note).toBeUndefined();

    // Dual-identifier source dryRun/write parity: same source updated via fsId and importKey in one batch -> updated, unchanged.
    await t.run(async ctx => {
      await ctx.db.insert("sources", {
        vaultOwnerId: SUBJECT,
        title: "Dual Key Archive Source",
        type: "census",
        fsId: "DUAL-FS-1",
        importKey: "dual-key-1",
        originalAvailability: "pending_upload",
        createdAt: 1,
        updatedAt: 1,
      });
    });
    const fillerSources = Array.from({ length: 32 }, (_, idx) => ({
      importKey: `dual-filler-${idx}`,
      title: `Filler Source ${idx}`,
    }));
    const dualBatch = {
      importKey: "gen4-dual-source-parity",
      batchIndex: 0,
      sources: [
        {
          fsId: "DUAL-FS-1",
          title: "Dual Key Archive Source",
          originalAvailability: "attached" as const,
          citations: [{ importKey: "dual-cit-1", personFsId: "GEN4-MERCY", field: "death" }],
        },
        ...fillerSources,
        {
          importKey: "dual-key-1",
          title: "Dual Key Archive Source",
          originalAvailability: "attached" as const,
          citations: [{ importKey: "dual-cit-1", personFsId: "GEN4-MERCY", field: "death" }],
        },
      ],
    };
    const dualDry = await call("family_history_import_tree_batch", { ...dualBatch, dryRun: true });
    const dualWrite = await call("family_history_import_tree_batch", dualBatch);
    const dualDryStatuses = (dualDry.results as Array<{ status: string }>).map(r => r.status);
    const dualWriteStatuses = (dualWrite.results as Array<{ status: string }>).map(r => r.status);
    expect(dualDryStatuses).toEqual(dualWriteStatuses);
    expect(dualDryStatuses[0]).toBe("updated");
    expect(dualDryStatuses[dualDryStatuses.length - 1]).toBe("unchanged");

    // Legacy unstructured other/Burial (value only) conflicts with incoming first-class burial claim even when the new claim also includes a place!
    const legacyBurialTest = await call("family_history_import_tree_batch", {
      importKey: "gen4-legacy-burial",
      batchIndex: 0,
      people: [{ fsId: "GEN4-LEGBUR", name: { given: "Legacy", surname: "Burial" }, living: false, death: { date: "17 Mar 1899" } }],
    });
    const legBurId = (legacyBurialTest.results as Array<{ personId?: string }>)[0]!.personId!;
    await call("family_history_save_records", {
      operationId: "gen4-legacy-burial-other",
      summary: "Seed legacy unstructured other/Burial claim dated 2 Jan 1900",
      evidence: [
        {
          source: { mode: "create", createKey: "leg-bur-src-1", title: "Cemetery Index 1", type: "headstone" },
          citation: { mode: "create", createKey: "leg-bur-cit-1", confidence: "high" },
          facts: [{ factKey: "leg-bur-fact-1", personId: legBurId, factType: "other", label: "Burial", value: "2 Jan 1900", confidenceScore: 8 }],
        },
      ],
    });
    await call("family_history_save_records", {
      operationId: "gen4-legacy-burial-firstclass",
      summary: "Add conflicting first-class burial claim dated 3 Jan 1900 with place Oak Cemetery",
      evidence: [
        {
          source: { mode: "create", createKey: "leg-bur-src-2", title: "Cemetery Index 2", type: "headstone" },
          citation: { mode: "create", createKey: "leg-bur-cit-2", confidence: "high" },
          facts: [{ factKey: "leg-bur-fact-2", personId: legBurId, factType: "burial", label: "Burial Date", value: "3 Jan 1900", date: "3 Jan 1900", place: "Oak Cemetery", confidenceScore: 8 }],
        },
      ],
    });
    const legBurFacts = await t.run(async ctx =>
      ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
        q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", legBurId)!).eq("factType", "burial")).collect(),
    );
    expect(legBurFacts[0]?.status).toBe("conflict");
    const legBurRadar = await call("family_history_get_gap_radar", { personId: legBurId });
    expect(legBurRadar.facets).toMatchObject({ burial: "contested" });
    expect(legBurRadar.conflicts).toContain("burial");

    // Complementary unstructured burial date + burial place, legacy "May Cemetery" vs same-label burial/Burial at "May Cemetery",
    // and standalone month "May" vs structured Burial Date "May" at "Oak Cemetery", never falsely conflict.
    const compBurialTest = await call("family_history_import_tree_batch", {
      importKey: "gen4-comp-burial",
      batchIndex: 0,
      people: [
        { fsId: "GEN4-COMP1", name: { given: "Comp", surname: "Burial" }, living: false, death: { date: "1 Jan 1900" } },
        { fsId: "GEN4-MAYCEM", name: { given: "May", surname: "Cemetery" }, living: false, death: { date: "1 Jan 1900" } },
        { fsId: "GEN4-MAYMON", name: { given: "May", surname: "Month" }, living: false, death: { date: "1 Jan 1900" } },
        { fsId: "GEN4-MAYPLC", name: { given: "May", surname: "PlaceConflict" }, living: false, death: { date: "1 Jan 1900" } },
        { fsId: "GEN4-CENT", name: { given: "Centennial", surname: "Cemetery" }, living: false, death: { date: "1 Jan 1900" } },
        { fsId: "GEN4-COMBO", name: { given: "Combined", surname: "Burial" }, living: false, death: { date: "1 Jan 1900" } },
      ],
    });
    const [compId, mayCemId, mayMonId, mayPlcId, centId, comboId] = (compBurialTest.results as Array<{ personId?: string }>).map(r => r.personId!);
    await call("family_history_save_records", {
      operationId: "gen4-comp-burial-claims",
      summary: "Seed complementary unstructured burial claims, May Cemetery same-label claim, May month-only claim, May place conflict, Centennial 1900 Cemetery, and Burial Date and Place conflict",
      evidence: [
        {
          source: { mode: "create", createKey: "comp-src-1", title: "Cemetery Ledger A", type: "headstone" },
          citation: { mode: "create", createKey: "comp-cit-1", confidence: "high" },
          facts: [
            { factKey: "comp-f1", personId: compId!, factType: "other", label: "Burial", value: "2 Jan 1900", confidenceScore: 8 },
            { factKey: "may-f1", personId: mayCemId!, factType: "other", label: "Burial", value: "May Cemetery", confidenceScore: 8 },
            { factKey: "maym-f1", personId: mayMonId!, factType: "other", label: "Burial", value: "May", confidenceScore: 8 },
            { factKey: "mayp-f1", personId: mayPlcId!, factType: "burial", label: "Burial Place", value: "May", confidenceScore: 8 },
            { factKey: "cent-f1", personId: centId!, factType: "other", label: "Burial", value: "Centennial 1900 Cemetery", confidenceScore: 8 },
            { factKey: "combo-f1", personId: comboId!, factType: "burial", label: "Burial Date and Place", value: "2 Jan 1900, Oak Cemetery", confidenceScore: 8 },
          ],
        },
        {
          source: { mode: "create", createKey: "comp-src-2", title: "Cemetery Ledger B", type: "headstone" },
          citation: { mode: "create", createKey: "comp-cit-2", confidence: "high" },
          facts: [
            { factKey: "comp-f2", personId: compId!, factType: "burial", label: "Burial Place", value: "Oak Cemetery", confidenceScore: 8 },
            { factKey: "may-f2", personId: mayCemId!, factType: "burial", label: "Burial", value: "3 Jan 1900", date: "3 Jan 1900", place: "May Cemetery", confidenceScore: 8 },
            { factKey: "maym-f2", personId: mayMonId!, factType: "burial", label: "Burial Date", value: "May", date: "May", place: "Oak Cemetery", confidenceScore: 8 },
            { factKey: "mayp-f2", personId: mayPlcId!, factType: "burial", label: "Burial Date", value: "May", date: "May", place: "Oak Cemetery", confidenceScore: 8 },
            { factKey: "cent-f2", personId: centId!, factType: "burial", label: "Burial Date", value: "3 Jan 1900", date: "3 Jan 1900", place: "Centennial 1900 Cemetery", confidenceScore: 8 },
            { factKey: "combo-f2", personId: comboId!, factType: "burial", label: "Burial Date and Place", value: "3 Jan 1900, Pine Cemetery", confidenceScore: 8 },
          ],
        },
      ],
    });
    const [compFacts, mayFacts, mayMonFacts, mayPlcFacts, centFacts, comboFacts] = await t.run(async ctx => Promise.all([
      ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
        q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", compId!)!).eq("factType", "burial")).collect(),
      ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
        q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", mayCemId!)!).eq("factType", "burial")).collect(),
      ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
        q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", mayMonId!)!).eq("factType", "burial")).collect(),
      ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
        q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", mayPlcId!)!).eq("factType", "burial")).collect(),
      ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
        q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", centId!)!).eq("factType", "burial")).collect(),
      ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
        q.eq("vaultOwnerId", SUBJECT).eq("personId", ctx.db.normalizeId("persons", comboId!)!).eq("factType", "burial")).collect(),
    ]));
    expect(compFacts[0]?.status).not.toBe("conflict");
    expect(mayFacts[0]?.status).not.toBe("conflict");
    expect(mayMonFacts[0]?.status).not.toBe("conflict");
    expect(mayPlcFacts.some(f => f.status === "conflict")).toBe(true);
    expect(centFacts[0]?.status).not.toBe("conflict");
    expect(comboFacts.some(f => f.status === "conflict")).toBe(true);

    // 4. save_records supports originalAvailability, captureCoverage update, and conflicting burial-vs-burial claims.
    const mercyUpdatedAt = await t.run(async ctx => (await ctx.db.get(ctx.db.normalizeId("persons", mercyId)!))!.updatedAt);
    const savedExtra = await call("family_history_save_records", {
      operationId: "gen4-save-extra-burial",
      summary: "Record external-only TNA row and a conflicting burial date",
      people: [
        {
          mode: "update",
          personId: mercyId,
          expectedUpdatedAt: mercyUpdatedAt,
          captureCoverage: { expectedSources: 3, expectedMemories: 3, deferredMediaCount: 0, knownGapCount: 1 },
        },
      ],
      evidence: [
        {
          source: { mode: "create", createKey: "tna-burial-row", title: "National Archives — Burial Index", type: "headstone", originalAvailability: "external_only" },
          citation: { mode: "create", createKey: "tna-burial-cit", confidence: "medium" },
          facts: [
            { factKey: "tna-burial-conflict", personId: mercyId, factType: "burial", label: "Burial Date", value: "22 Mar 1899", date: "22 Mar 1899", confidenceScore: 8 },
          ],
        },
      ],
    });
    expect((savedExtra.results as { people: Array<{ status: string }>; evidence: Array<{ status: string }> }).people[0]?.status).toBe("updated");
    expect((savedExtra.results as { evidence: Array<{ status: string }> }).evidence[0]?.status).toBe("created");
    const mercyRadarAfterBurialConflict = await call("family_history_get_gap_radar", { personId: mercyId });
    expect(mercyRadarAfterBurialConflict.conflicts).toContain("burial");
    expect(mercyRadarAfterBurialConflict.conflicts).not.toContain("death");

    // 5. Rate-limit-aware Queue: schedule WikiTree 429 retry with nextRetryAt, filter with readyOnly: true, block early claim, and allow claim once cooldown elapses.
    const futureRetry = Date.now() + 600_000;
    const badSuggestionRetry = await client.callTool({
      name: "family_history_add_queue",
      arguments: {
        operationId: "gen4-bad-sugg-retry",
        directive: "Retry WikiTree for Edward Bargery",
        addedBy: "ai_suggestion",
        reason: "Hit HTTP 429 on WikiTree.",
        nextRetryAt: futureRetry,
      },
    });
    expect(badSuggestionRetry.isError).toBe(true);

    const pastRetryErr = await client.callTool({
      name: "family_history_add_queue",
      arguments: {
        operationId: "gen4-past-retry",
        directive: "Retry WikiTree for Edward Bargery",
        addedBy: "ai_on_request",
        nextRetryAt: Date.now() - 10_000,
      },
    });
    expect(pastRetryErr.isError).toBe(true);

    const queuedReady = await call("family_history_add_queue", {
      operationId: "gen4-wikitree-ready",
      directive: "Check FreeBMD for Edward Bargery",
      addedBy: "ai_on_request",
    });
    const queuedReady2 = await call("family_history_add_queue", {
      operationId: "gen4-wikitree-ready-2",
      directive: "Check FreeCEN for Edward Bargery",
      addedBy: "ai_on_request",
    });
    const queuedCooldown = await call("family_history_add_queue", {
      operationId: "gen4-wikitree-429",
      directive: "Retry WikiTree lookup for Mercy Tolton after HTTP 429",
      addedBy: "ai_on_request",
      nextRetryAt: futureRetry,
      maxRetries: 5,
    });
    const cooldownItem = queuedCooldown.item as { _id: string; condition: string; nextRetryAt: number; maxRetries: number; version: number };
    expect(cooldownItem).toMatchObject({ condition: "retry_scheduled", nextRetryAt: futureRetry, maxRetries: 5 });

    const allQueue = await call("family_history_get_queue", { action: "list" });
    expect((allQueue.page as Array<{ _id: string }>).map(i => i._id)).toEqual(
      expect.arrayContaining([(queuedReady.item as { _id: string })._id, (queuedReady2.item as { _id: string })._id, cooldownItem._id]),
    );
    // Compact by default, with the whole Queue's total; full records only on request.
    expect(allQueue).toMatchObject({ total: (allQueue.page as unknown[]).length, totalIsExact: true, nextCursor: null });
    const compactItem = (allQueue.page as Array<Record<string, unknown>>)[0]!;
    expect(compactItem).toMatchObject({ contextCount: 0, version: expect.any(Number), summary: expect.any(String), directive: expect.any(String) });
    expect(compactItem).not.toHaveProperty("authority");
    const fullQueue = await call("family_history_get_queue", { action: "list", view: "full", limit: 1 });
    expect((fullQueue.page as unknown[])[0]).toHaveProperty("authority");
    expect(fullQueue).toMatchObject({ total: allQueue.total, isDone: false, continueCursor: fullQueue.nextCursor });

    const readyQueue = await call("family_history_get_queue", { action: "list", readyOnly: true });
    const readyIds = (readyQueue.page as Array<{ _id: string }>).map(i => i._id);
    expect(readyIds).toEqual(expect.arrayContaining([(queuedReady.item as { _id: string })._id, (queuedReady2.item as { _id: string })._id]));
    expect(readyIds).not.toContain(cooldownItem._id);

    // Unrestricted readyOnly continuation cursor stays valid across subsequent pages even when wall-clock time advances.
    const page1 = await call("family_history_get_queue", { action: "list", readyOnly: true, limit: 1 });
    expect((page1.page as Array<{ _id: string }>).length).toBe(1);
    expect(page1.isDone).toBe(false);
    expect(typeof page1.continueCursor).toBe("string");
    const page2 = await call("family_history_get_queue", { action: "list", readyOnly: true, limit: 1, cursor: page1.continueCursor });
    expect((page2.page as Array<{ _id: string }>).length).toBe(1);
    expect((page2.page as Array<{ _id: string }>)[0]!._id).not.toBe((page1.page as Array<{ _id: string }>)[0]!._id);
    expect((page2.page as Array<{ _id: string }>)[0]!._id).not.toBe(cooldownItem._id);

    // Malformed Queue cursors return VALIDATION_ERROR (never INTERNAL_ERROR) on both readyOnly and standard list paths.
    const malformedCursor = await client.callTool({
      name: "family_history_get_queue",
      arguments: { action: "list", readyOnly: true, cursor: "not-a-valid-cursor" },
    });
    expect(malformedCursor.isError).toBe(true);
    expect((malformedCursor.structuredContent as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");

    const malformedStandardCursor = await client.callTool({
      name: "family_history_get_queue",
      arguments: { action: "list", cursor: "not-a-valid-cursor" },
    });
    expect(malformedStandardCursor.isError).toBe(true);
    expect((malformedStandardCursor.structuredContent as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");

    // Reusing a readyOnly cursor with different filters on a scoped grant rejects with VALIDATION_ERROR instead of silently skipping rows.
    const queuedHigh = await call("family_history_add_queue", {
      operationId: "gen4-wikitree-high",
      directive: "Urgent WikiTree check for Edward Bargery",
      addedBy: "ai_on_request",
    });
    const highId = (queuedHigh.item as { _id: string })._id;
    const scopedIds = [
      (queuedReady.item as { _id: string })._id,
      (queuedReady2.item as { _id: string })._id,
      highId,
    ];
    await t.run(async ctx => {
      await ctx.db.patch(ctx.db.normalizeId("queueItems", highId)!, { priority: "high" });
      const grants = await ctx.db.query("mcpGrants").collect();
      for (const g of grants) {
        await ctx.db.patch(g._id, { boundary: { ...g.boundary, queueItemIds: scopedIds } });
      }
    });
    const keysBeforeScopedRead = await t.run(async ctx => (await ctx.db.query("mcpEvidenceCursorKeys").collect()).length);
    const scopedNormalPage1 = await call("family_history_get_queue", { action: "list", readyOnly: true, priority: "normal", limit: 1 });
    expect(scopedNormalPage1.isDone).toBe(false);
    const keysAfterScopedRead = await t.run(async ctx => (await ctx.db.query("mcpEvidenceCursorKeys").collect()).length);
    expect(keysAfterScopedRead).toBe(keysBeforeScopedRead);
    const scopedFilterMismatch = await client.callTool({
      name: "family_history_get_queue",
      arguments: { action: "list", readyOnly: true, priority: "high", limit: 1, cursor: scopedNormalPage1.continueCursor },
    });
    expect(scopedFilterMismatch.isError).toBe(true);
    expect((scopedFilterMismatch.structuredContent as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");
    const freshScopedHigh = await call("family_history_get_queue", { action: "list", readyOnly: true, priority: "high", limit: 1 });
    expect((freshScopedHigh.page as Array<{ _id: string }>).map(i => i._id)).toEqual([highId]);

    // Tampered creation timestamp (-1 or mismatched positive timestamp) in a scoped cursor rejects with VALIDATION_ERROR
    // on both readyOnly and standard list paths, even after the referenced item has been deleted from the database.
    const parsedReadyScoped = JSON.parse(String(scopedNormalPage1.continueCursor)) as { v: number; m: string; cutoff: number; cursor: [number, string] };
    const tamperedNegReady = await client.callTool({
      name: "family_history_get_queue",
      arguments: {
        action: "list",
        readyOnly: true,
        priority: "normal",
        limit: 1,
        cursor: JSON.stringify({ ...parsedReadyScoped, cursor: [-1, parsedReadyScoped.cursor[1]] }),
      },
    });
    expect(tamperedNegReady.isError).toBe(true);
    expect((tamperedNegReady.structuredContent as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");

    const scopedStdPage1 = await call("family_history_get_queue", { action: "list", priority: "normal", limit: 1 });
    const parsedStdScoped = JSON.parse(String(scopedStdPage1.continueCursor)) as { v: number; m: string; cursor: [number, string] };
    const tamperedNegStd = await client.callTool({
      name: "family_history_get_queue",
      arguments: {
        action: "list",
        priority: "normal",
        limit: 1,
        cursor: JSON.stringify({ ...parsedStdScoped, cursor: [-1, parsedStdScoped.cursor[1]] }),
      },
    });
    expect(tamperedNegStd.isError).toBe(true);
    expect((tamperedNegStd.structuredContent as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");

    // Delete the cursor-referenced Queue item; untampered cursors still return the remaining row while tampered timestamp=1 rejects.
    const deletedCursorItemId = parsedStdScoped.cursor[1];
    await t.run(async ctx => {
      await ctx.db.delete(ctx.db.normalizeId("queueItems", deletedCursorItemId)!);
    });
    const validAfterDeleteReady = await call("family_history_get_queue", {
      action: "list",
      readyOnly: true,
      priority: "normal",
      limit: 1,
      cursor: scopedNormalPage1.continueCursor,
    });
    expect((validAfterDeleteReady.page as Array<{ _id: string }>).length).toBe(1);
    const validAfterDeleteStd = await call("family_history_get_queue", {
      action: "list",
      priority: "normal",
      limit: 1,
      cursor: scopedStdPage1.continueCursor,
    });
    expect((validAfterDeleteStd.page as Array<{ _id: string }>).length).toBe(1);

    const tamperedAfterDeleteReady = await client.callTool({
      name: "family_history_get_queue",
      arguments: {
        action: "list",
        readyOnly: true,
        priority: "normal",
        limit: 1,
        cursor: JSON.stringify({ ...parsedReadyScoped, cursor: [1, parsedReadyScoped.cursor[1]] }),
      },
    });
    expect(tamperedAfterDeleteReady.isError).toBe(true);
    expect((tamperedAfterDeleteReady.structuredContent as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");
    const tamperedAfterDeleteStd = await client.callTool({
      name: "family_history_get_queue",
      arguments: {
        action: "list",
        priority: "normal",
        limit: 1,
        cursor: JSON.stringify({ ...parsedStdScoped, cursor: [1, parsedStdScoped.cursor[1]] }),
      },
    });
    expect(tamperedAfterDeleteStd.isError).toBe(true);
    expect((tamperedAfterDeleteStd.structuredContent as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");
    await t.run(async ctx => {
      const grants = await ctx.db.query("mcpGrants").collect();
      for (const g of grants) {
        await ctx.db.patch(g._id, { boundary: { ...g.boundary, queueItemIds: undefined } });
      }
    });

    // Claiming while still in cooldown fails.
    const earlyClaim = await client.callTool({
      name: "family_history_update_queue",
      arguments: {
        action: "claim",
        operationId: "gen4-early-claim",
        queueItemId: cooldownItem._id,
        expectedVersion: cooldownItem.version,
        leaseMs: 120_000,
        nextStep: "Attempt WikiTree lookup early",
      },
    });
    expect(earlyClaim.isError).toBe(true);

    // Once cooldown elapses, readyOnly: true surfaces the item and claim succeeds!
    await t.run(async ctx => {
      await ctx.db.patch(ctx.db.normalizeId("queueItems", cooldownItem._id)!, { nextRetryAt: Date.now() - 1_000 });
    });
    const readyAfterCooldown = await call("family_history_get_queue", { action: "list", readyOnly: true });
    expect((readyAfterCooldown.page as Array<{ _id: string }>).map(i => i._id)).toContain(cooldownItem._id);
    const claimed = await call("family_history_update_queue", {
      action: "claim",
      operationId: "gen4-ready-claim",
      queueItemId: cooldownItem._id,
      expectedVersion: cooldownItem.version,
      leaseMs: 120_000,
      nextStep: "Run WikiTree lookup after cooldown",
    });
    expect((claimed.item as { state: string; condition: string }).condition).toBe("active");
  } finally {
    await client.close();
  }
});

test("person, records, and harvest calls accept surname-only names and refuse blank names", async () => {
  const t = convexTest({ schema, modules });
  await approvedConnection(t);
  const client = await connectOfficialClient(t, await accessToken());
  const name = { given: "", surname: "Bargery", inferred: true };
  const argsFor = (kind: string, surname: string) => {
    const suffix = surname || "blank";
    const person = { mode: "create" as const, createKey: `${kind}-${suffix}`, name: { ...name, surname }, sex: "unknown", living: false };
    if (kind === "save_person") return { operationId: `surname-${kind}-${suffix}`, ...person };
    if (kind === "save_records") return { operationId: `surname-${kind}-${suffix}`, summary: "Surname-only synthetic person", people: [person] };
    return { importKey: `surname-${kind}-${suffix}`, batchIndex: 0, people: [{ fsId: "SURNAME-PID", name: person.name }] };
  };
  try {
    for (const kind of ["save_person", "save_records", "import_tree_batch"]) {
      const tool = `family_history_${kind}`;
      const created = await client.callTool({ name: tool, arguments: argsFor(kind, "Bargery") });
      expect(created.isError).not.toBe(true);
      const blank = await client.callTool({ name: tool, arguments: argsFor(kind, "") });
      if (kind === "import_tree_batch") {
        expect(blank.structuredContent).toMatchObject({ results: [{ status: "failed", code: "NAME_REQUIRED" }] });
      } else expect(blank.isError).toBe(true);
    }
    const rows = await t.run(ctx => ctx.db.query("persons").collect());
    expect(rows.map(row => row.name)).toEqual([name, name, name]);
  } finally {
    await client.close();
  }
});

test("lookup resolves owned identifiers, redacts unknown people, and refuses selected-person grants", async () => {
  const t = convexTest({ schema, modules });
  await approvedConnection(t);
  const { sourceId, privateId } = await t.run(async ctx => {
    const source = { title: "Synthetic register", type: "online_tree" as const, importKey: "lookup-source",
      url: "https://familysearch.org/ark:/61903/1:1:synth-1",
      normalizedUrl: "https://familysearch.org/ark:/61903/1:1:synth-1",
      arkKey: "ark:/61903/1:1:synth-1", createdAt: 1, updatedAt: 1 };
    const sourceId = await ctx.db.insert("sources", { ...source, vaultOwnerId: SUBJECT });
    await ctx.db.insert("sources", { ...source, vaultOwnerId: "foreign-lookup" });
    await ctx.db.insert("sources", { ...source, vaultOwnerId: SUBJECT, archivedAt: 2 });
    const privateId = await ctx.db.insert("persons", {
      vaultOwnerId: SUBJECT, fsId: "PRIVATE-PID", name: { given: "Hidden", surname: "Fixture" },
      living: true, livingStatusUnknown: true, sex: "unknown", researchStatus: "basic", createdAt: 1, updatedAt: 1,
    });
    return { sourceId, privateId };
  });
  await seedGrant(t, { vaultOwnerId: SUBJECT, clientId: "selected-lookup", issuer: ISSUER,
    boundary: { kind: "selected_people", personIds: [privateId] } });
  const client = await connectOfficialClient(t, await accessToken());
  const limited = await connectOfficialClient(t, await accessToken("selected-lookup"));
  try {
    const name = "family_history_lookup_records";
    const arguments_ = { queries: [{ ark: "ARK:/61903/1:1:SYNTH-1" }, { importKey: "lookup-source", recordType: "person" }, { fsId: "private-pid" }] };
    expect((await client.callTool({ name, arguments: arguments_ })).structuredContent).toMatchObject({
      results: [
        { index: 0, found: true, matches: [{ recordType: "source", recordId: sourceId, label: "Synthetic register", ark: "ark:/61903/1:1:synth-1" }] },
        { index: 1, found: false, matches: [] },
        { index: 2, found: true, matches: [{ recordType: "person", recordId: privateId, label: "Private person" }] },
      ],
    });
    expect((await client.callTool({ name, arguments: { queries: [{}] } })).isError).toBe(true);
    expect((await limited.callTool({ name, arguments: arguments_ })).structuredContent).toMatchObject({
      error: { code: "OUTSIDE_GRANT_BOUNDARY" },
    });
  } finally {
    await Promise.all([client.close(), limited.close()]);
  }
});

test("source contents batch authorizes and retries each item independently", async () => {
  const t = convexTest({ schema, modules });
  await approvedConnection(t);
  const sourceId = await t.run(ctx => ctx.db.insert("sources", {
    vaultOwnerId: SUBJECT, title: "Synthetic text source", type: "compiled_tree", createdAt: 1, updatedAt: 1,
  }));
  const client = await connectOfficialClient(t, await accessToken());
  const input = { operationId: "source-text-batch", items: [
    { sourceId, contents: [{ contentKey: "batch-ai-reading", kind: "ai_reading", text: "Synthetic reading", madeBy: "chosen_ai" }] },
    { sourceId, contents: [{ contentKey: "batch-invalid-reading", kind: "ai_reading", text: "Synthetic reading", madeBy: "indexer" }] },
  ] };
  try {
    const call = () => client.callTool({ name: "family_history_add_source_contents_batch", arguments: input });
    expect((await call()).structuredContent).toMatchObject({ counts: { ok: 1, failed: 1 }, results: [
      { ok: true, operationId: "source-text-batch:0" },
      { ok: false, operationId: "source-text-batch:1", error: { code: "VALIDATION_ERROR" } },
    ] });
    expect((await call()).structuredContent).toMatchObject({ counts: { ok: 1, failed: 1 } });
    expect(await t.run(ctx => ctx.db.query("sourceContents").collect())).toEqual([
      expect.objectContaining({ sourceId, madeBy: { kind: "chosen_ai" } }),
    ]);
  } finally { await client.close(); }
});

test("upload batches enforce each item's person boundary and retain begin indices on finish", async () => {
  const allowed = "synthetic-allowed-person";
  const uploadRef = "synthetic-upload-reference-15";
  const runAction = vi.fn().mockResolvedValueOnce({ status: "deduplicated", deduplicated: true, mediaId: "prior-media" })
    .mockResolvedValueOnce({ status: "pending_person_review", mediaId: "finished-media" });
  const runQuery = vi.fn().mockResolvedValue({ ready: true, usedBytes: 80, capBytes: 100, remainingBytes: 20, plan: "free" });
  const ctx = { runAction, runQuery, runMutation: vi.fn(), scheduler: { runAfter: vi.fn() } } as unknown as ActionCtx;
  const handler = createMcpHandler(() => createFamilyHistoryServer(
    ctx, { subject: SUBJECT, clientId: CLIENT_ID, issuer: ISSUER, scopes: [] },
    { state: "active", grant: {
      grantId: "synthetic-harvest-grant", clientId: CLIENT_ID, issuer: ISSUER,
      scopes: ["family_history:evidence:write"], boundary: { kind: "selected_people", personIds: [allowed] },
    } },
  ), { legacy: "stateless", responseMode: "json" });
  const call = async (name: string, args: Record<string, unknown>) =>
    (await (await handler.fetch(new Request(RESOURCE, modernRequest("tools/call", undefined, { name, arguments: args }, name)))).json()).result;
  const operationId = "harvest-batch-test";
  const item = { personId: allowed, title: "Synthetic Markdown", fileName: "test.md", contentType: "text/markdown", sizeBytes: 10, sha256: "a".repeat(64) };
  expect((await call("family_history_begin_evidence_uploads_batch", {
    operationId, items: [item, { ...item, personId: "outside-boundary" }],
  })).structuredContent).toMatchObject({
    counts: { ok: 0, deduplicated: 1, failed: 1 },
    results: [{ ok: true, operationId: `${operationId}:0` }, { ok: false, error: { code: "OUTSIDE_GRANT_BOUNDARY" } }],
    storageWarning: { level: "warning" },
  });
  expect((await call("family_history_finish_evidence_uploads_batch", {
    operationId, items: [{ uploadRef, beginIndex: 14 }],
  })).structuredContent).toMatchObject({
    counts: { ok: 1, failed: 0 }, results: [{ ok: true, operationId: `${operationId}:14` }],
  });
  expect(runAction.mock.calls.map(([, args]) => [args.operationId, args.input])).toEqual([
    [`${operationId}:0`, item], [`${operationId}:14`, { uploadRef }],
  ]);
});

test("shared collection URLs do not merge sources with distinct FamilySearch IDs or titles", async () => {
  const t = convexTest({ schema, modules });
  await approvedConnection(t);
  const collectionUrl = "https://www.familysearch.org/search/collection/1417683";
  const client = await connectOfficialClient(t, await accessToken());
  try {
    const save = (operationId: string, createKey: string, title: string, fsId?: string, url = collectionUrl) =>
      client.callTool({
        name: "family_history_save_source_evidence",
        arguments: {
          operationId,
          source: { mode: "create", createKey, title, type: "census", url, ...(fsId ? { fsId } : {}) },
          citation: { mode: "create", createKey: `${createKey}-cit`, isEvidence: true, confidence: "medium" },
          links: [],
        },
      });
    const first = await save("collection-op-a", "col-a", "1900 US Census", "FSA-111");
    const second = await save("collection-op-b", "col-b", "1900 US Census", "FSB-222");
    const reused = await save("collection-op-c", "col-c", "1900 US Census", undefined, `${collectionUrl}?lang=en`);
    const firstId = (first.structuredContent as { evidence: { sourceId: string } }).evidence.sourceId;
    const secondId = (second.structuredContent as { evidence: { sourceId: string } }).evidence.sourceId;
    expect(firstId).toBeTruthy();
    expect(secondId).toBeTruthy();
    expect(secondId).not.toBe(firstId);
    expect(second.structuredContent).toMatchObject({ evidence: { sourceCreated: true, sourceReused: false } });
    expect(reused.structuredContent).toMatchObject({ evidence: { sourceId: firstId, sourceReused: true } });
  } finally {
    await client.close();
  }

  const personClient = t.withIdentity({ subject: SUBJECT, issuer: ISSUER });
  const upA = await personClient.mutation(api.vaultMutations.upsertSource, {
    vaultOwnerId: SUBJECT, title: "Census A household", type: "census", url: collectionUrl, fsId: "FSA-UPSERT-1",
  });
  const upB = await personClient.mutation(api.vaultMutations.upsertSource, {
    vaultOwnerId: SUBJECT, title: "Census B household", type: "census", url: collectionUrl, fsId: "FSB-UPSERT-2",
  });
  const upSameTitleDiffFs = await personClient.mutation(api.vaultMutations.upsertSource, {
    vaultOwnerId: SUBJECT, title: "Census A household", type: "census", url: collectionUrl, fsId: "FSC-UPSERT-3",
  });
  const upPlainDiffTitle = await personClient.mutation(api.vaultMutations.upsertSource, {
    vaultOwnerId: SUBJECT, title: "Census C household", type: "census", url: collectionUrl,
  });
  const upPlainSameTitle = await personClient.mutation(api.vaultMutations.upsertSource, {
    vaultOwnerId: SUBJECT, title: "Census C household", type: "census", url: `${collectionUrl}?lang=en`,
  });
  expect(new Set([upA.sourceId, upB.sourceId, upSameTitleDiffFs.sourceId, upPlainDiffTitle.sourceId]).size).toBe(4);
  expect(upB.created).toBe(true);
  expect(upSameTitleDiffFs.created).toBe(true);
  expect(upPlainDiffTitle.created).toBe(true);
  expect(upPlainSameTitle).toMatchObject({ sourceId: upPlainDiffTitle.sourceId, created: false, reused: true });

  const allSources = await t.run(ctx => ctx.db.query("sources").collect());
  expect(allSources.map(row => row.fsId).filter(Boolean).sort()).toEqual([
    "FSA-111", "FSA-UPSERT-1", "FSB-222", "FSB-UPSERT-2", "FSC-UPSERT-3",
  ]);
});

test("ChatGPT file parameters appear on the wire and unavailable mobile bytes return a human handoff", async () => {
  const t = convexTest(schema, modules);
  await approvedConnection(t);
  const personId = await t.run(ctx => ctx.db.insert("persons", {
    vaultOwnerId: SUBJECT, name: { given: "Synthetic", surname: "Portrait" }, sex: "unknown",
    living: false, researchStatus: "basic", createdAt: 1, updatedAt: 1,
  }));
  const token = await accessToken();
  const listed = await (await t.fetch("/mcp", modernRequest("tools/list", token))).json();
  const tool = listed.result.tools.find((item: { name: string }) => item.name === "family_history_attach_evidence");
  expect(tool._meta["openai/fileParams"]).toEqual(["file", "files"]);
  const resolve = (schema: { $ref?: string }) => schema.$ref ? tool.inputSchema.$defs[schema.$ref.split("/").at(-1)!] : schema;
  const file = resolve(tool.inputSchema.properties.file);
  const files = resolve(tool.inputSchema.properties.files);
  expect(resolve(files.items)).toEqual(file);
  expect(Object.keys(file.properties).sort()).toEqual(["download_url", "file_id", "file_name", "mime_type"]);
  expect([...file.required].sort()).toEqual(["download_url", "file_id"]);

  const name = tool.name;
  const argumentsFor = (files: object) => ({ operationId: "synthetic-mobile-photo", personId, title: "Synthetic photo", ...files });
  const call = async (arguments_: object) => (await (await t.fetch("/mcp", modernRequest("tools/call", token, {
    name, arguments: arguments_,
  }, name))).json()).result;
  const descriptor = { download_url: "sandbox:/mnt/data/synthetic.jpg", file_id: "file-synthetic" };
  expect(await call(argumentsFor({ file: descriptor }))).toMatchObject({
    isError: true, structuredContent: { error: {
      code: "CHAT_ATTACHMENT_BYTES_UNAVAILABLE", recovery: expect.stringContaining("still needs to be attached"),
    } },
  });
  expect(await call(argumentsFor({ file: { ...descriptor, file_id: "file-changed" } }))).toMatchObject({
    isError: true, structuredContent: { error: { code: "OPERATION_CONFLICT" } },
  });
  expect(await call({ ...argumentsFor({ files: [descriptor] }), operationId: "synthetic-mobile-files" })).toMatchObject({
    structuredContent: { counts: { attached: 0, failed: 1 }, items: [
      { ok: false, error: { code: "CHAT_ATTACHMENT_BYTES_UNAVAILABLE" } },
    ] },
  });
  expect(await t.run(ctx => ctx.db.query("uploadReservations").collect())).toEqual([]);
});
