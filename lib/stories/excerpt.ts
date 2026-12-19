/** Plain-text helpers for showing a story's opening on the person page. */

/**
 * Drops footnote and link-reference definitions with every indented or blank continuation line
 * (a note's body or a reference's title), so none of it reads as prose.
 */
function withoutDefinitions(markdown: string) {
  const kept: string[] = [];
  let inDefinition = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^ {0,3}\[[^\]]+\]:/.test(line)) { inDefinition = true; continue; }
    if (inDefinition && (/^\s*$/.test(line) || /^(?: {2,}|\t)/.test(line))) continue;
    inDefinition = false;
    kept.push(line);
  }
  return kept.join("\n");
}

/** Strips Markdown to readable text: no comments, HTML, headings, links, images, footnotes or emphasis. */
export function storyPlainText(markdown: string) {
  const unquoted = markdown
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    // Blockquote markers go first, so a quoted footnote or reference is still recognised as one.
    .replace(/^(?: {0,3}>[ \t]?)+/gm, "");
  return withoutDefinitions(unquoted)
    .replace(/<[^>\n]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+.*$/gm, " ")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The opening of a story, cut at a sentence end near `max` characters. */
export function storyExcerpt(markdown: string, max = 360) {
  const text = storyPlainText(markdown);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > max * 0.5 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" ")).trimEnd()}…`;
}

/** Word count and distinct citation markers ([^1] footnotes or [1] numeric refs). */
export function storyStats(markdown: string) {
  const words = storyPlainText(markdown).split(" ").filter(Boolean).length;
  const footnotes = new Set(markdown.match(/\[\^[^\]]+\](?!:)/g) ?? []);
  const numeric = new Set(markdown.match(/\[\d{1,3}\](?!\()/g) ?? []);
  return { words, citations: Math.max(footnotes.size, numeric.size) };
}

/** "AI draft · ready to review" or "Published". */
export function storyStatusLabel(status: string) {
  if (status === "published") return "Published";
  if (status === "draft") return "Draft · ready to review";
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");
}

/** A story's opening for a card: only the cleaned excerpt and counts, never the body. Built on the server. */
export type StoryOpening = { id: string; title: string; status: string; words: number; excerpt: string };
export function storyOpening(story: { _id: unknown; title: string; status: string; content: string }, max = 480): StoryOpening {
  return { id: String(story._id), title: story.title, status: story.status, words: storyStats(story.content).words, excerpt: storyExcerpt(story.content, max) };
}
