"use client";

import { useEffect, useRef, useState } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { HelpToggle, ProvenanceIcon, TrustGlyph, TrustMark, ViewSwitch, type TrustStatus } from "@/components/design";
import { UtcDate } from "@/components/design/UtcDate";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { ConfidenceBadge } from "@/components/vault/ConfidenceBadge";
import { autoAcceptReasons } from "@/lib/vault/autoAccept";
import { relationshipRole } from "@/lib/people/relationshipRole";
import { PromoteSourcedLinksPanel, type SourcedLinkPromotionActions } from "./PromoteSourcedLinksPanel";
import { Check, History, RotateCcw } from "./QueueGlyph";

export type EvidenceDecisionPage = FunctionReturnType<typeof api.queue.listEvidenceDecisions>;
type Decision = EvidenceDecisionPage["page"][number];
type Choice = Decision["choices"][number];
type View = "open" | "ledger" | "resolved";
type Action = "undo" | "accept" | "reject" | "dismiss";

const OWNER_BATCH_ACCEPTED = "owner_batch_accepted";

const views = [
  { value: "open", label: "Needs you", icon: <Check /> },
  { value: "ledger", label: "AI accepted", icon: <RotateCcw /> },
  { value: "resolved", label: "Decided", icon: <History /> },
] as const;

const viewNames: Record<View, string> = {
  open: "Needs your decision", ledger: "Auto-accepted by AI, with Undo", resolved: "Past decisions",
};

const reasonLabels: Record<string, string> = {
  ...autoAcceptReasons,
  supported: "Supported by linked evidence.",
  accepted: "You accepted this.",
  rejected: "You rejected this.",
  dismissed: "Dismissed from the Queue.",
  [OWNER_BATCH_ACCEPTED]: "You accepted this sourced family link.",
};

/** Human sentence for a decision reason. Unknown reasons never print "undefined". */
export function decisionReasonText(reason: string | undefined): string {
  return (reason && reasonLabels[reason]) || "Recorded for your review.";
}

/** Ink & Pencil trust mark for a decision reason, or null when trust is not the question. */
export function decisionTrust(reason: string | undefined): TrustStatus | null {
  switch (reason) {
    case "supported":
    case "accepted":
    case OWNER_BATCH_ACCEPTED:
      return "sourced";
    case "conflict":
    case "duplicate":
      return "conflict";
    case "missing_evidence":
    case "low_confidence":
      return "unsourced";
    default:
      return null;
  }
}

const RELATIONSHIP_DETAIL = /^(.*?)\s*parent[–-]child relationship$/i;

/**
 * A relationship choice reads as a true human role ("Ann Lee is Tom Lee’s
 * stepparent"), never "Parent/child" or "Proposed relationship". Stored rows
 * put the parent (or first partner) first; the choice title is "A and B".
 */
export function relationshipChoiceRole(choice: Pick<Choice, "title" | "detail">): string | null {
  const detail = choice.detail?.trim() ?? "";
  const names = choice.title.split(" and ");
  const pair = names.length === 2 && names.every(name => name.trim()) ? names.map(name => name.trim()) : null;
  const parentChild = RELATIONSHIP_DETAIL.exec(detail);
  if (parentChild) {
    const qualifier = parentChild[1].toLowerCase() === "unspecified" ? null : parentChild[1];
    const role = relationshipRole({ kind: "ParentChild", relatedPosition: "parent", childRelationType: qualifier }).label;
    return pair ? `${pair[0]} is ${pair[1]}’s ${role.toLowerCase()}` : `${role} and child`;
  }
  if (["Couple", "Sibling", "Godparent", "Guardian"].includes(detail)) {
    const position = detail === "Godparent" || detail === "Guardian" ? "parent" : null;
    const role = relationshipRole({ kind: detail, relatedPosition: position }).label;
    return pair ? `${pair[0]} · ${role.toLowerCase()} of ${pair[1]}` : role;
  }
  return null;
}

function decisionTitle(decision: Decision) {
  if (decision.reason === "conflict") return "Which evidence should lead?";
  if (decision.kind === "duplicate") return "Could these be the same person?";
  if (decision.kind === "publishing") return "Is this story ready to publish?";
  if (decision.kind === "living_person") return "Confirm this person’s details";
  if (decision.kind === "media") return "Review this evidence file";
  if (decision.kind === "relationship") return "Is this family link right?";
  return "Review this claim";
}

const auditLabels: Record<string, string> = { auto_accepted: "Accepted by AI", undone: "Undone", resolved: "Resolved", dismissed: "Dismissed" };

const emptyCopy: Record<View, string> = {
  open: "You’re caught up on evidence decisions.",
  ledger: "No evidence has been auto-accepted yet.",
  resolved: "No completed decisions yet.",
};

export type EvidenceDecisionsProps = {
  initial?: EvidenceDecisionPage;
  /** Server actions for the owner-triggered sourced-link promotion. Omit to hide the panel. */
  promotionActions?: SourcedLinkPromotionActions;
};

export function EvidenceDecisions({ initial, promotionActions }: EvidenceDecisionsProps) {
  const [view, setView] = useState<View>("open");
  const [page, setPage] = useState(initial);
  const [loading, setLoading] = useState(!initial);
  const [working, setWorking] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0);

  async function load(next: View, cursor?: string) {
    const version = ++request.current;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ view: next });
    if (cursor) params.set("cursor", cursor);
    try {
      const response = await fetch(`/api/queue/evidence-decisions?${params}`);
      if (!response.ok) throw new Error();
      const result: EvidenceDecisionPage = await response.json();
      if (version === request.current) setPage(previous => cursor && previous ? {
        ...result, page: [...previous.page, ...result.page.filter(row => !previous.page.some(existing => existing.id === row.id))],
      } : result);
    } catch {
      if (version === request.current) setError("The decisions could not be loaded. Try again.");
    } finally {
      if (version === request.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (!initial) void load("open");
  }, [initial]);

  function switchView(next: View) {
    if (next === view || working !== null) return;
    setView(next);
    setPage(undefined);
    setFeedback("");
    void load(next);
  }

  async function decide(row: Decision, action: Action, choiceId?: string) {
    setWorking(row.id);
    setError("");
    setFeedback("");
    try {
      const response = await fetch("/api/queue/evidence-decisions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decisionId: row.id, expectedUpdatedAt: row.updatedAt, action, choiceId,
          versions: row.choices.map(({ id, updatedAt }) => ({ id, updatedAt })),
        }),
      });
      if (!response.ok) throw new Error();
      setFeedback(action === "undo" ? "Undo complete. The item is back in Needs your decision." : "Decision saved.");
      await load(view);
    } catch {
      setError("Your decision could not be saved. Reload the latest evidence and try again.");
    } finally {
      setWorking(null);
    }
  }

  async function undoPromotion(row: Decision) {
    if (!promotionActions) return;
    setWorking(row.id);
    setError("");
    setFeedback("");
    try {
      const { undoneCount } = await promotionActions.undo({ decisionIds: [row.id] });
      setFeedback(undoneCount ? "Undo complete. The family link is back in Needs your decision." : "This link changed after you accepted it, so it was left as it is.");
      await load(view);
    } catch {
      setError("Undo could not finish. Reload the decisions and try again.");
    } finally {
      setWorking(null);
    }
  }

  return <section className="mb-10" aria-labelledby="evidence-decisions">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3">
      <div className="flex items-center gap-2">
        <h2 id="evidence-decisions" className="font-display text-2xl font-semibold text-foreground sm:text-3xl">Decisions we need from you</h2>
        <HelpToggle label="How decisions work" title="How decisions work" legend={[
          { mark: <TrustGlyph status="sourced" />, label: "Sourced: linked evidence supports it" },
          { mark: <TrustGlyph status="unsourced" />, label: "Not sourced yet, or low confidence" },
          { mark: <TrustGlyph status="conflict" />, label: "Competing claims or a possible merge" },
        ]}>
          <p>Your AI can accept confident, sourced evidence on its own. Everything else waits here.</p>
          <p>Conflicts, low-confidence items, merges and publishing are always your call. Every AI acceptance keeps an Undo.</p>
        </HelpToggle>
      </div>
      <ViewSwitch label="Evidence decision views" options={views} value={view} onChange={value => switchView(value as View)} className="max-w-full flex-wrap" />
    </header>
    <p className="sr-only" aria-live="polite">Showing {viewNames[view]}</p>

    {promotionActions && view !== "resolved" ? <PromoteSourcedLinksPanel actions={promotionActions} onChanged={() => void load(view)} /> : null}

    {feedback ? <p role="status" className="mt-3 text-sm text-foreground">{feedback}</p> : null}
    {error ? <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-red-pencil">
      {error} <Button variant="outline" className="min-h-11" onClick={() => void load(view)}>Reload decisions</Button>
    </div> : null}
    {loading && !page ? <p role="status" className="py-4 text-sm text-muted-foreground">Loading decisions…</p> : null}
    {page && !page.page.length ? <p className="py-4 text-sm text-muted-foreground">{emptyCopy[view]}</p> : null}

    {page?.page.length ? <ol aria-label={viewNames[view]} className="divide-y divide-border-subtle">
      {page.page.map(row => {
        const primary = row.choices[0];
        const actionable = view === "open" && Boolean(primary);
        const canChoose = actionable && (row.kind === "claim" || row.kind === "relationship");
        const trust = decisionTrust(view === "ledger" ? "supported" : row.reason);
        const batchAccepted = view === "resolved" && row.kind === "relationship" && row.reason === OWNER_BATCH_ACCEPTED;
        const title = view === "open" ? decisionTitle(row) : (primary && row.kind === "relationship" ? relationshipChoiceRole(primary) : null) ?? primary?.title ?? "Evidence decision";
        return <li key={row.id} className="py-4">
          <article aria-label={title} className="space-y-3">
            <header className="flex items-start gap-2">
              {trust ? <TrustMark status={trust} className="mt-1.5" /> : null}
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-semibold leading-snug text-foreground">{title}</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">{decisionReasonText(view === "ledger" ? "supported" : row.reason)}</p>
              </div>
              {view === "ledger" ? <ProvenanceIcon origin="ai" detail="Accepted by your AI from linked, confident evidence. Undo returns it to Needs your decision." /> : null}
            </header>
            {row.proposedChange ? <p className="whitespace-pre-wrap break-words border-l-2 border-pencil-stroke pl-3 text-sm text-foreground">{row.proposedChange}</p> : null}
            {row.choices.length ? <ul className={row.choices.length > 1 ? "grid gap-x-6 gap-y-3 sm:grid-cols-2" : "space-y-3"}>
              {row.choices.map(choice => {
                const role = row.kind === "relationship" ? relationshipChoiceRole(choice) : null;
                return <li key={choice.id} className="min-w-0 space-y-1.5 border-l border-border pl-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 font-semibold text-foreground">{role ?? choice.title}</p>
                    <ConfidenceBadge {...choice}/>
                  </div>
                  {role ? <p className="text-sm text-muted-foreground">{choice.title}</p> : choice.detail ? <p className="text-sm text-muted-foreground">{choice.detail}</p> : null}
                  {choice.sources.length ? <ul className="space-y-1.5 text-sm">
                    {choice.sources.map((source, i) => <li key={i} className="flex gap-2">
                      <TrustGlyph status="sourced" className="mt-0.5" />
                      <span className="min-w-0">
                        <span className="font-medium text-foreground">{source.title}{source.page ? ` · ${source.page}` : ""}</span>
                        {source.excerpt ? <q className="mt-0.5 block break-words text-muted-foreground">{source.excerpt}</q> : null}
                      </span>
                    </li>)}
                  </ul> : actionable ? <p className="flex items-center gap-1.5 text-sm text-pencil"><TrustGlyph status="unsourced" />No linked source yet</p> : null}
                  <div className="flex flex-wrap items-center gap-x-3">
                    {choice.href ? <SafeLink href={choice.href} className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">Open record</SafeLink> : null}
                    {canChoose && !choice.rejected ? <Button size="sm" className="min-h-11" disabled={working !== null} onClick={() => void decide(row, "accept", choice.id)}
                      aria-label={`Accept ${role ?? choice.title}`}>{row.choices.length > 1 ? "Resolve with this option" : "Accept"}</Button> : null}
                  </div>
                </li>;
              })}
            </ul> : null}
            {row.history.length ? <details className="text-sm text-muted-foreground">
              <summary className="disclosure inline-flex min-h-11 cursor-pointer items-center">Decision history</summary>
              <ol className="mt-1 space-y-1 border-l border-border-subtle pl-3">
                {row.history.map(event => <li key={event.id}>
                  {auditLabels[event.action] ?? "Recorded"}{event.action === "resolved" && event.reason ? ` (${event.reason.replaceAll("_", " ")})` : ""}
                  {" · "}<UtcDate value={event.at} withTime/>
                  {event.clientId ? ` · ${event.clientId}` : ""}
                  {event.confidenceScore ? ` · ${event.confidenceScore}/10` : ""}
                  {event.confidenceBasis ? ` · ${event.confidenceBasis}` : ""}
                  {event.evidenceIds.length ? ` · ${event.evidenceIds.length} evidence references` : ""}
                </li>)}
              </ol>
            </details> : null}
            {actionable || view === "ledger" && row.canUndo || batchAccepted && promotionActions ? <div className="flex flex-wrap gap-2">
              {actionable && row.kind === "living_person" && !row.proposedChange ? <Button size="sm" className="min-h-11" disabled={working !== null}
                onClick={() => void decide(row, "accept")}>Confirm details</Button> : null}
              {actionable && row.kind === "duplicate" ? <Button size="sm" className="min-h-11" disabled={working !== null}
                onClick={() => void decide(row, "accept")}>Link as the same person</Button> : null}
              {actionable && (canChoose || row.kind === "duplicate") ? <Button variant="outline" size="sm" className="min-h-11"
                disabled={working !== null} onClick={() => void decide(row, "reject")}>{row.kind === "duplicate" ? "Different people" : "Reject proposal"}</Button> : null}
              {actionable ? <Button variant="ghost" size="sm" className="min-h-11" disabled={working !== null}
                onClick={() => void decide(row, "dismiss")}>Dismiss from Queue</Button> : null}
              {view === "ledger" && row.canUndo ? <Button variant="outline" size="sm" className="min-h-11" disabled={working !== null}
                onClick={() => void decide(row, "undo")}>Undo AI acceptance</Button> : null}
              {batchAccepted && promotionActions ? <Button variant="outline" size="sm" className="min-h-11" disabled={working !== null}
                onClick={() => void undoPromotion(row)}>Undo acceptance</Button> : null}
            </div> : null}
          </article>
        </li>;
      })}
    </ol> : null}
    {page && !page.isDone ? <Button variant="outline" className="mt-2 min-h-11" disabled={loading || working !== null} onClick={() => void load(view, page.continueCursor)}>Load more decisions</Button> : null}
  </section>;
}
