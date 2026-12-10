import { api } from "@/convex/_generated/api";
import { formatBytes, type AiStorage } from "@/convex/lib/usageLimits/core";
import { getAuthedConvexClient } from "@/lib/convex/server";

async function readStorage() {
  try {
    const client=await getAuthedConvexClient();
    return {storage:await client.action(api.usageLimits.ownerStorage,{}),failed:false};
  } catch { return {storage:null,failed:true}; }
}

const LEDGER_SECTION = "grid scroll-mt-24 gap-3 border-t border-border-subtle py-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8";

const finite = (value: number | undefined): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** Ledger rows for a ready storage summary; never yields NaN or undefined text. */
export function storageLedgerFigures(storage: AiStorage) {
  const used = finite(storage.usedBytes);
  const cap = finite(storage.capBytes);
  const remaining = finite(storage.remainingBytes) ?? (used !== null && cap !== null ? Math.max(cap - used, 0) : null);
  const percent = used !== null && cap ? Math.min(100, Math.round((used / cap) * 100)) : null;
  return {
    used, cap, percent,
    rows: [
      { label: "Used", value: used === null ? "Counting" : formatBytes(used) },
      { label: "Room left", value: remaining === null ? "Counting" : formatBytes(remaining) },
      { label: "Allowance", value: cap === null ? "Counting" : formatBytes(cap) },
    ],
  };
}

/** Quota ledger: tabular figures on a hairline, a token-coloured meter, and the plain storage line. */
export function StorageLedger({ storage, failed = false }: { storage: AiStorage | null; failed?: boolean }) {
  if (failed) {
    return (
      <section id="storage" aria-labelledby="storage-heading" className={LEDGER_SECTION}>
        <h2 id="storage-heading" className="font-display text-xl font-semibold text-ink">Storage</h2>
        <p className="text-sm text-pencil">Storage is temporarily unavailable.</p>
      </section>
    );
  }
  if (!storage) return null;
  const figures = storage.ready ? storageLedgerFigures(storage) : null;
  return (
    <section id="storage" aria-labelledby="storage-heading" className={LEDGER_SECTION}>
      <div>
        <h2 id="storage-heading" className="font-display text-xl font-semibold text-ink">Storage</h2>
        {figures && figures.percent !== null ? (
          <p className="figure mt-1 text-sm text-pencil"><span className="font-semibold text-ink">{figures.percent}%</span> used</p>
        ) : null}
      </div>
      <div className="min-w-0">
      <p className="text-sm text-pencil">{storage.line}</p>
      {figures ? (
        <>
          <meter
            className="mt-3 block h-2 w-full overflow-hidden rounded-full [&::-moz-meter-bar]:bg-primary [&::-webkit-meter-bar]:rounded-full [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-surface-2 [&::-webkit-meter-optimum-value]:rounded-full [&::-webkit-meter-optimum-value]:bg-primary"
            min={0}
            max={figures.cap || 1}
            value={Math.min(figures.used ?? 0, figures.cap ?? 0)}
            aria-label={storage.line}
          />
          <dl className="mt-3 grid grid-cols-3 divide-x divide-border-subtle border-y border-border-subtle">
            {figures.rows.map(row => (
              <div key={row.label} className="min-w-0 px-3 py-2 first:pl-0">
                <dt className="text-xs text-pencil">{row.label}</dt>
                <dd className="figure truncate text-sm font-semibold text-ink">{row.value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      </div>
    </section>
  );
}

export async function StorageMeter() {
  const {storage,failed}=await readStorage();
  return <StorageLedger storage={storage} failed={failed}/>;
}
