/**
 * Wave 4B facelift: the Queue ("Decisions we need from you"), the calm
 * sourced-link promotion panel, Operations and the Research ledger. Invented
 * fixtures only; no backend, no real people.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  EvidenceDecisions,
  decisionReasonText,
  decisionTrust,
  relationshipChoiceRole,
  type EvidenceDecisionPage,
} from "../components/queue/EvidenceDecisions";
import { PromoteSourcedLinksPanel, promotionSummary, type SourcedLinkPromotionActions } from "../components/queue/PromoteSourcedLinksPanel";
import { QueueOverview } from "../components/queue/QueueOverview";
import { OperationsView } from "../components/operations/OperationsView";
import { ResearchOverviewView } from "../components/vault/ResearchOverviewView";
import type { OperationCollectionRow, OperationFilters } from "../lib/vault/operationsRows";
import type { ResearchLogRow, ResearchTaskRow } from "../lib/vault/collectionRows";

const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
/** Collection filters call useRouter(); give them an inert app router. */
const html = (node: React.ReactElement) => renderToStaticMarkup(
  <AppRouterContext.Provider value={router as unknown as React.ContextType<typeof AppRouterContext>}>{node}</AppRouterContext.Provider>,
);

/** No raw "undefined"/"NaN" text, no amber warning walls, no decorative kicker classes. */
function assertCalm(markup: string, where: string) {
  const text = markup.replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(text, /\bundefined\b/, `${where}: renders "undefined"`);
  assert.doesNotMatch(text, /\bNaN\b/, `${where}: renders "NaN"`);
  assert.doesNotMatch(markup, /text-warning|bg-warning|amber-/, `${where}: uses an amber warning style`);
  assert.doesNotMatch(markup, /uppercase tracking|tracking-\[0\.\d+em\] uppercase/, `${where}: renders a decorative kicker`);
}

/** Every interactive button carries a 44px touch target (min-h-11 / size-11 / pointer-coarse sizing). */
function assertTouchTargets(markup: string, where: string) {
  const buttons = markup.match(/<button[^>]*>/g) ?? [];
  assert.ok(buttons.length > 0, `${where}: expected buttons`);
  for (const button of buttons) {
    assert.match(button, /min-h-11|size-11|pointer-coarse:(?:size|min-h)-11/, `${where}: small touch target ${button}`);
  }
}

const noopActions: SourcedLinkPromotionActions = {
  promote: async () => ({
    promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 0, skippedReviewCount: 0,
    decisionIdPages: [], hasMore: false, nextCursor: null, interrupted: false,
  }),
  undo: async () => ({ undoneCount: 0 }),
};

test("promotion panel offers one calm click and explains what stays human-gated", () => {
  const markup = html(<PromoteSourcedLinksPanel actions={noopActions} />);
  assert.match(markup, /<h3[^>]*font-display[^>]*>Accept sourced family links<\/h3>/);
  assert.match(markup, />Accept sourced links</);
  assert.match(markup, /competing claims/);
  assert.match(markup, /no source yet/);
  assert.match(markup, /data-trust-mark="sourced"/);
  assert.match(markup, /aria-label="What gets accepted"/);
  assertCalm(markup, "PromoteSourcedLinksPanel");
  assertTouchTargets(markup, "PromoteSourcedLinksPanel");
});

test("promotion panel without actions is disabled rather than pretending to work", () => {
  const markup = html(<PromoteSourcedLinksPanel />);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Accept sourced links<\/button>/);
});

test("promotion ledger lists each click with an Undo for exactly that click", () => {
  const markup = html(<PromoteSourcedLinksPanel actions={noopActions} initialLedger={[{
    id: 1, promotedCount: 9, skippedConflictCount: 3, skippedUnsourcedCount: 1, skippedReviewCount: 0,
    decisionIdPages: [["a", "b", "c", "d", "e", "f", "g", "h"], ["i"]], undone: false,
  }, {
    id: 2, promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 2, skippedReviewCount: 0,
    decisionIdPages: [], undone: false,
  }]} />);
  assert.match(markup, /Accepted 9 sourced family links\. Kept for you: 3 links with competing claims, 1 link without a linked source\./);
  assert.match(markup, /aria-label="Undo accepting 9 sourced family links"/);
  assert.equal(markup.match(/>Undo</g)?.length, 1, "a click that accepted nothing has nothing to undo");
  assertCalm(markup, "PromoteSourcedLinksPanel ledger");
  assertTouchTargets(markup, "PromoteSourcedLinksPanel ledger");
});

test("promotion summary is honest about zero results and never prints NaN", () => {
  assert.equal(promotionSummary({ promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 0, skippedReviewCount: 0 }),
    "No sourced family links were ready to accept.");
  assert.equal(promotionSummary({ promotedCount: 1, skippedConflictCount: Number.NaN, skippedUnsourcedCount: 0, skippedReviewCount: 2 }),
    "Accepted 1 sourced family link. Kept for you: 2 links that need a closer look.");
});

test("relationship decisions read as true human roles, never Parent/child or Proposed relationship", () => {
  assert.equal(relationshipChoiceRole({ title: "Ann Lee and Tom Lee", detail: "Biological parent–child relationship" }), "Ann Lee is Tom Lee’s parent");
  assert.equal(relationshipChoiceRole({ title: "Ann Lee and Tom Lee", detail: "Step parent–child relationship" }), "Ann Lee is Tom Lee’s stepparent");
  assert.equal(relationshipChoiceRole({ title: "Ann Lee and Tom Lee", detail: "Adopted parent–child relationship" }), "Ann Lee is Tom Lee’s adoptive parent");
  assert.equal(relationshipChoiceRole({ title: "Ann Lee and Tom Lee", detail: "Unspecified parent–child relationship" }), "Ann Lee is Tom Lee’s parent");
  assert.equal(relationshipChoiceRole({ title: "Ann Lee and Bo Lee", detail: "Couple" }), "Ann Lee · spouse of Bo Lee");
  assert.equal(relationshipChoiceRole({ title: "Ann Lee", detail: "Sibling" }), "Sibling");
  assert.equal(relationshipChoiceRole({ title: "A claim", detail: "Birth · 1880" }), null);
  for (const role of ["Parent/child", "Proposed relationship"]) {
    assert.ok(![
      relationshipChoiceRole({ title: "A and B", detail: "Biological parent–child relationship" }),
      relationshipChoiceRole({ title: "A and B", detail: "Couple" }),
    ].includes(role));
  }
});

test("decision reasons always have a sentence and a fitting trust mark", () => {
  assert.equal(decisionReasonText("owner_batch_accepted"), "You accepted this sourced family link.");
  assert.equal(decisionReasonText("something_new"), "Recorded for your review.");
  assert.equal(decisionReasonText(undefined), "Recorded for your review.");
  assert.equal(decisionTrust("conflict"), "conflict");
  assert.equal(decisionTrust("missing_evidence"), "unsourced");
  assert.equal(decisionTrust("supported"), "sourced");
  assert.equal(decisionTrust("privacy"), null);
});

const decisions = {
  isDone: false,
  continueCursor: "next",
  page: [{
    id: "d1", state: "open", kind: "relationship", reason: "conflict", updatedAt: 10, proposedChange: undefined,
    canUndo: false, history: [],
    choices: [{
      id: "r1", title: "Ann Lee and Tom Lee", detail: "Biological parent–child relationship", updatedAt: 1, rejected: false,
      sources: [{ title: "1880 census", page: "p. 4", excerpt: "Tom, son" }], confidenceScore: 8, href: "/app/people/p1",
    }, {
      id: "r2", title: "Mae Lee and Tom Lee", detail: "Step parent–child relationship", updatedAt: 2, rejected: false, sources: [],
    }],
  }, {
    id: "d2", state: "open", kind: "duplicate", reason: "duplicate", updatedAt: 9, proposedChange: undefined, canUndo: false, history: [],
    choices: [{ id: "x1", title: "Ann Lee and Anne Lee", detail: "Same birth year", updatedAt: 3, rejected: false, sources: [] }],
  }, {
    id: "d3", state: "open", kind: "claim", reason: "low_confidence", updatedAt: 8, proposedChange: "Birth: 1880", canUndo: false, history: [],
    choices: [{ id: "c1", title: "Birth · 1880", detail: "Ann Lee", updatedAt: 4, rejected: false, sources: [] }],
  }],
} as unknown as EvidenceDecisionPage;

test("Decisions we need from you renders hairline rows, real roles and every human-gated action", () => {
  const markup = html(<EvidenceDecisions initial={decisions} promotionActions={noopActions} />);
  assert.match(markup, /<h2[^>]*font-display[^>]*>Decisions we need from you<\/h2>/);
  assert.match(markup, /role="radiogroup" aria-label="Evidence decision views"/);
  for (const label of ["Needs you", "AI accepted", "Decided"]) assert.match(markup, new RegExp(`>${label}<`));
  assert.match(markup, /Ann Lee is Tom Lee’s parent/);
  assert.match(markup, /Mae Lee is Tom Lee’s stepparent/);
  assert.doesNotMatch(markup, /Parent\/child|Proposed relationship/);
  assert.match(markup, /data-trust-mark="conflict"/);
  assert.match(markup, /data-trust-mark="unsourced"/);
  for (const action of ["Resolve with this option", "Reject proposal", "Dismiss from Queue", "Link as the same person", "Different people", "Load more decisions"]) {
    assert.match(markup, new RegExp(`>${action}<`), `missing ${action}`);
  }
  assert.match(markup, />Accept sourced links</, "promotion panel sits beside the decisions");
  assert.match(markup, /<ol aria-label="Needs your decision" class="divide-y divide-border-subtle">/, "rows sit on hairlines");
  assert.doesNotMatch(markup, /<(?:li|article)[^>]*class="[^"]*rounded-lg border/, "rows are hairlines, not boxed cards");
  assertCalm(markup, "EvidenceDecisions");
  assertTouchTargets(markup, "EvidenceDecisions");
});

test("Evidence decisions keep a calm empty state", () => {
  const markup = html(<EvidenceDecisions initial={{ page: [], isDone: true, continueCursor: "" } as unknown as EvidenceDecisionPage} />);
  assert.match(markup, /You’re caught up on evidence decisions\./);
  assert.doesNotMatch(markup, /Accept sourced links/, "no panel without server actions");
  assertCalm(markup, "EvidenceDecisions empty");
});

test("Queue overview is a hairline ledger with honest Unavailable counts", () => {
  const markup = html(<QueueOverview queue={{ count: 12, needsInput: 2, suggestions: 3, byState: { waiting_for_your_ai: 4, working: 1, done: 2 } }} />);
  assert.match(markup, /<h2[^>]*font-display[^>]*>Your Queue<\/h2>/);
  assert.match(markup, /href="\/app\/queue\?state=needs_you"/);
  assert.match(markup, /href="\/app\/queue\?archived=true"[^>]*>Archived<\/a><data value="2"/);
  assert.doesNotMatch(markup, /data-slot="card"/);
  assertCalm(markup, "QueueOverview");
  const missing = html(<QueueOverview queue={{ count: null, needsInput: Number.NaN, suggestions: null, byState: {} }} />);
  assert.equal(missing.match(/Unavailable/g)?.length, 6);
  assertCalm(missing, "QueueOverview unavailable");
});

const opRows: OperationCollectionRow[] = [{
  id: "p1", rowType: "person", personIdentifier: "p1", name: "Ann Lee", lifespan: "1850–1920", places: ["Kent"], coverage: 60,
  sources: 2, memories: 0, documents: 1, context: 1, stories: 0, workflow: "needs_genealogy_evidence",
  missing: ["birth_record"], nextActions: ["Find a birth record"], stale: 1, anchor: null, badge: "in_progress",
} as OperationCollectionRow, {
  id: "v1", rowType: "provisional", personIdentifier: "", name: "Unknown Lee", lifespan: "", places: [], coverage: 0,
  sources: 0, memories: 0, documents: 0, context: 0, stories: 0, workflow: "needs_genealogy_evidence",
  missing: [], nextActions: [], stale: 0, anchor: "p1", badge: "provisional",
} as OperationCollectionRow];
const opFilters = { q: "", type: "", storyStatus: "", storyWorkflow: "", staleOnly: "", sortBy: "", sortDirection: "", missingCheck: "" } as OperationFilters;

test("Operations renders bold headings, no kicker, pencil cues instead of amber, and keeps every filter", () => {
  const markup = html(<OperationsView rows={opRows} filters={opFilters} preferenceKey="test.ops" loadMoreHref={null} handoffHref="/api/handoff" mode="user"
    summary={{ visibleRows: 2, provisionalRows: 1, missingRequired: 1, missingRecommended: 0, staleChecks: 1, averageCompletion: Number.NaN }} />);
  assert.match(markup, /<h1[^>]*>Operations<\/h1>/);
  assert.doesNotMatch(markup, /Research operations<\/p>/, "no eyebrow kicker above the headline");
  assert.match(markup, /<h2[^>]*font-display[^>]*>Working this queue<\/h2>/);
  for (const facet of ["Entry type", "Story readiness", "Missing check", "Freshness", "Server sort"]) assert.match(markup, new RegExp(facet), `missing ${facet}`);
  for (const view of ["All research", "Provisional relatives", "Stale checks", "Ready to review"]) assert.match(markup, new RegExp(`>${view}<`));
  assert.match(markup, /Export agent handoff/);
  assertCalm(markup, "OperationsView");
});

const tasks: ResearchTaskRow[] = [{
  id: "t1", title: "Find the 1881 census", description: "Check Kent", kind: "record_search", priority: "high", status: "todo",
  suggested: true, updatedAt: Date.UTC(2026, 0, 2), person: { name: "Ann Lee", href: "/app/people/p1" },
} as ResearchTaskRow];
const log: ResearchLogRow[] = [{
  id: "l1", summary: "Imported a capture", kind: "import", updatedAt: Date.UTC(2026, 0, 3), person: null,
  authorKind: "user", method: null, modelHint: null,
} as ResearchLogRow];

test("Research ledger renders a bold heading, AI provenance, and exact totals without NaN", () => {
  const markup = html(<ResearchOverviewView tasks={tasks} log={log} preferenceKey="test.research" taskTotals={{ active: 1, "status:todo": 1 }} logTotals={{ active: Number.NaN }} />);
  assert.match(markup, /<h1[^>]*>Research<\/h1>/);
  assert.doesNotMatch(markup, /Research ledger<\/p>/, "no eyebrow kicker");
  assert.match(markup, /<h2[^>]*font-display[^>]*>Tasks and follow-up<\/h2>/);
  assert.match(markup, /How this got here: AI-assisted/);
  assert.match(markup, /Task status/);
  assertCalm(markup, "ResearchOverviewView");
});
