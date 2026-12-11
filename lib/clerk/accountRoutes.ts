const PUBLIC_PAGES = new Set([
  "",
  "_not-found",
  "/_not-found",
  "about",
  "ai",
  "contact",
  "delete-account",
  "extension",
  "features",
  "features/source-docs",
  "feedback",
  "ideas-and-usage",
  "privacy",
  "roadmap",
  "support",
  "terms",
  "updates",
]);

/** Routes with account consumers, and any new route by default, get the full runtime. */
export function defersAccountRuntime(segments: readonly string[]): boolean {
  return PUBLIC_PAGES.has(segments.join("/")) ||
    (segments[0] === "stories" && segments.length === 2);
}
