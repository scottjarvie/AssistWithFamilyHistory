"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Crosshair, Plus, Search, X } from "lucide-react";
import {
  HelpToggle,
  IconTip,
  InlineFilterRows,
  TrustGlyph,
  type FilterCategory,
  type FilterOption,
  type FilterSelection,
  type HelpLegendItem,
} from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { buildPedigreeTree } from "@/lib/atlas/family";
import { childrenOf, compareByBirth, indexAtlas, lifespanLabel, personName, searchPeople } from "@/lib/atlas/graph";
import {
  buildComparativeTimeline,
  defaultTimelinePeople,
  SOURCE_GAP_YEARS,
  type TimelineEventMark,
  type TimelineRow,
} from "@/lib/atlas/timeline";
import type { AtlasEvent, AtlasPerson, AtlasSnapshot } from "@/lib/atlas/types";
import { cn } from "@/lib/utils";
import { evaluateYearLens, yearLensPersonPhrase } from "@/lib/atlas/yearLens";
import { compactLifespan, personHref, type AtlasViewProps } from "./AtlasParts";

export type TimelineScope = "family" | "ancestors" | "descendants";

export type TimelineEventKind = "birth" | "marriage" | "death" | "burial" | "census" | "residence" | "other";

/**
 * Events within this percentage of the timeline span on one track merge into a
 * cluster badge. Paired with the min-w-[820px] track (592px inner bar), 7.6%
 * guarantees > 44.9px center-to-center spacing so coarse-pointer 44px touch
 * targets never overlap or intercept adjacent clicks.
 */
export const TIMELINE_CLUSTER_THRESHOLD_PCT = 7.6;

export type TimelineEventCluster = {
  /** Stable deterministic id built from chronological member event ids. */
  id: string;
  /** Rounded representative year for the cluster. */
  anchorYear: number;
  /** Clamped horizontal position along the track (0..100). */
  positionPct: number;
  /** Chronologically ordered member events. */
  marks: TimelineEventMark[];
  /** True when every event in the cluster carries a citation. */
  allSourced: boolean;
  /** True when at least one event in the cluster carries a citation. */
  anySourced: boolean;
};

export type TimelineViewProps = AtlasViewProps & {
  /** Optional filter category to open initially (useful for deep links and render tests). */
  defaultOpenFilter?: "who" | "people" | "events" | "overlays" | null;
  /** Shared Year Lens year from the Atlas shell; `null` leaves the timeline untouched. */
  lensYear?: number | null;
};

const GAP_PATTERN =
  "repeating-linear-gradient(135deg, color-mix(in srgb, var(--annotation) 42%, transparent) 0 3px, transparent 3px 7px)";

const MAX_PEOPLE_FILTER_OPTIONS = 80;

const LIFECYCLE_EVENT_ORDER: Record<string, number> = {
  birth: 1,
  baptism: 2,
  christening: 3,
  education: 4,
  graduation: 5,
  occupation: 6,
  engagement: 7,
  marriage: 8,
  census: 9,
  residence: 10,
  immigration: 11,
  emigration: 12,
  migration: 13,
  arrival: 14,
  naturalization: 15,
  land_record: 16,
  military: 17,
  religious_ordinance: 18,
  religious_membership: 19,
  retirement: 20,
  divorce: 21,
  death: 22,
  funeral: 23,
  burial: 24,
  cremation: 25,
  probate: 26,
};

export const TIMELINE_EVENT_KIND_LABELS: Record<TimelineEventKind, string> = {
  birth: "Birth",
  marriage: "Marriage",
  death: "Death",
  burial: "Burial",
  census: "Census",
  residence: "Residence & migration",
  other: "Other event",
};

/** Classify an event type/label onto its archival genealogical glyph kind. */
export function classifyTimelineEventKind(
  eventType?: string | null,
  label?: string | null,
): TimelineEventKind {
  const type = eventType?.trim().toLowerCase() ?? "";
  const text = label?.trim().toLowerCase() ?? "";
  if (type === "birth" || (!type && /^birth\b/.test(text))) return "birth";
  if (type === "marriage" || (!type && /\bmarri/.test(text))) return "marriage";
  if (type === "death" || (!type && /^death\b/.test(text))) return "death";
  if (
    type === "burial" ||
    type === "funeral" ||
    type === "cremation" ||
    (!type && /\b(?:burial|funeral|cremat|interment)\b/.test(text))
  ) {
    return "burial";
  }
  if (type === "census" || (!type && /\bcensus\b/.test(text))) return "census";
  if (
    type === "residence" ||
    type === "immigration" ||
    type === "emigration" ||
    type === "migration" ||
    type === "arrival" ||
    type === "naturalization" ||
    type === "land_record" ||
    (!type && /\b(?:residence|migrat|immigrat|emigrat|arrival|land record|naturaliz)\b/.test(text))
  ) {
    return "residence";
  }
  if (type === "custom") {
    if (/^birth\b/.test(text)) return "birth";
    if (/\bmarri/.test(text)) return "marriage";
    if (/^death\b/.test(text)) return "death";
    if (/\b(?:burial|funeral|cremat|interment)\b/.test(text)) return "burial";
    if (/\bcensus\b/.test(text)) return "census";
    if (/\b(?:residence|migrat|immigrat|emigrat|arrival|land record|naturaliz)\b/.test(text)) return "residence";
  }
  return "other";
}

/** Crisp 16px archival glyphs by genealogical event kind (decorative; parent supplies accessible name). */
export function TimelineEventIcon({ kind, className }: { kind: TimelineEventKind; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-event-kind={kind}
      className={cn("inline-block shrink-0", className)}
    >
      {kind === "birth" && (
        <>
          <path d="M8 2.2v11.6 M2.2 8h11.6 M3.9 3.9l8.2 8.2 M12.1 3.9l-8.2 8.2" />
          <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === "marriage" && (
        <>
          <circle cx="5.7" cy="8" r="3.3" />
          <circle cx="10.3" cy="8" r="3.3" />
        </>
      )}
      {kind === "death" && <path d="M8 2.2v11.6 M4.2 6h7.6" />}
      {kind === "burial" && (
        <path d="M4.2 13.5V6.8a3.8 3.8 0 0 1 7.6 0v6.7 M2.6 13.5h10.8 M6.2 7.4h3.6 M6.8 9.8h2.4" />
      )}
      {kind === "census" && (
        <path d="M2.4 3.7c1.9-.7 3.8-.4 5.6.8 1.8-1.2 3.7-1.5 5.6-.8v8.6c-1.9-.7-3.8-.4-5.6.8-1.8-1.2-3.7-1.5-5.6-.8z M8 4.5v8.6 M4.4 6.8h2 M4.4 9.2h2 M9.6 6.8h2 M9.6 9.2h2" />
      )}
      {kind === "residence" && (
        <path d="M2.7 7.6 8 3l5.3 4.6 M4.5 6.4V13h7V6.4 M6.9 13V9.6h2.2V13" />
      )}
      {kind === "other" && <circle cx="8" cy="8" r="3.1" fill="currentColor" stroke="none" />}
    </svg>
  );
}

/**
 * Group chronologically nearby events on a single track into non-overlapping
 * clusters. Because each new cluster starts strictly beyond
 * `prevMeanPct + thresholdPct` and subsequent events are non-decreasing,
 * consecutive cluster centers are guaranteed to stay separated by > thresholdPct.
 */
export function clusterTimelineEvents(
  events: readonly TimelineEventMark[],
  startYear: number,
  endYear: number,
  thresholdPct = TIMELINE_CLUSTER_THRESHOLD_PCT,
): TimelineEventCluster[] {
  if (!events.length) return [];
  const span = Math.max(1, endYear - startYear);
  const safeThreshold = Number.isFinite(thresholdPct) ? Math.max(0, thresholdPct) : TIMELINE_CLUSTER_THRESHOLD_PCT;
  const sorted = [...events].sort(
    (a, b) => a.year - b.year || a.label.localeCompare(b.label) || a.eventId.localeCompare(b.eventId),
  );

  type Bucket = {
    marks: TimelineEventMark[];
    sumPct: number;
    sumYear: number;
    meanPct: number;
  };
  const buckets: Bucket[] = [];

  for (const mark of sorted) {
    const pct = ((mark.year - startYear) / span) * 100;
    const last = buckets[buckets.length - 1];
    if (!last || pct - last.meanPct > safeThreshold) {
      buckets.push({ marks: [mark], sumPct: pct, sumYear: mark.year, meanPct: pct });
    } else {
      last.marks.push(mark);
      last.sumPct += pct;
      last.sumYear += mark.year;
      last.meanPct = last.sumPct / last.marks.length;
    }
  }

  return buckets.map((bucket) => ({
    id: bucket.marks.map((mark) => mark.eventId).join("+"),
    anchorYear: Math.round(bucket.sumYear / bucket.marks.length),
    positionPct: Math.min(100, Math.max(0, bucket.meanPct)),
    marks: bucket.marks,
    allSourced: bucket.marks.every((mark) => mark.sourced),
    anySourced: bucket.marks.some((mark) => mark.sourced),
  }));
}

/** Resolve filter key, label and icon kind for a timeline event mark. */
export function eventFilterMeta(
  mark: TimelineEventMark,
  event?: AtlasEvent,
): { key: string; label: string; kind: TimelineEventKind } {
  const kind = classifyTimelineEventKind(event?.type, mark.label);
  const rawType = event?.type?.trim().toLowerCase() ?? "";
  if (rawType === "custom") {
    const cleanLabel = mark.label.trim() || "Custom event";
    return { key: `custom:${cleanLabel.toLowerCase()}`, label: cleanLabel, kind };
  }
  const key = rawType || kind;
  const label = mark.label.trim() || TIMELINE_EVENT_KIND_LABELS[kind];
  return { key, label, kind };
}

/**
 * Build `Events` filter options strictly from the event kinds that actually
 * appear in the current timeline rows (zero empty/irrelevant kinds).
 */
export function buildTimelineEventFilterOptions(
  rows: readonly TimelineRow[],
  eventsById: ReadonlyMap<string, AtlasEvent>,
): FilterOption[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const row of rows) {
    for (const mark of row.events) {
      const meta = eventFilterMeta(mark, eventsById.get(mark.eventId));
      const existing = counts.get(meta.key);
      if (existing) existing.count += 1;
      else counts.set(meta.key, { label: meta.label, count: 1 });
    }
  }
  return [...counts.entries()]
    .sort(([keyA, a], [keyB, b]) => {
      const orderA = LIFECYCLE_EVENT_ORDER[keyA] ?? 99;
      const orderB = LIFECYCLE_EVENT_ORDER[keyB] ?? 99;
      return orderA - orderB || a.label.localeCompare(b.label);
    })
    .map(([value, entry]) => ({ value, label: entry.label, count: entry.count }));
}

function scopePeople(snapshot: AtlasSnapshot, focusId: string, scope: TimelineScope, includeProposed: boolean): string[] {
  if (scope === "family") return defaultTimelinePeople(snapshot, focusId, includeProposed);
  if (scope === "ancestors") {
    return buildPedigreeTree(snapshot, focusId, 4, { includeProposed }).nodes.flatMap((node) =>
      node.person && !node.repeated ? [node.person.id] : [],
    );
  }
  const index = indexAtlas(snapshot, includeProposed);
  const ids = [focusId];
  for (const child of childrenOf(index, focusId)) {
    ids.push(child.id);
    for (const grandchild of childrenOf(index, child.id)) ids.push(grandchild.id);
  }
  return ids.slice(0, 30);
}

/** Greedy lanes so overlapping historical era bands never cover each other. */
function laneBands<T extends { startYear: number; endYear: number }>(bands: T[]): (T & { lane: number })[] {
  const lanes: number[] = [];
  return bands.map((band) => {
    let lane = lanes.findIndex((end) => end < band.startYear);
    if (lane === -1) lane = lanes.length;
    lanes[lane] = band.endYear + 2;
    return { ...band, lane };
  });
}

function clipText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function formatYearRange(marks: readonly TimelineEventMark[]): string {
  const first = marks[0]?.year;
  const last = marks[marks.length - 1]?.year;
  if (first === undefined || last === undefined) return "";
  return first === last ? String(first) : `${first}–${last}`;
}

function formatEventDate(mark: TimelineEventMark, event?: AtlasEvent): string {
  const base = event?.date?.trim() || String(mark.year);
  return mark.endYear ? `${base}–${mark.endYear}` : base;
}

function formatEventTip(mark: TimelineEventMark, event?: AtlasEvent): string {
  const date = formatEventDate(mark, event);
  const shortPlace = mark.place ? clipText(mark.place.split(",")[0] ?? mark.place, 24) : null;
  return [mark.label, date, shortPlace, mark.sourced ? "Sourced" : "Not sourced"].filter(Boolean).join(" · ");
}

function formatClusterTip(cluster: TimelineEventCluster): string {
  const range = formatYearRange(cluster.marks);
  const summary = cluster.marks
    .slice(0, 3)
    .map((mark) => `${mark.label} ${mark.year}`)
    .join(", ");
  const extra = cluster.marks.length > 3 ? ` +${cluster.marks.length - 3}` : "";
  return `${cluster.marks.length} events (${range}): ${summary}${extra}`;
}

const TIMELINE_LEGEND: HelpLegendItem[] = [
  {
    mark: (
      <svg viewBox="0 0 20 6" className="h-1.5 w-5 text-ink">
        <line x1="0" y1="3" x2="20" y2="3" stroke="currentColor" strokeWidth="2.5" />
      </svg>
    ),
    label: "Solid ink: sourced, established",
  },
  {
    mark: (
      <svg viewBox="0 0 20 6" className="h-1.5 w-5 text-pencil">
        <line x1="0" y1="3" x2="20" y2="3" stroke="var(--pencil-stroke)" strokeWidth="2.5" strokeDasharray="4 3" />
      </svg>
    ),
    label: "Dashed pencil: unsourced, estimated or proposed",
  },
  {
    mark: <span className="inline-block h-2.5 w-5 rounded-full border border-red-pencil bg-red-pencil-surface" />,
    label: "Conflicting living status and death year",
  },
  { mark: <TimelineEventIcon kind="birth" className="text-ink" />, label: "Birth" },
  { mark: <TimelineEventIcon kind="marriage" className="text-ink" />, label: "Marriage" },
  { mark: <TimelineEventIcon kind="death" className="text-ink" />, label: "Death" },
  { mark: <TimelineEventIcon kind="burial" className="text-ink" />, label: "Burial or funeral" },
  { mark: <TimelineEventIcon kind="census" className="text-ink" />, label: "Census" },
  { mark: <TimelineEventIcon kind="residence" className="text-ink" />, label: "Residence, migration or arrival" },
  { mark: <TimelineEventIcon kind="other" className="text-ink" />, label: "Other dated event" },
  {
    mark: (
      <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-ink px-1 font-mono text-[10px] font-semibold text-background">
        2
      </span>
    ),
    label: "Clustered events on one track (tap to expand)",
  },
  {
    mark: <span className="h-3 w-5 rounded-sm" style={{ backgroundImage: GAP_PATTERN }} />,
    label: `Source gap over ${SOURCE_GAP_YEARS} years (Overlays)`,
  },
  {
    mark: <span className="h-3 w-5 rounded-sm bg-evidence-surface ring-1 ring-evidence/40" />,
    label: "Local historical era (Overlays)",
  },
];

export type TimelineActiveSelection =
  | { kind: "event"; personId: string; mark: TimelineEventMark }
  | { kind: "cluster"; personId: string; clusterId: string }
  | null;

/**
 * Tap-to-inspect state machine for timeline event markers:
 *   1st tap/click selects the event and opens the inline detail bar (`"inspect"`).
 *   2nd tap/click on the already-selected single event focuses that person (`"focus"`).
 */
export function nextTimelineEventActivation(
  current: TimelineActiveSelection,
  personId: string,
  mark: TimelineEventMark,
): { nextActive: TimelineActiveSelection; action: "inspect" | "focus" } {
  if (current?.kind === "event" && current.personId === personId && current.mark.eventId === mark.eventId) {
    return { nextActive: current, action: "focus" };
  }
  return { nextActive: { kind: "event", personId, mark }, action: "inspect" };
}

type TimelineViewState = {
  focus: string;
  filters: FilterSelection;
  added: string[];
  active: TimelineActiveSelection;
};

function makeInitialState(focus: string): TimelineViewState {
  return { focus, filters: {}, added: [], active: null };
}

function buildPersonOptionLabel(person: AtlasPerson, duplicateNames: Set<string>): string {
  const name = personName(person);
  if (duplicateNames.has(name.toLowerCase())) {
    return `${name} (${lifespanLabel(person)})`;
  }
  return name;
}

export function TimelineView({
  snapshot,
  focusId,
  selectedId,
  includeProposed = false,
  onSelect,
  onFocus,
  defaultOpenFilter = null,
  lensYear = null,
}: TimelineViewProps) {
  const [state, setState] = useState<TimelineViewState>(() => makeInitialState(focusId));
  const current = state.focus === focusId ? state : makeInitialState(focusId);
  const update = (patch: Partial<TimelineViewState>) => setState({ ...current, ...patch });

  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [addHighlight, setAddHighlight] = useState(0);
  const addInputRef = useRef<HTMLInputElement>(null);
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const addPanelRef = useRef<HTMLDivElement>(null);
  const returnAddFocus = useRef(false);
  const addListId = useId();
  const addPanelId = `${addListId}-panel`;

  useEffect(() => {
    if (addOpen) addInputRef.current?.focus();
    else if (returnAddFocus.current) {
      returnAddFocus.current = false;
      addTriggerRef.current?.focus();
    }
  }, [addOpen]);

  useEffect(() => {
    if (!addOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (addPanelRef.current?.contains(target) || addTriggerRef.current?.contains(target)) return;
      returnAddFocus.current = false;
      setAddQuery("");
      setAddHighlight(0);
      setAddOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [addOpen]);

  const index = indexAtlas(snapshot, includeProposed);
  const scope: TimelineScope =
    current.filters.who?.[0] === "ancestors" || current.filters.who?.[0] === "descendants"
      ? current.filters.who[0]
      : "family";

  const familyIds = useMemo(
    () => scopePeople(snapshot, focusId, "family", includeProposed),
    [snapshot, focusId, includeProposed],
  );
  const ancestorIds = useMemo(
    () => scopePeople(snapshot, focusId, "ancestors", includeProposed),
    [snapshot, focusId, includeProposed],
  );
  const descendantIds = useMemo(
    () => scopePeople(snapshot, focusId, "descendants", includeProposed),
    [snapshot, focusId, includeProposed],
  );

  const scoped = scope === "family" ? familyIds : scope === "ancestors" ? ancestorIds : descendantIds;
  const establishedScopedSet = useMemo(
    () => new Set(includeProposed ? scopePeople(snapshot, focusId, scope, false) : scoped),
    [snapshot, focusId, scope, includeProposed, scoped],
  );
  const proposedMemberSet = useMemo(() => {
    const proposed = new Set<string>();
    if (!includeProposed) return proposed;
    for (const id of scoped) {
      if (!establishedScopedSet.has(id)) proposed.add(id);
    }
    return proposed;
  }, [includeProposed, scoped, establishedScopedSet]);

  const candidates = useMemo(() => [...new Set([...scoped, ...current.added])], [scoped, current.added]);
  const selectedPeople = useMemo(
    () => (current.filters.people ?? []).filter((id) => index.people.has(id)),
    [current.filters.people, index.people],
  );
  const shownIds = useMemo(
    () => (selectedPeople.length > 0 ? selectedPeople : candidates),
    [selectedPeople, candidates],
  );

  const timeline = useMemo(() => buildComparativeTimeline(snapshot, shownIds), [snapshot, shownIds]);
  const eventOptions = useMemo(
    () => buildTimelineEventFilterOptions(timeline.rows, index.events),
    [timeline.rows, index.events],
  );
  const validEventKeys = useMemo(() => new Set(eventOptions.map((option) => option.value)), [eventOptions]);
  const activeEventKeys = useMemo(
    () => (current.filters.events ?? []).filter((key) => validEventKeys.has(key)),
    [current.filters.events, validEventKeys],
  );

  const activeOverlays = current.filters.overlays ?? [];
  const showEras = activeOverlays.includes("eras");
  const showGaps = activeOverlays.includes("gaps");

  const effectiveFilters = useMemo<FilterSelection>(() => {
    const next: FilterSelection = {};
    if (current.filters.who?.length) next.who = current.filters.who;
    if (selectedPeople.length) next.people = selectedPeople;
    if (activeEventKeys.length) next.events = activeEventKeys;
    if (activeOverlays.length) next.overlays = activeOverlays;
    return next;
  }, [current.filters.who, selectedPeople, activeEventKeys, activeOverlays]);

  const duplicateNames = useMemo(() => {
    const seen = new Set<string>();
    const dupes = new Set<string>();
    for (const person of snapshot.people) {
      const key = personName(person).toLowerCase();
      if (seen.has(key)) dupes.add(key);
      else seen.add(key);
    }
    return dupes;
  }, [snapshot.people]);

  const peopleOptions = useMemo<FilterOption[]>(() => {
    const orderedIds: string[] = [];
    const seen = new Set<string>();
    const pushId = (id: string) => {
      if (seen.has(id) || !index.people.has(id)) return;
      seen.add(id);
      orderedIds.push(id);
    };
    pushId(focusId);
    for (const id of candidates) pushId(id);
    for (const id of selectedPeople) pushId(id);
    const remaining = [...snapshot.people]
      .filter((person) => !seen.has(person.id))
      .sort(compareByBirth);
    for (const person of remaining) {
      if (orderedIds.length >= MAX_PEOPLE_FILTER_OPTIONS) break;
      pushId(person.id);
    }
    return orderedIds.map((id) => {
      const person = index.people.get(id)!;
      const eventCount = (index.eventsByPerson.get(id) ?? []).filter((link) => link.event.year !== null).length;
      return {
        value: id,
        label: buildPersonOptionLabel(person, duplicateNames),
        ...(eventCount > 0 ? { count: eventCount } : {}),
      };
    });
  }, [candidates, selectedPeople, snapshot.people, focusId, index.people, index.eventsByPerson, duplicateNames]);

  const totalGapCount = useMemo(
    () => timeline.rows.reduce((sum, row) => sum + row.gaps.length, 0),
    [timeline.rows],
  );

  const filterCategories = useMemo<FilterCategory[]>(() => {
    const categories: FilterCategory[] = [
      {
        id: "who",
        label: "Who",
        usage: 40,
        multiple: false,
        options: [
          { value: "family", label: "Immediate family", count: familyIds.length },
          { value: "ancestors", label: "Ancestors", count: ancestorIds.length },
          { value: "descendants", label: "Descendants", count: descendantIds.length },
        ],
      },
      {
        id: "people",
        label: "People",
        usage: 30,
        multiple: true,
        options: peopleOptions,
      },
    ];
    if (eventOptions.length > 0) {
      categories.push({
        id: "events",
        label: "Events",
        usage: 20,
        multiple: true,
        options: eventOptions,
      });
    }
    categories.push({
      id: "overlays",
      label: "Overlays",
      usage: 10,
      multiple: true,
      options: [
        { value: "eras", label: "Historical eras", count: timeline.contexts.length },
        { value: "gaps", label: "Source gaps", count: totalGapCount },
      ],
    });
    return categories;
  }, [familyIds.length, ancestorIds.length, descendantIds.length, peopleOptions, eventOptions, timeline.contexts.length, totalGapCount]);

  const pruneEventFiltersForPeople = (nextShownIds: readonly string[], nextFilters: FilterSelection): FilterSelection => {
    if (!nextFilters.events?.length) return nextFilters;
    const nextTimeline = buildComparativeTimeline(snapshot, [...nextShownIds]);
    const nextValidKeys = new Set(
      buildTimelineEventFilterOptions(nextTimeline.rows, index.events).map((option) => option.value),
    );
    const kept = nextFilters.events.filter((key) => nextValidKeys.has(key));
    const pruned: FilterSelection = { ...nextFilters };
    if (kept.length) pruned.events = kept;
    else delete pruned.events;
    return pruned;
  };

  const handleFilterChange = (next: FilterSelection) => {
    const prevScope = current.filters.who?.[0] ?? "family";
    const nextScope: TimelineScope =
      next.who?.[0] === "ancestors" || next.who?.[0] === "descendants" ? next.who[0] : "family";
    const normalized: FilterSelection = { ...next };
    // Selecting the default scope ("family") while switching away from another scope keeps state tidy.
    if (normalized.who?.[0] === "family" && prevScope !== "family") {
      delete normalized.who;
    }
    // Switching Who resets an active People subset so the newly chosen scope takes effect immediately.
    if (prevScope !== nextScope) {
      delete normalized.people;
    }
    const nextScoped =
      nextScope === "family" ? familyIds : nextScope === "ancestors" ? ancestorIds : descendantIds;
    const nextSelectedPeople = (normalized.people ?? []).filter((id) => index.people.has(id));
    const nextShownIds =
      nextSelectedPeople.length > 0 ? nextSelectedPeople : [...new Set([...nextScoped, ...current.added])];
    const pruned = pruneEventFiltersForPeople(nextShownIds, normalized);
    update({
      filters: pruned,
      active: prevScope !== nextScope ? null : current.active,
    });
  };

  const addResults = useMemo(
    () => searchPeople(snapshot, addQuery, 8).filter((person) => !candidates.includes(person.id)),
    [snapshot, addQuery, candidates],
  );
  const clampedAddHighlight = addResults.length ? Math.min(addHighlight, addResults.length - 1) : 0;

  const closeAdd = (restoreFocus: boolean) => {
    returnAddFocus.current = restoreFocus;
    setAddQuery("");
    setAddHighlight(0);
    setAddOpen(false);
  };

  const addPerson = (person: AtlasPerson) => {
    const nextAdded = current.added.includes(person.id) ? current.added : [...current.added, person.id];
    const baseFilters: FilterSelection = { ...effectiveFilters };
    const nextFilters =
      selectedPeople.length > 0 && !selectedPeople.includes(person.id)
        ? { ...baseFilters, people: [...selectedPeople, person.id] }
        : baseFilters;
    update({ added: nextAdded, filters: nextFilters });
    closeAdd(true);
  };

  const removeAddedPerson = (personId: string) => {
    const nextAdded = current.added.filter((id) => id !== personId);
    const nextPeople = selectedPeople.filter((id) => id !== personId);
    const nextFilters: FilterSelection = { ...current.filters };
    if (nextPeople.length) nextFilters.people = nextPeople;
    else delete nextFilters.people;
    const nextShownIds = nextPeople.length > 0 ? nextPeople : [...new Set([...scoped, ...nextAdded])];
    const pruned = pruneEventFiltersForPeople(nextShownIds, nextFilters);
    update({ added: nextAdded, filters: pruned });
  };

  const yearLens = useMemo(() => (lensYear === null ? null : evaluateYearLens(snapshot, lensYear, focusId)), [snapshot, lensYear, focusId]);
  const span = Math.max(1, timeline.endYear - timeline.startYear);
  const pct = (year: number) => `${(((year - timeline.startYear) / span) * 100).toFixed(3)}%`;
  const width = (from: number, to: number) => `${((Math.max(0.6, to - from) / span) * 100).toFixed(3)}%`;
  const bands = useMemo(() => (showEras ? laneBands(timeline.contexts) : []), [showEras, timeline.contexts]);
  const laneCount = bands.reduce((max, band) => Math.max(max, band.lane + 1), 0);
  const gapRows = useMemo(() => timeline.rows.filter((row) => row.gaps.length > 0), [timeline.rows]);

  const rowsWithClusters = useMemo(() => {
    const filterSet = activeEventKeys.length ? new Set(activeEventKeys) : null;
    return timeline.rows.map((row) => {
      const visibleEvents = filterSet
        ? row.events.filter((mark) => filterSet.has(eventFilterMeta(mark, index.events.get(mark.eventId)).key))
        : row.events;
      const clusters = clusterTimelineEvents(
        visibleEvents,
        timeline.startYear,
        timeline.endYear,
        TIMELINE_CLUSTER_THRESHOLD_PCT,
      );
      return { row, visibleEvents, clusters };
    });
  }, [timeline.rows, timeline.startYear, timeline.endYear, activeEventKeys, index.events]);

  const allEvents = useMemo(
    () =>
      rowsWithClusters
        .flatMap(({ row, visibleEvents }) =>
          visibleEvents.map((mark) => ({ personId: row.person.id, personName: row.name, mark })),
        )
        .sort((a, b) => a.mark.year - b.mark.year || a.personName.localeCompare(b.personName)),
    [rowsWithClusters],
  );
  const totalUnfilteredEvents = useMemo(
    () => timeline.rows.reduce((sum, row) => sum + row.events.length, 0),
    [timeline.rows],
  );

  // Resolve active event or cluster against the currently visible tracks (never shows stale data).
  const resolvedActive = useMemo(() => {
    const active = current.active;
    if (!active) return null;
    const entry = rowsWithClusters.find((item) => item.row.person.id === active.personId);
    if (!entry) return null;
    if (active.kind === "event") {
      const mark = entry.visibleEvents.find((item) => item.eventId === active.mark.eventId);
      return mark ? ({ kind: "event", personId: entry.row.person.id, row: entry.row, mark } as const) : null;
    }
    const cluster = entry.clusters.find((item) => item.id === active.clusterId);
    return cluster ? ({ kind: "cluster", personId: entry.row.person.id, row: entry.row, cluster } as const) : null;
  }, [current.active, rowsWithClusters]);

  const handleSingleEventActivate = (personId: string, mark: TimelineEventMark) => {
    const activeSnapshot: TimelineActiveSelection =
      resolvedActive?.kind === "event"
        ? { kind: "event", personId: resolvedActive.personId, mark: resolvedActive.mark }
        : resolvedActive?.kind === "cluster"
          ? { kind: "cluster", personId: resolvedActive.personId, clusterId: resolvedActive.cluster.id }
          : null;
    const transition = nextTimelineEventActivation(activeSnapshot, personId, mark);
    if (transition.action === "focus") {
      onSelect(personId);
      onFocus(personId);
      return;
    }
    update({ active: transition.nextActive });
    onSelect(personId);
  };

  const handleClusterActivate = (personId: string, cluster: TimelineEventCluster) => {
    const alreadyExpanded =
      resolvedActive?.kind === "cluster" &&
      resolvedActive.personId === personId &&
      resolvedActive.cluster.id === cluster.id;
    if (alreadyExpanded) {
      update({ active: null });
      return;
    }
    update({ active: { kind: "cluster", personId, clusterId: cluster.id } });
    onSelect(personId);
  };

  const addedPeopleList = current.added
    .map((id) => index.people.get(id))
    .filter((person): person is AtlasPerson => Boolean(person));

  return (
    <section aria-labelledby="timeline-heading" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <h2 id="timeline-heading" className="sr-only">Comparative Timeline</h2>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <InlineFilterRows
              label="Filters"
              categories={filterCategories}
              selected={effectiveFilters}
              onChange={handleFilterChange}
              finderThreshold={6}
              defaultOpenCategory={defaultOpenFilter}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1.5 py-1">
            <IconTip label="Add someone to compare" side="bottom" hideFromMd>
              <button
                ref={addTriggerRef}
                type="button"
                aria-expanded={addOpen}
                aria-controls={addOpen ? addPanelId : undefined}
                aria-label="Add someone to compare"
                onClick={() => (addOpen ? closeAdd(false) : setAddOpen(true))}
                className={cn(
                  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-sm transition-colors duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-fine:min-h-8 pointer-fine:min-w-8 md:px-3",
                  addOpen
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-dashed border-border bg-card text-foreground hover:bg-muted",
                )}
              >
                <Plus className="size-4 shrink-0" aria-hidden="true" />
                <span className="sr-only md:not-sr-only">Add</span>
                {addedPeopleList.length > 0 && (
                  <span
                    className={cn(
                      "figure font-mono text-xs font-semibold",
                      addOpen ? "text-primary-foreground" : "text-primary",
                    )}
                  >
                    +{addedPeopleList.length}
                  </span>
                )}
              </button>
            </IconTip>
            <HelpToggle
              label="How to read the timeline and symbol key"
              title="Comparative Timeline"
              legend={TIMELINE_LEGEND}
            >
              <p>
                Compare lifespans side by side. Hover or focus a mark to preview it; tap once to inspect below the track,
                and tap a single event again to focus that person.
              </p>
              <p>
                Turn on Historical eras or Source gaps under Overlays to layer them onto the tracks.
              </p>
            </HelpToggle>
          </div>
        </div>

        {addOpen && (
          <div ref={addPanelRef} id={addPanelId} className="min-w-0 rounded-lg border border-border bg-card p-2.5 shadow-sm">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <label htmlFor={`${addListId}-input`} className="sr-only">
                  Add a person to the timeline by name or FamilySearch ID
                </label>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  ref={addInputRef}
                  id={`${addListId}-input`}
                  role="combobox"
                  aria-expanded={addQuery.trim().length > 0}
                  aria-controls={addQuery.trim().length > 0 ? addListId : undefined}
                  aria-autocomplete="list"
                  aria-activedescendant={
                    addQuery.trim().length > 0 && addResults[clampedAddHighlight]
                      ? `${addListId}-opt-${clampedAddHighlight}`
                      : undefined
                  }
                  autoComplete="off"
                  value={addQuery}
                  onChange={(event) => {
                    setAddQuery(event.target.value);
                    setAddHighlight(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setAddHighlight((v) => (addResults.length ? Math.min(addResults.length - 1, v + 1) : 0));
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setAddHighlight((v) => Math.max(0, v - 1));
                    } else if (event.key === "Enter" && addResults[clampedAddHighlight]) {
                      event.preventDefault();
                      addPerson(addResults[clampedAddHighlight]);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      closeAdd(true);
                    }
                  }}
                  placeholder="Find anyone by name or FamilySearch ID…"
                  className="min-h-11 w-full rounded-full border border-input bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-9"
                />
              </div>
              <button
                type="button"
                aria-label="Close add person search"
                onClick={() => closeAdd(true)}
                className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-9 pointer-fine:min-w-9"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            {addQuery.trim().length > 0 && (
              <ul id={addListId} role="listbox" className="mt-2 grid max-h-60 gap-0.5 overflow-y-auto">
                {addResults.length === 0 ? (
                  <li className="px-3 py-2 text-sm text-muted-foreground">
                    No one else in the loaded vault matches “{addQuery.trim()}”.
                  </li>
                ) : (
                  addResults.map((person, idx) => (
                    <li
                      key={person.id}
                      id={`${addListId}-opt-${idx}`}
                      role="option"
                      aria-selected={idx === clampedAddHighlight}
                    >
                      <button
                        type="button"
                        onClick={() => addPerson(person)}
                        className={cn(
                          "flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-sm pointer-fine:min-h-9",
                          idx === clampedAddHighlight ? "bg-muted" : "hover:bg-muted",
                        )}
                      >
                        <span className="min-w-0 truncate font-medium text-foreground">{personName(person)}</span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {lifespanLabel(person)}
                          {person.fsId ? ` · ${person.fsId}` : ""}
                        </span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
            {addedPeopleList.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border-subtle pt-2">
                <span className="font-mono text-[11px] text-muted-foreground">Added:</span>
                {addedPeopleList.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => removeAddedPerson(person.id)}
                    aria-label={`Remove ${personName(person)} from comparison`}
                    className="inline-flex min-h-9 items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 text-xs text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:min-h-11"
                  >
                    <span>{personName(person)}</span>
                    <X className="size-3 text-muted-foreground" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {timeline.rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          No one in this comparison has a recorded birth, death or dated event yet. Add dates to a person, or add someone
          else, to draw the timeline.
        </div>
      ) : (
        <div className="relative min-w-0">
        {/* Narrow screens scroll the lifespan track sideways; the fade and hint say so. */}
        <p className="mb-1 flex items-center justify-end gap-1 text-[11px] text-muted-foreground xl:hidden">
          Swipe the chart sideways for every decade <span aria-hidden="true">→</span>
        </p>
        <span aria-hidden="true" className="pointer-events-none absolute bottom-px right-px top-6 z-10 w-8 rounded-r-lg bg-gradient-to-l from-card to-transparent xl:hidden" />
        <div className="min-w-0 overflow-x-auto rounded-lg border border-border bg-card">
          <div className="min-w-[820px] px-4 py-3 xl:min-w-[640px]">
            <div className="grid grid-cols-[12.5rem_1fr] gap-3">
              {/* The range names the lives drawn, not the padded axis (which rounds out to whole decades). */}
              <p className="self-center font-mono text-[11px] tabular-nums text-muted-foreground">
                {timeline.rows.length} {timeline.rows.length === 1 ? "life" : "lives"} ·{" "}
                {Math.min(...timeline.rows.map((row) => row.startYear as number))}–
                {Math.max(...timeline.rows.map((row) => row.endYear as number))}
              </p>
              <div className="relative h-6 border-b border-border">
                {timeline.ticks.map((year) => (
                  <span
                    key={year}
                    className="absolute top-0 -translate-x-1/2 font-mono text-[11px] tabular-nums text-muted-foreground"
                    style={{ left: pct(year) }}
                  >
                    {year}
                  </span>
                ))}
              </div>
              {showEras && laneCount > 0 && (
                <>
                  <p className="self-center text-xs text-muted-foreground">Historical eras</p>
                  <div className="relative" style={{ height: laneCount * 26 }}>
                    {bands.map((band) => (
                      <div
                        key={band.id}
                        className="absolute hover:z-30"
                        style={{ left: pct(band.startYear), width: width(band.startYear, band.endYear), top: band.lane * 26 }}
                      >
                        <IconTip
                          label={`${band.title} · ${band.startYear}–${band.endYear}${band.place ? ` · ${band.place}` : ""}`}
                          side="bottom"
                          className="w-full"
                        >
                          <div
                            className={cn(
                              "flex h-5 w-full items-center overflow-hidden rounded px-1.5 text-[11px]",
                              band.local
                                ? "bg-evidence-surface text-evidence ring-1 ring-evidence/40"
                                : "bg-muted text-muted-foreground ring-1 ring-border",
                            )}
                          >
                            <span className="truncate">{band.title}</span>
                          </div>
                        </IconTip>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="relative mt-2">
              <div className="pointer-events-none absolute inset-y-0 left-[12.25rem] right-0" aria-hidden="true">
                {timeline.ticks.map((year) => (
                  <span key={year} className="absolute inset-y-0 border-l border-border/50" style={{ left: pct(year) }} />
                ))}
                {yearLens && yearLens.year >= timeline.startYear && yearLens.year <= timeline.endYear && (
                  <span
                    data-year-lens-rule={yearLens.year}
                    className="absolute inset-y-0 z-10 border-l-2 border-foreground"
                    style={{ left: pct(yearLens.year) }}
                  >
                    <span className="absolute -top-0.5 left-1 rounded-sm bg-card px-1 font-mono text-[10px] font-semibold tabular-nums text-foreground">
                      {yearLens.year}
                    </span>
                  </span>
                )}
                {showEras &&
                  bands.map((band) => (
                    <span
                      key={band.id}
                      className={cn("absolute inset-y-0", band.local ? "bg-evidence/10" : "bg-foreground/[0.03]")}
                      style={{ left: pct(band.startYear), width: width(band.startYear, band.endYear) }}
                    />
                  ))}
              </div>
              <ol className="relative grid gap-1">
                {rowsWithClusters.map(({ row, clusters }, rowIndex) => {
                  const selected = row.person.id === selectedId;
                  const isFocus = row.person.id === focusId;
                  const isProposed = proposedMemberSet.has(row.person.id);
                  const isPencilLifespan = isProposed || row.sourcedYears.length === 0;
                  const tipSide = rowIndex === 0 && !(showEras && laneCount > 0) ? "bottom" : "top";
                  const lensAlive = yearLens ? yearLens.aliveIds.has(row.person.id) : null;
                  return (
                    <li
                      key={row.person.id}
                      data-year-lens={yearLens ? (lensAlive ? "alive" : "dim") : undefined}
                      className={cn(
                        "grid grid-cols-[12.5rem_1fr] items-center gap-3",
                        lensAlive && "rounded-md bg-secondary/60 ring-1 ring-edge",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelect(row.person.id)}
                        onDoubleClick={() => onFocus(row.person.id)}
                        aria-pressed={selected}
                        className={cn(
                          "min-h-11 truncate rounded-md px-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                          selected ? "bg-secondary font-semibold text-foreground" : "text-foreground hover:bg-muted",
                          isFocus && "border-l-2 border-accent",
                          isProposed && "border border-dashed border-pencil-stroke",
                        )}
                      >
                        <span className="flex items-center gap-1 truncate">
                          <span className="truncate">{row.name}</span>
                          {isProposed && (
                            <span className="shrink-0 font-mono text-[11px] font-normal text-annotation" title="Proposed link, pending review">
                              <span aria-hidden="true">✎</span>
                              <span className="sr-only">proposed</span>
                            </span>
                          )}
                        </span>
                        <span className="block truncate font-mono text-[11px] font-normal tabular-nums text-muted-foreground">
                          {compactLifespan(row.person)}
                        </span>
                        {yearLens && <span className="sr-only">, {yearLensPersonPhrase(row.person, yearLens.year, Boolean(lensAlive))}</span>}
                      </button>

                      <div className="relative h-11">
                        {showGaps &&
                          row.gaps.map((gap) => (
                            <div
                              key={`${gap.fromYear}-${gap.toYear}`}
                              aria-hidden="true"
                              data-timeline-gap=""
                              className="absolute top-1/2 h-5 -translate-y-1/2 rounded-sm"
                              style={{
                                left: pct(gap.fromYear),
                                width: width(gap.fromYear, gap.toYear),
                                backgroundImage: GAP_PATTERN,
                              }}
                            />
                          ))}

                        <div
                          aria-hidden="true"
                          data-lifespan-trust={row.vitalConflict ? "conflict" : isPencilLifespan ? "pencil" : "ink"}
                          className={cn(
                            "absolute top-1/2 h-3 -translate-y-1/2 rounded-full",
                            row.vitalConflict
                              ? "border border-red-pencil bg-red-pencil-surface"
                              : isPencilLifespan
                                ? "border border-dashed border-pencil-stroke bg-muted/75"
                                : "border border-ink/70 bg-primary/25",
                          )}
                          style={{
                            left: pct(row.startYear as number),
                            width: width(row.startYear as number, row.endYear as number),
                            borderLeft:
                              !row.vitalConflict && !isPencilLifespan && row.startEstimated
                                ? "2px dashed var(--pencil-stroke)"
                                : undefined,
                            borderRight:
                              !row.vitalConflict && !isPencilLifespan && row.endEstimated
                                ? "2px dashed var(--pencil-stroke)"
                                : undefined,
                          }}
                        />

                        {clusters.map((cluster) => {
                          const isCluster = cluster.marks.length > 1;
                          if (isCluster) {
                            const isExpanded =
                              resolvedActive?.kind === "cluster" &&
                              resolvedActive.personId === row.person.id &&
                              resolvedActive.cluster.id === cluster.id;
                            const yearRange = formatYearRange(cluster.marks);
                            const clusterAria = `${cluster.marks.length} events (${yearRange}): ${cluster.marks
                              .map((mark) => `${mark.label} ${mark.year}`)
                              .join("; ")}. Activate to inspect.`;
                            return (
                              <div
                                key={cluster.id}
                                className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 hover:z-30 focus-within:z-30"
                                style={{ left: `${cluster.positionPct.toFixed(3)}%` }}
                              >
                                <IconTip label={formatClusterTip(cluster)} side={tipSide}>
                                  <button
                                    type="button"
                                    aria-expanded={isExpanded}
                                    aria-label={clusterAria}
                                    data-timeline-marker="cluster"
                                    data-cluster-count={cluster.marks.length}
                                    data-trust={cluster.allSourced ? "sourced" : "unsourced"}
                                    onClick={() => handleClusterActivate(row.person.id, cluster)}
                                    className="group grid min-h-11 min-w-11 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-8 pointer-fine:min-w-8"
                                  >
                                    <span
                                      className={cn(
                                        "inline-flex h-6 min-w-6 items-center justify-center rounded-full border-[1.5px] px-1.5 font-mono text-[11px] font-semibold tabular-nums transition-transform duration-150 group-hover:scale-110",
                                        cluster.allSourced
                                          ? isExpanded
                                            ? "border-solid border-primary bg-primary text-primary-foreground ring-2 ring-accent ring-offset-1 ring-offset-card"
                                            : "border-solid border-ink bg-ink text-background shadow-2xs"
                                          : isExpanded
                                            ? "border-dashed border-primary bg-secondary text-ink ring-2 ring-accent ring-offset-1 ring-offset-card"
                                            : "border-dashed border-pencil-stroke bg-surface-2 text-ink",
                                      )}
                                    >
                                      {cluster.marks.length}
                                    </span>
                                  </button>
                                </IconTip>
                              </div>
                            );
                          }

                          const mark = cluster.marks[0]!;
                          const atlasEvent = index.events.get(mark.eventId);
                          const kind = classifyTimelineEventKind(atlasEvent?.type, mark.label);
                          const dateText = formatEventDate(mark, atlasEvent);
                          const isSelected =
                            resolvedActive?.kind === "event" &&
                            resolvedActive.personId === row.person.id &&
                            resolvedActive.mark.eventId === mark.eventId;
                          const eventAria = `${mark.label} ${dateText}${mark.place ? `, ${mark.place}` : ""}, ${
                            mark.sourced ? "sourced" : "not sourced yet"
                          }${isSelected ? ". Activate again to focus person." : ". Activate to inspect."}`;
                          return (
                            <div
                              key={mark.eventId}
                              className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 hover:z-30 focus-within:z-30"
                              style={{ left: `${cluster.positionPct.toFixed(3)}%` }}
                            >
                              <IconTip label={formatEventTip(mark, atlasEvent)} side={tipSide}>
                                <button
                                  type="button"
                                  aria-pressed={isSelected}
                                  aria-label={eventAria}
                                  data-timeline-marker="event"
                                  data-event-kind={kind}
                                  data-trust={mark.sourced ? "sourced" : "unsourced"}
                                  onClick={() => handleSingleEventActivate(row.person.id, mark)}
                                  className="group grid min-h-11 min-w-11 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-8 pointer-fine:min-w-8"
                                >
                                  <span
                                    className={cn(
                                      "grid size-6 place-items-center rounded-full border-[1.5px] transition-transform duration-150 group-hover:scale-110",
                                      mark.sourced
                                        ? isSelected
                                          ? "border-solid border-primary bg-primary text-primary-foreground ring-2 ring-accent ring-offset-1 ring-offset-card"
                                          : "border-solid border-ink bg-card text-ink shadow-2xs"
                                        : isSelected
                                          ? "border-dashed border-primary bg-secondary text-ink ring-2 ring-accent ring-offset-1 ring-offset-card"
                                          : "border-dashed border-pencil-stroke bg-card text-pencil",
                                    )}
                                  >
                                    <TimelineEventIcon kind={kind} className="size-3.5" />
                                  </span>
                                </button>
                              </IconTip>
                            </div>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </div>
        </div>
      )}

      {resolvedActive?.kind === "event" && (() => {
        const { personId, row, mark } = resolvedActive;
        const atlasEvent = index.events.get(mark.eventId);
        const kind = classifyTimelineEventKind(atlasEvent?.type, mark.label);
        const dateText = formatEventDate(mark, atlasEvent);
        return (
          <div
            role="region"
            aria-label="Selected timeline event"
            data-timeline-inspector="event"
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3",
              mark.sourced ? "border-ink/35" : "border-dashed border-pencil-stroke",
            )}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span
                className={cn(
                  "mt-0.5 grid size-8 shrink-0 place-items-center rounded-full border-[1.5px]",
                  mark.sourced
                    ? "border-solid border-ink bg-surface-1 text-ink"
                    : "border-dashed border-pencil-stroke bg-surface-1 text-pencil",
                )}
              >
                <TimelineEventIcon kind={kind} className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-foreground">
                  <span className="font-display text-lg font-semibold">{mark.label}</span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">{dateText}</span>
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <TrustGlyph status={mark.sourced ? "sourced" : "unsourced"} className="size-3.5" />
                    <span>{mark.sourced ? "Sourced" : "Not sourced yet"}</span>
                  </span>
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <SafeLink href={personHref(personId)} className="font-medium text-primary hover:underline">
                    {row.name}
                  </SafeLink>
                  {row.person.livingStatusUnknown ? (
                    <span>· Living status unknown</span>
                  ) : row.person.living && row.person.deathYear !== null ? (
                    <span>· Living flag conflict</span>
                  ) : row.person.living ? (
                    <span>· Living</span>
                  ) : null}
                  <span>· {mark.role === "primary" ? "principal" : mark.role}</span>
                  <span>· {mark.place ?? "Place not recorded"}</span>
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {personId !== focusId && (
                <button
                  type="button"
                  onClick={() => onFocus(personId)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-8"
                >
                  <Crosshair className="size-3.5" aria-hidden="true" />
                  Focus person
                </button>
              )}
              <button
                type="button"
                aria-label="Close event details"
                onClick={() => update({ active: null })}
                className="grid min-h-11 min-w-11 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-8 pointer-fine:min-w-8"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        );
      })()}

      {resolvedActive?.kind === "cluster" && (() => {
        const { personId, row, cluster } = resolvedActive;
        const yearRange = formatYearRange(cluster.marks);
        return (
          <div
            role="region"
            aria-label="Clustered timeline events"
            data-timeline-inspector="cluster"
            className="rounded-lg border border-border bg-card p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-foreground">
                <span className="font-mono text-xs tabular-nums text-muted-foreground">{cluster.marks.length} events</span>
                {" · "}
                <SafeLink href={personHref(personId)} className="text-primary hover:underline">
                  {row.name}
                </SafeLink>
                {" · "}
                <span className="font-mono text-xs tabular-nums text-muted-foreground">{yearRange}</span>
              </p>
              <div className="flex items-center gap-1.5">
                {personId !== focusId && (
                  <button
                    type="button"
                    onClick={() => onFocus(personId)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-subtle px-2.5 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-8"
                  >
                    <Crosshair className="size-3.5" aria-hidden="true" />
                    Focus
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Close clustered events"
                  onClick={() => update({ active: null })}
                  className="grid min-h-11 min-w-11 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary pointer-fine:min-h-8 pointer-fine:min-w-8"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {cluster.marks.map((mark) => {
                const atlasEvent = index.events.get(mark.eventId);
                const kind = classifyTimelineEventKind(atlasEvent?.type, mark.label);
                const dateText = formatEventDate(mark, atlasEvent);
                return (
                  <li key={mark.eventId}>
                    <button
                      type="button"
                      onClick={() => handleSingleEventActivate(personId, mark)}
                      className={cn(
                        "flex min-h-11 w-full items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary",
                        mark.sourced ? "border-border bg-surface-1" : "border-dashed border-pencil-stroke bg-card",
                      )}
                    >
                      <TimelineEventIcon kind={kind} className={mark.sourced ? "size-4 text-ink" : "size-4 text-pencil"} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground">
                          {mark.label}{" "}
                          <span className="font-mono text-xs font-normal tabular-nums text-muted-foreground">{dateText}</span>
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {mark.place ?? "Place not recorded"} · {mark.sourced ? "Sourced" : "Not sourced yet"}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })()}

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="folio-tray p-3">
          <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
            Dated events · {allEvents.length}
            {activeEventKeys.length > 0 && allEvents.length !== totalUnfilteredEvents ? ` of ${totalUnfilteredEvents}` : ""}
          </p>
          {allEvents.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {activeEventKeys.length > 0
                ? "No dated events match the selected event filters."
                : "No dated events are recorded for the people shown."}
            </p>
          ) : (
            <ul className="mt-2 grid max-h-60 grid-cols-[minmax(0,1fr)] gap-1 overflow-y-auto">
              {allEvents.slice(0, 60).map(({ personId, personName: who, mark }) => {
                const atlasEvent = index.events.get(mark.eventId);
                const kind = classifyTimelineEventKind(atlasEvent?.type, mark.label);
                const isSelected =
                  resolvedActive?.kind === "event" &&
                  resolvedActive.mark.eventId === mark.eventId &&
                  resolvedActive.personId === personId;
                return (
                  <li key={`${personId}-${mark.eventId}`}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleSingleEventActivate(personId, mark)}
                      className={cn(
                        "flex min-h-11 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-primary",
                        isSelected
                          ? "border-primary bg-secondary text-foreground"
                          : mark.sourced
                            ? "border-border bg-card text-foreground hover:bg-muted"
                            : "border-dashed border-pencil-stroke bg-card text-foreground hover:bg-muted",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2 py-1">
                        <TimelineEventIcon
                          kind={kind}
                          className={cn("size-3.5 shrink-0", mark.sourced ? "text-ink" : "text-pencil")}
                        />
                        <span className="min-w-0 break-words">
                          <span className="font-mono text-xs tabular-nums text-muted-foreground">{mark.year}</span>{" "}
                          <span className="font-medium">{mark.label}</span> · {who}
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground">
                        <TrustGlyph status={mark.sourced ? "sourced" : "unsourced"} className="size-3.5" />
                        <span>{mark.sourced ? "cited" : "uncited"}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="folio-tray p-3">
          <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
            Source gaps over {SOURCE_GAP_YEARS} years · {totalGapCount}
          </p>
          {gapRows.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">No long unsourced stretches among these lives.</p>
          ) : (
            <ul className="mt-1 grid gap-1 text-sm">
              {gapRows.slice(0, 12).map((row) => (
                <li key={row.person.id} className="flex flex-wrap items-baseline gap-x-2">
                  <SafeLink href={personHref(row.person.id)} className="font-medium text-primary hover:underline">
                    {row.name}
                  </SafeLink>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {row.gaps.map((gap) => `${gap.fromYear}–${gap.toYear}`).join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {timeline.undatedPeople.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Not drawn (no dates yet): {timeline.undatedPeople.map((person) => personName(person)).join(", ")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
