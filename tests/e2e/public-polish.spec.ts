import { expect, test } from "@playwright/test";

test("Ideas starts with all depths and copies only the chosen prompt", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/ideas-and-usage");
  const filters = page.getByRole("group", { name: "Filter prompts by depth" });
  const all = filters.getByRole("button", { name: "All" });
  const rows = page.getByRole("list", { name: "Prompts to try with your connected AI" }).getByRole("listitem");
  await expect(all).toHaveAttribute("aria-pressed", "true");
  const levels = await rows.evaluateAll(items => items.map(item => item.dataset.level));
  expect(levels).toEqual(["1", "1", "2", "2", "3", "3"]);
  await filters.getByRole("button", { name: "Deep" }).click();
  await expect(rows).toHaveCount(2);
  const first = rows.first();
  await first.getByRole("button", { name: "Copy prompt: The move west" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await first.locator("p").innerText());
  await all.click();
  await expect(rows).toHaveCount(levels.length);
});

test("release clocks follow the individual disclosure and reading depth", async ({ page }) => {
  await page.goto("/updates");
  const first = page.getByRole("article").first();
  const time = first.locator("time");
  await expect(time).not.toHaveText(/\d:\d/);
  await first.getByRole("button", { name: /Read more/ }).click();
  await expect(time).toHaveText(/\d:\d/);
  await first.getByRole("button", { name: /Show less/ }).click();
  await expect(time).not.toHaveText(/\d:\d/);
  await page.getByRole("button", { name: "Learn the changes" }).click();
  await expect(time).toHaveText(/\d:\d/);
  await page.getByRole("button", { name: "Quick read" }).click();
  await expect(time).not.toHaveText(/\d:\d/);
});

test("feedback keeps email alongside Send at 320px without a second invitation", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/feedback");
  await expect(page.getByRole("contentinfo").getByText("Give us feedback")).toHaveCount(0);
  const email = await page.getByRole("main").getByRole("link", { name: /support@/ }).boundingBox();
  const send = await page.getByRole("button", { name: "Send", exact: true }).boundingBox();
  if (!email || !send) throw new Error("Missing feedback controls");
  expect(email.x + email.width).toBeLessThanOrEqual(send.x);
  expect(Math.abs(email.y + email.height / 2 - send.y - send.height / 2)).toBeLessThan(12);
});
