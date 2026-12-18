import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lifespanLabel, qualifiedYear } from "../lib/vault/lifespan";

test("an exact year stays an exact year", () => {
  assert.equal(qualifiedYear("1888"), "1888");
  assert.equal(qualifiedYear("12 March 1888"), "1888");
  assert.equal(qualifiedYear("3 Dec 1852"), "1852", "the c in Dec is not a circa");
  assert.equal(qualifiedYear("1750/51"), "1750", "dual dating is one date");
  assert.equal(qualifiedYear("12 Mar 985"), "985");
});

test("genealogy date qualifiers are kept, in plain words", () => {
  assert.equal(qualifiedYear("ABT 1888"), "about 1888");
  assert.equal(qualifiedYear("abt. 1888"), "about 1888");
  assert.equal(qualifiedYear("About 12 Mar 1888"), "about 1888");
  assert.equal(qualifiedYear("circa 1888"), "about 1888");
  assert.equal(qualifiedYear("ca. 1888"), "about 1888");
  assert.equal(qualifiedYear("c. 1888"), "about 1888");
  assert.equal(qualifiedYear("c1888"), "about 1888");
  assert.equal(qualifiedYear("~1888"), "about 1888");
  assert.equal(qualifiedYear("EST 1850"), "estimated 1850");
  assert.equal(qualifiedYear("CAL 1850"), "calculated 1850");
  assert.equal(qualifiedYear("BEF 1900"), "before 1900");
  assert.equal(qualifiedYear("Before 4 Jul 1900"), "before 1900");
  assert.equal(qualifiedYear("AFT 1850"), "after 1850");
});

test("ranges keep both ends", () => {
  assert.equal(qualifiedYear("BET 1880 AND 1885"), "between 1880 and 1885");
  assert.equal(qualifiedYear("between 1 Jan 1880 and 31 Dec 1885"), "between 1880 and 1885");
  assert.equal(qualifiedYear("BET 1 JAN 1880 AND 31 DEC 1880"), "1880", "a range inside one year is that year");
  assert.equal(qualifiedYear("1880-1885"), "between 1880 and 1885");
  assert.equal(qualifiedYear("1880–1885"), "between 1880 and 1885");
  assert.equal(qualifiedYear("FROM 1880 TO 1890"), "from 1880 to 1890");
  assert.equal(qualifiedYear("1880 to 1890"), "from 1880 to 1890");
  assert.equal(qualifiedYear("FROM 1880"), "from 1880");
  assert.equal(qualifiedYear("TO 1890"), "to 1890");
});

test("a date with no year is unknown, never invented", () => {
  for (const value of [undefined, null, "", "Unknown", "deceased", "12 March"]) assert.equal(qualifiedYear(value), undefined);
});

test("the lifespan line never presents an estimate as an exact year", () => {
  assert.equal(lifespanLabel("1852", "1921"), "1852–1921");
  assert.equal(lifespanLabel("12 Mar 1852", undefined), "1852–?");
  assert.equal(lifespanLabel("12 Mar 1852", undefined, false), "1852 · deceased, date unknown");
  assert.equal(lifespanLabel(undefined, undefined, false), "Deceased, date unknown");
  assert.equal(lifespanLabel(undefined, undefined, false, true), "?–?");
  assert.equal(lifespanLabel(undefined, "1921"), "?–1921");
  assert.equal(lifespanLabel(undefined, undefined, true, true), "?–?");
  assert.equal(lifespanLabel("1950", undefined, true, true), "1950–?");
  assert.equal(lifespanLabel("1950", undefined, true), "1950–living");
  assert.equal(lifespanLabel("ABT 1888", "1921"), "about 1888 – 1921");
  assert.equal(lifespanLabel("ABT 1888", "BEF 1950"), "about 1888 – before 1950");
  assert.equal(lifespanLabel("BET 1880 AND 1885", "AFT 1940"), "between 1880 and 1885 – after 1940");
  assert.equal(lifespanLabel("ABT 1950", undefined, true), "about 1950 – living");
});

test("the dossier header uses the qualifier-preserving lifespan with tabular numerals", () => {
  const header = readFileSync("components/vault/PersonHeader.tsx", "utf8");
  assert.match(header, /const birth = person\.birth\?\.date\?\.original[^;]*;\s*const death = person\.death\?\.date\?\.original[^;]*;/);
  assert.match(header, /lifespanLabel\(birth, death, person\.living, person\.livingStatusUnknown\)/);
  assert.match(header, /<p className="figure [^"]*">\{statusLine\.map/);
  assert.doesNotMatch(header, /function lifespan\(/);
});
