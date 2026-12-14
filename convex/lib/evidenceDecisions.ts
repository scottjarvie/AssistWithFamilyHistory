import { getConvexSize, type Value } from "convex/values";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import { authorizeOwnedReferenceMutation } from "../access";
import type { MutationCtx, QueryCtx } from "../searchServer";
import { evaluateAutoAccept, type AutoAcceptReason } from "../../lib/vault/autoAccept";
import { confidenceDetails, effectiveConfidence } from "../../lib/vault/confidence";

type Decision = Doc<"evidenceDecisions">;
type Evidence = Id<"sources"> | Id<"citations">;
type Claim = Doc<"sourceFacts">;
type Relationship = Doc<"relationships">;
type DecisionActor = Pick<Doc<"evidenceDecisionEvents">, "grantId" | "operationId" | "clientId">;
const scanLimit = 40;

export function ownedActive<T extends { vaultOwnerId?: string; archivedAt?: number }>(row: T | null, owner: string): row is T {
  return row !== null && row.vaultOwnerId === owner && row.archivedAt === undefined;
}

export function isKnownDeceased(person: Doc<"persons"> | null, owner: string) {
  return ownedActive(person, owner) && person.living === false && !person.livingStatusUnknown;
}

export async function activeCitation(ctx: QueryCtx, owner: string, id: Id<"citations">, get = ctx.db.get.bind(ctx.db)) {
  const citation = await get(id);
  if (!ownedActive(citation, owner) || !citation.isEvidence || citation.conflictsWith?.length) return null;
  const source = await get(citation.sourceId);
  return ownedActive(source, owner) ? citation : null;
}

export async function recordEvidenceDecision(
  ctx: MutationCtx,
  owner: string,
  kind: Decision["kind"],
  targetId: Decision["targetId"],
  reason: AutoAcceptReason | "supported",
  options: {
    competingIds?: Decision["competingIds"];
    proposedChange?: string;
    evidenceIds?: Evidence[];
    record?: { updatedAt: number; confidenceScore?: number; confidenceBasis?: string; confidence?: Claim["confidence"] };
    actor?: DecisionActor;
  } = {},
) {
  const before = await ctx.db.query("evidenceDecisions").withIndex("by_owner_target", q =>
    q.eq("vaultOwnerId", owner).eq("targetId", targetId)).unique();
  const accepted = reason === "supported";
  const competingIds = options.competingIds ?? [];
  const patch = { reason, competingIds, proposedChange: options.proposedChange, state: accepted ? "auto_accepted" as const : "open" as const, updatedAt: Date.now() };
  if (before && before.state !== "open" && !options.proposedChange) return;
  if (before && !accepted && before.reason === "undone") return;
  const id = before?._id ?? await ctx.db.insert("evidenceDecisions", { vaultOwnerId: owner, kind, targetId, ...patch });
  if (before) await ctx.db.patch(id, patch);
  if (accepted) {
    await ctx.db.insert("evidenceDecisionEvents", {
      vaultOwnerId: owner, decisionId: id, targetId, action: "auto_accepted", reason,
      evidenceIds: options.evidenceIds ?? [], competingIds, recordUpdatedAt: options.record?.updatedAt,
      ...confidenceDetails({ ...options.record, confidenceScore: effectiveConfidence(options.record ?? {}) }), ...options.actor,
    });
  }
}

const normalize = (input?: string) => input?.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ") ?? "";
const different = (a?: string, b?: string) => Boolean(a && b && normalize(a) !== normalize(b));
const isBurialClaim = (claim: Pick<Claim, "factType" | "label">) =>
  claim.factType === "burial" || (claim.factType === "other" && /^(burial|interment)$/i.test(claim.label.trim()));

function sameFacet(a: Claim, b: Claim) {
  if (isBurialClaim(a) && isBurialClaim(b)) return true;
  if (a.factType !== b.factType) return false;
  if (a.factType === "other") return normalize(a.label) === normalize(b.label);
  if (["census_residence", "residence", "occupation"].includes(a.factType)) return !different(a.date, b.date);
  return true;
}

const DATE_TOKEN = /^(?:\d{1,4}(?:st|nd|rd|th)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|abt|about|circa|ca|c|bef|before|aft|after|est|cal|bet|between|and|to|or|from|in|of|the)$/i;
const looksLikeDate = (text?: string) => {
  if (!text) return false;
  const tokens = text.trim().split(/[\s,./\-–—]+/).filter(Boolean);
  if (tokens.length === 0 || !tokens.every((token) => DATE_TOKEN.test(token))) return false;
  return tokens.some((token) =>
    /^\d{3,4}$/.test(token) ||
    /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i.test(token),
  );
};
const burialDateForCompare = (claim: Claim) => {
  if (claim.date) return claim.date;
  const hasDate = /date|year/i.test(claim.label);
  const hasPlace = /place|cemetery|location/i.test(claim.label);
  if (hasDate && !hasPlace) return claim.value;
  if (!hasDate && !hasPlace && looksLikeDate(claim.value)) return claim.value;
  return undefined;
};
const burialPlaceForCompare = (claim: Claim) => {
  if (claim.place) return claim.place;
  const hasDate = /date|year/i.test(claim.label);
  const hasPlace = /place|cemetery|location/i.test(claim.label);
  if (hasPlace && !hasDate) return claim.value;
  if (!hasDate && !hasPlace && !looksLikeDate(claim.value)) return claim.value;
  return undefined;
};

function conflictingBurialClaims(a: Claim, b: Claim) {
  const aDate = burialDateForCompare(a);
  const bDate = burialDateForCompare(b);
  const aPlace = burialPlaceForCompare(a);
  const bPlace = burialPlaceForCompare(b);
  if (different(aDate, bDate) || different(aPlace, bPlace)) return true;
  const aUnclassified = !aDate && !aPlace;
  const bUnclassified = !bDate && !bPlace;
  if (aUnclassified && bUnclassified) {
    return different(a.value, b.value);
  }
  if (aUnclassified || bUnclassified) {
    const combined = normalize((aUnclassified ? a : b).value);
    const otherDate = aUnclassified ? bDate : aDate;
    const otherPlace = aUnclassified ? bPlace : aPlace;
    if (otherDate && !combined.includes(normalize(otherDate))) return true;
    if (otherPlace && !combined.includes(normalize(otherPlace))) return true;
  }
  return false;
}

function conflictingClaims(a: Claim, b: Claim) {
  if (!sameFacet(a, b)) return false;
  if (different(a.date, b.date) || different(a.place, b.place)) return true;
  if (isBurialClaim(a) && isBurialClaim(b)) return conflictingBurialClaims(a, b);
  const sameLabel = normalize(a.label) === normalize(b.label);
  const bothUnstructured = !a.date && !a.place && !b.date && !b.place;
  return (sameLabel || bothUnstructured) && different(a.value, b.value);
}

export async function assessClaim(
  ctx: MutationCtx, owner: string, claim: Claim,
  supplied: { confidence?: Claim["confidence"]; confidenceScore?: number },
  actor?: DecisionActor,
) {
  if (claim.status !== "candidate" && claim.status !== "conflict") return;
  const burialClaim = isBurialClaim(claim);
  const [person, citation, primarySiblings, legacyBurialSiblings] = await Promise.all([
    ctx.db.get(claim.personId), activeCitation(ctx, owner, claim.citationId),
    ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
      q.eq("vaultOwnerId", owner).eq("personId", claim.personId).eq("factType", claim.factType)).take(scanLimit + 1),
    burialClaim
      ? ctx.db.query("sourceFacts").withIndex("by_owner_person_fact_type", q =>
          q.eq("vaultOwnerId", owner).eq("personId", claim.personId).eq("factType", claim.factType === "burial" ? "other" : "burial")).take(scanLimit + 1)
      : Promise.resolve([]),
  ]);
  const siblingsOverflow = primarySiblings.length > scanLimit || legacyBurialSiblings.length > scanLimit;
  const siblings = burialClaim
    ? [...primarySiblings, ...legacyBurialSiblings.filter(row => isBurialClaim(row))]
    : primarySiblings;
  const priorHumanDecision = siblings.some(row => row._id !== claim._id &&
    (row.status === "rejected" || row.status === "candidate" && row.humanEditedAt !== undefined) &&
    sameFacet(row, claim) && normalize(row.value) === normalize(claim.value) && !conflictingClaims(row, claim));
  const others = siblings.filter(row => row._id !== claim._id && row.status !== "rejected");
  const competitors = others.filter(row => conflictingClaims(row, claim) || (sameFacet(row, claim) && row.status === "conflict"));
  const validCitation = citation?.sourceId === claim.sourceId ? citation : null;
  const matching = others.filter(row => row.sourceId !== claim.sourceId && sameFacet(row, claim) && !conflictingClaims(row, claim)
    && normalize(row.value) === normalize(claim.value));
  const corroborated = (await Promise.all(matching.map(row => activeCitation(ctx, owner, row.citationId))))
    .some((row, index) => row?.sourceId === matching[index].sourceId);
  const vital = claim.factType === "birth" ? person?.birth : claim.factType === "death" ? person?.death : undefined;
  const name = [person?.name.given, person?.name.surname].filter(Boolean).join(" ");
  const statedYear = /^\d{4}$/.test(claim.value.trim()) ? Number(claim.value) : undefined;
  const profileConflict = different(claim.date, vital?.date?.original) || different(claim.place, vital?.place?.original)
    || (statedYear !== undefined && vital?.date?.year !== undefined && statedYear !== vital.date.year)
    || (claim.factType === "name" && different(claim.value, name))
    || (claim.factType === "sex" && person?.sex !== "unknown" && different(claim.value, person?.sex));
  const verdict = evaluateAutoAccept({
    kind: "claim", confidenceScore: effectiveConfidence(supplied), hasLinkedEvidence: !!validCitation, corroborated,
    conflict: competitors.length > 0 || claim.status === "conflict" || Boolean(claim.conflictReason) || Boolean(profileConflict),
    livingOrUnknown: !isKnownDeceased(person, owner),
    privacyRisk: claim.factType === "other" && !/^(burial|interment)$/i.test(claim.label.trim()),
    humanOverride: claim.humanEditedAt !== undefined || priorHumanDecision || siblingsOverflow,
  });
  if (verdict.accepted) await ctx.db.patch(claim._id, { status: "ai_accepted" });
  else if (verdict.reason === "conflict" && claim.status !== "conflict") await ctx.db.patch(claim._id, { status: "conflict" });
  await recordEvidenceDecision(ctx, owner, "claim", claim._id, verdict.accepted ? "supported" : verdict.reason, {
    competingIds: competitors.map(row => row._id),
    evidenceIds: validCitation ? [validCitation._id, validCitation.sourceId] : [], record: claim, actor,
  });
}

type Edge = Pick<Relationship, "person1" | "person2" | "type" | "childRelationType" | "treeImportParentSlot" | "facts">;

const sameRelationshipPair = (a: Edge, b: Edge) =>
  a.person1 === b.person1 && a.person2 === b.person2 ||
  a.type === "Couple" && a.person1 === b.person2 && a.person2 === b.person1;

function coupleFactYear(edge: Edge, types: string[]) {
  return edge.facts?.find(fact => types.includes(normalize(fact.type)))?.date?.year;
}

export function conflictingRelationships(a: Edge, b: Edge) {
  if (a.type !== b.type) return false;
  if (sameRelationshipPair(a, b)) {
    if (different(a.childRelationType, b.childRelationType)) return true;
    return Boolean(a.facts?.some(fact => b.facts?.some(other => normalize(fact.type) === normalize(other.type) &&
      (different(fact.date?.original, other.date?.original) || different(fact.place?.original, other.place?.original) ||
        (fact.date?.year !== undefined && other.date?.year !== undefined && fact.date.year !== other.date.year) ||
        (fact.place?.placeId && other.place?.placeId && fact.place.placeId !== other.place.placeId)))));
  }
  if (a.type === "Couple") {
    if (a.person1 !== b.person1 && a.person1 !== b.person2 && a.person2 !== b.person1 && a.person2 !== b.person2) return false;
    const endsBefore = (first: Edge, second: Edge) => {
      const end = coupleFactYear(first, ["divorce", "annulment"]);
      const start = coupleFactYear(second, ["marriage"]);
      return end !== undefined && start !== undefined && end < start;
    };
    // A second spouse needs review unless the facts establish separate unions.
    return !endsBefore(a, b) && !endsBefore(b, a);
  }
  if (a.type !== "ParentChild" || a.person2 !== b.person2) return false;
  if (a.treeImportParentSlot && b.treeImportParentSlot) return a.treeImportParentSlot === b.treeImportParentSlot;
  return false;
}

const relationshipScanLimit = Symbol("relationship scan limit");
const relationshipReadBytes = 512 * 1024;
// Eight worst-case scans, each with room for the one document that can tip
// it over the budget, plus the paginated relationship scan, fit under 16 MiB.
export const RELATIONSHIP_PROMOTION_PAGE_SIZE = 8;
const ownerBatchAccepted = "owner_batch_accepted";

function relationshipReader(ctx: QueryCtx) {
  let bytes = 0;
  function count<T extends Value>(row: T) {
    bytes += getConvexSize(row);
    if (bytes > relationshipReadBytes) throw relationshipScanLimit;
    return row;
  }
  return {
    async get<T extends TableNames>(id: Id<T>) {
      return count(await ctx.db.get(id)) as Doc<T> | null;
    },
    async scan<T extends Value>(query: AsyncIterable<T>) {
      const rows: T[] = [];
      for await (const row of query) {
        if (rows.length === scanLimit) throw relationshipScanLimit;
        rows.push(count(row));
      }
      return rows;
    },
  };
}

type RelationshipReview = {
  reason: AutoAcceptReason | "supported";
  preserveDecision?: boolean;
  competingIds?: Id<"relationships">[];
  evidenceIds?: Evidence[];
  confidenceScore?: number;
};

export async function reviewProposedRelationship(
  ctx: QueryCtx, owner: string, edge: Relationship, ownerTriggered = false,
): Promise<RelationshipReview> {
  if (!ownedActive(edge, owner) || edge.reviewStatus !== "proposed" || edge.humanEditedAt !== undefined) {
    return { reason: "human_override" };
  }
  if (edge.treeImportConflictAlternative) return { reason: "conflict" };
  if (edge.type !== "Couple" &&
      (edge.type !== "ParentChild" || ![undefined, "Biological", "Step"].includes(edge.childRelationType))) {
    return { reason: "privacy" };
  }

  const reader = relationshipReader(ctx);
  try {
    const [previous] = await reader.scan(ctx.db.query("evidenceDecisions").withIndex("by_owner_target", q =>
      q.eq("vaultOwnerId", owner).eq("targetId", edge._id)));
    if (previous?.reason === "conflict" || previous?.competingIds.length) return { reason: "conflict", preserveDecision: true };
    if (previous && (previous.state !== "open" || previous.reason === "undone")) return { reason: "human_override", preserveDecision: true };

    const first = await reader.get(edge.person1);
    const second = await reader.get(edge.person2);
    if (!ownedActive(first, owner) || !ownedActive(second, owner) || first._id === second._id) return { reason: "privacy" };

    const bySecond = (id: Id<"persons">) => ctx.db.query("relationships").withIndex("by_type_person2", q =>
      q.eq("type", edge.type).eq("person2", id));
    const byFirst = (id: Id<"persons">) => ctx.db.query("relationships").withIndex("by_type_person1", q =>
      q.eq("type", edge.type).eq("person1", id));
    const rows = await reader.scan(bySecond(edge.person2));
    if (edge.type === "Couple") {
      rows.push(...await reader.scan(bySecond(edge.person1)), ...await reader.scan(byFirst(edge.person1)),
        ...await reader.scan(byFirst(edge.person2)));
    }
    const otherEdges = [...new Map(rows.map(row => [row._id, row])).values()]
      .filter(row => row.vaultOwnerId === owner && row._id !== edge._id);
    if (otherEdges.some(other => sameRelationshipPair(edge, other) &&
        (other.reviewStatus === "rejected" || other.humanEditedAt !== undefined))) {
      return { reason: "human_override" };
    }

    const active = otherEdges.filter(other => ownedActive(other, owner) && other.reviewStatus !== "rejected");
    const alternatives = active.filter(other => conflictingRelationships(edge, other) ||
      (other.treeImportConflictAlternative && sameRelationshipPair(edge, other)));
    if (edge.type === "ParentChild" && !alternatives.length) {
      const sameLineage = active.filter(other => other.person1 !== edge.person1 &&
        (!edge.treeImportParentSlot || !other.treeImportParentSlot) &&
        (!different(edge.childRelationType, other.childRelationType) || other.childRelationType === "Unknown"));
      const otherParents = new Map<Id<"persons">, Doc<"persons">>();
      for (const id of new Set(sameLineage.map(other => other.person1))) {
        const parent = await reader.get(id);
        if (ownedActive(parent, owner)) otherParents.set(id, parent);
      }
      alternatives.push(...sameLineage.filter(other => otherParents.size >= 2 ||
        first.sex !== "unknown" && first.sex === otherParents.get(other.person1)?.sex));
    }
    if (alternatives.length) return { reason: "conflict", competingIds: alternatives.slice(0, scanLimit).map(row => row._id) };

    async function citationsFor(targetType: "person" | "relationship", targetId: string) {
      const citations: Doc<"citations">[] = [];
      const links = ctx.db.query("citationLinks").withIndex("by_owner_target", q => q.eq("vaultOwnerId", owner)
        .eq("targetType", targetType).eq("targetId", targetId));
      const rows = await reader.scan(links);
      for (const id of new Set(rows.map(link => link.citationId))) {
        const citation = await activeCitation(ctx, owner, id, reader.get);
        if (citation) citations.push(citation);
      }
      return citations;
    }

    const directCitations = await citationsFor("relationship", edge._id);
    const sourceScores = new Map<Id<"sources">, number>();
    let citations: Doc<"citations">[] = [];
    if (directCitations.length) {
      citations = directCitations;
      for (const row of directCitations) {
        const score = effectiveConfidence(row) ?? 0;
        const prior = sourceScores.get(row.sourceId) ?? 0;
        if (score > prior) sourceScores.set(row.sourceId, score);
      }
    } else {
      const firstCitations = await citationsFor("person", first._id);
      const secondCitations = firstCitations.length ? await citationsFor("person", second._id) : [];
      const firstMaxBySource = new Map<Id<"sources">, number>();
      for (const row of firstCitations) {
        const score = effectiveConfidence(row) ?? 0;
        const prior = firstMaxBySource.get(row.sourceId) ?? 0;
        if (score > prior) firstMaxBySource.set(row.sourceId, score);
      }
      const secondMaxBySource = new Map<Id<"sources">, number>();
      for (const row of secondCitations) {
        const score = effectiveConfidence(row) ?? 0;
        const prior = secondMaxBySource.get(row.sourceId) ?? 0;
        if (score > prior) secondMaxBySource.set(row.sourceId, score);
      }
      for (const [sourceId, firstScore] of firstMaxBySource) {
        const secondScore = secondMaxBySource.get(sourceId);
        if (secondScore !== undefined) {
          sourceScores.set(sourceId, Math.min(firstScore, secondScore));
        }
      }
      if (sourceScores.size) {
        citations = [...new Map(
          [...firstCitations, ...secondCitations]
            .filter(row => sourceScores.has(row.sourceId))
            .map(row => [row._id, row]),
        ).values()];
      }
    }
    if (!citations.length) {
      return { reason: "missing_evidence", evidenceIds: [], confidenceScore: edge.confidenceScore };
    }
    const qualifyingSourceScores = [...sourceScores.entries()].filter(([, score]) => score >= 6);
    const qualifyingSourceIds = new Set(qualifyingSourceScores.map(([sourceId]) => sourceId));
    const qualifyingCitations = citations.filter(
      row => qualifyingSourceIds.has(row.sourceId) && (effectiveConfidence(row) ?? 0) >= 6,
    );
    const sources = [...qualifyingSourceIds];
    const inferredScore =
      qualifyingSourceScores.length > 1 || qualifyingSourceScores.some(([, score]) => score >= 7)
        ? 7 : undefined;
    const confidenceScore = edge.confidenceScore ?? inferredScore;
    const ownerPromotedScore = ownerTriggered && qualifyingSourceScores.length > 0 ? 7 : undefined;
    const verdict = evaluateAutoAccept({
      kind: "relationship",
      confidenceScore: confidenceScore ?? ownerPromotedScore,
      hasLinkedEvidence: qualifyingCitations.length > 0,
      livingOrUnknown: !isKnownDeceased(first, owner) || !isKnownDeceased(second, owner),
      privateVaultRelationship: true,
    });
    return {
      reason: verdict.accepted ? "supported" : verdict.reason,
      evidenceIds: [...qualifyingCitations.map(row => row._id), ...sources],
      confidenceScore,
    };
  } catch (error) {
    if (error !== relationshipScanLimit) throw error;
    // A partial scan can't establish that there are no competing records.
    return { reason: "human_override" };
  }
}

export async function assessRelationship(ctx: MutationCtx, owner: string, edge: Relationship, actor?: DecisionActor) {
  if (edge.reviewStatus !== "proposed" || edge.creationProvenance?.actorKind !== "chosen_ai" || !ownedActive(edge, owner)) return;
  if (edge.treeImportConflictAlternative || edge.humanEditedAt !== undefined) return;
  const { reason, competingIds, evidenceIds, confidenceScore, preserveDecision } = await reviewProposedRelationship(ctx, owner, edge);
  if (preserveDecision) return;
  if (reason === "supported") await ctx.db.patch(edge._id, { reviewStatus: "ai_accepted", privateEvidenceReview: true });
  await recordEvidenceDecision(ctx, owner, "relationship", edge._id, reason, {
    competingIds, evidenceIds, record: { ...edge, confidenceScore }, actor,
  });
}

export async function proposedRelationshipPage(ctx: QueryCtx, owner: string, cursor: string | null) {
  return ctx.db.query("relationships").withIndex("by_owner", q => q.eq("vaultOwnerId", owner))
    .filter(q => q.and(q.eq(q.field("reviewStatus"), "proposed"), q.eq(q.field("archivedAt"), undefined)))
    .paginate({
      cursor, numItems: RELATIONSHIP_PROMOTION_PAGE_SIZE,
      maximumRowsRead: 200, maximumBytesRead: 1024 * 1024,
    });
}

export async function recordOwnerRelationshipPromotion(
  ctx: MutationCtx, owner: string, edge: Relationship, evidenceIds: Evidence[],
) {
  const updatedAt = Math.max(Date.now(), edge.updatedAt + 1);
  const prior = await ctx.db.query("evidenceDecisions").withIndex("by_owner_target", q =>
    q.eq("vaultOwnerId", owner).eq("targetId", edge._id)).unique();
  const state = { state: "resolved" as const, reason: ownerBatchAccepted, updatedAt };
  const decisionId = prior?._id ?? await ctx.db.insert("evidenceDecisions", {
    vaultOwnerId: owner, targetId: edge._id, kind: "relationship", competingIds: [], ...state,
  });
  if (prior) await ctx.db.patch(prior._id, state);
  await ctx.db.patch(edge._id, { reviewStatus: "accepted", privateEvidenceReview: true, humanEditedAt: updatedAt, updatedAt });
  await ctx.db.insert("evidenceDecisionEvents", {
    vaultOwnerId: owner, decisionId, targetId: edge._id, action: "resolved", reason: ownerBatchAccepted,
    evidenceIds, competingIds: [], recordUpdatedAt: updatedAt, ...confidenceDetails(edge),
  });
  return decisionId;
}

export async function undoOwnerRelationshipPromotion(ctx: MutationCtx, owner: string, id: Id<"evidenceDecisions">) {
  const decision = await ctx.db.get(id);
  if (!decision) return false;
  await authorizeOwnedReferenceMutation(ctx, "queue.undoSourcedRelationshipPromotions", owner, decision, "Evidence decision");
  if (decision.kind !== "relationship" || decision.state !== "resolved" ||
      decision.reason !== ownerBatchAccepted) return false;
  const event = await ctx.db.query("evidenceDecisionEvents").withIndex("by_decision", q =>
    q.eq("decisionId", id)).order("desc").first();
  const target = ctx.db.normalizeId("relationships", decision.targetId);
  const edge = target ? await ctx.db.get(target) : null;
  if (!ownedActive(event, owner) || event.action !== "resolved" || event.reason !== ownerBatchAccepted ||
      event.targetId !== decision.targetId || !ownedActive(edge, owner) || edge.reviewStatus !== "accepted" ||
      edge.updatedAt !== event.recordUpdatedAt) return false;

  const updatedAt = Math.max(Date.now(), edge.updatedAt + 1);
  await ctx.db.patch(edge._id, { reviewStatus: "proposed", humanEditedAt: updatedAt, updatedAt });
  await ctx.db.patch(id, { state: "open", reason: "undone", updatedAt });
  await ctx.db.insert("evidenceDecisionEvents", {
    vaultOwnerId: owner, decisionId: id, targetId: edge._id, action: "undone", reason: "undone",
    evidenceIds: event.evidenceIds, competingIds: [],
  });
  return true;
}

export async function linkRelationshipEvidence(ctx: MutationCtx, owner: string, relationshipId: Id<"relationships">, ids: readonly string[]) {
  for (const id of new Set(ids)) {
    const citationId = ctx.db.normalizeId("citations", id);
    if (!citationId || !await activeCitation(ctx, owner, citationId)) throw new Error("Use an active citation from this vault.");
    const linked = await ctx.db.query("citationLinks").withIndex("by_citation_and_target", q =>
      q.eq("citationId", citationId).eq("targetType", "relationship").eq("targetId", relationshipId))
      .filter(q => q.eq(q.field("vaultOwnerId"), owner)).first();
    if (linked) continue;
    await ctx.db.insert("citationLinks", {
      vaultOwnerId: owner, citationId, targetType: "relationship", targetId: relationshipId, createdAt: Date.now(),
    });
  }
}

/** Only verified clean renditions from the original upload are eligible for AI read-back. */
export async function mediaAcceptanceEvidence(ctx: QueryCtx, owner: string, media: Doc<"media">) {
  const people = await Promise.all(media.personIds.map(id => ctx.db.get(id)));
  const livingOrUnknown = !people.length || people.some(person => !isKnownDeceased(person, owner));
  const rendition = media.b2Renditions?.medium;
  const clean = rendition?.metadataClean === true && rendition.bucketClass === "private" &&
    rendition.sourceSha256 !== undefined && rendition.sourceSha256 === (media.b2Original?.sha256 ?? media.trimmedOriginal?.sha256 ?? media.externalOriginal?.sha256);
  const source = media.sourceId ? await ctx.db.get(media.sourceId) : null;
  const activeSource = ownedActive(source, owner);
  const supportingCitations = activeSource && !livingOrUnknown && clean ? await Promise.all(media.personIds.map(async personId => {
    const links = await ctx.db.query("citationLinks").withIndex("by_owner_target", q =>
      q.eq("vaultOwnerId", owner).eq("targetType", "person").eq("targetId", personId)).take(scanLimit);
    const citations = await Promise.all(links.map(link => activeCitation(ctx, owner, link.citationId)));
    return citations.find(row => row?.sourceId === source._id)?._id;
  })) : [];
  return {
    livingOrUnknown,
    privacyRisk: !clean || !media.recordedVia?.grantId || media.rightsStatus === "restricted",
    evidenceIds: activeSource && supportingCitations.length && supportingCitations.every(id => id !== undefined)
      ? [source._id, ...new Set(supportingCitations.filter(id => id !== undefined))] : [],
  };
}

export async function canReadAutoAcceptedCopy(ctx: QueryCtx, row: Doc<"media"> | null, grant: Doc<"mcpGrants">) {
  if (!row || row.reviewStatus !== "ai_accepted" || row.recordedVia?.actorKind !== "chosen_ai" ||
      row.recordedVia.grantId !== grant._id || row.vaultOwnerId !== grant.vaultOwnerId ||
      row.archivedAt !== undefined || row.mediaState !== "ready" || row.privacyLevel !== "family_review" ||
      row.reviewedAt !== undefined || !row.b2Renditions || grant.boundary.kind === "queue_only") return false;
  if (grant.boundary.kind === "selected_people") {
    const allowed = new Set(grant.boundary.personIds ?? []);
    if (!row.personIds.every(id => allowed.has(id))) return false;
  }
  const evidence = await mediaAcceptanceEvidence(ctx, grant.vaultOwnerId, row);
  return !evidence.livingOrUnknown && !evidence.privacyRisk && evidence.evidenceIds.length > 0;
}

/** An MCP thumbnail must be a distinct cleaned derivative and deceased-only. */
export async function evidenceThumbnail(ctx: QueryCtx, row: Doc<"media">) {
  const owner = row.vaultOwnerId;
  const tiny = row.b2Renditions?.tiny;
  const original = row.b2Original ?? row.externalOriginal;
  if (!owner || row.archivedAt !== undefined || row.mediaState !== "ready" || row.rightsStatus === "restricted" ||
    !tiny || !tiny.metadataClean || tiny.bucketClass !== "private" || tiny.contentType !== "image/webp" ||
    !original || tiny.sourceSha256 !== original.sha256 || tiny.sha256 === original.sha256 ||
    tiny.objectKey === row.b2Original?.objectKey || !row.personIds.length) return null;
  const people = await Promise.all(row.personIds.map(id => ctx.db.get(id)));
  return people.every(person => isKnownDeceased(person, owner)) ? tiny : null;
}
