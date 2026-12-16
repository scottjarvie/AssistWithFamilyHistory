"use client";

import { useCallback, useId, useRef, useState } from "react";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { cn } from "@/lib/utils";
import { TRUST_STATUS_LABELS, TrustGlyph, trustSummary, type TrustStatus } from "./ProvenanceMark";
import { SourcePin } from "./PedigreeJunction";
import { FloatingPanel } from "./FloatingPanel";
import { useDismiss } from "./useDismiss";

export type FactCitation = {
  id: string;
  /** Source title, e.g. "1900 U.S. Census, Salt Lake City". */
  title: string;
  /** Where the source lives: an in-app path or an external record URL. */
  href?: string;
  /** Optional small image of the record. Only pass one the viewer may see. */
  thumbnailUrl?: string;
  thumbnailAlt?: string;
  /**
   * Verbatim quote from the source. Rendered ONLY when provided: callers must
   * withhold it for living or unknown-status people.
   */
  excerpt?: string;
  /** Short qualifier, e.g. "Image 12 of 40" or "Indexed record". */
  detail?: string;
};

export type FactProps = {
  /** Optional field name shown before the value, e.g. "Born". */
  label?: string;
  /** The formatted value, e.g. "1890" or "Salt Lake City, Utah". */
  value: string;
  status: TrustStatus;
  citations?: FactCitation[];
  /** Deep link to the person's sources/claims section. */
  claimsHref?: string;
  /** Competing values shown under a conflict, e.g. ["1889", "1891"]. */
  competingValues?: string[];
  /** A short note for hearsay ("Told by Aunt May, 1972") or other context. */
  note?: string;
  defaultOpen?: boolean;
  /** Enables workspace-only SourcePin and facsimile excerpt styling; stays off on public pages. */
  workspace?: boolean;
  className?: string;
};

const VALUE_STYLE: Record<TrustStatus, string> = {
  sourced: "decoration-transparent hover:decoration-ink group-focus-visible/fact:decoration-ink",
  unsourced: "decoration-dashed decoration-pencil-stroke",
  conflict: "decoration-transparent hover:decoration-red-pencil",
  hearsay: "decoration-dotted decoration-hearsay/60",
};

function isExternal(href: string) {
  return /^https?:\/\//i.test(href);
}

/**
 * A clickable vital fact that opens the Source Loupe: its trust state, the
 * supporting citations and a link to the person's claims.
 */
export function Fact({ label, value, status, citations = [], claimsHref, competingValues, note, defaultOpen = false, workspace = false, className }: FactProps) {
  const [open, setOpen] = useState(defaultOpen);
  const loupeId = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root, trigger, panel);
  const subject = label ? `${label} ${value}` : value;
  const summary = trustSummary(status, citations.length);

  return (
    <span ref={root} className={cn("relative inline-block max-w-full align-baseline", className)} data-fact={status}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={loupeId}
        aria-haspopup="dialog"
        onClick={() => setOpen(current => !current)}
        className="group/fact inline-flex min-h-11 max-w-full items-center gap-1.5 md:pointer-fine:min-h-0 md:pointer-fine:items-baseline rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {label ? <span className="text-sm text-muted-foreground">{label}</span> : null}
        <span className={cn("figure text-foreground underline decoration-1 underline-offset-4 transition-colors duration-150 [overflow-wrap:anywhere]", VALUE_STYLE[status])}>{value}</span>
        {status === "conflict" || status === "hearsay" ? <TrustGlyph status={status} className="size-3.5 self-center" /> : null}
        <span className="sr-only">, {TRUST_STATUS_LABELS[status]}. Show sources</span>
      </button>
      <FloatingPanel
        id={loupeId}
        open={open}
        role="dialog"
        ariaLabel={`Sources for ${subject}`}
        triggerRef={trigger}
        panelRef={panel}
        align="start"
        className="w-[min(22rem,calc(100vw-1rem))]"
      >
        <span className="flex flex-wrap items-center justify-between gap-2 font-semibold text-foreground">
          <span className="inline-flex items-center gap-2">
            <TrustGlyph status={status} />
            <span data-fact-summary="">{summary}</span>
          </span>
          {workspace ? (
            <SourcePin
              status={status === "sourced" ? "supported" : "hypothetical"}
              label={status === "sourced" ? "Pinned evidence" : "Needs source"}
              animate={open}
            />
          ) : null}
        </span>
        {status === "conflict" && competingValues?.length ? (
          <span className="mt-1 block text-muted-foreground">Also recorded as {competingValues.join(", ")}.</span>
        ) : null}
        {note ? <span className="mt-1 block text-muted-foreground">{note}</span> : null}
        {citations.length ? (
          <span role="list" aria-label="Supporting sources" className="mt-2 block space-y-2 border-t border-border-subtle pt-2">
            {citations.map(citation => (
              <span role="listitem" key={citation.id} className="flex items-start gap-2">
                {citation.thumbnailUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- small private record thumbnails, already sized
                  <img src={citation.thumbnailUrl} alt={citation.thumbnailAlt ?? ""} width={40} height={40} loading="lazy" className="size-10 shrink-0 rounded-sm border border-border-subtle object-cover" />
                ) : null}
                <span className="min-w-0 flex-1">
                  {citation.href ? (
                    isExternal(citation.href)
                      ? <SafeAnchor href={citation.href} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline [overflow-wrap:anywhere] md:pointer-fine:min-h-0">{citation.title}</SafeAnchor>
                      : <SafeLink href={citation.href} className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline [overflow-wrap:anywhere] md:pointer-fine:min-h-0">{citation.title}</SafeLink>
                  ) : (
                    <span className="font-medium text-foreground [overflow-wrap:anywhere]">{citation.title}</span>
                  )}
                  {citation.detail ? <span className="block font-mono text-xs tabular-nums text-muted-foreground">{citation.detail}</span> : null}
                  {citation.excerpt ? (
                    workspace ? (
                      <q data-document-facsimile="" className="fh-facsimile fh-facsimile-body mt-1.5 block px-2.5 py-1.5 text-sm leading-6">{citation.excerpt}</q>
                    ) : (
                      <q className="mt-1 block italic text-muted-foreground">{citation.excerpt}</q>
                    )
                  ) : null}
                </span>
              </span>
            ))}
          </span>
        ) : null}
        {claimsHref ? (
          <SafeLink href={claimsHref} className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-2 hover:underline md:pointer-fine:min-h-8">
            All sources and claims
          </SafeLink>
        ) : null}
      </FloatingPanel>
    </span>
  );
}
