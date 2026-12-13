import { afterEach, describe, expect, test } from "vitest";
import { isListCursor, LIST_SCAN, listCursor, openList, orderRows, scanList, STALE_LIST_CURSOR, type ListPosition } from "./serverList";

const defaults = { ...LIST_SCAN };
afterEach(() => { Object.assign(LIST_SCAN, defaults); });

test("equal values are in id order both ways, and unsorted rows keep the order they were read in", () => {
  const rows = [["b", 1], ["c", 2], ["a", 1], ["d", 10]].map(([id, sort]) => ({ id: String(id), sort }));
  const ids = (order: { sorted: boolean; descending: boolean }) => orderRows(rows, order).map(row => row.id).join("");
  expect(ids({ sorted: true, descending: false })).toBe("abcd");
  expect(ids({ sorted: true, descending: true })).toBe("dcab");
  expect(ids({ sorted: false, descending: true })).toBe("bcad");
});

test("a cursor returns its exact place, and is refused once its scope or its own text changes", () => {
  const position: ListPosition = { start: "from", saved: { key: "k", at: 50, size: 60, next: null }, matched: 60, read: 90, mode: "mentions" };
  const cursor = listCursor("a", position);
  expect(openList(cursor, "a")).toEqual(position);
  expect(openList(listCursor("a", { ...position, saved: null }), "a")).toEqual({ ...position, saved: null });
  expect([isListCursor(cursor), isListCursor("n:x"), isListCursor(null), openList(null, "a")]).toEqual([true, false, false, null]);
  for (const [bad, scope] of [[cursor, "b"], ["n:old", "a"], ["s:50", "a"], ["l1:{}", "a"], ["l2:[", "a"], [cursor.replace("50", "-1"), "a"], [cursor.replace('"k"', "7"), "a"]] as const)
    expect(() => openList(bad, scope), bad).toThrow(STALE_LIST_CURSOR);
});

describe("opening a collection stops at one shared budget", () => {
  /** 95 records of 100 bytes, ten to a page. */
  const read = async (cursor: string | null) => {
    const start = Number(cursor ?? 0), scanned = Math.min(10, 95 - start);
    return { scanned, bytes: scanned * 100, continueCursor: String(start + 10), isDone: start + 10 >= 95 };
  };
  test("a collection within it is whole", async () => {
    expect(await scanList(read)).toMatchObject({ scanned: 95, next: null });
    LIST_SCAN.maxRows = 95;
    expect(await scanList(read)).toMatchObject({ scanned: 95, next: null });
  });
  test.each([[{ maxRows: 30 }, 30], [{ maxBytes: 3_500 }, 40]])("past %o the next part starts where this one stopped", async (limit, size) => {
    Object.assign(LIST_SCAN, limit);
    const parts: number[] = [];
    for (let start: string | null = null; ;) {
      const part: Awaited<ReturnType<typeof scanList>> = await scanList(read, start);
      parts.push(part.scanned); start = part.next;
      if (start === null) break;
    }
    expect(parts[0]).toBe(size);
    expect(parts.reduce((sum, n) => sum + n)).toBe(95);
  });
});
