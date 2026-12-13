import { expect, test } from "vitest";
import { PagedList, pagedListView, type ServerListPage } from "./pagedList";

type Row = { id: string };
type Page = ServerListPage<Row>;
const page = (ids: string[], nextCursor: string | null): Page => ({ page: ids.map(id => ({ id })), nextCursor, total: 4, totalIsExact: true });
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
/** A list whose requests are answered one at a time by the test. */
function setup(initial = page(["a", "b"], "c1")) {
  const asked: { request: object; answer: (result: Page) => Promise<void>; fail: () => Promise<void> }[] = [];
  const list = new PagedList<Row, Page>({ initial, rowKey: row => row.id, load: request => new Promise((resolve, reject) => asked.push({
    request, answer: result => { resolve(result); return settle(); }, fail: () => { reject(new Error("offline")); return settle(); },
  })) });
  const view = (orderKey = "{}", atLeast = 0) => pagedListView(list.snapshot(), orderKey, atLeast);
  return { asked, list, view, ids: () => list.snapshot().result.page.map(row => row.id) };
}

test("trying again after a failed Load more sends the same cursor and adds its rows once", async () => {
  const { asked, list, view, ids } = setup();
  list.more();
  expect(view()).toMatchObject({ loadingMore: true, canLoadMore: false });
  await asked[0].fail();
  expect(view()).toMatchObject({ error: true, loadingMore: false });
  list.advance("{}"); // A render after a failure waits for the person.
  expect(asked).toHaveLength(1);
  list.retry(); list.retry(); list.more(); // Extra clicks while it runs do nothing.
  expect(asked.map(({ request }) => request)).toEqual([{ cursor: "c1" }, { cursor: "c1" }]);
  expect(view()).toMatchObject({ error: false, loadingMore: true });
  await asked[1].answer(page(["c", "d"], null));
  expect(ids()).toEqual(["a", "b", "c", "d"]);
  expect(view()).toMatchObject({ error: false, loadingMore: false, canLoadMore: false });
  list.retry(); list.more();
  expect(asked).toHaveLength(2);
});

test("trying again after a failed reorder asks for that order's first page", async () => {
  const { asked, list, view, ids } = setup(), order = JSON.stringify({ sort: "name" });
  list.advance(order);
  await asked[0].fail();
  expect(view(order)).toMatchObject({ error: true, busy: false });
  list.retry();
  expect(asked[1].request).toEqual({ sort: "name", cursor: null });
  expect(view(order)).toMatchObject({ error: false, busy: true });
  await asked[1].answer(page(["d", "c"], null));
  expect(ids()).toEqual(["d", "c"]);
});

test("an answer for an order the person has left is ignored", async () => {
  const { asked, list, ids } = setup(), order = JSON.stringify({ sort: "name" });
  list.more();
  list.advance(order);
  await asked[0].answer(page(["c"], null));
  expect(ids()).toEqual(["a", "b"]);
  list.advance("{}"); // Back again before the new order arrived.
  await asked[1].answer(page(["z"], null));
  expect(ids()).toEqual(["a", "b"]);
  list.more();
  await asked[2].answer(page(["c", "d"], null));
  expect(ids()).toEqual(["a", "b", "c", "d"]);
});

test("a link that asks for several pages fills them, and stops at a failure", async () => {
  const { asked, list, view } = setup(page(["a"], "c1"));
  list.advance("{}", 3);
  await asked[0].answer(page(["b"], "c2"));
  list.advance("{}", 3);
  await asked[1].fail();
  list.advance("{}", 3);
  expect(asked).toHaveLength(2);
  expect(view("{}", 3)).toMatchObject({ error: true, busy: false });
  list.retry();
  expect(asked[2].request).toEqual({ cursor: "c2" });
  await asked[2].answer(page(["c"], "c3"));
  list.advance("{}", 3);
  expect(asked).toHaveLength(3);
  expect(view("{}", 3)).toMatchObject({ busy: false, canLoadMore: true });
});
