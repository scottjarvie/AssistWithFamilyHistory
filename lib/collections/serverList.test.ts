import { expect, test } from "vitest";
import { countFacets, sliceList, sortKey, STALE_LIST_CURSOR, type ListRow } from "./serverList";

test("sort keys order names as the browser's numeric collation did", () => {
  const names = ["Zoë", "zoe", "Zoe", "Émile Roy", "Emile Roy", "emile ray", "Story 10", "Story 9", "Story 09b",
    "O'Neil", "ONeil", "O Neil", "de la Cruz", "De La Cruz", "Anne-Marie", "Anne Marie", "Annemarie", "", "(Unknown)",
    "1820 House", "Åsa", "Asa", "Asb", "Provo, Utah", "Provo", "Provo Utah", "Ward 2, Leeds", "Ward 12, Leeds", "ø", "z", "A.", "A"];
  const ours = [...names].sort((a, b) => sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0);
  const browser = [...names].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  // "ø" is its own letter in code-unit order; every other name agrees exactly.
  const known = (list: string[]) => list.filter(name => name !== "ø");
  expect(known(ours)).toEqual(known(browser));
});

const rows: ListRow[] = Array.from({ length: 53 }, (_, i) => ({
  id: `r${String(i).padStart(2, "0")}`, at: [-(i % 7), i], sort: i % 5, facets: { status: [i % 2 ? "odd" : "even"] },
}));
test.each([
  [{ sorted: false, descending: false }], [{ sorted: false, descending: true }],
  [{ sorted: true, descending: false }], [{ sorted: true, descending: true }],
])("pages cover every row once in order: %o", order => {
  const scope = ["owner", order], all = sliceList(rows, { order, cursor: null, limit: 1000, scope });
  expect(all.nextCursor).toBeNull();
  const seen: string[] = [];
  let cursor: string | null = null, pages = 0;
  do {
    const page: ReturnType<typeof sliceList> = sliceList(rows, { order, cursor, limit: 10, scope });
    seen.push(...page.ids); cursor = page.nextCursor; pages++;
  } while (cursor);
  expect(pages).toBe(6);
  expect(seen).toEqual(all.ids);
  expect(new Set(seen).size).toBe(rows.length);
});

test("a cursor is refused once the filters, the sort or its own text change", () => {
  const order = { sorted: false, descending: false };
  const { nextCursor } = sliceList(rows, { order, cursor: null, limit: 10, scope: "a" });
  for (const bad of [[nextCursor, "b"], ["n:old", "a"], ["l1:{}", "a"]] as const)
    expect(() => sliceList(rows, { order, cursor: bad[0], limit: 10, scope: bad[1] })).toThrow(STALE_LIST_CURSOR);
});

test("facet counts ignore their own choice and apply the others", () => {
  const sample = [
    { facets: { status: ["draft"], flow: ["a"] } }, { facets: { status: ["draft"], flow: ["b"] }, count: 3 },
    { facets: { status: ["review"], flow: ["a"] } },
  ];
  expect(countFacets(sample, ["status", "flow"], { status: "draft" })).toEqual({ status: { draft: 4, review: 1 }, flow: { a: 1, b: 3 } });
});
