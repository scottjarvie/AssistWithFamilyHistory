"use client";

import { SafeLink as Link } from "@/components/layout/SafeLink";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { Plus } from "lucide-react";
import { IconAction, TrustMark, UtcDate } from "@/components/design";
import { FolioIcon } from "@/components/icons/FolioIcon";
import { Button } from "@/components/ui/button";
import { CollectionFilters } from "@/components/collections/CollectionFilters";
import { CollectionWorkspace, type CollectionColumn } from "@/components/collections/CollectionWorkspace";
import { RESEARCH_STATES, compactLifespan, familySearchId, hasPlaces, portraitSrc, lifespanSortValue, lifespanText, placesText, researchLabel, researchStep, type PeopleRow } from "@/lib/vault/peopleColumns";
import type { ListGap } from "@/lib/collections/serverList";

export type PeopleExplorerRow = PeopleRow;

/** Five quiet steps, filled up to the research state. The label carries the meaning. */
function ResearchMeter({ status }: { status: string }) {
  const step = researchStep(status);
  return <span className="inline-flex items-center gap-2 whitespace-nowrap"><span aria-hidden="true" className="inline-flex shrink-0 gap-0.5">{RESEARCH_STATES.map(([value], index) => <span key={value} className={`h-1.5 w-2.5 rounded-full ${index <= step ? "bg-evidence" : "bg-muted"}`}/>)}</span><span>{researchLabel(status)}</span></span>;
}
const count = (value?: number) => value ?? "—";
const plural = (one: string, many: string) => (n?: number) => n === 1 ? one : many;

/**
 * Columns a genealogist scans for: who, when, where, how related, how well researched.
 * `when`: the column is drawn only once a loaded row has its data, so no column is ever all dashes.
 *   Its saved preference is kept either way, so a filter never erases it.
 * `optionalSince: 3`: off by default (Options → Columns), switched off once in older untouched views.
 * `introducedVersion`: the version a column first appeared in; older saved views gain it once.
 */
/** The newest introducedVersion or optionalSince below; saved views record it. */
const COLUMN_VERSION = 5;
const columns: (CollectionColumn<PeopleExplorerRow> & { when?: (row: PeopleExplorerRow) => boolean })[] = [
  { key: "name", label: "Name", sortOnly: true, render: (p) => p.displayName, sortValue: (p) => p.displayName },
  { key: "lifespan", introducedVersion: 2, label: "Lifespan", compactLabel: "", compactRender: compactLifespan, render: lifespanText, sortValue: lifespanSortValue },
  { key: "places", introducedVersion: 4, when: hasPlaces, width: 220, label: "Places", compactLabel: "", render: p => placesText(p) ?? "—", compactRender: placesText },
  { key: "line", introducedVersion: 4, when: p => Boolean(p.relation), width: 170, label: "Line", compactLabel: "", render: p => p.relation ? <><span className="block">{p.relation.label}</span><span className="block text-xs text-muted-foreground">Generation {p.relation.generation}</span></> : "—", compactRender: p => p.relation?.label ?? null },
  { key: "state", introducedVersion: 2, width: 156, label: "Research state", compactLabel: "research", render: p => <ResearchMeter status={p.researchStatus}/>, compactRender: p => researchLabel(p.researchStatus), sortValue: p => researchStep(p.researchStatus) },
  { key: "sources", numeric: true, compactLabel: p => plural("source", "sources")(p.stats.sources), label: "Sources", render: (p) => p.stats.sources, sortValue: (p) => p.stats.sources },
  { key: "memories", numeric: true, width: 104, compactLabel: p => plural("memory", "memories")(p.stats.memories), label: "Memories", render: (p) => p.stats.memories, sortValue: (p) => p.stats.memories },
  { key: "stories", numeric: true, compactLabel: p => plural("story", "stories")(p.stats.stories), label: "Stories, drafts included", headerLabel: "Stories", render: (p) => p.stats.stories, sortValue: (p) => p.stats.stories },
  { key: "claims", introducedVersion: 5, when: p => p.facts?.claims !== undefined, numeric: true, label: "Claims", compactLabel: p => plural("claim", "claims")(p.facts?.claims), render: p => count(p.facts?.claims) },
  { key: "fsId", introducedVersion: 3, optionalSince: 3, label: "FamilySearch ID", headerLabel: "FS ID", compactLabel: "", render: p => familySearchId(p) ?? "—", compactRender: p => familySearchId(p) ?? null },
  { key: "events", introducedVersion: 3, optionalSince: 3, when: p => p.facts?.events !== undefined, numeric: true, label: "Timeline events", headerLabel: "Events", compactLabel: p => plural("event", "events")(p.facts?.events), render: p => count(p.facts?.events) },
  { key: "placeCount", introducedVersion: 3, optionalSince: 3, when: p => p.facts?.places !== undefined, numeric: true, label: "Places count", headerLabel: "Places", compactLabel: p => plural("place", "places")(p.facts?.places), render: p => count(p.facts?.places) },
  { key: "proof", introducedVersion: 3, optionalSince: 3, when: p => Boolean(p.proofLevel), label: "Proof level", compactLabel: "proof", render: p => p.proofLevel ?? "—" },
  { key: "documents", optionalSince: 3, numeric: true, compactLabel: p => plural("doc", "docs")(p.stats.documents), label: "Documents", headerLabel: "Docs", render: (p) => p.stats.documents, sortValue: (p) => p.stats.documents },
  { key: "imports", optionalSince: 3, numeric: true, compactLabel: p => plural("import", "imports")(p.stats.imports), label: "Imports", render: (p) => p.stats.imports, sortValue: (p) => p.stats.imports },
  { key: "lastImport", optionalSince: 3, fact: p => p.latestImport ? "prefix" : "bare", compactLabel: "Imported", label: "Last import (UTC)", render: (p) => p.latestImport ? <UtcDate value={p.latestImport.importedAt}/> : "Never imported", sortValue: (p) => p.latestImport?.importedAt || 0 },
  { key: "updated", introducedVersion: 3, optionalSince: 3, when: p => p.updatedAt !== undefined, fact: "prefix", compactLabel: "Updated", label: "Last updated (UTC)", render: p => p.updatedAt ? <UtcDate value={p.updatedAt}/> : "—" },
];
/** Only the orders the server can sort the whole tree by (convex/peopleExplorer.ts `peopleSort`). */
export const peopleSortKeys = ["name", "lifespan", "state", "sources", "imports", "memories", "documents", "stories", "lastImport"];
const livingStatus = (person: PeopleExplorerRow) => person.livingStatusUnknown ? "Living status unknown" : person.living ? "Living" : "Deceased";
const researchStates = RESEARCH_STATES;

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
  // Every column is passed so saved preferences survive; ones with no data yet are just not drawn.
  const present = columns.map(column => column.when ? { ...column, available: people.some(column.when) } : column);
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
      rows={people} columns={present} preferenceKey={preferenceKey} query={query} status={status} noun="people" identityLabel="Person" defaultGroup="" columnVersion={COLUMN_VERSION} primaryColumn="sources" loadMoreHref={loadMoreHref} onLoadMore={onLoadMore}
      groups={[
        { key: "living", label: "Living status", value: livingStatus },
        { key: "state", label: "Research state", value: (p) => p.researchStatus.replace(/_/g, " ") },
      ]}
      // The best photo of the person when the backend sends one; otherwise the archive mark.
      // eslint-disable-next-line @next/next/no-img-element -- signed private media URL; next/image cannot optimise it
      imageSlot={(p) => { const src = portraitSrc(p.portrait); return src ? <img src={src} alt="" loading="lazy" className="size-full rounded-sm object-cover" onError={e => { e.currentTarget.hidden = true; }} /> : null; }}
      // Names wrap on phones instead of being cut to "TEST · Eliza…".
      fullIdentity
      rowKey={(p) => String(p._id)} rowTitle={(p) => p.displayName} rowHref={(p) => `/app/people/${p.routeId}`}
      renderIdentity={(p) => { const pid = familySearchId(p); return <><span className="block font-sans text-lg font-semibold leading-tight text-foreground [overflow-wrap:anywhere]">{p.displayName}</span><span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted-foreground">{pid && <span className="rounded border border-border px-1.5 font-mono text-[11px] leading-5" title="FamilySearch ID"><span className="sr-only">FamilySearch ID </span>{pid}</span>}<span className={`inline-flex items-center gap-1 ${p.living && !p.livingStatusUnknown ? "text-annotation" : ""}`}><span aria-hidden="true" className={`size-1.5 rounded-full ${p.living && !p.livingStatusUnknown ? "bg-annotation" : p.livingStatusUnknown ? "border border-muted-foreground" : "bg-muted-foreground/60"}`}/>{livingStatus(p)}</span></span></>; }}
      // Only someone with no source at all still needs the "starting statement" reminder.
      renderDetail={p => p.creationProvenance?.evidenceStatus === "unsourced" && p.stats.sources === 0 ? (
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
