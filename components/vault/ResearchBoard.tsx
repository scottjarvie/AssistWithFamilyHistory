import { ChevronRight } from "lucide-react";
import { SafeAnchor } from "@/components/layout/SafeLink";
import { UtcDate } from "@/components/design/UtcDate";
import { cn } from "@/lib/utils";
import { activityAuthorLabel } from "@/lib/activity/presentation";

export type BoardTask = { _id: string; title: string; description?: string; type: string; status: string; priority: string; aiSuggested?: boolean; suggestedSources?: string[]; updatedAt?: number };
export type BoardLogEntry = { _id: string; summary: string; details?: string; activityType: string; status?: string; updatedAt?: number; createdAt?: number; outputRefs?: string[]; negativeSearch?: { searchedTarget: string; queryUsed?: string; resultKind: string }; creationProvenance?: { actorKind?: string } | null; model?: string };

const PRIORITY_ORDER = ["high", "medium", "low"];
const STATUS_ORDER = ["in_progress", "blocked", "todo"];
const PRIORITY_STYLE: Record<string, string> = { high: "bg-annotation-surface text-annotation", medium: "bg-secondary text-secondary-foreground", low: "border border-border text-muted-foreground" };
const TYPE_WORD: Record<string, string> = { source_extraction: "Read a source", record_search: "Record search", conflict_resolution: "Resolve a conflict", story_writing: "Story", context_research: "Historical context", verification: "Verify", other: "Lead" };
const STATUS_WORD: Record<string, string> = { todo: "Open", in_progress: "In progress", blocked: "Blocked", done: "Done" };
const word = (text: string) => text.replace(/_/g, " ").replace(/^./, char => char.toUpperCase());
const RESULT_WORD: Record<string, string> = { not_found: "nothing found", paywalled: "behind a paywall", unavailable: "not available" };

const SOURCES_SHOWN = 4;
/** Past this, a description is clamped to three lines and gets a "Read the whole question" disclosure. */
const LONG_DESCRIPTION = 110;

function TaskCard({ task }: { task: BoardTask }) {
  const sources = task.suggestedSources ?? [];
  const long = (task.description?.length ?? 0) > LONG_DESCRIPTION;
  return <li className="rounded-md border border-border bg-card p-3">
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 font-semibold", PRIORITY_STYLE[task.priority] ?? PRIORITY_STYLE.low)}>{word(task.priority)} priority</span>
      <span className="text-muted-foreground">{TYPE_WORD[task.type] ?? word(task.type)}</span>
      {task.status !== "todo" ? <span className={task.status === "blocked" ? "text-annotation" : "text-muted-foreground"}>· {STATUS_WORD[task.status] ?? word(task.status)}</span> : null}
      {task.aiSuggested ? <span className="text-muted-foreground">· suggested by AI</span> : null}
    </div>
    <p className="mt-1.5 font-medium leading-snug text-foreground">{task.title}</p>
    {/* Short descriptions show whole; only long ones are clamped, and those always get the disclosure below. */}
    {task.description ? <p className={cn("mt-1 text-sm leading-6 text-muted-foreground", long && "line-clamp-3")}>{task.description}</p> : null}
    {sources.length ? <div className="mt-2 flex flex-wrap items-center gap-1 text-xs"><span className="text-muted-foreground">Where to look:</span>{sources.slice(0, SOURCES_SHOWN).map(source => <span key={source} className="rounded-full border border-border px-2 py-0.5 text-foreground">{source}</span>)}</div> : null}
    {/* Nothing is cut off for good: the whole description and every suggested place to look are one click away. */}
    {long || sources.length > SOURCES_SHOWN ? <details className="group mt-1">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-xs text-primary [&::-webkit-details-marker]:hidden">{long ? "Read the whole question" : `${sources.length - SOURCES_SHOWN} more places to look`}<ChevronRight aria-hidden="true" className="size-3.5 transition-transform group-open:rotate-90 motion-reduce:transition-none" /></summary>
      {long ? <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{task.description}</p> : null}
      {sources.length > SOURCES_SHOWN ? <div className="mt-2 flex flex-wrap gap-1 text-xs">{sources.slice(SOURCES_SHOWN).map(source => <span key={source} className="rounded-full border border-border px-2 py-0.5 text-foreground">{source}</span>)}</div> : null}
    </details> : null}
  </li>;
}

/**
 * The Research tab's detective board: open questions and next leads beside
 * what has already been searched and found, so research reads as work in
 * progress rather than an empty form.
 */
export function ResearchBoard({ tasks, log, logPreview = 5 }: { tasks: readonly BoardTask[]; log: readonly BoardLogEntry[]; logPreview?: number }) {
  const open = tasks.filter(task => task.status !== "done")
    .sort((a, b) => PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority) || STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  const done = tasks.filter(task => task.status === "done");
  const findings = [...log].sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0));
  // One finding, with its search target, query and result, wherever it is listed.
  const finding = (entry: (typeof findings)[number]) => {
          const when = entry.updatedAt ?? entry.createdAt;
          // Author from the server-recorded actor only; a model name alone does not prove who wrote it.
          const actor = entry.creationProvenance?.actorKind;
          const author = actor && actor !== "system" ? activityAuthorLabel(actor) : undefined;
          return <li key={entry._id} className="relative">
            <span aria-hidden="true" className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-evidence" />
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">{when ? <UtcDate value={when} /> : null}<span>· {word(entry.activityType.replace(/^tier\d_/, ""))}</span>{author ? <span>· {author}</span> : null}</p>
            <p className="mt-0.5 text-sm font-medium leading-snug text-foreground">{entry.summary}</p>
            {entry.negativeSearch ? <p className="mt-1 text-xs text-muted-foreground">Searched <span className="text-foreground">{entry.negativeSearch.searchedTarget}</span>{entry.negativeSearch.queryUsed ? ` for “${entry.negativeSearch.queryUsed}”` : ""}: {RESULT_WORD[entry.negativeSearch.resultKind] ?? word(entry.negativeSearch.resultKind)}</p> : null}
            {entry.details ? <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">{entry.details}</p> : null}
          </li>;
        };
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <section aria-labelledby="research-open" className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-1.5">
        <h2 id="research-open" className="text-2xl">Open questions</h2>
        <span className="figure text-xs text-muted-foreground">{open.length} open{done.length ? ` · ${done.length} done` : ""}</span>
      </div>
      {open.length ? <ul className="mt-3 space-y-2">{open.map(task => <TaskCard key={task._id} task={task} />)}</ul>
        : <p className="mt-3 text-sm leading-6 text-muted-foreground">{done.length ? `No open questions. ${done.length} ${done.length === 1 ? "question is" : "questions are"} closed below.` : "No open questions yet. Your AI adds leads here when it spots a gap, a conflict or a record worth searching, and you can add your own from the Queue."}</p>}
      {done.length ? <details className="group mt-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-primary [&::-webkit-details-marker]:hidden">Closed questions <span className="figure text-muted-foreground">{done.length}</span><ChevronRight aria-hidden="true" className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" /></summary>
        <ul className="space-y-2 opacity-80">{done.map(task => <TaskCard key={task._id} task={task} />)}</ul>
      </details> : null}
    </section>
    <section aria-labelledby="research-findings" className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-1.5">
        <h2 id="research-findings" className="text-2xl">Findings</h2>
        <span className="figure text-xs text-muted-foreground">{findings.length} {findings.length === 1 ? "entry" : "entries"}</span>
      </div>
      {findings.length ? <>
        <ol className="mt-3 space-y-3 border-l border-border pl-4">{findings.slice(0, logPreview).map(finding)}</ol>
        {findings.length > logPreview ? <details className="group mt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-primary [&::-webkit-details-marker]:hidden">Earlier findings <span className="figure text-muted-foreground">{findings.length - logPreview}</span><ChevronRight aria-hidden="true" className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" /></summary>
          <ol className="space-y-3 border-l border-border pl-4">{findings.slice(logPreview).map(finding)}</ol>
        </details> : null}
      </> : <p className="mt-3 text-sm leading-6 text-muted-foreground">Nothing logged yet. Each search your AI runs, including the ones that find nothing, is recorded here with what was checked.</p>}
      <SafeAnchor href="#record-stream-research" className="mt-2 inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2">Open the research log</SafeAnchor>
    </section>
  </div>;
}
