import type { Metadata } from "next";
import { UsersRound } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { SafeLink } from "@/components/layout/SafeLink";
import { PrivateFamilyStart, PrivateFirstStartIntro } from "@/components/vault/PrivateFamilyStart";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { Button } from "@/components/ui/button";
import { createPageMetadata } from "@/lib/seo";
import { getAuthedConvexClient, getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

export const metadata: Metadata = createPageMetadata({
  title: "Start your private family workspace",
  description: "Begin privately with two people and one known relationship.",
  path: "/app/people/new",
});

export const dynamic = "force-dynamic";

export default async function NewPeoplePage() {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("Private first start", "Saving people and relationships needs the canonical private vault.");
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
      <div className="mx-auto max-w-3xl p-4 sm:p-8">
        <section className="border border-stone-200 dark:border-border bg-white dark:bg-background p-6 shadow-sm sm:p-8">
          <UsersRound className="h-10 w-10 text-[#234d5e] dark:text-primary" />
          <h1 className="mt-5 font-[family-name:var(--font-cormorant-garamond)] text-4xl font-semibold text-stone-900 dark:text-foreground">Your workspace has already begun.</h1>
          <p className="mt-3 max-w-2xl leading-7 text-stone-600 dark:text-muted-foreground">This two-person guide is only for a genuinely empty private workspace. Continue from People so existing records, evidence, and relationships stay together.</p>
          <Button asChild className="mt-6 min-h-11 bg-[#234d5e] text-[#f7f3e8] dark:bg-primary dark:text-primary-foreground hover:bg-[#173c49] dark:hover:bg-primary/90"><SafeLink href="/app/people">Open People</SafeLink></Button>
        </section>
      </div>
    );
  }

  return (
    <div className="light-island mx-auto max-w-6xl p-4 pb-12 sm:p-8">
      <PrivateFirstStartIntro />
      <PrivateFamilyStart />
    </div>
  );
}
