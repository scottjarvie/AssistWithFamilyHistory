/**
 * Visual Atlas: one bounded, read-only snapshot of a vault's family graph.
 *
 * `getAtlasSnapshot` is the public snapshot entry. It verifies a website person
 * session (`requireWebsitePerson`) and tenant ownership (`authorizeTenantAction`)
 * before any read. Small vaults fit in one query; larger vaults use bounded
 * pages. Every internal page returns projected DTO rows
 * (lib/atlas/snapshot.ts): never raw documents, notes, storage ids or URLs.
 */
import { getConvexSize, v, type Value } from "convex/values";
import type { NamedTableInfo, OrderedQuery } from "convex/server";
import type { DataModel, Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { action, internalQuery, type ActionCtx, type QueryCtx } from "./_generated/server";
import { authorizeTenantAction, requireWebsitePerson } from "./access";
import { proposedRelationshipPage, reviewProposedRelationship } from "./lib/evidenceDecisions";
import {
  assembleAtlasSnapshot,
  collectPages,
  claimExcerpt,
  projectCitation,
  projectCitationLink,
  projectClaim,
  projectConnection,
  projectContext,
  projectEvent,
  projectPersonBase,
  projectPersonEvent,
  projectPlace,
  projectRelationship,
  projectSource,
  type AtlasSlices,
} from "../lib/atlas/snapshot";
import {
  ATLAS_CAPS,
  ATLAS_FAST_CAPS,
  ATLAS_TABLES,
  ATLAS_MAX_FAST_READ_BYTES,
  ATLAS_MAX_FAST_PROJECTED_BYTES,
  ATLAS_MAX_QUERY_BYTES_READ,
  ATLAS_PAGE_SIZES,
  type AtlasSnapshot,
  type AtlasClaim,
  type AtlasTable,
} from "../lib/atlas/types";

type Page<T> = { rows: T[]; continueCursor: string; isDone: boolean };

const pageArgs = { vaultOwnerId: v.string(), cursor: v.union(v.string(), v.null()) };

const projectors: { [T in AtlasTable]: (row: Doc<T>) => AtlasSlices[T][number] | null } = {
  persons: (row) => row.archivedAt === undefined ? projectPersonBase(row) : null,
  relationships: projectRelationship,
  events: projectEvent,
  personEvents: projectPersonEvent,
  places: projectPlace,
  sources: projectSource,
  citations: projectCitation,
  citationLinks: projectCitationLink,
  sourceFacts: projectClaim,
  connections: projectConnection,
  historicalContext: projectContext,
};

const ownerQueries: { [T in AtlasTable]: (ctx: QueryCtx, owner: string) => OrderedQuery<NamedTableInfo<DataModel, T>> } = {
  persons: (ctx: QueryCtx, owner: string) => ctx.db.query("persons").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  relationships: (ctx: QueryCtx, owner: string) => ctx.db.query("relationships").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  events: (ctx: QueryCtx, owner: string) => ctx.db.query("events").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  personEvents: (ctx: QueryCtx, owner: string) => ctx.db.query("personEvents").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  places: (ctx: QueryCtx, owner: string) => ctx.db.query("places").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  sources: (ctx: QueryCtx, owner: string) => ctx.db.query("sources").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  citations: (ctx: QueryCtx, owner: string) => ctx.db.query("citations").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  citationLinks: (ctx: QueryCtx, owner: string) => ctx.db.query("citationLinks").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  sourceFacts: (ctx: QueryCtx, owner: string) => ctx.db.query("sourceFacts").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  connections: (ctx: QueryCtx, owner: string) => ctx.db.query("connections").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
  historicalContext: (ctx: QueryCtx, owner: string) => ctx.db.query("historicalContext").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)),
};

function atlasPage<T extends AtlasTable>(table: T) {
  return internalQuery({
    args: pageArgs,
    handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasSlices[T][number]>> => {
      const result = await ownerQueries[table](ctx, vaultOwnerId)
        .paginate({
          numItems: ATLAS_PAGE_SIZES[table], cursor,
          maximumRowsRead: ATLAS_PAGE_SIZES[table],
          maximumBytesRead: ATLAS_MAX_QUERY_BYTES_READ,
        });
      const rows = result.page.flatMap(row => {
        const projected = projectors[table](row);
        return projected === null ? [] : [projected];
      });
      return { rows, continueCursor: result.continueCursor, isDone: result.isDone };
    },
  });
}

export const personsPage = atlasPage("persons");
export const relationshipsPage = atlasPage("relationships");
export const eventsPage = atlasPage("events");
export const personEventsPage = atlasPage("personEvents");
export const placesPage = atlasPage("places");
export const sourcesPage = atlasPage("sources");
export const citationsPage = atlasPage("citations");
export const citationLinksPage = atlasPage("citationLinks");
export const sourceFactsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasClaim>> => {
    const result = await ownerQueries.sourceFacts(ctx, vaultOwnerId).paginate({
      numItems: ATLAS_PAGE_SIZES.sourceFacts, cursor,
      maximumRowsRead: ATLAS_PAGE_SIZES.sourceFacts, maximumBytesRead: ATLAS_MAX_QUERY_BYTES_READ,
    });
    const deceased = new Map<Id<"persons">, boolean>();
    let personBytes = 0;
    const rows: AtlasClaim[] = [];
    for (const fact of result.page) {
      if (fact.originalText && !deceased.has(fact.personId) && personBytes < ATLAS_MAX_FAST_READ_BYTES) {
        const person = await ctx.db.get(fact.personId);
        personBytes += getConvexSize(person);
        deceased.set(fact.personId, person?.vaultOwnerId === vaultOwnerId && person.archivedAt === undefined &&
          person.living === false && !person.livingStatusUnknown);
      }
      const originalText = claimExcerpt(fact.originalText, { living: deceased.get(fact.personId) !== true });
      rows.push(projectClaim({ ...fact, originalText }));
    }
    return { rows, continueCursor: result.continueCursor, isDone: result.isDone };
  },
});
export const connectionsPage = atlasPage("connections");
export const historicalContextPage = atlasPage("historicalContext");

export const fastAtlasSnapshotQuery = internalQuery({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, { vaultOwnerId }): Promise<AtlasSnapshot | null> => {
    let rawBytes = 0;
    let projectedBytes = 0;
    const slices: AtlasSlices = {
      persons: [], relationships: [], events: [], personEvents: [], places: [], sources: [],
      citations: [], citationLinks: [], sourceFacts: [], connections: [], historicalContext: [],
    };

    // A take(cap + 1) can exceed the transaction budget when rows carry large
    // private fields. Check each document before asking the iterator for more.
    async function readTable<T extends AtlasTable>(table: T) {
      const projectedRows: AtlasSlices[T][number][] = [];
      const query = ownerQueries[table](ctx, vaultOwnerId);
      let count = 0;
      for await (const row of query) {
        rawBytes += getConvexSize(row as Value);
        if (++count > ATLAS_FAST_CAPS[table] || rawBytes > ATLAS_MAX_FAST_READ_BYTES) return false;
        const projected = projectors[table](row);
        if (projected === null) continue;
        projectedBytes += getConvexSize(projected as Value);
        if (projectedBytes > ATLAS_MAX_FAST_PROJECTED_BYTES) return false;
        projectedRows.push(projected);
      }
      slices[table] = projectedRows as AtlasSlices[T];
      return true;
    }

    for (const table of ATLAS_TABLES) {
      if (!await readTable(table)) return null;
    }
    return assembleAtlasSnapshot(slices, {}, Date.now());
  },
});

async function authorizedAtlasOwner(ctx: ActionCtx, functionName: string, vaultOwnerId: string) {
  const websiteIdentity = await requireWebsitePerson(ctx);
  const decision = await authorizeTenantAction(
    ctx,
    functionName,
    vaultOwnerId,
    (entry) => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry),
  );
  if (!decision.allowed || decision.callerKind !== "authenticated" || decision.owner !== websiteIdentity.subject) {
    throw new Error(`Trust boundary denied: ${decision.reason ?? "owner_mismatch"}`);
  }
  return decision.owner;
}

type RelationshipPromotionPage = {
  promotableProposedCount: number;
  hasMore: boolean;
  nextCursor: string | null;
};

export const promotableProposedRelationshipPage = internalQuery({
  args: { vaultOwnerId: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<RelationshipPromotionPage> => {
    const { page, isDone, continueCursor } = await proposedRelationshipPage(ctx, vaultOwnerId, cursor);
    let promotableProposedCount = 0;
    for (const edge of page) {
      const review = await reviewProposedRelationship(ctx, vaultOwnerId, edge, true);
      if (review.reason === "supported") promotableProposedCount++;
    }
    return { promotableProposedCount, hasMore: !isDone, nextCursor: isDone ? null : continueCursor };
  },
});

/** Exact eligibility count for this bounded page. Follow nextCursor for additional pages. */
export const getPromotableProposedRelationshipPage = action({
  args: { vaultOwnerId: v.string(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<RelationshipPromotionPage> => {
    const vaultOwnerId = await authorizedAtlasOwner(ctx, "atlasReads.getPromotableProposedRelationshipPage", args.vaultOwnerId);
    return ctx.runQuery(internal.atlasReads.promotableProposedRelationshipPage, { vaultOwnerId, cursor: args.cursor ?? null });
  },
});

export const getAtlasSnapshot = action({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, args): Promise<AtlasSnapshot> => {
    const vaultOwnerId = await authorizedAtlasOwner(ctx, "atlasReads.getAtlasSnapshot", args.vaultOwnerId);
    const pages = internal.atlasReads;
    const fast = await ctx.runQuery(pages.fastAtlasSnapshotQuery, { vaultOwnerId });
    if (fast) return fast;
    const [persons, relationships, events, personEvents, places, sources, citations, citationLinks, sourceFacts, connections, historicalContext] =
      await Promise.all([
        collectPages((cursor) => ctx.runQuery(pages.personsPage, { vaultOwnerId, cursor }), ATLAS_CAPS.persons),
        collectPages((cursor) => ctx.runQuery(pages.relationshipsPage, { vaultOwnerId, cursor }), ATLAS_CAPS.relationships),
        collectPages((cursor) => ctx.runQuery(pages.eventsPage, { vaultOwnerId, cursor }), ATLAS_CAPS.events),
        collectPages((cursor) => ctx.runQuery(pages.personEventsPage, { vaultOwnerId, cursor }), ATLAS_CAPS.personEvents),
        collectPages((cursor) => ctx.runQuery(pages.placesPage, { vaultOwnerId, cursor }), ATLAS_CAPS.places),
        collectPages((cursor) => ctx.runQuery(pages.sourcesPage, { vaultOwnerId, cursor }), ATLAS_CAPS.sources),
        collectPages((cursor) => ctx.runQuery(pages.citationsPage, { vaultOwnerId, cursor }), ATLAS_CAPS.citations),
        collectPages((cursor) => ctx.runQuery(pages.citationLinksPage, { vaultOwnerId, cursor }), ATLAS_CAPS.citationLinks),
        collectPages((cursor) => ctx.runQuery(pages.sourceFactsPage, { vaultOwnerId, cursor }), ATLAS_CAPS.sourceFacts),
        collectPages((cursor) => ctx.runQuery(pages.connectionsPage, { vaultOwnerId, cursor }), ATLAS_CAPS.connections),
        collectPages((cursor) => ctx.runQuery(pages.historicalContextPage, { vaultOwnerId, cursor }), ATLAS_CAPS.historicalContext),
      ]);
    return assembleAtlasSnapshot(
      {
        persons: persons.rows,
        relationships: relationships.rows,
        events: events.rows,
        personEvents: personEvents.rows,
        places: places.rows,
        sources: sources.rows,
        citations: citations.rows,
        citationLinks: citationLinks.rows,
        sourceFacts: sourceFacts.rows,
        connections: connections.rows,
        historicalContext: historicalContext.rows,
      },
      {
        persons: { capped: persons.capped, scanIncomplete: persons.scanIncomplete },
        relationships: { capped: relationships.capped, scanIncomplete: relationships.scanIncomplete },
        events: { capped: events.capped, scanIncomplete: events.scanIncomplete },
        personEvents: { capped: personEvents.capped, scanIncomplete: personEvents.scanIncomplete },
        places: { capped: places.capped, scanIncomplete: places.scanIncomplete },
        sources: { capped: sources.capped, scanIncomplete: sources.scanIncomplete },
        citations: { capped: citations.capped, scanIncomplete: citations.scanIncomplete },
        citationLinks: { capped: citationLinks.capped, scanIncomplete: citationLinks.scanIncomplete },
        sourceFacts: { capped: sourceFacts.capped, scanIncomplete: sourceFacts.scanIncomplete },
        connections: { capped: connections.capped, scanIncomplete: connections.scanIncomplete },
        historicalContext: { capped: historicalContext.capped, scanIncomplete: historicalContext.scanIncomplete },
      },
      Date.now(),
    );
  },
});
