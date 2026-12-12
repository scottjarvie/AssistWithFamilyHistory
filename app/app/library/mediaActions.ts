"use server";

import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import type { sanitizeMediaForClient } from "@/lib/media/sanitizeMedia";
import { playable, type HeritageItem } from "@/lib/media/viewerControls";

/** A single bounded page. Keep review notes, operational fields and location off the shelf. */
export async function loadShelf(owner: string, cursor: string | null) {
  const { vaultOwnerId, mode } = await getVaultAccessContext();
  if (mode !== "user" || vaultOwnerId !== owner) throw new Error("Reload your vault.");
  const client = await getAuthedConvexClient({ requireAuthentication: true });
  const page = await client.action(api.yourData.exportPage, { vaultOwnerId, table: "media", cursor });
  const items: HeritageItem[] = [];
  for (const row of page.rows as ReturnType<typeof sanitizeMediaForClient>[]) {
    if (row.archivedAt != null || row.vaultOwnerId !== owner) continue;
    const {
      _id,
      title,
      type,
      mimeType,
      storageId,
      sizeBytes,
      b2Original,
      b2Renditions,
      trimmedOriginal,
      date,
      personIds,
      description,
      transcript,
    } = row;
    const item = {
      _id,
      title,
      type,
      mimeType,
      storageId,
      sizeBytes,
      b2Original,
      b2Renditions,
      trimmedOriginal,
      date,
      personIds,
      description,
      transcript,
    };
    if (playable(item)) items.push(item);
  }
  return { items, cursor: page.cursor };
}
