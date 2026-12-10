import { v } from "convex/values";
import { hashMcpInput } from "../lib/mcp/contract";
import {
  parsePlaceReferenceInput, PLACE_REFERENCE_SOURCES, type PlaceReferenceInput,
} from "../lib/placeReference";
import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { authorizeTenantAction, requireWebsitePerson } from "./access";
import { fetchPlaceReference, placeReferenceData, type PlaceReferenceResult } from "./lib/placeReferenceUpstreams";

const ttlMs = 14 * 24 * 60 * 60 * 1_000;

export const readCache = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const row = await ctx.db.query("placeReferenceCache").withIndex("by_key", q => q.eq("key", key)).unique();
    return row && row.expiresAt > Date.now() ? row : null;
  },
});

export const writeCache = internalMutation({
  args: { key: v.string(), retrievedAt: v.number(), data: placeReferenceData },
  handler: async (ctx, args) => {
    const current = await ctx.db.query("placeReferenceCache").withIndex("by_key", q => q.eq("key", args.key)).unique();
    const now = Date.now();
    if (current && current.expiresAt > now) return;
    const entry = { ...args, expiresAt: args.retrievedAt + ttlMs };
    if (current) await ctx.db.replace(current._id, entry);
    else await ctx.db.insert("placeReferenceCache", entry);

    const expired = await ctx.db.query("placeReferenceCache")
      .withIndex("by_expiration", q => q.lte("expiresAt", now)).take(8);
    for (const row of expired) await ctx.db.delete(row._id);
  },
});

/** Called only after the website or MCP entry point has authenticated the owner. */
export const resolvePlaceReference = async (
  ctx: ActionCtx, owner: string, input: PlaceReferenceInput,
): Promise<PlaceReferenceResult> => {
  const { placeName, usAddress } = parsePlaceReferenceInput(input);
  const requests = [
    { source: "wikidata", text: placeName },
    { source: "census", text: usAddress },
  ] as const;
  const sources = await Promise.all(requests.filter(request => request.text).map(async ({ source, text }) => {
    // The opaque key scopes reuse to this owner without storing the raw query.
    const key = await hashMcpInput(["place-reference-v1", owner, source, text.toLowerCase()]);
    const entry = await ctx.runQuery(internal.placeReference.readCache, { key });
    if (entry) return { ...entry.data, status: "ok" as const, retrievedAt: entry.retrievedAt, cached: true };

    let data;
    try {
      data = await fetchPlaceReference(source, text);
    } catch {
      return { source, status: "unavailable" as const };
    }
    const retrievedAt = Date.now();
    if (data.source !== "wikidata" || !data.matches.some(match => match.detailsLimited)) {
      await ctx.runMutation(internal.placeReference.writeCache, { key, data, retrievedAt });
    }
    return { ...data, status: "ok" as const, retrievedAt, cached: false };
  }));
  return { sources, provenance: PLACE_REFERENCE_SOURCES };
};

export const lookupHistoricalPlace = action({
  args: { vaultOwnerId: v.string(), placeName: v.optional(v.string()), usAddress: v.optional(v.string()) },
  handler: async (ctx, { vaultOwnerId, ...input }): Promise<PlaceReferenceResult> => {
    await requireWebsitePerson(ctx);
    const { owner } = await authorizeTenantAction(
      ctx, "placeReference.lookupHistoricalPlace", vaultOwnerId,
      entry => ctx.runMutation(internal.trustBoundary.recordShadowDenial, entry),
    );
    return resolvePlaceReference(ctx, owner, input);
  },
});
