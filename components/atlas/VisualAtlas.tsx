"use client";

import { startTransition, useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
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
import { clampLensYear, computeYearLensBounds, evaluateYearLens } from "@/lib/atlas/yearLens";
import { pushHistoryUrl, replaceHistoryUrl } from "@/lib/router-history";
import { safeIsoString } from "@/lib/timestamps";
import { HelpToggle, type HelpLegendItem } from "@/components/design";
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
import { atlasViewComponent, preloadAtlasViews } from "./atlasViewChunks";
import { YearLensBar } from "./YearLensBar";

/** Views that share the synchronized Year Lens. */
export const YEAR_LENS_VIEWS: readonly AtlasViewId[] = ["fan", "map", "timeline"];

function renderView(view: AtlasViewId, props: AtlasViewProps, lensYear: number | null = null): ReactNode {
  const View = atlasViewComponent(view);
  // Coverage remounts on a new route prop key; only Year Lens views take the lens year.
  return <View key={view === "coverage" ? props.resetKey : undefined} {...props} {...(YEAR_LENS_VIEWS.includes(view) ? { lensYear } : {})} />;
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

/** The Ink & Pencil key shared by every Atlas view. */
const INK_AND_PENCIL_LEGEND: HelpLegendItem[] = [
  { mark: <svg viewBox="0 0 20 4" className="h-1 w-5"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="2" /></svg>, label: "Solid ink: sourced, established" },
  { mark: <svg viewBox="0 0 20 4" className="h-1 w-5 text-annotation"><line x1="0" y1="2" x2="20" y2="2" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" /></svg>, label: "Dashed pencil: unsourced or proposed" },
  { mark: <span className="font-mono font-semibold text-destructive">≠</span>, label: "Conflicting claims" },
  { mark: <span className="font-display text-base leading-none text-muted-foreground">“”</span>, label: "Hearsay or family tradition" },
];

type VaultCounts = { snapshot: AtlasSnapshot; acceptedRelationships: number; unreviewedRelationships: number; proposedRelationships: number };

/** Full vault breakdown, kept inside the `?` panel instead of a paragraph above the chart. */
const VAULT_COUNT_ROWS: readonly [string, (counts: VaultCounts) => number][] = [
  ["People", ({ snapshot }) => snapshot.people.length],
  ["Accepted links", ({ acceptedRelationships }) => acceptedRelationships],
  ["Unreviewed links", ({ unreviewedRelationships }) => unreviewedRelationships],
  ["Proposed links", ({ proposedRelationships }) => proposedRelationships],
  ["Events", ({ snapshot }) => snapshot.events.length],
  ["Sources", ({ snapshot }) => snapshot.sources.length],
];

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
  if (mode === "push") pushHistoryUrl(nextUrl);
  else replaceHistoryUrl(nextUrl);
}

/** Write only `?year=`; every other route param (view, person, proposed, place, layer…) is left untouched. */
function writeYearParam(year: number | null) {
  const params = new URLSearchParams(window.location.search);
  if (year === null) params.delete("year");
  else params.set("year", String(year));
  const query = params.toString();
  const nextUrl = `${window.location.pathname}${query ? `?${query}` : ""}`;
  if (nextUrl === `${window.location.pathname}${window.location.search}`) return;
  replaceHistoryUrl(nextUrl);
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

/** The Atlas route state: which view, who is in focus, and which deep links are open. */
type AtlasNav = {
  propKey: string;
  view: AtlasViewId;
  focusId: string | null;
  selectedId: string | null;
  placeId: string | null;
  sourceId: string | null;
  layer: HeatmapLayer;
  heatmapMode: boolean;
  labOpen: boolean;
  includeProposed: boolean;
  explicitPerson: boolean;
  missingRequestedPerson: boolean;
  selectionEpoch: number;
};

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
  initialLensYear = null,
}: {
  snapshot: AtlasSnapshot;
  initialView: AtlasViewId;
  initialPersonId: string | null;
  initialPlaceId?: string | null;
  initialSourceId?: string | null;
  initialLayer?: HeatmapLayer;
  initialHeatmapMode?: boolean;
  initialIncludeProposed?: boolean;
  /** Optional server-provided `?year=`; the client also reads it from the URL after hydration. */
  initialLensYear?: number | null;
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
  const routeNav = (selectionEpoch: number): AtlasNav => ({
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
    selectionEpoch,
  });
  const [nav, setNav] = useState(() => routeNav(0));
  // New route props start the Atlas over from them.
  const resolveNav = (prev: AtlasNav): AtlasNav => (prev.propKey === propKey ? prev : routeNav(prev.selectionEpoch + 1));
  const current = resolveNav(nav);
  // The newest route state asked for. A tab switch waits in a transition while its view chunk downloads,
  // so `current` can still be the old view: a Lab, selection or focus change made meanwhile builds on
  // the newest state, in React state through an updater and in the URL through this ref.
  const requestedNav = useRef<AtlasNav | null>(null);
  const updateNav = (change: (base: AtlasNav) => AtlasNav, transition = false): AtlasNav => {
    const next = change(resolveNav(requestedNav.current ?? nav));
    requestedNav.current = next;
    const apply = () => setNav((prev) => change(resolveNav(prev)));
    if (transition) startTransition(apply);
    else apply();
    return next;
  };
  const { view, focusId, selectedId, placeId, sourceId, layer, heatmapMode, labOpen, includeProposed, missingRequestedPerson } = current;
  const index = indexAtlas(snapshot, includeProposed);
  const lensBounds = useMemo(() => computeYearLensBounds(snapshot), [snapshot]);
  const [lensYearState, setLensYearState] = useState<number | null>(() => clampLensYear(initialLensYear, lensBounds));
  const lensYear = clampLensYear(lensYearState, lensBounds);
  const lensReading = useMemo(() => (lensYear === null ? null : evaluateYearLens(snapshot, lensYear)), [snapshot, lensYear]);
  const changeLensYear = (next: number | null) => {
    const safe = clampLensYear(next, lensBounds);
    setLensYearState(safe);
    writeYearParam(safe);
  };
  const tabRefs = useRef(new Map<string, HTMLButtonElement | null>());

  // `?year=` deep links: read after hydration (the server page does not pass it), and follow back/forward.
  useEffect(() => {
    const readYear = (fromNavigation: boolean) => {
      const raw = new URLSearchParams(window.location.search).get("year");
      if (raw === null && !fromNavigation) return;
      setLensYearState(raw === null ? null : clampLensYear(raw, lensBounds));
    };
    readYear(false);
    const onPop = () => readYear(true);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [lensBounds]);
  // Once hydrated, fetch the other view chunks while the browser is idle so tab switches never wait.
  useEffect(() => {
    const prefetch = () => void preloadAtlasViews().catch(() => undefined);
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(prefetch, 200);
      return () => window.clearTimeout(timer);
    }
    const handle = window.requestIdleCallback(prefetch);
    return () => window.cancelIdleCallback(handle);
  }, []);
  const stripRef = useRef<HTMLDivElement>(null);

  // Keep the active lens visible inside the sideways strip without scrolling the page.
  useEffect(() => {
    const strip = stripRef.current;
    const tab = tabRefs.current.get(view);
    if (!strip || !tab || !strip.contains(tab)) return;
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left >= strip.scrollLeft && right <= strip.scrollLeft + strip.clientWidth) return;
    strip.scrollLeft = Math.max(0, left - 8);
  }, [view]);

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
      updateNav((prev) => ({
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
      }), true);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // updateNav reads only refs, state setters and values that change with snapshot or propKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, propKey]);

  const setSelectedId = (nextSelectedId: string | null) => {
    updateNav((base) => ({ ...base, selectedId: nextSelectedId }));
  };
  const toggleLab = () => {
    updateNav((base) => ({ ...base, labOpen: !base.labOpen }));
  };
  const toggleProposed = (nextProposed: boolean) => {
    const nextState = updateNav((base) => {
      const nextFocus = base.explicitPerson ? base.focusId : defaultFocusPersonId(snapshot, nextProposed) ?? base.focusId;
      return {
        ...base,
        includeProposed: nextProposed,
        focusId: nextFocus,
        selectedId: base.explicitPerson ? base.selectedId : nextFocus,
        selectionEpoch: base.selectionEpoch + 1,
      };
    });
    const nextFocus = nextState.focusId;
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
    // A transition keeps the current view on screen until a view chunk that is still loading arrives.
    const nextState = updateNav((base) => {
      const baseIndex = indexAtlas(snapshot, base.includeProposed);
      const keepsPlace = (next === "map" || next === "place") && Boolean(base.placeId && baseIndex.places.has(base.placeId));
      const keepsSource = next === "xray" && Boolean(base.sourceId && baseIndex.sources.has(base.sourceId));
      return {
        ...base,
        view: next,
        layer: leavingMap ? ("all" as HeatmapLayer) : base.layer,
        placeId: keepsPlace ? base.placeId : null,
        sourceId: keepsSource ? base.sourceId : null,
        heatmapMode: false,
        labOpen: base.labOpen || LAB_ATLAS_VIEWS.some((row) => row.id === next),
      };
    }, true);
    if (nextState.focusId) {
      writeUrl(
        {
          view: nextState.view,
          personId: nextState.focusId,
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
    const nextState = updateNav((base) => {
      const rawPlaceId = patch.placeId !== undefined ? sanitizeAtlasPlaceParam(patch.placeId) : base.placeId;
      return {
        ...base,
        layer: patch.layer !== undefined ? patch.layer : base.layer,
        placeId: rawPlaceId && indexAtlas(snapshot, base.includeProposed).places.has(rawPlaceId) ? rawPlaceId : null,
        heatmapMode: patch.heatmapMode !== undefined ? patch.heatmapMode : base.heatmapMode,
      };
    });
    if (nextState.focusId && nextState.view === "map") {
      writeUrl(
        {
          view: "map",
          personId: nextState.focusId,
          explicitPerson: nextState.explicitPerson,
          includeProposed: nextState.includeProposed,
          layer: nextState.layer,
          placeId: nextState.placeId,
          sourceId: null,
          heatmapMode: nextState.heatmapMode,
        },
        "replace",
      );
    }
  };
  const updatePlaceRoute = (nextPlace: string | null) => {
    const sanitized = sanitizeAtlasPlaceParam(nextPlace);
    const nextState = updateNav((base) => ({
      ...base,
      placeId: sanitized && indexAtlas(snapshot, base.includeProposed).places.has(sanitized) ? sanitized : null,
    }));
    if (nextState.focusId && (nextState.view === "place" || nextState.view === "map")) {
      writeUrl(
        {
          view: nextState.view,
          personId: nextState.focusId,
          explicitPerson: nextState.explicitPerson,
          includeProposed: nextState.includeProposed,
          layer: nextState.layer,
          placeId: nextState.placeId,
          sourceId: null,
          heatmapMode: nextState.heatmapMode,
        },
        "push",
      );
    }
  };
  const updateSourceRoute = (nextSource: string | null) => {
    const sanitized = sanitizeAtlasSourceParam(nextSource);
    const nextState = updateNav((base) => ({
      ...base,
      sourceId: sanitized && indexAtlas(snapshot, base.includeProposed).sources.has(sanitized) ? sanitized : null,
    }));
    if (nextState.focusId && nextState.view === "xray") {
      writeUrl(
        {
          view: "xray",
          personId: nextState.focusId,
          explicitPerson: nextState.explicitPerson,
          includeProposed: nextState.includeProposed,
          layer: "all",
          placeId: null,
          sourceId: nextState.sourceId,
          heatmapMode: false,
        },
        "push",
      );
    }
  };
  const focus = (personId: string) => {
    const nextState = updateNav((base) => ({
      ...base,
      focusId: personId,
      selectedId: personId,
      explicitPerson: true,
      missingRequestedPerson: false,
      selectionEpoch: base.selectionEpoch + 1,
    }));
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

  const count = (value: number) => value.toLocaleString("en-US");
  const showHarvestStrip = proposedRelationships > 0 && !includeProposed && acceptedRelationships === 0;
  const tabClass = (active: boolean) =>
    `inline-flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11 ${
      active ? "bg-card text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-card/70 hover:text-foreground"
    }`;

  return (
    <div className="grid gap-2 px-4 pb-6 pt-2 sm:gap-3 sm:px-6 sm:pt-5 lg:px-8">
      <header className="grid gap-2 print:hidden lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start lg:gap-x-4">
        {/* Row 1: title and quiet controls on one line. */}
        <div data-atlas-chrome-row="title" className="flex min-h-11 items-center justify-between gap-2 lg:col-span-2 md:min-h-9">
          <h1 className="font-display text-2xl font-semibold leading-tight text-foreground sm:text-3xl">Visual Atlas</h1>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden items-center rounded-full border border-border-subtle px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground md:inline-flex">
              {count(snapshot.people.length)} {snapshot.people.length === 1 ? "person" : "people"}
            </span>
            {proposedRelationships > 0 && (
              <button
                type="button"
                aria-pressed={includeProposed}
                aria-label={includeProposed ? `Showing proposed links (${count(proposedRelationships)})` : `Include proposed links (${count(proposedRelationships)})`}
                onClick={() => toggleProposed(!includeProposed)}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary md:min-h-8 pointer-coarse:min-h-11 ${
                  includeProposed
                    ? "border-dashed border-annotation bg-annotation-surface text-annotation"
                    : "border-edge bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {includeProposed && <span aria-hidden="true">✎</span>}
                <span>Proposed</span>
                <span className="font-mono text-[11px] tabular-nums">{count(proposedRelationships)}</span>
              </button>
            )}
            <HelpToggle label={`About ${definition.label} and the Atlas key`} title={definition.label} legend={INK_AND_PENCIL_LEGEND}>
              <p>
                {definition.tier === "lab" ? "Explorer Lab experiment. " : ""}
                {definition.summary}
              </p>
              <p>Tap anyone to open their dossier; double-tap or Recentre to move the chart. Drag to pan; pinch, ⌘/Ctrl-scroll or + / − to zoom.</p>
              <dl aria-label="What this Atlas read" className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 pt-1 text-xs">
                {VAULT_COUNT_ROWS.map(([label, read]) => (
                  <div key={label} className="contents">
                    <dt>{label}</dt>
                    <dd className="font-mono tabular-nums text-foreground">{count(read({ snapshot, acceptedRelationships, unreviewedRelationships, proposedRelationships }))}</dd>
                  </div>
                ))}
              </dl>
              {(() => {
                const readIso = safeIsoString(snapshot.generatedAt);
                return readIso ? (
                  <p className="font-mono text-[11px]">Read {readIso.slice(0, 16).replace("T", " ")} UTC</p>
                ) : null;
              })()}
            </HelpToggle>
          </div>
        </div>

        {/* Row 2: one sideways lens strip — eight views, then the Lab toggle. */}
        <nav aria-label="Atlas views" data-atlas-chrome-row="lenses" className="grid min-w-0 gap-1.5">
          <div
            ref={stripRef}
            data-atlas-lens-strip=""
            className="relative flex min-w-0 snap-x snap-mandatory items-center gap-0.5 overflow-x-auto scroll-smooth rounded-lg bg-muted/60 p-0.5 [scrollbar-width:none] motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden"
          >
            <div role="tablist" aria-label="Primary views" className="flex items-center gap-0.5">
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
                    onClick={() => chooseView(row.id)}
                    onKeyDown={(event) => handleTabListKeyDown(event, PRIMARY_ATLAS_VIEWS, idx, chooseView, tabRefs.current)}
                    className={tabClass(active)}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden={true} />
                    <span>{row.label}</span>
                  </button>
                );
              })}
            </div>
            <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />
            <button
              type="button"
              aria-expanded={labOpen}
              aria-controls="atlas-lab-views"
              onClick={toggleLab}
              className={`inline-flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-md border border-dashed px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11 ${
                labActive ? "border-annotation bg-annotation-surface text-annotation" : "border-edge text-annotation hover:bg-annotation-surface"
              }`}
            >
              <FlaskConical className="size-4 shrink-0" aria-hidden="true" />
              <span className="sr-only">Explorer </span>
              <span>Lab</span>
              <span className="font-mono text-[11px]">{LAB_ATLAS_VIEWS.length}</span>
            </button>
          </div>
          {labOpen && (
            <div
              id="atlas-lab-views"
              role="tablist"
              aria-label="Explorer Lab views"
              className="flex min-w-0 snap-x items-center gap-0.5 overflow-x-auto rounded-lg border border-dashed border-accent/50 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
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
                    onClick={() => chooseView(row.id)}
                    onKeyDown={(event) => handleTabListKeyDown(event, LAB_ATLAS_VIEWS, idx, chooseView, tabRefs.current)}
                    className={`inline-flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11 ${
                      active ? "bg-annotation-surface text-foreground ring-1 ring-annotation" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden={true} />
                    <span>{row.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </nav>

        {/* Row 3 on phones (beside the lenses on wide screens): the in-place Focus chip. */}
        <div data-atlas-chrome-row="focus" className="flex min-w-0 lg:justify-end">
          <FocusPersonPicker snapshot={snapshot} focusId={focusId} onFocus={focus} className="w-full sm:w-auto sm:max-w-md lg:w-80" />
        </div>
      </header>

      {showHarvestStrip && (
        <div role="status" data-atlas-chrome-row="harvest" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-dashed border-annotation/60 px-3 py-1 text-xs text-foreground print:hidden">
          <p className="min-w-0">
            <span className="font-mono tabular-nums">{count(proposedRelationships)}</span> proposed{" "}
            {proposedRelationships === 1 ? "link" : "links"}, none accepted yet.
          </p>
          <button
            type="button"
            onClick={() => toggleProposed(true)}
            className="inline-flex min-h-9 shrink-0 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:min-h-11"
          >
            Show proposed links
          </button>
        </div>
      )}

      {missingRequestedPerson && (
        <p role="status" className="rounded-md border-l-2 border-accent bg-annotation-surface px-3 py-1.5 text-xs text-foreground print:hidden">
          The linked person is not in this loaded Atlas snapshot
          {snapshot.limits.persons.capped ? " (people hit the Atlas snapshot cap)" : ""}. Showing{" "}
          <span className="font-medium">{personName(index.people.get(focusId))}</span> instead.
        </p>
      )}

      {cappedTables.length > 0 && (
        <p role="status" className="rounded-md border-l-2 border-accent bg-annotation-surface px-3 py-1.5 text-xs text-foreground print:hidden">
          {scanStoppedEarly
            ? "Scanning stopped before every table finished. Loaded "
            : byteTrimmed
              ? "Atlas snapshot trimmed to fit its size limit. Loaded "
              : "Partial Atlas read. Loaded "}
          {cappedTables.map((table, i) => (
            <span key={table}>
              {i > 0 && (i === cappedTables.length - 1 ? " and " : ", ")}
              <span className="font-mono">{snapshot.limits[table].loaded.toLocaleString("en-US")}</span> {TABLE_LABELS[table]}
            </span>
          ))}
          ; some links may be missing. People and Places stay complete.
        </p>
      )}

      <div className={fullWidth ? "grid gap-3" : "grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]"}>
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
          }, lensYear)}
          {YEAR_LENS_VIEWS.includes(view) && (
            <div data-year-lens-slot="" className="mt-2 flex min-w-0 justify-center">
              <YearLensBar bounds={lensBounds} year={lensYear} summary={lensReading?.summary ?? null} onChange={changeLensYear} />
            </div>
          )}
        </div>
        <div className={`${fullWidth ? "max-w-xl" : "xl:sticky xl:top-4 xl:self-start"} print:hidden`}>
          <PersonDossier snapshot={snapshot} personId={selectedId} focusId={focusId} onSelect={setSelectedId} onFocus={focus} />
        </div>
      </div>
    </div>
  );
}
