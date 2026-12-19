import { describe, expect, test } from "vitest";
import { memoryCardDetails, readableTimestamp } from "./memoryCardDetails";

const HEX = "ec4d82306b215b3b99f3baa3c30edb252f2765b7638998a1def8b4a66bde5784";

describe("memory card details", () => {
  test("splits a FamilySearch memory sentence into facts and an on-demand technical trail", () => {
    const details = memoryCardDetails(
      `FamilySearch Memory https://www.familysearch.org/en/memories/memory/214917081 attached to 2CMM-MGM (fs/memories/2CMM-MGM.jsonl n=18, document). Contributor: aknight1. Date: 19 October 1904. Place: Ogden, Weber, Utah, United States. FS description: The Morning Examiner. Original upload filename: The_Morning_Examiner_1904_10_19_3.pdf. sha256 ${HEX}.`,
    );
    expect(details.facts).toEqual([
      { label: "Contributor", value: "aknight1" },
      { label: "Date", value: "19 October 1904" },
      { label: "Place", value: "Ogden, Weber, Utah, United States" },
    ]);
    expect(details.text).toBe("The Morning Examiner");
    expect(details.technical).toEqual([
      { label: "Source link", value: "https://www.familysearch.org/en/memories/memory/214917081" },
      { label: "Imported from", value: "2CMM-MGM (fs/memories/2CMM-MGM.jsonl n=18, document)" },
      { label: "Original filename", value: "The_Morning_Examiner_1904_10_19_3.pdf" },
      { label: "Checksum (SHA-256)", value: HEX },
    ]);
  });

  test("says unknown instead of None and drops an empty description", () => {
    const details = memoryCardDetails(
      `FamilySearch Memory https://x.test/1 attached to A. Contributor: a. Date: No date. Place: None. FS description: None. Original upload filename: a.jpg. sha256 ${HEX}.`,
    );
    expect(details.facts.map((f) => f.value)).toEqual(["a", "unknown", "unknown"]);
    expect(details.text).toBeUndefined();
  });

  test("keeps free text with repeated or stray labels verbatim", () => {
    const repeated = "Date: 1904. Date: 1906. Place: Ogden.";
    expect(memoryCardDetails(repeated)).toEqual({ facts: [], text: repeated, technical: [] });
    const embedded = `FamilySearch Memory https://x.test/1 attached to A. Contributor: a. Date: 1904. Place: Ogden. FS description: Moved on. Place: Provo. Original upload filename: a.jpg. sha256 ${HEX}.`;
    expect(memoryCardDetails(embedded)).toEqual({ facts: [], text: embedded, technical: [] });
    const notImport = `Notes. Contributor: a. Date: 1904. Place: Ogden. FS description: x. Original upload filename: a.jpg. sha256 ${HEX}.`;
    expect(memoryCardDetails(notImport).text).toBe(notImport);
  });

  test("keeps ordinary descriptions as written", () => {
    expect(memoryCardDetails("Grandma at the farm, 1952.")).toEqual({ facts: [], text: "Grandma at the farm, 1952.", technical: [] });
    expect(memoryCardDetails(undefined)).toEqual({ facts: [], technical: [] });
  });

  test("formats upload times for people", () => {
    expect(readableTimestamp("2026-12-10T07:04:36.013Z")).toBe("10 Dec 2026, 07:04 UTC");
    expect(readableTimestamp("sometime")).toBe("sometime");
  });
});
