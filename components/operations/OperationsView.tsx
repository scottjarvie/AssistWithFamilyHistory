import { SafeLink } from "@/components/layout/SafeLink";
import { CollectionPage } from "@/components/collections/CollectionPage";
import { Button } from "@/components/ui/button";
import { OperationsCollection } from "./OperationsCollection";
import type { OperationCollectionRow, OperationFilters, OperationSummary } from "@/lib/vault/operationsRows";
export type OperationsViewProps = {rows:OperationCollectionRow[];summary:OperationSummary;filters:OperationFilters;preferenceKey:string;loadMoreHref:string|null;handoffHref:string;mode:"user"|"local"|"anonymous";summaryScope?:"vault"|"loaded";exact?:boolean;readonlyPreview?:boolean};
const figure=(value:number)=>Number.isFinite(value)?value.toLocaleString("en-US"):"0";
export function OperationsView({rows,summary,filters,preferenceKey,loadMoreHref,handoffHref,mode,summaryScope="loaded",exact=true,readonlyPreview=false}:OperationsViewProps) {
 return <CollectionPage title="Operations" description="What to research next, person by person.">
  {mode==="anonymous"&&<p className="mb-3 text-sm leading-6 text-muted-foreground">You are signed out, so this is a guest tree kept for this browser. <SafeLink className="inline-flex min-h-11 items-center text-primary underline underline-offset-4" href="/sign-in">Sign in to see your own</SafeLink></p>}
  {mode==="local"&&<p className="mb-3 text-sm text-muted-foreground">Local development vault</p>}
  {!exact&&<p role="status" className="mb-3 text-sm text-muted-foreground">Approximate summary: the vault changed while counting stale checks. Reload for updated totals.</p>}
  <OperationsCollection rows={rows} filters={filters} preferenceKey={preferenceKey} loadMoreHref={loadMoreHref} readonlyPreview={readonlyPreview} isGuest={mode==="anonymous"}/>
  <details className="mt-6 border-t border-border"><summary className="disclosure flex min-h-11 items-center"><h2 className="font-display text-lg font-semibold">Working this queue</h2></summary>
  <dl aria-label={summaryScope==="vault"?"Whole vault research summary":"Loaded research summary"} className={`mb-3 grid grid-cols-2 border-y border-border ${summaryScope==="vault"?"sm:grid-cols-3 xl:grid-cols-6":"sm:grid-cols-5"}`}>{[...(summaryScope==="vault"?[["Vault rows",summary.visibleRows] as const]:[]),["Provisional",summary.provisionalRows] as const,["Missing required",summary.missingRequired] as const,["Missing recommended",summary.missingRecommended] as const,["Stale checks",summary.staleChecks] as const,["Average coverage",`${figure(summary.averageCompletion)}%`] as const].map(([title,value])=><div key={title} className={`min-w-0 border-b border-border-subtle px-3 py-3 ${summaryScope==="vault"?"[&:nth-last-child(-n+2)]:border-b-0 sm:[&:nth-last-child(-n+3)]:border-b-0 xl:border-b-0":"last:col-span-2 last:border-b-0 sm:border-b-0 sm:last:col-span-1"}`}><dt className="text-xs text-muted-foreground">{title}</dt><dd className="mt-1 font-display text-2xl font-semibold">{typeof value==="number"?figure(value):value}</dd>{title==="Average coverage"&&<p className="mt-1 text-[11px] text-muted-foreground">Canonical people only</p>}</div>)}</dl>
   <p className="mb-3 text-sm text-muted-foreground">{summaryScope==="vault"?"These numbers cover everyone, before filters.":"These numbers cover the people loaded so far."}</p>
   <div className="flex flex-wrap items-center gap-2 pb-3"><Button asChild variant="outline" className="min-h-11"><SafeLink href="/app/imports">Import capture package</SafeLink></Button>{readonlyPreview?<Button variant="outline" className="min-h-11" disabled>Export agent handoff</Button>:<Button asChild variant="outline" className="min-h-11"><SafeLink href={handoffHref} target="_blank">Export agent handoff</SafeLink></Button>}<SafeLink href="/app/story-writer" className="inline-flex min-h-11 items-center px-2 text-sm text-primary underline underline-offset-4">Open Story Writer</SafeLink></div>
  </details>
 </CollectionPage>;
}
