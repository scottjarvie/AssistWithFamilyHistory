"use client";

import { useId, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, CornerDownLeft, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { SafeLink } from "@/components/layout/SafeLink";
import { collectionFilterHref } from "./filterHref";

export type CollectionFacet = {
  key: string; label: string; picker?: boolean; count?: number;
  kind?: "filter" | "order"; defaultLabel?: string;
  options: { value: string; label: string; count?: number }[];
};

/** Presentation controls a CollectionWorkspace hands in so search, filters and arrangement share rows. */
export type CollectionToolbarSlots = { view: ReactNode; arrange: ReactNode; options: ReactNode };

const rail = "flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const pill = "inline-flex min-h-11 max-w-[14rem] shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:pointer-fine:min-h-9";

/**
 * Inline filter toolbar. Row 1 holds the search (and, inside a workspace, the
 * view switch); row 2 holds the filter families, ordering and options.
 * Choosing a family opens its options in the row below, never a pop-up. Each
 * option is a plain GET link, so facets still combine and every state stays
 * shareable. Clear all is always rendered; on phones it shows once something is active.
 */
export function CollectionFilters({ path, noun, query, queryLabel, placeholder, values = {}, facets = [], searchLabel = "Search", toolbar }: {
  path: string; noun: string; query: string; queryLabel: string; placeholder: string;
  values?: Record<string, string>; facets?: CollectionFacet[]; searchLabel?: string; toolbar?: CollectionToolbarSlots;
}) {
  const id = useId();
  const router = useRouter();
  const searchInput = useRef<HTMLInputElement>(null);
  const href = (patch: Record<string, string>) => collectionFilterHref(path, query, values, patch);
  // Facet links carry the committed search for no-JS and new-tab use; a plain
  // click also keeps any search text typed but not yet submitted.
  const keepTyped = (patch: Record<string, string>) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const typed = searchInput.current?.value;
    if (typed === undefined || "q" in patch || typed.trim() === query) return;
    event.preventDefault();
    router.push(collectionFilterHref(path, query, values, patch, typed));
  };
  const pickers = facets.filter(facet => facet.picker !== false);
  const active = facets.filter(facet => values[facet.key]);
  const anyActive = Boolean(query) || active.length > 0;
  const [openKey, setOpenKey] = useState<string | null>(() => pickers.find(facet => values[facet.key])?.key ?? null);
  const open = pickers.find(facet => facet.key === openKey);
  const valueLabel = (facet: CollectionFacet) => facet.options.find(option => option.value === values[facet.key])?.label || values[facet.key];
  // Non-picker facets (e.g. status chosen through built-in views) still get a removable chip.
  const hiddenActive = active.filter(facet => facet.picker === false);

  return <div className="mb-3 min-w-0 space-y-2">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <SearchForm key={JSON.stringify({ query, values })} inputRef={searchInput} path={path} noun={noun} query={query} queryLabel={queryLabel} placeholder={placeholder} values={values} searchLabel={searchLabel} />
      {toolbar && <div className="order-2 shrink-0 lg:order-4">{toolbar.view}</div>}

      {/* Always rendered, even with no facet pickers, so Clear all never disappears. */}
      <div className="order-3 flex min-w-0 basis-full items-center gap-2 lg:basis-0 lg:flex-1" aria-label="Active filters and ordering">
        <div role="group" aria-label={`Filter ${noun}`} className={rail}>
          {query && <SafeLink href={href({ q: "" })} className={`${pill} border-primary/40 bg-primary/10 text-foreground`} aria-label={`Remove search filter: ${query}`} title={query}>
            <span className="shrink-0 text-muted-foreground">Search</span><span className="min-w-0 truncate">{query}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
          </SafeLink>}
          {hiddenActive.map(facet => <SafeLink key={facet.key} href={href({ [facet.key]: "" })} onClick={keepTyped({ [facet.key]: "" })} className={`${pill} border-primary/40 bg-primary/10 text-foreground`} aria-label={`Remove ${facet.label} filter`}>
            <span className="min-w-0 truncate">{facet.label}: {valueLabel(facet)}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
          </SafeLink>)}
          {pickers.map(facet => {
            const chosen = Boolean(values[facet.key]);
            const expanded = openKey === facet.key;
            return <span key={facet.key} className="inline-flex shrink-0 items-center">
              <button type="button" aria-expanded={expanded} aria-controls={`${id}-options`} onClick={() => setOpenKey(expanded ? null : facet.key)}
                className={`${pill} ${chosen ? "border-primary/40 bg-primary/10 text-foreground" : expanded ? "border-foreground/30 bg-secondary text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"} ${chosen ? "rounded-r-none border-r-0 pr-2" : ""}`}>
                <span className="min-w-0 truncate">{facet.label}{chosen ? `: ${valueLabel(facet)}` : ""}</span>
                {facet.count !== undefined && !chosen && <span className="font-mono text-xs tabular-nums">{facet.count}</span>}
                <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
              </button>
              {chosen && <SafeLink href={href({ [facet.key]: "" })} onClick={keepTyped({ [facet.key]: "" })} aria-label={`Remove ${facet.label} ${facet.kind === "order" ? "ordering" : "filter"}`} className={`${pill} rounded-l-none border-primary/40 bg-primary/10 px-2 text-foreground`}>
                <X aria-hidden="true" className="size-3.5" />
              </SafeLink>}
            </span>;
          })}
          {toolbar?.arrange}
        </div>
        {toolbar?.options}
        {anyActive
          ? <SafeLink href={path} className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-1 text-sm text-primary underline underline-offset-4 md:pointer-fine:min-h-9">Clear all</SafeLink>
          : <span aria-disabled="true" className="hidden min-h-11 shrink-0 items-center whitespace-nowrap px-1 text-sm sm:inline-flex md:pointer-fine:min-h-9 text-muted-foreground">Clear all</span>}
      </div>
    </div>

    {open && <div id={`${id}-options`} role="group" aria-label={`${open.label} options`} className={`${rail} border-l-2 border-border pl-2`}>
      <SafeLink href={href({ [open.key]: "" })} onClick={keepTyped({ [open.key]: "" })} aria-current={!values[open.key] ? "true" : undefined}
        className={`${pill} ${!values[open.key] ? "border-foreground/30 bg-secondary font-medium text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}>
        <span className="truncate">{open.defaultLabel || `Any ${open.label.toLowerCase()}`}</span>{open.count !== undefined && <span className="font-mono text-xs tabular-nums">{open.count}</span>}
      </SafeLink>
      {open.options.map(option => {
        const selected = values[open.key] === option.value;
        return <SafeLink key={option.value} href={href({ [open.key]: option.value })} onClick={keepTyped({ [open.key]: option.value })} aria-current={selected ? "true" : undefined}
          className={`${pill} ${selected ? "border-primary/40 bg-primary/10 font-medium text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}>
          <span className="truncate first-letter:uppercase">{option.label}</span>{option.count !== undefined && <span className="font-mono text-xs tabular-nums">{option.count}</span>}
        </SafeLink>;
      })}
    </div>}
  </div>;
}

/** Search with the icon inside; keyed by the committed search so it resets after each submit. */
function SearchForm({ inputRef, path, noun, query, queryLabel, placeholder, values, searchLabel }: {
  inputRef: RefObject<HTMLInputElement | null>; path: string; noun: string; query: string; queryLabel: string; placeholder: string; values: Record<string, string>; searchLabel: string;
}) {
  const [typed, setTyped] = useState(Boolean(query));
  return <form role="search" aria-label={`Find ${noun}`} className="relative order-1 flex min-w-0 flex-1 basis-48 items-center lg:max-w-56 2xl:max-w-xs" action={path} method="get">
    <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
    <Input ref={inputRef} name="q" defaultValue={query} aria-label={queryLabel} placeholder={placeholder} onInput={event => setTyped(Boolean(event.currentTarget.value))} className="min-w-0 flex-1 bg-card pl-9 pr-20" />
    {Object.entries(values).map(([key, value]) => value ? <input key={key} type="hidden" name={key} value={value} /> : null)}
    <span className="absolute right-1 flex items-center">
      {typed && <button type="button" aria-label="Clear search text" title="Clear search text" onClick={() => { if (inputRef.current) { inputRef.current.value = ""; inputRef.current.focus(); } setTyped(false); }} className="collection-inline-control inline-flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:pointer-fine:size-7">
        <X aria-hidden="true" className="size-4" />
      </button>}
      <button type="submit" aria-label={searchLabel} title={searchLabel} className="collection-inline-control inline-flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:pointer-fine:size-7">
        <CornerDownLeft aria-hidden="true" className="size-4" />
      </button>
    </span>
  </form>;
}
