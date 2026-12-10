/** Keep the public setup and compact text guides aligned with enforced capabilities. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CONNECTION_IDENTITY_GUIDANCE } from "../lib/mcp/accessCopy";
import {
  FAMILY_HISTORY_CONTROL_TOOLS,
  FAMILY_HISTORY_DISCOVERY_TOOLS,
  FAMILY_HISTORY_SCOPE_INFO,
  FAMILY_HISTORY_TOOLS,
  NEVER_EXPOSED,
  NEVER_PERMITTED,
} from "../lib/mcp/catalog";
import { GET as aiTxtGet } from "../app/ai.txt/route";
import AiSetupPage from "../app/ai/page";
import { GET as llmsTxtGet } from "../app/llms.txt/route";
import { HARVEST_STORAGE_GUIDANCE, SITE_BRIEF } from "../lib/mcp/siteBrief";
import {
  AI_SIGN_IN_SUMMARY,
  CLAUDE_PLUGINS_HELP,
  CLAUDE_REMOTE_HELP,
  MCP_CONNECTION_URL,
  STORY_PUBLICATION_SUMMARY,
} from "../lib/mcp/setupCopy";

const root = process.cwd();
const failures: string[] = [];
const catalogNames = new Set([...FAMILY_HISTORY_TOOLS, ...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS].map((tool) => tool.name));

/* --------------------------------------------------- /ai.txt is generated */

/**
 * The route is called rather than read, so this checks the bytes a crawler
 * actually receives — not a source file that merely looks like it generates them.
 */
async function checkGeneratedGuides() {
  const [aiTxt, llmsTxt] = await Promise.all([aiTxtGet().text(), llmsTxtGet().text()]);
  assert.ok(aiTxt.startsWith("# Assist With Family History\n"));
  assert.ok(llmsTxt.startsWith("# Assist With Family History\n"));
  assert.ok(Buffer.byteLength(aiTxt) < 8_000, "/ai.txt is a compact bootstrap, not a schema reference");
  assert.ok(Buffer.byteLength(llmsTxt) < 1_500, "/llms.txt is a concise route index");

  for (const tool of [...FAMILY_HISTORY_TOOLS, ...FAMILY_HISTORY_CONTROL_TOOLS, ...FAMILY_HISTORY_DISCOVERY_TOOLS]) {
    assert.ok(aiTxt.includes(`- ${tool.name}: ${tool.title} (`), `/ai.txt must list ${tool.name}`);
  }
  for (const scope of FAMILY_HISTORY_SCOPE_INFO) {
    assert.ok(aiTxt.includes(`- ${scope.scope}: ${scope.label}`), `/ai.txt must list ${scope.scope}`);
  }
  for (const body of [aiTxt, llmsTxt]) {
    assert.ok(body.split("\n").includes(SITE_BRIEF), "The public guides must publish the MCP site brief verbatim");
    assert.ok(body.includes(HARVEST_STORAGE_GUIDANCE), "Both public guides must describe upload deduplication and storage warnings");
    assert.ok(body.includes(MCP_CONNECTION_URL));
    assert.ok(body.includes(STORY_PUBLICATION_SUMMARY));
    for (const name of new Set(body.match(/\bfamily_history_[a-z_]+\b/g) ?? [])) {
      assert.ok(catalogNames.has(name), `Public guide advertises an unknown tool: ${name}`);
    }
  }
  assert.ok(aiTxt.includes(CONNECTION_IDENTITY_GUIDANCE));
  assert.ok(FAMILY_HISTORY_CONTROL_TOOLS[0].description.includes(CONNECTION_IDENTITY_GUIDANCE));
  assert.match(llmsTxt, /\[Tool guide\]\(\/ai\.txt\).*family_history_connection identity/);
  assert.ok(aiTxt.includes("/settings/ai"), "The agent guide must retain the access settings link");
  assert.ok(llmsTxt.includes(`${catalogNames.size} canonical tools`));
}

/* ---------------------------------------------------- /ai is generated too */

const aiPage = readFileSync(path.join(root, "app/ai/page.tsx"), "utf8");
const aiPageMarkup = renderToStaticMarkup(React.createElement(AiSetupPage));
assert.ok(aiPageMarkup.includes(AI_SIGN_IN_SUMMARY));
assert.ok(aiPageMarkup.includes(STORY_PUBLICATION_SUMMARY));
assert.ok(aiPageMarkup.includes(MCP_CONNECTION_URL));
assert.match(aiPageMarkup, /<h1[^>]*>Connect your AI to your family history\.<\/h1>/);
assert.match(aiPageMarkup, /Customize → Connectors/);
assert.match(aiPageMarkup, /href="https:\/\/claude\.ai\/plugins"/);
assert.ok(aiPageMarkup.includes(CLAUDE_PLUGINS_HELP) && aiPageMarkup.includes(CLAUDE_REMOTE_HELP));
assert.match(aiPageMarkup, /A full Family History lifecycle in Claude has not been verified/);
assert.doesNotMatch(aiPageMarkup.slice(0, aiPageMarkup.indexOf('id="setup"')), /ai_on_request|acknowledgeContactDetails|opId/);
const aiPageText = aiPageMarkup
  .replaceAll("&#x27;", "'")
  .replaceAll("&quot;", '"')
  .replaceAll("&amp;", "&");
assert.equal(aiPageText.match(/<p id="site-brief"[^>]*>([^<]*)<\/p>/)?.[1], SITE_BRIEF);
assert.match(
  aiPage,
  /from "@\/lib\/mcp\/catalog"/,
  "/ai must build its tool and permission list from the enforced catalog",
);
for (const symbol of [
  "FAMILY_HISTORY_TOOLS",
  "FAMILY_HISTORY_SCOPE_INFO",
  "NEVER_EXPOSED",
  "NEVER_PERMITTED",
]) {
  assert.ok(aiPage.includes(symbol), `/ai must render ${symbol} rather than a retyped copy`);
}
// A hard-coded tool count is exactly how this page went stale before.
assert.doesNotMatch(
  aiPage,
  /\b(Twelve|twelve|Fourteen|fourteen)\b/,
  "/ai must count its tools from the catalog, not spell a number that will go stale",
);
assert.ok(aiPageText.includes(`${catalogNames.size} tools`));
const hardCodedToolNames = (aiPage.match(/\bfamily_history_[a-z_]+\b/g) ?? []).filter(
  (name) => !catalogNames.has(name),
);
assert.deepEqual(hardCodedToolNames, [], "/ai must not name a tool that is not in the catalog");
for (const scope of FAMILY_HISTORY_SCOPE_INFO) {
  assert.ok(aiPageText.includes(scope.label), `/ai must render the person-facing label for ${scope.scope}`);
  assert.ok(aiPageText.includes(scope.grants), `/ai must render what ${scope.scope} grants`);
  assert.ok(aiPageText.includes(scope.limit), `/ai must render the limit on ${scope.scope}`);
}
for (const entry of [...NEVER_EXPOSED, ...NEVER_PERMITTED]) {
  assert.ok(aiPageText.includes(entry), `/ai must render the never-list entry: "${entry}"`);
}
assert.doesNotMatch(
  aiPageText,
  /there is no (?:sixth|seventh|eighth|ninth|tenth)/i,
  "/ai must not pair a derived permission count with a hard-coded ordinal",
);

/* ------------------------------------------- no assistant is named as working */

/**
 * Public surfaces: everything a person or a crawler can read without signing in.
 * `/app/**` is the signed-in workspace and is not a public claim.
 */
const PUBLIC_SURFACE_ROOTS = [
  "app/ai",
  "app/ai.txt",
  "app/llms.txt",
  "app/about",
  "app/features",
  "app/roadmap",
  "app/updates",
  "app/contact",
  "app/privacy",
  "app/extension",
  "app/page.tsx",
  "components/marketing",
];

/** Names that may not be presented as working here until each one has proved it. */
const CLIENT_NAMES = [
  "Claude",
  "ChatGPT",
  "GPT-4",
  "GPT-5",
  "Codex",
  "Grok",
  "Hermes",
  "Gemini",
  "Copilot",
  "Anthropic",
  "OpenAI",
  "Perplexity",
];

function walk(target: string): string[] {
  const full = path.join(root, target);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    return [];
  }
  if (stat.isFile()) return [full];
  const files: string[] = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (entry.isDirectory()) files.push(...walk(path.join(target, entry.name)));
    else if (/\.(tsx?|md|txt)$/.test(entry.name)) files.push(path.join(full, entry.name));
  }
  return files;
}

let scanned = 0;

for (const target of PUBLIC_SURFACE_ROOTS) {
  for (const file of walk(target)) {
    scanned += 1;
    const source = readFileSync(file, "utf8");
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (/coming soon/i.test(source)) {
      failures.push(
        `${relative} says "coming soon" on a public surface. A capability is either live and ` +
          "described as it works today, or absent; future work is framed as a long-term direction.",
      );
    }
    for (const name of CLIENT_NAMES) {
      if (relative === "app/ai/page.tsx" && name === "Claude") continue;
      // Word boundary so "codex-test:" run keys and the like do not trip this.
      const pattern = new RegExp(`(^|[^\\w-])${name.replace(/[-]/g, "\\-")}([^\\w-]|$)`, "g");
      if (pattern.test(source)) {
        failures.push(
          `${relative} names "${name}" on a public surface. Intended clients are never named as ` +
            "current compatibility; a name may only appear after that exact client passes the full " +
            "lifecycle with receipts (AWF-0043).",
        );
      }
    }
  }
}

/* -------------------------------------- no deployed proof is claimed yet */

const DEPLOYED_PROOF_CLAIMS = [
  /proved in production/i,
  /verified in production/i,
  /production-proved/i,
  /works with your assistant/i,
  /any assistant works/i,
];
for (const file of [path.join(root, "app/ai/page.tsx"), path.join(root, "app/ai.txt/route.ts"), path.join(root, "app/llms.txt/route.ts")]) {
  const source = readFileSync(file, "utf8");
  for (const claim of DEPLOYED_PROOF_CLAIMS) {
    if (claim.test(source)) {
      failures.push(
        `${path.relative(root, file)} claims deployed or client-verified proof (${claim}). ` +
          "The connection currently has source-and-test proof only.",
      );
    }
  }
}
// The residue is real-client proof, not deployed proof. The code IS deployed, so
// a public surface that still says "awaiting deployed proof" is now the lie.
for (const file of [path.join(root, "app/ai/page.tsx"), path.join(root, "app/ai.txt/route.ts"), path.join(root, "app/llms.txt/route.ts")]) {
  const source = readFileSync(file, "utf8");
  if (/awaiting deployed proof|not (?:yet )?(?:been )?proved against the live site/i.test(source)) {
    failures.push(
      `${path.relative(root, file)} says the connection awaits deployed proof. It is deployed; ` +
        "the honest residue is real-client proof.",
    );
  }
}
function report() {
  if (failures.length > 0) {
    console.error("Public chosen-AI truth contract failed:");
    for (const failure of failures) console.error(`- ${failure}`);
    throw new Error("check:public-ai-truth failed");
  }
  console.log(
  `Public chosen-AI truth contract passed (${FAMILY_HISTORY_TOOLS.length} tools and ` +
    `${FAMILY_HISTORY_SCOPE_INFO.length} permissions published from the catalog; ` +
    `${scanned} public files checked for compatibility claims)`,
  );
}

export async function check() {
  await checkGeneratedGuides();
  report();
}
