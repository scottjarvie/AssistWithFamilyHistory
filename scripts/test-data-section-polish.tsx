import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MICRO_JACK_16_PATH,
  PROVENANCE_ORIGINS,
  ProvenanceIcon,
  hasFixedContainingBlockBreaker,
  isSafeFixedPortalHost,
  resolvePortalContainer,
  type StyleLike,
} from "../components/design";
import { HeritageActivity } from "../components/activity/HeritageActivity";
import { CollectionFilters, type CollectionFacet } from "../components/collections/CollectionFilters";
import { TimeAgo } from "../components/ui/TimeAgo";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

const fakeRouter: AppRouterInstance = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
};

test("ProvenanceIcon AI origin renders canonical 16x16 knockout Micro-Jack with 44px target", () => {
  const markup = html(<ProvenanceIcon origin="ai" detail="Reviewed by Scott" />);
  assert.match(markup, /data-micro-jack=""/);
  assert.match(markup, /viewBox="0 0 16 16"/);
  assert.match(markup, /width="16"/);
  assert.match(markup, /height="16"/);
  assert.match(markup, /fill="currentColor"/);
  assert.match(markup, /fill-rule="evenodd"/);
  assert.match(markup, /aria-hidden="true"/);
  assert.ok(markup.includes(`d="${MICRO_JACK_16_PATH}"`), "canonical Micro-Jack path");
  assert.equal(PROVENANCE_ORIGINS.ai.path, MICRO_JACK_16_PATH);
  assert.match(markup, /min-h-11 min-w-11/);
  assert.doesNotMatch(markup, /Claude/);
  assert.doesNotMatch(markup, /ai-provenance/);
});

test("ProvenanceIcon and HelpToggle suppress IconTip while open for one-Escape dismissal and allow fresh re-hover while focused", () => {
  const provenanceSource = readFileSync("components/design/ProvenanceMark.tsx", "utf8");
  assert.match(provenanceSource, /<IconTip label=\{info\.label\} suppressed=\{open\}>/);
  const helpSource = readFileSync("components/design/HelpToggle.tsx", "utf8");
  assert.match(helpSource, /<IconTip label=\{label\} side="bottom" suppressed=\{open\}>/);
  const tipSource = readFileSync("components/design/IconTip.tsx", "utf8");
  assert.match(tipSource, /suppressedRef\.current/);
  assert.match(tipSource, /const open = !suppressed && \(\(hovered && !hoverDismissed\) \|\| \(focused && !focusDismissed\)\);/);
  // Re-hovering after Escape must clear hoverDismissed even while keyboard focus remains on the trigger.
  assert.match(tipSource, /onMouseEnter=[\s\S]*?if \(!suppressedRef\.current\) setHoverDismissed\(false\);/);
  assert.match(tipSource, /onMouseLeave=[\s\S]*?setHoverDismissed\(false\);/);
  assert.doesNotMatch(tipSource, /if \(!focused && !suppressedRef\.current\)/);
});

type FakeNode = {
  tag: string;
  role?: string;
  open?: boolean;
  parentElement: FakeNode | null;
  style: StyleLike;
  ownerDocument: FakeDoc;
  matchesSelector: (selector: string) => boolean;
  closest: (selector: string) => FakeNode | null;
};

type FakeDoc = {
  body: FakeNode;
  documentElement: FakeNode;
  main: FakeNode | null;
  querySelector: (selector: string) => FakeNode | null;
};

function makeNode(
  tag: string,
  parentElement: FakeNode | null,
  ownerDocument: FakeDoc,
  opts: { role?: string; open?: boolean; style?: StyleLike } = {},
): FakeNode {
  const node: FakeNode = {
    tag,
    role: opts.role,
    open: opts.open,
    parentElement,
    style: opts.style ?? {},
    ownerDocument,
    matchesSelector(selector: string) {
      return selector.split(",").map(s => s.trim()).some(part => {
        if (part === "dialog[open]") return node.tag === "dialog" && Boolean(node.open);
        if (part.startsWith('[role="')) {
          const expected = part.slice(7, -2);
          return node.role === expected;
        }
        return node.tag === part;
      });
    },
    closest(selector: string) {
      let cur: FakeNode | null = node;
      while (cur) {
        if (cur.matchesSelector(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
  };
  return node;
}

function makeDoc(): FakeDoc {
  const doc = {} as FakeDoc;
  doc.documentElement = makeNode("html", null, doc);
  doc.body = makeNode("body", doc.documentElement, doc);
  doc.main = null;
  doc.querySelector = (selector: string) => {
    if (selector.includes("main") && doc.main) return doc.main;
    return null;
  };
  return doc;
}

test("hasFixedContainingBlockBreaker detects every CSS fixed-position containing-block breaker", () => {
  const doc = makeDoc();
  const breakers: StyleLike[] = [
    { transform: "translate3d(0, 0, 0)" },
    { translate: "10px 0px" },
    { rotate: "5deg" },
    { scale: "1.02" },
    { filter: "blur(2px)" },
    { backdropFilter: "blur(8px)" },
    { webkitBackdropFilter: "blur(8px)" },
    { perspective: "800px" },
    { contain: "layout" },
    { contain: "paint" },
    { contain: "strict" },
    { contain: "content" },
    { containerType: "inline-size" },
    { willChange: "transform" },
    { willChange: "translate" },
    { willChange: "rotate" },
    { willChange: "scale" },
    { willChange: "filter" },
    { willChange: "backdrop-filter" },
    { willChange: "perspective" },
    { willChange: "contain" },
  ];
  for (const style of breakers) {
    const el = makeNode("div", doc.body, doc, { style });
    assert.equal(
      hasFixedContainingBlockBreaker(el as unknown as Element, e => (e as unknown as FakeNode).style),
      true,
      `expected breaker for ${JSON.stringify(style)}`,
    );
  }
  const safeStyles: StyleLike[] = [
    {},
    { transform: "none", translate: "none", rotate: "none", scale: "none", filter: "none", backdropFilter: "none", perspective: "none", contain: "none", containerType: "normal", willChange: "auto" },
    { contain: "size style", willChange: "opacity" },
  ];
  for (const style of safeStyles) {
    const el = makeNode("div", doc.body, doc, { style });
    assert.equal(
      hasFixedContainingBlockBreaker(el as unknown as Element, e => (e as unknown as FakeNode).style),
      false,
      `expected safe for ${JSON.stringify(style)}`,
    );
  }
});

test("resolvePortalContainer skips transformed/blurred landmarks and falls back safely", () => {
  const doc = makeDoc();
  const main = makeNode("main", doc.body, doc);
  doc.main = main;
  const transformedWrap = makeNode("div", main, doc, { style: { backdropFilter: "blur(12px)" } });
  const region = makeNode("section", transformedWrap, doc, { role: "region" });
  const button = makeNode("button", region, doc);

  const readStyle = (e: Element) => (e as unknown as FakeNode).style;
  assert.equal(isSafeFixedPortalHost(region as unknown as Element, readStyle), false);
  assert.equal(isSafeFixedPortalHost(main as unknown as Element, readStyle), true);
  assert.equal(resolvePortalContainer(button as unknown as Element, readStyle), main as unknown as Element);

  // If main itself has a scale breaker, fall back to document.body.
  main.style = { scale: "0.98" };
  assert.equal(resolvePortalContainer(button as unknown as Element, readStyle), doc.body as unknown as Element);

  // Open native dialog stays in top layer when safe.
  main.style = {};
  const dialog = makeNode("dialog", main, doc, { open: true });
  const dialogBtn = makeNode("button", dialog, doc);
  assert.equal(resolvePortalContainer(dialogBtn as unknown as Element, readStyle), dialog as unknown as Element);
});

test("FloatingPanel, IconTip, and TooltipButton all wire through resolvePortalContainer", () => {
  for (const file of [
    "components/design/FloatingPanel.tsx",
    "components/design/IconTip.tsx",
    "components/ui/TooltipButton.tsx",
  ]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /resolvePortalContainer/, `${file} uses shared landmark portal helper`);
  }
});

test("HeritageActivity PeriodBars uses 4-col mobile / 8-col sm grid with >=44px bar targets and TimeAgo >=44px", () => {
  const now = Date.UTC(2025, 0, 1, 12);
  const markup = html(
    <HeritageActivity
      entries={[
        { id: "a", authorKind: "user", updatedAt: now, method: null, modelHint: null, person: null, kind: "tier2_sources", summary: "Source attached" },
      ]}
      now={now}
      more={false}
    />,
  );
  assert.match(markup, /grid-cols-4 gap-2 sm:grid-cols-8 sm:gap-3/);
  assert.equal(markup.match(/aria-label="All activity · /g)?.length, 8);
  assert.match(markup, /min-h-40 min-w-11/);

  const timeMarkup = html(<TimeAgo value={now} />);
  assert.match(timeMarkup, /min-h-11 min-w-11/);
});

test("CollectionFilters mobile Filters button renders active-count badge and em-dash aria-label", () => {
  const facets: CollectionFacet[] = [
    { key: "status", label: "Status", options: [{ value: "draft", label: "Draft" }] },
    { key: "sort", label: "Sort", kind: "order", options: [{ value: "name", label: "Name" }] },
  ];

  const idleMarkup = html(
    <AppRouterContext.Provider value={fakeRouter}>
      <CollectionFilters
        path="/app/people"
        noun="people"
        query=""
        queryLabel="Search people"
        placeholder="Search people"
        values={{}}
        facets={facets}
      />
    </AppRouterContext.Provider>,
  );
  assert.match(idleMarkup, /aria-label="Filters"/);
  assert.doesNotMatch(idleMarkup, /data-active-count=""/);

  const activeMarkup = html(
    <AppRouterContext.Provider value={fakeRouter}>
      <CollectionFilters
        path="/app/people"
        noun="people"
        query="smith"
        queryLabel="Search people"
        placeholder="Search people"
        values={{ status: "draft", sort: "name" }}
        facets={facets}
      />
    </AppRouterContext.Provider>,
  );
  assert.match(activeMarkup, /aria-label="Filters — 2 active"/);
  assert.match(activeMarkup, /data-active-count=""[^>]*>2<\/span>/);
  assert.doesNotMatch(activeMarkup, /aria-label="Filters \(/);
});
