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
