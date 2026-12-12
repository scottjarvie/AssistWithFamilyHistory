import { syncMediaObjectRefs } from "./lib/mediaFootprint";
/* eslint-disable @typescript-eslint/no-explicit-any */
import {directPlaces} from "./placeCounts";
import { refreshPlaceAudit } from "./auditMaintenance";
import { syncStoryRow } from "./storyList";
import { syncMediaPeople, EXPLORER_TABLES, type ExplorerChange } from "./peopleExplorer";
import { COUNT_TABLES, syncCount, researchOrderTime, researchCursorKey, type CountTable } from "./vaultCounts";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
export const SEARCH_TABLES = ["persons", "sources", "stories", "researchTasks", "researchLog", "events", "places", "topics"] as const;
export type SearchTable = typeof SEARCH_TABLES[number];
export const SEARCH_TEXT_REVISIONS: Partial<Record<SearchTable, number>> = { persons: 3, researchTasks: 2, researchLog: 2 };
export function searchText(table: SearchTable, row: any): string {
  switch (table) {
    case "persons": {
      const person = row as Doc<"persons">;
      return [
        person.name.given, person.name.surname, person.name.nickname,
        ...(person.alternateNames ?? []).flatMap(name => [name.given, name.surname]),
        ...(person.spellingVariants ?? []).map(name => name.variant),
        ...(person.living === false && !person.livingStatusUnknown
          ? (person.duplicateCandidatePids ?? []).map(candidate => candidate.fsId) : []),
        ...(person.tags ?? []), person.fsId,
      ].filter(Boolean).join(" ");
    }
    case "sources": return `${row.title} ${row.repository ?? ""} ${row.author ?? ""} ${row.type}`;
    case "stories": return `${row.title} ${(row.tags ?? []).join(" ")} ${row.type}`;
    case "researchTasks": {
      const task = row as Doc<"researchTasks">;
      const suggestions = task.suggestedSources?.length ? ` ${task.suggestedSources.join(" ")}` : "";
      return `${task.title} ${task.description ?? ""} ${task.notes ?? ""}${suggestions}`;
    }
    case "researchLog": {
      const finding = row as Doc<"researchLog">;
      return [finding.summary, finding.details, finding.negativeSearch?.searchedTarget, finding.negativeSearch?.queryUsed].filter(Boolean).join(" ");
    }
    case "events": return `${row.type} ${row.customType ?? ""} ${row.description ?? ""} ${row.place?.original ?? ""} ${row.date?.original ?? ""}`;
    case "places": return `${row.name} ${row.fullName} ${row.type} ${(row.alternateNames ?? []).map((n: any) => n.name).join(" ")}`;
    case "topics": return `${row.name} ${row.kind} ${(row.alternateNames ?? []).join(" ")} ${row.description ?? ""}`;
  }
}
export function searchFields(table: SearchTable, row: any) {
  return { searchText: searchText(table, row), ...(table === "persons" ? { nameGivenKey: row.name.given.trim().toLowerCase() } : {}) };
}
/** Called with the underlying writer so derived metadata never re-enters the adapter. */
export async function syncSourceCount(ctx: Pick<MutationCtx, "db" | "scheduler">, table: CountTable, id: string, row: any, touch = false) {
  if (row && (table === "researchTasks" || table === "researchLog")) {
    const key = researchOrderTime(row);
    const cursorKey=researchCursorKey(row);
    if (row.researchOrderTime !== key || row.researchCursorKey !== cursorKey) await ctx.db.patch(id as any, {researchOrderTime: key,researchCursorKey:cursorKey});
  }
  if (row && (table === "persons" || table === "importRuns" || table === "historicalContext")) {
    const browseOrderTime = -(table === "importRuns" ? row.importedAt : row.updatedAt);
    if (row.browseOrderTime !== browseOrderTime) await ctx.db.patch(id as any, {browseOrderTime});
  }
  if(row&&(table==="citationLinks"||table==="personEvents")) {
    const pageOrderKey=`${row._creationTime.toFixed(6).padStart(24,"0")}:${id}`;
    if(row.pageOrderKey!==pageOrderKey)await ctx.db.patch(id as any,{pageOrderKey});
  }
  if(row&&table==="media"&&row.description===undefined)await ctx.db.patch(id as any,{description:""});
  if (table === "contextItems") await syncContextItemPeople(ctx, id, row);
  if (table === "media") {
    await syncMediaPeople(ctx, id as any);
    if (row?.sharedBlobOfMediaId) {
      const canonical = await ctx.db.get(row.sharedBlobOfMediaId as Doc<"media">["_id"]);
      if (canonical?.vaultOwnerId === row.vaultOwnerId) await syncMediaObjectRefs(ctx, canonical!._id, canonical);
    }
    await syncMediaObjectRefs(ctx, id as Doc<"media">["_id"], row);
  }
  const oldContext = table === "historicalContext" ? await ctx.db.query("vaultCountMembers").withIndex("by_record",q=>q.eq("recordId",id)).unique() : null;
  if(row && table === "researchTasks" && row.auditOpen !== (row.status !== "done")) await ctx.db.patch(id as any,{auditOpen:row.status !== "done"});
  await syncCount(ctx, table, id, row, touch);
  if(table === "stories") await syncStoryRow(ctx, id, row);
  if(table === "places") await refreshPlaceAudit(ctx,id);
  if(table === "historicalContext") {
    const oldPlaces=(oldContext?.places??[]).filter(p=>p.kind==="context"),nextPlaces=directPlaces(ctx,table,row);
    const key=(p:{owner:string;placeId:unknown})=>`${p.owner}:${p.placeId}`;
    const before=new Set(oldPlaces.map(key)),after=new Set(nextPlaces.map(key));
    // An addition proves coverage without reading every shard. Removals must
    // recount; content-only edits do not affect place coverage at all.
    for(const p of oldPlaces)if(!after.has(key(p)))await refreshPlaceAudit(ctx,String(p.placeId));
    for(const p of nextPlaces)if(!before.has(key(p)))await refreshPlaceAudit(ctx,String(p.placeId),p.owner);
  }
}

/** Reverse memberships, maintained even before the migration reaches a row. */
export async function syncContextItemPeople(ctx: {db: MutationCtx["db"]}, id: string, row: any) {
  const itemId = ctx.db.normalizeId("contextItems", id)!;
  const previous = await ctx.db.query("contextItemPeople").withIndex("by_item", q => q.eq("contextItemId", itemId)).collect();
  const wanted = new Set<Doc<"persons">["_id"]>(row?.personIds ?? []);
  for (const link of previous) {
    if (wanted.delete(link.personId)) continue;
    await ctx.db.delete(link._id);
  }
  for (const personId of wanted) await ctx.db.insert("contextItemPeople", {personId, contextItemId: itemId});
}

type SearchWriteScope = {
  flush: () => Promise<void>;
  refreshSearchFields: (table: SearchTable, row: Doc<SearchTable>) => Promise<void>;
};
const writeScopes = new WeakMap<object, SearchWriteScope>();
/** Drain queued writes before the mutation ends; maintenance errors cannot be swallowed. */
export async function flushSearchWrites(ctx: {db: MutationCtx["db"]}) {
  await writeScopes.get(ctx.db)?.flush();
}

/** Refresh derived fields without treating the backfill as a source record edit. */
export async function refreshSearchFields(ctx: Pick<MutationCtx, "db">, table: SearchTable, row: Doc<SearchTable>) {
  const scope = writeScopes.get(ctx.db);
  if (!scope) throw new Error("Search refresh requires a tracked mutation.");
  await scope.refreshSearchFields(table, row);
}

/** Keep the source-table index in the same transaction as every normal write. */
export function withSearchWrites<T extends Pick<MutationCtx, "db" | "scheduler">>(ctx: T, changes?: ExplorerChange[], personsOnly = false): T {
  const db = ctx.db;
  let pending: Promise<unknown> = Promise.resolve();
  let maintenanceError: unknown;
  const serialized = <R>(write: () => Promise<R>): Promise<R> => {
    const result = pending.then(write);
    pending = result.catch(() => undefined);
    return result;
  };
  const maintain = async (table: CountTable, id: string, row: any) => {
    try { await syncSourceCount({db, scheduler: ctx.scheduler}, table, id, row, true); }
    catch (error) { maintenanceError = error; throw error; }
  };
  const wrapped = new Proxy(db, { get(target, key) {
    if (key === "insert") return (table: any, value: any) => serialized(async () => {
      const id = await target.insert(table, SEARCH_TABLES.includes(table) ? { ...value, ...searchFields(table, value) } : value);
      if (changes && EXPLORER_TABLES.includes(table) && (!personsOnly || (table === "persons" || table === "media"))) changes.push({table, before: null, after: await target.get(id)});
      if (COUNT_TABLES.includes(table)) await maintain(table, id, await target.get(id));
      return id;
    });
    if (key === "delete") return (...args: any[]) => serialized(async () => {
      const id = args.length === 2 ? args[1] : args[0];
      const table = EXPLORER_TABLES.find(t => (!personsOnly || (t === "persons" || t === "media")) && target.normalizeId(t as any, id));
      const before = table && changes ? await target.get(id) : null;
      const countTable = COUNT_TABLES.find(t => target.normalizeId(t, id));
      const result = await (target.delete as any).apply(target, args);
      if (countTable) await maintain(countTable, id, null);
      if (table && changes) changes.push({table, before, after: null});
      return result;
    });
    if (key === "patch" || key === "replace") return (...args: any[]) => serialized(async () => {
      const explicitTable = args.length === 3;
      const id = args[explicitTable ? 1 : 0], value = args[explicitTable ? 2 : 1];
      const countTable = COUNT_TABLES.find(t => target.normalizeId(t, id));
      const explorerTable = changes ? EXPLORER_TABLES.find(t => (!personsOnly || (t === "persons" || t === "media")) && target.normalizeId(t as any, id)) : undefined;
      const before = explorerTable ? await target.get(id) : null;
      const table = explicitTable ? SEARCH_TABLES.find(t => t === args[0]) : SEARCH_TABLES.find(t => target.normalizeId(t, id));
      if (!table) {
        const result = await (target[key] as any).apply(target, args);
        if (countTable) await maintain(countTable, id, await target.get(id));
        if (explorerTable && changes) changes.push({table: explorerTable, before, after: await target.get(id)});
        return result;
      }
      const old = key === "patch" ? await target.get(id) : {};
      if (old === null) return (target[key] as any).apply(target, args);
      const updated = { ...value, ...searchFields(table, { ...old, ...value }) };
      if (table === "persons" && "livingStatusUnknown" in old && old.livingStatusUnknown &&
          typeof value.living === "boolean" && !Object.prototype.hasOwnProperty.call(value, "livingStatusUnknown")) updated.livingStatusUnknown = undefined;
      const result = await (target[key] as any).apply(target, explicitTable ? [table, id, updated] : [id, updated]);
      if (countTable) await maintain(countTable, id, await target.get(id));
      if (explorerTable && changes) changes.push({table: explorerTable, before, after: await target.get(id)});
      return result;
    });
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } });
  writeScopes.set(wrapped, {
    flush: async () => {await pending; if (maintenanceError) throw maintenanceError;},
    refreshSearchFields: (table, row) => serialized(async () => {
      const fields = searchFields(table, row);
      if (row.searchText !== fields.searchText ||
          (table === "persons" && (!("nameGivenKey" in row) || row.nameGivenKey !== fields.nameGivenKey))) {
        await db.patch(row._id, fields);
      }
    }),
  });
  return {...ctx, db: wrapped};
}
