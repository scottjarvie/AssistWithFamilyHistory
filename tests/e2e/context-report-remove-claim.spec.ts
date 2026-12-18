import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
const { buildSync } = createRequire(require.resolve("tsx/package.json"))("esbuild") as {
  buildSync(options: Record<string, unknown>): { outputFiles: { text: string }[] };
};

test("Remove claim deletes one draft per Enter or Space press", async ({ page }) => {
  const bundle = buildSync({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
        import { ContextReportForm } from "@/components/vault/ContextReportForm";
        createRoot(document.getElementById("root")).render(
          <AppRouterContext.Provider value={{}}>
            <ContextReportForm placeName="Synthetic town" />
          </AppRouterContext.Provider>
        );`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  }).outputFiles[0].text;

  const origin = "https://context-report.test";
  await page.route("**/*", route => route.abort());
  await page.route(`${origin}/`, route =>
    route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' })
  );
  await page.goto(origin);
  await page.addScriptTag({ content: bundle });

  const category = page.locator("details", { has: page.locator("summary", { hasText: "Scope and time window" }) });
  const addClaim = category.getByRole("button", { name: "Add claim", exact: true });
  const removeClaim = category.getByRole("button", { name: "Remove claim", exact: true });
  const drafts = category.getByPlaceholder("The town economy was shaped by quarrying through the 1880s.");
  const claims = ["Quarry opened", "Railway arrived", "Library opened", "Market moved", "School expanded"];

  for (const [index, claim] of claims.entries()) {
    await addClaim.click();
    await drafts.nth(index).fill(claim);
  }

  await removeClaim.first().focus();
  await page.keyboard.down("Enter");
  await expect(removeClaim.first()).toBeFocused();
  // Further downs before keyup arrive as native repeat events in Chromium.
  for (let repeat = 0; repeat < 3; repeat++) {
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
  await expect(drafts).toHaveCount(4);
  await expect(drafts.first()).toHaveValue(claims[1]);

  for (const remaining of [3, 2]) {
    await page.keyboard.press("Enter");
    await expect(drafts).toHaveCount(remaining);
    await expect(drafts.first()).toHaveValue(claims[claims.length - remaining]);
  }

  await page.keyboard.press("Space");
  await expect(drafts).toHaveCount(1);
  await expect(drafts.first()).toHaveValue(claims[4]);
  await expect(removeClaim.first()).toBeFocused();

  await addClaim.click();
  await removeClaim.last().focus();
  await page.keyboard.down("Enter");
  await expect(addClaim).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(drafts).toHaveCount(1);
  await expect(drafts.first()).toHaveValue(claims[4]);

  await removeClaim.first().focus();
  await page.keyboard.down("Enter");
  await expect(addClaim).toBeFocused();
  for (let repeat = 0; repeat < 3; repeat++) {
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
  await expect(drafts).toHaveCount(0);
  await expect(addClaim).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(drafts).toHaveCount(1);
});
