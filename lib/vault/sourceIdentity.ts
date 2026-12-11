const ignoredQuery = /^(utm_.*|fbclid|gclid|lang|locale)$/i;

export function normalizeSourceUrl(url?: string): string | undefined {
  if (!url?.trim()) return undefined;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    if (parsed.hostname === "www.familysearch.org") parsed.hostname = "familysearch.org";
    parsed.hash = "";
    if (parsed.pathname !== "/") parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    for (const key of [...parsed.searchParams.keys()]) {
      if (ignoredQuery.test(key)) parsed.searchParams.delete(key);
    }
    parsed.searchParams.sort();
    // Assign even an empty query to remove a bare trailing question mark.
    parsed.search = parsed.searchParams.toString();
    return parsed.href;
  } catch {
    return undefined;
  }
}

export type SourceIdentityInput = {
  url?: string | null;
  fsId?: string;
  importKey?: string;
  externalIds?: readonly { system?: string; value?: string; id?: string; url?: string }[];
};

export function extractSourceArkKey(input: SourceIdentityInput): string | undefined {
  const values = [input.url, input.fsId, input.importKey,
    ...(input.externalIds ?? []).flatMap(id => [id.value, id.id, id.url])];
  for (const value of values) {
    if (!value) continue;
    // Decode one URL-escaped representation without losing a literal ARK on malformed input.
    const decoded = value.replace(/%3a/gi, ":").replace(/%2f/gi, "/");
    const match = decoded.match(/\bark:\/61903\/\d+:\d+:[a-z\d]+(?:-[a-z\d]+)*/i);
    if (match) return match[0].toLowerCase();
  }
  return undefined;
}

export function sourceIdentityFields(input: SourceIdentityInput) {
  return {
    normalizedUrl: normalizeSourceUrl(input.url ?? undefined),
    arkKey: extractSourceArkKey(input),
  };
}
