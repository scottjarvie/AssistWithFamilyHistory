"use client";

import { useId, useState } from "react";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { cn } from "@/lib/utils";
import { TrustMark } from "./ProvenanceMark";

export type EvidenceLinkKind = "supported" | "hypothetical" | "rejected";
export type SourcePinStatus = "supported" | "hypothetical" | "folio" | "rejected";

export type FactDateValue =
  | string
  | { original?: string | null; formal?: string | null; year?: number | null }
  | null
  | undefined;

/** Normalize a stored Convex date (string or `{ original, formal, year }`) into a safe display string. */
export function formatFactDate(value: FactDateValue): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (value && typeof value === "object") {
    const original = typeof value.original === "string" ? value.original.trim() : "";
    if (original) return original;
    const formal = typeof value.formal === "string" ? value.formal.trim() : "";
    if (formal) return formal;
    if (typeof value.year === "number" && Number.isFinite(value.year)) return String(value.year);
  }
  return undefined;
}

const PIN_TONE: Record<SourcePinStatus, string> = {
  supported: "border-evidence/40 bg-evidence-surface text-evidence",
  hypothetical: "border-dashed border-annotation/45 bg-annotation-surface text-annotation",
  folio: "border-gold/50 bg-card fh-folio-mark",
  rejected: "border-border bg-muted text-muted-foreground",
};

export interface SourcePinProps {
  status: SourcePinStatus;
  label: string;
  date?: FactDateValue;
  folio?: string;
  /** Play the 140ms transform-only `pin` entrance once when surfaced. */
  animate?: boolean;
  className?: string;
}

/**
 * Footnoted source pin for pedigree claims, citations, and relationship junctions.
 * Uses Archive Green for evidence-backed claims, Annotation Rust (dashed) for
 * hypothetical/unverified links, and deepened Archival Gold for folio locators.
 */
export function SourcePin({ status, label, date, folio, animate = false, className }: SourcePinProps) {
  const displayDate = formatFactDate(date);
  return (
    <span
      data-source-pin={status}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-5",
        PIN_TONE[status],
        animate && "fh-source-pin-pop",
        className,
      )}
    >
      <svg viewBox="0 0 14 14" width="12" height="12" fill="none" aria-hidden="true" className="size-3 shrink-0">
        {status === "supported" ? (
          <>
            <circle cx="7" cy="5.5" r="3" fill="currentColor" />
            <path d="M7 8.5v4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </>
        ) : status === "hypothetical" ? (
          <>
            <circle cx="7" cy="5.5" r="2.75" stroke="currentColor" strokeWidth="1.35" strokeDasharray="2 1.5" />
            <path d="M7 8.5v4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeDasharray="1.5 1.5" />
          </>
        ) : status === "folio" ? (
          <>
            <rect x="2.5" y="2" width="9" height="10" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
            <path d="M5 5h4 M5 7.5h4 M5 10h2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </>
        ) : (
          <path d="M3.5 7h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        )}
      </svg>
      <span className="truncate">{label}</span>
      {displayDate ? (
        <span className="shrink-0 font-mono text-[11px] tabular-nums opacity-90" data-pin-date="">
          {displayDate}
        </span>
      ) : null}
      {folio ? (
        <span className="shrink-0 font-mono text-[11px] tabular-nums" data-pin-folio="">
          {folio}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Stitched pedigree connector between a person and a relative or claim:
 * solid Archive Green for evidence-backed links, dashed Annotation Rust for hypothetical links.
 */
export function PedigreeConnector({ kind, className }: { kind: EvidenceLinkKind; className?: string }) {
  const isSolid = kind === "supported";
  const isDashed = kind === "hypothetical";
  return (
    <span
      aria-hidden="true"
      data-evidence-link={kind}
      className={cn("inline-flex min-w-6 items-center", className)}
    >
      <span
        className={cn(
          "size-2 shrink-0 rounded-full border",
          isSolid
            ? "border-evidence bg-evidence"
            : isDashed
              ? "border-annotation bg-card"
              : "border-pencil-stroke bg-muted",
        )}
      />
      <span
        className={cn(
          "h-0 flex-1",
          isSolid ? "fh-connector-solid" : isDashed ? "fh-connector-dashed" : "fh-connector-muted",
        )}
      />
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          isSolid ? "bg-evidence" : isDashed ? "bg-annotation" : "bg-pencil-stroke",
        )}
      />
    </span>
  );
}

export interface RelationshipJunctionRowProps {
  name: string;
  href: string;
  fsId?: string;
  roleLabel: string;
  needsReview: boolean;
  reviewStatus?: string | null;
  rejected?: boolean;
  evidenceFacts?: readonly { type: string; date?: FactDateValue }[];
  claimsHref?: string;
  compact?: boolean;
  defaultOpen?: boolean;
}

/**
 * Owned Move: Interactive person-to-person relationship junction.
 * Keeps FamilySearch IDs visible beside names so same-name relatives stay distinguishable,
 * derives verification strictly from explicit human review & recorded evidence, and opens
 * an inline footnoted evidence card with a dated SourcePin beside the stitched pedigree link.
 */
export function RelationshipJunctionRow({
  name,
  href,
  fsId,
  roleLabel,
  needsReview,
  reviewStatus,
  rejected = false,
  evidenceFacts = [],
  claimsHref = "#record-section-sources",
  compact = false,
  defaultOpen = false,
}: RelationshipJunctionRowProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const normalizedReview = (reviewStatus ?? "").trim().toLowerCase();
  const isRejected = rejected || normalizedReview === "rejected";
  const isHumanAccepted = normalizedReview === "accepted";
  const isAiAccepted = normalizedReview === "ai_accepted";
  const isExplicitlyProposed = needsReview || normalizedReview === "proposed";
  const factTypes = evidenceFacts.map(fact => fact.type).filter(Boolean);
  const hasRecordedFacts = factTypes.length > 0;
  // Only human-verified relationships earn the solid verified connector and verified wording.
  const kind: EvidenceLinkKind = isRejected
    ? "rejected"
    : isHumanAccepted
      ? "supported"
      : "hypothetical";
  const firstDatedFact = evidenceFacts.map(fact => formatFactDate(fact.date)).find(Boolean);
  const pinLabel = isRejected
    ? "Set aside"
    : isHumanAccepted
      ? hasRecordedFacts
        ? `Evidence · ${factTypes[0]}`
        : "Human-reviewed"
      : isAiAccepted
        ? "Accepted by AI"
        : isExplicitlyProposed
          ? "Hypothetical link"
          : hasRecordedFacts
            ? `Recorded · ${factTypes[0]}`
            : "Unverified link";
  const statusCopy = isRejected
    ? "Dismissed"
    : isHumanAccepted
      ? "Verified junction"
      : isAiAccepted
        ? "Accepted by AI · awaiting human review"
        : isExplicitlyProposed
          ? "Awaiting review"
          : hasRecordedFacts
            ? "Unreviewed evidence"
            : "Unverified · no review or facts yet";
  const claimCopy = isRejected
    ? `${roleLabel} link was set aside after review.`
    : isHumanAccepted
      ? hasRecordedFacts
        ? `${roleLabel} link verified with recorded ${factTypes.join(", ").toLowerCase()} evidence.`
        : `${roleLabel} link confirmed by human review.`
      : isAiAccepted
        ? `${roleLabel} link was accepted by AI and still awaits human verification before treating as proven.`
        : isExplicitlyProposed
          ? `${roleLabel} link is pencilled in as hypothetical until a supporting source is reviewed.`
          : hasRecordedFacts
            ? `${roleLabel} link has recorded ${factTypes.join(", ").toLowerCase()} facts, but has not been reviewed yet.`
            : `${roleLabel} link has no review status or recorded relationship facts yet.`;
  const showPendingMark = !isRejected && !isHumanAccepted;

  return (
    <div className="min-w-0 py-1" data-relationship-row={kind}>
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <span className={cn("inline-flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5", compact ? "flex-1" : "flex-1 sm:flex-initial")}>
          <SafeLink
            href={href}
            className={cn(
              "inline-flex min-h-11 min-w-0 items-center font-sans font-semibold text-primary hover:underline [overflow-wrap:anywhere]",
              compact ? "text-sm" : "text-sm sm:text-base",
            )}
          >
            {name}
          </SafeLink>
          {fsId ? (
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground" data-relative-fsid="">
              {fsId}
            </span>
          ) : null}
        </span>

        {!compact ? (
          <PedigreeConnector kind={kind} className="hidden flex-1 sm:inline-flex" />
        ) : (
          <PedigreeConnector kind={kind} className="w-7 shrink-0" />
        )}

        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`Inspect ${roleLabel} link for ${name}`}
          onClick={() => setOpen(value => !value)}
          data-junction-trigger={kind}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:pointer-fine:min-h-8",
            kind === "supported"
              ? "border-evidence/40 bg-evidence-surface text-evidence hover:border-evidence"
              : kind === "hypothetical"
                ? "border-dashed border-annotation/50 bg-annotation-surface text-annotation hover:border-annotation"
                : "border-border bg-muted text-muted-foreground hover:border-border-strong",
          )}
        >
          <span className={isRejected ? "line-through" : undefined}>{roleLabel}</span>
          {showPendingMark ? (
            <TrustMark
              status="unsourced"
              label={
                isAiAccepted
                  ? "Accepted by AI, needs human review"
                  : isExplicitlyProposed
                    ? "Pending review"
                    : "Unverified, pending review"
              }
              tip={false}
              className="size-3.5"
            />
          ) : null}
          {isRejected ? <span className="sr-only">, set aside after review</span> : null}
        </button>
      </div>

      {open ? (
        <div
          id={panelId}
          role="group"
          aria-label={`Relationship evidence for ${name}${fsId ? ` (${fsId})` : ""} — ${roleLabel}`}
          data-relationship-junction="open"
          className={cn(
            "mt-2 rounded-md border bg-card p-3 text-xs leading-5",
            kind === "supported"
              ? "border-evidence/35 border-l-2 border-l-evidence"
              : kind === "hypothetical"
                ? "border-dashed border-annotation/40 border-l-2 border-l-annotation"
                : "border-border",
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <SourcePin
              status={kind}
              label={pinLabel}
              date={firstDatedFact}
              folio={kind === "supported" ? "Solid link" : kind === "hypothetical" ? "Dashed link" : undefined}
              animate
            />
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {statusCopy}
            </span>
          </div>
          <p className="mt-2 text-foreground">{claimCopy}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <SafeAnchor
              href={claimsHref}
              className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline md:pointer-fine:min-h-0"
            >
              Inspect supporting sources
            </SafeAnchor>
            <SafeLink
              href={href}
              className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline md:pointer-fine:min-h-0"
            >
              Open {name}&apos;s dossier
            </SafeLink>
          </div>
        </div>
      ) : null}
    </div>
  );
}
