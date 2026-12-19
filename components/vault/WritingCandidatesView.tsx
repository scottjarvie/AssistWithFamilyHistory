"use client";
import type {ReactNode} from "react";
import { ChevronRight } from "lucide-react";
import { CollectionPage } from "@/components/collections/CollectionPage";
import { CollectionWorkspace, type CollectionColumn } from "@/components/collections/CollectionWorkspace";
import type { WritingCandidateRow } from "@/lib/vault/collectionRows";
const columns:CollectionColumn<WritingCandidateRow>[]=[
 {key:"name",label:"Name",sortOnly:true,render:r=>r.name,sortValue:r=>r.name},
 {key:"workflow",label:"Workflow",render:r=>r.workflow.replace(/_/g," "),sortValue:r=>r.workflow},
 ...(["sources","context","ready"] as const).map(key=>({key,label:key==="sources"?"Sources":key==="context"?"Context reports":"Ready",numeric:true,compactLabel:(r:WritingCandidateRow)=>key==="ready"?"ready":key==="context"?(r[key]===1?"context report":"context reports"):(r[key]===1?"source":"sources"),render:(r:WritingCandidateRow)=>key==="ready"?`${r[key]}%`:r[key],sortValue:(r:WritingCandidateRow)=>r[key]})),
];
export function WritingCandidatesView({people,preferenceKey,loadMore,searchForm,query,more,pending}:{searchForm?:ReactNode;query?:string;more?:boolean;pending?:boolean;people:WritingCandidateRow[];preferenceKey:string;loadMore?:ReactNode}) {
 return <CollectionPage title="Story Writer" eyebrow="Derived outputs" description="Choose a person with enough evidence, places, and memories to draft a story from the context pack.">
  <CollectionWorkspace rows={people} countScope={{singular:"person",matching:Boolean(query),loaded:true,more:more && !people.length,busy:pending}} columns={columns} preferenceKey={preferenceKey} filters={{}} noun="people" identityLabel="Person" primaryColumn="ready" naturalOrderLabel="Readiness order" naturalLabels={{forward:"Showing most ready first ↓",reverse:"Showing least ready first ↑"}} loadMoreHref={null}
   groups={[{key:"workflow",label:"Workflow",value:r=>r.workflow.replace(/_/g," ")}]} rowKey={r=>r.id} rowTitle={r=>r.name} rowHref={r=>`/app/people/${r.routeId}/story-writer`} renderIdentity={r=><><span className="block font-semibold">{r.name}</span><span className="block text-sm text-muted-foreground">{r.lifespan}</span><span className="mt-1 block text-sm">Open Story Writer →</span></>}
   searchControls={<div className="mb-3 max-w-3xl text-sm leading-6 text-muted-foreground">{searchForm}<p>Choose a person to open their private writing session. The most ready people load first.</p>
    <details className="group"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium text-foreground [&::-webkit-details-marker]:hidden"><ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"/>How readiness order relates to Ready&nbsp;%</summary>
    <p className="pb-2">Readiness order gives each person a score: 100 when all their required research checks are done, otherwise their Ready&nbsp;%, plus a boost if they already have a story or a context report. That is why Ready&nbsp;% is not always in order here. To order by the percentage alone, open Options and sort by Ready.</p></details></div>}
   emptyState={query ? <p role="status">No candidates match that name. Try part of a name or clear the search.</p> : <p className="rounded-lg border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">Import a FamilySearch capture first so Story Writer has a person context pack to work from.</p>}/>
  {loadMore}
 </CollectionPage>;
}
