import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collectionFilterHref } from "../components/collections/filterHref";

test("selecting a facet keeps search text typed but not yet submitted", () => {
  const url = new URL(collectionFilterHref("/app/people", "smith", { status: "" }, { status: "in_progress" }, "  Jane Smith 1880 "), "https://x.invalid");
  assert.equal(url.pathname, "/app/people");
  assert.equal(url.searchParams.get("q"), "Jane Smith 1880");
  assert.equal(url.searchParams.get("status"), "in_progress");
});

test("removing a facet keeps typed search text and other facets", () => {
  const url = new URL(collectionFilterHref("/app/stories", "old", { status: "draft", workflow: "ready" }, { workflow: "" }, "new words"), "https://x.invalid");
  assert.equal(url.searchParams.get("q"), "new words");
  assert.equal(url.searchParams.get("status"), "draft");
  assert.equal(url.searchParams.has("workflow"), false);
});

test("without typed text the committed search is kept; clearing the box drops it", () => {
  assert.equal(collectionFilterHref("/app/people", "smith", {}, { status: "basic" }), "/app/people?q=smith&status=basic");
  assert.equal(collectionFilterHref("/app/people", "smith", {}, { status: "basic" }, "   "), "/app/people?status=basic");
});

test("removing the search chip still clears the search", () => {
  assert.equal(collectionFilterHref("/app/people", "smith", { status: "basic" }, { q: "" }, "typed"), "/app/people?status=basic");
});

test("every facet link in CollectionFilters routes through the typed-search guard", () => {
  const source = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  const facetLinks = source.match(/<SafeLink[^\n]*?href=\{href\(\{ \[[^\n]*/g) ?? [];
  assert.ok(facetLinks.length >= 4, "expected facet links");
  for (const link of facetLinks) assert.match(link, /onClick=\{keepTyped\(/);
  assert.doesNotMatch(source, /muted-foreground\/\d+/, "inactive filter copy must keep full muted contrast");
});

test("collection page headers render no kicker above the headline", () => {
  const page = readFileSync("components/collections/CollectionPage.tsx", "utf8");
  assert.doesNotMatch(page, /\{eyebrow\}/);
  assert.doesNotMatch(page, /uppercase|tracking-\[/);
});

test("Clear all is available for a search even on a collection without facets", () => {
  const source = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  assert.match(source, /\{anyActive && <SafeLink[^\n]*>Clear all\{activeCount > 0[^\n]*<\/SafeLink>\}/);
  const places = readFileSync("components/vault/PlaceCollectionView.tsx", "utf8");
  const filters = places.match(/<CollectionFilters [^>]*\/>/)?.[0] ?? "";
  assert.ok(filters, "PlaceCollectionView renders CollectionFilters");
  assert.doesNotMatch(filters, /facets=/, "places is the zero-facet configuration this guards");
});

const tokens = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(m => [m[1], m[2]]));
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test("muted text reaches 4.5:1 on the app background in Light and Dark", () => {
  const css = readFileSync("app/globals.css", "utf8");
  const light = tokens(css.match(/:root[^{]*\{([^}]*)\}/)![1]);
  const dark = tokens(css.match(/\r?\n\.dark\s*\{([^}]*)\}/)![1]);
  assert.ok(light.background && light["muted-foreground"] && dark.background && dark["muted-foreground"], "theme tokens found");
  for (const [name, theme] of [["light", light], ["dark", dark]] as const) {
    for (const surface of ["background", "card"]) {
      const ratio = contrast(theme["muted-foreground"], theme[surface]);
      assert.ok(ratio >= 4.5, `${name} muted-foreground on ${surface} is ${ratio.toFixed(2)}:1`);
    }
  }
  // The workspace shell must follow the theme; a hard-coded light surface left
  // dark-mode text on a light page (1.64:1).
  const shell = readFileSync("app/app/layout.tsx", "utf8");
  assert.match(shell, /<div className="min-h-screen min-w-0 overflow-x-clip bg-background text-foreground">/);
  // Horizontal overflow stays inside the workspace (clip keeps sticky headers working).
  assert.match(shell, /<main className="min-h-screen min-w-0 overflow-x-clip [^"]*md:ml-64">/);
  assert.doesNotMatch(shell, /min-h-screen bg-stone-/);
});

// ---- Theme contrast, computed from app/globals.css -------------------------------------------
// Every role is resolved through its var() aliases, and a translucent colour is laid over the
// surface it sits on, so the ratios below are the ones a browser paints.
function themeRoles() {
  const css = readFileSync("app/globals.css", "utf8");
  const block = (source: string) => Object.fromEntries([...source.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/gi)].map(m => [m[1], m[2].trim()]));
  const light = block(css.match(/:root,\s*\.dark \.light-island \{([^}]*)\}/)![1]);
  const dark = { ...light, ...block(css.match(/\r?\n\.dark\s*\{([^}]*)\}/)![1]) };
  return { light, dark };
}
function paint(roles: Record<string, string>, role: string, over?: string): string {
  let value = roles[`--${role}`];
  assert.ok(value, `--${role} is defined`);
  for (let hops = 0; /^var\(/.test(value); hops++) {
    assert.ok(hops < 8, `--${role} resolves`);
    const next = value.match(/^var\((--[a-z0-9-]+)\)$/)?.[1];
    assert.ok(next && roles[next], `--${role} points at a defined role (${value})`);
    value = roles[next];
  }
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const translucent = value.match(/^#([0-9a-f]{6})([0-9a-f]{2})$/i);
  assert.ok(translucent && over, `--${role} is a solid colour or sits on a named surface (${value})`);
  const alpha = parseInt(translucent[2], 16) / 255;
  const under = paint(roles, over);
  return "#" + [0, 2, 4].map(i => Math.round(parseInt(translucent[1].slice(i, i + 2), 16) * alpha + parseInt(under.slice(i + 1, i + 3), 16) * (1 - alpha)).toString(16).padStart(2, "0")).join("");
}
const wash = (roles: Record<string, string>, role: string, alpha: number, over: string) => {
  const [top, under] = [paint(roles, role), paint(roles, over)];
  return "#" + [1, 3, 5].map(i => Math.round(parseInt(top.slice(i, i + 2), 16) * alpha + parseInt(under.slice(i, i + 2), 16) * (1 - alpha)).toString(16).padStart(2, "0")).join("");
};

test("Family History keeps its locked palette: parchment, forest ink, gold as a mark", () => {
  const { light, dark } = themeRoles();
  assert.equal(paint(light, "background"), "#f7f3e8");
  assert.equal(paint(light, "foreground"), "#281f19");
  assert.equal(paint(light, "primary"), "#23503d", "the primary accent is forest ink");
  assert.equal(paint(light, "ring"), "#23503d");
  assert.equal(paint(light, "accent"), "#c57d39", "gold is the mark");
  assert.equal(paint(dark, "primary"), "#a9d5b7", "dark keeps the forest hue, lifted for contrast");
  // Evidence stays green and annotation stays rust, in their tone roles, in both themes.
  for (const roles of [light, dark]) {
    const channels = (role: string) => [1, 3, 5].map(i => parseInt(paint(roles, role).slice(i, i + 2), 16));
    const [er, eg, eb] = channels("evidence");
    assert.ok(eg > er && eg > eb, "evidence is green");
    const [ar, ag, ab] = channels("annotation");
    assert.ok(ar > ag && ag > ab, "annotation is rust");
    const [pr, pg, pb] = channels("primary");
    assert.ok(pg > pb && pb > pr, "primary is forest green");
  }
});

test("text roles reach 4.5:1 on every surface they sit on, in Light and Dark", () => {
  const { light, dark } = themeRoles();
  for (const [name, roles] of [["light", light], ["dark", dark]] as const) {
    const check = (text: string, surface: string, textHex = paint(roles, text), surfaceHex = paint(roles, surface)) => {
      const ratio = contrast(textHex, surfaceHex);
      assert.ok(ratio >= 4.5, `${name}: ${text} on ${surface} is ${ratio.toFixed(2)}:1`);
    };
    for (const surface of ["background", "card", "surface-2"]) {
      for (const text of ["foreground", "muted-foreground", "primary", "evidence", "annotation", "destructive"]) check(text, surface);
    }
    for (const text of ["foreground", "muted-foreground", "primary"]) check(text, "secondary");
    check("accent-gold-ink", "background"); check("accent-gold-ink", "card");
    // Fills and washes.
    check("primary-foreground", "primary");
    check("secondary-foreground", "secondary");
    check("accent-foreground", "accent");
    check("destructive", "destructive-surface");
    check("annotation", "annotation-surface");
    check("evidence", "evidence-surface");
    // A selected filter chip: text on the 10% accent wash over the page and over a card.
    for (const surface of ["background", "card"]) {
      const chip = wash(roles, "primary", 0.1, surface);
      for (const text of ["foreground", "muted-foreground"]) check(text, `primary wash on ${surface}`, paint(roles, text), chip);
    }
    // The navigation rail is ink in both themes.
    for (const surface of ["rail", "rail-raised"]) { check("rail-foreground", surface); check("rail-muted", surface); }
  }
});

test("control edges and focus rings reach 3:1 on every surface, in Light and Dark", () => {
  const { light, dark } = themeRoles();
  for (const [name, roles] of [["light", light], ["dark", dark]] as const) {
    assert.equal(paint(roles, "input"), paint(roles, "edge"), `${name}: inputs use the control edge`);
    for (const surface of ["background", "card", "surface-2", "secondary"]) {
      const ratio = contrast(paint(roles, "edge"), paint(roles, surface));
      assert.ok(ratio >= 3, `${name}: edge on ${surface} is ${ratio.toFixed(2)}:1`);
    }
    for (const surface of ["background", "card"]) {
      const ring = contrast(paint(roles, "ring"), paint(roles, surface));
      assert.ok(ring >= 3, `${name}: ring on ${surface} is ${ring.toFixed(2)}:1`);
      // The hairline is decorative; this proves a control cannot borrow it for its boundary.
      assert.ok(contrast(paint(roles, "border", surface), paint(roles, surface)) < 3, `${name}: --border is a hairline`);
    }
    // Gold is a mark (the active-page rule on the rail), so it needs 3:1 there.
    for (const surface of ["rail", "rail-raised"]) {
      const mark = contrast(paint(roles, "accent-gold"), paint(roles, surface));
      assert.ok(mark >= 3, `${name}: gold mark on ${surface} is ${mark.toFixed(2)}:1`);
    }
  }
});

test("inputs, outline buttons and filter chips draw the control edge, never the hairline", () => {
  assert.match(readFileSync("app/globals.css", "utf8"), /input,\s*select,\s*textarea \{\s*border-color: var\(--edge\);/);
  assert.match(readFileSync("components/ui/button.tsx", "utf8"), /outline:\s*"border border-edge bg-card /);
  for (const file of ["components/ui/input.tsx", "components/ui/textarea.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /\bborder-input\b/, file);
    assert.doesNotMatch(source, /bg-input\//, `${file}: no translucent edge-coloured fill behind the edge`);
  }
  const filters = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  assert.doesNotMatch(filters, /border-border bg-card|border-foreground\/\d+|border-primary\/\d+/);
  assert.match(filters, /const idle = "border-edge bg-card text-muted-foreground hover:text-foreground"/, "unselected chips use control edge");
  assert.equal([...filters.matchAll(/\? selected : idle\}/g)].length, 3, "all three unselected chip paths apply idle");
  assert.match(readFileSync("components/collections/CollectionWorkspace.tsx", "utf8"), /const control = [`"][^`"]*\bborder-edge\b/);
});

test("fills carry their own foreground role, and errors sit on the destructive surface", () => {
  const chip = readFileSync("components/ai/AiConnectionCenter.tsx", "utf8");
  assert.match(chip, /"border-primary bg-primary text-primary-foreground"/);
  const start = readFileSync("components/vault/PrivateFamilyStart.tsx", "utf8");
  assert.match(start, /\{error \? <p role="alert" className="[^"]*\bbg-destructive-surface\b[^"]*\btext-destructive\b/);
  for (const file of ["components/ai/AiConnectionCenter.tsx", "components/vault/PrivateFamilyStart.tsx", "components/vault/StoryWriterStudio.tsx", "app/app/experiments/page.tsx", "app/app/me/page.tsx"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /bg-primary[^"`]*\btext-white\b|(?<![\w-])(?:bg|text|border|outline)-(?:rose|stone)-\d|(?:bg|text|border)-\[#/, file);
  }
});

test("the upload-limits admin styles use only roles the theme defines, and never a surface as text", () => {
  const { light } = themeRoles();
  const css = readFileSync("components/v2/admin/usage-limits.module.css", "utf8");
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)\)/g)].map(m => m[1]));
  assert.ok(used.size > 5, "roles found");
  for (const role of used) assert.ok(role in light || /^--font-(instrument-sans|cormorant-garamond)$/.test(role), `${role} is defined`);
  assert.doesNotMatch(css, /(?<![-\w])color:\s*var\(--(?:muted|card|background|secondary|surface-\d)\)/, "text uses a text role");
});

test("44px targets: tab triggers, the filter remove link and Atlas coverage actions", () => {
  const tabs = readFileSync("components/ui/tabs.tsx", "utf8");
  const trigger = tabs.match(/data-slot="tabs-trigger"[^]*?className=\{cn\(\s*"([^"]*)"/)?.[1] ?? "";
  assert.ok(trigger.split(" ").includes("min-h-11"), "tab triggers are 44px tall");
  assert.doesNotMatch(trigger, /\bh-\[calc/);
  assert.match(trigger, /data-\[state=active\]:border-edge\b/, "the selected tab is bounded by the 3:1 control edge");
  const list = tabs.match(/data-slot="tabs-list"[^]*?className=\{cn\(\s*"([^"]*)"/)?.[1] ?? "";
  assert.ok(list.split(" ").includes("h-auto") && list.split(" ").includes("flex-wrap"), "the padded list grows around its triggers");
  assert.doesNotMatch(list, /(?<![\w-])h-9\b|overflow-hidden/);
  const filters = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  assert.match(filters, /const touchHeight = "min-h-11\b/);
  assert.match(filters, /const pillBase = `inline-flex \$\{touchHeight\} /);
  assert.match(filters, /const pill = `\$\{pillBase\} [^`"]*\bshrink-0\b/);
  assert.match(filters, /aria-label=\{`Remove \$\{facet\.label\} \$\{facet\.kind === "order" \? "ordering" : "filter"\}`\} className=\{`\$\{pillBase\} \$\{selected\} collection-chip-remove min-w-11 shrink-0 justify-center /);
  assert.doesNotMatch(readFileSync("components/atlas/CoverageView.tsx", "utf8"), /(?<![\w:-])(?:min-h|min-w)-(?:8|9|10)\b|\bsize-7 shrink-0 items-center/);
});

test("phone-width controls are 44px whatever the pointer reports", () => {
  const button = readFileSync("components/ui/button.tsx", "utf8");
  assert.match(button, /whitespace-nowrap max-md:min-h-11 pointer-coarse:min-h-11/);
  for (const size of ["icon", "\"icon-sm\"", "\"icon-lg\""]) assert.match(button, new RegExp(`${size}: "size-\\d+ max-md:min-w-11 pointer-coarse:min-w-11"`));
  assert.match(readFileSync("app/globals.css", "utf8"), /summary\.disclosure \{[^}]*min-height: 2\.75rem;[^}]*align-content: center;/);
  const parts = readFileSync("components/atlas/AtlasParts.tsx", "utf8");
  assert.match(parts, /className=\{`min-h-11 min-w-11 rounded-md px-3/, "a short segmented option such as All is still 44px wide");
  assert.match(parts, /ring-1 ring-edge/, "the selected segment is bounded by the control edge");
});

test("destructive text sits on the destructive surface, never a faint wash", () => {
  const files = ["components/ai/AiConnectionCenter.tsx", "components/ai/ConnectionMatrix.tsx", "components/atlas/CoverageView.tsx", "components/atlas/EvidenceXRayView.tsx", "components/queue/QueueWorkspace.tsx", "components/vault/PersonWorkspaceView.tsx", "components/ui/dropdown-menu.tsx", "app/app/imports/page.tsx", "app/app/people/[personId]/ai/page.tsx"];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /bg-destructive\/(?:5|10|15|20)\b/, `${file} keeps no faint destructive wash under text`);
    assert.doesNotMatch(source, /text-destructive\/\d/, `${file} keeps destructive text at full strength`);
  }
  const { light, dark } = themeRoles();
  for (const theme of [light, dark]) assert.ok(contrast(paint(theme, "destructive"), paint(theme, "destructive-surface")) >= 4.5);
});

test("Atlas coverage: status edges are full-strength roles and no status line sits above a hero", () => {
  const coverage = readFileSync("components/atlas/CoverageView.tsx", "utf8");
  // Decorative gridlines and legend chips may stay faint; the cell buttons and status badges may not.
  const statusStyles = coverage.match(/const CELL_STYLES[^]*?const STATUS_BADGE_STYLES[^]*?\};/)?.[0] ?? "";
  assert.ok(statusStyles.includes("conflict:"));
  assert.doesNotMatch(statusStyles, /(?:border|text)-[a-z-]+\/\d|bg-destructive\//);
  assert.equal(coverage.match(/className="min-h-11 min-w-0 flex-1 text-left/g)?.length, 2, "both ancestor row buttons are 44px tall");
  const timeline = readFileSync("components/atlas/TimelineWorkspace.tsx", "utf8");
  const timelineHero = timeline.indexOf("<h1 ");
  const timelineReadOnly = timeline.indexOf("read-only</p>");
  assert.ok(timelineHero > 0 && (timelineReadOnly === -1 || timelineReadOnly > timelineHero), "components/atlas/TimelineWorkspace.tsx puts no read-only status above the headline");
  const visualAtlas = readFileSync("components/atlas/VisualAtlas.tsx", "utf8");
  const atlasHero = visualAtlas.indexOf("<h1 ");
  const atlasReadOnly = visualAtlas.indexOf("read-only</p>");
  assert.ok(atlasHero > 0 && (atlasReadOnly === -1 || atlasReadOnly > atlasHero), "components/atlas/VisualAtlas.tsx puts no read-only status above the headline");
});

test("AI analysis and Imports actions are sentence case, and person back links are 44px", () => {
  const ai = readFileSync("app/app/people/[personId]/ai/page.tsx", "utf8");
  assert.doesNotMatch(ai, /Use Redacted Data|Use Original Data|Export Prompt|Import Results|AI Analysis/);
  assert.doesNotMatch(readFileSync("app/app/imports/page.tsx", "utf8"), /Import Capture Package/);
  for (const page of ["ai", "contextualized", "raw"]) {
    assert.match(readFileSync(`app/app/people/[personId]/${page}/page.tsx`, "utf8"), /className="[^"]*\bmin-h-11\b[^"]*"\s*>\s*<ArrowLeft[^>]*\/>\s*Back to \{personName\}/);
  }
  const center = readFileSync("components/ai/AiConnectionCenter.tsx", "utf8");
  assert.equal(center.match(/<label htmlFor=\{[^>]+\} className="-m-3 flex size-11 /g)?.length, 2, "the scope checkbox and the boundary radio sit in 44px labels");
});

test("the Admin link on the rail uses rail roles, not card ink", async () => {
  const panel = readFileSync("components/layout/VaultAccountPanel.tsx", "utf8");
  assert.match(panel, /<AdminMenuLink surface="rail"/);
  assert.match(panel, /surface === "rail"\s*\? "text-rail-foreground hover:bg-rail-raised"/);
  const { cn } = await import("../lib/utils");
  assert.equal(cn("text-card-foreground hover:bg-muted", "text-rail-foreground hover:bg-rail-raised"), "text-rail-foreground hover:bg-rail-raised");
});

test("one density: no density toggle, and legacy saved views still open", async () => {
  const workspace = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  assert.doesNotMatch(workspace, /[Cc]ompact density|settings\.compact|\bcompact=\{|update\(\{ compact/);
  assert.doesNotMatch(readFileSync("components/collections/CollectionRecords.tsx", "utf8"), /is-compact|\bcompact \?/);
  assert.doesNotMatch(readFileSync("app/globals.css", "utf8"), /is-compact/);
  const { parseCollectionPreferences, SINGLE_DENSITY } = await import("../components/collections/useCollectionPreferences");
  const view = { id: "v1", name: "Ready to review", view: "table", columns: ["sources"], group: "workflow", sort: "", descending: false, query: "smith", status: "", filters: { q: "smith" } };
  // A legacy arrangement: compact chosen on the page and on a saved view.
  const legacy = parseCollectionPreferences(JSON.stringify({ view: "list", compact: true, activeViewId: "v1", saved: [{ ...view, compact: true }] }));
  assert.equal("compact" in legacy, false, "the page-level density choice is dropped");
  assert.equal(legacy.view, "list");
  assert.equal(legacy.activeViewId, "v1");
  assert.deepEqual(legacy.saved, [{ ...view, compact: SINGLE_DENSITY }]);
  // A view saved with no density field at all is read the same way.
  assert.deepEqual(parseCollectionPreferences(JSON.stringify({ saved: [view] })).saved, [{ ...view, compact: SINGLE_DENSITY }]);
  // New views keep the constant so a build that still requires the field can read them.
  assert.match(workspace, /const value = \{ \.\.\.current, compact: SINGLE_DENSITY, columnVersion, id: createViewId\(\), name: newName\.trim\(\) \};/);
  assert.deepEqual(parseCollectionPreferences("not json"), {});
});

test("one purposeful count per collection: the loaded-row count appears once", () => {
  const workspace = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  assert.equal([...workspace.matchAll(/const count = <p aria-live="polite"/g)].length, 1);
  assert.equal([...workspace.matchAll(/\{count\}/g)].length, 2, "count renders in exactly one branch of heading ? ... : ...");
  assert.match(workspace, /heading \? <>[\s\S]*\{count\}[\s\S]*<\/> : <div className="mb-3">\{count\}\{gap\}<\/div>/);
  assert.match(workspace, /loaded \? "loaded " : ""/);
  const operations = readFileSync("components/operations/OperationsView.tsx", "utf8");
  assert.doesNotMatch(operations, /rows\.length\} loaded|"Loaded rows"/);
  assert.match(operations, /summaryScope==="vault"\?\[\["Vault rows",summary\.visibleRows\]/, "the whole-vault total is a separate figure and stays");
  for (const file of ["components/vault/PlaceCollectionView.tsx", "components/vault/WritingCandidatesView.tsx", "components/audit/AuditWorkspace.tsx"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /\.length\} (?:loaded|readiness candidates are loaded)/, file);
  }
});

test("hero headlines are at least 34px, sentence case, with no badge or kicker above", () => {
  const header = readFileSync("components/vault/PersonHeader.tsx", "utf8");
  assert.match(header, /<h1 className="[^"]*\btext-4xl\b[^"]*">\{person\.displayName\}<\/h1>/);
  assert.doesNotMatch(header, /font-mono/);
  const ai = readFileSync("app/app/people/[personId]/ai/page.tsx", "utf8");
  assert.match(ai, /<h1 className="[^"]*\btext-4xl\b[^"]*">\s*<Brain [^>]*\/>\s*AI analysis\s*<\/h1>/);
  assert.doesNotMatch(ai, /AI Analysis/);
  const experiments = readFileSync("app/app/experiments/page.tsx", "utf8");
  const hero = experiments.indexOf("<h1 ");
  assert.ok(hero > 0 && experiments.indexOf("Experimental tools lab") > experiments.indexOf("</h1>", hero), "the lab badge sits below the headline");
  assert.doesNotMatch(experiments.slice(experiments.lastIndexOf("<section", hero), hero), /<Badge/);
});

test("API error strings are unchanged; friendlier wording is display-only", () => {
  const server = readFileSync("lib/convex/server.ts", "utf8");
  for (const title of ["Vault backend unavailable", "Convex Deployment Needs Update", "Vault backend request failed"]) assert.ok(server.includes(`title: "${title}"`), title);
  const card = readFileSync("components/vault/VaultStateCard.tsx", "utf8");
  assert.match(card, /"Convex Deployment Needs Update": "Vault deployment needs an update"/);
  assert.match(card, /title=\{DISPLAY_TITLES\[title\] \?\? title\}/);
});

test("former light-island pages follow the theme through tokens", () => {
  for (const page of ["library", "me", "settings/data", "imports", "experiments"]) {
    const source = readFileSync(`app/app/${page}/page.tsx`, "utf8");
    assert.doesNotMatch(source, /light-island/, page);
    assert.doesNotMatch(source, /(?<![:\w-])(?:text|bg|border)-(?:stone|zinc)-\d/, page);
  }
});

const LIGHT_ISLAND_FILES = [
  "app/app/library/page.tsx", "app/app/me/page.tsx", "app/app/settings/data/page.tsx", "app/app/imports/page.tsx",
  "app/app/experiments/page.tsx", "app/app/people/[personId]/ai/page.tsx",
  "app/app/people/[personId]/contextualized/page.tsx", "app/app/people/[personId]/raw/page.tsx",
  "app/app/people/[personId]/story-writer/page.tsx", "components/vault/StoryWriterStudio.tsx",
];

test("the workspace follows the device or saved theme, including portals", () => {
  const theme = readFileSync("components/marketing/drawn/HomeTheme.tsx", "utf8");
  assert.match(theme, /document\.documentElement/);
  assert.match(theme, /classList\.toggle\("dark", theme === "dark"\)/);
  const shell = readFileSync("app/app/layout.tsx", "utf8");
  assert.match(shell, /<HomeTheme>[\s\S]*<QueueNavCountsProvider[\s\S]*<\/QueueNavCountsProvider>[\s\S]*<\/HomeTheme>/);
});

test("dark: utilities switch off inside light islands; dark-ready pages are not islands", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /@custom-variant dark \(&:is\(\.dark \*\):not\(\.light-island, \.light-island \*\)\);/);
  assert.doesNotMatch(readFileSync("app/app/people/new/page.tsx", "utf8"), /light-island/);
  // The live Timeline and Visual Atlas use theme tokens throughout.
  for (const file of ["app/app/timeline/page.tsx", "app/app/atlas/page.tsx", "components/atlas/VisualAtlas.tsx", "components/atlas/TimelineWorkspace.tsx"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /light-island|text-stone-|bg-stone-/, file);
  }
});

test("workspace pages use theme tokens, not hard-coded stone text, in both themes", () => {
  for (const file of LIGHT_ISLAND_FILES) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /light-island/, file);
    assert.doesNotMatch(source, /(?<![:\w-])text-stone-\d/, file);
  }
});

test("compact (drawer) collection options open inline so View radios stay inside the drawer", () => {
  const source = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  assert.match(source, /className=\{compactPanel\?"mt-2 w-full min-w-0 rounded-lg border border-border bg-card p-4":"fixed inset-x-4/);
});

test("person loading states outside the light island use theme text (>= 4.5:1 in both themes)", () => {
  for (const page of ["ai", "contextualized", "raw"]) {
    const source = readFileSync(`app/app/people/[personId]/${page}/page.tsx`, "utf8");
    assert.match(source, /<div className="p-8 text-center text-muted-foreground">/, page);
    assert.doesNotMatch(source, /<div className="p-8 text-center text-stone-/, page);
  }
});

test("80-character saved-view names wrap in full inside the pill at 390px", () => {
  const source = readFileSync("components/collections/CollectionWorkspace.tsx", "utf8");
  // Button's base classes are h-9 + whitespace-nowrap + shrink-0 + justify-center. A saved-view
  // pill must override each (twMerge resolves the later class) so an accepted 80-character name
  // wraps across lines inside the pill, shown in full with no ellipsis and no hover, and the pill
  // never exceeds the row width (the workspace shell clips x-overflow) at any breakpoint.
  const pill = source.match(/\{saved\.map\(\(value\) => <Button [^]*?<\/Button>\)\}/)?.[0] ?? "";
  assert.ok(pill, "saved-view pill not found");
  const pillClass = pill.match(/<Button [^>]*?className="([^"]*)"/)?.[1] ?? "";
  for (const cls of ["h-auto", "min-h-11", "min-w-0", "max-w-full", "shrink", "justify-start", "whitespace-normal", "rounded-xl", "text-left", "leading-snug"]) {
    assert.ok(pillClass.split(" ").includes(cls), `pill missing ${cls}`);
  }
  assert.match(pill, /<span className="min-w-0 max-w-full whitespace-normal break-words text-left leading-snug">\{value\.name\}<\/span>/);
  // No single-line truncation or overflow-hiding anywhere in the pill.
  assert.doesNotMatch(pill, /truncate|text-ellipsis|line-clamp|whitespace-nowrap[^"]*">\{value\.name|overflow-hidden|overflow-x-/);
  assert.match(pill, /<span className="shrink-0 whitespace-nowrap">· edited<\/span>/);
  assert.match(source, /<Input id=\{`\$\{id\}-name`\}.*?maxLength=\{80\}/);
  assert.match(source, /aria-label="Saved views" className="[^"]*flex-wrap/);
  // Manage views and the save confirmation wrap long unbroken names instead of overflowing.
  assert.match(source, /<span className="min-w-0 text-sm \[overflow-wrap:anywhere\]">\{value\.name\}<\/span>/);
  assert.match(source, /role="status" className="mb-3 text-sm text-annotation \[overflow-wrap:anywhere\]"/);
});
