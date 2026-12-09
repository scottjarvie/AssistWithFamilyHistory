import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import type { AtlasSnapshot } from "@/lib/atlas/types";

/**
 * Server-only Atlas read for the signed-in vault. The Convex action checks the
 * caller against the owner before reading and returns projected DTOs only.
 */
export async function loadAtlasSnapshot(): Promise<{ vaultOwnerId: string; snapshot: AtlasSnapshot }> {
  const { vaultOwnerId } = await getVaultAccessContext();
  const client = await getAuthedConvexClient();
  const snapshot = await client.action(api.atlasReads.getAtlasSnapshot, { vaultOwnerId });
  return { vaultOwnerId, snapshot };
}

export function firstParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw && raw.length <= 64 ? raw : null;
}
