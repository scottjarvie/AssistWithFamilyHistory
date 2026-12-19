"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const FIND_OVER = 8;
export const ROWS_PER_STEP = 20;

/** The rows to show: every word typed must appear somewhere in the row's text. */
export function matchRows<Row extends { text: string }>(rows: readonly Row[], query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => { const text = row.text.toLowerCase(); return words.every(word => text.includes(word)); });
}

/**
 * A list of one-line rows (Taste Law 49): a "Find a…" box past eight rows and
 * twenty rows at a time. Row content is rendered on the server.
 */
export function FindList({ rows, noun, plural = `${noun}s`, className }: {
  rows: { key: string; text: string; content: ReactNode }[]; noun: string; plural?: string; className?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(ROWS_PER_STEP);
  const matching = matchRows(rows, query);
  const left = matching.length - shown;
  return (
    <>
      {/* A typed query keeps its box even if a filter elsewhere shrinks the list, so it can be cleared. */}
      {rows.length > FIND_OVER || query ? (
        <div className="mb-2 flex items-center gap-3">
          <Input type="search" aria-label={`Find a ${noun}`} placeholder={`Find a ${noun}`} value={query} aria-controls={id}
            onChange={event => { setQuery(event.target.value); setShown(ROWS_PER_STEP); }} className="min-h-11 min-w-0 flex-1 bg-card" />
          <p role="status" className="figure shrink-0 text-xs text-muted-foreground">{query.trim() ? `${matching.length} of ${rows.length}` : <span className="sr-only">{rows.length} {plural}</span>}</p>
        </div>
      ) : null}
      <ul id={id} className={cn("min-w-0 divide-y divide-border border-y border-border", className)}>
        {matching.slice(0, shown).map(row => <li key={row.key} className="min-w-0">{row.content}</li>)}
        {!matching.length ? <li className="py-3 text-sm text-muted-foreground">No {plural} match.</li> : null}
      </ul>
      {left > 0 ? <Button type="button" variant="outline" className="mt-2 min-h-11" onClick={() => setShown(count => count + ROWS_PER_STEP)}>Show {Math.min(left, ROWS_PER_STEP)} more <span className="figure text-muted-foreground">of {left}</span></Button> : null}
    </>
  );
}
