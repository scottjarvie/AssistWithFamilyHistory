"use server";

import { ConvexError } from "convex/values";
import { revalidatePath } from "next/cache";
import type { Id } from "@/convex/_generated/dataModel";
import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

function storageContext() {
  return Promise.all([getAuthedConvexClient({ requireAuthentication: true }), getVaultAccessContext()]);
}

function refreshStoragePages() {
  revalidatePath("/app/me");
  revalidatePath("/admin/usage");
}

export async function loadPersonStorage(sort: "largest" | "files", cursor: string | null = null) {
  const [client, { vaultOwnerId }] = await storageContext();
  return client.action(api.yourData.getPersonStorageStats, { vaultOwnerId, sort, cursor });
}

export async function listOwnerStorageMedia(
  filter: "all" | "with_originals" | "external_only",
  sort: "largest" | "recent",
  cursor: string | null = null,
) {
  const [client, { vaultOwnerId }] = await storageContext();
  return client.action(api.yourData.listOwnerStorageMedia, { vaultOwnerId, filter, sort, cursor });
}

export async function manageOwnerMedia(mediaId: Id<"media">, operation: "trim" | "delete") {
  const [client, { vaultOwnerId }] = await storageContext();
  try {
    const action = operation === "trim" ? api.yourData.trimMediaOriginal : api.yourData.deleteOwnerMedia;
    const result = await client.action(action, { vaultOwnerId, mediaId });
    refreshStoragePages();
    return { result };
  } catch (error) {
    return { error: error instanceof ConvexError && typeof error.data === "string"
      ? error.data : "The file could not be updated. Try again." };
  }
}

export async function previewVaultCleanup() {
  const [client, { vaultOwnerId }] = await storageContext();
  return client.action(api.storageCleanup.previewCleanup, { vaultOwnerId });
}

export async function runVaultCleanupStep(tasks: { dropLarge: boolean; convertWebp: boolean; dedupeDuplicates: boolean }, cursor: string | null) {
  const [client, { vaultOwnerId }] = await storageContext();
  const step = await client.action(api.storageCleanup.runCleanupStep, { vaultOwnerId, cursor, tasks });
  if (!step.hasMore) refreshStoragePages();
  return step;
}
