import assert from "node:assert/strict";
import test from "node:test";
import { storyExcerpt, storyOpening, storyPlainText, storyStats, storyStatusLabel } from "../lib/stories/excerpt";

const STORY = "# TEST · Title\n\nTEST · Eliza was christened in **Bettiscombe** on 20 Nov 1825.[^1] She worked as a [glover](https://example.test).[^2]\n\n[^1]: TEST · register.\n[^2]: TEST · census.";

test("story text drops headings, links, emphasis and footnotes", () => {
  assert.equal(storyPlainText(STORY), "TEST · Eliza was christened in Bettiscombe on 20 Nov 1825. She worked as a glover.");
});

test("excerpts end on a sentence and stats count words and distinct citations", () => {
  assert.equal(storyExcerpt(STORY, 70), "TEST · Eliza was christened in Bettiscombe on 20 Nov 1825.");
  assert.deepEqual(storyStats(STORY), { words: 16, citations: 2 });
  assert.equal(storyStatusLabel("draft"), "Draft · ready to review");
});

test("comments, HTML, link definitions and whole footnote bodies never reach an excerpt", () => {
  const draft = [
    "TEST · Opening line.",
    "<!-- TEST · private note about a living cousin -->",
    "<span class=\"x\">TEST · Second line.</span>",
    "",
    "[^1]: TEST · footnote first line",
    "    TEST · indented private continuation",
    "",
    "    TEST · second indented paragraph",
    "[ref]: https://example.test/private",
    "TEST · Closing line.",
    "<!-- TEST · unclosed private comment",
  ].join("\n");
  const text = storyPlainText(draft);
  assert.equal(text, "TEST · Opening line. TEST · Second line. TEST · Closing line.");
  assert.ok(!/private|footnote|example\.test/.test(storyExcerpt(draft, 40)));
});

test("quoted footnotes and multi-line reference titles stay out of the prose", () => {
  const draft = [
    "> TEST · A quoted line from the letter.",
    "> [^2]: TEST · PRIVATE quoted note",
    ">     TEST · PRIVATE quoted continuation",
    "",
    "[letter]: https://example.test/letter",
    "    \"TEST · PRIVATE reference title\"",
    "TEST · After the quote.",
  ].join("\n");
  assert.equal(storyPlainText(draft), "TEST · A quoted line from the letter. TEST · After the quote.");
});

test("a story opening carries the excerpt and counts, never the body", () => {
  const opening = storyOpening({ _id: "s1", title: "TEST · Story", status: "draft", content: "TEST · First sentence. " + "TEST · more words here. ".repeat(60) + "\n\n<!-- PRIVATE -->\n[^1]: PRIVATE_note" }, 120);
  assert.deepEqual(Object.keys(opening).sort(), ["excerpt", "id", "status", "title", "words"]);
  assert.ok(opening.excerpt.length <= 121);
  assert.doesNotMatch(JSON.stringify(opening), /PRIVATE/);
});
