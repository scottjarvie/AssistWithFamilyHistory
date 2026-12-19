"use client";

import { useEffect, useRef, useState } from "react";
import { loadPersonStoryOpening, loadPersonStoryPage } from "@/app/app/people/actions";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { ChevronRight } from "lucide-react";
import { storyExcerpt, storyStats, storyStatusLabel, type StoryOpening } from "@/lib/stories/excerpt";
import { ProseChunk as Prose, preloadProse } from "@/components/prose/ProseChunk";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Doc, Id } from "@/convex/_generated/dataModel";
import { PERSON_STORY_PAGE_SIZE } from "@/lib/records/personStories";
import { publicStoryPath } from "@/lib/stories/slug";
import { subscribeRecordFragment } from "@/lib/records/navigation";

type Story = Pick<Doc<"stories">, "_id" | "title" | "type" | "status" | "content" | "publicSlug">;

/** The address of one story on the person page: opens the Stories tab with that story expanded. */
export const storyFragment = (storyId: string) => `record-story-${storyId}`;

/** Opens and scrolls to the story named in the address, e.g. from the Overview's "Read the full story". */
function useOpenFromHash(storyId: string) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== `#${storyFragment(storyId)}` || !ref.current) return;
      ref.current.open = true;
      requestAnimationFrame(() => ref.current?.closest("[data-story-card]")?.scrollIntoView({ block: "start" }));
    };
    open();
    // The record tabs change the address with pushState, which fires no hashchange; this hears both.
    return subscribeRecordFragment(open);
  }, [storyId]);
  return ref;
}

export function PersonStoryCards({ stories }: { stories: Story[] }) {
  return stories.map(story => <PersonStoryCard key={String(story._id)} story={story} />);
}

function PersonStoryCard({ story }: { story: Story }) {
    const { words, citations } = storyStats(story.content);
    const published = story.status === "published";
    const details = useOpenFromHash(String(story._id));
    return (
      <Card id={storyFragment(String(story._id))} data-story-card="" className="scroll-mt-20 border-border">
        <CardHeader className="gap-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 font-semibold ${published ? "bg-evidence-surface text-evidence" : "bg-annotation-surface text-annotation"}`}>{storyStatusLabel(story.status)}</span>
            <span className="figure text-muted-foreground">{story.type.replace(/_/g, " ")} · {words.toLocaleString("en-US")} words{citations ? ` · ${citations} ${citations === 1 ? "citation" : "citations"}` : ""}</span>
          </div>
          <CardTitle role="heading" aria-level={2} className="font-serif text-2xl leading-tight">{story.title}</CardTitle>
          <CardDescription className="line-clamp-3 text-[15px] leading-7 text-foreground/85">{storyExcerpt(story.content, 420)}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <details ref={details} className="group/story border-t border-border pt-2">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden">Read the whole story<ChevronRight aria-hidden="true" className="size-4 transition-transform group-open/story:rotate-90 motion-reduce:transition-none" /></summary>
            <Prose markdown={story.content} variant="compact" className="max-w-[68ch] text-[15px] leading-7" />
          </details>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="outline" size="sm">
              <SafeLink href={`/app/stories/${story._id}`}>{published ? "Open in Story Studio" : "Review in Story Studio"}</SafeLink>
            </Button>
            {published && (
              <Button asChild variant="outline" size="sm">
                <SafeLink href={publicStoryPath(story.publicSlug ?? String(story._id))} target="_blank">Open public page</SafeLink>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
}

/** The newest story's opening, for the person Overview: a life story first, database second. The excerpt is cut on the server. */
export function PersonStoryExcerpt({ personId, storyId, owner, preview }: { personId: Id<"persons">; storyId?: Id<"stories">; owner?: string; preview?: StoryOpening }) {
  const [loaded, setLoaded] = useState<StoryOpening | null | "failed" | undefined>(preview ?? undefined);
  useEffect(() => {
    if (preview || !storyId || !owner) return;
    let current = true;
    loadPersonStoryOpening(personId, storyId, owner).then(opening => { if (current) setLoaded(opening); }, () => { if (current) setLoaded("failed"); });
    return () => { current = false; };
  }, [personId, storyId, owner, preview]);
  if (!storyId && !preview) return null;
  if (loaded === undefined) return <p role="status" className="text-sm text-muted-foreground">Loading life story…</p>;
  if (loaded === "failed") return <p className="text-sm text-muted-foreground">The life story could not be loaded just now. <SafeAnchor href={`#${storyFragment(String(storyId))}`} className="text-primary underline">Open it in Stories</SafeAnchor>.</p>;
  if (!loaded) return null;
  return <section aria-labelledby="overview-life-story" className="border-l-2 border-gold pl-4">
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span className="font-semibold text-foreground">Life story</span><span>{storyStatusLabel(loaded.status)}</span><span className="figure">· {loaded.words.toLocaleString("en-US")} words</span></p>
    <h2 id="overview-life-story" className="mt-1 font-serif text-xl leading-snug">{loaded.title}</h2>
    <p className="mt-2 line-clamp-4 max-w-[68ch] text-[15px] leading-7 text-foreground/85">{loaded.excerpt}</p>
    <SafeAnchor href={`#${storyFragment(loaded.id)}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">Read the full story</SafeAnchor>
  </section>;
}

export function DeferredPersonStoryCards({ personId, storyIds, owner }: {
  personId: Id<"persons">;
  storyIds: Id<"stories">[];
  owner: string;
}) {
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ stories: Story[]; completedOffset: number; failed: boolean }>({
    stories: [], completedOffset: -1, failed: false,
  });

  useEffect(() => {
    let current = true;
    const ids = storyIds.slice(offset, offset + PERSON_STORY_PAGE_SIZE);
    async function load() {
      try {
        // The Markdown renderer downloads alongside the stories, so cards render as soon as both arrive.
        const [page] = await Promise.all([loadPersonStoryPage(personId, ids, owner), preloadProse()]);
        if (page && current) {
          setResult(previous => ({ stories: [...previous.stories.slice(0, offset), ...page], completedOffset: offset, failed: false }));
          return;
        }
      } catch {
        // The session or a story may have changed since the Overview loaded.
      }
      if (current) setResult(previous => ({ ...previous, completedOffset: offset, failed: true }));
    }
    void load();
    return () => { current = false; };
  }, [offset, owner, personId, storyIds]);

  const pending = result.completedOffset !== offset;
  return <>
    <PersonStoryCards stories={result.stories} />
    {pending ? <p role="status" className="text-sm text-muted-foreground">Loading stories…</p>
      : result.failed ? <p role="alert" className="text-sm text-annotation">Failed to load stories. Reload this person to continue.</p>
      : result.stories.length < storyIds.length && (
        <Button variant="outline" onClick={() => setOffset(result.stories.length)}>Show more stories</Button>
      )}
  </>;
}
