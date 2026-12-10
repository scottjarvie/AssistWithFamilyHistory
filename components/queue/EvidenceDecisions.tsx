"use client";

import { useEffect, useRef, useState } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { UtcDate } from "@/components/design/UtcDate";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { ConfidenceBadge } from "@/components/vault/ConfidenceBadge";
import { autoAcceptReasons, type AutoAcceptReason } from "@/lib/vault/autoAccept";

export type EvidenceDecisionPage = FunctionReturnType<typeof api.queue.listEvidenceDecisions>;
type Decision = EvidenceDecisionPage["page"][number];
type View = "open" | "ledger" | "resolved";
type Action = "undo" | "accept" | "reject" | "dismiss";

const viewLabels: Record<View, string> = {
  open: "Needs your decision", ledger: "Auto-accepted by AI (Undo)", resolved: "Past decisions",
};

function decisionTitle(decision: Decision) {
  if (decision.reason === "conflict") return "Which evidence should lead?";
  if (decision.kind === "duplicate") return "Could these be the same person?";
  if (decision.kind === "publishing") return "Is this story ready to publish?";
  if (decision.kind === "living_person") return "Confirm this person’s details";
  if (decision.kind === "media") return "Review this evidence file";
  if (decision.kind === "relationship") return "Review this relationship";
  return "Review this claim";
}

const auditLabels = { auto_accepted: "Accepted by AI", undone: "Undone", resolved: "Resolved", dismissed: "Dismissed" };

export function EvidenceDecisions({ initial }: { initial?: EvidenceDecisionPage }) {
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

  return <section className="mb-8 space-y-4" aria-labelledby="evidence-decisions">
    <h2 id="evidence-decisions" className="text-2xl font-semibold">Decisions we need from you</h2>
    <nav aria-label="Evidence decision views" className="flex flex-wrap gap-2">
      {(Object.keys(viewLabels) as View[]).map(next => <Button key={next} variant={view === next ? "default" : "outline"}
        disabled={working !== null} aria-pressed={view === next} onClick={() => {
          if (next === view) return;
          setView(next);
          setPage(undefined);
          setFeedback("");
          void load(next);
        }}>{viewLabels[next]}</Button>)}
    </nav>
    {feedback ? <p role="status" className="text-sm">{feedback}</p> : null}
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      {error} <Button variant="outline" onClick={() => void load(view)}>Reload decisions</Button>
    </div> : null}
    {loading && !page ? <p role="status" className="text-sm text-muted-foreground">Loading decisions…</p> : null}
    {page && !page.page.length ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
      {view === "open" ? "You’re caught up on evidence decisions." : view === "ledger" ? "No evidence has been auto-accepted yet." : "No completed decisions yet."}
    </p> : null}
    {page?.page.map(row => {
      const primary = row.choices[0];
      const actionable = view === "open" && Boolean(primary);
      const canChoose = actionable && (row.kind === "claim" || row.kind === "relationship");
      return <article key={row.id} className="space-y-3 rounded-lg border border-border bg-card px-4 py-3 sm:px-5">
        <header>
          <h3 className="text-lg font-semibold">{view === "open" ? decisionTitle(row) : primary?.title ?? "Evidence decision"}</h3>
          <p className="text-sm text-muted-foreground">{row.reason === "supported"
            ? "Supported by linked evidence." : autoAcceptReasons[row.reason as AutoAcceptReason]}</p>
        </header>
        {row.proposedChange ? <p className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">{row.proposedChange}</p> : null}
        {row.choices.length ? <div className="grid gap-3 sm:grid-cols-2">
          {row.choices.map(choice => <div key={choice.id} className="space-y-2 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-semibold">{choice.title}</p>
              <ConfidenceBadge {...choice}/>
            </div>
            {choice.detail ? <p className="text-sm text-muted-foreground">{choice.detail}</p> : null}
            {choice.sources.length ? <ul className="space-y-2 text-sm">
              {choice.sources.map((source, i) => <li key={i}>
                <p className="font-medium">{source.title}{source.page ? ` · ${source.page}` : ""}</p>
                {source.excerpt ? <blockquote className="border-l-2 border-border pl-2 text-muted-foreground">{source.excerpt}</blockquote> : null}
              </li>)}
            </ul> : null}
            {choice.href ? <SafeLink href={choice.href} className="text-sm text-primary underline">Open record</SafeLink> : null}
            {canChoose && !choice.rejected ? <div>
              <Button size="sm" disabled={working !== null} onClick={() => void decide(row, "accept", choice.id)}
                aria-label={`Accept ${choice.title}`}>{row.choices.length > 1 ? "Resolve with this option" : "Accept"}</Button>
            </div> : null}
          </div>)}
        </div> : null}
        {row.history.length ? <details className="text-sm text-muted-foreground">
          <summary className="disclosure cursor-pointer">Decision history</summary>
          <ol className="mt-2 space-y-1">
            {row.history.map(event => <li key={event.id}>
              {auditLabels[event.action]}{event.action === "resolved" ? ` (${event.reason})` : ""}
              {" · "}<UtcDate value={event.at} withTime/>
              {event.clientId ? ` · ${event.clientId}` : ""}
              {event.confidenceScore ? ` · ${event.confidenceScore}/10` : ""}
              {event.confidenceBasis ? ` · ${event.confidenceBasis}` : ""}
              {event.evidenceIds.length ? ` · ${event.evidenceIds.length} evidence references` : ""}
            </li>)}
          </ol>
        </details> : null}
        {actionable || view === "ledger" && row.canUndo ? <div className="flex flex-wrap gap-2">
          {actionable && row.kind === "living_person" && !row.proposedChange ? <Button size="sm" disabled={working !== null}
            onClick={() => void decide(row, "accept")}>Confirm details</Button> : null}
          {actionable && row.kind === "duplicate" ? <Button size="sm" disabled={working !== null}
            onClick={() => void decide(row, "accept")}>Link as the same person</Button> : null}
          {actionable && (canChoose || row.kind === "duplicate") ? <Button variant="outline" size="sm"
            disabled={working !== null} onClick={() => void decide(row, "reject")}>{row.kind === "duplicate" ? "Different people" : "Reject proposal"}</Button> : null}
          {actionable ? <Button variant="ghost" size="sm" disabled={working !== null}
            onClick={() => void decide(row, "dismiss")}>Dismiss from Queue</Button> : null}
          {view === "ledger" && row.canUndo ? <Button variant="outline" size="sm" disabled={working !== null}
            onClick={() => void decide(row, "undo")}>Undo AI acceptance</Button> : null}
        </div> : null}
      </article>;
    })}
    {page && !page.isDone ? <Button variant="outline" disabled={loading || working !== null} onClick={() => void load(view, page.continueCursor)}>Load more decisions</Button> : null}
  </section>;
}
