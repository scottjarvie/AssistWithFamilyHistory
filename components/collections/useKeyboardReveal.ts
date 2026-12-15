"use client";

import { useEffect, useState } from "react";

/** Keep at least this much of the strip visible beside a revealed chip. */
const MIN_CLEARANCE = 6;
const MAX_CLEARANCE = 20;

/**
 * Sideways chip strips reveal a focused chip only for keyboard focus.
 *
 * A pointer press must not scroll the strip (0px movement), so the scroll
 * position at pointerdown is restored when the pressed chip takes focus.
 * Tab and Shift+Tab bring the whole chip into view with clearance that adapts
 * to any sticky child (such as an options finder) pinned to the strip's start.
 */
export function useKeyboardReveal() {
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!node) return;
    let pointerScroll: number | null = null;
    const onPointerDown = () => { pointerScroll = node.scrollLeft; };
    const onKeyDown = () => { pointerScroll = null; };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!target || target === node || typeof (target as HTMLElement).getBoundingClientRect !== "function") return;
      if (pointerScroll !== null) {
        const left = pointerScroll;
        pointerScroll = null;
        const restore = () => { if (node.scrollLeft !== left) node.scrollLeft = left; };
        restore();
        // Some engines scroll the focused element after focus events settle.
        requestAnimationFrame(restore);
        return;
      }
      revealChip(node, target as HTMLElement);
    };
    node.addEventListener("pointerdown", onPointerDown);
    // Document-level, so Tab from outside the strip still counts as keyboard.
    document.addEventListener("keydown", onKeyDown, true);
    node.addEventListener("focusin", onFocusIn);
    return () => {
      node.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
      node.removeEventListener("focusin", onFocusIn);
    };
  }, [node]);
  // A callback ref, so strips that appear later are still wired.
  return setNode;
}

/** Scrolls `strip` so the chip enclosing `target` is fully visible with clearance. */
export function revealChip(strip: HTMLElement, target: HTMLElement) {
  if (strip.scrollWidth <= strip.clientWidth) return;
  let chip: HTMLElement = target;
  while (chip.parentElement && chip.parentElement !== strip && strip.contains(chip.parentElement)) {
    const parent = chip.parentElement;
    // Display-contents groups have no box; keep the nearest real chip.
    if (getComputedStyle(parent).display === "contents") break;
    chip = parent;
  }
  const box = strip.getBoundingClientRect();
  const rect = chip.getBoundingClientRect();
  let sticky = 0;
  for (const child of Array.from(strip.children)) {
    if (child === chip) continue;
    if (getComputedStyle(child).position === "sticky") sticky = Math.max(sticky, child.getBoundingClientRect().width);
  }
  const style = getComputedStyle(strip);
  const padStart = parseFloat(style.paddingLeft) || 0;
  const padEnd = parseFloat(style.paddingRight) || 0;
  const innerStart = box.left + padStart + sticky;
  const innerEnd = box.right - padEnd;
  const room = innerEnd - innerStart;
  // Adaptive clearance: generous beside small chips, never more than the space left over.
  const clearance = Math.max(MIN_CLEARANCE, Math.min(MAX_CLEARANCE, Math.floor((room - rect.width) / 2)));
  let delta = 0;
  if (rect.width + clearance * 2 > room) {
    // A chip that (nearly) fills the strip: pin its start to the padding edge so its end,
    // including the remove button and focus ring, lands inside the strip.
    delta = rect.left - innerStart;
  } else if (rect.left < innerStart + clearance) delta = rect.left - (innerStart + clearance);
  else if (rect.right > innerEnd - clearance) delta = rect.right - (innerEnd - clearance);
  if (delta) strip.scrollLeft += delta;
}
