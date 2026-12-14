import { describe, expect, test } from "vitest";
import { appNavigationSections, moreNavigationSections, primaryNavigationSections } from "@/components/layout/appNavigation";
import { menuRowIndex } from "@/components/layout/menuKeys";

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
});
