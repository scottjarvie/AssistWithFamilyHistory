import type { ComponentProps } from "react";
import type { SheetContent } from "@/components/ui/sheet";

type ContentProps = ComponentProps<typeof SheetContent>;

export function nestedDialogGuards(getParent: () => HTMLElement | null) {
  const activeDialog = () => getParent()?.querySelector<HTMLDialogElement>("dialog[open]");

  const onInteractOutside: ContentProps["onInteractOutside"] = event => {
    if (activeDialog()) event.preventDefault();
  };
  const onEscapeKeyDown: ContentProps["onEscapeKeyDown"] = event => {
    const dialog = activeDialog();
    if (!dialog) return;
    event.preventDefault();
    // Radix handles Escape at document capture. Close only the native dialog.
    dialog.close();
  };
  const onKeyDownCapture: ContentProps["onKeyDownCapture"] = event => {
    // Keep the sheet's focus loop out of native Tab and Shift+Tab traversal.
    if (event.key === "Tab" && activeDialog()) event.stopPropagation();
  };
  const onClickCapture: ContentProps["onClickCapture"] = event => {
    const dialog = activeDialog();
    if (!dialog || (event.target !== dialog && dialog.contains(event.target as Node))) return;
    // Native backdrop clicks are retargeted to the dialog element itself.
    event.preventDefault();
    event.stopPropagation();
  };
  const onScrollCapture: ContentProps["onScrollCapture"] = event => {
    if (activeDialog()) event.stopPropagation();
  };

  return {
    canClose: () => !activeDialog(),
    contentProps: { onInteractOutside, onEscapeKeyDown, onKeyDownCapture, onClickCapture, onScrollCapture },
  };
}
