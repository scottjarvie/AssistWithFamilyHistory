import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { SafeLink } from "@/components/layout/SafeLink";
import { PrivateFamilyStart, PrivateFirstStartIntro } from "@/components/vault/PrivateFamilyStart";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { addPersonByHand } from "../actions";
import { ManualPersonForm } from "./ManualPersonForm";
import { createPageMetadata } from "@/lib/seo";
import { getAuthedConvexClient, getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

export const metadata: Metadata = createPageMetadata({
  title: "Add people to your private workspace",
  description: "Add a person or start with two people and one known relationship.",
  path: "/app/people/new",
});

export const dynamic = "force-dynamic";

export default async function NewPeoplePage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("adding people");
    return <div className="p-6 sm:p-8"><VaultStateCard title={issue.title} description={issue.description} /></div>;
  }

  const { vaultOwnerId } = await getVaultAccessContext();
  let firstStartEligible = false;
  if ((await searchParams).mode !== "single") {
    try {
      const client = await getAuthedConvexClient();
      const eligibility = await client.action(api.vaultReads.getFirstStartEligibility, { vaultOwnerId });
      firstStartEligible = eligibility.firstStartEligible;
    } catch (error) {
      const issue = getConvexRuntimeIssue(error);
      return <div className="p-6 sm:p-8"><VaultStateCard title={issue.title} description={issue.description} /></div>;
    }
  }

  if (firstStartEligible) {
    return (
      <div className="mx-auto max-w-6xl p-4 pb-12 sm:p-8">
        <PrivateFirstStartIntro />
        <PrivateFamilyStart />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl p-4 pb-12 sm:p-8">
      <SafeLink href="/app/people" className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm text-pencil hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to People
      </SafeLink>
      <h1 className="font-display text-4xl font-semibold leading-tight text-ink sm:text-5xl">Add a person by hand</h1>
      <p className="mt-2 text-pencil">Enter a given name, a family name, or both. This creates a separate record even if someone else has the same name.</p>
      <ManualPersonForm key={vaultOwnerId} saveAction={addPersonByHand.bind(null, vaultOwnerId)} />
    </div>
  );
}
