import assert from "node:assert/strict";
import test from "node:test";
import { decodeGedcom, parseGedcom, planGedcomImport } from "../lib/import/gedcom";
import type { TreeImportBatch } from "../lib/mcp/treeImport";

const gedcom = (body: string, version = "5.5.1") => `0 HEAD\n1 GEDC\n2 VERS ${version}\n1 CHAR UTF-8\n${body}\n0 TRLR\n`;
const fileKey = "invented-file";
function rows(text: string) {
  const plan = planGedcomImport(text, fileKey);
  const batches: Partial<TreeImportBatch>[] = [...plan.batches()];
  return {
    ...plan, people: batches.flatMap(batch => batch.people ?? []),
    relationships: batches.flatMap(batch => batch.relationships ?? []),
    events: batches.flatMap(batch => batch.events ?? []),
    sources: batches.flatMap(batch => batch.sources ?? []),
  };
}

test("GEDCOM 5.5.1 preserves name variants, continuations and irregular places and dates", () => {
  const text = gedcom(`0 @P1@ INDI
1 NAME Rozália /Kováč/
2 GIVN Rozália
1 NAME Rose /Kovach/
2 TYPE aka
1 BIRT
2 DATE ABT 1842
2 PLAC Régi hely, Magyarország
1 NOTE First
2 CONC  phrase
2 CONT Second
2 CONT
2 CONT Last @@ home`);
  const data = rows("\uFEFF" + text.replaceAll("\n", "\r\n"));
  assert.equal(data.version, "5.5.1");
  assert.deepEqual(data.people[0].name, { given: "Rozália", surname: "Kováč" });
  assert.equal(data.people[0].alternateNames?.[0].surname, "Kovach");
  assert.equal(data.people[0].notes, "First phrase\nSecond\n\nLast @ home");
  assert.deepEqual(data.people[0].birth, { date: "ABT 1842", place: "Régi hely, Magyarország" });
  assert.equal(data.people[0].living, undefined);
  assert.equal(data.events[0].type, "birth");
});

test("GEDCOM 7 parses a shared note, explicit death, adoption, shared marriage and source citations", () => {
  const text = gedcom(`0 @P1@ INDI
1 NAME A /Person/
1 DEAT Y
1 SNOTE @N1@
0 @P2@ INDI
1 NAME B /Person/
1 DEAT N
0 @P3@ INDI
1 NAME C /Person/
1 FAMC @F1@
2 PEDI ADOPTED
0 @N1@ SNOTE Private letter
1 CONT second line
0 @F1@ FAM
1 HUSB @P1@
1 WIFE @P2@
1 CHIL @P3@
1 CHIL @MISSING@
1 MARR
2 DATE
3 PHRASE After harvest
2 PLAC Sample Town
2 SOUR @S1@
3 PAGE Entry 4
3 DATA
4 TEXT Recorded verbatim
5 CONT é — exact.
0 @S1@ SOUR
1 TITL Parish ledger
1 AUTH Parish clerk`, "7.0.1");
  const data = rows(text);
  assert.deepEqual(data.people.map(person => person.living), [false, undefined, undefined]);
  assert.equal(data.people[0].notes, "Private letter\nsecond line");
  assert.equal(data.ignoredReferences, 1);
  assert.deepEqual(data.relationships.map(row => row.childRelationType), [undefined, "Adopted", "Adopted"]);
  const marriages = data.events.filter(row => row.type === "marriage");
  assert.equal(marriages.length, 2);
  assert.equal(marriages[0].importKey, marriages[1].importKey);
  assert.equal(marriages[0].date, "After harvest");
  assert.equal(data.sources[0].citations?.length, 2);
  assert.equal(data.sources[0].citations?.[1].eventImportKey, marriages[0].importKey);
  assert.equal(data.sources[0].sourceContents?.length, 1);
  assert.equal(data.sources[0].sourceContents?.[0].text, "Recorded verbatim\né — exact.");
});

test("GEDCOM keys stay stable within a file and separate source/event identities between files", () => {
  const text = gedcom(`0 @I@ INDI
1 NAME Person
1 FAMS @F@
1 RESI
2 DATE FROM 1900 TO 1910
1 SOUR An inline source
0 @J@ INDI
1 NAME Another
1 FAMS @F@
0 @F@ FAM`);
  assert.deepEqual([...planGedcomImport(text, fileKey).batches()], [...planGedcomImport(text, fileKey).batches()]);
  const second = [...planGedcomImport(text, "other-file").batches()] as Partial<TreeImportBatch>[];
  assert.notEqual(second.find(row => row.events)?.events?.[0].importKey, rows(text).events[0].importKey);
  assert.notEqual(second.find(row => row.sources)?.sources?.[0].importKey, rows(text).sources[0].importKey);
  assert.equal(rows(text).relationships[0].type, "Couple");
});

test("supports UTF-16 BOM and rejects malformed records, unsupported versions and invalid UTF-8", () => {
  const text = gedcom("0 @I@ INDI\n1 NAME Zoë");
  assert.equal(decodeGedcom(Buffer.concat([Buffer.from([255, 254]), Buffer.from(text, "utf16le")])), text);
  assert.throws(() => decodeGedcom(Uint8Array.of(195, 40)), /UTF-8/);
  const legacy = text.replace("UTF-8", "ANSEL").replace("Zoë", "Zo~e");
  const bytes = Buffer.from(legacy, "ascii");
  bytes[legacy.indexOf("~")] = 0xe8;
  assert.equal(rows(decodeGedcom(bytes)).people[0].name.given, "Zoë");
  assert.throws(() => parseGedcom(gedcom("0 @I@ INDI", "5.5")), /5\.5\.1 or 7\.0/);
  assert.throws(() => parseGedcom(gedcom("0 @I@ INDI\n3 NAME A")), /Invalid GEDCOM level/);
  assert.throws(() => parseGedcom(gedcom("0 @I@ INDI\n0 @I@ INDI")), /Duplicate GEDCOM identifier/);
  assert.throws(() => parseGedcom(text.replace("0 TRLR", "")), /TRLR trailer/);
});

test("accepts GEDCOM 5.5.1 leading whitespace and lowercase/mixed-case custom tags", () => {
  const text = gedcom(`  0 @P1@ INDI
    1 Name Ada /Byron/
    2 _Uid abc-123
    1 BIRT
      2 Date ABT 1815`);
  const data = rows(text);
  assert.deepEqual(data.people[0].name, { given: "Ada", surname: "Byron" });
  assert.equal(data.people[0].birth?.date, "ABT 1815");
});

test("caps family spouses and children to prevent quadratic relationship blow-up", () => {
  const parts: string[] = [];
  for (let i = 1; i <= 500; i++) parts.push(`0 @I${i}@ INDI\n1 NAME P${i} /Test/`);
  const famLines = ["0 @F1@ FAM"];
  for (let i = 1; i <= 250; i++) famLines.push(`1 HUSB @I${i}@`);
  for (let i = 251; i <= 500; i++) famLines.push(`1 CHIL @I${i}@`);
  parts.push(famLines.join("\n"));
  const data = rows(gedcom(parts.join("\n")));
  // 1 HUSB kept (249 extra HUSB ignored) + 100 CHIL kept (150 extra CHIL ignored) = 100 ParentChild links.
  assert.equal(data.relationships.length, 100);
  assert.equal(data.ignoredReferences, 249 + 150);
});

test("rejects GEDCOM plans exceeding the 20,000-row ceiling", () => {
  const parts: string[] = [];
  for (let i = 1; i <= 10_005; i++) {
    parts.push(`0 @I${i}@ INDI\n1 NAME Person${i} /RowCap/\n1 BIRT\n2 DATE 1850`);
  }
  assert.throws(() => planGedcomImport(gedcom(parts.join("\n")), fileKey), /20,000-row import limit/);
});

test("streams a realistic near-3 MiB GEDCOM within row bounds without materializing all chunks", () => {
  const parts: string[] = [];
  const padding = "Archival transcription note ".repeat(20);
  for (let i = 1; i <= 4_500; i++) {
    parts.push(`0 @I${i}@ INDI\n1 NAME Ancestor${i} /LargeFile/\n1 BIRT\n2 DATE 1850\n1 NOTE ${padding}`);
  }
  const text = gedcom(parts.join("\n"));
  const byteLen = Buffer.byteLength(text, "utf8");
  assert.ok(byteLen > 2.5 * 1024 * 1024 && byteLen < 3 * 1024 * 1024, `expected 2.5-3 MiB fixture, got ${byteLen}`);
  const plan = planGedcomImport(text, fileKey);
  let batchCount = 0;
  let personCount = 0;
  for (const batch of plan.batches()) {
    batchCount++;
    personCount += batch.people?.length ?? 0;
  }
  assert.equal(personCount, 4_500);
  assert.ok(batchCount > 100);
});
