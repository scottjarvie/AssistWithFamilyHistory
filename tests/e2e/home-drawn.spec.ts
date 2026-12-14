import { test, expect } from "@playwright/test";

test("home sample fan, parts and ideas preserve keyboard focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Every family story starts with a clue.",
  );

  // Sample Fan Chart: keyboard arrow navigation updates both focus and inline ancestor card.
  const fan = page.getByRole("group", { name: /Example fan chart/ });
  const father = fan.getByRole("button", { name: /^Thomas Aldridge 1874,/ });
  await expect(father).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#fh-fan-card-name")).toHaveText("Thomas Aldridge");
  await father.focus();
  await page.keyboard.press("ArrowUp");
  await expect(
    fan.getByRole("button", { name: /^William Aldridge 1845,/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#fh-fan-card-name")).toHaveText(
    "William Aldridge",
  );

  // Parts lives inside the "More ways to use your research desk" disclosure.
  await page.locator(".fh-other-ways > summary").click();
  const parts = page.getByRole("group", { name: "Parts of family history" });
  await parts.getByRole("button", { name: "Name the household" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    parts.getByRole("button", { name: "Follow the question" }),
  ).toHaveAttribute("aria-pressed", "true");
  const opener = page
    .locator(".fh-desktop")
    .getByRole("button", { name: "1 idea →" });
  await opener.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("heading")).toHaveText(
    "Follow the question · 1 of 6 ideas",
  );
  await expect(
    page.getByRole("dialog").locator("details").first(),
  ).toHaveAttribute("open", "");
  await expect(
    page.getByRole("dialog").locator("details").first(),
  ).toContainText("One ancestor has stopped you for years");
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  const accordion = page.locator(".fh-accordion");
  await accordion
    .getByRole("button", { name: "Capture what you have" })
    .click();
  await expect(
    accordion.getByRole("button", { name: "Name the household" }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(
    accordion.getByRole("button", { name: "Capture what you have" }),
  ).toHaveAttribute("aria-expanded", "true");
  const phoneOpener = page
    .locator("#fh-panel-photo")
    .getByRole("button", { name: "1 idea →" });
  await phoneOpener.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(phoneOpener).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

for (const theme of ["light", "dark"] as const) {
  test(`signed-out home hydrates without theme warnings in ${theme} mode`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (
        message.type() === "error" ||
        message.type() === "warning" ||
        /hydrat/i.test(message.text())
      ) {
        errors.push(message.text());
      }
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(
      (value) => localStorage.setItem("family-history-home-theme", value),
      theme,
    );
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator(".fh-home")).toHaveClass(
      new RegExp(`\\b${theme}\\b`),
    );
    if (theme === "dark") {
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    } else {
      await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    }
    const initialBg = await page
      .locator(".fh-home")
      .evaluate((element) => getComputedStyle(element).backgroundColor);

    const nextTheme = theme === "light" ? "dark" : "light";
    // Appearance lives in the one top-right menu.
    const menu = page.getByRole("button", { name: "Open menu" });
    await menu.click();
    await page
      .getByRole("radiogroup", { name: "Appearance" })
      .getByRole("radio", { name: nextTheme === "dark" ? "Dark" : "Light" })
      .click();
    await expect(page.locator(".fh-home")).toHaveClass(
      new RegExp(`\\b${nextTheme}\\b`),
    );
    if (nextTheme === "dark") {
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    } else {
      await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    }
    const switchedBg = await page
      .locator(".fh-home")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(switchedBg).not.toBe(initialBg);
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();

    await page.getByRole("button", { name: "All 6 ideas →" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveClass(new RegExp(`\\b${nextTheme}\\b`));
    await expect(dialog.getByRole("heading")).toHaveText("All 6 ideas");
    expect(
      await dialog.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe(switchedBg);
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  });
}

for (const [path, label] of [
  ["/ai", "Connect your AI"],
  ["/about", "About"],
  ["/features", "Features"],
  ["/ideas-and-usage", "Ideas"],
  ["/roadmap", "Roadmap"],
  ["/privacy", "Privacy"],
] as const) {
  test(`dark home keeps consistent theme on client navigation to ${path}`, async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem("family-history-home-theme", "dark"),
    );
    const appearance = () =>
      page.locator("main").evaluate((main) => {
        const elements = [document.body, main, ...main.querySelectorAll("*")];
        return elements.map((element) => {
          const style = getComputedStyle(element);
          return [
            element.tagName,
            style.color,
            style.backgroundColor,
            style.backgroundImage,
            style.borderColor,
            style.colorScheme,
          ];
        });
      });
    await page.goto(path, { waitUntil: "networkidle" });
    const direct = await appearance();
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator(".fh-home")).toHaveClass(/\bdark\b/);
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.evaluate(() => {
      document.documentElement.dataset.navigationSentinel = "home";
    });
    await page.getByRole("link", { name: label, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator(".fh-hero")).toHaveCount(0);
    if (path !== "/ideas-and-usage") {
      await expect(page.locator(".fh-home")).toHaveCount(0);
    }
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    expect(
      await page.evaluate(
        () => document.documentElement.dataset.navigationSentinel,
      ),
    ).toBe("home");
    expect(await appearance()).toEqual(direct);
  });
}

test("stand-alone home links and fan wedges keep 44px targets on phones", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "networkidle" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);

  const links = page.locator(
    ".fh-home > nav a:visible, .fh-home footer a:visible, .fh-home .fh-ai-note a:visible, .fh-home a.fh-more:visible",
  );
  expect(await links.count()).toBeGreaterThan(10);
  for (const link of await links.all()) {
    const box = (await link.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }

  // The sample fan scrolls inside its stage at >= 520px so every wedge fits >= 44px touch targets.
  const fanWidth = await page
    .locator(".fh-fan-svg")
    .evaluate((svg) => svg.getBoundingClientRect().width);
  expect(fanWidth).toBeGreaterThanOrEqual(520);
  const fan = page.getByRole("group", { name: /Example fan chart/ });
  await fan.getByRole("button", { name: /^Hugh 1824, Hugh Muir,/ }).click();
  await expect(page.locator("#fh-fan-card-name")).toHaveText("Hugh Muir");
  await fan.getByRole("button", { name: /^Hannah\? abt\. 1823, Hannah Firth,/ }).click();
  await expect(page.locator("#fh-fan-card-name")).toHaveText("Hannah Firth");
});
