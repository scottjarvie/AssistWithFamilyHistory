import { PersonHistory } from "@/components/vault/PersonHistory";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import type { FunctionReturnType } from "convex/server";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { ArchiveIllustration } from "@/components/design/ArchiveIllustration";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { api } from "@/convex/_generated/api";

type PersonWorkspace = NonNullable<FunctionReturnType<typeof api.vaultReads.getPersonWorkspace>>;
const plural = (count:number,one:string,many:string) => `${count} ${count===1?one:many}`;

/** The identity dossier is server-rendered. Canonical details are not represented as proven source claims. */
export function PersonHeader({person,stats,operations,routeId,researchTaskCount=0,evidence={},connections=[],showHistory=false,includeProposedAtlas=false}:{
  person:PersonWorkspace["person"];stats:PersonWorkspace["stats"];operations:Pick<PersonWorkspace["operations"],"completionPercent"|"requiredMissingCount"|"recommendedMissingCount"|"staleChecksCount">;routeId:string;showHistory?:boolean;includeProposedAtlas?:boolean;researchTaskCount?:number;evidence?:Record<string,{count:number;conflict:boolean;target:string}>;connections?:{id:string;name:string;label:string;href:string}[];
}) {
  const critical=operations.requiredMissingCount;
  const numbers=[
    ["Imports",stats.imports,"record-stream-imports"],["Context",stats.contextReports,"record-context"],["Research tasks",researchTaskCount,"record-section-research"],
  ] as const;
  return <>
    <SafeLink href="/app/people" className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="m7 3-5 5 5 5 M2 8h12"/></svg>Back to People</SafeLink>
    <section className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start gap-3"><ArchiveIllustration className="h-16 w-16 shrink-0 rounded bg-muted text-primary"/><div className="min-w-0"><h1 className="text-3xl font-semibold leading-tight [overflow-wrap:anywhere]">{person.displayName}</h1><p className="figure mt-2 text-sm text-muted-foreground">{lifespan(person.birth?.date?.original, person.death?.date?.original, !person.livingStatusUnknown && person.living)}<span aria-hidden="true"> · </span>{person.fsId || "Research subject"} · {person.livingStatusUnknown ? "Living status unknown" : person.living ? "Living" : "Deceased"}</p></div>{showHistory && <div className="ml-auto"><PersonHistory key={person._id} personId={person._id} /></div>}</div>
      {person.creationProvenance?.evidenceStatus === "unsourced" && <Badge variant="outline" className="mt-3 border-annotation/40 bg-annotation-surface text-annotation">Starting statement · needs a source</Badge>}
      <dl className="mt-4 grid grid-cols-2 gap-3 border-y border-border py-3 text-sm">
        <div><dt className="text-xs text-muted-foreground">Birth</dt><dd className="mt-1 font-medium">{person.birth?.date?.original || "Unknown birth"}</dd>{person.birth?.place?.original && <dd className="mt-1 text-muted-foreground">{person.birth.place.original}</dd>}{evidence.birth?.count ? <dd><SafeAnchor href={`#${evidence.birth.target}`} className={`inline-flex min-h-11 items-center text-xs underline ${evidence.birth.conflict?"text-annotation":"text-primary"}`}>{evidence.birth.conflict?"Conflict to review":"Source candidates"} · <span className="figure">{evidence.birth.count}</span></SafeAnchor></dd>:<dd className="mt-1 text-xs text-muted-foreground">No source candidate</dd>}</div>
        <div><dt className="text-xs text-muted-foreground">Death</dt><dd className="mt-1 font-medium">{person.death?.date?.original || "Unknown death"}</dd>{person.death?.place?.original && <dd className="mt-1 text-muted-foreground">{person.death.place.original}</dd>}{evidence.death?.count ? <dd><SafeAnchor href={`#${evidence.death.target}`} className={`inline-flex min-h-11 items-center text-xs underline ${evidence.death.conflict?"text-annotation":"text-primary"}`}>{evidence.death.conflict?"Conflict to review":"Source candidates"} · <span className="figure">{evidence.death.count}</span></SafeAnchor></dd>:<dd className="mt-1 text-xs text-muted-foreground">No source candidate</dd>}</div>
      </dl>
      {Object.values(evidence).some(value=>value.count>0)&&<SafeAnchor href="#record-section-sources" className="inline-flex min-h-11 items-center text-xs text-primary underline">Compare source-backed candidates</SafeAnchor>}
      <p className="mt-2 text-xs leading-5 text-muted-foreground">Operations status is the auto-inferred research view for this person.</p><div className="mt-1"><p className="text-base font-semibold">{operations.completionPercent}% research coverage</p><p className={`mt-1 text-sm ${critical?"text-annotation":"text-evidence"}`}>{critical?`${plural(critical,"critical gap","critical gaps")} to close`:"No critical gaps"}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{plural(operations.recommendedMissingCount,"recommended gap","recommended gaps")} · {plural(operations.staleChecksCount,"stale check","stale checks")}</p></div>
      <p className="mt-3 text-xs leading-5 text-muted-foreground">Recorded imports, context and follow-up work.</p><dl className="mt-2 grid grid-cols-2 gap-x-4">{numbers.map(([label,count,section])=><div key={label} className="border-t border-border"><dt className="sr-only">{label}</dt><dd><SafeAnchor href={`#${section}`} className="flex min-h-11 items-center justify-between gap-2 text-xs text-primary"><span>{label}</span><span className="font-mono">{count}</span></SafeAnchor></dd></div>)}</dl>
      {connections.length>0&&<section className="mt-3 border-t border-border pt-3"><h2 className="font-sans text-sm font-semibold">Connections</h2>{connections.map(connection=><SafeLink key={connection.id} href={connection.href} className="flex min-h-11 items-center justify-between gap-2 text-sm text-primary"><span>{connection.name}</span><span className="text-xs text-muted-foreground">{connection.label}</span></SafeLink>)}</section>}
      {person.creationProvenance?.method === "manual_first_start" && <p className="mt-3 border-l-2 border-annotation pl-3 text-sm leading-6 text-muted-foreground">Added privately by you as part of the first family connection. It is not treated as sourced evidence until a source is linked and reviewed.</p>}
      <VisualizationLaunchBar
        context="person"
        variant="compact"
        personId={String(person._id)}
        personName={person.displayName}
        includeProposed={includeProposedAtlas}
      />
      <div className="mt-4 flex flex-wrap gap-2"><Button asChild className="min-h-11"><SafeLink href={`/app/people/${routeId}/ai`}>Run AI analysis</SafeLink></Button><p className="w-full pt-1 text-xs text-muted-foreground">Context pack:</p><Button asChild variant="outline" size="sm" className="min-h-11 text-xs"><SafeAnchor href={`/api/people/${routeId}/context-pack?format=markdown`}>Download context pack</SafeAnchor></Button><Button asChild variant="outline" size="sm" className="min-h-11 text-xs"><SafeAnchor href={`/api/people/${routeId}/context-pack`}>Structured JSON</SafeAnchor></Button></div>
    </section>
  </>;
}

/** "1852–1921" from free-text dates; unknown ends stay as "?" so the span still reads at a glance. */
function lifespan(birth?: string, death?: string, living?: boolean) {
  const year = (value?: string) => value?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[1];
  const start = year(birth) ?? "?";
  const end = living ? "living" : year(death) ?? "?";
  return `${start}–${end}`;
}
