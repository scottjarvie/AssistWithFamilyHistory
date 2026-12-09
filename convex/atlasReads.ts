/**
 * Visual Atlas: one bounded, read-only snapshot of a vault's family graph.
 *
 * `getAtlasSnapshot` is the only public entry. It verifies a website person
 * session (`requireWebsitePerson`) and tenant ownership (`authorizeTenantAction`)
 * before any read, then pages each owned table through byte- and row-bounded
 * internal queries. Every internal page returns projected DTO rows
 * (lib/atlas/snapshot.ts): never raw documents, notes, storage ids or URLs.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalQuery } from "./_generated/server";
import { authorizeTenantAction, requireWebsitePerson } from "./access";
import {
  assembleAtlasSnapshot,
  collectPages,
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
  type AtlasPersonBase,
} from "../lib/atlas/snapshot";
import {
  ATLAS_CAPS,
  ATLAS_MAX_QUERY_BYTES_READ,
  ATLAS_PAGE_SIZES,
  type AtlasCitation,
  type AtlasCitationLink,
  type AtlasClaim,
  type AtlasConnection,
  type AtlasContext,
  type AtlasEvent,
  type AtlasPersonEvent,
  type AtlasPlace,
  type AtlasRelationship,
  type AtlasSnapshot,
  type AtlasSource,
  type AtlasTable,
} from "../lib/atlas/types";

type Page<T> = { rows: T[]; continueCursor: string; isDone: boolean };

const pageArgs = { vaultOwnerId: v.string(), cursor: v.union(v.string(), v.null()) };

const present = <T,>(row: T | null): row is T => row !== null;

const opts = (table: AtlasTable, cursor: string | null) => ({
  numItems: ATLAS_PAGE_SIZES[table],
  cursor,
  maximumRowsRead: ATLAS_PAGE_SIZES[table],
  maximumBytesRead: ATLAS_MAX_QUERY_BYTES_READ,
});

export const personsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasPersonBase>> => {
    const result = await ctx.db.query("persons").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("persons", cursor));
    return { rows: result.page.filter((row) => row.archivedAt === undefined).map(projectPersonBase), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const relationshipsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasRelationship>> => {
    const result = await ctx.db.query("relationships").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("relationships", cursor));
    return { rows: result.page.map(projectRelationship).filter(present), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const eventsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasEvent>> => {
    const result = await ctx.db.query("events").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("events", cursor));
    return { rows: result.page.map(projectEvent).filter(present), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const personEventsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasPersonEvent>> => {
    const result = await ctx.db.query("personEvents").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("personEvents", cursor));
    return { rows: result.page.map(projectPersonEvent), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const placesPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasPlace>> => {
    const result = await ctx.db.query("places").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("places", cursor));
    return { rows: result.page.map(projectPlace).filter(present), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const sourcesPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasSource>> => {
    const result = await ctx.db.query("sources").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("sources", cursor));
    return { rows: result.page.map(projectSource).filter(present), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const citationsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasCitation>> => {
    const result = await ctx.db.query("citations").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("citations", cursor));
    return { rows: result.page.map(projectCitation), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const citationLinksPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasCitationLink>> => {
    const result = await ctx.db.query("citationLinks").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("citationLinks", cursor));
    return { rows: result.page.map(projectCitationLink), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const sourceFactsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasClaim>> => {
    const result = await ctx.db.query("sourceFacts").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("sourceFacts", cursor));
    return { rows: result.page.map(projectClaim), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const connectionsPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasConnection>> => {
    const result = await ctx.db.query("connections").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("connections", cursor));
    return { rows: result.page.map(projectConnection).filter(present), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const historicalContextPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { vaultOwnerId, cursor }): Promise<Page<AtlasContext>> => {
    const result = await ctx.db.query("historicalContext").withIndex("by_owner", (q) => q.eq("vaultOwnerId", vaultOwnerId)).paginate(opts("historicalContext", cursor));
    return { rows: result.page.map(projectContext).filter(present), continueCursor: result.continueCursor, isDone: result.isDone };
  },
});

export const getAtlasSnapshot = action({
  args: { vaultOwnerId: v.string() },
  handler: async (ctx, args): Promise<AtlasSnapshot> => {
    const websiteIdentity = await requireWebsitePerson(ctx);
    const decision = await authorizeTenantAction(
      ctx,
      "atlasReads.getAtlasSnapshot",
      args.vaultOwnerId,
      (entry) => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry),
    );
    if (!decision.allowed || decision.callerKind !== "authenticated" || decision.owner !== websiteIdentity.subject) {
      throw new Error(`Trust boundary denied: ${decision.reason ?? "owner_mismatch"}`);
    }
    const vaultOwnerId = decision.owner;
    const pages = internal.atlasReads;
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
