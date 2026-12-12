"use client";

import { useEffect, useState } from "react";
import { loadPeoplePage } from "@/app/app/people/actions";
import { loadPlaces } from "@/app/app/places/actions";
import { loadStories } from "@/app/app/stories/actions";

export type RecordRef = { kind: "person" | "place" | "story"; refId: string; label: string };

export function RecordPicker({ owner, choose }: { owner: string; choose(ref: RecordRef): void }) {
  const [kind, setKind] = useState<RecordRef["kind"]>("person");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<{ rows: RecordRef[]; cursor: string | null }>();
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    async function read() {
      const input = { expectedOwner: owner, cursor, search: query || undefined };
      if (kind === "person") {
        const data = await loadPeoplePage(input);
        return {
          rows: data.page.map((p) => ({ kind, refId: p._id, label: p.displayName })),
          cursor: data.isDone ? null : data.continueCursor,
        };
      }
      if (kind === "place") {
        const data = await loadPlaces(input);
        return {
          rows: data.page.map((p) => ({ kind, refId: p.id, label: p.name })),
          cursor: data.isDone ? null : data.continueCursor,
        };
      }
      const data = await loadStories(cursor, owner);
      return {
        rows: data.page
          .filter((s) => s.title.toLowerCase().includes(query.toLowerCase()))
          .map((s) => ({ kind, refId: s.id, label: s.title })),
        cursor: data.isDone ? null : data.continueCursor,
      };
    }
    const timer = setTimeout(() => {
      void read()
        .then((next) => {
          if (live) setPage((old) => ({ ...next, rows: [...(cursor ? (old?.rows ?? []) : []), ...next.rows] }));
        })
        .catch(() => {
          if (live) setError(true);
        });
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [kind, query, owner, cursor]);
  function reset(value: string) {
    setQuery(value);
    setCursor(null);
    setPage(undefined);
    setError(false);
  }
  return (
    <div className="rounded-lg border border-border bg-background p-2 text-sm">
      <div className="flex gap-2">
        <select
          aria-label="Record kind"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as RecordRef["kind"]);
            reset("");
          }}
        >
          <option value="person">Person</option>
          <option value="place">Place</option>
          <option value="story">Story</option>
        </select>
        <input
          className="min-h-11 min-w-0 flex-1 px-2"
          type="search"
          aria-label="Find a record"
          placeholder="Find a record"
          value={query}
          onChange={(e) => reset(e.target.value)}
        />
      </div>
      <div className="grid max-h-44 overflow-auto">
        {page?.rows.map((row, i) => (
          <button key={i} type="button" onClick={() => choose(row)}>
            {row.label}
          </button>
        ))}
        {error ? (
          <p role="alert">Could not load records. Reopen context to retry.</p>
        ) : !page ? (
          <p role="status">Searching…</p>
        ) : page.cursor ? (
          <button type="button" disabled={cursor === page.cursor} onClick={() => setCursor(page.cursor)}>
            Search next page
          </button>
        ) : (
          !page.rows.length && <p>No matching records.</p>
        )}
      </div>
    </div>
  );
}
