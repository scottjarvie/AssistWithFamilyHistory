# People table columns

The People table (`/app/people`) is built around what a genealogist scans for:
**who** is this, **when and where** did they live, **how are they related** to
me, and **how well researched** are they.

## Columns

| Column | Default | Data today |
|---|---|---|
| Person: name, FamilySearch ID chip, living/deceased marker | on | yes |
| Lifespan: years, falling back to the saved date text | on | years only; see `birth/death.date.original` |
| Places: birth place → death place, two parts each | on once data exists | needs `birth.place`, `death.place` |
| Line: "Gen 4 · 2× great-grandmother" | on once data exists | needs `relation` |
| Research state: 5-step bar and label | on | yes |
| Sources, Memories, Stories (drafts included) | on | yes |
| Claims | on once data exists (column version 5) | needs `facts.claims` |
| FamilySearch ID | optional | yes |
| Timeline events, Places count | optional, offered once data exists | needs `facts` |
| Proof level | optional, offered once data exists | needs `proofLevel` |
| Documents, Imports, Last import (UTC) | optional (legacy, rarely filled) | yes |
| Last updated (UTC) | optional, offered once data exists | needs `updatedAt` |

"Optional" columns live in **Options → Columns**. A saved view from before
column version 3 that still showed every column it had then was never
curated (every column used to be on), so its legacy columns are switched off
once. A view the person had trimmed keeps exactly what it picked, legacy
columns included. Picking a column again sticks.

A column whose data no loaded row has yet is not drawn and not offered in the
drawer, so the table never shows a column of dashes. Its saved preference is
kept, so a filter or a short page never erases it. New columns carry
`introducedVersion`: views saved before that version gain them once (Places
and Line at 4), and hiding one afterwards sticks.

## Backend handoff

Each People row is the stored summary in `peopleExplorerRows.payload`
(`personFields` and `rowForPerson` in `convex/peopleExplorer.ts`, validated by
`lib/vault/peopleExplorerValidator.ts`). The UI type for the extra fields is
`PeopleRowEnrichment` in `lib/vault/peopleColumns.ts`. All of them are
optional, so they can ship one at a time:

| Field | Source | Notes |
|---|---|---|
| `fsId` | `person.fsId` | The UI already derives it from `routeId` when it differs from `_id`. |
| `birth.date.original`, `death.date.original` | the person's saved date text, trimmed, about 60 characters | Ends "Dates unknown" when only text is stored (e.g. Eliza Spurdle). |
| `birth.place`, `death.place` | `place.original`, or the place's `fullName` | The UI shortens it to two parts. |
| `relation` `{generation, label}` | the path to the vault's Home Person | e.g. `{generation: 4, label: "2× great-grandmother"}`. |
| `facts.claims`, `facts.events`, `facts.places` | counts of sourceFacts, personEvents and distinct places | |
| `proofLevel` | the person's proof standing | |
| `updatedAt` | `person.updatedAt` | |
| `portrait` `{mediaId, alt?}` | the person's reviewed portrait memory | Never a signed URL: the row loads `/api/media/[id]/file?rendition=tiny`, which checks the session. Leave it out for living or unreviewed people. |

Server sorting (`peopleSort` in `convex/peopleExplorer.ts`) still covers only
the original keys, so the new columns are not sortable until a sort key is
added there. `peopleSortKeys` in `PeopleExplorerView.tsx` lists the server
keys explicitly. Stored rows refresh as people change; a one-off rebuild fills
the new fields for everyone.
