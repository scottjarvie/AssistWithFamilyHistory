import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import { normalizeAudioMime } from "@/convex/lib/media/audio";
import { usageRefusalOf } from "@/convex/usageLimits";
import { getAuthedConvexClient, getConvexRuntimeIssue, isConvexConfigured } from "@/lib/convex/server";
import { isAcceptedMediaUploadType } from "@/lib/media/uploadContract";
import { getVaultAccessContext } from "@/lib/vault/server";

const BeginSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2_000).optional(),
  fileName: z.string().trim().min(1).max(240),
  contentType: z.string().trim().min(1).max(160),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/),
  personIds: z.array(z.string().trim().min(1)).max(25).optional(),
  mediaId: z.string().trim().min(1).optional(),
  audioKind: z.enum(["audio", "voicenote"]).optional(),
  fileModifiedTime: z.string().trim().max(64).optional(),
});

const NO_STORE = { "Cache-Control": "private, no-store" };

function refusalStatus(code?: string): number {
  if (code === "FILE_TOO_LARGE" || code === "USAGE_LIMIT_REACHED") return 413;
  if (code === "UPLOAD_ATTEMPT_IN_PROGRESS" || code === "UPLOAD_IN_PROGRESS" || code === "OPERATION_CONFLICT") return 409;
  if (code === "UNSUPPORTED_AUDIO_TYPE" || code === "INVALID_AUDIO_CONTAINER") return 415;
  if (code === "NOT_FOUND") return 404;
  return 400;
}

export async function POST(request: NextRequest) {
  if (!isConvexConfigured()) {
    const issue = getConvexRuntimeIssue();
    return NextResponse.json({ error: issue.title, details: issue.description }, { status: issue.statusCode, headers: NO_STORE });
  }

  try {
    const { vaultOwnerId } = await getVaultAccessContext();
    const raw = await request.json().catch(() => null);
    const parsed = BeginSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Missing or invalid upload details", issues: parsed.error.issues },
        { status: 400, headers: NO_STORE },
      );
    }

    const baseType = parsed.data.contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const mimeType = (!baseType.startsWith("video/") && normalizeAudioMime(baseType)) || baseType;
    if (!isAcceptedMediaUploadType(mimeType)) {
      return NextResponse.json(
        { error: "That file type cannot be stored here. Upload an image, PDF, plain text, or an audio or video recording." },
        { status: 415, headers: NO_STORE },
      );
    }

    const operationId = request.headers.get("idempotency-key")?.trim() || crypto.randomUUID();
    const client = await getAuthedConvexClient();
    const result = await client.action(api.browserMediaUpload.begin, {
      vaultOwnerId,
      operationId,
      title: parsed.data.title,
      description: parsed.data.description,
      fileName: parsed.data.fileName,
      contentType: mimeType,
      sizeBytes: parsed.data.sizeBytes,
      sha256: parsed.data.sha256.toLowerCase(),
      personIds: parsed.data.personIds,
      mediaId: parsed.data.mediaId,
      audioKind: parsed.data.audioKind,
      fileModifiedTime: parsed.data.fileModifiedTime,
    });

    if (result.mode === "refused") {
      const { uploadRefusal, storage, storageWarning } = result;
      return NextResponse.json(
        { error: uploadRefusal.message, ...uploadRefusal, storage, ...(storageWarning ? { storageWarning } : {}) },
        { status: refusalStatus(uploadRefusal.code), headers: NO_STORE },
      );
    }

    return NextResponse.json({ success: true, operationId, ...result }, { headers: NO_STORE });
  } catch (error) {
    const data = (error as { data?: { code?: string; message?: string } })?.data;
    if (data?.code && data.message) {
      return NextResponse.json(
        { error: data.message, ...data },
        { status: refusalStatus(data.code), headers: NO_STORE },
      );
    }
    const refusal = usageRefusalOf(error);
    if (refusal) {
      return NextResponse.json({ error: refusal.message, ...refusal }, { status: 413, headers: NO_STORE });
    }
    const issue = getConvexRuntimeIssue(error);
    return NextResponse.json({ error: issue.title, details: issue.description }, { status: issue.statusCode, headers: NO_STORE });
  }
}
