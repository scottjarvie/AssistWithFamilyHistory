/**
 * Signature Flare Wave 2 — AssistWithFamilyHistory
 * Verifies cool archival slate vs parchment facsimile separation, solid vs dashed
 * evidence link semantics, `pin` 140ms reduced-motion behavior, >=4.5:1 light/dark
 * contrast, research-check status pills, and untouched public home hero.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { Fact, PedigreeConnector, RelationshipJunctionRow, SourcePin } from "../components/design";
import { DocumentsViewer } from "../components/DocumentsViewer";
import { ResearchChecksPanel } from "../components/vault/ResearchChecksPanel";
import {
  describeRelatives,
  RoleLabel,
  type Relative,
} from "../components/vault/PersonHeader";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

const fakeRouter: AppRouterInstance = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
};

const tokenBlock = (css: string, selector: RegExp) =>
  Object.fromEntries(
    [...(css.match(selector)?.[1] ?? "").matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(
      (m) => [m[1], m[2].toLowerCase()],
    ),
  );

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.722 * b;
};

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("workspace palette separates cool archival slate from warm parchment facsimiles with >=4.5:1 contrast in light and dark", () => {
  const css = readFileSync("app/pedigree-flare.css", "utf8");
  const light = tokenBlock(css, /(?:^|\n)\.fh-workspace\s*\{([^}]*)\}/);
  const dark = tokenBlock(css, /(?:^|\n)\.dark\s+\.fh-workspace\s*\{([^}]*)\}/);

  // Light mode identity anchors
  assert.equal(light["background"], "#e9eef0", "cool archival slate outer workspace backdrop");
  assert.equal(light["foreground"], "#1d212a", "archival slate ink");
  assert.equal(light["primary"], "#234d5e", "preserved approved Archive Teal");
  assert.equal(light["tone-evidence"], "#23503d", "Archive Green evidence tone");
  assert.equal(light["facsimile-bg"], "#f7f3e8", "warm parchment reserved for document facsimiles");
  assert.notEqual(light["background"], light["facsimile-bg"], "slate workspace and parchment facsimile must read distinctly");

  // Dark mode separation
  assert.notEqual(dark["background"], dark["facsimile-bg"], "dark navy-slate workspace and dark parchment facsimile must read distinctly");

  for (const [mode, theme] of [["light", light], ["dark", dark]] as const) {
    for (const surface of ["background", "card", "muted"] as const) {
      for (const ink of ["foreground", "muted-foreground", "primary", "tone-evidence", "tone-annotation", "accent-gold-ink"] as const) {
        const ratio = contrast(theme[ink], theme[surface]);
        assert.ok(ratio >= 4.5, `${mode} ${ink} (${theme[ink]}) on ${surface} (${theme[surface]}) contrast ${ratio.toFixed(2)} < 4.5`);
      }
    }
    assert.ok(
      contrast(theme["primary-foreground"], theme["primary"]) >= 4.5,
      `${mode} primary-foreground on primary`,
    );
    assert.ok(
      contrast(theme["tone-evidence"], theme["tone-evidence-surface"]) >= 4.5,
      `${mode} evidence ink on evidence surface`,
    );
    assert.ok(
      contrast(theme["tone-annotation"], theme["tone-annotation-surface"]) >= 4.5,
      `${mode} annotation ink on annotation surface`,
    );
    assert.ok(
      contrast(theme["facsimile-ink"], theme["facsimile-bg"]) >= 4.5,
      `${mode} facsimile ink on parchment`,
    );
    assert.ok(
      contrast(theme["facsimile-muted"], theme["facsimile-bg"]) >= 4.5,
      `${mode} facsimile muted ink on parchment`,
    );
    assert.ok(
      contrast(theme["accent-gold-ink"], theme["facsimile-bg"]) >= 4.5,
      `${mode} deepened archival gold on parchment`,
    );
  }
});

test("solid vs dashed evidence connectors and RelationshipJunctionRow owned move surface dated source pins", () => {
  const supported = html(
    <RelationshipJunctionRow
      name="Mary Ann Ellis"
      href="/app/people/mary"
      fsId="KWZM-123"
      roleLabel="Mother"
      needsReview={false}
      reviewStatus="accepted"
      evidenceFacts={[{ type: "Marriage", date: { original: "14 May 1874", year: 1874 } }]}
      defaultOpen
    />,
  );
  assert.match(supported, /data-relationship-row="supported"/);
  assert.match(supported, /data-evidence-link="supported"/);
  assert.match(supported, /fh-connector-solid/);
  assert.match(supported, /data-relationship-junction="open"/);
  assert.match(supported, /data-source-pin="supported"/);
  assert.match(supported, /fh-source-pin-pop/);
  assert.match(supported, /14 May 1874/);
  assert.match(supported, /data-relative-fsid=""[^>]*>KWZM-123</, "FamilySearch ID remains visible on relationship rows");
  assert.match(supported, /role="group" aria-label="Relationship evidence for Mary Ann Ellis \(KWZM-123\) — Mother"/);
  assert.doesNotMatch(supported, /role="region"/, "repeated junction panels must not emit duplicate region landmarks");
  assert.doesNotMatch(supported, /decoration-dashed/, "no confusing non-hoverable dashed underline on role label");

  const headerSource = readFileSync("components/vault/PersonHeader.tsx", "utf8");
  assert.match(headerSource, /<RelationshipJunctionRow\s+compact[^>]*fsId=\{relative\.fsId\}[^>]*reviewStatus=\{relative\.reviewStatus\}/);

  const unreviewedNoFacts = html(
    <RelationshipJunctionRow
      name="John Ellis"
      href="/app/people/john"
      fsId="KWZM-456"
      roleLabel="Father"
      needsReview={false}
      reviewStatus={null}
      evidenceFacts={[]}
      defaultOpen
    />,
  );
  assert.match(unreviewedNoFacts, /data-relationship-row="hypothetical"/);
  assert.match(unreviewedNoFacts, /fh-connector-dashed/);
  assert.doesNotMatch(unreviewedNoFacts, /Evidence-backed|Verified junction/);

  const aiAcceptedOnly = html(
    <RelationshipJunctionRow
      name="Clara Ellis"
      href="/app/people/clara"
      fsId="KWZM-789"
      roleLabel="Wife"
      needsReview={false}
      reviewStatus="ai_accepted"
      evidenceFacts={[{ type: "Marriage", date: { original: "1881", year: 1881 } }]}
      defaultOpen
    />,
  );
  assert.match(aiAcceptedOnly, /data-relationship-row="hypothetical"/);
  assert.match(aiAcceptedOnly, /Accepted by AI/);
  assert.match(aiAcceptedOnly, /1881/);
  assert.doesNotMatch(aiAcceptedOnly, /Verified junction/);

  const described = describeRelatives("focal-1", [
    {
      _id: "rel-1",
      type: "Couple",
      person1: "focal-1",
      person2: "spouse-1",
      reviewStatus: "accepted",
      facts: [{ type: "Marriage", date: { original: "3 Oct 1878", year: 1878 } }],
      relatedName: "Mary Ann Ellis",
      relatedPerson: { _id: "spouse-1", fsId: "KWZM-123", sex: "Female" },
    },
  ]);
  assert.equal(described[0].evidenceFacts?.[0]?.date, "3 Oct 1878");
  assert.equal(described[0].reviewStatus, "accepted");

  const hypothetical = html(
    <RelationshipJunctionRow
      name="Thomas Ellis"
      href="/app/people/thomas"
      roleLabel="Father"
      needsReview={true}
      reviewStatus="proposed"
      defaultOpen
    />,
  );
  assert.match(hypothetical, /data-relationship-row="hypothetical"/);
  assert.match(hypothetical, /data-evidence-link="hypothetical"/);
  assert.match(hypothetical, /fh-connector-dashed/);
  assert.match(hypothetical, /data-source-pin="hypothetical"/);
  assert.match(hypothetical, /aria-label="Pending review"/);
  assert.match(hypothetical, /data-trust-mark="unsourced"/);

  const connector = html(<PedigreeConnector kind="supported" />);
  assert.match(connector, /fh-connector-solid/);

  const folioPin = html(<SourcePin status="folio" label="Census" folio="Folio 14B" animate />);
  assert.match(folioPin, /data-source-pin="folio"/);
  assert.match(folioPin, /fh-source-pin-pop/);
  assert.match(folioPin, /Folio 14B/);
});

test("RoleLabel uses crisp visual status pills without non-hoverable dashed underline", () => {
  const pendingRelative: Relative = {
    id: "r1",
    name: "William Ellis",
    href: "/app/people/william",
    fsId: "LVYM-C1N",
    role: { label: "Father", group: "parent", needsReview: true, trustStatus: "proposed" },
    rejected: false,
  };
  const markup = html(<RoleLabel relative={pendingRelative} />);
  assert.match(markup, /rounded-full/);
  assert.match(markup, /Father/);
  assert.match(markup, /aria-label="Pending review"/);
  assert.doesNotMatch(markup, /decoration-dashed/, "no non-hoverable dashed underline");
});

test("signature pin motion is 140ms transform-only with no loops and instant reduced-motion fallback", () => {
  const css = readFileSync("app/pedigree-flare.css", "utf8");
  const keyframe = css.match(/@keyframes\s+fh-source-pin-scale\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.ok(keyframe, "fh-source-pin-scale keyframe exists");
  assert.match(keyframe, /transform:\s*scale\(0\.9\)/);
  assert.match(keyframe, /transform:\s*scale\(1\)/);
  assert.doesNotMatch(keyframe, /opacity|width|height|top|left|margin|padding/, "transform-only motion");

  const pinRule = css.match(/\.fh-source-pin-pop\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(pinRule, /140ms/);
  assert.match(pinRule, /\b1\s+both\b/, "plays once, no loops");
  assert.doesNotMatch(pinRule, /infinite/);

  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.fh-source-pin-pop\s*\{[\s\S]*?animation:\s*none\s*!important;[\s\S]*?transform:\s*scale\(1\);/,
    "reduced-motion shows final state immediately",
  );
});

test("historical transcripts and verbatim excerpts render as warm parchment facsimiles only inside workspace", () => {
  const docMarkup = html(
    <DocumentsViewer
      documents={[
        {
          _id: "d1",
          type: "CST",
          title: "1880 Census Transcription",
          contentMarkdown: "Household 42, Leeds Parish",
          updatedAt: "2026-01-10T00:00:00Z",
        },
        {
          _id: "d2",
          type: "PS",
          title: "Generated Person Sheet",
          contentMarkdown: "# Mary Ann Ellis\nGenerated summary",
          updatedAt: "2026-01-10T00:00:00Z",
        },
      ]}
    />,
  );
  assert.match(docMarkup, /data-document-facsimile=""/);
  assert.match(docMarkup, /fh-facsimile/);
  assert.match(docMarkup, /fh-facsimile-body/);

  const psOnlyMarkup = html(
    <DocumentsViewer
      documents={[
        {
          _id: "d2",
          type: "PS",
          title: "Generated Person Sheet",
          contentMarkdown: "# Mary Ann Ellis\nGenerated summary",
          updatedAt: "2026-01-10T00:00:00Z",
        },
      ]}
    />,
  );
  assert.doesNotMatch(psOnlyMarkup, /data-document-facsimile=""|fh-facsimile/, "generated Person Sheet must not use warm parchment");

  const workspaceFactMarkup = html(
    <Fact
      label="Born"
      value="1852"
      status="sourced"
      defaultOpen
      workspace
      citations={[{ id: "c1", title: "Parish Register", excerpt: "Baptised 4 Mar 1852" }]}
    />,
  );
  assert.match(workspaceFactMarkup, /data-document-facsimile=""/);
  assert.match(workspaceFactMarkup, /fh-source-pin-pop/);

  const publicFactMarkup = html(
    <Fact
      label="Born"
      value="1852"
      status="sourced"
      defaultOpen
      citations={[{ id: "c1", title: "Parish Register", excerpt: "Baptised 4 Mar 1852" }]}
    />,
  );
  assert.doesNotMatch(publicFactMarkup, /data-document-facsimile=""|fh-facsimile|fh-source-pin-pop|data-source-pin=/, "public homepage Fact must not leak workspace styling");
});

test("ResearchChecksPanel renders accessible visual status pills instead of plain select", () => {
  const markup = html(
    <AppRouterContext.Provider value={fakeRouter}>
      <ResearchChecksPanel
        personIdentifier="ada"
        checks={[
          {
            checkKey: "birth_record",
            status: "complete",
            applicability: "required",
            completionSource: "user",
            summary: "Verified against 1861 census",
          },
          {
            checkKey: "death_record",
            status: "needs_review",
            applicability: "recommended",
          },
        ]}
      />
    </AppRouterContext.Provider>,
  );
  assert.match(markup, /role="radiogroup" aria-label="Status for birth record"/);
  assert.match(markup, /role="radio" aria-checked="true"[^>]*data-status-pill="complete"/);
  assert.match(markup, /role="radio" aria-checked="true"[^>]*data-status-pill="needs_review"/);
  assert.doesNotMatch(markup, /<select\b/, "plain select replaced by crisp visual status pills");
});

test("public home page hero remains untouched while /app workspace mounts cool slate shell", () => {
  const appLayout = readFileSync("app/app/layout.tsx", "utf8");
  assert.match(appLayout, /className="fh-workspace\b/);

  const homePage = readFileSync("app/page.tsx", "utf8");
  const homeLanding = readFileSync("components/marketing/drawn/HomeLanding.tsx", "utf8");
  assert.doesNotMatch(homePage, /fh-workspace/);
  assert.doesNotMatch(homeLanding, /fh-workspace/);
});
