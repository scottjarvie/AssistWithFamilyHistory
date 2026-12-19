import { storyExcerpt, storyStats } from "@/lib/stories/excerpt";
import { publicStoryPath } from "@/lib/stories/slug";

/** The fields the dashboard reads from a Stories index row. Never spread a backend row into the page. */
type IndexedStory = {
  _id: unknown; title: string; content: string; status: string; updatedAt?: number; publicSlug?: string;
  person?: { displayName?: string; routeId?: string } | null;
};

/**
 * The dashboard's featured life story, projected on the server.
 * Only a published story, which has passed publish review, shows its opening.
 * A draft is named without any of its text, so an unreviewed draft about a
 * possibly living person never reaches the page.
 */
export type FeaturedStory = {
  kind: "published" | "draft";
  id: string;
  title: string;
  person?: string;
  personHref?: string;
  excerpt?: string;
  words: number;
  citations: number;
  updatedAt?: number;
  publicHref?: string;
  /** Drafts waiting behind this one, when known. */
  otherDrafts?: number;
};

export function pickFeaturedStory(published: readonly IndexedStory[], newest: readonly IndexedStory[], draftCount?: number): FeaturedStory | null {
  const story = published.find(row => row.status === "published") ?? newest[0];
  if (!story) return null;
  const isPublished = story.status === "published";
  const { words, citations } = storyStats(story.content);
  const id = String(story._id);
  const routeId = story.person?.routeId;
  return {
    kind: isPublished ? "published" : "draft",
    id,
    title: story.title,
    person: story.person?.displayName || undefined,
    personHref: routeId ? `/app/people/${encodeURIComponent(routeId)}` : undefined,
    excerpt: isPublished ? storyExcerpt(story.content, 420) || undefined : undefined,
    words,
    citations,
    updatedAt: story.updatedAt,
    publicHref: isPublished ? publicStoryPath(story.publicSlug ?? id) : undefined,
    otherDrafts: typeof draftCount === "number" ? Math.max(0, draftCount - (isPublished ? 0 : 1)) : undefined,
  };
}
