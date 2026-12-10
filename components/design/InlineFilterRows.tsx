"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type FilterOption = {
  value: string;
  label: string;
  count?: number;
  /** Sub-options open a third row when this option is selected. One level only. */
  children?: FilterOption[];
};

export type FilterCategory = {
  id: string;
  label: string;
  options: FilterOption[];
  /** Allow more than one option (default true). */
  multiple?: boolean;
  /** Higher numbers sort first, so the most-used categories lead the strip. */
  usage?: number;
};

/** Selected values per category id; sub-option values sit beside their parents. */
export type FilterSelection = Record<string, string[]>;

export type InlineFilterRowsProps = {
  categories: FilterCategory[];
  selected: FilterSelection;
  onChange: (next: FilterSelection) => void;
  /** Optional explicit Clear handler; defaults to `onChange({})`. */
  onClear?: () => void;
  /** Region name, e.g. "Filter people". */
  label?: string;
  /** Show the inline finder when a category has more options than this. */
  finderThreshold?: number;
  defaultCollapsed?: boolean;
  /** Category whose options row starts open, e.g. from a deep link. */
  defaultOpenCategory?: string | null;
  className?: string;
};

/** Most-used first; ties keep the caller's order. */
export function orderFilterCategories(categories: readonly FilterCategory[]): FilterCategory[] {
  return categories.map((category, index) => ({ category, index }))
    .sort((a, b) => (b.category.usage ?? 0) - (a.category.usage ?? 0) || a.index - b.index)
    .map(entry => entry.category);
}

/** Toggle one value. Single-choice categories replace; clearing a parent also clears its sub-options. */
export function toggleFilterValue(selection: FilterSelection, category: FilterCategory, value: string): FilterSelection {
  const current = selection[category.id] ?? [];
  let next: string[];
  if (current.includes(value)) {
    const option = category.options.find(item => item.value === value);
    const children = new Set(option?.children?.map(child => child.value) ?? []);
    next = current.filter(item => item !== value && !children.has(item));
  } else if (category.multiple === false && category.options.some(item => item.value === value)) {
    next = [value];
  } else {
    next = [...current, value];
  }
  const result = { ...selection };
  if (next.length) result[category.id] = next;
  else delete result[category.id];
  return result;
}

export function activeFilterCount(selection: FilterSelection): number {
  return Object.values(selection).reduce((total, values) => total + values.length, 0);
}

/** Case- and accent-insensitive finder match over option labels. */
export function findFilterOptions(options: readonly FilterOption[], query: string): FilterOption[] {
  const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const needle = fold(query.trim());
  if (!needle) return [...options];
  return options.filter(option => fold(option.label).includes(needle));
}

/** "Born: 1880s, 1890s · Place: England" — readable summary of active selections. */
export function summarizeFilterSelection(categories: readonly FilterCategory[], selection: FilterSelection): string {
  return categories.flatMap(category => {
    const values = selection[category.id];
    if (!values?.length) return [];
    const labels = new Map<string, string>();
    for (const option of category.options) {
      labels.set(option.value, option.label);
      for (const child of option.children ?? []) labels.set(child.value, child.label);
    }
    return [`${category.label}: ${values.map(value => labels.get(value) ?? value).join(", ")}`];
  }).join(" · ");
}

const CHIP = "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm transition-colors duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 min-h-11 pointer-fine:min-h-8";
const CHIP_IDLE = "border-border bg-card text-foreground hover:bg-muted";
const CHIP_ON = "border-primary bg-primary text-primary-foreground";
const STRIP = "flex min-w-0 items-center gap-1.5 overflow-x-auto overscroll-x-contain py-1 [scrollbar-width:thin]";

/**
 * The locked inline horizontal filter pattern — never a pop-up or sheet.
 *   Row 1: categories (most used first), collapse toggle, active summary, Clear.
 *   Row 2: the open category's options with counts, plus a finder for long lists.
 *   Row 3: sub-options of the selected option, when it has any. Never more rows.
 */
export function InlineFilterRows({ categories, selected, onChange, onClear, label = "Filters", finderThreshold = 8, defaultCollapsed = false, defaultOpenCategory = null, className }: InlineFilterRowsProps) {
  const id = useId();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [openId, setOpenId] = useState<string | null>(defaultOpenCategory);
  const [parentValue, setParentValue] = useState<string | null>(null);
  const ordered = orderFilterCategories(categories);
  const open = ordered.find(category => category.id === openId) ?? null;
  const activeCount = activeFilterCount(selected);
  const summary = summarizeFilterSelection(ordered, selected);
  const rowsId = `${id}-rows`;
  const optionsId = `${id}-options`;
  const categoryButtonId = (categoryId: string) => `${id}-category-${categoryId}`;

  // Row 3 follows the option just chosen, else the first selected option that has sub-options.
  const openValues = open ? selected[open.id] ?? [] : [];
  const withChildren = open?.options.filter(option => option.children?.length && openValues.includes(option.value)) ?? [];
  const parent = withChildren.find(option => option.value === parentValue) ?? withChildren[0] ?? null;

  const choose = (category: FilterCategory, option: FilterOption) => {
    const next = toggleFilterValue(selected, category, option.value);
    onChange(next);
    const nowSelected = next[category.id]?.includes(option.value) ?? false;
    setParentValue(nowSelected && option.children?.length ? option.value : null);
  };

  const closeRows = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    const returnTo = categoryButtonId(open.id);
    setOpenId(null);
    document.getElementById(returnTo)?.focus();
  };

  return (
    <div role="region" aria-label={label} className={cn("min-w-0 space-y-1", className)} onKeyDown={closeRows}>
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={rowsId}
          onClick={() => setCollapsed(value => !value)}
          className={cn(CHIP, CHIP_IDLE, "gap-1 px-2.5")}
        >
          <span>{label}</span>
          {activeCount ? <span className="figure rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">{activeCount}</span> : null}
          <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform duration-150 motion-reduce:transition-none", collapsed ? "-rotate-90" : "")} />
        </button>
        <div id={rowsId} hidden={collapsed} className="min-w-0 flex-1">
          <div role="group" aria-label="Filter categories" className={STRIP}>
            {ordered.map(category => {
              const count = selected[category.id]?.length ?? 0;
              const isOpen = category.id === openId;
              return (
                <button
                  key={category.id}
                  id={categoryButtonId(category.id)}
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? optionsId : undefined}
                  onClick={() => { setOpenId(isOpen ? null : category.id); setParentValue(null); }}
                  className={cn(CHIP, isOpen ? "border-foreground bg-secondary text-foreground" : count ? cn(CHIP_IDLE, "border-primary") : CHIP_IDLE)}
                >
                  <span>{category.label}</span>
                  {count ? <span className="figure text-xs font-semibold text-primary">{count}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
        {activeCount ? (
          <div className="flex min-w-0 shrink items-center gap-2">
            <p className="hidden min-w-0 truncate text-sm text-muted-foreground lg:block" title={summary}>{summary}</p>
            <button
              type="button"
              onClick={() => { if (onClear) onClear(); else onChange({}); setParentValue(null); }}
              aria-label={`Clear ${activeCount} filter${activeCount === 1 ? "" : "s"}`}
              className={cn(CHIP, "border-transparent px-2 text-primary hover:bg-muted")}
            >
              <X aria-hidden="true" className="size-4" />
              <span>Clear</span>
            </button>
          </div>
        ) : null}
      </div>
      <p className="sr-only" role="status">{activeCount ? `Filtered by ${summary}` : ""}</p>
      {open && !collapsed ? (
        <FilterOptionsRow
          key={open.id}
          id={optionsId}
          category={open}
          selected={selected[open.id] ?? []}
          finder={open.options.length > finderThreshold}
          onChoose={option => choose(open, option)}
        />
      ) : null}
      {open && parent && !collapsed ? (
        <div role="group" aria-label={`${parent.label} options`} className={cn(STRIP, "border-l-2 border-border-subtle pl-2")}>
          {withChildren.length > 1 ? (
            <>
              {withChildren.map(option => {
                const isViewing = option.value === parent.value;
                const childCount = (option.children ?? []).filter(child => openValues.includes(child.value)).length;
                return (
                  <button
                    key={`sub-${option.value}`}
                    type="button"
                    aria-pressed={isViewing}
                    aria-label={`Show ${option.label} sub-options`}
                    onClick={() => setParentValue(option.value)}
                    className={cn(
                      CHIP,
                      isViewing ? "border-foreground bg-secondary font-medium text-foreground" : CHIP_IDLE,
                    )}
                  >
                    <span>{option.label}</span>
                    {childCount ? <span className="figure text-xs font-semibold text-primary">{childCount}</span> : null}
                  </button>
                );
              })}
              <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />
            </>
          ) : null}
          {(parent.children ?? []).map(child => (
            <OptionChip key={child.value} option={child} pressed={selected[open.id]?.includes(child.value) ?? false} onClick={() => onChange(toggleFilterValue(selected, open, child.value))} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function OptionChip({ option, pressed, onClick }: { option: FilterOption; pressed: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick} className={cn(CHIP, pressed ? CHIP_ON : CHIP_IDLE)}>
      <span>{option.label}</span>
      {option.count !== undefined ? <span className={cn("figure text-xs", pressed ? "text-primary-foreground" : "text-muted-foreground")}>{option.count.toLocaleString("en-US")}</span> : null}
      {option.children?.length ? <ChevronDown aria-hidden="true" className="size-3.5 -rotate-90" /> : null}
    </button>
  );
}

function FilterOptionsRow({ id, category, selected, finder, onChoose }: { id: string; category: FilterCategory; selected: string[]; finder: boolean; onChoose: (option: FilterOption) => void }) {
  const [query, setQuery] = useState("");
  const options = findFilterOptions(category.options, query);
  return (
    <div id={id} role="group" aria-label={`${category.label} options`} className={STRIP}>
      {finder ? (
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          aria-label={`Find ${category.label.toLowerCase()}`}
          placeholder="Find…"
          className="h-11 w-28 shrink-0 rounded-full border border-border bg-background px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-fine:h-8"
        />
      ) : null}
      {options.map(option => (
        <OptionChip key={option.value} option={option} pressed={selected.includes(option.value)} onClick={() => onChoose(option)} />
      ))}
      {finder && options.length === 0 ? <span className="shrink-0 px-2 text-sm text-muted-foreground">No match</span> : null}
    </div>
  );
}
