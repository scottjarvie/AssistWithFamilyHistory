import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrivateFamilyStart } from "../components/vault/PrivateFamilyStart";
import {
  extractImplementationWithDelegatedHelpers,
  extractStringArrayElements,
  findUniqueExportedVariable,
  findUniqueFunctionDeclaration,
  readConcernFiles,
} from "./lib/sourceGuards";

const markup = renderToStaticMarkup(<PrivateFamilyStart />);
const componentSource = readFileSync(
  new URL("../components/vault/PrivateFamilyStart.tsx", import.meta.url),
  "utf8",
);
const firstStartMutationFiles = readConcernFiles([
  "convex/vaultMutations.ts",
  "convex/lib/vaultWrites/people.ts",
]);
const mutationEntryFile = readConcernFiles(["convex/vaultMutations.ts"]);
const startWorkspaceDecl = findUniqueExportedVariable(
  mutationEntryFile,
  "startPrivateWorkspace",
);
const mutationSource = extractImplementationWithDelegatedHelpers(
  startWorkspaceDecl,
  firstStartMutationFiles,
);

assert.match(markup, /Who belongs in this first connection/);
assert.match(markup, /Given name/);
assert.match(markup, /Are they living/);
assert.match(markup, /Choose explicitly/);
assert.match(markup, /Create an optional Queue handoff/);
assert.match(markup, /Your AI receives nothing unless you choose this/);
assert.match(markup, /Known is not yet proven/);
assert.match(markup, /min-h-11|min-h-12/);
assert.doesNotMatch(markup, /type="checkbox"[^>]*checked/);

// The records save first. Once saved, the confirmation and person link are
// shown before the optional handoff runs, and a handoff failure of any kind
// (HTTP refusal or network rejection) is contained to the handoff.
assert.match(
  componentSource,
  /fetch\("\/api\/first-start"[\s\S]*setSaved\(start\);[\s\S]*moveTo\("saved"\);\s*if \(createHandoff\) await sendHandoff\(start, attemptId\)/,
);
const sendHandoff = componentSource.slice(
  componentSource.indexOf("async function sendHandoff("),
  componentSource.indexOf("async function retryHandoff("),
);
assert.match(sendHandoff, /try \{[\s\S]*fetch\("\/api\/queue"[\s\S]*\} catch \{[^}]*setHandoffStatus\("unconfirmed"\);/);
assert.match(sendHandoff, /idempotencyKey: `\$\{operationId\}:first-handoff`/);
assert.doesNotMatch(sendHandoff, /\/api\/first-start/, "a handoff retry never resends the family records");
assert.match(componentSource, /Retry the AI handoff only/);
// A failed or unconfirmed save keeps one operation, so a retry replays the
// first write. Correcting the details starts a new one.
assert.match(componentSource, /if \(operationId\) return operationId;\s*const created = crypto\.randomUUID\(\)/);
assert.match(componentSource, /if \(next === "details"\) setOperationId\(null\);/);
assert.match(componentSource, /could not confirm the save/);
// Only the route's explicit not_saved refusal may produce "Nothing was saved";
// an unknown outcome switches Review away from "Nothing has been written yet".
assert.match(componentSource, /!response\.ok && result\?\.outcome === "not_saved"/);
assert.match(componentSource, /reviewUncertainty === "none" \? REVIEW_FRESH : reviewUncertainty === "same" \? REVIEW_UNCONFIRMED : REVIEW_UNCONFIRMED_CHANGED/);
assert.match(sendHandoff, /setHandoffStatus\("refused"\)/);
assert.match(sendHandoff, /setHandoffStatus\("unconfirmed"\)/);
assert.doesNotMatch(componentSource, /create it later|later from Your Queue/, "never invite a duplicate hand-made directive");
// A configured vault must never be reachable from the dev-only fixture.
const fixturePage = readFileSync(new URL("../app/design-council-preview/page.tsx", import.meta.url), "utf8");
assert.match(fixturePage, /\[[^\]]*"first-start"[^\]]*\]\.includes\(surface\)&&isConvexConfigured\(\)\)notFound\(\)/);
// Uncertainty is only cleared by a confirmed, well-formed success.
assert.match(componentSource, /queueResponse\.ok && isQueueItemSaved\(result\)/);
assert.match(componentSource, /!queueResponse\.ok && result\?\.outcome === "not_saved" && !handoffUnconfirmed\.current/);
assert.match(componentSource, /if \(unconfirmedOperations\.length === 0\) \{/);
const firstStartRoute = readFileSync(new URL("../app/api/first-start/route.ts", import.meta.url), "utf8");
assert.match(firstStartRoute, /sent = true;\s*const result = await client\.mutation\(api\.vaultMutations\.startPrivateWorkspace/);
assert.match(firstStartRoute, /classifyConvexWriteFailure\(error, \{ sent/);
assert.match(firstStartRoute, /outcome: "unknown"/);

// Paired palette: the private dark theme must never inherit a dark label onto
// the brand fill or keep a light-theme stone text colour on a dark surface.
const formSource = componentSource.slice(0, componentSource.indexOf("<aside "));
for (const literal of formSource.match(/"[^"\n]*"|`[^`\n]*`/g) ?? []) {
  if (/(^|\s|["`])bg-\[#234d5e\]/.test(literal)) {
    assert.match(literal, /dark:bg-primary/, literal);
    assert.match(literal, /dark:text-primary-foreground/, literal);
  }
  if (/(^|\s|["`])text-stone-\d+/.test(literal)) assert.match(literal, /dark:text-/, literal);
  assert.doesNotMatch(literal, /(^|\s|["`])text-stone-[34]00\b/, `ordinary text below 4.5:1: ${literal}`);
}
assert.match(componentSource, /Correct details/);
assert.match(componentSource, /Nothing has been written yet/);
assert.match(componentSource, /Nothing was saved/);

assert.match(mutationSource, /authorizeTenantMutation\([\s\S]*"vaultMutations\.startPrivateWorkspace"/);
assert.match(mutationSource, /evidenceStatus: "unsourced"/);
assert.match(mutationSource, /by_owner_creation_operation/);
assert.match(mutationSource, /First start is only available in an empty private workspace/);

// The People pages ask only "may the first start be offered?". They must not
// load the whole-vault dashboard summary for that yes/no.
for (const page of ["../app/app/people/page.tsx", "../app/app/people/new/page.tsx"]) {
  const pageSource = readFileSync(new URL(page, import.meta.url), "utf8");
  assert.match(pageSource, /api\.vaultReads\.getFirstStartEligibility/, page);
  assert.doesNotMatch(pageSource, /getDashboardSummary/, page);
}
assert.match(mutationSource, /isFirstStartEligible\(ctx, vaultOwnerId\)/);

// Every table the whole-vault snapshot reads, plus the Queue, decides emptiness.
const vaultSnapshotFiles = readConcernFiles([
  "convex/vault.ts",
  "convex/lib/vaultSnapshot.ts",
]);
const snapshotDecl = findUniqueFunctionDeclaration(
  vaultSnapshotFiles,
  "getVaultSnapshot",
  { exportedOnly: true },
);
const snapshotTables = [...snapshotDecl.text.matchAll(/byOwner\("(\w+)"\)/g)].map((match) => match[1]);
const emptyTablesDecl = findUniqueExportedVariable(
  vaultSnapshotFiles,
  "FIRST_START_EMPTY_TABLES",
);
const emptyTables = extractStringArrayElements(emptyTablesDecl, "FIRST_START_EMPTY_TABLES");
assert.ok(snapshotTables.length >= 20, "found the snapshot's owner tables");
assert.deepEqual([...emptyTables].sort(), [...snapshotTables, "queueItems"].sort());

console.log("Private first-start UI, authority, and evidence-boundary contract passed");
