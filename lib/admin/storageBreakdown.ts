export const STORAGE_BREAKDOWN_METRIC = "storage.breakdown";
export const STORAGE_ACCOUNT_METRIC = "storage.breakdown.account";
export const STORAGE_PERSON_METRIC = "storage.breakdown.person";

export const EMPTY_STORAGE_BREAKDOWN = {
  originalBytes: 0, viewingCopyBytes: 0, convexBytes: 0, replacedHistoryBytes: 0, dedupeSavedBytes: 0,
  externalOriginalCount: 0, externalOriginalSavedBytes: 0, peopleWithMedia: 0, allocatedBytes: 0,
  avgAllocatedBytesPerPerson: 0, p95AllocatedBytesPerPerson: 0, maxAllocatedBytesPerPerson: 0,
};

export type StorageBreakdown = typeof EMPTY_STORAGE_BREAKDOWN;
export type StorageAccount = StorageBreakdown & { accountLabel: string };
export type StoragePerson = {
  accountLabel: string;
  personLabel: string;
  fileCount: number;
  originalBytes: number;
  viewingCopyBytes: number;
  sharedFileCount: number;
  externalOriginalCount: number;
  allocatedBytes: number;
};

export type PoolingSavings = { pooledBlobCount: number; pooledSavedBytes: number };

export type FleetStorage = {
  generatedAt: number | null;
  peopleReady: boolean;
  fleet: StorageBreakdown & Partial<PoolingSavings>;
  accounts: StorageAccount[];
  totalAccounts: number;
  nextCursor: number | null;
  topPeople: StoragePerson[];
};

export function idSuffix(id: string) {
  const suffix = id.slice(-4);
  return /^[a-z0-9]{4}$/i.test(suffix) ? suffix : "----";
}

export function storageRank(rank: number) {
  return String(rank).padStart(12, "0");
}

export function readStorageBreakdown(detail: Record<string, number> | undefined): StorageBreakdown {
  const result = { ...EMPTY_STORAGE_BREAKDOWN };
  for (const key of Object.keys(result) as (keyof StorageBreakdown)[]) result[key] = detail?.[key] ?? 0;
  return result;
}
