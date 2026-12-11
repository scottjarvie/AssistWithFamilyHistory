"use server";

import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

export async function loadPersonStorage(sort: "largest" | "files", cursor: string | null = null) {
  const [client, { vaultOwnerId }] = await Promise.all([
    getAuthedConvexClient({ requireAuthentication: true }), getVaultAccessContext(),
  ]);
  return client.action(api.yourData.getPersonStorageStats, { vaultOwnerId, sort, cursor });
}
