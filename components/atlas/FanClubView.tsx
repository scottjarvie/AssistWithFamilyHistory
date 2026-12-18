"use client";

import { useMemo, useState } from "react";
import { buildFanClubNetwork, FAN_CLUB_RINGS, type FanClubRing } from "@/lib/atlas/research";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
import { polar } from "@/lib/atlas/geometry";
import { type AtlasViewProps } from "./AtlasParts";

const RING_COLOR: Record<FanClubRing, string> = {
  family: "var(--primary)",
  friend: "var(--evidence)",
  associate: "var(--accent)",
  neighbor: "var(--annotation)",
};
const SIZE = 640;
const CENTER = SIZE / 2;
const OUTER = SIZE / 2 - 40;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function FanClubView({ snapshot, focusId, selectedId, includeProposed = false, onSelect, onFocus }: AtlasViewProps) {
  const network = useMemo(() => buildFanClubNetwork(snapshot, focusId, { includeProposed }), [snapshot, focusId, includeProposed]);
  const [hidden, setHidden] = useState<FanClubRing[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const nodes = network.nodes.filter((node) => !hidden.includes(node.ring));
  const inspected = network.nodes.find((node) => node.person.id === (hovered ?? selectedId));
  /** People tied to the focus only by a proposed (pending-review) direct link. */
  const proposedIds = useMemo(() => {
    const ids = new Set<string>();
    if (!includeProposed) return ids;
    for (const row of snapshot.relationships) {
      if (row.reviewStatus !== "proposed") continue;
      if (row.person1 === focusId) ids.add(row.person2);
      else if (row.person2 === focusId) ids.add(row.person1);
    }
    return ids;
  }, [snapshot.relationships, focusId, includeProposed]);
  if (!network.focus) return null;
  return (
    <section aria-labelledby="fanclub-heading" className="grid gap-3">
      <header>
        <h2 id="fanclub-heading" className="font-display text-2xl font-semibold text-foreground">FAN-Club Web</h2>
        <p className="text-sm text-muted-foreground">Friends, Associates and Neighbours: the people around {personName(network.focus)} who often hold the clue the family records lack.</p>
      </header>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show circles">
        {FAN_CLUB_RINGS.map((ring) => {
          const on = !hidden.includes(ring.id);
          return (
            <button key={ring.id} type="button" aria-pressed={on} title={ring.description} onClick={() => setHidden(on ? [...hidden, ring.id] : hidden.filter((row) => row !== ring.id))} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm focus-visible:outline-2 focus-visible:outline-primary ${on ? "border-edge bg-card text-foreground" : "border-dashed border-edge text-muted-foreground"}`}>
              <span className="size-2.5 rounded-full" style={{ background: RING_COLOR[ring.id] }} aria-hidden="true" />
              {ring.label}
              <span className="font-mono text-xs text-muted-foreground">{network.counts[ring.id]}</span>
            </button>
          );
        })}
      </div>
      <p data-count-scope={includeProposed ? "proposed" : "accepted"} className="-mt-1 text-xs text-muted-foreground">
        {includeProposed
          ? "Counts include proposed links. People joined to the focus by a proposed link are marked ✎: not established family yet."
          : "Counts use accepted links only. Showing proposed links can move people into Family and change these counts."}
      </p>
      {/* The web gets the full width until very wide screens; the panels sit under it. */}
      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="rounded-lg border border-border bg-card p-2">
          {network.nodes.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No relatives, shared events, connections or same-place neighbours are recorded for {personName(network.focus)} yet. Witnesses on events and connections between people fill this web.</p>
          ) : (
            <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="group" aria-label={`FAN-Club web around ${personName(network.focus)}`} className="mx-auto block h-auto w-full max-w-[780px]">
              {[0.42, 0.6, 0.72, 0.86].map((r) => (
                <circle key={r} cx={CENTER} cy={CENTER} r={OUTER * r} fill="none" stroke="var(--border)" strokeDasharray="2 5" />
              ))}
              {nodes.map((node) => {
                const point = polar(CENTER, CENTER, OUTER * node.radius, node.angle + 90);
                const active = node.person.id === selectedId || node.person.id === hovered;
                return (
                  <line key={`line-${node.person.id}`} x1={CENTER} y1={CENTER} x2={point.x} y2={point.y} stroke={RING_COLOR[node.ring]} strokeOpacity={active ? 0.9 : 0.35} strokeWidth={active ? 2 : 1 + Math.min(2, node.weight / 3)} />
                );
              })}
              <circle cx={CENTER} cy={CENTER} r={34} fill="var(--secondary)" stroke="var(--accent)" strokeWidth={2} />
              <text x={CENTER} y={CENTER - 2} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--foreground)" className="font-sans">{clip(network.focus.given || network.focus.surname || "Unnamed", 12)}</text>
              <text x={CENTER} y={CENTER + 13} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)" className="font-sans">{network.focus.given && clip(network.focus.surname, 12)}</text>
              {nodes.map((node) => {
                const point = polar(CENTER, CENTER, OUTER * node.radius, node.angle + 90);
                const active = node.person.id === selectedId || node.person.id === hovered;
                const right = point.x >= CENTER;
                return (
                  <g
                    key={node.person.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${personName(node.person)}, ${FAN_CLUB_RINGS.find((ring) => ring.id === node.ring)?.label}: ${node.reasons.join("; ")}`}
                    className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-[3px]"
                    onPointerEnter={() => setHovered(node.person.id)}
                    onPointerLeave={() => setHovered((value) => (value === node.person.id ? null : value))}
                    onClick={() => onSelect(node.person.id)}
                    onDoubleClick={() => onFocus(node.person.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        if (event.shiftKey) onFocus(node.person.id);
                        else onSelect(node.person.id);
                      }
                    }}
                  >
                    <circle cx={point.x} cy={point.y} r={active ? 10 : 8} fill="var(--card)" stroke={proposedIds.has(node.person.id) ? "var(--annotation)" : RING_COLOR[node.ring]} strokeWidth={active ? 3 : 2} strokeDasharray={proposedIds.has(node.person.id) ? "4 2" : undefined} />
                    <text x={point.x + (right ? 13 : -13)} y={point.y + 4} textAnchor={right ? "start" : "end"} fontSize={13} fill="var(--foreground)" className="pointer-events-none font-sans">
                      {clip(personName(node.person), 18)}
                      {proposedIds.has(node.person.id) ? " ✎" : ""}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
          {network.truncated && <p className="px-3 pb-2 text-xs text-muted-foreground">Showing the 48 closest connections.</p>}
        </div>
        <div className="grid content-start gap-3 sm:grid-cols-2 2xl:grid-cols-1">
          <div className="folio-tray p-3" aria-live="polite">
            <p className="font-mono text-[11px] text-muted-foreground">Why they are here</p>
            {inspected ? (
              <>
                <p className="font-display text-xl font-semibold text-foreground">{personName(inspected.person)}</p>
                <p className="font-mono text-xs text-muted-foreground">{lifespanLabel(inspected.person)} · {FAN_CLUB_RINGS.find((ring) => ring.id === inspected.ring)?.label}</p>
                <ul className="mt-2 list-disc pl-4 text-sm text-foreground">
                  {inspected.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
                {proposedIds.has(inspected.person.id) && (
                  <p className="mt-1.5 font-mono text-[11px] text-annotation"><span aria-hidden="true">✎ </span>Proposed link, pending review: not established yet</p>
                )}
              </>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">Hover or select anyone in the web.</p>
            )}
          </div>
          {FAN_CLUB_RINGS.filter((ring) => ring.id !== "family" && network.counts[ring.id] > 0).map((ring) => (
            <div key={ring.id} className="folio-tray p-3">
              <p className="font-mono text-[11px] text-muted-foreground">{ring.label} · {network.counts[ring.id]}</p>
              <ul className="mt-1 grid gap-0.5">
                {network.nodes.filter((node) => node.ring === ring.id).slice(0, 10).map((node) => (
                  <li key={node.person.id}>
                    <button type="button" onClick={() => onSelect(node.person.id)} className="min-h-11 text-left text-sm text-foreground hover:underline">{personName(node.person)} <span className="text-xs text-muted-foreground">· {node.reasons[0]}</span></button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
