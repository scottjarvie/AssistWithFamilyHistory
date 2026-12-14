import { describe, expect, it } from "vitest";
import { pageOfRows } from "./pageRows";

const rows = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

describe("pageOfRows", () => {
  it("shows every loaded row on exactly one page", () => {
    const pages = [1, 2, 3].map(page => pageOfRows(rows(60), { page, size: 25 }));
    expect(pages.flatMap(page => page.rows)).toEqual(rows(60));
    expect(pages.map(page => page.hasNext)).toEqual([true, true, false]);
  });
  it("keeps a short list on one page with no pager", () => {
    expect(pageOfRows(rows(25), { page: 1, size: 25 })).toMatchObject({ paged: false, hasNext: false, total: 25, short: false });
    expect(pageOfRows([], { page: 1, size: 25 })).toMatchObject({ page: 1, rows: [], paged: false });
  });
  it("shows the last page when the address asks past the end", () => {
    expect(pageOfRows(rows(30), { page: 9, size: 25 })).toMatchObject({ page: 2, rows: [26, 27, 28, 29, 30] });
  });
  it("asks for more rows when the server has the rest of a page", () => {
    expect(pageOfRows(rows(50), { page: 3, size: 25, more: true, total: 260 })).toMatchObject({ page: 3, rows: [], short: true, total: 260, hasNext: true });
    expect(pageOfRows(rows(50), { page: 2, size: 25, more: true, total: 260 })).toMatchObject({ short: false });
  });
  it("gives no total while the server has not counted everything", () => {
    expect(pageOfRows(rows(50), { page: 2, size: 25, more: true })).toMatchObject({ total: undefined, hasNext: true, short: false });
  });
});
