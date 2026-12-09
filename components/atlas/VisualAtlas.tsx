"use client";

import { useCallback, useState, type ReactNode } from "react";
import { FlaskConical } from "lucide-react";
import { defaultFocusPersonId, indexAtlas, personName } from "@/lib/atlas/graph";
import type { AtlasSnapshot, AtlasTable } from "@/lib/atlas/types";
import { AtlasEmptyState, FocusPersonPicker, PersonDossier, type AtlasViewProps } from "./AtlasParts";
import { LAB_ATLAS_VIEWS, PRIMARY_ATLAS_VIEWS, ATLAS_VIEWS, type AtlasViewId } from "./atlasViews";
import { PedigreeView } from "./PedigreeView";
import { FanChartView } from "./FanChartView";
import { DescendancyView } from "./DescendancyView";
import { FamilyGroupSheetView } from "./FamilyGroupSheetView";
import { TimelineView } from "./TimelineView";
import { MigrationMapView } from "./MigrationMapView";
import { EvidenceXRayView } from "./EvidenceXRayView";
import { FanClubView } from "./FanClubView";
import { DetectiveBoardView } from "./DetectiveBoardView";
import { PlaceTimeMachineView } from "./PlaceTimeMachineView";

function renderView(view: AtlasViewId, props: AtlasViewProps): ReactNode {
  switch (view) {
    case "pedigree": return <PedigreeView {...props} />;
    case "fan": return <FanChartView {...props} />;
    case "descendancy": return <DescendancyView {...props} />;
    case "family": return <FamilyGroupSheetView {...props} />;
    case "timeline": return <TimelineView {...props} />;
    case "map": return <MigrationMapView {...props} />;
    case "xray": return <EvidenceXRayView {...props} />;
    case "fanclub": return <FanClubView {...props} />;
    case "detective": return <DetectiveBoardView {...props} />;
    case "place": return <PlaceTimeMachineView {...props} />;
  }
}

const TABLE_LABELS: Record<AtlasTable, string> = {
  persons: "people",
  relationships: "relationships",
  events: "events",
  personEvents: "event roles",
  places: "places",
  sources: "sources",
  citations: "citations",
  citationLinks: "citation links",
  sourceFacts: "claims",
  connections: "connections",
  historicalContext: "history notes",
};

/** A person id or FamilySearch ID from the URL, else a sensible default. */
export function resolveInitialPerson(snapshot: AtlasSnapshot, requested: string | null): string | null {
  if (requested) {
    if (indexAtlas(snapshot).people.has(requested)) return requested;
    const byFsId = snapshot.people.find((person) => person.fsId && person.fsId.toLowerCase() === requested.toLowerCase());
    if (byFsId) return byFsId.id;
  }
  return defaultFocusPersonId(snapshot);
}

/** Keep the URL shareable without a navigation round trip. */
function writeUrl(view: AtlasViewId, personId: string) {
  const params = new URLSearchParams(window.location.search);
  params.set("view", view);
  params.set("person", personId);
  window.history.replaceState(window.history.state, "", `${window.location.pathname}?${params.toString()}`);
}

export function VisualAtlas({
  snapshot,
  initialView,
  initialPersonId,
}: {
  snapshot: AtlasSnapshot;
  initialView: AtlasViewId;
  initialPersonId: string | null;
}) {
  const index = indexAtlas(snapshot);
  const [view, setView] = useState<AtlasViewId>(initialView);
  const [focusId, setFocusId] = useState<string | null>(() => resolveInitialPerson(snapshot, initialPersonId));
  const [selectedId, setSelectedId] = useState<string | null>(focusId);
  const [labOpen, setLabOpen] = useState(LAB_ATLAS_VIEWS.some((row) => row.id === initialView));

  const chooseView = useCallback((next: AtlasViewId) => {
    setView(next);
    if (focusId) writeUrl(next, focusId);
  }, [focusId]);
  const focus = useCallback((personId: string) => {
    setFocusId(personId);
    setSelectedId(personId);
    writeUrl(view, personId);
  }, [view]);

  if (!snapshot.people.length || !focusId) return <AtlasEmptyState />;

  const definition = ATLAS_VIEWS.find((row) => row.id === view)!;
  const cappedTables = (Object.keys(snapshot.limits) as AtlasTable[]).filter((table) => snapshot.limits[table].capped);
  const fullWidth = view === "detective" || view === "xray" || view === "map";

  return (
    <div className="grid gap-4 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <p className="font-mono text-xs text-muted-foreground">Vault · read-only</p>
          <h1 className="font-display text-4xl font-semibold leading-tight text-foreground sm:text-5xl">Visual Atlas</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Your family drawn ten ways from what the vault records:{" "}
            <span className="font-mono tabular-nums text-foreground">{snapshot.people.length.toLocaleString("en-US")}</span> people,{" "}
            <span className="font-mono tabular-nums text-foreground">{snapshot.relationships.length.toLocaleString("en-US")}</span> relationships,{" "}
            <span className="font-mono tabular-nums text-foreground">{snapshot.events.length.toLocaleString("en-US")}</span> events and{" "}
            <span className="font-mono tabular-nums text-foreground">{snapshot.sources.length.toLocaleString("en-US")}</span> sources.
          </p>
        </div>
      </header>

      {cappedTables.length > 0 && (
        <p role="status" className="rounded-lg border border-accent/50 bg-annotation-surface px-4 py-3 text-sm text-foreground print:hidden">
          This vault is larger than the Atlas reads at once. Showing the first{" "}
          {cappedTables.map((table, i) => (
            <span key={table}>{i > 0 && (i === cappedTables.length - 1 ? " and " : ", ")}<span className="font-mono">{snapshot.limits[table].cap.toLocaleString("en-US")}</span> {TABLE_LABELS[table]}</span>
          ))}
          ; some links may be missing from these views. Every record stays complete in People and Places.
        </p>
      )}

      <div className="print:hidden">
        <FocusPersonPicker snapshot={snapshot} focusId={focusId} onFocus={focus} />
      </div>

      <nav aria-label="Atlas views" className="grid gap-2 print:hidden">
        <div role="tablist" aria-label="Primary views" className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-muted/60 p-1">
          {PRIMARY_ATLAS_VIEWS.map((row) => {
            const active = row.id === view;
            return (
              <button
                key={row.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={row.summary}
                onClick={() => chooseView(row.id)}
                className={`min-h-11 shrink-0 rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                  active ? "bg-card text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-card/70 hover:text-foreground"
                }`}
              >
                {row.label}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={labOpen}
            aria-controls="atlas-lab-views"
            onClick={() => setLabOpen((open) => !open)}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-dashed border-accent/70 px-4 text-sm font-medium text-annotation hover:bg-annotation-surface focus-visible:outline-2 focus-visible:outline-primary"
          >
            <FlaskConical className="size-4" aria-hidden="true" /> Explorer Lab
            <span className="font-mono text-[11px]">{LAB_ATLAS_VIEWS.length}</span>
          </button>
          {labOpen && (
            <div id="atlas-lab-views" role="tablist" aria-label="Explorer Lab views" className="flex flex-wrap gap-2">
              {LAB_ATLAS_VIEWS.map((row) => {
                const active = row.id === view;
                return (
                  <button
                    key={row.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={row.summary}
                    onClick={() => chooseView(row.id)}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm focus-visible:outline-2 focus-visible:outline-primary ${
                      active ? "border-annotation bg-annotation-surface text-foreground" : "border-border bg-card text-foreground hover:bg-muted"
                    }`}
                  >
                    {row.label}
                    <span className="rounded-sm border border-accent/60 px-1 font-mono text-[10px] text-annotation">Lab</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {definition.tier === "lab" ? "Explorer Lab · an experiment that may be promoted or retired. " : ""}
          {definition.summary}
        </p>
      </nav>

      <div className={fullWidth ? "grid gap-4" : "grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]"}>
        <div role="tabpanel" aria-label={definition.label} className="min-w-0">
          {renderView(view, { snapshot, focusId, selectedId, onSelect: setSelectedId, onFocus: focus })}
        </div>
        <div className={`${fullWidth ? "max-w-xl" : "xl:sticky xl:top-4 xl:self-start"} print:hidden`}>
          <PersonDossier snapshot={snapshot} personId={selectedId} focusId={focusId} onSelect={setSelectedId} onFocus={focus} />
        </div>
      </div>
      <p className="font-mono text-[11px] text-muted-foreground print:hidden">
        Focus: {personName(index.people.get(focusId))} · read {new Date(snapshot.generatedAt).toISOString().slice(0, 16).replace("T", " ")} UTC
      </p>
    </div>
  );
}
