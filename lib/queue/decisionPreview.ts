import { mediaCardPreview } from "../media/cardPreview";

type PreviewPage = { promotableProposedCount: number; hasMore: boolean; nextCursor: string | null };

export async function previewBatch(cursor: string | null, pages: number, read: (cursor: string | null) => Promise<PreviewPage>) {
  let count = 0;
  for (let page = 0; page < pages; page++) {
    const result = await read(cursor);
    count += result.promotableProposedCount;
    if (!result.hasMore) return { count, hasMore: false };
    if (!result.nextCursor) throw new Error("Missing preview continuation");
    cursor = result.nextCursor;
  }
  return { count, hasMore: true };
}

type Memory = Parameters<typeof mediaCardPreview>[0] & {
  mediaState?: string;
  familySearchUrl?: string;
  externalOriginal?: {canonicalUrl?: string};
};

export function memoryLinks(item: Memory): { memoryHref?: string; thumbnail?: string } {
  if (item.mediaState && item.mediaState !== "ready") return {};
  const preview = mediaCardPreview(item);
  if (preview.held) return {
    memoryHref: "/api/media/" + encodeURIComponent(item._id) + "/file",
    thumbnail: item.b2Renditions || item.sizeBytes !== undefined ? preview.src : undefined,
  };
  // A remote reference is only opened by the person. Never embed it as a thumbnail.
  for (const reference of [item.familySearchUrl, item.externalOriginal?.canonicalUrl, item.url]) {
    if (!reference) continue;
    try {
      const url = new URL(reference);
      if (url.protocol === "https:" && !url.username && !url.password &&
          (url.hostname === "familysearch.org" || url.hostname.endsWith(".familysearch.org"))) {
        return { memoryHref: url.href };
      }
    } catch { /* A malformed legacy reference has no safe destination. */ }
  }
  return {};
}

export function confidenceReason({confidenceScore: score, confidenceBasis: basis}: {
  confidenceScore?: number; confidenceBasis?: string;
}) {
  const detail = score === undefined ? "No confidence score was recorded."
    : score < 7 ? `Confidence is ${score}/10. Automatic acceptance requires at least 7/10.`
    : `Current confidence is ${score}/10. The earlier decision still needs review.`;
  return basis ? `${detail} ${basis}` : detail;
}
