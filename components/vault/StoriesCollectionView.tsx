"use client";

import { useState } from "react";
import { CollectionFilters } from "@/components/collections/CollectionFilters";
import { CollectionWorkspace, type CollectionColumn } from "@/components/collections/CollectionWorkspace";
import { Plus } from "lucide-react";
import { IconAction, TrustMark } from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import type { ListGap } from "@/lib/collections/serverList";
import type { StoryCollectionRow } from "@/lib/vault/collectionRows";

const workflows = [
  ["needs_genealogy_evidence", "Needs genealogy"],
  ["needs_context_research", "Needs context"],
  ["ready_to_draft", "Ready to draft"],
  ["ready_to_review", "Ready to review"],
  ["published", "Published"],
];
const statuses = [
  { value: "draft", label: "Draft" },
  { value: "review", label: "Review" },
  { value: "published", label: "Published" },
];
const statusLabel = (status: string) => statuses.find(option => option.value === status)?.label ?? status;
const touchHeight = "min-h-11";
const actionSize = `h-auto ${touchHeight} min-w-0 max-w-full whitespace-normal py-2 text-center [overflow-wrap:anywhere]`;

const columns: CollectionColumn<StoryCollectionRow>[] = [
  { key: "title", label: "Title", sortOnly: true, render: row => row.title, sortValue: row => row.title },
  { key: "person", label: "Person", render: row => row.person, sortValue: row => row.person },
  { key: "kind", label: "Kind", render: row => row.kind.replace(/_/g, " "), sortValue: row => row.kind },
  {
    key: "status", label: "Status", sortValue: row => row.status,
    render: row => <span className="border-l border-border-strong pl-2 text-sm font-medium text-muted-foreground">{statusLabel(row.status)}</span>,
  },
  ...([
    { key: "sources", label: "Sources", singular: "source", plural: "sources" },
    { key: "places", label: "Places", singular: "place", plural: "places" },
    { key: "context", label: "Context", singular: "context report", plural: "context reports" },
    { key: "ready", label: "Ready", singular: "ready", plural: "ready" },
    { key: "warnings", label: "Publish warnings", singular: "publish warning", plural: "publish warnings" },
  ] as const).map(({ key, label, singular, plural }) => ({
    key, label, numeric: true,
    compactLabel: (row: StoryCollectionRow) => row[key] === 1 ? singular : plural,
    render: (row: StoryCollectionRow) => key === "ready" ? `${row.ready}%` : row[key],
    sortValue: (row: StoryCollectionRow) => row[key],
  })),
];

export const storySortKeys = columns.map(column => column.key);

/** The story's opening as readable prose (no Markdown marks or footnote numbers), with the whole text one click away. */
function NarrativePreview({ id, excerpt, longer, loadFullText }: { id: string; excerpt: string; longer: boolean; loadFullText?: (id: string) => Promise<string | null> }) {
  const [expanded, setExpanded] = useState(false);
  const [whole, setWhole] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const toggle = async () => {
    if (expanded) return setExpanded(false);
    if (whole === null && loadFullText) {
      setState("loading");
      try {
        const text = await loadFullText(id);
        if (text === null) return setState("failed");
        setWhole(text);
      } catch { return setState("failed"); }
      setState("idle");
    }
    setExpanded(true);
  };
  return <div className="mt-2">
    {expanded && whole ? <p className="max-w-[68ch] font-serif text-[15px] leading-7 text-foreground/85 [overflow-wrap:anywhere]">{whole}</p>
      : excerpt ? <p className="max-w-[68ch] font-serif text-[15px] leading-7 text-foreground/85 [overflow-wrap:anywhere]">{excerpt}</p>
      : <p className="text-sm text-muted-foreground">Drafts stay out of the list until you open them.</p>}
    {longer && loadFullText && <button type="button" className={`${touchHeight} text-left text-sm text-primary underline underline-offset-4`}
      aria-expanded={expanded} aria-busy={state === "loading"} disabled={state === "loading"} onClick={toggle}>
      {state === "loading" ? "Loading the story…" : expanded ? "Collapse preview" : excerpt ? "Read full preview" : "Read the draft here"}
    </button>}
    {state === "failed" && <p role="alert" className="text-sm text-muted-foreground">Could not load this story. Open it to read the whole text.</p>}
  </div>;
}

/** Pages of a list the server searched, filtered, sorted and counted across every story. */
export function StoriesCollectionView({ stories, total = stories.length, totalIsExact = true, incomplete, hasMore, collectionTotal = total, facetCounts, busy = false, onLoadMore, query = "", status: requestedStatus = "", workflow: requestedWorkflow = "", preferenceKey, loadFullText }: {
  stories: StoryCollectionRow[];
  /** Stories matching the search and filters. */
  total?: number;
  totalIsExact?: boolean;
  incomplete?: ListGap;
  hasMore?: boolean;
  /** Every saved story, whatever the filters. */
  collectionTotal?: number;
  facetCounts?: Record<string, Record<string, number>>;
  busy?: boolean;
  onLoadMore?: () => void;
  query?: string;
  status?: string;
  workflow?: string;
  preferenceKey: string;
  /** Loads one story's whole text as plain prose, only when someone asks to read it. */
  loadFullText?: (id: string) => Promise<string | null>;
}) {
  const status = ["draft","review","published"].includes(requestedStatus) ? requestedStatus : "";
  const workflow = workflows.some(([key]) => key === requestedWorkflow) ? requestedWorkflow : "";
  const values = { status, workflow };
  // A count is only shown when the server proved it for the whole collection.
  const counted = (key: string, options: { value: string; label: string }[]) => options.map(option => ({
    ...option, count: totalIsExact && facetCounts?.[key] ? facetCounts[key][option.value] ?? 0 : undefined,
  }));
  const facets = [
    { key: "status", label: "Story status", picker: false, options: counted("status", statuses) },
    { key: "workflow", label: "Story workflow", options: counted("workflow", workflows.map(([value, label]) => ({ value, label }))) },
  ];
  const statusHref = (nextStatus: string) =>
    `/app/stories?${new URLSearchParams(Object.entries({ q: query, status: nextStatus, workflow }).filter(([, value]) => value))}`;

  return <div className="min-w-0 p-4 sm:p-8">
    <CollectionWorkspace
      heading={{
        title: "Story Studio",
        description: "Your family's life stories. Read the drafts, check their evidence, and decide which to share.",
        action: <IconAction tone="primary" icon={<Plus/>} href="/app/story-writer" label="Open Story Writer"/>,
      }}
      countScope={{ singular: "story", total, totalIsExact, incomplete, more: hasMore, matching: Boolean(query.trim() || status || workflow), busy }} sortedByServer
      rows={stories} columns={columns} preferenceKey={preferenceKey} filters={{ q: query, ...values }}
      noun="stories" identityLabel="Story" primaryColumn="sources" defaultView="list" loadMoreHref={null} onLoadMore={onLoadMore}
      builtInViews={[
        { label: "All stories", href: statusHref(""), active: !status },
        ...statuses.map(({ value, label }) => ({
          label, count: facets[0].options.find(option => option.value === value)?.count, href: statusHref(value), active: status === value,
        })),
      ]}
      groups={[
        { key: "status", label: "Status", value: row => statusLabel(row.status) },
        { key: "workflow", label: "Research workflow", value: row => workflows.find(([key]) => key === row.workflow)?.[1] || row.workflow },
      ]}
      rowKey={row => row.id} rowTitle={row => row.title} rowHref={row => `/app/stories/${row.id}`}
      fullIdentity
      renderIdentity={row => <>
        <span className="block font-serif text-lg font-semibold leading-snug text-foreground sm:text-xl [overflow-wrap:anywhere]">{row.title}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-normal text-muted-foreground">
          <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-semibold ${row.status === "published" ? "bg-evidence-surface text-evidence" : "bg-annotation-surface text-annotation"}`}>{statusLabel(row.status)}</span>
          <span className="figure">{row.words.toLocaleString("en-US")} {row.words === 1 ? "word" : "words"}{row.citations ? ` · ${row.citations} ${row.citations === 1 ? "citation" : "citations"}` : ""}</span>
        </span>
        {/* The opening is a visual skim; the link is named by the title, status and length. */}
        {row.excerpt ? <span aria-hidden="true" className="mt-1.5 line-clamp-2 max-w-[72ch] font-serif text-[15px] font-normal leading-6 text-foreground/80">{row.excerpt}</span> : null}
      </>}
      renderDetail={row => <>
        {row.sources === 0 && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          <TrustMark status="unsourced" label="No linked sources" tip={false} className="shrink-0" />
          <span>No linked sources</span>
        </p>}
        <NarrativePreview id={row.id} excerpt={row.excerpt} longer={row.longer} loadFullText={loadFullText} />
        {row.warnings > 0 && <p className="my-2 border-l border-border-strong pl-2 text-sm text-muted-foreground">
          {row.warnings} publish warning{row.warnings === 1 ? "" : "s"} before sharing.
        </p>}
      </>}
      renderActions={row => <div className="mt-2 flex flex-wrap gap-2">
        <Button asChild variant="outline" className={actionSize}><SafeLink href={`/app/stories/${row.id}`}>Review story</SafeLink></Button>
        {row.personHref && <Button asChild variant="ghost" className={actionSize}><SafeLink href={row.personHref}>Open {row.person}&apos;s dossier</SafeLink></Button>}
        {row.publicHref && <Button asChild variant="outline" className={actionSize}>
          <SafeLink href={row.publicHref} target="_blank" rel="noopener noreferrer">Open published story ↗</SafeLink>
        </Button>}
      </div>}
      searchControls={<CollectionFilters path="/app/stories" noun="stories" query={query} queryLabel="Search stories"
        placeholder="Search titles, people, or story text" values={values} facets={facets} />}
      emptyState={<div className="rounded-lg border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
        {busy ? "Loading stories…" : collectionTotal ? "No stories match this filter." : <>
          <p className="font-medium text-foreground">No saved stories yet</p>
          <p className="mt-2">Start with a person context pack in Story Writer. Saved drafts will appear here for review and publishing.</p>
        </>}
      </div>}
    />
  </div>;
}
