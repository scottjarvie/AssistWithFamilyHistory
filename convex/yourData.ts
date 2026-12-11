import { mediaTarget, storageMediaArgs } from "./lib/storageManagement";
import type { MediaRemoval, OwnerStorageList } from "./storageCleanup";
/**
 * The person's own view of their workspace: stats (`/app/me`), the Library
 * shelves (`/app/library`) and the export (`/app/settings/data`).
 *
 * Everything reads existing records; nothing here is a parallel store. Reads
 * are capped so one page view stays cheap even on a 5,000-person tree.
 */
import { v, type Infer } from "convex/values";
import { formatPersonName } from "./vaultCore";
import type { FunctionReference } from "convex/server";
import type { Doc, TableNames } from "./_generated/dataModel";
import { action, internalQuery, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { mutation } from "./searchServer";
import { requireWebsitePerson, authorizeTenantAction, authorizeTenantMutation, type TrustBoundaryShadowEntry } from "./access";
import { EXPORT_TABLES, type ExportTable } from "../lib/vault/exportTables";
import { readConnections } from "./mcpGrants";
import { countsReady, ownerTableCounter } from "./vaultCounts";
import { storageTotalsFor } from "./usageLimits";
import { INSTRUCTION_LIMITS, normalizeHomePersonFsId } from "../lib/vault/instructions";
import { sanitizeMediaForClient } from "../lib/media/sanitizeMedia";

const self = (internal as unknown as {
  yourData: {
    getYourStatsInternal: FunctionReference<"query", "internal">;
    getLibraryShelvesInternal: FunctionReference<"query", "internal">;
    exportPageInternal: FunctionReference<"query", "internal">;
  };
}).yourData;
const shadowRecorder = (internal as unknown as {
  trustBoundary: { recordShadowDenial: FunctionReference<"mutation", "internal"> };
}).trustBoundary.recordShadowDenial;

/** Persons are counted up to this; everything else up to SMALL_CAP. */
const PEOPLE_CAP = 5_000;
const SMALL_CAP = 1_000;
const B2_USD_PER_BYTE_MONTH = 0.006 / (1_000 ** 3);
const DAY = 24 * 60 * 60 * 1000;

async function ownedRows<T extends TableNames>(ctx: QueryCtx, table: T, owner: string, cap: number, order: "asc" | "desc" = "asc") {
  // Iterate so large story/source documents cannot exhaust the query byte budget.
  // Each table reads at most its cap, or 250 KB plus one document.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const query = (ctx.db.query(table) as any).withIndex("by_owner", (q: any) => q.eq("vaultOwnerId", owner)).order(order);
  const rows: Doc<T>[] = [];
  let bytes = 0;
  const encoder = new TextEncoder();
  for await (const row of query) {
    rows.push(row);
    bytes += encoder.encode(JSON.stringify(row)).byteLength;
    if (rows.length >= cap || bytes >= 250_000) return { rows, more: true };
  }
  return { rows, more: false };
}

function tally<T>(rows: T[], key: (row: T) => string) {
  const out: Record<string, number> = {};
  for (const row of rows) out[key(row)] = (out[key(row)] ?? 0) + 1;
  return out;
}

export type YourStats = Awaited<ReturnType<typeof readYourStats>>;

async function queueTotals(ctx:QueryCtx,owner:string){
 const counter=await ctx.db.query("queueCounters").withIndex("by_owner",q=>q.eq("vaultOwnerId",owner)).unique();
 const empty=!counter&&!await ctx.db.query("queueItems").withIndex("by_owner",q=>q.eq("vaultOwnerId",owner)).first();
 const available=!!counter?.ready||empty;
 return {available,count:available?counter?.totalRecords??0:null,more:false,needsInput:available?counter?.needsInput??0:null,suggestions:available?counter?.openSuggestions??0:null,byState:{waiting_for_your_ai:available?counter?.waiting??0:null,working:available?counter?.working??0:null,done:available?counter?.answered??0:null} as Record<string,number|null>};
}

async function readYourStats(ctx: QueryCtx, owner: string) {
  const [people, relationships, sources, citations, stories, queue, grants, activity, footprint] = await Promise.all([
    ownedRows(ctx, "persons", owner, PEOPLE_CAP),
    ownedRows(ctx, "relationships", owner, SMALL_CAP),
    ownedRows(ctx, "sources", owner, SMALL_CAP),
    ownedRows(ctx, "citations", owner, SMALL_CAP),
    ownedRows(ctx, "stories", owner, SMALL_CAP),
    queueTotals(ctx,owner),
    readConnections(ctx, owner),
    ownedRows(ctx, "agentActivity", owner, SMALL_CAP, "desc"),
    readFootprint(ctx, owner),
  ]);
  const since = Date.now() - 30 * DAY;
  const recentAi = activity.rows.filter((row) => row.principalKind === "mcp" && row.outcome === "ok" && row.createdAt >= since);
  return {
    people: {
      count: people.rows.length,
      more: people.more,
      living: people.rows.filter((row) => row.living).length,
      fromImports: people.rows.filter((row) => row.creationProvenance?.method === "import").length,
      byYourAi: people.rows.filter((row) => row.creationProvenance?.actorKind === "chosen_ai").length,
    },
    relationships: { count: relationships.rows.length, more: relationships.more },
    sources: { count: sources.rows.length, more: sources.more },
    citations: { count: citations.rows.length, more: citations.more },
    stories: { count: stories.rows.length, more: stories.more, byStatus: tally(stories.rows, (row) => String(row.status)) },
    queue,
    storage: {
      ...footprint,
      averageBytesPerPerson: footprint.storedBytes !== null && people.rows.length > 0
        ? footprint.storedBytes / (footprint.activePeopleCount || people.rows.length) : null,
      averageUsesCappedCount: footprint.activePeopleCount === null && people.more,
    },
    ai: {
      activeConnections: new Set(grants.connections
        .filter((row) => row.status === "active")
        .map((row) => JSON.stringify([row.clientId, row.issuer]))).size,
      connectionsCapped: grants.preparing,
      savesLast30Days: recentAi.length,
      savesCapped: activity.more,
    },
  };
}

async function readFootprint(ctx: QueryCtx, owner: string) {
  const [storage, ready, media, people] = await Promise.all([
    storageTotalsFor(ctx, owner), countsReady(ctx),
    ownerTableCounter(ctx, owner, "media"), ownerTableCounter(ctx, owner, "persons"),
  ]);
  return {
    storedBytes: storage.storedBytes,
    capBytes: storage.capBytes,
    mediaCount: ready ? media.counts.active ?? 0 : null,
    activePeopleCount: ready ? people.counts.active ?? 0 : null,
    estimatedMonthlyB2Usd: storage.storedBytes === null ? null
      : storage.storedBytes * B2_USD_PER_BYTE_MONTH,
  };
}

export const getYourStatsInternal = internalQuery({
  args: { vaultOwnerId: v.string() },
  handler: (ctx, args) => readYourStats(ctx, args.vaultOwnerId),
});

export type LibraryShelves = Awaited<ReturnType<typeof readLibraryShelves>>;

async function readLibraryShelves(ctx: QueryCtx, owner: string) {
  const [log, tasks, packs, topics, instructions] = await Promise.all([
    ownedRows(ctx, "researchLog", owner, 50, "desc"),
    ownedRows(ctx, "researchTasks", owner, 50, "desc"),
    ownedRows(ctx, "historicalContext", owner, 50, "desc"),
    ownedRows(ctx, "topics", owner, 50, "desc"),
    ctx.db.query("vaultInstructions").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).unique(),
  ]);
  return {
    instructions: instructions ? {
      ...(instructions.homePersonFsId ? { homePersonFsId: instructions.homePersonFsId } : {}),
      instructionsMarkdown: instructions.instructionsMarkdown, citationStyle: instructions.citationStyle,
      priorityLines: instructions.priorityLines, storyVoice: instructions.storyVoice, updatedAt: instructions.updatedAt,
    } : null,
    researchMore: log.more || tasks.more || log.rows.length + tasks.rows.length > 60,
    resourcesMore: packs.more || topics.more,
    research: [
      ...log.rows.map((row) => ({
        id: String(row._id),
        kind: "finding" as const,
        title: row.summary,
        status: row.status,
        about: row.entityType,
        byAi: row.creationProvenance?.actorKind === "chosen_ai",
        at: row.updatedAt,
      })),
      ...tasks.rows.map((row) => ({
        id: String(row._id),
        kind: "task" as const,
        title: row.title,
        status: row.status,
        about: row.type,
        byAi: row.aiSuggested,
        at: row.updatedAt,
      })),
    ].sort((a, b) => b.at - a.at).slice(0, 60),
    resources: [
      ...packs.rows.map((row) => ({
        id: String(row._id),
        kind: "research_pack" as const,
        title: row.title,
        detail: `${row.topic.replace(/_/g, " ")}, ${row.timePeriod.startYear}–${row.timePeriod.endYear}`,
        sources: row.sources.length,
      })),
      ...topics.rows.map((row) => ({
        id: String(row._id),
        kind: "topic" as const,
        title: row.name,
        detail: row.kind.replace(/_/g, " ") + (row.startYear ? `, from ${row.startYear}` : ""),
        sources: row.sourceRefs?.length ?? 0,
      })),
    ],
  };
}

export const getLibraryShelvesInternal = internalQuery({
  args: { vaultOwnerId: v.string() },
  handler: (ctx, args) => readLibraryShelves(ctx, args.vaultOwnerId),
});


export const exportPageInternal = internalQuery({
  args: { vaultOwnerId: v.string(), table: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    if (!(EXPORT_TABLES as readonly string[]).includes(args.table)) throw new Error("Unknown export table.");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const page = await (ctx.db.query(args.table as ExportTable) as any)
      .withIndex("by_owner", (q: any) => q.eq("vaultOwnerId", args.vaultOwnerId)) // eslint-disable-line @typescript-eslint/no-explicit-any
      // Bound full source text pages by bytes as well as record count.
      .paginate({ numItems: args.table === "personHistory" ? 12 : 200, maximumBytesRead: 1_000_000, cursor: args.cursor });
    const cursor = page.isDone ? null : (page.continueCursor as string);
    if (args.table === "media") return { rows: (page.page as Doc<"media">[]).map(sanitizeMediaForClient), cursor };
    if (args.table !== "personHistory") return { rows: page.page as unknown[], cursor };

    // History follows current Person ownership even if an older row's owner
    // index is stale. Budget full Person documents independently of the page.
    const details = page.page as Doc<"personHistory">[];
    const personIds = [...new Set(details.map(change => change.personId))];
    const people = await Promise.all(personIds.map(id => ctx.db.get(id)));
    const owned = new Set(people.filter(person => person?.vaultOwnerId === args.vaultOwnerId).map(person => person!._id));
    return { rows: details.filter(change => owned.has(change.personId)), cursor };
  },
});

/* ------------------------------------------------- public, owner-checked */

async function authorizedOwner(ctx: Parameters<typeof authorizeTenantAction>[0] & { runMutation: (ref: FunctionReference<"mutation", "internal">, args: TrustBoundaryShadowEntry) => Promise<unknown> }, functionName: string, suppliedOwner: string) {
  const decision = await authorizeTenantAction(ctx, functionName, suppliedOwner, (entry) => ctx.runMutation(shadowRecorder, entry));
  // These private reads must fail closed even during the shadow rollout.
  if (!decision.allowed || decision.callerKind !== "authenticated" || decision.owner !== decision.caller) {
    throw new Error(`Trust boundary denied: ${decision.reason ?? "owner_mismatch"}`);
  }
  return decision.owner;
}

export const getYourStats = action({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, args): Promise<YourStats> => {
    await requireWebsitePerson(ctx);
    const vaultOwnerId = await authorizedOwner(ctx, "yourData.getYourStats", args.vaultOwnerId);
    await ctx.runMutation(internal.mcpGrants.prepareOwnerConnections, { vaultOwnerId });
    return ctx.runQuery(self.getYourStatsInternal, { vaultOwnerId });
  },
});

export const getLibraryShelves = action({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, args): Promise<LibraryShelves> =>
    ctx.runQuery(self.getLibraryShelvesInternal, { vaultOwnerId: await authorizedOwner(ctx, "yourData.getLibraryShelves", args.vaultOwnerId) }),
});

export const saveVaultInstructions = mutation({
  args: {
    vaultOwnerId: v.string(),
    homePersonFsId: v.optional(v.string()),
    instructionsMarkdown: v.string(), citationStyle: v.string(),
    priorityLines: v.array(v.string()), storyVoice: v.string(),
    expectedUpdatedAt: v.union(v.number(), v.null()),
  },
  handler: async (ctx, args) => {
    const person = await requireWebsitePerson(ctx);
    const decision = await authorizeTenantMutation(ctx, "yourData.saveVaultInstructions", args.vaultOwnerId);
    if (!decision.allowed || decision.owner !== person.subject || args.vaultOwnerId !== person.subject) {
      throw new Error("Only the vault owner can save research instructions.");
    }
    const homePid = args.homePersonFsId !== undefined ? normalizeHomePersonFsId(args.homePersonFsId) : null;
    if (homePid?.error) {
      return { ok: false as const, error: homePid.error };
    }
    const priorityLines = args.priorityLines.map(line => line.trim()).filter(Boolean);
    const fields = {
      instructionsMarkdown: args.instructionsMarkdown.trim(), citationStyle: args.citationStyle.trim(),
      priorityLines, storyVoice: args.storyVoice.trim(),
    };
    if (fields.instructionsMarkdown.length > INSTRUCTION_LIMITS.instructionsMarkdown ||
        fields.citationStyle.length > INSTRUCTION_LIMITS.citationStyle ||
        fields.storyVoice.length > INSTRUCTION_LIMITS.storyVoice || priorityLines.length > INSTRUCTION_LIMITS.priorityLines ||
        priorityLines.some(line => line.length > INSTRUCTION_LIMITS.priorityLine)) {
      return { ok: false as const, error: "Shorten your instructions or priority lines and try again." };
    }
    const existing = await ctx.db.query("vaultInstructions").withIndex("by_owner", q => q.eq("vaultOwnerId", decision.owner)).unique();
    if ((existing?.updatedAt ?? null) !== args.expectedUpdatedAt) {
      return { ok: false as const, error: "Your instructions changed in another tab. Copy your edits before reloading." };
    }
    const homePersonFsId = homePid !== null ? homePid.value : existing?.homePersonFsId;
    const updatedAt = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1);
    if (existing) await ctx.db.patch(existing._id, { ...fields, homePersonFsId, updatedAt });
    else await ctx.db.insert("vaultInstructions", { vaultOwnerId: decision.owner, ...fields, ...(homePersonFsId ? { homePersonFsId } : {}), updatedAt });
    return { ok: true as const, updatedAt };
  },
});

export const exportPage = action({
  args: { vaultOwnerId: v.string(), table: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<{ rows: unknown[]; cursor: string | null }> =>
    ctx.runQuery(self.exportPageInternal, {
      vaultOwnerId: await authorizedOwner(ctx, "yourData.exportPage", args.vaultOwnerId),
      table: args.table,
      cursor: args.cursor,
    }),
});


const ARCHIVE_TABLES = ["persons", "relationships", "events", "sources", "places", "topics", "stories", "researchTasks", "researchLog"] as const;
async function readArchive(ctx: QueryCtx, vaultOwnerId: string) {
  const rows = await Promise.all(ARCHIVE_TABLES.map(async table => {
    const records = await ctx.db.query(table).withIndex("by_owner", q => q.eq("vaultOwnerId", vaultOwnerId)).filter(q => q.neq(q.field("archivedAt"), undefined)).take(100);
    return records.map(row => ({ id: String(row._id), table, archivedAt: row.archivedAt!, archivedBy: row.archivedBy ?? "unknown",
      updatedAt: row.updatedAt, title: "name" in row && typeof row.name === "object" ? [row.name.given, row.name.surname].filter(Boolean).join(" ") : "title" in row ? row.title : table }));
  }));
  return rows.flat().sort((a,b) => b.archivedAt - a.archivedAt);
}
export const getArchiveInternal = internalQuery({ args: { vaultOwnerId: v.string() }, handler: async (ctx, args) => readArchive(ctx, args.vaultOwnerId) });
export const getArchive = action({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, args): Promise<Awaited<ReturnType<typeof readArchive>>> => {
    const decision = await authorizeTenantAction(ctx, "yourData.getArchive", args.vaultOwnerId, entry => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry));
    if (!decision.allowed) throw new Error("Archive not found");
    return ctx.runQuery(internal.yourData.getArchiveInternal, { vaultOwnerId: decision.owner });
  },
});

const personStorageArgs = v.object({
  vaultOwnerId: v.string(),
  sort: v.optional(v.union(v.literal("largest"), v.literal("files"))),
  limit: v.optional(v.number()),
  cursor: v.optional(v.union(v.string(), v.null())),
});

export type PersonStorageStats = Awaited<ReturnType<typeof readPersonStorageStats>>;

async function readPersonStorageStats(ctx: QueryCtx, args: Infer<typeof personStorageArgs>) {
  const { vaultOwnerId } = args;
  const limit = Number.isFinite(args.limit) ? Math.min(50, Math.max(1, Math.floor(args.limit!))) : 25;
  const [totals, migration, page] = await Promise.all([
    ctx.db.query("personStorageTotals").withIndex("by_owner_id", q => q.eq("vaultOwnerId", vaultOwnerId)).unique(),
    ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", "personStorageRows")).unique(),
    ctx.db.query("personStorageRows").withIndex(args.sort === "files" ? "by_owner_files" : "by_owner_allocated",
      q => q.eq("vaultOwnerId", vaultOwnerId)).order("desc").paginate({ numItems: limit, cursor: args.cursor ?? null }),
  ]);
  const rows = await Promise.all(page.page.map(async row => {
    const person = await ctx.db.get(row.personId);
    if (!person || person.vaultOwnerId !== vaultOwnerId || person.archivedAt !== undefined) return null;
    const birth = person.birth?.date?.year;
    const death = person.death?.date?.year;
    return {
      personId: row.personId, displayName: formatPersonName(person),
      lifespanLabel: birth || death ? `${birth ?? "?"}–${death ?? ""}` : null,
      fileCount: row.fileCount, originalBytes: row.originalBytes, viewingCopyBytes: row.viewingCopyBytes,
      convexBytes: row.convexBytes, sharedFileCount: row.sharedFileCount, externalOriginalCount: row.externalOriginalCount,
      externalOriginalSavedBytes: row.externalOriginalSavedBytes, allocatedBytes: row.allocatedBytes,
    };
  }));
  const peopleWithMedia = totals?.peopleWithMedia ?? 0;
  const allocatedBytes = totals?.allocatedBytes ?? 0;
  const avgBytesPerPerson = peopleWithMedia ? allocatedBytes / peopleWithMedia : 0;
  return {
    preparing: !migration?.complete,
    summary: {
      peopleWithMedia, allocatedBytes, avgBytesPerPerson, projected1000PeopleBytes: avgBytesPerPerson * 1_000,
      totalFiles: totals?.fileCount ?? 0,
      originalBytes: totals?.physical.originalBytes ?? 0, viewingCopyBytes: totals?.physical.viewingCopyBytes ?? 0,
      convexBytes: totals?.physical.convexBytes ?? 0, dedupeSavedBytes: totals?.dedupedSharedBytes ?? 0,
      externalOriginalCount: totals?.physical.externalOriginalCount ?? 0,
      externalOriginalSavedBytes: totals?.physical.externalOriginalSavedBytes ?? 0,
    },
    rows: rows.filter(row => row !== null),
    nextCursor: page.isDone ? null : page.continueCursor,
    totalCount: peopleWithMedia,
  };
}

export const getPersonStorageStatsInternal = internalQuery({
  args: personStorageArgs,
  handler: readPersonStorageStats,
});

export const getPersonStorageStats = action({
  args: personStorageArgs,
  handler: async (ctx, args): Promise<PersonStorageStats> => {
    await requireWebsitePerson(ctx);
    const vaultOwnerId = await authorizedOwner(ctx, "yourData.getPersonStorageStats", args.vaultOwnerId);
    return ctx.runQuery(internal.yourData.getPersonStorageStatsInternal, { ...args, vaultOwnerId });
  },
});

export const listOwnerStorageMedia = action({
  args: storageMediaArgs,
  handler: async (ctx, args): Promise<OwnerStorageList> => {
    await requireWebsitePerson(ctx);
    const vaultOwnerId = await authorizedOwner(ctx, "yourData.listOwnerStorageMedia", args.vaultOwnerId);
    return ctx.runAction(internal.storageCleanup.listOwnerMedia, { ...args, vaultOwnerId });
  },
});

export const trimMediaOriginal = action({
  args: mediaTarget,
  handler: async (ctx, args): Promise<MediaRemoval> => {
    await requireWebsitePerson(ctx);
    const vaultOwnerId = await authorizedOwner(ctx, "yourData.trimMediaOriginal", args.vaultOwnerId);
    return ctx.runAction(internal.storageCleanup.trimOwnerOriginal, { ...args, vaultOwnerId });
  },
});

export const deleteOwnerMedia = action({
  args: mediaTarget,
  handler: async (ctx, args): Promise<MediaRemoval> => {
    await requireWebsitePerson(ctx);
    const vaultOwnerId = await authorizedOwner(ctx, "yourData.deleteOwnerMedia", args.vaultOwnerId);
    return ctx.runAction(internal.storageCleanup.deleteManagedMedia, { ...args, vaultOwnerId });
  },
});
