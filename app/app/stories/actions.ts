"use server";
import type {FunctionArgs} from "convex/server";
import {api} from "@/convex/_generated/api";
import {getAuthedConvexClient} from "@/lib/convex/server";
import {getVaultAccessContext} from "@/lib/vault/server";
import {projectStoryRow} from "@/lib/vault/collectionRows";
import type {Id} from "@/convex/_generated/dataModel";
import {storyPlainText} from "@/lib/stories/excerpt";

type StoryRequest = Omit<FunctionArgs<typeof api.vaultReads.getStoriesIndex>, "vaultOwnerId"> & {expectedOwner: string};
export async function loadStories({cursor, q, status, workflow, sort, descending, expectedOwner}: StoryRequest) {
  const {vaultOwnerId} = await getVaultAccessContext();
  if (vaultOwnerId !== expectedOwner) throw new Error("The active vault changed. Reload Stories.");
  const client = await getAuthedConvexClient();
  const result = await client.action(api.vaultReads.getStoriesIndex, {vaultOwnerId, cursor, q, status, workflow, sort, descending});
  return {...result, page: result.page.map(projectStoryRow)};
}

/** One story's text as plain prose, for the list's "Read full preview": the body is loaded only when asked for. */
export async function loadStoryPreviewText({storyId, expectedOwner}: {storyId: string; expectedOwner: string}) {
  const {vaultOwnerId} = await getVaultAccessContext();
  if (vaultOwnerId !== expectedOwner) throw new Error("The active vault changed. Reload Stories.");
  const client = await getAuthedConvexClient();
  const bundle = await client.action(api.vaultReads.getStoryReview, {vaultOwnerId, storyId: storyId as Id<"stories">});
  return bundle ? storyPlainText(bundle.story.content) : null;
}
