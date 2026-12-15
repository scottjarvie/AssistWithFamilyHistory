"use client";
import { ActivityLedger } from "@/components/activity/ActivityLedger";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { CollectionPage } from "@/components/collections/CollectionPage";
import { CollectionWorkspace, type CollectionColumn } from "@/components/collections/CollectionWorkspace";
import { ProvenanceIcon, UtcDate } from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { countCollectionFacets } from "@/lib/collections/facets";
import { CollectionFilters } from "@/components/collections/CollectionFilters";
import type { ResearchTaskRow, ResearchLogRow } from "@/lib/vault/collectionRows";
const total=(value:number|undefined)=>typeof value==="number"&&Number.isFinite(value)?value:0;
const columns:CollectionColumn<ResearchTaskRow>[]=[
 {key:"title",label:"Task",sortOnly:true,render:r=>r.title,sortValue:r=>r.title},
 {key:"person",label:"Person",render:r=>r.person?<SafeLink href={r.person.href} className="inline-flex min-h-11 items-center text-primary underline">{r.person.name} →</SafeLink>:"Global task",sortValue:r=>r.person?.name||""},
 {key:"priority",label:"Priority",render:r=><span className="capitalize">{r.priority}</span>,sortValue:r=>["high","medium","low"].indexOf(r.priority)},
 {key:"status",label:"Status",render:r=><span className="capitalize">{r.status.replace(/_/g," ")}</span>,sortValue:r=>r.status},
 {key:"kind",label:"Kind",render:r=><span className="capitalize">{r.kind.replace(/_/g," ")}</span>,sortValue:r=>r.kind},
 {key:"updated",fact:"prefix",compactLabel:"Updated",label:"Updated (UTC)",render:r=><UtcDate value={r.updatedAt}/>,sortValue:r=>r.updatedAt},
];
export function ResearchOverviewView({tasks,log,query="",status:requestedStatus="",preferenceKey,taskTotals={active:tasks.length,...Object.fromEntries(["todo","in_progress","blocked","done"].map(s=>[`status:${s}`,tasks.filter(t=>t.status===s).length]))},logTotals,onLoadTasks,onLoadLog,busyLog}:{taskTotals?:Record<string,number>;logTotals?:Record<string,number>;onLoadTasks?:()=>void;onLoadLog?:()=>void;busyLog?:boolean;tasks:ResearchTaskRow[];log:ResearchLogRow[];query?:string;status?:string;preferenceKey:string}) {
 const status=["todo","in_progress","blocked","done"].includes(requestedStatus)?requestedStatus:"";
 const ledgerTotals=logTotals&&Object.fromEntries(Object.entries(logTotals).map(([key,value])=>[key,total(value)]));
 const needle=query.trim().toLowerCase();
 const matchesQuery=(r:ResearchTaskRow)=>!needle||`${r.title} ${r.description} ${r.person?.name||""}`.toLowerCase().includes(needle);
 const facets=needle?countCollectionFacets(tasks,[{key:"status",label:"Task status",read:r=>r.status,options:["todo","in_progress","blocked","done"].map(value=>({value,label:value.replace(/_/g," ")}))}],{status},matchesQuery):[{key:"status",label:"Task status (all saved tasks)",count:taskTotals.active??0,options:["todo","in_progress","blocked","done"].map(value=>({value,label:value.replace(/_/g," "),count:taskTotals[`status:${value}`]??0}))}];
 const visible=tasks.filter(r=>(!status||r.status===status)&&matchesQuery(r));
 return <CollectionPage title="Research">
  <p className="mb-4 border-y border-border-subtle py-2 text-sm text-muted-foreground"><data value={total(taskTotals.active)} className="figure font-semibold text-foreground">{total(taskTotals.active).toLocaleString("en-US")}</data> saved tasks · <data value={total(logTotals?.active??log.length)} className="figure font-semibold text-foreground">{total(logTotals?.active??log.length).toLocaleString("en-US")}</data> research log entries</p>
  <VisualizationLaunchBar context="research" className="mb-5" />
  {needle&&<p className="mb-3 text-sm text-muted-foreground">Search facet counts describe matching rows loaded so far, within the selected status. Vault totals above remain exact.</p>}
  <h2 className="mb-1 border-b border-border pb-2 font-display text-2xl font-semibold sm:text-3xl">Tasks and follow-up</h2><p className="mb-4 mt-2 text-sm text-muted-foreground">Actionable follow-up work attached to people in the vault. All recorded task states stay available.</p>
  <CollectionWorkspace rows={visible} columns={columns} preferenceKey={preferenceKey} filters={{q:query,status}} noun="tasks" identityLabel="Task" loadMoreHref={null} onLoadMore={onLoadTasks} groups={[{key:"priority",label:"Priority",value:r=>r.priority,order:(a,b)=>["high","medium","low"].indexOf(a)-["high","medium","low"].indexOf(b)},{key:"status",label:"Status",value:r=>r.status.replace(/_/g," ")}]} rowKey={r=>r.id} rowTitle={r=>r.title} rowHref={()=>null} renderIdentity={r=><span className="block font-semibold">{r.title}</span>} rowProvenance={r=>r.suggested?{label:"Added by your AI",timestamp:r.updatedAt,detail:"Your AI added this follow-up task."}:null} renderDetail={r=><><p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{r.description}</p>{r.suggested&&<p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><ProvenanceIcon origin="ai" timestamp={r.updatedAt} detail="Your AI added this follow-up task."/><span className="sr-only">Added by your AI</span></p>}</>}
    searchControls={<CollectionFilters path="/app/research" noun="tasks" query={query} queryLabel="Search tasks" placeholder="Search tasks or people" values={{status}} facets={facets}/>}
    emptyState={<p className="border-y border-border-subtle py-6 text-sm text-muted-foreground">{tasks.length?"No tasks match this filter.":"No open research tasks yet. Imports and AI tools will start creating follow-up work here."}</p>}/>
  <ActivityLedger entries={log} totals={ledgerTotals}/>
  {onLoadLog&&<button type="button" className="my-4 min-h-11 rounded-md border border-edge px-4 text-sm text-primary" disabled={busyLog} onClick={onLoadLog}>{busyLog?"Loading…":"Load more research log entries"}</button>}
 </CollectionPage>;
}
