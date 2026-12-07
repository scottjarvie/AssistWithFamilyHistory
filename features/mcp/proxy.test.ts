import { afterEach, describe, expect, test, vi } from "vitest";
import { GET as getMetadata } from "../../app/.well-known/oauth-protected-resource/mcp/route";
import { GET as getEvidenceOriginal } from "../../app/api/mcp-evidence-original/[token]/route";
import { proxyFamilyHistoryMcpRequest } from "../../lib/mcp/proxy";

const CLOUD_URL = "https://family-history-proxy-test.convex.cloud";
const SITE_URL = "https://family-history-proxy-test.convex.site";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("branded Family History MCP proxy", () => {
  test("reconstructs the Convex site URL and preserves metadata headers", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", CLOUD_URL);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      expect(String(input)).toBe(`${SITE_URL}/.well-known/oauth-protected-resource/mcp`);
      return Response.json({ resource: "https://assistwithfamilyhistory.com/mcp" }, {
        headers: { "cache-control": "public, max-age=300", "access-control-allow-origin": "*" },
      });
    }));
    const response = await getMetadata(new Request("https://assistwithfamilyhistory.com/.well-known/oauth-protected-resource/mcp"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    await expect(response.json()).resolves.toMatchObject({ resource: "https://assistwithfamilyhistory.com/mcp" });
  });

  test("preserves the anonymous challenge and rejects an oversized body before forwarding", async () => {
    vi.stubEnv("CONVEX_SITE_URL", SITE_URL);
    const fetchMock = vi.fn(async () => Response.json({ error: "invalid_token" }, {
      status: 401,
      headers: { "www-authenticate": 'Bearer resource_metadata="https://assistwithfamilyhistory.com/.well-known/oauth-protected-resource/mcp"' },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const challenge = await proxyFamilyHistoryMcpRequest(new Request("https://assistwithfamilyhistory.com/mcp", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    }), "/mcp");
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("www-authenticate")).toContain("resource_metadata=");

    const oversized = await proxyFamilyHistoryMcpRequest(new Request("https://assistwithfamilyhistory.com/mcp", {
      method: "POST", body: "x".repeat(256 * 1024 + 1),
    }), "/mcp");
    expect(oversized.status).toBe(413);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("keeps the browser CORS policy on a proxied browser-origin challenge and on its own refusal", async () => {
    vi.stubEnv("CONVEX_SITE_URL", SITE_URL);
    vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("origin")).toBe("https://claude.ai");
      return Response.json({ error: "invalid_token" }, {
        status: 401,
        headers: {
          "www-authenticate": 'Bearer resource_metadata="https://assistwithfamilyhistory.com/.well-known/oauth-protected-resource/mcp"',
          "access-control-allow-origin": "*",
          "access-control-expose-headers": "www-authenticate,mcp-protocol-version,content-type",
        },
      });
    }));
    const { POST } = await import("../../app/mcp/route");
    const challenge = await POST(new Request("https://assistwithfamilyhistory.com/mcp", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://claude.ai" }, body: "{}",
    }));
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("access-control-allow-origin")).toBe("*");
    expect(challenge.headers.get("access-control-expose-headers")).toContain("www-authenticate");

    const oversized = await POST(new Request("https://assistwithfamilyhistory.com/mcp", {
      method: "POST", headers: { origin: "https://claude.ai" }, body: "x".repeat(256 * 1024 + 1),
    }));
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("access-control-allow-origin")).toBe("*");
    expect(oversized.headers.get("access-control-expose-headers")).toContain("www-authenticate");
    expect(oversized.headers.get("access-control-allow-credentials")).toBeNull();
  });

  test("the branded GET keeps its 405 and method semantics with the same non-credentialed browser policy", async () => {
    const { GET } = await import("../../app/mcp/route");
    const refused = GET();
    expect(refused.status).toBe(405);
    expect(refused.headers.get("allow")).toBe("POST,OPTIONS");
    expect(refused.headers.get("access-control-allow-origin")).toBe("*");
    expect(refused.headers.get("access-control-expose-headers")).toContain("www-authenticate");
    expect(refused.headers.get("access-control-allow-credentials")).toBeNull();
    await expect(refused.text()).resolves.toContain("uses POST");
  });

  test("returns a live upstream stream without forwarding stale framing headers", async () => {
    vi.stubEnv("CONVEX_SITE_URL", SITE_URL);
    let releaseChunk!: () => void;
    const chunkReady = new Promise<void>((resolve) => { releaseChunk = resolve; });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({
      async start(controller) {
        await chunkReady;
        controller.enqueue(new TextEncoder().encode('{"resource":"streamed"}'));
        controller.close();
      },
    }), {
      headers: {
        "content-type": "application/json",
        "content-length": "999",
        "content-encoding": "gzip",
        "transfer-encoding": "chunked",
      },
    })));

    let settled = false;
    const responsePromise = proxyFamilyHistoryMcpRequest(
      new Request("https://assistwithfamilyhistory.com/.well-known/oauth-protected-resource/mcp"),
      "/.well-known/oauth-protected-resource/mcp",
    ).then((response) => { settled = true; return response; });
    await vi.waitFor(() => expect(settled).toBe(true));
    const response = await responsePromise;
    expect(response.headers.get("content-length")).toBeNull();
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("transfer-encoding")).toBeNull();
    releaseChunk();
    await expect(response.json()).resolves.toEqual({ resource: "streamed" });
  });

  test("streams exact originals on the site and never forwards an upstream storage redirect", async () => {
    vi.stubEnv("CONVEX_SITE_URL", SITE_URL);
    const token = "01234567-89ab-4cde-8fab-0123456789ab";
    const path = `/api/mcp-evidence-original/${token}`;
    const input = new Request(`https://assistwithfamilyhistory.com${path}`, {
      headers: { Cookie: "synthetic-session=private", Authorization: "Bearer synthetic-authorization" },
    });
    const ctx = { params: Promise.resolve({ token }) };
    const fetchMock = vi.fn(async (url: URL, options: RequestInit) => {
      expect(url.toString()).toBe(`${SITE_URL}${path}`);
      expect(new Headers(options.headers).has("Cookie")).toBe(false);
      expect(new Headers(options.headers).has("Authorization")).toBe(false);
      return new Response("original bytes", { headers: { "Content-Type": "image/png", "Cache-Control": "public", "X-Private-Provider": "synthetic-provider" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const delivered = await getEvidenceOriginal(input, ctx);
    expect(delivered.status).toBe(200);
    expect(delivered.headers.get("Cache-Control")).toBe("private, no-store");
    expect(delivered.headers.get("X-Private-Provider")).toBeNull();
    await expect(delivered.text()).resolves.toBe("original bytes");

    fetchMock.mockResolvedValueOnce(Response.redirect("https://synthetic-storage.example.test/original"));
    const refused = await getEvidenceOriginal(input, ctx);
    expect(refused.status).toBe(404);
    expect(refused.headers.get("Location")).toBeNull();
    await expect(refused.text()).resolves.toBe("Evidence is unavailable.");
  });
});
