# Lists that filter, sort and count on the server

People, Your Queue, Stories and Places apply search, every filter and every sort
to the whole collection on the server. A page never claims a total for rows it
happened to load. The shared rules live in `lib/collections/serverList.ts` and `convex/listOrders.ts`.

## What every list returns

| Field | Meaning |
| --- | --- |
| `page` | Up to one page of records, authorized when they are read |
| `nextCursor` | Pass back with the same search, filters and sort. `null` means finished |
| `total` | Records matching the search and every filter |
| `totalIsExact` | `false` when the total is only a lower bound. Show it as `1,000+`, never as exact |
| `incomplete` | Why it is not exact: `"limit"` (more records than one request may read) or `"updating"` (saved changes are still being processed). Absent when everything is whole |
| `facets` | Count per filter option. Each facet applies every other filter but ignores its own choice. A facet the server cannot prove is left out, not guessed |
| `collectionTotal` | Stories and Places: everything in the list, before search and filters |

A cursor remembers the search, filters, sort and vault that made it. Used with
anything else it is refused with "This list changed while you were reading it."

### Saved orders

Opening a search or sort reads one part of the collection in bounded steps.
Stories also uses this path for plain browsing. If the results span multiple
pages, `listOrders` saves the ordered IDs, compact filter values and any
fallback counts for six hours. Names, search terms and drafts stay out of the
saved rows. Each order belongs to one vault. An expired order requires a reload.

Each later page loads its own piece and checks current ownership, archive state,
search terms and filters. An edit to a sort key leaves the record in its original
position. Newly added records appear on refresh. A record already shown still
counts toward the walk. Each skipped match lowers the matching total. A record
removed from the collection also lowers the saved total. The cursor carries
the reconciled counts forward. A People list opened before the projection was
built finishes in that same order.

AI search uses a separate index. `kindTotals` gives exact counts where known
for the kinds searched on that page, including zeroes. For an unfinished kind
the count is null and `kindTotalsAtLeast` reports the lower bound. A full
rollout window or a search beyond the 1,000-result depth sets `refineRequired`.
For multi-word queries, the index finds candidates using the last word as a
prefix. Each candidate must contain every preceding word. Reaching 1,024
candidates or 900,000 bytes without exhausting the range also sets
`refineRequired` and leaves the count inexact.

### Lists larger than one request may read

Such a list arrives in parts. Each part is filtered and ordered, every page in it
carries `incomplete: "limit"` and `refineRequired: true`, and after its last page `nextCursor` opens the next
part. So every record is reachable, and:

- an empty page with a `nextCursor` is an unfinished search, not an empty result.
  Only `nextCursor: null` ends a list;
- order holds inside a part, not between parts. A list's own default order has no
  such seam, forwards or backwards;
- `total` counts the matches found so far.

`LIST_SCAN` (50,000 records or 250 MB) and `STORY_LIMITS` (500 people, 4,000 story bodies)
set the size of a part.

## How each list is read

Each read is an authorized action that runs several small indexed queries, so no
single transaction reads a whole vault.

| List | Plain browsing | Search, filter or sort |
| --- | --- | --- |
| People | Index page plus `listCounterShards` totals | Scan of `peopleExplorerRows` |
| Queue | `by_owner_bucket_updated` pages plus totals in `queueCounters.buckets` | Scan of the matching buckets, or of the owner's Queue |
| Stories | Saved order from `storyListRows`, which hold no story text | The same scan. Text search also opens story bodies in batches. Person sort, the workflow filter and workflow counts first work out every person who has no current score |
| Places | Index page plus maintained totals | Scan of places, then the sum of every counter shard of each place |

Search keeps its old meaning: any run of letters anywhere in the text. Convex
search indexes match whole words and prefixes, so they would drop results people
get today.

Convex refuses a transaction that reads 16 MiB. Records here can be large, so
every query is bounded by bytes as well as rows: scans by `LIST_SCAN.pageBytes`,
Queue pages by `QUEUE_READ`, story facts by `STORY_FACTS`. A Queue page whose items
are very large ends early with a `nextCursor`.

- An AI connection limited to named Queue items checks every named item, a few
  megabytes per transaction, then orders and counts all of them.
- A story whose person has no current score is worked out from the records by
  `storyFacts.ts`. One read is one record or one short index range, and what does
  not fit continues in the next transaction. Draft text never leaves the query.
- `.collect()` is not used on any of these paths, except over counter shards and
  other rows with a fixed small size.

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

**People waiting for their row.** An Explorer row is rebuilt after the source
write commits. Until then the person has a `peopleExplorerPending` marker, written
with the source change and removed by the rebuild. A failed rebuild keeps its
marker. While a vault has one, People answers `incomplete: "updating"` and Stories
works those people out from their records. Failures saved before markers existed
are traced to their own vault until the backfill marks them, so a failure in one
vault never makes another one inexact.

**Queue handoffs that lapse.** A deadline passes before the write that records it.
`queueItemNow` applies it to each item first, so filters, order, counts, facets
and pages all see the handoff as expired. `queueDeadlines` holds one tiny row per
open deadline: if none has passed, the counters answer alone, and the Needs you
badge adds the ones that have. The person's list records the lapsed handoffs on
the page it shows. Any others, and an AI's list, only schedule that.

Recording an expiry keeps the item's `updatedAt`. The list is ordered by it, so an
item that lapses while someone is reading cannot jump to a page they have passed.
Its activity keeps the moment it was recorded.

## Backfill

One resumable job finishes the AI search index, then fills all three read models
for records saved before them:

```bash
pnpm exec convex run --deployment accomplished-dodo-308 listReads:backfill '{}'
pnpm exec convex run --deployment accomplished-dodo-308 listReads:status '{}'
```

After the coordinated release, repeat the backfill until it returns
`{complete:true}`. Confirm that `search`, `peopleWork`, `people`, `stories` and `queue` are all true in the status result. Each backfill run stops itself after 90 seconds. The cursor commits with each
page, so stopping, repeating or racing live edits is safe. No source field
changes. Pages are small enough for the largest records. Search comes first:
before its index is complete an AI search sees only each kind's newest 251
records. The next step marks people whose earlier refresh failed. Until a list's
build completes it counts from its source records: the results are the same and
the reads are larger. People reads its source tables a bounded page at a time
(`peopleRecords.ts`), so a large vault opens before any projection exists, and a
tree past the list limit continues through `nextCursor` like any other list. Run
the older `peopleExplorer` and `vaultCounts` backfills first on a deployment that
never finished them.

`convex/serverLists.test.ts` compares every list with the old full scan before,
during and after the backfill, and prints the reads each list makes.
`convex/serverListLimits.test.ts` covers each list at and past its limits, with
pending work and with large records, under enforced transaction limits.
