"use client";

import { useState, useTransition, type ReactNode } from "react";
import { PersonStorageTable } from "@/components/vault/PersonStorageTable";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatBytes } from "@/convex/lib/usageLimits/core";
import type { PersonStorageStats } from "@/convex/yourData";
import type { FleetStorage, PoolingSavings, StorageBreakdown } from "@/lib/admin/storageBreakdown";

type Props = {
  initial: FleetStorage | null;
  owner: PersonStorageStats | null;
  ownerTools?: ReactNode;
  loadOwner: (sort: "largest" | "files", cursor: string | null) => Promise<PersonStorageStats>;
  loadAccounts: (cursor: number, snapshotAt: number) => Promise<FleetStorage>;
};

const bytes = (size: number) => formatBytes(Math.round(size));
const number = (count: number) => count.toLocaleString("en-US");
const composition = [
  ["originalBytes", "Vault originals", "bg-chart-1"],
  ["viewingCopyBytes", "Viewing copies", "bg-chart-2"],
  ["convexBytes", "Legacy files", "bg-chart-3"],
  ["replacedHistoryBytes", "Replacement history", "bg-chart-4"],
] as const;

function StorageMetrics({ totals, peopleReady }: { totals: StorageBreakdown & Partial<PoolingSavings>; peopleReady: boolean }) {
  const stored = composition.reduce((sum, [key]) => sum + totals[key], 0);
  const savings = [
    ["External originals", totals.externalOriginalSavedBytes, `${number(totals.externalOriginalCount)} originals kept at the source`],
    ["Deduplication savings", totals.dedupeSavedBytes, "Stored bytes avoided by reusing files"],
    ...(totals.pooledSavedBytes === undefined ? [] : [
      ["Cross-user pooling savings", totals.pooledSavedBytes, `${number(totals.pooledBlobCount ?? 0)} blobs shared across vaults`] as const,
    ]),
  ] as const;
  const distribution = [
    ["People with files", number(totals.peopleWithMedia)],
    ["Average allocated", bytes(totals.avgAllocatedBytesPerPerson)],
    ["95th percentile", bytes(totals.p95AllocatedBytesPerPerson)],
    ["Largest allocation", bytes(totals.maxAllocatedBytesPerPerson)],
  ] as const;
  return (
    <div className="space-y-4 tabular-nums">
      <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full bg-muted">
        {stored > 0 && composition.map(([key, , color]) => <span key={key} className={color} style={{ width: `${totals[key] / stored * 100}%` }} />)}
      </div>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {composition.map(([key, label, color]) => (
          <div key={key}>
            <dt className="flex items-baseline gap-2 text-sm text-muted-foreground"><span className={`size-2 shrink-0 rounded-full ${color}`} />{label}</dt>
            <dd className="text-lg font-semibold">{bytes(totals[key])}</dd>
          </div>
        ))}
      </dl>
      <dl className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
        {savings.map(([label, amount, description]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold">{bytes(amount)}</dd>
            <dd className="text-xs text-muted-foreground">{description}</dd>
          </div>
        ))}
      </dl>
      {peopleReady && (
        <dl className="grid grid-cols-2 gap-3 border-t border-border pt-4 md:grid-cols-4">
          {distribution.map(([label, amount]) => (
            <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-semibold">{amount}</dd></div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function AdminPersonStoragePanel({ initial, owner, ownerTools, loadOwner, loadAccounts }: Props) {
  const [accounts, setAccounts] = useState(initial?.accounts ?? []);
  const [cursor, setCursor] = useState(initial?.nextCursor ?? null);
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();

  function nextAccounts() {
    if (cursor === null || initial?.generatedAt == null) return;
    const snapshotAt = initial.generatedAt;
    setError(false);
    start(async () => {
      try {
        const next = await loadAccounts(cursor, snapshotAt);
        if (next.generatedAt !== snapshotAt) throw new Error("Snapshot expired");
        setAccounts(current => [...current, ...next.accounts]);
        setCursor(next.nextCursor);
      } catch {
        setError(true);
      }
    });
  }

  return (
    <div className="min-w-0 space-y-6">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Fleet storage breakdown</CardTitle>
          <CardDescription>Stored bytes, savings, and the split of shared files across people.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {initial?.generatedAt == null ? <p className="text-sm text-muted-foreground">Waiting for the first storage rollup.</p> : (
            <>
              <StorageMetrics totals={initial.fleet} peopleReady={initial.peopleReady} />
              {!initial.peopleReady && <p className="text-sm text-muted-foreground">Counting per-person storage across existing vaults.</p>}
              {initial.peopleReady && !!initial.topPeople.length && (
                <section aria-label="Largest storage allocations" className="space-y-2 border-t border-border pt-4">
                  <h3 className="font-semibold">Largest storage allocations</h3>
                  <ul className="divide-y divide-border">
                    {initial.topPeople.map((person, index) => (
                      <li key={`${person.accountLabel}:${person.personLabel}:${index}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3 text-sm tabular-nums">
                        <span className="font-medium">{person.personLabel} <span className="font-normal text-muted-foreground">· {person.accountLabel}</span></span>
                        <span className="font-semibold">{bytes(person.allocatedBytes)}</span>
                        <span className="col-span-2 text-xs text-muted-foreground">
                          {number(person.fileCount)} files · {number(person.sharedFileCount)} shared · {number(person.externalOriginalCount)} external · {bytes(person.originalBytes)} originals · {bytes(person.viewingCopyBytes)} copies
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!!accounts.length && (
                <details className="border-t border-border pt-2">
                  <summary className="min-h-11 cursor-pointer py-3 font-semibold">Storage by account ({number(initial.totalAccounts)})</summary>
                  <div className="divide-y divide-border">
                    {accounts.map((account, index) => (
                      <details key={`${account.accountLabel}:${index}`}>
                        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium tabular-nums">
                          {account.accountLabel} · {bytes(composition.reduce((sum, [key]) => sum + account[key], 0))}
                        </summary>
                        <div className="pb-4"><StorageMetrics totals={account} peopleReady={initial.peopleReady} /></div>
                      </details>
                    ))}
                  </div>
                  {error && <p role="alert" className="py-2 text-sm text-destructive">Could not load accounts. Try again or reload the page.</p>}
                  {cursor !== null && <Button variant="outline" className="mt-3 min-h-11" disabled={pending} onClick={nextAccounts}>{pending ? "Loading…" : "Load more accounts"}</Button>}
                </details>
              )}
            </>
          )}
        </CardContent>
      </Card>
      <PersonStorageTable key={JSON.stringify(owner?.summary)} initial={owner} load={loadOwner} title="Your vault — per-person breakdown" />
      {ownerTools}
    </div>
  );
}
