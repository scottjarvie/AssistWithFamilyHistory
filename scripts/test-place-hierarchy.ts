import assert from "node:assert/strict";
import test from "node:test";
import { countryGroup, groupOrder, leadingCountries, NO_COUNTRY, NO_REGION, placeHierarchy, regionGroup } from "../lib/vault/placeHierarchy";

test("a full place name splits into the place, what it sits within, its region and country", () => {
  assert.deepEqual(placeHierarchy("TEST · Bettiscombe,  Dorset , England"), { locality: "TEST · Bettiscombe", within: ["Dorset", "England"], region: "Dorset", country: "England" });
  assert.deepEqual(placeHierarchy("TEST · Mill Farm"), { locality: "TEST · Mill Farm", within: [] });
  assert.deepEqual(placeHierarchy(" , ", "TEST · Unnamed"), { locality: "TEST · Unnamed", within: [] });
});

test("country groups: a country groups under itself; an unplaced name has none", () => {
  assert.equal(countryGroup("TEST · Iowa City, Iowa, United States", "city"), "United States");
  assert.equal(countryGroup("England", "country"), "England");
  assert.equal(countryGroup("TEST · Mill Farm", "farm"), NO_COUNTRY);
});

test("region groups keep their country and only region-type places stand as their own region", () => {
  assert.equal(regionGroup("TEST · Bettiscombe, Dorset, England", "village"), "Dorset, England");
  assert.equal(regionGroup("Dorset, England", "county"), "Dorset, England");
  assert.equal(regionGroup("TEST · London, England", "city"), NO_REGION);
  assert.equal(regionGroup("Georgia, United States", "state"), "Georgia, United States");
  assert.equal(regionGroup("England", "country"), NO_REGION);
});

test("groups sort alphabetically with the not-given bucket last", () => {
  assert.deepEqual([NO_COUNTRY, "Wales", "england", "Scotland"].sort(groupOrder(NO_COUNTRY)), ["england", "Scotland", "Wales", NO_COUNTRY]);
});

test("leading countries come from the loaded places, most places first", () => {
  const places = [
    { name: "TEST · A, Dorset, England", kind: "town" }, { name: "TEST · B, Iowa, United States", kind: "town" },
    { name: "TEST · C, Kent, England", kind: "town" }, { name: "TEST · Mill Farm", kind: "farm" },
  ];
  assert.deepEqual(leadingCountries(places), ["England", "United States"]);
  assert.deepEqual(leadingCountries(places, 1), ["England"]);
});
