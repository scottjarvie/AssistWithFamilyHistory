import { v } from "convex/values";
import { hashMcpInput } from "../lib/mcp/contract";
import {
  parsePlaceReferenceInput, PLACE_REFERENCE_SOURCES, type PlaceReferenceInput,
} from "../lib/placeReference";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { action, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { authorizeTenantAction, requireWebsitePerson } from "./access";
import {
  fetchPlaceReference, placeReferenceData, type PlaceReferenceData, type PlaceReferenceResult,
} from "./lib/placeReferenceUpstreams";
import { isDeletedProPassAccount } from "./lib/proPassAccess";

const ttlMs = 14 * 24 * 60 * 60 * 1_000;
const cacheSlots = 250;
const maxPayloadBytes = 16 * 1024;

export class PlaceReferenceAccountDeleted extends Error {
  constructor() {
    super("Historical place lookup is unavailable for a deleted account.");
  }
}

function payloadFits(data: PlaceReferenceData): boolean {
  return new TextEncoder().encode(JSON.stringify(data)).byteLength <= maxPayloadBytes;
}

function payloadDigest(key: string, data: PlaceReferenceData) {
  return hashMcpInput(["place-reference-payload-v1", key, data]);
}

function cacheSlot(key: string) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid place reference cache key.");
  return Number.parseInt(key.slice(0, 8), 16) % cacheSlots;
}

async function usableCacheRow(row: Doc<"placeReferenceCache"> | null, key: string) {
  return row !== null && row.key === key && row.expiresAt > Date.now() && payloadFits(row.data)
    && row.payloadSha256 === await payloadDigest(key, row.data);
}

export const readCache = internalQuery({
  args: { owner: v.string(), key: v.string() },
  handler: async (ctx, { owner, key }) => {
    if (await isDeletedProPassAccount(ctx, owner)) return { deleted: true, entry: null };
    const slot = cacheSlot(key);
    const row = await ctx.db.query("placeReferenceCache").withIndex("by_slot", q => q.eq("slot", slot)).unique();
    const entry = await usableCacheRow(row, key) ? row : null;
    return { deleted: false, entry };
  },
});

export const writeCache = internalMutation({
  args: { owner: v.string(), key: v.string(), retrievedAt: v.number(), data: placeReferenceData },
  handler: async (ctx, { owner, key, retrievedAt, data }) => {
    if (await isDeletedProPassAccount(ctx, owner)) return { deleted: true };
    if (!payloadFits(data)) return { deleted: false };

    // Each slot contains at most one lookup. A colliding key replaces the old
    // entry without exposing its data or expanding the cache.
    const slot = cacheSlot(key);
    const current = await ctx.db.query("placeReferenceCache").withIndex("by_slot", q => q.eq("slot", slot)).unique();
    if (await usableCacheRow(current, key)) return { deleted: false };
    const entry = {
      key, slot, data, retrievedAt,
      expiresAt: retrievedAt + ttlMs,
      payloadSha256: await payloadDigest(key, data),
    };
    if (current) await ctx.db.replace(current._id, entry);
    else await ctx.db.insert("placeReferenceCache", entry);
    return { deleted: false };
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
    const { deleted, entry } = await ctx.runQuery(internal.placeReference.readCache, { owner, key });
    if (deleted) throw new PlaceReferenceAccountDeleted();
    if (entry) return { ...entry.data, status: "ok" as const, retrievedAt: entry.retrievedAt, cached: true };

    let data;
    try {
      data = await fetchPlaceReference(source, text);
    } catch {
      return { source, status: "unavailable" as const };
    }
    const retrievedAt = Date.now();
    if (data.source !== "wikidata" || !data.matches.some(match => match.detailsLimited)) {
      const write = await ctx.runMutation(internal.placeReference.writeCache, { owner, key, data, retrievedAt });
      if (write.deleted) throw new PlaceReferenceAccountDeleted();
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
