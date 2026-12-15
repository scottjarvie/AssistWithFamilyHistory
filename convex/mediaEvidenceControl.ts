import { queueUnbilledObject } from "./lib/sharedPoolRefs";
import { poolCandidate, poolUploadValidator, preparePoolCommit, publishPool } from "./sharedPool";
import { evidenceStorageInput, uploadTransportValidator } from "./lib/evidenceStorageFields";
import { activeEvidenceBytes, mediaStorageReceipt, storageReceipt } from "./lib/mediaFootprint";
import { FAMILY_HISTORY_MCP_LIMITS } from "../lib/mcp/contract";
import { confidenceFields } from "./lib/validators";
import { confidenceDetails } from "../lib/vault/confidence";
import { evaluateAutoAccept } from "../lib/vault/autoAccept";
import { canReadAutoAcceptedCopy, isKnownDeceased, mediaAcceptanceEvidence, recordEvidenceDecision } from "./lib/evidenceDecisions";
import { normalizeAudioMime } from "./lib/media/audio";
import { uploadAttemptRefusal, uploadRefusalOf } from "../lib/media/uploadRefusal";
import { assertFileSize, reserveOperation, commitOperation, releaseOperation, addCopies, removeStoredBytes, summaryFor, usageRefusalOf, canReplaceUploadReservation } from "./usageLimits";
import { EXTERNAL_ORIGINAL_ARCHIVE_MIN_BYTES, EXTERNAL_ORIGINAL_RESERVATION_BYTES, PERSONAL_MEDIA_SOURCE_TYPES, externalEvidenceUrl, isRenderedEvidenceImage } from "../lib/media/evidenceStandard";
/* eslint-disable @typescript-eslint/no-explicit-any -- Exact manifests are runtime-validated at this internal boundary. */
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, type QueryCtx, internalMutation, internalQuery } from "./searchServer";
import { evidenceUploadParts } from "../lib/media/evidenceStandard";
import { assertGrantPermits } from "./mcpGrants";
import { matchesVaultOwner } from "./vaultCore";
import { personWithinGrantBoundary } from "../lib/mcp/authorize";

const principalValidator = v.object({
  issuer: v.string(),
  subject: v.string(),
  clientId: v.string(),
  scopes: v.array(v.string()),
});

const exactObjectValidator = v.object({
  bucketClass: v.union(v.literal("private"), v.literal("public")),
  bucketName: v.string(),
  objectKey: v.string(),
  versionId: v.string(),
  sha256: v.string(),
  contentType: v.string(),
  sizeBytes: v.number(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  metadataClean: v.boolean(),
  verifiedAt: v.string(),
  transformation: v.optional(v.string()),
  sourceSha256: v.optional(v.string()),
});

const metadataProposalValidator = v.object({
  temporal: v.object({
    cameraCaptureTime: v.optional(v.string()),
    scanTime: v.optional(v.string()),
    fileModifiedTime: v.optional(v.string()),
    uploadTime: v.string(),
    inferredHistoricalEventDate: v.optional(v.string()),
  }),
  location: v.optional(v.object({
    latitude: v.number(),
    longitude: v.number(),
    source: v.literal("embedded_gps"),
    status: v.literal("proposed"),
    association: v.union(v.literal("person_media"), v.literal("event"), v.literal("place")),
    precision: v.literal("exact_private"),
    disclosurePrecision: v.union(v.literal("withheld"), v.literal("locality"), v.literal("region")),
  })),
  extractedFromOriginalSha256: v.string(),
  extractedAt: v.string(),
  reversible: v.literal(true),
  decision: v.union(v.literal("pending"), v.literal("accepted"), v.literal("declined")),
  acceptedAt: v.optional(v.string()),
  declinedAt: v.optional(v.string()),
});

function machineError(code: string, message: string, recovery: string): never {
  throw new Error(`MCP_FAMILY_HISTORY_ERROR:${JSON.stringify({ code, message, recovery })}`);
}

async function ownedPerson(ctx: QueryCtx | MutationCtx, owner: string, personId: string): Promise<Doc<"persons">> {
  const id = ctx.db.normalizeId("persons", personId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.archivedAt !== undefined || !matchesVaultOwner(row.vaultOwnerId, owner)) {
    machineError("NOT_FOUND", "The evidence target was not found.", "Use a person ID returned by Family History context.");
  }
  return row;
}

function reusableEvidence(row: Doc<"media"> | null, grant: Doc<"mcpGrants">, upload: {
  sha256: string; sizeBytes: number; contentType: string;
}): row is Doc<"media"> {
  const original = row?.b2Original ?? row?.externalOriginal;
  return row !== null && row.vaultOwnerId === grant.vaultOwnerId &&
    row.archivedAt === undefined && row.mediaState === "ready" &&
    original?.sha256 === upload.sha256 && original.sizeBytes === upload.sizeBytes &&
    original.contentType.toLowerCase() === upload.contentType.toLowerCase() &&
    (grant.boundary.kind === "whole_workspace" || (
      row.personIds.length > 0 && row.personIds.every(id => personWithinGrantBoundary(grant.boundary, id))
    ));
}

function isPulled(transport?: string) {
  return transport === "chat_attachment" || transport === "fetch_url";
}

function exactVaultOriginals(ctx: QueryCtx | MutationCtx, owner: string, upload: Parameters<typeof reusableEvidence>[2]) {
  return ctx.db.query("media").withIndex("by_owner_original_hash", q =>
    q.eq("vaultOwnerId", owner).eq("b2Original.sha256", upload.sha256)
      .eq("archivedAt", undefined).eq("mediaState", "ready"))
    .filter(q => q.and(q.eq(q.field("b2Original.sizeBytes"), upload.sizeBytes),
      q.eq(q.field("b2Original.contentType"), upload.contentType)));
}

async function scopedPullMatch(
  ctx: QueryCtx | MutationCtx,
  grant: Doc<"mcpGrants">,
  candidates: AsyncIterable<Doc<"media">>,
  upload: Parameters<typeof reusableEvidence>[2],
  personIds: Id<"persons">[],
  sourceId?: Id<"sources">,
) {
  // A pulled file always starts as private evidence. Reuse only a private
  // exact original and keep living/unknown people bound to the same targets.
  for await (const row of candidates) {
    if (!reusableEvidence(row, grant, upload) || row.b2Original?.bucketClass !== "private" ||
      row.rightsStatus === "restricted" || row.sourceId !== sourceId) continue;
    const samePeople = row.personIds.length === personIds.length && personIds.every(id => row.personIds.includes(id));
    if (samePeople && await canReadAutoAcceptedCopy(ctx, row, grant)) return row;
    if (row.privacyLevel !== "private" || row.reviewStatus !== "unreviewed" || row.aiUseAllowed === true) continue;
    if (samePeople) return row;
    const allPeople = [...new Set([...row.personIds, ...personIds])];
    if (!row.personIds.length || allPeople.length > 31) continue;
    if ((await Promise.all(allPeople.map(id => ctx.db.get(id)))).every(person => isKnownDeceased(person, grant.vaultOwnerId))) return row;
  }
}

type EvidenceConnectionPrincipal = { issuer: string; subject: string; clientId: string; scopes: string[] };

/** All upload session entry points share connection, grant/capability, and boundary checks. */
export async function requireEvidenceConnection(
  ctx: QueryCtx | MutationCtx,
  args: {
    principal: EvidenceConnectionPrincipal;
    grantId?: string; uploadRef?: string; operationId?: string; relayTokenHash?: string;
    input?: { personId: string; additionalPersonIds?: string[] };
    succeeded?: boolean;
  },
): Promise<{ session: Doc<"mediaUploadSessions"> | null; grant: Doc<"mcpGrants"> }>;
export async function requireEvidenceConnection(
  ctx: QueryCtx | MutationCtx,
  args: {
    principal?: EvidenceConnectionPrincipal;
    grantId?: string; uploadRef?: string; operationId?: string; relayTokenHash?: string;
    input?: { personId: string; additionalPersonIds?: string[] };
    succeeded?: boolean;
  },
): Promise<{ session: Doc<"mediaUploadSessions"> | null; grant: Doc<"mcpGrants"> | null }>;
export async function requireEvidenceConnection(ctx: QueryCtx | MutationCtx, args: {
  principal?: EvidenceConnectionPrincipal;
  grantId?: string; uploadRef?: string; operationId?: string; relayTokenHash?: string;
  input?: { personId: string; additionalPersonIds?: string[] };
  succeeded?: boolean;
}): Promise<{ session: Doc<"mediaUploadSessions"> | null; grant: Doc<"mcpGrants"> | null }> {
  const session = args.uploadRef && !args.input
    ? await ctx.db.query("mediaUploadSessions").withIndex("by_ref", q => q.eq("ref", args.uploadRef!)).unique()
    : args.principal && args.operationId
      ? await ctx.db.query("mediaUploadSessions").withIndex("by_owner_operation", q => q.eq("vaultOwnerId", args.principal!.subject.trim()).eq("operationId", args.operationId!)).unique()
      : null;
  // First-party website owner uploads use the same relay capability contract without an MCP grant.
  if (!args.principal && !args.grantId && !args.input && session?.sourceKind === "person") {
    if (!args.relayTokenHash || args.relayTokenHash !== session.relayTokenHash || session.grantId || session.clientId) {
      machineError("NOT_FOUND", "The evidence upload was not found.", "Use the original upload reference.");
    }
    if (args.succeeded === undefined) {
      for (const pid of session.personIds) {
        await ownedPerson(ctx, session.vaultOwnerId, String(pid));
      }
      if (session.targetMediaId) {
        const target = await ctx.db.get(session.targetMediaId);
        if (!target || target.archivedAt !== undefined || !matchesVaultOwner(target.vaultOwnerId, session.vaultOwnerId)) {
          machineError("NOT_FOUND", "The evidence target was not found.", "Start a new upload for the current item.");
        }
      }
    }
    return { session, grant: null };
  }
  const id = ctx.db.normalizeId("mcpGrants", args.grantId ?? String(session?.grantId ?? ""));
  const storedGrant = id ? await ctx.db.get(id) : null;
  const principal = args.principal ?? (storedGrant && session && args.relayTokenHash === session.relayTokenHash
    ? { subject: session.vaultOwnerId, clientId: session.clientId!, issuer: storedGrant.issuer, scopes: [] } : null);
  if (!principal || !storedGrant || storedGrant.clientId !== principal.clientId || storedGrant.issuer !== principal.issuer
    || storedGrant.vaultOwnerId !== principal.subject.trim()
    || (session && (session.sourceKind !== "chosen_ai" || session.vaultOwnerId !== principal.subject.trim()
      || session.clientId !== principal.clientId || String(session.grantId) !== String(storedGrant._id)))
    || (args.uploadRef && !args.input && !session)) {
    machineError("NOT_FOUND", "The evidence upload was not found.", "Use the original connection and upload reference.");
  }
  const grant = await assertGrantPermits(ctx, {
    owner: principal.subject.trim(), grantId: String(storedGrant._id),
    toolName: "family_history_begin_evidence_upload",
    input: args.input ?? {
      personId: String(session!.personIds[0]),
      ...(session!.personIds.length > 1 ? { additionalPersonIds: session!.personIds.slice(1).map(String) } : {}),
    },
  });
  // Verify every attached person is still owned and active before authorizing or finalizing;
  // settleEvidencePut (which supplies `succeeded`) skips this so archiving a person mid-PUT
  // still releases the part's activeParts slot cleanly.
  if (session && !args.input && args.succeeded === undefined) {
    const owner = principal.subject.trim();
    for (const pid of session.personIds) {
      await ownedPerson(ctx, owner, String(pid));
    }
    if (session.sourceId) await ownedSource(ctx, owner, session.sourceId);
  }
  return { session, grant: grant! };
}

async function ownedSource(ctx: QueryCtx | MutationCtx, owner: string, rawId: string) {
  const id = ctx.db.normalizeId("sources", rawId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.archivedAt !== undefined || !matchesVaultOwner(row.vaultOwnerId, owner)) {
    machineError("NOT_FOUND", "The evidence source was not found.", "Use a source ID returned by Family History context.");
  }
  return row;
}

function evidenceBytesReceived(session: Doc<"mediaUploadSessions">) {
  return Math.max(session.bytesReceived ?? 0,
    session.putState === "succeeded" || (session.state === "ready" && !session.registeredExternal) ? session.declaredSizeBytes : 0,
    (session.parts ?? []).reduce((sum, part) => sum + part.sizeBytes, 0));
}

function neverWritten(session: Doc<"mediaUploadSessions">) {
  return session.state === "authorized" && !session.closedReason && !session.failureCode &&
    !session.providerWriteStarted && !session.putUncertain && evidenceBytesReceived(session) === 0 &&
    !session.activeParts?.length && [undefined, "awaiting"].includes(session.putState);
}

async function closeUpload(ctx: MutationCtx, session: Doc<"mediaUploadSessions">, reason: "canceled" | "superseded") {
  if (session.closedReason || !["authorized", "uploaded"].includes(session.state) ||
      (reason === "canceled" && session.expiresAt <= Date.now())) return;
  const canRelease = neverWritten(session);
  await ctx.db.patch(session._id, {
    state: "failed", closedReason: reason, failureCode: reason, failedAt: Date.now(),
  });
  if (canRelease) await releaseOperation(ctx, session.vaultOwnerId, session.operationId);
  if (!canRelease || session.multipartUploadId) {
    // Let any ambiguous provider write age out before deleting provider versions.
    const cleanupAt = canRelease ? Date.now() : session.expiresAt + 5 * 60_000;
    await ctx.scheduler.runAt(cleanupAt, internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: session.ref });
  }
}

async function pullOperation(ctx: QueryCtx | MutationCtx, owner: string, operationId: string) {
  return ctx.db.query("mcpEvidencePullOperations").withIndex("by_owner_operation", q =>
    q.eq("owner", owner).eq("operationId", operationId)).unique();
}

async function dedupReceipt(ctx: QueryCtx | MutationCtx, owner: string, operationId: string) {
  return ctx.db.query("mediaDeduplicationReceipts").withIndex("by_owner_operation_kind", q =>
    q.eq("vaultOwnerId", owner).eq("operationId", operationId).eq("kind", undefined)).unique();
}

export const bindEvidencePull = internalMutation({
  args: {
    principal: principalValidator, grantId: v.optional(v.string()), operationId: v.string(), requestHash: v.string(),
    input: v.object({ personId: v.string(), additionalPersonIds: v.optional(v.array(v.string())), sourceId: v.optional(v.string()) }),
  },
  handler: async (ctx, args) => {
    const owner = args.principal.subject.trim();
    const { grant, session } = await requireEvidenceConnection(ctx, args);
    for (const id of [args.input.personId, ...args.input.additionalPersonIds ?? []]) await ownedPerson(ctx, owner, id);
    if (args.input.sourceId) await ownedSource(ctx, owner, args.input.sourceId);
    const bound = await pullOperation(ctx, owner, args.operationId);
    const receipt = await dedupReceipt(ctx, owner, args.operationId);
    for (const prior of [bound, session, receipt]) {
      if (!prior) continue;
      if (prior.grantId !== grant._id) machineError("NOT_FOUND", "The upload was not found.", "Use the original connection.");
      if (prior.requestHash !== args.requestHash) {
        machineError("OPERATION_CONFLICT", "This operation ID already describes a different evidence upload.", "Retry the original input or use a new operation ID.");
      }
    }
    if (!bound) await ctx.db.insert("mcpEvidencePullOperations", {
      owner, grantId: grant._id, operationId: args.operationId, requestHash: args.requestHash,
    });
    if (receipt || session?.state === "ready") {
      const mediaId = receipt?.mediaId ?? session?.mediaId;
      const media = mediaId ? await ctx.db.get(mediaId) : null;
      if (!media || media.archivedAt !== undefined || media.mediaState !== "ready" ||
        !media.personIds.every(id => personWithinGrantBoundary(grant.boundary, id)) ||
        !(receipt?.linkedPersonIds ?? session?.personIds ?? []).every(id => media.personIds.includes(id))) {
        machineError("NOT_FOUND", "The previously attached evidence is unavailable.", "Check the target in the vault.");
      }
      return { mediaId: String(media._id), status: receipt || session?.reusedAttachment ? "deduplicated" as const :
        await canReadAutoAcceptedCopy(ctx, media, grant) ? "ai_accepted" as const : "pending_person_review" as const };
    }
    return null;
  },
});

async function reclaimUploadSlot(ctx: MutationCtx, grant: Doc<"mcpGrants">, bytes: number) {
  const active = ctx.db.query("mediaUploadSessions").withIndex("by_grant_state", q =>
    q.eq("grantId", grant._id).eq("state", "authorized"));
  for await (const candidate of active) {
    if (!neverWritten(candidate)) continue;
    if (!await canReplaceUploadReservation(ctx, grant.vaultOwnerId, candidate.operationId, bytes)) return false;
    await closeUpload(ctx, candidate, "superseded");
    return true;
  }
  return false;
}

export const planMcpEvidenceUpload = internalMutation({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    operationId: v.string(),
    requestHash: v.string(),
    uploadRef: v.string(),
    relayTokenHash: v.string(),
    objectKey: v.string(),
    expiresAt: v.number(),
    uploadTransport: v.optional(uploadTransportValidator),
    batchRef: v.optional(v.string()),
    input: v.object({
      ...confidenceFields,
      ...evidenceStorageInput,
      personId: v.string(),
      additionalPersonIds: v.optional(v.array(v.string())),
      sourceId: v.optional(v.string()),
      title: v.string(),
      description: v.optional(v.string()),
      fileName: v.string(),
      contentType: v.string(),
      audioKind: v.optional(v.union(v.literal("audio"),v.literal("voicenote"))),
      sizeBytes: v.number(),
      sha256: v.string(),
      fileModifiedTime: v.optional(v.string()),
      scanTime: v.optional(v.string()),
      inferredHistoricalEventDate: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    try {
    const owner = args.principal.subject.trim();
    const { grant, session: prior } = await requireEvidenceConnection(ctx, args);
    const person = await ownedPerson(ctx, owner, args.input.personId);
    const extraRaw = args.input.additionalPersonIds ?? [];
    if (extraRaw.length > 30) {
      machineError("VALIDATION_ERROR", "At most 30 additional people may be attached to one upload.", "Attach up to 30 additionalPersonIds.");
    }
    const personIds: Id<"persons">[] = [person._id];
    const seenPeople = new Set<string>([String(person._id)]);
    for (const extraId of extraRaw) {
      const extraPerson = await ownedPerson(ctx, owner, extraId);
      if (!seenPeople.has(String(extraPerson._id))) {
        seenPeople.add(String(extraPerson._id));
        personIds.push(extraPerson._id);
      }
    }
    const source = args.input.sourceId ? await ownedSource(ctx, owner, args.input.sourceId) : null;
    const sourceId = source?._id;
    const pull = await pullOperation(ctx, owner, args.operationId);
    if (pull && (pull.grantId !== grant._id || pull.requestHash !== args.requestHash || !isPulled(args.uploadTransport))) {
      machineError("OPERATION_CONFLICT", "This operation ID already describes a different evidence upload.", "Retry the original input or use a new operation ID.");
    }
    if (args.batchRef) {
      const batch = await uploadBatch(ctx, owner, args.batchRef);
      if (!batch || batch.grantId !== grant._id || batch.closedAt !== undefined) {
        machineError("UPLOAD_BATCH_CLOSED", "This evidence batch no longer accepts uploads.", "Check the batch status or start a new batch.");
      }
      const index = args.operationId.slice(batch.ref.length + 1);
      if (!args.operationId.startsWith(`${batch.ref}:`) || !/^\d{1,2}$/.test(index) ||
        String(Number(index)) !== index || Number(index) >= batch.expected) {
        machineError("OPERATION_CONFLICT", "This upload operation is outside the batch.", "Use the operation ID for the original batch lane.");
      }
    }

    if (prior) {
      if (prior.requestHash !== args.requestHash || prior.sourceKind !== "chosen_ai" || prior.batchRef !== args.batchRef ||
        (isPulled(args.uploadTransport) && (prior.expectedSha256 !== args.input.sha256 ||
          prior.declaredSizeBytes !== args.input.sizeBytes || prior.declaredContentType !== args.input.contentType))) {
        machineError(
          "OPERATION_CONFLICT",
          "That operation ID already describes a different evidence upload.",
          "Retry the original request exactly, or use a new operation ID for genuinely different evidence.",
        );
      }
      if (prior.registeredExternal && prior.mediaId) {
        return { replayed: true as const, state: "registered_external" as const, mediaId: prior.mediaId };
      }
      if (prior.state === "ready" && prior.mediaId) {
        return {
          replayed: true as const, state: "ready" as const, uploadRef: prior.ref, mediaId: prior.mediaId,
          autoAccepted: await canReadAutoAcceptedCopy(ctx, await ctx.db.get(prior.mediaId), grant),
          reusedAttachment: prior.reusedAttachment,
        };
      }
      if (prior.state !== "authorized" || prior.expiresAt <= Date.now()) {
        machineError("UPLOAD_EXPIRED", "That evidence upload is no longer active.", "Begin again with a new operation ID.");
      }
      if (!prior.multipartUploadId && (prior.putUncertain || prior.putState === "in_progress" || prior.putState === "delegated")) {
        return { replayed: true as const, state: "recovery" as const, uploadRef: prior.ref,
          objectKey: prior.objectKey, sizeBytes: prior.declaredSizeBytes, contentType: prior.declaredContentType };
      }
      if ((prior.activeParts?.length ?? 0) > 0) {
        machineError("UPLOAD_IN_PROGRESS", "An upload attempt is still running.", "Wait for that attempt before retrying begin.");
      }
      await ctx.db.patch(prior._id, {
        relayTokenHash: args.relayTokenHash,
        ...(prior.putState === "failed" ? { putState: "awaiting" as const } : {}),
      });
      return {
        replayed: true as const,
        state: "authorized" as const,
        uploadRef: prior.ref,
        storageMode: prior.resolvedStorageMode ?? "vault_original",
        expiresAt: prior.expiresAt,
        objectKey: prior.objectKey,
        contentType: prior.declaredContentType,
        sizeBytes: prior.declaredSizeBytes,
        sha256: prior.expectedSha256,
        multipartUploadId: prior.multipartUploadId,
        alreadyUploaded: prior.putState === "succeeded",
      };
    }

    const receipt = await dedupReceipt(ctx, owner, args.operationId);
    if (receipt) {
      if (receipt.grantId !== grant._id) {
        machineError("NOT_FOUND", "The evidence upload was not found.", "Use the original connection and upload reference.");
      }
      if (receipt.requestHash !== args.requestHash || receipt.batchRef !== args.batchRef) {
        machineError("OPERATION_CONFLICT", "That operation ID already describes a different evidence upload.",
          "Retry the original request exactly, or use a new operation ID for genuinely different evidence.");
      }
      const media = await ctx.db.get(receipt.mediaId);
      if (!reusableEvidence(media, grant, args.input) ||
          !receipt.linkedPersonIds.every(id => media.personIds.includes(id)) ||
          (sourceId && media.sourceId !== sourceId)) {
        machineError("NOT_FOUND", "The previously linked evidence is unavailable.",
          "Start a new upload operation for the current evidence.");
      }
      return { replayed: true as const, state: "deduplicated" as const, mediaId: media._id, externalOriginalBytes: media.externalOriginal?.sizeBytes, linkedPersonIds: receipt.linkedPersonIds, sharedBlob: receipt.sharedBlob, savedBytes: receipt.savedBytes };
    }

    const rendered = isRenderedEvidenceImage(args.input.contentType);
    const kind = rendered ? "image" : "original";
    const declaredUrl = externalEvidenceUrl(args.input.externalOriginalUrl);
    if (args.input.externalOriginalUrl && !declaredUrl) {
      machineError("VALIDATION_ERROR", "The external original URL must be an HTTP or HTTPS link without credentials.", "Send a canonical source link or select vault_original.");
    }
    const sourceImageUrl = externalEvidenceUrl(source?.imageUrl);
    const sourcePageUrl = externalEvidenceUrl(source?.url);
    const externalOnlySourceUrl = source?.originalAvailability === "external_only"
      ? (sourceImageUrl ?? sourcePageUrl)
      : undefined;
    const personalSource = source && PERSONAL_MEDIA_SOURCE_TYPES.has(source.type);
    const archiveImageUrl = source?.originalAvailability !== "unavailable" &&
      source?.originalAvailability !== "pending_upload" ? sourceImageUrl : undefined;
    const autoExternalUrl = personalSource ? undefined : externalOnlySourceUrl ?? (rendered &&
      args.input.sizeBytes > EXTERNAL_ORIGINAL_ARCHIVE_MIN_BYTES ? declaredUrl ?? archiveImageUrl : undefined);
    const storageMode = args.input.storageMode ?? "auto";
    const resolvedStorageMode = storageMode === "external_original" || (storageMode === "auto" && autoExternalUrl)
      ? "external_original" as const : "vault_original" as const;
    const externalOriginalUrl = resolvedStorageMode === "external_original"
      ? (storageMode === "external_original"
        ? (declaredUrl ?? sourceImageUrl ?? sourcePageUrl)
        : autoExternalUrl)
      : declaredUrl;
    const externalLocalHint = args.input.externalLocalHint?.trim().slice(0, 500) || undefined;
    const externalLocationKind = args.input.externalLocationKind ??
      (externalOriginalUrl ? (/^(?:[^.]+\.)*familysearch\.org$/i.test(new URL(externalOriginalUrl).hostname) ? "familysearch" : "archive_url") :
        externalLocalHint ? "local_disk" : "other");
    if (resolvedStorageMode === "external_original" && !externalOriginalUrl && (!rendered || !externalLocalHint)) {
      machineError("VALIDATION_ERROR", "External evidence needs a source location.", "Send an external original URL, or a local file hint for a rendered image.");
    }

    const now = Date.now();
    const session = {
      vaultOwnerId: owner,
      ref: args.uploadRef,
      sourceKind: "chosen_ai" as const,
      grantId: grant._id,
      clientId: args.principal.clientId,
      operationId: args.operationId,
      requestHash: args.requestHash,
      uploadTransport: args.uploadTransport ?? "relay_put",
      uploadClient: args.principal.clientId,
      batchRef: args.batchRef,
      storageMode, resolvedStorageMode, externalOriginalUrl, externalLocationKind, externalLocalHint,
      ...confidenceDetails(args.input),
      title: args.input.title,
      description: args.input.description,
      fileName: args.input.fileName,
      personIds,
      sourceId,
      audioKind: args.input.audioKind,
      declaredContentType: args.input.contentType,
      declaredSizeBytes: args.input.sizeBytes,
      expectedSha256: args.input.sha256,
      objectKey: args.objectKey,
      relayTokenHash: args.relayTokenHash,
      fileModifiedTime: args.input.fileModifiedTime,
      scanTime: args.input.scanTime,
      inferredHistoricalEventDate: args.input.inferredHistoricalEventDate,
      createdAt: now,
      expiresAt: args.expiresAt,
    };
    const candidates = [
      exactVaultOriginals(ctx, owner, args.input),
      ...(resolvedStorageMode === "external_original" ? [
        ctx.db.query("media").withIndex("by_owner_external_hash", q =>
          q.eq("vaultOwnerId", owner).eq("externalOriginal.sha256", args.input.sha256)
            .eq("archivedAt", undefined).eq("mediaState", "ready"))
          .filter(q => q.and(q.eq(q.field("externalOriginal.sizeBytes"), args.input.sizeBytes),
            q.eq(q.field("externalOriginal.contentType"), args.input.contentType))),
      ] : []),
    ];
    // Prefer the existing vault-held bytes when both modes have a match.
    for (const query of candidates) {
      // An exact hash is not authority to discover evidence outside a
      // selected-people connection. Whole-workspace grants can reuse it vault-wide.
      const media = isPulled(args.uploadTransport)
        ? await scopedPullMatch(ctx, grant, query, args.input, personIds, sourceId)
        : grant.boundary.kind === "whole_workspace" ? await query.first() :
          (await query.take(32)).find(row => reusableEvidence(row, grant, args.input));
      if (!media) continue;
      const allPeople = [...new Set([...media.personIds, ...personIds])];
      const direct = isPulled(args.uploadTransport) || (reusableEvidence(media, grant, args.input) &&
        media.privacyLevel === "private" && media.reviewStatus === "unreviewed" &&
        media.aiUseAllowed !== true && (!sourceId || !media.sourceId || sourceId === media.sourceId) &&
        allPeople.length <= 31);
      const savedBytes = activeEvidenceBytes(media);
      let mediaId = media._id;
      if (direct) {
        if (allPeople.length !== media.personIds.length || (sourceId && !media.sourceId)) {
          await ctx.db.patch(media._id, { personIds: allPeople, sourceId: media.sourceId ?? sourceId, updatedAt: now });
        }
      } else {
        const externalOriginal = media.externalOriginal && {
          ...media.externalOriginal,
          ...(externalOriginalUrl ? { canonicalUrl: externalOriginalUrl, locationKind: externalLocationKind } : {}),
          // A local path belongs to the upload that declared it.
          localHint: externalLocalHint,
        };
        mediaId = await ctx.db.insert("media", {
          ...newEvidenceFields(session, now),
          b2Original: media.b2Original,
          b2Renditions: media.b2Renditions,
          renditionState: media.renditionState,
          externalOriginal,
          metadataProposal: media.metadataProposal && {
            ...media.metadataProposal, decision: "pending", acceptedAt: undefined, declinedAt: undefined,
          },
          sharedBlobOfMediaId: media.sharedBlobOfMediaId ?? media._id,
          ...(media.rightsStatus === "restricted" ? { rightsStatus: "restricted" as const } : {}),
        });
        await decideUploadedEvidence(ctx, mediaId, session);
      }
      const sharedBlob = direct ? undefined : true as const;
      await ctx.db.insert("mediaDeduplicationReceipts", {
        vaultOwnerId: owner, grantId: grant._id, operationId: args.operationId, requestHash: args.requestHash,
        mediaId, linkedPersonIds: personIds, sharedBlob, savedBytes,
        uploadTransport: session.uploadTransport, uploadClient: session.uploadClient, batchRef: args.batchRef,
        expectedOriginalSha256: args.input.sha256, evidenceSourceId: sourceId,
      });
      return { replayed: false as const, state: "deduplicated" as const, mediaId, externalOriginalBytes: media.externalOriginal?.sizeBytes, linkedPersonIds: personIds, sharedBlob, savedBytes };
    }

    if (!rendered && resolvedStorageMode === "external_original") {
      const mediaId = await ctx.db.insert("media", {
        ...newEvidenceFields(session, now),
        externalOriginal: externalManifest(session, "client_declared", new Date(now).toISOString()),
      });
      await decideUploadedEvidence(ctx, mediaId, session);
      await ctx.db.insert("mediaUploadSessions", {
        ...session, state: "ready", registeredExternal: true, mediaId, finalizedAt: now,
      });
      return { replayed: false as const, state: "registered_external" as const, mediaId };
    }

    await assertFileSize(ctx, owner, kind, args.input.sizeBytes);
    if (normalizeAudioMime(args.input.contentType)) await assertFileSize(ctx, owner, args.input.audioKind ?? "audio", args.input.sizeBytes);
    const reservationBytes = rendered && resolvedStorageMode === "external_original"
      ? Math.min(args.input.sizeBytes, EXTERNAL_ORIGINAL_RESERVATION_BYTES) : args.input.sizeBytes;
    let reservation;
    try {
      reservation = await reserveOperation(ctx, owner, args.operationId, reservationBytes, "mcp", kind);
    } catch (error) {
      if (usageRefusalOf(error)?.limit !== "maxUploadsInFlight" ||
        !await reclaimUploadSlot(ctx, grant, reservationBytes)) throw error;
      reservation = await reserveOperation(ctx, owner, args.operationId, reservationBytes, "mcp", kind);
    }
    await ctx.db.patch(reservation._id,{expiresAt:args.expiresAt});
    await ctx.db.insert("mediaUploadSessions", {
      ...session,
      state: "authorized",
    });
    await ctx.scheduler.runAt(args.expiresAt+5*60_000,internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,{uploadRef:args.uploadRef});
    return {
      replayed: false as const,
      state: "authorized" as const,
      uploadRef: args.uploadRef,
      storageMode: resolvedStorageMode,
      expiresAt: args.expiresAt,
      objectKey: args.objectKey,
      contentType: args.input.contentType,
      sizeBytes: args.input.sizeBytes,
      sha256: args.input.sha256,
      multipartUploadId: undefined as string | undefined,
    };
    } catch(error) {const refusal=uploadRefusalOf(error);if(refusal)return {refusal};throw error;}
  },
});

/** Record the provider's multipart upload id on a freshly planned session. */
export const attachMultipartUpload = internalMutation({
  args: { principal: principalValidator, grantId: v.optional(v.string()), uploadRef: v.string(), multipartUploadId: v.string(), partSizeBytes: v.number() },
  handler: async (ctx, args) => {
    const { session } = await requireEvidenceConnection(ctx, args);
    if (!session || session.state !== "authorized") return { attached: false as const };
    if (session.multipartUploadId) return { attached: false as const, multipartUploadId: session.multipartUploadId };
    await ctx.db.patch(session._id, {
      multipartUploadId: args.multipartUploadId,
      partSizeBytes: args.partSizeBytes,
      parts: [],
    });
    return { attached: true as const, multipartUploadId: args.multipartUploadId };
  },
});

/**
 * Called only by the Convex-site relay after it stored one part: proves the same bearer
 * capability, then keeps the provider's receipt. A re-sent part replaces its
 * earlier receipt, so a dropped connection can simply be retried.
 */
export const recordMcpEvidencePart = internalMutation({
  args: {
    uploadRef: v.string(),
    relayTokenHash: v.string(),
    partNumber: v.number(),
    etag: v.string(),
    sizeBytes: v.number(),
    sha256: v.string(),
  },
  handler: async (ctx, args) => {
    const { session: resolved } = await requireEvidenceConnection(ctx, args);
    const session = resolved!;
    if (
      !session
      || (session.sourceKind !== "chosen_ai" && session.sourceKind !== "person")
      || session.state !== "authorized"
      || session.relayTokenHash !== args.relayTokenHash
      || session.expiresAt <= Date.now()
      || !session.multipartUploadId
    ) throw new Error("Upload authorization not found.");
    const expected = evidenceUploadParts(session.declaredSizeBytes, session.partSizeBytes)
      .find((part) => part.partNumber === args.partNumber);
    if (!expected || expected.sizeBytes !== args.sizeBytes || !/^[a-f0-9]{64}$/.test(args.sha256)) {
      throw new Error("Upload authorization not found.");
    }
    const parts = (session.parts ?? []).filter((part) => part.partNumber !== args.partNumber);
    parts.push({ partNumber: args.partNumber, etag: args.etag.slice(0, 200), sizeBytes: args.sizeBytes, sha256: args.sha256 });
    parts.sort((a, b) => a.partNumber - b.partNumber);
    if (!session.activeParts?.includes(args.partNumber)) throw new Error("Upload authorization not found.");
    await ctx.db.patch(session._id, {
      parts, bytesReceived: parts.reduce((sum, part) => sum + part.sizeBytes, 0),
      activeParts: session.activeParts.filter(p => p !== args.partNumber),
    });
    return { stored: parts.length };
  },
});

/** Resolve the bearer capability without accepting an owner or provider coordinate. */
export const relayAuthorization = internalMutation({
  args: { uploadRef: v.string(), relayTokenHash: v.string(), partNumber: v.optional(v.number()) },
  handler: async (ctx, args) => {
    let session;
    try {
      ({ session } = await requireEvidenceConnection(ctx, args));
    } catch (error) {
      if (String(error).includes("MCP_FAMILY_HISTORY_ERROR:")) return null;
      throw error;
    }
    if (!session) return null;
    if (session.closedReason || session.state === "ready") return { ended: "session_superseded" as const };
    if (session.expiresAt <= Date.now() || session.state === "expired") return { ended: "session_expired" as const };
    if (session.state === "failed" || (session.failureCode && session.failureCode !== "retryable_finalize_failure")) {
      return { ended: "session_superseded" as const };
    }
    if (session.state !== "authorized") return { busy: true as const };
    let transferBytes = session.declaredSizeBytes;
    if (session.multipartUploadId) {
      const part = evidenceUploadParts(session.declaredSizeBytes, session.partSizeBytes).find(p => p.partNumber === args.partNumber);
      if (!part) return null;
      if (session.activeParts?.includes(part.partNumber)) return { busy: true as const };
      transferBytes = part.sizeBytes;
      await ctx.db.patch(session._id, { activeParts: [...(session.activeParts ?? []), part.partNumber] });
    } else {
      if (args.partNumber !== undefined) return null;
      if (session.putState === "succeeded") return { ended: "session_superseded" as const };
      if (!["awaiting", "delegated", "failed"].includes(session.putState ?? "awaiting")) return { busy: true as const };
      await ctx.db.patch(session._id, { putState: "in_progress" });
    }
    return {
      vaultOwnerId: session.vaultOwnerId,
      objectKey: session.objectKey,
      contentType: session.declaredContentType,
      sizeBytes: session.declaredSizeBytes,
      sha256: session.expectedSha256,
      expiresAt: session.expiresAt,
      putUncertain: session.putUncertain,
      multipartUploadId: session.multipartUploadId,
      partSizeBytes: session.partSizeBytes,
      transferBytes,
    };
  },
});

export const evidenceRelayEnd = internalQuery({
  args: { uploadRef: v.string(), relayTokenHash: v.string() },
  handler: async (ctx, args) => {
    try {
      const { session } = await requireEvidenceConnection(ctx, args);
      if (session?.closedReason || session?.state === "ready") return "session_superseded" as const;
      if (session && (session.state === "expired" || session.expiresAt <= Date.now())) return "session_expired" as const;
      return null;
    } catch (error) {
      if (String(error).includes("MCP_FAMILY_HISTORY_ERROR:")) return null;
      throw error;
    }
  },
});

function isClaimed(session: Doc<"mediaUploadSessions">, partNumber?: number) {
  return session.state === "authorized" && session.expiresAt > Date.now() &&
    (partNumber === undefined ? !session.multipartUploadId && session.putState === "in_progress" : session.activeParts?.includes(partNumber) === true);
}

const transferClaimArgs = { uploadRef: v.string(), relayTokenHash: v.string(), partNumber: v.optional(v.number()) };
export const claimedEvidenceRelay = internalQuery({
  args: transferClaimArgs,
  handler: async (ctx, args) => {
    const { session } = await requireEvidenceConnection(ctx, args);
    return session && isClaimed(session, args.partNumber) ? session : null;
  },
});

export const startEvidenceProviderWrite = internalMutation({
  args: transferClaimArgs,
  handler: async (ctx, args) => {
    const { session } = await requireEvidenceConnection(ctx, args);
    if (!session || !isClaimed(session, args.partNumber)) return false;
    const received = args.partNumber === undefined ? session.declaredSizeBytes : session.bytesReceived;
    await ctx.db.patch(session._id, { providerWriteStarted: true, bytesReceived: received });
    return true;
  },
});

/** Read recovery advice only through the original connection or valid capability. */
export const recoveryRefusal = internalQuery({
  args: { principal: v.optional(principalValidator), grantId: v.optional(v.string()), uploadRef: v.string(), relayTokenHash: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { session: resolved } = await requireEvidenceConnection(ctx, args);
    const session = resolved!;
    if (session.multipartUploadId || session.state !== "authorized" || session.putState === "succeeded" || (!session.putUncertain && session.putState !== "in_progress" && session.putState !== "delegated")) return null;
    // A fill capability carries session timing, not account-wide usage visibility.
    return uploadAttemptRefusal(session.expiresAt, args.principal ? (await summaryFor(ctx, session.vaultOwnerId)).remainingBytes : undefined);
  },
});

/** Adopt a visible original without reopening its consumed transfer credential. */
export const adoptEvidencePut = internalMutation({
  args: { principal: principalValidator, grantId: v.optional(v.string()), uploadRef: v.string(), operationId: v.string(), requestHash: v.string() },
  handler: async (ctx, args) => {
    const { session: resolved } = await requireEvidenceConnection(ctx, args);
    const session = resolved!;
    if (session.multipartUploadId || session.state !== "authorized" || session.expiresAt <= Date.now()
      || session.operationId !== args.operationId || session.requestHash !== args.requestHash) return false;
    await ctx.db.patch(session._id, { putState: "succeeded", putUncertain: false, bytesReceived: session.declaredSizeBytes });
    return true;
  },
});

/** The product proxy consumes its credential before forwarding a streaming body. */
export const delegateEvidencePut = internalMutation({
  args: { uploadRef: v.string(), relayTokenHash: v.string(), nextTokenHash: v.string(), imageOnly: v.optional(v.literal(true)) },
  handler: async (ctx, args) => {
    const { session: resolved } = await requireEvidenceConnection(ctx, args);
    const session = resolved!;
    if (session.state !== "authorized" || session.expiresAt <= Date.now() || session.multipartUploadId
      || (args.imageOnly && !isRenderedEvidenceImage(session.declaredContentType)) || session.relayTokenHash !== args.relayTokenHash || (session.putState ?? "awaiting") !== "awaiting") throw new Error("Upload authorization not found.");
    await ctx.db.patch(session._id, { relayTokenHash: args.nextTokenHash, putState: "delegated" });
  },
});

/** Acknowledge only the claimed transfer, without changing session expiry or cleanup. */
export const settleEvidencePut = internalMutation({
  args: { uploadRef: v.string(), relayTokenHash: v.string(), partNumber: v.optional(v.number()), succeeded: v.boolean(), uncertain: v.boolean(), bytesReceived: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { session: resolved } = await requireEvidenceConnection(ctx, args);
    const session = resolved!;
    if (session.state !== "authorized" || session.relayTokenHash !== args.relayTokenHash) throw new Error("Upload authorization not found.");
    const bytesReceived = Math.max(session.bytesReceived ?? 0, args.bytesReceived ?? 0);
    if (args.partNumber !== undefined) {
      if (!session.activeParts?.includes(args.partNumber)) return;
      await ctx.db.patch(session._id, { bytesReceived, activeParts: session.activeParts.filter(p => p !== args.partNumber) });
    } else {
      if (session.putState !== "in_progress") return;
      await ctx.db.patch(session._id, {
        putState: args.succeeded ? "succeeded" : args.uncertain ? "failed" : "awaiting",
        putUncertain: args.uncertain,
        bytesReceived: args.succeeded ? session.declaredSizeBytes : bytesReceived,
      });
    }
  },
});

export const sessionForFinish = internalQuery({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    uploadRef: v.string(),
  },
  handler: async (ctx, args) => {
    const { session } = await requireEvidenceConnection(ctx, args);
    return session!;
  },
});

/** Atomically stop further PUTs and grant exactly one finalizer the session. */
export const claimSessionForFinish = internalMutation({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    uploadRef: v.string(),
    operationId: v.string(),
    personId: v.optional(v.string()),
    sourceId: v.optional(v.string()),
    additionalPersonIds: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const owner = args.principal.subject.trim();
    const { session: resolved, grant } = await requireEvidenceConnection(ctx, args);
    const session = resolved!;
    if ((args.personId !== undefined && args.personId !== String(session.personIds[0])) ||
      (args.sourceId !== undefined && args.sourceId !== String(session.sourceId ?? "")) ||
      (args.additionalPersonIds !== undefined && JSON.stringify([...new Set(args.additionalPersonIds)].sort()) !== JSON.stringify(session.personIds.slice(1).map(String).sort()))) {
      machineError("UPLOAD_TARGET_MISMATCH", "This upload belongs to a different target.", "Omit target fields or use those from the original session.");
    }
    if (session.operationId !== args.operationId) {
      machineError("OPERATION_CONFLICT", "Finish must use the same operation ID as begin.", "Retry with the operation ID returned in the begin response.");
    }
    if (session.state === "ready" && session.mediaId) return {
      ...session, replayed: true as const,
      autoAccepted: await canReadAutoAcceptedCopy(ctx, await ctx.db.get(session.mediaId), grant),
      stored: session.storedReceipt ?? mediaStorageReceipt(await ctx.db.get(session.mediaId)),
    };
    if (session.state === "uploaded") {
      machineError("UPLOAD_IN_PROGRESS", "This evidence upload is already being verified.", "Retry finish once with the same operation ID and uploadRef.");
    }
    if (session.state !== "authorized" || session.expiresAt <= Date.now()) {
      machineError("UPLOAD_EXPIRED", "That evidence upload is no longer active.", "Begin again with a new operation ID.");
    }
    if (session.closedReason || (session.failureCode && session.failureCode !== "retryable_finalize_failure")) {
      machineError("UPLOAD_EXPIRED", "That evidence upload is no longer active.", "Check upload status and start a new upload if needed.");
    }
    if ((session.activeParts?.length ?? 0) > 0 || (!session.multipartUploadId &&
      session.putState !== "succeeded" && (session.uploadTransport !== undefined || session.putState !== undefined))) {
      machineError("UPLOAD_INCOMPLETE", "The upload has not completed.", "Finish transferring the file before calling finish.");
    }
    if (session.multipartUploadId) {
      const stored = new Set((session.parts ?? []).map((part) => part.partNumber));
      const missing = evidenceUploadParts(session.declaredSizeBytes, session.partSizeBytes)
        .filter((part) => !stored.has(part.partNumber))
        .map((part) => part.partNumber);
      if (missing.length > 0) {
        machineError(
          "UPLOAD_INCOMPLETE",
          `Parts ${missing.slice(0, 20).join(", ")}${missing.length > 20 ? " and more" : ""} have not arrived yet.`,
          "PUT each missing part to its URL from the begin response, then call finish again with the same operation ID.",
        );
      }
    }
    // Finishing owns a bounded lease. Cleanup cannot release a live finalizer.
    const expiresAt=Math.max(session.expiresAt,Date.now()+10*60_000);
    await ctx.db.patch(session._id, { state: "uploaded",expiresAt });
    const reservation=await ctx.db.query("uploadReservations").withIndex("by_owner_operation",q=>q.eq("ownerId",owner).eq("operationId",session.operationId)).unique();
    if(reservation)await ctx.db.patch(reservation._id,{expiresAt});
    await ctx.scheduler.runAt(expiresAt+5*60_000,internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload,{uploadRef:session.ref});
    return { ...session, state: "uploaded" as const, expiresAt,replayed: false as const };
  },
});

export const commitMcpEvidenceUpload = internalMutation({
  args: {
    principal: principalValidator,
    grantId: v.optional(v.string()),
    uploadRef: v.string(),
    original: exactObjectValidator,
    pool: v.optional(poolUploadValidator),
    recheckPool: v.optional(v.literal(true)),
    // Display copies exist only for JPEG, PNG and WebP. PDFs, TIFF scans,
    // HEIC photos, audio and text are kept as the exact original alone.
    tiny: v.optional(exactObjectValidator),
    medium: v.optional(exactObjectValidator),
    large: v.optional(exactObjectValidator),
    metadataProposal: metadataProposalValidator,
    decodedText: v.optional(v.object({ text: v.string(), truncated: v.boolean() })),
  },
  handler: async (ctx, args) => {
    try {
    const owner = args.principal.subject.trim();
    const { session: resolved, grant } = await requireEvidenceConnection(ctx, args);
    const session = resolved!;
    if (session.state === "ready" && session.mediaId) {
      const media = await ctx.db.get(session.mediaId);
      return { replayed: true as const, mediaId: session.mediaId, original: media?.b2Original,
        autoAccepted: await canReadAutoAcceptedCopy(ctx, media, grant), storage: await summaryFor(ctx, owner),
        stored: session.storedReceipt ?? (media ? mediaStorageReceipt(media) : undefined),
        sourceContentId: session.sourceContentId, textTruncated: session.textTruncated, reusedAttachment: session.reusedAttachment };
    }
    if (session.state !== "uploaded" || session.expiresAt <= Date.now()) {
      machineError("UPLOAD_EXPIRED", "That evidence upload is no longer active.", "Begin again with a new operation ID.");
    }
    for (const pid of session.personIds) {
      await ownedPerson(ctx, owner, String(pid));
    }

    const now = Date.now();
    const rendered = isRenderedEvidenceImage(session.declaredContentType);
    const external = session.resolvedStorageMode === "external_original";
    if (args.original.objectKey !== session.objectKey || args.original.sha256 !== session.expectedSha256 ||
        args.original.sizeBytes !== session.declaredSizeBytes || args.original.contentType !== session.declaredContentType) {
      machineError("VALIDATION_ERROR", "The verified file does not match the upload.", "Retry with the original upload.");
    }
    if (isPulled(session.uploadTransport)) {
      const existing = await scopedPullMatch(ctx, grant, exactVaultOriginals(ctx, owner, args.original),
        args.original, session.personIds, session.sourceId);
      if (existing) {
        const people = [...new Set([...existing.personIds, ...session.personIds])];
        if (people.length !== existing.personIds.length) await ctx.db.patch(existing._id, { personIds: people, updatedAt: now });
        const stored = storageReceipt(0, 0);
        await ctx.db.patch(session._id, {
          state: "ready", mediaId: existing._id, reusedAttachment: true, finalizedAt: now,
          storedReceipt: stored, stagedOriginalVersionId: args.original.versionId,
        });
        await releaseOperation(ctx, owner, session.operationId);
        for (const copy of [args.tiny, args.medium]) {
          if (copy) await queueUnbilledObject(ctx, owner, copy);
        }
        return {
          replayed: false as const, mediaId: existing._id, reusedAttachment: true as const,
          autoAccepted: await canReadAutoAcceptedCopy(ctx, existing, grant),
          stored, stagedOriginalVersionId: args.original.versionId, storage: await summaryFor(ctx, owner),
        };
      }
    }
    const needs = { needsOriginal: !external, needsRenditions: rendered };
    if (args.recheckPool && !args.pool) {
      // This transaction also commits the media row. If two first uploads
      // verified simultaneously, the second commit sees the first ready row.
      const candidate = await poolCandidate(ctx, {
        sha256: args.original.sha256, sizeBytes: args.original.sizeBytes, contentType: args.original.contentType,
        vaultOwnerId: owner, ...needs,
      });
      if (candidate.kind !== "unique") return { retryPool: candidate };
    }
    const pool = args.pool ? await preparePoolCommit(ctx, owner, args.original, needs, args.pool) : null;
    if (args.pool && !pool) return { poolUnavailable: true as const };
    const tiny = pool?.b2Renditions?.tiny ?? args.tiny;
    const medium = pool?.b2Renditions?.medium ?? args.medium;
    if (rendered ? (!tiny || !medium) : (tiny || medium || args.large)) {
      machineError("VALIDATION_ERROR", "Rendered images need tiny and medium viewing copies.", "Retry finish with the same operation ID.");
    }
    const contentType = args.original.contentType.toLowerCase();
    const isText = contentType === "text/plain" || contentType === "text/markdown";
    await assertFileSize(ctx, owner, rendered ? "image" : "original", args.original.sizeBytes);
    if (normalizeAudioMime(contentType)) await assertFileSize(ctx, owner, session.audioKind ?? "audio", args.original.sizeBytes);
    const viewingCopyBytes = [tiny, medium, args.large].reduce((n, r) => n + (r?.sizeBytes ?? 0), 0);
    await commitOperation(ctx, owner, session.operationId, external ? 0 : args.original.sizeBytes, viewingCopyBytes);
    if (viewingCopyBytes) await addCopies(ctx, owner, viewingCopyBytes);
    const sharedPoolBlobId = pool ? await publishPool(ctx, args.original, pool) : undefined;
    const mediaId = await ctx.db.insert("media", {
      ...newEvidenceFields(session, now),
      mimeType: contentType,
      sizeBytes: args.original.sizeBytes,
      renditionState: rendered ? "ready" : undefined,
      uploadSessionRef: session.ref,
      sharedPoolBlobId,
      b2Original: external ? undefined : pool?.b2Original ?? args.original,
      externalOriginal: external ? externalManifest(session, "server_verified", args.original.verifiedAt, args.original) : undefined,
      b2Renditions: rendered ? { tiny: tiny!, medium: medium!, large: args.large } : undefined,
      metadataProposal: args.metadataProposal,
    });
    if (pool && rendered) {
      for (const [slot, copy] of [["tiny", args.tiny], ["medium", args.medium]] as const) {
        if (copy && copy.bucketName === args.original.bucketName && copy.bucketClass === "private" &&
            copy.objectKey === session.objectKey.replace(/original$/, slot)) {
          await queueUnbilledObject(ctx, owner, copy);
        }
      }
    }
    let sourceContentId: Id<"sourceContents"> | undefined;
    const text = args.decodedText?.text;
    if (isText && session.sourceId && text?.trim()) {
      if (text.length > FAMILY_HISTORY_MCP_LIMITS.sourceContentText) throw new Error("Evidence text exceeds the source content limit.");
      const source = await ctx.db.get(session.sourceId);
      if (source?.vaultOwnerId === owner && source.archivedAt === undefined) {
        const importKey = `media-text:${session.ref}`;
        const existing = await ctx.db.query("sourceContents").withIndex("by_source_import_key",
          q => q.eq("sourceId", source._id).eq("importKey", importKey)).unique();
        sourceContentId = existing?.vaultOwnerId === owner ? existing._id : await ctx.db.insert("sourceContents", {
          vaultOwnerId: owner, sourceId: source._id, fromMediaId: mediaId, kind: "transcription",
          text, madeBy: { kind: "chosen_ai" }, importKey,
          creationProvenance: {
            actorKind: "chosen_ai", actorId: args.principal.clientId, method: "mcp",
            evidenceStatus: "source_linked", operationId: session.operationId, recordedAt: now,
          },
          createdAt: now,
        });
      }
    }
    const textTruncated = sourceContentId && args.decodedText?.truncated ? true as const : undefined;
    const autoAccepted = await decideUploadedEvidence(ctx, mediaId, session);
    const stagedOriginalVersionId = external || sharedPoolBlobId ? args.original.versionId : undefined;
    const stored = storageReceipt(external ? 0 : args.original.sizeBytes, viewingCopyBytes, external ? args.original.sizeBytes : 0);
    await ctx.db.patch(session._id, { state: "ready", mediaId, finalizedAt: now, sourceContentId, textTruncated, stagedOriginalVersionId, storedReceipt: stored });
    if (stagedOriginalVersionId) await ctx.scheduler.runAfter(5 * 60_000, internal.mediaEvidenceStorage.cleanupMcpEvidenceUpload, { uploadRef: session.ref });
    return { replayed: false as const, mediaId, autoAccepted, original: args.original, sourceContentId, textTruncated, stagedOriginalVersionId,
      stored,
      storage: await summaryFor(ctx, owner) };
    } catch(error) {const refusal=uploadRefusalOf(error);if(refusal)return {refusal};throw error;}
  },
});

export const markUploadFailed = internalMutation({
  args: {
    vaultOwnerId: v.string(), uploadRef: v.string(), failureCode: v.string(),
    unattachedCopies: v.optional(v.array(exactObjectValidator)),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("mediaUploadSessions")
      .withIndex("by_owner_ref", (q) => q.eq("vaultOwnerId", args.vaultOwnerId).eq("ref", args.uploadRef))
      .first();
    if (!session || session.state === "ready") return;
    for (const object of args.unattachedCopies ?? []) await queueUnbilledObject(ctx, session.vaultOwnerId, object);
    if(args.failureCode==="expired_cleanup_complete") {
      await releaseOperation(ctx,session.vaultOwnerId,session.operationId);
      await removeStoredBytes(ctx,session.vaultOwnerId,session.orphanedBytes ?? 0);
    }
    await ctx.db.patch(session._id, {
      // A failure remains pending physical cleanup; close and release atomically on confirmation.
      ...(args.failureCode==="expired_cleanup_complete"?{state:session.failureCode?"failed" as const:"expired" as const}:{}),
      failedAt:Date.now(),failureCode:args.failureCode==="expired_cleanup_complete"?session.failureCode ?? "upload_expired":args.failureCode,
      orphanedBytes:args.failureCode==="expired_cleanup_complete"?0:session.orphanedBytes,
    });
  },
});

export const releaseUploadForRetry = internalMutation({
  args: { vaultOwnerId: v.string(), uploadRef: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("mediaUploadSessions")
      .withIndex("by_owner_ref", (q) => q.eq("vaultOwnerId", args.vaultOwnerId).eq("ref", args.uploadRef))
      .first();
    if (!session || session.state !== "uploaded" || session.expiresAt <= Date.now()) return;
    await ctx.db.patch(session._id, {
      state: "authorized",
      failureCode: "retryable_finalize_failure",
    });
  },
});

export const sessionForCleanup = internalQuery({
  args: { uploadRef: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("mediaUploadSessions")
      .withIndex("by_ref", (q) => q.eq("ref", args.uploadRef))
      .first();
    if (!session) return null;
    const media = session.mediaId ? await ctx.db.get(session.mediaId) : null;
    // A successful upload may have been archived or replaced since it was
    // committed. Its exact versions can still be referenced by link rows.
    const history = media?.replacedB2Files ?? [];
    const owned = (object: Doc<"media">["b2Original"]) => object?.objectKey.startsWith(session.objectKey.replace(/original$/, ""));
    const manifests = {
      original: owned(media?.b2Original) ? media?.b2Original : undefined,
      ...Object.fromEntries(Object.entries(media?.b2Renditions ?? {}).filter(([, object]) => owned(object))),
    };
    return { session, protectedHistory: history.some(file => owned(file.original) || Object.values(file.renditions ?? {}).some(owned)),
      manifests: Object.values(manifests).some(Boolean) ? manifests : null };

  },
});

export const mediaUploadRef = internalQuery({
  args: { vaultOwnerId: v.string(), mediaId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("media", args.mediaId);
    const media = id ? await ctx.db.get(id) : null;
    if (!media || !matchesVaultOwner(media.vaultOwnerId, args.vaultOwnerId) || !media.uploadSessionRef) return null;
    return { uploadRef: media.uploadSessionRef };
  },
});

/** Durable accounting for exact copies whose provider deletion failed. */
export const recordOrphanedCopies=internalMutation({args:{uploadRef:v.string(),bytes:v.number()},handler:async(ctx,args)=>{
 const session=await ctx.db.query("mediaUploadSessions").withIndex("by_ref",q=>q.eq("ref",args.uploadRef)).unique();
 if(!session||args.bytes<=0)return;
 await addCopies(ctx,session.vaultOwnerId,args.bytes);
 await ctx.db.patch(session._id,{orphanedBytes:(session.orphanedBytes ?? 0)+args.bytes});
}});
export const clearOrphanedCopies=internalMutation({args:{uploadRef:v.string()},handler:async(ctx,args)=>{
 const session=await ctx.db.query("mediaUploadSessions").withIndex("by_ref",q=>q.eq("ref",args.uploadRef)).unique();
 if(!session)return;
 await removeStoredBytes(ctx,session.vaultOwnerId,session.orphanedBytes ?? 0);
 await ctx.db.patch(session._id,{orphanedBytes:0});
}});

export const clearStagedOriginal = internalMutation({
  args: { uploadRef: v.string(), versionId: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db.query("mediaUploadSessions").withIndex("by_ref", q => q.eq("ref", args.uploadRef)).unique();
    if (session?.stagedOriginalVersionId === args.versionId) {
      await ctx.db.patch(session._id, { stagedOriginalVersionId: undefined });
    }
  },
});

type EvidenceIntake = Pick<Doc<"mediaUploadSessions">, "vaultOwnerId" | "title" | "description" | "personIds" |
  "sourceId" | "declaredContentType" | "declaredSizeBytes" | "confidenceScore" | "confidenceBasis" |
  "grantId" | "operationId" | "clientId" | "uploadTransport" | "uploadClient">;

function newEvidenceFields(session: EvidenceIntake, now: number) {
  const contentType = session.declaredContentType;
  return {
    vaultOwnerId: session.vaultOwnerId,
    type: contentType.startsWith("audio/") ? "audio" as const :
      contentType === "application/pdf" || contentType.startsWith("text/") ? "document" as const :
        contentType === "image/tiff" ? "scan" as const : "photo" as const,
    ...confidenceDetails(session),
    title: session.title, description: session.description, personIds: session.personIds, sourceId: session.sourceId,
    mimeType: contentType, sizeBytes: session.declaredSizeBytes, mediaState: "ready" as const,
    uploadTransport: session.uploadTransport, uploadClient: session.uploadClient,
    recordedVia: { actorKind: "chosen_ai" as const, clientName: session.clientId, grantId: session.grantId },
    privacyLevel: "private" as const, reviewStatus: "unreviewed" as const, rightsStatus: "unknown" as const, aiUseAllowed: false,
    privacyReviewNote: "A chosen AI added this evidence. Review its source, rights, people, and metadata before allowing later AI use.",
    createdAt: now, updatedAt: now,
  };
}

function externalManifest(
  session: Pick<Doc<"mediaUploadSessions">, "expectedSha256" | "declaredSizeBytes" | "declaredContentType" |
    "externalLocationKind" | "externalOriginalUrl" | "externalLocalHint">,
  checksumSource: "client_declared" | "server_verified",
  verifiedAt: string,
  dimensions?: { width?: number; height?: number },
): NonNullable<Doc<"media">["externalOriginal"]> {
  return {
    locationKind: session.externalLocationKind ?? "other",
    canonicalUrl: session.externalOriginalUrl, localHint: session.externalLocalHint,
    sha256: session.expectedSha256, sizeBytes: session.declaredSizeBytes, contentType: session.declaredContentType,
    width: dimensions?.width, height: dimensions?.height, checksumSource, verifiedAt,
  };
}

async function decideUploadedEvidence(ctx: MutationCtx, mediaId: Id<"media">, session: EvidenceIntake) {
  const media = (await ctx.db.get(mediaId))!;
  const owner = session.vaultOwnerId;
  const evidence = await mediaAcceptanceEvidence(ctx, owner, media);
  const verdict = evaluateAutoAccept({
    kind: "media", confidenceScore: session.confidenceScore, hasLinkedEvidence: evidence.evidenceIds.length > 0,
    livingOrUnknown: evidence.livingOrUnknown, privacyRisk: evidence.privacyRisk,
  });
  if (verdict.accepted) await ctx.db.patch(mediaId, {
    reviewStatus: "ai_accepted",
    privacyLevel: "family_review",
    privacyReviewNote: "Automatic read-back is limited to cleaned images and the connection that uploaded this evidence.",
  });
  await recordEvidenceDecision(ctx, owner, "media", mediaId, verdict.accepted ? "supported" : verdict.reason, {
    evidenceIds: evidence.evidenceIds, record: media,
    actor: { grantId: session.grantId, operationId: session.operationId, clientId: session.clientId },
  });
  return verdict.accepted;
}

/** A relay can only reclaim versions no media row pins, including retained history. */
export const hasProtectedObjectVersion = internalQuery({
  args: { bucketName: v.string(), objectKey: v.string(), versionId: v.optional(v.string()), exceptVersion: v.optional(v.string()) },
  handler: async (ctx, { bucketName, objectKey, versionId, exceptVersion }): Promise<boolean> => {
    if (exceptVersion !== undefined) {
      const [earlier, later] = await Promise.all([
        ctx.db.query("mediaObjectRefs").withIndex("by_object_version", q =>
          q.eq("bucketName", bucketName).eq("objectKey", objectKey).lt("versionId", exceptVersion)).first(),
        ctx.db.query("mediaObjectRefs").withIndex("by_object_version", q =>
          q.eq("bucketName", bucketName).eq("objectKey", objectKey).gt("versionId", exceptVersion)).first(),
      ]);
      return Boolean(earlier || later);
    }
    return Boolean(await ctx.db.query("mediaObjectRefs").withIndex("by_object_version", q => {
      const range = q.eq("bucketName", bucketName).eq("objectKey", objectKey);
      return versionId === undefined ? range : range.eq("versionId", versionId);
    }).first());
  },
});

async function uploadBatch(ctx: QueryCtx | MutationCtx, owner: string, ref: string) {
  return ctx.db.query("mcpEvidenceUploadBatches").withIndex("by_owner_ref", q =>
    q.eq("owner", owner).eq("ref", ref)).unique();
}

async function uploadControlGrant(ctx: QueryCtx | MutationCtx, args: { principal: EvidenceConnectionPrincipal; grantId?: string }) {
  return (await assertGrantPermits(ctx, {
    owner: args.principal.subject.trim(), principal: args.principal, grantId: args.grantId,
    toolName: "family_history_evidence_upload_control", input: {},
  }))!;
}

export const registerEvidenceUploadBatch = internalMutation({
  args: {
    principal: principalValidator, grantId: v.optional(v.string()), batchRef: v.string(),
    requestHash: v.string(), expected: v.number(),
  },
  handler: async (ctx, args) => {
    const grant = await uploadControlGrant(ctx, args);
    const owner = grant.vaultOwnerId;
    const prior = await uploadBatch(ctx, owner, args.batchRef);
    if (prior) {
      if (prior.grantId !== grant._id) machineError("NOT_FOUND", "The evidence batch was not found.", "Use the original connection.");
      if (prior.requestHash !== args.requestHash) machineError("OPERATION_CONFLICT", "The batch describes different uploads.", "Retry the original ordered items.");
      if (prior.closedAt !== undefined) machineError("UPLOAD_BATCH_CLOSED", "The evidence batch is closed.", "Check status or start a new batch.");
      return;
    }
    await ctx.db.insert("mcpEvidenceUploadBatches", {
      owner, grantId: grant._id, ref: args.batchRef, requestHash: args.requestHash, expected: args.expected,
    });
  },
});

function uploadStatus(session: Doc<"mediaUploadSessions">) {
  const bytesReceived = evidenceBytesReceived(session);
  const parts = session.multipartUploadId ? evidenceUploadParts(session.declaredSizeBytes, session.partSizeBytes) : [];
  const missingParts = parts.filter(expected => !session.parts?.some(stored =>
    stored.partNumber === expected.partNumber && stored.sizeBytes === expected.sizeBytes && !!stored.etag &&
    /^[a-f0-9]{64}$/.test(stored.sha256))).map(part => part.partNumber);
  let state: string;
  if (session.state === "ready") state = session.registeredExternal ? "registered_external" : session.reusedAttachment ? "deduplicated" : "committed";
  else if (session.closedReason) state = session.closedReason;
  else if (session.state === "failed" || (session.failureCode && session.failureCode !== "retryable_finalize_failure" && session.failureCode !== "upload_expired")) state = "failed";
  else if (session.state === "expired" || session.expiresAt <= Date.now()) state = "expired";
  else if (session.state === "uploaded") state = "verifying";
  else if (!session.activeParts?.length &&
    (session.putState === "succeeded" || (parts.length > 0 && missingParts.length === 0))) state = "put_received_awaiting_finish";
  else if (session.putUncertain) state = "transfer_uncertain";
  else if (bytesReceived || session.activeParts?.length || session.putState === "in_progress" || session.putState === "delegated") state = "receiving";
  else state = "awaiting_bytes";
  return {
    uploadRef: session.ref, operationId: session.operationId, state, bytesReceived,
    expectedBytes: session.declaredSizeBytes, expiresAt: session.expiresAt,
    ...(parts.length > 0 ? { missingParts } : {}),
    ...(session.mediaId ? { mediaId: String(session.mediaId) } : {}),
  };
}

export const controlEvidenceUploads = internalMutation({
  args: {
    principal: principalValidator, grantId: v.optional(v.string()),
    action: v.union(v.literal("upload_status"), v.literal("cancel_upload"), v.literal("cancel_batch"), v.literal("close_batch")),
    uploadRef: v.optional(v.string()), batchRef: v.optional(v.string()), cancelUnfinished: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const grant = await uploadControlGrant(ctx, args);
    const owner = grant.vaultOwnerId;
    const cancel = args.action === "cancel_upload" || args.action === "cancel_batch" ||
      (args.action === "close_batch" && args.cancelUnfinished === true);
    if (args.uploadRef) {
      const { session } = await requireEvidenceConnection(ctx, { ...args, uploadRef: args.uploadRef });
      if (cancel) await closeUpload(ctx, session!, "canceled");
      const current = (await ctx.db.get(session!._id))!;
      const status = uploadStatus(current);
      if (args.action === "close_batch") {
        return summarizeBatch([status], { uploadRef: args.uploadRef, admissionClosed: true });
      }
      return status;
    }
    const batch = args.batchRef ? await uploadBatch(ctx, owner, args.batchRef) : null;
    if (!batch || batch.grantId !== grant._id) machineError("NOT_FOUND", "The evidence batch was not found.", "Use batchRef from begin with the original connection.");
    const close = args.action === "close_batch" || args.action === "cancel_batch";
    if (close && batch.closedAt === undefined) await ctx.db.patch(batch._id, { closedAt: Date.now() });
    const lanes = [];
    for (let index = 0; index < batch.expected; index++) {
      const operationId = `${batch.ref}:${index}`;
      const session = await ctx.db.query("mediaUploadSessions").withIndex("by_owner_operation", q =>
        q.eq("vaultOwnerId", owner).eq("operationId", operationId)).unique();
      if (session?.grantId === grant._id && session.batchRef === batch.ref) {
        try {
          await requireEvidenceConnection(ctx, { principal: args.principal, grantId: args.grantId, uploadRef: session.ref });
        } catch (error) {
          if (!String(error).includes("MCP_FAMILY_HISTORY_ERROR:")) throw error;
          lanes.push({ index, state: "unavailable" });
          continue;
        }
        if (cancel) await closeUpload(ctx, session, "canceled");
        lanes.push({ index, ...uploadStatus((await ctx.db.get(session._id))!) });
        continue;
      }
      const receipt = await dedupReceipt(ctx, owner, operationId);
      const row = receipt?.grantId === grant._id && receipt.batchRef === batch.ref ? await ctx.db.get(receipt.mediaId) : null;
      if (row && row.archivedAt === undefined && row.vaultOwnerId === owner &&
        row.personIds.every(id => personWithinGrantBoundary(grant.boundary, id)) &&
        receipt!.linkedPersonIds.every(id => row.personIds.includes(id))) {
        lanes.push({ index, operationId, state: "deduplicated", mediaId: String(row._id), bytesReceived: 0 });
      } else {
        lanes.push({ index, state: session?.batchRef === batch.ref || receipt?.batchRef === batch.ref ? "unavailable" : "not_started" });
      }
    }
    return summarizeBatch(lanes, { batchRef: batch.ref, admissionClosed: close || batch.closedAt !== undefined });
  },
});

function summarizeBatch<T extends { state: string; bytesReceived?: number }>(items: T[], reference: { uploadRef?: string; batchRef?: string; admissionClosed: boolean }) {
  const count = (state: string) => items.filter(item => item.state === state).length;
  const counts = {
    expected: items.length, received: items.filter(item => (item.bytesReceived ?? 0) > 0 &&
      ["put_received_awaiting_finish", "verifying", "committed"].includes(item.state)).length,
    committed: count("committed"), reused: count("deduplicated"), registeredExternal: count("registered_external"),
    canceled: count("canceled"), superseded: count("superseded"), expired: count("expired"),
    failed: count("failed"), unavailable: count("unavailable"), notStarted: count("not_started"),
    unfinished: items.filter(item => ["awaiting_bytes", "receiving", "transfer_uncertain", "put_received_awaiting_finish", "verifying"].includes(item.state)).length,
  };
  return { ...reference, items, counts };
}

export const evidenceAttachReadBack = internalQuery({
  args: {
    principal: principalValidator, grantId: v.optional(v.string()), operationId: v.string(), mediaId: v.string(),
    expectedSha256: v.optional(v.string()), sourceId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const grant = await uploadControlGrant(ctx, args);
    const owner = grant.vaultOwnerId;
    const receipt = await dedupReceipt(ctx, owner, args.operationId);
    const session = await ctx.db.query("mediaUploadSessions").withIndex("by_owner_operation", q =>
      q.eq("vaultOwnerId", owner).eq("operationId", args.operationId)).unique();
    const link = session?.grantId === grant._id && session.state === "ready" ? session :
      receipt?.grantId === grant._id ? receipt : null;
    const row = link?.mediaId && String(link.mediaId) === args.mediaId ? await ctx.db.get(link.mediaId) : null;
    if (!row || row.vaultOwnerId !== owner || row.archivedAt !== undefined || row.mediaState !== "ready" ||
      !row.personIds.every(id => personWithinGrantBoundary(grant.boundary, id))) return { verified: false as const };
    const personIds = session?.personIds ?? receipt!.linkedPersonIds;
    const expectedSource = session?.sourceId ?? receipt?.evidenceSourceId ?? args.sourceId;
    if (!personIds.every(id => row.personIds.includes(id)) ||
      (expectedSource && String(row.sourceId) !== expectedSource)) return { verified: false as const };
    for (const id of personIds) await ownedPerson(ctx, owner, id);
    if (row.sourceId) await ownedSource(ctx, owner, row.sourceId);
    const original = row.b2Original ?? row.externalOriginal;
    const originalVerified = !!row.b2Original || row.externalOriginal?.checksumSource === "server_verified";
    const expectedSha256 = session?.expectedSha256 ?? receipt?.expectedOriginalSha256 ?? args.expectedSha256;
    if (!original || !expectedSha256 || original.sha256 !== expectedSha256 ||
      (session && (original.sizeBytes !== session.declaredSizeBytes || original.contentType !== session.declaredContentType))) {
      return { verified: false as const };
    }
    return {
      verified: true as const, mediaId: String(row._id), personIds,
      sourceId: expectedSource, original: {
        verified: originalVerified, retained: !!row.b2Original,
        sha256: originalVerified ? original.sha256 : undefined, sizeBytes: original.sizeBytes, contentType: original.contentType,
      },
      renditionState: row.renditionState ?? null,
      reviewStatus: row.reviewStatus ?? null,
    };
  },
});
