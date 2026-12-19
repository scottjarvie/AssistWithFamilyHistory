"use server";
import type { FunctionArgs } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import { storyOpening } from "@/lib/stories/excerpt";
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

/** The newest story's opening for the person Overview: the excerpt is cut on the server, so the draft body never reaches the page. */
export async function loadPersonStoryOpening(personId: Id<"persons">, storyId: Id<"stories">, expectedOwner: string) {
  const page = await loadPersonStoryPage(personId, [storyId], expectedOwner);
  const story = page?.[0];
  return story ? storyOpening(story) : null;
}

export async function addPersonByHand(expectedOwner: string, form: FormData) {
  const { vaultOwnerId, mode } = await getVaultAccessContext();
  if (mode !== "user" || expectedOwner !== vaultOwnerId) {
    return { error: "Your session changed. Reload People before adding this person." } as const;
  }
  const given = form.get("given");
  const surname = form.get("surname");
  const status = form.get("status");
  if (typeof given !== "string" || typeof surname !== "string" || (!given.trim() && !surname.trim())) {
    return { error: "Enter a given name, a family name, or both." } as const;
  }
  if (given.length > 100 || surname.length > 100) {
    return { error: "Use 100 characters or fewer for each name." } as const;
  }
  if (status !== "living" && status !== "deceased" && status !== "unknown") {
    return { error: "Choose Living, Deceased or Not sure." } as const;
  }

  const client = await getAuthedConvexClient({ requireAuthentication: true });
  const { personId } = await client.mutation(api.vaultMutations.createPerson, {
    vaultOwnerId,
    name: { given, surname },
    living: status === "unknown" ? undefined : status === "living",
  });
  return { personId } as const;
}
