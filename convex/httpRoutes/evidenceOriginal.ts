import { WEBSITE_EVIDENCE_CHUNK_BYTES, WEBSITE_EVIDENCE_FILE_PATH } from "../../lib/media/evidenceStandard";
import { parseAudioRange } from "../lib/media/audio";
import type { HttpRouter } from "convex/server";
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { EVIDENCE_ORIGINAL_PATH, EVIDENCE_ORIGINAL_TOKEN } from "../../lib/mcp/contract";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const unavailable = () => new Response("Evidence is unavailable.", { status: 404, headers: privateHeaders });

export function registerEvidenceOriginalRoutes(http: HttpRouter) {
  http.route({
    pathPrefix: WEBSITE_EVIDENCE_FILE_PATH,
    method: "GET",
    handler: httpAction(async (ctx, request) => {
      const token = new URL(request.url).pathname.slice(WEBSITE_EVIDENCE_FILE_PATH.length);
      if (!/^[A-Za-z0-9_-]{1,1100}$/.test(token)) return unavailable();
      try {
        const file = await ctx.runAction(internal.mediaEvidenceStorage.resolveWebsiteEvidenceFile, { token });
        if (!file) return unavailable();
        const part = parseAudioRange(request.headers.get("range"), file.sizeBytes);
        const size = part.kind === "partial" ? part.end - part.start + 1 : file.sizeBytes;
        if (part.kind === "refused" || size > WEBSITE_EVIDENCE_CHUNK_BYTES) {
          return new Response(null, { status: 416, headers: { ...privateHeaders, "Content-Range": `bytes */${file.sizeBytes}` } });
        }
        const response = await fetch(file.url, {
          redirect: "error",
          headers: part.kind === "partial" ? { Range: `bytes=${part.start}-${part.end}` } : {},
        });
        if (!response.body || response.status !== (part.kind === "partial" ? 206 : 200)) return unavailable();
        return new Response(response.body, {
          status: response.status,
          headers: {
            ...privateHeaders,
            "Content-Type": "application/octet-stream",
            "Content-Disposition": "attachment",
            "Content-Length": String(size),
            ...(part.kind === "partial" ? { "Content-Range": `bytes ${part.start}-${part.end}/${file.sizeBytes}` } : {}),
          },
        });
      } catch {
        return unavailable();
      }
    }),
  });
  http.route({
    pathPrefix: EVIDENCE_ORIGINAL_PATH,
    method: "GET",
    handler: httpAction(async (ctx, request) => {
      const token = new URL(request.url).pathname.slice(EVIDENCE_ORIGINAL_PATH.length);
      if (!EVIDENCE_ORIGINAL_TOKEN.test(token)) return unavailable();
      try {
        const file = await ctx.runQuery(internal.mcpEvidence.resolveOriginalLink, { token });
        if (!file) return unavailable();
        const stillAllowed = async () => {
          const current = await ctx.runQuery(internal.mcpEvidence.resolveOriginalLink, { token }).catch(() => null);
          return current?.version === file.version && current.mimeType === file.mimeType;
        };
        let stream: ReadableStream<Uint8Array>;
        if (file.storageId) {
          const blob = await ctx.storage.get(file.storageId);
          if (!blob) return unavailable();
          stream = blob.stream();
        } else if (file.original) {
          const { bucketName, objectKey, versionId } = file.original;
          const url = await ctx.runAction(internal.mediaEvidenceStorage.signEvidenceOriginal, { bucketName, objectKey, versionId });
          if (!await stillAllowed()) return unavailable();
          const response = await fetch(url, { redirect: "error" });
          if (!response.ok || !response.body) return unavailable();
          stream = response.body;
        } else return unavailable();
        if (!await stillAllowed()) {
          await stream.cancel().catch(() => {});
          return unavailable();
        }
        return new Response(stream, {
          headers: { ...privateHeaders, "Content-Type": file.mimeType, "Content-Disposition": "attachment" },
        });
      } catch {
        return unavailable();
      }
    }),
  });
}
