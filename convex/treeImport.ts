import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./searchServer";
import { assertGrantPermits } from "./mcpGrants";
import { appendPersonHistory } from "./personHistory";
import { hashMcpInput, type McpMachineErrorCode } from "../lib/mcp/contract";
import {
  GET_TREE_IMPORT_TOOL, IMPORT_TREE_BATCH_TOOL, TREE_IMPORT_LIMIT,
  treeImportBatchSchema, treeImportStatusSchema, type TreeImportBatch,
} from "../lib/mcp/treeImport";

const CHUNK_SIZE = 32;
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
type Row = { kind: "person"; input: PersonInput } | { kind: "relationship"; input: RelationshipInput };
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
  results: (Outcome & { kind: Row["kind"]; index: number })[];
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
const sourceKey = (row: Row) => row.kind === "person"
  ? personSourceKey(row.input.fsId)
  : JSON.stringify(["relationship", row.input.fsId, row.input.parentSlot]);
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
  write?: { ctx: MutationCtx; grant: Doc<"mcpGrants">; provenance: NonNullable<Person["creationProvenance"]> },
): Promise<Outcome[]> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const key = sourceKey(row);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }

  const people = new Map<string, PersonRef | null>();
  const previewNames = new Map<string, { ref: PersonRef; name: PersonInput["name"] }>();
  const previewEdgesById = new Map<string, Edge[]>();
  const previewEdgesByPair = new Map<string, Edge>();
  const now = Date.now();

  const findPeople = (fsId: string) => ctx.db.query("persons")
    .withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", fsId)).take(2);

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
    const matches = await findPeople(fsId);
    if (matches.length > 1) return failed("AMBIGUOUS_PERSON_ID");
    const row = matches[0];
    if (row) {
      if (row.archivedAt !== undefined) return failed("ARCHIVED_PERSON");
      if (sameName(row.name, name)) return { status: "unchanged" };
      if (!row.livingStatusUnknown || !row.treeImportNameHash || await hashMcpInput({ given: row.name.given, surname: row.name.surname }) !== row.treeImportNameHash) {
        return { status: "kept", code: "PERSON_NAME_DIFFERS" };
      }
      const nextName = { ...row.name, ...name };
      if (write) {
        await write.ctx.db.patch(row._id, { name: nextName, treeImportNameHash: await hashMcpInput(name), updatedAt: now });
        await appendPersonHistory(write.ctx, {
          vaultOwnerId: owner, personId: row._id, at: now, operation: "edit",
          source: "mcp", grantId: write.grant._id, fields: ["name"],
        });
      } else previewNames.set(personKey({ fsId, id: row._id }), { ref: { fsId, id: row._id }, name });
      return { status: "updated" };
    }

    const candidates = new Map<string, PersonRef>();
    if (name.given && name.surname) {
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
      vaultOwnerId: owner, fsId, name, treeImportNameHash: await hashMcpInput(name),
      sex: "unknown", living: true, livingStatusUnknown: true, researchStatus: "basic",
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
    return { status: "created", ...(suggestions.length ? { suggestions: suggestions.length } : {}) };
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
    const lookup = await ctx.db.query("relationships")
      .withIndex("by_owner_fs_id", q => q.eq("vaultOwnerId", owner).eq("familySearchId", fsId)).take(4);
    const bySource = [...lookup.map(storedEdge), ...(previewEdgesById.get(fsId) ?? [])];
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
    const existing = previewEdgesByPair.get(pairKey) ?? (pair ? storedEdge(pair) : exact[0]);
    if (existing?.archived) return failed("ARCHIVED_RELATIONSHIP");
    if (existing?.fsId && (existing.fsId !== fsId || (existing.slot && existing.slot !== slot))) {
      return failed("RELATIONSHIP_PAIR_CONFLICT");
    }
    const lineageDiffers = existing && childRelationType && childRelationType !== existing.lineage;
    if (existing?.fsId) return lineageDiffers
      ? { status: "kept", code: "RELATIONSHIP_LINEAGE_DIFFERS" }
      : { status: "unchanged" };
    if (existing) edge.lineage = existing.lineage;

    if (!write) {
      previewEdgesById.set(fsId, [...(previewEdgesById.get(fsId) ?? []), edge]);
      previewEdgesByPair.set(pairKey, edge);
    } else if (existing?.id) {
      await write.ctx.db.patch(existing.id, { familySearchId: fsId, treeImportParentSlot: slot, updatedAt: now });
    } else {
      await write.ctx.db.insert("relationships", {
        vaultOwnerId: owner, type, person1: first.id!, person2: second.id!,
        familySearchId: fsId, treeImportParentSlot: slot, childRelationType,
        reviewStatus: "proposed", creationProvenance: write.provenance, createdAt: now, updatedAt: now,
      });
    }
    return { status: existing ? "linked" : "created", ...(lineageDiffers ? { code: "RELATIONSHIP_LINEAGE_DIFFERS" } : {}) };
  }

  const outcomes: Outcome[] = [];
  for (const row of rows.slice(start, end)) {
    if (duplicates.has(sourceKey(row))) outcomes.push(failed("DUPLICATE_BATCH_ID"));
    else if (row.kind === "person") outcomes.push(await savePerson(row.input));
    else outcomes.push(await saveRelationship(row.input));
  }
  return outcomes;
}

function batchResponse(input: TreeImportBatch, rows: Row[], outcomes: Outcome[], current: Progress, replayed: boolean): BatchResponse {
  const personCount = input.people?.length ?? 0;
  return {
    ...current, batchIndex: input.batchIndex, dryRun: input.dryRun === true, replayed,
    results: outcomes.map((outcome, i) => ({
      ...outcome, kind: rows[i].kind, index: i < personCount ? i : i - personCount,
    })),
  };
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

export const previewBatch = internalQuery({
  args: batchArgs,
  handler: async (ctx, { principal, grantId, input }): Promise<BatchResponse> => {
    const grant = await importGrant(ctx, principal, grantId, IMPORT_TREE_BATCH_TOOL);
    const parsed = treeImportBatchSchema.parse(input);
    const session = await loadSession(ctx, principal.subject, grant._id, parsed.importKey);
    const rows = batchRows(parsed);
    const outcomes = await processRows(ctx, principal.subject, rows, 0, rows.length);
    return batchResponse(parsed, rows, outcomes, progress(session), false);
  },
});

export const applyBatchChunk = internalMutation({
  args: { ...batchArgs, requestHash: v.string() },
  handler: async (ctx, { principal, grantId, input, requestHash }) => {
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
    outcomes.push(...await processRows(ctx, owner, rows, outcomes.length, outcomes.length + CHUNK_SIZE, {
      ctx, grant, provenance: {
        actorKind: "chosen_ai", actorId: principal.clientId, method: "import", evidenceStatus: "unsourced",
        operationId, recordedAt: now,
      },
    }));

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

export const importBatch = internalAction({
  args: batchArgs,
  handler: async (ctx, { principal, grantId, input }): Promise<BatchResponse> => {
    const parsed = treeImportBatchSchema.parse(input);
    if (parsed.dryRun) return ctx.runQuery(internal.treeImport.previewBatch, { principal, grantId, input: parsed });
    const payload = { ...parsed };
    delete payload.dryRun;
    const requestHash = await hashMcpInput(payload);
    for (let i = 0; i < Math.ceil(TREE_IMPORT_LIMIT / CHUNK_SIZE); i++) {
      const result = await ctx.runMutation(internal.treeImport.applyBatchChunk, { principal, grantId, input: payload, requestHash });
      if (result.done) return batchResponse(parsed, batchRows(parsed), result.outcomes, result.progress, result.replayed);
    }
    throw new Error("Tree import chunk limit exceeded.");
  },
});
