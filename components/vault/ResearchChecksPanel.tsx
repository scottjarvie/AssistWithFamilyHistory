"use client";

import { startTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TrustMark, UtcDate, type TrustStatus } from "@/components/design";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type CheckRecord = {
  checkKey: string;
  status: "missing" | "in_progress" | "complete" | "not_applicable" | "needs_review";
  applicability: "required" | "recommended" | "not_applicable" | "unknown";
  completionSource?: string;
  confidence?: number;
  summary?: string;
  notes?: string;
  lastReviewedAt?: number;
};

export function ResearchChecksPanel({
  personIdentifier,
  checks,
}: {
  personIdentifier: string;
  checks: CheckRecord[];
}) {
  const router = useRouter();
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { status: CheckRecord["status"]; notes: string }>>(
    () =>
      Object.fromEntries(
        checks.map((check) => [
          check.checkKey,
          {
            status: check.status,
            notes: check.notes || "",
          },
        ])
      )
  );

  function updateDraft(checkKey: string, next: Partial<{ status: CheckRecord["status"]; notes: string }>) {
    setDrafts((current) => ({
      ...current,
      [checkKey]: {
        ...current[checkKey],
        ...next,
      },
    }));
  }

  async function saveCheck(check: CheckRecord) {
    const draft = drafts[check.checkKey];
    setSavingKey(check.checkKey);
    try {
      const response = await fetch("/api/operations/checks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personIdentifier,
          checkKey: check.checkKey,
          status: draft.status,
          applicability: check.applicability,
          notes: draft.notes,
          completionSource: "user",
          summary: check.summary,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(payload?.error || "Could not save research check");
        return;
      }
      toast.success(`Saved ${check.checkKey.replace(/_/g, " ")}`);
      router.refresh();
    } finally {
      setSavingKey(null);
    }
  }

  async function createTask() {
    if (!taskTitle.trim()) {
      toast.error("Add a task title first");
      return;
    }

    const response = await fetch("/api/operations/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        personIdentifier,
        title: taskTitle,
        description: taskDescription,
        priority: "medium",
      }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      toast.error(payload?.error || "Could not create task");
      return;
    }

    setTaskTitle("");
    setTaskDescription("");
    toast.success("Research task created");
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <ul aria-label="Research checks" className="divide-y divide-border-subtle border-y border-border-subtle">
        {checks.map((check) => {
          const draft = drafts[check.checkKey];
          const stale = isStaleCheck(check);
          const label = check.checkKey.replace(/_/g, " ");
          const trust = checkTrust(check.status);
          const confidence = typeof check.confidence === "number" && Number.isFinite(check.confidence) ? Math.round(check.confidence * 100) : null;
          return (
            <li key={check.checkKey} className="grid min-w-0 gap-3 py-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.15fr)_minmax(0,1fr)_auto] lg:items-start">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {trust ? <TrustMark status={trust} label={`${label}: ${CHECK_STATUS_LABELS[check.status]}`} /> : null}
                  <h3 className="font-sans text-base font-semibold capitalize text-foreground">{label}</h3>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  <span className="capitalize">{check.applicability.replace(/_/g, " ")}</span>{check.summary ? ` · ${check.summary}` : ""}
                </p>
                <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
                  <span>Source: {formatCompletionSource(check.completionSource)}</span>
                  <span>Reviewed: {check.lastReviewedAt ? <UtcDate value={check.lastReviewedAt} /> : "not recorded"}</span>
                  {confidence !== null ? <span>Confidence: {confidence}%</span> : null}
                  {stale ? <span className="border-l-2 border-pencil-stroke pl-1.5 text-pencil">Stale review</span> : null}
                </p>
              </div>
              <div
                role="radiogroup"
                aria-label={`Status for ${label}`}
                data-check-status-pills={check.checkKey}
                className="flex flex-wrap gap-1.5"
              >
                {CHECK_STATUS_OPTIONS.map((option, index) => {
                  const selected = draft.status === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      data-status-pill={option.value}
                      onClick={() => updateDraft(check.checkKey, { status: option.value })}
                      onKeyDown={(event) => {
                        let nextIndex: number | null = null;
                        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                          nextIndex = (index + 1) % CHECK_STATUS_OPTIONS.length;
                        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                          nextIndex = (index - 1 + CHECK_STATUS_OPTIONS.length) % CHECK_STATUS_OPTIONS.length;
                        } else if (event.key === "Home") {
                          nextIndex = 0;
                        } else if (event.key === "End") {
                          nextIndex = CHECK_STATUS_OPTIONS.length - 1;
                        }
                        if (nextIndex === null) return;
                        event.preventDefault();
                        const nextOption = CHECK_STATUS_OPTIONS[nextIndex];
                        updateDraft(check.checkKey, { status: nextOption.value });
                        const group = event.currentTarget.parentElement;
                        const nextButton = group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex];
                        nextButton?.focus();
                      }}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:pointer-fine:min-h-8",
                        selected
                          ? option.activeClass
                          : "border-edge/70 bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          selected ? option.dotClass : "bg-current opacity-40",
                        )}
                      />
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
              <Textarea
                aria-label={`Notes for ${label}`}
                value={draft.notes}
                onChange={(event) =>
                  updateDraft(check.checkKey, {
                    notes: event.target.value,
                  })
                }
                placeholder="Add notes for this check"
                className="min-h-24"
              />
              <Button
                className="min-h-11"
                aria-label={`Save ${label}`}
                onClick={() => startTransition(() => void saveCheck(check))}
                disabled={savingKey === check.checkKey}
              >
                Save
              </Button>
            </li>
          );
        })}
      </ul>

      <section aria-labelledby="new-research-task" className="border-b border-border-subtle pb-5">
        <h3 id="new-research-task" className="font-display text-lg font-semibold text-foreground">Add a follow-up task</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-start">
          <input
            aria-label="Task title"
            value={taskTitle}
            onChange={(event) => setTaskTitle(event.target.value)}
            placeholder="Create a follow-up research task"
            className="h-11 min-w-0 rounded-md border border-edge bg-card px-3 text-base text-foreground md:pointer-fine:text-sm"
          />
          <Textarea
            aria-label="Task description"
            value={taskDescription}
            onChange={(event) => setTaskDescription(event.target.value)}
            placeholder="Short description for the task"
            className="min-h-24 bg-card"
          />
          <Button className="min-h-11" onClick={() => void createTask()}>
            Add Task
          </Button>
        </div>
      </section>
    </div>
  );
}

const CHECK_STATUS_OPTIONS: ReadonlyArray<{
  value: CheckRecord["status"];
  label: string;
  activeClass: string;
  dotClass: string;
}> = [
  {
    value: "complete",
    label: "Complete",
    activeClass: "border-evidence bg-evidence-surface text-evidence font-semibold",
    dotClass: "bg-evidence",
  },
  {
    value: "in_progress",
    label: "In progress",
    activeClass: "border-primary bg-secondary text-primary font-semibold",
    dotClass: "bg-primary",
  },
  {
    value: "needs_review",
    label: "Needs review",
    activeClass: "border-dashed border-annotation bg-annotation-surface text-annotation font-semibold",
    dotClass: "bg-annotation",
  },
  {
    value: "missing",
    label: "Missing",
    activeClass: "border-dashed border-pencil-stroke bg-muted text-foreground font-semibold",
    dotClass: "bg-pencil",
  },
  {
    value: "not_applicable",
    label: "Not applicable",
    activeClass: "border-border-strong bg-muted text-muted-foreground font-semibold",
    dotClass: "bg-muted-foreground",
  },
];

const CHECK_STATUS_LABELS: Record<CheckRecord["status"], string> = {
  missing: "missing",
  in_progress: "in progress",
  complete: "complete",
  not_applicable: "not applicable",
  needs_review: "needs review",
};

/** Complete checks read as sourced ink; open ones stay pencilled in. Not-applicable checks carry no mark. */
function checkTrust(status: CheckRecord["status"]): TrustStatus | null {
  if (status === "not_applicable") return null;
  return status === "complete" ? "sourced" : "unsourced";
}

function isStaleCheck(check: CheckRecord) {
  if (!check.lastReviewedAt) return false;
  if (check.status === "missing" || check.status === "needs_review") return false;
  return check.lastReviewedAt < Date.now() - 1000 * 60 * 60 * 24 * 45;
}

function formatCompletionSource(source: CheckRecord["completionSource"]) {
  return source ? source.replace(/_/g, " ") : "inferred";
}
