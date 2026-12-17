import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
type FixtureBuilder = {
  onResolve(options: { filter: RegExp }, callback: () => { path: string; namespace: string }): void;
  onLoad(options: { filter: RegExp; namespace: string }, callback: () => { contents: string }): void;
};
const { build } = createRequire(require.resolve("tsx/package.json"))("esbuild") as {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>;
};

test("person media picker preserves keyboard focus through plan checks and uploads", async ({ page }) => {
  const bundle = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { MediaPrivacyReviewPanel } from "@/components/vault/MediaPrivacyReviewPanel";
        createRoot(document.getElementById("root")).render(
          <MediaPrivacyReviewPanel personId="synthetic-person" media={[]} />
        );`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{ name: "synthetic-media-picker", setup(builder: FixtureBuilder) {
      builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "picker" }));
      builder.onLoad({ filter: /^navigation$/, namespace: "picker" }, () => ({
        contents: "export function useRouter() { return { refresh() {} }; } export function usePathname() { return '/app/people/synthetic'; }",
      }));
      builder.onResolve({ filter: /^@\/lib\/media\/browserUploadClient$/ }, () => ({ path: "upload", namespace: "picker" }));
      builder.onLoad({ filter: /^upload$/, namespace: "picker" }, () => ({
        contents: `export async function uploadVaultMediaFile({ file }) {
          const response = await fetch("/synthetic-upload", { method: "POST", body: file.name });
          return { ok: response.ok };
        }`,
      }));
    } }],
  });

  page.on("pageerror", error => { throw error; });
  const origin = "https://media-picker.test";
  const checks: number[] = [];
  const uploads: (string | null)[] = [];
  const checkGate = Promise.withResolvers<void>();
  const uploadGate = Promise.withResolvers<void>();
  const checkGateAfterTab = Promise.withResolvers<void>();
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({
      contentType: "text/html",
      body: '<div id="root"></div><button>Next control</button>',
    });
    if (url.pathname === "/api/media/upload/check-pick") {
      const { count } = route.request().postDataJSON();
      checks.push(count);
      if (count === 51) {
        await checkGate.promise;
        return route.fulfill({ status: 413, json: { error: "Your Free plan allows up to 50 files per selection." } });
      }
      if (count === 50) return route.fulfill({ json: { approved: true } });
      if (count === 2) await checkGateAfterTab.promise;
      return route.abort("failed");
    }
    if (url.pathname === "/synthetic-upload") {
      uploads.push(route.request().postData());
      await uploadGate.promise;
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });

  try {
    await page.goto(origin);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });

    const trigger = page.getByRole("button", { name: /^(Upload files|Uploading…)$/ });
    const next = page.getByRole("button", { name: "Next control" });
    const input = page.locator('input[type="file"]');
    const alert = page.getByRole("alert");
    await input.evaluate((element: HTMLInputElement) => {
      const click = element.click.bind(element);
      element.dataset.activations = "0";
      element.click = () => {
        element.dataset.activations = String(Number(element.dataset.activations) + 1);
        click();
      };
    });

    const pick = async (count: number) => {
      await expect(trigger).toHaveText("Upload files");
      await expect(trigger).toBeFocused();
      const chooser = page.waitForEvent("filechooser");
      await page.keyboard.press("Enter");
      await (await chooser).setFiles(Array.from({ length: count }, (_, index) => ({
        name: `synthetic-${index}.txt`, mimeType: "text/plain", buffer: Buffer.from("synthetic"),
      })));
    };

    const expectBusy = async (activations: string) => {
      await expect(input).toBeDisabled();
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Space");
      await expect(input).toHaveAttribute("data-activations", activations);
    };

    await page.keyboard.press("Tab");
    await pick(51);
    await expect.poll(() => checks).toEqual([51]);
    await expectBusy("1");
    checkGate.resolve();
    await expect(alert).toContainText("Your Free plan allows up to 50 files");
    await expect(trigger).toHaveText("Upload files");
    await expect(trigger).toBeFocused();
    expect(uploads).toEqual([]);

    await pick(50);
    await expect.poll(() => uploads).toEqual(["synthetic-0.txt"]);
    await expectBusy("2");
    uploadGate.resolve();
    await expect(trigger).toHaveText("Upload files");
    await expect(trigger).toBeFocused();
    await expect(alert).toBeEmpty();
    expect(uploads).toEqual(Array.from({ length: 50 }, (_, index) => `synthetic-${index}.txt`));

    await pick(1);
    await expect(alert).toContainText("Your plan could not be verified");
    await expect(trigger).toHaveText("Upload files");
    await expect(trigger).toBeFocused();

    await pick(2);
    await expect.poll(() => checks).toEqual([51, 50, 1, 2]);
    await expectBusy("4");
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Tab");
    checkGateAfterTab.resolve();
    await expect(alert).toContainText("Your plan could not be verified");
    await expect(trigger).toHaveText("Upload files");
    await expect(next).toBeFocused();
    expect(uploads).toHaveLength(50);
  } finally {
    checkGate.resolve();
    uploadGate.resolve();
    checkGateAfterTab.resolve();
  }
});
