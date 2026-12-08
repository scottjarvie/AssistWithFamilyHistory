# Scripts

This directory contains maintenance, import, audit, and document-generation scripts.

Active script docs live in:

- [FamilySearch capture to vault storage map](../docs/importing/familysearch-capture-storage-map.md)
- [FamilySearch live capture pilot checklist](../docs/importing/familysearch-live-capture-pilot.md)
- [Product health gates and person route QA](../docs/operations/product-health-gates.md)

`pnpm check:contracts` runs the offline contract checks in one process and reports
each result. Run an individual check by name, such as `pnpm check:media-bytes`.
`pnpm verify` also runs the unit suites, tracker, extension and media-storage
checks, and the production build.

## Core Vault And Intake Checks

Use these checks when changing the vault, FamilySearch capture/import, or route health gates:

```bash
pnpm test
pnpm check:import-regression
pnpm check:capture-validation
pnpm check:familysearch-capture
pnpm check:operations-handoff
pnpm check:context-pack-contract
pnpm check:privacy-ai-safety
BASE_URL=http://127.0.0.1:3443 pnpm smoke:routes
```

`pnpm test` is intentionally lightweight. It runs script-based assertions for pure vault behavior and capture import regression semantics without introducing a broad test framework migration.

Use `pnpm check:operations-handoff` and `pnpm check:context-pack-contract` when changing the research operations queue, row handoff export, context packs, provisional-relative workflows, or research-check lifecycle UI.

To run the private first-start browser suite, start its isolated fixture first,
then run Playwright in another terminal. The fixture serves the real form, and
Playwright intercepts both write requests.

```bash
pnpm exec next dev tests/fixtures/first-start --webpack --hostname 127.0.0.1 --port 3444
pnpm exec playwright test tests/e2e/private-first-start.spec.ts --browser=chromium --workers=1
```

## Public Story Beta Harness

Use these checks when working the GEN-3 / GEN-48 public beta publishing route:

```bash
pnpm check:story-fixtures
pnpm check:story-publish
pnpm check:story-slugs
pnpm check:public-story-e2e
pnpm check:story-capabilities
pnpm check:api-inventory
```

`tests/fixtures/stories/manifest.json` retains historical Linear issue ids as
fixture provenance; they are not a live routing dependency. Keep the scenarios
updated when adding publish gates, story API roles, privacy checks, or public
sharing policy, and record new operational follow-up in the repository tracker.
