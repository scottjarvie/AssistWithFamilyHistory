import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./searchServer";
import { assertGrantPermits } from "./mcpGrants";
import { appendPersonHistory, changedPersonFields } from "./personHistory";
import { FAMILY_HISTORY_MCP_LIMITS, hashMcpInput, type McpMachineErrorCode } from "../lib/mcp/contract";
import {
  GEDCOM_MCP_MAX_PART_BYTES, GEDCOM_MCP_MAX_PARTS, GET_TREE_IMPORT_TOOL,
  IMPORT_GEDCOM_TOOL, IMPORT_TREE_BATCH_TOOL, TREE_IMPORT_LIMIT,
  gedcomImportInputSchema, treeImportBatchSchema, treeImportItemCount, treeImportStatusSchema,
  type TreeImportBatch,
} from "../lib/mcp/treeImport";
import {
  GEDCOM_MAX_BYTES, GedcomError, planGedcomImport, type GedcomImportResult,
} from "../lib/import/gedcom";

import {
  canAttachPlaceIdToExisting,
  collectBatchTextPlaceKeys,
  harvestProvenance,
  importVital,
  resolvePlaceKeysPaginated,
  treeEvidenceWriter,
  type EvidencePreviewCarry,
  type HarvestEvent,
  type HarvestSource,
  type HarvestWriter,
  type PlaceCandidate,
  type PlaceResolution,
  type PlaceResolutionStepResult,
  type PlaceResolver,
  type ResolvedPlaceEntry,
} from "./lib/treeHarvest";
import { batchVerdict } from "./lib/usageLimits/core";
import { assertWriteBatch, limitsFor } from "./usageLimits";

const CHUNK_SIZE = 32;
const LEGACY_PLACE_PAGE_SIZE = 12;
const LEGACY_PLACE_MAX_BYTES = 2_000_000;
const PERSON_HYDRATE_SLICE = 6;
type PreviewCarry = {
  people: [string, PersonRef | null][];
  previewNames: [string, { ref: PersonRef; name: PersonInput["name"] }][];
  previewEdgesById: [string, Edge[]][];
  previewEdgesByPair: [string, Edge][];
  evidence: EvidencePreviewCarry;
};
const args = {
  principal: v.object({ subject: v.string(), issuer: v.string(), clientId: v.string(), scopes: v.array(v.string()) }),
  grantId: v.optional(v.string()),
};
const batchArgs = { ...args, input: v.any() };
type Principal = { subject: string; issuer: string; clientId: string };
type BatchReceipt = Doc<"treeImportBatches">;
type Outcome = BatchReceipt["outcomes"][number];
type Import = Doc<"treeImports">;
type Person = Doc<"persons">;
type Relationship = Doc<"relationships">;
type PersonInput = NonNullable<TreeImportBatch["people"]>[number];
type RelationshipInput = NonNullable<TreeImportBatch["relationships"]>[number];
type Row = { kind: "person"; input: PersonInput } | { kind: "relationship"; input: RelationshipInput }
  | { kind: "event"; input: HarvestEvent } | { kind: "source"; input: HarvestSource };
type PersonRef = { fsId: string; id?: Id<"persons"> };
type Edge = {
  person1: string;
  person2: string;
  type: Relationship["type"];
  fsId?: string;
  slot?: RelationshipInput["parentSlot"];
  lineage?: Relationship["childRelationType"];
  archived?: boolean;
  id?: Id<"relationships">;
};
type Progress = ReturnType<typeof progress>;
type BatchResponse = Progress & {
  batchIndex: number;
  dryRun: boolean;
  replayed: boolean;
  results: (Outcome & { kind: Row["kind"]; index: number; fsId?: string; personId?: string })[];
};

function fail(code: McpMachineErrorCode, message: string, recovery: string): never {
  throw new Error(`MCP_FAMILY_HISTORY_ERROR:${JSON.stringify({ code, message, recovery })}`);
}

const failed = (code: string): Outcome => ({ status: "failed", code });
const sameName = (a: PersonInput["name"], b: PersonInput["name"]) =>
  a.given === b.given && a.surname === b.surname;
const givenKey = (given: string) => given.trim().toLowerCase();
const personKey = (person: PersonRef) => person.id ? `id:${person.id}` : `fs:${person.fsId}`;
const personSourceKey = (fsId: string) => JSON.stringify(["person", fsId]);
function sourceKeys(row: Row): string[] {
  switch (row.kind) {
    case "person": return [personSourceKey(row.input.fsId)];
    case "relationship": return [JSON.stringify(["relationship", row.input.fsId, row.input.parentSlot])];
    case "event": return [JSON.stringify(["event", row.input.importKey, row.input.personFsId, row.input.role ?? "primary"])];
    case "source": return [
      ...(row.input.fsId ? [JSON.stringify(["source", "fsId", row.input.fsId])] : []),
      ...(row.input.importKey ? [JSON.stringify(["source", "importKey", row.input.importKey])] : []),
    ];
  }
}
const edgePair = (edge: Edge) => JSON.stringify([
  edge.type,
  ...(edge.type === "Couple" ? [edge.person1, edge.person2].sort() : [edge.person1, edge.person2]),
]);

function storedEdge(row: Relationship): Edge {
  return {
    id: row._id, person1: `id:${row.person1}`, person2: `id:${row.person2}`,
    type: row.type, fsId: row.familySearchId, slot: row.treeImportParentSlot,
    lineage: row.childRelationType, archived: row.archivedAt !== undefined,
  };
}

function progress(session: Import | null) {
  return { nextBatchIndex: session?.nextBatchIndex ?? 0, cursor: session?.cursor ?? null };
}

async function loadSession(ctx: QueryCtx, owner: string, grantId: Id<"mcpGrants">, key: string) {
  const session = await ctx.db.query("treeImports")
    .withIndex("by_owner_key", q => q.eq("vaultOwnerId", owner).eq("importKey", key)).unique();
  if (session && session.grantId !== grantId) {
    fail("NOT_FOUND", "This import key is unavailable for this connection.", "Use a new import key to start another walk.");
  }
  return session;
}

async function loadBatch(ctx: QueryCtx, session: Import, index: number) {
  const batch = await ctx.db.query("treeImportBatches")
    .withIndex("by_import_batch", q => q.eq("importId", session._id).eq("batchIndex", index)).unique();
  return batch?.vaultOwnerId === session.vaultOwnerId ? batch : null;
}

async function importGrant(ctx: QueryCtx, principal: Principal, grantId: string | undefined, toolName: string) {
  const grant = await assertGrantPermits(ctx, { owner: principal.subject, principal, grantId, toolName, input: {} });
  return grant!;
}

function batchRows(input: TreeImportBatch): Row[] {
  return [
    ...(input.people ?? []).map(input => ({ kind: "person" as const, input })),
    ...(input.relationships ?? []).map(input => ({ kind: "relationship" as const, input })),
    ...(input.events ?? []).map(input => ({ kind: "event" as const, input })),
    ...(input.sources ?? []).map(input => ({ kind: "source" as const, input })),
  ];
}

// Both modes use the same identity decisions. The preview overlays planned
// inserts and edits so later rows can refer to them without a database write.
async function processRows(
  ctx: QueryCtx,
  owner: string,
  rows: Row[],
  start: number,
  end: number,
  write?: HarvestWriter,
  gedcomKey?: string,
  options?: {
    resolvedPlaces?: ResolvedPlaceEntry[];
    carry?: PreviewCarry;
  },
): Promise<{ outcomes: Outcome[]; carry?: PreviewCarry }> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    for (const key of sourceKeys(row)) {
      if (seen.has(key)) duplicates.add(key);
      seen.add(key);
    }
  }

  const people = new Map<string, PersonRef | null>(options?.carry?.people ?? []);
  const previewNames = new Map<string, { ref: PersonRef; name: PersonInput["name"] }>(options?.carry?.previewNames ?? []);
  const previewEdgesById = new Map<string, Edge[]>(options?.carry?.previewEdgesById ?? []);
  const previewEdgesByPair = new Map<string, Edge>(options?.carry?.previewEdgesByPair ?? []);
  const placeById = new Map<string, Promise<Doc<"places"> | null>>();
  const placeByText = new Map<string, Promise<PlaceCandidate | null>>();
  const preResolved = options?.resolvedPlaces
    ? new Map<string, PlaceCandidate | null>(options.resolvedPlaces.map(entry => [entry.key, entry.place]))
    : null;
  let legacyScanPromise: Promise<{
    complete: boolean;
    fullByKey: Map<string, Map<string, PlaceCandidate>>;
    shortByKey: Map<string, Map<string, PlaceCandidate>>;
  }> | null = null;
  const now = Date.now();

  function loadPlaceById(placeIdRaw: string): Promise<Doc<"places"> | null> {
    const existing = placeById.get(placeIdRaw);
    if (existing) return existing;
    const lookup = (async (): Promise<Doc<"places"> | null> => {
      const normalized = ctx.db.normalizeId("places", placeIdRaw);
      const doc = normalized ? await ctx.db.get(normalized) : null;
      return doc && doc.vaultOwnerId === owner && doc.archivedAt === undefined ? doc : null;
    })();
    placeById.set(placeIdRaw, lookup);
    return lookup;
  }

  function loadBoundedLegacyPlaces() {
    if (legacyScanPromise) return legacyScanPromise;
    legacyScanPromise = (async () => {
      const page = await ctx.db.query("places")
        .withIndex("by_owner_active_fullNameKey", q =>
          q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("fullNameKey", undefined),
        )
        .paginate({
          numItems: LEGACY_PLACE_PAGE_SIZE,
          maximumBytesRead: LEGACY_PLACE_MAX_BYTES,
          cursor: null,
        });
      const fullByKey = new Map<string, Map<string, PlaceCandidate>>();
      const shortByKey = new Map<string, Map<string, PlaceCandidate>>();
      const add = (store: Map<string, Map<string, PlaceCandidate>>, key: string, place: PlaceCandidate) => {
        if (!key) return;
        let bucket = store.get(key);
        if (!bucket) {
          bucket = new Map();
          store.set(key, bucket);
        }
        if (bucket.size < 2) bucket.set(String(place.id), place);
      };
      for (const doc of page.page) {
        const candidate: PlaceCandidate = { id: doc._id, name: doc.name, fullName: doc.fullName };
        add(fullByKey, doc.fullName.trim().toLowerCase(), candidate);
        add(shortByKey, doc.name.trim().toLowerCase(), candidate);
      }
      return { complete: page.isDone, fullByKey, shortByKey };
    })();
    return legacyScanPromise;
  }

  function findUniquePlaceByText(trimmed: string): Promise<PlaceCandidate | null> {
    const lower = trimmed.toLowerCase();
    const existing = placeByText.get(lower);
    if (existing) return existing;
    const lookup = (async (): Promise<PlaceCandidate | null> => {
      if (preResolved && preResolved.has(lower)) {
        const candidate = preResolved.get(lower);
        if (!candidate) return null;
        // Re-verify live inside this transaction so a place archived after action lookup is never linked.
        const live = await loadPlaceById(String(candidate.id));
        return live ? { id: live._id, name: live.name, fullName: live.fullName } : null;
      }
      const [fullMatches, legacy] = await Promise.all([
        ctx.db.query("places")
          .withIndex("by_owner_active_fullNameKey", q =>
            q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("fullNameKey", lower),
          )
          .take(2),
        loadBoundedLegacyPlaces(),
      ]);
      const mergedFull = new Map<string, PlaceCandidate>();
      for (const doc of fullMatches) mergedFull.set(String(doc._id), { id: doc._id, name: doc.name, fullName: doc.fullName });
      for (const [id, candidate] of legacy.fullByKey.get(lower) ?? []) mergedFull.set(id, candidate);
      if (mergedFull.size > 1) return null;
      if (mergedFull.size === 1) return legacy.complete ? [...mergedFull.values()][0] : null;
      if (!legacy.complete) return null;

      const shortMatches = await ctx.db.query("places")
        .withIndex("by_owner_active_nameKey", q =>
          q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("nameKey", lower),
        )
        .take(2);
      const mergedShort = new Map<string, PlaceCandidate>();
      for (const doc of shortMatches) mergedShort.set(String(doc._id), { id: doc._id, name: doc.name, fullName: doc.fullName });
      for (const [id, candidate] of legacy.shortByKey.get(lower) ?? []) mergedShort.set(id, candidate);
      return mergedShort.size === 1 ? [...mergedShort.values()][0] : null;
    })();
    placeByText.set(lower, lookup);
    return lookup;
  }

  const resolvePlace: PlaceResolver = async (placeText, placeIdRaw) => {
    if (placeIdRaw) {
      const cached = await loadPlaceById(placeIdRaw);
      if (!cached) return { error: "UNRESOLVED_PLACE" };
      const original = placeText?.trim() || cached.fullName;
      return {
        place: { original, placeId: cached._id },
        matchedPlace: { name: cached.name, fullName: cached.fullName },
      };
    }
    const trimmed = placeText?.trim();
    if (!trimmed) return { place: undefined };
    const matched = await findUniquePlaceByText(trimmed);
    return {
      place: {
        original: trimmed,
        ...(matched ? { placeId: matched.id } : {}),
      },
      ...(matched ? { matchedPlace: { name: matched.name, fullName: matched.fullName } } : {}),
    };
  };

  const findPeople = (fsId: string) => gedcomKey
    ? ctx.db.query("persons").withIndex("by_owner_gedcom_key", q => q.eq("vaultOwnerId", owner).eq("gedcomImportKey", `${gedcomKey}:${fsId}`)).take(2)
    : ctx.db.query("persons").withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", fsId)).take(2);

  async function findPerson(fsId: string) {
    if (duplicates.has(personSourceKey(fsId))) return null;
    if (people.has(fsId)) return people.get(fsId) ?? null;
    const matches = await findPeople(fsId);
    const match = matches.length === 1 && matches[0].archivedAt === undefined ? matches[0] : null;
    const ref = match ? { fsId, id: match._id } : null;
    people.set(fsId, ref);
    return ref;
  }

  async function savePerson(input: PersonInput): Promise<Outcome> {
    const { fsId, name } = input;
    if (!name.given && !name.surname) return failed("NAME_REQUIRED");
    const [birthPlace, deathPlace] = await Promise.all([
      input.birth ? resolvePlace(input.birth.place, input.birth.placeId) : Promise.resolve<PlaceResolution>({ place: undefined }),
      input.death ? resolvePlace(input.death.place, input.death.placeId) : Promise.resolve<PlaceResolution>({ place: undefined }),
    ]);
    if (birthPlace.error || deathPlace.error) return failed("UNRESOLVED_PLACE");
    const vitalPlaceResolution = { birth: birthPlace, death: deathPlace };
    const resolvedVital = {
      birth: importVital(input.birth, birthPlace.place),
      death: importVital(input.death, deathPlace.place),
    };
    const matches = await findPeople(fsId);
    if (matches.length > 1) return failed("AMBIGUOUS_PERSON_ID");
    const row = matches[0];
    if (row) {
      if (row.archivedAt !== undefined) return failed("ARCHIVED_PERSON");
      const patch: Partial<Person> = {};
      const nameDiffers = !sameName(row.name, name);
      const nameCanChange = nameDiffers && !gedcomKey && row.livingStatusUnknown && row.treeImportNameHash &&
        await hashMcpInput({ given: row.name.given, surname: row.name.surname }) === row.treeImportNameHash;
      if (nameCanChange) {
        patch.name = { ...row.name, ...name };
        patch.treeImportNameHash = await hashMcpInput(name);
      }

      // Only enrich placeholders from this importer. Always preserve values the vault already holds.
      if (!gedcomKey && row.treeImportNameHash && row.proofProvenance?.actorKind !== "human" &&
          row.proofLevel !== "accepted" && row.proofLevel !== "proof_ready") {
        if (row.sex === "unknown" && input.sex && input.sex !== "unknown") patch.sex = input.sex;
        if (row.livingStatusUnknown && input.living !== undefined) {
          patch.living = input.living;
          patch.livingStatusUnknown = undefined;
          if (input.deceasedEvidenceNote && !row.deceasedEvidenceNote) patch.deceasedEvidenceNote = input.deceasedEvidenceNote;
        }
        for (const key of ["birth", "death"] as const) {
          const incoming = resolvedVital[key];
          if (!incoming) continue;
          const known = row[key];
          const canAttachPlaceId = canAttachPlaceIdToExisting(known?.place, input[key]?.place, vitalPlaceResolution[key]);
          const mergedPlace = known?.place
            ? (canAttachPlaceId ? { ...known.place, placeId: incoming.place!.placeId } : known.place)
            : incoming.place;
          const placeChanged = (!known?.place && Boolean(incoming.place)) || canAttachPlaceId;
          if (!known || (!known.date && incoming.date) || placeChanged) {
            // Convex omits undefined properties in nested data.
            patch[key] = { ...known, date: known?.date ?? incoming.date, place: mergedPlace };
          }
        }
        if (!row.notes && input.notes) patch.notes = input.notes;
        if (!row.tags?.length && input.tags?.length) patch.tags = input.tags;
        if (!row.alternateNames?.length && input.alternateNames?.length) patch.alternateNames = input.alternateNames;
        if (!row.spellingVariants?.length && input.spellingVariants?.length) patch.spellingVariants = input.spellingVariants;
        if (row.researchStatus === "basic" && input.researchStatus && input.researchStatus !== "basic") patch.researchStatus = input.researchStatus;
        if (input.proofLevel === "audited" && row.proofLevel !== "audited") {
          patch.proofLevel = "audited";
          if (write) patch.proofProvenance = harvestProvenance(write, now, input.model, input.proofAuditNote);
        }
      }
      const code = nameDiffers && !nameCanChange && !gedcomKey ? "PERSON_NAME_DIFFERS" : undefined;
      const recordRef = write ? { recordId: String(row._id) } : {};
      if (!Object.keys(patch).length) return code ? { status: "kept", code, ...recordRef } : { status: "unchanged", ...recordRef };
      if (write) {
        await write.ctx.db.patch(row._id, { ...patch, updatedAt: now });
        await appendPersonHistory(write.ctx, {
          vaultOwnerId: owner, personId: row._id, at: now, operation: "edit",
          source: "mcp", grantId: write.grant?._id, fields: changedPersonFields(row, patch),
        });
      } else if (patch.name) previewNames.set(personKey({ fsId, id: row._id }), { ref: { fsId, id: row._id }, name });
      return { status: "updated", ...recordRef, ...(code ? { code } : {}) };
    }

    const candidates = new Map<string, PersonRef>();
    if (!gedcomKey && name.given && name.surname) {
      // Also consider older rows written before the normalized given-name index.
      const indexed = (given: string | undefined) => ctx.db.query("persons")
        .withIndex("by_owner_name", q => q.eq("vaultOwnerId", owner)
          .eq("name.surname", name.surname).eq("nameGivenKey", given)).take(8);
      const old = (await Promise.all([indexed(givenKey(name.given)), indexed(undefined)])).flat();
      for (const candidate of old) {
        const ref = { fsId: candidate.fsId ?? "", id: candidate._id };
        const currentName = previewNames.get(personKey(ref))?.name ?? candidate.name;
        if (candidate.archivedAt === undefined && currentName.surname === name.surname &&
            givenKey(currentName.given) === givenKey(name.given)) candidates.set(personKey(ref), ref);
      }
      for (const [key, candidate] of previewNames) {
        if (candidate.name.surname === name.surname && givenKey(candidate.name.given) === givenKey(name.given)) {
          candidates.set(key, candidate.ref);
        }
      }
    }

    const suggestions = [...candidates.values()].slice(0, 3);
    const id = write && await write.ctx.db.insert("persons", {
      vaultOwnerId: owner, name,
      ...(gedcomKey ? { gedcomImportKey: `${gedcomKey}:${fsId}` } : { fsId, treeImportNameHash: await hashMcpInput(name) }),
      sex: input.sex ?? "unknown", living: input.living ?? true,
      livingStatusUnknown: input.living === undefined ? true : undefined,
      deceasedEvidenceNote: input.deceasedEvidenceNote,
      birth: resolvedVital.birth, death: resolvedVital.death,
      alternateNames: input.alternateNames, spellingVariants: input.spellingVariants,
      notes: input.notes, tags: input.tags, researchStatus: input.researchStatus ?? "basic",
      proofLevel: input.proofLevel ?? "harvested", proofProvenance: harvestProvenance(write, now, input.model, input.proofAuditNote),
      creationProvenance: write.provenance, createdAt: now, updatedAt: now,
    });
    const ref = { fsId, id };
    people.set(fsId, ref);
    if (!write) previewNames.set(personKey(ref), { ref, name });
    if (write && id) {
      for (const candidate of suggestions) {
        await write.ctx.db.insert("connections", {
          vaultOwnerId: owner, from: { kind: "person", id }, to: { kind: "person", id: candidate.id! },
          relation: "possibly_same_as", state: "proposed",
          reason: "Matching name on a separate FamilySearch identity. Review before linking.",
          creationProvenance: write.provenance, createdAt: now, updatedAt: now,
        });
      }
    }
    return {
      status: "created",
      ...(id ? { recordId: String(id) } : {}),
      ...(suggestions.length ? { suggestions: suggestions.length } : {}),
    };
  }

  async function saveRelationship(input: RelationshipInput): Promise<Outcome> {
    if (input.person1FsId === input.person2FsId) return failed("SELF_RELATIONSHIP");
    if (input.type !== "ParentChild" && (input.parentSlot || input.childRelationType)) return failed("PARENT_FIELDS_ON_COUPLE");
    const [first, second] = await Promise.all([findPerson(input.person1FsId), findPerson(input.person2FsId)]);
    if (!first || !second) return failed("UNRESOLVED_PERSON");

    const { fsId, parentSlot: slot, type, childRelationType } = input;
    const edge: Edge = { fsId, slot, type, lineage: childRelationType, person1: personKey(first), person2: personKey(second) };
    const pairKey = edgePair(edge);
    const samePair = (other: Edge) => edgePair(other) === pairKey;
    const lookup = gedcomKey
      ? await ctx.db.query("relationships").withIndex("by_owner_import_key", q => q.eq("vaultOwnerId", owner).eq("importKey", `${gedcomKey}:${fsId}`)).take(4)
      : await ctx.db.query("relationships").withIndex("by_owner_fs_id", q => q.eq("vaultOwnerId", owner).eq("familySearchId", fsId)).take(4);
    const asImportedEdge = (row: Relationship) => ({ ...storedEdge(row), fsId: gedcomKey && row.importKey === `${gedcomKey}:${fsId}` ? fsId : row.familySearchId });
    const bySource = [...lookup.map(asImportedEdge), ...(previewEdgesById.get(fsId) ?? [])];
    const exact = bySource.filter(other => other.slot === slot || (!other.slot && samePair(other)));
    if (bySource.length >= 4 || exact.length > 1) return failed("AMBIGUOUS_RELATIONSHIP_ID");
    // A child-and-parents source may name two edges for the same child. Each
    // has its own stable slot, and a slot can never move to a different pair.
    if (bySource.some(other => !exact.includes(other) &&
        (!slot || !other.slot || other.type !== "ParentChild" || other.person2 !== edge.person2 || samePair(other)))) {
      return failed("RELATIONSHIP_ID_CONFLICT");
    }
    if (exact[0] && !samePair(exact[0])) return failed("RELATIONSHIP_ID_CONFLICT");

    const lookupPair = (person1: Id<"persons">, person2: Id<"persons">) => ctx.db.query("relationships")
      .withIndex("by_owner_type_pair", q => q.eq("vaultOwnerId", owner).eq("type", type).eq("person1", person1).eq("person2", person2)).take(2);
    const direct = first.id && second.id ? await lookupPair(first.id, second.id) : [];
    const reverse = type === "Couple" && first.id && second.id ? await lookupPair(second.id, first.id) : [];
    if (direct.length + reverse.length > 1) return failed("AMBIGUOUS_RELATIONSHIP_PAIR");
    const pair = [...direct, ...reverse][0];
    const existing = previewEdgesByPair.get(pairKey) ?? (pair ? asImportedEdge(pair) : exact[0]);
    if (existing?.archived) return failed("ARCHIVED_RELATIONSHIP");
    if (existing?.fsId && (existing.fsId !== fsId || (existing.slot && existing.slot !== slot))) {
      return failed("RELATIONSHIP_PAIR_CONFLICT");
    }
    const lineageDiffers = existing && childRelationType && childRelationType !== existing.lineage;
    if (existing?.fsId) return lineageDiffers
      ? { status: "kept", code: "RELATIONSHIP_LINEAGE_DIFFERS" }
      : { status: "unchanged" };
    if (gedcomKey && pair?.importKey) return failed("RELATIONSHIP_PAIR_CONFLICT");
    if (existing) edge.lineage = existing.lineage;
    const identifiers = gedcomKey ? { importKey: `${gedcomKey}:${fsId}` } : { familySearchId: fsId };

    if (!write) {
      previewEdgesById.set(fsId, [...(previewEdgesById.get(fsId) ?? []), edge]);
      previewEdgesByPair.set(pairKey, edge);
    } else if (existing?.id) {
      await write.ctx.db.patch(existing.id, { ...identifiers, treeImportParentSlot: slot, updatedAt: now });
    } else {
      await write.ctx.db.insert("relationships", {
        vaultOwnerId: owner, type, person1: first.id!, person2: second.id!,
        ...identifiers, treeImportParentSlot: slot, childRelationType,
        reviewStatus: "proposed", proofLevel: "harvested", proofProvenance: harvestProvenance(write, now),
        creationProvenance: write.provenance, createdAt: now, updatedAt: now,
      });
    }
    return { status: existing ? "linked" : "created", ...(lineageDiffers ? { code: "RELATIONSHIP_LINEAGE_DIFFERS" } : {}) };
  }

  const evidence = treeEvidenceWriter(ctx, owner, findPerson, write, resolvePlace, options?.carry?.evidence);
  const outcomes: Outcome[] = [];
  for (const row of rows.slice(start, end)) {
    if (sourceKeys(row).some(key => duplicates.has(key))) outcomes.push(failed("DUPLICATE_BATCH_ID"));
    else if (row.kind === "person") outcomes.push(await savePerson(row.input));
    else if (row.kind === "relationship") outcomes.push(await saveRelationship(row.input));
    else if (row.kind === "event") outcomes.push(await evidence.saveEvent(row.input));
    else outcomes.push(await evidence.saveSource(row.input));
  }
  return {
    outcomes,
    ...(write
      ? {}
      : {
          carry: {
            people: [...people.entries()],
            previewNames: [...previewNames.entries()],
            previewEdgesById: [...previewEdgesById.entries()],
            previewEdgesByPair: [...previewEdgesByPair.entries()],
            evidence: evidence.snapshotPreview(),
          },
        }),
  };
}

function batchResponse(input: TreeImportBatch, rows: Row[], outcomes: Outcome[], current: Progress, replayed: boolean): BatchResponse {
  const offsets = { person: 0, relationship: 0, event: 0, source: 0 };
  return {
    ...current, batchIndex: input.batchIndex, dryRun: input.dryRun === true, replayed,
    results: outcomes.map((outcome, i) => {
      const row = rows[i];
      return {
        ...outcome,
        kind: row.kind,
        index: offsets[row.kind]++,
        ...(row.kind === "person" ? { fsId: row.input.fsId, ...(outcome.recordId ? { personId: outcome.recordId } : {}) } : {}),
      };
    }),
  };
}

function chunkEnd(rows: Row[], start: number) {
  let work = 0;
  let end = start;
  while (end < rows.length) {
    const row = rows[end];
    let weight = 1;
    if (row.kind === "source") {
      weight = 1 + (row.input.citations?.length ?? 0) + (row.input.sourceFacts?.length ?? 0) + (row.input.sourceContents?.length ?? 0);
    } else if (row.kind === "person") {
      const placeRefs = (row.input.birth?.place || row.input.birth?.placeId ? 1 : 0)
        + (row.input.death?.place || row.input.death?.placeId ? 1 : 0);
      weight = placeRefs > 0 ? placeRefs * 4 : 1;
    } else if (row.kind === "event" && (row.input.place || row.input.placeId)) {
      weight = 4;
    }
    if (end > start && work + weight > CHUNK_SIZE) break;
    work += weight;
    end++;
  }
  return end;
}

export const getImport = internalQuery({
  args: { ...args, importKey: v.string() },
  handler: async (ctx, { principal, grantId, importKey }) => {
    const grant = await importGrant(ctx, principal, grantId, GET_TREE_IMPORT_TOOL);
    const key = treeImportStatusSchema.parse({ importKey }).importKey;
    const session = await loadSession(ctx, principal.subject, grant._id, key);
    const pending = session && await loadBatch(ctx, session, session.nextBatchIndex);
    return { ...progress(session), exists: !!session, pendingRowsApplied: pending?.outcomes.length ?? 0 };
  },
});

export const resolveBatchPlacesStep = internalQuery({
  args: {
    vaultOwnerId: v.optional(v.string()),
    principal: v.optional(args.principal),
    grantId: v.optional(v.string()),
    toolName: v.optional(v.string()),
    keys: v.array(v.string()),
    importKey: v.optional(v.string()),
    batchIndex: v.optional(v.number()),
    checkLegacy: v.optional(v.boolean()),
    legacyCursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { vaultOwnerId, principal, grantId, toolName, keys, importKey, batchIndex, checkLegacy, legacyCursor }): Promise<PlaceResolutionStepResult> => {
    const grant = principal
      ? await importGrant(ctx, principal, grantId, toolName ?? IMPORT_TREE_BATCH_TOOL)
      : undefined;
    const owner = principal ? principal.subject : vaultOwnerId;
    if (!owner) fail("VALIDATION_ERROR", "Missing vault owner for place lookup.", "Retry the import.");
    if (grant && importKey !== undefined && batchIndex !== undefined) {
      const session = await loadSession(ctx, owner, grant._id, importKey);
      if (batchIndex < progress(session).nextBatchIndex) {
        return {
          skipPlaces: true as const,
          indexed: [] as { key: string; full: PlaceCandidate[]; short: PlaceCandidate[] }[],
          hasLegacy: false,
          fullHits: [] as { key: string; place: PlaceCandidate }[],
          nameHits: [] as { key: string; place: PlaceCandidate }[],
          isDone: true,
          continueCursor: null as string | null,
        };
      }
    }
    if (legacyCursor !== undefined) {
      const wanted = new Set(keys);
      const page = await ctx.db.query("places")
        .withIndex("by_owner_active_fullNameKey", q =>
          q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("fullNameKey", undefined),
        )
        .paginate({
          numItems: LEGACY_PLACE_PAGE_SIZE,
          maximumBytesRead: LEGACY_PLACE_MAX_BYTES,
          cursor: legacyCursor,
        });
      const fullHits: { key: string; place: PlaceCandidate }[] = [];
      const nameHits: { key: string; place: PlaceCandidate }[] = [];
      for (const doc of page.page) {
        const candidate: PlaceCandidate = { id: doc._id, name: doc.name, fullName: doc.fullName };
        const fullKey = doc.fullName.trim().toLowerCase();
        if (wanted.has(fullKey)) fullHits.push({ key: fullKey, place: candidate });
        const shortKey = doc.name.trim().toLowerCase();
        if (wanted.has(shortKey)) nameHits.push({ key: shortKey, place: candidate });
      }
      return {
        skipPlaces: false as const,
        indexed: [] as { key: string; full: PlaceCandidate[]; short: PlaceCandidate[] }[],
        hasLegacy: true,
        fullHits,
        nameHits,
        isDone: page.isDone,
        continueCursor: page.isDone ? null : page.continueCursor,
      };
    }

    const indexed = await Promise.all(keys.map(async key => {
      const fullRows = await ctx.db.query("places")
        .withIndex("by_owner_active_fullNameKey", q =>
          q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("fullNameKey", key),
        )
        .take(2);
      // Skip the short-name index whenever fullNameKey matched (at most 2 docs read per key).
      const shortRows = fullRows.length > 0
        ? []
        : await ctx.db.query("places")
          .withIndex("by_owner_active_nameKey", q =>
            q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("nameKey", key),
          )
          .take(2);
      return {
        key,
        full: fullRows.map(doc => ({ id: doc._id, name: doc.name, fullName: doc.fullName })),
        short: shortRows.map(doc => ({ id: doc._id, name: doc.name, fullName: doc.fullName })),
      };
    }));
    const hasLegacy = checkLegacy
      ? (await ctx.db.query("places")
        .withIndex("by_owner_active_fullNameKey", q =>
          q.eq("vaultOwnerId", owner).eq("archivedAt", undefined).eq("fullNameKey", undefined),
        )
        .take(1)).length > 0
      : false;
    return {
      skipPlaces: false as const,
      indexed,
      hasLegacy,
      fullHits: [] as { key: string; place: PlaceCandidate }[],
      nameHits: [] as { key: string; place: PlaceCandidate }[],
      isDone: true,
      continueCursor: null as string | null,
    };
  },
});

export const resolvePersonIdsStep = internalQuery({
  args: { ...args, fsIds: v.array(v.string()) },
  handler: async (ctx, { principal, grantId, fsIds }) => {
    const owner = principal.subject;
    await importGrant(ctx, principal, grantId, IMPORT_TREE_BATCH_TOOL);
    const resolved: { fsId: string; recordId: string }[] = [];
    await Promise.all(fsIds.map(async fsId => {
      const matches = await ctx.db.query("persons")
        .withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", fsId))
        .take(2);
      if (matches.length === 1 && matches[0].archivedAt === undefined) {
        resolved.push({ fsId, recordId: String(matches[0]._id) });
      }
    }));
    return resolved;
  },
});

export const previewBatch = internalQuery({
  args: {
    ...batchArgs,
    start: v.optional(v.number()),
    end: v.optional(v.number()),
    carry: v.optional(v.any()),
    resolvedPlaces: v.optional(v.any()),
  },
  handler: async (ctx, { principal, grantId, input, start, end, carry, resolvedPlaces }) => {
    const grant = await importGrant(ctx, principal, grantId, IMPORT_TREE_BATCH_TOOL);
    const parsed = treeImportBatchSchema.parse(input);
    const session = await loadSession(ctx, principal.subject, grant._id, parsed.importKey);
    const rows = batchRows(parsed);
    const from = start ?? 0;
    const to = end ?? rows.length;
    const result = await processRows(ctx, principal.subject, rows, from, to, undefined, undefined, {
      resolvedPlaces: resolvedPlaces as ResolvedPlaceEntry[] | undefined,
      carry: carry as PreviewCarry | undefined,
    });
    return {
      progress: progress(session),
      outcomes: result.outcomes,
      carry: result.carry,
    };
  },
});

export const applyBatchChunk = internalMutation({
  args: { ...batchArgs, requestHash: v.string(), resolvedPlaces: v.optional(v.any()) },
  handler: async (ctx, { principal, grantId, input, requestHash, resolvedPlaces }) => {
    const owner = principal.subject;
    const grant = await importGrant(ctx, principal, grantId, IMPORT_TREE_BATCH_TOOL);
    const parsed = treeImportBatchSchema.parse(input);
    const { importKey, batchIndex, cursor } = parsed;
    const rows = batchRows(parsed);
    let session = await loadSession(ctx, owner, grant._id, importKey);
    const current = progress(session);
    if (parsed.dryRun || batchIndex > current.nextBatchIndex) {
      fail("VALIDATION_ERROR", `Expected batch index ${current.nextBatchIndex}.`, "Read the saved cursor and submit the next batch in order.");
    }
    const receipt = session && await loadBatch(ctx, session, batchIndex);
    if (receipt && receipt.requestHash !== requestHash) {
      fail("IDEMPOTENCY_CONFLICT", "This batch index already belongs to a different payload.", "Resend the original batch unchanged. Send corrections at the next index.");
    }
    if (batchIndex < current.nextBatchIndex) {
      if (!receipt) fail("NOT_FOUND", "The original batch receipt is unavailable.", "Use the latest saved cursor to continue.");
      return { progress: current, outcomes: receipt.outcomes, done: true as const, replayed: true };
    }
    const now = Date.now();
    if (!session) {
      const id = await ctx.db.insert("treeImports", {
        vaultOwnerId: owner, grantId: grant._id, importKey, nextBatchIndex: 0, updatedAt: now,
      });
      session = (await ctx.db.get(id))!;
    }
    const operationId = `tree-import:${session._id}:${batchIndex}`;
    const outcomes = receipt?.outcomes ?? [];
    const chunk = await processRows(
      ctx,
      owner,
      rows,
      outcomes.length,
      chunkEnd(rows, outcomes.length),
      {
        ctx, grant, provenance: {
          actorKind: "chosen_ai", actorId: principal.clientId, method: "import", evidenceStatus: "unsourced",
          operationId, recordedAt: now,
        },
      },
      undefined,
      { resolvedPlaces: resolvedPlaces as ResolvedPlaceEntry[] | undefined },
    );
    outcomes.push(...chunk.outcomes);

    if (receipt) await ctx.db.patch(receipt._id, { outcomes });
    else await ctx.db.insert("treeImportBatches", { vaultOwnerId: owner, importId: session._id, batchIndex, requestHash, outcomes });
    if (outcomes.length < rows.length) return { progress: current, done: false as const, replayed: false };
    const nextBatchIndex = batchIndex + 1;
    await ctx.db.patch(session._id, { nextBatchIndex, cursor, updatedAt: now });
    await ctx.db.insert("agentActivity", {
      vaultOwnerId: owner, requestId: operationId, principalKind: "mcp", route: "/mcp", method: "tools/call",
      scope: IMPORT_TREE_BATCH_TOOL, outcome: "ok", statusCode: 200, createdAt: now,
      detail: `Imported batch ${batchIndex}: ${outcomes.length} rows, ${outcomes.filter(row => row.status === "failed").length} failed.`,
      grantId: grant._id, clientId: principal.clientId,
    });
    return { progress: { nextBatchIndex, cursor: cursor ?? null }, outcomes, done: true as const, replayed: false };
  },
});

function collectTextPlaceKeys(rows: Row[]): string[] {
  const keys = new Set<string>();
  const add = (place?: string, placeId?: string) => {
    if (placeId) return;
    const key = place?.trim().toLowerCase();
    if (key) keys.add(key);
  };
  for (const row of rows) {
    if (row.kind === "person") {
      add(row.input.birth?.place, row.input.birth?.placeId);
      add(row.input.death?.place, row.input.death?.placeId);
    } else if (row.kind === "event") {
      add(row.input.place, row.input.placeId);
    }
  }
  return [...keys];
}

async function resolvePlaceKeysInAction(
  ctx: ActionCtx,
  auth: { principal: Principal & { scopes: string[] }; grantId?: string; toolName?: string } | { vaultOwnerId: string },
  keys: string[],
  replayCheck?: { importKey: string; batchIndex: number },
): Promise<ResolvedPlaceEntry[]> {
  return resolvePlaceKeysPaginated(keys, stepArgs =>
    ctx.runQuery(internal.treeImport.resolveBatchPlacesStep, {
      ...auth,
      ...stepArgs,
      ...(stepArgs.checkLegacy && replayCheck ? replayCheck : {}),
    }),
  );
}

async function resolveAllBatchPlaces(
  ctx: ActionCtx,
  principal: Principal & { scopes: string[] },
  grantId: string | undefined,
  rows: Row[],
  replayCheck?: { importKey: string; batchIndex: number },
): Promise<ResolvedPlaceEntry[]> {
  return resolvePlaceKeysInAction(ctx, { principal, grantId }, collectTextPlaceKeys(rows), replayCheck);
}

async function resolveGedcomChunkPlaces(
  ctx: ActionCtx,
  auth: { principal: Principal & { scopes: string[] }; grantId?: string; toolName?: string } | { vaultOwnerId: string },
  batchInput: {
    people?: ReadonlyArray<{ birth?: { place?: string; placeId?: string }; death?: { place?: string; placeId?: string } }>;
    events?: ReadonlyArray<{ place?: string; placeId?: string }>;
    relationships?: ReadonlyArray<unknown>;
    sources?: ReadonlyArray<unknown>;
  },
  cache: Map<string, PlaceCandidate | null>,
): Promise<ResolvedPlaceEntry[]> {
  const keys = collectBatchTextPlaceKeys(batchInput);
  const missing = keys.filter(key => !cache.has(key));
  if (missing.length > 0) {
    const resolved = await resolvePlaceKeysInAction(ctx, auth, missing);
    for (const entry of resolved) cache.set(entry.key, entry.place);
  }
  return keys.map(key => ({ key, place: cache.get(key) ?? null }));
}

export const importBatch = internalAction({
  args: batchArgs,
  handler: async (ctx, { principal, grantId, input }): Promise<BatchResponse> => {
    const parsed = treeImportBatchSchema.parse(input);
    if (new TextEncoder().encode(JSON.stringify(parsed)).byteLength > FAMILY_HISTORY_MCP_LIMITS.requestBytes) {
      fail("VALIDATION_ERROR", "This tree batch exceeds the request byte limit.", "Split it into smaller batches.");
    }
    const rows = batchRows(parsed);
    if (parsed.dryRun) {
      const resolvedPlaces = await resolveAllBatchPlaces(ctx, principal, grantId, rows);
      if (rows.length === 0) {
        const step = await ctx.runQuery(internal.treeImport.previewBatch, {
          principal, grantId, input: parsed, start: 0, end: 0, resolvedPlaces,
        });
        return batchResponse(parsed, rows, step.outcomes, step.progress, false);
      }
      const outcomes: Outcome[] = [];
      let carry: PreviewCarry | undefined;
      let current: Progress = { nextBatchIndex: 0, cursor: null };
      let start = 0;
      while (start < rows.length) {
        const end = chunkEnd(rows, start);
        const step = await ctx.runQuery(internal.treeImport.previewBatch, {
          principal, grantId, input: parsed, start, end, carry, resolvedPlaces,
        });
        outcomes.push(...step.outcomes);
        carry = step.carry;
        current = step.progress;
        start = end;
      }
      return batchResponse(parsed, rows, outcomes, current, false);
    }
    const payload = { ...parsed };
    delete payload.dryRun;
    const requestHash = await hashMcpInput(payload);
    const resolvedPlaces = await resolveAllBatchPlaces(ctx, principal, grantId, rows, {
      importKey: payload.importKey,
      batchIndex: payload.batchIndex,
    });
    for (let i = 0; i < TREE_IMPORT_LIMIT; i++) {
      const result = await ctx.runMutation(internal.treeImport.applyBatchChunk, {
        principal, grantId, input: payload, requestHash, resolvedPlaces,
      });
      if (result.done) {
        let outcomes = result.outcomes;
        if (result.replayed) {
          const missingFsIds = [...new Set(outcomes.flatMap((outcome, idx) => {
            const row = rows[idx];
            return row?.kind === "person" && outcome.status !== "failed" && !outcome.recordId ? [row.input.fsId] : [];
          }))];
          if (missingFsIds.length > 0) {
            const resolvedIds = new Map<string, string>();
            for (let offset = 0; offset < missingFsIds.length; offset += PERSON_HYDRATE_SLICE) {
              const slice = missingFsIds.slice(offset, offset + PERSON_HYDRATE_SLICE);
              const step = await ctx.runQuery(internal.treeImport.resolvePersonIdsStep, { principal, grantId, fsIds: slice });
              for (const item of step) resolvedIds.set(item.fsId, item.recordId);
            }
            outcomes = outcomes.map((outcome, idx) => {
              const row = rows[idx];
              if (!row || row.kind !== "person" || outcome.status === "failed" || outcome.recordId) return outcome;
              const recordId = resolvedIds.get(row.input.fsId);
              return recordId ? { ...outcome, recordId } : outcome;
            });
          }
        }
        return batchResponse(parsed, rows, outcomes, result.progress, result.replayed);
      }
    }
    throw new Error("Tree import chunk limit exceeded.");
  },
});

export const applyGedcomChunk = internalMutation({
  args: {
    vaultOwnerId: v.string(),
    fileKey: v.string(),
    input: v.any(),
    resolvedPlaces: v.optional(v.any()),
    mcp: v.optional(v.object({
      principal: args.principal,
      grantId: v.optional(v.string()),
      sessionId: v.id("gedcomImports"),
      importKey: v.string(),
    })),
  },
  handler: async (ctx, { vaultOwnerId, fileKey, input, resolvedPlaces, mcp }) => {
    const grant = mcp ? await importGrant(ctx, mcp.principal, mcp.grantId, IMPORT_GEDCOM_TOOL) : undefined;
    const owner = mcp ? mcp.principal.subject : vaultOwnerId;
    const now = Date.now();
    const parsed = treeImportBatchSchema.parse({ importKey: fileKey, batchIndex: 0, ...input });
    const itemCount = Math.max(1, treeImportItemCount(parsed));
    const chunkBytes = new TextEncoder().encode(JSON.stringify(input)).byteLength;
    if (mcp) {
      const session = await ctx.db.get(mcp.sessionId);
      if (
        !session || session.vaultOwnerId !== owner || session.grantId !== grant!._id
        || session.importKey !== mcp.importKey || session.fileKey !== fileKey
        || session.state !== "importing" || session.expiresAt <= now
      ) {
        fail("STALE_VERSION", "This GEDCOM import session expired or was replaced.", "Retry the GEDCOM import.");
      }
      await assertWriteBatch(ctx, owner, "gedcom_import", itemCount, chunkBytes, session.admittedLimits);
    } else {
      await assertWriteBatch(ctx, owner, "gedcom_import", itemCount, chunkBytes);
    }
    const rows = batchRows(parsed);
    const chunk = await processRows(
      ctx,
      owner,
      rows,
      0,
      rows.length,
      {
        ctx,
        grant,
        provenance: mcp
          ? {
              actorKind: "chosen_ai", actorId: mcp.principal.clientId, method: "import", evidenceStatus: "unsourced",
              operationId: `gedcom:${fileKey}`, recordedAt: now,
            }
          : {
              actorKind: "user", actorId: owner, method: "import", evidenceStatus: "unsourced",
              operationId: `gedcom:${fileKey}`, recordedAt: now,
            },
      },
      fileKey,
      { resolvedPlaces: resolvedPlaces as ResolvedPlaceEntry[] | undefined },
    );
    return chunk.outcomes.map((result, index) => ({ kind: rows[index].kind, status: result.status }));
  },
});

const GEDCOM_PART_TTL_MS = 30 * 60_000;
const MAX_ACTIVE_GEDCOM_STAGING_PER_GRANT = 4;

const gedcomResultValidator = v.object({
  version: v.string(),
  ignoredReferences: v.number(),
  shortenedFields: v.number(),
  added: v.object({ person: v.number(), relationship: v.number(), event: v.number(), source: v.number() }),
  skipped: v.number(),
  existing: v.number(),
});

async function cancelCleanupJob(ctx: MutationCtx, jobId?: Id<"_scheduled_functions">) {
  if (!jobId) return;
  try {
    await ctx.scheduler.cancel(jobId);
  } catch {
    // Already executed or canceled.
  }
}

async function deleteSessionParts(ctx: MutationCtx, sessionId: Id<"gedcomImports">) {
  const rows = await ctx.db.query("gedcomUploadParts")
    .withIndex("by_session", q => q.eq("sessionId", sessionId))
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
}

async function purgeGedcomSession(ctx: MutationCtx, session: Doc<"gedcomImports">) {
  await deleteSessionParts(ctx, session._id);
  await cancelCleanupJob(ctx, session.cleanupJobId);
  await ctx.db.delete(session._id);
}

export const claimOrStageGedcom = internalMutation({
  args: {
    ...args,
    importKey: v.string(),
    partIndex: v.number(),
    totalParts: v.number(),
    text: v.string(),
    textHash: v.string(),
    byteLength: v.number(),
  },
  handler: async (ctx, { principal, grantId, importKey, partIndex, totalParts, text, textHash, byteLength }) => {
    const grant = await importGrant(ctx, principal, grantId, IMPORT_GEDCOM_TOOL);
    const owner = principal.subject;
    const now = Date.now();
    if (
      !Number.isInteger(partIndex) || !Number.isInteger(totalParts)
      || partIndex < 0 || partIndex >= totalParts || totalParts < 1 || totalParts > GEDCOM_MCP_MAX_PARTS
    ) {
      fail("VALIDATION_ERROR", "Invalid GEDCOM part index or totalParts.", `Use partIndex 0..totalParts-1 with at most ${GEDCOM_MCP_MAX_PARTS} parts.`);
    }
    if (byteLength > GEDCOM_MCP_MAX_PART_BYTES) {
      fail("VALIDATION_ERROR", "This GEDCOM part exceeds the 200 KB UTF-8 limit.", "Split the GEDCOM into smaller parts and retry.");
    }
    const effective = await limitsFor(ctx, owner);
    const batchLimits = {
      enforcement: effective.enforcement,
      maxItems: effective.limits.mcpBatchMaxItems,
      maxBytes: effective.limits.mcpBatchMaxBytes,
    };

    let session = await ctx.db.query("gedcomImports")
      .withIndex("by_owner_key", q => q.eq("vaultOwnerId", owner).eq("importKey", importKey))
      .unique();
    if (session) {
      if (session.grantId !== grant._id) {
        fail("NOT_FOUND", "This import key is unavailable for this connection.", "Use a new import key to start another GEDCOM import.");
      }
      if (session.state === "imported" && session.result) {
        if (session.totalParts === totalParts && session.partHashes?.[partIndex] === textHash) {
          return { action: "replayed" as const, result: session.result };
        }
        fail("IDEMPOTENCY_CONFLICT", "This GEDCOM importKey already finished with different content.", "Retry with the exact original part payload, or choose a new importKey.");
      }
      if (session.state === "importing" && session.expiresAt > now) {
        if (session.totalParts !== totalParts || (session.partHashes?.[partIndex] && session.partHashes[partIndex] !== textHash)) {
          fail("IDEMPOTENCY_CONFLICT", "This GEDCOM import is already running with different content.", "Use a new importKey for a different GEDCOM.");
        }
        fail("STALE_VERSION", "This GEDCOM import is currently running.", "Wait briefly and retry with the exact same importKey and part to read its completion receipt.");
      }
      if (session.expiresAt <= now) {
        await purgeGedcomSession(ctx, session);
        session = null;
      }
    }

    if (!session) {
      const [stagingRows, importingRows] = await Promise.all([
        ctx.db.query("gedcomImports")
          .withIndex("by_owner_grant_state", q => q.eq("vaultOwnerId", owner).eq("grantId", grant._id).eq("state", "staging"))
          .collect(),
        ctx.db.query("gedcomImports")
          .withIndex("by_owner_grant_state", q => q.eq("vaultOwnerId", owner).eq("grantId", grant._id).eq("state", "importing"))
          .collect(),
      ]);
      let activeForGrant = 0;
      for (const row of [...stagingRows, ...importingRows]) {
        if (row.expiresAt <= now) {
          await purgeGedcomSession(ctx, row);
          continue;
        }
        activeForGrant++;
      }
      if (activeForGrant >= MAX_ACTIVE_GEDCOM_STAGING_PER_GRANT) {
        fail("VALIDATION_ERROR", "Too many active GEDCOM uploads for this connection.", "Finish an active staged GEDCOM upload before starting another.");
      }
      const expiresAt = now + GEDCOM_PART_TTL_MS;
      if (totalParts === 1) {
        if (byteLength > GEDCOM_MAX_BYTES) {
          fail("VALIDATION_ERROR", "Choose a GEDCOM up to 3 MiB.", "Trim the GEDCOM to 3 MiB or split into smaller family exports.");
        }
        const fileKey = `ged-${await hashMcpInput(text)}`;
        const sessionId = await ctx.db.insert("gedcomImports", {
          vaultOwnerId: owner, grantId: grant._id, importKey, state: "importing",
          totalParts: 1, partHashes: [textHash], fileKey, admittedLimits: batchLimits, updatedAt: now, expiresAt,
        });
        const cleanupJobId = await ctx.scheduler.runAt(expiresAt + 60_000, internal.treeImport.cleanupExpiredGedcomParts, {
          vaultOwnerId: owner, sessionId, importKey, expectedExpiresAt: expiresAt,
        });
        await ctx.db.patch(sessionId, { cleanupJobId });
        return { action: "import" as const, owner, grantId: grant._id, sessionId, fileKey, assembledText: text, batchLimits };
      }
      const sessionId = await ctx.db.insert("gedcomImports", {
        vaultOwnerId: owner, grantId: grant._id, importKey, state: "staging",
        totalParts, updatedAt: now, expiresAt,
      });
      await ctx.db.insert("gedcomUploadParts", {
        vaultOwnerId: owner, grantId: grant._id, sessionId, importKey, partIndex, totalParts,
        text, textHash, byteLength, updatedAt: now, expiresAt,
      });
      const cleanupJobId = await ctx.scheduler.runAt(expiresAt + 60_000, internal.treeImport.cleanupExpiredGedcomParts, {
        vaultOwnerId: owner, sessionId, importKey, expectedExpiresAt: expiresAt,
      });
      await ctx.db.patch(sessionId, { cleanupJobId });
      const missingParts: number[] = [];
      for (let i = 0; i < totalParts; i++) if (i !== partIndex) missingParts.push(i);
      return { action: "staged" as const, receivedParts: [partIndex], missingParts, totalParts };
    }

    if (session.totalParts !== totalParts) {
      fail("IDEMPOTENCY_CONFLICT", "totalParts changed for an active GEDCOM upload.", "Keep totalParts identical for this importKey, or start a new importKey.");
    }
    const existing = await ctx.db.query("gedcomUploadParts")
      .withIndex("by_session", q => q.eq("sessionId", session._id))
      .collect();
    const current = existing.find(row => row.partIndex === partIndex);
    if (current) {
      if (current.textHash !== textHash) {
        fail("IDEMPOTENCY_CONFLICT", "This GEDCOM part was already uploaded with different content.", "Retry with the exact same part payload, or start a new importKey.");
      }
    } else {
      const otherBytes = existing.reduce((sum, row) => sum + row.byteLength, 0);
      if (otherBytes + byteLength > GEDCOM_MAX_BYTES) {
        fail("VALIDATION_ERROR", "The combined GEDCOM exceeds the 3 MiB limit.", "Trim the GEDCOM to 3 MiB or split into smaller family exports.");
      }
      await ctx.db.insert("gedcomUploadParts", {
        vaultOwnerId: owner, grantId: grant._id, sessionId: session._id, importKey, partIndex, totalParts,
        text, textHash, byteLength, updatedAt: now, expiresAt: session.expiresAt,
      });
    }
    const byIndex = new Map<number, { text: string; textHash: string }>();
    for (const row of existing) byIndex.set(row.partIndex, { text: row.text, textHash: row.textHash });
    byIndex.set(partIndex, { text, textHash });
    const receivedParts = [...byIndex.keys()].sort((a, b) => a - b);
    const missingParts: number[] = [];
    for (let i = 0; i < totalParts; i++) if (!byIndex.has(i)) missingParts.push(i);
    if (missingParts.length > 0) {
      return { action: "staged" as const, receivedParts, missingParts, totalParts };
    }
    let assembledText = "";
    const partHashes: string[] = [];
    for (let i = 0; i < totalParts; i++) {
      const entry = byIndex.get(i)!;
      assembledText += entry.text;
      partHashes.push(entry.textHash);
    }
    const fileKey = `ged-${await hashMcpInput(assembledText)}`;
    const nextExpiresAt = Math.max(session.expiresAt, now + 5 * 60_000);
    let nextCleanupJobId = session.cleanupJobId;
    if (nextExpiresAt > session.expiresAt) {
      await cancelCleanupJob(ctx, session.cleanupJobId);
      nextCleanupJobId = await ctx.scheduler.runAt(nextExpiresAt + 60_000, internal.treeImport.cleanupExpiredGedcomParts, {
        vaultOwnerId: owner, sessionId: session._id, importKey, expectedExpiresAt: nextExpiresAt,
      });
    }
    await ctx.db.patch(session._id, {
      state: "importing",
      partHashes,
      fileKey,
      admittedLimits: batchLimits,
      cleanupJobId: nextCleanupJobId,
      updatedAt: now,
      expiresAt: nextExpiresAt,
    });
    return { action: "import" as const, owner, grantId: grant._id, sessionId: session._id, fileKey, assembledText, batchLimits };
  },
});

export const completeGedcomImport = internalMutation({
  args: {
    ...args,
    sessionId: v.id("gedcomImports"),
    importKey: v.string(),
    fileKey: v.string(),
    result: gedcomResultValidator,
  },
  handler: async (ctx, { principal, grantId, sessionId, importKey, fileKey, result }) => {
    const grant = await importGrant(ctx, principal, grantId, IMPORT_GEDCOM_TOOL);
    const owner = principal.subject;
    const now = Date.now();
    const session = await ctx.db.get(sessionId);
    if (
      !session || session.vaultOwnerId !== owner || session.grantId !== grant._id
      || session.importKey !== importKey || session.fileKey !== fileKey
      || session.state !== "importing" || session.expiresAt <= now
    ) {
      fail("STALE_VERSION", "This GEDCOM import session expired or was replaced.", "Retry the GEDCOM import.");
    }
    await deleteSessionParts(ctx, sessionId);
    await cancelCleanupJob(ctx, session.cleanupJobId);
    await ctx.db.patch(sessionId, {
      state: "imported",
      result,
      cleanupJobId: undefined,
      admittedLimits: undefined,
      updatedAt: now,
    });
    const addedCount = result.added.person + result.added.relationship + result.added.event + result.added.source;
    await ctx.db.insert("agentActivity", {
      vaultOwnerId: owner,
      requestId: `gedcom:${importKey}:${fileKey.slice(0, 16)}`,
      principalKind: "mcp",
      route: "/mcp",
      method: "tools/call",
      scope: IMPORT_GEDCOM_TOOL,
      outcome: "ok",
      statusCode: 200,
      createdAt: now,
      detail: `Imported GEDCOM ${result.version} (${importKey}): ${addedCount} created, ${result.existing} existing, ${result.skipped} skipped.`,
      grantId: grant._id,
      clientId: principal.clientId,
    });
  },
});

export const failGedcomImport = internalMutation({
  args: { vaultOwnerId: v.string(), grantId: v.id("mcpGrants"), sessionId: v.id("gedcomImports"), importKey: v.string() },
  handler: async (ctx, { vaultOwnerId, grantId, sessionId, importKey }) => {
    const session = await ctx.db.get(sessionId);
    if (
      !session || session.vaultOwnerId !== vaultOwnerId || session.grantId !== grantId
      || session.importKey !== importKey || session.state !== "importing"
    ) {
      return;
    }
    await purgeGedcomSession(ctx, session);
  },
});

export const cleanupExpiredGedcomParts = internalMutation({
  args: {
    vaultOwnerId: v.string(),
    sessionId: v.id("gedcomImports"),
    importKey: v.string(),
    expectedExpiresAt: v.number(),
  },
  handler: async (ctx, { vaultOwnerId, sessionId, importKey, expectedExpiresAt }) => {
    const now = Date.now();
    const session = await ctx.db.get(sessionId);
    if (
      !session || session.vaultOwnerId !== vaultOwnerId
      || session.importKey !== importKey || session.state === "imported"
      || session.expiresAt !== expectedExpiresAt
    ) {
      return;
    }
    if (session.expiresAt > now) {
      await cancelCleanupJob(ctx, session.cleanupJobId);
      const cleanupJobId = await ctx.scheduler.runAt(session.expiresAt + 60_000, internal.treeImport.cleanupExpiredGedcomParts, {
        vaultOwnerId, sessionId, importKey, expectedExpiresAt: session.expiresAt,
      });
      await ctx.db.patch(session._id, { cleanupJobId });
      return;
    }
    await purgeGedcomSession(ctx, session);
  },
});

type McpGedcomImportResponse =
  | { status: "part_stored"; importKey: string; partIndex: number; totalParts: number; receivedParts: number[]; missingParts: number[] }
  | ({ status: "imported"; replayed: boolean; importKey: string; nextRecommendedTool: string } & GedcomImportResult);

export const importGedcom = internalAction({
  args: batchArgs,
  handler: async (ctx, { principal, grantId, input }): Promise<McpGedcomImportResponse> => {
    const parsed = gedcomImportInputSchema.parse(input);
    const partBytes = new TextEncoder().encode(parsed.text).byteLength;
    if (partBytes > GEDCOM_MCP_MAX_PART_BYTES) {
      fail("VALIDATION_ERROR", "This GEDCOM part exceeds the 200 KB UTF-8 limit.", "Split the GEDCOM into parts up to 200 KB UTF-8 using partIndex and totalParts.");
    }
    const totalParts = parsed.totalParts ?? 1;
    const partIndex = parsed.partIndex ?? 0;
    const textHash = await hashMcpInput(parsed.text);
    const claimed = await ctx.runMutation(internal.treeImport.claimOrStageGedcom, {
      principal, grantId, importKey: parsed.importKey, partIndex, totalParts,
      text: parsed.text, textHash, byteLength: partBytes,
    });
    if (claimed.action === "replayed") {
      return {
        status: "imported",
        replayed: true,
        importKey: parsed.importKey,
        ...claimed.result,
        nextRecommendedTool: "family_history_get_gap_radar",
      };
    }
    if (claimed.action === "staged") {
      return {
        status: "part_stored",
        importKey: parsed.importKey,
        partIndex,
        totalParts: claimed.totalParts,
        receivedParts: claimed.receivedParts,
        missingParts: claimed.missingParts,
      };
    }
    try {
      if (new TextEncoder().encode(claimed.assembledText).byteLength > GEDCOM_MAX_BYTES) {
        fail("VALIDATION_ERROR", "Choose a GEDCOM up to 3 MiB.", "Trim the GEDCOM to 3 MiB or split into smaller family exports.");
      }
      const { fileKey } = claimed;
      let plan;
      try {
        plan = planGedcomImport(claimed.assembledText, fileKey);
      } catch (error) {
        if (error instanceof GedcomError) {
          fail("VALIDATION_ERROR", error.message, "Export a valid UTF-8 GEDCOM 5.5.1 or 7.0 file with HEAD and TRLR records and retry.");
        }
        throw error;
      }
      const chunkOptions = claimed.batchLimits.enforcement === "on"
        ? { maxItems: claimed.batchLimits.maxItems, maxBytes: claimed.batchLimits.maxBytes }
        : undefined;
      if (claimed.batchLimits.enforcement === "on") {
        const encoder = new TextEncoder();
        for (const batchInput of plan.batches(chunkOptions)) {
          const itemCount = Math.max(1, treeImportItemCount(batchInput));
          const chunkBytes = encoder.encode(JSON.stringify(batchInput)).byteLength;
          const refusal = batchVerdict(
            { items: itemCount, bytes: chunkBytes },
            { mcpBatchMaxItems: claimed.batchLimits.maxItems, mcpBatchMaxBytes: claimed.batchLimits.maxBytes },
          );
          if (refusal) {
            throw new Error(`MCP_FAMILY_HISTORY_ERROR:${JSON.stringify(refusal)}`);
          }
        }
      }
      const result: GedcomImportResult = {
        version: plan.version,
        ignoredReferences: plan.ignoredReferences,
        shortenedFields: plan.shortenedFields,
        added: { person: 0, relationship: 0, event: 0, source: 0 },
        skipped: 0,
        existing: 0,
      };
      const gedcomPlaceCache = new Map<string, PlaceCandidate | null>();
      for (const batchInput of plan.batches(chunkOptions)) {
        const resolvedPlaces = await resolveGedcomChunkPlaces(
          ctx,
          { principal, grantId, toolName: IMPORT_GEDCOM_TOOL },
          batchInput,
          gedcomPlaceCache,
        );
        const outcomes = await ctx.runMutation(internal.treeImport.applyGedcomChunk, {
          vaultOwnerId: claimed.owner,
          fileKey,
          input: batchInput,
          resolvedPlaces,
          mcp: { principal, grantId, sessionId: claimed.sessionId, importKey: parsed.importKey },
        });
        for (const outcome of outcomes) {
          if (outcome.status === "created") result.added[outcome.kind]++;
          else if (outcome.status === "failed") result.skipped++;
          else result.existing++;
        }
      }
      await ctx.runMutation(internal.treeImport.completeGedcomImport, {
        principal, grantId, sessionId: claimed.sessionId, importKey: parsed.importKey, fileKey, result,
      });
      return {
        status: "imported",
        replayed: false,
        importKey: parsed.importKey,
        ...result,
        nextRecommendedTool: "family_history_get_gap_radar",
      };
    } catch (error) {
      await ctx.runMutation(internal.treeImport.failGedcomImport, {
        vaultOwnerId: claimed.owner, grantId: claimed.grantId, sessionId: claimed.sessionId, importKey: parsed.importKey,
      });
      throw error;
    }
  },
});
