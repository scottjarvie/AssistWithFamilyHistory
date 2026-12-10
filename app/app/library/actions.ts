"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

export type InstructionsState = { updatedAt: number | null; message?: string; error?: string };

export async function saveInstructions(previous: InstructionsState, form: FormData): Promise<InstructionsState> {
  const field = (name: string) => String(form.get(name) ?? "");
  try {
    const { vaultOwnerId, mode } = await getVaultAccessContext();
    if (mode !== "user") return { updatedAt: previous.updatedAt, error: "Sign in to save your instructions." };
    const client = await getAuthedConvexClient({ requireAuthentication: true });
    const result = await client.mutation(api.yourData.saveVaultInstructions, {
      vaultOwnerId, expectedUpdatedAt: previous.updatedAt,
      homePersonFsId: field("homePersonFsId"),
      instructionsMarkdown: field("instructionsMarkdown"), citationStyle: field("citationStyle"),
      priorityLines: field("priorityLines").split(/\r?\n/), storyVoice: field("storyVoice"),
    });
    if (!result.ok) return { updatedAt: previous.updatedAt, error: result.error };
    revalidatePath("/app/library");
    return { updatedAt: result.updatedAt, message: "Instructions saved." };
  } catch {
    return { updatedAt: previous.updatedAt, error: "Your instructions could not be saved. Try again after signing in." };
  }
}
