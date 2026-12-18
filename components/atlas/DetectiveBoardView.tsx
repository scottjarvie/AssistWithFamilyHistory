"use client";

import { useMemo, type ReactNode } from "react";
import { buildDetectiveBoard } from "@/lib/atlas/research";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
import { SafeLink } from "@/components/layout/SafeLink";
import { personHref, type AtlasViewProps } from "./AtlasParts";

function Column({ title, count, shown, empty, children }: { title: string; count: number; shown: number; empty: string; children: ReactNode }) {
  return (
    <section className="folio-tray mt-6 min-w-0">
      <header className="folio-tray-header">
        <h3 className="folio-tray-tab inline-block">{title}</h3>
        <p className="ml-auto text-right">
          <span className="block font-display text-3xl leading-none tabular-nums text-foreground">{count}</span>
          {count > shown && <span className="block font-mono text-[11px] text-muted-foreground">top {shown} shown</span>}
        </p>
      </header>
      <div className="grid max-h-[70vh] gap-2 overflow-y-auto px-3 pb-3">{count === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : children}</div>
    </section>
  );
}

export function DetectiveBoardView({ snapshot, selectedId, includeProposed = false, onSelect, onFocus }: AtlasViewProps) {
  const board = useMemo(() => buildDetectiveBoard(snapshot, { includeProposed }), [snapshot, includeProposed]);
  const card = (id: string) => `rounded-md border bg-card p-3 ${id === selectedId ? "border-primary" : "border-border"}`;
  return (
    <section aria-labelledby="detective-heading" className="grid gap-1">
      <header>
        <h2 id="detective-heading" className="font-display text-2xl font-semibold text-foreground">Detective Board</h2>
        <p className="text-sm text-muted-foreground">Open conflicts, people who may be recorded twice, and deceased ancestors missing key records. Living people and people with unknown living status are excluded from the Missing records column.</p>
      </header>
      <div className="grid gap-4 xl:grid-cols-3">
        <Column title="Conflicting claims" count={board.totals.conflicts} shown={board.conflicts.length} empty="No claims are marked as conflicting.">
          {board.conflicts.map((row) => (
            <article key={`${row.personId}-${row.factType}`} className={card(row.personId)}>
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <button type="button" onClick={() => onSelect(row.personId)} className="min-h-11 text-left font-medium text-foreground hover:underline">{personName(row.person)}</button>
                <span className="font-mono text-[11px] text-muted-foreground">{row.factType.replaceAll("_", " ")}</span>
              </p>
              <ul className="mt-1 grid gap-1 text-sm">
                {row.claims.map((claim) => (
                  <li key={claim.id} className="flex flex-wrap gap-x-2">
                    <span className={claim.status === "conflict" ? "font-medium text-destructive" : "text-foreground"}>{claim.value}</span>
                    <span className="text-xs text-muted-foreground">{claim.sourceTitle} · {claim.status}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </Column>
        <Column title="Possible duplicates" count={board.totals.duplicates + board.totals.candidatePids} shown={board.duplicates.length + board.candidatePids.length} empty="No possible duplicates are recorded or suggested.">
          {board.candidatePids.map(({ person, fsId, note }) => (
            <article key={`${person.id}-candidate-${fsId}`} className={card(person.id)}>
              <button type="button" onClick={() => onSelect(person.id)} className="min-h-11 text-left font-medium text-foreground hover:underline">
                {personName(person)}
              </button>
              <p className="text-xs text-muted-foreground">Candidate FamilySearch ID <span className="font-mono">{fsId}</span></p>
              {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
            </article>
          ))}
          {board.duplicates.map((row) => (
            <article key={`${row.a.id}-${row.b.id}`} className={card(row.a.id)}>
              <p className="font-mono text-[11px] text-muted-foreground">{row.state === "suggested" ? "Suggested by name and birth year" : `Recorded link · ${row.state}`}</p>
              {row.state === "suggested" && (
                <p className="text-[11px] text-annotation">A lead to check, not a confirmed duplicate: twins and namesakes match this way too.</p>
              )}
              <ul className="mt-1 grid gap-1">
                {[row.a, row.b].map((person) => (
                  <li key={person.id} className="flex flex-wrap items-baseline gap-2">
                    <button type="button" onClick={() => onSelect(person.id)} className="min-h-11 text-left font-medium text-foreground hover:underline">{personName(person)}</button>
                    <span className="font-mono text-xs text-muted-foreground">{lifespanLabel(person)}{person.fsId ? ` · ${person.fsId}` : ""}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{row.reason}</p>
            </article>
          ))}
        </Column>
        <Column title="Missing records" count={board.totals.missing} shown={board.missing.length} empty="Every deceased person has vitals, parents, sources and census coverage recorded.">
          {board.missing.map((row) => (
            <article key={row.person.id} className={card(row.person.id)}>
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <button type="button" onClick={() => onSelect(row.person.id)} onDoubleClick={() => onFocus(row.person.id)} className="min-h-11 text-left font-medium text-foreground hover:underline">{personName(row.person)}</button>
                <span className="font-mono text-xs text-muted-foreground">{lifespanLabel(row.person)}</span>
              </p>
              {/* Status tags, not buttons: square corners and a "Missing" label keep them from reading as clickable chips. */}
              <ul aria-label="Missing records" className="mt-1 flex flex-wrap items-center gap-1">
                <li aria-hidden="true" className="text-[11px] text-muted-foreground">Missing:</li>
                {row.gaps.map((gap) => (
                  <li key={gap} className="rounded-sm bg-annotation-surface px-1.5 py-0.5 text-[11px] text-annotation">{gap}</li>
                ))}
              </ul>
              <SafeLink href={personHref(row.person.id)} className="mt-1 inline-flex min-h-11 items-center text-xs font-medium text-primary hover:underline">Open person →</SafeLink>
            </article>
          ))}
        </Column>
      </div>
    </section>
  );
}
