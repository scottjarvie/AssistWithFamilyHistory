"use client";

const LANDMARK_SELECTOR = 'main, nav, aside, header, footer, [role="main"], [role="region"]';

const CONTAIN_BREAKER_RE = /\b(?:layout|paint|strict|content)\b/i;
const WILL_CHANGE_BREAKER_RE =
  /\b(?:transform|translate|rotate|scale|filter|backdrop-filter|perspective|contain)\b/i;

export type StyleLike = {
  transform?: string;
  translate?: string;
  rotate?: string;
  scale?: string;
  filter?: string;
  backdropFilter?: string;
  webkitBackdropFilter?: string;
  perspective?: string;
  contain?: string;
  containerType?: string;
  willChange?: string;
  getPropertyValue?: (property: string) => string;
};

export type StyleReader = (element: Element) => StyleLike;

function readProp(style: StyleLike, prop: keyof StyleLike, cssName: string): string {
  const direct = style[prop];
  if (typeof direct === "string" && direct.trim() !== "") return direct.trim();
  const viaMethod = style.getPropertyValue?.(cssName);
  return typeof viaMethod === "string" ? viaMethod.trim() : "";
}

function isActiveVisualValue(value: string): boolean {
  if (!value) return false;
  const normalized = value.toLowerCase();
  return normalized !== "none";
}

function isActiveContainerType(value: string): boolean {
  if (!value) return false;
  const normalized = value.toLowerCase();
  return normalized !== "normal" && normalized !== "none";
}

/**
 * Returns true if `element` creates a containing block for `position: fixed`
 * descendants (which would trap and clip fixed popovers/tooltips).
 */
export function hasFixedContainingBlockBreaker(
  element: Element,
  getStyle?: StyleReader,
): boolean {
  const win = element.ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : null);
  const style = getStyle ? getStyle(element) : win?.getComputedStyle(element);
  if (!style) return false;

  if (isActiveVisualValue(readProp(style, "transform", "transform"))) return true;
  if (isActiveVisualValue(readProp(style, "translate", "translate"))) return true;
  if (isActiveVisualValue(readProp(style, "rotate", "rotate"))) return true;
  if (isActiveVisualValue(readProp(style, "scale", "scale"))) return true;
  if (isActiveVisualValue(readProp(style, "filter", "filter"))) return true;
  if (
    isActiveVisualValue(readProp(style, "backdropFilter", "backdrop-filter")) ||
    isActiveVisualValue(readProp(style, "webkitBackdropFilter", "-webkit-backdrop-filter"))
  ) {
    return true;
  }
  if (isActiveVisualValue(readProp(style, "perspective", "perspective"))) return true;
  if (CONTAIN_BREAKER_RE.test(readProp(style, "contain", "contain"))) return true;
  if (isActiveContainerType(readProp(style, "containerType", "container-type"))) return true;
  if (WILL_CHANGE_BREAKER_RE.test(readProp(style, "willChange", "will-change"))) return true;

  return false;
}

/**
 * Returns true if neither `candidate` nor any of its ancestors below `body`
 * breaks `position: fixed` containing blocks.
 */
export function isSafeFixedPortalHost(
  candidate: Element,
  getStyle?: StyleReader,
): boolean {
  const doc = candidate.ownerDocument;
  let current: Element | null = candidate;
  while (current && current !== doc?.body && current !== doc?.documentElement) {
    if (hasFixedContainingBlockBreaker(current, getStyle)) return false;
    current = current.parentElement;
  }
  return true;
}

/**
 * Resolves the nearest safe ancestor landmark for a `position: fixed` portal
 * so full-document axe scans stay free of `region` violations while overlays
 * inside transformed/scaled/blurred/contained ancestors remain unclipped.
 *
 * Inside an open native `<dialog>`, keeps the portal inside that `<dialog>` so
 * it stays in the browser top layer above the modal backdrop.
 */
export function resolvePortalContainer(
  anchor: Element | null,
  getStyle?: StyleReader,
): Element {
  const doc = anchor?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  if (!doc) {
    throw new Error("resolvePortalContainer requires a DOM document");
  }

  const openDialog = anchor?.closest("dialog[open]") ?? anchor?.closest("dialog");
  if (openDialog && isSafeFixedPortalHost(openDialog, getStyle)) {
    return openDialog;
  }

  let cursor: Element | null = anchor?.closest(LANDMARK_SELECTOR) ?? null;
  while (cursor) {
    if (isSafeFixedPortalHost(cursor, getStyle)) {
      return cursor;
    }
    cursor = cursor.parentElement?.closest(LANDMARK_SELECTOR) ?? null;
  }

  const mainFallback = doc.querySelector('main, [role="main"]');
  if (mainFallback && isSafeFixedPortalHost(mainFallback, getStyle)) {
    return mainFallback;
  }

  return doc.body;
}
