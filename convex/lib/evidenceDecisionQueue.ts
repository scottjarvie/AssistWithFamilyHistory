import type { PaginationOptions } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../searchServer";
import { authorizeOwnedReferenceMutation } from "../access";
import { confidenceDetails, effectiveConfidence } from "../../lib/vault/confidence";
import { memoryLinks } from "../../lib/queue/decisionPreview";
import { ownedActive } from "./evidenceDecisions";

type Decision = Doc<"evidenceDecisions">;
type TargetId = Decision["targetId"];
type RecordForDecision = NonNullable<Awaited<ReturnType<typeof loadRecord>>>;
type Choice = {
  id: string;
  title: string;
  detail?: string;
  sources: { title: string; page?: string; excerpt?: string }[];
  confidenceScore?: number;
  confidenceBasis?: string;
  updatedAt: number;
  rejected: boolean;
  href?: string;
  thumbnail?: string;
  memoryHref?: string;
};

function loadRecord(ctx: QueryCtx, id: TargetId) {
  return ctx.db.get(id);
}

const personName = (person: Doc<"persons">) => [person.name.given, person.name.surname].filter(Boolean).join(" ");
const personHref = (person: Doc<"persons">) => `/app/people/${encodeURIComponent(person.fsId ?? person._id)}`;
async function describe(ctx: QueryCtx, owner: string, row: RecordForDecision): Promise<Choice> {
  const result: Choice = {
    id: row._id, title: "Vault record", updatedAt: row.updatedAt,
    sources: [], rejected: false, ...confidenceDetails("confidenceScore" in row || "confidenceBasis" in row ? row : {}),
  };
  if ("factType" in row) {
    const [person, source, citation] = await Promise.all([
      ctx.db.get(row.personId), ctx.db.get(row.sourceId), ctx.db.get(row.citationId),
    ]);
    result.title = `${row.label} · ${row.value}`;
    result.detail = [ownedActive(person, owner) ? personName(person) : undefined, row.date, row.place].filter(Boolean).join(" · ");
    result.rejected = row.status === "rejected";
    result.confidenceScore = effectiveConfidence(row);
    if (ownedActive(person, owner)) result.href = personHref(person);
    if (ownedActive(source, owner)) result.sources = [{
      title: source.title, page: ownedActive(citation, owner) ? citation.page : undefined,
      excerpt: (row.originalText ?? (ownedActive(citation, owner) ? citation.extractedText : undefined))?.slice(0, 500),
    }];
  } else if ("person1" in row) {
    const [first, second, links] = await Promise.all([
      ctx.db.get(row.person1), ctx.db.get(row.person2),
      ctx.db.query("citationLinks").withIndex("by_owner_target", q =>
        q.eq("vaultOwnerId", owner).eq("targetType", "relationship").eq("targetId", row._id)).take(5),
    ]);
    const citations = await Promise.all(links.map(link => ctx.db.get(link.citationId)));
    result.sources = (await Promise.all(citations.map(async citation => {
      if (!ownedActive(citation, owner)) return null;
      const source = await ctx.db.get(citation.sourceId);
      return ownedActive(source, owner) ? { title: source.title, page: citation.page, excerpt: citation.extractedText?.slice(0, 500) } : null;
    }))).filter(source => source !== null);
    result.title = [first, second].map(person => ownedActive(person, owner) ? personName(person) : "Person unavailable").join(" and ");
    result.detail = row.type === "ParentChild" ? `${row.childRelationType ?? "Unspecified"} parent–child relationship` : row.type;
    result.rejected = row.reviewStatus === "rejected";
    if (ownedActive(second, owner)) result.href = personHref(second);
  } else if ("from" in row) {
    const people = await Promise.all([row.from, row.to].map(end => {
      const id = end.kind === "person" ? ctx.db.normalizeId("persons", end.id) : null;
      return id ? ctx.db.get(id) : null;
    }));
    result.title = people.map(person => ownedActive(person, owner) ? personName(person) : "Record unavailable").join(" and ");
    result.detail = row.reason;
    result.rejected = row.state === "rejected";
    if (ownedActive(people[0], owner)) result.href = personHref(people[0]);
  } else if ("name" in row) {
    result.title = personName(row);
    result.href = personHref(row);
  } else if ("personIds" in row) {
    Object.assign(result, memoryLinks(row));
    result.title = row.title;
    const [person, source] = await Promise.all([
      row.personIds[0] ? ctx.db.get(row.personIds[0]) : null,
      row.sourceId ? ctx.db.get(row.sourceId) : null,
    ]);
    if (ownedActive(person, owner)) result.href = personHref(person);
    if (ownedActive(source, owner)) result.sources = [{ title: source.title }];
    result.rejected = row.reviewStatus === "rejected";
  } else {
    result.title = row.title;
    result.href = `/app/stories/${encodeURIComponent(row._id)}`;
  }
  return result;
}

export async function evidenceDecisionPage(
  ctx: QueryCtx, owner: string, view: "open" | "ledger" | "resolved", pagination: PaginationOptions,
) {
  const ledger = view === "ledger";
  const limit = { ...pagination, numItems: Math.max(1, Math.min(20, pagination.numItems)) };
  let isDone: boolean;
  let continueCursor: string;
  let decisions: (Decision | null)[];
  if (ledger) {
    const result = await ctx.db.query("evidenceDecisionEvents").withIndex("by_owner_action", q =>
      q.eq("vaultOwnerId", owner).eq("action", "auto_accepted")).order("desc").paginate(limit);
    decisions = await Promise.all(result.page.map(event => ctx.db.get(event.decisionId)));
    ({ isDone, continueCursor } = result);
  } else {
    const result = await ctx.db.query("evidenceDecisions").withIndex("by_owner_state", q =>
      q.eq("vaultOwnerId", owner).eq("state", view)).order("desc").paginate(limit);
    decisions = result.page;
    ({ isDone, continueCursor } = result);
  }
  const page = await Promise.all(decisions.filter(row => ownedActive(row, owner)).map(async decision => {
    const [record, ...alternatives] = await Promise.all([
      loadRecord(ctx, decision.targetId), ...decision.competingIds.slice(0, 40).map(id => loadRecord(ctx, id)),
    ]);
    const history = await ctx.db.query("evidenceDecisionEvents").withIndex("by_decision", q =>
      q.eq("decisionId", decision._id)).order("desc").take(8);
    const choices = await Promise.all([record, ...alternatives].filter(row => ownedActive(row, owner)).map(row => describe(ctx, owner, row)));
    const acceptance = history.find(event => event.action === "auto_accepted");
    return {
      id: decision._id, state: decision.state, kind: decision.kind, reason: decision.reason,
      updatedAt: decision.updatedAt, proposedChange: decision.proposedChange, choices,
      canUndo: decision.state === "auto_accepted" && ownedActive(record, owner) && acceptance?.recordUpdatedAt === record.updatedAt &&
        ("factType" in record ? record.status === "ai_accepted" : "reviewStatus" in record && record.reviewStatus === "ai_accepted"),
      history: history.filter(event => event.vaultOwnerId === owner)
        .map(event => ({ id: event._id, action: event.action, at: event._creationTime, reason: event.reason, targetId: event.targetId,
          confidenceScore: event.confidenceScore, confidenceBasis: event.confidenceBasis, clientId: event.clientId, evidenceIds: event.evidenceIds })),
    };
  }));
  return { page, isDone, continueCursor };
}

async function ownedDecision(ctx: MutationCtx, owner: string, id: Id<"evidenceDecisions">, functionName: string) {
  return authorizeOwnedReferenceMutation(ctx, functionName, owner, await ctx.db.get(id), "Evidence decision");
}

export async function undoEvidenceAcceptance(ctx: MutationCtx, owner: string, id: Id<"evidenceDecisions">) {
  const name = "queue.undoAutoAccept";
  const decision = await ownedDecision(ctx, owner, id, name);
  const accepted = await ctx.db.query("evidenceDecisionEvents").withIndex("by_decision", q => q.eq("decisionId", id)).first();
  if (decision.state === "open" && decision.reason === "undone") return;
  if (decision.state !== "auto_accepted" || accepted?.action !== "auto_accepted" || accepted.vaultOwnerId !== owner) {
    throw new Error("This item is no longer automatically accepted.");
  }
  const record = await authorizeOwnedReferenceMutation(ctx, name, owner, await loadRecord(ctx, decision.targetId), "Vault record");
  if (accepted.recordUpdatedAt !== record.updatedAt || !ownedActive(record, owner)) {
    throw new Error("This record changed after acceptance. Open the record to review its current state.");
  }
  const now = Date.now();
  if ("factType" in record && record.status === "ai_accepted") {
    await ctx.db.patch(record._id, { status: "candidate", humanEditedAt: now, updatedAt: now });
  } else if ("person1" in record && record.reviewStatus === "ai_accepted") {
    await ctx.db.patch(record._id, { reviewStatus: "proposed", humanEditedAt: now, updatedAt: now });
  } else if ("personIds" in record && record.reviewStatus === "ai_accepted") {
    await ctx.db.patch(record._id, { reviewStatus: "unreviewed", privacyLevel: "private", aiUseAllowed: false,
      privacyReviewNote: "Automatic read-back was undone. Review this media before allowing AI use.", updatedAt: now });
  } else {
    throw new Error("This item is no longer automatically accepted.");
  }
  await ctx.db.patch(id, { state: "open", reason: "undone", updatedAt: now });
  await ctx.db.insert("evidenceDecisionEvents", {
    vaultOwnerId: owner, decisionId: id, targetId: decision.targetId, action: "undone", reason: "undone",
    competingIds: [], evidenceIds: accepted.evidenceIds,
  });
}

export async function resolveEvidenceDecision(ctx: MutationCtx, owner: string, args: {
  decisionId: Id<"evidenceDecisions">;
  expectedUpdatedAt: number;
  action: "accept" | "reject" | "dismiss";
  choiceId?: string;
  versions: { id: string; updatedAt: number }[];
}) {
  const name = "queue.resolveEvidenceDecision";
  const decision = await ownedDecision(ctx, owner, args.decisionId, name);
  if (decision.state !== "open" || decision.updatedAt !== args.expectedUpdatedAt) {
    throw new Error("This decision changed. Refresh the Queue before deciding.");
  }
  const now = Date.now();
  const evidenceIds: Doc<"evidenceDecisionEvents">["evidenceIds"] = [];
  let chosen = decision.targetId;
  if (args.action !== "dismiss") {
    const ids = [...new Set([decision.targetId, ...decision.competingIds])];
    chosen = ids.find(id => id === (args.choiceId ?? decision.targetId))!;
    if (!chosen) throw new Error("Choose one of the options shown.");
    const versions = new Map(args.versions.map(row => [row.id, row.updatedAt]));
    const reviewed = args.action === "accept" ? ids : [chosen];
    for (const id of reviewed) {
      const record = await authorizeOwnedReferenceMutation(ctx, name, owner, await loadRecord(ctx, id), "Vault record");
      // An archived alternative disappears on refresh. A stale screen should still recheck the choice.
      if (id !== chosen && !versions.has(id) && "archivedAt" in record && record.archivedAt !== undefined) continue;
      if (!ownedActive(record, owner) || versions.get(id) !== record.updatedAt) {
        throw new Error("An option changed. Refresh the Queue before deciding.");
      }
      const isWinner = args.action === "accept" && id === chosen;
      if ("factType" in record) {
        if (isWinner && record.status === "rejected") throw new Error("This claim was rejected.");
        evidenceIds.push(record.citationId, record.sourceId);
        await ctx.db.patch(record._id, { status: isWinner ? "accepted" : "rejected", conflictReason: undefined, humanEditedAt: now, updatedAt: now });
      } else if ("person1" in record) {
        if (isWinner && record.reviewStatus === "rejected") throw new Error("This relationship was rejected.");
        await ctx.db.patch(record._id, {
          reviewStatus: isWinner ? "accepted" : "rejected", humanEditedAt: now, updatedAt: now,
          ...(isWinner && (record.reviewStatus === "ai_accepted" || record.reviewStatus === "proposed") ? { privateEvidenceReview: true } : {}),
        });
      } else if ("name" in record && decision.kind === "living_person" && !decision.proposedChange && isWinner) {
        // Confirm the private starting record through its decision history.
      } else if ("from" in record && record.relation === "possibly_same_as") {
        if (record.state !== "proposed") throw new Error("This possible match already has a decision.");
        await ctx.db.patch(record._id, { state: isWinner ? "accepted" : "rejected", updatedAt: now });
      } else {
        throw new Error("Open the record to complete this review.");
      }
      if (id !== decision.targetId) {
        const related = await ctx.db.query("evidenceDecisions").withIndex("by_owner_target", q =>
          q.eq("vaultOwnerId", owner).eq("targetId", id)).unique();
        if (related && related.state !== "resolved" && related.competingIds.every(option => reviewed.includes(option))) {
          await ctx.db.patch(related._id, { state: "resolved", updatedAt: now });
          await ctx.db.insert("evidenceDecisionEvents", { vaultOwnerId: owner, decisionId: related._id, targetId: id,
            action: "resolved", reason: isWinner ? "accepted" : "rejected", competingIds: related.competingIds, evidenceIds: [] });
        }
      }
    }
  }
  await ctx.db.patch(decision._id, { state: "resolved", updatedAt: now });
  await ctx.db.insert("evidenceDecisionEvents", {
    vaultOwnerId: owner, decisionId: decision._id, targetId: chosen,
    action: args.action === "dismiss" ? "dismissed" : "resolved",
    reason: args.action === "accept" ? "accepted" : args.action === "reject" ? "rejected" : "dismissed",
    competingIds: decision.competingIds, evidenceIds: [...new Set(evidenceIds)],
  });
}
