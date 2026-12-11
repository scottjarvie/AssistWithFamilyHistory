import type { QueryCtx } from "../searchServer";
import { sourceIdentityFields, type SourceIdentityInput } from "../../lib/vault/sourceIdentity";

export function sourcesByFsId(ctx: QueryCtx, owner: string | undefined, fsId: string) {
  return ctx.db.query("sources").withIndex("by_owner_fsId", q => q.eq("vaultOwnerId", owner).eq("fsId", fsId));
}

export function sourcesByImportKey(ctx: QueryCtx, owner: string | undefined, importKey: string) {
  return ctx.db.query("sources").withIndex("by_owner_import_key", q => q.eq("vaultOwnerId", owner).eq("importKey", importKey));
}

export async function findSourceByLocation(ctx: QueryCtx, owner: string | undefined, input: SourceIdentityInput) {
  const { normalizedUrl, arkKey } = sourceIdentityFields(input);
  if (arkKey) {
    const match = await ctx.db.query("sources")
      .withIndex("by_owner_ark", q => q.eq("vaultOwnerId", owner).eq("arkKey", arkKey))
      .filter(q => q.eq(q.field("archivedAt"), undefined)).first();
    if (match) return match;
  }
  if (normalizedUrl) {
    const match = await ctx.db.query("sources")
      .withIndex("by_owner_normalized_url", q => q.eq("vaultOwnerId", owner).eq("normalizedUrl", normalizedUrl))
      .filter(q => q.eq(q.field("archivedAt"), undefined)).first();
    if (match) return match;
  }
  const url = input.url;
  if (!url) return null;
  return ctx.db.query("sources")
    .withIndex("by_owner_url_title", q => q.eq("vaultOwnerId", owner).eq("url", url))
    .filter(q => q.eq(q.field("archivedAt"), undefined)).first();
}

export async function sourceByMcpImportKey(ctx: QueryCtx, owner?: string, importKey?: string) {
  if (!owner || !importKey?.startsWith("mcp:")) return null;
  const key = importKey.slice(4);
  const mapping = await ctx.db.query("mcpRecordKeys").withIndex("by_owner_type_key",
    q => q.eq("vaultOwnerId", owner).eq("recordType", "source").eq("recordKey", key)).unique();
  const id = mapping && ctx.db.normalizeId("sources", mapping.recordId);
  const row = id ? await ctx.db.get(id) : null;
  return row?.vaultOwnerId === owner && row.archivedAt === undefined ? row : null;
}

export async function findSourceByIdentity(ctx: QueryCtx, owner: string | undefined, input: SourceIdentityInput) {
  const mapped = await sourceByMcpImportKey(ctx, owner, input.importKey);
  if (mapped) return mapped;
  if (input.fsId) {
    const match = await sourcesByFsId(ctx, owner, input.fsId)
      .filter(q => q.eq(q.field("archivedAt"), undefined)).first();
    if (match) return match;
  }
  if (input.importKey) {
    const match = await sourcesByImportKey(ctx, owner, input.importKey)
      .filter(q => q.eq(q.field("archivedAt"), undefined)).first();
    if (match) return match;
  }
  return findSourceByLocation(ctx, owner, input);
}
