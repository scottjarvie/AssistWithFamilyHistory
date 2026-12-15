// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import nextConfig from "../../next.config";
import { NextRequest, type NextFetchEvent } from "next/server";
import {
  isSignedOutQueuePulseRead,
  isVaultPageRead,
  signedOutVaultSignInLocation,
} from "@/lib/vault/signedOutVaultRedirect";

const VAULT_PAGES = [
  "/app",
  "/app/imports",
  "/app/people",
  "/app/queue",
  "/app/story-writer",
] as const;

const state = vi.hoisted(() => ({
  userId: null as string | null,
  protect: vi.fn(async () => undefined),
}));

vi.mock("@clerk/nextjs/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clerk/nextjs/server")>();
  return {
    ...actual,
    clerkMiddleware: (
      handler: (
        auth: () => Promise<{ userId: string | null }>,
        req: NextRequest,
      ) => Promise<Response | undefined>,
    ) => {
      return async (req: NextRequest) => {
        const auth = Object.assign(async () => ({ userId: state.userId }), {
          protect: state.protect,
        });
        return handler(auth, req);
      };
    },
  };
});

function enableClerk() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("REQUIRE_AUTH", "true");
  vi.stubEnv("ALLOW_ANONYMOUS_VAULT", "false");
  vi.stubEnv("NEXT_PUBLIC_ALLOW_ANONYMOUS_VAULT", "false");
  vi.stubEnv("DISABLE_CLERK", "false");
  vi.stubEnv("NEXT_PUBLIC_DISABLE_CLERK", "false");
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_synthetic");
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_synthetic");
}

async function loadProxy() {
  return (await import("../../proxy")).default;
}

describe("vault page sign-in location", () => {
  it.each(VAULT_PAGES)("sends a signed-out read of %s back to that page", (pathname) => {
    const current = new URL(`https://assistwithfamilyhistory.com${pathname}`);
    const signIn = signedOutVaultSignInLocation(current);
    expect(signIn.pathname).toBe("/sign-in");
    expect(signIn.searchParams.get("redirect_url")).toBe(current.toString());
    expect(isVaultPageRead(pathname, "GET")).toBe(true);
    expect(isVaultPageRead(pathname, "HEAD")).toBe(true);
  });

  it("keeps the query string on the return url", () => {
    const current = new URL("https://assistwithfamilyhistory.com/app/stories?status=published");
    expect(signedOutVaultSignInLocation(current).searchParams.get("redirect_url")).toBe(
      current.toString(),
    );
  });

  it("does not treat api routes or writes as vault page reads", () => {
    expect(isVaultPageRead("/api/people", "GET")).toBe(false);
    expect(isVaultPageRead("/app", "POST")).toBe(false);
    expect(isVaultPageRead("/features", "GET")).toBe(false);
  });

  it("matches only exact GET /api/queue/pulse as a signed-out pulse read", () => {
    expect(isSignedOutQueuePulseRead("/api/queue/pulse", "GET")).toBe(true);
    expect(isSignedOutQueuePulseRead("/api/queue/pulse", "POST")).toBe(false);
    expect(isSignedOutQueuePulseRead("/api/queue/pulse/extra", "GET")).toBe(false);
    expect(isSignedOutQueuePulseRead("/api/queue/pulsex", "GET")).toBe(false);
    expect(isSignedOutQueuePulseRead("/api/queue", "GET")).toBe(false);
  });
});

describe("signed-out vault page proxy", () => {
  beforeEach(() => {
    vi.resetModules();
    state.userId = null;
    state.protect.mockReset();
    enableClerk();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(VAULT_PAGES)(
    "redirects a signed-out %s read to sign-in instead of a 404",
    async (pathname) => {
      const proxy = await loadProxy();
      const requestUrl = `https://synthetic.example${pathname}`;
      const response = await proxy(
        new NextRequest(requestUrl, { headers: { accept: "*/*" } }),
        {} as NextFetchEvent,
      );

      expect(response?.status).toBe(307);
      const location = new URL(response?.headers.get("location") ?? "", requestUrl);
      expect(location.pathname).toBe("/sign-in");
      expect(location.searchParams.get("redirect_url")).toBe(requestUrl);
      expect(response?.headers.get("cache-control")).toBe("private, no-store");
      expect(state.protect).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["/people", "/app/people"],
    ["/queue", "/app/queue"],
    ["/research", "/app/research"],
    ["/me", "/app/me"],
    ["/stats", "/app/me"],
    ["/sources", "/app/atlas?view=xray"],
    ["/sources?view=timeline", "/app/atlas?view=timeline"],
  ])("keeps %s on the same origin through workspace sign-in", async (alias, target) => {
    const origin = "https://synthetic.example";
    const url = new URL(alias, origin);
    url.searchParams.set("q", "Smith & Jones + 1");
    const response = await unstable_getResponseFromNextConfig({ url: url.href, nextConfig });
    expect(response.status).toBe(307);
    expect(response.headers.has("set-cookie")).toBe(false);
    const destination = new URL(response.headers.get("location")!, origin);
    const expected = new URL(target, origin);
    expected.searchParams.set("q", url.searchParams.get("q")!);
    destination.searchParams.sort();
    expected.searchParams.sort();
    expect(destination.href).toBe(expected.href);

    const proxy = await loadProxy();
    const read = () => proxy(new NextRequest(destination), {} as NextFetchEvent);
    const signIn = new URL((await read())!.headers.get("location")!);
    expect(signIn.pathname).toBe("/sign-in");
    expect(signIn.searchParams.get("redirect_url")).toBe(destination.href);
    state.userId = "user_synthetic";
    expect(await read()).toBeUndefined();
    expect(state.protect).toHaveBeenCalledOnce();
  });

  it("leaves public routes, missing pages and nested paths alone", async () => {
    for (const path of ["/", "/ai", "/queue/suggestions", "/people/foo", "/lists", "/app/people"]) {
      const url = `https://synthetic.example${path}`;
      const response = await unstable_getResponseFromNextConfig({ url, nextConfig });
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it("preserves a signed-out bookmark through the local Clerk adapter", async () => {
    const { localLiveProxy } = await import("../../lib/localLiveAuth");
    const path = "/app/people?q=Smith&tag=a&tag=b";
    const response = await localLiveProxy(new NextRequest("http://localhost:3444" + path, {
      headers: { host: "127.0.0.1:3444" },
    }));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("redirect_url")).toBe("http://127.0.0.1:3444" + path);
  });

  it("keeps a signed-in vault read on auth.protect()", async () => {
    state.userId = "user_synthetic";
    const proxy = await loadProxy();
    const response = await proxy(
      new NextRequest("https://synthetic.example/app/people"),
      {} as NextFetchEvent,
    );
    expect(state.protect).toHaveBeenCalledOnce();
    expect(response?.status).not.toBe(307);
  });

  it("keeps api reads, vault writes, and credentialed calls on auth.protect()", async () => {
    const proxy = await loadProxy();
    const cases = [
      new NextRequest("https://synthetic.example/api/people"),
      new NextRequest("https://synthetic.example/app/people", { method: "POST" }),
      new NextRequest("https://synthetic.example/app", {
        headers: { authorization: "Bearer synthetic" },
      }),
    ];

    for (const request of cases) {
      state.protect.mockClear();
      const response = await proxy(request, {} as NextFetchEvent);
      expect(state.protect).toHaveBeenCalledOnce();
      expect(response).toBeUndefined();
    }
  });

  it("still canonicalizes a retired production host before sign-in", async () => {
    const proxy = await loadProxy();
    const response = await proxy(
      new NextRequest("https://discovertheirstories.com/app/queue"),
      {} as NextFetchEvent,
    );
    expect(response?.status).toBe(308);
    expect(response?.headers.get("location")).toBe(
      "https://assistwithfamilyhistory.com/app/queue",
    );
    expect(state.protect).not.toHaveBeenCalled();
  });

  it("answers signed-out GET /api/queue/pulse with compact JSON 401 and keeps siblings protected", async () => {
    const proxy = await loadProxy();
    const response = await proxy(
      new NextRequest("https://synthetic.example/api/queue/pulse"),
      {} as NextFetchEvent,
    );
    expect(response?.status).toBe(401);
    expect(response?.headers.get("cache-control")).toBe("private, no-store");
    expect(response?.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response?.text()).toBe('{"v":2,"error":"unauthorized"}');
    expect(state.protect).not.toHaveBeenCalled();

    const siblings = [
      new NextRequest("https://synthetic.example/api/queue/pulse", { method: "POST" }),
      new NextRequest("https://synthetic.example/api/queue/pulse/extra"),
      new NextRequest("https://synthetic.example/api/queue/pulsex"),
      new NextRequest("https://synthetic.example/api/queue"),
    ];
    for (const request of siblings) {
      state.protect.mockClear();
      const res = await proxy(request, {} as NextFetchEvent);
      expect(state.protect).toHaveBeenCalledOnce();
      expect(res).toBeUndefined();
    }
  });

  it("keeps a signed-in GET /api/queue/pulse on auth.protect()", async () => {
    state.userId = "user_synthetic";
    const proxy = await loadProxy();
    const response = await proxy(
      new NextRequest("https://synthetic.example/api/queue/pulse"),
      {} as NextFetchEvent,
    );
    expect(state.protect).toHaveBeenCalledOnce();
    expect(response?.status).not.toBe(401);
  });

  it("keeps the anonymous vault preview when auth is not required", async () => {
    vi.stubEnv("REQUIRE_AUTH", "false");
    vi.stubEnv("ALLOW_ANONYMOUS_VAULT", "true");
    const proxy = await loadProxy();
    const response = await proxy(
      new NextRequest("https://synthetic.example/app"),
      {} as NextFetchEvent,
    );
    expect(response?.status).not.toBe(307);
    expect(response?.headers.get("location")).toBeNull();
    expect(response?.headers.get("set-cookie")).toContain("vault-preview-id=");
    expect(state.protect).not.toHaveBeenCalled();
  });
});
