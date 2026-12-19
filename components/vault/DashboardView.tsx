import { HomeCapture } from "@/components/layout/queueCapture/ShellQuickCaptureComposer";
import type { ReactNode } from "react";
import { FirstAiSetupCard } from "@/components/ai/FirstAiSetupCard";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import type { FunctionReturnType } from "convex/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PedigreeSketch } from "@/components/design/PedigreeSketch";
import { SectionHeader } from "@/components/design/SectionHeader";
import { SectionGlyph, type SectionGlyphKind } from "@/components/design/SectionGlyph";
import { FolioIcon } from "@/components/icons/FolioIcon";
import { UtcDate } from "@/components/design/UtcDate";
import type { api } from "@/convex/_generated/api";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import type { CalendarDay } from "@/lib/vault/onThisDay";
import type { FeaturedStory } from "@/lib/vault/featuredStory";
import { DashboardFanHero } from "./DashboardFanHero";
import { OnThisDayCard } from "./OnThisDayCard";

export type DashboardSummary = FunctionReturnType<typeof api.vaultReads.getDashboardSummary>;

const workflowStations = [
  { title: "Intake", href: "/app/imports" },
  { title: "Vault", href: "/app/people" },
  { title: "Research", href: "/app/operations" },
  { title: "Stories", href: "/app/stories" },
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

/** Plain life dates: "1850–1921", "Born 1850", "Died 1921", or "Dates not recorded" (never "?–?"). */
export function lifeYears(person: { birth?: { date?: { year?: number } }; death?: { date?: { year?: number } } }) {
  const born = person.birth?.date?.year, died = person.death?.date?.year;
  if (born && died) return `${born}–${died}`;
  if (born) return `Born ${born}`;
  if (died) return `Died ${died}`;
  return "Dates not recorded";
}

function statusLabel(value: string | null | undefined) {
  return (value ?? "").replace(/_/g, " ").trim();
}

/** Research task states in plain words. */
const taskStatusLabels: Record<string, string> = { todo: "To do", in_progress: "In progress", blocked: "Blocked", done: "Done" };

/** A studio section under a Ledger-line header (Taste Law 31): glyph, title, count pill, rule, named way in. */
function StudioSection({ id, title, glyph, count, countLabel, summary, href, linkLabel, className = "", children }: {
  id: string; title: string; glyph: SectionGlyphKind; count?: number; countLabel?: string; summary?: ReactNode;
  href: string; linkLabel: string; className?: string; children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={`min-w-0 ${className}`}>
      <SectionHeader
        id={id}
        title={title}
        glyph={glyph}
        count={typeof count === "number" && Number.isFinite(count) && count >= 0 ? count : undefined}
        countText={typeof count === "number" ? figure(count) : undefined}
        countLabel={typeof count === "number" ? `${figure(count)} ${countLabel ?? ""}`.trim() : undefined}
        action={{ href, label: linkLabel }}
        sub={summary}
      />
      <div className="min-w-0">{children}</div>
    </section>
  );
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/**
 * The family's life story, front and centre. A published story shows its opening;
 * a draft is named, never quoted, until it has been reviewed and published.
 */
export function FeaturedStoryCard({ story }: { story: FeaturedStory }) {
  const published = story.kind === "published";
  return (
    <section aria-labelledby="featured-story-title" className="fh-pedigree-frame relative overflow-hidden bg-card px-5 py-6 sm:px-8 sm:py-8">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <SectionGlyph kind="stories" className="h-3.5 w-3.5 shrink-0" />
        <span className="font-semibold text-foreground">{published ? "Featured life story" : "Your newest story draft"}</span>
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-semibold ${published ? "bg-evidence-surface text-evidence" : "bg-annotation-surface text-annotation"}`}>{published ? "Published" : "Draft"}</span>
        <span className="figure">{plural(story.words, "word", "words")}{story.citations ? ` · ${plural(story.citations, "citation", "citations")}` : ""}</span>
        {story.updatedAt ? <span>· Updated <UtcDate value={story.updatedAt} /></span> : null}
      </p>
      <h2 id="featured-story-title" className="mt-3 max-w-3xl font-serif text-2xl font-semibold leading-tight text-foreground [overflow-wrap:anywhere] sm:text-3xl">{story.title}</h2>
      {story.person ? <p className="mt-1 text-sm text-muted-foreground">The life of {story.person}</p> : null}
      {story.excerpt
        ? <p className="mt-4 line-clamp-5 max-w-[68ch] border-l-2 border-gold pl-4 font-serif text-[17px] leading-8 text-foreground/85 sm:line-clamp-4">{story.excerpt}</p>
        : <p className="mt-4 max-w-[68ch] text-sm leading-6 text-muted-foreground">Drafts stay private to this workspace. Review it, check its sources and publish it when it is ready to share.</p>}
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button asChild className="min-h-11"><Link href={`/app/stories/${story.id}`}>{published ? "Read the story" : "Review the draft"} <span aria-hidden="true">→</span></Link></Button>
        {story.personHref && story.person ? <Link href={story.personHref} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4">Open {story.person}&rsquo;s dossier</Link> : null}
        {story.publicHref ? <Link href={story.publicHref} className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">Public page</Link> : null}
        {story.otherDrafts ? <Link href="/app/stories?status=draft" className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4">{plural(story.otherDrafts, "draft", "drafts")} waiting for review</Link> : null}
      </div>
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
  featured = null,
  referenceDate,
}: {
  summary: DashboardSummary;
  showFirstAiSetup?: boolean;
  /** The vault's Atlas snapshot, or null when it could not be read. */
  snapshot?: AtlasSnapshot | null;
  /** The featured life story, projected on the server; null hides the card. */
  featured?: FeaturedStory | null;
  referenceDate?: Date | CalendarDay;
}) {
  const isEmptyWorkspace = summary.firstStartEligible;
  const priorities = summary.operationsHighlights;
  const ledger = dashboardLedger(summary, snapshot);

  return <div className="min-w-0 p-4 sm:p-8">
    {isEmptyWorkspace ? <EmptyWorkspace showFirstAiSetup={showFirstAiSetup} /> : <>
      <header className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,440px)] lg:items-end">
        <div className="min-w-0">
          <h1 className="font-sans text-4xl font-semibold leading-[1.08] tracking-tight text-foreground sm:text-5xl">Your family <em>workspace</em></h1>
          <HomeCapture/>
          <div className="mt-5 grid gap-2 sm:flex sm:flex-wrap">
            <Button asChild className="min-h-11"><Link href="/app/people">Find a person <span aria-hidden="true">→</span></Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link href="/app/operations">Work Research Queue</Link></Button>
            <Button asChild variant="outline" className="min-h-11"><Link href="/app/stories">Open Story Studio</Link></Button>
          </div>
        </div>
        <DashboardFanHero snapshot={snapshot} />
      </header>

      <nav aria-label="Workspace figures" className="fh-pedigree-frame mt-6 overflow-hidden">
        <ul className="grid grid-cols-2 gap-px bg-border sm:grid-cols-3 xl:grid-cols-6">
          {ledger.map((item) => (
            <li key={item.key} className="min-w-0 bg-card">
              <Link href={item.href} className="group flex min-h-20 flex-col justify-center px-3 py-3 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary" data-ledger-figure={item.key}>
                <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <SectionGlyph kind={item.glyph} className="h-3.5 w-3.5 shrink-0" />
                  {item.label}
                </span>
                <span className="mt-1 font-mono text-2xl font-semibold leading-none tabular-nums text-foreground group-hover:text-primary">{item.value}</span>
                <span className="mt-1 truncate text-[11px] text-muted-foreground">{item.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {featured ? <div className="mt-8"><FeaturedStoryCard story={featured} /></div> : null}

      <VisualizationLaunchBar
        context="dashboard"
        className="mt-3"
      />

      <div className="mt-8">
        <OnThisDayCard snapshot={snapshot} referenceDate={referenceDate} available={Boolean(snapshot)} />
      </div>

      <div className="mt-8 grid gap-x-10 gap-y-8 lg:grid-cols-3">
        <StudioSection id="recent-people-title" title="Recently touched" glyph="people" href="/app/people" linkLabel={`All ${figure(summary.counts.people)} people`} className="lg:col-span-2"
          summary={summary.recentPeople.length ? `The ${summary.recentPeople.length === 1 ? "person" : `${summary.recentPeople.length} people`} you changed most recently, newest first.` : undefined}>
          {summary.recentPeople.length ? <ul className="divide-y divide-border">
            {summary.recentPeople.map((person) => <li key={String(person._id)}>
              <Link href={`/app/people/${person.routeId}`} className="flex min-h-14 items-center gap-3 py-2.5 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary">
                <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                  <p className="font-medium text-foreground">{person.displayName}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground"><span className="tabular-nums">{lifeYears(person)}</span>{statusLabel(person.researchStatus) ? <span> · Research: {statusLabel(person.researchStatus)}</span> : null}</p>
                </div><span aria-hidden="true" className="text-primary">→</span>
              </Link>
            </li>)}
          </ul> : <p className="text-sm text-muted-foreground">No people yet. <Link href="/app/people/new" className="text-primary underline">Add a person</Link> or bring in a capture from Imports.</p>}
        </StudioSection>

        <StudioSection id="research-tray-title" title="Research priorities" glyph="research" count={summary.counts.openTasks || undefined} countLabel="open tasks" href="/app/operations" linkLabel="Research Queue">
          <h3 className="text-xs font-semibold text-muted-foreground">Priority people</h3>
          {priorities.length ? <ul className="divide-y divide-border">{priorities.map(person => <li key={String(person._id)}><Link href={`/app/people/${person.routeId}`} className="block py-2.5 hover:bg-muted/50"><span className="block break-words font-medium text-foreground">{person.displayName}</span><span className="text-sm text-muted-foreground">Assigned priority <span className="tabular-nums">{person.researchPriority}</span></span></Link></li>)}</ul> : <p className="py-1.5 text-sm text-muted-foreground">No assigned person priorities yet.</p>}
          {summary.waitingTasks.length ? <>
            <h3 className="mt-4 border-t border-border pt-3 text-xs font-semibold text-muted-foreground">Open research tasks</h3>
            <ul className="divide-y divide-border">{summary.waitingTasks.map(task=><li key={String(task._id)} className="flex min-w-0 items-start justify-between gap-3 py-2.5 text-sm"><Link className="min-w-0 break-words text-primary underline-offset-4 [overflow-wrap:anywhere] hover:underline" href={task.person?`/app/people/${task.person.routeId}`:"/app/research"}>{task.title}</Link><span className="shrink-0 rounded-full border border-border px-2 text-xs text-muted-foreground">{taskStatusLabels[task.status] ?? statusLabel(task.status)}</span></li>)}</ul>
          </> : null}
          <Link href="/app/research" className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">Open tasks and research log</Link>
          {summary.counts.provisionalRelatives > 0 && <p className="mt-2 border-l border-pencil-stroke pl-3 text-sm leading-6 text-muted-foreground"><span className="font-medium tabular-nums text-foreground">{summary.counts.provisionalRelatives}</span> provisional relatives await review in Research Queue. Connections remain provisional until reviewed.</p>}
        </StudioSection>

        <StudioSection id="recent-imports-title" title="Recent imports" glyph="imports" count={summary.counts.imports} countLabel="FamilySearch captures stored" className="lg:col-span-2" href="/app/imports" linkLabel="Imports workspace"
          summary="FamilySearch captures you merged. GEDCOM files add people directly and are not counted here.">
          {summary.recentImports.length ? <ul className="divide-y divide-border">{summary.recentImports.map((run) => <li key={String(run._id)}>
            <Link href={run.personRouteId ? `/app/people/${run.personRouteId}` : "/app/imports"} className="flex items-start justify-between gap-2 py-2.5 hover:bg-muted/50">
              <div className="min-w-0 break-words [overflow-wrap:anywhere]"><p className="font-medium text-foreground">{run.personName}</p><p className="mt-1 text-sm text-muted-foreground">{run.pageTypes.join(" + ")} import · <UtcDate value={run.importedAt} withTime/></p></div>
              <Badge variant={run.mergeStatus === "partial" ? "destructive" : "secondary"}>{run.mergeStatus}</Badge>
            </Link>
          </li>)}</ul> : <p className="text-sm text-muted-foreground">{summary.counts.imports ? "No recent imports to show." : "No imports yet."} Start with a reviewed FamilySearch capture in the Imports workspace.</p>}
        </StudioSection>

        <StudioSection id="ai-tray-title" title="With your AI" glyph="queue" href="/app/queue" linkLabel="Open your Queue">
          <ul className="divide-y divide-border text-sm">
            <li><Link href="/app/settings/ai" className="flex min-h-11 items-center text-primary underline-offset-4 hover:underline">AI connections and permissions</Link></li>
            <li><Link href="/app/story-writer" className="flex min-h-11 items-center text-primary underline-offset-4 hover:underline">Choose a person for Story Writer</Link></li>
            <li><Link href="/app/people" className="flex min-h-11 items-center justify-between gap-3 text-primary underline-offset-4 hover:underline">Documents, by person<span className="figure text-muted-foreground">{figure(summary.counts.documents)}</span></Link></li>
          </ul>
        </StudioSection>
      </div>
    </>}

    <details className="mt-8 border-t border-border">
      <summary className="disclosure flex min-h-11 cursor-pointer items-center text-sm font-medium">Everything in your workspace</summary>
      <ul className="flex flex-wrap gap-x-6 pb-2">{workflowStations.map((item) => <li key={item.title}>
        <Link href={item.href} className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline">{item.title}</Link>
      </li>)}</ul>
    </details>
  </div>;
}
