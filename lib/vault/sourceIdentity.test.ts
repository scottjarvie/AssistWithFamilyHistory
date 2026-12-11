import { expect, test } from "vitest";
import { extractSourceArkKey, normalizeSourceUrl } from "./sourceIdentity";

test("normalizes FamilySearch URLs and preserves meaningful record parameters", () => {
  expect(normalizeSourceUrl(" HTTPS://WWW.FAMILYSEARCH.ORG:443/records/?utm_source=feed&memorialId=42&Lang=en&id=abc&gclid=ignored#image "))
    .toBe("https://familysearch.org/records?id=abc&memorialId=42");
  expect(normalizeSourceUrl("http://EXAMPLE.test:80/")).toBe("http://example.test/");
  expect(normalizeSourceUrl("https://www.example.test:8443/path/?locale=en")).toBe("https://www.example.test:8443/path");
  expect(normalizeSourceUrl("file:///etc/example")).toBeUndefined();
  expect(normalizeSourceUrl("not a URL")).toBeUndefined();
});

test("extracts a canonical ARK from URLs, identifiers, and external IDs", () => {
  const expected = "ark:/61903/1:1:61ng-klgz";
  for (const input of [
    { url: "https://www.familysearch.org/ARK:/61903/1:1:61NG-KLGZ?lang=en" },
    { fsId: "ark:/61903/1:1:61ng-klgz" },
    { importKey: "capture:ark%3A%2F61903%2F1%3A1%3A61NG-KLGZ" },
    { externalIds: [{ system: "FamilySearch", value: "ark:/61903/1:1:61ng-klgz" }] },
  ]) expect(extractSourceArkKey(input)).toBe(expected);
  expect(extractSourceArkKey({ fsId: "KWCJ-4XD" })).toBeUndefined();
});
