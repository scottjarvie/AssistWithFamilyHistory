/**
 * The Icon Pack subset: only listed v2 glyphs ship, the check fails closed, the
 * archival roles keep 3:1 in both themes, and motion stays opt-out and honest.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FolioIcon, type FolioIconId } from "../components/icons/FolioIcon";
import { GLYPHS, ICON_PACK_VERSION } from "../components/icons/glyphs.generated";
import subset from "../components/icons/subset.json";
import { HeritagePrompts } from "../components/marketing/HeritagePrompts";
import { RecordMap } from "../components/marketing/drawn/RecordMap";
import { PeopleExplorerView } from "../components/vault/PeopleExplorerView";
import { importsFullPack, inspect } from "./icon-pack.mjs";

const router = {} as AppRouterInstance;
const html = (node: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={router}>{node}</AppRouterContext.Provider>);
const icons = (markup: string) => [...markup.matchAll(/data-icon="([^"]+)"/g)].map(match => match[1]);

test("the generated subset holds exactly the listed v2 glyphs", async () => {
  assert.equal(ICON_PACK_VERSION, "2.0.0");
  assert.deepEqual(Object.keys(GLYPHS), subset.ids);
  assert.deepEqual((await inspect()).problems, []);
});

test("the check fails closed on unknown, unvendored, duplicate and stale ids", async () => {
  const problems = async (ids: string[]) => (await inspect({ subset: { site: "family-history", ids } })).problems.join("\n");
  assert.match(await problems([...subset.ids, "family-history-nonsense"]), /family-history-nonsense is not in the v2\.0\.0 catalog/);
  assert.match(await problems([...subset.ids, "plants-harvest"]), /plants-harvest is not in the v2\.0\.0 catalog/);
  assert.match(await problems([...subset.ids, subset.ids[0]]), /lists an id twice/);
  assert.match(await problems(subset.ids.slice(1)), /glyphs\.generated\.tsx is stale/);
  assert.match(await problems([...subset.ids, "family-history-birth"]), /family-history-birth is in subset\.json but nothing draws it/);
});

test("any direct import of the full pack is caught", () => {
  for (const source of [
    'import { PackIcon } from "@/components/iconPack";',
    "import { PackIcon } from '../iconPack/icons';",
    'export * from "./iconPack/index";',
    'const pack = await import("@/components/iconPack");',
    'const pack = require("../components/iconPack/catalog.json");',
    'import "@/components/iconPack";',
  ]) assert.ok(importsFullPack(source), source);
  for (const source of ['import { FolioIcon, type FolioIconId } from "@/components/icons/FolioIcon";', "// see components/iconPack", 'from "./iconPackage"']) {
    assert.ok(!importsFullPack(source), source);
  }
});

test("an icon is hidden from assistive technology unless it is labelled", () => {
  const plain = html(<FolioIcon id="family-history-census" />);
  assert.match(plain, /aria-hidden="true"/);
  assert.doesNotMatch(plain, /role="img"|<title>/);
  const labelled = html(<FolioIcon id="family-history-census" label="Census" />);
  assert.match(labelled, /role="img" aria-label="Census"/);
  assert.match(labelled, /<title>Census<\/title>/);
  assert.doesNotMatch(labelled, /aria-hidden/);
  assert.match(html(<FolioIcon id="ai-provenance" />), /--icon-stroke-width:1\.6/, "the site registry's stroke tweak reaches the glyph");
});

test("unknown icon ids render a neutral glyph, including inherited property names", () => {
  for (const id of ["family-history-nonsense", "constructor", "__proto__"]) {
    const markup = html(<FolioIcon id={id as FolioIconId} />);
    assert.match(markup, /aria-hidden="true"/);
    assert.match(markup, /<circle cx="12" cy="12" r="7"><\/circle>/);
  }
});

test("the homepage records, examples and first empty state wear their own glyphs", () => {
  assert.deepEqual(icons(html(<RecordMap />)), [
    "family-history-person-record", "family-history-census", "source-citation", "question-deep",
    "ai-provenance", "family-history-ancestor-place", "pencil-edit",
  ]);
  assert.deepEqual(icons(html(<HeritagePrompts />)), [
    "family-history-census", "family-history-ancestor-place", "family-history-source-conflict",
    "family-history-record-match", "family-history-family-tree", "family-history-person-record",
  ]);
  assert.deepEqual(icons(html(<PeopleExplorerView people={[]} firstStartEligible loadMoreHref={null} />)), ["family-history-family-tree"]);
});

const block = (css: string, selector: RegExp) => Object.fromEntries([...css.match(selector)![1].matchAll(/(--[a-z0-9-]+):\s*([^;]+);/gi)].map(m => [m[1], m[2].trim()]));
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test("icon ink and accents reach 3:1 on the wash and every surface, in Light and Dark", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const light = block(css, /:root,\s*\.dark \.light-island \{([^}]*)\}/);
  const dark = { ...light, ...block(css, /\r?\n\.dark\s*\{([^}]*)\}/) };
  for (const [name, roles] of [["light", light], ["dark", dark]] as const) {
    const paint = (role: string): string => {
      const value = roles[`--${role}`];
      assert.ok(value, `${name} --${role} is defined`);
      const alias = value.match(/^var\(--([a-z0-9-]+)\)$/)?.[1];
      return alias ? paint(alias) : value;
    };
    for (const mark of ["icon-pack-ink", "icon-pack-accent", "red-pencil"]) {
      for (const ground of ["icon-pack-soft", "background", "card", "surface-2"]) {
        const ratio = contrast(paint(mark), paint(ground));
        assert.ok(ratio >= 3, `${name}: ${mark} on ${ground} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test("icon motion is opt-out by default, lifts only for fine pointers and presses only real controls", () => {
  const css = readFileSync("components/icons/icon-pack.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const [still, moving] = css.split("@media (prefers-reduced-motion: no-preference)");
  assert.ok(moving, "motion sits in one no-preference block");
  assert.doesNotMatch(still, /transition|animation|:hover|:active/, "nothing moves outside it");
  assert.match(moving, /@media \(hover: hover\) and \(pointer: fine\) \{\s*\.folio-icon-host:hover/);
  assert.equal(moving.match(/:hover/g)?.length, 1, "the only hover rule is the gated one");
  assert.deepEqual(moving.match(/[^\s]+:active/g), [".folio-press:active"]);
  for (const file of ["components/marketing/drawn/HomeLanding.tsx", "components/vault/DashboardView.tsx"]) {
    const source = readFileSync(file, "utf8");
    const pressed = source.match(/<\w+[^>]*folio-press[^>]*>/g) ?? [];
    assert.ok(pressed.length > 0, file);
    for (const tag of pressed) assert.match(tag, /^<(?:SafeLink|Button)\b/, `${file}: press feedback belongs to a real control`);
  }
});
