import type { KeyboardEvent } from "react";

/** Keys that move between rows of the top-right menu (Taste Law 39). */
export function menuRowIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return current < 0 ? 0 : (current + 1) % count;
  if (key === "ArrowUp") return current < 0 ? count - 1 : (current - 1 + count) % count;
  return null;
}

const ROWS = 'a[href], button:not([disabled]):not([tabindex="-1"]), summary';

/** Rows on screen. The sheet's own close button is a direct child of the menu and is not a row. */
function visibleRows(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>(ROWS)].filter(row => row.parentElement !== menu && row.getClientRects().length > 0);
}

/** Scroll only the menu's own scroller, so the page behind it never moves. */
function reveal(row: HTMLElement, menu: HTMLElement) {
  let scroller: HTMLElement | null = row.parentElement;
  while (scroller && scroller !== menu && scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement;
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  const target = row.getBoundingClientRect();
  if (target.top < box.top) scroller.scrollTop -= box.top - target.top + 8;
  else if (target.bottom > box.bottom) scroller.scrollTop += target.bottom - box.bottom + 8;
}

/**
 * Up, Down, Home and End move through every visible row and wrap. Text fields
 * and a feedback dialog opened from the menu keep their own keys. The page
 * behind never scrolls and the menu never closes.
 */
export function onMenuKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, select, dialog[open]")) return;
  const menu = event.currentTarget;
  const rows = visibleRows(menu);
  const next = menuRowIndex(event.key, rows.indexOf(document.activeElement as HTMLElement), rows.length);
  if (next === null) return;
  event.preventDefault();
  event.stopPropagation();
  rows[next].focus({ preventScroll: true });
  reveal(rows[next], menu);
}
