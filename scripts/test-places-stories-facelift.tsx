/**
 * Wave 3D tests: Places Locator Map (`PlaceLocatorMap`, `PlaceWorkspaceView`,
 * `PlaceCollectionView`) and Editorial Story Studio (`StoryReviewView`,
 * `StoryWriterStudio`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PlaceLocatorMap } from "../components/vault/PlaceLocatorMap";
import { PlaceWorkspaceView, type PlaceWorkspace } from "../components/vault/PlaceWorkspaceView";
import { StoryReviewView, type StoryReviewBundle } from "../components/vault/StoryReviewView";
import { Prose } from "../components/prose/Prose";
import { ProseChunk, preloadProse, proseChunk } from "../components/prose/ProseChunk";
import { browserChunk } from "../components/ui/browserChunk";
import AppError from "../app/app/error";
import { GenerateBlockedNote } from "../components/vault/StoryWriterStudio";
import { getStoryWriterGuidance } from "../lib/ai/storyWriter";

const mockRouter = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
};

function renderWithRouter(node: React.ReactElement): string {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={mockRouter as never}>{node}</AppRouterContext.Provider>,
  );
}

function makePlaceWorkspace(overrides?: Partial<PlaceWorkspace>): PlaceWorkspace {
  return {
    header: {
      place: {
        _id: "place_provo_01" as never,
        name: "Provo",
        fullName: "Provo, Utah, United States",
        type: "city",
      },
      totals: {
        events: 4,
        citations: 6,
        media: 2,
        context: 1,
        research: 1,
      },
      firstYear: 1862,
      lastYear: 1918,
      indexed: true,
    },
    pages: {
      people: {
        page: [
          {
            id: "person_1",
            routeId: "KW88-123",
            name: "Clara Jensen",
            birthYear: 1862,
            deathYear: 1938,
          },
        ],
        continueCursor: "p:next",
        isDone: false,
      },
      events: {
        page: [
          {
            id: "event_1",
            type: "residence",
            date: { original: "1880", year: 1880 },
            description: "Enumerated in Provo ward census.",
          },
        ],
        continueCursor: "n:done",
        isDone: true,
      },
      sources: {
        page: [
          {
            id: "src_link_1",
            sourceId: "src_1",
            title: "1880 United States Federal Census",
            type: "census",
          },
        ],
        continueCursor: "k:done",
        isDone: true,
      },
      context: {
        page: [],
        continueCursor: "n:done",
        isDone: true,
      },
      research: {
        page: [],
        continueCursor: "n:done",
        isDone: true,
      },
      media: {
        page: [
          {
            id: "media_1",
            title: "Provo Tabernacle Postcard",
            type: "photo",
          },
        ],
        continueCursor: "k:done",
        isDone: true,
      },
    },
    ...overrides,
  };
}

function makeStoryBundle(overrides?: {
  status?: "draft" | "review" | "published";
  living?: boolean;
  secondReviewRequired?: boolean;
  contextPackIds?: string[];
  publicSlug?: string;
}): StoryReviewBundle {
  const status = overrides?.status ?? "draft";
  const living = overrides?.living ?? false;
  const secondReviewRequired = overrides?.secondReviewRequired ?? false;
  const contextPackIds = overrides?.contextPackIds ?? [];

  return {
    story: {
      _id: "story_1" as never,
      _creationTime: 1700000000000,
      vaultOwnerId: "owner_1",
      title: "Winter Crossing to Provo",
      content:
        "## Early years\n\nClara settled in **Provo** with her parents in 1862 after crossing the plains in a Danish immigrant wagon company. Across the next three decades the family farmed along the south bench irrigation canals, kept detailed ward census records, and preserved correspondence connecting their Utah Valley household back to Jutland.\n\nBy 1880 the federal census recorded Clara alongside her father Niels Jensen in Provo, where she helped tend the orchards and recorded family dates in the front leaf of the household Bible.",
      type: "short_story",
      status,
      tags: ["utah", "migration"],
      generatedBy: "ai_edited",
      modelUsed: "editorial-draft-model",
      citationIds: ["cit_1" as never],
      sourceFactIds: ["fact_1" as never],
      contextPackIds: contextPackIds as never,
      assignedReviewer: "Archivist",
      secondReviewRequired,
      secondReviewer: secondReviewRequired ? "Lead Editor" : undefined,
      secondReviewedAt: undefined,
      secondReviewContentHash: undefined,
      publicSlug: overrides?.publicSlug ?? "winter-crossing-to-provo",
      updatedAt: 1700000000000,
      createdAt: 1699900000000,
    },
    person: {
      _id: "person_1" as never,
      routeId: "KW88-123",
      displayName: "Clara Jensen",
      lifespan: "1862–1938",
      living,
      birth: { date: { year: 1862, original: "1862" } },
      death: { date: { year: 1938, original: "1938" } },
    },
    readiness: {
      completionPercent: living ? 60 : 100,
      requiredMissingCount: living ? 1 : 0,
      criticalMissing: living ? ["Living-person privacy clearance"] : [],
      nextActions: living ? ["Confirm living status before publishing."] : [],
    },
    evidence: [
      {
        source: {
          _id: "src_1" as never,
          title: "1880 United States Federal Census",
          type: "census",
        },
        citations: [{ _id: "cit_1" as never, page: "ED 81, sheet 4" }],
      },
    ],
    events: [
      {
        _id: "ev_1" as never,
        type: "residence",
        date: { original: "1880", year: 1880 },
      },
    ],
    places: [
      {
        _id: "place_1" as never,
        name: "Provo",
        fullName: "Provo, Utah, United States",
      },
    ],
    media: [
      {
        _id: "media_1" as never,
        title: "Provo Main Street c. 1890",
      },
    ],
    researchChecks: living
      ? [
          {
            _id: "chk_1" as never,
            checkKey: "death_record",
            status: "missing",
            applicability: "required",
            summary: "Confirm death date before public sharing",
          },
        ]
      : [
          {
            _id: "chk_1" as never,
            checkKey: "birth_record",
            status: "complete",
            applicability: "required",
            summary: "Birth record verified",
          },
        ],
    contextCoverage: {
      count: 1,
      aiEligibleCount: 1,
      publishableCount: 1,
      status: "covered",
      relatedPlaceCount: 1,
      placeCountWithContext: 1,
      missingPlaces: [],
    },
    publishWarnings: living
      ? [
          {
            key: "living_person_privacy",
            label: "Living person privacy",
            status: "blocked",
            detail: "Living people must never be published publicly.",
          },
        ]
      : [],
    historicalContext: [
      {
        _id: "ctx_1" as never,
        title: "Provo Valley Settlement (1850–1890)",
        topic: "migration",
        packType: "locality_era_brief",
        templateVersion: "v2",
        timePeriod: { startYear: 1850, endYear: 1890 },
        reviewStatus: "reviewed",
        privacyLevel: "publish_candidate",
        aiUseAllowed: true,
        content: "Irrigation ditches and adobe homes anchored early Provo.",
        categoryBlocks: [
          {
            category: "daily_life",
            summary: "Small-farm irrigation shaped daily routines.",
            sourcedClaims: [
              {
                text: "Canals fed the south bench orchards by 1875.",
                confidence: "high",
                sourceRefs: ["Utah County Water Ledger 1875"],
              },
            ],
            synthesisNotes: "Keep local detail tied to census era.",
          },
        ],
      },
    ],
    relationships: [
      {
        _id: "rel_1" as never,
        type: "ParentChild",
        relatedName: "Niels Jensen",
        relatedPerson: {
          living: false,
          birth: { date: { year: 1835 } },
          death: { date: { year: 1901 } },
        },
      },
    ],
    provisionalRelatives: [],
    reviewHistory: [
      {
        _id: "hist_1" as never,
        eventType: "assignment",
        actorRole: "writer",
        actorName: "Scott",
        assignedTo: "Archivist",
        createdAt: 1700000000000,
      },
    ],
    reviewContentHash: "hash_abc_123",
  } as unknown as StoryReviewBundle;
}

test("PlaceLocatorMap renders archival pin SVG and Atlas deep links for a geocoded place", () => {
  const markup = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_provo_1",
        name: "Provo",
        fullName: "Provo, Utah, United States",
        latitude: 40.2338,
        longitude: -111.6585,
      }}
    />,
  );

  assert.match(markup, /data-locator-mode="pin"/);
  assert.match(markup, /data-locator-pin="true"/);
  assert.match(markup, /<svg[^>]*role="img"[^>]*viewBox="[^"]+"/);
  assert.match(markup, /40\.2338° N, 111\.6585° W/);
  assert.doesNotMatch(markup, /Shaded by region/);
  assert.match(markup, /href="\/app\/atlas\?view=heatmap&amp;place=place_provo_1"/);
  assert.match(markup, /Open in Visual Atlas Heat Map →/);
  assert.match(markup, /href="\/app\/atlas\?view=place&amp;place=place_provo_1"/);
  assert.match(markup, /Place Time-Machine →/);
  assert.doesNotMatch(markup, /\bundefined\b|\bNaN\b/);
});

test("PlaceLocatorMap shades recognized U.S. state without faking a pin when coordinates are missing", () => {
  const markup = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_utah_2",
        name: "Provo",
        fullName: "Provo, Utah",
      }}
    />,
  );

  assert.match(markup, /data-locator-mode="region"/);
  assert.match(markup, /data-locator-shaded="Utah"/);
  assert.doesNotMatch(markup, /data-locator-pin="true"/, "must never fake a pin without coordinates");
  assert.match(markup, /Shaded by region · add coordinates for an exact pin/);
  assert.match(markup, /href="\/app\/atlas\?view=heatmap&amp;place=place_utah_2"/);
  assert.doesNotMatch(markup, /\bundefined\b|\bNaN\b/);
});

test("PlaceLocatorMap shades recognized country without faking a pin when coordinates are missing", () => {
  const markup = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_scotland_3",
        name: "Edinburgh",
        fullName: "Edinburgh, Scotland",
      }}
    />,
  );

  assert.match(markup, /data-locator-mode="region"/);
  assert.match(markup, /data-locator-shaded="United Kingdom"/);
  assert.doesNotMatch(markup, /data-locator-pin="true"/);
  assert.match(markup, /Scotland, United Kingdom/);
  assert.match(markup, /Shaded by region · add coordinates for an exact pin/);
  assert.match(markup, /href="\/app\/atlas\?view=heatmap&amp;place=place_scotland_3"/);
  assert.doesNotMatch(markup, /\bundefined\b|\bNaN\b/);
});

test("PlaceLocatorMap renders honest unmapped placeholder for unrecognized text-only place", () => {
  const markup = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_unknown_4",
        name: "Old Mill Creek",
        fullName: "Old Mill Creek",
      }}
    />,
  );

  assert.match(markup, /data-locator-mode="unmapped"/);
  assert.doesNotMatch(markup, /data-locator-pin="true"/);
  assert.doesNotMatch(markup, /data-locator-shaded=/);
  assert.match(markup, /Not located on the map yet/);
  assert.match(markup, /href="\/app\/atlas\?view=heatmap&amp;place=place_unknown_4"/);
  assert.doesNotMatch(markup, /\bundefined\b|\bNaN\b/);
});

test("PlaceWorkspaceView renders inline locator map, de-boxed hairline sections, and Load more controls", () => {
  const markup = renderWithRouter(
    <PlaceWorkspaceView workspace={makePlaceWorkspace()} readonlyPreview />,
  );

  assert.match(markup, /Provo, Utah, United States/);
  assert.match(markup, /data-locator-mode="region"/);
  assert.match(markup, /href="\/app\/atlas\?view=heatmap&amp;place=place_provo_01"/);
  assert.doesNotMatch(markup, /Place dossier/, "decorative mono kicker should be removed");
  assert.match(markup, /border-border-subtle/);
  assert.match(markup, /Place research workspace/);
  assert.match(markup, /1862–1918/);
  assert.doesNotMatch(markup, /\bundefined\b|\bNaN\b/);
});

test("StoryReviewView renders de-boxed editorial layout with Prose, Ink & Pencil marks, and publish-safety blockers", () => {
  const blockedBundle = makeStoryBundle({
    status: "draft",
    living: true,
    secondReviewRequired: true,
    contextPackIds: [],
  });

  const markup = renderWithRouter(<StoryReviewView bundle={blockedBundle} readonlyPreview />);

  // De-boxed hairline structure, zero decorative kickers.
  assert.doesNotMatch(markup, /Story dossier/, "decorative mono kicker should be removed");
  assert.match(markup, /border-border-subtle/);
  assert.match(markup, /data-trust-mark="conflict"/, "blocked story renders Ink & Pencil conflict mark");

  // Prose renders markdown as structured HTML (## demotes to <h3> in Prose), never raw markdown syntax.
  assert.match(markup, /<h3[^>]*>Early years<\/h3>/);
  assert.match(markup, /<strong[^>]*>Provo<\/strong>/);
  assert.doesNotMatch(markup, /## Early years/);

  // Publish-safety gates & warnings remain intact and prominent.
  assert.match(markup, /Review before sharing/);
  assert.match(markup, /Inspect all publish gates and assignments/);
  assert.match(markup, /Synthetic preview: saving, assignment and status mutations are disabled\./);
  assert.doesNotMatch(markup, /\bundefined\b|\bNaN\b/);
});

test("StoryReviewView renders ready-to-publish story cleanly with zero undefined/NaN", () => {
  const readyBundle = makeStoryBundle({
    status: "published",
    living: false,
    secondReviewRequired: false,
    contextPackIds: ["ctx_1"],
    publicSlug: "winter-crossing-to-provo",
  });

  const markup = renderWithRouter(<StoryReviewView bundle={readyBundle} />);

  assert.match(markup, /Ready for trusted publisher review/);
  assert.match(markup, /data-trust-mark="sourced"/);
  assert.match(markup, /Public page ↗/);
  assert.match(markup, /\/stories\/winter-crossing-to-provo/);
  assert.match(markup, /Provo Valley Settlement \(1850–1890\)/);
  assert.doesNotMatch(markup, /\bundefined\b|\bNaN\b/);
});

test("Wave 3D source hygiene: de-boxed cards, token-only palette, SafeLink, and 44px touch targets", () => {
  const storyReviewSrc = readFileSync("components/vault/StoryReviewView.tsx", "utf8");
  assert.doesNotMatch(storyReviewSrc, /from "@\/components\/ui\/card"/, "StoryReviewView should be de-boxed without Card wrappers");
  assert.doesNotMatch(storyReviewSrc, /Story dossier/);
  assert.match(storyReviewSrc, /<Prose\s+markdown=\{story\.content\}/);
  assert.match(storyReviewSrc, /assessStoryPublishReadiness/);
  assert.match(storyReviewSrc, /getSecondReviewPublishError/);

  const storyWriterSrc = readFileSync("components/vault/StoryWriterStudio.tsx", "utf8");
  assert.doesNotMatch(storyWriterSrc, /from "@\/components\/ui\/card"/);
  assert.doesNotMatch(storyWriterSrc, /Context-pack driven/, "decorative kicker removed");
  assert.doesNotMatch(storyWriterSrc, /stone-\d|zinc-\d|light-island/);
  // Taste 3.2: blocked generation looks unavailable, names the items and links to review; Copy prompt is previewable.
  assert.match(storyWriterSrc, /disabled=\{generating \|\| Boolean\(generationBlockedReason\)\}/);
  assert.match(storyWriterSrc, /variant=\{generationBlockedReason \? "outline" : "default"\}/);
  assert.match(storyWriterSrc, /#record-section-memories/);
  assert.match(storyWriterSrc, /mediaNeedingReview\.map/);
  assert.match(storyWriterSrc, /What Copy prompt includes/);
  assert.doesNotMatch(storyWriterSrc, /without leaving the vault/);
  // An always-present return link to the person: loading, error and ready states all render it.
  assert.match(storyWriterSrc, /const personHref = `\/app\/people\/\$\{personId\}`;/);
  assert.match(storyWriterSrc, /href=\{personHref\}/);
  assert.equal([...storyWriterSrc.matchAll(/\{backLink\(/g)].length, 3, "back link in loading, error and ready states");
  assert.match(storyWriterSrc, /`Back to \$\{name\}`/);
  const writing = readFileSync("components/vault/WritingCandidatesView.tsx", "utf8");
  assert.match(writing, /naturalLabels=\{\{forward:"Showing most ready first ↓",reverse:"Showing least ready first ↑"\}\}/);
  assert.match(writing, /How readiness order relates to Ready/);

  const placeCollectionSrc = readFileSync("components/vault/PlaceCollectionView.tsx", "utf8");
  assert.doesNotMatch(placeCollectionSrc, /eyebrow=/, "decorative kicker removed");

  const placeWorkspaceSrc = readFileSync("components/vault/PlaceWorkspaceView.tsx", "utf8");
  assert.doesNotMatch(placeWorkspaceSrc, /Place dossier/, "decorative kicker removed");
  assert.match(placeWorkspaceSrc, /<PlaceLocatorMap/);

  const locatorSrc = readFileSync("components/vault/PlaceLocatorMap.tsx", "utf8");
  assert.doesNotMatch(locatorSrc, /from ["']next\/link["']/);
  assert.doesNotMatch(locatorSrc, /stone-\d|zinc-\d/);
});

test("Wave 3D audit regressions: uncropped meet viewBox with edge pin padding and Georgia state vs country disambiguation", () => {
  // 1. Greenwich (51.48, 0) uses meet (never slice) so pin is never cropped below viewport.
  const greenwich = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_greenwich",
        name: "Greenwich",
        fullName: "Greenwich, United Kingdom",
        type: "city",
        latitude: 51.48,
        longitude: 0,
      }}
    />,
  );
  assert.match(greenwich, /preserveAspectRatio="xMidYMid meet"/);
  assert.doesNotMatch(greenwich, /preserveAspectRatio="xMidYMid slice"/);
  assert.match(greenwich, /data-locator-pin="true"/);

  // 2. Antimeridian (0, 180) expands viewBox past x=1000 so pin never clips against right edge.
  const antimeridian = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_fiji",
        name: "Taveuni",
        fullName: "Taveuni",
        type: "town",
        latitude: 0,
        longitude: 180,
      }}
    />,
  );
  const vbMatch = antimeridian.match(/viewBox="([^"]+)"/);
  assert.ok(vbMatch);
  const [vx, , vw] = vbMatch[1]!.split(/\s+/).map(Number);
  assert.ok(vx + vw > 1005, `viewBox right edge (${vx + vw}) extends past 1000 so antimeridian pin has margin`);

  // 3. Coordinate-free "Georgia" with type="state" maps to US state Georgia; type="country" maps to country Georgia.
  const georgiaState = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_ga_state",
        name: "Georgia",
        fullName: "Georgia",
        type: "state",
      }}
    />,
  );
  assert.match(georgiaState, /data-locator-mode="region"/);
  assert.match(georgiaState, /highlighting Georgia, United States for Georgia/);

  const georgiaCountry = renderToStaticMarkup(
    <PlaceLocatorMap
      place={{
        _id: "place_ga_country",
        name: "Georgia",
        fullName: "Georgia",
        type: "country",
      }}
    />,
  );
  assert.match(georgiaCountry, /data-locator-mode="region"/);
  assert.match(georgiaCountry, /highlighting Georgia for Georgia/);
  assert.doesNotMatch(georgiaCountry, /Georgia, United States/);
});

test("person story previews render the same escaped Prose from the server and from its browser chunk", async () => {
  assert.doesNotMatch(readFileSync("components/vault/PersonStoryCards.tsx", "utf8"), /from "@\/components\/prose\/Prose"/, "story previews load Markdown on demand");
  const markdown = "## Notes\n\n**Born** 1900 ~~1901~~\n\n| Year | Place |\n| --- | --- |\n| 1900 | Boston |\n\n<script>alert(1)</script>";
  const expected = renderToStaticMarkup(<Prose markdown={markdown} variant="compact" className="text-sm" />);
  assert.equal(renderToStaticMarkup(<ProseChunk markdown={markdown} variant="compact" className="text-sm" />), expected);
  assert.equal(await preloadProse(), Prose);
  assert.equal(renderToStaticMarkup(<proseChunk.Component markdown={markdown} variant="compact" className="text-sm" />), expected);
  assert.match(expected, /<table/);
  assert.doesNotMatch(expected, /<script>/);
});

/** Runs the app error page's "Try again" button for one thrown error and reports what it did. */
function pressTryAgain(error: Error): { reloads: number; resets: number } {
  const calls = { reloads: 0, resets: 0 };
  let tree: React.ReactNode = null;
  function Capture() {
    tree = AppError({ error, reset: () => void calls.resets++ });
    return null;
  }
  renderToStaticMarkup(<Capture />);
  const find = (node: unknown): React.ReactElement<{ onClick?: () => void }> | undefined => {
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = find(child);
        if (hit) return hit;
      }
      return undefined;
    }
    if (!React.isValidElement<{ children?: unknown; actions?: unknown; onClick?: () => void }>(node)) return undefined;
    if (node.props.children === "Try again" && node.props.onClick) return node;
    return find(node.props.actions) ?? find(node.props.children);
  };
  const button = find(tree);
  assert.ok(button?.props.onClick, "the app error page shows a Try again button");
  const globals = globalThis as { window?: unknown };
  const previous = globals.window;
  globals.window = { location: { reload: () => void calls.reloads++ } };
  try {
    button.props.onClick();
  } finally {
    if (previous === undefined) delete globals.window;
    else globals.window = previous;
  }
  return calls;
}

test("Try again reloads the page when a part of it did not download, and re-renders for any other error", async () => {
  const failing = browserChunk<object>(() => Promise.reject(new Error("Loading chunk 412 failed.")));
  const chunkError = await failing.preload().then(
    () => assert.fail("the chunk download should fail"),
    (error: unknown) => error as Error,
  );
  assert.equal(chunkError.name, "ChunkLoadError");
  assert.deepEqual(pressTryAgain(chunkError), { reloads: 1, resets: 0 }, "a chunk that did not download needs fresh HTML, not a re-render");
  assert.deepEqual(pressTryAgain(new Error("The vault did not answer.")), { reloads: 0, resets: 1 }, "other errors re-render the segment");
});

test("Story Writer blocked guidance: living + review shown together, no outside-AI direction while review is open", () => {
  const reviewHref = "/app/people/p1#record-section-memories";
  const note = (living: boolean, reviewCount: number) => {
    const g = getStoryWriterGuidance({ living, reviewCount });
    assert.ok(g.generationBlockedReason);
    return {
      g,
      markup: renderWithRouter(
        <GenerateBlockedNote
          reason={g.generationBlockedReason}
          manualHint={g.manualHint}
          reviewHref={g.reviewOutstanding ? reviewHref : null}
        />,
      ),
    };
  };
  const outsideAi = /run it in your preferred AI tool|Write the draft yourself or with a copied prompt/;

  // Combined: both blockers named, manual drafting plus the Memories review link, no outside-AI call to action.
  const both = note(true, 1);
  assert.match(both.markup, /this person is marked living, and 1 media or memory item needs review/);
  assert.match(both.markup, /Write the draft yourself for now/);
  assert.match(both.markup, /Review them in Memories/);
  assert.match(both.markup, /href="\/app\/people\/p1#record-section-memories"/);
  assert.doesNotMatch(both.markup, outsideAi);
  assert.doesNotMatch(both.g.copyGuidance, outsideAi);
  assert.match(both.g.copyGuidance, /Finish the review in Memories before you paste a copied prompt into any AI tool/);

  // Living alone: the existing copied-prompt path is unchanged.
  const living = note(true, 0);
  assert.match(living.markup, /Generate in app is unavailable: this person is marked living\. Write the draft yourself or with a copied prompt\./);
  assert.doesNotMatch(living.markup, /Review them in Memories/);
  assert.match(living.g.copyGuidance, /run it in your preferred AI tool/);

  // Review alone: names the items and links to Memories, unchanged.
  const review = note(false, 12);
  assert.match(review.markup, /Generate in app is unavailable: 12\+ media or memory items need review\./);
  assert.match(review.markup, /Review them in Memories/);
  assert.doesNotMatch(review.markup, outsideAi);

  assert.equal(getStoryWriterGuidance({ living: false, reviewCount: 0 }).generationBlockedReason, null);
});
