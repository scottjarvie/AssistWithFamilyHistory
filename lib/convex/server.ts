import { cache } from "react";
import { cookies } from "next/headers";
import { localPublicAuthEnabled, verifyLocalSession, verifyLocalConvexToken, LOCAL_CONVEX_COOKIE } from "@/lib/localLiveAuth";
import { ConvexHttpClient } from "convex/browser";
import { auth } from "@clerk/nextjs/server";
import { isClerkEnabled } from "@/lib/clerk/config";
import { logServerFailure } from "@/lib/server/safeLog";
import { getTrustBoundaryMode } from "./trustBoundaryMode";

export type ConvexBackendState = "ready" | "missing" | "stale" | "error";

export interface ConvexRuntimeIssue {
  state: ConvexBackendState;
  title: string;
  description: string;
  statusCode: number;
}

export function getConvexUrl(): string | null {
  return process.env.NEXT_PUBLIC_CONVEX_URL || null;
}

export function isConvexConfigured(): boolean {
  return Boolean(getConvexUrl());
}

export function getConvexClient(): ConvexHttpClient {
  const convexUrl = getConvexUrl();

  if (!convexUrl) {
    throw new Error("Missing NEXT_PUBLIC_CONVEX_URL");
  }

  return new ConvexHttpClient(convexUrl);
}

// Tenant-private Convex calls must carry the caller's verified Clerk JWT. In
// shadow mode we preserve the legacy transport fallback so would-be denials can
// be measured. REQUIRE_AUTH still requires a signed-in Clerk session, even
// before the Convex JWT issuer is configured. Enforce mode additionally requires
// a Convex JWT: an unauthenticated request would fail farther downstream.
const getCachedAuthedConvexClient = cache(async (explicitRequireAuth: boolean): Promise<ConvexHttpClient> => {
  const client = getConvexClient();
  if (localPublicAuthEnabled()) {
    const cookieStore=await cookies();
    const session=await verifyLocalSession(cookieStore.get("__session")?.value);
    const verified=await verifyLocalConvexToken(cookieStore.get(LOCAL_CONVEX_COOKIE)?.value,session);
    if(!verified) throw new Error("Local audience-specific Convex token unavailable; complete local session handshake");
    client.setAuth(verified.token);
    return client;
  }
  const enforcing = getTrustBoundaryMode() === "enforce";
  const requireAuthentication = explicitRequireAuth || enforcing;
  const requireSession = process.env.REQUIRE_AUTH === "true";

  if (!isClerkEnabled()) {
    if (requireAuthentication || requireSession) {
      throw new Error("Authenticated Convex access requires Clerk to be configured and enabled");
    }
    return client;
  }

  // Only mint a "convex" template token in an environment actually configured
  // for Convex auth — i.e. where CLERK_JWT_ISSUER_DOMAIN is set (the same gate
  // that makes Convex trust the token; see auth.config.ts). This keeps the call
  // a token-minting no-op anywhere the convex JWT template / issuer aren't set up
  // (e.g. production until GEN-103 step E), so we never attempt — or error on —
  // a getToken({template:"convex"}) the instance can't satisfy.
  if (!process.env.CLERK_JWT_ISSUER_DOMAIN) {
    if (requireAuthentication) {
      throw new Error(
        "Authenticated Convex access requires Clerk and CLERK_JWT_ISSUER_DOMAIN",
      );
    }
    if (!requireSession) return client;
  }

  try {
    const authState = await auth();
    if (requireSession && !authState.userId) {
      throw new Error("Authenticated Convex access requires an authenticated Clerk session");
    }
    if (!process.env.CLERK_JWT_ISSUER_DOMAIN) return client;

    const token = await authState.getToken({ template: "convex" });
    if (token) {
      client.setAuth(token);
      return client;
    }
    if (requireAuthentication || requireSession) {
      throw new Error("Authenticated Convex access requires an authenticated Clerk session");
    }
  } catch (error) {
    logServerFailure(
      "convex.auth_token_mint_failed",
      { route: "convex", configured: isConvexConfigured() },
      error,
    );
    if (requireAuthentication || requireSession) {
      throw new Error("Unable to authenticate this protected Convex request", { cause: error });
    }
  }

  return client;
});

export async function getAuthedConvexClient(options?: {
  requireAuthentication?: boolean;
}): Promise<ConvexHttpClient> {
  return getCachedAuthedConvexClient(options?.requireAuthentication === true);
}

export function getConvexReadyStatus(): ConvexRuntimeIssue {
  return {
    state: "ready",
    title: "Vault backend connected",
    description:
      "The canonical Research Vault is available. Imports will merge into Convex and appear across People, Places, Research, and context packs.",
    statusCode: 200,
  };
}

export function getConvexUnavailableState(scope: string, capability: string): ConvexRuntimeIssue {
  const url = getConvexUrl();

  if (!url) {
    return {
      state: "missing",
      title: `${scope} requires the vault backend`,
      description: `${capability} Configure \`NEXT_PUBLIC_CONVEX_URL\` and run \`npx convex dev\` or deploy the latest Convex functions to enable the canonical Research Vault.`,
      statusCode: 503,
    };
  }

  return {
    state: "stale",
    title: `${scope} requires a current vault deployment`,
    description: `${capability} Run \`npx convex dev\` or deploy the latest Convex functions, then refresh.`,
    statusCode: 503,
  };
}

export function getConvexRuntimeIssue(error?: unknown): ConvexRuntimeIssue {
  if (!getConvexUrl()) {
    return {
      state: "missing",
      title: "Vault backend unavailable",
      description:
        "Configure `NEXT_PUBLIC_CONVEX_URL` and run `npx convex dev` or deploy the latest Convex functions to enable the canonical Research Vault.",
      statusCode: 503,
    };
  }

  const message = error instanceof Error ? error.message : "Unknown Convex error";
  logServerFailure("convex.runtime_failure", {
    route: "convex",
    configured: Boolean(getConvexUrl()),
  }, error);

  if (
    /Could not find (public )?function/i.test(message) ||
    /Could not find function/i.test(message) ||
    /is not a function/i.test(message)
  ) {
    return {
      state: "stale",
      title: "Vault deployment needs an update",
      description:
        "This page depends on the new Research Vault Convex functions, but the current deployment does not have them yet. Run `npx convex dev` or deploy the latest Convex functions, then refresh.",
      statusCode: 503,
    };
  }

  return {
    state: "error",
    title: "Vault backend request failed",
    description:
      "The vault backend could not complete the request. Refresh and try again, or check local Convex logs if you are developing.",
    statusCode: 503,
  };
}
