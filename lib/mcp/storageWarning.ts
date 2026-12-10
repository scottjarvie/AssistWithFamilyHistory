import { formatBytes, type AiStorage } from "../../convex/lib/usageLimits/core";

export type StorageWarning = {
  level: "warning" | "critical";
  percentUsed: number;
  usedBytes: number;
  limitBytes: number;
  remainingBytes: number;
  plan: string | null;
  message: string;
};

export function storageWarningFor(storage: AiStorage): StorageWarning | undefined {
  const { ready, usedBytes, capBytes: limitBytes, remainingBytes, plan } = storage;
  if (!ready || usedBytes === undefined || !limitBytes || remainingBytes === undefined) return;
  const ratio = usedBytes / limitBytes;
  if (ratio < 0.75) return;
  const percentUsed = Math.floor(usedBytes * 100 / limitBytes);
  return {
    level: ratio >= 0.9 ? "critical" : "warning", percentUsed, usedBytes, limitBytes, remainingBytes, plan,
    message: `Vault storage is ${percentUsed}% used with ${formatBytes(remainingBytes)} remaining.`,
  };
}
