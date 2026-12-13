# Lists that filter, sort and count on the server

Places applies search, every sort and its totals to the whole collection on the
server. A page never claims a total for rows it happened to load.
`lib/collections/serverList.ts` and `convex/listOrders.ts` own the rules. People
uses them until its projection is built. Your Queue and Stories do not yet.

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
else it is refused with "This list changed while you were reading it."

### Saved orders

Opening a searched or sorted list reads the collection once, in bounded steps, and
puts the matches in order. If they do not fit on one page, that order is saved in
`listOrders` and the cursor points into it. So:

- a later page reads one piece of the saved order and its own records, however large
  the collection is;
- an edit between two pages cannot skip or repeat a record. A record added since is
  in the next list opened, not this one;
- each record is loaded again when its page is shown. One that was archived, moved
  to another vault or no longer matches is left out and taken off `total`;
- a list keeps the meaning it opened with. If it counted media by text mentions, it
  does so to the end, even when the maintained counts finish in between.

A saved order holds record ids and counts, never names or text. It belongs to one
vault and deletes itself after six hours. A cursor older than that is refused, and
the reader reloads the list.

### Lists larger than one request may read

Such a list arrives in parts. A part ends at 50,000 records or 250 MB, whichever
comes first (`LIST_SCAN`). Each part is filtered and ordered, every page in it carries `incomplete: "limit"`, and after its
last page `nextCursor` opens the next part. So every record is reachable, and:

- every page in a part comes from that part's saved order, and the next part starts
  at a fixed place in the index, so edits cannot move records between parts;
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
- Before the vault counts are built: the same scan, then one pass over the vault's
  events, citation links and media to count them. Media transcripts stay in the query.
- The records on a page are loaded a few at a time, and a page of very large ones
  takes several small transactions.

Search keeps its old meaning: any run of letters anywhere in the name. Convex
search indexes match whole words and prefixes, so they would drop results people
get today.

The only schema change is the `listOrders` table. There is no backfill.

`convex/serverLists.test.ts` compares the list with the old full scan before and
after the counters exist, and prints the reads it makes.
`convex/serverListLimits.test.ts` covers the list at and past its limits, with large
records and with edits between pages, under enforced transaction limits.
