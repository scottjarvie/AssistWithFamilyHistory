import {
  proposedRelationshipPage,
  recordOwnerRelationshipPromotion,
  RELATIONSHIP_PROMOTION_PAGE_SIZE,
  reviewProposedRelationship,
  undoOwnerRelationshipPromotion,
} from "./lib/evidenceDecisions";
import { evidenceDecisionPage, resolveEvidenceDecision as resolveDecision, undoEvidenceAcceptance } from "./lib/evidenceDecisionQueue";
import { mutation as evidenceMutation } from "./searchServer";
import {queueIdentity,suggestionWithinPeople} from "../lib/queue/identity";
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { action, internalAction, internalMutation, internalQuery, mutation } from "./_generated/server";
import { api, internal } from "./_generated/api";
import {
  requireWebsitePerson,
  authorizeTenantAction,
  authorizeTenantMutation as authorizeTenantMutationBase,
  type TenantAccessDecision,
} from "./access";
import { matchesVaultOwner } from "./vaultCore";
import { applyQueuePulseTransition } from "./queuePulseProjection";
import { assertGrantPermits } from "./mcpGrants";
import { hashMcpInput } from "../lib/mcp/contract";
import { queueScopesForGrant } from "../lib/mcp/authorize";
import { effectiveScopes } from "../lib/mcp/grantDefaults";
import {
  QUEUE_LIMITS,
  assertCommandAllowed,
  assertLeaseDuration,
  assertVersion,
  leaseExpiresAtForActor,
  nextStateForFailure,
  normalizeOptionalText,
  normalizeRequiredText,
  queueExpiryDeadline,
  queueExpiryTransition,
  summarizeDirective,
  type QueueActorKind,
  type QueueCommand,
  type QueueExpiryTransition,
} from "../lib/queue/contract";
import {
  authorizeQueueAgentTool,
  type QueueAgentToolName,
  type VerifiedQueuePrincipal,
} from "../lib/queue/agentTools";

/**
 * How a lapsed handoff reads once its expiry lands. AI reads show this and
 * schedule the expiry instead of writing it, so a read never takes the item lock.
 */
function asExpired<T extends object>(item: T, transition: QueueExpiryTransition, now: number): T {
  return {
    ...item,
    state: transition.state,
    needsInput: { question: transition.requiredAction, raisedAt: now, actorId: "queue-expiry" },
    condition: transition.condition,
    requiredAction: transition.requiredAction,
    activeActorKind: undefined,
    activeActorId: undefined,
    activeCredentialId: undefined,
    leaseExpiresAt: undefined,
    nextStep: undefined,
  };
}

const queueStateValidator = v.union(
  v.literal("needs_you"),
  v.literal("working"),
  v.literal("waiting_for_your_ai"),
  v.literal("done"),
);

const queuePriorityValidator = v.union(v.literal("high"), v.literal("normal"), v.literal("low"));

const contextValidator = v.union(
  v.object({ kind: v.literal("person"), refId: v.id("persons") }),
  v.object({ kind: v.literal("relationship"), refId: v.id("relationships") }),
  v.object({ kind: v.literal("place"), refId: v.id("places") }),
  v.object({ kind: v.literal("event"), refId: v.id("events") }),
  v.object({ kind: v.literal("source"), refId: v.id("sources") }),
  v.object({ kind: v.literal("citation"), refId: v.id("citations") }),
  v.object({ kind: v.literal("media"), refId: v.id("media") }),
  v.object({ kind: v.literal("context_item"), refId: v.id("contextItems") }),
  v.object({ kind: v.literal("research_task"), refId: v.id("researchTasks") }),
  v.object({ kind: v.literal("research_check"), refId: v.id("researchChecks") }),
  v.object({ kind: v.literal("story"), refId: v.id("stories") }),
  v.object({ kind: v.literal("import_run"), refId: v.id("importRuns") }),
  v.object({ kind: v.literal("provisional_relative"), refId: v.id("provisionalRelatives") }),
);

const principalValidator = v.object({
  ownerId: v.string(),
  actorId: v.string(),
  actorKind: v.union(v.literal("chosen_ai"), v.literal("first_party_ai")),
  scopes: v.array(v.string()),
  credentialId: v.string(),
});

type QueueItem = Doc<"queueItems">;
const queueContextTables={person:"persons",relationship:"relationships",place:"places",event:"events",source:"sources",citation:"citations",media:"media",context_item:"contextItems",research_task:"researchTasks",research_check:"researchChecks",story:"stories",import_run:"importRuns",provisional_relative:"provisionalRelatives"} as const;
async function queueForPerson(ctx: Pick<QueryCtx,"db">, item:QueueItem, includeTitle=true) {
 const projected=queueIdentity(item);
 if (!item.fromRecord) return projected;

 const table=queueContextTables[item.fromRecord.kind as keyof typeof queueContextTables];
 if(!table)return {...projected,fromRecord:undefined};
 const id=ctx.db.normalizeId(table,item.fromRecord.refId);
 const row=id?await ctx.db.get(id):null;
 if(!row || !("vaultOwnerId" in row) || !matchesVaultOwner(row.vaultOwnerId,item.vaultOwnerId)) return {...projected,fromRecord:undefined};
 if(!includeTitle)return projected; // Queue references never grant record-content reads.
 const data=row as unknown as {title?:string;label?:string;name?:string|{given?:string;surname?:string}};
 const name=typeof data.name==="string"?data.name:[data.name?.given,data.name?.surname].filter(Boolean).join(" ");
 return {...projected,fromRecordTitle:data.title||data.label||name||item.fromRecord.kind.replaceAll("_"," ")};
}
type QueueContext = QueueItem["context"][number];
type QueueExpiryReconciliation = { item: QueueItem | null; expired: boolean };

function assertQueueTenantAllowed(
  decision: TenantAccessDecision,
): asserts decision is TenantAccessDecision & { allowed: true } {
  if (!decision.allowed) {
    throw new Error(`Trust boundary denied: ${decision.reason ?? "missing_identity"}`);
  }
}

async function authorizeWebsitePersonTenantMutation(ctx:MutationCtx,functionName:string,suppliedOwner?:string|null){
 await requireWebsitePerson(ctx);return authorizeTenantMutationBase(ctx,functionName,suppliedOwner);
}

async function authorizeQueueTenantAction(
  ctx: ActionCtx,
  functionName: string,
  suppliedOwner?: string | null,
) {
  await requireWebsitePerson(ctx);
  const decision = await authorizeTenantAction(
    ctx,
    functionName,
    suppliedOwner,
    (entry) => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry),
  );
  assertQueueTenantAllowed(decision);
  return decision;
}

function actorForUser(owner: string): { kind: "user"; id: string } {
  return { kind: "user", id: owner };
}

function assertItemOwner(item: QueueItem | null, owner: string): asserts item is QueueItem {
  if (!item || !matchesVaultOwner(item.vaultOwnerId, owner)) throw new Error("Queue item not found");
}

function assertAgentAuthority(item: QueueItem, actor: { kind: QueueActorKind; id: string; credentialId?:string }, operation: "queue:read" | "queue:claim" | "queue:update" | "queue:complete") {
  if (item.archivedAt || item.suggestionStatus === "open") throw new Error("Unaccepted suggestions and archived items cannot be worked on");
  if (item.authority.actorKind !== actor.kind || item.authority.actorId !== actor.id) {
    throw new Error("This AI is not assigned to the Queue item");
  }
  if(operation!=="queue:claim"&&item.activeActorId){
    if(item.activeActorId!==actor.id||item.activeActorKind!==actor.kind)throw new Error("Another actor holds the Queue claim");
    if(item.activeCredentialId&&item.activeCredentialId!==actor.credentialId)throw new Error("Another AI connection holds the Queue claim");
    if(item.activeActorId==="oauth-chosen-ai"&&!item.activeCredentialId)throw new Error("Legacy claim ownership is ambiguous; let it expire or ask the person to release it");
  }
  if (!item.authority.operations.includes(operation)) {
    throw new Error(`Queue item authority does not include ${operation}`);
  }
}

/** Incremental person-private counters. Unknown historic totals never masquerade as zero. */
function contribution(item:QueueItem|null){
 const zero={suggestions:0,input:0,total:0,waiting:0,working:0,answered:0};
 if(!item)return zero;
 const current=queueIdentity(item),counts={...zero,total:1};
 if(item.archivedAt)return counts;
 counts.suggestions=item.suggestionStatus==="open"?1:0;
 counts.input=current.needsInput?1:0;
 if(item.suggestionStatus!=="open"){
  counts.waiting=current.state==="waiting_for_your_ai"?1:0;
  counts.working=current.state==="working"?1:0;
  counts.answered=current.state==="done"?1:0;
 }
 return counts;
}
async function ensureCounters(ctx:MutationCtx,owner:string){
 const existing=await ctx.db.query("queueCounters").withIndex("by_owner",q=>q.eq("vaultOwnerId",owner)).unique();
 if(existing)return existing;
 const historic=await ctx.db.query("queueItems").withIndex("by_owner",q=>q.eq("vaultOwnerId",owner)).first();
 const id=await ctx.db.insert("queueCounters",{vaultOwnerId:owner,openSuggestions:0,needsInput:0,totalRecords:0,waiting:0,working:0,answered:0,ready:!historic,updatedAt:Date.now()});
 return (await ctx.db.get(id))!;
}
/** Every Queue write path lands here with its real before/after rows. The pulse
 * projection folds in the same transaction; the legacy counter backfill opts out. */
async function updateCounters(ctx:MutationCtx,before:QueueItem|null,after:QueueItem|null,options:{pulse?:boolean}={}){
 const owner=(after??before)!.vaultOwnerId,counter=await ensureCounters(ctx,owner);
 if(options.pulse!==false)await applyQueuePulseTransition(ctx,owner,before,after);
 const previous=before?.counterIncluded?contribution(before):contribution(null),next=contribution(after);
 await ctx.db.patch(counter._id,{openSuggestions:counter.openSuggestions+next.suggestions-previous.suggestions,needsInput:counter.needsInput+next.input-previous.input,totalRecords:counter.totalRecords+next.total-previous.total,waiting:counter.waiting+next.waiting-previous.waiting,working:counter.working+next.working-previous.working,answered:counter.answered+next.answered-previous.answered,updatedAt:Date.now()});
 if(after&&!after.counterIncluded)await ctx.db.patch(after._id,{counterIncluded:true});
}

/** Shared by every deletion path, including marked acceptance cleanup. */
export async function removeQueueItemFromCounters(ctx:MutationCtx,item:QueueItem){
 await updateCounters(ctx,item,null);
}

async function validateContext(ctx: MutationCtx, owner: string, context: QueueContext[]) {
  if (context.length > QUEUE_LIMITS.contextRefs) {
    throw new Error(`Queue context is limited to ${QUEUE_LIMITS.contextRefs} references`);
  }
  const seen = new Set<string>();
  for (const ref of context) {
    const key = `${ref.kind}:${ref.refId}`;
    if (seen.has(key)) throw new Error("Queue context contains a duplicate reference");
    seen.add(key);
    const id=ctx.db.normalizeId(queueContextTables[ref.kind],ref.refId);
    if(!id)throw new Error("Queue context kind does not match its record table");
    const row = await ctx.db.get(id);
    if (!row || !("vaultOwnerId" in row) || !matchesVaultOwner(row.vaultOwnerId, owner)) {
      throw new Error("Queue context reference not found");
    }
  }
}

async function existingReceipt(
  ctx: MutationCtx,
  input: {
    owner: string;
    idempotencyKey: string;
    command: string;
    actor: { kind: QueueActorKind; id: string };
  },
) {
  const receipt = await ctx.db
    .query("queueCommandReceipts")
    .withIndex("by_owner_key", (q) =>
      q.eq("vaultOwnerId", input.owner).eq("idempotencyKey", input.idempotencyKey),
    )
    .unique();
  if (!receipt) return null;
  if (
    receipt.command !== input.command ||
    receipt.actorKind !== input.actor.kind ||
    receipt.actorId !== input.actor.id
  ) {
    throw new Error("Idempotency key was already used for a different Queue command or actor");
  }
  const item = await ctx.db.get(receipt.queueItemId);
  assertItemOwner(item, input.owner);
  return { item:await queueForPerson(ctx,item,input.actor.kind==="user"), deduplicated: true as const };
}

async function recordCommand(
  ctx: MutationCtx,
  input: {
    owner: string;
    idempotencyKey: string;
    command: string;
    actor: { kind: QueueActorKind; id: string };
    item: QueueItem;
    eventType: Doc<"queueActivity">["eventType"];
    fromState?: string;
    summary: string;
    detail?: string;
    now: number;
  },
) {
  await ctx.db.insert("queueActivity", {
    vaultOwnerId: input.owner,
    queueItemId: input.item._id,
    eventType: input.eventType,
    fromState: input.fromState,
    toState: input.item.state,
    actorKind: input.actor.kind,
    actorId: input.actor.id,
    summary: input.summary,
    detail: input.detail,
    commandId: input.idempotencyKey,
    itemVersion: input.item.version,
    createdAt: input.now,
  });
  await ctx.db.insert("queueCommandReceipts", {
    vaultOwnerId: input.owner,
    idempotencyKey: input.idempotencyKey,
    command: input.command,
    queueItemId: input.item._id,
    actorKind: input.actor.kind,
    actorId: input.actor.id,
    resultVersion: input.item.version,
    createdAt: input.now,
  });
}

function cleanIdempotencyKey(value: string): string {
  return normalizeRequiredText(value, "Idempotency key", 160);
}

function assertFutureHandoffExpiration(value: number | undefined, now: number): void {
  if (value !== undefined && value <= now) {
    throw new Error("handoffExpiresAt must be in the future");
  }
}

async function scheduleQueueExpiry(ctx: MutationCtx, item: QueueItem): Promise<void> {
  const expiresAt = queueExpiryDeadline(queueIdentity(item));
  if (expiresAt === undefined || expiresAt <= Date.now()) return;
  await ctx.scheduler.runAt(expiresAt, internal.queue.reconcileQueueItemExpiry, {
    vaultOwnerId: item.vaultOwnerId,
    queueItemId: item._id,
  });
}

async function runCommand(
  ctx: MutationCtx,
  input: {
    owner: string;
    itemId: Id<"queueItems">;
    expectedVersion: number;
    idempotencyKey: string;
    command: QueueCommand;
    actor: { kind: QueueActorKind; id: string };
    eventType: Doc<"queueActivity">["eventType"];
    summary: string;
    detail?: string;
    patch: (item: QueueItem, now: number) => Partial<QueueItem>;
  },
) {
  const idempotencyKey = cleanIdempotencyKey(input.idempotencyKey);
  const replay = await existingReceipt(ctx, { ...input, idempotencyKey });
  if (replay) return replay;

  const item = await ctx.db.get(input.itemId);
  assertItemOwner(item, input.owner);
  assertVersion(item, input.expectedVersion);
  const now = Date.now();
  const projected = queueIdentity(item);
  assertCommandAllowed(input.command, projected, input.actor, now);
  const patch=input.patch(projected,now);
  if(input.actor.kind!=="user"&&projected.needsInput&&((Object.prototype.hasOwnProperty.call(patch,"needsInput")&&!patch.needsInput)||patch.archivedAt!==undefined))throw new Error('MCP_FAMILY_HISTORY_ERROR:'+JSON.stringify({code:"FORBIDDEN",message:"Only the person can clear Needs your input",recovery:"Ask the person to answer or clear the flag."}));
  const fromState = item.state;
  await ctx.db.patch(item._id, {
    state: projected.state,
    needsInput: projected.needsInput,
    ...(input.actor.kind==="user"?{personActedAt:item.personActedAt??now}:{}),
    ...patch,
    version: item.version + 1,
    updatedAt: now,
  });
  const updated = await ctx.db.get(item._id);
  assertItemOwner(updated, input.owner);
  await updateCounters(ctx,item,updated);
  await recordCommand(ctx, {
    owner: input.owner,
    idempotencyKey,
    command: input.command,
    actor: input.actor,
    item: updated,
    eventType: input.eventType,
    fromState,
    summary: input.summary,
    detail: input.detail,
    now,
  });
  await scheduleQueueExpiry(ctx, updated);
  return { item: await queueForPerson(ctx,updated,input.actor.kind==="user"), deduplicated: false as const };
}

export const createQueueItem = mutation({
  args: {
    vaultOwnerId: v.string(),
    directive: v.string(),
    requestedOutcome: v.optional(v.string()),
    priority: v.optional(queuePriorityValidator),
    priorityReason: v.optional(v.string()),
    context: v.optional(v.array(contextValidator)),
    fromRecord: v.optional(contextValidator),
    chosenAiId: v.optional(v.string()),
    handoffExpiresAt: v.optional(v.number()),
    maxRetries: v.optional(v.number()),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.createQueueItem", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    const owner = decision.owner;
    const actor = actorForUser(owner);
    const idempotencyKey = cleanIdempotencyKey(args.idempotencyKey);
    const replay = await existingReceipt(ctx, { owner, idempotencyKey, command: "create", actor });
    if (replay) return replay;

    const directive = normalizeRequiredText(args.directive, "Directive", QUEUE_LIMITS.directive);
    const requestedOutcome = normalizeOptionalText(
      args.requestedOutcome,
      "Requested outcome",
      QUEUE_LIMITS.requestedOutcome,
    );
    const priorityReason = normalizeOptionalText(args.priorityReason, "Priority reason", 500);
    if (args.priority === "high" && !priorityReason) throw new Error("High priority requires a reason");
    const context = args.context ?? [];
    await validateContext(ctx, owner, context);
    if(args.fromRecord)await validateContext(ctx,owner,[args.fromRecord]);
    const chosenAiId = normalizeOptionalText(args.chosenAiId, "Chosen AI id", 160);
    const maxRetries = args.maxRetries ?? 3;
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > QUEUE_LIMITS.maxRetries) {
      throw new Error(`maxRetries must be between 0 and ${QUEUE_LIMITS.maxRetries}`);
    }
    const now = Date.now();
    assertFutureHandoffExpiration(args.handoffExpiresAt, now);
    await ensureCounters(ctx,owner);
    const queueItemId = await ctx.db.insert("queueItems", {
      vaultOwnerId: owner,
      directive,
      summary: summarizeDirective(directive),
      requestedOutcome,
      state: "waiting_for_your_ai",
      condition: chosenAiId ? "ready" : "disconnected",
      priority: args.priority ?? "normal",
      priorityReason,
      context,
      fromRecord:args.fromRecord,
      authority: {
        actorKind: "chosen_ai",
        actorId: chosenAiId ?? "unassigned",
        operations: ["queue:read", "queue:claim", "queue:update", "queue:complete"],
        scopeNote: "Queue continuity only; attached record references do not grant domain mutation authority.",
      },
      leftForActorKind: "chosen_ai",
      leftForActorId: chosenAiId,
      handoffExpiresAt: args.handoffExpiresAt,
      retryCount: 0,
      maxRetries,
      submittedAt: now,
      addedBy: "person",
      createdByActorKind: "user",
      createdByActorId: owner,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const item = await ctx.db.get(queueItemId);
    assertItemOwner(item, owner);
    await updateCounters(ctx,null,item);
    await recordCommand(ctx, {
      owner,
      idempotencyKey,
      command: "create",
      actor,
      item,
      eventType: "created",
      summary: chosenAiId ? "Directive left for the chosen AI." : "Directive saved; no AI is connected.",
      now,
    });
    await scheduleQueueExpiry(ctx, item);
    return { item, deduplicated: false as const };
  },
});

export const assignQueueItemToAi = mutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    chosenAiId: v.string(),
    handoffExpiresAt: v.optional(v.number()),
    expectedVersion: v.number(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.assignQueueItemToAi", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    const chosenAiId = normalizeRequiredText(args.chosenAiId, "Chosen AI id", 160);
    assertFutureHandoffExpiration(args.handoffExpiresAt, Date.now());
    return runCommand(ctx, {
      owner: decision.owner,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "assign",
      actor: actorForUser(decision.owner),
      eventType: "released",
      summary: "Queue handoff assigned to a chosen AI.",
      detail: chosenAiId,
      patch: (_current, now) => ({
        state: "waiting_for_your_ai",
        condition: "ready",
        authority: {
          actorKind: "chosen_ai",
          actorId: chosenAiId,
          operations: ["queue:read", "queue:claim", "queue:update", "queue:complete"],
          scopeNote: "Queue continuity only; attached record references do not grant domain mutation authority.",
        },
        leftForActorKind: "chosen_ai",
        leftForActorId: chosenAiId,
        activeActorKind: undefined,
        activeActorId: undefined,
        activeCredentialId:undefined,
        leaseExpiresAt: undefined,
        handoffExpiresAt: args.handoffExpiresAt,
        needsInput: _current.needsInput?.actorId==="queue-expiry"?undefined:_current.needsInput,
        requiredAction: _current.needsInput?.actorId==="queue-expiry"?undefined:_current.requiredAction,
        nextStep: undefined,
        failureCode: undefined,
        failureSummary: undefined,
        nextRetryAt: undefined,
        retryCount: 0,
        submittedAt: now,
      }),
    });
  },
});

export const claimQueueItemAsUser = mutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    leaseMs: v.number(),
    nextStep: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.claimQueueItemAsUser", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    assertLeaseDuration(args.leaseMs);
    const nextStep = normalizeRequiredText(args.nextStep, "Next step", QUEUE_LIMITS.nextStep);
    const actor = actorForUser(decision.owner);
    return runCommand(ctx, {
      owner: decision.owner,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "claim",
      actor,
      eventType: "claimed",
      summary: "User picked up the Queue directive.",
      detail: nextStep,
      patch: (_current, now) => ({
        state: "working",
        condition: "active",
        activeActorKind: "user",
        activeActorId: decision.owner,
        activeCredentialId:undefined,
        pickedUpAt: now,
        leaseExpiresAt: now + args.leaseMs,
        nextStep,
        requiredAction: undefined,
      }),
    });
  },
});

export const checkpointQueueItemAsUser = mutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    leaseMs: v.number(),
    nextStep: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.checkpointQueueItemAsUser", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    assertLeaseDuration(args.leaseMs);
    const nextStep = normalizeRequiredText(args.nextStep, "Next step", QUEUE_LIMITS.nextStep);
    return runCommand(ctx, {
      owner: decision.owner,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "checkpoint",
      actor: actorForUser(decision.owner),
      eventType: "checkpointed",
      summary: "User recorded the current Queue step.",
      detail: nextStep,
      patch: (_current, now) => ({ nextStep, leaseExpiresAt: now + args.leaseMs }),
    });
  },
});

export const completeQueueItemAsUser = mutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    resultSummary: v.string(),
    resultRefs: v.optional(v.array(v.string())),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.completeQueueItemAsUser", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    const resultSummary = normalizeRequiredText(args.resultSummary, "Result", QUEUE_LIMITS.resultSummary);
    const resultRefs = (args.resultRefs ?? []).map((ref) => normalizeRequiredText(ref, "Result reference", 500));
    if (resultRefs.length > QUEUE_LIMITS.resultRefs) {
      throw new Error(`Result references are limited to ${QUEUE_LIMITS.resultRefs}`);
    }
    return runCommand(ctx, {
      owner: decision.owner,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "complete",
      actor: actorForUser(decision.owner),
      eventType: "completed",
      summary: "User attached a result and completed the Queue handoff.",
      detail: resultSummary,
      patch: (_current, now) => ({
        state: "done",
        condition: "completed",
        resultSummary,
        resultRefs,
        completedAt: now,
        nextStep: undefined,
        requiredAction: undefined,
        activeActorKind: undefined,
        activeActorId: undefined,
        activeCredentialId:undefined,
        leaseExpiresAt: undefined,
        handoffExpiresAt: undefined,
      }),
    });
  },
});

const listQueueArgs = {
  vaultOwnerId: v.string(),
  state: v.optional(queueStateValidator),
  priority: v.optional(queuePriorityValidator),
  suggestions: v.optional(v.boolean()),
  archived: v.optional(v.boolean()),
  suggestionCredentialId: v.optional(v.string()),
  suggestionPersonIds:v.optional(v.array(v.string())),
  originTitles:v.optional(v.boolean()),
  actionable:v.optional(v.boolean()),
  readyOnly:v.optional(v.boolean()),
  paginationOpts: paginationOptsValidator,
};

function invalidQueueCursor(): never {
  throw new Error(
    `MCP_FAMILY_HISTORY_ERROR:${JSON.stringify({
      code: "VALIDATION_ERROR",
      message: "Invalid or mismatched Queue continuation cursor.",
      recovery: "Restart Queue pagination without a cursor using the current filters.",
    })}`,
  );
}

type QueueCursorScope = {
  vaultOwnerId: string;
  state?: string;
  priority?: string;
  suggestions?: boolean;
  archived?: boolean;
  actionable?: boolean;
  readyOnly?: boolean;
  suggestionCredentialId?: string;
  suggestionPersonIds?: string[];
  queueItemIds?: string[];
};

function queueCursorPayload(scope: QueueCursorScope, cutoff: number | undefined, inner: unknown): string {
  return JSON.stringify([
    "queue-cursor-v2",
    scope.vaultOwnerId,
    scope.state ?? null,
    scope.priority ?? null,
    Boolean(scope.suggestions),
    Boolean(scope.archived),
    Boolean(scope.actionable),
    Boolean(scope.readyOnly),
    scope.suggestionCredentialId ?? null,
    scope.suggestionPersonIds ? [...scope.suggestionPersonIds].sort() : null,
    scope.queueItemIds ? [...new Set(scope.queueItemIds)].sort() : null,
    cutoff ?? null,
    inner,
  ]);
}

async function signQueueCursor(
  scope: QueueCursorScope,
  cutoff: number | undefined,
  inner: unknown,
): Promise<string> {
  return await hashMcpInput(queueCursorPayload(scope, cutoff, inner));
}

async function verifyQueueCursorTag(
  scope: QueueCursorScope,
  cutoff: number | undefined,
  inner: unknown,
  tagHex: string,
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(tagHex)) return false;
  return (await hashMcpInput(queueCursorPayload(scope, cutoff, inner))) === tagHex;
}

async function parseWrappedQueueCursor<T>(
  raw: string,
  scope: QueueCursorScope,
  requireCutoff: boolean,
  validateInner: (inner: unknown) => inner is T,
): Promise<{ cutoff?: number; inner: T }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    invalidQueueCursor();
  }
  if (!parsed || typeof parsed !== "object") invalidQueueCursor();
  const record = parsed as { v?: unknown; m?: unknown; cutoff?: unknown; cursor?: unknown };
  if (record.v !== 1 || typeof record.m !== "string" || !validateInner(record.cursor)) {
    invalidQueueCursor();
  }
  let cutoff: number | undefined;
  if (requireCutoff) {
    if (typeof record.cutoff !== "number" || !Number.isFinite(record.cutoff) || record.cutoff <= 0) {
      invalidQueueCursor();
    }
    cutoff = record.cutoff;
  } else if (record.cutoff !== undefined) {
    invalidQueueCursor();
  }
  if (!await verifyQueueCursorTag(scope, cutoff, record.cursor, record.m)) {
    invalidQueueCursor();
  }
  return { cutoff, inner: record.cursor };
}

export const listQueueItemsInternal = internalQuery({
  args: { ...listQueueArgs, includeCounts: v.optional(v.boolean()), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    let query=ctx.db.query("queueItems").withIndex("by_owner_updated",q=>q.eq("vaultOwnerId",args.vaultOwnerId)).order("desc");
    query=query.filter(q=>args.archived&&args.state!=="needs_you"?q.neq(q.field("archivedAt"),undefined):q.eq(q.field("archivedAt"),undefined));
    query=query.filter(q=>args.state==="needs_you"?true:args.suggestions?q.or(q.eq(q.field("suggestionStatus"),"open"),args.archived?q.or(q.eq(q.field("suggestionStatus"),"dismissed"),q.eq(q.field("suggestionStatus"),"withdrawn")):false):args.archived?true:q.neq(q.field("suggestionStatus"),"open"));
    if(args.suggestionCredentialId)query=query.filter(q=>q.eq(q.field("raisedByCredentialId"),args.suggestionCredentialId));
    if(args.suggestionPersonIds!==undefined)query=query.filter(q=>q.or(q.and(q.neq(q.field("addedBy"),"ai_suggestion"),q.eq(q.field("suggestionStatus"),undefined)),...args.suggestionPersonIds!.map(id=>q.and(q.eq(q.field("fromRecord.kind"),"person"),q.eq(q.field("fromRecord.refId"),id)))));
    if(args.actionable)query=query.filter(q=>q.and(q.eq(q.field("needsInput"),undefined),q.neq(q.field("state"),"needs_you")));
    let readyCutoff: number | undefined;
    let innerCursor = args.paginationOpts.cursor;
    if (innerCursor === "") invalidQueueCursor();
    if (args.readyOnly) {
      if (innerCursor !== null) {
        const parsed = await parseWrappedQueueCursor(
          innerCursor,
          args,
          true,
          (value): value is string => typeof value === "string" && value.length > 0,
        );
        readyCutoff = parsed.cutoff;
        innerCursor = parsed.inner;
      } else {
        readyCutoff = args.now ?? Date.now();
      }
      const cutoff = readyCutoff!;
      query = query.filter(q => q.or(q.neq(q.field("condition"), "retry_scheduled"), q.eq(q.field("nextRetryAt"), undefined), q.lte(q.field("nextRetryAt"), cutoff)));
    }
    if(args.priority)query=query.filter(q=>q.eq(q.field("priority"),args.priority));
    if(args.state)query=query.filter(q=>{
      if(args.state==="needs_you")return q.or(q.neq(q.field("needsInput"),undefined),q.eq(q.field("state"),"needs_you"));
      const hasResult=q.and(q.neq(q.field("resultSummary"),undefined),q.neq(q.field("resultSummary"),""));
      const legacy=args.state==="done"?hasResult:args.state==="working"?q.and(q.not(hasResult),q.neq(q.field("pickedUpAt"),undefined)):q.and(q.not(hasResult),q.eq(q.field("pickedUpAt"),undefined));
      return q.or(q.eq(q.field("state"),args.state),q.and(q.eq(q.field("state"),"needs_you"),legacy));
    });
    const paginateSafe = async () => {
      try {
        return await query.paginate({ ...args.paginationOpts, cursor: innerCursor, numItems: Math.min(args.paginationOpts.numItems, QUEUE_LIMITS.itemPage) });
      } catch (error) {
        if (args.paginationOpts.cursor !== null) invalidQueueCursor();
        throw error;
      }
    };
    const [page, counts] = await Promise.all([
      paginateSafe(),
      args.includeCounts ? readQueueCounts(ctx, args.vaultOwnerId) : undefined,
    ]);
    const projected = await Promise.all(page.page.map(item => queueForPerson(ctx, item, !!args.originTitles)));
    const continueCursor = args.readyOnly
      ? (page.isDone || !page.continueCursor
          ? ""
          : JSON.stringify({
              v: 1,
              m: await signQueueCursor(args, readyCutoff!, page.continueCursor),
              cutoff: readyCutoff!,
              cursor: page.continueCursor,
            }))
      : page.continueCursor;
    return { ...page, continueCursor, page: projected, ...(counts ? { counts } : {}) };
  },
});

/**
 * A connection narrowed to named Queue items lists exactly those items, never
 * the owner's whole Queue. Read by id (the list is small and person-chosen),
 * newest creation first. The immutable creation-time/ID cursor survives expiry
 * reconciliation changing updatedAt or removing rows from a state filter.
 */
export const listAllowedQueueItemsInternal = internalQuery({
  args: { ...listQueueArgs, queueItemIds: v.array(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<PaginationResult<QueueItem>> => {
    const cursor = args.paginationOpts.cursor;
    const allowedIds = new Set<Id<"queueItems">>();
    for (const raw of args.queueItemIds) {
      const id = ctx.db.normalizeId("queueItems", raw);
      if (id) allowedIds.add(id);
    }
    let cutoff = args.now ?? Date.now();
    let keyTuple: [number, Id<"queueItems">] | null = null;
    if (cursor !== null) {
      if (cursor === "") invalidQueueCursor();
      const parsed = await parseWrappedQueueCursor(
        cursor,
        args,
        Boolean(args.readyOnly),
        (value): value is [number, string] =>
          Array.isArray(value) &&
          value.length === 2 &&
          typeof value[0] === "number" &&
          Number.isFinite(value[0]) &&
          value[0] > 0 &&
          typeof value[1] === "string" &&
          Boolean(ctx.db.normalizeId("queueItems", value[1])),
      );
      const cursorId = ctx.db.normalizeId("queueItems", parsed.inner[1]);
      if (!cursorId || !allowedIds.has(cursorId)) invalidQueueCursor();
      if (parsed.cutoff !== undefined) cutoff = parsed.cutoff;
      keyTuple = [parsed.inner[0], cursorId];
    }
    const loadedById = new Map<Id<"queueItems">, Doc<"queueItems"> | null>();
    for (const id of allowedIds) {
      loadedById.set(id, await ctx.db.get(id));
    }
    if (keyTuple !== null) {
      const [createdAt, cursorId] = keyTuple;
      const cursorItem = loadedById.get(cursorId) ?? null;
      if (cursorItem && (!matchesVaultOwner(cursorItem.vaultOwnerId, args.vaultOwnerId) || cursorItem._creationTime !== createdAt)) {
        invalidQueueCursor();
      }
    }
    const rows: QueueItem[] = [];
    for (const id of allowedIds) {
      const item = loadedById.get(id) ?? null;
      if (!item || !matchesVaultOwner(item.vaultOwnerId, args.vaultOwnerId)) continue;
      if(!!item.archivedAt!==(args.state==="needs_you"?false:!!args.archived))continue;
      if(args.suggestions){if(item.suggestionStatus!=="open"&&!(args.archived&&["dismissed","withdrawn"].includes(item.suggestionStatus??"")))continue;}
      else if(!args.archived&&args.state!=="needs_you"&&item.suggestionStatus==="open")continue;
      if(args.suggestionCredentialId&&item.raisedByCredentialId!==args.suggestionCredentialId)continue;
      if(!suggestionWithinPeople(item,args.suggestionPersonIds))continue;
      if(args.actionable&&queueIdentity(item).needsInput)continue;
      if (args.readyOnly && item.condition === "retry_scheduled" && item.nextRetryAt !== undefined && item.nextRetryAt > cutoff) continue;
      if (args.state && (args.state === "needs_you" ? !queueIdentity(item).needsInput : queueIdentity(item).state !== args.state)) continue;
      if (args.priority && item.priority !== args.priority) continue;
      rows.push(item);
    }
    rows.sort((a, b) => b._creationTime - a._creationTime || (a._id < b._id ? 1 : a._id > b._id ? -1 : 0));
    let remaining = rows;
    if (keyTuple !== null) {
      const [createdAt, id] = keyTuple;
      remaining = rows.filter((item) => item._creationTime < createdAt ||
        (item._creationTime === createdAt && item._id < id));
    }
    const page = remaining.slice(0, Math.min(args.paginationOpts.numItems, QUEUE_LIMITS.itemPage));
    const isDone = page.length >= remaining.length;
    const last = page.at(-1);
    let continueCursor = "";
    if (!isDone && last) {
      const inner: [number, Id<"queueItems">] = [last._creationTime, last._id];
      const cursorCutoff = args.readyOnly ? cutoff : undefined;
      const m = await signQueueCursor(args, cursorCutoff, inner);
      continueCursor = args.readyOnly
        ? JSON.stringify({ v: 1, m, cutoff, cursor: inner })
        : JSON.stringify({ v: 1, m, cursor: inner });
    }
    return {
      page,
      isDone,
      continueCursor,
    };
  },
});

export const listQueueItems = action({
  args: listQueueArgs,
  handler: async (ctx, args): Promise<PaginationResult<QueueItem> & { counts: Awaited<ReturnType<typeof readQueueCounts>> }> => {
    const decision = await authorizeQueueTenantAction(ctx, "queue.listQueueItems", args.vaultOwnerId);
    const result = await ctx.runQuery(internal.queue.listQueueItemsInternal, {
      ...args,
      originTitles:true,
      includeCounts: true,
      vaultOwnerId: decision.owner,
    });
    const page: QueueItem[] = [];
    let reconciledExpiry = false;
    for (const item of result.page) {
      const transition = queueExpiryTransition(queueIdentity(item), Date.now());
      if (!transition) {
        page.push(item);
        continue;
      }
      const reconciled = await ctx.runMutation(internal.queue.reconcileQueueItemExpiry, {
        vaultOwnerId: decision.owner,
        queueItemId: item._id,
      });
      // The reconciliation can add a Needs your input flag. Read its updated count.
      reconciledExpiry = true;
      if (reconciled.item && (!args.state || reconciled.item.state === args.state)) {
        page.push(reconciled.item);
      }
    }
    const counts = reconciledExpiry || !result.counts
      ? await ctx.runMutation(api.queue.queueCounts, { vaultOwnerId: decision.owner })
      : result.counts;
    return { ...result, counts, page: page.map(queueIdentity) };
  },
});

export const getQueueItemInternal = internalQuery({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    activityPagination: paginationOptsValidator,
    originTitles:v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.queueItemId);
    if (!item || !matchesVaultOwner(item.vaultOwnerId, args.vaultOwnerId)) return null;
    const activity = await ctx.db
      .query("queueActivity")
      .withIndex("by_item_created", (q) => q.eq("queueItemId", args.queueItemId))
      .order("desc")
      .paginate({
        ...args.activityPagination,
        numItems: Math.min(args.activityPagination.numItems, QUEUE_LIMITS.activityPage),
      });
    return { item: await queueForPerson(ctx,item,!!args.originTitles), activity };
  },
});

export const getQueueItem = action({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    activityPagination: paginationOptsValidator,
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ item: QueueItem; activity: PaginationResult<Doc<"queueActivity">> } | null> => {
    const decision = await authorizeQueueTenantAction(ctx, "queue.getQueueItem", args.vaultOwnerId);
    await ctx.runMutation(internal.queue.reconcileQueueItemExpiry, {
      vaultOwnerId: decision.owner,
      queueItemId: args.queueItemId,
    });
    return ctx.runQuery(internal.queue.getQueueItemInternal, { ...args, originTitles:true, vaultOwnerId: decision.owner });
  },
});

function verifyPrincipal(principal: VerifiedQueuePrincipal, toolName: QueueAgentToolName) {
  return authorizeQueueAgentTool(principal, toolName);
}

export const agentListQueueItems = internalAction({
  args: {
    principal: principalValidator,
    state: v.optional(queueStateValidator),
    priority: v.optional(queuePriorityValidator),
    suggestions: v.optional(v.boolean()),
    archived: v.optional(v.boolean()),
    readyOnly: v.optional(v.boolean()),
    paginationOpts: paginationOptsValidator,
    suggestionPersonIds:v.optional(v.array(v.string())),
    // The grant's named Queue items, when the person narrowed the connection
    // to them. Absent or empty means the grant names no Queue boundary.
    queueItemIds: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args): Promise<PaginationResult<QueueItem>> => {
    const actor = verifyPrincipal(args.principal, "list_queue_items");
    const now = Date.now();
    const listArgs = {
      vaultOwnerId: actor.ownerId,
      state: args.state,
      priority: args.priority,
      suggestions: args.suggestions,
      archived: args.archived,
      readyOnly: args.readyOnly,
      now,
      suggestionCredentialId: args.suggestions ? args.principal.credentialId : undefined,
      originTitles:false,
      suggestionPersonIds:args.suggestionPersonIds,
      actionable:!args.suggestions&&!args.archived&&args.state!=="needs_you"&&args.state!=="done",
      paginationOpts: args.paginationOpts,
    };
    const result = args.queueItemIds && args.queueItemIds.length > 0
      ? await ctx.runQuery(internal.queue.listAllowedQueueItemsInternal, { ...listArgs, queueItemIds: args.queueItemIds })
      : await ctx.runQuery(internal.queue.listQueueItemsInternal, listArgs);
    const page: QueueItem[] = [];
    for (const item of result.page) {
      if(listArgs.actionable&&queueIdentity(item).needsInput)continue;
      if (args.suggestions && item.raisedByCredentialId !== args.principal.credentialId) continue;
      const now = Date.now();
      const transition = queueExpiryTransition(queueIdentity(item), now);
      if (!transition) {
        page.push(item);
        continue;
      }
      // Off the read path: the expiry is scheduled, and this page shows its result.
      await ctx.scheduler.runAfter(0, internal.queue.reconcileQueueItemExpiry, { vaultOwnerId: actor.ownerId, queueItemId: item._id });
      const expired = asExpired(item, transition, now);
      if (!(listArgs.actionable&&queueIdentity(expired).needsInput) && (!args.state || expired.state === args.state)) {
        page.push(expired);
      }
    }
    return { ...result, page: page.map(queueIdentity) };
  },
});

export const agentGetQueueItem = internalAction({
  args: {
    principal: principalValidator,
    queueItemId: v.id("queueItems"),
    activityPagination: paginationOptsValidator,
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ item: QueueItem; activity: PaginationResult<Doc<"queueActivity">> } | null> => {
    const actor = verifyPrincipal(args.principal, "get_queue_item");
    const read = () => ctx.runQuery(internal.queue.getQueueItemInternal, {
      vaultOwnerId: actor.ownerId,
      queueItemId: args.queueItemId,
      activityPagination: args.activityPagination,
    });
    // A read never writes the item. A lapsed handoff is shown as expired and
    // its expiry is scheduled (it was also scheduled when the lease was set).
    const first = await read();
    const now = Date.now();
    const transition = first && queueExpiryTransition(queueIdentity(first.item), now);
    if (!first || !transition) return first;
    await ctx.scheduler.runAfter(0, internal.queue.reconcileQueueItemExpiry, {
      vaultOwnerId: actor.ownerId,
      queueItemId: args.queueItemId,
    });
    return { ...first, item: asExpired(first.item, transition, now) };
  },
});

export const agentClaimQueueItem = internalMutation({
  args: {
    principal: principalValidator,
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    leaseMs: v.number(),
    nextStep: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = verifyPrincipal(args.principal, "claim_queue_item");
    const item = await ctx.db.get(args.queueItemId);
    assertItemOwner(item, actor.ownerId);
    assertAgentAuthority(item, { kind: actor.actorKind, id: actor.actorId,credentialId:args.principal.credentialId }, "queue:claim");
    assertLeaseDuration(args.leaseMs);
    const nextStep = normalizeRequiredText(args.nextStep, "Next step", QUEUE_LIMITS.nextStep);
    return runCommand(ctx, {
      owner: actor.ownerId,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "claim",
      actor: { kind: actor.actorKind, id: actor.actorId },
      eventType: "claimed",
      summary: "Chosen AI picked up the Queue directive.",
      detail: nextStep,
      patch: (current, now) => ({
        state: "working",
        condition: "active",
        activeActorKind: actor.actorKind,
        activeActorId: actor.actorId,
        activeCredentialId:args.principal.credentialId,
        pickedUpAt: now,
        leaseExpiresAt: leaseExpiresAtForActor(current, { kind: actor.actorKind, id: actor.actorId }, now, args.leaseMs),
        nextStep,
        requiredAction: undefined,
        nextRetryAt: undefined,
      }),
    });
  },
});

export const agentCheckpointQueueItem = internalMutation({
  args: {
    principal: principalValidator,
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    leaseMs: v.number(),
    nextStep: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = verifyPrincipal(args.principal, "checkpoint_queue_item");
    const item = await ctx.db.get(args.queueItemId);
    assertItemOwner(item, actor.ownerId);
    assertAgentAuthority(item, { kind: actor.actorKind, id: actor.actorId,credentialId:args.principal.credentialId }, "queue:update");
    assertLeaseDuration(args.leaseMs);
    const nextStep = normalizeRequiredText(args.nextStep, "Next step", QUEUE_LIMITS.nextStep);
    return runCommand(ctx, {
      owner: actor.ownerId,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "checkpoint",
      actor: { kind: actor.actorKind, id: actor.actorId },
      eventType: "checkpointed",
      summary: "Chosen AI recorded the current Queue step.",
      detail: nextStep,
      patch: (current, now) => ({
        nextStep,
        leaseExpiresAt: leaseExpiresAtForActor(
          current,
          { kind: actor.actorKind, id: actor.actorId },
          now,
          args.leaseMs,
        ),
      }),
    });
  },
});

export const agentRequestUserAction = internalMutation({
  args: {
    principal: principalValidator,
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    requiredAction: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = verifyPrincipal(args.principal, "request_user_action");
    const item = await ctx.db.get(args.queueItemId);
    assertItemOwner(item, actor.ownerId);
    assertAgentAuthority(item, { kind: actor.actorKind, id: actor.actorId,credentialId:args.principal.credentialId }, "queue:update");
    if(item.condition==="canceled")throw new Error("Canceled work cannot be flagged");
    if(item.handoffExpiresAt!==undefined&&item.handoffExpiresAt<=Date.now())throw new Error("Queue handoff expired; ask the person to reconnect or reassign it");
    const requiredAction = normalizeRequiredText(
      args.requiredAction,
      "Required action",
      QUEUE_LIMITS.requiredAction,
    );
    return runCommand(ctx, {
      owner: actor.ownerId,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "request_user_action",
      actor: { kind: actor.actorKind, id: actor.actorId },
      eventType: "needs_you",
      summary: "Chosen AI paused for a specific user action.",
      detail: requiredAction,
      patch: (_current, now) => ({
        needsInput: {question:requiredAction,raisedAt:now,actorId:args.principal.credentialId},
        activeActorKind:undefined,activeActorId:undefined,activeCredentialId:undefined,leaseExpiresAt:undefined,
        requiredAction,
      }),
    });
  },
});

export const agentCompleteQueueItem = internalMutation({
  args: {
    principal: principalValidator,
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    resultSummary: v.string(),
    resultRefs: v.optional(v.array(v.string())),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = verifyPrincipal(args.principal, "complete_queue_item");
    const item = await ctx.db.get(args.queueItemId);
    assertItemOwner(item, actor.ownerId);
    assertAgentAuthority(item, { kind: actor.actorKind, id: actor.actorId,credentialId:args.principal.credentialId }, "queue:complete");
    const resultSummary = normalizeRequiredText(args.resultSummary, "Result", QUEUE_LIMITS.resultSummary);
    const resultRefs = (args.resultRefs ?? []).map((ref) => normalizeRequiredText(ref, "Result reference", 500));
    if (resultRefs.length > QUEUE_LIMITS.resultRefs) {
      throw new Error(`Result references are limited to ${QUEUE_LIMITS.resultRefs}`);
    }
    return runCommand(ctx, {
      owner: actor.ownerId,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "complete",
      actor: { kind: actor.actorKind, id: actor.actorId },
      eventType: "completed",
      summary: "Chosen AI attached a result and completed the Queue handoff.",
      detail: resultSummary,
      patch: (_current, now) => ({
        state: "done",
        condition: "completed",
        resultSummary,
        resultRefs,
        completedAt: now,
        nextStep: undefined,
        requiredAction: undefined,
        activeActorKind: undefined,
        activeActorId: undefined,
        activeCredentialId:undefined,
        leaseExpiresAt: undefined,
        handoffExpiresAt: undefined,
      }),
    });
  },
});

export const resumeQueueItem = mutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    answerSummary: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.resumeQueueItem", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    const answerSummary = normalizeRequiredText(args.answerSummary, "Answer summary", 1_000);
    return runCommand(ctx, {
      owner: decision.owner,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "resume",
      actor: actorForUser(decision.owner),
      eventType: "resumed",
      summary: "User answered the blocker and returned the directive to the chosen AI.",
      detail: answerSummary,
      patch: (current, now) => ({
        needsInput: undefined,
        condition: current.state==="waiting_for_your_ai"?(current.authority.actorId==="unassigned"?"disconnected":"ready"):current.state==="working"?((current.leaseExpiresAt??0)>now?"active":"expired"):current.condition,
        requiredAction: undefined,
        failureCode: undefined,
        failureSummary: undefined,
        nextRetryAt: undefined,
        handoffExpiresAt:
          current.handoffExpiresAt !== undefined && current.handoffExpiresAt > now
            ? current.handoffExpiresAt
            : undefined,
        lastUserResponse: answerSummary,
      }),
    });
  },
});

export const cancelQueueItem = mutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    reason: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.cancelQueueItem", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    const reason = normalizeRequiredText(args.reason, "Cancellation reason", 1_000);
    return runCommand(ctx, {
      owner: decision.owner,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "cancel",
      actor: actorForUser(decision.owner),
      eventType: "canceled",
      summary: "User canceled the Queue handoff; the reason remains traceable.",
      detail: reason,
      patch: (_current, now) => ({
        state: "done",
        condition: "canceled",
        canceledReason: reason,
        resultSummary: `Canceled: ${reason}`,
        canceledAt: now,
        completedAt: now,
        nextStep: undefined,
        requiredAction: undefined,
        activeActorKind: undefined,
        activeActorId: undefined,
        activeCredentialId:undefined,
        leaseExpiresAt: undefined,
        handoffExpiresAt: undefined,
      }),
    });
  },
});

export const reopenQueueItem = mutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    reason: v.string(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const decision = await authorizeWebsitePersonTenantMutation(ctx, "queue.reopenQueueItem", args.vaultOwnerId);
    assertQueueTenantAllowed(decision);
    const reason = normalizeRequiredText(args.reason, "Reopen reason", 1_000);
    return runCommand(ctx, {
      owner: decision.owner,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "reopen",
      actor: actorForUser(decision.owner),
      eventType: "reopened",
      summary: "User reopened completed Queue work.",
      detail: reason,
      patch: (current) => ({
        state: "waiting_for_your_ai",
        condition: current.authority.actorId === "unassigned" ? "disconnected" : "ready",
        resultSummary: undefined,
        resultRefs: undefined,
        completedAt: undefined,
        canceledAt: undefined,
        canceledReason: undefined,
        retryCount: 0,
        handoffExpiresAt: undefined,
        lastReopenReason: reason,
      }),
    });
  },
});

export const agentFailQueueItem = internalMutation({
  args: {
    principal: principalValidator,
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    failureCode: v.string(),
    failureSummary: v.string(),
    retryable: v.boolean(),
    nextRetryAt: v.optional(v.number()),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = verifyPrincipal(args.principal, "report_queue_failure");
    const item = await ctx.db.get(args.queueItemId);
    assertItemOwner(item, actor.ownerId);
    assertAgentAuthority(item, { kind: actor.actorKind, id: actor.actorId,credentialId:args.principal.credentialId }, "queue:update");
    const failureCode = normalizeRequiredText(args.failureCode, "Failure code", 120);
    const failureSummary = normalizeRequiredText(args.failureSummary, "Failure summary", 1_000);
    const result = nextStateForFailure(item, args.retryable);
    if (result.condition === "retry_scheduled" && (!args.nextRetryAt || args.nextRetryAt <= Date.now())) {
      throw new Error("A retryable failure requires a future nextRetryAt");
    }
    return runCommand(ctx, {
      owner: actor.ownerId,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "fail",
      actor: { kind: actor.actorKind, id: actor.actorId },
      eventType: result.condition === "retry_scheduled" ? "retry_scheduled" : "failed",
      summary:
        result.condition === "retry_scheduled"
          ? "Chosen AI recorded a retryable failure; nothing is running until the next pickup."
          : "Chosen AI stopped after a failure and needs a user decision.",
      detail: failureSummary,
      patch: () => ({
        state: result.state,
        needsInput: result.condition === "failed" ? {question:`Choose how to continue after ${failureCode}: ${failureSummary}`,raisedAt:Date.now(),actorId:args.principal.credentialId} : queueIdentity(item).needsInput,
        condition: result.condition,
        failureCode,
        failureSummary,
        retryCount: item.retryCount + 1,
        nextRetryAt: result.condition === "retry_scheduled" ? args.nextRetryAt : undefined,
        requiredAction:
          result.condition === "failed"
            ? `Choose how to continue after ${failureCode}: ${failureSummary}`
            : item.requiredAction,
        activeActorKind: undefined,
        activeActorId: undefined,
        activeCredentialId:undefined,
        leaseExpiresAt: undefined,
        nextStep: undefined,
      }),
    });
  },
});

export const expireQueueHandoff = internalMutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    expectedVersion: v.number(),
    idempotencyKey: v.string(),
  },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.queueItemId);
    assertItemOwner(item, args.vaultOwnerId);
    const transition = queueExpiryTransition(queueIdentity(item), Date.now());
    if (!transition) throw new Error("Queue handoff has not expired");
    return runCommand(ctx, {
      owner: args.vaultOwnerId,
      itemId: args.queueItemId,
      expectedVersion: args.expectedVersion,
      idempotencyKey: args.idempotencyKey,
      command: "expire",
      actor: { kind: "system", id: "queue-expiry" },
      eventType: "expired",
      summary: "Queue handoff expired and now needs the user to reconnect or reassign it.",
      detail: "Reconnect or choose an AI for this directive, then return it to Waiting for your AI.",
      patch: () => ({
        state: transition.state,
        needsInput: {question:transition.requiredAction,raisedAt:Date.now(),actorId:"queue-expiry"},
        condition: transition.condition,
        requiredAction: transition.requiredAction,
        activeActorKind: undefined,
        activeActorId: undefined,
        activeCredentialId:undefined,
        leaseExpiresAt: undefined,
        nextStep: undefined,
      }),
    });
  },
});

export const reconcileQueueItemExpiry = internalMutation({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
  },
  handler: async (ctx, args): Promise<QueueExpiryReconciliation> => {
    const item = await ctx.db.get(args.queueItemId);
    if (!item) return { item: null, expired: false };
    assertItemOwner(item, args.vaultOwnerId);
    const transition = queueExpiryTransition(queueIdentity(item), Date.now());
    if (!transition) return { item, expired: false as const };
    const result = await runCommand(ctx, {
      owner: args.vaultOwnerId,
      itemId: args.queueItemId,
      expectedVersion: item.version,
      idempotencyKey: `queue-expiry:${item._id}:${transition.expiresAt}`,
      command: "expire",
      actor: { kind: "system", id: "queue-expiry" },
      eventType: "expired",
      summary: "Queue handoff expired and now needs the user to reconnect or reassign it.",
      detail: transition.requiredAction,
      patch: () => ({
        state: transition.state,
        needsInput: {question:transition.requiredAction,raisedAt:Date.now(),actorId:"queue-expiry"},
        condition: transition.condition,
        requiredAction: transition.requiredAction,
        activeActorKind: undefined,
        activeActorId: undefined,
        activeCredentialId:undefined,
        leaseExpiresAt: undefined,
        nextStep: undefined,
      }),
    });
    return { item: result.item, expired: true as const };
  },
});

export const deleteQueueItemBatch = internalMutation({
  args: { vaultOwnerId: v.string(), queueItemId: v.id("queueItems"), batchSize: v.number() },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.queueItemId);
    assertItemOwner(item, args.vaultOwnerId);
    const batchSize = Math.max(1, Math.min(Math.floor(args.batchSize), 100));
    const activity = await ctx.db
      .query("queueActivity")
      .withIndex("by_item_created", (q) => q.eq("queueItemId", args.queueItemId))
      .take(batchSize);
    for (const row of activity) await ctx.db.delete(row._id);
    const remaining = batchSize - activity.length;
    if (remaining > 0) {
      const receipts = await ctx.db
        .query("queueCommandReceipts")
        .withIndex("by_item", (q) => q.eq("queueItemId", args.queueItemId))
        .take(remaining);
      for (const row of receipts) await ctx.db.delete(row._id);
      if (activity.length === 0 && receipts.length === 0) {
        await removeQueueItemFromCounters(ctx,item);
        await ctx.db.delete(item._id);
        return { done: true, deleted: 1 };
      }
      return { done: false, deleted: activity.length + receipts.length };
    }
    return { done: false, deleted: activity.length };
  },
});

export const deleteQueueItem = action({
  args: {
    vaultOwnerId: v.string(),
    queueItemId: v.id("queueItems"),
    confirmation: v.literal("delete_queue_item_and_history"),
  },
  handler: async (ctx, args): Promise<{ deleted: true; rowsDeleted: number }> => {
    const decision = await authorizeQueueTenantAction(ctx, "queue.deleteQueueItem", args.vaultOwnerId);
    let rowsDeleted = 0;
    for (let page = 0; page < 1_000; page += 1) {
      const result: { done: boolean; deleted: number } = await ctx.runMutation(
        internal.queue.deleteQueueItemBatch,
        { vaultOwnerId: decision.owner, queueItemId: args.queueItemId, batchSize: 100 },
      );
      rowsDeleted += result.deleted;
      if (result.done) return { deleted: true, rowsDeleted };
    }
    throw new Error("Queue deletion exceeded its bounded batch limit");
  },
});

/** AWL-0016: person-private suggestions share the Queue but are never actionable. */
async function readQueueCounts(ctx: Pick<QueryCtx, "db">, owner: string) {
  const counter = await ctx.db.query("queueCounters").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).unique();
  if (counter) {
    return counter.ready ? { available: true, suggestions: counter.openSuggestions, needsInput: counter.needsInput }
      : { available: false, suggestions: null, needsInput: null };
  }
  const item = await ctx.db.query("queueItems").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).first();
  return item ? { available: false, suggestions: null, needsInput: null } : { available: true, suggestions: 0, needsInput: 0 };
}

export const queueCounts = mutation({
  args:{vaultOwnerId:v.string()},
  handler:async(ctx,args)=>{
    const decision=await authorizeWebsitePersonTenantMutation(ctx,"queue.queueCounts",args.vaultOwnerId);assertQueueTenantAllowed(decision);
    return readQueueCounts(ctx, decision.owner);
  },
});

export const agentAddQueueItem = internalMutation({
 args:{principal:principalValidator,connectionId:v.optional(v.id("mcpGrants")),directive:v.string(),addedBy:v.optional(v.union(v.literal("ai_on_request"),v.literal("ai_suggestion"))),reason:v.optional(v.string()),options:v.optional(v.array(v.string())),evidence:v.optional(v.array(v.string())),fromRecord:v.optional(contextValidator),nextRetryAt:v.optional(v.number()),maxRetries:v.optional(v.number()),idempotencyKey:v.string()},
 handler:async(ctx,args)=>{
  const actor=verifyPrincipal(args.principal,"add_queue_item");
  if(!args.addedBy) throw new Error("AI adds require addedBy: ai_on_request or ai_suggestion");
  if(args.addedBy==="ai_suggestion"&&!args.principal.scopes.includes("queue:suggest"))throw new Error("Propose suggestions power is off");
  const maxRetries=args.maxRetries??3;
  if(!Number.isInteger(maxRetries)||maxRetries<1||maxRetries>QUEUE_LIMITS.maxRetries)throw new Error(`maxRetries must be an integer between 1 and ${QUEUE_LIMITS.maxRetries}`);
  if(args.nextRetryAt!==undefined){
   if(args.addedBy==="ai_suggestion")throw new Error("nextRetryAt is only allowed for ai_on_request Queue work");
   if(!Number.isFinite(args.nextRetryAt)||!Number.isInteger(args.nextRetryAt)||args.nextRetryAt<=0)throw new Error("nextRetryAt must be a positive integer timestamp");
  }
  const replay=await existingReceipt(ctx,{owner:actor.ownerId,idempotencyKey:args.idempotencyKey,command:"add",actor:{kind:actor.actorKind,id:args.principal.credentialId}});if(replay)return replay;
  const now=Date.now();
  const MAX_RETRY_SCHEDULE_MS=30*86_400_000;
  if(args.nextRetryAt!==undefined&&(args.nextRetryAt<=now||args.nextRetryAt>now+MAX_RETRY_SCHEDULE_MS)){
   throw new Error("nextRetryAt must be in the future (within 30 days)");
  }
  if(args.fromRecord)await validateContext(ctx,actor.ownerId,[args.fromRecord]);
  const directive=normalizeRequiredText(args.directive,"Directive",QUEUE_LIMITS.directive);
  const reason=args.addedBy==="ai_suggestion"?normalizeRequiredText(args.reason??"","Suggestion reason",4000):args.reason;
  const ideaKey=args.addedBy==="ai_suggestion"?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([directive,reason]))))).map(byte=>byte.toString(16).padStart(2,"0")).join(""):undefined;
  const options=args.options?.map(o=>normalizeRequiredText(o,"Option",1000));if((options?.length??0)>26)throw new Error("At most 26 options");
  const evidence=args.evidence?.map(e=>normalizeRequiredText(e,"Evidence",1000));if((evidence?.length??0)>20)throw new Error("At most 20 evidence entries");
  // A dismissed idea requires a materially new explanation, not a retry under a new key.
  if(args.addedBy==="ai_suggestion"){
   const previous=await ctx.db.query("queueItems").withIndex("by_owner_idea",q=>q.eq("vaultOwnerId",actor.ownerId).eq("suggestionIdeaKey",ideaKey).eq("wasDismissed",true)).first();
   if(previous)throw new Error("This idea was dismissed; provide a new reason");
  }
  // Display attribution only: names never participate in grant authority.
  const connection=args.connectionId?await ctx.db.get(args.connectionId):null;
  const aiName=connection&&matchesVaultOwner(connection.vaultOwnerId,actor.ownerId)&&`${connection.issuer}#${connection.clientId}`===args.principal.credentialId?connection.label:"Your AI";
  await ensureCounters(ctx,actor.ownerId);
  const id=await ctx.db.insert("queueItems",{vaultOwnerId:actor.ownerId,directive,summary:summarizeDirective(directive),addedBy:args.addedBy,suggestionIdeaKey:ideaKey,suggestionStatus:args.addedBy==="ai_suggestion"?"open":undefined,suggestionReason:reason,suggestionOptions:options,suggestionEvidence:evidence,fromRecord:args.fromRecord,raisedByCredentialId:args.principal.credentialId,aiName,state:"waiting_for_your_ai",condition:args.nextRetryAt!==undefined?"retry_scheduled":"ready",...(args.nextRetryAt!==undefined?{nextRetryAt:args.nextRetryAt}:{}),priority:"normal",context:[],authority:{actorKind:actor.actorKind,actorId:actor.actorId,operations:["queue:read","queue:claim","queue:update","queue:complete"],scopeNote:"Queue work only; no domain authority."},leftForActorKind:"chosen_ai",leftForActorId:actor.actorId,retryCount:0,maxRetries,submittedAt:now,createdByActorKind:actor.actorKind,createdByActorId:args.principal.credentialId,version:1,createdAt:now,updatedAt:now});
  const item=await ctx.db.get(id);assertItemOwner(item,actor.ownerId);
  await updateCounters(ctx,null,item);
  await recordCommand(ctx,{owner:actor.ownerId,idempotencyKey:args.idempotencyKey,command:"add",actor:{kind:actor.actorKind,id:args.principal.credentialId},item,eventType:"created",detail:directive,summary:args.addedBy==="ai_suggestion"?"AI suggestion awaiting the person's decision.":args.nextRetryAt!==undefined?"Added by your AI on request with a scheduled retry cooldown.":"Added by your AI on request.",now});return {item,deduplicated:false};
 }
});

const reviewAction=v.union(v.literal("accept"),v.literal("dismiss"),v.literal("archive"),v.literal("restore"),v.literal("clear_input"),v.literal("edit"));
export const reviewQueueItem = mutation({
 args:{vaultOwnerId:v.string(),queueItemId:v.id("queueItems"),expectedVersion:v.number(),idempotencyKey:v.string(),action:reviewAction,directive:v.optional(v.string()),reason:v.optional(v.string()),optionIndex:v.optional(v.number())},
 handler:async(ctx,args)=>{
  const decision=await authorizeWebsitePersonTenantMutation(ctx,"queue.reviewQueueItem",args.vaultOwnerId);assertQueueTenantAllowed(decision);
  const actor=actorForUser(decision.owner),command=`review:${args.action}`;
  const replay=await existingReceipt(ctx,{owner:decision.owner,idempotencyKey:args.idempotencyKey,command,actor});if(replay)return replay;
  const raw=await ctx.db.get(args.queueItemId);assertItemOwner(raw,decision.owner);assertVersion(raw,args.expectedVersion);const item=queueIdentity(raw),now=Date.now();
  const patch:Partial<QueueItem>={state:item.state,needsInput:item.needsInput,version:item.version+1,updatedAt:now,personActedAt:item.personActedAt??now};
  if(args.action==="accept"){
   if(item.suggestionStatus!=="open"||item.archivedAt)throw new Error("Only open suggestions can be accepted");
   let directive=args.directive??item.directive;
   if(args.optionIndex!==undefined){if(!Number.isInteger(args.optionIndex)||!item.suggestionOptions?.[args.optionIndex])throw new Error("Choose an available option");directive=args.directive??`${item.directive}\nChosen option: ${item.suggestionOptions[args.optionIndex]}`;}
   directive=normalizeRequiredText(directive,"Directive",QUEUE_LIMITS.directive);
   Object.assign(patch,{directive,summary:summarizeDirective(directive),suggestionStatus:"accepted",state:"waiting_for_your_ai",condition:"ready"});
  }else if(args.action==="dismiss"){
   if(item.suggestionStatus!=="open"||item.archivedAt)throw new Error("Only open suggestions can be dismissed");
   if((args.reason?.length??0)>4000)throw new Error("Dismiss reason too long");
   Object.assign(patch,{wasDismissed:true,suggestionStatus:"dismissed",archivedAt:now,archivedBy:decision.owner,dismissReason:args.reason});
  }else if(args.action==="archive")Object.assign(patch,{...(item.suggestionStatus==="open"?{suggestionStatus:"dismissed",wasDismissed:true}:{}),archivedAt:now,archivedBy:decision.owner,activeActorId:undefined,activeActorKind:undefined,activeCredentialId:undefined,leaseExpiresAt:undefined});
  else if(args.action==="restore"){
   if(!item.archivedAt)throw new Error("Item is not archived");
   Object.assign(patch,{archivedAt:undefined,archivedBy:undefined,suggestionStatus:["dismissed","withdrawn"].includes(item.suggestionStatus??"")?"open":item.suggestionStatus});
  }else if(args.action==="clear_input")Object.assign(patch,{needsInput:undefined,requiredAction:undefined});
  await ctx.db.patch(item._id,patch);const updated=await ctx.db.get(item._id);assertItemOwner(updated,decision.owner);
  await updateCounters(ctx,raw,updated);
  await recordCommand(ctx,{owner:decision.owner,idempotencyKey:args.idempotencyKey,command,actor,item:updated,eventType:"reviewed",summary:`Person: ${args.action}`,detail:args.reason,now});return {item:await queueForPerson(ctx,updated),deduplicated:false};
 }
});

export const agentWithdrawSuggestion = internalMutation({
 args:{principal:principalValidator,queueItemId:v.id("queueItems"),expectedVersion:v.number(),idempotencyKey:v.string()},
 handler:async(ctx,args)=>{
  const actor=verifyPrincipal(args.principal,"withdraw_suggestion"),command="withdraw";
  const receiptActor={kind:actor.actorKind,id:args.principal.credentialId};
  const item=await ctx.db.get(args.queueItemId);assertItemOwner(item,actor.ownerId);
  if(queueIdentity(item).needsInput)throw new Error('MCP_FAMILY_HISTORY_ERROR:'+JSON.stringify({code:"FORBIDDEN",message:"Only the person can clear Needs your input",recovery:"Ask the person to answer or clear the flag."}));
  if(item.personActedAt!==undefined)throw new Error("Only your own suggestion, before the person acts, can be withdrawn");
  const replay=await existingReceipt(ctx,{owner:actor.ownerId,idempotencyKey:args.idempotencyKey,command,actor:receiptActor});if(replay)return replay;
  assertVersion(item,args.expectedVersion);
  if(item.suggestionStatus!=="open"||item.personActedAt||item.archivedAt||item.raisedByCredentialId!==args.principal.credentialId)throw new Error("Only your own suggestion, before the person acts, can be withdrawn");
  const now=Date.now();await ctx.db.patch(item._id,{suggestionStatus:"withdrawn",archivedAt:now,archivedBy:args.principal.credentialId,updatedAt:now,version:item.version+1});
  const updated=await ctx.db.get(item._id);assertItemOwner(updated,actor.ownerId);
  await updateCounters(ctx,item,updated);
  await recordCommand(ctx,{owner:actor.ownerId,idempotencyKey:args.idempotencyKey,command,actor:receiptActor,item:updated,eventType:"reviewed",summary:"AI withdrew its own suggestion.",now});return {item:await queueForPerson(ctx,updated,false),deduplicated:false};
 }
});

/** Person-only origin read. Some FH building blocks have no standalone record route. */
export const getQueueOrigin = mutation({
 args:{vaultOwnerId:v.string(),queueItemId:v.id("queueItems")},
 handler:async(ctx,args)=>{
  const decision=await authorizeWebsitePersonTenantMutation(ctx,"queue.getQueueOrigin",args.vaultOwnerId);assertQueueTenantAllowed(decision);
  const item=await ctx.db.get(args.queueItemId);assertItemOwner(item,decision.owner);
  if(!item.fromRecord)return null;
  const table=queueContextTables[item.fromRecord.kind as keyof typeof queueContextTables];
  const id=table?ctx.db.normalizeId(table,item.fromRecord.refId):null;const row=id?await ctx.db.get(id):null;
  if(!row || !("vaultOwnerId" in row) || !matchesVaultOwner(row.vaultOwnerId,decision.owner))return null;
  const projected=await queueForPerson(ctx,item);
  const text=row as unknown as {description?:string;summary?:string;label?:string;value?:string;status?:string;updatedAt?:number;personId?:string};
  const direct={person:"people",place:"places",story:"stories"} as Record<string,string>;
  const href=direct[item.fromRecord.kind]?`/app/${direct[item.fromRecord.kind]}/${encodeURIComponent(item.fromRecord.refId)}`:text.personId?`/app/people/${encodeURIComponent(text.personId)}`:null;
  return {title:"fromRecordTitle" in projected?String(projected.fromRecordTitle):item.fromRecord.kind,kind:item.fromRecord.kind,description:text.description||text.summary||text.label||null,value:text.value??null,status:text.status??null,updatedAt:text.updatedAt??null,href};
 }
});

/** Ship-time only, person by person. Dry runs report counts; live runs add counters only.
 * Marker writes make retries and concurrent ordinary Queue edits idempotent. Never maps state in storage. */
export const backfillQueueCounters = internalMutation({
 args:{vaultOwnerId:v.string(),cursor:v.union(v.string(),v.null()),dryRun:v.boolean()},
 handler:async(ctx,args)=>{
  const counter=args.dryRun?null:await ensureCounters(ctx,args.vaultOwnerId);
  if(counter?.lastBackfillResult&&counter.lastBackfillCursor===args.cursor)return counter.lastBackfillResult;
  if(counter&&args.cursor!==(counter.backfillCursor??null))throw new Error("Resume counter backfill from its recorded cursor, or restart at null after completion");
  const page=await ctx.db.query("queueItems").withIndex("by_owner",q=>q.eq("vaultOwnerId",args.vaultOwnerId)).paginate({numItems:100,cursor:args.cursor});
  let suggestions=0,needsInput=0,changed=0;
  for(const item of page.page){const value=contribution(item);suggestions+=value.suggestions;needsInput+=value.input;if(!item.counterIncluded){changed++;if(!args.dryRun)await updateCounters(ctx,null,item,{pulse:false});}}
  const result={scanned:page.page.length,changed,suggestions,needsInput,isDone:page.isDone,continueCursor:page.continueCursor};
  if(counter)await ctx.db.patch(counter._id,{ready:page.isDone||counter.ready,backfillCursor:page.isDone?null:page.continueCursor,lastBackfillCursor:args.cursor,lastBackfillResult:result});
  return result;
 }
});

/** Reversible Queue archive uses the existing archive power, never a flag-clearing escape. */
export const agentArchiveQueueItem = internalMutation({
 args:{principal:principalValidator,queueItemId:v.id("queueItems"),expectedVersion:v.number(),idempotencyKey:v.string(),restore:v.optional(v.boolean())},
 handler:async(ctx,args)=>{
  const actor=verifyPrincipal(args.principal,"get_queue_item");
  const item=await ctx.db.get(args.queueItemId);assertItemOwner(item,actor.ownerId);
  if(!args.restore&&queueIdentity(item).needsInput)throw new Error('MCP_FAMILY_HISTORY_ERROR:'+JSON.stringify({code:"FORBIDDEN",message:"Only the person can clear Needs your input",recovery:"Ask the person to answer or clear the flag."}));
  verifyPrincipal(args.principal,"archive_queue_item");
  if(item.suggestionStatus==="open"||["dismissed","withdrawn"].includes(item.suggestionStatus??""))throw new Error("Only the person can review suggestions; withdraw only your own untouched suggestion");
  if(item.authority.actorId!==actor.actorId||item.authority.actorKind!==actor.actorKind)throw new Error("This AI is not assigned to the Queue item");
  if(!item.authority.operations.includes("queue:update"))throw new Error("Queue item authority does not include queue:update");
  if(!args.restore)assertAgentAuthority(item,{kind:actor.actorKind,id:actor.actorId,credentialId:args.principal.credentialId},"queue:update");
  const command=args.restore?"ai-restore":"ai-archive",receiptActor={kind:actor.actorKind,id:args.principal.credentialId};
  const replay=await existingReceipt(ctx,{owner:actor.ownerId,idempotencyKey:args.idempotencyKey,command,actor:receiptActor});if(replay)return replay;
  assertVersion(item,args.expectedVersion);const now=Date.now();
  await ctx.db.patch(item._id,{archivedAt:args.restore?undefined:now,archivedBy:args.restore?undefined:args.principal.credentialId,...(!args.restore?{activeActorId:undefined,activeActorKind:undefined,activeCredentialId:undefined,leaseExpiresAt:undefined}:{}),version:item.version+1,updatedAt:now});
  const updated=await ctx.db.get(item._id);assertItemOwner(updated,actor.ownerId);await updateCounters(ctx,item,updated);
  await recordCommand(ctx,{owner:actor.ownerId,idempotencyKey:args.idempotencyKey,command,actor:receiptActor,item:updated,eventType:"reviewed",summary:args.restore?"AI restored the Queue item.":"AI archived the Queue item.",now});
  return {item:await queueForPerson(ctx,updated,false),deduplicated:false};
 }
});

const queueWriteTarget = {
  queueItemId: v.id("queueItems"),
  expectedVersion: v.number(),
};
const queueLease = { leaseMs: v.number(), nextStep: v.string() };

/** Hosted MCP writes check the credential, live grant and current item in the
 * same transaction as the command, including when the command returns a receipt.
 */
export const writeFromConnection = internalMutation({
  args: {
    grantId: v.optional(v.string()),
    identity: v.object({ subject: v.string(), issuer: v.string(), clientId: v.string() }),
    idempotencyKey: v.string(),
    command: v.union(
      v.object({
        action: v.literal("add"), directive: v.string(),
        addedBy: v.union(v.literal("ai_on_request"), v.literal("ai_suggestion")),
        reason: v.optional(v.string()), options: v.optional(v.array(v.string())),
        evidence: v.optional(v.array(v.string())), fromRecord: v.optional(contextValidator),
        nextRetryAt: v.optional(v.number()), maxRetries: v.optional(v.number()),
      }),
      v.object({ action: v.literal("withdraw"), ...queueWriteTarget }),
      v.object({ action: v.literal("claim"), ...queueWriteTarget, ...queueLease }),
      v.object({ action: v.literal("checkpoint"), ...queueWriteTarget, ...queueLease }),
      v.object({ action: v.literal("request_user_action"), ...queueWriteTarget, requiredAction: v.string() }),
      v.object({ action: v.literal("complete"), ...queueWriteTarget, resultSummary: v.string(), resultRefs: v.optional(v.array(v.string())) }),
      v.object({
        action: v.literal("fail"), ...queueWriteTarget, failureCode: v.string(),
        failureSummary: v.string(), retryable: v.boolean(), nextRetryAt: v.optional(v.number()),
      }),
      v.object({ action: v.union(v.literal("archive"), v.literal("restore")), ...queueWriteTarget }),
    ),
  },
  handler: async (ctx, args): Promise<{ item: QueueItem; deduplicated: boolean }> => {
    const { command, identity, idempotencyKey } = args;
    const owner = identity.subject;
    const toolName = command.action === "add" ? "family_history_add_queue"
      : command.action === "withdraw" ? "family_history_withdraw_suggestion"
      : "family_history_update_queue";
    const grant = await assertGrantPermits(ctx, { owner, grantId: args.grantId, principal: identity, toolName, input: command });
    if (!grant) throw new Error("Queue write requires an approved connection");
    const principal = {
      ownerId: owner, actorId: "oauth-chosen-ai", actorKind: "chosen_ai" as const,
      credentialId: `${identity.issuer}#${identity.clientId}`, scopes: queueScopesForGrant(effectiveScopes(grant)),
    };
    // Match the key format used by each existing command, including legacy receipts.
    const usesRawKey = command.action === "add" || command.action === "withdraw" ||
      command.action === "archive" || command.action === "restore";
    const receiptKey = usesRawKey ? idempotencyKey : cleanIdempotencyKey(idempotencyKey);
    const receipt = await ctx.db.query("queueCommandReceipts")
      .withIndex("by_owner_key", q => q.eq("vaultOwnerId", owner).eq("idempotencyKey", receiptKey))
      .unique();
    if (command.action === "add") {
      if (receipt?.command === "add" && receipt.actorId === principal.credentialId) {
        const item = await ctx.db.get(receipt.queueItemId);
        assertItemOwner(item, owner);
        // Re-evaluate the original context when a retry supplies different fields.
        await assertGrantPermits(ctx, {
          owner, grantId: args.grantId, principal: identity, toolName,
          input: { addedBy: item.addedBy, fromRecord: item.fromRecord },
        });
      }
      return ctx.runMutation(internal.queue.agentAddQueueItem, {
        principal, connectionId: grant._id, idempotencyKey, directive: command.directive,
        addedBy: command.addedBy, reason: command.reason, options: command.options,
        evidence: command.evidence, fromRecord: command.fromRecord,
        nextRetryAt: command.nextRetryAt, maxRetries: command.maxRetries,
      });
    }

    const item = await ctx.db.get(command.queueItemId);
    assertItemOwner(item, owner);
    if (grant.boundary.kind === "selected_people" && !suggestionWithinPeople(item, grant.boundary.personIds ?? [])) {
      throw new Error("Suggestion is outside this connection's approved reach");
    }
    if (receipt && receipt.queueItemId !== command.queueItemId) {
      throw new Error("Idempotency key was already used for a different Queue item");
    }
    const common = { principal, queueItemId: command.queueItemId, expectedVersion: command.expectedVersion, idempotencyKey };
    switch (command.action) {
      case "withdraw":
        return ctx.runMutation(internal.queue.agentWithdrawSuggestion, common);
      case "archive":
      case "restore":
        return ctx.runMutation(internal.queue.agentArchiveQueueItem, { ...common, restore: command.action === "restore" });
      case "claim":
        return ctx.runMutation(internal.queue.agentClaimQueueItem, { ...common, leaseMs: command.leaseMs, nextStep: command.nextStep });
      case "checkpoint":
        return ctx.runMutation(internal.queue.agentCheckpointQueueItem, { ...common, leaseMs: command.leaseMs, nextStep: command.nextStep });
      case "request_user_action":
        return ctx.runMutation(internal.queue.agentRequestUserAction, { ...common, requiredAction: command.requiredAction });
      case "complete":
        return ctx.runMutation(internal.queue.agentCompleteQueueItem, { ...common, resultSummary: command.resultSummary, resultRefs: command.resultRefs });
      case "fail":
        return ctx.runMutation(internal.queue.agentFailQueueItem, {
          ...common, failureCode: command.failureCode, failureSummary: command.failureSummary,
          retryable: command.retryable, nextRetryAt: command.nextRetryAt,
        });
    }
  },
});

/** Read preflight for new suggestion rows only; ordinary AWL-0015 Queue reach is unchanged. */
export const suggestionReachInternal=internalQuery({
 args:{vaultOwnerId:v.string(),queueItemId:v.id("queueItems"),personIds:v.array(v.string())},
 handler:async(ctx,args)=>{const item=await ctx.db.get(args.queueItemId);return !!item&&matchesVaultOwner(item.vaultOwnerId,args.vaultOwnerId)&&suggestionWithinPeople(item,args.personIds);}
});

export const listEvidenceDecisions = mutation({
  args: {
    vaultOwnerId: v.string(),
    view: v.union(v.literal("open"), v.literal("ledger"), v.literal("resolved")),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const { owner } = await authorizeWebsitePersonTenantMutation(ctx, "queue.listEvidenceDecisions", args.vaultOwnerId);
    return evidenceDecisionPage(ctx, owner, args.view, args.paginationOpts);
  },
});

export const promoteSourcedProposedRelationships = evidenceMutation({
  args: { vaultOwnerId: v.string(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const { owner } = await authorizeWebsitePersonTenantMutation(ctx, "queue.promoteSourcedProposedRelationships", args.vaultOwnerId);
    const { page, isDone, continueCursor } = await proposedRelationshipPage(ctx, owner, args.cursor ?? null);
    const promotionDecisionIds: Id<"evidenceDecisions">[] = [];
    let skippedConflictCount = 0;
    let skippedUnsourcedCount = 0;
    let skippedReviewCount = 0;
    for (const edge of page) {
      const review = await reviewProposedRelationship(ctx, owner, edge, true);
      if (review.reason === "supported") {
        promotionDecisionIds.push(await recordOwnerRelationshipPromotion(ctx, owner, edge, review.evidenceIds ?? []));
      } else if (review.reason === "conflict") {
        skippedConflictCount++;
      } else if (review.reason === "missing_evidence") {
        skippedUnsourcedCount++;
      } else {
        skippedReviewCount++;
      }
    }
    return {
      promotedCount: promotionDecisionIds.length, skippedConflictCount, skippedUnsourcedCount, skippedReviewCount,
      promotionDecisionIds, hasMore: !isDone, nextCursor: isDone ? null : continueCursor,
    };
  },
});

export const undoSourcedRelationshipPromotions = evidenceMutation({
  args: { vaultOwnerId: v.string(), decisionIds: v.array(v.id("evidenceDecisions")) },
  handler: async (ctx, args) => {
    const { owner } = await authorizeWebsitePersonTenantMutation(ctx, "queue.undoSourcedRelationshipPromotions", args.vaultOwnerId);
    if (args.decisionIds.length > RELATIONSHIP_PROMOTION_PAGE_SIZE) throw new Error("Undo one page of promotions at a time.");
    let undoneCount = 0;
    for (const id of new Set(args.decisionIds)) {
      if (await undoOwnerRelationshipPromotion(ctx, owner, id)) undoneCount++;
    }
    return { undoneCount };
  },
});

export const undoAutoAccept = evidenceMutation({
  args: { vaultOwnerId: v.string(), decisionId: v.id("evidenceDecisions") },
  handler: async (ctx, args) => {
    const { owner } = await authorizeWebsitePersonTenantMutation(ctx, "queue.undoAutoAccept", args.vaultOwnerId);
    await undoEvidenceAcceptance(ctx, owner, args.decisionId);
  },
});

export const resolveEvidenceDecision = evidenceMutation({
  args: {
    vaultOwnerId: v.string(),
    decisionId: v.id("evidenceDecisions"),
    expectedUpdatedAt: v.number(),
    action: v.union(v.literal("accept"), v.literal("reject"), v.literal("dismiss")),
    choiceId: v.optional(v.string()),
    versions: v.array(v.object({ id: v.string(), updatedAt: v.number() })),
  },
  handler: async (ctx, args) => {
    const { owner } = await authorizeWebsitePersonTenantMutation(ctx, "queue.resolveEvidenceDecision", args.vaultOwnerId);
    await resolveDecision(ctx, owner, args);
  },
});
