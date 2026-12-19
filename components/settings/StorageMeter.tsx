import { api } from "@/convex/_generated/api";
import { formatBytes, type AiStorage } from "@/convex/lib/usageLimits/core";
import { ADMIN_UNBOUNDED_BYTES } from "@/convex/lib/usageLimits/proGates";
import { getAuthedConvexClient } from "@/lib/convex/server";

async function readStorage() {
  try {
    const client=await getAuthedConvexClient();
    return {storage:await client.action(api.usageLimits.ownerStorage,{}),failed:false};
  } catch { return {storage:null,failed:true}; }
}

const LEDGER_SECTION = "grid scroll-mt-24 gap-3 border-t border-border-subtle py-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8";

const finite = (value: number | undefined): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/**
 * Display-only: the server's exact "no cap" sentinel (ADMIN_UNBOUNDED_BYTES,
 * Number.MAX_SAFE_INTEGER) is shown as "no limit" instead of a meaningless
 * 9007199 GB figure. Any other finite allowance, however large, stays measured.
 */
export const NO_LIMIT_BYTES = ADMIN_UNBOUNDED_BYTES;

/**
 * Ledger figures for a storage summary; never yields NaN or undefined text.
 * `state` is honest about what is known: "counting" while usage is unknown,
 * "no-allowance" when there is no positive allowance to measure against, and
 * "measured" only when a determinate meter is truthful.
 */
export function storageLedgerFigures(storage: AiStorage) {
  const used = storage.ready ? finite(storage.usedBytes) : null;
  const rawCap = storage.ready ? finite(storage.capBytes) : null;
  const cap = rawCap !== null && rawCap > 0 ? rawCap : null;
  const state: "counting" | "no-allowance" | "unlimited" | "measured" = used === null ? "counting" : cap === null ? "no-allowance" : cap === NO_LIMIT_BYTES ? "unlimited" : "measured";
  const remaining = state === "measured" ? finite(storage.remainingBytes) ?? Math.max(cap! - used!, 0) : null;
  const percent = state === "measured" ? Math.min(100, Math.round((used! / cap!) * 100)) : null;
  const unknown = state === "counting" ? "Counting" : state === "unlimited" ? "No limit" : "Unavailable";
  return {
    state, used, cap, percent,
    rows: [
      { label: "Used", value: used === null ? "Counting" : formatBytes(used) },
      { label: "Room left", value: remaining === null ? unknown : formatBytes(remaining) },
      { label: "Allowance", value: state === "unlimited" ? "No limit" : cap !== null ? formatBytes(cap) : rawCap === 0 ? "None" : unknown },
    ],
  };
}

const TRACK = "mt-3 block h-2 w-full overflow-hidden rounded-full bg-surface-2";

/** Quota ledger: tabular figures on a hairline, a token-coloured meter only when usage and allowance are both known, and the plain storage line. */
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
  const figures = storageLedgerFigures(storage);
  return (
    <section id="storage" aria-labelledby="storage-heading" className={LEDGER_SECTION}>
      <div>
        <h2 id="storage-heading" className="font-display text-xl font-semibold text-ink">Storage</h2>
        {figures.percent !== null ? (
          <p className="figure mt-1 text-sm text-pencil"><span className="font-semibold text-ink">{figures.percent}%</span> used</p>
        ) : null}
      </div>
      <div className="min-w-0">
      {figures.state === "unlimited" ? (
        <div data-storage-state="unlimited">
          <p className="text-sm text-ink"><span className="figure font-semibold">{formatBytes(figures.used!)}</span> stored · no limit on this account</p>
          <p className="mt-1 text-sm leading-6 text-pencil">This account has no storage cap, so there is no meter to fill and nothing runs out.</p>
        </div>
      ) : <p className="text-sm text-pencil">{storage.line}</p>}
      {figures.state === "unlimited" ? null : figures.state === "measured" ? (
        <meter
          className="mt-3 block h-2 w-full overflow-hidden rounded-full [&::-moz-meter-bar]:bg-primary [&::-webkit-meter-bar]:rounded-full [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-surface-2 [&::-webkit-meter-optimum-value]:rounded-full [&::-webkit-meter-optimum-value]:bg-primary"
          min={0}
          max={figures.cap!}
          value={Math.min(figures.used!, figures.cap!)}
          aria-label={storage.line}
        />
      ) : figures.state === "counting" ? (
        <div role="status" data-storage-state="counting" className={TRACK}>
          <span className="sr-only">Storage use is still being counted.</span>
        </div>
      ) : (
        <p role="status" data-storage-state="no-allowance" className="mt-3 text-sm text-pencil">No storage allowance is configured, so there is nothing to measure use against yet.</p>
      )}
      {storage.ready && figures.state !== "unlimited" ? (
        <dl className="mt-3 grid grid-cols-3 divide-x divide-border-subtle">
          {figures.rows.map(row => (
            <div key={row.label} className="min-w-0 px-3 py-2 first:pl-0">
              <dt className="text-xs text-pencil">{row.label}</dt>
              <dd className="figure truncate text-sm font-semibold text-ink">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      </div>
    </section>
  );
}

export async function StorageMeter() {
  const {storage,failed}=await readStorage();
  return <StorageLedger storage={storage} failed={failed}/>;
}
