"use server";

import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient } from "@/lib/convex/server";

export async function loadStorageAccounts(cursor?: number, snapshotAt?: number) {
  const client = await getAuthedConvexClient({ requireAuthentication: true });
  return client.query(api.adminCommandCenter.storageBreakdown, { ...(cursor !== undefined ? { cursor } : {}), ...(snapshotAt !== undefined ? { snapshotAt } : {}) });
}
