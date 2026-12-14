/**
 * The public homepage's example Fan Chart, product previews and landing page:
 * clearly labelled invented sample data, Ink & Pencil trust cues, the four
 * lineage hues, and markup free of undefined/NaN.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SAMPLE_ANCESTORS,
  SAMPLE_FAMILY_LABEL,
  SAMPLE_LOUPE_FACT,
  SAMPLE_TIMELINE,
  sampleLine,
} from "../components/marketing/drawn/content";
import { SampleFanChart } from "../components/marketing/drawn/SampleFanChart";
import { SampleAtlasPreviews } from "../components/marketing/drawn/SampleAtlasPreviews";
import { HomeLanding, buildSampleMap } from "../components/marketing/drawn/HomeLanding";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const count = (text: string, pattern: RegExp) => text.match(new RegExp(pattern, "g"))?.length ?? 0;

test("sample family is a complete, clearly invented four-generation pedigree", () => {
  assert.match(SAMPLE_FAMILY_LABEL, /^Example family · /);
  assert.deepEqual(SAMPLE_ANCESTORS.map(person => person.id), Array.from({ length: 15 }, (_, i) => i + 1));
  // Everyone in the example has died: no living-person details on a public page.
  for (const person of SAMPLE_ANCESTORS) {
    assert.ok(person.died && person.died !== "Living", `${person.name} must not read as living`);
    const year = Number.parseInt(person.born.replace(/\D+/g, ""), 10);
    assert.ok(year < 1910, `${person.name} is born long enough ago to be historical`);
  }
  assert.equal(SAMPLE_ANCESTORS.filter(person => person.status === "unsourced").length, 1, "exactly one pencilled hypothesis");
  assert.equal(SAMPLE_ANCESTORS.filter(person => person.status === "conflict").length, 1, "exactly one red-pencil conflict");
  for (const person of SAMPLE_ANCESTORS) {
    if (person.status === "unsourced") assert.equal(person.citations.length, 0);
    else assert.ok(person.citations.length > 0, `${person.name} cites a source`);
  }
  assert.deepEqual([4, 5, 6, 7].map(sampleLine), ["pat-pat", "pat-mat", "mat-pat", "mat-mat"]);
  assert.deepEqual([8, 10, 12, 14].map(sampleLine), ["pat-pat", "pat-mat", "mat-pat", "mat-mat"]);
  assert.equal(sampleLine(2), null);
});

test("SampleFanChart: labelled example, interactive wedges, Ink & Pencil cues and four lineage hues", () => {
  const markup = html(<SampleFanChart />);
  assert.match(markup, /Example family · The Aldridge–Kerr line/);
  assert.match(markup, /Invented for illustration/);
  assert.equal(count(markup, /role="button"/), 15, "every ancestor is a wedge button");
  assert.equal(count(markup, /aria-pressed="true"/), 1, "one wedge is selected");
  assert.equal(count(markup, /aria-pressed="false"/), 14);
  assert.equal(count(markup, /tabindex="0"/), 1, "roving focus: one tab stop into the fan");
  for (const line of ["pat-pat", "pat-mat", "mat-pat", "mat-mat"]) {
    assert.equal(count(markup, new RegExp(`data-line="${line}"`)), 3, `${line} covers a grandparent and two great-grandparents`);
  }
  assert.equal(count(markup, /data-status="unsourced"/), 1, "one pencilled hypothesis");
  assert.equal(count(markup, /data-status="conflict"/), 1, "one conflicting birth year");
  assert.match(markup, /class="fh-fan-conflict"[^>]*>≠</);
  for (const status of ["sourced", "unsourced", "conflict"]) assert.match(markup, new RegExp(`data-trust="${status}"`));
  // The inline card opens on the father, with his citation and verbatim excerpt.
  assert.match(markup, /id="fh-fan-card-name">Thomas Aldridge</);
  assert.match(markup, /Verified by 2 sources/);
  assert.match(markup, /<q>Thomas, son of William &amp; Ann Aldridge/);
  assert.doesNotMatch(markup, /role="dialog"/, "the hero card never pops up");
});

test("SampleFanChart: the card shows each trust state in place", () => {
  const conflict = html(<SampleFanChart initialId={14} />);
  assert.match(conflict, /id="fh-fan-card-name">Hugh Muir</);
  assert.match(conflict, /Competing claims: born 1824 or 1826/);
  assert.match(conflict, /Mother’s mother’s line/);
  const pencil = html(<SampleFanChart initialId={11} />);
  assert.match(pencil, /id="fh-fan-card-name">Hannah Firth</);
  assert.match(pencil, /Not sourced yet/);
  assert.doesNotMatch(pencil, /aria-label="Sources"/, "a hypothesis lists no sources");
  const fallback = html(<SampleFanChart initialId={99} />);
  assert.match(fallback, /id="fh-fan-card-name">Margaret Aldridge</);
});

test("SampleAtlasPreviews: offline map, timeline events and the Source Loupe fact", () => {
  const map = buildSampleMap();
  assert.ok(map.countries.some(country => country.name === "United Kingdom" && country.shaded));
  assert.ok(map.countries.some(country => country.name === "Canada" && country.shaded));
  assert.ok(map.countries.length < 40, "only countries in view are sent to the page");
  assert.equal(map.moves.length, 4);
  assert.deepEqual(map.moves.map(move => move.view), ["isles", "isles", "journey", "journey"]);
  for (const box of Object.values(map.views)) {
    assert.ok([box.x, box.y, box.width, box.height].every(Number.isFinite));
    assert.ok(Math.abs(box.width / box.height - 2.2) < 0.05, "both extents share one aspect ratio");
  }

  const markup = html(<SampleAtlasPreviews map={map} />);
  assert.match(markup, /class="fh-map-svg"/);
  assert.match(markup, /viewBox="[\d.]+ [\d.]+ [\d.]+ [\d.]+"/);
  assert.equal(count(markup, /class="fh-map-land fh-map-shaded"/), 2);
  assert.equal(count(markup, /class="fh-map-route( fh-map-route-active)?"/), 4);
  assert.match(markup, /aria-label="Map extent"/);

  const events = SAMPLE_TIMELINE.reduce((total, track) => total + track.events.length, 0);
  assert.equal(count(markup, /class="fh-tl-event"/), events);
  for (const glyph of ["✱", "⚭", "†"]) assert.ok(markup.includes(glyph), `timeline marks ${glyph}`);
  assert.match(markup, /data-event="census"/);
  assert.match(markup, /class="fh-tl-gap"/, "source gaps are hatched");
  assert.match(markup, /1907–1920: no record found yet/);

  assert.match(markup, /data-fact="sourced"/);
  assert.match(markup, /data-fact="conflict"/);
  assert.match(markup, /data-fact="unsourced"/);
  assert.ok(markup.includes(SAMPLE_LOUPE_FACT.value));
  assert.match(markup, /aria-haspopup="dialog"/, "the fact opens the Source Loupe");
});

test("HomeLanding renders the hero, previews and existing sections with no undefined or NaN", () => {
  const markup = html(<HomeLanding />);
  assert.match(markup, /Assisting your AI to assist you with family history/);
  assert.match(markup, /<h1 id="fh-hero-heading">Every family story <em>starts with a clue\.<\/em><\/h1>/);
  assert.match(markup, /href="\/sign-up"[^>]*>Start your private vault</);
  assert.ok(markup.indexOf("fh-fan-svg") < markup.indexOf("fh-previews"), "the fan leads; previews follow");
  assert.match(markup, /id="connect"/);
  assert.doesNotMatch(markup, /undefined|NaN/);
  // No invented testimonials or user counts on the homepage.
  assert.doesNotMatch(markup, /testimonial|\b\d[\d,]* (?:families|users|researchers)\b/i);
});

test("homepage sources stay free of generic decoration and keep 44px phone targets", () => {
  const css = readFileSync("components/marketing/drawn/home.css", "utf8");
  assert.doesNotMatch(css, /background-clip:\s*text/, "no gradient text");
  assert.match(css, /\.fh-fan-stage\s*\{[\s\S]*min-width:\s*0;/, "fan stage never expands past its grid track");
  assert.match(css, /\.fh-fan-scroll\s*\{[\s\S]*overflow-x:\s*auto;/, "narrow fan scrolls without page overflow");
  assert.match(css, /@media \(max-width:\s*560px\),\s*\(pointer:\s*coarse\)\s*\{[\s\S]*\.fh-fan-svg\s*\{[\s\S]*min-width:\s*520px;/, "fan wedges keep >= 44px touch targets on phones and coarse pointers");
  assert.match(css, /\.fh-ai-note a\s*\{[\s\S]*min-height:\s*44px;[\s\S]*min-width:\s*44px;/, "/ai.txt link keeps 44x44px touch target");
  const footer = readFileSync("components/layout/Footer.tsx", "utf8");
  assert.ok(!footer.includes('min-h-11 items-center'), "footer links carry min-w-11 alongside min-h-11");
  for (const file of ["SampleFanChart.tsx", "SampleAtlasPreviews.tsx", "HomeLanding.tsx"]) {
    const source = readFileSync(`components/marketing/drawn/${file}`, "utf8");
    assert.doesNotMatch(source, /\p{Extended_Pictographic}️/u, `${file} has no emoji badges`);
    assert.doesNotMatch(source, /uppercase|tracking-widest/, `${file} has no decorative kickers`);
  }
});
