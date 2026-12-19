"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ListFilter, Search, X } from "lucide-react";
import { IconAction, IconTip, findFilterOptions } from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { collectionFilterHref } from "./filterHref";
import { useKeyboardReveal } from "./useKeyboardReveal";

export type CollectionFacet = {
  key: string; label: string; picker?: boolean; count?: number;
  kind?: "filter" | "order"; defaultLabel?: string;
  options: { value: string; label: string; count?: number }[];
};

const rail = "collection-strip min-w-0 max-w-full items-center gap-1.5 overflow-x-auto overscroll-x-contain";
const touchHeight = "min-h-11";
const pillBase = `inline-flex ${touchHeight} items-center gap-1.5 rounded-md border px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`;
/** Standalone chips keep their size and scroll; a chosen facet chip (label + remove) is sized by `.collection-chip`. */
const pill = `${pillBase} max-w-[min(14rem,100%)] shrink-0`;
const idle = "border-edge bg-card text-muted-foreground hover:text-foreground";
const selected = "border-primary bg-secondary font-medium text-foreground";

/** URL-backed facets. Categories and their options occupy their own inline scroll rows. */
export function CollectionFilters({ path, noun, query, queryLabel, placeholder, values = {}, facets = [], searchLabel = "Search" }: {
  path: string; noun: string; query: string; queryLabel: string; placeholder: string;
  values?: Record<string, string>; facets?: CollectionFacet[]; searchLabel?: string;
}) {
  const id = useId();
  const router = useRouter();
  const searchInput = useRef<HTMLInputElement>(null);
  const activeRail = useKeyboardReveal();
  const optionRail = useKeyboardReveal();
  useEffect(() => { if (searchInput.current) searchInput.current.value=query; },[query]);
  const href = (patch: Record<string, string>) => collectionFilterHref(path, query, values, patch);
  // Links retain the committed search for new tabs and GET navigation.
  // An ordinary click also carries search text typed but not yet submitted.
  const keepTyped = (patch: Record<string, string>) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const typed = searchInput.current?.value;
    if (typed === undefined || "q" in patch || typed.trim() === query) return;
    event.preventDefault();
    router.push(collectionFilterHref(path, query, values, patch, typed));
  };
  const pickers = facets.filter(facet => facet.picker !== false);
  const active = facets.filter(facet => values[facet.key]);
  const hasQuery = Boolean(query.trim());
  const anyActive = hasQuery || Object.entries(values).some(([key, value]) =>
    value && !facets.some(facet => facet.key === key && facet.kind === "order"),
  );
  const [mobileExpanded, setMobileExpanded] = useState(() => pickers.some(facet => values[facet.key]));
  const [openKey, setOpenKey] = useState<string | null>(() => pickers.find(facet => values[facet.key])?.key ?? null);
  const [optionQuery, setOptionQuery] = useState("");
  const open = pickers.find(facet => facet.key === openKey);
  const optionFinder = Boolean(open && open.options.length > 8);
  const options = open ? findFilterOptions(open.options, optionQuery) : [];
  const valueLabel = (facet: CollectionFacet) => facet.options.find(option => option.value === values[facet.key])?.label ?? values[facet.key];
  const hiddenActive = active.filter(facet => facet.picker === false);
  const activeCount = (hasQuery ? 1 : 0) + active.filter(facet => facet.kind !== "order").length;
  const filtersLabel = activeCount > 0 ? `Filters — ${activeCount} active` : "Filters";

  return <div className="collection-search mb-2 grid min-w-0 items-start gap-2">
    <form role="search" aria-label={`Find ${noun}`} className="flex min-w-0 max-w-xl items-start gap-2" action={path} method="get">
      <Input ref={searchInput} name="q" defaultValue={query} aria-label={queryLabel} placeholder={placeholder} className={`${touchHeight} min-w-0 flex-1 bg-card`} />
      {Object.entries(values).map(([key, value]) => value ? <input key={key} type="hidden" name={key} value={value} /> : null)}
      <IconAction type="submit" icon={<Search/>} label={searchLabel} tone="primary"/>
      {pickers.length > 0 && <IconTip label={filtersLabel} className="md:hidden"><Button
        type="button" aria-label={filtersLabel} variant="outline" data-narrowed={pickers.some(f=>f.kind!=="order" && !!values[f.key])} aria-expanded={mobileExpanded} aria-controls={`${id}-categories`}
        onClick={() => setMobileExpanded(!mobileExpanded)} className="min-h-11 min-w-11 shrink-0 gap-1.5 px-2.5 md:hidden data-[narrowed=true]:ring-2 data-[narrowed=true]:ring-primary"
      ><ListFilter aria-hidden="true" className="size-4 shrink-0" /><span className="max-sm:sr-only">Filters</span>{activeCount > 0 && <span data-active-count="" aria-hidden="true" className="figure inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-xs font-semibold leading-none text-primary-foreground">{activeCount}</span>}</Button></IconTip>}
    </form>

    {(pickers.length > 0 || active.length > 0 || anyActive) && <div role="group" className={`collection-filter-bar min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 ${mobileExpanded||anyActive?"flex":"hidden md:flex"}`} aria-label="Active filters and ordering">
      <div ref={activeRail} className={`flex flex-1 basis-[18rem] ${rail} md:flex-initial md:basis-auto md:flex-wrap md:overflow-visible`}>
        {hasQuery && <SafeLink href={href({ q: "" })} className={`${pill} ${selected}`} aria-label={`Search ${query} — remove search filter`} title={query}>
          <span className="shrink-0 text-muted-foreground">Search</span>{" "}<span className="min-w-0 truncate">{query}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
        </SafeLink>}
        {hiddenActive.map(facet => <SafeLink key={facet.key} href={href({ [facet.key]: "" })} onClick={keepTyped({ [facet.key]: "" })} className={`${pill} ${selected}`} aria-label={`${facet.label}: ${valueLabel(facet)} — remove ${facet.label} filter`}>
          <span className="min-w-0 truncate">{facet.label}: {valueLabel(facet)}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
        </SafeLink>)}
        {pickers.length > 0 && <div id={`${id}-categories`} role="group" aria-label={`Filter ${noun}`} className={mobileExpanded ? "contents" : "hidden md:contents"}>
          {pickers.map(facet => {
            const chosen = Boolean(values[facet.key]);
            const expanded = openKey === facet.key;
            const label = chosen ? `${facet.label}: ${valueLabel(facet)}` : facet.label;
            return <span key={facet.key} className={chosen ? "collection-chip inline-flex items-center" : "inline-flex shrink-0 items-center"}>
              <button type="button" id={`${id}-category-${facet.key}`} aria-expanded={expanded}
                aria-controls={expanded ? `${id}-options` : undefined}
                onClick={() => { setOpenKey(expanded ? null : facet.key); setOptionQuery(""); }}
                className={chosen ? `${pillBase} ${selected} collection-chip-label rounded-r-none border-r-0 pr-2` : `${pill} ${expanded ? selected : idle}`}>
                <span title={label} className="min-w-0 truncate">{label}</span>
                <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
              </button>
              {chosen && <SafeLink href={href({ [facet.key]: "" })} onClick={keepTyped({ [facet.key]: "" })} aria-label={`Remove ${facet.label} ${facet.kind === "order" ? "ordering" : "filter"}`} className={`${pillBase} ${selected} collection-chip-remove min-w-11 shrink-0 justify-center rounded-l-none px-2`}>
                <X aria-hidden="true" className="size-3.5" />
              </SafeLink>}
            </span>;
          })}
        </div>}
        {!mobileExpanded && pickers.filter(facet => values[facet.key]).map(facet => <SafeLink key={facet.key} href={href({ [facet.key]: "" })} onClick={keepTyped({ [facet.key]: "" })} aria-label={`${facet.label}: ${valueLabel(facet)} — remove ${facet.label} ${facet.kind === "order" ? "ordering" : "filter"}`} className={`${pill} ${selected} md:hidden`}>
          <span className="min-w-0 truncate">{facet.label}: {valueLabel(facet)}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
        </SafeLink>)}
      </div>
      {anyActive && <SafeLink href={path} className={`inline-flex ${touchHeight} shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-sm font-medium text-primary underline-offset-4 hover:underline`}>Clear all{activeCount > 0 && <span className="figure rounded-sm bg-secondary px-1.5 text-xs text-foreground">{activeCount}<span className="sr-only"> active</span></span>}</SafeLink>}
    </div>}

    {open && <div ref={optionRail} id={`${id}-options`} role="group" aria-label={`${open.label} options`}
      className={`${mobileExpanded ? "flex" : "hidden md:flex"} ${rail} col-span-full border-l border-border pl-2 md:flex-wrap md:overflow-visible`}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        document.getElementById(`${id}-category-${open.key}`)?.focus();
        setOpenKey(null);
        setOptionQuery("");
      }}>
      {optionFinder && <Input type="search" value={optionQuery} onChange={event => setOptionQuery(event.target.value)}
        aria-label={`Find ${open.label.toLowerCase()} options`} placeholder="Find…" className={`${touchHeight} sticky left-0 z-10 w-28 shrink-0 bg-card`} />}
      <SafeLink href={href({ [open.key]: "" })} onClick={keepTyped({ [open.key]: "" })} aria-current={!values[open.key] ? "true" : undefined}
        className={`${pill} ${!values[open.key] ? selected : idle}`}>
        <span className="truncate">{open.defaultLabel || `Any ${open.label.toLowerCase()}`}</span>
      </SafeLink>
      {options.map(option => <SafeLink key={option.value} href={href({ [open.key]: option.value })} onClick={keepTyped({ [open.key]: option.value })}
        aria-current={values[open.key] === option.value ? "true" : undefined} className={`${pill} ${values[open.key] === option.value ? selected : idle}`}>
        <span title={option.label} className="truncate first-letter:uppercase">{option.label}</span>
        {option.count !== undefined && <span className="figure text-xs text-muted-foreground">{option.count}</span>}
      </SafeLink>)}
      {optionFinder && options.length === 0 && <span className="shrink-0 px-2 text-sm text-muted-foreground">No matching options</span>}
    </div>}
  </div>;
}
