import { getDocumentSize, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalQuery, type ActionCtx, type QueryCtx } from "./_generated/server";
import { isListCursor, LIST_SCAN, openList, orderRows, scanList, staleListCursor, type ListRow, type ListSummary } from "../lib/collections/serverList";
import { sortKey } from "../lib/collections/nameOrder";
import { readListPage } from "./listOrders";
import { eachRecord } from "./peopleRecords";
import { countsReady, ownerTableCounter } from "./vaultCounts";
import { placeShards, placeTotals } from "./placeCounts";
import { readLegacyPlaceWorkspace } from "./vault";
import { normalizeVaultOwnerId } from "./vaultCore";
export const placePageArgs={vaultOwnerId:v.string(),cursor:v.union(v.string(),v.null())};
const placeSort=v.union(v.literal("name"),v.literal("kind"),v.literal("events"),v.literal("citations"),v.literal("media"));
export const placeListArgs={...placePageArgs,search:v.optional(v.string()),sort:v.optional(placeSort),descending:v.optional(v.boolean())};
export type PlaceListArgs={vaultOwnerId:string;cursor:string|null;search?:string;sort?:typeof placeSort.type;descending?:boolean};
export const sectionValidator=v.union(v.literal("events"),v.literal("people"),v.literal("sources"),v.literal("context"),v.literal("research"),v.literal("media"));
/** `total` counts matches; `collectionTotal` counts every active place whatever the search. */
export type PlaceListPage=ListSummary&{page:PlaceRow[];continueCursor:string;isDone:boolean;collectionTotal:number;mediaMode:"explicit"|"mentions"};
export type PlaceMention=MediaRow&{linked:boolean};
export type PlaceSection="events"|"people"|"sources"|"context"|"research"|"media";
export type PlaceRow={_id:Id<"places">;name:string;fullName:string;type:string;stats:{events:number;citations:number;media:number}};
export type EventRow={id:string;type:string;date?:{original:string;year?:number};description?:string};
export type PersonRow={id:string;routeId:string;name:string;birthYear?:number;deathYear?:number;deathDate?:string;living?:boolean;livingStatusUnknown?:true};
export type SourceRow={id:string;sourceId:string;title:string;type:string};
export type MediaRow={id:string;title:string;type:string};
export type ContextRow={id:string;title:string;topic:string;timePeriod:{startYear:number;endYear:number};content:string;sourcesCount:number};
export type LogRow={id:string;summary:string;details?:string;activityType:string;updatedAt:number;model?:string;creationProvenance?:{actorKind:string;method:string}};
export type SectionRows={events:EventRow;people:PersonRow;sources:SourceRow;context:ContextRow;research:LogRow;media:MediaRow};
export type SectionPage<S extends PlaceSection=PlaceSection>={page:SectionRows[S][];continueCursor:string;isDone:boolean};
export type WorkspacePages={[S in PlaceSection]:SectionPage<S>};
export type PlaceHeader={place:Pick<PlaceRow,"_id"|"name"|"fullName"|"type">&{latitude?:number;longitude?:number};totals:{events:number;citations:number;media:number;context:number;research:number};firstYear:number|null;lastYear:number|null;indexed:boolean};
export type PlaceWorkspace={header:PlaceHeader;pages:Partial<WorkspacePages>};
const visible=<T extends {vaultOwnerId?:string}>(row:T|null,owner:string):row is T=>!!row&&row.vaultOwnerId===owner&&(!("archivedAt"in row)||row.archivedAt===undefined);
const eventRow=(e:Doc<"events">):EventRow=>({id:String(e._id),type:e.type,date:e.date?{original:e.date.original,year:e.date.year}:undefined,description:e.description});
const personRow=(p:Doc<"persons">):PersonRow=>({id:String(p._id),routeId:p.fsId||String(p._id),name:[p.name.prefix,p.name.given,p.name.surname,p.name.suffix].filter(Boolean).join(" "),birthYear:p.birth?.date?.year,deathYear:p.death?.date?.year,deathDate:p.death?.date?.original,living:p.living,livingStatusUnknown:p.livingStatusUnknown});
const mediaRow=(m:Pick<Doc<"media">,"_id"|"title"|"type">):MediaRow=>({id:String(m._id),title:m.title,type:m.type});
const contextRow=(c:Doc<"historicalContext">):ContextRow=>({id:String(c._id),title:c.title,topic:c.topic,timePeriod:c.timePeriod,content:c.content,sourcesCount:c.sources.length});
const logRow=(r:Doc<"researchLog">):LogRow=>({id:String(r._id),summary:r.summary,details:r.details,activityType:r.activityType,updatedAt:r.updatedAt,model:r.model,creationProvenance:r.creationProvenance?{actorKind:r.creationProvenance.actorKind,method:r.creationProvenance.method}:undefined});
const keyCursor=(key:string)=>`k:${key}`;
const afterKey=(cursor:string|null)=>cursor?.startsWith("k:")?cursor.slice(2):"";
const nativeCursor=(cursor:string|null)=>cursor?.startsWith("n:")?cursor.slice(2):null;
async function ownedPlace(ctx:QueryCtx,owner:string,id:Id<"places">){const p=await ctx.db.get(id);return visible(p,owner)?p:null;}

const statsOf = async (ctx: QueryCtx, owner: string, id: Id<"places">): Promise<PlaceRow["stats"]> => {
  const {counts} = await placeTotals(ctx, owner, id);
  return {events: counts.events, citations: counts.citations, media: counts.media};
};
const PLACE_PAGE = 50, ROWS_BYTES = 4_000_000;
const ownedPlaces = (ctx: QueryCtx, owner: string) =>
  ctx.db.query("places").withIndex("by_owner_active", q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined));
const searchText = (p: Doc<"places">) => `${p.name} ${p.fullName}`.toLowerCase();

/** The unsearched list in stored order, with its exact total from the counter. Null until the counters are built. */
export const list = internalQuery({args: placePageArgs, handler: async (ctx, args): Promise<PlaceListPage | null> => {
  const owner = normalizeVaultOwnerId(args.vaultOwnerId);
  if (!await countsReady(ctx)) return null;
  if (args.cursor && !args.cursor.startsWith("n:")) throw staleListCursor();
  const result = await ownedPlaces(ctx, owner).paginate({cursor: nativeCursor(args.cursor), numItems: PLACE_PAGE, maximumRowsRead: PLACE_PAGE, maximumBytesRead: 250_000});
  const page = await Promise.all(result.page.map(async p => ({_id: p._id, name: p.name, fullName: p.fullName, type: p.type, stats: await statsOf(ctx, owner, p._id)})));
  const total = (await ownerTableCounter(ctx, owner, "places")).counts.active ?? 0;
  const nextCursor = result.isDone ? null : `n:${result.continueCursor}`;
  return {page, nextCursor, continueCursor: nextCursor ?? "", isDone: !nextCursor, total, totalIsExact: true, collectionTotal: total, mediaMode: "explicit"};
}});
/** Before the vault counts are built, media counts are text mentions. */
export const mediaMode = internalQuery({args: {}, handler: async (ctx): Promise<PlaceListPage["mediaMode"]> => await countsReady(ctx) ? "explicit" : "mentions"});
/** One bounded index page of the vault's active places, reduced to what search and order need. */
export const scan = internalQuery({args: {vaultOwnerId: v.string(), needle: v.optional(v.string()), sort: v.optional(placeSort), reverse: v.optional(v.boolean()), cursor: v.union(v.string(), v.null())}, handler: async (ctx, args) => {
  const result = await ownedPlaces(ctx, normalizeVaultOwnerId(args.vaultOwnerId)).order(args.reverse ? "desc" : "asc")
    .paginate({cursor: args.cursor, numItems: LIST_SCAN.pageRows, maximumBytesRead: LIST_SCAN.pageBytes});
  return {scanned: result.page.length, bytes: result.page.reduce((sum, p) => sum + getDocumentSize(p), 0), continueCursor: result.continueCursor, isDone: result.isDone,
    rows: result.page.filter(p => !args.needle || searchText(p).includes(args.needle)).map((p): ListRow & {name: string} => ({
      id: String(p._id), name: p.name,
      ...(args.sort === "name" ? {sort: sortKey(p.fullName)} : args.sort === "kind" ? {sort: sortKey(p.type)} : {}),
    }))};
}});
const TOTALS_BATCH = 100;
/** Exact counts for ordering these places, summed over every shard of each one. A busy place also keeps a
 * count per year, so this can stop early: the answer covers the first ids, and at least one of them. */
export const totals = internalQuery({args: {vaultOwnerId: v.string(), kind: v.union(v.literal("events"), v.literal("citations"), v.literal("media")), ids: v.array(v.string())}, handler: async (ctx, args): Promise<number[]> => {
  const owner = normalizeVaultOwnerId(args.vaultOwnerId), found: number[] = [];
  let bytes = 0;
  for (let i = 0; i < Math.min(args.ids.length, TOTALS_BATCH) && bytes < ROWS_BYTES; i += 10)
    found.push(...await Promise.all(args.ids.slice(i, i + 10).map(async value => {
      const id = ctx.db.normalizeId("places", value);
      if (!id) return 0;
      const shards = await placeShards(ctx, owner, id);
      for (const shard of shards) bytes += getDocumentSize(shard);
      return shards.reduce((sum, shard) => sum + (shard.counts[args.kind] ?? 0), 0);
    })));
  return found;
}});
/** The chosen rows, loaded again by id. Ownership, archive state and the search are checked here, not trusted from the
 * saved order. Places can be large, so this can stop early: `checked` says how many ids the answer covers, and `removed`
 * counts those that were deleted, archived or moved out of this vault. */
export const rows = internalQuery({args: {vaultOwnerId: v.string(), ids: v.array(v.string()), needle: v.optional(v.string()), counted: v.boolean()}, handler: async (ctx, args) => {
  const owner = normalizeVaultOwnerId(args.vaultOwnerId), page: PlaceRow[] = [], ids = args.ids.slice(0, PLACE_PAGE);
  let bytes = 0, checked = 0, removed = 0;
  while (checked < ids.length && bytes < ROWS_BYTES) {
    const group = ids.slice(checked, checked + 5);
    const found = await Promise.all(group.map(async value => {
      const id = ctx.db.normalizeId("places", value), place = id && await ctx.db.get(id);
      if (!place) return "removed" as const;
      bytes += getDocumentSize(place);
      if (!visible(place, owner)) return "removed" as const;
      if (args.needle && !searchText(place).includes(args.needle)) return null;
      return {_id: place._id, name: place.name, fullName: place.fullName, type: place.type,
        stats: args.counted ? await statsOf(ctx, owner, place._id) : {events: 0, citations: 0, media: 0}};
    }));
    for (const item of found) {
      if (item === "removed") removed++;
      else if (item) page.push(item);
    }
    checked += group.length;
  }
  return {page, checked, removed};
}});
/** What a person would read on one bounded page of the vault's media. Transcripts are left out. */
export const mediaText = internalQuery({args: {vaultOwnerId: v.string(), cursor: v.union(v.string(), v.null())}, handler: async (ctx, args) => {
  const result = await ctx.db.query("media").withIndex("by_owner", q => q.eq("vaultOwnerId", normalizeVaultOwnerId(args.vaultOwnerId)))
    .paginate({cursor: args.cursor, numItems: LIST_SCAN.pageRows, maximumBytesRead: LIST_SCAN.pageBytes});
  return {rows: result.page.filter(m => m.archivedAt === undefined).map(m => [m.title, m.description ?? ""]), continueCursor: result.continueCursor, isDone: result.isDone};
}});

/** Counts the media whose title or description contains each name. */
function mentionCounter(names: string[]) {
  const counts = new Map(names.map(name => [name, 0])), unique = [...counts.keys()], lengths = [...new Set(unique.map(name => name.length))];
  return {counts, add(texts: string[]) {
    const found = new Set<string>();
    for (const text of texts) {
      if (unique.length <= lengths.length * 8) for (const name of unique) { if (text.includes(name)) found.add(name); }
      // Thousands of names: look each stretch of the text up instead of looking for each name.
      else for (const length of lengths) for (let i = 0; i + length <= text.length; i++) { const part = text.slice(i, i + length); if (counts.has(part)) found.add(part); }
    }
    for (const name of found) counts.set(name, counts.get(name)! + 1);
  }};
}
/** Counts for these places from the source records, one bounded page of one table at a time. */
async function legacyStats(ctx: Pick<ActionCtx, "runQuery">, vaultOwnerId: string, places: {id: string; name: string}[]) {
  const events = new Map<string, number>(), citations = new Map<string, number>(), mentions = mentionCounter(places.map(place => place.name));
  const tally = (counts: Map<string, number>, id?: string) => { if (id) counts.set(id, (counts.get(id) ?? 0) + 1); };
  if (places.length) await Promise.all([
    eachRecord(ctx, vaultOwnerId, "events", event => tally(events, event.place)),
    eachRecord(ctx, vaultOwnerId, "citationLinks", link => tally(citations, link.type === "place" ? link.target : undefined)),
    (async () => {
      for (let cursor: string | null = null; ;) {
        const page: {rows: string[][]; continueCursor: string; isDone: boolean} = await ctx.runQuery(internal.placePages.mediaText, {vaultOwnerId, cursor});
        for (const texts of page.rows) mentions.add(texts);
        if (page.isDone) return;
        cursor = page.continueCursor;
      }
    })(),
  ]);
  return (place: {id: string; name: string}) => ({events: events.get(place.id) ?? 0, citations: citations.get(place.id) ?? 0, media: mentions.counts.get(place.name) ?? 0});
}

/** Places, searched and sorted across the whole vault. `vaultOwnerId` must already be authorized. */
export async function readPlacePage(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, args: PlaceListArgs): Promise<PlaceListPage> {
  const {cursor, sort} = args, vaultOwnerId = normalizeVaultOwnerId(args.vaultOwnerId), needle = args.search?.trim().toLowerCase() || undefined;
  const scope = ["places", vaultOwnerId, needle, sort, !!args.descending];
  // A list opened from its saved order stays on it, even once the counters are built.
  if (!needle && !sort && !args.descending && !isListCursor(cursor)) {
    const browse = await ctx.runQuery(internal.placePages.list, {vaultOwnerId, cursor});
    if (browse) return browse;
  }
  const position = openList(cursor, scope), mode = position?.mode ?? await ctx.runQuery(internal.placePages.mediaMode, {}), explicit = mode === "explicit";
  type Saved = [id: string, events?: number, citations?: number, media?: number];
  const result = await readListPage<Saved, PlaceRow>(ctx, {vaultOwnerId, scope, position, mode, limit: PLACE_PAGE,
    open: async start => {
      const scan = await scanList(next => ctx.runQuery(internal.placePages.scan, {vaultOwnerId, needle, sort, reverse: !sort && !!args.descending, cursor: next}), start);
      let found: (ListRow & {name: string})[] = scan.pages.flatMap(page => page.rows);
      const legacy = explicit ? null : await legacyStats(ctx, vaultOwnerId, found);
      if (sort === "events" || sort === "citations" || sort === "media") {
        const counts = legacy ? found.map(place => legacy(place)[sort]) : await explicitTotals(ctx, vaultOwnerId, sort, found.map(place => place.id));
        found = found.map((place, i) => ({...place, sort: counts[i]}));
      }
      return {scanned: scan.scanned, next: scan.next, rows: orderRows(found, {sorted: !!sort, descending: !!args.descending}).map((place): Saved => {
        if (!legacy) return [place.id];
        const {events, citations, media} = legacy(place);
        return [place.id, events, citations, media];
      })};
    },
    show: async saved => {
      const {page, checked, removed} = await ctx.runQuery(internal.placePages.rows, {vaultOwnerId, ids: saved.map(([id]) => id), needle, counted: explicit});
      if (explicit) return {page, checked, removed};
      const stats = new Map(saved.map(([id, events = 0, citations = 0, media = 0]) => [id, {events, citations, media}]));
      return {checked, removed, page: page.map(place => ({...place, stats: stats.get(String(place._id))!}))};
    },
  });
  return {...result, continueCursor: result.nextCursor ?? "", isDone: !result.nextCursor, mediaMode: explicit ? "explicit" : "mentions"};
}
async function explicitTotals(ctx: Pick<ActionCtx, "runQuery">, vaultOwnerId: string, kind: "events" | "citations" | "media", ids: string[]) {
  const counts = new Array<number>(ids.length).fill(0), starts: number[] = [];
  for (let at = 0; at < ids.length; at += TOTALS_BATCH) starts.push(at);
  const count = async (start: number) => {
    for (let at = start, end = Math.min(start + TOTALS_BATCH, ids.length); at < end;)
      for (const total of await ctx.runQuery(internal.placePages.totals, {vaultOwnerId, kind, ids: ids.slice(at, end)})) counts[at++] = total;
  };
  for (let i = 0; i < starts.length; i += 10) await Promise.all(starts.slice(i, i + 10).map(count));
  return counts;
}

type Legacy = NonNullable<Awaited<ReturnType<typeof readLegacyPlaceWorkspace>>>;
function legacyRows(workspace:Legacy):{[S in PlaceSection]:SectionRows[S][]} {
 return {events:workspace.events.map(eventRow),people:workspace.people.map(personRow),sources:workspace.sources.map((s,i)=>({id:`${s!._id}:${i}`,sourceId:String(s!._id),title:s!.title,type:s!.type})),context:workspace.contextEntries.map(contextRow),research:workspace.researchLog.map(logRow),media:workspace.media.map(mediaRow)};
}
function legacyHeader(w:Legacy):PlaceHeader {
 const years=w.events.flatMap(e=>typeof e.date?.year==="number"?[e.date.year]:[]);
 return {place:{_id:w.place._id,name:w.place.name,fullName:w.place.fullName,type:w.place.type,...(typeof w.place.latitude==="number"?{latitude:w.place.latitude}:{}),...(typeof w.place.longitude==="number"?{longitude:w.place.longitude}:{})},totals:{events:w.events.length,citations:w.citations.length,media:w.media.length,context:w.contextEntries.length,research:w.researchLog.length},firstYear:years.length?Math.min(...years):null,lastYear:years.length?Math.max(...years):null,indexed:false};
}
function initialLegacy(w:Legacy):PlaceWorkspace {
 const rows=legacyRows(w);const pages=Object.fromEntries(Object.entries(rows).map(([kind,page])=>[kind,{page:page.slice(0,50),continueCursor:"s:50",isDone:page.length<=50}]))as WorkspacePages;
 return {header:legacyHeader(w),pages};
}
/** One snapshot fallback, not one whole vault read per initial section. */
export const initial=internalQuery({args:{vaultOwnerId:v.string(),placeId:v.id("places")},handler:async(ctx,args):Promise<{mode:"legacy";workspace:PlaceWorkspace}|{mode:"indexed";header:PlaceHeader}|null>=>{
 const owner=normalizeVaultOwnerId(args.vaultOwnerId);
 const place=await ownedPlace(ctx,owner,args.placeId);if(!place)return null;
 if(!await countsReady(ctx)){const legacy=await readLegacyPlaceWorkspace(ctx,{...args,vaultOwnerId:owner});return legacy?{mode:"legacy",workspace:initialLegacy(legacy)}:null;}
 const {counts,firstYear,lastYear}=await placeTotals(ctx,owner,place._id);
 return {mode:"indexed",header:{place:{_id:place._id,name:place.name,fullName:place.fullName,type:place.type,...(typeof place.latitude==="number"?{latitude:place.latitude}:{}),...(typeof place.longitude==="number"?{longitude:place.longitude}:{})},totals:{events:counts.events,citations:counts.citations,media:counts.media,context:counts.context,research:counts.research},firstYear,lastYear,indexed:true}};
}});

type PeopleCursor={stage:"birth"|"death"|"events";cursor:string|null;events?:Id<"events">[];eventDone?:boolean;after?:string};
async function peoplePage(ctx:QueryCtx,owner:string,placeId:Id<"places">,cursor:string|null):Promise<SectionPage<"people">> {
 const state:PeopleCursor=cursor?.startsWith("p:")?JSON.parse(cursor.slice(2)):{stage:"birth",cursor:null};
 if(!["birth","death","events"].includes(state.stage)||state.events&&(state.events.length>50||!state.events.every(id=>ctx.db.normalizeId("events",id)))||state.after&&state.after.length>200)throw new Error("Invalid place people cursor");
 if(state.stage==="birth"||state.stage==="death"){
  const query=state.stage==="birth"?ctx.db.query("persons").withIndex("by_owner_birth_place",q=>q.eq("vaultOwnerId",owner).eq("archivedAt",undefined).eq("birth.place.placeId",placeId)):ctx.db.query("persons").withIndex("by_owner_death_place",q=>q.eq("vaultOwnerId",owner).eq("archivedAt",undefined).eq("death.place.placeId",placeId));
  const result=await query.paginate({cursor:state.cursor,numItems:50,maximumRowsRead:50,maximumBytesRead:250_000});
  const next:PeopleCursor=result.isDone?{stage:state.stage==="birth"?"death":"events",cursor:null}:{...state,cursor:result.continueCursor};
  return {page:result.page.map(personRow),isDone:false,continueCursor:`p:${JSON.stringify(next)}`};
 }
 if(!state.events?.length){
  if(state.eventDone)return {page:[],isDone:true,continueCursor:""};
  const result=await ctx.db.query("events").withIndex("by_owner_place",q=>q.eq("vaultOwnerId",owner).eq("archivedAt",undefined).eq("place.placeId",placeId)).paginate({cursor:state.cursor,numItems:50,maximumRowsRead:50,maximumBytesRead:250_000});
  return {page:[],isDone:result.isDone&&!result.page.length,continueCursor:`p:${JSON.stringify({stage:"events",cursor:result.continueCursor,events:result.page.map(e=>e._id),eventDone:result.isDone,after:""})}`};
 }
 const remaining=[...state.events];let after=state.after??"",used=0,processed=0,eventReads=0;
 const rows:PersonRow[]=[];
 while(remaining.length&&processed<50&&eventReads<25&&used<500_000){
  const eventId=remaining[0],event=await ctx.db.get(eventId);eventReads++;used+=event?new TextEncoder().encode(JSON.stringify(event)).byteLength:0;
  if(!visible(event,owner)||event.place?.placeId!==placeId){remaining.shift();after="";continue;}
  let finished=true;
  const links=ctx.db.query("personEvents").withIndex("by_owner_event_order",q=>q.eq("vaultOwnerId",owner).eq("eventId",eventId).gt("pageOrderKey",after));
  for await(const link of links){
   used+=new TextEncoder().encode(JSON.stringify(link)).byteLength;
   const person=await ctx.db.get(link.personId);used+=person?new TextEncoder().encode(JSON.stringify(person)).byteLength:0;
   after=link.pageOrderKey!;processed++;if(visible(person,owner))rows.push(personRow(person));
   if(processed>=50||used>=500_000){finished=false;break;}
  }
  if(finished){remaining.shift();after="";}
 }
 const next:PeopleCursor={stage:"events",cursor:state.cursor,events:remaining,eventDone:state.eventDone,after};
 return {page:[...new Map(rows.map(r=>[r.id,r])).values()],continueCursor:`p:${JSON.stringify(next)}`,isDone:!remaining.length&&!!state.eventDone};
}
export const section=internalQuery({args:{...placePageArgs,placeId:v.id("places"),section:sectionValidator},handler:async(ctx,args):Promise<SectionPage>=>{
 const owner=normalizeVaultOwnerId(args.vaultOwnerId);if(!await ownedPlace(ctx,owner,args.placeId))throw new Error("Place not found");
 const ready=await countsReady(ctx);
 if(args.cursor&&((args.cursor.startsWith("s:")&&ready)||(!args.cursor.startsWith("s:")&&!ready)))throw new Error("Place read mode changed. Reload this place to continue.");
 if(!ready){
  const w=await readLegacyPlaceWorkspace(ctx,{vaultOwnerId:owner,placeId:args.placeId});if(!w)throw new Error("Place not found");const rows=legacyRows(w)[args.section],offset=args.cursor?.startsWith("s:")?Number(args.cursor.slice(2)):0;return {page:rows.slice(offset,offset+50),continueCursor:`s:${offset+50}`,isDone:offset+50>=rows.length};
 }
 if(args.section==="people")return peoplePage(ctx,owner,args.placeId,args.cursor);
 if(args.section==="events") {const r=await ctx.db.query("events").withIndex("by_owner_place",q=>q.eq("vaultOwnerId",owner).eq("archivedAt",undefined).eq("place.placeId",args.placeId)).paginate({cursor:nativeCursor(args.cursor),numItems:50,maximumRowsRead:50,maximumBytesRead:250_000});return {page:r.page.map(eventRow),continueCursor:`n:${r.continueCursor}`,isDone:r.isDone};}
 if(args.section==="context"){const r=await ctx.db.query("historicalContext").withIndex("by_owner_place_order",q=>q.eq("vaultOwnerId",owner).eq("archivedAt",undefined).eq("placeId",args.placeId)).paginate({cursor:nativeCursor(args.cursor),numItems:50,maximumRowsRead:50,maximumBytesRead:250_000});return {page:r.page.map(contextRow),continueCursor:`n:${r.continueCursor}`,isDone:r.isDone};}
 if(args.section==="research"){const r=await ctx.db.query("researchLog").withIndex("by_owner_entity_order",q=>q.eq("vaultOwnerId",owner).eq("archivedAt",undefined).eq("entityType","place").eq("entityId",args.placeId)).paginate({cursor:nativeCursor(args.cursor),numItems:50,maximumRowsRead:50,maximumBytesRead:250_000});return {page:r.page.map(logRow),continueCursor:`n:${r.continueCursor}`,isDone:r.isDone};}
 const after=afterKey(args.cursor);let used=0,last=after,processed=0;
 if(args.section==="sources"){
  const r=await ctx.db.query("citationLinks").withIndex("by_owner_target_order",q=>q.eq("vaultOwnerId",owner).eq("targetType","place").eq("targetId",String(args.placeId)).gt("pageOrderKey",after)).paginate({cursor:null,numItems:50,maximumRowsRead:50,maximumBytesRead:100_000});
  const page:SourceRow[]=[];const sources=new Map<string,Doc<"sources">|null>();
  for(const link of r.page){const citation=await ctx.db.get(link.citationId);used+=citation?new TextEncoder().encode(JSON.stringify(citation)).byteLength:0;let source:Doc<"sources">|null=null;if(visible(citation,owner)){if(sources.has(String(citation.sourceId)))source=sources.get(String(citation.sourceId))??null;else{source=await ctx.db.get(citation.sourceId);sources.set(String(citation.sourceId),source);used+=source?new TextEncoder().encode(JSON.stringify(source)).byteLength:0;}}if(visible(source,owner))page.push({id:String(link._id),sourceId:String(source._id),title:source.title,type:source.type});last=link.pageOrderKey!;processed++;if(used>=500_000)break;}
  return {page,continueCursor:keyCursor(last),isDone:processed===r.page.length&&r.isDone};
 }
 const r=await ctx.db.query("placeMediaMembers").withIndex("by_place_order",q=>q.eq("vaultOwnerId",owner).eq("placeId",args.placeId).eq("active",true).gt("orderKey",after)).paginate({cursor:null,numItems:50,maximumRowsRead:50,maximumBytesRead:100_000});
 const page:MediaRow[]=[];
 for(const member of r.page){const media=await ctx.db.get(member.mediaId);used+=media?new TextEncoder().encode(JSON.stringify(media)).byteLength:0;if(visible(media,owner))page.push(mediaRow(media));last=member.orderKey;processed++;if(used>=500_000)break;}
 return {page,continueCursor:keyCursor(last),isDone:processed===r.page.length&&r.isDone};
}});
export const mentions=internalQuery({args:{vaultOwnerId:v.string(),placeId:v.id("places")},handler:async(ctx,args):Promise<PlaceMention[]>=>{
 const owner=normalizeVaultOwnerId(args.vaultOwnerId),place=await ownedPlace(ctx,owner,args.placeId);if(!place||!await countsReady(ctx)||!place.name.trim())return [];
 const [titles,descriptions]=await Promise.all([
  ctx.db.query("media").withSearchIndex("search_title",q=>q.search("title",place.name).eq("vaultOwnerId",owner).eq("archivedAt",undefined)).take(6),
  ctx.db.query("media").withSearchIndex("search_description",q=>q.search("description",place.name).eq("vaultOwnerId",owner).eq("archivedAt",undefined)).take(6),
 ]);
 return Promise.all([...new Map([...titles,...descriptions].map(m=>[String(m._id),m])).values()].map(async m=>({...mediaRow(m),linked:!!(await ctx.db.query("placeMediaMembers").withIndex("by_place_media",q=>q.eq("vaultOwnerId",owner).eq("placeId",args.placeId).eq("mediaId",m._id)).unique())?.active})));
}});
