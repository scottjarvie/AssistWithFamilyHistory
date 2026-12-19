/**
 * Wave 4B facelift: the Queue ("Decisions we need from you"), the calm
 * sourced-link promotion panel, Operations and the Research ledger. Invented
 * fixtures only; no backend, no real people.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  EvidenceDecisions,
  createViewRequestGate,
  decisionReasonText,
  ledgerRowStatus,
  decisionTrust,
  relationshipChoiceRole,
  type EvidenceDecisionPage,
} from "../components/queue/EvidenceDecisions";
import {
  PromoteSourcedLinksPanel,
  applyUndoResult,
  emptyPromotionSession,
  pendingUndoIds,
  promotionSummary,
  recordPromotion,
  undoOutcome,
  type PromotionSession,
  type SourcedLinkPromotionActions,
} from "../components/queue/PromoteSourcedLinksPanel";
import { QueueOrigin } from "../components/queue/QueueReview";
import type { QueueItemRecord } from "../lib/queue/presentation";
import type { SourcedLinkPromotionResult } from "../app/app/queue/actions";
import { QueueOverview } from "../components/queue/QueueOverview";
import { evidenceFileTitle, evidenceSourceTitle, unmaskForDisplay } from "../components/queue/evidenceLabels";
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
  undo: async () => ({ undoneCount: 0, skippedCount: 0, settledIds: [], remainingIds: [], error: null }),
};

test("promotion panel offers one calm click and explains what stays human-gated", () => {
  const markup = html(<PromoteSourcedLinksPanel actions={noopActions} />);
  assert.match(markup, /<h3[^>]*font-display[^>]*>Accept sourced family links<\/h3>/);
  assert.match(markup, />Accept sourced links</);
  assert.match(markup, /competing claims/);
  assert.match(markup, /no source yet/);
  assert.match(markup, /data-trust-mark="sourced"/);
  assert.match(markup, /<summary[^>]*>What gets accepted<\/summary>/, "the panel's help is a worded disclosure, not a second identical ?");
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
  assert.equal(relationshipChoiceRole({ title: "Ann Lee and Bo Lee", detail: "Couple" }), "Ann Lee · partner of Bo Lee");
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
  }, {
    id: "d4", state: "open", kind: "media", reason: "low_confidence", updatedAt: 7, proposedChange: undefined, canUndo: false, history: [],
    choices: [{ id: "m1", title: "FamilySearch memory file: 199915013_AB02AE21-874E-4482-B6DE-FA4691DC56ED.jpg", updatedAt: 5, rejected: false,
      sources: [{ title: "FS Memory 228143586: [masked]s visit Callendar House" }, { title: "FS Memory 199915013: No title" }], href: "/app/people/p1" }],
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
  assert.match(markup, />FamilySearch memory photo</, "camera and UUID file names get a friendly label");
  assert.match(markup, /<summary[^>]*>File name<\/summary><p[^>]*>199915013_AB02AE21-874E-4482-B6DE-FA4691DC56ED\.jpg</, "the file name stays one click away");
  assert.match(markup, /FamilySearch memory 228143586: \(name hidden\)’s visit Callendar House/);
  assert.match(markup, /FamilySearch memory 199915013 \(untitled\)/);
  assert.doesNotMatch(markup, /\[masked\]|No title/);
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

// ---- Audit fixes (Codex cross-model review of #239) ----

const promotionResult = (n: number, more = true): SourcedLinkPromotionResult => ({
  promotedCount: 1, skippedConflictCount: 0, skippedUnsourcedCount: 0, skippedReviewCount: 0,
  decisionIdPages: [[`batch-${n}`]], hasMore: more, nextCursor: more ? `cursor-${n}` : null, interrupted: false,
});

function sessionWithClicks(count: number): PromotionSession {
  let session = emptyPromotionSession;
  for (let n = 1; n <= count; n++) session = recordPromotion(session, promotionResult(n));
  return session;
}

test("every batch keeps its Undo: the 7th, 8th and 12th clicks never drop the oldest", () => {
  for (const clicks of [7, 8, 12]) {
    const session = sessionWithClicks(clicks);
    assert.equal(session.ledger.length, clicks, `${clicks} clicks are all kept`);
    const oldest = session.ledger.at(-1)!;
    assert.deepEqual(pendingUndoIds(oldest), ["batch-1"], "the first click can still be undone");
    assert.equal(new Set(session.ledger.map(entry => entry.id)).size, clicks, "ids stay unique");
    const markup = html(<PromoteSourcedLinksPanel actions={noopActions} session={session} onSessionChange={() => {}} />);
    assert.equal(markup.match(/>Undo</g)?.length, clicks, `${clicks} Undo controls`);
    assert.match(markup, new RegExp(`Earlier clicks this visit \\(${clicks - 5}\\)`), "older clicks fold away, never drop");
    assert.match(markup, />Continue accepting sourced links</);
    assertCalm(markup, `panel with ${clicks} clicks`);
    assertTouchTargets(markup, `panel with ${clicks} clicks`);
  }
});

test("Decided and back keeps batch Undo and the Continue cursor, because the Queue holds the session", () => {
  const session = sessionWithClicks(7);
  const open = html(<EvidenceDecisions initial={decisions} initialView="open" promotionActions={noopActions} initialPromotionSession={session} />);
  assert.equal(open.match(/>Undo</g)?.length, 7);
  assert.match(open, />Continue accepting sourced links</);
  const decided = html(<EvidenceDecisions initial={decisions} initialView="resolved" promotionActions={noopActions} initialPromotionSession={session} />);
  assert.doesNotMatch(decided, /Accept sourced family links/, "Decided hides the panel");
  // The panel is controlled from EvidenceDecisions, so unmounting it on Decided cannot lose state.
  const source = readFileSync("components/queue/EvidenceDecisions.tsx", "utf8");
  assert.match(source, /useState<PromotionSession>\(/);
  assert.match(source, /<PromoteSourcedLinksPanel[^>]*session=\{promotionSession\} onSessionChange=\{setPromotionSession\}/);
  assert.doesNotMatch(source, /onChanged=\{\(\) => void load\(view\)\}/, "reload uses the view on screen, not a stale closure");
});

test("a promotion finishing after a switch to Decided cannot overwrite Decided rows", () => {
  const gate = createViewRequestGate("open");
  const promotionReload = gate.begin("open");
  gate.switchTo("resolved");
  const decidedLoad = gate.begin("resolved");
  const staleOpenReload = gate.begin("open");
  assert.equal(promotionReload(), false, "the in-flight Needs you load is discarded");
  assert.equal(staleOpenReload(), false, "a late Needs you reload never paints over Decided");
  assert.equal(decidedLoad(), false, "a newer load supersedes it");
  const latest = gate.begin(gate.active);
  assert.equal(gate.active, "resolved");
  assert.equal(latest(), true, "the reload for the view on screen wins");
  gate.switchTo("open");
  assert.equal(latest(), false, "switching back discards the Decided load too");
});

test("partial Undo keeps committed progress and a retry sends only the remaining ids", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "undo-action-"));
  const root = process.cwd();
  const url = (file: string) => JSON.stringify(pathToFileURL(path.join(root, file)).href);
  const probe = path.join(dir, "probe.ts");
  writeFileSync(probe, `
    const { mock } = require("node:test");
    const calls = [];
    let failOn = 2;
    mock.module(${url("lib/vault/server.ts")}, { namedExports: { getVaultAccessContext: async () => ({ vaultOwnerId: "owner", userId: null, mode: "local" }) } });
    mock.module(${url("lib/convex/server.ts")}, { namedExports: { getAuthedConvexClient: async () => ({
      mutation: async (_ref, args) => {
        calls.push(args.decisionIds);
        if (calls.length === failOn) throw new Error("network");
        return { undoneCount: args.decisionIds.filter(id => !id.endsWith("-changed")).length };
      },
    }) } });
    mock.module(${JSON.stringify(pathToFileURL(createRequire(path.join(root, "package.json")).resolve("next/cache")).href)}, { namedExports: { revalidatePath() {} } });
    (async () => {
      const { undoSourcedFamilyLinkPromotions } = await import(${url("app/app/queue/actions.ts")});
      const ids = Array.from({ length: 20 }, (_, i) => i === 3 ? "d3-changed" : "d" + i);
      const first = await undoSourcedFamilyLinkPromotions({ decisionIds: ids });
      failOn = -1;
      const retry = await undoSourcedFamilyLinkPromotions({ decisionIds: first.remainingIds });
      process.stdout.write("RESULT" + JSON.stringify({ first, retry, calls }));
    })();
  `);
  try {
    const run = spawnSync(process.execPath, ["--experimental-test-module-mocks", "--no-warnings", "--import", "tsx", probe], { cwd: root, encoding: "utf8" });
    const out = run.stdout.split("RESULT")[1];
    assert.ok(out, `probe failed: ${run.stderr}`);
    const { first, retry, calls } = JSON.parse(out);
    assert.equal(first.undoneCount, 7, "the first chunk committed: 7 restored");
    assert.equal(first.skippedCount, 1, "1 link had changed since");
    assert.equal(first.settledIds.length, 8);
    assert.equal(first.remainingIds.length, 12, "the failed and unreached chunks are reported, not lost");
    assert.ok(first.error, "the failure is reported without throwing");
    assert.ok(!calls[2].some((id: string) => first.settledIds.includes(id)), "the retry never resends committed ids");
    assert.deepEqual(calls.slice(2).flat(), first.remainingIds);
    assert.equal(retry.error, null);
    assert.equal(retry.undoneCount, 12);
    assert.deepEqual(retry.remainingIds, []);

    // The panel subtracts committed ids at once and words the outcome honestly.
    const entry = recordPromotion(emptyPromotionSession, {
      ...promotionResult(1, false), promotedCount: 20, decisionIdPages: [ids(0, 8), ids(8, 16), ids(16, 20)],
    }).ledger[0];
    const afterFirst = applyUndoResult(entry, first);
    assert.deepEqual(pendingUndoIds(afterFirst), first.remainingIds, "a retry sends only the remaining ids");
    assert.equal(afterFirst.restoredCount, 7);
    assert.equal(afterFirst.keptCount, 1);
    assert.equal(afterFirst.undone, false);
    assert.equal(undoOutcome(first), "Undo stopped part way. 7 links returned to Needs your decision; 1 link changed since and stayed as it is. 12 links still to undo; choose Undo again to finish.");
    const partial = html(<PromoteSourcedLinksPanel actions={noopActions} session={{ ...emptyPromotionSession, ledger: [afterFirst] }} onSessionChange={() => {}} />);
    assert.match(partial, /aria-label="Undo the remaining 12 sourced family links"/);
    assert.match(partial, />Undo the rest</);
    assert.match(partial, /Partly undone \(8 links handled, 12 left\)/);
    const afterRetry = applyUndoResult(afterFirst, retry);
    assert.equal(afterRetry.undone, true);
    assert.equal(afterRetry.restoredCount, 19);
    assert.equal(undoOutcome(retry), "Undone. 12 links returned to Needs your decision.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  function ids(from: number, to: number) {
    return Array.from({ length: to - from }, (_, i) => from + i === 3 ? "d3-changed" : `d${from + i}`);
  }
});

test("a Couple link reads as a neutral partnership, never as a marriage", () => {
  const role = relationshipChoiceRole({ title: "Ann Lee and Tom Lee", detail: "Couple" });
  assert.equal(role, "Ann Lee · partner of Tom Lee");
  assert.equal(relationshipChoiceRole({ title: "Ann Lee", detail: "Couple" }), "Partner");
  const page = { isDone: true, continueCursor: "", page: [{
    id: "c1", state: "open", kind: "relationship", reason: "missing_evidence", updatedAt: 1, proposedChange: undefined, canUndo: false, history: [],
    choices: [{ id: "rc", title: "Ann Lee and Tom Lee", detail: "Couple", updatedAt: 1, rejected: false, sources: [] }],
  }] } as unknown as EvidenceDecisionPage;
  const markup = html(<EvidenceDecisions initial={page} />);
  assert.match(markup, /Ann Lee · partner of Tom Lee/);
  assert.doesNotMatch(markup, /spouse|husband|wife/i);
});

test("an undone AI acceptance says Undone in the AI ledger, with no sourced mark", () => {
  assert.deepEqual(ledgerRowStatus({ state: "open", reason: "undone", history: [{ action: "undone" }, { action: "auto_accepted" }] }),
    { trust: null, text: "Undone by you. It is back in Needs your decision.", undone: true });
  assert.equal(ledgerRowStatus({ state: "auto_accepted", reason: "supported" }).trust, "sourced");
  assert.equal(ledgerRowStatus({ state: "resolved", reason: "rejected", history: [{ action: "resolved" }, { action: "undone" }] }).text, "You rejected this.");
  const ledger = { isDone: true, continueCursor: "", page: [{
    id: "u1", state: "open", kind: "claim", reason: "undone", updatedAt: 5, proposedChange: undefined, canUndo: false,
    history: [{ id: "e2", action: "undone", at: 5, reason: "undone", evidenceIds: [] }, { id: "e1", action: "auto_accepted", at: 4, evidenceIds: [] }],
    choices: [{ id: "f1", title: "Birth · 1880", detail: "Ann Lee", updatedAt: 1, rejected: false, sources: [{ title: "1880 census" }] }],
  }] } as unknown as EvidenceDecisionPage;
  const markup = html(<EvidenceDecisions initial={ledger} initialView="ledger" />);
  assert.match(markup, /<span class="font-semibold">Undone<\/span> · Undone by you\./);
  assert.match(markup, /border-pencil-stroke[^"]*text-pencil/, "a pencil cue, not a sourced tick");
  assert.doesNotMatch(markup, /Supported by linked evidence/);
  const rows = markup.slice(markup.indexOf('<ol aria-label="Auto-accepted by AI, with Undo"'));
  assert.ok(rows.length < markup.length, "ledger rows rendered");
  assert.doesNotMatch(rows, /data-trust(?:-mark)?="sourced"/, "no sourced mark on an undone row");
  assert.doesNotMatch(markup, />Undo AI acceptance</, "nothing left to undo");
  assertCalm(markup, "undone ledger row");
});

test("long unbroken source URLs wrap at 390px and the From link keeps a 44px coarse-pointer target", () => {
  const url = `https://archive.example.org/${"records/".repeat(30)}${"x".repeat(160)}`;
  const page = { isDone: true, continueCursor: "", page: [{
    id: "w1", state: "open", kind: "claim", reason: "low_confidence", updatedAt: 1, proposedChange: url, canUndo: false, history: [],
    choices: [{ id: "w", title: url, detail: url, updatedAt: 1, rejected: false, sources: [{ title: url, page: "p. 1", excerpt: url }] }],
  }] } as unknown as EvidenceDecisionPage;
  const markup = html(<EvidenceDecisions initial={page} />);
  const wrapping = (needle: RegExp, where: string) => {
    const tag = markup.match(needle)?.[0];
    assert.ok(tag, `${where} rendered`);
    assert.match(tag, /min-w-0/, `${where} can shrink`);
    assert.match(tag, /\[overflow-wrap:anywhere\]/, `${where} wraps unbroken URLs`);
  };
  wrapping(/<span class="[^"]*"><span class="font-medium text-foreground">https:/, "citation title");
  wrapping(/<p class="[^"]*">https:\/\/archive/, "choice title");
  wrapping(/<p class="[^"]*border-pencil-stroke[^"]*">https:/, "proposed change");
  assert.match(markup, /<li class="min-w-0 py-4">/, "row container can shrink");
  assert.match(markup, /<q class="[^"]*\[overflow-wrap:anywhere\]/, "excerpt wraps");

  const item = { _id: "q1", fromRecord: { kind: "source_evidence", id: "s1" }, fromRecordTitle: url, addedBy: "person" } as unknown as QueueItemRecord;
  const origin = html(<QueueOrigin item={item} linkOrigin />);
  const link = origin.match(/<a[^>]*>From:/)?.[0] ?? "";
  assert.match(link, /inline-flex min-h-11 max-w-full min-w-0 items-center/, "44px tall and bounded to container width");
  assert.doesNotMatch(link, /\bbreak-words\b/, "break-words must not override [overflow-wrap:anywhere]");
  assert.match(link, /md:pointer-fine:min-h-0/, "only desktop fine pointers relax the 44px height");
  assert.doesNotMatch(link, /\bsm:min-h-0\b/, "never shrinks just because the screen is 640px+");
  assert.match(link, /\[overflow-wrap:anywhere\]/);
});

test("evidence labels tidy capture artifacts for display only", () => {
  assert.equal(unmaskForDisplay("[masked]s visit Callendar House"), "(name hidden)’s visit Callendar House");
  assert.equal(unmaskForDisplay("Letter to [masked] in 1901"), "Letter to (name hidden) in 1901");
  assert.deepEqual(evidenceFileTitle("FamilySearch memory file: 228143586_IMG_1123.jpg"), { label: "FamilySearch memory photo", fileName: "228143586_IMG_1123.jpg" });
  assert.deepEqual(evidenceFileTitle("Census scan: page-4.pdf"), { label: "Census scan document", fileName: "page-4.pdf" });
  assert.deepEqual(evidenceFileTitle("Birth · 1880"), { label: "Birth · 1880", fileName: null });
  assert.equal(evidenceSourceTitle("FS Memory 1: No title"), "FamilySearch memory 1 (untitled)");
});
