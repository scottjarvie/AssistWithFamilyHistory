import { describe, expect, it, vi } from "vitest";
import { nestedDialogGuards } from "@/components/layout/nestedDialogGuards";

function menuFixture() {
  const dialogContent = {};
  const dialog = {
    contains: vi.fn(target => target === dialogContent),
    close: vi.fn(() => { open = false; }),
  };
  let open = true;
  const parent = {
    querySelector: vi.fn(selector => selector === "dialog[open]" && open ? dialog : null),
  } as unknown as HTMLElement;
  const guards = nestedDialogGuards(() => parent);
  return { ...guards, dialog, dialogContent, closeDialog: () => { open = false; } };
}

function event() {
  return { preventDefault: vi.fn(), stopPropagation: vi.fn() };
}

describe("feedback nested in the mobile account drawer", () => {
  it("routes Escape to the child and lets the parent close after it", () => {
    const menu = menuFixture();
    const escape = event();
    menu.contentProps.onEscapeKeyDown(escape as unknown as KeyboardEvent);
    expect(escape.preventDefault).toHaveBeenCalledOnce();
    expect(menu.dialog.close).toHaveBeenCalledOnce();
    expect(menu.canClose()).toBe(true);

    const nextEscape = event();
    menu.contentProps.onEscapeKeyDown(nextEscape as unknown as KeyboardEvent);
    expect(nextEscape.preventDefault).not.toHaveBeenCalled();
  });

  it.each([false, true])("leaves Tab traversal to the child with Shift=%s", shiftKey => {
    const menu = menuFixture();
    const tab = { ...event(), key: "Tab", shiftKey };
    menu.contentProps.onKeyDownCapture(tab as never);
    expect(tab.stopPropagation).toHaveBeenCalledOnce();
    expect(tab.preventDefault).not.toHaveBeenCalled();
    expect(menu.canClose()).toBe(false);
    menu.closeDialog();
    menu.contentProps.onKeyDownCapture(tab as never);
    expect(tab.stopPropagation).toHaveBeenCalledOnce();
  });

  it("leaves ordinary input key presses alone", () => {
    const menu = menuFixture();
    const input = { ...event(), key: "a" };
    menu.contentProps.onKeyDownCapture(input as never);
    expect(input.stopPropagation).not.toHaveBeenCalled();
    expect(input.preventDefault).not.toHaveBeenCalled();
  });

  it.each(["dismissableLayer.pointerDownOutside", "dismissableLayer.focusOutside"])("vetoes Radix %s until the child closes", kind => {
    const menu = menuFixture();
    const outside = new CustomEvent(kind, { cancelable: true });
    menu.contentProps.onInteractOutside(outside as never);
    expect(outside.defaultPrevented).toBe(true);
    expect(menu.canClose()).toBe(false);
    menu.closeDialog();
    const afterClose = new CustomEvent(kind, { cancelable: true });
    menu.contentProps.onInteractOutside(afterClose as never);
    expect(afterClose.defaultPrevented).toBe(false);
  });

  it.each(["backdrop", "outside"])("blocks %s click capture but keeps dialog controls clickable", kind => {
    const menu = menuFixture();
    const click = { ...event(), target: kind === "backdrop" ? menu.dialog : {} };
    menu.contentProps.onClickCapture(click as never);
    expect(click.preventDefault).toHaveBeenCalledOnce();
    expect(click.stopPropagation).toHaveBeenCalledOnce();
    expect(menu.canClose()).toBe(false);

    const dialogClick = { ...event(), target: menu.dialogContent };
    menu.contentProps.onClickCapture(dialogClick as never);
    expect(dialogClick.preventDefault).not.toHaveBeenCalled();
    expect(dialogClick.stopPropagation).not.toHaveBeenCalled();
    menu.closeDialog();
    menu.contentProps.onClickCapture(click as never);
    expect(click.stopPropagation).toHaveBeenCalledOnce();
  });

  it("isolates captured scroll without blocking native scrolling", () => {
    const menu = menuFixture();
    const scroll = event();
    menu.contentProps.onScrollCapture(scroll as never);
    expect(scroll.stopPropagation).toHaveBeenCalledOnce();
    expect(scroll.preventDefault).not.toHaveBeenCalled();
    expect(menu.canClose()).toBe(false);
    menu.closeDialog();
    menu.contentProps.onScrollCapture(scroll as never);
    expect(scroll.stopPropagation).toHaveBeenCalledOnce();
  });
});
