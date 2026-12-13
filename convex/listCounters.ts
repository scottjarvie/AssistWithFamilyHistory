import type { MutationCtx, QueryCtx } from "./_generated/server";
import { counterShard } from "./vaultCounts";

/** Build markers for the list read models, in the order they are filled. Until one completes, its list counts
 * from source rows. `peopleWork` goes first: a ready People list can then trust its pending markers. */
export const LIST_BUILDS = { peopleWork: "listReads:peopleWork:v1", people: "listReads:people:v1", stories: "listReads:stories:v1", queue: "listReads:queue:v1" } as const;
export type ListBuild = keyof typeof LIST_BUILDS;
export async function listReady(ctx: Pick<QueryCtx, "db">, list: ListBuild) {
  return !!(await ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", LIST_BUILDS[list])).unique())?.complete;
}

type Membership = { vaultOwnerId: string; bucket: string } | null;
/** Move one person between buckets. The row stores the bucket it is counted
 * under, so live writes and the backfill can run in either order.
 * Every read happens before the first write: a refresh that runs out of its read
 * budget must not leave half a change behind. */
export async function moveListCount(ctx: Pick<MutationCtx, "db">, recordId: string, from: Membership, to: Membership) {
  if (from?.vaultOwnerId === to?.vaultOwnerId && from?.bucket === to?.bucket) return;
  const shard = counterShard(recordId), writes = [];
  for (const vaultOwnerId of new Set([from, to].flatMap(entry => entry ? [entry.vaultOwnerId] : []))) {
    const old = await ctx.db.query("listCounterShards")
      .withIndex("by_owner_list_shard", q => q.eq("vaultOwnerId", vaultOwnerId).eq("list", "people").eq("shard", shard)).unique();
    const counts = { ...old?.counts };
    if (from?.vaultOwnerId === vaultOwnerId) counts[from.bucket] = (counts[from.bucket] ?? 0) - 1;
    if (to?.vaultOwnerId === vaultOwnerId) counts[to.bucket] = (counts[to.bucket] ?? 0) + 1;
    if (Object.values(counts).some(n => n < 0)) throw new Error("Invalid list counter; source transaction rolled back");
    writes.push({ old, value: { vaultOwnerId, list: "people" as const, shard, counts } });
  }
  for (const { old, value } of writes) {
    if (old) await ctx.db.replace(old._id, value); else await ctx.db.insert("listCounterShards", value);
  }
}
/** At most one small row per shard. */
export async function listCounts(ctx: Pick<QueryCtx, "db">, vaultOwnerId: string) {
  const shards = await ctx.db.query("listCounterShards")
    .withIndex("by_owner_list_shard", q => q.eq("vaultOwnerId", vaultOwnerId).eq("list", "people")).take(64);
  const counts: Record<string, number> = {};
  for (const shard of shards) for (const [bucket, n] of Object.entries(shard.counts)) counts[bucket] = (counts[bucket] ?? 0) + n;
  return counts;
}
/** Guest adoption drops every moved row at once; its old totals go with them. */
export async function clearListCounts(ctx: Pick<MutationCtx, "db">, vaultOwnerId: string) {
  for (const shard of await ctx.db.query("listCounterShards").withIndex("by_owner_list_shard", q => q.eq("vaultOwnerId", vaultOwnerId)).take(64))
    await ctx.db.delete(shard._id);
}
