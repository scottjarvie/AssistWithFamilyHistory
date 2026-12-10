"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Crosshair, Search, UserRound, X } from "lucide-react";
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

export function ProofBadge({ state }: { state: AtlasProofState }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${PROOF_TONE[state]}`}>
      {PROOF_STATE_LABELS[state]}
    </span>
  );
}

export function personHref(personId: string) {
  return `/app/people/${encodeURIComponent(personId)}`;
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
            className={`min-h-11 min-w-11 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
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

/** Fast name / FamilySearch ID search with a one-tap recentre. */
export function FocusPersonPicker({
  snapshot,
  focusId,
  onFocus,
}: {
  snapshot: AtlasSnapshot;
  focusId: string;
  onFocus: (personId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = useMemo(() => searchPeople(snapshot, query, 10), [snapshot, query]);
  const focus = indexAtlas(snapshot).people.get(focusId);
  const choose = (person: AtlasPerson) => {
    onFocus(person.id);
    setQuery("");
    setOpen(false);
  };
  const clampedActive = results.length ? Math.min(active, results.length - 1) : 0;
  const activeOptionId = open && query.trim() && results[clampedActive] ? `${listId}-opt-${clampedActive}` : undefined;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="relative min-w-0 flex-1 sm:min-w-[min(100%,16rem)]">
        <label htmlFor={`${listId}-input`} className="sr-only">Find a person by name or FamilySearch ID</label>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          ref={inputRef}
          id={`${listId}-input`}
          role="combobox"
          aria-expanded={open && query.trim().length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          value={query}
          placeholder="Find a person by name or FamilySearch ID"
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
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
            } else if (event.key === "Escape") setOpen(false);
          }}
          className="min-h-11 w-full rounded-lg border border-input bg-card pl-9 pr-11 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear person search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setQuery("");
              setOpen(false);
              setActive(0);
              inputRef.current?.focus();
            }}
            className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
        {open && query.trim() && (
          <ul id={listId} role="listbox" className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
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
      {focus && (
        <p className="flex min-h-11 max-w-full min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm">
          <Crosshair className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="shrink-0 text-muted-foreground">Focus</span>
          <span className="min-w-0 truncate font-medium text-foreground">{personName(focus)}</span>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{lifespanLabel(focus)}</span>
        </p>
      )}
    </div>
  );
}

function RelativeButtons({ people, onSelect, label }: { people: AtlasPerson[]; onSelect: (id: string) => void; label: string }) {
  if (!people.length) return null;
  return (
    <div>
      <p className="font-mono text-[11px] text-muted-foreground">{label}</p>
      <ul className="mt-1 flex flex-wrap gap-1">
        {people.map((person) => (
          <li key={person.id}>
            <button type="button" onClick={() => onSelect(person.id)} className="min-h-11 rounded-md border border-edge bg-card px-2 text-left text-xs text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
              {personName(person)} <span className="font-mono text-muted-foreground">{lifespanLabel(person)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The side dossier for whoever is selected: identity, evidence counts and relatives. */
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
      <aside className="rounded-lg border border-dashed border-border bg-card/60 p-4 text-sm text-muted-foreground">
        Select anyone in a view to open their dossier here.
      </aside>
    );
  }
  const { father, mother, others } = orderedParents(index, person.id);
  const parents = [father, mother, ...others].filter((row): row is AtlasPerson => Boolean(row));
  const proposed = proposedRelativesOf(index, person.id);
  const hasProposed = proposed.parents.length > 0 || proposed.spouses.length > 0 || proposed.children.length > 0;
  const birthPlace = placeLabel(index, person.birthPlaceId, person.birthPlaceName);
  const deathPlace = placeLabel(index, person.deathPlaceId, person.deathPlaceName);
  const livingTag = person.livingStatusUnknown ? " · Living status unknown" : person.living ? " · Living" : "";
  const deathRecorded = [person.deathDate ?? (person.deathYear !== null ? String(person.deathYear) : null), deathPlace].filter(Boolean).join(" · ");
  return (
    <aside aria-label={`Dossier for ${personName(person)}`} className="folio-tray p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-muted text-muted-foreground">
          <UserRound className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-semibold leading-tight text-foreground">{personName(person)}</h2>
          <p className="font-mono text-xs text-muted-foreground">
            {lifespanLabel(person)}{person.fsId ? ` · ${person.fsId}` : ""}{livingTag}
          </p>
        </div>
      </div>
      <dl className="mt-4 grid gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Born</dt>
          <dd className="text-foreground">{[person.birthDate ?? (person.birthYear !== null ? String(person.birthYear) : null), birthPlace].filter(Boolean).join(" · ") || "Not recorded"}</dd>
        </div>
        {!person.living ? (
          <div>
            <dt className="text-xs text-muted-foreground">Died</dt>
            <dd className="text-foreground">{deathRecorded || "Not recorded"}</dd>
          </div>
        ) : deathRecorded ? (
          <div>
            <dt className="text-xs text-destructive">Recorded death (conflicts with {person.livingStatusUnknown ? "unknown living status" : "living flag"})</dt>
            <dd className="text-foreground">{deathRecorded}</dd>
          </div>
        ) : null}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ProofBadge state={person.proofState} />
        <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">Research: {person.researchStatus.replaceAll("_", " ")}</span>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 border-y border-border py-3 text-center">
        {[["Sources", person.sourceCount], ["Claims", person.claimCount], ["Conflicts", person.conflictCount]].map(([label, value]) => (
          <div key={label}>
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="font-mono text-lg tabular-nums text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 grid gap-3">
        <RelativeButtons label="Parents" people={parents} onSelect={onSelect} />
        <RelativeButtons label="Spouses" people={spousesOf(index, person.id).map((row) => row.person)} onSelect={onSelect} />
        <RelativeButtons label="Children" people={childrenOf(index, person.id)} onSelect={onSelect} />
        {hasProposed && (
          <div className="rounded-md border border-dashed border-accent/60 bg-annotation-surface p-2 grid gap-2">
            <p className="font-mono text-[10px] text-annotation">Proposed (pending review)</p>
            <RelativeButtons label="Proposed parents" people={proposed.parents} onSelect={onSelect} />
            <RelativeButtons label="Proposed spouses" people={proposed.spouses} onSelect={onSelect} />
            <RelativeButtons label="Proposed children" people={proposed.children} onSelect={onSelect} />
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {person.id !== focusId && (
          <button type="button" onClick={() => onFocus(person.id)} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <Crosshair className="size-4" aria-hidden="true" /> Recentre here
          </button>
        )}
        <SafeLink href={personHref(person.id)} className="inline-flex min-h-11 items-center rounded-md border border-edge px-3 text-sm font-medium text-primary hover:bg-muted">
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
