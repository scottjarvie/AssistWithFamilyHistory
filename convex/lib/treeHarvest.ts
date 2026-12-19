import { hasPublishedSourceDependents } from "../mcpFamilyHistory";
import { sourceIdentityFields } from "../../lib/vault/sourceIdentity";
import { normalizeMadeBy } from "../../lib/mcp/madeBy";
import { findSourceByLocation, sourceByMcpImportKey, sourcesByFsId, sourcesByImportKey } from "./sourceIdentity";
import { assessClaim } from "./evidenceDecisions";
import type { SourceOriginalAvailability } from "../../lib/vault/captureCompleteness";
import { confidenceBand, confidenceDetails } from "../../lib/vault/confidence";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../searchServer";
import { hashMcpInput } from "../../lib/mcp/contract";
import type { TreeImportBatch } from "../../lib/mcp/treeImport";
import { appendProofAudit, type ProofProvenance } from "../../lib/vault/proofLadder";

export type HarvestSource = NonNullable<TreeImportBatch["sources"]>[number];
export type HarvestEvent = NonNullable<TreeImportBatch["events"]>[number];
export type HarvestOutcome = Doc<"treeImportBatches">["outcomes"][number];
export type HarvestWriter = {
  ctx: MutationCtx;
  grant?: Doc<"mcpGrants">;
  provenance: NonNullable<Doc<"persons">["creationProvenance"]>;
};
type PersonLookup = (key: string) => Promise<{ id?: Id<"persons"> } | null>;
export type ResolvedPlace = { original: string; placeId?: Id<"places"> };
export type PlaceResolution = {
  place?: ResolvedPlace;
  matchedPlace?: { name: string; fullName: string };
  error?: "UNRESOLVED_PLACE";
};
export type PlaceResolver = (
  placeText?: string,
  placeIdRaw?: string,
) => Promise<PlaceResolution>;
const failed = (code: string): HarvestOutcome => ({ status: "failed", code });

/** Attach a resolved placeId to an existing text-only place only when the text genuinely matches. */
export function canAttachPlaceIdToExisting(
  knownPlace: { original: string; placeId?: Id<"places"> } | undefined,
  inputPlaceText: string | undefined,
  resolution: PlaceResolution,
): boolean {
  if (!knownPlace || knownPlace.placeId || !resolution.place?.placeId) return false;
  const knownNorm = knownPlace.original.trim().toLowerCase();
  if (!knownNorm) return false;
  if (inputPlaceText !== undefined) {
    return knownNorm === inputPlaceText.trim().toLowerCase();
  }
  const fullNorm = resolution.matchedPlace?.fullName.trim().toLowerCase();
  const shortNorm = resolution.matchedPlace?.name.trim().toLowerCase();
  return Boolean((fullNorm && knownNorm === fullNorm) || (shortNorm && knownNorm === shortNorm));
}

export function importDate(original?: string) {
  if (!original) return undefined;
  // A range or a named calendar must keep its verbatim form without an inferred year.
  const match = /^((?:ABT|CAL|EST|BEF|AFT) )?(?:\d{1,2} )?(?:[A-Z]{3} )?(\d{3,4})(?:-\d{2}(?:-\d{2})?)?$/i.exec(original);
  const approximate = Boolean(match?.[1]);
  const year = match?.[2];
  return { original, ...(year ? { year: Number(year) } : {}), ...(approximate ? { approximate: true } : {}) };
}

export const importPlace = (original?: string, placeId?: Id<"places">): ResolvedPlace | undefined =>
  original ? { original, ...(placeId ? { placeId } : {}) } : undefined;
export const importVital = (vital?: { date?: string; place?: string }, resolvedPlace?: ResolvedPlace) =>
  vital ? { date: vital.date ? {original: vital.date} : undefined, place: resolvedPlace ?? importPlace(vital.place) } : undefined;

export function harvestProvenance(write: HarvestWriter, now: number, model?: string, whyLeading?: string): ProofProvenance {
  return {
    actorKind: write.grant ? "ai" : "human",
    model,
    clientName: write.grant?.label,
    ...(whyLeading ? { whyLeading } : {}),
    recordedAt: now,
  };
}

export type PreviewEventState = {
  id?: Id<"events">;
  type: HarvestEvent["type"];
  placeState: "none" | "linked" | "unlinked";
  unlinkedPlaceHash?: string;
  canEnrich: boolean;
};

export type PreviewSourceState = {
  fsId?: string;
  importKey?: string;
  originalAvailability?: SourceOriginalAvailability;
  citations?: string[];
  links?: string[];
  contents?: string[];
  facts?: string[];
};

export type EvidencePreviewCarry = {
  events: [string, PreviewEventState][];
  previewRoles: string[];
  sources?: [string, PreviewSourceState][];
};

async function placeSummaryForPreview(place?: ResolvedPlace): Promise<{ placeState: "none" | "linked" | "unlinked"; unlinkedPlaceHash?: string }> {
  if (!place) return { placeState: "none" };
  if (place.placeId) return { placeState: "linked" };
  const normalized = place.original.trim().toLowerCase();
  return {
    placeState: "unlinked",
    ...(normalized ? { unlinkedPlaceHash: await hashMcpInput(normalized) } : {}),
  };
}

async function canAttachPlaceIdToEventPreview(
  existing: PreviewEventState,
  inputPlaceText: string | undefined,
  resolution: PlaceResolution,
): Promise<boolean> {
  if (existing.placeState !== "unlinked" || !existing.unlinkedPlaceHash || !resolution.place?.placeId) return false;
  if (inputPlaceText !== undefined) {
    const trimmed = inputPlaceText.trim().toLowerCase();
    return Boolean(trimmed && await hashMcpInput(trimmed) === existing.unlinkedPlaceHash);
  }
  const fullNorm = resolution.matchedPlace?.fullName.trim().toLowerCase();
  if (fullNorm && await hashMcpInput(fullNorm) === existing.unlinkedPlaceHash) return true;
  const shortNorm = resolution.matchedPlace?.name.trim().toLowerCase();
  return Boolean(shortNorm && await hashMcpInput(shortNorm) === existing.unlinkedPlaceHash);
}

export function treeEvidenceWriter(
  ctx: QueryCtx,
  owner: string,
  findPerson: PersonLookup,
  write?: HarvestWriter,
  resolvePlace?: PlaceResolver,
  initialPreview?: EvidencePreviewCarry,
) {
  const events = new Map<string, PreviewEventState>(initialPreview?.events ?? []);
  const previewRoles = new Set<string>(initialPreview?.previewRoles ?? []);
  const previewSources = new Map<string, PreviewSourceState>(initialPreview?.sources ?? []);
  const now = Date.now();

  const dbEvent = (key: string) => ctx.db.query("events").withIndex("by_owner_import_key",
    q => q.eq("vaultOwnerId", owner).eq("importKey", key)).take(2);

  async function saveEvent(input: HarvestEvent): Promise<HarvestOutcome> {
    const person = await findPerson(input.personFsId);
    if (!person) return failed("UNRESOLVED_PERSON");
    const placeResolution = resolvePlace
      ? await resolvePlace(input.place, input.placeId)
      : input.placeId
        ? { error: "UNRESOLVED_PLACE" as const }
        : { place: importPlace(input.place) };
    if (placeResolution.error) return failed(placeResolution.error);
    const found = await dbEvent(input.importKey);
    if (found.length > 1) return failed("AMBIGUOUS_EVENT_KEY");
    const stored = found[0];
    if (stored?.archivedAt !== undefined) return failed("ARCHIVED_EVENT");
    const existing: PreviewEventState | undefined = events.get(input.importKey) ?? (stored && {
      id: stored._id,
      type: stored.type,
      ...(await placeSummaryForPreview(stored.place)),
      canEnrich: stored.proofProvenance?.actorKind !== "human" &&
        stored.proofLevel !== "accepted" &&
        stored.proofLevel !== "proof_ready",
    });
    if (existing && existing.type !== input.type) return failed("EVENT_KEY_CONFLICT");
    const role = input.role ?? "primary";
    const roleKey = JSON.stringify([input.importKey, input.personFsId, role]);
    const id = existing?.id;
    let enrichedPlace: ResolvedPlace | undefined;
    if (existing && existing.canEnrich && placeResolution.place) {
      if (existing.placeState === "none") {
        enrichedPlace = placeResolution.place;
      } else if (await canAttachPlaceIdToEventPreview(existing, input.place, placeResolution)) {
        const original = stored?.place?.original ?? placeResolution.place.original;
        enrichedPlace = { original, placeId: placeResolution.place.placeId };
      }
    }
    const linked = previewRoles.has(roleKey) || (id && person.id && await ctx.db.query("personEvents")
      .withIndex("by_owner_event_person", q => q.eq("vaultOwnerId", owner).eq("eventId", id).eq("personId", person.id!))
      .filter(q => q.eq(q.field("role"), role)).first());
    if (linked) {
      if (enrichedPlace) {
        if (write && id) await write.ctx.db.patch(id, { place: enrichedPlace, updatedAt: now });
        events.set(input.importKey, { ...existing!, ...(await placeSummaryForPreview(enrichedPlace)) });
        return { status: "updated", ...(write && id ? { recordId: id } : {}) };
      }
      return { status: "unchanged", ...(write && id ? { recordId: id } : {}) };
    }
    const eventId = id ?? (write && await write.ctx.db.insert("events", {
      vaultOwnerId: owner, importKey: input.importKey, type: input.type,
      customType: input.customType, date: importDate(input.date), place: placeResolution.place,
      description: input.description, notes: input.notes, proofLevel: "harvested",
      proofProvenance: harvestProvenance(write, now), createdAt: now, updatedAt: now,
    }));
    if (existing && enrichedPlace && write && eventId) {
      await write.ctx.db.patch(eventId, { place: enrichedPlace, updatedAt: now });
    }
    if (write && eventId) await write.ctx.db.insert("personEvents", {
      vaultOwnerId: owner, eventId, personId: person.id!, role, createdAt: now,
    });
    previewRoles.add(roleKey);
    const nextPlaceSummary = existing
      ? (enrichedPlace ? await placeSummaryForPreview(enrichedPlace) : { placeState: existing.placeState, ...(existing.unlinkedPlaceHash ? { unlinkedPlaceHash: existing.unlinkedPlaceHash } : {}) })
      : await placeSummaryForPreview(placeResolution.place);
    events.set(input.importKey, {
      id: eventId,
      type: input.type,
      ...nextPlaceSummary,
      canEnrich: existing ? existing.canEnrich : true,
    });
    return { status: existing ? "linked" : "created", ...(write && eventId ? { recordId: eventId } : {}) };
  }

  async function saveSource(input: HarvestSource): Promise<HarvestOutcome> {
    const [byMapping, byFs, byKey] = await Promise.all([
      sourceByMcpImportKey(ctx, owner, input.importKey),
      input.fsId ? sourcesByFsId(ctx, owner, input.fsId).take(2) : [],
      input.importKey ? sourcesByImportKey(ctx, owner, input.importKey).take(2) : [],
    ]);
    if (byFs.length > 1 || byKey.length > 1) return failed("AMBIGUOUS_SOURCE_KEY");
    const ids = new Set([byMapping, byFs[0], byKey[0]].flatMap(row => row ? [row._id] : []));
    if (ids.size > 1) return failed("SOURCE_KEY_CONFLICT");
    let existing = byMapping ?? byFs[0] ?? byKey[0];
    if (!existing && !write) {
      const matchedId = [...previewSources.entries()].find(([, state]) =>
        (input.fsId && state.fsId === input.fsId) || (input.importKey && state.importKey === input.importKey),
      )?.[0];
      if (matchedId) {
        const doc = await ctx.db.get(matchedId as Id<"sources">);
        if (doc && doc.vaultOwnerId === owner) existing = doc;
      }
    }
    const matchedByLocation = !existing && await findSourceByLocation(ctx, owner, input);
    if (matchedByLocation) existing = matchedByLocation;
    if (existing?.archivedAt !== undefined) return failed("ARCHIVED_SOURCE");
    const existingPreview = existing ? previewSources.get(String(existing._id)) : undefined;
    const effectiveFsId = existingPreview?.fsId ?? existing?.fsId;
    const effectiveImportKey = existingPreview?.importKey ?? existing?.importKey;
    const effectiveAvailability = existingPreview?.originalAvailability ?? existing?.originalAvailability;
    if ((effectiveFsId && input.fsId && effectiveFsId !== input.fsId) ||
        (!matchedByLocation && !byMapping && effectiveImportKey && input.importKey && effectiveImportKey !== input.importKey)) {
      return failed("SOURCE_KEY_CONFLICT");
    }
    const normalize = (text?: string) => (text ?? "").replace(/\r\n/g, "\n").trim();
    const metadataDiffers = Boolean(existing && (
      normalize(input.title) !== normalize(existing.title) ||
      (input.notes !== undefined && normalize(input.notes) !== normalize(existing.notes))
    ));
    if (existing && metadataDiffers && (!input.overwrite ||
        (normalize(input.title) !== normalize(existing.title) && await hasPublishedSourceDependents(ctx, owner, existing._id)))) {
      return { status: "failed", code: "SOURCE_METADATA_DIFFERS", recordId: existing._id };
    }

    const citations = input.citations ?? [];
    const facts = input.sourceFacts ?? [];
    const contents = input.sourceContents ?? [];
    if ([citations, facts, contents].some(rows => new Set(rows.map(row => row.importKey)).size !== rows.length)) {
      return failed("DUPLICATE_SOURCE_CHILD_KEY");
    }
    const people = new Map<string, Awaited<ReturnType<PersonLookup>>>();
    const peopleKeys = new Set([...citations.flatMap(row => row.personFsId ? [row.personFsId] : []), ...facts.map(row => row.personFsId)]);
    await Promise.all([...peopleKeys].map(async key => { people.set(key, await findPerson(key)); }));
    if ([...people.values()].some(person => !person)) return failed("UNRESOLVED_PERSON");

    const eventTargets = new Map<string, Id<"events"> | undefined>();
    for (const key of new Set(citations.flatMap(row => row.eventImportKey ? [row.eventImportKey] : []))) {
      const virtual = events.get(key);
      const matches = virtual ? [] : await dbEvent(key);
      if (!virtual && (matches.length !== 1 || matches[0].archivedAt !== undefined)) return failed("UNRESOLVED_EVENT");
      eventTargets.set(key, virtual?.id ?? matches[0]?._id);
    }

    const childKey = (sourceId: Id<"sources">, kind: string, key: string) =>
      hashMcpInput(["tree-harvest", sourceId, kind, key]);
    async function loadCitation(sourceId: Id<"sources">, key: string) {
      const hash = await childKey(sourceId, "citation", key);
      const previous = await ctx.db.query("citations").withIndex("by_import_key", q => q.eq("importKey", hash)).unique();
      return previous?.vaultOwnerId === owner && previous.sourceId === sourceId ? previous : null;
    }
    const previewCitationSet = new Set(existingPreview?.citations ?? []);
    const knownCitations = new Map<string, Id<"citations">>();
    const suppliedCitationKeys = new Set(citations.map(row => row.importKey));
    for (const key of new Set(facts.map(row => row.citationImportKey))) {
      if (suppliedCitationKeys.has(key)) continue;
      if (!write && previewCitationSet.has(key)) continue;
      const known = existing && await loadCitation(existing._id, key);
      if (!known) return failed("UNRESOLVED_CITATION");
      knownCitations.set(key, known._id);
    }
    const effectiveIdentity = {
      fsId: effectiveFsId ?? input.fsId,
      importKey: effectiveImportKey ?? input.importKey,
      url: existing?.url ?? input.url,
      externalIds: existing?.externalIds,
    };
    const identity = sourceIdentityFields(effectiveIdentity);
    identity.arkKey ??= sourceIdentityFields(input).arkKey;
    const newIdentity = existing && (effectiveIdentity.fsId !== existing.fsId ||
      effectiveIdentity.importKey !== existing.importKey || effectiveIdentity.url !== existing.url ||
      identity.normalizedUrl !== existing.normalizedUrl || identity.arkKey !== existing.arkKey);
    const availabilityChanged = Boolean(
      existing && input.originalAvailability !== undefined && input.originalAvailability !== effectiveAvailability,
    );
    async function linked(citationId: Id<"citations">, targetType: "person" | "event", targetId: string, field?: string) {
      return ctx.db.query("citationLinks").withIndex("by_citation_and_target",
        q => q.eq("citationId", citationId).eq("targetType", targetType).eq("targetId", targetId))
        .filter(q => q.and(q.eq(q.field("vaultOwnerId"), owner), q.eq(q.field("field"), field))).first();
    }
    const loadContent = (sourceId: Id<"sources">, importKey: string) => ctx.db.query("sourceContents")
      .withIndex("by_source_import_key", q => q.eq("sourceId", sourceId).eq("importKey", importKey)).first();
    const loadFact = (importKey: string) => ctx.db.query("sourceFacts")
      .withIndex("by_import_key", q => q.eq("importKey", importKey)).first();

    if (!write) {
      if (!existing) return { status: "created" };
      const previewCitations = new Set(existingPreview?.citations ?? []);
      const previewLinks = new Set(existingPreview?.links ?? []);
      const previewContents = new Set(existingPreview?.contents ?? []);
      const previewFacts = new Set(existingPreview?.facts ?? []);
      let changed = Boolean(newIdentity || availabilityChanged || metadataDiffers);

      for (const row of citations) {
        const alreadyInPreview = previewCitations.has(row.importKey);
        const prior = alreadyInPreview ? null : await loadCitation(existing._id, row.importKey);
        if (!alreadyInPreview && !prior) {
          previewCitations.add(row.importKey);
          changed = true;
        }
        const personId = row.personFsId ? people.get(row.personFsId)?.id : undefined;
        const eventId = row.eventImportKey ? eventTargets.get(row.eventImportKey) : undefined;
        const targets: Array<readonly ["person" | "event", string | undefined, string | undefined]> = [
          ["person", personId, row.personFsId ? (personId ?? `fs:${row.personFsId}`) : undefined],
          ["event", eventId, row.eventImportKey ? (eventId ?? `ev:${row.eventImportKey}`) : undefined],
        ];
        for (const [targetType, targetId, targetKey] of targets) {
          if (!targetKey) continue;
          const linkKey = `${row.importKey}\0${targetType}\0${targetKey}\0${row.field ?? ""}`;
          if (previewLinks.has(linkKey)) continue;
          if (!prior || !targetId || !await linked(prior._id, targetType, targetId, row.field)) {
            previewLinks.add(linkKey);
            changed = true;
          }
        }
      }
      for (const row of contents) {
        if (previewContents.has(row.importKey)) continue;
        if (!await loadContent(existing._id, await childKey(existing._id, "content", row.importKey))) {
          previewContents.add(row.importKey);
          changed = true;
        }
      }
      for (const row of facts) {
        if (previewFacts.has(row.importKey)) continue;
        if (!await loadFact(await childKey(existing._id, "fact", row.importKey))) {
          previewFacts.add(row.importKey);
          changed = true;
        }
      }
      if (changed) {
        previewSources.set(String(existing._id), {
          fsId: effectiveFsId ?? input.fsId,
          importKey: effectiveImportKey ?? input.importKey,
          originalAvailability: input.originalAvailability ?? effectiveAvailability,
          ...(previewCitations.size > 0 ? { citations: [...previewCitations] } : {}),
          ...(previewLinks.size > 0 ? { links: [...previewLinks] } : {}),
          ...(previewContents.size > 0 ? { contents: [...previewContents] } : {}),
          ...(previewFacts.size > 0 ? { facts: [...previewFacts] } : {}),
        });
      }
      return { status: changed ? "updated" : "unchanged" };
    }

    const db = write.ctx.db;
    let changed = false;
    const sourceId = existing?._id ?? await db.insert("sources", {
      vaultOwnerId: owner, title: input.title, type: input.type ?? "other", fsId: input.fsId,
      importKey: input.importKey, repository: input.repository, author: input.author, url: input.url,
      ...identity,
      publicationDate: input.publicationDate, recordDate: input.recordDate, recordPlace: importPlace(input.recordPlace),
      citationText: input.citationText, notes: input.notes,
      ...(input.originalAvailability ? { originalAvailability: input.originalAvailability } : {}),
      proofLevel: "harvested",
      proofProvenance: harvestProvenance(write, now),
      creationProvenance: { ...write.provenance, evidenceStatus: "source_linked" },
      createdAt: now, updatedAt: now,
    });
    if (existing && (newIdentity || availabilityChanged || metadataDiffers)) {
      if (metadataDiffers) {
        await db.insert("sourceMetadataHistory", {
          vaultOwnerId: owner, sourceId, title: existing.title, notes: existing.notes,
          previousUpdatedAt: existing.updatedAt, changedAt: now, operationId: write.provenance.operationId,
        });
      }
      await db.patch(sourceId, {
        ...(newIdentity ? { fsId: effectiveIdentity.fsId, importKey: effectiveIdentity.importKey, url: effectiveIdentity.url, ...identity } : {}),
        ...(metadataDiffers ? { title: input.title, notes: input.notes ?? existing.notes } : {}),
        ...(availabilityChanged ? { originalAvailability: input.originalAvailability } : {}),
        updatedAt: now,
      });
      changed = true;
    }
    for (const row of citations) {
      const found = await loadCitation(sourceId, row.importKey);
      const citationId = found?._id ?? await db.insert("citations", {
        vaultOwnerId: owner, sourceId, importKey: await childKey(sourceId, "citation", row.importKey),
        isEvidence: true, ...confidenceDetails(row), confidence: row.confidenceScore ? confidenceBand(row.confidenceScore) : "medium", page: row.page, extractedText: row.extractedText,
        url: row.url, createdAt: now, updatedAt: now,
      });
      changed ||= !found;
      knownCitations.set(row.importKey, citationId);
      const personId = row.personFsId && people.get(row.personFsId)?.id;
      const eventId = row.eventImportKey && eventTargets.get(row.eventImportKey);
      for (const [targetType, targetId] of [["person", personId], ["event", eventId]] as const) {
        if (!targetId) continue;
        if (await linked(citationId, targetType, targetId, row.field)) continue;
        await db.insert("citationLinks", { vaultOwnerId: owner, citationId, targetType, targetId, field: row.field, createdAt: now });
        changed = true;
      }
    }
    for (const row of contents) {
      const importKey = await childKey(sourceId, "content", row.importKey);
      if (await loadContent(sourceId, importKey)) continue;
      const { kind, fields, text, language, location } = row;
      await db.insert("sourceContents", {
        vaultOwnerId: owner, sourceId, importKey, kind, fields, text, language, location,
        madeBy: normalizeMadeBy(row.madeBy), creationProvenance: { ...write.provenance, evidenceStatus: "source_linked" },
        createdAt: now,
      });
      changed = true;
    }
    for (const row of facts) {
      const importKey = await childKey(sourceId, "fact", row.importKey);
      if (await loadFact(importKey)) continue;
      const { factType, label, value, date, place, originalText, evidenceValuation, whyLeading } = row;
      const proofLevel = row.proofLevel ?? "harvested";
      const proofProvenance = harvestProvenance(write, now, row.model);
      const id = await db.insert("sourceFacts", {
        vaultOwnerId: owner, personId: people.get(row.personFsId)!.id!, sourceId,
        citationId: knownCitations.get(row.citationImportKey)!, importKey,
        factType, label, value, date, place, originalText, status: "candidate", ...confidenceDetails(row),
        confidence: row.confidenceScore ? confidenceBand(row.confidenceScore) : row.confidence ?? "medium",
        proofLevel, proofProvenance: { ...proofProvenance, evidenceValuation, whyLeading }, evidenceValuation, whyLeading,
        auditTrail: appendProofAudit([], { level: proofLevel, actorKind: proofProvenance.actorKind, model: row.model, recordedAt: now }),
        createdAt: now, updatedAt: now,
      });
      if (write.grant) await assessClaim(write.ctx, owner, (await db.get(id))!, row, { grantId: write.grant._id, operationId: write.provenance.operationId, clientId: write.provenance.actorId });
      changed = true;
    }
    return { status: existing ? (changed ? "updated" : "unchanged") : "created", recordId: sourceId };
  }

  return {
    saveEvent,
    saveSource,
    snapshotPreview: (): EvidencePreviewCarry => ({
      events: [...events.entries()],
      previewRoles: [...previewRoles],
      ...(previewSources.size > 0 ? { sources: [...previewSources.entries()] } : {}),
    }),
  };
}
