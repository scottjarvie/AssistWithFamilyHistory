#!/usr/bin/env node
/**
 * @fileoverview Verify the synced Assist Icon Pack and build Family History's lean subset.
 *
 * `components/iconPack/` is an exact copy of Assist With Life's pack, written
 * by Life's `scripts/sync-icon-pack.mjs`. Its glyphs live in object literals
 * that hold all 380 drawings, so importing `PackIcon` anywhere ships every
 * glyph to that page. Family History never imports the pack at runtime. This
 * script reads it at build time and writes only the glyphs the site draws to
 * `components/icons/glyphs.generated.tsx`.
 *
 *   pnpm check:icons   verify, write nothing (part of `check:contracts`, so
 *                      also of `pnpm verify` and CI)
 *   pnpm icons:build   rewrite the generated subset after changing
 *                      `components/icons/subset.json`
 *
 * The check fails when:
 *   - the synced copy is not the exact v2.0.0 release, or any file was edited
 *   - a subset id is unknown, not crafted, unused, or from another site's pack
 *   - the generated file is stale
 *   - app code imports `components/iconPack` directly (the whole pack would ship)
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACK = path.join(ROOT, "components/iconPack");
const ICONS = path.join(ROOT, "components/icons");
const SUBSET = path.join(ICONS, "subset.json");
const OUT = path.join(ICONS, "glyphs.generated.tsx");
const EXPECTED = {
  kit: "assist-icon-pack",
  version: "2.0.0",
  // Digest of icon-pack-sync.json as released (Assist With Life 704e83f). Pinning
  // it stops a glyph and its checksum from being edited together.
  receipt: "8c8b0fb4710e585f914bffccaa2964982fbe7f49ebe26146a6d476c48099c2dd",
};
/** Everything that can end up in a bundle. Docs, tests and scripts may name the pack. */
const APP_CODE = ["app", "components", "convex", "extension", "features", "lib", "proxy.ts"];
const ROLES = {
  "var(--icon-ink, currentColor)": "ink",
  "var(--icon-accent, currentColor)": "accent",
  "var(--icon-fill-soft, transparent)": "soft",
};

const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const rel = (file) => path.relative(ROOT, file);

/** The checksum record must name every module, and every module must match it. */
function verifyReceipt() {
  const recorded = read(path.join(PACK, "icon-pack-sync.json"));
  const receipt = JSON.parse(recorded);
  const problems = [];
  if (sha256(recorded) !== EXPECTED.receipt) problems.push(`icon-pack-sync.json is not the released v${EXPECTED.version} record`);
  if (receipt.kit !== EXPECTED.kit) problems.push(`receipt kit is ${receipt.kit}, expected ${EXPECTED.kit}`);
  if (receipt.version !== EXPECTED.version) problems.push(`receipt version is ${receipt.version}, expected ${EXPECTED.version}`);
  const modules = readdirSync(PACK).filter((name) => /\.(json|ts|tsx)$/.test(name) && name !== "icon-pack-sync.json");
  for (const name of modules) {
    if (!receipt.sha256[name]) problems.push(`${name} is not in the checksum record (foreign file)`);
  }
  for (const [name, hash] of Object.entries(receipt.sha256)) {
    if (!modules.includes(name)) problems.push(`${name} is in the checksum record but missing`);
    else if (sha256(read(path.join(PACK, name))) !== hash) problems.push(`${name} was edited after sync`);
  }
  const catalogVersion = JSON.parse(read(path.join(PACK, "catalog.json"))).version;
  if (catalogVersion !== receipt.version) problems.push(`catalog.json says ${catalogVersion}, receipt says ${receipt.version}`);
  return { receipt, problems };
}

/** Transpile the TSX pack to plain modules under node_modules/.cache and import it. */
async function loadPack() {
  const cache = path.join(ROOT, "node_modules/.cache/awfh-icon-pack");
  rmSync(cache, { recursive: true, force: true });
  mkdirSync(cache, { recursive: true });
  for (const name of readdirSync(PACK)) {
    const source = read(path.join(PACK, name));
    if (name.endsWith(".json")) {
      writeFileSync(path.join(cache, name), source);
      continue;
    }
    if (!/\.tsx?$/.test(name)) continue;
    const { outputText } = ts.transpileModule(source, {
      fileName: name,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    const js = outputText
      .replace(/from "(\.\/[^"]+)\.json"/g, 'from "$1.json" with { type: "json" }')
      .replace(/from "(\.\/[^".]+)"/g, 'from "$1.mjs"');
    writeFileSync(path.join(cache, name.replace(/\.tsx?$/, ".mjs")), js);
  }
  const url = (name) => pathToFileURL(path.join(cache, name)).href;
  const [catalog, icons] = await Promise.all([import(url("catalog.mjs")), import(url("icons.mjs"))]);
  return { iconCatalog: catalog.iconCatalog, iconSlots: catalog.iconSlots, starterGlyph: icons.starterGlyph };
}

/* ------------------------------------------------- React element → JSX text */

const FRAGMENT = Symbol.for("react.fragment");

function attribute(name, value) {
  if (typeof value === "string" && ROLES[value]) return `${name}={${ROLES[value]}}`;
  if (typeof value === "string" && !/["{}]/.test(value)) return `${name}="${value}"`;
  if (typeof value === "string" || typeof value === "number") return `${name}={${JSON.stringify(value)}}`;
  throw new Error(`Unsupported glyph attribute ${name}: ${typeof value}`);
}

function children(node) {
  if (node === null || node === undefined || node === false) return [];
  return Array.isArray(node) ? node.flatMap(children) : [node];
}

function jsx(node, depth) {
  const pad = "  ".repeat(depth);
  if (typeof node === "string") throw new Error("Unexpected text inside a glyph");
  const { children: kids, ...props } = node.props ?? {};
  const inner = children(kids);
  if (node.type === FRAGMENT) return `<>\n${inner.map((kid) => jsx(kid, depth + 1)).join("\n")}\n${"  ".repeat(depth)}</>`;
  if (typeof node.type !== "string") throw new Error("Glyphs must be plain SVG elements");
  const attrs = Object.entries(props).map(([name, value]) => attribute(name, value)).join(" ");
  const open = `${pad}<${node.type}${attrs ? ` ${attrs}` : ""}`;
  if (!inner.length) return `${open} />`;
  return `${open}>\n${inner.map((kid) => jsx(kid, depth + 1)).join("\n")}\n${pad}</${node.type}>`;
}

/* ------------------------------------------------------------------- build */

function render(pack, receipt, subset) {
  const site = pack.iconCatalog.sites.find((entry) => entry.id === subset.site);
  const bySlot = new Map(pack.iconSlots.map((slot) => [slot.id, slot]));
  const problems = [];
  const entries = [];
  const strokes = [];
  for (const id of subset.ids) {
    const slot = bySlot.get(id);
    if (!slot) { problems.push(`${id} is not in the v${receipt.version} catalog`); continue; }
    if (slot.status !== "crafted") problems.push(`${id} is ${slot.status}, not crafted`);
    if (slot.siteId !== null && slot.siteId !== subset.site) problems.push(`${id} belongs to the ${slot.siteId} pack`);
    const glyph = pack.starterGlyph(id);
    if (!glyph) { problems.push(`${id} has no glyph`); continue; }
    entries.push(`  ${JSON.stringify(id)}: ${jsx(glyph, 1)},`);
    const width = site?.overrides?.[id]?.strokeWidth;
    if (width !== undefined) strokes.push(`  ${JSON.stringify(id)}: ${width},`);
  }
  if (new Set(subset.ids).size !== subset.ids.length) problems.push("subset.json lists an id twice");
  // Only the roles these glyphs paint with, so the module has no unused names.
  const roles = Object.entries(ROLES)
    .filter(([, name]) => entries.some((entry) => entry.includes(`={${name}}`)))
    .map(([value, name]) => `const ${name} = ${JSON.stringify(value)};`)
    .join("\n");
  const text = `/*
 * GENERATED by \`pnpm icons:build\` from components/iconPack v${receipt.version}. Do not edit.
 * Only the glyphs listed in ./subset.json ship; see docs/icon-pack-adoption.md.
 */
import type { ReactNode } from "react";

${roles}

export const ICON_PACK_VERSION = ${JSON.stringify(receipt.version)};

export const GLYPHS = {
${entries.join("\n")}
} satisfies Record<string, ReactNode>;

export type FolioIconId = keyof typeof GLYPHS;

/** Per-glyph stroke tweaks from the ${subset.site} site registry. */
export const STROKE_OVERRIDES: Partial<Record<FolioIconId, number>> = {
${strokes.join("\n")}
};
`.replace("{\n\n}", "{}");
  return { text, problems };
}

/** App source, without the pack itself or generated output. */
function appSources() {
  const files = [];
  const walk = (target) => {
    if (target === PACK || target === OUT || path.basename(target) === "node_modules") return;
    if (statSync(target).isDirectory()) for (const name of readdirSync(target)) walk(path.join(target, name));
    else if (/\.(?:[cm]?[jt]sx?)$/.test(target)) files.push({ file: rel(target).replaceAll("\\", "/"), source: read(target) });
  };
  for (const entry of APP_CODE) walk(path.join(ROOT, entry));
  return files;
}

/** App code must reach the pack through the subset, or all 380 glyphs ship. */
export function importsFullPack(source) {
  return /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`][^"'`\n]*\biconPack(?:\/[^"'`\n]*)?["'`]/.test(source);
}

let packOnce;
let sourcesOnce;

/** Verify everything and return the problems; with `write`, refresh a stale subset. */
export async function inspect({ write = false, subset = JSON.parse(read(SUBSET)) } = {}) {
  const { receipt, problems } = verifyReceipt();
  const built = render(await (packOnce ??= loadPack()), receipt, subset);
  problems.push(...built.problems);
  let current = null;
  try { current = read(OUT); } catch { /* first build */ }
  if (current !== built.text) {
    if (write && !problems.length) {
      writeFileSync(OUT, built.text);
      console.log(`wrote ${rel(OUT)}`);
    } else {
      problems.push(`${rel(OUT)} is stale; run \`pnpm icons:build\``);
    }
  }
  const sources = (sourcesOnce ??= appSources());
  for (const { file, source } of sources) {
    if (importsFullPack(source)) problems.push(`${file} imports the full pack; use components/icons/FolioIcon instead`);
  }
  // A new id has to be generated before code can draw it, so only the check minds.
  if (!write) for (const id of subset.ids) {
    if (!sources.some(({ source }) => source.includes(`"${id}"`))) problems.push(`${id} is in subset.json but nothing draws it`);
  }
  return { version: receipt.version, count: subset.ids.length, problems };
}

/** The contract runner's entry point: throws on any problem. */
export async function check(options) {
  const { version, count, problems } = await inspect(options);
  if (problems.length) throw new Error(`Icon pack check failed:\n${problems.map((line) => `  - ${line}`).join("\n")}`);
  console.log(`ok icon pack v${version}: ${count} family-history glyphs in the subset, checksums match`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check({ write: process.argv.includes("--write") }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
