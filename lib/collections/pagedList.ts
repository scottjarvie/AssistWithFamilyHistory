import type { ListGap } from "./serverList";

export type ListOrderChoice = { sort?: string; descending?: boolean };
export type ServerListPage<Row> = { page: Row[]; nextCursor: string | null; total: number; totalIsExact: boolean; incomplete?: ListGap };
type Load<Page> = (request: ListOrderChoice & { cursor: string | null }) => Promise<Page>;
type Request = { orderKey: string; cursor: string | null };
type State<Page> = {
  /** Pages read so far, joined, and the order they were read in. */ orderKey: string; result: Page;
  loading: Request | null;
  /** The request that failed. Trying again sends exactly this one. */ failed: Request | null;
};

/** The pages of one server-ordered list and the one request that may be running. No React here, so it can be tested alone. */
export class PagedList<Row, Page extends ServerListPage<Row>> {
  #state: State<Page>;
  #listeners = new Set<() => void>();
  #run = 0;
  #load: Load<Page>;
  readonly #rowKey: (row: Row) => string;
  constructor({ initial, load, rowKey }: { initial: Page; load: Load<Page>; rowKey: (row: Row) => string }) {
    this.#state = { orderKey: "{}", result: initial, loading: null, failed: null };
    this.#load = load; this.#rowKey = rowKey;
  }
  /** The newest way to ask the server. It never starts a request by itself. */
  setLoader(load: Load<Page>) { this.#load = load; }
  subscribe = (listener: () => void) => { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; };
  snapshot = () => this.#state;
  #set(change: Partial<State<Page>>) { this.#state = { ...this.#state, ...change }; for (const listener of this.#listeners) listener(); }

  async #read(request: Request) {
    const run = ++this.#run, { orderKey, cursor } = request;
    this.#set({ loading: request, failed: null });
    try {
      const next = await this.#load({ ...JSON.parse(orderKey) as ListOrderChoice, cursor });
      if (run !== this.#run) return;
      const rows = cursor === null ? next.page : [...new Map([...this.#state.result.page, ...next.page].map(row => [this.#rowKey(row), row])).values()];
      this.#set({ orderKey, result: { ...next, page: rows }, loading: null });
    } catch {
      if (run === this.#run) this.#set({ loading: null, failed: request });
    }
  }
  /** Forget the running request. Its answer is ignored. */
  stop = () => { this.#run++; if (this.#state.loading) this.#set({ loading: null }); };
  /** Start whatever this order still needs: its first page, or pages until `atLeast` rows are shown. Waits after a failure. */
  advance(orderKey: string, atLeast = 0) {
    if (this.#state.loading && this.#state.loading.orderKey !== orderKey) this.stop();
    const { loading, failed, result, orderKey: shown } = this.#state;
    if (loading || failed?.orderKey === orderKey) return;
    if (shown !== orderKey) void this.#read({ orderKey, cursor: null });
    else if (result.nextCursor !== null && result.page.length < atLeast) void this.#read({ orderKey, cursor: result.nextCursor });
  }
  more = () => {
    const { loading, orderKey, result } = this.#state;
    if (!loading && result.nextCursor !== null) void this.#read({ orderKey, cursor: result.nextCursor });
  };
  retry = () => { if (this.#state.failed && !this.#state.loading) void this.#read(this.#state.failed); };
}

/** What a page shows for the order a person has chosen. */
export function pagedListView<Page extends ServerListPage<unknown>>({ orderKey: shown, result, loading, failed }: State<Page>, orderKey: string, atLeast = 0) {
  const reordering = shown !== orderKey, filling = !reordering && result.nextCursor !== null && result.page.length < atLeast;
  const error = failed?.orderKey === orderKey, busy = (reordering || filling) && !error;
  return { result, error, busy, loadingMore: !reordering && !filling && loading !== null, canLoadMore: !reordering && !filling && !loading && result.nextCursor !== null };
}
