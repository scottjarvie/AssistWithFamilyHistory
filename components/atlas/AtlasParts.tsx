"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Crosshair, Search, SlidersHorizontal, UserRound, X } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import { ArchiveIllustration } from "@/components/design/ArchiveIllustration";
import { PROOF_STATE_LABELS } from "@/lib/atlas/family";
import {
  childrenOf,
  indexAtlas,
  lifespanLabel,
  orderedParents,
  personName,
  placeLabel,
  proposedRelativesOf,
  searchPeople,
  spousesOf,
} from "@/lib/atlas/graph";
import type { HeatmapLayer } from "@/lib/atlas/heatmapLayer";
import { relationshipRole, type RelationshipRole } from "@/lib/people/relationshipRole";
import type { AtlasPerson, AtlasProofState, AtlasSnapshot } from "@/lib/atlas/types";
import { PROOF_TONE } from "./palette";

export type AtlasMapRoutePatch = {
  layer?: HeatmapLayer;
  placeId?: string | null;
  heatmapMode?: boolean;
};

export type AtlasViewProps = {
  snapshot: AtlasSnapshot;
  focusId: string;
  selectedId: string | null;
  includeProposed?: boolean;
  /** Monotonically incremented when focus or includeProposed changes in the host shell. */
  selectionEpoch?: number;
  /** Route prop key so prop-only transitions remount stateful views cleanly. */
  resetKey?: string;
  initialPlaceId?: string | null;
  initialSourceId?: string | null;
  initialLayer?: HeatmapLayer;
  initialHeatmapMode?: boolean;
  onMapRouteChange?: (patch: AtlasMapRoutePatch) => void;
  onPlaceChange?: (placeId: string | null) => void;
  onSourceChange?: (sourceId: string | null) => void;
  onSelect: (personId: string) => void;
  onFocus: (personId: string) => void;
};

/** Plain-words meaning of each proof rung, shown on hover and to screen readers. */
const PROOF_STATE_HINTS: Record<AtlasProofState, string> = {
  harvested: "Captured from an import or search; not checked against original evidence yet",
  audited: "Cross-checked against original evidence",
  accepted: "Confirmed by you as the current working understanding",
  proof_ready: "Meets the proof standard and is ready to cite",
  conflicted: "Sources disagree; review the competing claims",
  unsourced: "No source is attached yet",
};

export function ProofBadge({ state }: { state: AtlasProofState }) {
  return (
    <span title={PROOF_STATE_HINTS[state]} aria-description={PROOF_STATE_HINTS[state]} className={`inline-flex cursor-help items-center rounded-full border px-2 py-0.5 text-xs font-medium ${PROOF_TONE[state]}`}>
      {PROOF_STATE_LABELS[state]}
    </span>
  );
}

export function personHref(personId: string) {
  return `/app/people/${encodeURIComponent(personId)}`;
}

/**
 * Short years for tight spots (chart labels, chips, relative rows): "1917–unknown"
 * instead of "1917 · deceased, date unknown". Living people keep "b. 1990" / "Living".
 */
export function compactLifespan(
  person: Pick<AtlasPerson, "birthYear" | "deathYear" | "living"> & Partial<Pick<AtlasPerson, "livingStatusUnknown" | "deathDate">>,
): string {
  if (person.living || person.livingStatusUnknown) return lifespanLabel(person);
  const birth = person.birthYear ?? "unknown";
  const death = person.deathYear ?? (person.deathDate ? person.deathDate : "unknown");
  return birth === "unknown" && death === "unknown" ? "Dates unknown" : `${birth}–${death}`;
}

/** Proposed links change what a count covers; say which links it includes. */
export function linkScopeLabel(includeProposed: boolean): string {
  return includeProposed ? "incl. proposed links" : "accepted links only";
}

/**
 * Secondary chart controls: inline from `sm` up; folded behind one "Chart options"
 * button on phones so the chart shows early.
 */
export function ChartOptions({ children, className = "" }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-subtle bg-card px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary sm:hidden"
      >
        <SlidersHorizontal className="size-4" aria-hidden="true" />
        {open ? "Hide options" : "Chart options"}
      </button>
      <div id={id} className={`${open ? "flex" : "hidden"} w-full flex-wrap items-center gap-2 sm:contents ${className}`}>
        {children}
      </div>
    </>
  );
}

/** Segmented choice with 44px targets, used for generations, spans and scopes. */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/60 p-1">
      <span className="px-2 text-xs font-medium text-muted-foreground">{label}</span>
      {options.map((option, idx) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            ref={(el) => { buttonRefs.current[idx] = el; }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              let next = -1;
              if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (idx + 1) % options.length;
              else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (idx - 1 + options.length) % options.length;
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = options.length - 1;
              if (next === -1) return;
              event.preventDefault();
              onChange(options[next].value);
              buttonRefs.current[next]?.focus();
            }}
            className={`min-h-11 min-w-11 rounded-md px-3 text-sm font-medium transition-colors md:min-h-8 md:min-w-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11 focus-visible:outline-2 focus-visible:outline-primary ${
              active ? "bg-card text-foreground shadow-sm ring-1 ring-edge" : "text-muted-foreground hover:bg-card/70 hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One compact Focus chip (◎ name · lifespan) that expands in place into a live
 * name / FamilySearch ID search. Escape, a pick, or leaving the search
 * collapses it back to the chip (Escape and a pick also return keyboard focus there).
 */
export function FocusPersonPicker({
  snapshot,
  focusId,
  onFocus,
  className = "",
}: {
  snapshot: AtlasSnapshot;
  focusId: string;
  onFocus: (personId: string) => void;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const returnFocus = useRef(false);
  const listId = useId();
  const results = useMemo(() => searchPeople(snapshot, query, 10), [snapshot, query]);
  const focus = indexAtlas(snapshot).people.get(focusId);

  const clearBlurTimer = () => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  };

  useEffect(() => () => clearBlurTimer(), []);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      chipRef.current?.focus();
    }
  }, [editing]);

  const collapse = (restoreFocus: boolean) => {
    clearBlurTimer();
    returnFocus.current = restoreFocus;
    setQuery("");
    setActive(0);
    setEditing(false);
  };

  useEffect(() => {
    if (!editing) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node | null)) {
        clearBlurTimer();
        returnFocus.current = false;
        setQuery("");
        setActive(0);
        setEditing(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [editing]);
  const choose = (person: AtlasPerson) => {
    onFocus(person.id);
    collapse(true);
  };
  const clampedActive = results.length ? Math.min(active, results.length - 1) : 0;
  const listOpen = editing && query.trim().length > 0;
  const activeOptionId = listOpen && results[clampedActive] ? `${listId}-opt-${clampedActive}` : undefined;

  if (!editing) {
    return (
      <button
        ref={chipRef}
        type="button"
        data-focus-chip=""
        onClick={() => setEditing(true)}
        className={`group inline-flex min-h-11 max-w-full min-w-0 justify-self-start items-center gap-2 rounded-full border border-border-subtle bg-card px-3 text-left text-sm transition-colors hover:border-border hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11 ${className}`}
      >
        <Crosshair className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="sr-only">Focus: </span>
        <span className="min-w-0 shrink truncate font-medium text-foreground">{focus ? personName(focus) : "Choose a person"}</span>
        {focus && (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            <span aria-hidden="true">· </span>
            {compactLifespan(focus)}
          </span>
        )}
        <Search className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
        <span className="sr-only">. Change focus person</span>
      </button>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className={`relative min-w-0 ${className}`}
      onFocus={clearBlurTimer}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && event.currentTarget.contains(next)) return;
        clearBlurTimer();
        blurTimerRef.current = setTimeout(() => collapse(false), 120);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          collapse(true);
        }
      }}
    >
      <label htmlFor={`${listId}-input`} className="sr-only">Find a person by name or FamilySearch ID</label>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input
        ref={inputRef}
        id={`${listId}-input`}
        role="combobox"
        aria-expanded={listOpen}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeOptionId}
        autoComplete="off"
        value={query}
        placeholder="Name or FamilySearch ID"
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((value) => (results.length ? Math.min(results.length - 1, value + 1) : 0));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((value) => Math.max(0, value - 1));
          } else if (event.key === "Enter" && results[clampedActive]) {
            event.preventDefault();
            choose(results[clampedActive]);
          }
        }}
        className="min-h-11 w-full rounded-full border border-input bg-card pl-9 pr-11 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11"
      />
      <button
        type="button"
        aria-label="Close person search"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => collapse(true)}
        className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary md:size-9 pointer-coarse:size-11"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      {listOpen && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 min-w-[min(20rem,calc(100vw-2rem))] overflow-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
          {results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No one in the loaded vault matches “{query.trim()}”.</li>}
          {results.map((person, i) => (
            <li key={person.id} id={`${listId}-opt-${i}`} role="option" aria-selected={i === clampedActive}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(person)}
                className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-sm ${i === clampedActive ? "bg-muted" : "hover:bg-muted"}`}
              >
                <span className="min-w-0 truncate font-medium text-foreground">{personName(person)}</span>
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{lifespanLabel(person)}{person.fsId ? ` · ${person.fsId}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type DossierRelative = { person: AtlasPerson; role: RelationshipRole };

/** True human roles (Father, Wife, Son…) for everyone linked to `personId`, established and proposed. */
function dossierRelatives(snapshot: AtlasSnapshot, personId: string): Record<"parent" | "partner" | "child", DossierRelative[]> {
  const index = indexAtlas(snapshot);
  const relById = new Map(snapshot.relationships.map((rel) => [rel.id, rel]));
  const groups: Record<"parent" | "partner" | "child", DossierRelative[]> = { parent: [], partner: [], child: [] };
  const seen = new Set<string>();
  const add = (
    group: keyof typeof groups,
    person: AtlasPerson,
    kind: "ParentChild" | "Couple",
    position: "parent" | "child" | null,
    row: AtlasSnapshot["relationships"][number] | null,
    fallbackStatus: string | null,
  ) => {
    const key = `${group}:${person.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const role = relationshipRole({
      kind,
      relatedSex: person.sex,
      relatedPosition: position,
      childRelationType: row?.childRelationType ?? null,
      reviewStatus: row?.reviewStatus ?? fallbackStatus,
    });
    groups[group].push({ person, role });
  };
  const { father, mother, others } = orderedParents(index, personId);
  for (const parent of [father, mother, ...others]) {
    if (!parent) continue;
    const row = relById.get(index.parentChildRelationship.get(`${parent.id}>${personId}`) ?? "") ?? null;
    add("parent", parent, "ParentChild", "parent", row, null);
  }
  for (const { person, link } of spousesOf(index, personId)) {
    const row = relById.get(link.relationshipId) ?? null;
    add("partner", person, "Couple", null, row, null);
  }
  for (const child of childrenOf(index, personId)) {
    const row = relById.get(index.parentChildRelationship.get(`${personId}>${child.id}`) ?? "") ?? null;
    add("child", child, "ParentChild", "child", row, null);
  }
  const proposed = proposedRelativesOf(index, personId);
  const proposedSpouseById = new Map((index.proposedSpouses.get(personId) ?? []).map((link) => [link.spouseId, link.relationshipId]));
  for (const parent of proposed.parents) {
    const row =
      snapshot.relationships.find(
        (rel) => rel.reviewStatus === "proposed" && rel.type === "ParentChild" && rel.person1 === parent.id && rel.person2 === personId,
      ) ?? null;
    add("parent", parent, "ParentChild", "parent", row, "proposed");
  }
  for (const spouse of proposed.spouses) {
    const row =
      relById.get(proposedSpouseById.get(spouse.id) ?? "") ??
      snapshot.relationships.find(
        (rel) =>
          rel.reviewStatus === "proposed" &&
          rel.type === "Couple" &&
          ((rel.person1 === personId && rel.person2 === spouse.id) || (rel.person2 === personId && rel.person1 === spouse.id)),
      ) ??
      null;
    add("partner", spouse, "Couple", null, row, "proposed");
  }
  for (const child of proposed.children) {
    const row =
      snapshot.relationships.find(
        (rel) => rel.reviewStatus === "proposed" && rel.type === "ParentChild" && rel.person1 === personId && rel.person2 === child.id,
      ) ?? null;
    add("child", child, "ParentChild", "child", row, "proposed");
  }
  return groups;
}

function RelativeButtons({ relatives, onSelect, label }: { relatives: DossierRelative[]; onSelect: (id: string) => void; label: string }) {
  if (!relatives.length) return null;
  return (
    <div>
      <p className="font-mono text-[11px] text-muted-foreground">{label}</p>
      <ul className="mt-1 grid gap-1">
        {relatives.map(({ person, role }) => (
          <li key={person.id}>
            <button
              type="button"
              onClick={() => onSelect(person.id)}
              className={`grid min-h-9 w-full grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2 rounded-md border px-2 py-1 text-left text-xs text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:min-h-11 ${
                role.needsReview ? "border-dashed border-annotation/70" : "border-edge bg-card"
              }`}
            >
              <span className={`font-medium ${role.needsReview ? "text-annotation" : "text-muted-foreground"}`}>{role.label}</span>
              <span className="min-w-0 break-words font-medium">{personName(person)}</span>
              <span className="col-start-2 flex flex-wrap gap-x-2 font-mono text-[11px] text-muted-foreground">
                <span>{lifespanLabel(person)}</span>
                {role.needsReview && (
                  <span className="text-annotation">
                    <span aria-hidden="true">✎ </span>Proposed
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The side dossier for whoever is selected: identity, evidence counts and relatives by true role. */
export function PersonDossier({
  snapshot,
  personId,
  focusId,
  onSelect,
  onFocus,
}: {
  snapshot: AtlasSnapshot;
  personId: string | null;
  focusId: string;
  onSelect: (id: string) => void;
  onFocus: (id: string) => void;
}) {
  const index = indexAtlas(snapshot);
  const person = personId ? index.people.get(personId) : undefined;
  if (!person) {
    return (
      <aside className="rounded-lg border border-dashed border-border-subtle p-3 text-sm text-muted-foreground">
        Select anyone in a view to open their dossier here.
      </aside>
    );
  }
  const relatives = dossierRelatives(snapshot, person.id);
  const birthPlace = placeLabel(index, person.birthPlaceId, person.birthPlaceName);
  const deathPlace = placeLabel(index, person.deathPlaceId, person.deathPlaceName);
  const lifespan = lifespanLabel(person);
  // lifespanLabel already says "Living" / "status unknown" when there are no years; never repeat it.
  const livingTag = /living|status unknown/i.test(lifespan) ? "" : person.livingStatusUnknown ? " · Living status unknown" : person.living ? " · Living" : "";
  const deathDateUnknown = !person.living && !person.livingStatusUnknown && !person.deathDate && person.deathYear === null;
  const deathRecorded = [person.deathDate ?? (person.deathYear !== null ? String(person.deathYear) : null), deathPlace].filter(Boolean).join(" · ");
  return (
    <aside aria-label={`Dossier for ${personName(person)}`} className="folio-tray p-3 sm:p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border-subtle bg-muted text-muted-foreground">
          <UserRound className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-xl font-semibold leading-tight text-foreground">{personName(person)}</h2>
          <p className="font-mono text-xs text-muted-foreground">
            {lifespan}{person.fsId ? ` · ${person.fsId}` : ""}{livingTag}
          </p>
        </div>
      </div>
      <dl className="mt-3 grid gap-1.5 text-sm">
        <div className="flex gap-2">
          <dt className="w-12 shrink-0 text-xs leading-5 text-muted-foreground">Born</dt>
          <dd className="min-w-0 text-foreground">{[person.birthDate ?? (person.birthYear !== null ? String(person.birthYear) : null), birthPlace].filter(Boolean).join(" · ") || "Not recorded"}</dd>
        </div>
        {!person.living ? (
          <div className="flex gap-2">
            <dt className="w-12 shrink-0 text-xs leading-5 text-muted-foreground">Died</dt>
            <dd className="min-w-0 text-foreground">{deathDateUnknown ? ["Deceased, date unknown", deathPlace].filter(Boolean).join(" · ") : deathRecorded || "Not recorded"}</dd>
          </div>
        ) : deathRecorded ? (
          <div>
            <dt className="text-xs text-destructive">Recorded death (conflicts with {person.livingStatusUnknown ? "unknown living status" : "living flag"})</dt>
            <dd className="text-foreground">{deathRecorded}</dd>
          </div>
        ) : null}
      </dl>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <ProofBadge state={person.proofState} />
        <span className="rounded-full border border-border-subtle px-2 py-0.5 text-xs text-muted-foreground">Research: {person.researchStatus.replaceAll("_", " ")}</span>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 border-y border-border-subtle py-2 text-center">
        {[["Sources", person.sourceCount], ["Claims", person.claimCount], ["Conflicts", person.conflictCount]].map(([label, value]) => (
          <div key={label}>
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="font-mono text-base tabular-nums text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 grid gap-2.5">
        <RelativeButtons label="Parents" relatives={relatives.parent} onSelect={onSelect} />
        <RelativeButtons label="Partners" relatives={relatives.partner} onSelect={onSelect} />
        <RelativeButtons label="Children" relatives={relatives.child} onSelect={onSelect} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {person.id !== focusId && (
          <button type="button" onClick={() => onFocus(person.id)} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:min-h-9 pointer-coarse:min-h-11">
            <Crosshair className="size-4" aria-hidden="true" /> Recentre here
          </button>
        )}
        <SafeLink href={personHref(person.id)} className="inline-flex min-h-11 items-center rounded-md border border-edge px-3 text-sm font-medium text-primary hover:bg-muted md:min-h-9 pointer-coarse:min-h-11">
          Open person <span aria-hidden="true" className="ml-1">→</span>
        </SafeLink>
      </div>
    </aside>
  );
}

/** Honest empty state: nothing to draw until someone is in the vault. */
export function AtlasEmptyState({ title = "Visual Atlas", notice }: { title?: string; notice?: string | null }) {
  return (
    <section className="folio-tray mx-auto max-w-3xl p-6 sm:p-8">
      {notice && (
        <p role="status" className="mb-4 rounded-md border border-accent/60 bg-annotation-surface px-3.5 py-2.5 text-sm text-foreground">
          {notice}
        </p>
      )}
      <div className="grid gap-6 sm:grid-cols-[1fr_160px] sm:items-center">
        <div>
          <h1 className="font-display text-4xl font-semibold leading-tight text-foreground">{title}</h1>
          <p className="mt-3 text-base leading-7 text-muted-foreground">
            Your vault has no people yet, so there is no tree, timeline or map to draw. Add the first person by hand, or bring in your FamilySearch tree, and every Atlas view fills from what you record.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <SafeLink href="/app/people/new" className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">Add a person</SafeLink>
            <SafeLink href="/app/imports" className="inline-flex min-h-11 items-center rounded-md border border-edge px-4 text-sm font-medium text-primary hover:bg-muted">Import your FamilySearch tree</SafeLink>
          </div>
        </div>
        <ArchiveIllustration className="mx-auto h-32 w-auto text-muted-foreground" />
      </div>
    </section>
  );
}
