"use client";

import { useMemo, useState } from "react";
import { buildDecadeHistogramBuckets, buildPlaceTimeMachine, placeOptions } from "@/lib/atlas/research";
import { indexAtlas, lifespanLabel, personName } from "@/lib/atlas/graph";
import { SafeLink } from "@/components/layout/SafeLink";
import { Segmented, type AtlasViewProps } from "./AtlasParts";

const WIDTHS = [
  { value: 1, label: "1 decade" },
  { value: 2, label: "20 years" },
  { value: 5, label: "50 years" },
];

export function PlaceTimeMachineView({ snapshot, focusId, selectedId, initialPlaceId = null, onPlaceChange, onSelect }: AtlasViewProps) {
  const baseOptions = useMemo(() => placeOptions(snapshot), [snapshot]);
  const index = indexAtlas(snapshot);
  const options = useMemo(() => {
    const byId = new Map(baseOptions.map((row) => [row.placeId, row]));
    const textOnly = baseOptions.filter((row) => !row.catalogued);
    const catalogued: typeof baseOptions = [];
    // Compute subtree activity (direct + all descendants) for every catalogued place
    // so parent places with or without direct activity always show their full count.
    for (const place of snapshot.places) {
      const seen = new Set<string>();
      const queue = [place.id];
      let activity = 0;
      let firstYear: number | null = null;
      let lastYear: number | null = null;
      while (queue.length) {
        const nextId = queue.shift()!;
        if (seen.has(nextId)) continue;
        seen.add(nextId);
        const opt = byId.get(nextId);
        if (opt) {
          activity += opt.activity;
          if (opt.firstYear !== null) firstYear = firstYear === null ? opt.firstYear : Math.min(firstYear, opt.firstYear);
          if (opt.lastYear !== null) lastYear = lastYear === null ? opt.lastYear : Math.max(lastYear, opt.lastYear);
        }
        for (const childId of index.placeChildren.get(nextId) ?? []) queue.push(childId);
      }
      if (activity > 0 || place.id === initialPlaceId) {
        catalogued.push({
          placeId: place.id,
          name: place.fullName,
          catalogued: true,
          activity,
          firstYear,
          lastYear,
        });
      }
    }
    return [...catalogued, ...textOnly].sort(
      (a, b) => Number(b.catalogued) - Number(a.catalogued) || b.activity - a.activity || a.name.localeCompare(b.name),
    );
  }, [baseOptions, snapshot.places, index.placeChildren, initialPlaceId]);
  const requestedFound = Boolean(initialPlaceId && options.some((row) => row.placeId === initialPlaceId));
  const missingRequestedPlace = Boolean(initialPlaceId && !requestedFound);
  const { preferred, focusBirthYear } = useMemo(() => {
    const person = snapshot.people.find((row) => row.id === focusId);
    const birthPlaceKey =
      person?.birthPlaceId && options.some((row) => row.placeId === person.birthPlaceId)
        ? person.birthPlaceId
        : person?.birthPlaceName
          ? options.find((row) => row.placeId === `text:${person.birthPlaceName!.trim().toLowerCase()}`)?.placeId ?? null
          : null;
    return { preferred: birthPlaceKey ?? options[0]?.placeId ?? null, focusBirthYear: person?.birthYear ?? null };
  }, [snapshot, focusId, options]);
  const [uncontrolledPlaceId, setUncontrolledPlaceId] = useState<string | null>(null);
  const [textPlaceChoice, setTextPlaceChoice] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const controlledPlaceId = requestedFound ? initialPlaceId : null;
  const placeId = onPlaceChange
    ? controlledPlaceId ?? textPlaceChoice ?? preferred
    : uncontrolledPlaceId ?? controlledPlaceId ?? preferred;
  const option = options.find((row) => row.placeId === placeId);
  const defaultDecade = Math.floor((focusBirthYear ?? option?.firstYear ?? 1900) / 10) * 10;
  const [decadeChoice, setDecadeChoice] = useState<{ placeId: string | null; decade: number } | null>(null);
  const [width, setWidth] = useState(1);
  const machineRange = useMemo(() => buildPlaceTimeMachine(snapshot, placeId, 0, 0), [snapshot, placeId]);
  const minDecade = Math.floor((machineRange.range?.minYear ?? defaultDecade) / 10) * 10;
  const maxDecade = Math.floor((machineRange.range?.maxYear ?? defaultDecade) / 10) * 10;
  const decade = decadeChoice?.placeId === placeId ? decadeChoice.decade : Math.min(maxDecade, Math.max(minDecade, defaultDecade));
  const machine = useMemo(() => buildPlaceTimeMachine(snapshot, placeId, decade, decade + (width - 1) * 10), [snapshot, placeId, decade, width]);
  const buckets = useMemo(() => buildDecadeHistogramBuckets(machine.decades, minDecade, maxDecade), [machine.decades, minDecade, maxDecade]);
  const peak = buckets.reduce((max, row) => Math.max(max, row.count), 1);
  const filtered = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (needle ? options.filter((row) => row.name.toLowerCase().includes(needle)) : options).slice(0, 300);
  }, [options, filter]);

  if (!options.length) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
        {missingRequestedPlace && (
          <p role="status" className="mb-2 text-annotation">
            The linked place is not available in this loaded Atlas snapshot{snapshot.limits.places.capped ? " (places hit the Atlas snapshot cap)" : ""}.
          </p>
        )}
        <p>No catalogued places carry dated events yet. Link births, deaths or events to a place to travel through it here.</p>
      </div>
    );
  }
  return (
    <section aria-labelledby="place-heading" className="grid gap-3">
      <header>
        <h2 id="place-heading" className="font-display text-2xl font-semibold text-foreground">Place Time-Machine</h2>
        <p className="text-sm text-muted-foreground">Pick a place, then scrub through the decades: everyone, every event and every local history note active in that window, including places within it.</p>
        {missingRequestedPlace && (
          <p role="status" className="mt-1 text-xs text-annotation">
            The linked place is not in this loaded Atlas snapshot{snapshot.limits.places.capped ? " (places hit the Atlas snapshot cap)" : ""}. Showing {option?.name ?? "another recorded place"} instead.
          </p>
        )}
      </header>
      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="grid content-start gap-2">
          <label htmlFor="place-filter" className="text-sm text-muted-foreground">Place</label>
          <input id="place-filter" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={`Filter ${options.length} places`} className="min-h-11 rounded-lg border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary" />
          <select
            aria-label="Choose a place"
            value={placeId ?? ""}
            onChange={(event) => {
              const next = event.target.value;
              if (!onPlaceChange) {
                setUncontrolledPlaceId(next);
                return;
              }
              if (next.startsWith("text:")) {
                setTextPlaceChoice(next);
                onPlaceChange(null);
              } else {
                setTextPlaceChoice(null);
                onPlaceChange(next);
              }
            }}
            className="min-h-11 rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          >
            {placeId && !filtered.some((row) => row.placeId === placeId) && option && <option value={option.placeId}>{option.name}</option>}
            {filtered.map((row) => (
              <option key={row.placeId} value={row.placeId}>{row.name} ({row.activity})</option>
            ))}
          </select>
        </div>
        <div className="grid content-start gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-display text-3xl font-semibold tabular-nums text-foreground">{machine.window.start}–{machine.window.end}</p>
            <Segmented label="Window" value={width} options={WIDTHS} onChange={setWidth} />
          </div>
          <p className="text-xs text-muted-foreground">
            Dated records at this place per decade (peak <span className="font-mono tabular-nums">{peak}</span>); dark bars fall in the window.
          </p>
          <div className="flex h-12 items-end gap-px rounded-md border border-border bg-card px-1 pt-1" aria-hidden="true">
            {buckets.map((bucket) => {
              const inside = bucket.endYear >= machine.window.start && bucket.startDecade <= machine.window.end;
              return (
                <span
                  key={bucket.startDecade}
                  className={`flex-1 rounded-t-sm ${inside ? "bg-primary" : "bg-muted-foreground/30"}`}
                  style={{ height: `${Math.max(bucket.count ? 10 : 2, (bucket.count / peak) * 100)}%` }}
                  title={`${bucket.label}: ${bucket.count} dated ${bucket.count === 1 ? "record" : "records"}`}
                />
              );
            })}
          </div>
          <label htmlFor="decade-slider" className="sr-only">Decade</label>
          <input
            id="decade-slider"
            type="range"
            min={minDecade}
            max={maxDecade}
            step={10}
            value={decade}
            onChange={(event) => setDecadeChoice({ placeId, decade: Number(event.target.value) })}
            className="h-11 w-full accent-[var(--primary)]"
            aria-valuetext={`${decade}s`}
          />
          <p className="flex justify-between font-mono text-[11px] text-muted-foreground"><span>{minDecade}s</span><span>{maxDecade}s</span></p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="folio-tray p-3">
          <p className="font-mono text-[11px] text-muted-foreground">People with a recorded event here · {machine.people.length}</p>
          <p className="text-[11px] text-muted-foreground">Births, deaths, burials and residences all count; an event here is not proof they lived here.</p>
          {machine.people.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">No one is recorded here in this window.</p> : (
            <ul className="mt-1 grid gap-1">
              {machine.people.map(({ person, touches }) => (
                <li key={person.id}>
                  <button type="button" onClick={() => onSelect(person.id)} className={`min-h-11 text-left text-sm hover:underline ${person.id === selectedId ? "font-semibold text-foreground" : "text-foreground"}`}>{personName(person)} <span className="font-mono text-xs text-muted-foreground">{lifespanLabel(person)}</span></button>
                  <p className="text-xs text-muted-foreground">{touches.join(" · ")}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="folio-tray p-3">
          <p className="font-mono text-[11px] text-muted-foreground">Events · {machine.events.length}</p>
          {machine.events.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">No dated events here in this window.</p> : (
            <ul className="mt-1 grid gap-1.5 text-sm">
              {machine.events.map(({ event, people }) => (
                <li key={event.id} className="grid grid-cols-[3rem_1fr] gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{event.year}</span>
                  <span className="text-foreground">{event.label}{people.length ? ` · ${people.map((person) => personName(person)).join(", ")}` : ""}<span className="block text-xs text-muted-foreground">{event.placeId ? index.places.get(event.placeId)?.name : event.placeName}</span></span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="folio-tray p-3">
          <p className="font-mono text-[11px] text-muted-foreground">Local history · {machine.contexts.length}</p>
          {machine.contexts.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">No history notes cover this place and window.</p> : (
            <ul className="mt-1 grid gap-1.5 text-sm">
              {machine.contexts.map((context) => (
                <li key={context.id}>
                  <span className="text-foreground">{context.title}</span>
                  <span className="block font-mono text-[11px] text-muted-foreground">{context.startYear}–{context.endYear} · {context.topic.replaceAll("_", " ")}{context.reviewStatus ? ` · ${context.reviewStatus}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
          {machine.place?.catalogued && placeId && <SafeLink href={`/app/places/${encodeURIComponent(placeId)}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">Open place →</SafeLink>}
        </div>
      </div>
    </section>
  );
}
