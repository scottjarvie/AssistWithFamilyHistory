import type { ReactNode } from "react";
import { FirstAiSetupCard } from "@/components/ai/FirstAiSetupCard";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import type { FunctionReturnType } from "convex/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PedigreeSketch } from "@/components/design/PedigreeSketch";
import { SectionGlyph, type SectionGlyphKind } from "@/components/design/SectionGlyph";
import { FolioIcon } from "@/components/icons/FolioIcon";
import { UtcDate } from "@/components/design/UtcDate";
import type { api } from "@/convex/_generated/api";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import type { CalendarDay } from "@/lib/vault/onThisDay";
import { DashboardFanHero } from "./DashboardFanHero";
import { OnThisDayCard } from "./OnThisDayCard";

export type DashboardSummary = FunctionReturnType<typeof api.vaultReads.getDashboardSummary>;

const workflowStations = [
  { title: "Intake", description: "Bring in FamilySearch captures and preserve the raw material before it gets interpreted.", href: "/app/imports" },
  { title: "Vault", description: "Organize people, places, events, sources, memories, and documents into one research graph.", href: "/app/people" },
  { title: "Research", description: "Work gaps and readiness checks so a story is built from evidence, not wishful thinking.", href: "/app/operations" },
  { title: "Stories", description: "Review drafts, publish intentionally, and keep the narrative tied to its supporting data.", href: "/app/stories" },
];

export type LedgerFigure = { key: string; label: string; glyph: SectionGlyphKind; value: string; detail: string; href: string };

function figure(value: number | null | undefined, capped = false): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—";
  return `${value.toLocaleString("en-US")}${capped ? "+" : ""}`;
}

/** The six workspace figures. Sources come from the Atlas snapshot; without one the figure shows a dash, never a guess. */
export function dashboardLedger(summary: DashboardSummary, snapshot: AtlasSnapshot | null | undefined): LedgerFigure[] {
  const sources = snapshot ? snapshot.sources.length : null;
  const sourcesCapped = Boolean(snapshot?.limits?.sources?.capped);
  return [
    { key: "people", label: "People", glyph: "people", value: figure(summary.counts.people), detail: "in the vault", href: "/app/people" },
    { key: "places", label: "Places", glyph: "places", value: figure(summary.counts.places), detail: "connected", href: "/app/places" },
    { key: "sources", label: "Sources", glyph: "sources", value: figure(sources, sourcesCapped), detail: "in Evidence X-Ray", href: "/app/atlas?view=xray" },
    { key: "imports", label: "Imports", glyph: "imports", value: figure(summary.counts.imports), detail: "captures stored", href: "/app/imports" },
    { key: "stories", label: "Stories", glyph: "stories", value: figure(summary.counts.stories), detail: "drafts and published", href: "/app/stories" },
    { key: "research", label: "Research", glyph: "research", value: figure(summary.counts.openTasks), detail: "open tasks", href: "/app/research" },
  ];
}

function lifeYears(person: { birth?: { date?: { year?: number } }; death?: { date?: { year?: number } } }) {
  return `${person.birth?.date?.year || "?"}–${person.death?.date?.year || "?"}`;
}

function statusLabel(value: string | null | undefined) {
  return (value ?? "").replace(/_/g, " ").trim();
}

/** A de-boxed studio section: hairline rule, display heading, one count, named way in. */
function StudioSection({ id, title, glyph, count, countLabel, summary, href, linkLabel, className = "", children }: {
  id: string; title: string; glyph: SectionGlyphKind; count?: number; countLabel?: string; summary?: ReactNode;
  href: string; linkLabel: string; className?: string; children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={`min-w-0 border-t border-foreground/20 pt-4 ${className}`}>
      <header className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 id={id} className="flex items-center gap-2 font-display text-2xl font-semibold leading-tight text-foreground">
            <SectionGlyph kind={glyph} className="h-4 w-4 shrink-0 text-muted-foreground" />
            {title}
          </h2>
          {summary ? <p className="mt-1 text-sm leading-6 text-muted-foreground">{summary}</p> : null}
        </div>
        {typeof count === "number" ? (
          <p className="shrink-0 text-right">
            <span className="block font-display text-3xl leading-none tabular-nums text-foreground">{figure(count)}</span>
            {countLabel ? <span className="mt-1 block font-mono text-[11px] text-muted-foreground">{countLabel}</span> : null}
          </p>
        ) : null}
      </header>
      <div className="mt-2 min-w-0">{children}</div>
      <Link href={href} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline-offset-4 hover:underline">
        {linkLabel}<span aria-hidden="true">&nbsp;→</span>
      </Link>
    </section>
  );
}

function EmptyWorkspace({ showFirstAiSetup }: { showFirstAiSetup: boolean }) {
  return (
    <>
      <section aria-labelledby="first-start-title" className="grid gap-8 border-b border-border pb-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center">
        <div className="min-w-0">
          <FolioIcon id="family-history-family-tree" size={56} className="folio-icon-arrive mb-4" />
          <h1 id="first-start-title" className="max-w-3xl font-display text-4xl font-semibold leading-[1.05] text-foreground sm:text-6xl">
            Begin with someone you know. Build the evidence from there.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground">
            Share what you know about a parent or grandparent. A journal, family Bible, letter, personal record, or old photo can give your AI a place to start.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
            <Button asChild className="folio-press min-h-11"><Link href="/app/people/new">Add your first connection <span aria-hidden="true">→</span></Link></Button>
            <Link href="/app/imports" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">Or bring in a capture you have reviewed</Link>
          </div>
          <p className="mt-6 max-w-2xl border-l-2 border-brass pl-4 text-sm leading-6 text-foreground">
            Nothing is imported, researched, or published automatically. You choose what enters this family workspace and what may leave it.
          </p>
        </div>
        <PedigreeSketch className="mx-auto max-w-[420px] text-muted-foreground" />
      </section>
      {showFirstAiSetup && <FirstAiSetupCard />}
    </>
  );
}

/** The Living Archival Studio: the family fan, six workspace figures, anniversaries and the working trays. */
export function DashboardView({
  summary,
  showFirstAiSetup = false,
  snapshot = null,
  referenceDate,
}: {
  summary: DashboardSummary;
  showFirstAiSetup?: boolean;
  /** The vault's Atlas snapshot, or null when it could not be read. */
  snapshot?: AtlasSnapshot | null;
  referenceDate?: Date | CalendarDay;
}) {
  const isEmptyWorkspace = summary.firstStartEligible;
  const priorities = summary.operationsHighlights;
  const ledger = dashboardLedger(summary, snapshot);

  return <div className="min-w-0 p-4 sm:p-8">
    {isEmptyWorkspace ? <EmptyWorkspace showFirstAiSetup={showFirstAiSetup} /> : <>
      <header className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,440px)] lg:items-end">
        <div className="min-w-0">
          <h1 className="font-display text-4xl font-semibold leading-[1.05] text-foreground sm:text-5xl">Your family workspace</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">Pick up a person, work a research gap, or move a finished draft into Story Studio.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild className="min-h-11"><Link href="/app/people">Find a person <span aria-hidden="true">→</span></Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link href="/app/operations">Work Research Queue</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link href="/app/stories">Open Story Studio</Link></Button>
          </div>
        </div>
        <DashboardFanHero snapshot={snapshot} />
      </header>

      <nav aria-label="Workspace figures" className="mt-6 border-y border-foreground/20">
        <ul className="grid grid-cols-2 gap-px bg-border sm:grid-cols-3 xl:grid-cols-6">
          {ledger.map((item) => (
            <li key={item.key} className="min-w-0 bg-background">
              <Link href={item.href} className="group flex min-h-20 flex-col justify-center px-3 py-3 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary" data-ledger-figure={item.key}>
                <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <SectionGlyph kind={item.glyph} className="h-3.5 w-3.5 shrink-0" />
                  {item.label}
                </span>
                <span className="mt-1 font-display text-3xl leading-none tabular-nums text-foreground group-hover:text-primary">{item.value}</span>
                <span className="mt-1 truncate text-[11px] text-muted-foreground">{item.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <VisualizationLaunchBar
        context="dashboard"
        description="Jump straight into your pedigree, fan chart, geographic heat maps, or timeline."
        className="mt-5"
      />

      <div className="mt-8">
        <OnThisDayCard snapshot={snapshot} referenceDate={referenceDate} available={Boolean(snapshot)} />
      </div>

      <div className="mt-8 grid gap-x-10 gap-y-8 lg:grid-cols-3">
        <StudioSection id="recent-people-title" title="Recently touched" glyph="people" count={summary.counts.people} countLabel="people" summary="Pick up where you left off. People and the evidence around them." href="/app/people" linkLabel="All people" className="lg:col-span-2">
          {summary.recentPeople.length ? <ul className="divide-y divide-border">
            {summary.recentPeople.map((person) => <li key={String(person._id)}>
              <Link href={`/app/people/${person.routeId}`} className="flex min-h-14 items-center gap-3 py-2.5 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary">
                <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                  <p className="font-medium text-foreground">{person.displayName}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground"><span className="font-mono text-xs tabular-nums">{lifeYears(person)}</span>{statusLabel(person.researchStatus) ? <span className="capitalize"> · {statusLabel(person.researchStatus)}</span> : null}</p>
                </div><span aria-hidden="true" className="text-primary">→</span>
              </Link>
            </li>)}
          </ul> : <p className="text-sm text-muted-foreground">No people yet. <Link href="/app/people/new" className="text-primary underline">Add a person</Link> or bring in a capture from Imports.</p>}
        </StudioSection>

        <StudioSection id="research-tray-title" title="Research priorities" glyph="research" count={summary.counts.openTasks} countLabel="open tasks" summary={summary.priorityScope} href="/app/operations" linkLabel="Research Queue">
          {priorities.length ? <ul className="divide-y divide-border">{priorities.map(person => <li key={String(person._id)}><Link href={`/app/people/${person.routeId}`} className="block py-2.5 hover:bg-muted/50"><span className="block break-words font-medium text-foreground">{person.displayName}</span><span className="text-sm text-muted-foreground">Assigned priority <span className="tabular-nums">{person.researchPriority}</span></span></Link></li>)}</ul> : <p className="text-sm text-muted-foreground">No assigned person priorities yet.</p>}
          <p className="mt-3 text-xs text-muted-foreground">Up to five most recently updated open tasks.</p>
          <ul className="divide-y divide-border">{summary.waitingTasks.map(task=><li key={String(task._id)} className="py-2.5 text-sm"><Link className="text-primary underline-offset-4 hover:underline" href={task.person?`/app/people/${task.person.routeId}`:"/app/research"}>{task.title}</Link><span className="ml-2 text-muted-foreground">{statusLabel(task.status)}</span></li>)}</ul>
          <Link href="/app/research" className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">Open tasks and research log</Link>
          {summary.counts.provisionalRelatives > 0 && <p className="mt-2 border-l border-pencil-stroke pl-3 text-sm leading-6 text-muted-foreground"><span className="font-medium tabular-nums text-foreground">{summary.counts.provisionalRelatives}</span> provisional relatives await review in Research Queue. Connections remain provisional until reviewed.</p>}
        </StudioSection>

        <StudioSection id="recent-imports-title" title="Recent imports" glyph="imports" count={summary.counts.imports} countLabel="imports stored" summary="Latest FamilySearch captures merged into the vault." className="lg:col-span-2" href="/app/imports" linkLabel="Imports workspace">
          {summary.recentImports.length ? <ul className="divide-y divide-border">{summary.recentImports.map((run) => <li key={String(run._id)}>
            <Link href={run.personRouteId ? `/app/people/${run.personRouteId}` : "/app/imports"} className="flex items-start justify-between gap-2 py-2.5 hover:bg-muted/50">
              <div className="min-w-0 break-words [overflow-wrap:anywhere]"><p className="font-medium text-foreground">{run.personName}</p><p className="mt-1 text-sm text-muted-foreground">{run.pageTypes.join(" + ")} import · <UtcDate value={run.importedAt} withTime/></p></div>
              <Badge variant={run.mergeStatus === "partial" ? "destructive" : "secondary"}>{run.mergeStatus}</Badge>
            </Link>
          </li>)}</ul> : <p className="text-sm text-muted-foreground">{summary.counts.imports ? "No recent imports to show." : "No imports yet."} Start with a reviewed FamilySearch capture in the Imports workspace.</p>}
        </StudioSection>

        <StudioSection id="ai-tray-title" title="With your AI" glyph="queue" href="/app/queue" linkLabel="Open your Queue">
          <p className="text-sm leading-6 text-muted-foreground"><strong className="text-foreground">AI context packs.</strong> Every person page can export a Markdown or JSON context pack built from sources, memories, places, relationships, and open research gaps, ready for story-writing or research agents. The staged AI analysis flow stays available inside each person.</p>
          <p className="mt-3 text-sm text-muted-foreground">Your Queue keeps the handoff visible. <Link href="/app/settings/ai" className="text-primary underline underline-offset-4">Inspect AI connections and permissions</Link>.</p>
          <p className="mt-3 text-sm text-muted-foreground">
            <span className="font-medium tabular-nums text-foreground">{figure(summary.counts.documents)}</span> documents live with their people. <Link href="/app/people" className="text-primary underline underline-offset-4">Browse document counts by person</Link> · <Link href="/app/story-writer" className="text-primary underline underline-offset-4">Choose a person for Story Writer</Link>
          </p>
        </StudioSection>
      </div>
    </>}

    <section aria-labelledby="workspace-map-title" className="mt-10 border-t border-border pt-5">
      <h2 id="workspace-map-title" className="font-display text-xl font-semibold">Everything in your workspace</h2>
      <dl className="mt-3 divide-y divide-border">{workflowStations.map((item) => <div key={item.title} className="grid gap-1 py-3 sm:grid-cols-[7rem_1fr] sm:gap-4">
        <dt><Link href={item.href} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline">{item.title}<span aria-hidden="true">→</span></Link></dt>
        <dd className="self-center text-sm leading-6 text-muted-foreground">{item.description}</dd>
      </div>)}</dl>
    </section>
  </div>;
}
