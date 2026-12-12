"use server";
import type { FunctionArgs } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
export async function loadPeoplePage(input: Omit<FunctionArgs<typeof api.vaultReads.getPeopleExplorerPage>, "vaultOwnerId"> & {expectedOwner: string}) {
  const {vaultOwnerId} = await getVaultAccessContext();
  if (input.expectedOwner !== vaultOwnerId) throw new Error("The active tree changed. Reload People to continue.");
  const args = {search: input.search, researchStatus: input.researchStatus, sort: input.sort, descending: input.descending, cursor: input.cursor};
  const client = await getAuthedConvexClient();
  return client.action(api.vaultReads.getPeopleExplorerPage, {...args, vaultOwnerId});
}

export async function loadPersonHistory(personId: Id<"persons">, before: number | null) {
  const { vaultOwnerId, mode } = await getVaultAccessContext();
  if (mode !== "user") throw new Error("Person history unavailable");
  const client = await getAuthedConvexClient({ requireAuthentication: true });
  return client.action(api.personHistory.page, { vaultOwnerId, personId, before });
}

export async function loadPersonDocuments(personId: string, expectedOwner: string) {
  const { vaultOwnerId } = await getVaultAccessContext();
  if (expectedOwner !== vaultOwnerId) throw new Error("The active tree changed. Reload this person to continue.");
  const client = await getAuthedConvexClient();
  const documents = await client.action(api.documents.getDocumentsByPerson, { personId, vaultOwnerId });
  return documents.map(({ _id, type, title, contentMarkdown, updatedAt }) => ({ _id, type, title, contentMarkdown, updatedAt }));
}

export async function loadPersonStoryPage(personId: Id<"persons">, storyIds: Id<"stories">[], expectedOwner: string) {
  const { vaultOwnerId } = await getVaultAccessContext();
  if (expectedOwner !== vaultOwnerId) throw new Error("The active tree changed. Reload this person to continue.");
  const client = await getAuthedConvexClient({ requireAuthentication: true });
  return client.action(api.vaultReads.getPersonStoryPage, { vaultOwnerId, personId, storyIds });
}
