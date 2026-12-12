# Lists that filter, sort and count on the server

Places applies search, every sort and its totals to the whole collection on the
server. A page never claims a total for rows it happened to load.
`lib/collections/serverList.ts` owns the rules, ready for other lists to use.
People, Your Queue and Stories do not use it yet.

## What the list returns

| Field | Meaning |
| --- | --- |
| `page` | Up to one page of records, authorized when they are read |
| `nextCursor` | Pass back with the same search and sort. `null` means finished |
| `total` | Records matching the search |
| `totalIsExact` | `false` when the total is only a lower bound. Show it as `1,000+`, never as exact |
| `incomplete` | `"limit"` when there are more records than one request may read. Absent when everything is whole |
| `collectionTotal` | Every saved place read so far, before search |

A cursor remembers the search, sort and vault that made it. Used with anything
else it is refused with "This list changed while you were reading it." Cursors
describe a live list: an edit can move a record across a page boundary.

### Lists larger than one request may read

Such a list arrives in parts of `LIST_SCAN.maxRows` (50,000) records. Each part is
filtered and ordered, every page in it carries `incomplete: "limit"`, and after its
last page `nextCursor` opens the next part. So every record is reachable, and:

- an empty page with a `nextCursor` is an unfinished search, not an empty result.
  Only `nextCursor: null` ends a list;
- order holds inside a part, not between parts. The default order has no such seam,
  forwards or backwards;
- `total` counts the matches found so far.

## How Places is read

Each read is an authorized action that runs several small indexed queries, bounded
by bytes as well as rows, so no single transaction reads a whole vault.

- Plain browsing: one index page plus maintained totals.
- Search, name and kind sorts, reversed order: a scan of the vault's active places.
- Event, citation and media sorts: the same scan, then the sum of every counter
  shard of each place.

Search keeps its old meaning: any run of letters anywhere in the name. Convex
search indexes match whole words and prefixes, so they would drop results people
get today.

There is no new table, field, index or backfill.

`convex/serverLists.test.ts` compares the list with the old full scan before and
after the counters exist, and prints the reads it makes.
`convex/serverListLimits.test.ts` covers the list at and past its limits under
enforced transaction limits.
