"use client";

import { TasteIcon } from "@/components/tasteKit/icons";

import { useState } from "react";
import { loadShelf } from "@/app/app/library/mediaActions";
import { useVaultOwnerId } from "@/components/layout/VaultOwnerContext";
import { playable, type HeritageItem } from "@/lib/media/viewerControls";
import { HeritageMediaViewer } from "./HeritageMediaViewer";
import { LedgerDrawing } from "@/components/design/LedgerDrawing";

export function MediaGallery({ items, person, more = false }: { items: HeritageItem[]; person?: string; more?: boolean }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const results = items.filter((i) => {
    const view = playable(i);
    return view && (!kind || kind === view.kind) && i.title.toLowerCase().includes(query.trim().toLowerCase());
  });
  const viewable = items.filter((i) => playable(i)).length;
  return (
    <>
      <div className="my-3 flex flex-wrap gap-2 text-sm">
        <input
          type="search"
          aria-label="Search loaded files"
          className="placeholder:text-muted-foreground min-h-11 min-w-0 flex-1 rounded-md border border-edge bg-card px-3"
          placeholder="Search loaded files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="File type"
          className="rounded-md border border-edge bg-card px-2"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">All types</option>
          <option value="image">Photos</option>
          <option value="pdf">PDFs</option>
          <option value="audio">Audio</option>
        </select>
        {(kind || query) && (
          <button
            type="button"
            className="min-h-11 text-primary"
            onClick={() => {
              setKind("");
              setQuery("");
            }}
          >
            Clear all
          </button>
        )}
      </div>
      <p className="mb-2 text-xs text-muted-foreground" aria-live="polite">
        {kind || query.trim() ? `${results.length} of ${viewable} loaded files match` : `${viewable} ${viewable === 1 ? "file" : "files"} loaded`}
        {more ? ". Search covers loaded files only; load more to search further." : ""}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {results.map((item) => (
          <HeritageMediaViewer key={item._id} item={item} siblings={results} person={person} />
        ))}
      </div>
      {!results.length && (
        <div role="status" className="flex items-center gap-3 text-sm">
          <LedgerDrawing />
          No matching photos, PDFs or recordings on these pages.
        </div>
      )}
    </>
  );
}

export function MediaShelf() {
  const owner = useVaultOwnerId();
  const [page, setPage] = useState<Awaited<ReturnType<typeof loadShelf>>>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!owner) return null;
  async function load() {
    if (!owner || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const next = await loadShelf(owner, page?.cursor ?? null);
      setPage({
        ...next,
        items: [...new Map([...(page?.items ?? []), ...next.items].map((i) => [i._id, i])).values()],
      });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="group my-4 min-w-0 border-y border-border py-1"
      onToggle={(e) => {
        if (e.currentTarget.open && !page) void load();
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 font-display text-xl font-semibold text-primary [&::-webkit-details-marker]:hidden">
        <TasteIcon name="image" size={18} />
        <span className="min-w-0 flex-1">Vault photos, PDFs & recordings</span>
        <TasteIcon name="expand" size={18} className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      {page && <MediaGallery items={page.items} more={!!page.cursor} />}
      {failed && <p role="alert">Files unavailable. Reload if you changed vaults.</p>}
      {(failed || page?.cursor || busy) && (
        <button type="button" className="min-h-11 text-primary underline" disabled={busy} onClick={load}>
          {busy ? "Loading files…" : failed ? "Retry" : "Load more files"}
        </button>
      )}
    </details>
  );
}
