"use client";

import { SafeLink as Link } from "@/components/layout/SafeLink";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { Plus } from "lucide-react";
import { IconAction, TrustMark, UtcDate } from "@/components/design";
import { FolioIcon } from "@/components/icons/FolioIcon";
import { Button } from "@/components/ui/button";
import { CollectionFilters } from "@/components/collections/CollectionFilters";
import { CollectionWorkspace, type CollectionColumn } from "@/components/collections/CollectionWorkspace";
import { deceasedDateUnknownLabel } from "@/lib/vault/lifespan";
import type { ListGap } from "@/lib/collections/serverList";
import type { PeopleCollectionRow } from "@/lib/vault/peopleCollection";

export type PeopleExplorerRow = PeopleCollectionRow;
const columns: CollectionColumn<PeopleExplorerRow>[] = [
  { key: "name", label: "Name", sortOnly: true, render: (p) => p.displayName, sortValue: (p) => p.displayName },
  { key: "lifespan", introducedVersion: 2, label: "Born–died", compactLabel: "", compactRender: p => {
    const birth = p.birth?.date?.year;
    const death = p.death?.date?.year;
    if (birth && death) return `${birth}–${death}`;
    if (p.living === false && !p.livingStatusUnknown && !death) return p.death?.date?.recorded ? birth ? `born ${birth}` : null : deceasedDateUnknownLabel(birth);
    return birth ? `born ${birth}` : death ? `died ${death}` : null;
  }, render: p => {
    const birth = p.birth?.date?.year;
    const death = p.death?.date?.year;
    if (p.living === false && !p.livingStatusUnknown && !death && !p.death?.date?.recorded) return deceasedDateUnknownLabel(birth);
    return birth || death ? `${birth || "?"}–${death || (p.living ? "" : "?")}` : "Dates unknown";
  }, sortValue: p => p.birth?.date?.year || 0 },
  { key: "state", introducedVersion: 2, label: "Research state", compactLabel: "research", render: p => researchStates.find(([value]) => value === p.researchStatus)?.[1] ?? p.researchStatus.replace(/_/g," "), sortValue: p => ["not_started","basic","in_progress","thorough","complete"].indexOf(p.researchStatus) },
  { key: "sources", numeric: true, compactLabel: p => p.stats.sources === 1 ? "source" : "sources", label: "Sources", render: (p) => p.stats.sources, sortValue: (p) => p.stats.sources },
  { key: "imports", numeric: true, compactLabel: p => p.stats.imports === 1 ? "import" : "imports", label: "Imports", render: (p) => p.stats.imports, sortValue: (p) => p.stats.imports },
  { key: "memories", numeric: true, width: 104, compactLabel: p => p.stats.memories === 1 ? "memory" : "memories", label: "Memories", render: (p) => p.stats.memories, sortValue: (p) => p.stats.memories },
  { key: "documents", numeric: true, compactLabel: p => p.stats.documents === 1 ? "doc" : "docs", label: "Documents", headerLabel: "Docs", render: (p) => p.stats.documents, sortValue: (p) => p.stats.documents },
  { key: "stories", numeric: true, compactLabel: p => p.stats.stories === 1 ? "story" : "stories", label: "Story outputs", headerLabel: "Stories", render: (p) => p.stats.stories, sortValue: (p) => p.stats.stories },
  { key: "lastImport", fact: p => p.latestImport ? "prefix" : "bare", compactLabel: "Imported", label: "Last import (UTC)", render: (p) => p.latestImport ? <UtcDate value={p.latestImport.importedAt}/> : "Never imported", sortValue: (p) => p.latestImport?.importedAt || 0 },
];
export const peopleSortKeys = columns.map(column => column.key);
const livingStatus = (person: PeopleExplorerRow) => person.livingStatusUnknown ? "Living status unknown" : person.living ? "Living" : "Deceased";
const researchStates = [["not_started", "Not started"], ["basic", "Basic"], ["in_progress", "In progress"], ["thorough", "Thorough"], ["complete", "Complete"]];

/** Pages of a list the server searched, filtered, sorted and counted across the whole tree. */
export function PeopleExplorerView({ people, total = people.length, totalIsExact = true, incomplete, hasMore, stateCounts, firstStartEligible, query, status:requestedStatus, loadMoreHref, onLoadMore, busy = false, preferenceKey = "awf.collection.people.local" }: {
  people: PeopleExplorerRow[]; /** Everyone matching the search and filter. */ total?: number; totalIsExact?: boolean; incomplete?: ListGap; hasMore?: boolean; stateCounts?: Record<string, number>;
  firstStartEligible: boolean; query?: string; status?: string; loadMoreHref: string | null; onLoadMore?: () => void; busy?: boolean; preferenceKey?: string;
}) {
  const status = researchStates.some(([value]) => value === requestedStatus) ? requestedStatus : "";
  const filtered = Boolean(query?.trim() || status);
  const stateOptions = researchStates.map(([value, label]) => ({
    value,
    label,
    // A count is only shown when the server proved it for the whole tree.
    count: stateCounts && totalIsExact ? stateCounts[value] ?? 0 : undefined,
  }));
  const action = <IconAction tone="primary" icon={<Plus/>} href={firstStartEligible ? "/app/people/new" : "/app/imports"} label={firstStartEligible ? "Add someone you know" : "Import a FamilySearch capture"}/>;

  return <div className="min-w-0 p-4 sm:p-8">
    <CollectionWorkspace
      heading={{
        title: "People",
        description: "Open a person’s research for their sources, places, memories, documents, and AI context packs.",
        action,
        after: !firstStartEligible && <VisualizationLaunchBar context="people" className="mb-1" />,
      }}
      countScope={{ singular: "person", total, totalIsExact, incomplete, more: hasMore, matching: filtered, busy }} sortedByServer
      rows={people} columns={columns} preferenceKey={preferenceKey} query={query} status={status} noun="people" identityLabel="Person" defaultGroup="" columnVersion={2} primaryColumn="sources" loadMoreHref={loadMoreHref} onLoadMore={onLoadMore}
      groups={[
        { key: "living", label: "Living status", value: livingStatus },
        { key: "state", label: "Research state", value: (p) => p.researchStatus.replace(/_/g, " ") },
      ]}
      rowKey={(p) => String(p._id)} rowTitle={(p) => p.displayName} rowHref={(p) => `/app/people/${p.routeId}`}
      renderIdentity={(p) => <><span className="block font-sans text-lg font-semibold leading-tight text-foreground [overflow-wrap:anywhere]">{p.displayName}</span>{(p.living || p.livingStatusUnknown) && <span className="text-xs font-normal text-muted-foreground">{livingStatus(p)}</span>}</>}
      renderDetail={p => p.creationProvenance?.evidenceStatus === "unsourced" ? (
        <p className="mt-1 flex items-start gap-1 text-xs leading-5 text-muted-foreground">
          <TrustMark status="unsourced" tip={false} className="mt-0.5 shrink-0" />
          <span>Starting statement needs a source</span>
        </p>
      ) : null}
      searchControls={<CollectionFilters path="/app/people" noun="people" query={query || ""} queryLabel="Search people" placeholder="Name, FamilySearch ID, or years" values={{status:status || ""}} facets={[{key:"status",label:"Research state",options:stateOptions}]}/>}
      emptyState={busy ? null : filtered ? (
        <div className="flex flex-wrap items-center gap-x-4 rounded-lg border border-dashed border-border bg-card px-4 py-2">
          <p className="text-sm text-muted-foreground">No people match this view.</p>
          <Button asChild variant="link" className="min-h-11 px-0"><Link href="/app/people">Reset filters</Link></Button>
        </div>
      ) : firstStartEligible ? (
        <section className="rounded-lg border border-dashed border-border bg-card px-4 py-8 text-center">
          <FolioIcon id="family-history-family-tree" size={64} className="folio-icon-arrive mx-auto mb-3" />
          <h2 className="text-lg font-semibold">No people yet</h2>
        </section>
      ) : (
        <p className="rounded-lg border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">No people yet.</p>
      )}
    />
  </div>;
}
