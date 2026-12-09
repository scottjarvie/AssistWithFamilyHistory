import type { Metadata } from "next";
import { TimelineWorkspace } from "@/components/atlas/TimelineWorkspace";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { createPageMetadata } from "@/lib/seo";
import { getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { firstParam, loadAtlasSnapshot } from "../atlas/loadAtlas";

export const metadata: Metadata = createPageMetadata({
  title: "Timeline",
  description: "Compare lives side by side with dated events, historical eras and source gaps from your private vault.",
  path: "/app/timeline",
});

export const dynamic = "force-dynamic";

export default async function TimelinePage({ searchParams }: { searchParams: Promise<{ person?: string | string[]; proposed?: string | string[] }> }) {
  const params = await searchParams;
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("Timeline", "The timeline draws from your vault's people, events and sources.");
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }
  let loaded;
  try {
    loaded = await loadAtlasSnapshot();
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }
  return (
    <TimelineWorkspace
      key={loaded.vaultOwnerId}
      snapshot={loaded.snapshot}
      initialPersonId={firstParam(params.person)}
      initialIncludeProposed={firstParam(params.proposed) === "1"}
    />
  );
}
