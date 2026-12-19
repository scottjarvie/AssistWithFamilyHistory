"use client";

import Image from "next/image";
import { preventRepeatedEnter } from "@/components/ui/preventRepeatedEnter";
import { useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { AudioLines, FileText, ImageIcon, Video } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Id } from "@/convex/_generated/dataModel";
import type { MediaRemoval, OwnerStorageList } from "@/convex/storageCleanup";
import { formatBytes } from "@/convex/lib/usageLimits/core";

const filters = [["all", "All files"], ["with_originals", "With originals"], ["external_only", "External only"]] as const;
const sorts = [["largest", "Largest"], ["recent", "Newest"]] as const;
type Filter = typeof filters[number][0];
type Sort = typeof sorts[number][0];
type Operation = "trim" | "delete";
type Row = OwnerStorageList["rows"][number];
type Props = {
  initial: OwnerStorageList | null;
  load: (filter: Filter, sort: Sort, cursor: string | null) => Promise<OwnerStorageList>;
  updateFile: (mediaId: Id<"media">, operation: Operation) => Promise<{ result?: MediaRemoval; error?: string }>;
};

function Preview({ row }: { row: Row }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const Icon = row.type === "audio" ? AudioLines : row.type === "video" ? Video :
    row.type === "photo" || row.type === "scan" ? ImageIcon : FileText;
  return <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
    {row.previewUrl && row.previewUrl !== failedUrl ? <Image src={row.previewUrl} alt="" width={48} height={48}
      onError={() => setFailedUrl(row.previewUrl ?? undefined)} unoptimized className="size-full object-cover" />
      : <Icon size={19} aria-hidden="true" />}
  </div>;
}

export function ManageOriginalsPanel({ initial, load, updateFile }: Props) {
  const heading = useId();
  const [page, setPage] = useState(initial);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("largest");
  const [confirm, setConfirm] = useState<{ mediaId: Id<"media">; operation: Operation } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const inFlight = useRef(false);

  const list = useRef<HTMLUListElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<{ ids: Row["mediaId"][]; operation: Operation; initialFocus?: Element | null } | null>(null);

  useLayoutEffect(() => {
    if (confirm) confirmButton.current?.focus();
  }, [confirm]);

  useLayoutEffect(() => {
    if (busy || confirm) return;
    const target = restoreFocus.current;
    restoreFocus.current = null;
    if (!target) return;
    if (document.activeElement !== document.body && document.activeElement !== target.initialFocus) return;

    for (const id of target.ids) {
      const row = list.current?.querySelector(`[data-media-id="${CSS.escape(id)}"]`);
      const button = row?.querySelector<HTMLButtonElement>(`[data-operation="${target.operation}"]`)
        ?? row?.querySelector<HTMLButtonElement>('[data-operation="delete"]');
      if (button) {
        button.focus();
        return;
      }
    }
    (list.current?.querySelector<HTMLButtonElement>('[data-operation="delete"]') ?? filterButton.current)?.focus();
  }, [busy, confirm]);

  function loadPage(nextFilter: Filter, nextSort: Sort, cursor: string | null = null) {
    setError("");
    setConfirm(null);
    start(async () => {
      try {
        const next = await load(nextFilter, nextSort, cursor);
        setFilter(nextFilter);
        setSort(nextSort);
        setPage(current => cursor && current ? { ...next, rows: [...new Map([...current.rows, ...next.rows]
          .map(row => [row.mediaId, row])).values()] } : next);
      } catch {
        setError("Could not load your files. Try again.");
      }
    });
  }

  function apply(row: Row, operation: Operation) {
    if (busy || inFlight.current) return;
    inFlight.current = true;
    // Pointer activation can leave focus on the body or on a previous control.
    const initialFocus = document.activeElement;
    setError("");
    setMessage("");
    start(async () => {
      try {
        const { result, error } = await updateFile(row.mediaId, operation);
        if (!result) {
          setError(error ?? "Could not update this file. Try again.");
          return;
        }
        if (document.activeElement === initialFocus) {
          const ids = page?.rows.map(item => item.mediaId) ?? [];
          const index = ids.indexOf(row.mediaId);
          restoreFocus.current = {
            ids: [...ids.slice(operation === "delete" ? index + 1 : index), ...ids.slice(0, index).reverse()],
            operation: "delete",
            initialFocus,
          };
        }
        setConfirm(null);
        setMessage([
          operation === "trim" ? "Original removed. The viewing copies are available." : "File deleted.",
          result.freedBytes > 0 ? `${formatBytes(result.freedBytes)} freed.` : "",
          result.sharedStillRetained ? "Another file or replacement history still uses these bytes." : "",
          result.deletionPending ? "Storage removal is pending." : "",
        ].filter(Boolean).join(" "));
        // Reflect the change even if refreshing the list fails.
        setPage(current => current ? { ...current,
          rows: current.rows.filter(item => item.mediaId !== row.mediaId),
          totalWithOriginals: current.totalWithOriginalsCapped ? current.totalWithOriginals : Math.max(0, current.totalWithOriginals - Number(row.hasVaultOriginal)),
        } : null);
        setPage(await load(filter, sort, null));
      } catch {
        setError("Could not refresh your files. Try again.");
      } finally {
        inFlight.current = false;
      }
    });
  }

  return (
    <Card aria-labelledby={heading} className="min-w-0">
      <CardHeader>
        <CardTitle id={heading}>Manage originals &amp; large files</CardTitle>
        <CardDescription>Remove an image original to keep its viewing copies, or delete the file from your vault.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0 space-y-4" aria-busy={busy}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="Filter files" className="flex flex-wrap gap-1">
            {filters.map(([value, label]) => (
              <Button type="button" key={value} variant={filter === value ? "secondary" : "ghost"}
                ref={filter === value ? filterButton : undefined} onKeyDown={preventRepeatedEnter}
                aria-pressed={filter === value} disabled={busy} className="min-h-11 px-3"
                onClick={() => loadPage(value, sort)}>{label}</Button>
            ))}
          </div>
          <div role="group" aria-label="Sort files" className="flex flex-wrap gap-1">
            {sorts.map(([value, label]) => (
              <Button type="button" key={value} variant={sort === value ? "secondary" : "ghost"}
                aria-pressed={sort === value} disabled={busy} className="min-h-11 px-3"
                onClick={() => loadPage(filter, value)}>{label}</Button>
            ))}
          </div>
        </div>
        {page && <p className="text-sm tabular-nums text-muted-foreground">{page.totalWithOriginals.toLocaleString("en-US")}{page.totalWithOriginalsCapped && "+"} files with originals</p>}
        {message && <p role="status" className="break-words rounded-md bg-muted p-3 text-sm">{message}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!page && <Button type="button" variant="outline" disabled={busy} className="min-h-11"
          onClick={() => loadPage(filter, sort)}>Load files</Button>}
        {page && !page.rows.length && <p className="text-sm text-muted-foreground">
          {page.nextCursor ? "No matching files on this page." : "No files match this filter."}
        </p>}
        {!!page?.rows.length && (
          <ul ref={list} className="divide-y divide-border border-y border-border">
            {page.rows.map(row => {
              const operation = confirm?.mediaId === row.mediaId ? confirm.operation : null;
              return (
                <li key={row.mediaId} data-media-id={row.mediaId} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                  <div className="flex min-w-0 gap-3">
                    <Preview row={row} />
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium [overflow-wrap:anywhere]">{row.title}</p>
                      {!!row.personLinks.length && <div className="flex flex-wrap items-center gap-x-3">
                        {row.personLinks.map(person => <SafeLink key={person.personId} href={`/app/people/${person.personId}`}
                          className="inline-flex min-h-11 min-w-0 items-center text-sm text-muted-foreground underline [overflow-wrap:anywhere]">
                          {person.displayName}
                        </SafeLink>)}
                      </div>}
                      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
                        <span>Original {row.hasVaultOriginal ? formatBytes(row.originalBytes) : row.externalOriginalBytes
                          ? `at source · ${formatBytes(row.externalOriginalBytes)}` : "—"}</span>
                        <span>Viewing copies {row.viewingCopyBytes ? formatBytes(row.viewingCopyBytes) : "—"}</span>
                        {row.isSharedBlob && <span>Shared with {row.sharedPeerCount} other {row.sharedPeerCount === 1 ? "file" : "files"}</span>}
                      </p>
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-start gap-1 sm:max-w-80 sm:justify-end">
                    {operation ? <>
                      <p className="basis-full text-sm text-muted-foreground sm:text-right">
                        {operation === "trim" ? "The original will be removed from this file." : "This removes the file from your vault."}
                      </p>
                      <Button type="button" variant="destructive" className="min-h-11 aria-disabled:opacity-50"
                        ref={confirmButton} aria-disabled={busy} onKeyDown={preventRepeatedEnter}
                        onClick={() => apply(row, operation)}>{operation === "trim" ? "Confirm remove original" : "Confirm delete"}</Button>
                      <Button type="button" variant="ghost" className="min-h-11" disabled={busy}
                        onClick={() => {
                          restoreFocus.current = { ids: [row.mediaId], operation };
                          setConfirm(null);
                        }}>Cancel</Button>
                    </> : <>
                      {row.canTrimOriginal && <Button type="button" variant="outline" className="min-h-11 whitespace-normal"
                        data-operation="trim" disabled={busy} onKeyDown={preventRepeatedEnter}
                        onClick={() => setConfirm({ mediaId: row.mediaId, operation: "trim" })}>
                        Remove original{!row.isSharedBlob && ` (free ${formatBytes(row.originalBytes)})`}
                      </Button>}
                      <Button type="button" variant="ghost" className="min-h-11 text-destructive"
                        data-operation="delete" disabled={busy} onKeyDown={preventRepeatedEnter}
                        onClick={() => setConfirm({ mediaId: row.mediaId, operation: "delete" })}>Delete file</Button>
                    </>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {page?.nextCursor && <Button type="button" variant="outline" className="min-h-11" disabled={busy}
          onClick={() => loadPage(filter, sort, page.nextCursor)}>Load more</Button>}
      </CardContent>
    </Card>
  );
}
