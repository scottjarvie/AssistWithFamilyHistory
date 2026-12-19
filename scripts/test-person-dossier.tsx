/**
 * Person dossier (Wave 3A): true relationship roles, Source Loupe vitals with
 * the deceased-only excerpt rule, jump-link stats, quiet provenance, the
 * collapsed capture line and the 1-click "Accept sourced family links" bar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Fact } from "../components/design";
import {
  PersonHeader,
  personStatusLine,
  buildVital,
  describeRelatives,
  mayQuoteSources,
  personOrigin,
  type RelationshipRow,
  type VitalSource,
  type VitalSourceFact,
} from "../components/vault/PersonHeader";
import { CaptureCompletenessBanner } from "../components/vault/CaptureCompletenessBanner";
import { readFileSync } from "node:fs";
import {
  EMPTY_LEDGER, PromoteRelationshipsBanner, promotionLedgerStore, promotionSummary, recordPromotion, recordUndo, undoIdsFor,
  type PromoteRelationshipActions,
} from "../components/vault/PromoteRelationshipsBanner";
import { hasMarriageEvidence } from "../components/vault/PersonHeader";
import { runPromotion, runUndo, type PromotionPage } from "../app/app/people/[personId]/promotion";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const FOCAL = "person_focal";

function row(id: string, type: string, person1: string, person2: string, sex: string, extra: Partial<RelationshipRow> = {}): RelationshipRow {
  const relatedId = person1 === FOCAL ? person2 : person1;
  return { _id: id, type, person1, person2, relatedName: `Name ${id}`, relatedPerson: { _id: relatedId, sex }, ...extra };
}

const ROWS: RelationshipRow[] = [
  row("son", "ParentChild", FOCAL, "p_son", "male"),
  row("father", "ParentChild", "p_father", FOCAL, "male", { reviewStatus: "proposed" }),
  row("mother", "ParentChild", "p_mother", FOCAL, "female", { reviewStatus: "accepted" }),
  row("wife", "Couple", FOCAL, "p_wife", "female", { reviewStatus: "proposed", facts: [{ type: "Marriage" }] }),
  row("stepfather", "ParentChild", "p_step", FOCAL, "male", { childRelationType: "Step", reviewStatus: "ai_accepted" }),
  row("adopted", "ParentChild", FOCAL, "p_adopted", "female", { childRelationType: "Adopted" }),
  row("partner", "Couple", "p_partner", FOCAL, "unknown", { facts: [] }),
  row("rejected", "ParentChild", "p_rejected", FOCAL, "female", { reviewStatus: "rejected" }),
];

const deceased = { living: false, birth: { date: { original: "3 Mar 1852" }, place: { original: "Leeds, Yorkshire" } }, death: { date: { original: "1921" } } } as const;

const SOURCES: VitalSource[] = [{ source: { _id: "src1", title: "1861 England Census" } }, { source: { _id: "src2", title: "Parish register" } }];
const FACTS: VitalSourceFact[] = [
  { _id: "f1", factType: "birth", label: "Birth", value: "3 Mar 1852, Leeds", date: "3 Mar 1852", place: "Leeds, Yorkshire", status: "accepted", sourceId: "src1", citationId: "c1", originalText: "Born at Leeds the third of March", informationKind: "primary" },
  { _id: "f2", factType: "death", label: "Death", value: "1921", date: "1921", status: "candidate", sourceId: "src2", citationId: "c2", originalText: "Buried 1921" },
  { _id: "f3", factType: "death", label: "Death", value: "1922", date: "1922", status: "conflict", sourceId: "src2", citationId: "c3" },
];

const STATS = { sources: 2, citations: 3, events: 4, memories: 0, stories: 0, documents: 0, places: 1, imports: 5, provisionalRelatives: 0, contextReports: 6 };
const OPERATIONS = { completionPercent: 62, requiredMissingCount: 2, recommendedMissingCount: 3, staleChecksCount: 1 };

function header(person: Record<string, unknown>, extra: Partial<React.ComponentProps<typeof PersonHeader>> = {}) {
  return html(<PersonHeader
    person={{ _id: FOCAL, displayName: "Ada Example", routeId: "ada", sex: "female", ...person } as never}
    stats={STATS as never}
    operations={OPERATIONS}
    routeId="ada"
    researchTaskCount={7}
    sourceFacts={FACTS}
    sources={SOURCES}
    relatives={describeRelatives(FOCAL, ROWS)}
    {...extra}
  />);
}

test("relatives carry their true human role, even while proposed", () => {
  const relatives = describeRelatives(FOCAL, [...ROWS, null]);
  const byId = Object.fromEntries(relatives.map(relative => [relative.id, relative.role.label]));
  assert.deepEqual(byId, {
    father: "Father", mother: "Mother", wife: "Wife", son: "Son", stepfather: "Stepfather",
    adopted: "Adopted daughter", partner: "Partner", rejected: "Mother",
  });
  const father = relatives.find(relative => relative.id === "father")!;
  assert.equal(father.role.needsReview, true);
  assert.equal(relatives.find(relative => relative.id === "rejected")!.rejected, true);
  // Parents, then partners, then children.
  assert.deepEqual(relatives.map(relative => relative.role.group), ["parent", "parent", "parent", "parent", "partner", "partner", "child", "child"]);
  assert.equal(father.href, "/app/people/p_father");
});

test("the dossier never falls back to 'Proposed relationship' or 'Parent/child'", () => {
  const markup = header(deceased);
  for (const label of ["Father", "Mother", "Wife", "Son", "Stepfather", "Adopted daughter", "Partner"]) assert.match(markup, new RegExp(`>${label}<`));
  assert.doesNotMatch(markup, /Proposed relationship|Parent\/child|Couple relationship/);
  // Pending links are pencilled in with a labelled trust mark, not a warning box.
  assert.match(markup, /aria-label="Pending review"/);
  assert.match(markup, /data-trust-mark="unsourced"/);
  assert.match(markup, /2 links pending review/);
  assert.match(markup, /href="#record-section-relationships"/);
});

test("vitals render as Source Loupe facts wired to their citations", () => {
  const markup = header(deceased);
  assert.match(markup, /data-fact="sourced"[\s\S]*3 Mar 1852/);
  assert.match(markup, /Leeds, Yorkshire/);
  assert.match(markup, /data-fact="conflict"[\s\S]*1921/);
  const birth = buildVital("birth", deceased, FACTS, SOURCES)!;
  assert.equal(birth.date?.status, "sourced");
  assert.deepEqual(birth.date?.citations?.map(citation => citation.title), ["1861 England Census"]);
  assert.equal(birth.date?.citations?.[0].href, "#record-section-sources");
  assert.equal(birth.date?.claimsHref, "#record-source-facts-birth");
  const death = buildVital("death", deceased, FACTS, SOURCES)!;
  assert.equal(death.date?.status, "conflict");
  assert.deepEqual(death.date?.competingValues, ["1922"]);
  assert.equal(buildVital("burial", deceased, FACTS, SOURCES), null);
});

test("family lore reads as hearsay and a bare value as unsourced", () => {
  const lore: VitalSourceFact[] = [{ _id: "l1", factType: "birth", label: "Birth", value: "1852", date: "3 Mar 1852", status: "candidate", sourceId: "src1", informationKind: "family_lore" }];
  assert.equal(buildVital("birth", deceased, lore, SOURCES)!.date?.status, "hearsay");
  assert.equal(buildVital("birth", deceased, [], SOURCES)!.date?.status, "unsourced");
  const burial = buildVital("burial", deceased, [{ _id: "b1", factType: "burial", label: "Burial", value: "1921", date: "1921", place: "Leeds", status: "accepted", sourceId: "src2" }], SOURCES)!;
  assert.equal(burial.label, "Buried");
  assert.equal(burial.date?.value, "1921");
  assert.equal(burial.place?.status, "sourced");
});

test("verbatim excerpts show for the deceased only, never for living or unknown people", () => {
  assert.equal(mayQuoteSources({ living: false }), true);
  const quoted = buildVital("birth", deceased, FACTS, SOURCES)!.date!;
  assert.equal(quoted.citations?.[0].excerpt, "Born at Leeds the third of March");
  assert.match(html(<Fact {...quoted} defaultOpen />), /Born at Leeds the third of March/);

  for (const person of [
    { ...deceased, living: true },
    { ...deceased, living: false, livingStatusUnknown: true as const },
  ]) {
    assert.equal(mayQuoteSources(person), false);
    for (const kind of ["birth", "death"] as const) {
      const vital = buildVital(kind, person, FACTS, SOURCES)!;
      for (const citation of [...(vital.date?.citations ?? []), ...(vital.place?.citations ?? [])]) assert.equal("excerpt" in citation, false);
      if (vital.date) assert.doesNotMatch(html(<Fact {...vital.date} defaultOpen />), /Born at Leeds|Buried 1921/);
    }
    assert.doesNotMatch(header(person), /Born at Leeds|Buried 1921/);
  }
});

test("every stat is a jump-link to its exact section anchor", () => {
  const markup = header(deceased);
  for (const [label, count, anchor] of [
    ["Sources", 2, "#record-section-sources"], ["Claims", 3, "#record-section-claims"], ["Conflicts", 1, "#record-claims-conflicts"],
    ["Imports", 5, "#record-stream-imports"], ["Context", 6, "#record-context"], ["Research tasks", 7, "#record-section-research"],
  ] as const) {
    assert.match(markup, new RegExp(`href="${anchor}" aria-label="${label}: ${count}"`), label);
  }
  // With no conflicts the Conflicts stat opens the Claims tab instead.
  assert.match(header(deceased, { sourceFacts: FACTS.slice(0, 2) }), /href="#record-section-claims" aria-label="Conflicts: 0"/);
});

test("research coverage is one collapsed line with the chevron beside it", () => {
  const markup = header(deceased);
  assert.match(markup, /<details class="group[^"]*"><summary[^>]*>.*?62%.*?research coverage.*?2 critical gaps<\/span><\/span><svg[^>]*lucide-chevron-right/);
  assert.doesNotMatch(markup, /<details[^>]* open/);
  assert.match(markup, /3 recommended gaps · 1 stale check/);
});

test("provenance is a quiet 'How this got here' icon, not badge clutter", () => {
  const manual = header({ ...deceased, creationProvenance: { method: "manual_first_start", evidenceStatus: "unsourced", actorKind: "user", actorId: "u", operationId: "o", recordedAt: 0 } });
  assert.match(manual, /aria-label="How this got here: Entered by hand"/);
  assert.doesNotMatch(manual, /Starting statement · needs a source|Person dossier/);
  assert.match(header({ ...deceased, fsId: "KWJ1-ABC" }), /How this got here: From FamilySearch/);
  assert.equal(personOrigin({}), null);
  assert.equal(personOrigin({ gedcomImportKey: "g" }), "gedcom");
  assert.equal(personOrigin({ creationProvenance: { method: "mcp", actorKind: "chosen_ai", actorId: "a", evidenceStatus: "unsourced", operationId: "o", recordedAt: 1 } }), "ai");
  assert.equal(personOrigin({ creationProvenance: { method: "import", actorKind: "system", actorId: "a", evidenceStatus: "source_linked", operationId: "o", recordedAt: 1 } }), "import");
});

test("dossier keeps AI analysis and both context pack downloads", () => {
  const markup = header(deceased);
  assert.match(markup, /href="\/app\/people\/ada\/ai"/);
  assert.match(markup, /href="\/api\/people\/ada\/context-pack\?format=markdown" aria-label="Download context pack \(Markdown\)"/);
  assert.match(markup, /href="\/api\/people\/ada\/context-pack" aria-label="Download context pack \(structured JSON\)"/);
});

test("capture completeness starts collapsed with the chevron beside its summary", () => {
  const markup = html(<CaptureCompletenessBanner importedSources={12} importedMemories={2} coverage={{ expectedSources: 15, capturedSources: 12, note: "Three images still loading." }} />);
  assert.match(markup, /<details class="group[^"]*">/);
  assert.doesNotMatch(markup, /<details[^>]* open/);
  assert.match(markup, /<summary[^>]*><span[^>]*>.*Capture partial.*<\/span><svg[^>]*lucide-chevron-right[^>]*><path[^>]*><\/path><\/svg><\/summary>/);
  assert.match(markup, /Three images still loading\./);
  assert.equal(html(<CaptureCompletenessBanner importedSources={0} importedMemories={0} />), "");
});

const ACTIONS: PromoteRelationshipActions = {
  promote: async () => ({ ok: false, message: "unused" }),
  undo: async () => ({ ok: true, undoneCount: 0 }),
};

test("the accept bar shows calmly when links are pending and hides when none are", () => {
  const markup = html(<PromoteRelationshipsBanner personId="ada" pendingCount={2} actions={ACTIONS} />);
  assert.match(markup, />Accept sourced family links</);
  assert.match(markup, /2 family links are pending review/);
  assert.match(markup, /Conflicts and unsourced links stay in your Queue/);
  assert.doesNotMatch(markup, /bg-annotation-surface|border-dashed|role="alert"/);
  assert.equal(html(<PromoteRelationshipsBanner personId="ada" pendingCount={0} actions={ACTIONS} />), "");
});

test("the accept summary is honest about what was kept for review", () => {
  assert.equal(promotionSummary({ promotedCount: 3, skippedConflictCount: 1, skippedUnsourcedCount: 1, skippedReviewCount: 0 }), "Accepted 3 sourced family links · 2 kept for review");
  assert.equal(promotionSummary({ promotedCount: 1, skippedConflictCount: 0, skippedUnsourcedCount: 0, skippedReviewCount: 0 }), "Accepted 1 sourced family link");
  assert.equal(promotionSummary({ promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 4, skippedReviewCount: 0 }), "No links were ready to accept · 4 kept for review");
});

test("a stored Couple link never invents a marriage: Partner unless a marriage fact is recorded", () => {
  const roles = (facts?: { type: string }[] | null, sex = "female") =>
    describeRelatives(FOCAL, [row("c", "Couple", FOCAL, "p_c", sex, { facts })])[0].role.label;
  assert.equal(roles(undefined), "Partner");
  assert.equal(roles(null, "male"), "Partner");
  assert.equal(roles([]), "Partner");
  assert.equal(roles([{ type: "Divorce" }]), "Partner");
  assert.equal(roles([{ type: "Engagement" }], "male"), "Partner");
  assert.equal(roles([{ type: "Unmarried partnership" }]), "Partner");
  assert.equal(roles([{ type: "Marriage" }]), "Wife");
  assert.equal(roles([{ type: "Marriage" }], "male"), "Husband");
  assert.equal(roles([{ type: "Married" }, { type: "Divorce" }], "male"), "Husband");
  assert.equal(hasMarriageEvidence([{ type: "Marriage banns" }]), false);
  // A pending Couple without evidence keeps the dashed pencil treatment and reads Partner.
  const pending = describeRelatives(FOCAL, [row("c", "Couple", FOCAL, "p_c", "female", { reviewStatus: "proposed" })])[0];
  assert.equal(pending.role.label, "Partner");
  assert.equal(pending.role.needsReview, true);
});

test("the lifespan keeps date qualifiers and ranges instead of cutting to the first year", () => {
  const markup = header({ living: false, birth: { date: { original: "BET 1852 AND 1855" } }, death: { date: { original: "ABT 1921" } } }, { sourceFacts: [] });
  assert.match(markup, /between 1852 and 1855 – about 1921/);
  assert.doesNotMatch(markup, />1852–/);
});

const accepted = (ids: string[], extra: Partial<{ hasMore: boolean; nextCursor: string | null; interrupted: boolean }> = {}) => ({
  ok: true as const, promotedCount: ids.length, skippedConflictCount: 0, skippedUnsourcedCount: 1, skippedReviewCount: 0,
  decisionIds: ids, hasMore: false, nextCursor: null, interrupted: false, ...extra,
});

test("every promotion click is kept in order; a later click never overwrites an earlier Undo", () => {
  let ledger = recordPromotion(EMPTY_LEDGER, accepted(["a1", "a2"], { hasMore: true, nextCursor: "c1" }));
  ledger = recordPromotion(ledger, accepted(["b1"], { hasMore: true, nextCursor: "c2" }));
  ledger = recordPromotion(ledger, accepted(["c1"]));
  assert.deepEqual(ledger.batches.map(batch => batch.decisionIds), [["a1", "a2"], ["b1"], ["c1"]]);
  assert.deepEqual(ledger.batches.map(batch => batch.id), [1, 2, 3]);
  ledger = recordUndo(ledger, 1, { ok: true, undoneCount: 2, skippedCount: 0, completedIds: ["a1", "a2"], remainingIds: [] });
  assert.deepEqual(ledger.batches.map(batch => undoIdsFor(batch)), [[], ["b1"], ["c1"]]);
  assert.equal(ledger.batches[0].undoneCount, 2);
  // A failed click records an error without dropping earlier batches.
  const failed = recordPromotion(ledger, { ok: false, message: "Nope" });
  assert.equal(failed.batches.length, 3);
  assert.equal(failed.error, "Nope");
});

test("a partial Undo keeps what was reverted and a retry sends only the remaining ids", async () => {
  const ids = Array.from({ length: 12 }, (_, index) => `d${index}`);
  const sent: string[][] = [];
  let calls = 0;
  const first = await runUndo(async page => { sent.push(page); if (++calls === 2) throw new Error("boom"); return { undoneCount: page.length - 1 }; }, ids);
  assert.equal(first.ok, false);
  assert.equal(first.undoneCount, 7);
  assert.equal(first.skippedCount, 1);
  assert.deepEqual(first.completedIds, ids.slice(0, 8));
  assert.deepEqual(first.remainingIds, ids.slice(8));
  assert.match(first.error!, /Undid 7, then stopped/);

  let ledger = recordPromotion(EMPTY_LEDGER, accepted(ids));
  ledger = recordUndo(ledger, 1, first);
  assert.deepEqual(undoIdsFor(ledger.batches[0]), ids.slice(8));
  assert.equal(ledger.batches[0].undoneCount, 7);

  promotionLedgerStore.set("ada", () => ledger);
  const partial = html(<PromoteRelationshipsBanner personId="ada" pendingCount={0} actions={ACTIONS} />);
  assert.match(partial, />Undo the rest</);
  assert.match(partial, /7 links back in review so far · 4 still accepted/);

  sent.length = 0;
  const retry = await runUndo(async page => { sent.push(page); return { undoneCount: page.length }; }, undoIdsFor(ledger.batches[0]));
  assert.deepEqual(sent, [ids.slice(8)]);
  ledger = recordUndo(ledger, 1, retry);
  assert.equal(ledger.batches[0].undoneCount, 11);
  assert.deepEqual(undoIdsFor(ledger.batches[0]), []);
  promotionLedgerStore.set("ada", () => ledger);
  const done = html(<PromoteRelationshipsBanner personId="ada" pendingCount={0} actions={ACTIONS} />);
  assert.match(done, /Undone\. 11 links are back in review\./);
  assert.doesNotMatch(done, /Nothing needed undoing|>Undo</);
  promotionLedgerStore.reset();
});

test("vault-wide promotion advances the cursor and keeps 'Check more links' while more remain", async () => {
  const page = (n: number, next: string | null): PromotionPage => ({ promotedCount: 0, skippedConflictCount: 0, skippedUnsourcedCount: 8, skippedReviewCount: 0, promotionDecisionIds: [], hasMore: next !== null, nextCursor: next });
  const seen: (string | null)[] = [];
  const run = await runPromotion(async cursor => { seen.push(cursor); return page(seen.length, `cur${seen.length}`); }, "start");
  assert.deepEqual(seen, ["start", "cur1", "cur2", "cur3", "cur4", "cur5"]);
  assert.equal(run.hasMore, true);
  assert.equal(run.nextCursor, "cur6");
  // The next click resumes from that cursor, never the start.
  const resumed: (string | null)[] = [];
  const last = await runPromotion(async cursor => { resumed.push(cursor); return page(1, null); }, run.nextCursor);
  assert.deepEqual(resumed, ["cur6"]);
  assert.equal(last.hasMore, false);
  assert.equal(last.nextCursor, null);
  // An interruption resumes from the last finished page.
  let n = 0;
  const cut = await runPromotion(async cursor => { if (++n === 3) throw new Error("x"); return page(n, `p${n}`); }, null);
  assert.equal(cut.interrupted, true);
  assert.equal(cut.nextCursor, "p2");

  const ledger = recordPromotion(EMPTY_LEDGER, { ok: true, ...run });
  assert.equal(ledger.nextCursor, "cur6");
  promotionLedgerStore.set("ada", () => ledger);
  const markup = html(<PromoteRelationshipsBanner personId="ada" pendingCount={0} actions={ACTIONS} />);
  assert.match(markup, />Check more links</);
  promotionLedgerStore.reset();
});

test("dossier contrast and touch targets: no translucent danger fills, a 3:1 menu edge and 44px Source Loupe targets", () => {
  const sources = ["components/vault/PersonWorkspaceView.tsx", "components/vault/PersonHeader.tsx", "components/vault/PromoteRelationshipsBanner.tsx", "components/records/RecordSections.tsx", "components/design/Fact.tsx"]
    .map(file => readFileSync(file, "utf8")).join("\n");
  assert.doesNotMatch(sources, /bg-destructive\/10/);
  assert.match(readFileSync("components/vault/PersonWorkspaceView.tsx", "utf8"), /"rejected"\s*\?\s*"[^"]*bg-destructive-surface text-destructive/);
  assert.match(readFileSync("components/records/RecordSections.tsx", "utf8"), /<summary className="[^"]*border border-edge/);

  const fact = html(<Fact value="1852" status="sourced" claimsHref="#claims" citations={[{ id: "c", title: "Census", href: "#record-section-sources" }]} defaultOpen />);
  assert.match(fact, /<button[^>]*class="group\/fact inline-flex min-h-11[^"]*items-center[^"]*md:pointer-fine:min-h-0 md:pointer-fine:items-baseline/);
  assert.match(fact, /<a[^>]*class="inline-flex min-h-11 items-center[^"]*md:pointer-fine:min-h-0"[^>]*>Census</);
  assert.match(fact, /<a[^>]*class="mt-3 inline-flex min-h-11[^"]*md:pointer-fine:min-h-8"/);
  assert.doesNotMatch(fact, /pointer-coarse:min-h-11/);
});

test("inferred names and undated deaths are labeled without exposing an inferred flag on redacted headers", () => {
  const person = { ...deceased, death: undefined, name: { given: "", surname: "Fixture", inferred: true } };
  const markup = header(person);
  assert.match(markup, /Inferred name/);
  // The status line says "deceased, date unknown" once; the Died row only adds "Date unknown".
  assert.match(markup, /1852 · deceased, date unknown/);
  assert.equal(markup.match(/deceased, date unknown/gi)?.length, 1);
  assert.match(markup, /<dt[^>]*>Died<\/dt><dd[^>]*><span class="text-muted-foreground">Date unknown<\/span>/);
  assert.doesNotMatch(header(person, { redacted: true }), /Inferred name/);
  assert.doesNotMatch(header({ ...person, livingStatusUnknown: true }), /deceased, date unknown/i);
});

test("the status line never shows a raw '?' or repeats Living", () => {
  assert.deepEqual(personStatusLine({ living: true, birth: { date: { original: "1950" } } } as never), ["Living · born 1950"]);
  assert.deepEqual(personStatusLine({ living: true } as never), ["Living · birth year unknown"]);
  assert.deepEqual(personStatusLine({ living: false, birth: { date: { original: "1852" } }, death: { date: { original: "1921" } } } as never), ["1852–1921", "Deceased"]);
  assert.deepEqual(personStatusLine({ living: false, death: { date: { original: "1921" } } } as never), ["unknown–1921", "Deceased"]);
  assert.deepEqual(personStatusLine({ living: false, livingStatusUnknown: true } as never), ["Birth year unknown", "Living status unknown"]);
  const living = header({ living: true, birth: { date: { original: "1950" } } }, { sourceFacts: [] });
  assert.doesNotMatch(living, /\?–|Living · Living|Unknown death/);
  assert.match(living, /None \(living\)/);
});

test("Sources distinguishes indexed records, citation extracts and empty citations", async () => {
  const { SourceSummary } = await import("../components/vault/SourceSummary");
  const indexed = [{label:"Event Type",value:"Baptism"},{label:"Event Date",value:"1 May 1810"},{label:"Event Place",value:"Test parish"}];
  const markup = html(<SourceSummary citations={[{}]} indexed={indexed}/>);
  for (const value of ["Baptism","1 May 1810","Test parish"]) assert.ok(markup.includes(value));
  assert.doesNotMatch(markup,/No text extracted yet/);
  assert.match(html(<SourceSummary citations={[{}]}/>),/No text extracted yet/);
  assert.doesNotMatch(html(<SourceSummary citations={[{editedText:"A summary"}]}/>),/No text extracted yet/);
});
