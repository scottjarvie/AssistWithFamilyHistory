/* eslint-disable @typescript-eslint/no-explicit-any -- Test-only adapters preserve convex-test overloaded contexts and function references. */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { convexTest } from "convex-test";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterEach, beforeAll, beforeEach, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
/**
 * Test-only helpers for the Family History MCP grant model.
 *
 * These exist so a suite can put a real, approved connection in the database
 * instead of faking the authorizer. Nothing in the product imports this file.
 */
import { FAMILY_HISTORY_SCOPES, type FamilyHistoryScope } from "./catalog";
import type { GrantBoundary } from "./authorize";

export type SeedGrantOptions = {
  vaultOwnerId: string;
  clientId?: string;
  issuer?: string;
  scopes?: FamilyHistoryScope[];
  boundary?: GrantBoundary;
  status?: "pending" | "active" | "revoked" | "expired" | "denied";
  expiresAt?: number | null;
  label?: string;
  /** What the connecting software called itself. Acceptance fixtures mark this. */
  observedClientName?: string;
};

type RunnableTest = {
  run<T>(handler: (ctx: { db: { insert(table: string, value: unknown): Promise<unknown> } }) => Promise<T>): Promise<T>;
};

/** Insert one grant row and return its id as a string. */
export async function seedGrant(t: RunnableTest, options: SeedGrantOptions): Promise<string> {
  const now = Date.now();
  const status = options.status ?? "active";
  const expiresAt =
    options.expiresAt === null
      ? undefined
      : (options.expiresAt ?? now + 30 * 24 * 60 * 60 * 1000);
  const id = await t.run(async (ctx) =>
    ctx.db.insert("mcpGrants", {
      vaultOwnerId: options.vaultOwnerId,
      clientId: options.clientId ?? "synthetic-mcp-client",
      issuer: options.issuer ?? "https://identity.example.test",
      label: options.label ?? "Synthetic test connection",
      observedClientName: options.observedClientName ?? "synthetic-test-client",
      clientProvenance: "manual" as const,
      scopes: options.scopes ?? [...FAMILY_HISTORY_SCOPES],
      boundary: options.boundary ?? { kind: "whole_workspace" as const },
      status,
      requestedAt: now,
      consentedAt: status === "active" ? now : undefined,
      issuedAt: status === "active" ? now : undefined,
      expiresAt,
      useCount: 0,
      updatedAt: now,
    }),
  );
  await prepareLegacyOwner(t, options.vaultOwnerId, true);
  return String(id);
}

/** Legacy lifecycle fixtures now send a fresh revision and operation id exactly
 * as Settings does. New concurrency/replay tests call convexTest directly. */
export function withGrantVersions<T extends object>(test: T): T {
  const root = test as any;
  const wrap = (target: any): any => new Proxy(target, { get(object, key) {
    if (key === "withIdentity") return (...args: unknown[]) => wrap(object.withIdentity(...args));
    if (key === "mutation") return async (reference: any, args: any) => {
      const { getFunctionName } = await import("convex/server");
      if (getFunctionName(reference) === "mcpGrants:resolveForRequest") await prepareLegacyOwner(root, args.subject, true);
      if (getFunctionName(reference).startsWith("mcpGrants:") && args?.grantId && args.opId === undefined) {
        await prepareLegacyOwner(root, args.vaultOwnerId);
        const row = await root.run((ctx: any) => ctx.db.get(args.grantId));
        const carry = await root.run((ctx: any) => ctx.db.query("mcpCarriedRestrictions").withIndex("by_owner", (q: any) => q.eq("vaultOwnerId", args.vaultOwnerId)).unique());
        args = { ...args, revision: row?.revision ?? 0, carriedRevision: carry?.revision ?? 0, opId: crypto.randomUUID() };
      }
      return object.mutation(reference, args);
    };
    return object[key];
  } });
  return wrap(test);
}

/** Simulate the one-time background conversion for fixtures that deliberately
 * insert legacy rows directly. This adapter is never imported by product code. */
export async function prepareLegacyOwner(test: object, owner: string, reset = false) {
  const t = test as any;
  if (reset) await t.run(async (ctx: any) => {
    for (const table of ["mcpCarriedRestrictions", "mcpClientAliases"]) {
      const rows = await ctx.db.query(table).withIndex("by_owner", (q: any) => q.eq("vaultOwnerId", owner)).collect();
      for (const row of rows) await ctx.db.delete(row._id);
    }
  });
  await t.mutation(internal.mcpGrants.prepareOwnerConnections, { vaultOwnerId: owner });
  for (;;) {
    const state = await t.run((ctx: any) => ctx.db.query("mcpCarriedRestrictions").withIndex("by_owner", (q: any) => q.eq("vaultOwnerId", owner)).unique());
    if (state.ready) break;
    await t.mutation(internal.mcpGrants.bootstrapOwnerConnections, { vaultOwnerId: owner });
  }
}

export const MCP_TEST_RESOURCE = "https://family-history.example.test/mcp";
export const MCP_TEST_ISSUER = "https://identity.example.test";
export const MCP_TEST_PROTOCOL_VERSION = "2026-07-28";

export function installMcpHttpFixture({
  kid,
  jwksHeaders,
  stubClerkSecret = false,
}: {
  kid: string;
  jwksHeaders?: HeadersInit;
  stubClerkSecret?: boolean;
}) {
  let privateKey: CryptoKey;
  let jwk: JWK;

  // Keep one signing key for this suite's JWKS cache. Each test starts with
  // fresh stubs and signs the tokens it needs.
  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    jwk = { ...(await exportJWK(pair.publicKey)), kid, use: "sig", alg: "RS256" };
  });

  beforeEach(() => {
    vi.stubEnv("MCP_RESOURCE_URL", MCP_TEST_RESOURCE);
    vi.stubEnv("MCP_AUTH_SERVER_URL", MCP_TEST_ISSUER);
    if (stubClerkSecret) vi.stubEnv("CLERK_SECRET_KEY", "");
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url !== `${MCP_TEST_ISSUER}/.well-known/jwks.json`) {
        throw new Error(`Unexpected external fetch: ${url}`);
      }
      return Response.json({ keys: [jwk] }, { headers: jwksHeaders });
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  return {
    accessToken(clientId: string, subject: string, scope?: string, audience = MCP_TEST_RESOURCE) {
      return new SignJWT({ ...(scope === undefined ? {} : { scope }), client_id: clientId })
        .setProtectedHeader({ alg: "RS256", kid, typ: "at+jwt" })
        .setIssuer(MCP_TEST_ISSUER)
        .setSubject(subject)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
    },
    get privateKey() {
      return privateKey;
    },
  };
}

export async function connectMcpTestClient(
  t: Pick<ReturnType<typeof convexTest>, "fetch">,
  token: string,
  clientName: string,
) {
  const client = new Client(
    { name: clientName, version: "1.0.0" },
    { versionNegotiation: { mode: { pin: MCP_TEST_PROTOCOL_VERSION } } },
  );
  await client.connect(new StreamableHTTPClientTransport(new URL(MCP_TEST_RESOURCE), {
    authProvider: { token: async () => token },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
      // Pass Mcp-Name and clientInfo through exactly as the official client set them.
      return t.fetch(new URL(request.url).pathname, { method: request.method, headers: request.headers, body });
    },
  }));
  return client;
}

export function mcpTestRequest(
  clientName: string,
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
      "mcp-protocol-version": MCP_TEST_PROTOCOL_VERSION,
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
          "io.modelcontextprotocol/protocolVersion": MCP_TEST_PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: clientName, version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  };
}
