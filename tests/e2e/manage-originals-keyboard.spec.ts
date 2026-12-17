import { expect, test, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
const { build } = createRequire(require.resolve("tsx/package.json"))("esbuild") as {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};

let script: string;

declare global {
  interface Window {
    fileUpdates: [string, string][];
    fileLoads: number;
    finishUpdate: () => void;
  }
}
test.use({ offline: true });

test.beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { ManageOriginalsPanel } from "@/components/vault/ManageOriginalsPanel";

        const rows = [true, false].map((canTrimOriginal, index) => ({
          mediaId: "synthetic-" + index,
          title: canTrimOriginal ? "With trim" : "Without trim",
          type: "photo",
          canTrimOriginal,
          hasVaultOriginal: canTrimOriginal,
          originalBytes: canTrimOriginal ? 40 : 0,
          personLinks: [],
        }));
        const data = { rows, totalWithOriginals: 1 };
        const scenario = document.getElementById("root").dataset.scenario;
        let currentRows = rows;
        let finishUpdate;
        window.finishUpdate = () => finishUpdate();
        window.fileLoads = 0;
        window.fileUpdates = [];
        createRoot(document.getElementById("root")).render(
          <ManageOriginalsPanel initial={data} load={async () => {
              window.fileLoads++;
              if (scenario === "refresh-error") throw new Error("Synthetic refresh failure");
              return { rows: currentRows, totalWithOriginals: currentRows.filter(row => row.hasVaultOriginal).length };
            }}
            updateFile={async (id, operation) => {
              window.fileUpdates.push([id, operation]);
              if (!scenario || (scenario === "retry" && window.fileUpdates.length === 1)) {
                return { error: "Synthetic callback only" };
              }
              if (scenario === "delayed") await new Promise(resolve => { finishUpdate = resolve; });
              currentRows = operation === "delete"
                ? currentRows.filter(row => row.mediaId !== id)
                : currentRows.map(row => row.mediaId === id
                  ? { ...row, canTrimOriginal: false, hasVaultOriginal: false, originalBytes: 0 }
                  : row);
              return { result: { freedBytes: 0 } };
            }} />
        );
      `,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  script = bundle.outputFiles[0].text;
});

for (const [index, title] of ["With trim", "Without trim"].entries()) {
  for (const key of ["Enter", "Space"]) {
    test(`held Enter cannot delete a file (${title}), but fresh ${key} can`, async ({ page }) => {
      await page.setContent('<div id="root"></div>');
      await page.addScriptTag({ content: script });
      const updates = () => page.evaluate(() => window.fileUpdates);
      const row = page.getByRole("listitem").filter({ hasText: title });
      const otherRow = page.getByRole("listitem").filter({ hasNotText: title });
      const confirm = row.getByRole("button", { name: "Confirm delete" });

      const deleteFile = row.getByRole("button", { name: "Delete file" });
      await expect(deleteFile).toBeVisible();
      await deleteFile.focus();
      await page.keyboard.down("Enter");
      await expect(confirm).toBeFocused();
      for (let repeat = 0; repeat < 4; repeat++) {
        await page.keyboard.down("Enter");
      }
      await page.keyboard.up("Enter");

      expect(await updates()).toEqual([]);
      await expect(confirm).toBeFocused();
      await expect(otherRow.getByRole("button", { name: "Delete file" })).toBeEnabled();

      await page.keyboard.press(key);
      await expect(page.getByRole("alert")).toHaveText("Synthetic callback only");
      expect(await updates()).toEqual([[`synthetic-${index}`, "delete"]]);
      await expect(otherRow.getByRole("button", { name: "Delete file" })).toBeEnabled();
    });
  }
}

async function mount(page: Page, scenario: string) {
  await page.setContent(`<div id="root" data-scenario="${scenario}"></div><button>Outside panel</button>`);
  await page.addScriptTag({ content: script });
}

for (const operation of ["delete", "trim"]) {
  const triggerName = operation === "delete" ? "Delete file" : /Remove original/;
  const confirmName = operation === "delete" ? "Confirm delete" : "Confirm remove original";

  test(`repeated Enter on the ${operation} trigger does not open confirmation, fresh Enter and Space do`, async ({ page }) => {
    await mount(page, "success");
    const row = page.getByRole("listitem").filter({ hasText: "With trim" });
    const trigger = row.getByRole("button", { name: triggerName });
    const confirm = row.getByRole("button", { name: confirmName });
    // Start holding Enter on a stationary control, then move focus while it is down.
    await page.getByRole("button", { name: "Outside panel" }).focus();
    await page.keyboard.down("Enter");
    await trigger.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(trigger).toBeFocused();
    await expect(confirm).toHaveCount(0);

    await page.keyboard.down("Enter");
    await expect(confirm).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await page.evaluate(() => window.fileUpdates)).toEqual([]);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Space");
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Space");
    await expect(confirm).toHaveCount(0);
    expect(await page.evaluate(() => window.fileUpdates)).toEqual([["synthetic-0", operation]]);
  });
}

for (const scenario of ["success", "refresh-error"]) {
  test(`held confirmation Enter stays safe after deletion and focus restoration (${scenario})`, async ({ page }) => {
    await mount(page, scenario);
    const first = page.getByRole("listitem").filter({ hasText: "With trim" });
    const next = page.getByRole("listitem").filter({ hasText: "Without trim" });
    await first.getByRole("button", { name: "Delete file" }).focus();
    await page.keyboard.press("Enter");
    await expect(first.getByRole("button", { name: "Confirm delete" })).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(first).toHaveCount(0);
    if (scenario === "refresh-error") {
      await expect(page.getByRole("alert")).toHaveText("Could not refresh your files. Try again.");
    }
    await expect(next.getByRole("button", { name: "Delete file" })).toBeFocused();
    for (let repeat = 0; repeat < 4; repeat++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(page.getByRole("button", { name: "Confirm delete" })).toHaveCount(0);
    expect(await page.evaluate(() => window.fileUpdates)).toEqual([["synthetic-0", "delete"]]);

    await page.keyboard.press("Enter");
    await page.keyboard.down("Enter");
    await expect(next).toHaveCount(0);
    const filter = page.getByRole("button", { name: "All files" });
    await expect(filter).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await page.evaluate(() => window.fileLoads)).toBe(2);
  });
}

test("retrying a failed deletion on the last row focuses the preceding row", async ({ page }) => {
  await mount(page, "retry");
  const last = page.getByRole("listitem").filter({ hasText: "Without trim" });
  await last.getByRole("button", { name: "Delete file" }).focus();
  await page.keyboard.press("Enter");
  const confirm = last.getByRole("button", { name: "Confirm delete" });
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Synthetic callback only");
  await expect(confirm).toBeEnabled();
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(last).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete file" })).toBeFocused();
  expect(await page.evaluate(() => window.fileUpdates)).toEqual([
    ["synthetic-1", "delete"],
    ["synthetic-1", "delete"],
  ]);
});

test("completion leaves focus alone after the user tabs outside", async ({ page }) => {
  await mount(page, "delayed");
  const row = page.getByRole("listitem").filter({ hasText: "With trim" });
  await row.getByRole("button", { name: "Delete file" }).focus();
  await page.keyboard.press("Enter");
  await expect(row.getByRole("button", { name: "Confirm delete" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.fileUpdates.length)).toBe(1);
  await page.keyboard.press("Tab");
  const outside = page.getByRole("button", { name: "Outside panel" });
  await expect(outside).toBeFocused();
  await page.evaluate(() => window.finishUpdate());
  await expect(row).toHaveCount(0);
  await expect(outside).toBeFocused();
});

test("busy delete confirmation ignores mouse, Space, and DOM clicks", async ({ page }) => {
  await mount(page, "delayed");
  const row = page.getByRole("listitem").filter({ hasText: "With trim" });
  const confirm = row.getByRole("button", { name: "Confirm delete" });
  const updates = () => page.evaluate(() => window.fileUpdates);
  const expectedUpdates = [["synthetic-0", "delete"]];

  await row.getByRole("button", { name: "Delete file" }).click();
  await confirm.click();
  await expect(confirm).toHaveAttribute("aria-disabled", "true");
  await expect.poll(updates).toEqual(expectedUpdates);

  // Playwright's locator click waits for aria-disabled to clear.
  const bounds = await confirm.boundingBox();
  if (!bounds) throw new Error("Busy confirmation has no bounding box");
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Space");
  await confirm.evaluate(button => {
    if (!(button instanceof HTMLButtonElement)) {
      throw new Error("Expected confirmation to be a button");
    }
    button.click();
  });
  expect(await updates()).toEqual(expectedUpdates);

  await page.evaluate(() => window.finishUpdate());
  await expect(row).toHaveCount(0);
  await expect(page.getByText("File deleted.", { exact: true })).toBeVisible();
  expect(await updates()).toEqual(expectedUpdates);
});
