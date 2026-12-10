import type { ComponentType, SVGProps } from "react";
import { ArrowRight, BookOpen, ClipboardList, FileText, FileUp, FolderInput, Library, Lock, MapPinned, PlugZap, Search, Users } from "lucide-react";
import { FirstAiSetupCard } from "@/components/ai/FirstAiSetupCard";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import type { FunctionReturnType } from "convex/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArchiveIllustration } from "@/components/design/ArchiveIllustration";
import { AtlasGlyph } from "@/components/design/AtlasGlyph";
import { PedigreeSketch } from "@/components/design/PedigreeSketch";
import { UtcDate } from "@/components/design/UtcDate";
import { FolioTray } from "@/components/design/FolioTray";
import { ATLAS_VIEWS, atlasHref } from "@/components/atlas/atlasViews";
import type { api } from "@/convex/_generated/api";

export type DashboardSummary = FunctionReturnType<typeof api.vaultReads.getDashboardSummary>;
type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const number = (value: number) => value.toLocaleString("en-US");
// Short names that fit a phone-width tile; the full name and summary stay in the link's title.
const atlasShortLabel: Record<string, string> = { pedigree: "Pedigree", fan: "Fan chart", descendancy: "Descent", family: "Family sheet", timeline: "Timeline", map: "Migration", xray: "X-Ray", fanclub: "FAN club", detective: "Detective", place: "Place" };

function lifeYears(person: { birth?: { date?: { year?: number } }; death?: { date?: { year?: number } } }) {
  return `${person.birth?.date?.year || "?"}–${person.death?.date?.year || "?"}`;
}

/** The four stations every record moves through, with the count each one holds. */
function WorkspaceStations({ counts }: { counts?: DashboardSummary["counts"] }) {
  const stations: { title: string; description: string; href: string; Icon: Icon; count?: number; countLabel: string }[] = [
    { title: "Intake", description: "FamilySearch captures and GEDCOM files, kept raw before anything is interpreted", href: "/app/imports", Icon: FolderInput, count: counts?.imports, countLabel: "imports" },
    { title: "Vault", description: "People, places, sources, memories and documents in one research graph", href: "/app/people", Icon: Library, count: counts?.people, countLabel: "people" },
    { title: "Research", description: "Gaps and readiness checks, so a story rests on evidence", href: "/app/operations", Icon: ClipboardList, count: counts?.openTasks, countLabel: "open tasks" },
    { title: "Stories", description: "Drafts you review and publish on purpose, tied to their sources", href: "/app/stories", Icon: BookOpen, count: counts?.stories, countLabel: "stories" },
  ];
  return <section aria-labelledby="workspace-map-title" className="min-w-0">
    <h2 id="workspace-map-title" className="text-2xl font-semibold">Everything in your workspace</h2>
    <ul className="mt-3 grid grid-cols-2 gap-3">{stations.map(({ title, description, href, Icon, count, countLabel }) => <li key={title} className="min-w-0">
      <Link href={href} className="group flex h-full min-h-11 flex-col rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/30 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:p-4">
        <span className="flex items-center gap-2">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-primary"><Icon aria-hidden="true" className="size-4" /></span>
          <span className="min-w-0 flex-1 font-semibold">{title}</span>
          {count !== undefined && <span className="font-mono text-sm tabular-nums text-muted-foreground" aria-label={`${number(count)} ${countLabel}`}>{number(count)}</span>}
        </span>
        <span className="mt-2 text-sm leading-5 text-muted-foreground">{description}</span>
        <ArrowRight aria-hidden="true" className="mt-auto size-4 self-end pt-0 text-primary opacity-70 transition-opacity group-hover:opacity-100" />
      </Link>
    </li>)}</ul>
  </section>;
}

/** Ten line drawings, one per Visual Atlas view, each opening that view. */
function AtlasLauncher() {
  return <ul className="grid grid-cols-5 gap-1.5 px-4 pb-4">
    {ATLAS_VIEWS.map(view => <li key={view.id} className="min-w-0">
      <Link href={atlasHref(view.id)} title={`${view.label}: ${view.summary}`} aria-label={view.label} className="flex min-h-16 flex-col items-center justify-start gap-1 rounded-md border border-transparent px-0.5 py-2 text-center text-muted-foreground transition-colors hover:border-border hover:bg-muted/50 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
        <AtlasGlyph view={view.id} className="h-6 w-9 shrink-0" />
        <span aria-hidden="true" className="line-clamp-2 text-[11px] leading-tight text-foreground">{atlasShortLabel[view.id] ?? view.label}</span>
      </Link>
    </li>)}
  </ul>;
}

/** A desk of evidence-first trays, backed only by the existing dashboard summary. */
export function DashboardView({ summary, showFirstAiSetup = false }: { summary: DashboardSummary; showFirstAiSetup?: boolean }) {
  const isEmptyWorkspace = summary.firstStartEligible;
  const priorities = summary.operationsHighlights;
  const { counts } = summary;
  const ledger: { label: string; value: number; href: string; Icon: Icon }[] = [
    { label: "People", value: counts.people, href: "/app/people", Icon: Users },
    { label: "Places", value: counts.places, href: "/app/places", Icon: MapPinned },
    { label: "Documents", value: counts.documents, href: "/app/people", Icon: FileText },
    { label: "Open tasks", value: counts.openTasks, href: "/app/research", Icon: ClipboardList },
    { label: "Stories", value: counts.stories, href: "/app/stories", Icon: BookOpen },
    { label: "Imports", value: counts.imports, href: "/app/imports", Icon: FileUp },
  ];

  if (isEmptyWorkspace) {
    const waysIn: { title: string; description: string; href: string; Icon: Icon }[] = [
      { title: "Connect your AI", description: "One MCP connection lets your AI read and save to this vault", href: "/app/settings/ai", Icon: PlugZap },
      { title: "Import a GEDCOM or FamilySearch capture", description: "Bring in a tree file or a reviewed capture; the original stays preserved", href: "/app/imports", Icon: FileUp },
      { title: "Start with two people", description: "Name two people and how they belong together; evidence grows around them", href: "/app/people/new", Icon: Users },
    ];
    return <div className="min-w-0 px-4 pb-8 pt-6 sm:p-8">
      <section className="grid min-w-0 gap-6 rounded-xl border border-border bg-card p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] lg:items-center">
        <div className="min-w-0">
          <h1 className="max-w-3xl text-4xl font-semibold leading-[1.05] sm:text-5xl lg:text-6xl">Begin with someone you know. Build the evidence from there.</h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground">Your workspace is empty and private. Start with two people and one known connection. Sources, dates, places and stories can grow around them when you are ready.</p>
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1">
            <Button asChild className="min-h-11"><Link href="/app/people/new">Add your first connection <ArrowRight aria-hidden="true" className="size-4" /></Link></Button>
            <Link href="/app/imports" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">Or bring in a capture you have reviewed</Link>
          </div>
          <p className="mt-5 flex max-w-2xl gap-2 text-sm leading-6 text-muted-foreground"><Lock aria-hidden="true" className="mt-1 size-4 shrink-0" />Nothing is imported, researched, or published automatically. You choose what enters this family workspace and what may leave it.</p>
        </div>
        <PedigreeSketch className="mx-auto w-full max-w-xs text-foreground lg:max-w-none" />
      </section>

      <section aria-labelledby="ways-in-title" className="mt-8">
        <h2 id="ways-in-title" className="text-2xl font-semibold">Three ways in</h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-3">{waysIn.map(({ title, description, href, Icon }) => <li key={href} className="min-w-0">
          <Link href={href} className="group flex h-full min-h-11 items-start gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/30 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-primary"><Icon aria-hidden="true" className="size-4" /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold leading-snug">{title}</span><span className="mt-1 block text-sm leading-5 text-muted-foreground">{description}</span></span>
            <ArrowRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary opacity-70 transition-opacity group-hover:opacity-100" />
          </Link>
        </li>)}</ul>
      </section>

      {showFirstAiSetup && <FirstAiSetupCard />}

      <div className="mt-8 grid min-w-0 gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <WorkspaceStations />
        <section aria-labelledby="atlas-preview-title" className="min-w-0 rounded-lg border border-border bg-card">
          <div className="p-4 pb-2"><h2 id="atlas-preview-title" className="text-2xl font-semibold">Visual Atlas</h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">Ten ways to see your family fill in as people, places and sources arrive</p></div>
          <AtlasLauncher />
          <Link href="/app/atlas" className="folio-tray-footer">Preview the Visual Atlas<span aria-hidden="true"> →</span></Link>
        </section>
      </div>
    </div>;
  }

  return <div className="min-w-0 px-4 pb-8 pt-6 sm:p-8">
    <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
      <div className="min-w-0">
        <h1 className="text-4xl font-semibold leading-tight sm:text-5xl">Your family workspace</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Pick up a person, work a research gap, or move a finished draft into Story Studio.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild className="min-h-11"><Link href="/app/people"><Search aria-hidden="true" className="size-4" />Find a person</Link></Button>
        <Button asChild variant="outline" className="min-h-11"><Link href="/app/operations">Work Research Queue</Link></Button>
        <Button asChild variant="outline" className="min-h-11"><Link href="/app/stories">Open Story Studio</Link></Button>
      </div>
    </header>

    <nav aria-label="Vault at a glance" className="mt-6">
      <ul className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-6">{ledger.map(({ label, value, href, Icon }) => <li key={label} className="min-w-0 bg-card">
        <Link href={href} className="flex min-h-11 flex-col gap-1 px-3 py-3 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-4">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{label}</span></span>
          <span className="text-2xl font-medium leading-none tabular-nums sm:text-3xl">{number(value)}</span>
        </Link>
      </li>)}</ul>
    </nav>

    <div className="research-desk mt-8 grid gap-8 lg:grid-cols-3">
      <FolioTray id="recent-people-title" title="Recently touched" summary="Pick up where you left off. People and the evidence around them." href="/app/people" linkLabel="All people" className="lg:col-span-2">
        {summary.recentPeople.length ? <ul className="divide-y divide-border">
          {summary.recentPeople.map((person) => <li key={String(person._id)}>
            <Link href={`/app/people/${person.routeId}`} className="group flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary">
              <ArchiveIllustration className="h-10 w-10 shrink-0 rounded-md bg-muted text-primary" />
              <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                <p className="font-medium">{person.displayName}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"><span className="font-mono text-xs tabular-nums">{lifeYears(person)}</span><span className="capitalize">{person.researchStatus.replace(/_/g, " ")}</span></p>
              </div>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-primary opacity-60 transition-opacity group-hover:opacity-100" />
            </Link>
          </li>)}
        </ul> : <p className="px-4 pb-5 text-sm text-muted-foreground">No people yet. <Link href="/app/people/new" className="text-primary underline">Add a person</Link> or bring in a capture from Imports.</p>}
      </FolioTray>

      <FolioTray id="research-tray-title" title="Research priorities" summary={summary.priorityScope} href="/app/operations" linkLabel="Research Queue">
        {priorities.length ? <ul className="divide-y divide-border">{priorities.map(person => <li key={String(person._id)}><Link href={`/app/people/${person.routeId}`} className="flex min-h-11 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50"><span className="min-w-0 flex-1 break-words font-medium">{person.displayName}</span><span className="shrink-0 rounded-md bg-muted px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground" aria-label={`Assigned priority ${person.researchPriority}`}>P{person.researchPriority}</span></Link></li>)}</ul> : <p className="px-4 pb-4 text-sm text-muted-foreground">No assigned person priorities yet.</p>}
        <p className="px-4 pt-3 text-xs text-muted-foreground">Up to five most recently updated open tasks</p>
        <ul className="divide-y divide-border">{summary.waitingTasks.map(task=><li key={String(task._id)} className="flex flex-wrap items-baseline gap-x-2 px-4 py-3 text-sm"><Link className="min-w-0 text-primary underline underline-offset-4 [overflow-wrap:anywhere]" href={task.person?`/app/people/${task.person.routeId}`:"/app/research"}>{task.title}</Link><span className="text-xs capitalize text-muted-foreground">{task.status.replace(/_/g," ")}</span></li>)}</ul>
        <Link href="/app/research" className="mx-4 mb-4 inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">Open tasks and research log</Link>
        {counts.provisionalRelatives > 0 && <p className="mx-4 mb-4 border-l-2 border-annotation pl-3 text-sm text-annotation">{counts.provisionalRelatives} provisional relatives await review in Research Queue. Connections remain provisional until reviewed.</p>}
      </FolioTray>

      <FolioTray id="recent-imports-title" title="Recent imports" summary="Latest FamilySearch captures merged into the vault." className="lg:col-span-2" href="/app/imports" linkLabel="Imports workspace">
        {summary.recentImports.length ? <ul className="divide-y divide-border">{summary.recentImports.map((run) => <li key={String(run._id)}>
          <Link href={run.personRouteId ? `/app/people/${run.personRouteId}` : "/app/imports"} className="flex items-start justify-between gap-2 px-4 py-3 transition-colors hover:bg-muted/50">
            <div className="min-w-0 break-words [overflow-wrap:anywhere]"><p className="font-medium">{run.personName}</p><p className="mt-1 text-sm text-muted-foreground">{run.pageTypes.join(" + ")} import · <UtcDate value={run.importedAt} withTime/></p></div>
            <Badge variant={run.mergeStatus === "partial" ? "destructive" : "secondary"}>{run.mergeStatus}</Badge>
          </Link>
        </li>)}</ul> : <p className="px-4 pb-4 text-sm text-muted-foreground">{counts.imports ? "No recent imports to show." : "No imports yet."} Start with a reviewed FamilySearch capture in the Imports workspace.</p>}
      </FolioTray>

      <FolioTray id="atlas-tray-title" title="Visual Atlas" summary="Ten ways to see the family you have recorded." href="/app/atlas" linkLabel="Open the Visual Atlas">
        <AtlasLauncher />
      </FolioTray>

      <div className="min-w-0 lg:col-span-2"><WorkspaceStations counts={counts} />
        <p className="mt-3 flex flex-wrap gap-x-4 text-sm">
          <Link href="/app/story-writer" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Choose a person for Story Writer</Link>
          <Link href="/app/places" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">Explore places</Link>
        </p>
      </div>

      <FolioTray id="ai-tray-title" title="With your AI" href="/app/queue" linkLabel="Open your Queue">
        <p className="px-4 pb-3 text-sm leading-6 text-muted-foreground"><strong className="font-medium text-foreground">AI context packs.</strong> Every person page can export a Markdown or JSON context pack built from sources, memories, places, relationships and open research gaps. The staged AI analysis flow stays available inside each person.</p>
        <p className="px-4 pb-4 text-sm text-muted-foreground">Your Queue keeps the handoff visible. <Link href="/app/settings/ai" className="text-primary underline underline-offset-4">Inspect AI connections and permissions</Link>.</p>
      </FolioTray>
    </div>
  </div>;
}
