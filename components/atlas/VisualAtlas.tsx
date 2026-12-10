"use client";

import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import {
  BarChart3,
  Clock,
  FileSearch,
  FileText,
  FlaskConical,
  GitBranch,
  GitFork,
  Globe,
  History,
  Map as MapIcon,
  PieChart,
  SearchCheck,
  Users,
} from "lucide-react";
import { defaultFocusPersonId, indexAtlas, personName, resolveInitialPerson } from "@/lib/atlas/graph";
import { parseHeatmapLayer, type HeatmapLayer } from "@/lib/atlas/heatmapLayer";
import type { AtlasSnapshot, AtlasTable } from "@/lib/atlas/types";
import { AtlasEmptyState, FocusPersonPicker, PersonDossier, type AtlasMapRoutePatch, type AtlasViewProps } from "./AtlasParts";
import {
  LAB_ATLAS_VIEWS,
  PRIMARY_ATLAS_VIEWS,
  ATLAS_VIEWS,
  isHeatmapViewAlias,
  parseAtlasView,
  sanitizeAtlasPlaceParam,
  sanitizeAtlasSourceParam,
  type AtlasViewId,
} from "./atlasViews";
import { PedigreeView } from "./PedigreeView";
import { FanChartView } from "./FanChartView";
import { DescendancyView } from "./DescendancyView";
import { FamilyGroupSheetView } from "./FamilyGroupSheetView";
import { TimelineView } from "./TimelineView";
import { MigrationMapView } from "./MigrationMapView";
import { OriginsView } from "./OriginsView";
import { CoverageView } from "./CoverageView";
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
    case "origins": return <OriginsView {...props} />;
    case "coverage": return <CoverageView key={props.resetKey} {...props} />;
    case "xray": return <EvidenceXRayView {...props} />;
    case "fanclub": return <FanClubView {...props} />;
    case "detective": return <DetectiveBoardView {...props} />;
    case "place": return <PlaceTimeMachineView {...props} />;
  }
}

const VIEW_ICONS: Record<AtlasViewId, ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  pedigree: GitFork,
  fan: PieChart,
  descendancy: GitBranch,
  family: FileText,
  timeline: Clock,
  map: MapIcon,
  origins: Globe,
  coverage: BarChart3,
  xray: FileSearch,
  fanclub: Users,
  detective: SearchCheck,
  place: History,
};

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

export { resolveInitialPerson };

/** Single route-state URL writer so SSR, map/place/source controls, tab switches, and popstate never diverge. */
function writeUrl(
  state: {
    view: AtlasViewId;
    personId: string | null;
    explicitPerson: boolean;
    includeProposed: boolean;
    layer: HeatmapLayer;
    placeId: string | null;
    sourceId: string | null;
    heatmapMode: boolean;
  },
  mode: "push" | "replace" = "replace",
) {
  const params = new URLSearchParams(window.location.search);
  params.set("view", state.view === "map" && state.heatmapMode ? "heatmap" : state.view);
  if (state.explicitPerson && state.personId) params.set("person", state.personId);
  else params.delete("person");
  if (state.includeProposed) params.set("proposed", "1");
  else params.delete("proposed");

  if (state.view === "map") {
    if (state.layer !== "all") params.set("layer", state.layer);
    else params.delete("layer");
  } else {
    params.delete("layer");
  }

  if (state.view === "map" || state.view === "place") {
    const safePlace = sanitizeAtlasPlaceParam(state.placeId);
    if (safePlace) params.set("place", safePlace);
    else params.delete("place");
  } else {
    params.delete("place");
  }

  if (state.view === "xray") {
    const safeSource = sanitizeAtlasSourceParam(state.sourceId);
    if (safeSource) params.set("source", safeSource);
    else params.delete("source");
  } else {
    params.delete("source");
  }
  const nextUrl = `${window.location.pathname}?${params.toString()}`;
  const currentUrl = `${window.location.pathname}${window.location.search}`;
  if (nextUrl === currentUrl) return;
  if (mode === "push") window.history.pushState(null, "", nextUrl);
  else window.history.replaceState(null, "", nextUrl);
}

function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  items: readonly { id: T }[],
  index: number,
  onSelect: (id: T) => void,
  refs: Map<string, HTMLButtonElement | null>,
) {
  let nextIndex = -1;
  if (event.key === "ArrowRight") nextIndex = (index + 1) % items.length;
  else if (event.key === "ArrowLeft") nextIndex = (index - 1 + items.length) % items.length;
  else if (event.key === "Home") nextIndex = 0;
  else if (event.key === "End") nextIndex = items.length - 1;
  if (nextIndex === -1) return;
  event.preventDefault();
  const target = items[nextIndex];
  onSelect(target.id);
  refs.get(target.id)?.focus();
}

function requestedPersonExists(snapshot: AtlasSnapshot, requested: string | null): boolean {
  if (!requested) return false;
  if (indexAtlas(snapshot).people.has(requested)) return true;
  const lower = requested.toLowerCase();
  return snapshot.people.some((person) => Boolean(person.fsId && person.fsId.toLowerCase() === lower));
}

export function VisualAtlas({
  snapshot,
  initialView,
  initialPersonId,
  initialPlaceId = null,
  initialSourceId = null,
  initialLayer = "all",
  initialHeatmapMode = false,
  initialIncludeProposed = false,
}: {
  snapshot: AtlasSnapshot;
  initialView: AtlasViewId;
  initialPersonId: string | null;
  initialPlaceId?: string | null;
  initialSourceId?: string | null;
  initialLayer?: HeatmapLayer;
  initialHeatmapMode?: boolean;
  initialIncludeProposed?: boolean;
}) {
  const initialSafePlaceId =
    initialView === "map" || initialView === "place" ? sanitizeAtlasPlaceParam(initialPlaceId) : null;
  const initialSafeSourceId = initialView === "xray" ? sanitizeAtlasSourceParam(initialSourceId) : null;
  const initialSafeLayer: HeatmapLayer = initialView === "map" ? initialLayer : "all";
  const propKey = `${initialView}|${initialPersonId ?? ""}|${initialSafePlaceId ?? ""}|${initialSafeSourceId ?? ""}|${initialSafeLayer}|${initialHeatmapMode ? "1" : "0"}|${initialIncludeProposed ? "1" : "0"}|${snapshot.generatedAt}`;
  const initialPersonFound = requestedPersonExists(snapshot, initialPersonId);
  const initialMissingPerson = Boolean(initialPersonId && !initialPersonFound);
  const defaultFocus = resolveInitialPerson(snapshot, initialPersonId, initialIncludeProposed);
  const defaultLabOpen = LAB_ATLAS_VIEWS.some((row) => row.id === initialView);
  const [nav, setNav] = useState(() => ({
    propKey,
    view: initialView,
    focusId: defaultFocus,
    selectedId: defaultFocus,
    placeId: initialSafePlaceId,
    sourceId: initialSafeSourceId,
    layer: initialSafeLayer,
    heatmapMode: initialView === "map" && initialHeatmapMode,
    labOpen: defaultLabOpen,
    includeProposed: initialIncludeProposed,
    explicitPerson: initialPersonFound,
    missingRequestedPerson: initialMissingPerson,
    selectionEpoch: 0,
  }));
  const current =
    nav.propKey === propKey
      ? nav
      : {
          propKey,
          view: initialView,
          focusId: defaultFocus,
          selectedId: defaultFocus,
          placeId: initialSafePlaceId,
          sourceId: initialSafeSourceId,
          layer: initialSafeLayer,
          heatmapMode: initialView === "map" && initialHeatmapMode,
          labOpen: defaultLabOpen,
          includeProposed: initialIncludeProposed,
          explicitPerson: initialPersonFound,
          missingRequestedPerson: initialMissingPerson,
          selectionEpoch: nav.selectionEpoch + 1,
        };
  const { view, focusId, selectedId, placeId, sourceId, layer, heatmapMode, labOpen, includeProposed, missingRequestedPerson } = current;
  const index = indexAtlas(snapshot, includeProposed);
  const tabRefs = useRef(new Map<string, HTMLButtonElement | null>());

  // Keep view, focus, and deep-link lenses synchronized with browser back/forward navigation.
  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const rawView = params.get("view") ?? undefined;
      const nextView = parseAtlasView(rawView);
      const nextProposed = params.get("proposed") === "1";
      const requestedPerson = params.get("person");
      const found = requestedPersonExists(snapshot, requestedPerson);
      const resolved = resolveInitialPerson(snapshot, requestedPerson, nextProposed);
      setNav((prev) => ({
        propKey,
        view: nextView,
        focusId: resolved,
        selectedId: resolved,
        placeId: nextView === "map" || nextView === "place" ? sanitizeAtlasPlaceParam(params.get("place")) : null,
        sourceId: nextView === "xray" ? sanitizeAtlasSourceParam(params.get("source")) : null,
        layer: nextView === "map" ? parseHeatmapLayer(params.get("layer")) : "all",
        heatmapMode: nextView === "map" && isHeatmapViewAlias(rawView),
        labOpen: prev.labOpen || LAB_ATLAS_VIEWS.some((row) => row.id === nextView),
        includeProposed: nextProposed,
        explicitPerson: found,
        missingRequestedPerson: Boolean(requestedPerson && !found),
        selectionEpoch: prev.selectionEpoch + 1,
      }));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [snapshot, propKey]);

  const setSelectedId = (nextSelectedId: string | null) => {
    setNav({ ...current, propKey, selectedId: nextSelectedId });
  };
  const toggleLab = () => {
    setNav({ ...current, propKey, labOpen: !current.labOpen });
  };
  const toggleProposed = (nextProposed: boolean) => {
    const nextFocus = current.explicitPerson
      ? current.focusId
      : defaultFocusPersonId(snapshot, nextProposed) ?? current.focusId;
    const nextState = {
      ...current,
      propKey,
      includeProposed: nextProposed,
      focusId: nextFocus,
      selectedId: current.explicitPerson ? current.selectedId : nextFocus,
      selectionEpoch: current.selectionEpoch + 1,
    };
    setNav(nextState);
    if (nextFocus) {
      writeUrl(
        {
          view: nextState.view,
          personId: nextFocus,
          explicitPerson: nextState.explicitPerson,
          includeProposed: nextProposed,
          layer: nextState.layer,
          placeId: nextState.placeId,
          sourceId: nextState.sourceId,
          heatmapMode: nextState.heatmapMode,
        },
        "replace",
      );
    }
  };
  const chooseView = (next: AtlasViewId) => {
    // Clicking Migration Map tab explicitly exits heatmap-only alias mode; leaving a view clears its unrelated deep links.
    const leavingMap = next !== "map";
    const keepsPlace = (next === "map" || next === "place") && Boolean(current.placeId && index.places.has(current.placeId));
    const keepsSource = next === "xray" && Boolean(current.sourceId && index.sources.has(current.sourceId));
    const nextState = {
      ...current,
      propKey,
      view: next,
      layer: leavingMap ? ("all" as HeatmapLayer) : current.layer,
      placeId: keepsPlace ? current.placeId : null,
      sourceId: keepsSource ? current.sourceId : null,
      heatmapMode: false,
      labOpen: current.labOpen || LAB_ATLAS_VIEWS.some((row) => row.id === next),
    };
    setNav(nextState);
    if (current.focusId) {
      writeUrl(
        {
          view: nextState.view,
          personId: current.focusId,
          explicitPerson: nextState.explicitPerson,
          includeProposed: nextState.includeProposed,
          layer: nextState.layer,
          placeId: nextState.placeId,
          sourceId: nextState.sourceId,
          heatmapMode: nextState.heatmapMode,
        },
        "push",
      );
    }
  };
  const updateMapRoute = (patch: AtlasMapRoutePatch) => {
    const nextLayer = patch.layer !== undefined ? patch.layer : current.layer;
    const rawPlaceId = patch.placeId !== undefined ? sanitizeAtlasPlaceParam(patch.placeId) : current.placeId;
    const nextPlaceId = rawPlaceId && index.places.has(rawPlaceId) ? rawPlaceId : null;
    const nextHeatmapMode = patch.heatmapMode !== undefined ? patch.heatmapMode : current.heatmapMode;
    const nextState = {
      ...current,
      propKey,
      layer: nextLayer,
      placeId: nextPlaceId,
      heatmapMode: nextHeatmapMode,
    };
    setNav(nextState);
    if (current.focusId && current.view === "map") {
      writeUrl(
        {
          view: "map",
          personId: current.focusId,
          explicitPerson: current.explicitPerson,
          includeProposed: current.includeProposed,
          layer: nextLayer,
          placeId: nextPlaceId,
          sourceId: null,
          heatmapMode: nextHeatmapMode,
        },
        "replace",
      );
    }
  };
  const updatePlaceRoute = (nextPlace: string | null) => {
    const sanitized = sanitizeAtlasPlaceParam(nextPlace);
    const safePlace = sanitized && index.places.has(sanitized) ? sanitized : null;
    const nextState = { ...current, propKey, placeId: safePlace };
    setNav(nextState);
    if (current.focusId && (current.view === "place" || current.view === "map")) {
      writeUrl(
        {
          view: current.view,
          personId: current.focusId,
          explicitPerson: current.explicitPerson,
          includeProposed: current.includeProposed,
          layer: current.layer,
          placeId: safePlace,
          sourceId: null,
          heatmapMode: current.heatmapMode,
        },
        "push",
      );
    }
  };
  const updateSourceRoute = (nextSource: string | null) => {
    const sanitized = sanitizeAtlasSourceParam(nextSource);
    const safeSource = sanitized && index.sources.has(sanitized) ? sanitized : null;
    const nextState = { ...current, propKey, sourceId: safeSource };
    setNav(nextState);
    if (current.focusId && current.view === "xray") {
      writeUrl(
        {
          view: "xray",
          personId: current.focusId,
          explicitPerson: current.explicitPerson,
          includeProposed: current.includeProposed,
          layer: "all",
          placeId: null,
          sourceId: safeSource,
          heatmapMode: false,
        },
        "push",
      );
    }
  };
  const focus = (personId: string) => {
    const nextState = {
      ...current,
      propKey,
      focusId: personId,
      selectedId: personId,
      explicitPerson: true,
      missingRequestedPerson: false,
      selectionEpoch: current.selectionEpoch + 1,
    };
    setNav(nextState);
    writeUrl(
      {
        view: nextState.view,
        personId,
        explicitPerson: true,
        includeProposed: nextState.includeProposed,
        layer: nextState.layer,
        placeId: nextState.placeId,
        sourceId: nextState.sourceId,
        heatmapMode: nextState.heatmapMode,
      },
      "push",
    );
  };

  if (!snapshot.people.length || !focusId) {
    const missingKinds = [
      initialPersonId && !requestedPersonExists(snapshot, initialPersonId) ? "person" : null,
      initialSafePlaceId && !index.places.has(initialSafePlaceId) ? "place" : null,
      initialSafeSourceId && !index.sources.has(initialSafeSourceId) ? "source" : null,
    ].filter(Boolean);
    const emptyNotice = missingKinds.length
      ? `The linked ${missingKinds.join(" / ")} is not in this loaded Atlas snapshot${snapshot.limits.persons.capped ? " (people hit the Atlas snapshot cap)" : ""}.`
      : null;
    return <AtlasEmptyState notice={emptyNotice} />;
  }

  const definition = ATLAS_VIEWS.find((row) => row.id === view)!;
  const proposedRelationships = snapshot.relationships.filter((row) => row.reviewStatus === "proposed").length;
  const acceptedRelationships = snapshot.relationships.filter((row) => row.reviewStatus === "accepted" || row.reviewStatus === "ai_accepted").length;
  const unreviewedRelationships = snapshot.relationships.length - proposedRelationships - acceptedRelationships;
  const cappedTables = (Object.keys(snapshot.limits) as AtlasTable[]).filter((table) => snapshot.limits[table].capped);
  const scanStoppedEarly = cappedTables.some((table) => snapshot.limits[table].scanIncomplete);
  const byteTrimmed = cappedTables.some((table) => snapshot.limits[table].byteTrimmed);
  const fullWidth = view === "detective" || view === "xray" || view === "map";
  const primaryActive = PRIMARY_ATLAS_VIEWS.some((row) => row.id === view);
  const labActive = LAB_ATLAS_VIEWS.some((row) => row.id === view);
  const activeTabMounted = primaryActive || labOpen;

  return (
    <div className="grid gap-4 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="font-display text-4xl font-semibold leading-tight text-foreground sm:text-5xl">Visual Atlas</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Your family drawn twelve ways from what the vault records:{" "}
            <span className="font-mono tabular-nums text-foreground">{snapshot.people.length.toLocaleString("en-US")}</span> people,{" "}
            {unreviewedRelationships === 0 ? (
              <>
                <span className="font-mono tabular-nums text-foreground">{acceptedRelationships.toLocaleString("en-US")}</span> accepted{" "}
                {acceptedRelationships === 1 ? "relationship" : "relationships"}
              </>
            ) : acceptedRelationships === 0 && proposedRelationships === 0 ? (
              <>
                <span className="font-mono tabular-nums text-foreground">{unreviewedRelationships.toLocaleString("en-US")}</span> unreviewed{" "}
                {unreviewedRelationships === 1 ? "relationship" : "relationships"}
              </>
            ) : (
              <>
                <span className="font-mono tabular-nums text-foreground">{acceptedRelationships.toLocaleString("en-US")}</span> accepted,{" "}
                <span className="font-mono tabular-nums text-foreground">{unreviewedRelationships.toLocaleString("en-US")}</span> unreviewed{" "}
                {unreviewedRelationships === 1 && acceptedRelationships === 0 ? "relationship" : "relationships"}
              </>
            )}
            {proposedRelationships > 0 && (
              <> (<span className="font-mono tabular-nums text-foreground">{proposedRelationships.toLocaleString("en-US")}</span> proposed)</>
            )},{" "}
            <span className="font-mono tabular-nums text-foreground">{snapshot.events.length.toLocaleString("en-US")}</span> events and{" "}
            <span className="font-mono tabular-nums text-foreground">{snapshot.sources.length.toLocaleString("en-US")}</span> sources.
          </p>
          {/* The vault status sits under the headline, never above it. */}
          <p className="mt-2 text-xs text-muted-foreground">Vault · read-only</p>
        </div>
        {proposedRelationships > 0 && (
          <button
            type="button"
            aria-pressed={includeProposed}
            onClick={() => toggleProposed(!includeProposed)}
            className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary ${
              includeProposed
                ? "border-annotation bg-annotation-surface text-foreground"
                : "border-edge bg-card text-foreground hover:bg-muted"
            }`}
          >
            {includeProposed ? "Showing proposed links" : "Include proposed links"}
            <span className="font-mono text-xs text-muted-foreground">{proposedRelationships.toLocaleString("en-US")}</span>
          </button>
        )}
      </header>

      {proposedRelationships > 0 && !includeProposed && acceptedRelationships === 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/60 bg-annotation-surface px-4 py-3 text-sm text-foreground print:hidden">
          <p className="min-w-0 flex-1">
            This vault has <span className="font-mono">{proposedRelationships.toLocaleString("en-US")}</span> imported or harvested{" "}
            {proposedRelationships === 1 ? "relationship" : "relationships"} pending review (0 accepted yet),{" "}
            {unreviewedRelationships === 0
              ? "so established views show no family links."
              : "so proposed links stay hidden until you include or accept them."}
          </p>
          <button
            type="button"
            onClick={() => toggleProposed(true)}
            className="inline-flex min-h-11 shrink-0 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-primary"
          >
            Show proposed links in views
          </button>
        </div>
      )}

      {includeProposed && proposedRelationships > 0 && (
        <p role="status" className="rounded-lg border border-dashed border-annotation/70 bg-annotation-surface px-4 py-2.5 text-sm text-foreground print:hidden">
          Viewing proposed links alongside established family. Every proposed relationship is marked <span className="font-mono text-xs text-annotation">Proposed</span> until you review and accept it.
        </p>
      )}

      {missingRequestedPerson && (
        <p role="status" className="rounded-lg border border-accent/60 bg-annotation-surface px-4 py-3 text-sm text-foreground print:hidden">
          The linked person is not in this loaded Atlas snapshot
          {snapshot.limits.persons.capped ? " (people hit the Atlas snapshot cap)" : ""}. Showing{" "}
          <span className="font-medium">{personName(index.people.get(focusId))}</span> instead.
        </p>
      )}

      {cappedTables.length > 0 && (
        <p role="status" className="rounded-lg border border-accent/50 bg-annotation-surface px-4 py-3 text-sm text-foreground print:hidden">
          {scanStoppedEarly
            ? "Scanning stopped before every table finished. Loaded "
            : byteTrimmed
              ? "This vault exceeded the Atlas snapshot size limit and was trimmed to fit. Loaded "
              : "This vault is larger than the Atlas reads at once. Loaded "}
          {cappedTables.map((table, i) => (
            <span key={table}>
              {i > 0 && (i === cappedTables.length - 1 ? " and " : ", ")}
              <span className="font-mono">{snapshot.limits[table].loaded.toLocaleString("en-US")}</span> {TABLE_LABELS[table]}
            </span>
          ))}
          ; some links or evidence may be omitted from these views. Every record stays complete in People and Places.
        </p>
      )}

      <div className="print:hidden">
        <FocusPersonPicker snapshot={snapshot} focusId={focusId} onFocus={focus} />
      </div>

      <nav aria-label="Atlas views" className="grid gap-2 print:hidden">
        <div role="tablist" aria-label="Primary views" className="flex snap-x snap-mandatory gap-1 overflow-x-auto scroll-smooth rounded-lg border border-border bg-muted/60 p-1">
          {PRIMARY_ATLAS_VIEWS.map((row, idx) => {
            const active = row.id === view;
            const Icon = VIEW_ICONS[row.id];
            return (
              <button
                key={row.id}
                ref={(el) => { tabRefs.current.set(row.id, el); }}
                id={`atlas-tab-${row.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="atlas-view-panel"
                tabIndex={active || (!primaryActive && idx === 0) ? 0 : -1}
                title={row.summary}
                onClick={() => chooseView(row.id)}
                onKeyDown={(event) => handleTabListKeyDown(event, PRIMARY_ATLAS_VIEWS, idx, chooseView, tabRefs.current)}
                className={`inline-flex min-h-11 shrink-0 snap-start items-center gap-2 whitespace-nowrap rounded-md px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary sm:px-4 ${
                  active ? "bg-card text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-card/70 hover:text-foreground"
                }`}
              >
                <Icon className="size-4 shrink-0" aria-hidden={true} />
                <span>{row.label}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={labOpen}
            aria-controls="atlas-lab-views"
            onClick={toggleLab}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-dashed border-edge px-4 text-sm font-medium text-annotation hover:bg-annotation-surface focus-visible:outline-2 focus-visible:outline-primary"
          >
            <FlaskConical className="size-4" aria-hidden="true" /> Explorer Lab
            <span className="font-mono text-[11px]">{LAB_ATLAS_VIEWS.length}</span>
          </button>
          {labOpen && (
            <div id="atlas-lab-views" role="tablist" aria-label="Explorer Lab views" className="flex flex-wrap gap-2">
              {LAB_ATLAS_VIEWS.map((row, idx) => {
                const active = row.id === view;
                const Icon = VIEW_ICONS[row.id];
                return (
                  <button
                    key={row.id}
                    ref={(el) => { tabRefs.current.set(row.id, el); }}
                    id={`atlas-tab-${row.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls="atlas-view-panel"
                    tabIndex={active || (!labActive && idx === 0) ? 0 : -1}
                    title={row.summary}
                    onClick={() => chooseView(row.id)}
                    onKeyDown={(event) => handleTabListKeyDown(event, LAB_ATLAS_VIEWS, idx, chooseView, tabRefs.current)}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm focus-visible:outline-2 focus-visible:outline-primary sm:px-4 ${
                      active ? "border-annotation bg-annotation-surface text-foreground" : "border-edge bg-card text-foreground hover:bg-muted"
                    }`}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden={true} />
                    <span>{row.label}</span>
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
        <div
          id="atlas-view-panel"
          role="tabpanel"
          aria-labelledby={activeTabMounted ? `atlas-tab-${view}` : undefined}
          aria-label={activeTabMounted ? undefined : definition.label}
          className="min-w-0"
        >
          {renderView(view, {
            snapshot,
            focusId,
            selectedId,
            includeProposed,
            selectionEpoch: current.selectionEpoch,
            resetKey: current.propKey,
            initialPlaceId: placeId,
            initialSourceId: sourceId,
            initialLayer: layer,
            initialHeatmapMode: heatmapMode,
            onMapRouteChange: updateMapRoute,
            onPlaceChange: updatePlaceRoute,
            onSourceChange: updateSourceRoute,
            onSelect: setSelectedId,
            onFocus: focus,
          })}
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
