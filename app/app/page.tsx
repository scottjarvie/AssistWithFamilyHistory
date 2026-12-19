import type { Metadata } from "next";
import { DashboardView } from "@/components/vault/DashboardView";
import { createPageMetadata } from "@/lib/seo";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import {
  getAuthedConvexClient,
  getConvexRuntimeIssue,
  getConvexUnavailableState,
  isConvexConfigured,
} from "@/lib/convex/server";
import { api } from "@/convex/_generated/api";
import { getVaultAccessContext } from "@/lib/vault/server";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import { loadAtlasSnapshot } from "./atlas/loadAtlas";
import { pickFeaturedStory, type FeaturedStory } from "@/lib/vault/featuredStory";

export const metadata: Metadata = createPageMetadata({
  title: "Workspace",
  description: "Navigate your research vault, imports, places, and AI-ready context packs.",
  path: "/app",
});

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("your dashboard");
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  const [client, { vaultOwnerId, mode }] = await Promise.all([
    getAuthedConvexClient(),
    getVaultAccessContext(),
  ]);
  // The fan hero and anniversaries read the same authorized Atlas snapshot as
  // /app/atlas. It loads alongside the summary and is optional: any failure
  // leaves the dashboard working with a sketch in its place.
  const snapshotRead: Promise<AtlasSnapshot | null> = loadAtlasSnapshot()
    .then(({ snapshot }) => snapshot)
    .catch(() => null);
  // The featured life story is projected here, on the server: only a published story's opening
  // reaches the page. Optional like the snapshot; a failure just leaves the card out.
  const featuredRead: Promise<FeaturedStory | null> = Promise.all([
    client.action(api.vaultReads.getStoriesIndex, { vaultOwnerId, status: "published" }),
    client.action(api.vaultReads.getStoriesIndex, { vaultOwnerId }),
  ]).then(([published, newest]) => pickFeaturedStory(published.page, newest.page, newest.totalIsExact ? newest.facets?.status?.draft : undefined))
    .catch(() => null);
  let summary;

  try {
    summary = await client.action(api.vaultReads.getDashboardSummary, { vaultOwnerId });
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);

    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  const [snapshot, featured] = summary.firstStartEligible ? [null, null] : await Promise.all([snapshotRead, featuredRead]);

  return (
    <DashboardView
      summary={summary}
      snapshot={snapshot}
      featured={featured}
      showFirstAiSetup={mode === "user" && summary.firstAiSetupEligible === true}
    />
  );
}
