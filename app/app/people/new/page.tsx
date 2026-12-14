import type { Metadata } from "next";
import { api } from "@/convex/_generated/api";
import { AddPersonForm } from "@/components/vault/AddPersonForm";
import { PrivateFamilyStart, PrivateFirstStartIntro } from "@/components/vault/PrivateFamilyStart";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { createPageMetadata } from "@/lib/seo";
import { getAuthedConvexClient, getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

export const metadata: Metadata = createPageMetadata({
  title: "Add a person",
  description: "Add someone to your private family tree by hand.",
  path: "/app/people/new",
});

export const dynamic = "force-dynamic";

export default async function NewPeoplePage() {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("this form");
    return <div className="p-6 sm:p-8"><VaultStateCard title={issue.title} description={issue.description} /></div>;
  }

  const { vaultOwnerId } = await getVaultAccessContext();
  const client = await getAuthedConvexClient();
  let firstStartEligible = false;
  try {
    const eligibility = await client.action(api.vaultReads.getFirstStartEligibility, { vaultOwnerId });
    firstStartEligible = eligibility.firstStartEligible;
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);
    return <div className="p-6 sm:p-8"><VaultStateCard title={issue.title} description={issue.description} /></div>;
  }

  if (!firstStartEligible) {
    return (
      <div className="mx-auto max-w-3xl p-4 pb-12 sm:p-8">
        <h1 className="font-display text-4xl font-semibold text-foreground">Add a person</h1>
        <p className="mb-6 mt-1 text-sm text-muted-foreground">A name is enough. Everything else can come later.</p>
        <AddPersonForm vaultOwnerId={vaultOwnerId} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-4 pb-12 sm:p-8">
      <PrivateFirstStartIntro />
      <PrivateFamilyStart />
    </div>
  );
}
