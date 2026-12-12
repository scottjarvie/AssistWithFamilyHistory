import { describe, expect, test } from "vitest";
import { countFacets, finishList, openList, scanList, sliceList, sortKey, STALE_LIST_CURSOR, type ListRow } from "./serverList";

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
  const scope = ["owner", order], all = sliceList(rows, { order, from: openList(null, scope), limit: 1000, scope });
  expect(all.nextCursor).toBeNull();
  const seen: string[] = [];
  let cursor: string | null = null, pages = 0;
  do {
    const page: ReturnType<typeof sliceList> = sliceList(rows, { order, from: openList(cursor, scope), limit: 10, scope });
    seen.push(...page.ids); cursor = page.nextCursor; pages++;
  } while (cursor);
  expect(pages).toBe(6);
  expect(seen).toEqual(all.ids);
  expect(new Set(seen).size).toBe(rows.length);
});

test("a cursor is refused once the filters, the sort or its own text change", () => {
  const order = { sorted: false, descending: false };
  const { nextCursor } = sliceList(rows, { order, from: openList(null, "a"), limit: 10, scope: "a" });
  for (const bad of [[nextCursor, "b"], ["n:old", "a"], ["l1:{}", "a"], [nextCursor!.replace(",null,0,0,", ",null,-1,0,"), "a"]] as const)
    expect(() => openList(bad[0], bad[1])).toThrow(STALE_LIST_CURSOR);
});

describe("a collection larger than one request", () => {
  const stored = Array.from({ length: 95 }, (_, i): ListRow => ({ id: `r${String(i).padStart(2, "0")}`, at: [i], sort: i % 4, facets: { kind: [i % 10 === 9 ? "rare" : "common"] } }));
  const cap = 30;
  /** Pages of 10 stored rows, at most 30 rows a request. */
  async function read(cursor: string | null, kind?: string, sorted = false, matches: (row: ListRow) => boolean = () => true) {
    const scope = ["owner", kind, sorted], from = openList(cursor, scope);
    const scan = await scanList(async next => {
      const start = Number(next ?? 0), rows = stored.slice(start, start + 10);
      return { rows, scanned: rows.length, continueCursor: String(start + 10), isDone: start + 10 >= stored.length };
    }, from.window.start, scanned => scanned >= cap);
    return finishList(scan.pages.flatMap(page => page.rows).filter(matches), { from, scan, scope, limit: 8, order: { sorted, descending: false }, facetKeys: ["kind"], selected: { kind } });
  }
  async function readAll(...options: [kind?: string, sorted?: boolean, matches?: (row: ListRow) => boolean]) {
    const pages = [await read(null, ...options)];
    while (pages.at(-1)!.nextCursor) pages.push(await read(pages.at(-1)!.nextCursor, ...options));
    return { pages, ids: pages.flatMap(page => page.ids) };
  }
  test("every record is reached once, and no part claims to be the whole list", async () => {
    const { pages, ids } = await readAll();
    expect(ids).toEqual(stored.map(row => row.id)); // The stored order holds across parts.
    expect(pages.every(page => !page.totalIsExact && page.incomplete === "limit")).toBe(true);
    const totals = pages.map(page => page.total);
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    expect([totals[0], totals.at(-1)]).toEqual([30, 95]);
  });
  test("a sort reaches every record and says its order is not final", async () => {
    const { pages, ids } = await readAll(undefined, true);
    expect([...ids].sort()).toEqual(stored.map(row => row.id));
    expect(ids).not.toEqual([...stored].sort((a, b) => Number(a.sort) - Number(b.sort) || (a.id < b.id ? -1 : 1)).map(row => row.id));
    expect(pages.every(page => page.incomplete === "limit")).toBe(true);
  });
  test("a match past the first part is still found, after an empty page that says so", async () => {
    const { pages, ids } = await readAll(undefined, false, row => row.id === "r94");
    expect(pages[0]).toMatchObject({ ids: [], total: 0, totalIsExact: false, incomplete: "limit", nextCursor: expect.any(String) });
    expect(ids).toEqual(["r94"]);
    const none = await readAll(undefined, false, () => false);
    expect(none.pages.at(-1)).toMatchObject({ ids: [], total: 0, nextCursor: null });
  });
  test("a collection that ends exactly at the limit is whole", async () => {
    const scan = await scanList(async () => ({ scanned: cap, continueCursor: "end", isDone: true }), null, scanned => scanned >= cap);
    expect(finishList(stored.slice(0, cap), { from: openList(null, 1), scan, scope: 1, limit: 50, order: { sorted: false, descending: false }, facetKeys: [], selected: {} }))
      .toMatchObject({ total: cap, totalIsExact: true, nextCursor: null });
  });
});

test("facet counts ignore their own choice and apply the others", () => {
  const sample = [
    { facets: { status: ["draft"], flow: ["a"] } }, { facets: { status: ["draft"], flow: ["b"] }, count: 3 },
    { facets: { status: ["review"], flow: ["a"] } },
  ];
  expect(countFacets(sample, ["status", "flow"], { status: "draft" })).toEqual({ status: { draft: 4, review: 1 }, flow: { a: 1, b: 3 } });
});
