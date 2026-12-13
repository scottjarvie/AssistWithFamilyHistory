"use server";
import type {FunctionArgs} from "convex/server";
import {api} from "@/convex/_generated/api";
import {getAuthedConvexClient} from "@/lib/convex/server";
import {getVaultAccessContext} from "@/lib/vault/server";
import {projectStoryRow} from "@/lib/vault/collectionRows";

type StoryRequest = Omit<FunctionArgs<typeof api.vaultReads.getStoriesIndex>, "vaultOwnerId"> & {expectedOwner: string};
export async function loadStories({cursor, q, status, workflow, sort, descending, expectedOwner}: StoryRequest) {
  const {vaultOwnerId} = await getVaultAccessContext();
  if (vaultOwnerId !== expectedOwner) throw new Error("The active vault changed. Reload Stories.");
  const client = await getAuthedConvexClient();
  const result = await client.action(api.vaultReads.getStoriesIndex, {vaultOwnerId, cursor, q, status, workflow, sort, descending});
  return {...result, page: result.page.map(projectStoryRow)};
}
