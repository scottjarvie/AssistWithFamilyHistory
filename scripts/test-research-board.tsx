import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ResearchBoard } from "../components/vault/ResearchBoard";

test("open questions sort by priority, answered ones fold away, and empty searches are recorded as findings", () => {
  const html = renderToStaticMarkup(<ResearchBoard
    tasks={[
      { _id: "a", title: "TEST · low lead", type: "other", status: "todo", priority: "low" },
      { _id: "b", title: "TEST · high lead", type: "record_search", status: "todo", priority: "high", suggestedSources: ["TEST · archive"] },
      { _id: "c", title: "TEST · answered", type: "verification", status: "done", priority: "high" },
    ]}
    log={[{ _id: "l", summary: "TEST · searched", activityType: "record_search", updatedAt: 1, negativeSearch: { searchedTarget: "TEST · registry", resultKind: "not_found" } }]}
  />);
  assert.ok(html.indexOf("TEST · high lead") < html.indexOf("TEST · low lead"));
  assert.match(html, /2 open · 1 done/);
  assert.match(html, /Where to look:/);
  assert.match(html, /Searched <span[^>]*>TEST · registry<\/span>: nothing found/);
});

test("long questions and extra places to look stay reachable, and authorship comes from the recorded actor only", () => {
  const long = `TEST · ${"a long lead ".repeat(30)}`;
  const html = renderToStaticMarkup(<ResearchBoard
    tasks={[{ _id: "a", title: "TEST · lead", description: long, type: "other", status: "todo", priority: "high", suggestedSources: ["s1", "s2", "s3", "s4", "s5", "s6"] }]}
    log={[
      { _id: "m", summary: "TEST · model only", activityType: "note", updatedAt: 2, model: "TEST-model", outputRefs: ["r1", "r2"] },
      { _id: "y", summary: "TEST · by your AI", activityType: "note", updatedAt: 1, creationProvenance: { actorKind: "chosen_ai" } },
    ]}
  />);
  assert.match(html, /Read the whole question/);
  assert.match(html, />s6</);
  assert.equal((html.match(/Your AI/g) ?? []).length, 1);
  assert.doesNotMatch(html, /by AI/);
  // Internal references are not counted as "links".
  assert.doesNotMatch(html, /links?</);
});

test("a short description is never clamped", () => {
  const html = renderToStaticMarkup(<ResearchBoard tasks={[{ _id: "s", title: "TEST · short", description: `TEST · ${"word ".repeat(20)}`, type: "other", status: "todo", priority: "low" }]} log={[]} />);
  assert.doesNotMatch(html, /line-clamp-3/);
});

test("findings past the first five stay on the board with their search details", () => {
  const log = Array.from({ length: 7 }, (_, i) => ({
    _id: `l${i}`, summary: `TEST · finding ${i}`, activityType: "search", createdAt: 1_700_000_000_000 - i * 1000,
    ...(i === 5 ? { negativeSearch: { searchedTarget: "TEST · 1841 census", queryUsed: "TEST · Spurdle Dorset", resultKind: "no_match" } } : {}),
  }));
  const html = renderToStaticMarkup(<ResearchBoard tasks={[]} log={log as never} />);
  assert.match(html, /Earlier findings/);
  assert.match(html, /TEST · finding 5/);
  assert.match(html, /TEST · 1841 census/);
  assert.match(html, /TEST · Spurdle Dorset/);
});
