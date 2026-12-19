import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
const { buildSync } = createRequire(require.resolve("tsx/package.json"))("esbuild") as {
  buildSync(options: Record<string, unknown>): { outputFiles: { text: string }[] };
};

test.use({ viewport: { width: 360, height: 800 } });

test.beforeEach(async ({ page }) => {
  const bundle = buildSync({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { AdminChrome } from "@/components/admin/AdminChrome";
        import { FriendProPasses } from "@/components/v2/admin/FriendProPasses";
        createRoot(document.getElementById("root")).render(
          <AdminChrome status="admin" lights={[]}><FriendProPasses /></AdminChrome>
        );`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  }).outputFiles[0].text;

  await page.route("**/*", route => route.abort());
  await page.route("https://admin.test/", route =>
    route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }));
  await page.route("https://admin.test/api/usage-limits/pro-passes?*", route =>
    route.fulfill({ json: route.request().url().includes("kind=count")
      ? { counts: { all: 0, live: 0, active: 0, expiring_soon: 0, expired: 0, revoked: 0 }, exact: true }
      : { page: [], isDone: true, continueCursor: "" } }));
  await page.goto("https://admin.test/");
  await page.addStyleTag({ path: "components/admin/commandCenter/admin-command-center.css" });
  await page.addStyleTag({ path: "app/admin/family-history-admin.css" });
  await page.addScriptTag({ content: bundle });
});

test("a 30-day pass keeps the duration-neutral heading", async ({ page }) => {
  await page.getByRole("radio", { name: "30 days" }).check();
  await expect(page.getByRole("button", { name: "Give 30 days of Pro" })).toBeVisible();
  await expect(page.locator(".pro-pass-admin h2")).toHaveText("Give a Friend & Tester Pro Pass");
});

test("the last admin tab scrolls fully into view at 360px", async ({ page }) => {
  const tabs = page.locator(".acc-nav-list");
  const last = tabs.getByRole("link").last();
  await expect(tabs.getByRole("link", { name: "Overview" })).toBeInViewport();
  await expect(last).toHaveText("API Operator");
  await expect(last).not.toBeInViewport();
  await tabs.hover();
  await page.mouse.wheel(1500, 0);
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await tabs.evaluate(list => list.scrollLeft)).toBeGreaterThan(0);
});
