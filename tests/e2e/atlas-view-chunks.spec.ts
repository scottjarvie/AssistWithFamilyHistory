import { expect, test, type Page, type Route } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
type ResolveArgs = { path: string; kind: string; importer: string };
type FixtureBuilder = {
  onResolve(options: { filter: RegExp; namespace?: string }, callback: (args: ResolveArgs) => { path: string; namespace: string } | undefined): void;
  onLoad(options: { filter: RegExp; namespace: string }, callback: () => { contents: string; loader: string; resolveDir?: string }): void;
};
const { build } = createRequire(require.resolve("tsx/package.json"))("esbuild") as {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { path: string; text: string }[] }>;
};

// The real Visual Atlas with every view in its own browser chunk, served from synthetic responses so
// each chunk download can be held back or failed. Next's /app error boundary is mirrored: it renders
// the real app error page and its reset() renders the page again with the props it first loaded with.
const HARNESS = `
  import { Component } from "react";
  import { createRoot } from "react-dom/client";
  import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
  import { VisualAtlas } from "@/components/atlas/VisualAtlas";
  import { parseAtlasView } from "@/components/atlas/atlasViews";
  import AppError from "@/app/app/error";
  import { fixture } from "@/scripts/lib/atlasFixture";

  class SegmentErrorBoundary extends Component {
    state = { error: null };
    static getDerivedStateFromError(error) { return { error }; }
    render() {
      return this.state.error ? <AppError error={this.state.error} reset={() => this.setState({ error: null })} /> : this.props.children;
    }
  }
  const params = new URLSearchParams(location.search);
  const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
  createRoot(document.getElementById("root")).render(
    <AppRouterContext.Provider value={router}>
      <SegmentErrorBoundary>
        <VisualAtlas snapshot={fixture()} initialView={parseAtlasView(params.get("view") ?? undefined)} initialPersonId={params.get("person")} />
      </SegmentErrorBoundary>
    </AppRouterContext.Provider>);`;

let files: Map<string, string> | undefined;
async function atlasFiles() {
  if (files) return files;
  const result = await build({
    entryPoints: ["atlas-harness"],
    outdir: "atlas-chunks",
    bundle: true, splitting: true, write: false, platform: "browser", format: "esm", jsx: "automatic",
    entryNames: "[name]", chunkNames: "[name]-[hash]",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{ name: "atlas-harness", setup(builder: FixtureBuilder) {
      builder.onResolve({ filter: /^atlas-harness$/ }, () => ({ path: "atlas-harness", namespace: "atlas-harness" }));
      builder.onLoad({ filter: /^atlas-harness$/, namespace: "atlas-harness" }, () => ({ contents: HARNESS, loader: "tsx", resolveDir: process.cwd() }));
      // The browser build folds `typeof window` and drops the app's server-only require() calls.
      builder.onResolve({ filter: /.*/ }, (args) =>
        args.kind === "require-call" && args.importer.startsWith(process.cwd()) && !args.importer.includes("node_modules")
          ? { path: args.path, namespace: "server-only" }
          : undefined);
      builder.onLoad({ filter: /.*/, namespace: "server-only" }, () => ({ contents: "module.exports = {};", loader: "js" }));
    } }],
  });
  files = new Map(result.outputFiles.map((file) => [path.basename(file.path), file.text]));
  return files;
}

// Bundling the Atlas is the slow part; do it once, outside each test's time budget.
test.beforeAll(async () => {
  test.setTimeout(120_000);
  await atlasFiles();
});

const origin = "https://atlas.test";
const DESCENDANCY_CHUNK = /^DescendancyView-[\w-]+\.js$/;

async function serveAtlas(page: Page, descendancy: (route: Route, body: string) => Promise<void> | void) {
  const served = await atlasFiles();
  expect([...served.keys()].filter((name) => DESCENDANCY_CHUNK.test(name))).toHaveLength(1);
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/app/atlas") {
      return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/atlas-harness.js"></script>' });
    }
    const name = pathname.slice(1);
    const body = served.get(name);
    if (body === undefined) return route.fulfill({ status: 404, body: "" });
    if (DESCENDANCY_CHUNK.test(name)) return descendancy(route, body);
    return route.fulfill({ contentType: "text/javascript", body });
  });
}

test("a Lab toggle and a selection made while a view chunk downloads keep the requested view, URL and history", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  const held: (() => Promise<void>)[] = [];
  await serveAtlas(page, (route, body) => {
    held.push(() => route.fulfill({ contentType: "text/javascript", body }));
  });
  await page.goto(`${origin}/app/atlas?view=pedigree&person=ada`);
  const tab = (name: string) => page.getByRole("tablist", { name: "Primary views" }).getByRole("tab", { name });
  const lab = page.getByRole("button", { name: /Lab/ });
  await expect(tab("Pedigree")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Pedigree" })).toBeVisible();
  const entries = await page.evaluate(() => history.length);

  await tab("Descendancy").click();
  await expect.poll(() => held.length, { message: "the Descendancy chunk is held back" }).toBeGreaterThan(0);
  await expect(page).toHaveURL(`${origin}/app/atlas?view=descendancy&person=ada`);
  // The old view stays on screen while the new one downloads.
  await expect(page.getByRole("region", { name: "Pedigree" })).toBeVisible();

  await lab.click();
  await expect(lab).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("complementary", { name: "Dossier for Ada Reed" }).getByRole("button", { name: /Tom Reed/ }).first().click();
  await expect(page.getByRole("complementary", { name: "Dossier for Tom Reed" })).toBeVisible();

  for (const release of held.splice(0)) await release();
  await expect(page.getByRole("region", { name: "Descendancy" })).toBeVisible();
  await expect(tab("Descendancy")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "atlas-tab-descendancy");
  await expect(lab).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("complementary", { name: "Dossier for Tom Reed" })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/app/atlas?view=descendancy&person=ada`);
  expect(await page.evaluate(() => history.length), "one history entry for the tab switch").toBe(entries + 1);

  await page.goBack();
  await expect(page).toHaveURL(`${origin}/app/atlas?view=pedigree&person=ada`);
  await expect(tab("Pedigree")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Pedigree" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Try again after a view chunk fails to download fetches it again and opens the requested view", async ({ page }) => {
  let offline = true;
  let downloads = 0;
  await serveAtlas(page, (route, body) => {
    downloads += 1;
    return offline ? route.abort("internetdisconnected") : route.fulfill({ contentType: "text/javascript", body });
  });
  await page.goto(`${origin}/app/atlas?view=pedigree&person=ada`);
  const tab = (name: string) => page.getByRole("tablist", { name: "Primary views" }).getByRole("tab", { name });
  await expect(tab("Pedigree")).toHaveAttribute("aria-selected", "true");

  await tab("Descendancy").click();
  await expect(page.getByRole("heading", { name: "This view did not load" })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/app/atlas?view=descendancy&person=ada`);
  const failedDownloads = downloads;
  expect(failedDownloads).toBeGreaterThan(0);

  offline = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("region", { name: "Descendancy" })).toBeVisible();
  await expect(tab("Descendancy")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(`${origin}/app/atlas?view=descendancy&person=ada`);
  expect(downloads).toBeGreaterThan(failedDownloads);
});
