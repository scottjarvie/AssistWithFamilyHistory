# Assist Icon Pack v2.0.0 in Family History

Family History draws 10 of the pack's 380 duotone glyphs and ships only those 10. The pattern comes from Assist With Plants (`docs/icon-pack-adoption.md` there).

## The synced pack

`components/iconPack/` is an exact copy of Assist With Life's pack at v2.0.0 (`704e83f`). Never edit it. From a Life checkout at that commit:

```sh
node scripts/sync-icon-pack.mjs /path/to/AssistWithFamilyHistory --check   # ok … v2.0.0
```

## Adding or changing an icon

App code never imports `components/iconPack`: its glyphs sit in object literals that bundlers cannot tree-shake, so one import ships all 380.

1. Add the id to [`components/icons/subset.json`](../components/icons/subset.json). Use core ids or `family-history-*` ids only.
2. Run `pnpm icons:build` to rewrite `components/icons/glyphs.generated.tsx`.
3. Draw it with `<FolioIcon id="…" />`. Ids are typed, so a missing glyph is a type error. It is decorative unless you pass `label`.

`pnpm check:icons` runs inside `check:contracts`, so `pnpm verify` and CI both run it. It fails if the copy is not the exact v2.0.0 release, a file was edited, an id is unknown, unused or another site's, the generated file is stale, or app code imports the full pack. To move to a later pack version, sync it, then update `EXPECTED` in `scripts/icon-pack.mjs`.

## Where they appear

| Surface | Glyphs |
|---|---|
| Home record map: People, Sources, Claims, Questions, Research, Places, Stories | person record, census, source citation, question, AI attribution, ancestor place, pencil |
| Evidence examples on `/` and `/ideas-and-usage` | source conflict, record match |
| First empty states: workspace home, People | family tree |

These surfaces render on the server except People, so the homepage gains markup and no JavaScript.

## Colour

Roles live in `app/globals.css`; [`icon-pack.css`](../components/icons/icon-pack.css) maps them onto the glyphs at zero specificity.

| Role | Light | Dark | Lowest contrast |
|---|---|---|---|
| Ink: `--ink` navy | `#1c2633` | `#eee8dc` | 10.6:1 |
| Accent: `--accent-gold-ink` sepia | `#935c24` | `#d99a5f` | 4.1:1 |
| Conflict accent: `--red-pencil` | `#a8322a` | `#f08b77` | 4.9:1 |
| Wash: parchment | `#e7ddc7` | `#3a3026` | background only |

Lowest contrast is measured against the wash, page, card and inset surfaces in both themes; `scripts/test-icon-pack.tsx` holds every pair at 3:1 or better. Evidence green and annotation rust stay reserved for review state, so icons do not use them. A conflict between records is always the red pencil.

## Motion

Everything sits inside `@media (prefers-reduced-motion: no-preference)` and moves only `translate`, `scale`, `rotate` and `opacity`, for 200ms or less.

- `.folio-icon-host`: the glyph lifts 2px and tilts 4° on hover, only under `(hover: hover) and (pointer: fine)`.
- `.folio-press`: a small press on real buttons and links. Never put it on a card that does nothing.
- `.folio-icon-arrive`: one short fade for an empty state.
