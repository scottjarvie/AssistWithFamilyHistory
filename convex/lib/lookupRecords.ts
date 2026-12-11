import { LOOKUP_RECORD_TABLES, type LookupRecordQuery, type LookupRecordType } from "../../lib/mcp/lookupRecords";
import { sourceIdentityFields } from "../../lib/vault/sourceIdentity";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../searchServer";
import { sourcesByFsId, sourcesByImportKey } from "./sourceIdentity";

type Match = {
  recordType: LookupRecordType;
  recordId: string;
  label: string;
  fsId?: string;
  importKey?: string;
  ark?: string;
};

type LookupRow = Doc<(typeof LOOKUP_RECORD_TABLES)[LookupRecordType]>;

export async function lookupRecords(ctx: QueryCtx, owner: string, query: LookupRecordQuery): Promise<Match[]> {
  const matches = new Map<string, Match>();
  const accepts = (type: LookupRecordType) => !query.recordType || query.recordType === type;
  function add(recordType: LookupRecordType, row: LookupRow | null) {
    if (!row || row.vaultOwnerId !== owner || ("archivedAt" in row && row.archivedAt !== undefined)) return;
    const recordId = String(row._id);
    if (matches.has(recordId)) return;
    const person = recordType === "person" ? row as Doc<"persons"> : undefined;
    const privatePerson = person && (person.living !== false || person.livingStatusUnknown);
    const source = recordType === "source" ? row as Doc<"sources"> : undefined;
    const relationship = recordType === "relationship" ? row as Doc<"relationships"> : undefined;
    const label = person
      ? privatePerson ? "Private person" : [person.name.given, person.name.surname].filter(Boolean).join(" ") || "Person"
      : source?.title ?? relationship?.type ?? recordType.replaceAll("_", " ");
    const fsId = privatePerson ? undefined : person?.fsId ?? source?.fsId ?? relationship?.familySearchId;
    const importKey = privatePerson ? undefined : person?.gedcomImportKey ??
      ("importKey" in row ? row.importKey : undefined);
    const ark = source && (source.arkKey ?? sourceIdentityFields(source).arkKey);
    matches.set(recordId, { recordType, recordId, label: label.slice(0, 160),
      ...(fsId ? { fsId } : {}), ...(importKey ? { importKey } : {}), ...(ark ? { ark } : {}) });
  }

  const { importKey, fsId, url, createKey } = query;
  if (createKey || importKey?.startsWith("mcp:")) {
    const keys = new Set([createKey, importKey?.startsWith("mcp:") ? importKey.slice(4) : undefined]);
    const types = (Object.keys(LOOKUP_RECORD_TABLES) as LookupRecordType[]).filter(accepts);
    for (const type of types) {
      if (type === "media") continue;
      for (const key of keys) {
        if (!key) continue;
        const rows = await ctx.db.query("mcpRecordKeys").withIndex("by_owner_type_key",
          q => q.eq("vaultOwnerId", owner).eq("recordType", type).eq("recordKey", key)).collect();
        for (const row of rows) {
          const id = ctx.db.normalizeId(LOOKUP_RECORD_TABLES[type], row.recordId);
          if (id) add(type, await ctx.db.get(id));
        }
      }
    }
  }

  if (accepts("source")) {
    const identity = sourceIdentityFields({ ...query, fsId: query.ark ?? fsId });
    if (fsId) for (const row of await sourcesByFsId(ctx, owner, fsId).collect()) add("source", row);
    if (importKey) for (const row of await sourcesByImportKey(ctx, owner, importKey).collect()) add("source", row);
    if (identity.arkKey) for (const row of await ctx.db.query("sources").withIndex("by_owner_ark",
      q => q.eq("vaultOwnerId", owner).eq("arkKey", identity.arkKey)).collect()) add("source", row);
    if (identity.normalizedUrl) for (const row of await ctx.db.query("sources").withIndex("by_owner_normalized_url",
      q => q.eq("vaultOwnerId", owner).eq("normalizedUrl", identity.normalizedUrl)).collect()) add("source", row);
    if (url) for (const row of await ctx.db.query("sources").withIndex("by_owner_url_title",
      q => q.eq("vaultOwnerId", owner).eq("url", url)).collect()) add("source", row);
    if (identity.arkKey && identity.arkKey !== fsId) {
      // Older captures sometimes stored the ARK itself as their FamilySearch ID.
      for (const row of await sourcesByFsId(ctx, owner, identity.arkKey).collect()) add("source", row);
    }
  }

  if (accepts("person")) {
    if (fsId) for (const pid of new Set([fsId, fsId.toUpperCase(), fsId.toLowerCase()])) {
      for (const row of await ctx.db.query("persons").withIndex("by_owner_fsId",
        q => q.eq("vaultOwnerId", owner).eq("fsId", pid)).collect()) add("person", row);
    }
    if (importKey) for (const row of await ctx.db.query("persons").withIndex("by_owner_gedcom_key",
      q => q.eq("vaultOwnerId", owner).eq("gedcomImportKey", importKey)).collect()) add("person", row);
  }
  if (accepts("relationship")) {
    if (fsId) for (const row of await ctx.db.query("relationships").withIndex("by_owner_fs_id",
      q => q.eq("vaultOwnerId", owner).eq("familySearchId", fsId)).collect()) add("relationship", row);
    if (importKey) for (const row of await ctx.db.query("relationships").withIndex("by_owner_import_key",
      q => q.eq("vaultOwnerId", owner).eq("importKey", importKey)).collect()) add("relationship", row);
  }
  if (importKey) {
    if (accepts("event")) for (const row of await ctx.db.query("events").withIndex("by_owner_import_key",
      q => q.eq("vaultOwnerId", owner).eq("importKey", importKey)).collect()) add("event", row);
    if (accepts("citation")) for (const row of await ctx.db.query("citations").withIndex("by_import_key",
      q => q.eq("importKey", importKey)).filter(q => q.eq(q.field("vaultOwnerId"), owner)).collect()) add("citation", row);
    if (accepts("source_fact")) for (const row of await ctx.db.query("sourceFacts").withIndex("by_import_key",
      q => q.eq("importKey", importKey)).filter(q => q.eq(q.field("vaultOwnerId"), owner)).collect()) add("source_fact", row);
    if (accepts("media")) for (const row of await ctx.db.query("media").withIndex("by_import_key",
      q => q.eq("importKey", importKey)).filter(q => q.eq(q.field("vaultOwnerId"), owner)).collect()) add("media", row);
  }
  if (url && accepts("media")) for (const row of await ctx.db.query("media").withIndex("by_familySearchUrl",
    q => q.eq("familySearchUrl", url)).filter(q => q.eq(q.field("vaultOwnerId"), owner)).collect()) add("media", row);
  return [...matches.values()];
}
