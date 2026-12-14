"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { TrustGlyph, trustSummary } from "@/components/design";
import {
  SAMPLE_ANCESTORS,
  SAMPLE_FAMILY_LABEL,
  SAMPLE_FAMILY_NOTE,
  SAMPLE_LINE_LABELS,
  sampleLine,
  type SampleAncestor,
} from "./content";

/* A four-generation half fan: the starting person at the hub, parents, grandparents, great-grandparents. */
const CX = 200;
const CY = 204;
const RADII = [0, 50, 96, 144, 196] as const;
const LAST_ID = 15;

const byId = new Map(SAMPLE_ANCESTORS.map(person => [person.id, person]));
const generationOf = (id: number) => Math.floor(Math.log2(id));

function point(radius: number, degrees: number) {
  const angle = (degrees * Math.PI) / 180;
  return { x: round(CX + radius * Math.cos(angle)), y: round(CY - radius * Math.sin(angle)) };
}
function round(value: number) {
  return Math.round(value * 10) / 10;
}

/** The wedge's angular span, in degrees, from the left (father's side) round to the right. */
function span(id: number) {
  const generation = generationOf(id);
  const slots = 2 ** generation;
  const index = id - slots;
  const width = 180 / slots;
  return { start: 180 - index * width, end: 180 - (index + 1) * width, mid: 180 - (index + 0.5) * width };
}

function wedgePath(id: number) {
  const generation = generationOf(id);
  const outer = RADII[generation + 1];
  if (generation === 0) return `M${CX - outer} ${CY}A${outer} ${outer} 0 0 1 ${CX + outer} ${CY}Z`;
  const inner = RADII[generation];
  const { start, end } = span(id);
  const a = point(outer, start);
  const b = point(outer, end);
  const c = point(inner, end);
  const d = point(inner, start);
  return `M${a.x} ${a.y}A${outer} ${outer} 0 0 1 ${b.x} ${b.y}L${c.x} ${c.y}A${inner} ${inner} 0 0 0 ${d.x} ${d.y}Z`;
}

function outerArc(id: number) {
  const generation = generationOf(id);
  const outer = RADII[generation + 1] - 2;
  const { start, end } = span(id);
  const a = point(outer, start);
  const b = point(outer, end);
  return `M${a.x} ${a.y}A${outer} ${outer} 0 0 1 ${b.x} ${b.y}`;
}

export function lifespan(person: SampleAncestor) {
  return `${person.born}–${person.died}`;
}

/** Starts with the words drawn in the wedge, so a person can speak what they see. */
function accessibleName(person: SampleAncestor) {
  const trust = person.status === "sourced"
    ? "sourced"
    : person.status === "unsourced"
      ? "not sourced yet"
      : `competing birth years ${person.born} and ${person.competing}`;
  const shown = `${person.label} ${person.born}`;
  const fullName = person.label === person.name ? "" : `, ${person.name}`;
  return `${shown}${fullName}, ${person.relation.toLowerCase()}, ${lifespan(person)}, ${trust}`;
}

/** Parts drawn on separate lines still read as separate words; it takes up no room. */
function WordGap() {
  return <tspan style={{ fontSize: 0 }}>{" "}</tspan>;
}

function WedgeLabel({ person }: { person: SampleAncestor }) {
  const generation = generationOf(person.id);
  if (generation === 0) {
    return (
      <text x={CX} y={CY - 24} textAnchor="middle" className="fh-fan-text">
        <tspan x={CX} className="fh-fan-name">{person.label}</tspan>
        <WordGap />
        <tspan x={CX} dy="13" className="fh-fan-years">{person.born}</tspan>
      </text>
    );
  }
  const { mid } = span(person.id);
  const radius = (RADII[generation] + RADII[generation + 1]) / 2;
  const at = point(radius, mid);
  if (generation < 3) {
    const [given, ...rest] = person.label.split(" ");
    return (
      <text x={at.x} y={at.y - 5} textAnchor="middle" className="fh-fan-text">
        <tspan x={at.x} className="fh-fan-name">{given}</tspan>
        <WordGap />
        <tspan x={at.x} dy="12" className="fh-fan-name">{rest.join(" ")}</tspan>
        <WordGap />
        <tspan x={at.x} dy="12" className="fh-fan-years">{person.born}</tspan>
      </text>
    );
  }
  // Outer ring: read along the radius, never upside down.
  const rotate = mid > 90 ? 180 - mid : -mid;
  return (
    <text transform={`translate(${at.x} ${at.y}) rotate(${round(rotate)})`} textAnchor="middle" className="fh-fan-text">
      <tspan x="0" y="-2" className={person.label.length > 7 ? "fh-fan-name fh-fan-name-long" : "fh-fan-name"}>{person.label}</tspan>
      <WordGap />
      <tspan x="0" dy="11" className="fh-fan-years">{person.born}</tspan>
    </text>
  );
}

function ConflictMark({ id }: { id: number }) {
  const generation = generationOf(id);
  const at = point(RADII[generation + 1] + 9, span(id).mid);
  return (
    <text x={at.x} y={at.y + 5} textAnchor="middle" className="fh-fan-conflict" aria-hidden="true">≠</text>
  );
}

/** Arrow-key moves: outward to the father, inward to the child, sideways within a generation. */
function nextId(id: number, key: string): number | null {
  const generation = generationOf(id);
  const first = 2 ** generation;
  const last = 2 ** (generation + 1) - 1;
  switch (key) {
    case "ArrowUp":
      return id * 2 <= LAST_ID ? id * 2 : null;
    case "ArrowDown":
      return id > 1 ? Math.floor(id / 2) : null;
    case "ArrowLeft":
      return id > first ? id - 1 : null;
    case "ArrowRight":
      return id < last ? id + 1 : null;
    case "Home":
      return 1;
    default:
      return null;
  }
}

export function SampleFanChart({ initialId = 2 }: { initialId?: number }) {
  const [selectedId, setSelectedId] = useState(byId.has(initialId) ? initialId : 1);
  const wedges = useRef(new Map<number, SVGGElement>());
  const scrollRef = useRef<HTMLDivElement>(null);
  const selected = byId.get(selectedId) ?? SAMPLE_ANCESTORS[0];
  const line = sampleLine(selected.id);

  useEffect(() => {
    const node = scrollRef.current;
    if (node && node.scrollWidth > node.clientWidth) {
      node.scrollLeft = Math.round((node.scrollWidth - node.clientWidth) / 2);
    }
  }, []);

  function onKeyDown(event: KeyboardEvent<SVGGElement>, id: number) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setSelectedId(id);
      return;
    }
    const next = nextId(id, event.key);
    if (next === null) return;
    event.preventDefault();
    setSelectedId(next);
    const target = wedges.current.get(next);
    target?.focus();
    target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  return (
    <figure className="fh-fan" aria-labelledby="fh-fan-caption">
      <figcaption id="fh-fan-caption" className="fh-fan-caption">
        <strong>{SAMPLE_FAMILY_LABEL}</strong>
        <span>{SAMPLE_FAMILY_NOTE}</span>
      </figcaption>
      <div className="fh-fan-layout">
        <div className="fh-fan-stage">
          <div ref={scrollRef} className="fh-fan-scroll">
            <svg viewBox="0 0 400 216" className="fh-fan-svg" role="group" aria-label="Example fan chart: four generations. Choose an ancestor to see their record.">
              {SAMPLE_ANCESTORS.map(person => {
                const lineage = sampleLine(person.id);
                const isSelected = person.id === selectedId;
                return (
                  <g
                    key={person.id}
                    ref={node => {
                      if (node) wedges.current.set(person.id, node);
                      else wedges.current.delete(person.id);
                    }}
                    role="button"
                    tabIndex={isSelected ? 0 : -1}
                    aria-pressed={isSelected}
                    aria-label={accessibleName(person)}
                    data-status={person.status}
                    data-line={lineage ?? "core"}
                    className="fh-fan-wedge"
                    onClick={() => setSelectedId(person.id)}
                    onKeyDown={event => onKeyDown(event, person.id)}
                  >
                    <path d={wedgePath(person.id)} className="fh-fan-fill" />
                    {lineage && generationOf(person.id) === 3 ? <path d={outerArc(person.id)} className="fh-fan-band" /> : null}
                    <WedgeLabel person={person} />
                  </g>
                );
              })}
              {SAMPLE_ANCESTORS.filter(person => person.status === "conflict").map(person => (
                <ConflictMark key={person.id} id={person.id} />
              ))}
            </svg>
          </div>
          <ul className="fh-fan-legend" aria-label="How to read the chart">
            <li><TrustGlyph status="sourced" /> Inked: a source supports it</li>
            <li><TrustGlyph status="unsourced" /> Pencilled: a hypothesis, no source yet</li>
            <li><TrustGlyph status="conflict" /> Red pencil: sources disagree</li>
          </ul>
        </div>
        <section className="fh-fan-card" aria-live="polite" aria-labelledby="fh-fan-card-name" data-status={selected.status}>
          <p className="fh-fan-relation">
            {line ? <span className="fh-line-swatch" data-line={line} aria-hidden="true" /> : null}
            {selected.relation}
            {line ? <span className="fh-fan-line"> · {SAMPLE_LINE_LABELS[line]}</span> : null}
          </p>
          <h3 id="fh-fan-card-name">{selected.name}</h3>
          <p className="fh-fan-vitals">
            <data value={selected.born}>{lifespan(selected)}</data>
            <span aria-hidden="true"> · </span>
            <span>Born in {selected.birthPlace}</span>
          </p>
          <p className="fh-fan-trust">
            <TrustGlyph status={selected.status} />
            <span>
              {selected.status === "conflict"
                ? `Competing claims: born ${selected.born} or ${selected.competing}`
                : trustSummary(selected.status, selected.citations.length)}
            </span>
          </p>
          {selected.note ? <p className="fh-fan-note">{selected.note}</p> : null}
          {selected.citations.length ? (
            <ul className="fh-fan-citations" aria-label="Sources">
              {selected.citations.map(citation => (
                <li key={citation.id}>
                  <span className="fh-fan-cite-title">{citation.title}</span>
                  <span className="fh-fan-cite-detail">{citation.detail}</span>
                  <q>{citation.excerpt}</q>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
    </figure>
  );
}
