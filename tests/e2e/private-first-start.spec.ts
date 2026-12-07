import { expect, test, type Page, type Route } from "@playwright/test";

// Drives the real first-start form inside the dev-only fixture route, with the
// app's real stylesheet and theme tokens. Both API calls are intercepted with
// synthetic responses, so nothing is written anywhere. The Convex suite
// separately proves first-start operation replay and Queue idempotency.
//
//   pnpm dev   (or PORT=<n> next dev --webpack)
//   FIRST_START_BASE_URL=http://localhost:<n> pnpm exec playwright test tests/e2e/private-first-start.spec.ts --browser=chromium --workers=1

test.use({ baseURL: process.env.FIRST_START_BASE_URL ?? "http://localhost:3443" });

// Guard proof: start a second dev server whose Convex URL is configured (a
// synthetic, unreachable *.convex.cloud host is enough) and point this at it.
//   NEXT_PUBLIC_CONVEX_URL=https://synthetic-guard.convex.cloud next dev --webpack --port <m>
//   FIRST_START_CONFIGURED_BASE_URL=http://localhost:<m> ... --grep "configured vault"
test("the dev fixture refuses to open against a configured vault", async ({ request }) => {
  const configured = process.env.FIRST_START_CONFIGURED_BASE_URL;
  test.skip(!configured, "Set FIRST_START_CONFIGURED_BASE_URL to a dev server with a configured Convex URL.");
  const response = await request.get(`${configured}/design-council-preview?surface=first-start`);
  expect(response.status()).toBe(404);
  expect(await response.text()).not.toContain("Who belongs in this first connection?");
});

const SAVED = {
  success: true,
  startingPersonId: "synthetic-start",
  relatedPersonId: "synthetic-related",
  relationshipId: "synthetic-relationship",
  deduplicated: false,
  personPath: "/app/people/synthetic-start",
};

type Calls = { firstStart: Record<string, unknown>[]; queue: Record<string, unknown>[] };

async function intercept(
  page: Page,
  handlers: { firstStart: (route: Route, attempt: number) => Promise<void>; queue: (route: Route, attempt: number) => Promise<void> },
) {
  const calls: Calls = { firstStart: [], queue: [] };
  await page.route("**/api/first-start", async (route) => {
    calls.firstStart.push(route.request().postDataJSON());
    await handlers.firstStart(route, calls.firstStart.length);
  });
  await page.route("**/api/queue", async (route) => {
    calls.queue.push(route.request().postDataJSON());
    await handlers.queue(route, calls.queue.length);
  });
  return calls;
}

const saveOk = (route: Route) => route.fulfill({ status: 201, json: SAVED });
const queueOk = (route: Route) => route.fulfill({ status: 201, json: { success: true, surfaceState: "ready", item: { _id: "synthetic-queue-item" }, deduplicated: false } });

async function openForm(page: Page, theme: "light" | "dark" = "light") {
  await page.goto(`/design-council-preview?surface=first-start${theme === "dark" ? "&theme=dark" : ""}`);
  await expect(page.getByRole("heading", { name: "Who belongs in this first connection?" })).toBeVisible();
  // Interact only after React has hydrated the form.
  await page.waitForFunction(() => {
    const input = document.querySelector("#first-given");
    return Boolean(input && Object.keys(input).some((key) => key.startsWith("__reactProps")));
  });
}

async function completeDetails(page: Page, { handoff }: { handoff: boolean }) {
  await page.locator("#first-given").fill("Ada");
  await page.locator("#first-surname").fill("Synthetic");
  await page.locator('input[name="first-living"][value="deceased"]').check();
  await page.locator("#related-given").fill("Ben");
  await page.locator("#related-surname").fill("Synthetic");
  await page.locator('input[name="related-living"][value="deceased"]').check();
  if (handoff) {
    await page.getByRole("checkbox").check();
    await page.locator("#handoff-directive").fill("[W5 synthetic] Compare sources for this relationship.");
  }
  await page.getByRole("button", { name: "Review this connection" }).click();
  await expect(page.getByRole("heading", { name: "Review before saving" })).toBeFocused();
}

const savedHeading = (page: Page) => page.getByRole("heading", { name: "Your first family connection is saved." });
const personLink = (page: Page) => page.getByRole("link", { name: "Open Ada Synthetic's workspace" });

const HANDOFF_CASES = [
  {
    name: "network rejection",
    respond: (route: Route) => route.abort("failed"),
    copy: "We could not confirm whether your optional AI handoff reached Your Queue.",
  },
  {
    name: "bare server error",
    respond: (route: Route) => route.fulfill({ status: 503, json: { success: false, error: "Synthetic outage" } }),
    copy: "We could not confirm whether your optional AI handoff reached Your Queue.",
  },
  {
    name: "known refusal",
    respond: (route: Route) => route.fulfill({ status: 400, json: { success: false, outcome: "not_saved", error: "Invalid Queue directive" } }),
    copy: "Your optional AI handoff was not added to Your Queue.",
  },
] as const;

for (const failure of HANDOFF_CASES) {
  test(`a handoff ${failure.name} keeps the saved confirmation, link and a scoped retry`, async ({ page }) => {
    const calls = await intercept(page, {
      firstStart: saveOk,
      queue: (route, attempt) => attempt === 1
        ? failure.respond(route)
        : queueOk(route),
    });
    await openForm(page);
    await completeDetails(page, { handoff: true });
    await page.getByRole("button", { name: "Save this private connection" }).click();

    await expect(savedHeading(page)).toBeVisible();
    await expect(personLink(page)).toHaveAttribute("href", "/app/people/synthetic-start");
    const alert = page.locator("main").getByRole("alert");
    await expect(alert).toContainText("Your family records are saved.");
    await expect(alert).toContainText(failure.copy);
    // Never invite a second, hand-made directive: the scoped retry is the path.
    await expect(alert).not.toContainText(/create it|add it again|later from Your Queue/i);
    await expect(page.getByText("Failed to fetch")).toHaveCount(0);

    await page.getByRole("button", { name: "Retry the AI handoff only" }).click();
    const waiting = page.getByText("Your chosen handoff is waiting in Your Queue.");
    await expect(waiting).toBeVisible();
    await expect(waiting).toBeFocused();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await expect(personLink(page)).toBeVisible();

    expect(calls.firstStart).toHaveLength(1);
    expect(calls.queue).toHaveLength(2);
    const operationId = calls.firstStart[0].operationId;
    expect(calls.queue.map((body) => body.idempotencyKey)).toEqual([`${operationId}:first-handoff`, `${operationId}:first-handoff`]);
    expect(calls.queue[1]).toEqual(calls.queue[0]);
    expect(calls.queue[1].context).toEqual([
      { kind: "person", refId: "synthetic-start" },
      { kind: "person", refId: "synthetic-related" },
      { kind: "relationship", refId: "synthetic-relationship" },
    ]);
  });
}

test("a successful handoff and a save without a handoff both confirm normally", async ({ page }) => {
  const calls = await intercept(page, {
    firstStart: saveOk,
    queue: (route) => queueOk(route),
  });
  await openForm(page);
  await completeDetails(page, { handoff: true });
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(savedHeading(page)).toBeFocused();
  await expect(page.getByText("Your chosen handoff is waiting in Your Queue.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry the AI handoff only" })).toHaveCount(0);

  await openForm(page);
  await completeDetails(page, { handoff: false });
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(savedHeading(page)).toBeFocused();
  await expect(page.getByRole("link", { name: "Connect your AI later" })).toBeVisible();
  expect(calls.firstStart).toHaveLength(2);
  expect(calls.queue).toHaveLength(1);
});

const reviewIntro = (page: Page) => page.getByRole("heading", { name: "Review before saving" }).locator("xpath=following-sibling::p[1]");
const FRESH_REVIEW = "Nothing has been written yet. Correct anything now, or cancel without leaving a record.";
const UNCONFIRMED_REVIEW = "An earlier save could not be confirmed, so it may already be in your workspace.";

test("an unconfirmed save stays on Review with honest copy, never sends the handoff, and retries the same operation", async ({ page }) => {
  const calls = await intercept(page, {
    firstStart: (route, attempt) => attempt === 1
      ? route.abort("failed")
      : attempt === 2
        // The route's own uncertain answer after its Convex call failed.
        ? route.fulfill({ status: 503, json: { success: false, outcome: "unknown", error: "We could not confirm whether this save finished.", details: "Save again with the same request. It cannot create a second copy." } })
        : attempt === 3
          ? route.fulfill({ status: 504, contentType: "text/html", body: "<h1>Synthetic gateway timeout</h1>" })
          : saveOk(route),
    queue: (route) => queueOk(route),
  });
  await openForm(page);
  await completeDetails(page, { handoff: true });
  await expect(reviewIntro(page)).toHaveText(FRESH_REVIEW);
  const save = page.getByRole("button", { name: "Save this private connection" });
  const alert = page.locator("main").getByRole("alert");

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await save.click();
    await expect(alert).toContainText("We could not confirm the save.");
    await expect(alert).not.toContainText(/Nothing was saved/i);
    await expect(reviewIntro(page)).toContainText(UNCONFIRMED_REVIEW);
    await expect(page.getByText(FRESH_REVIEW)).toHaveCount(0);
    await expect(savedHeading(page)).toHaveCount(0);
    expect(calls.queue).toHaveLength(0);
  }

  await save.click();
  await expect(savedHeading(page)).toBeVisible();
  expect(calls.firstStart).toHaveLength(4);
  expect(new Set(calls.firstStart.map((body) => body.operationId)).size).toBe(1);
  expect(calls.queue).toHaveLength(1);
});

test("a known refusal says nothing was saved and keeps the fresh Review copy", async ({ page }) => {
  const calls = await intercept(page, {
    firstStart: (route, attempt) => attempt === 1
      ? route.fulfill({ status: 503, json: { success: false, outcome: "not_saved", error: "Vault backend request failed", details: "Nothing was saved. Review the form and try again." } })
      : saveOk(route),
    queue: (route) => queueOk(route),
  });
  await openForm(page);
  await completeDetails(page, { handoff: true });
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("Vault backend request failed Nothing was saved. Review the form and try again.");
  await expect(reviewIntro(page)).toHaveText(FRESH_REVIEW);
  expect(calls.queue).toHaveLength(0);
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(savedHeading(page)).toBeVisible();
  expect(calls.firstStart[0].operationId).toBe(calls.firstStart[1].operationId);
});

test("correcting the details after a refused save starts a new operation", async ({ page }) => {
  const calls = await intercept(page, {
    firstStart: (route, attempt) => attempt === 1 ? route.fulfill({ status: 400, json: { success: false, outcome: "not_saved" } }) : saveOk(route),
    queue: (route) => queueOk(route),
  });
  await openForm(page);
  await completeDetails(page, { handoff: false });
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(page.locator("main").getByRole("alert")).toHaveText("Nothing was saved. Please try again.");
  await page.getByRole("button", { name: "Correct details" }).click();
  await page.getByRole("button", { name: "Review this connection" }).click();
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(savedHeading(page)).toBeVisible();
  expect(calls.firstStart).toHaveLength(2);
  expect(calls.firstStart[0].operationId).not.toBe(calls.firstStart[1].operationId);
});

const HANDOFF_UNCONFIRMED_COPY = "We could not confirm whether your optional AI handoff reached Your Queue.";

test("first save: unknown, then a definite refusal, then a confirmed success keeps the uncertainty until confirmed", async ({ page }) => {
  const calls = await intercept(page, {
    firstStart: (route, attempt) => attempt === 1
      ? route.abort("failed")
      : attempt === 2
        ? route.fulfill({ status: 401, json: { success: false, outcome: "not_saved", error: "Synthetic sign-in expired", details: "Nothing was saved. Review the form and try again." } })
        : saveOk(route),
    queue: queueOk,
  });
  await openForm(page);
  await completeDetails(page, { handoff: true });
  const save = page.getByRole("button", { name: "Save this private connection" });
  const alert = page.locator("main").getByRole("alert");

  await save.click();
  await expect(alert).toContainText("We could not confirm the save.");
  await save.click();
  await expect(alert).toHaveText("This try did not go through: Synthetic sign-in expired The earlier save still could not be confirmed. Saving again reuses that request.");
  await expect(alert).not.toContainText(/Nothing was saved/i);
  await expect(reviewIntro(page)).toContainText(UNCONFIRMED_REVIEW);
  await expect(reviewIntro(page)).toContainText("Saving again reuses that request");
  expect(calls.queue).toHaveLength(0);

  await save.click();
  await expect(savedHeading(page)).toBeVisible();
  expect(calls.firstStart.map((body) => body.operationId)).toEqual(Array(3).fill(calls.firstStart[0].operationId));
  expect(calls.queue).toHaveLength(1);
});

test("first save: a malformed 2xx never confirms the save", async ({ page }) => {
  const malformed = [
    { status: 200, json: { success: true } },
    { status: 200, contentType: "text/html", body: "<p>Synthetic proxy page</p>" },
    { status: 200, json: { ...SAVED, startingPersonId: "", personPath: "/app/people/" } },
    { status: 200, json: { ...SAVED, relatedPersonId: " " } },
    { status: 200, json: { ...SAVED, relationshipId: "" } },
    { status: 200, json: { ...SAVED, personPath: "/app/people/different-person" } },
  ];
  const calls = await intercept(page, {
    firstStart: (route, attempt) => attempt <= malformed.length
      ? route.fulfill(malformed[attempt - 1])
      : saveOk(route),
    queue: queueOk,
  });
  await openForm(page);
  await completeDetails(page, { handoff: true });
  const save = page.getByRole("button", { name: "Save this private connection" });
  for (let remaining = malformed.length; remaining > 0; remaining -= 1) {
    await save.click();
    await expect(page.locator("main").getByRole("alert")).toContainText("We could not confirm the save.");
    await expect(savedHeading(page)).toHaveCount(0);
    expect(calls.queue).toHaveLength(0);
  }
  await save.click();
  await expect(savedHeading(page)).toBeVisible();
  expect(new Set(calls.firstStart.map((body) => body.operationId)).size).toBe(1);
});

test("first save: correcting details after an unknown outcome says it is a new request and points to People", async ({ page }) => {
  const calls = await intercept(page, {
    firstStart: (route, attempt) => attempt === 1
      ? route.abort("failed")
      : attempt === 2
        ? route.fulfill({ status: 409, json: { success: false, outcome: "not_saved", error: "This workspace already has family-history work. Open People to continue there." } })
        : saveOk(route),
    queue: queueOk,
  });
  await openForm(page);
  await completeDetails(page, { handoff: false });
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("We could not confirm the save.");

  await page.getByRole("button", { name: "Correct details" }).click();
  await page.locator("#related-given").fill("Benedict");
  await page.getByRole("button", { name: "Review this connection" }).click();
  await expect(reviewIntro(page)).toContainText("You changed the details, so saving now sends a new request, not the earlier one.");
  await expect(reviewIntro(page)).not.toContainText("reuses that request");
  await expect(page.getByText(FRESH_REVIEW)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Check People for the earlier save" })).toHaveAttribute("href", "/app/people");

  await page.getByRole("button", { name: "Save this private connection" }).click();
  const alert = page.locator("main").getByRole("alert");
  await expect(alert).toContainText("This try did not go through: This workspace already has family-history work.");
  await expect(alert).toContainText("Check People before trying again.");
  await expect(alert).not.toContainText(/Nothing was saved|reuses that request/i);

  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(savedHeading(page)).toBeVisible();
  expect(calls.firstStart[1].operationId).not.toBe(calls.firstStart[0].operationId);
  expect(calls.firstStart[2].operationId).toBe(calls.firstStart[1].operationId);
});

async function saveWithHandoff(page: Page) {
  await openForm(page);
  await completeDetails(page, { handoff: true });
  await page.getByRole("button", { name: "Save this private connection" }).click();
  await expect(savedHeading(page)).toBeVisible();
}

test("handoff: unknown, then a definite refusal, then a confirmed item stays unconfirmed until confirmed", async ({ page }) => {
  const calls = await intercept(page, {
    firstStart: saveOk,
    queue: (route, attempt) => attempt === 1
      ? route.abort("failed")
      : attempt === 2
        ? route.fulfill({ status: 403, json: { success: false, outcome: "not_saved", error: "Synthetic refusal" } })
        : queueOk(route),
  });
  await saveWithHandoff(page);
  const alert = page.locator("main").getByRole("alert");
  const retry = page.getByRole("button", { name: "Retry the AI handoff only" });
  await expect(alert).toContainText(HANDOFF_UNCONFIRMED_COPY);
  await retry.click();
  await expect(alert).toContainText(HANDOFF_UNCONFIRMED_COPY);
  await expect(alert).not.toContainText("was not added");
  await retry.click();
  await expect(page.getByText("Your chosen handoff is waiting in Your Queue.")).toBeVisible();
  expect(calls.firstStart).toHaveLength(1);
  expect(new Set(calls.queue.map((body) => JSON.stringify(body))).size).toBe(1);
  expect(calls.queue).toHaveLength(3);
});

test("handoff: a 2xx without a Queue item never confirms the handoff", async ({ page }) => {
  const malformed = [
    { status: 200, contentType: "text/html", body: "<p>Synthetic proxy page</p>" },
    { status: 201, json: { success: true, surfaceState: "ready" } },
    { status: 201, json: { success: true, surfaceState: "ready", item: { _id: " " } } },
  ];
  const calls = await intercept(page, {
    firstStart: saveOk,
    queue: (route, attempt) => attempt <= malformed.length
      ? route.fulfill(malformed[attempt - 1])
      : queueOk(route),
  });
  await saveWithHandoff(page);
  const alert = page.locator("main").getByRole("alert");
  const retry = page.getByRole("button", { name: "Retry the AI handoff only" });
  for (let remaining = malformed.length; remaining > 0; remaining -= 1) {
    await expect(alert).toContainText(HANDOFF_UNCONFIRMED_COPY);
    await expect(page.getByText("Your chosen handoff is waiting in Your Queue.")).toHaveCount(0);
    await retry.click();
  }
  await expect(page.getByText("Your chosen handoff is waiting in Your Queue.")).toBeVisible();
  expect(calls.queue.map((body) => body.idempotencyKey)).toEqual(Array(malformed.length + 1).fill(`${calls.firstStart[0].operationId}:first-handoff`));
});

type ContrastRow = { text: string; ratio: number; large: boolean; fg: string; bg: string };

/** Contrast of every visible text run inside the first-start area, compositing
 * translucent backgrounds over their ancestors. Canvas normalises oklch etc. */
async function measureContrast(page: Page): Promise<ContrastRow[]> {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (color: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top: [number, number, number, number], under: [number, number, number]): [number, number, number] =>
      [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])) as [number, number, number];
    const backgroundOf = (element: Element): [number, number, number] => {
      const layers: [number, number, number, number][] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        const layer = rgba(style.backgroundColor);
        if (layer[3] > 0) layers.push([layer[0], layer[1], layer[2], layer[3] * Number(style.opacity || 1)]);
        if (layer[3] >= 1) break;
      }
      let base: [number, number, number] = [255, 255, 255];
      for (const layer of layers.reverse()) base = over(layer, base);
      return base;
    };
    const luminance = ([r, g, b]: [number, number, number]) => {
      const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const root = document.querySelector("main") ?? document.body;
    const rows: ContrastRow[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const element = node.parentElement;
      if (!text || !element || element.closest("aside, nav, [aria-hidden='true'], :disabled")) continue;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (!rect.width || !rect.height || style.visibility === "hidden") continue;
      if (element.closest("p.border-b.border-border.bg-muted")) continue; // fixture banner, not product UI
      const bg = backgroundOf(element);
      const fg = over(rgba(style.color), bg);
      const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
      const size = parseFloat(style.fontSize);
      const bold = Number(style.fontWeight) >= 700;
      rows.push({
        text: text.slice(0, 60),
        ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
        large: size >= 24 || (bold && size >= 18.66),
        fg: `rgb(${fg.map(Math.round).join(",")})`,
        bg: `rgb(${bg.map(Math.round).join(",")})`,
      });
    }
    return rows;
  });
}

function expectReadable(rows: ContrastRow[], label: string) {
  expect(rows.length, `${label}: measured text`).toBeGreaterThan(5);
  const failing = rows.filter((row) => row.ratio < (row.large ? 3 : 4.5));
  expect(failing, `${label}: text below WCAG AA`).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    test(`first-start text meets 4.5:1 in the ${theme} palette at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await intercept(page, { firstStart: saveOk, queue: (route) => route.abort("failed") });
      await openForm(page, theme);
      await page.getByRole("checkbox").check();
      expectReadable(await measureContrast(page), `${theme} details`);
      await page.getByRole("checkbox").uncheck();

      await completeDetails(page, { handoff: false });
      const reviewRows = await measureContrast(page);
      expectReadable(reviewRows, `${theme} review`);
      const saveLabel = reviewRows.find((row) => row.text === "Save this private connection");
      expect(saveLabel?.ratio, `${theme} save label`).toBeGreaterThanOrEqual(4.5);
      test.info().annotations.push({ type: "save-label-contrast", description: `${theme} ${width}px ${saveLabel?.ratio}:1 (${saveLabel?.fg} on ${saveLabel?.bg})` });

      await page.getByRole("button", { name: "Correct details" }).click();
      await page.getByRole("checkbox").check();
      await page.locator("#handoff-directive").fill("[W5 synthetic] Compare sources.");
      await page.getByRole("button", { name: "Review this connection" }).click();
      await page.getByRole("button", { name: "Save this private connection" }).click();
      await expect(page.getByRole("button", { name: "Retry the AI handoff only" })).toBeVisible();
      expectReadable(await measureContrast(page), `${theme} saved with failed handoff`);
    });
  }
}
