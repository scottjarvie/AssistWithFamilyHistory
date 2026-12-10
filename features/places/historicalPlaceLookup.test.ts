// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { HistoricalPlaceLookup, HistoricalPlaceResults } from "@/components/vault/HistoricalPlaceLookup";
import { PLACE_REFERENCE_SOURCES } from "@/lib/placeReference";

vi.mock("@/app/app/places/actions", () => ({ lookupHistoricalPlace: vi.fn() }));
import { lookupHistoricalPlace } from "@/app/app/places/actions";

test("renders a closed drawer trigger and does no lookup on render", () => {
  const html = renderToStaticMarkup(createElement(HistoricalPlaceLookup, { vaultOwnerId: "synthetic-owner" }));
  expect(html).toContain("Verify Historical Place");
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain("Current U.S. street address");
  expect(lookupHistoricalPlace).not.toHaveBeenCalled();
});

test("renders linked historical claims and a partial outage with both sources credited", () => {
  const html = renderToStaticMarkup(createElement(HistoricalPlaceResults, { result: {
    provenance: PLACE_REFERENCE_SOURCES,
    sources: [
      { source: "wikidata", status: "ok", cached: true, retrievedAt: 1, matches: [
        { id: "Q123", label: "Historical village", inception: { time: "+1607-00-00T00:00:00Z", precision: 9, calendar: "Q1985727" },
          jurisdictions: [{ id: "Q234", label: "Earlier county", end: { time: "+1810-03-00T00:00:00Z", precision: 10, calendar: "Q1985727" } }] },
      ] },
      { source: "census", status: "unavailable" },
    ],
  } }));
  expect(html).toContain("https://www.wikidata.org/wiki/Q123");
  expect(html).toContain("Earlier county");
  expect(html).toContain("1810-03");
  expect(html).toContain("Established 1607");
  expect(html).toContain("temporarily unavailable");
  expect(html).toContain("CC0");
  expect(html).toContain("U.S. Public Domain");
});
