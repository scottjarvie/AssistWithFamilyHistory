"use client";

import { useId, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SafeLink } from "@/components/layout/SafeLink";
import { collectionFilterHref } from "./filterHref";

export type CollectionFacet = {
  key: string; label: string; picker?: boolean; count?: number;
  kind?: "filter" | "order"; defaultLabel?: string;
  options: { value: string; label: string; count?: number }[];
};

const rail = "flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
// The focus ring is inset so the scroll rail never clips it.
const pill = "inline-flex min-h-11 max-w-[14rem] shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * Inline two-row filter. Row 1 holds the filter families (and the search
 * chip); choosing a family opens its options in row 2, never a pop-up. Each
 * option is a plain GET link, so facets still combine and every state stays
 * shareable. Clear all is always visible and never wraps.
 */
export function CollectionFilters({ path, noun, query, queryLabel, placeholder, values = {}, facets = [], searchLabel = "Search" }: {
  path: string; noun: string; query: string; queryLabel: string; placeholder: string;
  values?: Record<string, string>; facets?: CollectionFacet[]; searchLabel?: string;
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
    <form key={JSON.stringify({ query, values })} role="search" aria-label={`Find ${noun}`} className="flex min-w-0 gap-2" action={path} method="get">
      <Input ref={searchInput} name="q" defaultValue={query} aria-label={queryLabel} placeholder={placeholder} className="h-11 min-w-0 flex-1 bg-card" />
      {Object.entries(values).map(([key, value]) => value ? <input key={key} type="hidden" name={key} value={value} /> : null)}
      <Button type="submit" className="min-h-11 shrink-0">{searchLabel}</Button>
    </form>

    {/* Always rendered, even with no facet pickers, so Clear all never disappears. */}
    <div className="flex min-w-0 items-center gap-2" aria-label="Active filters and ordering">
      <div role="group" aria-label={`Filter ${noun}`} className={rail}>
        {query && <SafeLink href={href({ q: "" })} className={`${pill} border-primary bg-primary/10 text-foreground`} aria-label={`Remove search filter: ${query}`} title={query}>
          <span className="shrink-0 text-muted-foreground">Search</span><span className="min-w-0 truncate">{query}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
        </SafeLink>}
        {hiddenActive.map(facet => <SafeLink key={facet.key} href={href({ [facet.key]: "" })} onClick={keepTyped({ [facet.key]: "" })} className={`${pill} border-primary bg-primary/10 text-foreground`} aria-label={`Remove ${facet.label} filter`}>
          <span className="min-w-0 truncate">{facet.label}: {valueLabel(facet)}</span><X aria-hidden="true" className="size-3.5 shrink-0" />
        </SafeLink>)}
        {pickers.map(facet => {
          const chosen = Boolean(values[facet.key]);
          const expanded = openKey === facet.key;
          return <span key={facet.key} className="inline-flex shrink-0 items-center">
            <button type="button" aria-expanded={expanded} aria-controls={`${id}-options`} onClick={() => setOpenKey(expanded ? null : facet.key)}
              className={`${pill} ${chosen ? "border-primary bg-primary/10 text-foreground" : expanded ? "border-edge bg-secondary text-foreground" : "border-edge bg-card text-muted-foreground hover:text-foreground"} ${chosen ? "rounded-r-none border-r-0 pr-2" : ""}`}>
              <span className="min-w-0 truncate">{facet.label}{chosen ? `: ${valueLabel(facet)}` : ""}</span>
              {facet.count !== undefined && !chosen && <span className="figure text-xs text-muted-foreground">{facet.count}</span>}
              <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
            </button>
            {chosen && <SafeLink href={href({ [facet.key]: "" })} onClick={keepTyped({ [facet.key]: "" })} aria-label={`Remove ${facet.label} ${facet.kind === "order" ? "ordering" : "filter"}`} className={`${pill} min-w-11 justify-center rounded-l-none border-primary bg-primary/10 px-2 text-foreground`}>
              <X aria-hidden="true" className="size-3.5" />
            </SafeLink>}
          </span>;
        })}
      </div>
      {anyActive
        ? <SafeLink href={path} className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-1 text-sm text-primary underline underline-offset-4">Clear all</SafeLink>
        : <span aria-disabled="true" className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-1 text-sm text-muted-foreground">Clear all</span>}
    </div>

    {open && <div id={`${id}-options`} role="group" aria-label={`${open.label} options`} className={`${rail} border-l-2 border-border pl-2`}>
      <SafeLink href={href({ [open.key]: "" })} onClick={keepTyped({ [open.key]: "" })} aria-current={!values[open.key] ? "true" : undefined}
        className={`${pill} ${!values[open.key] ? "border-edge bg-secondary font-medium text-foreground" : "border-edge bg-card text-muted-foreground hover:text-foreground"}`}>
        <span className="truncate">{open.defaultLabel || `Any ${open.label.toLowerCase()}`}</span>{open.count !== undefined && <span className="figure text-xs text-muted-foreground">{open.count}</span>}
      </SafeLink>
      {open.options.map(option => {
        const selected = values[open.key] === option.value;
        return <SafeLink key={option.value} href={href({ [open.key]: option.value })} onClick={keepTyped({ [open.key]: option.value })} aria-current={selected ? "true" : undefined}
          className={`${pill} ${selected ? "border-primary bg-primary/10 font-medium text-foreground" : "border-edge bg-card text-muted-foreground hover:text-foreground"}`}>
          <span className="truncate first-letter:uppercase">{option.label}</span>{option.count !== undefined && <span className="figure text-xs text-muted-foreground">{option.count}</span>}
        </SafeLink>;
      })}
    </div>}
  </div>;
}
