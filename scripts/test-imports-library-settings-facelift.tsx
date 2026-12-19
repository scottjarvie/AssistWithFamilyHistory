/**
 * Facelift Wave 4C: Imports (3-way intake), Library (inline shelf tabs) and
 * tokenized Settings. Renders the real components and checks the Living
 * Archival Studio rules: semantic tokens only, no decorative kickers, 44 px
 * touch targets, no `undefined`/`NaN` leaking into markup, and every consent,
 * honesty and export control still present.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ManualPersonForm } from "../app/app/people/new/ManualPersonForm";
import { GedcomImportCard } from "../app/app/imports/GedcomImportCard";
import { CopyPrompt } from "../app/app/library/CopyPrompt";
import { SETTINGS_ROUTES, SettingsRouteNav } from "../components/settings/SettingsRouteNav";
import { DATA_WAYS_OUT, DataWaysOut } from "../components/settings/DataWaysOut";
import { formatBytes } from "../convex/lib/usageLimits/core";
import { ProviderSettings } from "../components/settings/ProviderSettings";
import { AVAILABLE_MODELS } from "../lib/ai/types";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const decode = (markup: string) => markup.replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

const FILES = [
  "app/app/imports/page.tsx",
  "app/app/imports/GedcomImportCard.tsx",
  "app/app/library/page.tsx",
  "app/app/library/CopyPrompt.tsx",
  "app/app/library/InstructionsEditor.tsx",
  "app/app/settings/layout.tsx",
  "app/app/settings/page.tsx",
  "app/app/settings/ai/page.tsx",
  "app/app/settings/data/page.tsx",
  "components/settings/SettingsRouteNav.tsx",
  "components/settings/StorageMeter.tsx",
  "components/settings/DataWaysOut.tsx",
  "components/settings/ProviderSettings.tsx",
];

const HARD_PALETTE = /(?<![\w-])(?:[a-z-]+:)*(?:text|bg|border|ring|fill|stroke|from|via|to|decoration|outline|divide)-(?:stone|amber|emerald|rose|zinc|slate|gray|neutral)-\d/;
const RAW_HEX = /(?<![\w/&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![\w-])/;

/** The first opening tag of `name` carrying `marker`, so assertions never depend on attribute order. */
function tag(markup: string, name: string, marker: string): string {
  const found = (markup.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? []).find(candidate => candidate.includes(marker));
  assert.ok(found, `No <${name}> with ${marker}`);
  return found;
}

function assertAttrs(element: string, ...fragments: string[]) {
  for (const fragment of fragments) assert.ok(element.includes(fragment), `${element} lacks ${fragment}`);
}

function assertCleanMarkup(markup: string, label: string) {
  assert.doesNotMatch(markup, />\s*undefined\s*</, `${label} renders the word undefined`);
  assert.doesNotMatch(markup, /\bNaN\b/, `${label} renders NaN`);
  assert.doesNotMatch(markup, /="undefined"/, `${label} has an undefined attribute`);
  assert.doesNotMatch(markup, HARD_PALETTE, `${label} uses a hard-coded palette colour`);
  assert.doesNotMatch(markup, /\buppercase\b/, `${label} uses a decorative uppercase kicker`);
}

test("every Wave 4C file stays on semantic tokens with no kickers or raw colours", () => {
  for (const file of FILES) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, HARD_PALETTE, `${file} uses a hard-coded palette colour`);
    assert.doesNotMatch(source, RAW_HEX, `${file} uses a raw hex colour`);
    assert.doesNotMatch(source, /\buppercase\b/, `${file} adds an uppercase kicker`);
    assert.doesNotMatch(source, /tracking-\[0\.\d+em\]|tracking-widest/, `${file} adds letter-spaced eyebrow text`);
    assert.doesNotMatch(source, /light-island/, `${file} must follow the theme`);
  }
});

test("page and section titles use the bold display face", () => {
  for (const file of ["app/app/imports/page.tsx", "app/app/library/page.tsx", "app/app/settings/data/page.tsx", "components/settings/ProviderSettings.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /<h1 className="font-display [^"]*font-semibold/, `${file} page title must be Newsreader semibold`);
    if (file === "app/app/library/page.tsx") assert.match(source, /<SectionHeader /, "Library shelves use the Ledger-line SectionHeader (display face, semibold)");
    else assert.match(source, /<h2 [^>]*className="[^"]*font-display [^"]*font-semibold/, `${file} section titles must be Newsreader semibold`);
  }
});

test("GEDCOM lane keeps its file contract, privacy notice and accessible states", () => {
  const markup = decode(html(<GedcomImportCard step={2} />));
  assertCleanMarkup(markup, "GedcomImportCard");
  assertAttrs(tag(markup, "input", 'name="gedcom"'), 'type="file"', 'accept=".ged"', "required", "min-h-11", 'aria-describedby="gedcom-file-help"');
  assert.match(markup, /aria-describedby="gedcom-file-help"/);
  assert.match(markup, /aria-busy="false"/);
  assert.ok(markup.includes("Import GEDCOM (.ged)"));
  assert.ok(markup.includes("GEDCOM 5.5.1 or 7.0"));
  assert.ok(markup.includes("New records are private and marked harvested, and imported links start as proposed for review."));
  assert.ok(markup.includes("Up to 3 MiB. Reusing the same file avoids duplicates."));
  assertAttrs(tag(markup, "button", 'type="submit"'), "min-h-11");
  assert.match(markup, /aria-labelledby="gedcom-heading"/);
  const bare = decode(html(<GedcomImportCard />));
  assert.doesNotMatch(bare, /class="figure text-base text-pencil"/, "No step figure without a step");

  const source = readFileSync("app/app/imports/GedcomImportCard.tsx", "utf8");
  for (const fragment of ['fetch("/api/import/gedcom"', "GEDCOM_MAX_BYTES", 'endsWith(".ged")', 'role="alert"', 'role="status"', "/app/atlas?proposed=1", "result.added.person", "result.shortenedFields", "The import was interrupted. You can retry with the same file."]) {
    assert.ok(source.includes(fragment), `GEDCOM lane lost ${fragment}`);
  }
});

test("Imports reads as a 3-way intake strip above the Recent imports ledger", () => {
  const source = readFileSync("app/app/imports/page.tsx", "utf8");
  const capture = source.indexOf('title="FamilySearch extension capture"');
  const gedcom = source.indexOf("<GedcomImportCard step={2} />");
  const manual = source.indexOf('title="Start by hand or hand off to your AI"');
  const ledger = source.indexOf('id="recent-imports-heading"');
  assert.ok(capture > 0 && gedcom > capture && manual > gedcom && ledger > manual, "Lanes must read capture, GEDCOM, manual/AI, then the ledger");
  for (const href of ['"/app/people/new?mode=single"', '"/ai"', '"/extension"', '"/app/library#prompts"']) assert.ok(source.includes(href), `Missing intake path ${href}`);
  for (const copy of ["Browser capture stays user-mediated.", "Nothing is imported automatically", "No capture packages imported yet.", "Merged cleanly", "Review needed", "Latest import warnings", "Open operations", "Copy validation report", "Merge into vault", "Review package", "Import capture package", "Recent imports"]) {
    assert.ok(source.includes(copy), `Imports lost "${copy}"`);
  }
  for (const field of ["run.counts.sources", "run.counts.memories", "run.counts.warnings", "run.importedAt", "run.mergeStatus", "run.pageTypes", "run.warnings.slice(0, 2)", "diagnostics.linkLabel"]) {
    assert.ok(source.includes(field), `Recent Imports lost ${field}`);
  }
  assert.doesNotMatch(source, /rounded-\[2rem\]|rounded-2xl border/, "Imports must not return to nested heavy boxes");
  assert.doesNotMatch(source, /Import Capture Package|Recent Imports|Latest Import Warnings|Open Operations|Merge into Vault|Review Package/, "Imports actions and headings are sentence case");
  assert.doesNotMatch(source, /bg-destructive\/(?:5|10|15|20)\b/, "Destructive text sits on the destructive surface");
  assert.ok(source.includes("bg-destructive-surface text-destructive"));
});

test("Imports is honest about which AI changes wait for review", () => {
  const source = readFileSync("app/app/imports/page.tsx", "utf8");
  assert.doesNotMatch(source, /AI additions stay pencilled in until you review them/, "Supported claims on deceased people can be ai_accepted, so not every AI addition waits");
  for (const copy of ["AI changes that need your judgement (living people, conflicts or unverified claims) stay pencilled in until you review them.", "source-backed facts about deceased ancestors can be recorded straight away, with full provenance and Undo."]) {
    assert.ok(source.includes(copy), `Imports lost honest review copy "${copy}"`);
  }
});

test("44 px targets never shrink on fine pointers and controls carry the 3:1 edge", () => {
  for (const file of FILES) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /pointer-fine:min-h-(?:[0-9]|10)\b|md:pointer-fine:min-h/, `${file} shrinks a touch target below 44 px`);
  }
  const imports = readFileSync("app/app/imports/page.tsx", "utf8");
  assert.match(imports, /<Link\s+href=\{`\/app\/people\/\$\{run\.personRouteId \|\| run\.personFsId\}`\}\s+className="inline-flex min-h-11 items-center /, "Recent imports person links are 44 px tall");
  const library = readFileSync("app/app/library/page.tsx", "utf8");
  assert.match(library, /<SafeAnchor href=\{entry\.href\} className=\{`inline-flex min-h-11 items-center /, "Archive links are 44 px tall");
  assert.doesNotMatch(library, /IconTip/, "Library help uses the viewport-clamped HelpToggle");
  assert.doesNotMatch(imports, /IconTip/, "Imports help uses the viewport-clamped HelpToggle");
  assert.match(library, /<HelpToggle label="How to read the archive directory"/);
  assert.match(imports, /<HelpToggle label="What belongs in the vault"/);

  const gedcom = decode(html(<GedcomImportCard />));
  assertAttrs(tag(gedcom, "input", 'name="gedcom"'), "border-edge", "min-h-11");
  assert.doesNotMatch(tag(gedcom, "input", 'name="gedcom"'), /border-border\b/);
  assertAttrs(tag(gedcom, "button", 'type="submit"'), "min-h-11");
  assert.doesNotMatch(tag(gedcom, "button", 'type="submit"'), /pointer-fine:min-h/);
  assert.doesNotMatch(tag(decode(html(<CopyPrompt text="x" />)), "button", 'type="button"'), /pointer-fine:min-h/);

  const provider = decode(html(<ProviderSettings />));
  const models = provider.match(/<button[^>]*data-model=[^>]*>/g) ?? [];
  assert.equal(models.length, AVAILABLE_MODELS.length);
  for (const button of models.filter(button => button.includes('aria-pressed="false"'))) {
    assert.match(button, /\bborder-edge\b/, "Unselected model buttons reach 3:1 with the control edge");
    assert.doesNotMatch(button, /border-border(?:-subtle)?\b/);
  }
});

test("CopyPrompt shows the whole prompt, a 44 px copy button and a live status", () => {
  const text = "Audit this conclusion against the GPS.\nCite every source.";
  const markup = decode(html(<CopyPrompt text={text} />));
  assertCleanMarkup(markup, "CopyPrompt");
  assert.ok(markup.includes(text));
  assert.match(markup, /<pre[^>]*class="[^"]*bg-surface-2[^"]*text-ink/);
  // Labelled copy button (icon + word), 44 px, named for the prompt; readable sans text, not tiny mono.
  assert.match(markup, /<button[^>]*class="[^"]*min-h-11[^"]*"[^>]*aria-label="Copy prompt"[^>]*>[\s\S]*?Copy prompt<\/button>/);
  assert.match(markup, /<pre[^>]*class="[^"]*font-sans/);
  assert.doesNotMatch(markup, /font-mono/);
  assert.match(markup, /aria-pressed="false"[^>]*>[\s\S]*?Larger text/);
  assert.match(markup, /role="status"/);
  const source = readFileSync("app/app/library/CopyPrompt.tsx", "utf8");
  assert.ok(source.includes("navigator.clipboard.writeText(text)") && source.includes("Copy the selected prompt."), "Clipboard fallback must stay");
});

test("playbook scope reads the tools in plain words", async () => {
  const { promptScope, joinPlain } = await import("../app/app/library/promptScope");
  const scope = promptScope(["family_history_get_context", "family_history_save_story_work"], "1. Read.\n2. Write.");
  assert.deepEqual(scope, { reads: ["one person's records"], saves: ["a private story draft"], steps: 2 });
  assert.deepEqual(promptScope(["family_history_get_context"], "x").saves, []);
  assert.equal(joinPlain(["a", "b", "c"]), "a, b and c");
  const source = readFileSync("app/app/library/page.tsx", "utf8");
  assert.ok(source.includes("tools={prompt.tools}") && source.includes("tools={skill.tools}"));
  assert.doesNotMatch(source, /md:grid-cols-2">\s*\{GENEALOGY_SKILLS/, "an open skill must not leave a gap beside it");
});

test("InstructionsEditor keeps every field, limit and the save action", async () => {
  const source = readFileSync("app/app/library/InstructionsEditor.tsx", "utf8");
  for (const name of ["homePersonFsId", "instructionsMarkdown", "citationStyle", "storyVoice", "priorityLines"]) {
    assert.match(source, new RegExp(`name="${name}"[^>]*maxLength=\\{INSTRUCTION_LIMITS`), `Field ${name} lost its limit`);
  }
  for (const fragment of ["useActionState(saveInstructions", 'from "./actions"', "<fieldset disabled={pending}", 'role="alert"', 'role="status"', "Save instructions", 'id="instructions"']) {
    assert.ok(source.includes(fragment), `InstructionsEditor lost ${fragment}`);
  }
  assert.match(source, /<Button type="submit"[^>]*className="[^"]*min-h-11/);
  try {
    const { InstructionsEditor } = await import("../app/app/library/InstructionsEditor");
    const saved = { homePersonFsId: "KWCJ-RN4", instructionsMarkdown: "Prefer originals.", citationStyle: "Evidence Explained", priorityLines: ["Jarvie", "Smith"], storyVoice: "Warm", updatedAt: 1 };
    for (const props of [{ saved: null }, { saved }]) {
      const markup = decode(html(<InstructionsEditor {...props} />));
      assertCleanMarkup(markup, "InstructionsEditor");
      assert.ok(markup.includes("Personal AI instructions"));
      assert.match(markup, /aria-labelledby="instructions-heading"/);
    }
    assert.ok(decode(html(<InstructionsEditor saved={saved} />)).includes("Jarvie\nSmith"));
  } catch (error) {
    // Server-action modules can refuse to load outside Next; the source checks above still hold.
    if (!(error instanceof Error) || !/server|next|clerk|headers|cache/i.test(error.message)) throw error;
  }
});

test("Library shelves are inline tabs that each land on a hairline section", () => {
  const source = readFileSync("app/app/library/page.tsx", "utf8");
  const tabs = [...source.matchAll(/href: "#([a-z]+)"/g)].map(match => match[1]);
  assert.deepEqual(tabs, ["instructions", "research", "prompts", "skills", "archives", "resources"]);
  for (const id of tabs.filter(id => id !== "instructions")) assert.match(source, new RegExp(`<Shelf id="${id}"`), `Tab #${id} has no shelf`);
  assert.match(source, /aria-label="Shelves" className="[^"]*border-b border-border-subtle/);
  assert.match(source, /className="-mb-px inline-flex min-h-11/);
  assert.match(source, /count: ARCHIVE_ENTRY_COUNT \}/, "The archive badge counts entries, not regions");
  assert.match(source, /ARCHIVE_ENTRY_COUNT = ARCHIVE_DIRECTORY\.reduce\(\(total, group\) => total \+ group\.entries\.length, 0\)/);
  for (const fragment of ["<CopyPrompt text={prompt.text}", "<CopyPrompt text={skill.text}", "availableLibraryPrompts()", "GENEALOGY_SKILLS.map", "ARCHIVE_DIRECTORY.map", "shelves.researchMore", "shelves.resourcesMore", "BCG ethics and standards", "/app/archive", "HelpToggle", "SectionHeader"]) {
    assert.ok(source.includes(fragment), `Library lost ${fragment}`);
  }
  assert.doesNotMatch(source, /rounded-lg border border-border bg-card/, "Library shelves must not be boxed cards");
});

test("SettingsRouteNav marks the current page and keeps 44 px tabs", () => {
  for (const route of SETTINGS_ROUTES) {
    const markup = decode(html(<SettingsRouteNav active={route.key} />));
    assertCleanMarkup(markup, "SettingsRouteNav");
    assert.equal((markup.match(/aria-current="page"/g) ?? []).length, 1);
    assertAttrs(tag(markup, "a", `href="${route.href}"`), 'aria-current="page"', "border-primary", "text-ink");
    assert.equal((markup.match(/min-h-11/g) ?? []).length, SETTINGS_ROUTES.length);
  }
  assert.ok(!html(<SettingsRouteNav active="ai" />).includes("Operator ledger"));
  const operator = decode(html(<SettingsRouteNav active="admin" operator />));
  assertAttrs(tag(operator, "a", 'href="/app/api/admin"'), 'aria-current="page"');
  assert.ok(operator.includes(">Operator ledger</a>"));
  assert.match(operator, /aria-label="Settings pages"[^>]*class="[^"]*overflow-x-auto/, "Tabs must scroll inside the bar, never the page");
});

test("StorageLedger prints tabular figures and never NaN or undefined", async () => {
  let ledger: typeof import("../components/settings/StorageMeter") | null = null;
  try {
    ledger = await import("../components/settings/StorageMeter");
  } catch (error) {
    if (!(error instanceof Error) || !/server|next|clerk|headers/i.test(error.message)) throw error;
  }
  const source = readFileSync("components/settings/StorageMeter.tsx", "utf8");
  assert.ok(source.includes("api.usageLimits.ownerStorage") && source.includes("Storage is temporarily unavailable."));
  if (!ledger) return;
  const { StorageLedger, storageLedgerFigures } = ledger;
  const ready = decode(html(<StorageLedger storage={{ ready: true, plan: "free", line: "1.2 GB of 5 GB used", usedBytes: 1_200_000_000, capBytes: 5_000_000_000, remainingBytes: 3_800_000_000 }} />));
  assertCleanMarkup(ready, "StorageLedger ready");
  assert.match(ready, /<meter[^>]*min="0"[^>]*max="5000000000"[^>]*value="1200000000"/);
  assert.match(ready, /class="figure[^"]*"><span[^>]*>24%<\/span> used/);
  for (const value of ["1.2 GB", "3.8 GB", "5 GB"]) assert.ok(ready.includes(value), `Ledger missing ${value}`);
  assert.match(ready, /<dd class="figure/);

  const counting = decode(html(<StorageLedger storage={{ ready: false, plan: null, line: "Your storage is still being counted." }} />));
  assertCleanMarkup(counting, "StorageLedger counting");
  assert.ok(counting.includes("Your storage is still being counted.") && !counting.includes("<meter"));

  const broken = storageLedgerFigures({ ready: true, plan: null, line: "", usedBytes: Number.NaN, capBytes: 0, remainingBytes: undefined });
  assert.equal(broken.percent, null);
  assert.ok(broken.rows.every(row => typeof row.value === "string" && !/NaN|undefined/.test(row.value)));
  assertCleanMarkup(decode(html(<StorageLedger storage={{ ready: true, plan: null, line: "Counting", usedBytes: Number.NaN }} />)), "StorageLedger malformed");

  assert.ok(decode(html(<StorageLedger storage={null} failed />)).includes("Storage is temporarily unavailable."));

  // Unknown usage: no determinate meter, no fake 0 %, an honest counting track.
  for (const usedBytes of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    const unknown = decode(html(<StorageLedger storage={{ ready: true, plan: null, line: "Counting…", usedBytes, capBytes: 5_000_000_000, remainingBytes: 5_000_000_000 }} />));
    assertCleanMarkup(unknown, `StorageLedger usedBytes ${usedBytes}`);
    assert.ok(!unknown.includes("<meter"), `usedBytes ${usedBytes} must not draw a determinate meter`);
    assert.ok(!/\d+%/.test(unknown), `usedBytes ${usedBytes} must not claim a percentage`);
    assert.match(unknown, /role="status" data-storage-state="counting"/);
    assert.equal(storageLedgerFigures({ ready: true, plan: null, line: "", usedBytes, capBytes: 5 }).state, "counting");
  }
  assert.match(counting, /role="status" data-storage-state="counting"/);
  assert.doesNotMatch(counting, /\d+%/);

  // No allowance: never a fake max=1 meter.
  for (const capBytes of [0, -10, Number.NaN, undefined]) {
    const none = decode(html(<StorageLedger storage={{ ready: true, plan: null, line: "No allowance", usedBytes: 1_000, capBytes }} />));
    assertCleanMarkup(none, `StorageLedger capBytes ${capBytes}`);
    assert.ok(!none.includes("<meter") && !none.includes('max="1"'), `capBytes ${capBytes} must not draw a meter`);
    assert.ok(!/\d+%/.test(none), `capBytes ${capBytes} must not claim a percentage`);
    assert.match(none, /data-storage-state="no-allowance"[^>]*>No storage allowance is configured/);
  }
  assert.ok(decode(html(<StorageLedger storage={{ ready: true, plan: null, line: "", usedBytes: 1, capBytes: 0 }} />)).includes(">None</dd>"));

  // A full allowance is still a truthful, determinate 100 % meter.
  const full = decode(html(<StorageLedger storage={{ ready: true, plan: "free", line: "5 GB of 5 GB used", usedBytes: 5_000_000_000, capBytes: 5_000_000_000, remainingBytes: 0 }} />));
  assertCleanMarkup(full, "StorageLedger full");
  assert.match(full, /<meter[^>]*min="0"[^>]*max="5000000000"[^>]*value="5000000000"/);
  assert.match(full, />100%<\/span> used/);
  const over = storageLedgerFigures({ ready: true, plan: null, line: "", usedBytes: 6, capBytes: 5 });
  assert.equal(over.percent, 100);
  assert.equal(over.state, "measured");
  assert.equal(html(<StorageLedger storage={null} />), "");

  // A "no cap" sentinel allowance (MAX_SAFE_INTEGER) reads as no limit: no 9007199 GB, no empty meter, no 0 %.
  const unlimited = decode(html(<StorageLedger storage={{ ready: true, plan: null, line: "1.1 GB of 9007199 GB used; 9007198 GB left.", usedBytes: 1_100_000_000, capBytes: Number.MAX_SAFE_INTEGER, remainingBytes: Number.MAX_SAFE_INTEGER - 1_100_000_000 }} />));
  assertCleanMarkup(unlimited, "StorageLedger unlimited");
  assert.match(unlimited, /data-storage-state="unlimited"/);
  assert.match(unlimited, /1\.1 GB<\/span> stored · no limit on this account/);
  assert.ok(!unlimited.includes("9007") && !unlimited.includes("<meter") && !/\d+%/.test(unlimited), "Unlimited storage must not print the sentinel, a meter or a percentage");
  assert.equal(storageLedgerFigures({ ready: true, plan: null, line: "", usedBytes: 1, capBytes: Number.MAX_SAFE_INTEGER }).rows[2].value, "No limit");
  // Only the exact sentinel is "no limit": a large but real allowance (1 PB) with one byte left stays measured.
  const petabyte = storageLedgerFigures({ ready: true, plan: null, line: "", usedBytes: 999_999_999_999_999, capBytes: 1_000_000_000_000_000, remainingBytes: 1 });
  assert.equal(petabyte.state, "measured");
  assert.equal(petabyte.rows[1].value, formatBytes(1));
  assert.notEqual(petabyte.rows[2].value, "No limit");
  assert.equal(storageLedgerFigures({ ready: true, plan: null, line: "", usedBytes: 1, capBytes: Number.MAX_SAFE_INTEGER - 1 }).state, "measured");
  const bigReal = decode(html(<StorageLedger storage={{ ready: true, plan: null, line: "1 PB allowance", usedBytes: 999_999_999_999_999, capBytes: 1_000_000_000_000_000, remainingBytes: 1 }} />));
  assert.match(bigReal, /<meter/, "A large but real allowance keeps its meter");
  assert.doesNotMatch(bigReal, /no limit on this account/);
});

test("DataWaysOut keeps every way out, reader, duration and control", () => {
  const markup = decode(html(<DataWaysOut />));
  assertCleanMarkup(markup, "DataWaysOut");
  assert.equal(DATA_WAYS_OUT.length, 6);
  for (const row of DATA_WAYS_OUT) {
    for (const text of [row.way, row.carries, row.reader, row.duration, row.control]) {
      assert.ok(markup.includes(text), `DataWaysOut lost "${text}"`);
    }
    assert.equal((markup.match(new RegExp(`href="${row.href.replace(/[/#]/g, "\\$&")}"`, "g")) ?? []).length, 2, `${row.way} needs a control in both layouts`);
  }
  assert.ok(markup.includes("This page creates no share or export permission."));
  assert.match(markup, /id="your-data"/);
  assert.match(markup, /<th scope="row"/);
  assert.equal((markup.match(/min-h-11/g) ?? []).length, DATA_WAYS_OUT.length * 2);
  assert.doesNotMatch(markup, /rounded-lg border border-border bg-card/, "Ways out must be a ledger, not a boxed card");
});

test("ProviderSettings keeps the provider, privacy and admin controls on hairline sections", () => {
  const markup = decode(html(<ProviderSettings storage={<p data-testid="storage-slot">Storage slot</p>} />));
  assertCleanMarkup(markup, "ProviderSettings");
  for (const text of ["Save API Key", "OpenRouter API Key", "AI Model", "Admin Mode", "Auto-redact sensitive information", "Where your data can go", "Storage slot", "this saved preference is not currently read by those routes"]) {
    assert.ok(markup.includes(text), `ProviderSettings lost "${text}"`);
  }
  for (const model of AVAILABLE_MODELS) assert.ok(markup.includes(model.name) && markup.includes(`$${model.costPer1kTokens}/1k tokens`));
  assertAttrs(tag(markup, "input", 'id="openrouter-api-key"'), 'type="password"', "h-11 pr-12");
  assertAttrs(tag(markup, "button", 'role="switch"'), "min-h-11 min-w-11", 'aria-checked="true"');
  assertAttrs(tag(markup, "button", 'aria-label="Show API key"'), "min-h-11 min-w-11");
  for (const id of ["provider-key", "ai-model", "privacy", "admin-mode"]) {
    assert.match(markup, new RegExp(`<section id="${id}" aria-labelledby="${id}-heading" class="[^"]*border-t border-border-subtle`));
    assert.match(markup, new RegExp(`href="#${id}"`), `Section nav must reach #${id}`);
  }
  assert.match(markup, /href="#storage"/, "Storage is linked when the route passes it in");
  assert.ok(!html(<ProviderSettings />).includes('href="#storage"'), "No storage link without a storage ledger");
  assertAttrs(tag(markup, "a", 'href="/app/settings"'), 'aria-current="page"');
  for (const button of markup.match(/<button[^>]*data-model=[^>]*>/g) ?? []) assert.match(button, /min-h-11/);
  assert.doesNotMatch(markup, /data-slot="card"/, "Settings must not nest cards");
});

test("Settings routes keep their server wiring and honest data copy", () => {
  const route = readFileSync("app/app/settings/page.tsx", "utf8");
  assert.match(route, /<ProviderSettings storage=\{<StorageMeter\/>\}\/>/);
  const ai = readFileSync("app/app/settings/ai/page.tsx", "utf8");
  for (const fragment of ["getAuthedConvexClient", 'dynamic = "force-dynamic"', "AiConnectionsView", "listConnectionsRef", "recentConnectionActivityRef", "getVaultAccessContext", '<SettingsRouteNav active="ai" />']) {
    assert.ok(ai.includes(fragment), `AI settings page lost ${fragment}`);
  }
  const data = readFileSync("app/app/settings/data/page.tsx", "utf8");
  for (const fragment of ['href="/api/vault/export"', "download", "Download my export", "Their original files are not inside it.", "/delete-account", "/app/settings/ai", '<SettingsRouteNav active="data" />', "inline-flex min-h-11"]) {
    assert.ok(data.includes(fragment), `Your data page lost ${fragment}`);
  }
});

test("manual intake accepts either name and defaults to Not sure", () => {
  const markup = html(<ManualPersonForm saveAction={async () => ({ personId: "synthetic" })} />);
  for (const name of ["given", "surname"]) {
    const field = tag(markup, "input", `name="${name}"`);
    assert.doesNotMatch(field, /required/);
  }
  for (const status of ["living", "deceased", "unknown"]) {
    const radio = tag(markup, "input", `value="${status}"`);
    assertAttrs(radio, 'type="radio"', 'name="status"');
    assert.equal(radio.includes("checked"), status === "unknown");
  }
  assert.match(markup, /Not sure/);
  assert.match(markup, /Add person/);
});
