"use server";

import { revalidatePath } from "next/cache";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { classifyConvexWriteFailure } from "@/lib/convex/writeOutcome";
import { logServerFailure } from "@/lib/server/safeLog";
import {
  AddPersonSchema, RELATIONS, draftProblem, findSamePeople, fullName, relationshipEnds, writtenDate,
  type AddPersonDraft, type Relation, type SamePerson,
} from "@/lib/vault/addPerson";
import { getVaultAccessContext } from "@/lib/vault/server";

const RECORD_ID = /^[A-Za-z0-9_-]{1,128}$/;
const OWNER_CHANGED = "You're signed in to a different tree now. Reload this page to continue.";

export type AddPersonResult =
  | { status: "saved"; personId: string; name: string; href: string; created: boolean }
  | { status: "exists"; people: SamePerson[] }
  | { status: "not_saved" | "unknown"; message: string };
export type ConnectPersonResult = { status: "saved" } | { status: "not_saved" | "unknown"; message: string };

async function vault(expectedOwner: string) {
  const { vaultOwnerId, mode } = await getVaultAccessContext();
  if (vaultOwnerId !== expectedOwner) return null;
  return { vaultOwnerId, client: await getAuthedConvexClient({ requireAuthentication: mode === "user" }) };
}

/** Add one person by hand. A same-name person already in the tree is shown, never changed. */
export async function addPersonAction(input: AddPersonDraft, expectedOwner: string): Promise<AddPersonResult> {
  const parsed = AddPersonSchema.safeParse(input);
  if (!parsed.success) return { status: "not_saved", message: "Check the name and dates, then try again." };
  const draft = parsed.data;
  const problem = draftProblem(draft);
  if (problem) return { status: "not_saved", message: problem };

  let sent = false;
  try {
    const open = await vault(expectedOwner);
    if (!open) return { status: "not_saved", message: OWNER_CHANGED };
    const { vaultOwnerId, client } = open;
    const same = await findSamePeople(
      draft,
      (search, cursor) => client.action(api.vaultReads.getPeopleExplorerPage, { vaultOwnerId, search, cursor }),
      async personIdentifier => {
        const found = await client.action(api.vaultReads.getPersonOverview, { vaultOwnerId, personIdentifier });
        return found ? found.person.name : null;
      },
    );
    if (!same) return { status: "not_saved", message: "Many people in your tree have a name like this. Add a birth year or a fuller name so we can tell them apart." };
    if (same.length) return { status: "exists", people: same };

    const birth = writtenDate(draft.birth), death = writtenDate(draft.death);
    sent = true;
    const result = await client.mutation(api.vaultMutations.upsertPerson, {
      vaultOwnerId,
      name: { given: draft.given, surname: draft.surname },
      sex: "unknown",
      // Left out when not known, so the record says so instead of guessing.
      living: draft.living === "unknown" ? undefined : draft.living === "living",
      ...(birth ? { birth: { date: birth } } : {}),
      ...(death ? { death: { date: death } } : {}),
    });
    revalidatePath("/app/people");
    revalidatePath("/app");
    return { status: "saved", personId: String(result.personId), name: fullName(draft), href: `/app/people/${result.personId}`, created: result.created };
  } catch (error) {
    logServerFailure("people.add_failed", { route: "/app/people/new" }, error);
    return classifyConvexWriteFailure(error, { sent }) === "unknown"
      ? { status: "unknown", message: "We couldn't confirm the save. Look in People before trying again." }
      : { status: "not_saved", message: "Nothing was saved. Please try again in a moment." };
  }
}

/** Connect the person just added to someone already in the tree. Safe to repeat. */
export async function connectPersonAction(personId: string, relation: Relation, relatedId: string, expectedOwner: string): Promise<ConnectPersonResult> {
  if (![personId, relatedId].every(id => typeof id === "string" && RECORD_ID.test(id)) || personId === relatedId || !RELATIONS.includes(relation)) {
    return { status: "not_saved", message: "Choose someone else to connect." };
  }
  let sent = false;
  try {
    const open = await vault(expectedOwner);
    if (!open) return { status: "not_saved", message: OWNER_CHANGED };
    const { person1, person2, ...link } = relationshipEnds(personId, relation, relatedId);
    sent = true;
    await open.client.mutation(api.vaultMutations.upsertRelationship, {
      vaultOwnerId: open.vaultOwnerId, ...link, person1: person1 as Id<"persons">, person2: person2 as Id<"persons">,
    });
    revalidatePath(`/app/people/${personId}`);
    revalidatePath("/app/atlas");
    return { status: "saved" };
  } catch (error) {
    logServerFailure("people.connect_failed", { route: "/app/people/new" }, error);
    return classifyConvexWriteFailure(error, { sent }) === "unknown"
      ? { status: "unknown", message: "We couldn't confirm the family connection." }
      : { status: "not_saved", message: "The family connection wasn't saved." };
  }
}
