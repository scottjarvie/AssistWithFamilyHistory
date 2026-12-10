import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FamilySheetPage } from "@/components/atlas/FamilySheetPage";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { indexAtlas, resolveInitialPerson } from "@/lib/atlas/graph";
import { getConvexRuntimeIssue, getConvexUnavailableState, isConvexConfigured } from "@/lib/convex/server";
import { createPageMetadata } from "@/lib/seo";
import { firstParam, loadAtlasSnapshot } from "../../atlas/loadAtlas";

export const metadata: Metadata = createPageMetadata({
  title: "Family Group Sheet",
  description: "Printable archival Family Group Sheet with established parents, marriages, children in birth order, living-person redaction and marriage citations.",
  path: "/app/families",
});

export const dynamic = "force-dynamic";

export default async function FamilyGroupSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ familyId: string }>;
  searchParams: Promise<{ proposed?: string | string[] }>;
}) {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState(
      "Family Group Sheet",
      "The Family Group Sheet draws from your vault's people, relationships and sources.",
    );
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  const [{ familyId }, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const requested = familyId.trim();
  if (!requested || requested.length > 128) {
    notFound();
  }

  const includeProposed = firstParam(resolvedSearchParams.proposed) === "1";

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

  const index = indexAtlas(loaded.snapshot, includeProposed);
  const existsById = index.people.has(requested);
  const existsByFsId =
    !existsById &&
    loaded.snapshot.people.some((person) => Boolean(person.fsId && person.fsId.toLowerCase() === requested.toLowerCase()));

  if (!existsById && !existsByFsId) {
    notFound();
  }

  const resolvedPersonId = resolveInitialPerson(loaded.snapshot, requested, includeProposed);
  if (!resolvedPersonId) {
    notFound();
  }

  return (
    <FamilySheetPage
      key={`${loaded.vaultOwnerId}:${resolvedPersonId}`}
      snapshot={loaded.snapshot}
      focusId={resolvedPersonId}
      includeProposed={includeProposed}
    />
  );
}
