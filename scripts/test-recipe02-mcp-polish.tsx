import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CopyConnectionText, copyButtonCopy } from "../components/ai/CopyConnectionText";
import { CollectionFilters } from "../components/collections/CollectionFilters";
import { peekClosesOnEscape, peekToggleAllowed } from "../components/collections/CollectionRecords";
import { CollectionWorkspace, type CollectionColumn } from "../components/collections/CollectionWorkspace";
import { revealChip } from "../components/collections/useKeyboardReveal";
import { MCP_CONNECTION_URL } from "../lib/mcp/setupCopy";

// Node 25+ ships a global localStorage that refuses use without a backing file.
// Give every run the same in-memory Storage so Node 24 and Node 26 agree.
const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, String(value)),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => memory.clear(),
    key: (index: number) => [...memory.keys()][index] ?? null,
    get length() { return memory.size; },
  },
});

const noop = () => {};
const router: AppRouterInstance = { push: noop, back: noop, forward: noop, replace: noop, refresh: noop, prefetch: noop, bfcacheId: "test" };
const html = (element: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={router}>{element}</AppRouterContext.Provider>);
const css = readFileSync("app/globals.css", "utf8");
const rule = (selector: string) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

type Row = { id: string; name: string; years: string; place: string; relation: string; ai?: number };
const rows: Row[] = [{ id: "r1", name: "Margaretha Wilhelmina Johanna van der Westhuizen-Smith", years: "1864–1950", place: "Rotterdam, Zuid-Holland, Netherlands", relation: "Great-great-grandmother", ai: Date.UTC(2026, 10, 2) }];
const columns: CollectionColumn<Row>[] = [
  { key: "years", label: "Born–died", compactLabel: "", render: r => r.years },
  { key: "place", label: "Birthplace", render: r => r.place },
  { key: "relation", label: "Relationship", render: r => r.relation },
  { key: "notes", label: "Source notes", render: () => "Baptism register entry 112, transcribed in full without any character cutoff at all." },
];
const workspace = (view: "list" | "grid" | "table" = "list") => html(<CollectionWorkspace rows={rows} columns={columns} defaultView={view}
  preferenceKey={`test.recipe02.${view}`} loadMoreHref={null} primaryColumn="years"
  rowKey={r => r.id} rowTitle={r => r.name} rowHref={r => `/app/people/${r.id}`} renderIdentity={r => r.name}
  renderActions={() => <button type="button">Row menu</button>}
  rowProvenance={r => r.ai ? { label: "Added by your AI", timestamp: r.ai } : null}
  searchControls={<CollectionFilters path="/app/people" noun="people" query="" queryLabel="Search people" placeholder="Name" />} emptyState={null} />);

test("/mcp address renders on one container-sized line with no clipping, scroll or Copy overlap", () => {
  assert.equal(MCP_CONNECTION_URL.endsWith("/mcp"), true);
  const markup = html(<CopyConnectionText label="Paste this address into your AI" value={MCP_CONNECTION_URL} />);
  assert.match(markup, new RegExp(`--fit-chars:${MCP_CONNECTION_URL.length + 1}`));
  assert.match(markup, /class="fit-line [^"]*"/);
  assert.match(markup, /data-fit-line="true" class="fit-line-text/);
  // Copy is a sibling in a wrapping row, never laid over the field.
  assert.doesNotMatch(markup, /absolute/);
  assert.match(markup, /flex-wrap items-center gap-2"><div class="fit-line/);
  assert.match(rule(".fit-line"), /container-type:\s*inline-size/);
  assert.match(rule(".fit-line"), /--fit-max:[^;]+;\s*--fit-chars:/);
  const text = rule(".fit-line-text");
  assert.match(text, /white-space:\s*nowrap/);
  assert.match(text, /font-size:\s*min\(var\(--fit-max\),\s*calc\(\(100cqi - var\(--fit-pad\)\) \/ \(var\(--fit-chars\) \* \.62\)\)\)/);
  // Worst case 320px: page and card padding leave >= 238px; the address must still fit above 8px.
  const fontAt = (box: number) => Math.min(14, (box - 20) / ((MCP_CONNECTION_URL.length + 1) * 0.62));
  assert.ok(fontAt(238) >= 8, `address too small at 320px: ${fontAt(238)}px`);
  assert.ok(fontAt(238) * 0.6 * MCP_CONNECTION_URL.length <= 238 - 20, "address would clip at 320px");
});

test("Copy keeps its accessible name aligned with its visible words, with no parentheses", () => {
  for (const state of ["idle", "copied", "blocked"] as const) {
    const { visible, label } = copyButtonCopy(state, "connection address");
    assert.ok(label.startsWith(visible), `${label} should start with ${visible}`);
    assert.doesNotMatch(label, /[()]/);
    assert.match(label, / — /);
  }
  assert.equal(copyButtonCopy("copied", "connection address").label, "Copied — connection address");
  const markup = html(<CopyConnectionText label="Address" value={MCP_CONNECTION_URL} />);
  assert.match(markup, /aria-label="Copy — connection address"[^>]*>.*Copy<\/button>/);
  const source = readFileSync("components/ai/CopyConnectionText.tsx", "utf8");
  assert.match(source, />Select text<\/button>/);
  assert.match(source, /flex-wrap items-center gap-x-3/);
});

test("/ai keeps prompts, tool lists and limits inside their boxes at 320px", () => {
  const page = readFileSync("app/ai/page.tsx", "utf8");
  for (const fragment of [/<dl className="min-w-0 max-w-full[^"]*\[overflow-wrap:anywhere\]/, /<ul className="mt-2 min-w-0 max-w-full[^"]*\[overflow-wrap:anywhere\]/, /“\{AI_FIRST_PROMPT\}”/])
    assert.match(page, fragment);
  const brief = readFileSync("components/ai/AiConnectionCenter.tsx", "utf8");
  assert.match(brief, /<pre className="min-w-0 max-w-full whitespace-pre-wrap[^"]*\[overflow-wrap:anywhere\]/);
  assert.doesNotMatch(page, /rounded-full border[^"]*">(?:ChatGPT|Claude|Gemini|Grok)</);
});

test("Recipe 02 rows: two lines, 56px tap height, non-shrinking primary and a measured trailing gap", () => {
  const markup = workspace("list");
  assert.match(markup, /<li data-row="r1" class="collection-row min-w-0"><div class="collection-row-line">/);
  assert.match(markup, /class="collection-row-primary figure" title="Born–died">1864–1950/);
  assert.match(markup, /<div class="collection-row-meta">/);
  assert.match(markup, /class="collection-row-trail"><label[^>]*><input type="checkbox"[^>]*aria-label="Select Margaretha/);
  assert.match(rule(".collection-row-line"), /min-height:\s*3\.5rem/);
  const primary = rule(".collection-row-primary");
  assert.match(primary, /flex:\s*0 0 auto/);
  assert.match(primary, /white-space:\s*nowrap/);
  // Regression (audit #6): "123 sources" and "1847–1921" were clipped to "123 so…" and "1847–1…".
  assert.doesNotMatch(primary, /max-width|overflow|text-overflow/);
  assert.match(rule(".collection-row-meta > .collection-row-fact:first-child"), /flex:\s*0 0 auto/);
  assert.match(rule(".collection-row-text"), /min-width:\s*0/);
  assert.match(rule(".collection-row-meta > .collection-row-fact"), /min-width:\s*0/);
  // The measured 8px gap is the row's flex gap; nothing pulls the trail closer.
  assert.match(rule(".collection-row-line"), /gap:\s*\.5rem/);
  assert.match(rule(".collection-row-trail"), /margin-left:\s*0/);
  assert.match(rule(".collection-row-trail > *"), /margin-left:\s*0/);
  assert.match(rule(".collection-row-title"), /min-height:\s*1\.5rem/);
});

test("Peek is read-only context with the full title, every field, actions, AI stamp and a way to the full page", () => {
  for (const view of ["list", "grid"] as const) {
    const markup = workspace(view);
    const peek = markup.match(/<div id="collection-peek-r1"[\s\S]*?Open full page[\s\S]*?<\/a><\/div>/)?.[0] ?? "";
    assert.ok(peek, `${view} renders a Peek`);
    assert.match(peek, /role="region" aria-label="Peek — Margaretha Wilhelmina Johanna van der Westhuizen-Smith" hidden=""/);
    // List titles clamp to two lines, so the list Peek shows the full name; a grid card shows it unclamped above and only announces it.
    assert.match(peek, view === "list"
      ? /<p class="collection-peek-title">Margaretha Wilhelmina Johanna van der Westhuizen-Smith<\/p>/
      : /<p class="collection-peek-title sr-only">Margaretha Wilhelmina Johanna van der Westhuizen-Smith<\/p>/);
    for (const field of ["Born–died", "Birthplace", "Relationship", "Source notes"]) assert.match(peek, new RegExp(`<dt>${field}</dt>`));
    assert.match(peek, /without any character cutoff at all\./);
    assert.match(peek, /How this got here: AI[^"]*"/);
    assert.match(peek, /<time[^>]*dateTime="2026-11-02T00:00:00.000Z"/);
    assert.match(peek, />Added by your AI</);
    // Regression (audit #3): write actions stay outside a non-Queue Peek.
    assert.doesNotMatch(peek, /Row menu/);
    assert.match(markup, /Row menu/);
    assert.match(peek, /href="\/app\/people\/r1"[^>]*>Open full page<span aria-hidden="true"> →<\/span><\/a>/);
    assert.match(markup, /aria-expanded="false" aria-controls="collection-peek-r1" aria-label="Peek — Margaretha/);
  }
  assert.match(rule(".collection-peek"), /box-sizing:\s*border-box/);
  assert.match(rule(".collection-peek"), /max-width:\s*100%/);
  // Table keeps every column in full and is untouched.
  assert.match(workspace("table"), /<table\b[^>]*collection-table/);
});

test("links, checkboxes, menus and portaled panels never toggle Peek", () => {
  const surface = { contains: (node: unknown) => node !== portaled && node !== undefined };
  const own = (selector: string | null) => ({ closest: (query: string) => selector && query.split(",").includes(selector) ? own(selector) : null });
  const portaled = own(null);
  const event = (target: unknown, defaultPrevented = false) => ({ target, currentTarget: surface, defaultPrevented }) as unknown as Parameters<typeof peekToggleAllowed>[0];
  assert.equal(peekToggleAllowed(event(own(null))), true, "row background toggles");
  for (const control of ["a", "button", "input", "label", "[role=menu]", "[role=menuitem]", "[data-no-peek]"])
    assert.equal(peekToggleAllowed(event(own(control))), false, `${control} keeps its own click`);
  assert.equal(peekToggleAllowed(event(portaled)), false, "portaled content bubbles through React but is outside the row");
  assert.equal(peekToggleAllowed(event(own(null), true)), false, "handled clicks stay handled");
});

test("Escape closes Peek from chevron or row background, and leaves nearer dialogs and menus alone", () => {
  const at = (inside: string | null) => ({ closest: (query: string) => inside && query.includes(inside) ? {} : null });
  assert.equal(peekClosesOnEscape({ key: "Escape", defaultPrevented: false, target: at(null) as unknown as EventTarget }), true);
  assert.equal(peekClosesOnEscape({ key: "Escape", defaultPrevented: false, target: null }), true, "focus left on the page body after a background tap");
  for (const inside of ["[role=dialog]", "[role=menu]", "details[open]"])
    assert.equal(peekClosesOnEscape({ key: "Escape", defaultPrevented: false, target: at(inside) as unknown as EventTarget }), false);
  assert.equal(peekClosesOnEscape({ key: "Enter", defaultPrevented: false, target: null }), false);
  // Regression (audit #2): Escape while typing a Queue reply keeps Peek open and the field focused.
  const field = (selector: string) => ({ closest: (query: string) => query.split(",").includes(selector) ? {} : null });
  for (const control of ["textarea", "select", "[contenteditable=true]", "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset])"])
    assert.equal(peekClosesOnEscape({ key: "Escape", defaultPrevented: false, target: field(control) as unknown as EventTarget }), false, control);
  const source = readFileSync("components/collections/CollectionRecords.tsx", "utf8");
  assert.match(source, /document\.addEventListener\("keydown", onKey\)/, "listens at document level so background-opened Peeks close too");
  assert.match(source, /closePeek[\s\S]*?chevrons\.current\.get\(key\)\?\.focus\(\)/, "focus returns to the chevron");
});

test("keyboard focus reveals a whole chip with clearance; pointer presses move the strip 0px", () => {
  const style = new Map<unknown, CSSStyleDeclaration>();
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle = (node: unknown) => style.get(node) ?? ({ display: "block", position: "static" } as CSSStyleDeclaration);
  const rect = (left: number, width: number) => ({ left, right: left + width, width }) as DOMRect;
  const finder = { getBoundingClientRect: () => rect(0, 112) };
  const chip = { parentElement: null as unknown, getBoundingClientRect: () => rect(300, 90) };
  const early = { parentElement: null as unknown, getBoundingClientRect: () => rect(60, 90) };
  const strip = { scrollWidth: 900, clientWidth: 320, scrollLeft: 100, contains: () => true, children: [finder, chip, early], getBoundingClientRect: () => rect(0, 320) };
  chip.parentElement = strip; early.parentElement = strip;
  style.set(finder, { display: "block", position: "sticky" } as CSSStyleDeclaration);
  revealChip(strip as unknown as HTMLElement, chip as unknown as HTMLElement);
  assert.equal(strip.scrollLeft, 100 + (390 - (320 - 20)), "Tab brings the chip's end fully into view");
  strip.scrollLeft = 100;
  revealChip(strip as unknown as HTMLElement, early as unknown as HTMLElement);
  assert.equal(strip.scrollLeft, 100 - (112 + 20 - 60), "Shift+Tab clears the sticky finder");
  const source = readFileSync("components/collections/useKeyboardReveal.ts", "utf8");
  assert.match(source, /pointerScroll = node\.scrollLeft/);
  assert.match(source, /document\.addEventListener\("keydown", onKeyDown, true\)/);
  const filters = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  assert.match(filters, /ref=\{activeRail\}/);
  assert.match(filters, /ref=\{optionRail\}/);
  assert.match(rule(".collection-strip"), /min-width:\s*0;\s*max-width:\s*100%/);
  // A chip wider than the space beside a sticky finder still shows its start (where focus lands).
  const wide = { parentElement: null as unknown, getBoundingClientRect: () => rect(500, 300) };
  const tight = { scrollWidth: 900, clientWidth: 320, scrollLeft: 0, contains: () => true, children: [finder, wide], getBoundingClientRect: () => rect(0, 320) };
  wide.parentElement = tight;
  revealChip(tight as unknown as HTMLElement, wide as unknown as HTMLElement);
  assert.equal(tight.scrollLeft, 500 - 112);
  // Regression (R2 #4): a chip filling a 320px strip (4px padding each side) shows every pixel
  // of its 44px remove button and focus ring, in both directions.
  style.set("pad", { display: "flex", position: "static", paddingLeft: "4px", paddingRight: "4px" } as unknown as CSSStyleDeclaration);
  for (const [from, label] of [[420, "Tab"], [-380, "Shift+Tab"]] as const) {
    const full = { parentElement: null as unknown, getBoundingClientRect: () => rect(from, 312) };
    const phone = { scrollWidth: 1200, clientWidth: 320, scrollLeft: 500, contains: () => true, children: [full], getBoundingClientRect: () => rect(0, 320) };
    full.parentElement = phone;
    style.set(phone, style.get("pad")!);
    revealChip(phone as unknown as HTMLElement, full as unknown as HTMLElement);
    const shownLeft = from - (phone.scrollLeft - 500);
    assert.equal(shownLeft, 4, `${label}: chip starts at the padding edge`);
    assert.ok(shownLeft + 312 <= 320 - 4, `${label}: remove button and ring end inside the strip`);
  }
  // No conflicting shrink-0 on the chosen chip or its label; only the remove button refuses to shrink.
  const chipSource = readFileSync("components/collections/CollectionFilters.tsx", "utf8");
  const chosenChip = chipSource.match(/className=\{chosen \? "collection-chip[^"]*"/)?.[0] ?? "";
  assert.ok(chosenChip, "chosen chip wrapper found");
  assert.doesNotMatch(chosenChip, /shrink-0/);
  const chosenLabel = chipSource.match(/className=\{chosen \? `\$\{pillBase\}[^`]*collection-chip-label[^`]*`/)?.[0] ?? "";
  assert.ok(chosenLabel, "chosen label uses the base pill");
  assert.doesNotMatch(chosenLabel, /shrink|max-w/);
  assert.doesNotMatch(chipSource.match(/const pillBase = `[^`]*`/)?.[0] ?? "", /shrink/);
  assert.match(chipSource, /collection-chip-remove min-w-11 shrink-0/);
  assert.match(rule(".collection-chip"), /flex:\s*0 0 auto;\s*min-width:\s*0;\s*max-width:\s*100%/);
  assert.match(rule(".collection-chip > .collection-chip-label"), /flex:\s*0 1 auto;\s*min-width:\s*0/);
  assert.match(rule(".collection-chip > .collection-chip-remove"), /flex:\s*none;\s*min-width:\s*2\.75rem/);
});

test("filter strips keep Clear and its count beside, never crushing, the pills", () => {
  const markup = html(<CollectionFilters path="/app/stories" noun="stories" query="Jane" queryLabel="Search" placeholder="Title"
    values={{ workflow: "ready" }} facets={[{ key: "workflow", label: "Workflow", options: [{ value: "ready", label: "Ready" }] }]} />);
  assert.match(markup, /collection-filter-bar min-w-0 max-w-full flex-wrap/);
  // Regression (audit #4): Clear all wraps early so the strip gets its full width,
  // and an active chip plus its 44px remove button always fit inside the strip.
  assert.match(markup, /class="flex flex-1 basis-\[18rem\] collection-strip min-w-0 max-w-full/);
  assert.match(markup, /<span class="collection-chip inline-flex items-center"><button[^>]*class="[^"]*collection-chip-label rounded-r-none/);
  assert.match(markup, /aria-label="Remove Workflow filter" class="[^"]*collection-chip-remove min-w-11 shrink-0/);
  assert.match(rule(".collection-chip > .collection-chip-remove"), /flex:\s*none/);
  assert.doesNotMatch(css, /\.collection-chip > \* \{[^}]*min-width/, "never strip the remove button's 44px minimum");
  assert.match(rule(".collection-strip"), /padding:\s*\.25rem/, "focus rings are not clipped at the strip edges");
  assert.match(markup, />Clear all<span class="figure[^"]*">2<span class="sr-only"> active<\/span><\/span><\/a>/);
});

test("WCAG 2.5.3: every changed control's name contains its visible words and no parentheses", () => {
  const markup = html(<CollectionFilters path="/app/stories" noun="stories" query="Jane" queryLabel="Search" placeholder="Title"
    values={{ status: "draft" }} facets={[{ key: "status", label: "Status", picker: false, options: [{ value: "draft", label: "Draft" }] }]} />);
  assert.match(markup, /aria-label="Search Jane — remove search filter"/);
  assert.match(markup, /aria-label="Status: Draft — remove Status filter"[^>]*><span[^>]*>Status: Draft<\/span>/);
  for (const file of ["components/collections/CollectionFilters.tsx", "components/collections/CollectionRecords.tsx", "components/ai/CopyConnectionText.tsx"]) {
    const source = readFileSync(file, "utf8");
    for (const [, label] of source.matchAll(/aria-label=\{`([^`]*)`\}/g)) assert.doesNotMatch(label.replace(/\$\{[^}]*\}/g, ""), /[()]/, `${file}: ${label}`);
  }
  const sortable = html(<CollectionWorkspace rows={rows} columns={[{ key: "docs", label: "Documents", headerLabel: "Docs", render: () => 1, sortValue: () => 1 }]} defaultView="table"
    preferenceKey="test.recipe02.sort" loadMoreHref={null} rowKey={r => r.id} rowTitle={r => r.name} rowHref={() => null} renderIdentity={r => r.name} searchControls={null} emptyState={null} />);
  assert.match(sortable, /aria-label="Docs — Documents">Docs</);
});

test("Queue keeps its thread button, origin link and reply visible; only the Queue opts actions into Peek", () => {
  // Regression (audit #1): the Queue origin link was clipped under a one-line title.
  const queue = readFileSync("components/queue/QueueCollection.tsx", "utf8");
  assert.match(queue, /renderActions=\{item=><RowReply item=\{item\} onChanged=\{onChanged\} onReload=\{onReload\}\/>\} actionsInPeek fullIdentity/);
  const markup = html(<CollectionWorkspace rows={rows} columns={columns} defaultView="list" preferenceKey="test.recipe02.queue" loadMoreHref={null}
    rowKey={r => r.id} rowTitle={r => r.name} rowHref={() => null} actionsInPeek fullIdentity
    renderIdentity={r => <div><button type="button">{r.name}</button><a href="/app/queue?origin=1">Origin record</a></div>}
    renderActions={() => <textarea aria-label="Reply" />} searchControls={null} emptyState={null} />);
  assert.match(markup, /<div class="\[overflow-wrap:anywhere\] collection-row-identity"><div><button[^>]*>Margaretha[^<]*<\/button><a href="\/app\/queue\?origin=1">Origin record<\/a>/);
  assert.doesNotMatch(markup, /collection-row-title"/);
  assert.match(markup.match(/<div id="collection-peek-r1"[\s\S]*?<\/div><\/li>/)?.[0] ?? "", /aria-label="Reply"/);
  assert.match(rule(".collection-row-identity"), /min-width:\s*0/);
  // Every other caller keeps actions outside the Peek.
  for (const file of ["components/operations/OperationsCollection.tsx", "components/vault/StoriesCollectionView.tsx"])
    assert.doesNotMatch(readFileSync(file, "utf8"), /actionsInPeek/);
});

test("metadata links stay inside their fact and never cover the checkbox or chevron", () => {
  // Regression (audit #5): a 370px person link spilled out of an 83px fact box.
  const link = rule(".collection-row-meta a");
  for (const declaration of [/display:\s*inline-block/, /max-width:\s*100%/, /overflow:\s*hidden/, /text-overflow:\s*ellipsis/, /white-space:\s*nowrap/]) assert.match(link, declaration);
  assert.match(rule(".collection-row-meta > .collection-row-fact"), /min-width:\s*0;\s*overflow:\s*hidden/);
  // 24px metadata line keeps the link a full WCAG 2.2 target.
  assert.match(rule(".collection-row-meta"), /line-height:\s*1\.5rem/);
  assert.match(rule(".collection-row-trail > label"), /width:\s*2rem/);
});
