import assert from "node:assert/strict";
import test from "node:test";
import { ageAt, eventSortKey, eventSourceCounts, migrationPath, placeRoleGroups } from "../lib/vault/lifePlaces";

const events = [
  { _id: "e0", type: "christening", date: { original: "20 Nov 1825" }, place: { original: "Bettiscombe, Dorset, England", placeId: "pl1" } },
  { _id: "e1", type: "census", date: { year: 1841 }, place: { original: "Bettiscombe, Dorset, England", placeId: "pl1" } },
  { _id: "e2", type: "immigration", date: { year: 1856 }, place: { original: "Iowa City, Iowa, United States" } },
  { _id: "e3", type: "death", date: { year: 1909 }, place: { original: "Salt Lake City, Salt Lake, Utah", placeId: "pl2" } },
];
const places = [{ _id: "pl1", fullName: "Bettiscombe, Dorset, England" }, { _id: "pl2", fullName: "Salt Lake City, Utah" }, { _id: "pl3", fullName: "Dorset, England" }];

test("ages are exact only from full dates, otherwise approximate", () => {
  assert.deepEqual(ageAt({ original: "20 Nov 1825" }, { original: "6 Aug 1854" }), { age: 28, exact: true });
  assert.deepEqual(ageAt({ year: 1825 }, { year: 1854 }), { age: 29, exact: false });
  assert.deepEqual(ageAt({ original: "abt 20 Nov 1825" }, { original: "6 Aug 1854" }), { age: 29, exact: false });
  assert.equal(ageAt({ year: 1823 }, { year: 1700 }), undefined);
});

test("matching sources need the same kind, year and town, and never count rejected claims", () => {
  assert.deepEqual(eventSourceCounts(events, [
    { sourceId: "s1", factType: "birth", date: "20 Nov 1825", place: "Bettiscombe, Dorset" }, { sourceId: "s2", factType: "birth", date: "1825" },
    { sourceId: "s4", factType: "birth", date: "1825", place: "Marshwood, Dorset" }, { sourceId: "s5", factType: "birth", date: "1825", status: "rejected" },
    { sourceId: "s3", factType: "census_residence", date: "1851" }, { sourceId: "s6", factType: "birth", date: "Nov 1825", place: "Bettiscombe, Dorset, England" },
    { sourceId: "s7", factType: "birth", date: "Mar 1825", place: "Bettiscombe, Dorset" },
  ]), { e0: 2 });
  const springfield = [{ _id: "m", type: "marriage", date: { original: "July 1850" }, place: { original: "Springfield, Massachusetts" } }];
  assert.deepEqual(eventSourceCounts(springfield, [{ sourceId: "x", factType: "marriage", date: "1850", place: "Springfield, Illinois" }]), {});
});

test("approximate dates never give an exact age, and same-year events sort by month", async () => {
  assert.equal(ageAt({ original: "20 Nov 1825" }, { original: "6 Aug 1854", approximate: true })?.exact, false);
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { LifeTimeline } = await import("../components/viz/LifeTimeline");
  const html = renderToStaticMarkup(createElement(LifeTimeline, { events: [
    { _id: "d", type: "residence", customType: "TEST-december", date: { original: "Dec 1850" } }, { _id: "j", type: "residence", customType: "TEST-january", date: { year: 1850, original: "Jan 1850" } },
  ] }));
  assert.ok(html.indexOf("TEST-january") < html.indexOf("TEST-december"));
});

test("places group by role, keep unlinked record text, and trace a life path", () => {
  const groups = placeRoleGroups(events, places);
  assert.deepEqual(groups.map(group => group.id), ["birth", "residence", "migration", "death", "other"]);
  const adopted = placeRoleGroups([...events, { _id: "e9", type: "adoption", date: { year: 1830 }, place: { original: "Lyme Regis, Dorset" } }], places);
  assert.equal(adopted.find(group => group.id === "events")?.places[0].label, "Lyme Regis, Dorset");
  assert.equal(groups[2].places[0].linked, false);
  assert.equal(groups.at(-1)!.places[0].label, "Dorset, England");
  assert.deepEqual(migrationPath(events).map(stop => stop.place), ["Bettiscombe, Dorset", "Iowa City, Iowa", "Salt Lake City, Salt Lake"]);
});

test("text-only dates sit in life order on the timeline", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { LifeTimeline } = await import("../components/viz/LifeTimeline");
  const html = renderToStaticMarkup(createElement(LifeTimeline, { events: [
    { _id: "a", type: "death", date: { year: 1909 } }, { _id: "b", type: "marriage", date: { original: "6 Aug 1854" } }, { _id: "c", type: "census", date: { year: 1841 } },
  ], birth: { original: "20 Nov 1825" } }));
  assert.ok(html.indexOf("1841") < html.indexOf("1854") && html.indexOf("1854") < html.indexOf("1909"));
  assert.match(html, /Age 28/);
  assert.match(html, /About 84/);
});

test("stored and ISO months count, aliases are searchable, and the life path follows months", () => {
  const feb = [{ _id: "f", type: "marriage", date: { year: 1850, month: 2, original: "1850-02-18" }, place: { original: "Leeds, Yorkshire" } }];
  assert.deepEqual(eventSourceCounts(feb, [{ sourceId: "j", factType: "marriage", date: "Jan 1850", place: "Leeds, Yorkshire" }]), {});
  const groups = placeRoleGroups([{ _id: "b", type: "birth", date: { year: 1850 }, place: { placeId: "leeds" } }], [{ _id: "leeds", fullName: "Leeds, Yorkshire", alternateNames: ["Leodis"] }]);
  assert.ok(groups[0].places[0].names.includes("Leodis"));
  const path = migrationPath([{ _id: "a", type: "residence", date: { year: 1850, original: "Feb 1850" }, place: { original: "Leeds, Yorkshire" } }, { _id: "b", type: "residence", date: { year: 1850, original: "Jan 1850" }, place: { original: "London, Middlesex" } }]);
  assert.deepEqual(path.map(stop => stop.place), ["London, Middlesex", "Leeds, Yorkshire"]);
});

test("events order by a stored day and by numeric month/day/year dates", () => {
  assert.ok(eventSortKey({ year: 1850, month: 2, day: 3 }) < eventSortKey({ year: 1850, month: 2, day: 18 }));
  assert.ok(eventSortKey({ original: "02/03/1850" }) < eventSortKey({ original: "02/18/1850" }));
  assert.ok(eventSortKey({ original: "12/01/1849" }) < eventSortKey({ original: "01/05/1850" }));
});

test("written dates order by day, and a source on another day of the month does not match", () => {
  assert.ok(eventSortKey({ original: "February 3, 1850" }) < eventSortKey({ original: "February 18, 1850" }));
  assert.equal(eventSortKey({ original: "Feb 1850" }), eventSortKey({ year: 1850, month: 2 }));
  const wedding = [{ _id: "w", type: "marriage", date: { original: "February 3, 1850" }, place: { original: "TEST · Leeds, Yorkshire, England" } }];
  assert.deepEqual(eventSourceCounts(wedding, [{ sourceId: "a", factType: "marriage", date: "18 Feb 1850", place: "TEST · Leeds, Yorkshire" }]), {});
  assert.deepEqual(eventSourceCounts(wedding, [{ sourceId: "b", factType: "marriage", date: "3 Feb 1850", place: "TEST · Leeds, Yorkshire" }, { sourceId: "c", factType: "marriage", date: "Feb 1850", place: "TEST · Leeds, Yorkshire" }]), { w: 2 });
});

test("a ranged or approximate source date still matches an event inside its month", () => {
  const wedding = [{ _id: "w", type: "marriage", date: { original: "18 Feb 1850" }, place: { original: "TEST · Leeds, Yorkshire, England" } }];
  assert.deepEqual(eventSourceCounts(wedding, [
    { sourceId: "r", factType: "marriage", date: "Between February 1 and February 28, 1850", place: "TEST · Leeds, Yorkshire" },
    { sourceId: "a", factType: "marriage", date: "abt 3 Feb 1850", place: "TEST · Leeds, Yorkshire" },
  ]), { w: 2 });
});
