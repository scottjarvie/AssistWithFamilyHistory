# Importing a FamilySearch tree through MCP

Use `family_history_import_tree_batch` when the person asks to import people and relationships they can already access in FamilySearch. The AI reads FamilySearch in the person's browser. The site receives the fields sent through MCP and stores them in the active private vault.

A whole-workspace connection with research write permission can import or preview. Reading progress also needs context read permission. An import key belongs to the connection that started it and selects a walk inside that vault.

## Send and resume a walk

1. Choose an opaque `importKey` and start with `batchIndex: 0`. Send up to 500 people and relationships combined and keep each request until acknowledged. Split requests that would exceed the MCP transport limit of 256 KiB. Use an opaque `cursor` of up to 500 characters for your position **after** the batch. Keep personal details, credentials and provider session data out of the key and cursor.
2. Send people in the same batch as their relationships or in an earlier batch. A person has an `fsId` and a `name` with `given` and `surname`. At least one name part must contain text. A relationship has its own `fsId`, `person1FsId`, `person2FsId` and a type of `Couple` or `ParentChild`. For `ParentChild`, send the parent first. When one FamilySearch child-and-parents record supplies two edges, label them `parentSlot: "parent1"` and `parentSlot: "parent2"` consistently from the first send. Include a `childRelationType` only when the source provides one.
3. Set `dryRun: true` to preview outcomes against the current vault, including references within this batch. A preview leaves the original progress and records intact.
4. After an interruption, call `family_history_get_tree_import` with the key. A positive `pendingRowsApplied` means you should resend the **original** payload at `nextBatchIndex` before continuing. Completed batches can also be replayed unchanged. Their item outcomes are preserved and the returned progress reflects the latest committed cursor. Send genuinely new or corrected payloads at the next index.

The result refers to each input by `kind` and its zero-based `index` in that array. A `failed` row has a code and does not prevent other rows from saving. Resolve ambiguous, archived, or missing identities in the vault before resubmitting those rows. `kept` or `linked` may report retained names or lineage. A match on a unique FamilySearch person ID retains the existing person. Later imports can refresh names they supplied while those names and the person's unknown living status remain untouched. Matching names under separate IDs can add up to three possible-identity suggestions, which the connected AI can read in person context.

New people have unknown living status and use living-person privacy protections. Imported relationships are proposals. Existing relationship review states and lineage remain authoritative. The durable import history contains progress and ordered outcomes. The vault export includes both import tables.

## Local verification

Run `pnpm verify` for the ordinary contracts, transport tests and full build. Run the larger synthetic proof separately.

```sh
AWF_TEST_TREE_IMPORT_5K=1 pnpm exec vitest run convex/treeImport.test.ts -t '5,000 synthetic'
```

The Convex schema change adds optional fields, two owner-scoped tables and indexes. It requires neither a data migration nor a backfill. Follow the existing production release procedure after the exact-head review.
