"use client";

import { useId, useState, useTransition } from "react";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PersonStorageStats } from "@/convex/yourData";
import { formatBytes } from "@/convex/lib/usageLimits/core";

type Sort = "largest" | "files";
type Props = {
  initial: PersonStorageStats | null;
  load: (sort: Sort, cursor: string | null) => Promise<PersonStorageStats>;
  title?: string;
};

const byteLabel = (bytes: number) => formatBytes(Math.round(bytes));
const countLabel = (count: number) => count.toLocaleString("en-US");

export function PersonStorageTable({ initial, load, title = "Storage by ancestor" }: Props) {
  const heading = useId();
  const [page, setPage] = useState(initial);
  const [sort, setSort] = useState<Sort>("largest");
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);
  const summary = page?.summary;
  const bytes = summary ? [summary.originalBytes, summary.viewingCopyBytes, summary.convexBytes] : [];
  const byteTotal = bytes.reduce((total, value) => total + value, 0);

  function request(nextSort: Sort, cursor: string | null = null) {
    setError(false);
    start(async () => {
      try {
        const next = await load(nextSort, cursor);
        setSort(nextSort);
        setPage(current => cursor && current ? {
          ...next, rows: [...new Map([...current.rows, ...next.rows].map(row => [row.personId, row])).values()],
        } : next);
      } catch {
        setError(true);
      }
    });
  }

  return (
    <Card aria-labelledby={heading} className="min-w-0 border-border bg-card">
      <CardHeader>
        <CardTitle id={heading}>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5" aria-busy={pending}>
        {summary && summary.peopleWithMedia > 0 && (
          <div className="space-y-3 rounded-lg border border-border bg-muted/35 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-sm font-medium">Projected storage for 1,000 similar ancestors</p>
              <p className="text-xl font-semibold tabular-nums">{byteLabel(summary.projected1000PeopleBytes)}</p>
            </div>
            {byteTotal > 0 && (
              <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                {bytes.map((value, index) => (
                  <span key={index} className={["bg-chart-1", "bg-chart-2", "bg-chart-3"][index]} style={{ width: `${value / byteTotal * 100}%` }} />
                ))}
              </div>
            )}
            <p className="text-sm text-muted-foreground">
              {byteLabel(summary.avgBytesPerPerson)} per person across {countLabel(summary.peopleWithMedia)} with files.
              Shared files are split across linked people.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {page?.preparing ? "Counting existing files…" : page ? `${countLabel(page.totalCount)} people with files` : "Storage details are unavailable."}
          </p>
          <div role="group" aria-label="Sort by" className="flex flex-wrap gap-1">
            {([["largest", "Largest"], ["files", "Most files"]] as const).map(([key, label]) => (
              <Button key={key} type="button" variant={sort === key ? "secondary" : "ghost"} className="min-h-11"
                aria-pressed={sort === key} disabled={pending} onClick={() => request(key)}>{label}</Button>
            ))}
          </div>
        </div>

        {!!page?.rows.length && (
          <div role="table" aria-label="Per-ancestor storage">
            <div role="row" className="hidden gap-3 border-b border-border pb-2 text-xs font-semibold text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,.75fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.75fr)]">
              {["Ancestor", "Files", "Originals", "Viewing copies", "Allocated"].map(label => <span role="columnheader" key={label}>{label}</span>)}
            </div>
            {page.rows.map(row => (
              <div role="row" key={row.personId} className="grid min-w-0 grid-cols-2 items-center gap-x-3 gap-y-2 border-b border-border py-3 tabular-nums lg:grid-cols-[minmax(0,1.4fr)_minmax(0,.75fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.75fr)]">
                <div role="cell" className="col-span-2 min-w-0 lg:col-span-1">
                  <SafeLink href={`/app/people/${row.personId}`} className="flex min-h-11 flex-col justify-center break-words font-medium text-foreground hover:underline">
                    {row.displayName}
                    {row.lifespanLabel && <span className="text-xs font-normal text-muted-foreground">{row.lifespanLabel}</span>}
                  </SafeLink>
                </div>
                <div role="cell" className="min-w-0">
                  <span className="block text-xs text-muted-foreground lg:hidden">Files</span>
                  <span className="text-sm">{countLabel(row.fileCount)}</span>
                  {row.sharedFileCount > 0 && <span className="block text-xs text-muted-foreground">{countLabel(row.sharedFileCount)} shared</span>}
                </div>
                <div role="cell" className="min-w-0">
                  <span className="block text-xs text-muted-foreground lg:hidden">Originals</span>
                  <span className="text-sm">{byteLabel(row.originalBytes)}</span>
                  {row.externalOriginalCount > 0 && <span className="block text-xs text-muted-foreground">{countLabel(row.externalOriginalCount)} external · {byteLabel(row.externalOriginalSavedBytes)}</span>}
                  {row.convexBytes > 0 && <span className="block text-xs text-muted-foreground">{byteLabel(row.convexBytes)} legacy</span>}
                </div>
                <div role="cell" className="min-w-0">
                  <span className="block text-xs text-muted-foreground lg:hidden">Viewing copies</span>
                  <span className="text-sm">{byteLabel(row.viewingCopyBytes)}</span>
                </div>
                <div role="cell" className="min-w-0">
                  <span className="block text-xs text-muted-foreground lg:hidden">Allocated</span>
                  <span className="text-sm font-semibold">{byteLabel(row.allocatedBytes)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {page && !page.preparing && page.totalCount === 0 && <p className="text-sm text-muted-foreground">Storage appears here when you attach a file to a person.</p>}
        {error && <p role="alert" className="text-sm text-destructive">Storage details could not be loaded. Try again.</p>}
        {page?.nextCursor && (
          <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={() => request(sort, page.nextCursor)}>
            {pending ? "Loading…" : "Load more"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
