import { expect, test, type Page } from "@playwright/test";

// Uses the isolated first-start fixture documented in scripts/README.md.
// No sign-in, private reads, writes or production service is involved.
test.use({
  baseURL: process.env.FIRST_START_BASE_URL ?? "http://127.0.0.1:3444",
  locale: "en-US",
  timezoneId: "America/Phoenix",
  hasTouch: true,
});

async function visit(page: Page, query: string) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error" && /hydrat/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/stats" + query);
  await page.waitForFunction(() => {
    const trigger = document.querySelector("main button");
    return trigger && Object.keys(trigger).some(key => key.startsWith("__reactProps"));
  });
  expect(errors).toEqual([]);
}

test("tabs preserve URL parameters, browser navigation, keyboard focus and hidden panel state", async ({ page }) => {
  await visit(page, "?theme=dark&view=unknown#saved");
  const tabs = page.getByRole("tablist", { name: "Your stats" });
  const tab = (name: string) => tabs.getByRole("tab", { name });
  async function selected(name: string) {
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toHaveAccessibleName(name);
    await expect(page.getByRole("tabpanel")).toHaveAttribute("id", (await tab(name).getAttribute("aria-controls"))!);
  }
  await selected("Overview");
  await tab("Overview").press("ArrowRight");
  await selected("Activity & AI");
  await expect(tab("Activity & AI")).toBeFocused();
  await expect(page).toHaveURL(/theme=dark&view=activity#saved$/);
  await page.getByRole("searchbox").fill("census");
  await tab("Storage").click();
  await selected("Storage");
  await page.goBack();
  await selected("Activity & AI");
  await expect(page.getByRole("searchbox")).toHaveValue("census");
  await page.goForward();
  await selected("Storage");
  await tab("Storage").press("Home");
  await selected("Overview");
  await tab("Overview").press("End");
  await selected("Storage");
  await tab("Storage").press("ArrowRight");
  await selected("Overview");
  await tab("Overview").press("ArrowLeft");
  await selected("Storage");
});

test("UTC buckets drill into matching rows, including empty periods and kind-specific bars", async ({ page }) => {
  await visit(page, "?view=activity");
  const rows = page.locator("[data-activity-entry]");
  const chart = page.getByRole("button", { name: /All activity ·/ });
  const tip = page.getByRole("tooltip");
  await expect(chart).toHaveCount(8);
  await chart.last().hover();
  await expect(tip).toHaveText("All activity · Dec 30, 2024 – Jan 5, 2025 UTC · 2 entries · in progress");
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await chart.nth(6).focus();
  await expect(tip).toContainText("Dec 23, 2024 – Dec 29, 2024 UTC · 1 entry");
  await chart.nth(6).press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Port register");
  await chart.first().click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByText("No loaded entries match these filters.")).toBeVisible();
  await page.getByRole("button", { name: /Clear period/ }).click();
  await expect(rows).toHaveCount(4);
  await chart.last().tap();
  await expect(rows).toHaveCount(2);
  await expect(tip).toContainText("in progress");
  for (const grain of ["Day", "Month", "Year", "Week"]) {
    await page.getByRole("button", { name: grain, exact: true }).click();
    await expect(page.getByRole("button", { name: /Clear period/ })).toHaveCount(0);
    await chart.last().click();
    await expect(rows).toHaveCount(grain === "Week" ? 2 : 1);
  }
  await page.getByRole("button", { name: /^Notes 1$/ }).click();
  await page.getByRole("button", { name: /Notes · .*in progress/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Archive notes");
});

test("history and the standalone research ledger sort and search across months", async ({ page }) => {
  for (const query of ["?view=activity", "?research=1"]) {
    await visit(page, query);
    const rows = page.locator("[data-activity-entry]");
    await expect(rows.first()).toContainText("Census transcription");
    await page.getByRole("combobox", { name: "Sort by" }).selectOption("Oldest");
    await expect(rows.first()).toContainText("Bulk arrival");
    await page.getByRole("combobox", { name: "Sort by" }).selectOption("Kind");
    await expect(rows.nth(1)).toContainText("Archive notes");
    await page.getByRole("searchbox").fill("SYNTHETIC");
    await expect(rows).toHaveCount(1);
    await page.getByRole("searchbox").clear();
    if (query.includes("research")) {
      await page.getByRole("group", { name: "Activity author" }).getByText("AI", { exact: true }).click();
      await expect(rows).toHaveCount(2);
      await page.getByText("Pick dates", { exact: true }).click();
      await page.getByLabel("Activity range start").fill("2024-12-30");
      await expect(rows).toHaveCount(1);
      await page.getByRole("button", { name: "Clear date range" }).click();
      await expect(rows).toHaveCount(2);
    } else {
      await page.getByLabel("View by").selectOption({ label: "Your AI" });
      await expect(rows).toHaveCount(2);
      await page.getByLabel("History kind").selectOption({ label: "Sources" });
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("Port register");
      await page.getByLabel("View by").selectOption({ label: "You" });
      await expect(rows).toContainText("Census transcription");
    }
  }
});

test("opening a dialog skips its timestamp, which remains keyboard accessible", async ({ page }) => {
  await visit(page, "");
  await page.getByText("Show update").click();
  const dialog = page.getByRole("dialog");
  const timestamp = dialog.locator("[data-relative-time]");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(timestamp).toBeFocused();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

for (const width of [320, 390, 1280]) {
  test(`tabs, tooltips and long activity rows stay in a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await visit(page, "?view=activity" + (width === 390 ? "&theme=dark" : ""));
    const timestamp = page.locator("[data-relative-time]").first();
    const tip = page.getByRole("tooltip");
    async function fits() {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
      if (await tip.isVisible()) {
        const box = (await tip.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(7);
        expect(box.x + box.width).toBeLessThanOrEqual(width - 7);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(800);
      }
    }
    await expect(timestamp).toHaveText("Jan 1, 2025");
    await timestamp.focus();
    await expect(tip).toContainText(/January 1, 2025.*5:00:00 AM MST/);
    await fits();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await timestamp.tap();
    await expect(tip).toBeVisible();
    await page.getByText("Census transcription").tap();
    await expect(tip).toHaveCount(0);
    await timestamp.hover();
    await expect(tip).toBeVisible();
    const bars = page.getByRole("button", { name: /All activity ·/ });
    for (const bar of [bars.first(), bars.last()]) {
      await bar.tap();
      await expect(tip).toBeVisible();
      await fits();
    }
    for (const name of ["Storage", "Overview", "Activity & AI"]) {
      await page.getByRole("tab", { name }).tap();
      await expect(page.getByRole("tabpanel")).toHaveAccessibleName(name);
      await fits();
    }
  });
}

test("recent times advance in place and switch to a local date at 30 days", async ({ page }) => {
  const updated = Date.UTC(2025, 0, 1, 12);
  await page.clock.install({ time: updated });
  await visit(page, "?view=activity");
  const timestamp = page.locator("[data-relative-time]").first();
  await expect(timestamp).toHaveText("just now");
  await page.clock.fastForward(60_000);
  await expect(timestamp).toHaveText("1m ago");
  await page.clock.fastForward(15 * 86_400_000);
  await expect(timestamp).toHaveText("15d ago");
  await page.clock.fastForward(15 * 86_400_000);
  await expect(timestamp).toHaveText("Jan 1, 2025");
});
