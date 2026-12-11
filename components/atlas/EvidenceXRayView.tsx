"use client";

import { statusLabel } from "@/components/records/WorkspaceSection";

import { ConfidenceBadge } from "@/components/vault/ConfidenceBadge";
import { useMemo, useState } from "react";
import { buildEvidenceXRay } from "@/lib/atlas/research";
import { lifespanLabel, personName } from "@/lib/atlas/graph";
import type { AtlasClaim } from "@/lib/atlas/types";
import { type AtlasViewProps } from "./AtlasParts";

const STATUS_TONE: Record<AtlasClaim["status"], string> = {
  accepted: "border-evidence/40 bg-evidence-surface text-evidence",
  ai_accepted: "border-evidence/40 bg-evidence-surface text-evidence",
  candidate: "border-accent/50 bg-annotation-surface text-annotation",
  conflict: "border-destructive/50 bg-destructive-surface text-destructive",
  rejected: "border-border bg-muted text-muted-foreground line-through",
};
const STATUS_LABEL: Record<AtlasClaim["status"], string> = { accepted: "Accepted", ai_accepted: "Accepted by AI", candidate: "Candidate", conflict: "Conflict", rejected: "Rejected" };

function StatusBadge({ status }: { status: AtlasClaim["status"] }) {
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>;
}

export function EvidenceXRayView({ snapshot, selectedId, initialSourceId = null, onSourceChange, onSelect }: AtlasViewProps) {
  const [uncontrolledSourceId, setUncontrolledSourceId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const activeSourceId = onSourceChange ? initialSourceId : uncontrolledSourceId ?? initialSourceId;
  const xray = useMemo(() => buildEvidenceXRay(snapshot, activeSourceId), [snapshot, activeSourceId]);
  const missingRequestedSource = Boolean(
    activeSourceId && !xray.sources.some((row) => row.source.id === activeSourceId),
  );
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (needle ? xray.sources.filter((row) => row.source.title.toLowerCase().includes(needle)) : xray.sources).slice(0, 200);
  }, [xray.sources, filter]);
  const selected = xray.selected;

  if (!xray.sources.length) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
        {missingRequestedSource && (
          <p role="status" className="mb-2 text-annotation">
            The linked source is not in this loaded Atlas snapshot{snapshot.limits.sources.capped ? " (sources hit the Atlas snapshot cap)" : ""}.
          </p>
        )}
        {snapshot.limits.sources.capped ? (
          <p role="status">
            No sources are loaded in this snapshot because the sources table hit the Atlas read or size cap. Open Sources or People to inspect every record.
          </p>
        ) : xray.evidenceIncomplete ? (
          <p role="status">
            No sources are recorded yet. Other Atlas tables hit the read or size cap, so some linked people, events or claims may be omitted from this snapshot.
          </p>
        ) : (
          <p>No sources are recorded yet. Sources you attach to people or events appear here with every claim they support.</p>
        )}
      </div>
    );
  }
  return (
    <section aria-labelledby="xray-heading" className="grid gap-3">
      <header>
        <h2 id="xray-heading" className="font-display text-2xl font-semibold text-foreground">Evidence X-Ray</h2>
        <p className="text-sm text-muted-foreground">Every person, citation and competing claim linked to one record. Sources with open conflicts rise to the top.</p>
        {missingRequestedSource && selected && (
          <p role="status" className="mt-1 text-xs text-annotation">
            The linked source is not in this loaded Atlas snapshot{snapshot.limits.sources.capped ? " (sources hit the Atlas snapshot cap)" : ""}. Showing {selected.source.title} instead.
          </p>
        )}
        {xray.evidenceIncomplete && (
          <p role="status" className="mt-1 text-xs text-annotation">
            Evidence in this snapshot hit the Atlas read cap, so some citations, links or claims may be omitted here.
          </p>
        )}
      </header>
      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className="grid content-start gap-2">
          <label htmlFor="xray-filter" className="sr-only">Filter sources</label>
          <input id="xray-filter" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={`Filter ${xray.sources.length} sources`} className="min-h-11 rounded-lg border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary" />
          <ul className="grid max-h-[60vh] gap-1 overflow-auto rounded-lg border border-border bg-card p-1">
            {visible.map((row) => {
              const active = row.source.id === selected?.source.id;
              return (
                <li key={row.source.id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => {
                      if (onSourceChange) onSourceChange(row.source.id);
                      else setUncontrolledSourceId(row.source.id);
                    }}
                    className={`grid min-h-11 w-full gap-0.5 rounded-md px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-primary ${active ? "bg-secondary" : "hover:bg-muted"}`}
                  >
                    <span className="line-clamp-2 text-sm font-medium text-foreground">{row.source.title}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {statusLabel(row.source.type)} · {row.personCount} people · {row.claimCount} claims{row.conflictCount ? ` · ${row.conflictCount} conflict` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {xray.sources.length > visible.length && <p className="text-xs text-muted-foreground">Showing {visible.length} of {xray.sources.length}; filter to narrow.</p>}
        </div>
        {selected && (
          <div className="grid content-start gap-3">
            <div className="folio-tray p-4">
              <p className="font-mono text-[11px] text-muted-foreground">{statusLabel(selected.source.type)}{selected.source.recordDate ? ` · ${selected.source.recordDate}` : ""}{selected.source.repository ? ` · ${selected.source.repository}` : ""}</p>
              <h3 className="font-display text-2xl font-semibold text-foreground">{selected.source.title}</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {(Object.keys(selected.claimsByStatus) as AtlasClaim["status"][]).map((status) => (
                  <span key={status} className="inline-flex items-center gap-1.5 text-sm"><StatusBadge status={status} /><span className="font-mono text-xs tabular-nums text-foreground">{selected.claimsByStatus[status]}</span></span>
                ))}
              </div>
            </div>
            {selected.competing.length > 0 && (
              <div className="rounded-lg border border-destructive/40 bg-card p-4">
                <h4 className="font-display text-xl font-semibold text-foreground">Competing claims</h4>
                <ul className="mt-2 grid gap-3">
                  {selected.competing.map((group) => (
                    <li key={`${group.personId}-${group.factType}`}>
                      <button type="button" onClick={() => onSelect(group.personId)} className="min-h-11 text-left text-sm font-medium text-foreground hover:underline">{group.personName} · {group.factType.replaceAll("_", " ")}</button>
                      <ul className="mt-1 grid gap-1">
                        {group.claims.map((claim) => (
                          <li key={claim.id} className={`flex flex-wrap items-center gap-2 rounded-md border px-2 py-1 text-sm ${claim.sourceId === selected.source.id ? "border-primary/50" : "border-border"}`}>
                            <StatusBadge status={claim.status} />
                            <span className="text-foreground">{claim.value}{claim.place ? ` · ${claim.place}` : ""}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">{claim.sourceTitle}</span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="rounded-lg border border-border bg-card p-4">
              <h4 className="font-display text-xl font-semibold text-foreground">People in this record <span className="font-mono text-sm font-normal text-muted-foreground">{selected.people.length}</span></h4>
              {selected.people.length === 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">No one is linked through claims or citations yet.</p>
              ) : (
                <ul className="mt-2 grid gap-2">
                  {selected.people.map(({ person, claims }) => (
                    <li key={person.id} className={`rounded-md border p-2 ${person.id === selectedId ? "border-primary" : "border-border"}`}>
                      <button type="button" onClick={() => onSelect(person.id)} className="min-h-11 text-left text-sm font-medium text-foreground hover:underline">{personName(person)} <span className="font-mono text-xs font-normal text-muted-foreground">{lifespanLabel(person)}</span></button>
                      {claims.length > 0 ? (
                        <div className="overflow-x-auto">
                          <table className="mt-1 w-full min-w-[420px] text-sm">
                            <thead><tr className="text-left text-xs text-muted-foreground"><th scope="col" className="font-medium">Claim</th><th scope="col" className="font-medium">Value</th><th scope="col" className="font-medium">Confidence</th><th scope="col" className="font-medium">Status</th></tr></thead>
                            <tbody>
                              {claims.map((claim) => (
                                <tr key={claim.id} className="border-t border-border/70">
                                  <td className="py-1 pr-2 text-muted-foreground">{claim.label}</td>
                                  <td className="py-1 pr-2 text-foreground">{claim.value}{claim.date && claim.date !== claim.value ? ` · ${claim.date}` : ""}{claim.place ? ` · ${claim.place}` : ""}</td>
                                  <td className="py-1 pr-2 font-mono text-xs text-muted-foreground"><ConfidenceBadge {...claim}/></td>
                                  <td className="py-1"><StatusBadge status={claim.status} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">Linked through a citation, no extracted claims.</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg border border-border bg-card p-4">
              <h4 className="font-display text-xl font-semibold text-foreground">Citations <span className="font-mono text-sm font-normal text-muted-foreground">{selected.citations.length}</span></h4>
              <ul className="mt-2 grid gap-2 text-sm">
                {selected.citations.map(({ citation, targets }) => (
                  <li key={citation.id} className="rounded-md border border-border p-2">
                    <p className="text-foreground">{citation.page ?? "No page reference"} <span className="font-mono text-[11px] text-muted-foreground">· <ConfidenceBadge {...citation}/> · {citation.isEvidence ? "evidence" : "conclusion"}{citation.conflictsWith.length ? ` · conflicts with ${citation.conflictsWith.length}` : ""}</span></p>
                    <p className="text-xs text-muted-foreground">Supports: {targets.length ? targets.map((target) => target.label).join("; ") : "nothing linked yet"}</p>
                  </li>
                ))}
                {selected.citations.length === 0 && <li className="text-muted-foreground">No citations on this source.</li>}
              </ul>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
