"use client";

import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { buildPedigreeTree } from "@/lib/atlas/family";
import { childrenOf, indexAtlas, lifespanLabel, personName, searchPeople } from "@/lib/atlas/graph";
import { buildComparativeTimeline, defaultTimelinePeople, SOURCE_GAP_YEARS, type TimelineEventMark } from "@/lib/atlas/timeline";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import { personHref, Segmented, type AtlasViewProps } from "./AtlasParts";
import { SafeLink } from "@/components/layout/SafeLink";

type Scope = "family" | "ancestors" | "descendants";
const SCOPES = [
  { value: "family" as const, label: "Immediate family" },
  { value: "ancestors" as const, label: "Ancestors" },
  { value: "descendants" as const, label: "Descendants" },
];

const GAP_PATTERN = "repeating-linear-gradient(135deg, color-mix(in srgb, var(--annotation) 45%, transparent) 0 3px, transparent 3px 7px)";

function scopePeople(snapshot: AtlasSnapshot, focusId: string, scope: Scope, includeProposed: boolean): string[] {
  if (scope === "family") return defaultTimelinePeople(snapshot, focusId, includeProposed);
  if (scope === "ancestors") {
    return buildPedigreeTree(snapshot, focusId, 4, { includeProposed }).nodes.flatMap((node) => (node.person && !node.repeated ? [node.person.id] : []));
  }
  const index = indexAtlas(snapshot, includeProposed);
  const ids = [focusId];
  for (const child of childrenOf(index, focusId)) {
    ids.push(child.id);
    for (const grandchild of childrenOf(index, child.id)) ids.push(grandchild.id);
  }
  return ids.slice(0, 30);
}

/** Greedy lanes so overlapping context bands never cover each other. */
function laneBands<T extends { startYear: number; endYear: number }>(bands: T[]): (T & { lane: number })[] {
  const lanes: number[] = [];
  return bands.map((band) => {
    let lane = lanes.findIndex((end) => end < band.startYear);
    if (lane === -1) lane = lanes.length;
    lanes[lane] = band.endYear + 2;
    return { ...band, lane };
  });
}

export function TimelineView({ snapshot, focusId, selectedId, includeProposed = false, onSelect, onFocus }: AtlasViewProps) {
  const [state, setState] = useState<{ focus: string; scope: Scope; added: string[]; hidden: string[] }>({ focus: focusId, scope: "family", added: [], hidden: [] });
  const current = state.focus === focusId ? state : { focus: focusId, scope: "family" as Scope, added: [], hidden: [] };
  const update = (patch: Partial<typeof current>) => setState({ ...current, ...patch });
  const [query, setQuery] = useState("");
  const [activeEvent, setActiveEvent] = useState<{ personId: string; mark: TimelineEventMark } | null>(null);
  const index = indexAtlas(snapshot, includeProposed);
  const scoped = useMemo(() => scopePeople(snapshot, focusId, current.scope, includeProposed), [snapshot, focusId, current.scope, includeProposed]);
  const candidates = useMemo(() => [...new Set([...scoped, ...current.added])], [scoped, current.added]);
  const hidden = current.hidden;
  const shown = useMemo(() => candidates.filter((id) => !hidden.includes(id)), [candidates, hidden]);
  const timeline = useMemo(() => buildComparativeTimeline(snapshot, shown), [snapshot, shown]);
  const results = useMemo(() => searchPeople(snapshot, query, 6).filter((person) => !candidates.includes(person.id)), [snapshot, query, candidates]);
  const span = Math.max(1, timeline.endYear - timeline.startYear);
  const pct = (year: number) => `${(((year - timeline.startYear) / span) * 100).toFixed(3)}%`;
  const width = (from: number, to: number) => `${((Math.max(0.6, to - from) / span) * 100).toFixed(3)}%`;
  const bands = laneBands(timeline.contexts);
  const laneCount = bands.reduce((max, band) => Math.max(max, band.lane + 1), 0);
  const gapRows = timeline.rows.filter((row) => row.gaps.length);
  const allEvents = useMemo(
    () =>
      timeline.rows
        .flatMap((row) => row.events.map((mark) => ({ personId: row.person.id, personName: row.name, mark })))
        .sort((a, b) => a.mark.year - b.mark.year || a.personName.localeCompare(b.personName)),
    [timeline.rows],
  );

  return (
    <section aria-labelledby="timeline-heading" className="grid gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="timeline-heading" className="font-display text-2xl font-semibold text-foreground">Comparative Timeline</h2>
          <p className="text-sm text-muted-foreground">Lives side by side with dated events, historical eras and stretches of more than {SOURCE_GAP_YEARS} years with no accepted claim or linked citation.</p>
        </div>
        <Segmented label="Compare" value={current.scope} options={SCOPES} onChange={(scope) => update({ scope, hidden: [] })} />
      </header>

      <div className="flex flex-wrap items-center gap-2">
        {candidates.map((id) => {
          const person = index.people.get(id);
          if (!person) return null;
          const hidden = current.hidden.includes(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={!hidden}
              onClick={() => update({ hidden: hidden ? current.hidden.filter((row) => row !== id) : [...current.hidden, id] })}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-primary ${hidden ? "border-dashed border-border text-muted-foreground" : "border-border bg-card text-foreground"} ${id === focusId ? "ring-1 ring-accent" : ""}`}
            >
              {personName(person)}
              {!hidden && current.added.includes(id) ? <X className="size-3.5" aria-label="Hide" /> : null}
            </button>
          );
        })}
        <div className="relative">
          <label htmlFor="timeline-add" className="sr-only">Add a person to the timeline</label>
          <div className="flex items-center gap-1 rounded-full border border-dashed border-border bg-card pl-3">
            <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
            <input id="timeline-add" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Add someone" className="min-h-11 w-40 rounded-full bg-transparent pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none" />
          </div>
          {query.trim() && results.length > 0 && (
            <ul className="absolute left-0 top-full z-20 mt-1 w-72 rounded-lg border border-border bg-popover p-1 shadow-lg">
              {results.map((person) => (
                <li key={person.id}>
                  <button type="button" onClick={() => { update({ added: [...current.added, person.id] }); setQuery(""); }} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-sm hover:bg-muted">
                    <span className="truncate text-foreground">{personName(person)}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{lifespanLabel(person)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {timeline.rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          No one in this comparison has a recorded birth, death or dated event yet. Add dates to a person, or add someone else, to draw the timeline.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <div className="min-w-[760px] p-3">
            <div className="grid grid-cols-[11rem_1fr] gap-3">
              <div />
              <div className="relative h-6 border-b border-border">
                {timeline.ticks.map((year) => (
                  <span key={year} className="absolute top-0 -translate-x-1/2 font-mono text-[11px] text-muted-foreground" style={{ left: pct(year) }}>{year}</span>
                ))}
              </div>
              {laneCount > 0 && (
                <>
                  <p className="self-center text-xs text-muted-foreground">Historical context</p>
                  <div className="relative" style={{ height: laneCount * 26 }}>
                    {bands.map((band) => (
                      <div
                        key={band.id}
                        title={`${band.title} · ${band.startYear}–${band.endYear}${band.place ? ` · ${band.place}` : ""}`}
                        className={`absolute flex h-5 items-center overflow-hidden rounded px-1.5 text-[11px] ${band.local ? "bg-evidence-surface text-evidence ring-1 ring-evidence/40" : "bg-muted text-muted-foreground ring-1 ring-border"}`}
                        style={{ left: pct(band.startYear), width: width(band.startYear, band.endYear), top: band.lane * 26 }}
                      >
                        <span className="truncate">{band.title}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="relative mt-2">
              <div className="pointer-events-none absolute inset-y-0 left-[11.75rem] right-0" aria-hidden="true">
                {timeline.ticks.map((year) => (
                  <span key={year} className="absolute inset-y-0 border-l border-border/60" style={{ left: pct(year) }} />
                ))}
                {bands.map((band) => (
                  <span key={band.id} className={`absolute inset-y-0 ${band.local ? "bg-evidence/10" : "bg-foreground/[0.03]"}`} style={{ left: pct(band.startYear), width: width(band.startYear, band.endYear) }} />
                ))}
              </div>
              <ol className="relative grid gap-1">
                {timeline.rows.map((row) => {
                  const selected = row.person.id === selectedId;
                  return (
                    <li key={row.person.id} className="grid grid-cols-[11rem_1fr] items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onSelect(row.person.id)}
                        onDoubleClick={() => onFocus(row.person.id)}
                        aria-pressed={selected}
                        className={`min-h-11 truncate rounded-md px-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-primary ${selected ? "bg-secondary font-semibold text-foreground" : "text-foreground hover:bg-muted"}`}
                      >
                        {row.name}
                        <span className="block font-mono text-[11px] font-normal text-muted-foreground">{lifespanLabel(row.person)}</span>
                      </button>
                      <div className="relative h-11">
                        {row.gaps.map((gap) => (
                          <div
                            key={`${gap.fromYear}-${gap.toYear}`}
                            className="absolute top-1/2 h-5 -translate-y-1/2 rounded-sm"
                            style={{ left: pct(gap.fromYear), width: width(gap.fromYear, gap.toYear), backgroundImage: GAP_PATTERN }}
                            title={`No source ${gap.fromYear}–${gap.toYear} (${gap.years} years)`}
                          />
                        ))}
                        <div
                          className={`absolute top-1/2 h-3 -translate-y-1/2 rounded-full ${row.vitalConflict ? "bg-destructive/35 ring-1 ring-destructive/70" : "bg-primary/35 ring-1 ring-primary/50"}`}
                          style={{
                            left: pct(row.startYear as number),
                            width: width(row.startYear as number, row.endYear as number),
                            borderLeft: row.startEstimated ? "2px dashed var(--primary)" : undefined,
                            borderRight: row.endEstimated ? "2px dashed var(--primary)" : undefined,
                          }}
                          title={`${row.name}: ${row.startYear}${row.startEstimated ? " (estimated)" : ""} to ${row.endYear}${row.endEstimated ? " (estimated)" : ""}${row.vitalConflict ? " — living flag conflicts with death year" : ""}`}
                        />
                        {row.events.map((mark) => (
                          <button
                            key={mark.eventId}
                            type="button"
                            aria-label={`${mark.label} ${mark.year}${mark.place ? `, ${mark.place}` : ""}${mark.sourced ? ", sourced" : ", no citation"}`}
                            title={`${mark.label} ${mark.year}${mark.place ? ` · ${mark.place}` : ""}`}
                            onClick={() => { setActiveEvent({ personId: row.person.id, mark }); onSelect(row.person.id); }}
                            className="absolute top-1/2 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary"
                            style={{ left: pct(mark.year) }}
                          >
                            <span className={`block size-3 rotate-45 border-2 ${mark.sourced ? "border-evidence bg-evidence" : "border-annotation bg-card"} ${activeEvent?.mark.eventId === mark.eventId ? "ring-2 ring-foreground" : ""}`} />
                          </button>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-6 rounded-full bg-primary/25 ring-1 ring-primary/40" /> Recorded lifespan</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-6 rounded-full border-x-2 border-dashed border-primary bg-primary/15" /> Estimated end</span>
        <span className="inline-flex items-center gap-1.5"><span className="block size-2.5 rotate-45 bg-evidence" /> Event with a citation</span>
        <span className="inline-flex items-center gap-1.5"><span className="block size-2.5 rotate-45 border-2 border-annotation" /> Event without a citation</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-6 rounded-sm" style={{ backgroundImage: GAP_PATTERN }} /> Source gap over {SOURCE_GAP_YEARS} years (accepted evidence)</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-6 rounded-sm bg-evidence-surface ring-1 ring-evidence/40" /> Local history note</span>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="folio-tray p-3">
          <p className="font-mono text-[11px] text-muted-foreground">Dated events · {allEvents.length}</p>
          {activeEvent && (
            <div className="mt-2 rounded-md border border-primary/40 bg-secondary/40 p-2.5">
              <p className="font-display text-xl font-semibold text-foreground">{activeEvent.mark.label} · {activeEvent.mark.year}{activeEvent.mark.endYear ? `–${activeEvent.mark.endYear}` : ""}</p>
              <p className="text-sm text-foreground">{personName(index.people.get(activeEvent.personId))} · {activeEvent.mark.role === "primary" ? "principal" : activeEvent.mark.role}</p>
              <p className="text-sm text-muted-foreground">{activeEvent.mark.place ?? "Place not recorded"} · {activeEvent.mark.sourced ? "has a citation" : "no citation yet"}</p>
            </div>
          )}
          {allEvents.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">No dated events are recorded for the people shown.</p>
          ) : (
            <ul className="mt-2 grid max-h-60 gap-1 overflow-y-auto">
              {allEvents.slice(0, 60).map(({ personId, personName: who, mark }) => {
                const isSelected = activeEvent?.mark.eventId === mark.eventId && activeEvent.personId === personId;
                return (
                  <li key={`${personId}-${mark.eventId}`}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => { setActiveEvent({ personId, mark }); onSelect(personId); }}
                      className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-primary ${isSelected ? "border-primary bg-secondary text-foreground" : "border-border bg-card text-foreground hover:bg-muted"}`}
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-mono text-xs text-muted-foreground">{mark.year}</span>{" "}
                        <span className="font-medium">{mark.label}</span> · {who}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{mark.sourced ? "cited" : "uncited"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="folio-tray p-3">
          <p className="font-mono text-[11px] text-muted-foreground">Source gaps over {SOURCE_GAP_YEARS} years · {gapRows.reduce((sum, row) => sum + row.gaps.length, 0)}</p>
          {gapRows.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">No long unsourced stretches among these lives.</p>
          ) : (
            <ul className="mt-1 grid gap-1 text-sm">
              {gapRows.slice(0, 12).map((row) => (
                <li key={row.person.id} className="flex flex-wrap items-baseline gap-x-2">
                  <SafeLink href={personHref(row.person.id)} className="font-medium text-primary hover:underline">{row.name}</SafeLink>
                  <span className="font-mono text-xs text-muted-foreground">{row.gaps.map((gap) => `${gap.fromYear}–${gap.toYear}`).join(", ")}</span>
                </li>
              ))}
            </ul>
          )}
          {timeline.undatedPeople.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">Not drawn (no dates yet): {timeline.undatedPeople.map((person) => personName(person)).join(", ")}</p>
          )}
        </div>
      </div>
    </section>
  );
}
