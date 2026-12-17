import { performance } from "node:perf_hooks";

// Most contract modules assert when imported. Async checks export a function so
// the runner can await their assertions before marking them as passed.
const contracts = {
  "check:convex-bindings-fresh": () => import("./check-convex-bindings-fresh"),
  "check:api-inventory": () => import("./check-api-inventory"),
  "check:mcp-contract": () => import("./check-mcp-contract"),
  "check:capture-validation": () => import("./check-capture-validation"),
  "check:intake-envelope": () => import("./check-intake-envelope"),
  "check:source-facts": () => import("./check-source-facts"),
  "check:redaction-fixtures": () => import("./check-redaction-fixtures"),
  "check:loose-context": () => import("./check-loose-context-contract"),
  "check:context-taxonomy": () => import("./check-context-taxonomy"),
  "check:no-raw-markdown-render": () => import("./check-no-raw-markdown-render"),
  "check:support-contact": () => import("./check-support-contact"),
  "check:import-regression": async () => (await import("./check-import-regression")).check(),
  "check:agent-quality-gates": () => import("./check-agent-quality-gates"),
  "check:operations-handoff": () => import("./check-operations-handoff"),
  "check:queue-foundation": () => import("./check-queue-foundation"),
  "check:context-pack-contract": () => import("./check-context-pack-contract"),
  "check:privacy-ai-safety": () => import("./check-privacy-ai-safety"),
  "check:media-bytes": () => import("./check-media-bytes"),
  "check:private-first-start": () => import("./check-private-first-start"),
  "check:review-gates": () => import("./check-review-gates"),
  "check:story-fixtures": () => import("./check-story-fixtures"),
  "check:story-publish": () => import("./check-story-publish-safety"),
  "check:story-capabilities": () => import("./check-story-capabilities"),
  "check:public-story-policy": () => import("./check-public-story-policy"),
  "check:public-story-e2e": () => import("./check-public-story-e2e"),
  "check:story-slugs": () => import("./check-story-slugs"),
  "check:sitemap-shape": async () => (await import("./check-sitemap-shape")).check(),
  "check:familysearch-capture": () => import("./check-familysearch-capture"),
  "check:experimental-tools": () => import("./check-experimental-tools"),
  "check:place-era-packs": () => import("./check-place-era-research-packs"),
  "check:protected-routes": () => import("./check-protected-routes"),
  "check:person-identifiers": () => import("./check-person-identifiers"),
  "check:convex-visibility": () => import("./check-convex-visibility"),
  "check:trust-boundary": () => import("./check-trust-boundary"),
  "check:convex-client-auth": () => import("./check-convex-client-auth"),
  "check:owned-tables-parity": () => import("./check-owned-tables-parity"),
  "check:safelink-suppression": () => import("./check-safelink-suppression"),
  "check:no-plain-next-link": () => import("./check-no-plain-next-link"),
  "check:app-navigation": () => import("./check-app-navigation-contract"),
  "check:navigation-accessibility": () => import("./check-navigation-accessibility"),
  "check:settings-responsive": () => import("./check-settings-responsive"),
  "check:connection-center": () => import("./check-connection-center"),
  "check:public-ai-truth": async () => (await import("./check-public-ai-truth")).check(),
  "check:truthful-workspace-states": () => import("./check-truthful-workspace-states"),
  "check:public-research-spine": () => import("./check-public-research-spine"),
  "check:sharp-trace": () => import("./check-sharp-trace"),
  "check:icons": async () => (await import("./icon-pack.mjs")).check(),
};

type Contract = keyof typeof contracts;

function isContract(name: string): name is Contract {
  return Object.hasOwn(contracts, name);
}

async function main(requested: string[]) {
  const names = new Set(requested.length > 0 ? requested : Object.keys(contracts));
  const unknown = [...names].filter((name) => !isContract(name));
  if (unknown.length > 0) {
    console.error(`Unknown contract: ${unknown.join(", ")}`);
    process.exitCode = 1;
    return;
  }

  const failed: Contract[] = [];
  for (const name of [...names].filter(isContract)) {
    const start = performance.now();
    try {
      await contracts[name]();
      console.log(`  ✓ ${name} (${Math.round(performance.now() - start)} ms)`);
    } catch (error) {
      console.error(`  ✗ ${name}`, error);
      failed.push(name);
    }
  }
  console.log(`${names.size - failed.length}/${names.size} contracts passed.`);
  if (failed.length > 0) {
    console.error(`Failed contracts: ${failed.join(", ")}`);
    process.exitCode = 1;
  }
}

void main(process.argv.slice(2));
