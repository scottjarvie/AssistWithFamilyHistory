"use client";

import { useState } from "react";
import { Fact, TrustGlyph } from "@/components/design";
import {
  SAMPLE_ANCESTORS,
  SAMPLE_LOUPE_FACT,
  SAMPLE_TIMELINE,
  type SampleTimelineEvent,
} from "./content";

type Box = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

export type SampleMapView = "journey" | "isles";

/** The example map, projected on the server from the bundled Natural Earth basemap. */
export type SampleMapLayer = {
  views: Record<SampleMapView, Box>;
  countries: { id: string; name: string; path: string; shaded: boolean }[];
  places: (Point & { id: string; name: string; labelLeft?: boolean })[];
  moves: { id: string; year: string; text: string; path: string; view: SampleMapView; from: string; to: string }[];
};

const VIEW_LABELS: Record<SampleMapView, string> = {
  journey: "Whole journey",
  isles: "British Isles",
};

function contains(box: Box, point: Point) {
  return point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
}

function viewBox(box: Box) {
  return `${box.x} ${box.y} ${box.width} ${box.height}`;
}

function SampleMap({ map }: { map: SampleMapLayer }) {
  const [view, setView] = useState<SampleMapView>("journey");
  const [moveId, setMoveId] = useState(map.moves[2]?.id ?? map.moves[0]?.id);
  const box = map.views[view];
  const move = map.moves.find(item => item.id === moveId);
  const active = new Set(move ? [move.from, move.to] : []);

  return (
    <section className="fh-preview fh-preview-map" aria-labelledby="fh-map-title">
      <h3 id="fh-map-title">Migration map</h3>
      <p className="fh-preview-lede">Where the family lived and moved, drawn on an offline Natural Earth map.</p>
      <div className="fh-segmented" role="group" aria-label="Map extent">
        {(Object.keys(VIEW_LABELS) as SampleMapView[]).map(id => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>
            {VIEW_LABELS[id]}
          </button>
        ))}
      </div>
      <div className="fh-map-frame">
        <svg
          className="fh-map-svg"
          viewBox={viewBox(box)}
          role="img"
          aria-label="Example map: Kilmarnock and Paisley in Scotland, Leeds in England, then by sea from Liverpool to Quebec and on to Hamilton, Ontario."
          data-view={view}
        >
          <rect x={box.x} y={box.y} width={box.width} height={box.height} className="fh-map-sea" />
          {map.countries.map(country => (
            <path key={country.id} d={country.path} className={country.shaded ? "fh-map-land fh-map-shaded" : "fh-map-land"} />
          ))}
          {map.moves.map(item => (
            <path
              key={item.id}
              d={item.path}
              className={item.id === moveId ? "fh-map-route fh-map-route-active" : "fh-map-route"}
            />
          ))}
        </svg>
        {/* Places sit in HTML over the map so markers and names keep one size at either zoom. */}
        <ul className="fh-map-places" aria-hidden="true">
          {map.places.filter(place => contains(box, place)).map(place => (
            <li
              key={place.id}
              className={active.has(place.id) ? "fh-map-place fh-map-place-active" : "fh-map-place"}
              data-label-left={place.labelLeft ? "" : undefined}
              style={{ left: `${(((place.x - box.x) / box.width) * 100).toFixed(2)}%`, top: `${(((place.y - box.y) / box.height) * 100).toFixed(2)}%` }}
            >
              {active.has(place.id) || view === "isles" ? <span>{place.name}</span> : null}
            </li>
          ))}
        </ul>
      </div>
      <ol className="fh-moves" aria-label="Moves">
        {map.moves.map(item => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={item.id === moveId}
              onClick={() => {
                setMoveId(item.id);
                setView(item.view);
              }}
            >
              <data value={item.year}>{item.year}</data>
              <span>{item.text}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

const TIMELINE_START = 1845;
const TIMELINE_END = 1980;
const TICKS = [1850, 1875, 1900, 1925, 1950, 1975];
const share = (years: number) => (years / (TIMELINE_END - TIMELINE_START)) * 100;
const pct = (year: number) => `${share(year - TIMELINE_START).toFixed(2)}%`;
const widthPct = (from: number, to: number) => `${share(to - from).toFixed(2)}%`;

const EVENT_LABELS: Record<SampleTimelineEvent["kind"], string> = {
  birth: "Birth",
  marriage: "Marriage",
  census: "Census",
  voyage: "Voyage",
  death: "Death",
};

/** Genealogical event marks: ✱ birth, ⚭ marriage, a ledger for a census, an arrow for a voyage, † death. */
export function EventGlyph({ kind }: { kind: SampleTimelineEvent["kind"] }) {
  if (kind === "census") {
    return (
      <svg viewBox="0 0 12 12" className="fh-event-svg" aria-hidden="true" data-event={kind}>
        <rect x="1.5" y="1.5" width="9" height="9" rx="1" />
        <path d="M1.5 4.5h9 M1.5 7.5h9 M4.5 1.5v9" />
      </svg>
    );
  }
  if (kind === "voyage") {
    return (
      <svg viewBox="0 0 12 12" className="fh-event-svg" aria-hidden="true" data-event={kind}>
        <path d="M1.5 5h8 M7 2.5 9.5 5 7 7.5 M1.5 9.5c1.5-1 3-1 4.5 0s3 1 4.5 0" />
      </svg>
    );
  }
  if (kind === "death") {
    // † drawn as a stroke so it reads at marker size; the character stays for find-in-page.
    return (
      <span className="fh-event-char" aria-hidden="true" data-event={kind}>
        <svg viewBox="0 0 12 12" className="fh-event-svg fh-event-dagger"><path d="M6 1.5v9 M3.25 4.25h5.5" /></svg>
        <span className="sr-only">†</span>
      </span>
    );
  }
  return <span className="fh-event-char" aria-hidden="true" data-event={kind}>{kind === "birth" ? "✱" : "⚭"}</span>;
}

function SampleTimeline() {
  const [trackId, setTrackId] = useState(SAMPLE_TIMELINE[1]?.id ?? SAMPLE_TIMELINE[0].id);
  const track = SAMPLE_TIMELINE.find(item => item.id === trackId) ?? SAMPLE_TIMELINE[0];

  return (
    <section className="fh-preview fh-preview-timeline" aria-labelledby="fh-timeline-title">
      <h3 id="fh-timeline-title">Comparative timeline</h3>
      <p className="fh-preview-lede">Lives side by side, with each event marked and every unsearched stretch hatched in pencil.</p>
      <ul className="fh-tl" aria-label="Lifespans">
        {SAMPLE_TIMELINE.map(item => (
          <li key={item.id}>
            <button type="button" aria-pressed={item.id === trackId} onClick={() => setTrackId(item.id)}>
              <span className="fh-tl-name">
                {item.name} <data value={item.start}>{item.start}–{item.end}</data>
              </span>
              <span className="fh-tl-track" aria-hidden="true">
                <span className="fh-tl-life" style={{ left: pct(item.start), width: widthPct(item.start, item.end) }} />
                {item.gap ? (
                  <span className="fh-tl-gap" style={{ left: pct(item.gap[0]), width: widthPct(item.gap[0], item.gap[1]) }} />
                ) : null}
                {item.events.map(event => (
                  <span key={`${event.kind}-${event.year}`} className="fh-tl-event" style={{ left: pct(event.year) }}>
                    <EventGlyph kind={event.kind} />
                  </span>
                ))}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="fh-tl-axis" aria-hidden="true">
        {TICKS.map(year => (
          <span key={year} style={{ left: pct(year) }}>{year}</span>
        ))}
      </div>
      <div className="fh-tl-detail" aria-live="polite">
        <p className="fh-tl-detail-name">{track.name}</p>
        <ol>
          {track.events.map(event => (
            <li key={`${event.kind}-${event.year}`}>
              <EventGlyph kind={event.kind} />
              <data value={event.year}>{event.year}</data>
              <span>
                <span className="sr-only">{EVENT_LABELS[event.kind]}: </span>
                {event.text}
              </span>
            </li>
          ))}
        </ol>
        {track.gap ? (
          <p className="fh-tl-gap-note">
            <span className="fh-tl-gap-swatch" aria-hidden="true" />
            {track.gap[0]}–{track.gap[1]}: no record found yet. A research question, not a blank.
          </p>
        ) : null}
      </div>
    </section>
  );
}

const thomas = SAMPLE_ANCESTORS.find(person => person.id === 2);
const hugh = SAMPLE_ANCESTORS.find(person => person.id === 14);
const hannah = SAMPLE_ANCESTORS.find(person => person.id === 11);

function SampleLoupe() {
  return (
    <section className="fh-preview fh-preview-loupe" aria-labelledby="fh-loupe-title">
      <h3 id="fh-loupe-title">Source Loupe</h3>
      <p className="fh-preview-lede">Every vital fact opens the record behind it, with the words the record uses.</p>
      <dl className="fh-loupe-facts">
        <div>
          <dt>{SAMPLE_LOUPE_FACT.person}</dt>
          <dd>
            <Fact
              label={SAMPLE_LOUPE_FACT.label}
              value={SAMPLE_LOUPE_FACT.value}
              status="sourced"
              citations={thomas?.citations ?? []}
            />
          </dd>
        </div>
        {hugh ? (
          <div>
            <dt>{hugh.name}</dt>
            <dd>
              <Fact
                label="Born"
                value={`${hugh.born} · ${hugh.birthPlace}`}
                status="conflict"
                competingValues={hugh.competing ? [hugh.competing] : undefined}
                note={hugh.note}
                citations={hugh.citations}
              />
            </dd>
          </div>
        ) : null}
        {hannah ? (
          <div>
            <dt>{hannah.name}</dt>
            <dd>
              <Fact label="Born" value={hannah.born} status="unsourced" note={hannah.note} />
            </dd>
          </div>
        ) : null}
      </dl>
      <p className="fh-loupe-key">
        <TrustGlyph status="sourced" /> Choose a fact to open its sources.
      </p>
    </section>
  );
}

const PREVIEWS = [["map", "Map"], ["sources", "Sources"], ["timeline", "Timeline"]] as const;

/** Three readings of one family. Phones show one at a time; wider screens show all three. */
export function SampleAtlasPreviews({ map }: { map: SampleMapLayer }) {
  const [open, setOpen] = useState<(typeof PREVIEWS)[number][0]>("map");
  return (
    <section className="fh-previews" aria-labelledby="fh-previews-heading">
      <h2 id="fh-previews-heading">One family, read three ways</h2>
      <div className="fh-previews-switch" role="group" aria-label="Choose a reading">
        {PREVIEWS.map(([value, label]) => <button key={value} type="button" aria-pressed={open === value} onClick={() => setOpen(value)}>{label}</button>)}
      </div>
      <div className="fh-previews-grid">
        <div data-open={open === "map"}><SampleMap map={map} /></div>
        <div data-open={open === "sources"}><SampleLoupe /></div>
        <div className="fh-previews-wide" data-open={open === "timeline"}><SampleTimeline /></div>
      </div>
    </section>
  );
}
