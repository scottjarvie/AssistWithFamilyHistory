import type { MetadataRoute } from "next";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { getConvexClient, isConvexConfigured } from "@/lib/convex/server";
import { logServerFailure } from "@/lib/server/safeLog";
import { publicStoryPath } from "@/lib/stories/slug";
import { SITE_URL } from "@/lib/site";

// Re-check publication and indexing on each sitemap request.
export const dynamic = "force-dynamic";

const publicRoutes = [
  "/",
  "/about",
  "/ai",
  "/contact",
  "/delete-account",
  "/extension",
  "/features",
  "/features/source-docs",
  "/feedback",
  "/ideas-and-usage",
  "/privacy",
  "/roadmap",
  "/support",
  "/terms",
  "/updates",
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = publicRoutes.map(route => ({ url: `${SITE_URL}${route}` }));
  if (!isConvexConfigured()) return pages;

  try {
    const stories = new Set<string>();
    let cursor: string | null = null;
    do {
      const result: FunctionReturnType<typeof api.vault.listIndexableStorySlugs> = await getConvexClient().query(api.vault.listIndexableStorySlugs, { cursor });
      for (const slug of result.slugs) stories.add(`${SITE_URL}${publicStoryPath(slug)}`);
      cursor = result.isDone ? null : result.continueCursor;
    } while (cursor && stories.size < 50_000 - pages.length);

    return [...pages, ...[...stories].slice(0, 50_000 - pages.length).map(url => ({ url }))];
  } catch (error) {
    logServerFailure("sitemap.indexable_stories_unavailable", { route: "sitemap" }, error);
    return pages;
  }
}
