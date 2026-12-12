"use client";

import { Fragment, isValidElement, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { LayoutGrid, List, Table2 } from "lucide-react";
import { IconTip } from "./IconTip";
import { cn } from "@/lib/utils";

export type DefaultViewValue = "list" | "grid" | "table";
export type ViewSwitchIcon = ReactElement;

export type ViewSwitchOption<V extends string = string> = V extends DefaultViewValue
  ? {
      value: V;
      /** The word is always shown next to the icon, at every width. */
      label: string;
      /** Defaults to the List / Grid / Table icon for those values. */
      icon?: ViewSwitchIcon;
    }
  : {
      value: V;
      /** The word is always shown next to the icon, at every width. */
      label: string;
      /** Required for custom views so an option never renders without an icon. */
      icon: ViewSwitchIcon;
    };

export type ViewSwitchProps<V extends string = string> = {
  options: readonly ViewSwitchOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Accessible name of the group, e.g. "View". */
  label?: string;
  className?: string;
};

const DEFAULT_ICONS = new Map<string, ReactNode>([
  ["list", <List key="list" />],
  ["grid", <LayoutGrid key="grid" />],
  ["table", <Table2 key="table" />],
]);

function resolveViewIcon(option: { value: string; icon?: unknown }): ReactNode {
  if (isValidElement(option.icon) && option.icon.type !== Fragment) {
    return option.icon;
  }
  return DEFAULT_ICONS.get(option.value) ?? <LayoutGrid />;
}

export const LIST_GRID_TABLE: readonly ViewSwitchOption<"list" | "grid" | "table">[] = [
  { value: "list", label: "List" },
  { value: "grid", label: "Grid" },
  { value: "table", label: "Table" },
];

/** Roving radio keyboard model: arrows wrap, Home/End jump. Returns null for other keys. */
export function nextViewIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (current + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * The List / Grid / Table switcher. Every option always shows its icon AND
 * its word, everywhere. Radio-group semantics with a roving tab stop.
 */
export function ViewSwitch<V extends string>({ options, value, onChange, label = "View", className }: ViewSwitchProps<V>) {
  const selectedIndex = Math.max(0, options.findIndex(option => option.value === value));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = nextViewIndex(selectedIndex, event.key, options.length);
    if (next === null) return;
    event.preventDefault();
    onChange(options[next].value as V);
    const radios = event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
    radios[next]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn("inline-flex min-w-0 items-center gap-0.5 rounded-lg border border-border bg-card p-0.5", className)}>
      {options.map((option, index) => {
        const checked = index === selectedIndex;
        return (
          <IconTip key={option.value} label={option.label} hideFromMd>
          <button
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option.value as V)}
            className={cn(
              "inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0",
              checked ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <span aria-hidden="true" className="inline-flex">{resolveViewIcon(option)}</span>
            <span>{option.label}</span>
          </button>
          </IconTip>
        );
      })}
    </div>
  );
}
