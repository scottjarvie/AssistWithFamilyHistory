# How production deploys

**Pushing to `main` deploys production.** Vercel is connected to this
repository's `main` branch and builds every commit on it. The build command is
`scripts/vercel-build.mjs` (wired through `vercel.json`), and when it sees a
`prod:` `CONVEX_DEPLOY_KEY` in a `production` Vercel environment it runs

```
npx --no-install convex deploy --cmd 'npx --no-install next build'
```

For this production command, the pinned Convex CLI (1.39.1) runs and awaits the
Next.js build before pushing Convex functions and schema. A failed Next.js
build stops the command before that push. Vercel can release the built frontend
only after the configured command succeeds, including the Convex push. When you
merge a pull request into `main`, Vercel starts that release process.

Hosted production fails before invoking any build command if the deploy key is
missing, has the wrong type or deployment, or the frontend backend URL does not
match `https://accomplished-dodo-308.convex.cloud`. A failed coordinated command
also fails the release; there is no plain-build fallback in production. Missing
configuration is an operational hold for the release owner, not authorization
to change settings or credentials. Offline `pnpm build` and keyless local/CI
wrapper builds outside the production environment remain usable. Use the
automatic release process for production deployments.

## Required backup before merging

Every merge to `main` triggers the automatic production deploy. Batch related
merges into a single train and take one Convex export on `oma900` immediately
before the first merge. For a train that touches file storage, add
`--include-file-storage` to the export command. A function-only train needs only
the table export.

```bash
(
  set -e
  umask 077
  backup_dir=/home/jarvie/code/_backups/AssistWithFamilyHistory
  install -d -m 700 "$backup_dir"
  backup_path="$backup_dir/$(date -u +%Y-%m-%dT%H%M%SZ).zip"
  npx convex export --deployment accomplished-dodo-308 --path "$backup_path"
  test -s "$backup_path"
  stat -c '%n %s bytes' "$backup_path"
)
```

Before merging, verify that the export succeeded and record its filename and
size in bytes in the private release status file. If the export or verification
fails, hold the merge train. Keep the export in the mode-700 directory outside
all repositories. Never commit, upload, or share it. Delete it after seven days
once a newer backup exists.

## How to tell what production is serving

Run `pnpm check:production-live`. It asks the live site for `/ai.txt` — public,
unauthenticated, and generated from `lib/mcp/catalog.ts` — and fails if any
canonical tool or product permission in *this* commit is missing from the
deployed copy. That makes it a real fingerprint of the running build.

**Never decide freshness from the status code of a route under `/app`.** Those
are protected. A signed-out read — a browser or a bare `curl` — is redirected
`307` to `/sign-in` and back to the page that was requested. That redirect is
the same on every build, and it never becomes a 200 while signed out. Until
October 2026, Clerk rewrote any signed-out request that did not accept HTML to
a flat **404** (`x-clerk-auth-reason: protect-rewrite`). That 404 was identical
on every build too.

This is not hypothetical. On 2026-08-17, `curl .../app/settings/ai` → 404 was
read as proof that production was still serving a pre-release commit. It was
not: production was current and healthy, and the whole recovery effort was
chasing a header. An auth refusal and a missing route look the same from
outside; only one of them changes when you deploy.

## Consequences worth knowing

- **A red Vercel build means production is stale, not that nothing happened.**
  Five production builds failed in a row in August 2026 while `main` looked
  healthy locally, and production quietly sat several commits behind. The
  `check:convex-bindings-fresh` gate runs first in `check:contracts`, before
  `typecheck` — exists so that class of failure fails on
  the pull request instead of in the Vercel build. Check the build state after a
  merge; do not assume it went out.
- **Never run `convex deploy`, `convex dev`, or `convex codegen` by hand in this
  repository.** (The one exception is `pnpm preview:local`, which runs
  `convex dev` pinned to a throwaway backend on your own computer, with code
  generation off; see `docs/operations/local-preview.md`.) `convex deploy` takes no `--prod` flag because it already targets
  production by default, and on a developer machine a bare invocation resolves to
  whatever project the local environment points at. In this repository it
  resolves to `gallant-mallard-74`, an unrelated personal project, and still
  offers to push to it. The production Convex deployment for this product is
  **`accomplished-dodo-308`**; see §0·0 of
  `docs/operations/bring-your-ai-provider-actions.md`.
- **Real-client proof follows release.** After Vercel releases the deployment,
  verify what production is serving, then prove that an AI client can complete
  a connection lifecycle against it.

## History

The elaborate pinned-worktree deploy runbook is available with
`git show e4e7f053b67f657f4cba75c589258cb31d810ab5:docs/archive/2026-08-awf-wo-011-deploy/deploy-pin-awf-wo-011.md`. It was written
during the failed-build period, when it looked as though a deploy had to be
performed by hand. It never did.

## People Explorer membership migration

After the Vercel deployment that adds the cursor People list, follow
[People Explorer scale and backfill](people-explorer-scale.md#release-and-backfill).
Run its shipped `peopleExplorer:backfill` on accomplished-dodo-308 and confirm
`peopleExplorer:backfillStatus` is complete. Until then the read retains the original
People Explorer snapshot behavior. The runbook also documents skipped-row
diagnostics and the internal refreshPeople repair mutation. This is a post-deploy data migration,
not a manual production code deployment.

## Exact vault counters

The batch A [counter/backfill and paged workspace runbook](vault-counts-scale.md)
covers Dashboard, Research and Places. Its completion gate is separate from the
People Explorer migration. Confirm both required migrations independently.
