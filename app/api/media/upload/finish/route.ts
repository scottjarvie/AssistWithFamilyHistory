import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import { usageRefusalOf } from "@/convex/usageLimits";
import { getAuthedConvexClient, getConvexRuntimeIssue, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

const FinishSchema = z.object({
  uploadRef: z.string().trim().min(1).max(200),
  operationId: z.string().trim().min(1).max(200).optional(),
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
    const parsed = FinishSchema.safeParse(raw);
    const operationId = request.headers.get("idempotency-key")?.trim() || parsed.data?.operationId;
    if (!parsed.success || !operationId) {
      return NextResponse.json(
        { error: "Missing or invalid upload finish details" },
        { status: 400, headers: NO_STORE },
      );
    }

    const client = await getAuthedConvexClient();
    const result = await client.action(api.browserMediaUpload.finish, {
      vaultOwnerId,
      operationId,
      uploadRef: parsed.data.uploadRef,
    });

    if (result.mode === "refused") {
      const { uploadRefusal, storage, storageWarning } = result;
      return NextResponse.json(
        { error: uploadRefusal.message, ...uploadRefusal, storage, ...(storageWarning ? { storageWarning } : {}) },
        { status: refusalStatus(uploadRefusal.code), headers: NO_STORE },
      );
    }

    return NextResponse.json({ success: true, ...result }, { headers: NO_STORE });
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
