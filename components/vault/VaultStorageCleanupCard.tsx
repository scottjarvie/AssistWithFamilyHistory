"use client";

import { useId, useState, useTransition } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CleanupPreview, CleanupStep } from "@/convex/storageCleanup";
import { formatBytes } from "@/convex/lib/usageLimits/core";

type Tasks = { dropLarge: boolean; convertWebp: boolean; dedupeDuplicates: boolean };
type Props = {
  preview: () => Promise<CleanupPreview>;
  runStep: (tasks: Tasks, cursor: string | null) => Promise<CleanupStep>;
};
const initialTasks = { dropLarge: true, convertWebp: true, dedupeDuplicates: true };
const countLabel = (count: number, label: string) => `${count.toLocaleString("en-US")} ${label}${count === 1 ? "" : "s"}`;

export function CleanupBreakdown({ plan, tasks, onChange, disabled }: {
  plan: CleanupPreview; tasks: Tasks; onChange: (task: keyof Tasks, checked: boolean) => void; disabled: boolean;
}) {
  const options = [
    { key: "dropLarge", label: "Remove unused large viewing copies",
      size: plan.unusedLargeCopies.bytes, detail: `${plan.unusedLargeCopies.count} ${plan.unusedLargeCopies.count === 1 ? "copy" : "copies"}` },
    { key: "convertWebp", label: "Convert older viewing copies to WebP",
      size: plan.legacyJpegCopies.estimatedSavingsBytes,
      detail: `${plan.legacyJpegCopies.count} older copies · ${formatBytes(plan.legacyJpegCopies.currentBytes)} currently` },
    { key: "dedupeDuplicates", label: "Link byte-identical duplicates",
      size: plan.duplicateBlobs.reclaimableBytes,
      detail: `${countLabel(plan.duplicateBlobs.duplicateRowCount, "file")} in ${countLabel(plan.duplicateBlobs.uniqueGroups, "group")}` },
  ] as const;
  const estimate = options.reduce((sum, option) => sum + (tasks[option.key] ? option.size : 0), 0);
  return (
    <fieldset className="min-w-0 space-y-1" disabled={disabled}>
      <legend className="sr-only">Cleanup tasks</legend>
      {options.map(({ key, label, size, detail }) => (
        <label key={key} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2">
          <input type="checkbox" checked={tasks[key]} onChange={event => onChange(key, event.target.checked)}
            className="size-4 shrink-0 accent-primary" />
          <span className="min-w-0 grow text-sm">
            <span className="block font-medium">{label}</span>
            <span className="block text-xs tabular-nums text-muted-foreground">{detail}</span>
          </span>
          <span className="shrink-0 text-sm font-medium tabular-nums">{formatBytes(size)}</span>
        </label>
      ))}
      <p className="pt-2 text-sm font-medium tabular-nums">Estimated savings {formatBytes(estimate)}</p>
    </fieldset>
  );
}

export function VaultStorageCleanupCard({ preview, runStep }: Props) {
  const heading = useId();
  const [plan, setPlan] = useState<CleanupPreview | null>(null);
  const [tasks, setTasks] = useState<Tasks>(initialTasks);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  function requestPreview() {
    setError("");
    setProgress("");
    start(async () => {
      try { setPlan(await preview()); }
      catch { setError("Could not preview cleanup. Try again."); }
    });
  }

  function run() {
    setError("");
    setProgress("Cleanup is starting…");
    start(async () => {
      let cursor: string | null = null;
      let reclaimed = 0, changed = 0, skipped = 0, pending = 0, processed = 0;
      let b2Unavailable = false, preparing = false;
      try {
        do {
          const step: CleanupStep = await runStep(tasks, cursor);
          reclaimed += step.reclaimed.totalBytes;
          changed += step.counts.largeDropped + step.counts.webpConverted + step.counts.duplicatesLinked;
          skipped += step.skipped;
          pending += step.pendingDeletions;
          processed += step.processed;
          b2Unavailable ||= step.b2Unavailable;
          preparing ||= step.referencesPreparing;
          cursor = step.nextCursor;
          if (step.hasMore) setProgress(`Cleanup in progress · ${countLabel(processed, "file check")} · ${formatBytes(reclaimed)} reclaimed so far.`);
        } while (cursor);
        setPlan(null);
        setProgress([
          reclaimed >= 0 ? `Cleanup finished. ${formatBytes(reclaimed)} reclaimed.` :
            `Cleanup finished. Storage grew by ${formatBytes(-reclaimed)} after conversion.`,
          Math.abs(reclaimed) >= 1_000 ? `${Math.abs(reclaimed).toLocaleString("en-US")} bytes total.` : "",
          `${countLabel(changed, "file update")}.`,
          b2Unavailable ? "Private file storage was unavailable." : "",
          preparing ? "Some file references are still being prepared." : "",
          skipped ? `${countLabel(skipped, "file")} could not be processed.` : "",
          pending ? `${countLabel(pending, "storage removal")} pending.` : "",
        ].filter(Boolean).join(" "));
      } catch {
        setError(`Cleanup was interrupted. ${formatBytes(reclaimed)} reclaimed so far. Preview again to continue.`);
        setProgress("");
        setPlan(null);
      }
    });
  }

  return (
    <Card aria-labelledby={heading} className="min-w-0">
      <CardHeader>
        <CardTitle id={heading}>Vault storage cleanup</CardTitle>
        <CardDescription>Reclaim space from viewing copies and redundant copies of identical files.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0 space-y-4" aria-busy={busy}>
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-emerald-800 dark:text-emerald-300">
          <ShieldCheck size={18} className="shrink-0" aria-hidden="true" />
          0 originals will be deleted
        </p>
        {plan && <CleanupBreakdown plan={plan} tasks={tasks} disabled={busy}
          onChange={(task, checked) => setTasks(current => ({ ...current, [task]: checked }))} />}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={requestPreview}>Preview cleanup</Button>
          {plan && <Button type="button" className="min-h-11" disabled={busy || !Object.values(tasks).some(Boolean)} onClick={run}>Run cleanup</Button>}
        </div>
        {progress && <p role="status" className="break-words text-sm tabular-nums">{progress}</p>}
        {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
