#!/usr/bin/env bash
# Assist With Family History — full verification.
#
# Runs typecheck, lint, test, the offline contracts, and the production
# build, recording each result. Designed as the single command an auditor
# (human or AI) runs to confirm the repo is healthy.
#
# Excludes:
#   - dev/start (need a running server)
#   - smoke:routes (needs dev server; documented separately in
#     docs/operations/product-health-gates.md)
#   - build:extension (artifact build; check:extension already validates
#     the checked-in artifacts against source)
#
# Set VERIFY_SKIP_BUILD=1 to leave out the production build. GitHub-hosted CI
# runners do this; the Mac mini runner builds. Vercel builds only main and
# preview/* branches, so on an ordinary PR branch the local run proves the build.

set +e

log_dir=$(mktemp -d "${TMPDIR:-/tmp}/awf-verify.XXXXXX") || exit 1

steps=(
  # The offline contract runner checks Convex bindings first, before typecheck.
  "check:contracts"
  "typecheck"
  "typecheck:convex"
  "lint"
  "test"
  "test:process-route"
  "test:convex"
  "tracker:verify"
  "verify:vercel-ignore-build"
  "check:media-storage"
  "check:extension"
)

if [ "${VERIFY_SKIP_BUILD:-}" != "1" ]; then
  steps+=("build")
fi

passed=()
failed=()
start=$(date +%s)

for step in "${steps[@]}"; do
  step_start=$(date +%s)
  if pnpm -s "$step" >"$log_dir/${step//:/_}.log" 2>&1; then
    step_end=$(date +%s)
    elapsed=$((step_end - step_start))
    printf '  ✓ %-44s %3ds\n' "$step" "$elapsed"
    passed+=("$step")
  else
    step_end=$(date +%s)
    elapsed=$((step_end - step_start))
    printf '  ✗ %-44s %3ds\n' "$step" "$elapsed"
    failed+=("$step")
  fi
done

end=$(date +%s)
total=$((end - start))

echo
echo "—— summary ——"
printf '  passed: %d\n' "${#passed[@]}"
printf '  failed: %d\n' "${#failed[@]}"
printf '  total:  %ds\n' "$total"

if [ "${#failed[@]}" -gt 0 ]; then
  echo
  echo "Failed steps (logs in $log_dir):"
  for step in "${failed[@]}"; do
    echo "  - $step  (tail:)"
    tail -5 "$log_dir/${step//:/_}.log" | sed 's/^/      /'
  done
  exit 1
fi

echo
echo "All ${#passed[@]} verification steps passed. Logs in $log_dir"
