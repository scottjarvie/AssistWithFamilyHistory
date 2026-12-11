import { formatBytes, type AiStorage } from "../../convex/lib/usageLimits/core";
import { ADMIN_UNBOUNDED_BYTES } from "../../convex/lib/usageLimits/proGates";

const UNBOUNDED_ADVISORY_BYTES = 500 * 1024 * 1024;

export type StorageWarning = {
  level: "advisory" | "warning" | "critical";
  percentUsed: number | null;
  usedBytes: number;
  limitBytes: number | null;
  remainingBytes: number | null;
  plan: string | null;
  message: string;
};

export function compactStorage(storage: AiStorage) {
  const { ready, plan, usedBytes, capBytes, remainingBytes } = storage;
  const bounded = capBytes !== ADMIN_UNBOUNDED_BYTES;
  return {
    ready, plan, usedBytes: usedBytes ?? null, capBytes: capBytes ?? null,
    remainingBytes: bounded ? remainingBytes ?? null : null,
    percentUsed: ready && bounded && capBytes && usedBytes !== undefined ? Math.floor(usedBytes * 100 / capBytes) : null,
  };
}

export function storageWarningFor(storage: AiStorage): StorageWarning | undefined {
  const { ready, usedBytes, capBytes: limitBytes, remainingBytes, percentUsed, plan } = compactStorage(storage);
  if (!ready || usedBytes === null) return;
  if (limitBytes === ADMIN_UNBOUNDED_BYTES && usedBytes > UNBOUNDED_ADVISORY_BYTES) {
    return {
      level: "advisory", percentUsed: null, usedBytes, limitBytes: null, remainingBytes: null, plan,
      message: `This vault has no storage cap and is using ${formatBytes(usedBytes)}. Use external originals for large scans when appropriate.`,
    };
  }
  if (percentUsed === null || percentUsed < 75 || remainingBytes === null) return;
  return {
    level: percentUsed >= 90 ? "critical" : "warning", percentUsed, usedBytes, limitBytes, remainingBytes, plan,
    message: `Vault storage is ${percentUsed}% used with ${formatBytes(remainingBytes)} remaining.`,
  };
}
