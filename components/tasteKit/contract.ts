// assist-taste-kit-contract v0.2.2 sha256:7d1a6525017d43ea1cb16303186fd05b5a61216b33c16021ce395f2b4635d0cd
// Synced from assistwithlife shared/taste-kit/contract.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist With Taste Kit: the pure rules behind the shared interaction grammar.
 *
 * Nothing here touches the DOM or React, so every rule is unit-tested in Node and the same
 * numbers drive the components, the CSS and the phone checks. Exports are a contract with
 * every site that syncs this file: add, never rename.
 */
export const TASTE_CONTRACT_VERSION = "0.2.2";

/** How long a finger must rest on an icon before its label shows (Scott, decision 4a). */
export const TASTE_PRESS_HOLD_MS = 400;
/** How far a finger may drift (px) before a press becomes a scroll and the hold is abandoned. */
export const TASTE_PRESS_MOVE_TOLERANCE_PX = 10;
/** How long a touch-revealed label stays up after the finger lifts. */
export const TASTE_TOUCH_TIP_LINGER_MS = 1500;
/** Pointer hover shows the label at once: no delay, no fade-in wait. */
export const TASTE_HOVER_DELAY_MS = 0;
/** The family breakpoint below which icon-only controls drop their words. */
export const TASTE_PHONE_MAX_WIDTH_PX = 639;
/** A collection may spend at most this many lines of chrome on a phone before its first row. */
export const TASTE_TOOLBAR_MAX_LINES = 2;
/** A chip set never costs more than this many lines before "+N". */
export const TASTE_CHIP_MAX_LINES = 2;
/** The filter tray: families, then the open family's options, then sub-options. Never a fourth. */
export const TASTE_FILTER_TRAY_MAX_LINES = 3;
/** The default per-file upload hint on the inline AI dock. */
export const TASTE_DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// Press-and-hold (touch) labels
// ---------------------------------------------------------------------------------------------

export type TastePointerKind = "mouse" | "touch" | "pen" | string;

export type PressHoldOptions = {
  /** Milliseconds before the label shows. Defaults to TASTE_PRESS_HOLD_MS. */
  delay?: number;
  /** Pixels of drift allowed before the press is treated as a scroll. */
  tolerance?: number;
  /** Starts a timer; returns a handle. Injected so tests drive time by hand. */
  schedule: (callback: () => void, ms: number) => unknown;
  /** Cancels a handle returned by schedule. */
  cancel: (handle: unknown) => void;
  /** Called once when a hold completes and the label should show. */
  onHold: () => void;
};

export type PressHold = {
  /** A pointer went down. Mouse presses are ignored: hover already shows the label. */
  down(pointerType: TastePointerKind, x: number, y: number): void;
  /** The pointer moved. Drift past the tolerance abandons the hold. */
  move(x: number, y: number): void;
  /** The pointer lifted. Returns true when the press was a completed hold. */
  up(): boolean;
  /** The browser took the pointer (scroll, system gesture). */
  cancel(): void;
  /**
   * Ask once per click whether to swallow it. True exactly once after a completed hold, so a
   * person who held to read the label does not also fire the button.
   */
  consumeClick(): boolean;
  /** True while a press is being timed. */
  readonly pending: boolean;
};

/**
 * The press-and-hold state machine shared by every icon-only control. A touch or pen press that
 * stays within the tolerance for `delay` ms shows the label and suppresses the click that the
 * lift would otherwise fire. A quick tap still activates the control normally.
 */
export function createPressHold(options: PressHoldOptions): PressHold {
  const delay = options.delay ?? TASTE_PRESS_HOLD_MS;
  const tolerance = options.tolerance ?? TASTE_PRESS_MOVE_TOLERANCE_PX;
  let handle: unknown = null;
  let origin: { x: number; y: number } | null = null;
  let held = false;
  let swallow = false;

  const stop = () => {
    if (handle !== null) options.cancel(handle);
    handle = null;
    origin = null;
  };

  return {
    down(pointerType, x, y) {
      stop();
      held = false;
      swallow = false;
      if (pointerType !== "touch" && pointerType !== "pen") return;
      origin = { x, y };
      handle = options.schedule(() => {
        handle = null;
        held = true;
        options.onHold();
      }, delay);
    },
    move(x, y) {
      if (!origin || handle === null) return;
      if (Math.hypot(x - origin.x, y - origin.y) > tolerance) stop();
    },
    up() {
      const completed = held;
      stop();
      held = false;
      swallow = completed;
      return completed;
    },
    cancel() {
      stop();
      held = false;
      swallow = false;
    },
    consumeClick() {
      const result = swallow;
      swallow = false;
      return result;
    },
    get pending() {
      return handle !== null;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Anchored menus (top-right profile menu, sort menu, overflow menu)
// ---------------------------------------------------------------------------------------------

export type TasteRect = { top: number; right: number; bottom: number; left: number; width: number; height: number };
export type TasteViewport = { width: number; height: number };

export type MenuPlacement = {
  /** Distance from the viewport top to the panel's top edge (position: fixed). */
  top: number;
  /** Distance from the viewport's right edge to the panel's right edge, or null when left-aligned. */
  right: number | null;
  /** Distance from the viewport's left edge, or null when right-aligned. */
  left: number | null;
  width: number;
  maxHeight: number;
  /** Always "below": the family never opens a menu upward from a top-right trigger (decision 1a). */
  side: "below";
  transformOrigin: string;
};

/**
 * Place a menu panel directly under its trigger. `align: "end"` (the default) lines the panel's
 * right edge up with the trigger's right edge, which is what a top-right profile button needs. The
 * panel never leaves the viewport: it narrows to fit a phone and caps its height so it scrolls
 * inside instead of growing past the bottom edge. It never becomes a bottom sheet.
 */
export function placeAnchoredMenu(
  trigger: TasteRect,
  viewport: TasteViewport,
  panel: { width: number; gap?: number; margin?: number; align?: "end" | "start" },
): MenuPlacement {
  const gap = panel.gap ?? 6;
  const margin = panel.margin ?? 8;
  const width = Math.max(0, Math.min(panel.width, viewport.width - margin * 2));
  const top = Math.max(margin, Math.round(trigger.bottom + gap));
  const maxHeight = Math.max(120, Math.round(viewport.height - top - margin));
  if ((panel.align ?? "end") === "end") {
    const desiredRight = viewport.width - trigger.right;
    // Keep the whole panel on screen: never let its left edge go past the margin.
    const right = Math.round(Math.min(Math.max(margin, desiredRight), viewport.width - margin - width));
    return { top, right, left: null, width, maxHeight, side: "below", transformOrigin: "top right" };
  }
  const left = Math.round(Math.min(Math.max(margin, trigger.left), viewport.width - margin - width));
  return { top, right: null, left, width, maxHeight, side: "below", transformOrigin: "top left" };
}

export type MenuKeyResult =
  | { type: "close"; restoreFocus: boolean }
  | { type: "focus"; index: number }
  | { type: "none" };

/**
 * Keyboard grammar for an open anchored menu. Escape closes it and returns focus to the trigger.
 * Arrow keys, Home and End move between the menu's items and wrap at the ends. Tab is left alone
 * so focus can leave naturally; leaving closes the menu without stealing focus back.
 */
export function menuKeyAction(key: string, current: number, count: number): MenuKeyResult {
  if (key === "Escape" || key === "Esc") return { type: "close", restoreFocus: true };
  if (count <= 0) return { type: "none" };
  if (key === "ArrowDown") return { type: "focus", index: current < 0 ? 0 : (current + 1) % count };
  if (key === "ArrowUp") return { type: "focus", index: current < 0 ? count - 1 : (current - 1 + count) % count };
  if (key === "Home") return { type: "focus", index: 0 };
  if (key === "End") return { type: "focus", index: count - 1 };
  return { type: "none" };
}

/** Anything that can say whether it contains a node: an Element, or a test double. */
export type TasteContainer = { contains(node: unknown): boolean } | null | undefined;

/**
 * An outside press closes a non-modal menu. A press on the trigger is not outside (the trigger
 * toggles itself), and neither is a press inside the panel.
 */
export function isOutsidePress(target: unknown, containers: TasteContainer[]): boolean {
  if (target === null || target === undefined) return true;
  return !containers.some((container) => Boolean(container && container.contains(target)));
}

// ---------------------------------------------------------------------------------------------
// Line budgets: toolbars, filter trays and chip rails
// ---------------------------------------------------------------------------------------------

/**
 * Count the visual lines a set of boxes occupies. Boxes whose vertical centres sit within
 * `tolerance` px of an existing line's centre belong to it. Empty or zero-size boxes are ignored.
 */
export function countVisualLines(rects: Array<Pick<TasteRect, "top" | "height">>, tolerance = 4): number {
  return groupIntoLines(rects, tolerance).length;
}

/** The same grouping as countVisualLines, returning how many boxes sit on each line, top to bottom. */
export function groupIntoLines(rects: Array<Pick<TasteRect, "top" | "height">>, tolerance = 4): number[] {
  const centres: Array<{ centre: number; count: number }> = [];
  const sorted = rects
    .filter((rect) => rect.height > 0)
    .map((rect) => rect.top + rect.height / 2)
    .sort((a, b) => a - b);
  for (const centre of sorted) {
    const line = centres[centres.length - 1];
    if (line && Math.abs(line.centre - centre) <= tolerance) line.count += 1;
    else centres.push({ centre, count: 1 });
  }
  return centres.map((line) => line.count);
}

/**
 * A wrapped row whose last line holds a single control is an orphan wrap: one button stranded on
 * a line of its own. The family never ships one.
 */
export function hasOrphanWrap(lineCounts: number[]): boolean {
  return lineCounts.length > 1 && lineCounts[lineCounts.length - 1] === 1;
}

/**
 * How many lines the compact filter tray may show: one for the families, a second while a family
 * is open, a third only while an open option has real sub-options. Never a fourth.
 */
export function filterTrayLineBudget(state: { openFamily: string | null; openOptionHasChildren: boolean }): 1 | 2 | 3 {
  if (!state.openFamily) return 1;
  return state.openOptionHasChildren ? 3 : 2;
}

/** The "Clear all" control exists only while something is picked. */
export function shouldShowClearAll(selected: Record<string, readonly string[] | undefined>): boolean {
  return Object.values(selected).some((values) => Boolean(values && values.length));
}

/** Total picks across every family, for the filter button's count badge. */
export function countPicks(selected: Record<string, readonly string[] | undefined>): number {
  return Object.values(selected).reduce((sum, values) => sum + (values?.length ?? 0), 0);
}

/** Add or remove one option from a family's picks, returning a new map (inputs are not mutated). */
export function togglePick(
  selected: Record<string, readonly string[] | undefined>,
  family: string,
  option: string,
): Record<string, string[]> {
  const next: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(selected)) if (values?.length) next[key] = [...values];
  const current = next[family] ?? [];
  const updated = current.includes(option) ? current.filter((value) => value !== option) : [...current, option];
  if (updated.length) next[family] = updated;
  else delete next[family];
  return next;
}

export type ChipFit = { visible: number; hidden: number; lines: number };

/**
 * Decide how many chips fit in `maxLines` lines of `containerWidth`, leaving room for a "+N"
 * toggle of `moreWidth` on the last line when anything is hidden. Chips wider than the container
 * still take a line of their own. Used by ChipOverflowRail in "wrap2" mode (HD's "+26").
 */
export function fitChipsToLines(
  widths: number[],
  options: { containerWidth: number; gap?: number; maxLines?: number; moreWidth?: number },
): ChipFit {
  const gap = options.gap ?? 6;
  const maxLines = Math.max(1, options.maxLines ?? TASTE_CHIP_MAX_LINES);
  const container = Math.max(0, options.containerWidth);
  const layout = (count: number, reserve: number) => {
    let lines = 1;
    let used = 0;
    for (let index = 0; index < count; index += 1) {
      const width = Math.min(widths[index], container);
      const needed = used === 0 ? width : used + gap + width;
      if (needed <= container) used = needed;
      else {
        lines += 1;
        used = width;
      }
    }
    if (reserve > 0) {
      const needed = used === 0 ? reserve : used + gap + reserve;
      if (needed > container) lines += 1;
    }
    return lines;
  };
  if (widths.length === 0) return { visible: 0, hidden: 0, lines: 0 };
  const all = layout(widths.length, 0);
  if (all <= maxLines) return { visible: widths.length, hidden: 0, lines: all };
  const moreWidth = options.moreWidth ?? 48;
  for (let visible = widths.length - 1; visible >= 0; visible -= 1) {
    const lines = layout(visible, moreWidth);
    if (lines <= maxLines) return { visible, hidden: widths.length - visible, lines };
  }
  return { visible: 0, hidden: widths.length, lines: 1 };
}

/** The label on the overflow toggle: "+26". Never "26 more loaded". */
export function overflowLabel(hidden: number): string {
  return hidden > 0 ? `+${hidden}` : "";
}

// ---------------------------------------------------------------------------------------------
// Small shared helpers for the primitives
// ---------------------------------------------------------------------------------------------

/** The next value in a tap-to-cycle chip (Depth: Auto → Quick → Deep → Auto). */
export function cycleValue<T>(values: readonly T[], current: T): T {
  if (values.length === 0) return current;
  const index = values.indexOf(current);
  return values[(index + 1) % values.length];
}

/** "< 20 MB": the micro-hint beside the dock's media icons, in as few characters as possible. */
export function formatSizeHint(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `< ${Number((mb / 1024).toFixed(1))} GB`;
  if (mb >= 1) return `< ${Number(mb.toFixed(mb >= 10 ? 0 : 1))} MB`;
  return `< ${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** True when a picked file is over the dock's per-file limit. */
export function isOverSizeLimit(bytes: number, limit = TASTE_DEFAULT_MAX_FILE_BYTES): boolean {
  return bytes > limit;
}

export type ProvenanceBy = "ai" | "person" | "source";

/**
 * The one-line summary inside a provenance popover: who added it and when, in the person's voice.
 * "Added by your AI (Claude) · 10 Dec". Never "Your AI interprets · Interpretation by your AI".
 */
export function provenanceSummary(input: { by: ProvenanceBy; who?: string; when?: string }): string {
  const who = input.who?.trim();
  const base =
    input.by === "ai" ? `Added by your AI${who ? ` (${who})` : ""}` :
    input.by === "person" ? `Added by ${who || "you"}` :
    `From ${who || "a source"}`;
  return input.when ? `${base} · ${input.when}` : base;
}

/** The accessible label of the provenance glyph itself. */
export function provenanceLabel(by: ProvenanceBy): string {
  return by === "ai" ? "Added by your AI: see who and why" : by === "person" ? "Added by a person: see details" : "From a source: see details";
}

/**
 * Whether a note the AI wrote on the person's explicit instruction is recorded as the person's own
 * record (true) or held as an AI proposal (false). The family rule (Core §4): what the person asked
 * their AI to save is saved as recorded, with AI-relay provenance. Only the AI's own judgements
 * (identifications, diagnoses, merges, interpretations) are proposals.
 */
export function savesAsRecorded(input: { requestedByPerson: boolean; isJudgement: boolean }): boolean {
  return input.requestedByPerson && !input.isJudgement;
}

// ---------------------------------------------------------------------------------------------
// Pagination (Taste Law 33): pages with addresses, never "Load more"
// ---------------------------------------------------------------------------------------------

const wholeNumber = (value: number, least: number) => (Number.isFinite(value) ? Math.max(least, Math.floor(value)) : least);

/** The page a URL asks for: a whole number from 1. Anything else is page 1. */
export function parsePageParam(value: string | string[] | null | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : 1;
}

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(wholeNumber(total, 0) / wholeNumber(pageSize, 1)));
}

/** "1–60 of 913"; "61–120" when the total is unknown; "0 of 0" for an empty list. */
export function pageRangeLabel(input: { page: number; pageSize: number; total?: number; shown?: number }): string {
  const size = wholeNumber(input.pageSize, 1);
  const format = (value: number) => value.toLocaleString("en-US");
  if (input.total !== undefined) {
    const total = wholeNumber(input.total, 0);
    if (total === 0) return "0 of 0";
    const page = Math.min(wholeNumber(input.page, 1), pageCount(total, size));
    return `${format((page - 1) * size + 1)}–${format(Math.min(page * size, total))} of ${format(total)}`;
  }
  const start = (wholeNumber(input.page, 1) - 1) * size + 1;
  const shown = input.shown === undefined ? size : wholeNumber(input.shown, 0);
  return shown === 0 ? "0" : `${format(start)}–${format(start + shown - 1)}`;
}

export type PageItem =
  /** `wide` pages show from 640px up only, so a phone keeps one line. */
  | { type: "page"; page: number; wide: boolean }
  /** `narrow` gaps stand in for hidden `wide` pages, on phones only. */
  | { type: "gap"; after: number; narrow: boolean };

/** First, last, the current page and its neighbours, with gaps. A gap never hides a single page. */
export function pageItems(page: number, count: number): PageItem[] {
  const last = wholeNumber(count, 1);
  const current = Math.min(wholeNumber(page, 1), last);
  const wanted = new Set([1, last, current - 1, current, current + 1]);
  if (current <= 3) wanted.add(2).add(3);
  if (current >= last - 2) wanted.add(last - 1).add(last - 2);
  const pages = [...wanted].filter((value) => value >= 1 && value <= last).sort((a, b) => a - b);
  const filled = pages.flatMap((value, index) => (value - pages[index - 1] === 2 ? [value - 1, value] : [value]));
  const narrow = (value: number) => value === 1 || value === current || value === last;
  const items = filled.flatMap((value, index): PageItem[] => {
    const previous = filled[index - 1];
    const item: PageItem = { type: "page", page: value, wide: !narrow(value) };
    return previous !== undefined && value - previous > 1 ? [{ type: "gap", after: previous, narrow: false }, item] : [item];
  });
  return markNarrowGaps(items);
}

/** Between two pages a phone shows, exactly one "…" stands for everything hidden. */
function markNarrowGaps(items: PageItem[]): PageItem[] {
  const result: PageItem[] = [];
  let hidden: PageItem[] = [];
  const flush = () => {
    if (hidden.length === 0) return;
    const first = hidden[0];
    if (first.type === "page" && !hidden.some((item) => item.type === "gap")) {
      result.push({ type: "gap", after: first.page - 1, narrow: true });
    }
    result.push(...hidden);
    hidden = [];
  };
  for (const item of items) {
    if (item.type === "page" && !item.wide) {
      flush();
      result.push(item);
    } else hidden.push(item);
  }
  flush();
  return result;
}

/** The address of a page: every other filter, sort and view param is kept; page 1 has no param. */
export function pageHref(pathname: string, search: string, page: number, pageParam = "page"): string {
  const params = new URLSearchParams(search);
  if (page <= 1) params.delete(pageParam);
  else params.set(pageParam, String(page));
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** A link out of an out-of-range or paused page. */
export type PageEscape = { page: number; label: string };

/**
 * What a pager may honestly say (kit 0.2.2). `range` is the ordinary pager. `notice` replaces the
 * range whenever printing one would be false: the page is past the end of a counted list, the page
 * shows no rows, or the list is paused (a read budget, a partial load). A notice never prints a
 * range or "this is the last page"; it says what happened and links to page 1 and the last real page.
 */
export type PaginationState =
  | { kind: "range"; page: number; last: number | null; range: string; hasNext: boolean }
  | { kind: "notice"; reason: "past-end" | "empty" | "paused"; page: number; last: number | null; message: string; links: PageEscape[] };

export function paginationState(input: {
  page: number;
  pageSize: number;
  total?: number;
  /** Rows this page actually renders. 0 on a page after the first means the page is past the end. */
  rowsShown?: number;
  /** The older name for `rowsShown`, used when the total is unknown. */
  shown?: number;
  hasNext?: boolean;
  /** The list stopped loading (a read budget or "Keep looking"): there may be more, but none is here. */
  paused?: boolean;
}): PaginationState {
  const size = wholeNumber(input.pageSize, 1);
  const page = wholeNumber(input.page, 1);
  const last = input.total === undefined ? null : pageCount(input.total, size);
  const rowsRaw = input.rowsShown ?? input.shown;
  const rows = rowsRaw === undefined ? undefined : wholeNumber(rowsRaw, 0);
  const format = (value: number) => value.toLocaleString("en-US");
  const notice = (reason: "past-end" | "empty" | "paused", message: string): PaginationState => {
    // The last page known to hold rows: the counted last page, or else the one before this one. A
    // paused list links back to the last page it loaded, never forward to a page it would pause on.
    const lastReal = reason === "paused" ? (last === null ? page - 1 : Math.min(page - 1, last)) : last ?? page - 1;
    const targets = [1, lastReal].filter((target, index, all) => target >= 1 && target !== page && all.indexOf(target) === index);
    const links = targets.map((target) => ({ page: target, label: `${target < page ? "Back to" : "Go to"} page ${format(target)}` }));
    return { kind: "notice", reason, page, last, message, links };
  };
  if (last !== null && page > last) return notice("past-end", `Page ${format(page)} is past the end of this list.`);
  if (input.paused) return notice("paused", "No more loaded yet.");
  if (rows === 0) {
    if (page > 1 && last === null) return notice("past-end", `Page ${format(page)} is past the end of this list.`);
    return notice("empty", page > 1 ? `Nothing to show on page ${format(page)}.` : "Nothing to show yet.");
  }
  return {
    kind: "range",
    page,
    last,
    range: pageRangeLabel({ page, pageSize: size, total: input.total, shown: rows }),
    hasNext: last === null ? Boolean(input.hasNext) : page < last,
  };
}

// ---------------------------------------------------------------------------------------------
// Family rail edge (Taste Law 34, kit 0.2.2): the fade covers a gap, never a word
// ---------------------------------------------------------------------------------------------

/** The horizontal ink of one rail item (its text, dots and icons), in px from the track's left edge. */
export type RailInk = { left: number; right: number };

/**
 * Where a phone family rail's fade starts and ends, in px from the track's left edge. The last item
 * whose ink fits stays solid; the fade runs across the empty gap after it and is fully clear by the
 * next item's first glyph, so the rail never shows "Buy…" against the All button. Null when nothing
 * fits (keep the CSS fallback fade).
 */
export function familyRailEdge(input: { width: number; items: readonly RailInk[]; fade?: number }): { solid: number; clear: number } | null {
  const width = Math.max(0, input.width);
  const fade = Math.max(1, input.fade ?? 28);
  const items = [...input.items].filter((item) => item.right > item.left).sort((a, b) => a.left - b.left);
  let index = -1;
  items.forEach((item, at) => {
    if (item.right <= width + 0.5 && item.right > 0) index = at;
  });
  if (index < 0) return null;
  const solid = Math.min(width, Math.ceil(items[index].right) + 1);
  const next = items.slice(index + 1).find((item) => item.left >= items[index].right);
  const stop = next ? Math.floor(next.left) : solid + fade;
  const clear = Math.max(solid + 1, Math.min(width, stop, solid + fade));
  return { solid, clear };
}

function inkOf(item: Element, origin: number): RailInk | null {
  let left = Infinity;
  let right = -Infinity;
  const add = (box: { left: number; right: number; width: number; height: number }) => {
    if (box.width <= 0 || box.height <= 0) return;
    left = Math.min(left, box.left - origin);
    right = Math.max(right, box.right - origin);
  };
  const range = item.ownerDocument.createRange();
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      if (!node.textContent?.trim()) return;
      range.selectNodeContents(node);
      add(range.getBoundingClientRect());
    } else if (node.nodeType === 1) {
      const element = node as Element;
      if (element.childNodes.length === 0) add(element.getBoundingClientRect());
      else element.childNodes.forEach(walk);
    }
  };
  walk(item);
  return Number.isFinite(left) ? { left, right } : null;
}

/**
 * Keeps a family rail's fade on a gap as it lays out, scrolls and resizes, by setting
 * `--awk-familyrail-solid` and `--awk-familyrail-clear` on the track. Framework-free: call it with
 * the `.awk-familyrail-track` element and call the returned function to stop. Items are the track's
 * children, or the items of a list inside it. Without it the CSS keeps the 0.2.1 fade.
 */
export function bindFamilyRailEdge(track: HTMLElement): () => void {
  const view = track.ownerDocument.defaultView;
  if (!view) return () => {};
  let frame = 0;
  let active = true;
  const items = () => Array.from(track.children).flatMap((child) => (/^(UL|OL)$/.test(child.tagName) ? Array.from(child.children) : [child]));
  const update = () => {
    frame = 0;
    const box = track.getBoundingClientRect();
    const fade = Number.parseFloat(view.getComputedStyle(track).getPropertyValue("--awk-familyrail-fade")) || 28;
    const edge = familyRailEdge({
      width: box.width,
      fade,
      items: items().map((item) => inkOf(item, box.left)).filter((ink): ink is RailInk => ink !== null),
    });
    if (edge) {
      track.style.setProperty("--awk-familyrail-solid", `${edge.solid}px`);
      track.style.setProperty("--awk-familyrail-clear", `${edge.clear}px`);
    } else {
      track.style.removeProperty("--awk-familyrail-solid");
      track.style.removeProperty("--awk-familyrail-clear");
    }
  };
  const schedule = () => {
    if (active && !frame) frame = view.requestAnimationFrame(update);
  };
  const observer = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(schedule) : null;
  observer?.observe(track);
  items().forEach((item) => observer?.observe(item));
  track.addEventListener("scroll", schedule, { passive: true });
  view.addEventListener("resize", schedule);
  void track.ownerDocument.fonts?.ready.then(schedule, () => {});
  update();
  return () => {
    active = false;
    if (frame) view.cancelAnimationFrame(frame);
    observer?.disconnect();
    track.removeEventListener("scroll", schedule);
    view.removeEventListener("resize", schedule);
    track.style.removeProperty("--awk-familyrail-solid");
    track.style.removeProperty("--awk-familyrail-clear");
  };
}

// ---------------------------------------------------------------------------------------------
// Prompt ladders (Taste Law 30) and appearance (Taste Law 36)
// ---------------------------------------------------------------------------------------------

export type PromptLevel = 1 | 2 | 3;

/** The spoken form of the wordless level pips: how deep the prompt goes. */
export function promptLevelLabel(level: PromptLevel): string {
  return `Depth ${level} of 3`;
}

/** The visible key above a prompt ladder: one bar is quick, three bars go deep. */
export const PROMPT_LADDER_SCALE = { from: "Quick", to: "Deep" } as const;
export type PromptLadderScale = { from: string; to: string };

export type AppearanceChoice = "light" | "dark" | "system";

export const APPEARANCE_CHOICES: readonly { value: AppearanceChoice; label: string; icon: "sun" | "moon" | "theme" }[] = [
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "system", label: "Auto (match device)", icon: "theme" },
];
