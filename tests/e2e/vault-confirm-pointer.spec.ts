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
    settleFile: (failure?: string) => void;
  }
}
test.use({ offline: true });

test.beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { ManageOriginalsPanel } from "@/components/vault/ManageOriginalsPanel";

        import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
        import { ContextReportForm } from "@/components/vault/ContextReportForm";

        document.addEventListener("mousedown", event => {
          if (!event.target.closest("button")) return;
          event.preventDefault();
          document.activeElement?.blur();
        }, true);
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
        let currentRows = rows;
        window.fileUpdates = [];
        createRoot(document.getElementById("root")).render(
          <AppRouterContext.Provider value={{}}>
          <ManageOriginalsPanel initial={data}
            load={async () => ({ ...data, rows: currentRows })}
            updateFile={async (id, operation) => {
              window.fileUpdates.push([id, operation]);
              const failure = await new Promise(resolve => { window.settleFile = resolve; });
              if (failure === "throw") throw new Error("Synthetic failure");
              if (failure) return { error: failure };
              currentRows = operation === "delete"
                ? currentRows.filter(row => row.mediaId !== id)
                : currentRows.map(row => row.mediaId === id
                  ? { ...row, canTrimOriginal: false, hasVaultOriginal: false, originalBytes: 0 }
                  : row);
              return { result: { freedBytes: 0 } };
            }} />
          <ContextReportForm placeName="Synthetic town" />
          </AppRouterContext.Provider>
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

test.beforeEach(async ({ page }) => {
  await page.setContent('<div id="root"></div><button>Outside</button>');
  await page.addScriptTag({ content: script });
});

async function openConfirmation(page: Page, operation: string) {
  const row = page.locator("[data-media-id]").first();
  await row.getByRole("button", { name: operation === "delete" ? "Delete file" : /Remove original/ }).click();
  const confirm = row.getByRole("button", { name: /^Confirm / });
  await expect(confirm).toBeFocused();
  return confirm;
}

for (const operation of ["delete", "trim"]) {
  for (const failure of ["", "retry", "throw"]) {
    test(`same-task ${operation} confirmation runs once (${failure || "success"})`, async ({ page }) => {
      const confirm = await openConfirmation(page, operation);
      const updates = () => page.evaluate(() => window.fileUpdates);
      const call = ["synthetic-0", operation];
      await confirm.evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
      expect(await updates()).toEqual([call]);
      await expect(confirm).toHaveAttribute("aria-disabled", "true");
      if (failure) {
        await page.evaluate(reason => window.settleFile(reason), failure);
        await expect(page.getByRole("alert")).toBeVisible();
        await expect(confirm).toBeEnabled();
        await confirm.click();
        await expect(confirm).toHaveAttribute("aria-disabled", "true");
      }
      await page.evaluate(() => window.settleFile());
      await expect(page.getByText(operation === "delete" ? "File deleted." : /Original removed\./)).toBeVisible();
      expect(await updates()).toEqual(failure ? [call, call] : [call]);
    });
  }
}
