import { PersonHistory } from "@/components/vault/PersonHistory";
import type { FunctionReturnType } from "convex/server";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { SectionGlyph } from "@/components/design/SectionGlyph";
import { IconTip } from "@/components/design/IconTip";
import { AtlasGlyph } from "@/components/design/AtlasGlyph";
import { Badge } from "@/components/ui/badge";
import { PRIMARY_ATLAS_VIEWS, atlasHref } from "@/components/atlas/atlasViews";
import type { api } from "@/convex/_generated/api";

type PersonWorkspace = NonNullable<FunctionReturnType<typeof api.vaultReads.getPersonWorkspace>>;
type Evidence = { count: number; conflict: boolean; target: string };
type Connection = { id: string; name: string; label: string; href: string };
const plural = (count:number,one:string,many:string) => `${count} ${count===1?one:many}`;
const initials = (name:string) => name.split(/\s+/).filter(Boolean).filter((_,index,all)=>index===0||index===all.length-1).map(part=>part[0]!.toUpperCase()).join("") || "?";
const CONNECTIONS_SHOWN = 4;

/** Short labels under the Atlas buttons; the full name rides in the tooltip and accessible name.
 * The row follows PRIMARY_ATLAS_VIEWS, so new primary views (heat map, origins, coverage) appear here
 * without layout changes; a view without a short label falls back to its full label. */
const ATLAS_SHORT: Record<string,string> = { pedigree:"Pedigree", fan:"Fan", descendancy:"Descend.", family:"Family", timeline:"Timeline", map:"Map" };

function VitalFact({label,kind,date,place,evidence}:{label:string;kind:"birth"|"death";date?:string;place?:string;evidence?:Evidence}) {
  const count=evidence?.count??0;
  const tip=count?`${evidence!.conflict?"Conflicting claims":"Source candidates"} for ${kind}: ${count}. Open to compare.`:`No source candidate for ${kind} yet`;
  return <div className="min-w-0 rounded-md border border-border bg-background/60 p-2.5">
    <dt className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{label}</span>
      {count ? <IconTip tip={tip} align="end"><SafeAnchor href={`#${evidence!.target}`} aria-label={tip} className={`-my-2 -mr-1.5 inline-flex min-h-11 min-w-11 items-center justify-end gap-1 rounded px-1.5 font-mono text-xs ${evidence!.conflict?"text-annotation":"text-primary"}`}><SectionGlyph kind={evidence!.conflict?"review":"sources"} className="h-3.5 w-3.5"/>{count}</SafeAnchor></IconTip>
        : <span className="font-mono text-[11px] text-muted-foreground/80" title={tip}>no source</span>}
    </dt>
    <dd className="mt-0.5 text-sm font-semibold leading-5">{date || (kind==="birth"?"Unknown birth":"Unknown death")}</dd>
    {place && <dd className="mt-0.5 text-xs leading-4 text-muted-foreground">{place}</dd>}
  </div>;
}

/** The identity dossier is server-rendered. Canonical details are not represented as proven source claims. */
export function PersonHeader({person,stats,operations,routeId,researchTaskCount=0,evidence={},connections=[],showHistory=false}:{
  person:PersonWorkspace["person"];stats:PersonWorkspace["stats"];operations:Pick<PersonWorkspace["operations"],"completionPercent"|"requiredMissingCount"|"recommendedMissingCount"|"staleChecksCount">;routeId:string;showHistory?:boolean;researchTaskCount?:number;evidence?:Record<string,Evidence>;connections?:Connection[];
}) {
  const critical=operations.requiredMissingCount;
  const coverage=Math.max(0,Math.min(100,Math.round(operations.completionPercent)));
  const status=person.livingStatusUnknown ? "Living status unknown" : person.living ? "Living" : "Deceased";
  const counters=[
    {label:"Imports",tip:"Recorded imports",count:stats.imports,href:"#record-stream-imports",glyph:"imports"},
    {label:"Context",tip:"Context reports",count:stats.contextReports,href:"#record-context",glyph:"context"},
    {label:"Tasks",tip:"Open research tasks",count:researchTaskCount,href:"#record-section-research",glyph:"research"},
  ];
  const atlasPerson=String(person._id);
  const shownConnections=connections.slice(0,CONNECTIONS_SHOWN), moreConnections=connections.slice(CONNECTIONS_SHOWN);
  const connectionLink=(connection:Connection)=><li key={connection.id}><SafeLink href={connection.href} className="flex min-h-11 items-center gap-2.5 rounded-md px-1.5 hover:bg-muted"><span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-secondary font-mono text-[11px] text-secondary-foreground">{initials(connection.name)}</span><span className="min-w-0 flex-1 truncate text-sm text-primary">{connection.name}</span><span className="shrink-0 text-[11px] text-muted-foreground">{connection.label}</span></SafeLink></li>;

  return <>
    <div className="mb-2 flex items-center justify-between gap-2">
      <SafeLink href="/app/people" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="m7 3-5 5 5 5 M2 8h12"/></svg>People</SafeLink>
      {showHistory && <PersonHistory key={person._id} personId={person._id} />}
    </div>
    <section aria-label="Person summary" className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-secondary font-serif text-lg text-secondary-foreground">{initials(person.displayName)}</span>
        <div className="min-w-0">
          <p className="font-mono text-[11px] text-annotation">Person dossier</p>
          <h1 className="text-2xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-3xl">{person.displayName}</h1>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
        {person.fsId && <span className="rounded-full border border-border px-2 py-0.5 font-mono text-muted-foreground" title="FamilySearch person ID">{person.fsId}</span>}
        <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">{status}</span>
        {person.creationProvenance?.evidenceStatus === "unsourced" && <Badge variant="outline" className="border-annotation/40 bg-annotation-surface text-annotation">Starting statement · needs a source</Badge>}
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2">
        <VitalFact label="Born" kind="birth" date={person.birth?.date?.original} place={person.birth?.place?.original} evidence={evidence.birth}/>
        <VitalFact label="Died" kind="death" date={person.death?.date?.original} place={person.death?.place?.original} evidence={evidence.death}/>
      </dl>

      <details className="group mt-3 rounded-md border border-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 px-2.5 py-2 [&::-webkit-details-marker]:hidden">
          <SectionGlyph kind="coverage" className="shrink-0 text-muted-foreground"/>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2 text-sm"><span className="font-semibold">{coverage}% research coverage</span><span className={`shrink-0 text-xs ${critical?"text-annotation":"text-evidence"}`}>{critical?plural(critical,"critical gap","critical gaps"):"No critical gaps"}</span></span>
            <span aria-hidden="true" className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={`block h-full rounded-full ${critical?"bg-annotation":"bg-evidence"}`} style={{width:`${coverage}%`}}/></span>
          </span>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true" className="shrink-0 text-muted-foreground transition-transform group-open:rotate-180"><path d="m4 6 4 4 4-4"/></svg>
        </summary>
        <div className="border-t border-border px-2.5 py-2 text-xs leading-5 text-muted-foreground">
          <p>{plural(operations.recommendedMissingCount,"recommended gap","recommended gaps")} · {plural(operations.staleChecksCount,"stale check","stale checks")}</p>
          <p className="mt-1">Coverage is inferred automatically from the research checks for this person.</p>
          <SafeAnchor href="#record-section-research" className="inline-flex min-h-11 items-center text-primary underline">Review research checks</SafeAnchor>
        </div>
      </details>

      <nav aria-label="Recorded work" className="mt-3 grid grid-cols-3 gap-2">
        {counters.map(counter=><IconTip key={counter.label} tip={`${counter.tip}: ${counter.count}`} className="w-full"><SafeAnchor href={counter.href} aria-label={`${counter.tip}: ${counter.count}`} className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border border-border px-1 text-xs text-primary hover:bg-muted"><SectionGlyph kind={counter.glyph} className="shrink-0"/><span className="truncate lg:hidden">{counter.label}</span><span className="font-mono text-foreground">{counter.count}</span></SafeAnchor></IconTip>)}
      </nav>

      <section aria-labelledby="person-atlas-heading" className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="person-atlas-heading" className="flex items-center gap-1.5 font-sans text-sm font-semibold"><SectionGlyph kind="atlas" className="text-primary"/>See in the Atlas</h2>
          <SafeLink href={atlasHref("pedigree",atlasPerson)} className="inline-flex min-h-11 items-center text-xs text-primary underline">All views</SafeLink>
        </div>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(3.25rem,1fr))] gap-1 lg:grid-cols-3">
          {PRIMARY_ATLAS_VIEWS.map((view,index)=><li key={view.id}><IconTip tip={`${view.label}: ${view.summary}`} align={index===0?"start":index===PRIMARY_ATLAS_VIEWS.length-1?"end":"center"} className="w-full"><SafeLink href={atlasHref(view.id,atlasPerson)} aria-label={`${view.label} for ${person.displayName}`} className="flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-md border border-border bg-background/60 text-primary hover:bg-muted"><AtlasGlyph view={view.id} className="h-5 w-7"/><span className="whitespace-nowrap text-[10px] leading-3 text-muted-foreground">{ATLAS_SHORT[view.id] ?? view.label}</span></SafeLink></IconTip></li>)}
        </ul>
      </section>

      {connections.length>0&&<section aria-labelledby="person-connections-heading" className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="person-connections-heading" className="flex items-center gap-1.5 font-sans text-sm font-semibold"><SectionGlyph kind="relationships" className="text-primary"/>Connections <span className="font-mono text-xs font-normal text-muted-foreground">{connections.length}</span></h2>
          <SafeAnchor href="#record-section-relationships" className="inline-flex min-h-11 items-center text-xs text-primary underline">Relationships</SafeAnchor>
        </div>
        <ul>{shownConnections.map(connectionLink)}</ul>
        {moreConnections.length>0&&<details className="group/more"><summary className="flex min-h-11 cursor-pointer list-none items-center px-1.5 text-xs text-primary underline [&::-webkit-details-marker]:hidden"><span className="group-open/more:hidden">Show {moreConnections.length} more</span><span className="hidden group-open/more:inline">Show fewer</span></summary><ul>{moreConnections.map(connectionLink)}</ul></details>}
      </section>}

      {person.creationProvenance?.method === "manual_first_start" && <p className="mt-3 border-l-2 border-annotation pl-3 text-sm leading-6 text-muted-foreground">Added privately by you as part of the first family connection. It is not treated as sourced evidence until a source is linked and reviewed.</p>}

      <div className="mt-4 flex items-stretch gap-2">
        <SafeLink href={`/app/people/${routeId}/ai`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"><SectionGlyph kind="ai"/>Run AI Analysis</SafeLink>
        <IconTip tip="Download context pack (Markdown)" align="end"><SafeAnchor href={`/api/people/${routeId}/context-pack?format=markdown`} aria-label="Download context pack (Markdown)" className="grid min-h-11 min-w-11 place-items-center rounded-md border border-border text-primary hover:bg-muted"><SectionGlyph kind="download"/></SafeAnchor></IconTip>
        <IconTip tip="Context pack as structured JSON" align="end"><SafeAnchor href={`/api/people/${routeId}/context-pack`} aria-label="Context pack as structured JSON" className="grid min-h-11 min-w-11 place-items-center rounded-md border border-border text-primary hover:bg-muted"><SectionGlyph kind="json"/></SafeAnchor></IconTip>
      </div>
    </section>
  </>;
}
