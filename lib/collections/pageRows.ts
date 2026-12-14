/** One page of rows already in the browser, and whether more must be read to fill it. */
export function pageOfRows<Row>(rows: Row[], { page, size, more = false, total }: {
  page: number; size: number;
  /** The server has rows that are not loaded yet. */ more?: boolean;
  /** Every matching row, only when the server proved it. */ total?: number;
}) {
  const reach = more ? (total === undefined ? undefined : Math.max(total, rows.length)) : rows.length;
  // A page past the end shows the last real page, never an empty one.
  const current = reach === undefined ? Math.max(1, page) : Math.min(Math.max(1, page), Math.max(1, Math.ceil(reach / size)));
  const end = current * size;
  return {
    page: current,
    rows: rows.slice(end - size, end),
    /** Every row that can be paged to, or undefined while the server has not finished counting. */ total: reach,
    hasNext: rows.length > end || more,
    /** The page is not full yet and the server has more. */ short: more && rows.length < end && (reach === undefined || rows.length < reach),
    paged: more || rows.length > size,
  };
}
