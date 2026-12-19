"use client";

/**
 * AiConnectionCenter — the person-facing surface for chosen-AI connections.
 *
 * Two rules shape this file:
 *
 *   1. **The consent screen is rendered from the same catalog the server
 *      enforces.** `FAMILY_HISTORY_SCOPE_INFO`, `NEVER_EXPOSED`, and
 *      `NEVER_PERMITTED` are imported directly from `lib/mcp/catalog.ts` — the
 *      module `lib/mcp/authorize.ts` and `convex/httpRoutes/mcp.ts` decide with.
 *      A permission cannot appear here that the edge does not enforce, and an
 *      enforced permission cannot go unexplained. `scripts/check-connection-center.ts`
 *      asserts that every scope and both never-lists actually reach the markup.
 *   2. **No control here is decoration.** Approve, narrow, and revoke all change
 *      real server state through owner-scoped Convex mutations. Revoking takes
 *      effect on the connection's very next request, because the MCP transport
 *      re-resolves the grant on every request rather than trusting a token's
 *      remaining lifetime.
 *
 * No OAuth vocabulary appears in the copy. A person should be able to decide
 * what their AI may touch without knowing what a bearer token is.
 */
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {FamilyIcons} from "@/components/ui/FamilySymbol";
const {AlertTriangle,CheckCircle2,ClipboardCopy,Clock,Eye,Loader2,Lock,PlugZap,ShieldOff,Trash2}=FamilyIcons;
import {OnlyYouTable} from "./OnlyYouTable";
import {ConnectionMatrix} from "./ConnectionMatrix";
import {Button as MatrixButton} from "@/components/ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from "@/components/ui/dialog";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  FAMILY_HISTORY_SCOPE_INFO,
  FAMILY_HISTORY_SCOPES,
  NEVER_EXPOSED,
  NEVER_PERMITTED,
  type FamilyHistoryScope,
} from "@/lib/mcp/catalog";
import type {
  ConnectionActivityRow,
  ConnectionBoundary,
  ConnectionRow,
} from "@/lib/mcp/connectionApi";
import { cn } from "@/lib/utils";

/* ----------------------------------------------------------------- copy */

const BOUNDARY_CHOICES: ReadonlyArray<{
  kind: ConnectionBoundary["kind"];
  label: string;
  detail: string;
}> = [
  {
    kind: "whole_workspace",
    label: "Everything in this workspace",
    detail:
      "Every person, source, event, research note, and story draft you keep here — still only the permissions you tick above, and still nothing on the never lists.",
  },
  {
    kind: "selected_people",
    label: "Only the people I name",
    detail:
      "Paste the person IDs this connection may touch. Anything it cannot tie to one of those people is refused rather than guessed at, so choose this when the work is about a specific family line.",
  },
  {
    kind: "queue_only",
    label: "Only the work I assign",
    detail:
      "The connection reaches your Queue and nothing else. Reading a Queue directive is continuity, not permission over the records that directive mentions.",
  },
];

const EXPIRY_CHOICES: ReadonlyArray<{ days: number; label: string }> = [
  { days: 0, label: "No end date" },
  { days: 7, label: "1 week" },
  { days: 30, label: "1 month" },
  { days: 90, label: "3 months" },
  { days: 365, label: "1 year" },
];

const STATUS_COPY: Record<
  ConnectionRow["status"],
  { label: string; tone: string; meaning: string }
> = {
  paused: { label: "Paused", tone: "bg-muted text-muted-foreground", meaning: "This connection is paused. Only you can resume it." },
  pending: {
    label: "Waiting for you",
    tone: "bg-annotation/10 text-annotation",
    meaning: "This AI asked to connect. It can read and change nothing until you approve it.",
  },
  active: {
    label: "Approved",
    tone: "bg-primary/10 text-primary",
    meaning: "This connection is working inside exactly the permissions and boundary below.",
  },
  revoked: {
    label: "Turned off",
    tone: "bg-muted text-muted-foreground",
    meaning: "You turned this off. It was refused from its very next request onward.",
  },
  denied: {
    label: "Declined",
    tone: "bg-muted text-muted-foreground",
    meaning: "You declined this request. It was never given any permission.",
  },
  expired: {
    label: "Ran out",
    tone: "bg-muted text-muted-foreground",
    meaning: "This approval reached the end date you chose and stopped working then.",
  },
};

const PROVENANCE_COPY: Record<ConnectionRow["clientProvenance"], string> = {
  cimd: "It identified itself with a published address we fetched and checked.",
  dcr: "It registered itself with the sign-in provider.",
  manual:
    "It presented an identifier issued by the sign-in provider. That proves the sign-in was real; it does not prove which software is on the other end.",
};

/**
 * The fallback for an assistant that cannot connect at all. A person copies this,
 * fills it in from their own workspace, and pastes it into any chat. It is a
 * brief, not a connection: it carries context and no authority whatsoever.
 */
export const MANUAL_QUEUE_BRIEF = `FAMILY HISTORY BRIEF — [person or family line]
Prepared [date] · from my private Assist With Family History workspace

QUESTION: [one research question, narrowly stated]

WHO THIS IS ABOUT
  [name], [born ~year, place] – [died ~year, place]
  Known relationships: [parent / spouse / child, and how sure you are]

WHAT IS ALREADY EVIDENCED
  - [claim] — source: [what record], [where it is held], [date you saw it]
    What this source cannot tell us: [its real limits]

WHAT IS STILL UNCERTAIN
  - [the conflict, the gap, or the two candidates you cannot separate]

WHAT I HAVE ALREADY TRIED
  - [search, index, or archive] — [what came back, including the dead ends]

WHAT I WANT BACK
  - Candidate records to check, each with where it would be held and why you think so.
  - For every suggestion: what would confirm it and what would rule it out.
  - Say plainly when you do not know. A named gap is worth more than a guess.

DELIBERATELY NOT INCLUDED
  - Living people — their details stay in my workspace.
  - Private family notes, memory media, and uploaded files — a brief never carries one.
  - Anything I have not reviewed yet — unreviewed material is not ready to leave.
  - My other research threads — a brief answers one question about one line.

BOUNDARY
  Context only. No account access, no tool permission, no authority to change,
  publish, delete, merge, or share anything. Do not act on FamilySearch or any
  other site on my behalf. Propose; I decide.`;

/* ------------------------------------------------------------- helpers */

function formatDate(ms?: number | null): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateTime(ms?: number | null): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function boundarySummary(boundary: ConnectionBoundary): string {
  const choice = BOUNDARY_CHOICES.find((entry) => entry.kind === boundary.kind);
  const base = choice?.label ?? boundary.kind;
  if (boundary.kind === "selected_people") {
    return `${base} (${boundary.personIds?.length ?? 0} named)`;
  }
  if (boundary.kind === "queue_only" && boundary.queueItemIds?.length) {
    return `${base} (${boundary.queueItemIds.length} named)`;
  }
  return base;
}

function parseIdList(value: string): string[] {
  return [...new Set(value.split(/[\s,]+/).map((entry) => entry.trim()).filter(Boolean))].slice(0, 500);
}

type ConsentSnapshot = {
  shownAt?: number;
  boundary?: { kind?: string; personCount?: number | null; queueItemCount?: number | null };
  expiresAt?: number | null;
};

function readSnapshot(raw: string | null): ConsentSnapshot | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ConsentSnapshot;
  } catch {
    return null;
  }
}

/* ------------------------------------------------- shared presentation */

function ScopeExplainer({
  scope,
  checked,
  onToggle,
  disabled,
  idPrefix,
}: {
  scope: (typeof FAMILY_HISTORY_SCOPE_INFO)[number];
  checked: boolean;
  onToggle?: (next: boolean) => void;
  disabled?: boolean;
  idPrefix: string;
}) {
  const inputId = `${idPrefix}-${scope.scope}`;
  return (
    <li className="rounded-lg border border-border bg-card p-4">
      <div className="flex gap-3">
        {onToggle ? (
          // The label is the 44px hit box; the box itself stays a quiet 20px.
          <label htmlFor={inputId} className="-m-3 flex size-11 shrink-0 cursor-pointer justify-center p-3">
            <input
              id={inputId}
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={(event) => onToggle(event.target.checked)}
              className="mt-1 h-5 w-5 shrink-0 accent-primary"
            />
          </label>
        ) : (
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={onToggle ? inputId : undefined} className="text-sm font-semibold text-foreground">
              {scope.label}
            </Label>
            <Badge
              className={cn(
                "text-[11px]",
                scope.writes ? "bg-annotation/10 text-annotation" : "bg-muted text-muted-foreground",
              )}
            >
              {scope.writes ? "Can change things" : "Read only"}
            </Badge>
          </div>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{scope.grants}</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            <span className="font-medium text-muted-foreground">Still cannot: </span>
            {scope.limit}
          </p>
        </div>
      </div>
    </li>
  );
}

function NeverLists() {
  return (
    <div className="grid gap-4 rounded-lg border border-border bg-muted/40 p-4 sm:grid-cols-2">
      <div>
        <p className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <Eye className="h-4 w-4" aria-hidden="true" /> Never shown to any AI
        </p>
        <ul className="mt-2 space-y-1.5">
          {NEVER_EXPOSED.map((entry) => (
            <li key={entry} className="text-sm leading-6 text-muted-foreground">
              {entry}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <Lock className="h-4 w-4" aria-hidden="true" /> Never allowed, whatever you approve
        </p>
        <ul className="mt-2 space-y-1.5">
          {NEVER_PERMITTED.map((entry) => (
            <li key={entry} className="text-sm leading-6 text-muted-foreground">
              {entry}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ClientIdentity({ connection }: { connection: ConnectionRow }) {
  return (
    <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-xs font-semibold text-muted-foreground">
          What it called itself
        </dt>
        <dd className="mt-1 break-words text-foreground">
          {connection.observedClientName ?? "It did not give a name."}
          <span className="mt-1 block text-xs leading-5 text-muted-foreground">
            This is a name the software chose for itself. It is a label to help you recognise it —
            not proof of what it is.
          </span>
        </dd>
      </div>
      <div>
        <dt className="text-xs font-semibold text-muted-foreground">
          How it identified itself
        </dt>
        <dd className="mt-1 text-foreground">
          {PROVENANCE_COPY[connection.clientProvenance]}
          <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">
            {connection.clientId}
          </span>
        </dd>
      </div>
    </dl>
  );
}

/* ----------------------------------------------------- consent screen */

function ApprovalForm({
  connection,
  busy,
  onApprove,
  onDeny,
}: {
  connection: ConnectionRow;
  busy: boolean;
  onApprove: (input: {
    label: string;
    scopes: FamilyHistoryScope[];
    boundary: ConnectionBoundary;
    expiresInDays?: number;
  }) => void;
  onDeny?: (reason: string) => void;
}) {
  const [label, setLabel] = useState(connection.label);
  const [scopes, setScopes] = useState<FamilyHistoryScope[]>(connection.status === "pending" && connection.scopes.length === 0 ? [...FAMILY_HISTORY_SCOPES] : [...connection.scopes]);
  const [boundaryKind, setBoundaryKind] = useState<ConnectionBoundary["kind"]>(connection.boundary.kind);
  const [personIdText, setPersonIdText] = useState((connection.boundary.personIds ?? []).join("\n"));
  const [queueItemText, setQueueItemText] = useState((connection.boundary.queueItemIds ?? []).join("\n"));
  const [expiresInDays, setExpiresInDays] = useState(connection.expiresAt == null ? 0 : 7);
  const [denyReason, setDenyReason] = useState("");

  const personIds = useMemo(() => parseIdList(personIdText), [personIdText]);
  const queueItemIds = useMemo(() => parseIdList(queueItemText), [queueItemText]);
  const boundaryIncomplete = boundaryKind === "selected_people" && personIds.length === 0;

  function toggleScope(scope: FamilyHistoryScope, next: boolean) {
    setScopes((current) =>
      next ? [...new Set([...current, scope])] : current.filter((entry) => entry !== scope),
    );
  }

  return (
    <div className="mt-6 space-y-6">
      <div>
        <h4 className="text-sm font-semibold text-muted-foreground">
          1 · What may it do?
        </h4>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          Your saved permissions and record boundary are selected below. Review each choice before approving. Selecting every permission includes tools added later.
        </p>
        <ul className="mt-3 space-y-3">
          {FAMILY_HISTORY_SCOPE_INFO.map((scope) => (
            <ScopeExplainer
              key={scope.scope}
              scope={scope}
              checked={scopes.includes(scope.scope)}
              onToggle={(next) => toggleScope(scope.scope, next)}
              disabled={busy}
              idPrefix={`approve-${connection.id}`}
            />
          ))}
        </ul>
      </div>

      <div>
        <h4 className="text-sm font-semibold text-muted-foreground">
          2 · Which records?
        </h4>
        <ul className="mt-3 space-y-3">
          {BOUNDARY_CHOICES.map((choice) => (
            <li key={choice.kind} className="rounded-lg border border-border bg-card p-4">
              <div className="flex gap-3">
                <label htmlFor={`boundary-${connection.id}-${choice.kind}`} className="-m-3 flex size-11 shrink-0 cursor-pointer justify-center p-3">
                  <input
                    id={`boundary-${connection.id}-${choice.kind}`}
                    type="radio"
                    name={`boundary-${connection.id}`}
                    checked={boundaryKind === choice.kind}
                    disabled={busy}
                    onChange={() => setBoundaryKind(choice.kind)}
                    className="mt-1 h-5 w-5 shrink-0 accent-primary"
                  />
                </label>
                <div className="min-w-0">
                  <Label
                    htmlFor={`boundary-${connection.id}-${choice.kind}`}
                    className="text-sm font-semibold text-foreground"
                  >
                    {choice.label}
                  </Label>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{choice.detail}</p>
                  {choice.kind === "selected_people" && boundaryKind === "selected_people" && (
                    <Textarea
                      value={personIdText}
                      disabled={busy}
                      onChange={(event) => setPersonIdText(event.target.value)}
                      placeholder="Paste person IDs, one per line"
                      className="mt-3 min-h-24 font-mono text-xs"
                      aria-label="Person IDs this connection may use"
                    />
                  )}
                  {choice.kind === "queue_only" && boundaryKind === "queue_only" && (
                    <Textarea
                      value={queueItemText}
                      disabled={busy}
                      onChange={(event) => setQueueItemText(event.target.value)}
                      placeholder="Optional: paste Queue item IDs to narrow it further"
                      className="mt-3 min-h-20 font-mono text-xs"
                      aria-label="Queue item IDs this connection may use"
                    />
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h4 className="text-sm font-semibold text-muted-foreground">
          3 · For how long?
        </h4>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          Connections have no end date by default. An end date you pick is your choice and stays
          in place until you change or remove it. You can turn the connection off at any time.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {EXPIRY_CHOICES.map((choice) => (
            <button
              key={choice.days}
              type="button"
              disabled={busy}
              onClick={() => setExpiresInDays(choice.days)}
              aria-pressed={expiresInDays === choice.days}
              className={cn(
                "min-h-11 rounded-lg border px-4 text-sm font-medium",
                expiresInDays === choice.days
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-edge bg-card text-muted-foreground hover:border-primary/60",
              )}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <h4 className="text-sm font-semibold text-muted-foreground">
          4 · What will you call it?
        </h4>
        <Input
          value={label}
          disabled={busy}
          maxLength={80}
          onChange={(event) => setLabel(event.target.value)}
          className="mt-3 h-11 max-w-md"
          aria-label="Your name for this connection"
        />
      </div>

      <NeverLists />

      <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
        <Button
          type="button"
          disabled={busy || scopes.length === 0 || boundaryIncomplete || !label.trim()}
          onClick={() =>
            onApprove({
              label: label.trim(),
              scopes,
              boundary: {
                kind: boundaryKind,
                personIds: boundaryKind === "selected_people" ? personIds : undefined,
                queueItemIds:
                  boundaryKind === "queue_only" && queueItemIds.length ? queueItemIds : undefined,
              },
              expiresInDays,
            })
          }
          className="min-h-11 bg-primary hover:bg-primary/90 sm:w-auto"
        >
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          Approve exactly this
        </Button>
        <span className="text-sm text-muted-foreground">
          {scopes.length === 0
            ? "Tick at least one permission first."
            : boundaryIncomplete
              ? "Name at least one person for that boundary."
              : `${scopes.length} permission${scopes.length === 1 ? "" : "s"}, ${boundarySummary({
                  kind: boundaryKind,
                  personIds,
                  queueItemIds,
                }).toLowerCase()}.`}
        </span>
      </div>

      {onDeny && <details className="rounded-lg border border-border bg-muted/40 p-4">
        <summary className="disclosure cursor-pointer text-sm font-medium text-muted-foreground">
          I do not recognise this — decline it
        </summary>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Input
            value={denyReason}
            disabled={busy}
            maxLength={300}
            onChange={(event) => setDenyReason(event.target.value)}
            placeholder="Why, for your own record (optional)"
            className="h-11 sm:max-w-sm"
            aria-label="Reason for declining"
          />
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onDeny(denyReason.trim())}
            className="min-h-11 sm:w-auto"
          >
            Decline
          </Button>
        </div>
      </details>}
    </div>
  );
}

function ExpiryControls({ busy, onSave }: { busy: boolean; onSave: (days?: number) => void }) {
  const [days, setDays] = useState(0);
  return (
    <div className="mt-4 space-y-2">
      <Label>End date (optional)</Label>
      <p className="text-sm text-muted-foreground">No end date by default. A date you choose stays until you change or remove it.</p>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Connection end date" value={days} disabled={busy} onChange={(event) => setDays(Number(event.target.value))} className="min-h-11 rounded border border-edge bg-card px-3 text-sm">
          {EXPIRY_CHOICES.map((choice) => <option key={choice.days} value={choice.days}>{choice.label}</option>)}
        </select>
        <Button type="button" variant="outline" disabled={busy} onClick={() => onSave(days || undefined)} className="min-h-11">
          {days ? "Set end date" : "Remove end date"}
        </Button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------- active connection */

function ActiveConnectionControls({
  connection,
  busy,
  onReduce,
  onRevoke,
}: {
  connection: ConnectionRow;
  busy: boolean;
  onReduce: (scopes: FamilyHistoryScope[]) => void;
  onRevoke: (reason: string) => void;
}) {
  const [kept, setKept] = useState<FamilyHistoryScope[]>(connection.scopes);
  const [revokeReason, setRevokeReason] = useState("");
  const narrowed = kept.length < connection.scopes.length && kept.length > 0;

  return (
    <div className="mt-5 space-y-5">
      <div>
        <h4 className="text-sm font-semibold text-muted-foreground">
          What you approved
        </h4>
        <ul className="mt-3 space-y-3">
          {FAMILY_HISTORY_SCOPE_INFO.filter((scope) => connection.scopes.includes(scope.scope)).map(
            (scope) => (
              <ScopeExplainer
                key={scope.scope}
                scope={scope}
                checked={kept.includes(scope.scope)}
                onToggle={(next) =>
                  setKept((current) =>
                    next
                      ? [...new Set([...current, scope.scope])]
                      : current.filter((entry) => entry !== scope.scope),
                  )
                }
                disabled={busy}
                idPrefix={`narrow-${connection.id}`}
              />
            ),
          )}
        </ul>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button
            type="button"
            variant="outline"
            disabled={busy || !narrowed}
            onClick={() => onReduce(kept)}
            className="min-h-11 sm:w-auto"
          >
            Narrow to what is still ticked
          </Button>
          <span className="text-sm text-muted-foreground">
            Untick to take a permission away. Giving one back needs a fresh approval, so you always
            see the consent screen again before a connection gets more.
          </span>
        </div>
      </div>

      <div className="rounded-lg border border-destructive/50 bg-destructive-surface p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-destructive">
          <ShieldOff className="h-4 w-4" aria-hidden="true" /> Turn this connection off
        </p>
        <p className="mt-1 text-sm leading-6 text-destructive">
          This takes effect on the connection&apos;s very next request — not whenever its sign-in
          happens to run out. The moment you turn it off, the next thing that AI tries is refused.
        </p>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Input
            value={revokeReason}
            disabled={busy}
            maxLength={300}
            onChange={(event) => setRevokeReason(event.target.value)}
            placeholder="Why, for your own record (optional)"
            className="h-11 bg-card sm:max-w-sm"
            aria-label="Reason for turning this connection off"
          />
          <Button
            type="button"
            disabled={busy}
            onClick={() => onRevoke(revokeReason.trim())}
            className="min-h-11 bg-destructive hover:bg-destructive/90 sm:w-auto"
          >
            Turn it off now
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- the page */

export function AiConnectionCenter({
  initialConnections,
  initialActivity,
  initialSupersededConnections = [],
  preparing = false,
}: {
  initialConnections: ConnectionRow[];
  initialActivity: ConnectionActivityRow[];
  initialSupersededConnections?: ConnectionRow[];
  preparing?: boolean;
}) {
  const [connections, setConnections] = useState(initialConnections);
  const [supersededConnections, setSupersededConnections] = useState(initialSupersededConnections);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [allActivity, setAllActivity] = useState(false);
  const inFlight = useRef(new Set<string>());
  const [revokeRequest,setRevokeRequest]=useState<{connection:ConnectionRow;reason:string}|null>(null);
  const revokeOrigin=useRef<HTMLElement|null>(null);
  const revokeRow=useRef<HTMLElement|null>(null);
  function requestRevoke(connection:ConnectionRow,reason="") {revokeOrigin.current=document.activeElement as HTMLElement;revokeRow.current=revokeOrigin.current?.closest("[data-connection]") as HTMLElement|null;setRevokeRequest({connection,reason});}
  function editConnection(id:string,focus?:"expiry"|"permissions"|"decline") {
    const editor=document.getElementById(`connection-editor-${id}`) as HTMLDetailsElement|null;
    if(!editor)return;if(editor.tagName==="DETAILS")editor.open=true;else editor.querySelector("details")?.setAttribute("open","");if(focus==="decline"||["revoked","denied"].includes(connections.find(row=>row.id===id)?.status||""))editor.querySelector("details")?.setAttribute("open","");editor.scrollIntoView({block:"start",behavior:"smooth"});
    const control=editor.querySelector<HTMLElement>(focus==="expiry"?'[aria-label="Connection end date"]':focus==="decline"?'input[placeholder*="Why"]':focus==="permissions"?'input[id^="narrow-"]':"input,select,button");control?.focus({preventScroll:true});
  }

  const active = connections.filter((row) => row.status === "active");

  async function send(grantId: string, body: Record<string, unknown>, success: string) {
    if (inFlight.current.has(grantId)) return false;
    inFlight.current.add(grantId);
    setBusyId(grantId);
    try {
      const response = await fetch("/api/ai-connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, grantId, revision: connections.find(row => row.id === grantId)?.revision ?? 0, carriedRevision: connections.find(row => row.id === grantId)?.carriedRevision ?? 0, opId: crypto.randomUUID() }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        id?: string;
        connection?: ConnectionRow;
        connections?: ConnectionRow[];
        supersededConnections?: ConnectionRow[];
        error?: string;
        status?: ConnectionRow["status"];
        scopes?: FamilyHistoryScope[];
        removed?: boolean;
        expiresAt?: number | null;
        boundary?: ConnectionBoundary;
        scopeChoice?: "full" | "chosen";
      };
      if (!response.ok) {
        toast.error(payload.error ?? "That connection change could not be applied.");
        return false;
      }
      // An approval can create a replacement grant. Never activate the old ID,
      // including when talking to a backend predating the complete-row response.
      if (body.action === "approve" && !payload.id) {
        toast.error("Approval could not be refreshed. Reload to see the current connection.");
        return false;
      }
      toast.success(success);
      if (payload.supersededConnections) setSupersededConnections(payload.supersededConnections);
      setConnections((current) => {
        if (payload.connections) return payload.connections;
        if (payload.removed) return current.filter((row) => row.id !== grantId);
        return current.map((row) =>
          row.id === grantId
            ? payload.connection ?? {
                ...row,
                id: payload.id ?? row.id,
                ...(payload.id && payload.id !== row.id ? {
                  revokedAt: null, revokedReason: null, consentSnapshot: null,
                  lastUsedAt: null, lastToolName: null, useCount: 0,
                } : {}),
                status: payload.status ?? row.status,
                scopes: payload.scopes ?? row.scopes,
                expiresAt: payload.expiresAt === undefined ? row.expiresAt : payload.expiresAt,
                boundary: payload.boundary ?? row.boundary,
                scopeChoice: payload.scopeChoice ?? row.scopeChoice,
              }
            : row,
        );
      });
      return true;
    } catch {
      toast.error("That connection change could not be sent. Check your network and try again.");
      return false;
    } finally {
      inFlight.current.delete(grantId);
      setBusyId((current) => current === grantId ? null : current);
    }
  }

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(MANUAL_QUEUE_BRIEF);
      setCopied(true);
      toast.success("Brief copied. Fill it in from your own workspace before you paste it.");
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error("Copying failed. Select the text and copy it manually.");
    }
  }

  function renderConnectionEditor(connection:ConnectionRow) {
    const restoresFull = !connection.inheritedLimits && (connection.status === "active" || connection.status === "paused");
    const controls = <div className="space-y-3 p-3">
      {connection.inheritedLimits && <p className="text-sm text-muted-foreground">Started with the limits of your most limited AI. Restore gives this connection access back.</p>}

      {connection.limitedBy === "ai" && connection.limitedAt && <p>Narrowed by your AI on {formatDateTime(connection.limitedAt)}</p>}
      {(connection.status === "active" || connection.status === "paused") && <p data-connection-state={connection.status} className="text-sm"><span className="font-semibold text-foreground">{connection.status === "paused" ? "Paused now." : "Working now."}</span> <span className="text-muted-foreground">{connection.status === "paused" ? "It can read and change nothing. Resume turns it back on with the same limits." : "Pause stops every request until you resume. Nothing is lost."}</span></p>}
      <div className="flex flex-wrap gap-2">
        {connection.status === "active" && <Button disabled={busyId === connection.id} variant="outline" onClick={() => send(connection.id, {action:"pause"}, "Paused.")}>Pause</Button>}
        {connection.status === "paused" && <Button variant="outline" disabled={busyId === connection.id} onClick={() => requestRevoke(connection)}>Revoke…</Button>}
        {connection.status === "paused" && <Button disabled={busyId === connection.id} onClick={() => send(connection.id, {action:"resume"}, "Resumed with the same limits.")}>Resume</Button>}
        <Button disabled={busyId === connection.id} variant="outline" onClick={() => send(connection.id, {action:"restore"}, "Restored. Chosen end dates are preserved.")}>{restoresFull ? "Restore full access" : "Restore"}</Button>
      </div>
      {restoresFull ? <p className="text-sm leading-6 text-muted-foreground">Restore full access undoes any narrowing: every permission and the whole workspace come back. A pause or end date you chose stays as it is.</p>
        : connection.status === "revoked" || connection.status === "denied" ? <p className="text-sm leading-6 text-muted-foreground">Restore turns this connection back on with the access it had before.</p> : null}
      <details><summary className="disclosure">Connection history</summary><ol className="space-y-2 py-3">{connection.history?.map((entry, index) => <li key={`${entry.revision}-${index}`} className="text-sm">{formatDateTime(entry.at)} · {entry.actor === "ai" ? "by your AI" : entry.actor === "person" ? "by you" : "by the system"} · {entry.sentence}</li>)}</ol></details>
    </div>;
    return <>{controls}{renderLegacyConnectionEditor(connection)}</>;
  }
  function renderLegacyConnectionEditor(connection:ConnectionRow) {
    const snapshot=readSnapshot(connection.consentSnapshot);
    if(connection.status==="pending")return (<details id={`connection-editor-${connection.id}`} data-connection-editor={connection.id} key={connection.id} className="scroll-mt-28 rounded-lg border border-annotation/40 bg-card p-4">
                <summary className="disclosure min-h-11 cursor-pointer font-medium">Review request · {connection.label}</summary>
                <div className="flex flex-wrap items-center gap-3">
                  <PlugZap className="h-5 w-5 text-annotation" aria-hidden="true" />
                  <h3 className="text-lg font-semibold text-foreground">{connection.label}</h3>
                  <Badge className={STATUS_COPY.pending.tone}>{STATUS_COPY.pending.label}</Badge>
                </div>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  {STATUS_COPY.pending.meaning} This older connection has saved limits. Review them here; signing in again does not clear them.
                </p>
                <ClientIdentity connection={connection} />
                <p className="mt-3 text-xs text-muted-foreground">
                  First asked {formatDateTime(connection.requestedAt)}
                </p>
                <ApprovalForm
                  connection={connection}
                  busy={busyId === connection.id}
                  onApprove={(input) =>
                    send(
                      connection.id,
                      {
                        action: "approve",
                        label: input.label,
                        scopes: input.scopes,
                        boundary: input.boundary,
                        expiresInDays: input.expiresInDays || undefined,
                      },
                      "Approved. This connection now works inside exactly what you chose.",
                    )
                  }
                  onDeny={(reason) =>
                    send(
                      connection.id,
                      { action: "deny", reason: reason || undefined },
                      "Declined. It was never given any permission.",
                    )
                  }
                />
              </details>);
    if(connection.status==="active")return (<details id={`connection-editor-${connection.id}`} data-connection-editor={connection.id} key={connection.id} className="scroll-mt-28 rounded-lg border border-border bg-card p-4">
                  <summary className="disclosure min-h-11 cursor-pointer font-medium">Edit permissions and end date · {connection.label}</summary>
                  <div className="flex flex-wrap items-center gap-3">
                    <PlugZap className="h-5 w-5 text-primary" aria-hidden="true" />
                    <h3 className="text-lg font-semibold text-foreground">{connection.label}</h3>
                    <Badge className={STATUS_COPY.active.tone}>{STATUS_COPY.active.label}</Badge>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {STATUS_COPY.active.meaning}
                  </p>
                  <ClientIdentity connection={connection} />
                  <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="text-xs font-semibold text-muted-foreground">
                        Records it may reach
                      </dt>
                      <dd className="mt-1 text-foreground">{boundarySummary(connection.boundary)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold text-muted-foreground">
                        Runs out
                      </dt>
                      <dd className="mt-1 text-foreground">{connection.expiresAt == null ? "No end date" : formatDate(connection.expiresAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold text-muted-foreground">
                        Last used
                      </dt>
                      <dd className="mt-1 text-foreground">
                        {formatDateTime(connection.lastUsedAt)}
                        {connection.lastToolName ? (
                          <span className="mt-0.5 block break-all font-mono text-xs text-muted-foreground">
                            {connection.lastToolName}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold text-muted-foreground">
                        Times used
                      </dt>
                      <dd className="mt-1 text-foreground">{connection.useCount}</dd>
                    </div>
                  </dl>
                  {snapshot?.shownAt ? (
                    <p className="mt-3 text-xs leading-5 text-muted-foreground">
                      What you were shown when you approved this on{" "}
                      {formatDateTime(snapshot.shownAt)} is kept word for word, so a later change to
                      this page can never rewrite what you agreed to.
                    </p>
                  ) : null}
                  <ExpiryControls busy={busyId === connection.id} onSave={(expiresInDays) => send(connection.id, { action: "expiry", expiresInDays }, expiresInDays ? "End date saved as your choice." : "End date removed.")} />
                  <ActiveConnectionControls
                    connection={connection}
                    busy={busyId === connection.id}
                    onReduce={(scopes) =>
                      send(
                        connection.id,
                        { action: "reduce", scopes },
                        "Narrowed. The next thing this AI tries is judged against the smaller list.",
                      )
                    }
                    onRevoke={reason=>requestRevoke(connection,reason)}
                  />
                </details>);
    return (<details id={`connection-editor-${connection.id}`} data-connection-editor={connection.id} className="scroll-mt-28 p-4"><summary className="disclosure min-h-11 cursor-pointer font-medium">Review connection · {connection.label}</summary><div className="space-y-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{connection.label}</span>
                    <Badge className={STATUS_COPY[connection.status].tone}>
                      {STATUS_COPY[connection.status].label}
                    </Badge>
                  </div>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    {STATUS_COPY[connection.status].meaning}
                    {connection.revokedReason ? ` You noted: “${connection.revokedReason}”` : ""}
                  </p>
                </div>
                {(connection.status === "revoked" || connection.status === "denied") && (
                  <details className="w-full">
                    <summary className="disclosure cursor-pointer text-sm font-medium text-primary">Review and approve again</summary>
                    <p className="mt-2 text-sm text-muted-foreground">This connection stays off until you approve the choices below. Choose a new end date for this new approval.</p>
                    <ApprovalForm
                      connection={connection}
                      busy={busyId === connection.id}
                      onApprove={(input) => send(connection.id, { action: "approve", ...input, expiresInDays: input.expiresInDays || undefined }, "Approved with the choices you reviewed.")}
                    />
                  </details>
                )}
                {(connection.status === "expired" || connection.status === "paused") && <ExpiryControls busy={busyId === connection.id} onSave={(expiresInDays) => send(connection.id, { action: "expiry", expiresInDays }, "End date updated. Your scopes and record boundary are unchanged.")} />}
                <Button
                  type="button"
                  variant="outline"
                  disabled={busyId === connection.id}
                  onClick={() =>
                    send(connection.id, { action: "remove" }, "Forgotten. This connection no longer contributes to new connections’ limits.")
                  }
                  className="min-h-11 shrink-0 sm:w-auto"
                >
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" /> Forget
                </Button>
              </div></details>);
  }

  return (
    <div className="settings-connection-center space-y-4">
      {preparing && <p role="status">Preparing earlier connection limits automatically. Access stays paused until this finishes. <button type="button" className="min-h-11 underline" onClick={() => window.location.reload()}>Refresh connections</button></p>}
      {supersededConnections.length > 0 && <details><summary className="disclosure min-h-11 cursor-pointer">Superseded connection history</summary><ul className="space-y-2">{supersededConnections.map(row => <li key={row.id} className="text-sm text-muted-foreground">{row.label} · last used {formatDateTime(row.lastUsedAt)} · superseded; an earlier approval for this client</li>)}</ul></details>}
      <nav aria-label="AI settings sections" className="sticky top-14 z-20 -mx-1 flex gap-1 overflow-x-auto border-b border-border bg-background px-1">{[["connection-matrix","Connections"],["ceiling-heading","Permissions"],["activity-heading","History"],["manual-heading","Manual brief"]].map(([id,label])=><a key={id} href={`#${id}`} className="inline-flex min-h-11 shrink-0 items-center px-3 text-sm text-primary hover:bg-muted">{label}</a>)}</nav>
      <div id="connection-matrix" className="scroll-mt-28"><ConnectionMatrix connections={connections} busyId={busyId} onEdit={editConnection} onRevoke={connection=>requestRevoke(connection)} onRemove={connection=>{void send(connection.id,{action:"remove"},"Forgotten. This connection no longer contributes to new connections’ limits.");}} renderEditor={renderConnectionEditor}/></div>
      <p className="text-sm leading-6 text-muted-foreground">You or your AI can limit a connection. Only you can restore access, resume it or extend its end date. Turning it off takes effect on its very next request, not whenever its sign-in happens to run out.</p>
      <Dialog open={revokeRequest!==null} onOpenChange={open=>{if(!open)setRevokeRequest(null);}}><DialogContent onCloseAutoFocus={event=>{event.preventDefault();if(revokeOrigin.current?.isConnected)revokeOrigin.current.focus();else revokeRow.current?.focus();}}><DialogHeader><DialogTitle>Revoke {revokeRequest?.connection.label}?</DialogTitle><DialogDescription>This takes effect on its very next request. Its past research stays in your vault. Review and approve again here if you want to reconnect it later.</DialogDescription></DialogHeader><label className="text-sm">Reason for your own record (optional)<Input className="mt-2 min-h-11" maxLength={300} value={revokeRequest?.reason||""} onChange={event=>setRevokeRequest(current=>current?{...current,reason:event.target.value}:null)}/></label><DialogFooter><MatrixButton variant="outline" disabled={busyId===revokeRequest?.connection.id} onClick={()=>setRevokeRequest(null)}>Cancel</MatrixButton><MatrixButton variant="destructive" disabled={busyId===revokeRequest?.connection.id} onClick={async()=>{if(revokeRequest&&await send(revokeRequest.connection.id,{action:"revoke",reason:revokeRequest.reason.trim()||undefined},"Turned off. Its very next request is refused."))setRevokeRequest(null);}}>Revoke connection</MatrixButton></DialogFooter></DialogContent></Dialog>
      {active.length===0&&<p className="text-sm text-muted-foreground">No active AI is connected to this workspace.</p>}
      <OnlyYouTable/>
      {/* ------------------------------------------- the whole ceiling */}
      <section aria-labelledby="ceiling-heading" className="border-t border-border">
        <details>
        <summary className="disclosure flex min-h-11 cursor-pointer items-center"><h2 id="ceiling-heading" className="scroll-mt-28 font-display text-xl font-semibold text-foreground">Everything an AI can ever be given here</h2></summary>
        <div className="pb-5">
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Full access includes every current permission below and future tools. You can choose fewer
          permissions or an end date. Review, privacy, and publishing safeguards still apply.
        </p>
        <ul className="mt-4 space-y-3">
          {FAMILY_HISTORY_SCOPE_INFO.map((scope) => (
            <ScopeExplainer key={scope.scope} scope={scope} checked idPrefix="ceiling" />
          ))}
        </ul>
        <div className="mt-4">
          <NeverLists />
        </div>
        </div>
        </details>
      </section>

      {/* ------------------------------------------------------- activity */}
      <section aria-labelledby="activity-heading" className="border-t border-border">
        <details>
        <summary className="disclosure flex min-h-11 cursor-pointer items-center"><h2 id="activity-heading" className="scroll-mt-28 font-display text-xl font-semibold text-foreground">Recent activity</h2></summary>
        <div className="pb-5">
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Which tool ran and how it ended. Nothing your family records actually say is ever kept
          here — this is a log of activity, not of content.
        </p>
        {initialActivity.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">No AI has used this workspace yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[32rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    When
                  </th>
                  <th scope="col" className="py-2 pr-4 font-semibold">
                    Tool
                  </th>
                  <th scope="col" className="py-2 font-semibold">
                    Outcome
                  </th>
                </tr>
              </thead>
              <tbody>
                {(allActivity ? initialActivity : initialActivity.slice(0, 5)).map((row) => (
                  <tr key={row.id} className="border-b border-border">
                    <td className="py-2 pr-4 whitespace-nowrap text-muted-foreground">
                      {formatDateTime(row.at)}
                    </td>
                    <td className="py-2 pr-4 break-all font-mono text-xs text-foreground">
                      {row.tool ?? "—"}
                    </td>
                    <td className="py-2">
                      <Badge
                        className={cn(
                          "text-[11px]",
                          row.outcome === "ok"
                            ? "bg-primary/10 text-primary"
                            : row.outcome === "denied"
                              ? "bg-annotation/10 text-annotation"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {row.outcome === "ok"
                          ? "Worked"
                          : row.outcome === "denied"
                            ? "Refused"
                            : row.outcome === "rate_limited"
                              ? "Slowed down"
                              : "Failed"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!allActivity && initialActivity.length > 5 && <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAllActivity(true)}>Show all {initialActivity.length}</Button>}
          </div>
        )}
        </div>
        </details>
      </section>

      {/* -------------------------------------------- stale-tool recovery */}
      <section aria-labelledby="stale-heading" className="border-t border-border">
        <details>
        <summary className="disclosure flex min-h-11 cursor-pointer items-center"><h2 id="stale-heading" className="scroll-mt-28 font-display text-xl font-semibold text-foreground">If the tools look wrong</h2></summary>
        <div className="pb-5">
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          After we release a change, an assistant can hold on to the old list of tools and keep
          calling names that no longer mean anything. Nothing is broken and nothing is lost — it just
          needs to ask again.
        </p>
        <ol className="mt-4 space-y-2 text-sm leading-6 text-muted-foreground">
          <li>1. In your AI, disconnect the Assist With Family History server.</li>
          <li>2. Add it back with the same address.</li>
          <li>3. Sign in again when it asks.</li>
          <li>
            4. Ask it to list the tools it now has. The names should start with{" "}
            <code className="rounded bg-card px-1 py-0.5 font-mono text-xs">family_history_</code>.
          </li>
          <li>
            5. Check this page. If the connection shows here as approved, its permissions are
            unchanged — reconnecting does not widen anything.
          </li>
        </ol>
        <p className="mt-3 flex gap-2 text-sm leading-6 text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-annotation" aria-hidden="true" />
          If it still refuses everything, look at the status above. A connection that ran out or was
          turned off is refused on purpose. Signing in again reveals it here so you can review and approve a new
          request instead.
        </p>
        </div>
        </details>
      </section>

      {/* ---------------------------------------------- manual fallback */}
      <section aria-labelledby="manual-heading" className="border-t border-border">
        <details>
        <summary className="disclosure flex min-h-11 cursor-pointer items-center"><h2 id="manual-heading" className="scroll-mt-28 font-display text-xl font-semibold text-foreground">When an assistant cannot connect at all</h2></summary>
        <div className="pb-5">
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Plenty of assistants cannot connect to anything. You can still use one: copy this brief,
          fill it in from your own workspace, and paste it into any chat. It carries context and no
          authority — nothing you paste can reach back into your records.
        </p>
        <div className="mt-4 rounded-xl border border-border bg-card">
          <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Clock className="h-4 w-4" aria-hidden="true" /> One question, one family line
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={copyBrief}
              className="min-h-11 shrink-0 self-start sm:w-auto"
            >
              <ClipboardCopy className="mr-2 h-4 w-4" aria-hidden="true" />
              {copied ? "Copied" : "Copy the brief"}
            </Button>
          </div>
          <pre className="min-w-0 max-w-full whitespace-pre-wrap p-4 font-mono text-xs leading-6 text-foreground [overflow-wrap:anywhere]">
            <code>{MANUAL_QUEUE_BRIEF}</code>
          </pre>
        </div>
        </div>
        </details>
      </section>
    </div>
  );
}
