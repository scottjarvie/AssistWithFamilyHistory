import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { pickFeaturedStory } from "../lib/vault/featuredStory";
import { FeaturedStoryCard } from "../components/vault/DashboardView";

const story = (id: string, status: string, content: string, extra = {}) => ({ _id: id, title: `TEST · ${id}`, content, status, updatedAt: 1_700_000_000_000, person: { displayName: "TEST · Eliza Spurdle", routeId: "TEST-ELIZA" }, ...extra });
const PUBLISHED = "TEST · Eliza was christened at Bettiscombe in 1825.[^1] She worked as a glover.\n\n[^1]: TEST · register.";
const DRAFT = "TEST · PRIVATE draft words about a living cousin.";

test("a published story is featured with its cleaned opening and links", () => {
  const featured = pickFeaturedStory([story("pub", "published", PUBLISHED, { publicSlug: "eliza" })], [story("draft", "draft", DRAFT), story("pub", "published", PUBLISHED)], 3)!;
  assert.equal(featured.kind, "published");
  assert.equal(featured.excerpt, "TEST · Eliza was christened at Bettiscombe in 1825. She worked as a glover.");
  assert.equal(featured.personHref, "/app/people/TEST-ELIZA");
  assert.equal(featured.otherDrafts, 3);
  const html = renderToStaticMarkup(<FeaturedStoryCard story={featured} />);
  assert.match(html, /Featured life story/);
  assert.match(html, /href="\/app\/stories\/pub"/);
  assert.match(html, /Open TEST · Eliza Spurdle’s dossier/);
  assert.match(html, /3 drafts waiting for review/);
});

test("with nothing published, the newest draft is named but never quoted", () => {
  const featured = pickFeaturedStory([], [story("draft", "draft", DRAFT)], 1)!;
  assert.equal(featured.kind, "draft");
  assert.equal(featured.excerpt, undefined);
  assert.equal(featured.otherDrafts, 0);
  assert.doesNotMatch(JSON.stringify(featured), /PRIVATE/);
  const html = renderToStaticMarkup(<FeaturedStoryCard story={featured} />);
  assert.doesNotMatch(html, /PRIVATE/);
  assert.match(html, /Review the draft/);
  assert.doesNotMatch(html, /waiting for review/);
});

test("no stories means no card", () => {
  assert.equal(pickFeaturedStory([], []), null);
});
