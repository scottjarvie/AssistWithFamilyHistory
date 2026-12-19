"use client";

import { useMemo, useState } from "react";
import { ChevronRight, ScanSearch } from "lucide-react";
import { atlasHref } from "@/components/atlas/atlasViews";
import { RecordArrow as ArrowRight } from "@/components/design/RecordGlyph";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { FindList } from "@/components/records/FindList";
import { sourceSummaryLine, SOURCE_KINDS, type SourceKind, type SourceRow } from "@/lib/vault/sourceSummary";
import { cn } from "@/lib/utils";

type Order = "collection" | "oldest" | "newest";

/** Tinted record-type badges. Colour is a second cue; the word always shows. */
const KIND_STYLE: Record<SourceKind, string> = {
  Census: "bg-evidence-surface text-evidence",
  Church: "bg-gold/15 text-gold-ink",
  Vital: "bg-primary/10 text-primary",
  Immigration: "bg-accent text-accent-foreground",
  Headstone: "bg-muted text-foreground",
  Tree: "bg-annotation-surface text-annotation",
  Other: "bg-muted text-muted-foreground",
};
const KIND_WORD: Record<SourceKind, string> = { Census: "Census", Church: "Church", Vital: "Vital", Immigration: "Immigration", Headstone: "Headstone", Tree: "Online tree", Other: "Record" };

export function SourceKindBadge({ kind, className }: { kind: SourceKind; className?: string }) {
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4", KIND_STYLE[kind], className)}>{KIND_WORD[kind]}</span>;
}

/** Names the external site a source link opens, e.g. "Open on FamilySearch". */
export function sourceSiteLabel(url: string) {
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { return "Open source"; }
  if (/(^|\.)familysearch\.org$/.test(host)) return "Open on FamilySearch";
  if (/(^|\.)findagrave\.com$/.test(host)) return "Open on Find a Grave";
  return host ? `Open on ${host}` : "Open source";
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * A person's sources as a readable chronology: type badge, event · year ·
 * place, the people named, a short preview and how many claims each gave.
 * Filter by record type and sort by record year. Rows are projected on the
 * server (`projectSourceRows`), so no raw source or claim record reaches here.
 */
export function PersonSourcesList({ rows: all, atlasPersonId, includeProposed }: { rows: SourceRow[]; atlasPersonId: string; includeProposed: boolean }) {
  const [kind, setKind] = useState<SourceKind | "All">("All");
  const [order, setOrder] = useState<Order>("collection");
  const counts = useMemo(() => { const map = new Map<SourceKind, number>(); for (const row of all) map.set(row.summary.kind, (map.get(row.summary.kind) ?? 0) + 1); return map; }, [all]);
  const kinds = SOURCE_KINDS.filter(value => counts.has(value));
  const dated = all.some(row => row.summary.sortYear);
  const visible = useMemo(() => {
    const rows = kind === "All" ? all : all.filter(row => row.summary.kind === kind);
    if (order === "collection") return rows;
    const sign = order === "oldest" ? 1 : -1;
    return [...rows].sort((a, b) => (a.summary.sortYear === undefined ? 1 : b.summary.sortYear === undefined ? -1 : sign * (a.summary.sortYear - b.summary.sortYear)));
  }, [all, kind, order]);
  return <div className="min-w-0">
    {kinds.length > 1 || dated ? <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      {kinds.length > 1 ? <div role="group" aria-label="Filter sources by record type" className="flex min-w-0 flex-wrap gap-1.5">
        {(["All", ...kinds] as const).map(value => <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground", kind === value ? "border-primary bg-secondary font-semibold text-foreground" : "border-border text-muted-foreground hover:bg-muted")}>
          {value === "All" ? "All" : KIND_WORD[value]}<span className="figure text-xs text-muted-foreground">{value === "All" ? all.length : counts.get(value)}</span>
        </button>)}
      </div> : <span />}
      {dated ? <label className="flex items-center gap-2 text-sm text-muted-foreground">Order
        <select value={order} onChange={event => setOrder(event.target.value as Order)} className="min-h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground">
          <option value="collection">By collection</option>
          <option value="oldest">Oldest first</option>
          <option value="newest">Newest first</option>
        </select>
      </label> : null}
    </div> : null}
    <FindList noun="source" rows={visible.map(({ id, title, url, type, citations, summary, duplicateOf, position, size }) => {
      const line = sourceSummaryLine(summary);
      const shared = size > 1;
      return { key: id, text: `${title} ${line} ${summary.people.join(" ")} ${KIND_WORD[summary.kind]} ${type?.replace(/_/g, " ") ?? ""} ${summary.preview ?? ""}`, content: (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 px-1 py-3 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1 leading-snug">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <SourceKindBadge kind={summary.kind} />
                <span className="min-w-0 font-sans font-semibold text-foreground">{shared && line ? line : title}</span>
              </span>
              {shared && line ? <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={title}>Record {position + 1} of {size} · {title}</span> : line ? <span className="mt-0.5 block text-sm text-muted-foreground">{line}</span> : null}
              {summary.people.length ? <span className="mt-0.5 block text-xs text-muted-foreground">{summary.people.join(" · ")}</span> : null}
              {summary.preview ? <span className="mt-1 line-clamp-2 block text-xs leading-5 text-muted-foreground/90">{summary.preview}</span> : null}
              {summary.snippet ? <span className="mt-1 line-clamp-2 block text-xs italic text-muted-foreground">{summary.snippet}</span> : null}
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {summary.claimCount ? <span className="figure inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{plural(summary.claimCount, "claim", "claims")}</span> : null}
                {citations.length > 1 ? <span className="figure inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{plural(citations.length, "citation", "citations")}</span> : null}
                {duplicateOf !== undefined ? <span title="Same event, year, place and people as an earlier record in this collection. Check whether it was indexed twice." className="inline-flex whitespace-nowrap rounded-full bg-annotation-surface px-2 py-0.5 text-[11px] font-medium text-annotation">Possible duplicate of record {duplicateOf + 1}</span> : null}
                {!summary.hasContent && citations.length > 0 ? <span className="text-xs text-muted-foreground">No text extracted yet</span> : null}
              </span>
            </span>
            <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" />
          </summary>
          <div className="pb-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <SafeLink href={atlasHref("xray", atlasPersonId, { sourceId: id, includeProposed })} className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-primary hover:bg-muted">
                <ScanSearch aria-hidden="true" className="size-4" />Evidence X-Ray
              </SafeLink>
              {url ? (
                <SafeAnchor href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-primary hover:bg-muted">
                  {sourceSiteLabel(url)}<span className="sr-only"> (opens in a new tab)</span>
                  <ArrowRight className="h-4 w-4" />
                </SafeAnchor>
              ) : null}
            </div>
            <div className="mt-3 space-y-3 text-sm">
              {citations.map((citation, index) => {
                if (citation.withheld) {
                  return (
                    <div key={`${id}-${index}`} className="rounded-md border border-border bg-card p-4">
                      <p className="font-mono text-xs font-semibold text-muted-foreground">{citation.page || "Imported citation"}</p>
                      <p className="mt-2 text-sm leading-6 text-muted-foreground">Text captured. It is hidden on this page while this person may be living or their status is unknown, the same as claim excerpts. Record them as deceased to show it here.</p>
                    </div>
                  );
                }
                const verbatimText = citation.extractedText?.trim();
                if (verbatimText) {
                  return (
                    <blockquote key={`${id}-${index}`} data-document-facsimile="" className="fh-facsimile p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-1.5">
                        <p className="fh-facsimile-meta text-xs font-semibold">{citation.page || "Imported citation"}</p>
                        <span className="fh-facsimile-meta text-[11px]">Folio #{index + 1}</span>
                      </div>
                      <p className="fh-facsimile-body mt-2 whitespace-pre-wrap text-[15px] leading-6">{verbatimText}</p>
                    </blockquote>
                  );
                }
                const editedText = citation.editedText?.trim();
                // The record-wide preview stands in only when there is one citation, so it is never repeated per page.
                const fallback = citations.length === 1 ? summary.preview : undefined;
                return (
                  <div key={`${id}-${index}`} className="rounded-md border border-border bg-card p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-1.5 text-muted-foreground">
                      <p className="font-mono text-xs font-semibold">{citation.page || "Imported citation"}</p>
                      <span className="font-mono text-[11px]">{editedText ? "Edited summary" : summary.claimCount ? "Indexed fields" : "No verbatim extract"}</span>
                    </div>
                    <p className={editedText || fallback ? "mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground" : "mt-2 text-sm text-muted-foreground"}>
                      {editedText || fallback || "No extracted text captured."}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </details>
      ) };
    })} />
  </div>;
}
