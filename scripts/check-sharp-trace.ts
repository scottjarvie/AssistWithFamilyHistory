import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

// next.config.ts keeps sharp/libvips out of every Next function trace. That is only safe while no
// module a Next route can reach imports sharp at runtime (type-only imports are erased).
const root = process.cwd();
const ROUTE_FILE = /^(page|layout|route|loading|error|global-error|not-found|template|default|sitemap|robots|manifest|icon|opengraph-image)\.(ts|tsx)$/;
const roots = ["proxy.ts", "middleware.ts", "instrumentation.ts"].filter((file) => existsSync(join(root, file)));
(function walk(dir: string) {
  for (const name of readdirSync(join(root, dir))) {
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) walk(path);
    else if (ROUTE_FILE.test(name)) roots.push(path);
  }
})("app");

const IMPORT = /(?:^|[^\w.])(?:import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?["']([^"']+)["']|(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;
function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? join(dirname(from), spec) : null;
  if (base === null) return null;
  for (const candidate of [base, ...["ts", "tsx", "js", "mjs"].map((ext) => `${base}.${ext}`), `${base}/index.ts`, `${base}/index.tsx`]) {
    if (existsSync(join(root, candidate)) && statSync(join(root, candidate)).isFile()) return relative(root, join(root, candidate));
  }
  return null;
}

const seen = new Set<string>();
const offenders: string[] = [];
for (const queue = [...roots]; queue.length; ) {
  const file = queue.pop()!;
  if (seen.has(file) || !/\.(ts|tsx|js|mjs)$/.test(file)) continue;
  seen.add(file);
  for (const match of readFileSync(join(root, file), "utf8").matchAll(IMPORT)) {
    if (match[1]) continue;
    const spec = match[2] ?? match[3];
    if (spec === "sharp" || spec.startsWith("sharp/") || spec.startsWith("@img/")) offenders.push(file);
    const next = resolve(file, spec);
    if (next) queue.push(next);
  }
}

assert(seen.size > 500, `sharp trace check reached only ${seen.size} modules; the walker is broken.`);
assert.deepEqual(offenders, [], `A Next route reaches sharp, which next.config.ts excludes from function traces: ${offenders.join(", ")}`);
assert(/outputFileTracingExcludes:[^\n]*node_modules\/sharp\/\*\*/.test(readFileSync(join(root, "next.config.ts"), "utf8")), "next.config.ts must keep sharp out of function traces.");
console.log(`check:sharp-trace passed (${seen.size} Next-reachable modules, none import sharp).`);
