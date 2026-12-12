# Lists that filter, sort and count on the server

People, Your Queue, Stories and Places apply search, every filter and every sort
to the whole collection on the server. A page never claims a total for rows it
happened to load. One module owns the rules: `lib/collections/serverList.ts`.

## What every list returns

| Field | Meaning |
| --- | --- |
| `page` | Up to one page of records, authorized when they are read |
| `nextCursor` | Pass back with the same search, filters and sort. `null` means finished |
| `total` | Records matching the search and every filter |
| `totalIsExact` | `false` only when a read limit was reached. Show `total` as `1,000+`, never as exact |
| `facets` | Count per filter option. Each facet applies every other filter but ignores its own choice |
| `collectionTotal` | Stories and Places: everything in the list, before search and filters |

A cursor remembers the search, filters, sort and vault that made it. Used with
anything else it is refused with "This list changed while you were reading it."
Cursors describe a live list: an edit can move a record across a page boundary.

## How each list is read

Each read is an authorized action that runs several small indexed queries, so no
single transaction reads a whole vault.

| List | Plain browsing | Search, filter or sort |
| --- | --- | --- |
| People | Index page plus `listCounterShards` totals | Bounded scan of `peopleExplorerRows` |
| Queue | `by_owner_bucket_updated` pages plus totals in `queueCounters.buckets` | Bounded scan of the matching buckets, or of the owner's Queue |
| Stories | Index page plus a scan of `storyListRows`, which hold no story text | The same scan. Text search also opens story bodies in batches |
| Places | Index page plus maintained totals | Bounded scan of places and their exact counters |

Search keeps its old meaning: any run of letters anywhere in the text. Convex
search indexes match whole words and prefixes, so they would drop results people
get today. A scan stops at 50,000 records (`LIST_SCAN`) and story text search at
4,000 bodies (`STORY_LIMITS`). Past those, `totalIsExact` is `false`.

## Who keeps the totals right

- People: `countExplorerRow` runs whenever an Explorer row is written or removed.
- Queue: `countQueueItem` runs after every `queueItems` write in `queue.ts`.
- Stories: `searchWrites` calls `syncStoryRow` for each `stories` write. Person
  score refreshes update the facts of that person's stories.
- Guest adoption (`vaultMigration`) moves or rebuilds all three.

Each record stores the bucket it is counted under, so a retry or a backfill that
races an edit cannot count it twice. A count that would go below zero throws and
rolls the source write back. A fixture or repair that inserts `queueItems`
directly must call `countQueueItem`.

## Backfill

One resumable job fills all three read models for records saved before them:

```bash
pnpm exec convex run --deployment accomplished-dodo-308 listReads:backfill '{}'
pnpm exec convex run --deployment accomplished-dodo-308 listReads:status '{}'
```

Run it after the coordinated Vercel release, and repeat until it returns
`{complete:true}`. It stops itself after 90 seconds. The cursor commits with each
page of 25, so stopping, repeating or racing live edits is safe. No source field
changes. Until a list's build completes it counts from its source records: the
results are the same and the reads are larger. Run the older `peopleExplorer` and
`vaultCounts` backfills first on a deployment that never finished them.

`convex/serverLists.test.ts` compares every list with the old full scan before,
during and after the backfill, and prints the reads each list makes.
