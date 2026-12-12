import { PagedStories } from "./PagedStories";
import { loadStories } from "./actions";
import type { Metadata } from "next";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { createPageMetadata } from "@/lib/seo";
import { getVaultAccessContext } from "@/lib/vault/server";

export const metadata: Metadata = createPageMetadata({
  title: "Story Studio",
  description: "Review, publish, and manage ancestor story drafts from the research vault.",
  path: "/app/stories",
});

export const dynamic = "force-dynamic";

const STATUSES = ["draft", "review", "published"] as const;
const WORKFLOWS = ["needs_genealogy_evidence", "needs_context_research", "ready_to_draft", "ready_to_review", "published"] as const;

export default async function StoriesIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; workflow?: string }>;
}) {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState(
      "Story Studio",
      "Story Studio needs the canonical vault backend."
    );
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  const { vaultOwnerId } = await getVaultAccessContext();
  const params = await searchParams;
  const query = params.q?.trim() ? params.q : undefined;
  const status = STATUSES.find(value => value === params.status), workflow = WORKFLOWS.find(value => value === params.workflow);
  let stories;

  try {
    stories = await loadStories({ expectedOwner: vaultOwnerId, cursor: null, q: query, status, workflow });
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  return <PagedStories key={JSON.stringify([vaultOwnerId, query, status, workflow])} owner={vaultOwnerId} initial={stories} query={query} status={status} workflow={workflow} preferenceKey={`awf.collection.stories.${vaultOwnerId}`} />;
}
