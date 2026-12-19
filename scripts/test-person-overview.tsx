import { readFileSync } from "node:fs";
import React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PersonFamilyStrip } from "../components/vault/PersonFamilyStrip";
import type { Relative } from "../components/vault/PersonHeader";

const relative = (id: string, group: string, label: string, qualifier: string | null = null): Relative => ({ id, name: `TEST · ${id}`, href: `/app/people/${id}`, rejected: false, role: { group, label, qualifier } as unknown as Relative["role"] });

test("the family strip says Partners unless every partner is a recorded spouse", () => {
  const partner = renderToStaticMarkup(<PersonFamilyStrip relatives={[relative("a", "partner", "Partner"), relative("b", "partner", "Wife")]} />);
  assert.match(partner, />Partners</);
  assert.doesNotMatch(partner, />Spouses</);
  const spouses = renderToStaticMarkup(<PersonFamilyStrip relatives={[relative("b", "partner", "Wife")]} />);
  assert.match(spouses, />Spouses</);
});

test("guardians and wards are not listed as parents or children", () => {
  const html = renderToStaticMarkup(<PersonFamilyStrip relatives={[relative("g", "parent", "Guardian", "guardian"), relative("w", "child", "Ward", "guardian"), relative("m", "parent", "Mother")]} />);
  assert.doesNotMatch(html, /TEST · w/);
  assert.doesNotMatch(html, /TEST · g/);
  assert.match(html, /TEST · m/);
});

test("the Overview loads a story's opening only for people confirmed deceased", () => {
  const view = readFileSync("components/vault/PersonWorkspaceView.tsx", "utf8");
  assert.match(view, /storyExcerptAllowed = workspace\.person\.living === false && !workspace\.person\.livingStatusUnknown/);
  assert.match(view, /\{storyExcerptAllowed && \(storyTab\.ids\.length \|\| previewStories\.length\) \? <PersonStoryExcerpt/);
});
