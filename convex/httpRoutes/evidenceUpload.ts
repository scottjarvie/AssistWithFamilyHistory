import { mcpUploadRefusal } from "../../lib/media/uploadRefusal";
import {formatBytes} from "../lib/usageLimits/core";
import { anyApi, type HttpRouter } from "convex/server";
import { httpAction } from "../_generated/server";
import { EVIDENCE_RELAY_BODY_BYTES, WEBSITE_B2_UPLOAD_TYPES } from "../../lib/media/evidenceStandard";

// Generated references; internal ones are reachable only from this server.
const publicApi = anyApi;
export const EVIDENCE_UPLOAD_PATH_PREFIX = "/evidence-upload/";

const PRODUCTION_CORS_ORIGINS = new Set([
  "https://assistwithfamilyhistory.com",
  "https://www.assistwithfamilyhistory.com",
]);
const PREVIEW_ORIGIN_PATTERN = /^https:\/\/assistwithfamilyhistory-(?:[a-z0-9]+|git-[a-z0-9-]+)-jarvies-projects\.vercel\.app$/;
const DEV_CORS_ORIGINS = new Set([
  "https://local.assistwithfamilyhistory.com",
  "http://family-history.localhost:3443",
]);
const LOCAL_ORIGIN_PATTERN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

/**
 * Only first-party website origins may invoke the browser upload relay cross-origin.
 * Capability tokens travel in the path (never cookies), so credentials are never allowed.
 */
export function allowedUploadCorsOrigin(originHeader: string | null): string | null {
  if (!originHeader) return null;
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return null;
  }
  const origin = parsed.origin;
  if (PRODUCTION_CORS_ORIGINS.has(origin)) return origin;
  const configured = process.env.MCP_RESOURCE_URL?.trim();
  if (configured) {
    try {
      if (new URL(configured).origin === origin) return origin;
    } catch { /* ignore malformed env */ }
  }
  const env = process.env.MEDIA_STORAGE_ENVIRONMENT?.trim() ?? "development";
  if (env === "preview" && PREVIEW_ORIGIN_PATTERN.test(origin)) return origin;
  if (
    env === "development"
    && (LOCAL_ORIGIN_PATTERN.test(origin) || DEV_CORS_ORIGINS.has(origin) || PREVIEW_ORIGIN_PATTERN.test(origin))
  ) {
    return origin;
  }
  return null;
}

function corsHeadersFor(request: Request): Record<string, string> {
  const allowed = allowedUploadCorsOrigin(request.headers.get("origin"));
  if (!allowed) return {};
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

function reply(status: number, message: string, request?: Request): Response {
  return new Response(message, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...(request ? corsHeadersFor(request) : {}),
    },
  });
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const evidenceUploadPreflight = httpAction(async (_ctx, request) => {
  const allowed = allowedUploadCorsOrigin(request.headers.get("origin"));
  if (!allowed) {
    return new Response(null, {
      status: 403,
      headers: { "Cache-Control": "private, no-store", "Vary": "Origin" },
    });
  }
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      ...corsHeadersFor(request),
    },
  });
});

/**
 * Upload relay on the Convex site, for files up to 20 MiB per request (and
 * 16 MiB multipart chunks for larger originals).
 *
 * Same contract as the older product-hostname relay, which ran as a Vercel
 * function and so refused anything over about 4.5 MB: the caller sends only an
 * opaque capability and bytes; Convex resolves the owner, grant (for AI) or
 * website session (for owner browser uploads), object key, type, length and
 * hash; the B2 signed URL is used server-to-server here and never returned.
 */
export const evidenceUploadRelay = httpAction(async (ctx, request) => {
  const cors = corsHeadersFor(request);
  const parts = new URL(request.url).pathname.slice(EVIDENCE_UPLOAD_PATH_PREFIX.length).split("/");
  // /{ref}/{token} carries a whole file; /{ref}/{token}/{partNumber} one part
  // of a file over 20 MiB.
  if ((parts.length !== 2 && parts.length !== 3) || parts.some((part) => !part)) {
    return reply(404, "Upload authorization not found.", request);
  }
  let uploadRef: string;
  let token: string;
  try {
    [uploadRef, token] = parts.slice(0, 2).map((part) => decodeURIComponent(part));
  } catch {
    return reply(404, "Upload authorization not found.", request);
  }
  let partNumber: number | undefined;
  if (parts.length === 3) {
    partNumber = Number(parts[2]);
    if (!/^[1-9][0-9]{0,4}$/.test(parts[2]) || !Number.isSafeInteger(partNumber)) {
      return reply(404, "Upload authorization not found.", request);
    }
  }

  const declaredLength = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(declaredLength) || declaredLength < 1 || declaredLength > EVIDENCE_RELAY_BODY_BYTES) {
    return reply(413, `Upload must declare a valid Content-Length of at most ${formatBytes(EVIDENCE_RELAY_BODY_BYTES)}.`, request);
  }
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!(WEBSITE_B2_UPLOAD_TYPES as readonly string[]).includes(contentType)) {
    return reply(415, `This relay accepts ${WEBSITE_B2_UPLOAD_TYPES.join(", ")}.`, request);
  }

  let claimed = false;
  let uncertain = false;
  const relayTokenHash = await sha256Hex(new TextEncoder().encode(token).buffer as ArrayBuffer);
  const settle = (succeeded: boolean) => ctx.runMutation(publicApi.mediaEvidenceControl.settleEvidencePut, {
    uploadRef, relayTokenHash, ...(partNumber !== undefined ? { partNumber } : {}), succeeded, uncertain,
  });
  try {
    const authorization = await ctx.runAction(publicApi.mediaEvidenceStorage.prepareMcpEvidenceRelay, {
      uploadRef,
      relayToken: token,
      ...(partNumber !== undefined ? { partNumber } : {}),
    }) as { method: "PUT"; url: string; contentType: string; sizeBytes: number; sha256: string | null; alreadyStored?: boolean };
    claimed = true;
    if (authorization.sizeBytes !== declaredLength || authorization.contentType.toLowerCase() !== contentType) throw new Error("Upload authorization not found.");
    // Allocate once, and stop a streaming sender at its declared boundary.
    const bytes = new Uint8Array(declaredLength);
    const reader = request.body?.getReader();
    if (!reader) throw new Error("Missing upload bytes.");
    let offset = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value.byteLength > bytes.length - offset) throw new Error("Upload byte length changed in transit.");
        bytes.set(value, offset); offset += value.byteLength;
      }
    } finally { await reader.cancel(); }
    if (offset !== bytes.length) throw new Error("Upload byte length changed in transit.");
    const digest = await sha256Hex(bytes.buffer);
    if (
      authorization.method !== "PUT"
      || authorization.contentType.toLowerCase() !== contentType
      || authorization.sizeBytes !== bytes.byteLength
      // A part has no hash of its own; the whole file's hash is checked at finish.
      || (partNumber === undefined && authorization.sha256 !== digest)
    ) throw new Error("Upload authorization not found.");

    uncertain = true;
    const stored = authorization.alreadyStored ? new Response(null, { status: 204 }) : await fetch(authorization.url, {
      method: "PUT",
      headers: partNumber === undefined
        ? { "Content-Type": authorization.contentType, "Content-Length": String(authorization.sizeBytes) }
        : { "Content-Length": String(authorization.sizeBytes) },
      body: bytes,
      redirect: "error",
      signal: AbortSignal.timeout(120_000),
    });
    if (!stored.ok) { uncertain = false; throw new Error("The private evidence store did not accept the upload."); }
    if (partNumber !== undefined) {
      const etag = stored.headers.get("etag");
      if (!etag) throw new Error("The private evidence store did not accept the upload.");
      await ctx.runMutation(publicApi.mediaEvidenceControl.recordMcpEvidencePart, {
        uploadRef,
        relayTokenHash,
        partNumber,
        etag,
        sizeBytes: bytes.byteLength,
        sha256: digest,
      });
    } else {
      await settle(true);
    }
    return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", ...cors } });
  } catch {
    if (claimed) await settle(false).catch(() => { /* Revoked connections leave the ordinary session to cleanup. */ });
    const refusal = await ctx.runQuery(publicApi.mediaEvidenceControl.recoveryRefusal, { uploadRef, relayTokenHash }).catch(() => null);
    if (refusal) return Response.json(mcpUploadRefusal(refusal), { status: 409, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", ...cors } });
    // Invalid, expired, revoked, reused and cross-owner capabilities are
    // intentionally indistinguishable at this public bearer endpoint.
    return reply(404, "Upload authorization not found.", request);
  }
});

export function registerEvidenceUploadRoutes(http: HttpRouter) {
  http.route({ pathPrefix: EVIDENCE_UPLOAD_PATH_PREFIX, method: "OPTIONS", handler: evidenceUploadPreflight });
  http.route({ pathPrefix: EVIDENCE_UPLOAD_PATH_PREFIX, method: "PUT", handler: evidenceUploadRelay });
}
