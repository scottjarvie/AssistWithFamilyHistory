import { notFound } from "next/navigation";
import { CaptureCompletenessBanner } from "@/components/vault/CaptureCompletenessBanner";
import { isFamilySearchMemory, isFamilySearchSource } from "@/lib/vault/captureCompleteness";
import { PersonWorkspaceView } from "@/components/vault/PersonWorkspaceView";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { getAuthedConvexClient, getConvexUnavailableState, getConvexRuntimeIssue, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import { api } from "@/convex/_generated/api";
import { promoteSourcedFamilyLinksAction, undoPromotedFamilyLinksAction } from "./actions";

interface PageProps {
  params: Promise<{ personId: string }>;
}

export const dynamic = "force-dynamic";

export default async function PersonWorkspacePage({ params }: PageProps) {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState(
      "Person workspace",
      "The person workspace needs the canonical vault graph."
    );
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  const { personId } = await params;
  const client = await getAuthedConvexClient();
  const { vaultOwnerId } = await getVaultAccessContext();
  let workspace;

  try {
    workspace = await client.action(api.vaultReads.getPersonOverview, {
      vaultOwnerId,
      personIdentifier: personId,
    });
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);

    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  if (!workspace) {
    notFound();
  }

  const sourceAvailabilities = workspace.sources.map((entry) => entry.source.originalAvailability);
  const fsSourcesCount = workspace.sources.filter((entry) => isFamilySearchSource(entry.source)).length;
  const fsMemoriesCount = workspace.media.filter((item) => isFamilySearchMemory(item)).length;
  return (
    <>
      <CaptureCompletenessBanner
        importedSources={fsSourcesCount}
        importedMemories={fsMemoriesCount}
        coverage={workspace.person.captureCoverage}
        sourceAvailabilities={sourceAvailabilities}
      />
      <PersonWorkspaceView
        key={`${vaultOwnerId}:${workspace.person._id}`}
        workspace={workspace}
        personId={personId}
        documentsOwner={vaultOwnerId}
        relationshipActions={{ promote: promoteSourcedFamilyLinksAction, undo: undoPromotedFamilyLinksAction }}
      />
    </>
  );
}
