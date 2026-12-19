import assert from "node:assert/strict";
import test from "node:test";
import { groupSources, sourceSummaryLine, summarizeSource } from "../lib/vault/sourceSummary";

const DORSET = "TEST · England, Dorset, Parish Registers, 1538-2001";
const src = (id: string, title = DORSET, extra = {}) => ({ source: { _id: id, title, type: "record", ...extra }, citations: [{ page: "TEST" }] });
const fact = (sourceId: string, factType: string, label: string, value: string, date?: string, place?: string) => ({ sourceId, factType, label, value, date, place });
const facts = [
  fact("s1", "birth", "Christening", "TEST · Eliza", "20 Nov 1825", "Bettiscombe, Dorset, England"), fact("s1", "other", "Father", "TEST · John"),
  fact("s2", "marriage", "Marriage", "TEST · Eliza", "6 Aug 1854", "Broadwindsor, Dorset, England"), fact("s2", "other", "Spouse", "TEST · Robert"),
  fact("s3", "marriage", "Marriage", "TEST · Eliza", "7 Aug 1854", "Broadwindsor, Dorset, England"), fact("s3", "other", "Spouse", "TEST · Robert"),
];

test("rows sharing a collection title say what happened, when, where and who", () => {
  const summary = summarizeSource(src("s1"), facts);
  assert.equal(sourceSummaryLine(summary), "Christening · 1825 · Bettiscombe, Dorset");
  assert.deepEqual(summary.people, ["Father: TEST · John"]);
  assert.equal(summary.hasContent, true);
});

test("record date and place fill in when no indexed facts exist; bare rows stay honest", () => {
  const dated = summarizeSource(src("s9", "TEST · Census", { recordDate: "30 March 1851", recordPlace: { original: "Bettiscombe, Dorset, England" } }), []);
  assert.equal(sourceSummaryLine(dated), "1851 · Bettiscombe, Dorset");
  assert.equal(dated.hasContent, true);
  const bare = summarizeSource(src("s8", "TEST · Bare"), []);
  assert.equal(bare.hasContent, false);
});

test("same-title sources group together and only matching event, year, place and people are flagged", () => {
  const groups = groupSources([src("s1"), src("s2"), src("s9", "TEST · Other"), src("s3")], facts);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].rows.map(row => row.entry.source._id), ["s1", "s2", "s3"]);
  assert.deepEqual(groups[0].rows.map(row => row.duplicateOf), [undefined, undefined, 1]);
});

test("no place, or a different full place, is never flagged as a duplicate", () => {
  const noPlace = [fact("n1", "marriage", "Marriage", "TEST · Eliza", "1854"), fact("n2", "marriage", "Marriage", "TEST · Eliza", "1854")];
  assert.deepEqual(groupSources([src("n1"), src("n2")], noPlace)[0].rows.map(row => row.duplicateOf), [undefined, undefined]);
  const parishes = [fact("p1", "marriage", "Marriage", "TEST · Eliza", "1854", "St Mary, Broadwindsor, Dorset"), fact("p2", "marriage", "Marriage", "TEST · Eliza", "1854", "St Mary, Broadwindsor, Somerset")];
  assert.deepEqual(groupSources([src("p1"), src("p2")], parishes)[0].rows.map(row => row.duplicateOf), [undefined, undefined]);
});

test("placeholder places are not places, and record text is a snippet only for people confirmed deceased", () => {
  const unknown = [fact("u1", "marriage", "Marriage", "TEST · Eliza", "1854", "Unknown"), fact("u2", "marriage", "Marriage", "TEST · Eliza", "1854", "unknown")];
  assert.deepEqual(groupSources([src("u1"), src("u2")], unknown)[0].rows.map(row => row.duplicateOf), [undefined, undefined]);
  const textOnly = src("t1", "TEST · Letter", { citationText: "TEST · private words" });
  assert.equal(summarizeSource(textOnly, []).snippet, undefined);
  assert.equal(summarizeSource(textOnly, [], { showText: true }).snippet, "TEST · private words");
});

test("a rejected claim never becomes the source's headline", () => {
  const summary = summarizeSource(src("r1"), [{ ...fact("r1", "birth", "Birth", "TEST", "1831", "Bath"), status: "rejected" }]);
  assert.equal(sourceSummaryLine(summary), "");
});

test("a different fourth named person means a different record", () => {
  const named = (id: string, fourth: string) => [fact(id, "marriage", "Marriage", "TEST", "1854", "Broadwindsor, Dorset"), fact(id, "other", "Father", "TEST · A"), fact(id, "other", "Mother", "TEST · B"), fact(id, "other", "Witness", "TEST · C"), fact(id, "other", "Witness 2", fourth)];
  assert.deepEqual(groupSources([src("w1"), src("w2")], [...named("w1", "TEST · D"), ...named("w2", "TEST · E")])[0].rows.map(row => row.duplicateOf), [undefined, undefined]);
});

test("named people match whatever their case or spacing, in any order", () => {
  const witnesses = (id: string, a: string, b: string) => [fact(id, "marriage", "Marriage", "TEST", "1854", "Broadwindsor, Dorset"), fact(id, "other", "Witness", a), fact(id, "other", "Witness", b)];
  const rows = groupSources([src("c1"), src("c2")], [...witnesses("c1", "TEST · Alice", "TEST · bob"), ...witnesses("c2", "TEST · bob", "TEST ·  alice")])[0].rows;
  assert.deepEqual(rows.map(row => row.duplicateOf), [undefined, 0]);
});

import { projectSourceRows, sourceKind } from "../lib/vault/sourceSummary";
import { groupClaims } from "../lib/vault/claimGroups";

test("record type comes from the collection title without catching look-alike words", () => {
  assert.equal(sourceKind("England and Wales Census, 1851"), "Census");
  assert.equal(sourceKind("England, Dorset, Parish Registers, 1538-2001"), "Church");
  assert.equal(sourceKind("Utah, Salt Lake County Death Records, 1849-1949"), "Vital");
  assert.equal(sourceKind("Mormon Pioneer Overland Travel, 1847-1868"), "Immigration");
  assert.equal(sourceKind("Find a Grave Index"), "Headstone");
  assert.equal(sourceKind("Ancestral File"), "Tree");
  assert.equal(sourceKind("Township tax lists of Shields"), "Other");
});

test("claims group by life event, fold matching sources, and flag disagreeing years", () => {
  const claim = (id: string, sourceId: string, factType: string, label: string, value: string, date?: string, status = "candidate") => ({ _id: id, sourceId, factType, label, value, date, place: "Bettiscombe", status });
  const groups = groupClaims([
    claim("a", "s1", "birth", "Christening", "Eliza", "20 Nov 1825"), claim("b", "s2", "birth", "Christening", "Eliza", "20 Nov 1825"),
    claim("c", "s3", "birth", "Christening", "Eliza", "1826"), claim("d", "s1", "other", "Father", "John"), claim("e", "s1", "other", "Note", "x"),
  ]);
  assert.deepEqual(groups.map(group => group.id), ["birth", "family", "other"]);
  assert.equal(groups[0].assertions[0].sourceCount, 2);
  assert.equal(groups[0].conflict, true);
});

test("record-type hints win, and look-alike words do not pick a type", () => {
  assert.equal(sourceKind("Hargrave family papers"), "Other");
  assert.equal(sourceKind("Goodwill Industries records"), "Other");
  assert.equal(sourceKind("England, Wills and Probate"), "Vital");
  assert.equal(sourceKind("England, Dorset, Parish Registers", "census"), "Census");
});

test("claims keep non-Latin and accented names apart, and rejected claims never agree", () => {
  const claim = (id: string, sourceId: string, value: string, status = "candidate", date = "1825") => ({ _id: id, sourceId, factType: "birth", label: "Birth", value, date, place: "Bettiscombe", status });
  const [birth] = groupClaims([claim("a", "s1", "Søren"), claim("b", "s2", "Soren"), claim("c", "s3", "Иван"), claim("d", "s4", "Ольга"), claim("e", "s5", "Søren", "rejected"), claim("f", "s6", "Søren", "rejected", "1830")]);
  assert.equal(birth.assertions.filter(a => !a.rejected).length, 4);
  assert.equal(birth.assertions.filter(a => a.rejected).length, 2);
  assert.equal(birth.conflict, false);
  assert.equal(birth.explicitConflict, false);
});

test("the Sources projection sends display fields only and withholds record text for living people", () => {
  const entries = [{ source: { _id: "s1", title: DORSET, type: "record", recordDate: "1851", citationText: "PRIVATE_citation", contentPreview: "PRIVATE_preview", notes: "PRIVATE_note", vaultOwnerId: "PRIVATE_owner" }, citations: [{ page: "p1", extractedText: "", metadata: "PRIVATE_meta" }] }];
  const facts = [{ sourceId: "s1", factType: "birth", label: "Birth", value: "TEST", date: "1825", status: "rejected", originalText: "PRIVATE_original" }];
  const living = JSON.stringify(projectSourceRows(entries as never, facts as never, { living: true }));
  assert.doesNotMatch(living, /PRIVATE_/);
  const [row] = projectSourceRows(entries as never, facts as never, { living: false });
  assert.equal(row.summary.claimCount, 0);
  assert.equal(row.summary.sortYear, 1851);
  assert.match(row.summary.preview ?? row.summary.snippet ?? "", /PRIVATE_citation|PRIVATE_preview/);
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_(note|owner|meta|original)/);
});

test("hint spellings, stored types and second marriages read correctly; conflicts lead their group", () => {
  assert.equal(sourceKind("TEST · Baptisms of St Mary", "online_tree"), "Tree");
  assert.equal(sourceKind("TEST · Item 14", undefined, [], "church_record"), "Church");
  const claim = (id: string, sourceId: string, factType: string, date: string, status = "candidate") => ({ _id: id, sourceId, factType, label: factType, value: "TEST", date, status });
  const [marriage] = groupClaims([claim("a", "s1", "marriage", "1854"), claim("b", "s2", "marriage", "1871")]);
  assert.equal(marriage.conflict, false);
  const [birth] = groupClaims([claim("c", "s1", "birth", "1825"), claim("d", "s2", "birth", "1825"), claim("e", "s3", "birth", "1826", "conflict")]);
  assert.equal(birth.assertions[0].conflict, true);
});

test("compiled trees are trees", () => {
  assert.equal(sourceKind("TEST · Item 14", undefined, [], "compiled_tree"), "Tree");
});

test("the collapsed preview prefers the citation's extracted text over the stored content preview", () => {
  const [row] = projectSourceRows([{ source: { _id: "x1", title: "TEST · Will", type: "record", contentPreview: "TEST · stored preview" }, citations: [{ page: "p", extractedText: "TEST · extracted words" }] }] as never, [], { living: false });
  assert.equal(row.summary.snippet ?? row.summary.preview, "TEST · extracted words");
  assert.ok(!`${row.summary.snippet} ${row.summary.preview}`.includes("stored preview"));
  const [fallback] = projectSourceRows([{ source: { _id: "x2", title: "TEST · Will", type: "compiled_tree", contentPreview: "TEST · stored preview" }, citations: [{ page: "p" }] }] as never, [], { living: false });
  assert.equal(fallback.summary.snippet ?? fallback.summary.preview, "TEST · stored preview");
  assert.equal(fallback.type, "compiled_tree");
});

test("citation bodies stay off the page unless the person is confirmed deceased", () => {
  const entry = [{ source: { _id: "l1", title: "TEST · Letter", type: "record", contentPreview: "TEST · private preview" }, citations: [{ page: "p1", extractedText: "TEST · private words", editedText: "TEST · private summary" }, { page: "p2" }] }];
  for (const person of [{ living: true }, { living: false, livingStatusUnknown: true }, {}]) {
    const [row] = projectSourceRows(entry as never, [], person);
    assert.ok(!JSON.stringify(row).includes("private"), JSON.stringify(person));
    assert.deepEqual(row.citations, [{ page: "p1", withheld: true }, { page: "p2", withheld: undefined }]);
    assert.equal(row.summary.hasContent, true);
  }
  const [shown] = projectSourceRows(entry as never, [], { living: false });
  assert.equal(shown.citations[0].extractedText, "TEST · private words");
});

test("a bare record's snippet prefers the stored content preview over the citation line", () => {
  const [row] = projectSourceRows([{ source: { _id: "b1", title: "TEST · Item", type: "record", citationText: "TEST · citation line", contentPreview: "TEST · content preview" }, citations: [{ page: "p" }] }] as never, [], { living: false });
  assert.equal(row.summary.snippet, "TEST · content preview");
});
