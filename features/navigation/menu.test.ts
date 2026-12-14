import { describe, expect, test } from "vitest";
import { appNavigationSections, moreNavigationSections, primaryNavigationSections } from "@/components/layout/appNavigation";
import { isFolded, menuRowIndex } from "@/components/layout/menuKeys";

const links = (sections: readonly { items: readonly { href: string }[] }[]) => sections.flatMap(section => section.items.map(item => item.href));

describe("the one top-right menu", () => {
  test("everyday pages and More pages together hold every destination once", () => {
    const shown = [...links(primaryNavigationSections), ...links(moreNavigationSections)];
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.sort()).toEqual(links(appNavigationSections).sort());
  });

  test("arrows wrap, Home and End jump, and other keys are left alone", () => {
    expect(menuRowIndex("ArrowDown", 0, 3)).toBe(1);
    expect(menuRowIndex("ArrowDown", 2, 3)).toBe(0);
    expect(menuRowIndex("ArrowUp", 0, 3)).toBe(2);
    expect(menuRowIndex("ArrowDown", -1, 3)).toBe(0);
    expect(menuRowIndex("ArrowUp", -1, 3)).toBe(2);
    expect(menuRowIndex("Home", 2, 3)).toBe(0);
    expect(menuRowIndex("End", 0, 3)).toBe(2);
    expect(menuRowIndex("Enter", 1, 3)).toBeNull();
    expect(menuRowIndex("ArrowDown", 0, 0)).toBeNull();
  });

  test("rows inside a closed fold are skipped, but its own summary is not", () => {
    type Node = { tagName: string; open?: boolean; parentElement: Node | null; closest: () => Node | null };
    const node = (tagName: string, parentElement: Node | null, open?: boolean): Node => {
      const self: Node = { tagName, parentElement, open, closest: () => tagName === "DETAILS" && !open ? self : parentElement?.closest() ?? null };
      return self;
    };
    const folded = (row: Node) => isFolded(row as unknown as Element);
    const nav = node("NAV", null);
    const closed = node("DETAILS", nav, false);
    const opened = node("DETAILS", nav, true);
    expect(folded(node("SUMMARY", closed))).toBe(false);
    expect(folded(node("A", node("DIV", closed)))).toBe(true);
    expect(folded(node("SUMMARY", node("DETAILS", closed, false)))).toBe(true);
    expect(folded(node("SUMMARY", node("DETAILS", closed, true)))).toBe(true);
    expect(folded(node("A", opened))).toBe(false);
    expect(folded(node("A", nav))).toBe(false);
  });
});
