import { SafeLink as Link } from "@/components/layout/SafeLink";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";
import { BookOpen, FileText, MapPinned, Milestone, ShieldCheck, Users } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { Prose } from "@/components/prose/Prose";
import {
  getConvexClient,
  getConvexRuntimeIssue,
  getConvexUnavailableState,
  isConvexConfigured,
} from "@/lib/convex/server";
import { createPageMetadata } from "@/lib/seo";
import { logServerFailure } from "@/lib/server/safeLog";
import { buildPublicStoryMetadata, canRenderPublicStory } from "@/lib/stories/publicStoryPolicy";
import { classifyPublicStoryError } from "@/lib/stories/publicStoryError";
import { publicStoryPath } from "@/lib/stories/slug";

export const dynamic = "force-dynamic";

const loadPublishedStory = cache((storyIdentifier: string) =>
  getConvexClient().query(api.vault.getPublishedStoryByIdentifier, { storyIdentifier }),
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;

  if (!isConvexConfigured()) {
    return {
      ...createPageMetadata({
        title: "Story not available",
        description: "This story is unavailable.",
        path: `/stories/${id}`,
      }),
      robots: { index: false, follow: false },
    };
  }

  try {
    const bundle = await loadPublishedStory(id);
    const storyMetadata = bundle
      ? buildPublicStoryMetadata({
          story: bundle.story,
          person: bundle.person,
        })
      : buildPublicStoryMetadata({
          story: { status: "draft", title: "Story not available" },
          person: null,
        });
    const canonicalPath = bundle?.story.publicSlug ? publicStoryPath(bundle.story.publicSlug) : `/stories/${id}`;
    const metadata = createPageMetadata({
      title: storyMetadata.title,
      description: storyMetadata.description,
      path: canonicalPath,
    });
    return {
      ...metadata,
      openGraph: {
        ...metadata.openGraph,
        images: [`${canonicalPath}/opengraph-image`],
      },
      twitter: {
        ...metadata.twitter,
        images: [`${canonicalPath}/opengraph-image`],
      },
      robots: storyMetadata.robots,
    };
  } catch {
    return {
      ...createPageMetadata({
        title: "Story not available",
        description: "This story is not published.",
        path: `/stories/${id}`,
      }),
      robots: { index: false, follow: false },
    };
  }
}

function formatEventDate(event: { date?: { original?: string; year?: number } }) {
  return event.date?.original || event.date?.year?.toString() || "Undated";
}

export default async function PublicStoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState(
      "Published Stories",
      "Published story pages need the canonical vault backend."
    );
    return (
      <MarketingPage footer={false}>
        <main id="main-content" tabIndex={-1} className="mx-auto max-w-4xl px-4 pt-28 sm:px-6">
          <div className="border border-border bg-card px-6 py-8 shadow-sm">
            <h1 className="text-2xl font-semibold text-foreground">{issue.title}</h1>
            <p className="mt-2 text-muted-foreground">{issue.description}</p>
          </div>
        </main>
      </MarketingPage>
    );
  }

  const { id } = await params;
  let bundle;

  try {
    bundle = await loadPublishedStory(id);
  } catch (error) {
    // GEN-79: the public /stories/<id> route must never surface a 500 error
    // page to anonymous visitors. Known bad-identifier / not-found errors are a
    // quiet 404. Anything else (e.g. a Convex deploy desync throwing "Could not
    // find function", which surfaced as a production 500 in the 2026-05-25
    // privacy sweep) is logged loudly for ops and then also degraded to 404 —
    // never rethrown.
    if (classifyPublicStoryError(error).recognized) {
      notFound();
    }
    const issue = getConvexRuntimeIssue(error);
    if (issue.statusCode === 404 || issue.statusCode === 400) {
      notFound();
    }
    logServerFailure("public_story.resolve_degraded_to_not_found", {
      route: "/stories/[id]",
      convexState: issue.state,
      convexStatusCode: issue.statusCode,
      storyIdentifierLength: id.length,
    }, error);
    notFound();
  }

  if (!bundle || !canRenderPublicStory(bundle.story.status)) notFound();

  const { story, person, evidence, events, places, media, relationships, historicalContext } = bundle;
  if (story.publicSlug && id !== story.publicSlug) {
    redirect(publicStoryPath(story.publicSlug));
  }
  // GEN-77: buildPublicStoryBundle already filters out null relationships,
  // but keep a defensive filter in case the DTO evolves.
  const linkedRelationships = relationships.filter((relationship) => relationship !== null);

  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-24">
        <section className="border-b border-border bg-muted px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-5xl">
            <h1 className="max-w-4xl font-[family-name:var(--font-cormorant-garamond)] text-5xl font-semibold leading-[0.95] text-foreground sm:text-6xl lg:text-7xl">
              {story.title}
            </h1>
            <p className="mt-5 max-w-3xl text-lg leading-8 text-muted-foreground">
              {person ? `${person.displayName}${person.lifespan ? `, ${person.lifespan}` : ""}` : "A family story from the research vault"}
            </p>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:px-8">
          <article className="bg-card px-6 py-8 shadow-sm sm:px-8">
            <div className="mb-6 flex items-center gap-2 text-sm font-medium uppercase tracking-[0.18em] text-muted-foreground">
              <BookOpen className="h-4 w-4" />
              Story
            </div>
            <Prose markdown={story.content} variant="story" />
          </article>

          <aside className="space-y-5">
            <section className="border border-border bg-card px-5 py-5 shadow-sm">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-evidence" />
                <h2 className="font-semibold text-foreground">Why This Story Is Grounded</h2>
              </div>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                This beta page connects the story back to the person&apos;s vault data: source groups, events, relationships, places, memories, and context reports.
              </p>
              <div className="mt-4 space-y-3">
                {evidence.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No source groups are public on this page yet.</p>
                ) : (
                  evidence.slice(0, 5).map((entry) => (
                    <div key={String(entry.source._id)} className="border-l-2 border-[#c57d39] pl-3">
                      <p className="text-sm font-medium text-foreground">{entry.source.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {entry.citations.length} citation{entry.citations.length === 1 ? "" : "s"}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="border border-border bg-card px-5 py-5 shadow-sm">
              <h2 className="font-semibold text-foreground">Beta Note</h2>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                Published story pages are evolving. The current version shows the narrative first, then the evidence and context that made the story possible.
              </p>
            </section>
          </aside>
        </section>

        <section className="border-y border-border bg-card px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto grid max-w-6xl gap-5 md:grid-cols-4">
            <div>
              <div className="mb-4 flex items-center gap-2">
                <Users className="h-5 w-5 text-annotation" />
                <h2 className="font-semibold">Relationships</h2>
              </div>
              <div className="space-y-2">
                {linkedRelationships.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No relationships are linked yet.</p>
                ) : (
                  linkedRelationships.slice(0, 6).map((relationship) => (
                    <p key={String(relationship._id)} className="border border-border px-3 py-2 text-sm">
                      {relationship.relatedName}
                    </p>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="mb-4 flex items-center gap-2">
                <Milestone className="h-5 w-5 text-annotation" />
                <h2 className="font-semibold">Related Events</h2>
              </div>
              <div className="space-y-3">
                {events.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No events are linked yet.</p>
                ) : (
                  events.slice(0, 6).map((event) => (
                    <div key={String(event._id)} className="border-l border-border pl-3">
                      <p className="text-sm font-medium">{event.type}</p>
                      <p className="text-xs text-muted-foreground">{formatEventDate(event)}</p>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="mb-4 flex items-center gap-2">
                <MapPinned className="h-5 w-5 text-annotation" />
                <h2 className="font-semibold">Related Places</h2>
              </div>
              <div className="space-y-2">
                {places.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No places are linked yet.</p>
                ) : (
                  places.slice(0, 7).map((place) => (
                    <p key={String(place._id)} className="border border-border px-3 py-2 text-sm">
                      {place.fullName || place.name}
                    </p>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="mb-4 flex items-center gap-2">
                <FileText className="h-5 w-5 text-annotation" />
                <h2 className="font-semibold">Memories And Media</h2>
              </div>
              <div className="space-y-2">
                {media.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No memories are linked yet.</p>
                ) : (
                  media.slice(0, 6).map((item) => (
                    <p key={String(item._id)} className="border border-border px-3 py-2 text-sm">
                      {item.title}
                    </p>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>

        <section className="bg-muted px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <div className="mb-6">
              <h2 className="font-[family-name:var(--font-cormorant-garamond)] text-4xl font-semibold text-foreground">
                Historical And Local Context
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                These reports help connect the ancestor to towns, churches, work, migration, eras, buildings, and local history.
              </p>
            </div>
            {historicalContext.length === 0 ? (
              <div className="border border-border bg-card px-5 py-6 text-sm text-muted-foreground">
                No contextual research reports are linked to this public story yet.
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {historicalContext.slice(0, 6).map((entry) => (
                  <article key={String(entry._id)} className="border border-border bg-card px-5 py-5">
                    <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                      {entry.topic.replace(/_/g, " ")} · {entry.timePeriod.startYear}-{entry.timePeriod.endYear}
                    </p>
                    <h3 className="mt-2 font-semibold text-foreground">{entry.title}</h3>
                    <p className="mt-3 line-clamp-5 text-sm leading-6 text-muted-foreground">{entry.content}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="px-4 py-10 text-center sm:px-6 lg:px-8">
          <Button asChild variant="outline" className="border-[#9f5a2d66] text-annotation hover:bg-muted">
            <Link href="/">Learn about Assist With Family History</Link>
          </Button>
        </section>
      </main>
    </MarketingPage>
  );
}
