import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { cache, type ReactNode } from "react";
import { BookOpen, ChevronDown, FileText, MapPinned, Milestone, ShieldCheck, Users } from "lucide-react";
import { api } from "@/convex/_generated/api";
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
    const issue = getConvexUnavailableState("this story");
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
        <article className="mx-auto max-w-3xl px-4 pb-10 pt-6 sm:px-6">
          <h1 className="font-display text-4xl font-semibold leading-[1.02] text-foreground [overflow-wrap:anywhere] sm:text-6xl">{story.title}</h1>
          {person ? <p className="mb-8 mt-3 text-lg text-muted-foreground">{person.displayName}{person.lifespan ? `, ${person.lifespan}` : ""}</p> : <div className="mb-8" />}
          <Prose markdown={story.content} variant="story" />
        </article>

        {/* What stands behind the story. A part with nothing in it is left out. */}
        <div className="mx-auto mb-12 max-w-3xl border-b border-border px-4 sm:px-6">
          <StoryPart icon={<ShieldCheck className="size-5 text-evidence" />} title="Sources" shown={5} rows={evidence.map(entry => ({
            key: String(entry.source._id), text: entry.source.title, note: `${entry.citations.length} citation${entry.citations.length === 1 ? "" : "s"}`,
          }))} />
          <StoryPart icon={<Users className="size-5 text-annotation" />} title="Family" shown={6} rows={linkedRelationships.map(relationship => ({ key: String(relationship._id), text: relationship.relatedName }))} />
          <StoryPart icon={<Milestone className="size-5 text-annotation" />} title="Events" shown={6} rows={events.map(event => ({ key: String(event._id), text: event.type, note: formatEventDate(event) }))} />
          <StoryPart icon={<MapPinned className="size-5 text-annotation" />} title="Places" shown={7} rows={places.map(place => ({ key: String(place._id), text: place.fullName || place.name }))} />
          <StoryPart icon={<FileText className="size-5 text-annotation" />} title="Photos and documents" shown={6} rows={media.map(item => ({ key: String(item._id), text: item.title }))} />
          <StoryPart icon={<BookOpen className="size-5 text-annotation" />} title="Life and times" shown={6} rows={historicalContext.map(entry => ({
            key: String(entry._id), text: entry.title, note: `${entry.topic.replace(/_/g, " ")} · ${entry.timePeriod.startYear}–${entry.timePeriod.endYear}`, body: entry.content,
          }))} />
        </div>
      </main>
    </MarketingPage>
  );
}

type StoryRow = { key: string; text: ReactNode; note?: string; body?: string };

/** One closed line with its count; opens to the first `shown` records behind the story (Taste Law 49). */
function StoryPart({ icon, title, rows, shown }: { icon: ReactNode; title: string; rows: StoryRow[]; shown: number }) {
  if (!rows.length) return null;
  return (
    <details className="group border-t border-border">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true">{icon}</span>
        <h2 className="font-sans text-base font-semibold text-foreground">{title}</h2>
        <span className="figure text-sm text-muted-foreground">{rows.length}</span>
        <ChevronDown aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <ul className="divide-y divide-border pb-4 text-sm">
        {rows.slice(0, shown).map(row => (
          <li key={row.key} className="py-2">
            <div className="flex flex-wrap justify-between gap-x-4"><span className="min-w-0 font-medium text-foreground [overflow-wrap:anywhere]">{row.text}</span>{row.note ? <span className="text-muted-foreground">{row.note}</span> : null}</div>
            {row.body ? <p className="mt-1 line-clamp-5 leading-6 text-muted-foreground">{row.body}</p> : null}
          </li>
        ))}
        {rows.length > shown ? <li className="py-2 text-muted-foreground">and {rows.length - shown} more</li> : null}
      </ul>
    </details>
  );
}
