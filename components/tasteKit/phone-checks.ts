// assist-taste-kit-checks v0.1.1 sha256:d02cb040ae6ab4d53a631aafae164e0a58ecd64419e2ab513d81031ee7bfd6a0
// Synced from assistwithlife shared/taste-kit/phone-checks.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist With Taste Kit: automated phone taste checks.
 *
 * Two halves, so the rules are unit-tested without a browser:
 * - `collectTasteMeasurements` runs inside the page (Playwright `page.evaluate`). It is fully
 *   self-contained: no imports, no closures, JSON in and JSON out.
 * - `evaluateTasteMeasurements` turns those measurements into named problems in Node.
 *
 * `checkPhoneTaste(page)` does both. Run it at 360 and 390px wide, light and dark.
 */
export const TASTE_CHECKS_VERSION = "0.1.1";

export type TasteCheckOptions = {
  /** Toolbars and list chrome that must stay within the line budget. */
  toolbarSelector?: string;
  /** Controls checked for a name and a tooltip when they show no words. */
  controlSelector?: string;
  /** Extra containers that must not scroll sideways (cards, tables you expect to fit). */
  overflowSelectors?: string[];
  /** Ignore anything inside these (a third-party widget you cannot change). */
  ignoreSelector?: string;
};

export type TasteMeasurements = {
  viewport: { width: number; height: number };
  document: { scrollWidth: number; clientWidth: number };
  toolbars: Array<{ target: string; boxes: Array<{ top: number; height: number }> }>;
  controls: Array<{ target: string; name: string; hasTip: boolean; iconOnly: boolean }>;
  containers: Array<{ target: string; scrollWidth: number; clientWidth: number }>;
};

export type TasteBudget = {
  /** Most lines a toolbar may use (Scott: two at most; the kit's own toolbar uses one). */
  toolbarMaxLines?: number;
  /** Pixels of sideways scroll tolerated before it counts as overflow (subpixel rounding). */
  overflowTolerance?: number;
};

export type TasteProblem = {
  rule: "toolbar-lines" | "orphan-wrap" | "icon-name" | "icon-tooltip" | "page-overflow" | "container-overflow";
  target: string;
  detail: string;
};

/**
 * Runs in the browser. Self-contained on purpose: Playwright serialises the function's source, so
 * it may not reference anything outside its own body.
 */
export function collectTasteMeasurements(options: TasteCheckOptions = {}): TasteMeasurements {
  const toolbarSelector = options.toolbarSelector ?? "[data-awk-toolbar], [data-taste-toolbar]";
  const controlSelector = options.controlSelector ?? "button, a[href], [role='button'], summary";
  const ignore = options.ignoreSelector ?? "";

  const describe = (element: Element) => {
    const id = element.id ? `#${element.id}` : "";
    const classes = typeof element.className === "string" && element.className.trim()
      ? `.${element.className.trim().split(/\s+/).slice(0, 2).join(".")}`
      : "";
    const label = element.getAttribute("aria-label");
    return `${element.tagName.toLowerCase()}${id}${classes}${label ? `[aria-label="${label.slice(0, 40)}"]` : ""}`;
  };

  const shown = (element: Element) => {
    if (ignore && element.closest(ignore)) return false;
    if (element.closest("[aria-hidden='true'], [inert], [hidden]")) return false;
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    // A closed <details> keeps its content laid out under content-visibility: hidden, so it has a
    // box but is not on screen. checkVisibility sees that; older engines fall back to the style test.
    const visible = (element as Element & { checkVisibility?: (options?: Record<string, boolean>) => boolean }).checkVisibility;
    if (visible && !visible.call(element, { visibilityProperty: true, contentVisibilityAuto: false })) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none";
  };

  const toolbars = Array.from(document.querySelectorAll(toolbarSelector)).filter(shown).map((toolbar) => ({
    target: describe(toolbar),
    boxes: Array.from(toolbar.children)
      .filter((child) => shown(child) && getComputedStyle(child).position !== "absolute" && getComputedStyle(child).position !== "fixed")
      .map((child) => {
        const box = child.getBoundingClientRect();
        return { top: box.top, height: box.height };
      }),
  }));

  const nameOf = (element: Element) => {
    const aria = element.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      if (text) return text;
    }
    const title = element.getAttribute("title");
    if (title && title.trim()) return title.trim();
    const img = element.querySelector("img[alt]");
    if (img && img.getAttribute("alt")?.trim()) return img.getAttribute("alt")!.trim();
    const svgTitle = element.querySelector("svg title");
    if (svgTitle && svgTitle.textContent?.trim()) return svgTitle.textContent.trim();
    return "";
  };

  const controls = Array.from(document.querySelectorAll(controlSelector)).filter(shown).map((control) => {
    const words = ((control as HTMLElement).innerText ?? control.textContent ?? "").replace(/\s+/g, " ").trim();
    // A lone arrow, ×, + or ⋯ is still an icon: it says nothing on its own.
    // A control named by text on screen (aria-labelledby or a <label>) is not icon-only either.
    const labelIds = control.getAttribute("aria-labelledby")?.split(/\s+/).filter(Boolean) ?? [];
    const labelElements: Element[] = [
      ...labelIds.map((id) => document.getElementById(id)).filter((element): element is HTMLElement => Boolean(element)),
      ...Array.from((control as HTMLInputElement).labels ?? []),
    ];
    const visiblyLabelled = labelElements.some(
      (element) => element !== control && !element.contains(control) && shown(element) && /[\p{L}\p{N}]{2,}/u.test(element.textContent ?? ""),
    );
    // "8" in a row of page links is its own label; "3" beside an icon is only a count badge.
    const bareNumber = /^\p{N}$/u.test(words.trim()) && !control.querySelector("svg, img");
    const iconOnly = !visiblyLabelled && !bareNumber && !/[\p{L}\p{N}]{2,}/u.test(words);
    const describedBy = control.getAttribute("aria-describedby");
    const describedTip = describedBy
      ? describedBy.split(/\s+/).some((id) => document.getElementById(id)?.getAttribute("role") === "tooltip")
      : false;
    const hasTip = Boolean(control.getAttribute("data-awk-tip")?.trim() || control.getAttribute("title")?.trim() || describedTip);
    return { target: describe(control), name: nameOf(control) || (iconOnly ? "" : words), hasTip, iconOnly };
  });

  const containers = (options.overflowSelectors ?? []).flatMap((selector) =>
    Array.from(document.querySelectorAll(selector)).filter(shown).map((element) => ({
      target: describe(element),
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    })),
  );

  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    document: { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth },
    toolbars,
    controls,
    containers,
  };
}

function linesOf(boxes: Array<{ top: number; height: number }>, tolerance = 4): number[] {
  const lines: Array<{ centre: number; count: number }> = [];
  for (const centre of boxes.filter((box) => box.height > 0).map((box) => box.top + box.height / 2).sort((a, b) => a - b)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.centre - centre) <= tolerance) line.count += 1;
    else lines.push({ centre, count: 1 });
  }
  return lines.map((line) => line.count);
}

/** Turn measurements into named problems. An empty list means the page passes. */
export function evaluateTasteMeasurements(measurements: TasteMeasurements, budget: TasteBudget = {}): TasteProblem[] {
  const problems: TasteProblem[] = [];
  const maxLines = budget.toolbarMaxLines ?? 2;
  const tolerance = budget.overflowTolerance ?? 1;

  for (const toolbar of measurements.toolbars) {
    const lines = linesOf(toolbar.boxes);
    if (lines.length > maxLines) {
      problems.push({ rule: "toolbar-lines", target: toolbar.target, detail: `uses ${lines.length} lines; the budget is ${maxLines}` });
    }
    if (lines.length > 1 && lines[lines.length - 1] === 1) {
      problems.push({ rule: "orphan-wrap", target: toolbar.target, detail: "one control is stranded alone on its last line" });
    }
  }

  for (const control of measurements.controls) {
    if (!control.iconOnly) continue;
    if (!control.name) problems.push({ rule: "icon-name", target: control.target, detail: "icon-only control has no accessible name" });
    if (!control.hasTip) problems.push({ rule: "icon-tooltip", target: control.target, detail: "icon-only control shows no label on hover or press-and-hold (add data-awk-tip via IconTooltip)" });
  }

  const pageOverflow = measurements.document.scrollWidth - measurements.document.clientWidth;
  if (pageOverflow > tolerance) {
    problems.push({ rule: "page-overflow", target: "document", detail: `page scrolls sideways by ${pageOverflow}px at ${measurements.viewport.width}px wide` });
  }
  for (const container of measurements.containers) {
    const extra = container.scrollWidth - container.clientWidth;
    if (extra > tolerance) problems.push({ rule: "container-overflow", target: container.target, detail: `scrolls sideways by ${extra}px` });
  }
  return problems;
}

/** The minimal slice of a Playwright `Page` this helper needs. */
export type TastePage = { evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R> };

/** Measure the current page and return its taste problems. */
export async function checkPhoneTaste(page: TastePage, options: TasteCheckOptions = {}, budget: TasteBudget = {}) {
  const measurements = await page.evaluate(collectTasteMeasurements, options);
  return { measurements, problems: evaluateTasteMeasurements(measurements, budget) };
}

/** A readable one-problem-per-line report for test failure messages. */
export function formatTasteProblems(problems: TasteProblem[]): string {
  return problems.map((problem) => `${problem.rule}: ${problem.target}: ${problem.detail}`).join("\n");
}
