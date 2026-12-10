import type { Metadata } from "next";
import { VisualAtlas } from "@/components/atlas/VisualAtlas";
import { isHeatmapViewAlias, parseAtlasView } from "@/components/atlas/atlasViews";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { parseHeatmapLayer } from "@/lib/atlas/heatmapLayer";
import { createPageMetadata } from "@/lib/seo";
import { getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { firstParam, loadAtlasSnapshot } from "./loadAtlas";

export const metadata: Metadata = createPageMetadata({
  title: "Visual Atlas",
  description: "Pedigree, fan chart, descendancy, family group sheet, timeline, geographic heat map, ancestral origins, surnames and research coverage drawn from your private vault.",
  path: "/app/atlas",
});

export const dynamic = "force-dynamic";

export default async function AtlasPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string | string[];
    person?: string | string[];
    place?: string | string[];
    source?: string | string[];
    layer?: string | string[];
    proposed?: string | string[];
  }>;
}) {
  const params = await searchParams;
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("Visual Atlas", "The Atlas draws from your vault's people, relationships and sources.");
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
    <VisualAtlas
      key={loaded.vaultOwnerId}
      snapshot={loaded.snapshot}
      initialView={parseAtlasView(params.view)}
      initialPersonId={firstParam(params.person)}
      initialPlaceId={firstParam(params.place)}
      initialSourceId={firstParam(params.source)}
      initialLayer={parseHeatmapLayer(params.layer)}
      initialHeatmapMode={isHeatmapViewAlias(params.view)}
      initialIncludeProposed={firstParam(params.proposed) === "1"}
    />
  );
}
