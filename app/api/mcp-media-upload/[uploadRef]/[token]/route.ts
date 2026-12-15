import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function reply(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * First-party upload relay for clients whose network allowlist admits the
 * product hostname but not a private storage provider.
 *
 * The caller supplies only an opaque bearer capability and bytes. Convex
 * resolves the owner, grant, exact object key, type, length and hash; this
 * route never accepts those authority coordinates and never returns the B2
 * signed URL it uses server-to-server.
 */
export async function PUT(
  request: Request,
  context: { params: Promise<{ uploadRef: string; token: string }> },
): Promise<Response> {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) return reply(503, "Evidence upload is not configured.");
  const { uploadRef, token } = await context.params;
  const origin = new URL(convexUrl);
  if (!origin.hostname.endsWith(".convex.cloud")) return reply(503, "Evidence upload is not configured.");
  origin.hostname = origin.hostname.replace(/\.convex\.cloud$/, ".convex.site");
  let relayToken: string;
  try {
    const authorization = await new ConvexHttpClient(convexUrl).action(
      makeFunctionReference<"action", { uploadRef: string; relayToken: string; imageOnly: true }, { relayToken: string }>("mediaEvidenceStorage:authorizeMcpEvidenceRelay"),
      { uploadRef, relayToken: token, imageOnly: true },
    );
    relayToken = authorization.relayToken;
  } catch (error) {
    const code = error instanceof ConvexError ? (error.data as { code?: string })?.code : undefined;
    if (code === "not_found") return reply(404, "Upload authorization not found.");
    if (code === "session_expired" || code === "session_superseded") {
      return diagnostic(410, code, "This upload session has ended. Check upload status.");
    }
    return diagnostic(503, "upload_unavailable", "The upload service is temporarily unavailable.");
  }
  origin.pathname = `/evidence-upload/${encodeURIComponent(uploadRef)}/${encodeURIComponent(relayToken)}`;
  const headers = new Headers();
  for (const name of ["Content-Type", "Content-Length"]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  try {
    return await fetch(origin, {
      method: "PUT", headers, body: request.body, duplex: "half", redirect: "error",
    } as RequestInit);
  } catch {
    return diagnostic(503, "upload_unavailable", "The upload service is temporarily unavailable.");
  }
}

function diagnostic(status: number, code: string, message: string) {
  return Response.json({ ok: false, code, message }, {
    status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" },
  });
}
