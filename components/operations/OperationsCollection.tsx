"use client";
import { ChevronDown } from "lucide-react";
import { CollectionWorkspace, type CollectionColumn } from "@/components/collections/CollectionWorkspace";
import { CollectionFilters } from "@/components/collections/CollectionFilters";
import { OperationRowActions } from "@/components/vault/OperationRowActions";
import { TrustGlyph } from "@/components/design";
import { operationWorkflowLabels, type OperationCollectionRow as Row, type OperationFilters } from "@/lib/vault/operationsRows";

const label=(value:string)=>value.replace(/_/g," ");
const workflow=(row:Row)=>operationWorkflowLabels[row.workflow]||label(row.workflow);
const safe=(n:number)=>Number.isFinite(n)?n:0;
const count=(n:number,one:string,many=one+"s")=>`${safe(n)} ${safe(n)===1?one:many}`;
/** "1898 to ?" reads as unfinished; say "unknown" in plain words. */
export const lifespanText=(value:string)=>{const v=value.trim();return !v||/^\?\s*to\s*\?$/.test(v)?"Dates unknown":v.replace(/\?/g,"unknown");};
/** The first step leads; the rest wait one click away so rows stay short and differences show. */
function NextActions({items}:{items:string[]}){if(!items.length)return <>Queue is clear for this row.</>;const [first,...rest]=items;return <><p>{first}</p>{rest.length>0&&<details className="mt-1"><summary className="inline-flex min-h-11 cursor-pointer items-center text-xs text-primary">{rest.length} more {rest.length===1?"step":"steps"}</summary><ul className="space-y-2 pb-1">{rest.map(x=><li key={x}>{x}</li>)}</ul></details>}</>;}
/** Missing work is pencilled in, never shouted in amber. */
function MissingList({items}:{items:string[]}){return items.length?<ul className="space-y-1 text-pencil">{items.map(x=><li key={x} className="flex items-center gap-1.5"><TrustGlyph status="unsourced" className="size-3.5"/><span className="capitalize">{label(x)}</span></li>)}</ul>:<span className="inline-flex items-center gap-1.5 text-foreground"><TrustGlyph status="sourced" className="size-3.5"/>None critical</span>;}
function Evidence({row:r}:{row:Row}) {
 return <span className="block space-y-0.5 text-xs leading-5">{[count(r.sources,"source"),count(r.memories,"memory","memories"),count(r.documents,"document"),`${r.context} context`,count(r.stories,"story","stories")].map(fact=><span key={fact} className="block whitespace-nowrap">{fact}</span>)}</span>;
}
/** List and grid rows preview the first next action, only while the Next action column is chosen. The table shows the column itself. */
export function NextPreview({row,visible}:{row:Pick<Row,"nextActions">;visible:string[]}){return visible.includes("next")&&row.nextActions[0]?<p className="operation-details mt-1 text-sm leading-6 text-muted-foreground"><span className="font-medium text-foreground">Next:</span> {row.nextActions[0]}</p>:null;}
const columns:CollectionColumn<Row>[]=[
 {key:"next",label:"Next action",width:200,compactRender:()=>null,render:r=><NextActions items={r.nextActions}/>},
 {key:"type",label:"Type",width:128,compactRender:()=>null,render:r=><><span className={r.rowType==="provisional"?"border-b border-dashed border-pencil-stroke text-pencil":""}>{r.rowType==="person"?"Canonical person":"Provisional relative"}</span><span className="mt-1 block text-xs text-muted-foreground">{label(r.badge)}</span></>,sortValue:r=>r.rowType},
 {key:"places",label:"Places",width:96,compactRender:()=>null,render:r=>r.places.join(" · ")||"No known places",sortValue:r=>r.places.join(" ")},
 {key:"coverage",label:"Coverage",width:108,compactRender:()=>null,render:r=><span className="figure">{safe(r.coverage)}%{r.stale>0&&<span className="mt-1 block whitespace-nowrap text-xs text-pencil">{count(r.stale,"stale check")}</span>}</span>,sortValue:r=>r.coverage},
 {key:"evidence",label:"Evidence",width:108,compactRender:()=>null,render:r=><Evidence row={r}/>,sortValue:r=>r.sources},
 {key:"workflow",label:"Story state",width:124,compactRender:()=>null,render:workflow,sortValue:workflow},
 {key:"missing",label:"Missing checks",width:150,compactRender:()=>null,render:r=><MissingList items={r.missing}/>,sortValue:r=>r.missing.length},
];
const checkOptions=["identity_review","biography","timeline","birth_record","death_record","census","church_records"].map(value=>({value,label:label(value)}));
export function OperationsCollection({rows,filters,preferenceKey,loadMoreHref,readonlyPreview=false,isGuest=false}:{rows:Row[];filters:OperationFilters;preferenceKey:string;loadMoreHref:string|null;readonlyPreview?:boolean;isGuest?:boolean}) {
 const href=(patch:Partial<OperationFilters>)=>{const q=new URLSearchParams(Object.entries({...filters,...patch}).filter(([,v])=>v));return `/app/operations${q.size?`?${q}`:""}`;};
 const {q,...values}=filters;
 const hasActiveFilters=Boolean(q||filters.type||filters.storyStatus||filters.storyWorkflow||filters.staleOnly||filters.missingCheck);
 return <CollectionWorkspace rows={rows} columns={columns} rowKey={r=>`${r.rowType}:${r.id}`} rowTitle={r=>r.name}
  rowHref={r=>r.personIdentifier?`/app/people/${encodeURIComponent(r.personIdentifier)}`:r.anchor?`/app/people/${encodeURIComponent(r.anchor)}`:null}
  renderIdentity={r=><><strong className="font-medium">{r.name}</strong><p className="mt-1 text-xs text-muted-foreground">{lifespanText(r.lifespan)}{r.rowType==="provisional"?" · provisional; opens anchor":""}</p>{r.rowType==="provisional"&&r.anchor&&<p className="mt-1 break-all text-xs text-muted-foreground">Anchor: {r.anchor}</p>}</>}
  renderActions={(r,visible)=><><NextPreview row={r} visible={visible}/><details className="min-w-0"><summary className="flex min-h-11 cursor-pointer items-center text-sm text-primary" aria-label={`Actions for ${r.name}`}>Actions <ChevronDown aria-hidden="true" className="size-4"/></summary><div className="max-w-sm py-2"><OperationRowActions rowType={r.rowType} personIdentifier={r.personIdentifier} provisionalId={r.rowType==="provisional"?r.id:undefined} anchorPersonIdentifier={r.anchor||undefined} displayName={r.name} missingCritical={r.missing} nextActions={r.nextActions} sourceCount={r.sources} memoryCount={r.memories} documentCount={r.documents} contextReportCount={r.context} storyWorkflow={r.workflow} staleChecksCount={r.stale} readonlyPreview={readonlyPreview}/></div></details></>}
  groups={[{key:"workflow",label:"Story workflow",value:workflow,order:(a,b)=>Object.values(operationWorkflowLabels).indexOf(a)-Object.values(operationWorkflowLabels).indexOf(b)},{key:"type",label:"Entry type",value:r=>r.rowType==="person"?"Canonical people":"Provisional relatives"},{key:"stale",label:"Freshness",value:r=>r.stale>0?"Stale checks":"No stale checks"}]}
  defaultGroup="workflow" preferenceKey={preferenceKey} filters={filters} query={q} loadMoreHref={loadMoreHref} noun="research rows" identityLabel="Entry" naturalOrderLabel="Server research order" naturalLabels={{forward:"Server order",reverse:"Reverse server order"}}
  builtInViews={[{label:"All research",href:"/app/operations",active:!hasActiveFilters},{label:"Provisional relatives",href:href({type:"provisional"}),active:filters.type==="provisional"},{label:"Stale checks",href:href({staleOnly:"true"}),active:filters.staleOnly==="true"},{label:"Stories ready to review",href:href({storyWorkflow:"ready_to_review"}),active:filters.storyWorkflow==="ready_to_review"}]}
  builtInHint="Shortcuts add to the filters below and combine; Clear all resets."
  searchControls={<CollectionFilters path="/app/operations" noun="research rows" query={q} queryLabel="Search operations" placeholder="Name, place or relative" values={values} facets={[
   {key:"type",label:"Entry type",options:[{value:"person",label:"Canonical people"},{value:"provisional",label:"Provisional relatives"}]},
   {key:"storyStatus",label:"Saved story",options:[{value:"has_story",label:"Has saved draft/page"},{value:"no_story",label:"No saved draft yet"}]},
   {key:"storyWorkflow",label:"Story readiness",options:Object.entries(operationWorkflowLabels).map(([value,label])=>({value,label}))},
   {key:"missingCheck",label:"Missing check",options:checkOptions},
   {key:"staleOnly",label:"Freshness",options:[{value:"true",label:"Stale checks only"}]},
   {key:"sortBy",kind:"order",defaultLabel:"Default: missing critical",label:"Server sort",options:[{value:"missingCritical",label:"Missing critical"},{value:"completion",label:"Completion"},{value:"lastTouched",label:"Last touched"},{value:"sourceCount",label:"Source count"},{value:"storyReadiness",label:"Draft/publish readiness"},{value:"newestImport",label:"Newest import"}]},
   {key:"sortDirection",kind:"order",defaultLabel:"Default: descending",label:"Server direction",options:[{value:"desc",label:"Descending"},{value:"asc",label:"Ascending"}]},
  ]}/>}
  emptyState={<div className="border-y border-border-subtle py-8"><h2 className="font-display text-xl font-semibold">{hasActiveFilters?"No rows match this filter":isGuest?"This guest vault does not have any people yet":"This vault does not have any people yet"}</h2><p className="mt-2 text-sm text-muted-foreground">{hasActiveFilters?"Widen the search or clear filters to see the rest of this vault.":isGuest?"You are signed out. This browser has a separate guest vault. Sign in to view your account vault, or import a FamilySearch capture package here to start a guest session.":"Import a FamilySearch capture package to populate the queue with people, provisional relatives, research checks, and next actions."}</p></div>}
 />;
}
