import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
const { build } = createRequire(require.resolve("tsx/package.json"))("esbuild") as {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};

let script: string;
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
        window.fileUpdates = [];
        createRoot(document.getElementById("root")).render(
          <ManageOriginalsPanel initial={data} load={async () => data}
            updateFile={async (id, operation) => {
              window.fileUpdates.push([id, operation]);
              return { error: "Synthetic callback only" };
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
      const updates = () => page.evaluate(() => (
        window as typeof window & { fileUpdates: [string, string][] }
      ).fileUpdates);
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
