import { type HttpRouter } from "convex/server";
import { httpAction } from "../_generated/server";
import { internal } from "../_generated/api";
import { EVIDENCE_RELAY_BODY_BYTES, evidenceBytesMatchType, evidenceRelayContentType } from "../../lib/media/evidenceStandard";

export const EVIDENCE_UPLOAD_PATH_PREFIX = "/evidence-upload/";

const PRODUCTION_CORS_ORIGINS = new Set([
  "https://assistwithfamilyhistory.com",
  "https://www.assistwithfamilyhistory.com",
]);
const PREVIEW_ORIGIN_PATTERN = /^https:\/\/assistwithfamilyhistory-(?:[a-z0-9]+|git-[a-z0-9-]+)-jarvies-projects\.vercel\.app$/;
const DEV_CORS_ORIGINS = new Set([
  "https://local.assistwithfamilyhistory.com",
  "http://localhost:3444",
  "http://127.0.0.1:3444",
  "http://family-history.localhost:3443",
]);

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
    && (DEV_CORS_ORIGINS.has(origin) || PREVIEW_ORIGIN_PATTERN.test(origin))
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

  const unavailable = () => reply(404, "Upload authorization not found.", request);
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", ...cors };
  const diagnostic = (status: number, code: string, message: string, details = {}) =>
    Response.json({ ok: false, code, message, ...details }, { status, headers });
  const serviceUnavailable = () => diagnostic(503, "upload_unavailable", "The upload service is temporarily unavailable. Check upload status before retrying.", { retryable: true });
  const relayTokenHash = await sha256Hex(new TextEncoder().encode(token).buffer as ArrayBuffer);
  const claim = { uploadRef, relayTokenHash, ...(partNumber !== undefined ? { partNumber } : {}) };
  const authorization = await ctx.runMutation(internal.mediaEvidenceControl.relayAuthorization, claim).catch(() => undefined);
  if (authorization === undefined) return serviceUnavailable();
  if (!authorization) return unavailable();
  if (authorization.ended) {
    return diagnostic(410, authorization.ended, "This upload session has ended. Check upload status.");
  }
  if ("busy" in authorization) {
    return diagnostic(409, "upload_in_progress", "Check upload status before retrying.");
  }

  let bytesReceived = 0;
  let accepted = false;
  let uncertain = authorization.putUncertain ?? false;
  const expected = authorization.transferBytes!;
  const endedAfterClaim = async () => {
    const ended = await ctx.runQuery(internal.mediaEvidenceControl.evidenceRelayEnd, { uploadRef, relayTokenHash }).catch(() => null);
    return ended ? diagnostic(410, ended, "This upload session has ended. Check upload status.") : null;
  };
  const wrongType = () => diagnostic(415, "wrong_type", "Send the declared file as raw bytes.", { expectedType: authorization.contentType });
  const wrongSize = () => diagnostic(400, "size_mismatch", "The byte length differs from the upload declaration.", { expectedBytes: expected });

  try {
    if (expected > EVIDENCE_RELAY_BODY_BYTES) return wrongSize();
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) !== expected)) return wrongSize();
    const contentType = evidenceRelayContentType(request.headers.get("content-type"));
    if (contentType !== null && contentType !== authorization.contentType.toLowerCase()) return wrongType();
    const bytes = new Uint8Array(expected);
    const reader = request.body?.getReader();
    if (!reader) return wrongSize();
    let offset = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytesReceived = Math.min(expected, offset + value.byteLength);
        if (value.byteLength > bytes.length - offset) return wrongSize();
        bytes.set(value, offset);
        offset += value.byteLength;
      }
    } catch {
      return wrongSize();
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    if (offset !== expected) return wrongSize();
    const digest = await sha256Hex(bytes.buffer);
    // Multipart signatures and whole-file hashes are verified on the assembled original.
    if (partNumber === undefined) {
      if (!evidenceBytesMatchType(bytes, authorization.contentType)) return wrongType();
      if (authorization.sha256 !== digest) return diagnostic(422, "bad_hash", "Use the exact original bytes matching the declared SHA-256.");
    }

    const prepared = await ctx.runAction(internal.mediaEvidenceStorage.signClaimedEvidenceRelay, claim);
    if (!prepared) return await endedAfterClaim() ?? serviceUnavailable();
    if (!prepared.alreadyStored) {
      if (!await ctx.runMutation(internal.mediaEvidenceControl.startEvidenceProviderWrite, claim)) return await endedAfterClaim() ?? unavailable();
      uncertain = true;
      const stored = await fetch(prepared.url, {
        method: "PUT",
        headers: partNumber === undefined
          ? { "Content-Type": authorization.contentType, "Content-Length": String(expected) }
          : { "Content-Length": String(expected) },
        body: bytes,
        redirect: "error",
        signal: AbortSignal.timeout(120_000),
      });
      if (!stored.ok) return serviceUnavailable();
      if (partNumber !== undefined) {
        const etag = stored.headers.get("etag");
        if (!etag) return serviceUnavailable();
        await ctx.runMutation(internal.mediaEvidenceControl.recordMcpEvidencePart, {
          ...claim, partNumber, etag, sizeBytes: expected, sha256: digest,
        });
      }
    }
    if (partNumber === undefined) {
      await ctx.runMutation(internal.mediaEvidenceControl.settleEvidencePut, { ...claim, succeeded: true, uncertain: false });
    }
    accepted = true;
    return new Response(null, { status: 204, headers });
  } catch {
    return await endedAfterClaim() ?? serviceUnavailable();
  } finally {
    if (!accepted) await ctx.runMutation(internal.mediaEvidenceControl.settleEvidencePut, { ...claim, succeeded: false, uncertain, bytesReceived }).catch(() => undefined);
  }
});

export function registerEvidenceUploadRoutes(http: HttpRouter) {
  http.route({ pathPrefix: EVIDENCE_UPLOAD_PATH_PREFIX, method: "OPTIONS", handler: evidenceUploadPreflight });
  http.route({ pathPrefix: EVIDENCE_UPLOAD_PATH_PREFIX, method: "PUT", handler: evidenceUploadRelay });
}
