"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { LIST_GRID_TABLE, ViewSwitch } from "@/components/design";
import { Pagination } from "@/components/tasteKit/TasteKit";
import { parsePageParam } from "@/components/tasteKit/contract";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { CollectionRecords } from "./CollectionRecords";
import { resolveCollectionColumns } from "@/lib/collections/columnPreferences";
import { canonicalFilters, applyCollectionFilters } from "@/lib/collections/viewFilters";
import type { CollectionColumn, CollectionGroup, BuiltInCollectionView, CollectionRowProvenance } from "./types";
export type { CollectionColumn, CollectionGroup, CollectionRowProvenance } from "./types";
import { useKeyboardReveal } from "./useKeyboardReveal";
import type { ListGap } from "@/lib/collections/serverList";
import { pageOfRows } from "@/lib/collections/pageRows";
import { COLLECTION_PAGE_SIZE, useCollectionPage } from "./useCollectionPage";
import { SINGLE_DENSITY, useCollectionPreferences, type CollectionView } from "./useCollectionPreferences";

const viewSwitchTargets = "[&_button]:min-h-11";
const touchHeight = "min-h-11";

type CollectionHeading = {
  title: string;
  description?: string;
  action?: ReactNode;
  after?: ReactNode;
};

type CountScope = {
  singular: string;
  total?: number;
  /** False when the server stopped counting at a limit; the total is then shown as "N+". */
  totalIsExact?: boolean;
  /** Why the server's answer is not the whole list yet. */
  incomplete?: ListGap;
  /** The server has more of this list, even when nothing has matched so far. */
  more?: boolean;
  matching?: boolean;
  loaded?: boolean;
  busy?: boolean;
};

const GAP_NOTES: Record<ListGap, string> = {
  limit: "This list is too large to search and sort all at once. It comes in parts, each in order.",
  updating: "Some records are still updating, so this list may be missing a few.",
};

// Allocate only from the submit handler, never while rendering.
function createViewId() {return globalThis.crypto?.randomUUID?.() || `view-${Date.now()}-${Math.random().toString(36).slice(2)}`;}

/** Full presentation over bounded, minimal server-projected DTOs.
 * Never pass raw Convex documents here: the entire rows prop is serialized to the browser.
 * Grouping/selection cover loaded rows, never imply whole-vault operations. Sorting does
 * too, unless `sortedByServer`: then `rows` already arrive in the remembered order.
 */
export function CollectionWorkspace<Row>({ rows, columns, groups = [], rowKey, rowTitle, rowHref, renderIdentity, renderDetail, renderActions, actionsInPeek, fullIdentity, rowProvenance, imageSlot, primaryColumn, searchControls, preferenceKey, query = "", status = "", loadMoreHref, onLoadMore, noun = "records", identityLabel = "Record", naturalOrderLabel = "Recently touched", defaultGroup = "", defaultView = "auto", columnVersion = 1, naturalLabels, filters, builtInViews = [], onApplyFilters, onRenderedOrderChange, newViewLabel = "+ New view", builtInHint, sortedByServer = false, compactPanel = false, viewScope, heading, countScope, emptyState }: {
  heading?: CollectionHeading; countScope?: CountScope;
  newViewLabel?: string; /** One quiet line explaining how the shortcut views behave. */ builtInHint?: string; sortedByServer?: boolean; compactPanel?: boolean; viewScope?: {key:string;value:string}; rows: Row[]; columns: CollectionColumn<Row>[]; groups?: CollectionGroup<Row>[];
  rowKey: (row: Row) => string; rowTitle: (row: Row) => string; rowHref: (row: Row) => string | null;
  renderIdentity: (row: Row) => ReactNode; renderDetail?: (row: Row, visibleColumnKeys: string[]) => ReactNode; renderActions?: (row: Row, visibleColumnKeys: string[]) => ReactNode; /** Queue only: row actions live in Peek. Others stay outside it, read-only Peek. */ actionsInPeek?: boolean; /** Identity with its own controls renders unclamped. */ fullIdentity?: boolean; /** AI origin shown with a timestamp in each row's Peek. */ rowProvenance?: (row: Row) => CollectionRowProvenance | null | undefined; imageSlot?: (row: Row) => ReactNode; primaryColumn?: string; searchControls: ReactNode;
  preferenceKey: string; query?: string; status?: string; loadMoreHref: string | null; onLoadMore?: () => void; noun?: string; identityLabel?: string; naturalOrderLabel?: string; defaultGroup?: string; defaultView?: CollectionView; columnVersion?: number; naturalLabels?: {forward:string;reverse:string}; filters?: Record<string, string>; builtInViews?: BuiltInCollectionView[]; onApplyFilters?:(filters:Record<string,string>)=>void; onRenderedOrderChange?:(ids:string[])=>void; emptyState: ReactNode;
}) {
  const [settings, saveSettings] = useCollectionPreferences(preferenceKey);
  const [selected, setSelected] = useState<string[]>([]);
  const [onlySelected, setOnlySelected] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [message, setMessage] = useState("");
  const modalOrigin=useRef<HTMLElement|null>(null);
  const options=useRef<HTMLDetailsElement>(null);
  const listTop=useRef<HTMLDivElement>(null);
  const viewStrip=useKeyboardReveal();
  const pathname = usePathname() ?? "";
  const address = useCollectionPage(!compactPanel && !loadMoreHref);
  const setActiveView = (activeViewId: string | null) => update({ activeViewId });
  const id = useId();
  const view: CollectionView = settings.view || defaultView;
  // "auto" shows a List on phones and a Table from the sm breakpoint; mirror that in the switch.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => { const media = window.matchMedia("(max-width: 639px)"); const sync = () => setNarrow(media.matches); sync(); media.addEventListener("change", sync); return () => media.removeEventListener("change", sync); }, []);
  const shownView = view === "auto" ? (narrow ? "list" : "table") : view;
  const availableColumns = columns.filter((c) => !c.sortOnly);
  const visibleKeys = resolveCollectionColumns(availableColumns, settings.columns, settings.columnVersion);
  const visibleColumns = availableColumns.filter((column) => visibleKeys.includes(column.key));
  const group = groups.find((option) => option.key === (settings.group ?? defaultGroup));
  const sort = columns.find((column) => column.key === settings.sort && column.sortValue);
  const allSaved = Array.isArray(settings.saved) ? settings.saved.filter((v) => v && typeof v.id === "string" && typeof v.name === "string") : [];
  const saved = allSaved.filter(value => !viewScope || value.filters?.[viewScope.key] === viewScope.value);
  const activeView = saved.some(value => value.id === settings.activeViewId) ? settings.activeViewId! : null;
  const active = saved.find((v) => v.id === activeView);
  const current = { view, columns: visibleKeys, group: group?.key || "", sort: sort?.key || "", descending: Boolean(settings.descending), query, status, filters: canonicalFilters(filters || {q:query,status}) };
  const edited = Boolean(active && JSON.stringify(current) !== JSON.stringify({ view: active.view, columns: resolveCollectionColumns(availableColumns, active.columns, active.columnVersion), group: active.group, sort: active.sort, descending: active.descending, query: active.query, status: active.status, filters: canonicalFilters(Object.fromEntries(Object.keys(current.filters).map(key => [key,canonicalFilters(active.filters || {q:active.query,status:active.status})[key] || ""]))) }));
  const update = (patch: Partial<typeof settings>) => { if (address.page > 1 && ("sort" in patch || "descending" in patch || "group" in patch)) address.show(1, "replace"); if (!saveSettings({ ...settings, columns: visibleKeys, columnVersion, ...patch })) setMessage("Browser storage is unavailable. This view could not be remembered."); };
  const applyView = (value: typeof saved[number]) => {
    update({ view: value.view, columns: resolveCollectionColumns(availableColumns,value.columns,value.columnVersion), group: value.group, sort: value.sort, descending: value.descending, activeViewId: value.id });
    const savedFilters: Record<string, string> = value.filters || {q:value.query,status:value.status};
    const controlled = canonicalFilters(Object.fromEntries(Object.keys(current.filters).map(key => [key,savedFilters[key] || ""])));
    if (JSON.stringify(controlled) !== JSON.stringify(current.filters)) {if(onApplyFilters)onApplyFilters(controlled);else window.location.assign(applyCollectionFilters(window.location.href,current.filters,controlled));}
  };
  const selectedKeys = new Set(selected);
  const visibleRows = onlySelected ? rows.filter(row => selectedKeys.has(rowKey(row))) : [...rows];
  if (!sortedByServer && sort?.sortValue) visibleRows.sort((a, b) => {
    const left = sort.sortValue!(a), right = sort.sortValue!(b);
    const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true });
    return (settings.descending ? -order : order) || rowKey(a).localeCompare(rowKey(b));
  });
  if (!sortedByServer && !sort && settings.descending) visibleRows.reverse();
  const sortLabel = sortedByServer ? "Sort all records" : "Sort loaded records";
  const naturalText = naturalLabels || (naturalOrderLabel === "Recently touched" ? {forward:"Newest first ↓",reverse:"Oldest first ↑"} : {forward:"Original order",reverse:"Reverse original order"});
  const directionLabel = sort ? (settings.descending ? "Descending ↓" : "Ascending ↑") : settings.descending ? naturalText.reverse : naturalText.forward;
  const serverHasMore = !onlySelected && Boolean(countScope?.more || onLoadMore);
  const shown = pageOfRows(visibleRows, {
    page: address.page, size: COLLECTION_PAGE_SIZE, more: serverHasMore,
    total: countScope?.totalIsExact === false ? undefined : countScope?.total,
  });
  const groupRows = (some: Row[]) => {
    const grouped = new Map<string, Row[]>();
    for (const row of some) {
      const name = group?.value(row) ?? "";
      const members = grouped.get(name);
      if (members) members.push(row);
      else grouped.set(name, [row]);
    }
    return [...grouped].sort(([a],[b])=>group?.order?.(a,b)||0);
  };
  const orderedGroups=groupRows(shown.rows);
  // The caller receives only loaded IDs, in the order the pages show them.
  // Equality guarding belongs to its state setter; no dependency on transient row objects.
  useEffect(()=>{
    if(!onRenderedOrderChange)return;
    const ids:string[]=[];
    for(let start=0;start<visibleRows.length;start+=COLLECTION_PAGE_SIZE)
      ids.push(...groupRows(visibleRows.slice(start,start+COLLECTION_PAGE_SIZE)).flatMap(([,members])=>members.map(rowKey)));
    onRenderedOrderChange(ids);
  });
  // A page that is not loaded yet reads on until it is full. Each length asks once, so a failed read waits for Try again.
  const askedAt=useRef(-1);
  useEffect(()=>{
    if(!shown.short||!onLoadMore||askedAt.current===rows.length)return;
    askedAt.current=rows.length;
    onLoadMore();
  },[shown.short,onLoadMore,rows.length]);
  const openPage=(page:number)=>{address.show(page);listTop.current?.scrollIntoView({block:"start"});};
  const allSelected = rows.length > 0 && rows.every(row => selectedKeys.has(rowKey(row)));
  const toggle = (row: Row) => setSelected((previous) => previous.includes(rowKey(row)) ? previous.filter((key) => key !== rowKey(row)) : [...previous, rowKey(row)]);
  const select = (row: Row) => <label className="flex min-h-11 w-11 items-center justify-center"><input type="checkbox" checked={selectedKeys.has(rowKey(row))} onChange={() => toggle(row)} aria-label={`Select ${rowTitle(row)}`} className="h-4 w-4 accent-primary" /></label>;
  const control = `${touchHeight} min-w-0 max-w-full rounded-md border border-edge bg-card px-3 text-sm text-foreground`;
  // How many choices in Options differ from the list's own arrangement.
  const arranged = [sort, (group?.key || "") !== defaultGroup, settings.descending].filter(Boolean).length;
  const closeOptions = () => { options.current?.removeAttribute("open"); options.current?.querySelector("summary")?.focus(); };
  const fromOptions = (open: () => void) => () => { modalOrigin.current = options.current?.querySelector("summary") ?? null; options.current?.removeAttribute("open"); open(); };
  const openSave = fromOptions(() => { setNewName(""); setSaveOpen(true); });
  const openManage = fromOptions(() => setManageOpen(true));
  const shownCount = shown.rows.length;
  const comparisonCount = onlySelected ? rows.length : countScope?.total ?? visibleRows.length;
  const minimum = !onlySelected && countScope?.totalIsExact === false;
  const compared = comparisonCount !== undefined && (minimum || comparisonCount !== shownCount);
  const countNoun = (compared ? comparisonCount : shownCount) === 1 ? (countScope?.singular ?? noun) : noun;
  const loaded = countScope?.loaded ?? !countScope;
  const count = <p aria-live="polite" className="text-sm text-muted-foreground">
    {countScope?.busy ? "Searching…" : <>
      <span className="figure">{shownCount.toLocaleString("en-US")}{compared ? ` of ${comparisonCount.toLocaleString("en-US")}${minimum ? "+" : ""}` : ""}</span>
      {` ${loaded ? "loaded " : ""}${countNoun}${countScope?.matching ? " matching filters" : ""}${onlySelected ? " selected" : ""}`}
    </>}
  </p>;
  const gap = !countScope?.busy && countScope?.incomplete && <p className="mt-1 text-sm text-muted-foreground">{GAP_NOTES[countScope.incomplete]}</p>;

  return <div className="collection-workspace min-w-0">
    {heading ? <>
      <header className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border pb-2">
        <div className="min-w-0">
          <h1 className="font-display text-5xl font-bold leading-none text-foreground [overflow-wrap:anywhere] sm:text-6xl">{heading.title}</h1>
          <div className="mt-1.5">{count}{gap}</div>
          {heading.description && <p className="sr-only">{heading.description}</p>}
        </div>
        {heading.action}
      </header>
      {heading.after}
    </> : <div className="mb-3">{count}{gap}</div>}
    {(saved.length > 0 || edited || (!compactPanel && builtInViews.length > 0)) && <div ref={viewStrip} role="group" aria-label="Saved views" className="collection-strip mb-2 flex min-w-0 max-w-full items-center gap-1 overflow-x-auto overscroll-x-contain border-b border-border pb-1 max-md:pr-8 max-md:[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)] md:flex-wrap md:overflow-visible">
      {!compactPanel && activeView && (!builtInViews.length || edited) && <Button variant="ghost" className="min-h-11" onClick={() => { setActiveView(null); setOnlySelected(false); }}>{builtInViews.length ? "Unsaved arrangement" : "Current arrangement"}</Button>}
      {builtInViews.map(value => <SafeLink key={value.href} href={value.href} onClick={event => { setActiveView(null); setOnlySelected(false); if(value.onSelect&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();value.onSelect();} }} aria-current={value.active ? "page" : undefined} className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-sm ${value.active ? "bg-secondary font-semibold" : "text-primary"}`}>{value.label}{value.count !== undefined && <span className="figure text-muted-foreground">{value.count}</span>}</SafeLink>)}
      {saved.map((value) => <Button key={value.id} variant={activeView === value.id ? "secondary" : "ghost"} className="h-auto min-h-11 min-w-0 max-w-full shrink justify-start whitespace-normal rounded-xl py-2 text-left leading-snug" onClick={() => applyView(value)}><span className="min-w-0 max-w-full whitespace-normal break-words text-left leading-snug">{value.name}</span>{activeView === value.id && edited && <span className="shrink-0 whitespace-nowrap">· edited</span>}</Button>)}
      {edited && <><Button variant="outline" className="min-h-11" onClick={() => active && applyView(active)}>Discard changes</Button><Button variant="outline" className="min-h-11" onClick={event => { modalOrigin.current=event.currentTarget; setNewName(""); setSaveOpen(true); }}>Save as a view</Button></>}
      {builtInHint && !compactPanel && builtInViews.length > 0 && <p className="ml-auto hidden shrink px-2 text-xs text-muted-foreground lg:block">{builtInHint}</p>}
    </div>}
    <div className={`collection-toolbar ${compactPanel ? "" : "mb-2 flex items-start gap-2"}`}><div className="min-w-0 flex-1">{searchControls}</div>
      <details ref={options} onKeyDown={(e) => { if(e.key === "Escape") { e.currentTarget.removeAttribute("open"); e.currentTarget.querySelector("summary")?.focus(); } }} name={`${id}-menu`} className={compactPanel?"w-full":"relative shrink-0"}><summary className={`${control} inline-flex min-w-11 cursor-pointer list-none items-center justify-center gap-2 [&::-webkit-details-marker]:hidden`}><SlidersHorizontal className="size-4" aria-hidden/><span className={compactPanel?"":"max-sm:sr-only"}>Options</span>{arranged > 0 && <span className="figure text-xs text-muted-foreground">{arranged}<span className="sr-only"> in use</span></span>}</summary><div className={compactPanel?"mt-2 w-full min-w-0 rounded-lg border border-border bg-card p-4":"fixed inset-x-4 bottom-4 z-30 max-h-[70dvh] overflow-y-auto rounded-lg border border-border bg-popover p-4 shadow-lg sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-72"}>
        <Button className={compactPanel?"ml-auto flex min-h-11":"sticky top-0 z-10 ml-auto flex min-h-11 bg-popover"} variant="ghost" onClick={closeOptions}>Close options</Button>
        <ViewSwitch options={LIST_GRID_TABLE} value={shownView} onChange={view => update({ view })} className={viewSwitchTargets} />
        {groups.length > 0 && <label className="mt-2 block text-sm">Group <select aria-label="Group records" className={`${control} mt-1 w-full`} value={group?.key || ""} onChange={e=>update({group:e.target.value})}><option value="">None</option>{groups.map(option=><option key={option.key} value={option.key}>{option.label}</option>)}</select></label>}
        <label className="mt-3 block text-sm">Sort <select aria-label={sortLabel} className={`${control} mt-1 w-full`} value={sort?.key || ""} onChange={e=>update({sort:e.target.value})}><option value="">{naturalOrderLabel}</option>{columns.filter(c=>c.sortValue).map(column=><option key={column.key} value={column.key}>{column.label}</option>)}</select></label>
        <Button variant="outline" className="mt-2 min-h-11 w-full" aria-pressed={Boolean(settings.descending)} onClick={()=>update({descending:!settings.descending})}><span className="sr-only">Reverse sort direction: </span>{directionLabel}</Button>
        <label className="mt-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" ref={(node) => { if(node) node.indeterminate = !allSelected && rows.some(row => selectedKeys.has(rowKey(row))); }} checked={allSelected} onChange={()=>setSelected(allSelected?[]:rows.map(rowKey))}/>Select all loaded</label>
        <div className="flex flex-wrap gap-2"><Button className="min-h-11" variant="outline" onClick={openSave}>{newViewLabel}</Button><Button className="min-h-11" variant="ghost" onClick={openManage}>Manage views</Button></div>
        <details className="mt-2"><summary className="disclosure flex min-h-11 items-center text-sm font-semibold">Columns · identity always visible</summary><fieldset><legend className="sr-only">Columns to show</legend>{availableColumns.map((column) => <label key={column.key} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={visibleKeys.includes(column.key)} onChange={() => update({ columns: visibleKeys.includes(column.key) ? visibleKeys.filter((key) => key !== column.key) : [...visibleKeys, column.key] })} />{column.label}</label>)}</fieldset>
        <Button className="mt-2 min-h-11" variant="outline" onClick={() => update({ columns: availableColumns.map((c) => c.key) })}>Show all columns</Button></details>
      </div></details>
    </div>
    {selected.length > 0 && <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground"><span role="status">{selected.length} selected</span><Button variant="outline" className="min-h-11" aria-pressed={onlySelected} onClick={() => setOnlySelected(!onlySelected)}>{onlySelected ? "Show all loaded" : "Show selected"}</Button><Button variant="ghost" className="min-h-11" onClick={() => { setSelected([]); setOnlySelected(false); }}>Clear selection</Button></div>}
    {message && <p role="status" className="mb-3 text-sm text-annotation [overflow-wrap:anywhere]">{message}</p>}
    <div ref={listTop} className="scroll-mt-20"/>
    {rows.length === 0 ? (countScope?.more ? <p className="rounded-lg border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">Nothing found in the part searched so far. Load more to keep searching.</p> : emptyState) : visibleRows.length === 0 ? <p className="rounded-lg border border-dashed border-border bg-card p-6 text-sm">No selected {noun} in this page. <Button variant="link" className={touchHeight} onClick={() => setOnlySelected(false)}>Show all loaded</Button></p> : shown.rows.length === 0 ? <p role="status" className="border-t border-border py-6 text-sm text-muted-foreground">Loading page {shown.page}…</p> : <CollectionRecords rowTitle={rowTitle} grouped={orderedGroups} columns={visibleColumns} view={view} rowKey={rowKey} rowHref={rowHref} renderIdentity={renderIdentity} renderDetail={renderDetail} renderActions={renderActions} actionsInPeek={actionsInPeek} fullIdentity={fullIdentity} rowProvenance={rowProvenance} imageSlot={imageSlot} primaryColumn={primaryColumn} select={select} identityLabel={identityLabel} sortKey={sort?.key} descending={Boolean(settings.descending)} onSort={(key) => update({sort:key,descending:sort?.key === key ? !settings.descending : false})} />}
    {shown.paged && shown.rows.length > 0 && <Pagination className="mt-4" page={shown.page} pageSize={COLLECTION_PAGE_SIZE} total={shown.total} shown={shown.rows.length} rowsShown={shown.rows.length} hasNext={shown.hasNext}
      pathname={pathname} search={address.search} label={`${noun} pages`}
      renderLink={({ href, children, ...link }) => <SafeLink {...link} href={href} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); openPage(parsePageParam(new URLSearchParams(href.split("?")[1]).get("page"))); }}>{children}</SafeLink>} />}
    {onLoadMore && shown.rows.length === 0 && <div className="mt-4"><Button variant="outline" className={touchHeight} onClick={onLoadMore}>Load more {noun}</Button></div>}
    {loadMoreHref && <div className="mt-4"><Button asChild variant="outline" className={touchHeight}><SafeLink href={loadMoreHref}>Load more {noun}</SafeLink></Button></div>}
    <Dialog open={saveOpen} onOpenChange={setSaveOpen}><DialogContent onCloseAutoFocus={event=>{event.preventDefault();modalOrigin.current?.focus();}}><DialogHeader><DialogTitle>Save a view</DialogTitle><DialogDescription>Remember these filters and presentation in this browser, for this account. Saved search text stays here after sign-out until you remove the view. No record objects are copied.</DialogDescription></DialogHeader>
      <form onSubmit={(e) => { e.preventDefault(); if (!newName.trim()) return; const value = { ...current, compact: SINGLE_DENSITY, columnVersion, id: createViewId(), name: newName.trim() }; const persisted = saveSettings({ ...settings, activeViewId: value.id, saved: [...allSaved, value] }); setSaveOpen(false); setMessage(persisted ? `Saved view “${value.name}” in this browser.` : "View available for this session only. Browser storage is unavailable; it will not survive reload."); }} className="space-y-4">
        <label htmlFor={`${id}-name`} className="block text-sm font-medium">View name</label><Input id={`${id}-name`} value={newName} className={touchHeight} onChange={(e) => setNewName(e.target.value)} maxLength={80} required autoFocus /><Button type="submit" className="min-h-11">Save view</Button>
      </form>
    </DialogContent></Dialog>
    <Dialog open={manageOpen} onOpenChange={setManageOpen}><DialogContent onCloseAutoFocus={event=>{event.preventDefault();modalOrigin.current?.focus();}}><DialogHeader><DialogTitle>Manage views</DialogTitle><DialogDescription>These named views belong to this account in this browser. Removing a view keeps every record.</DialogDescription></DialogHeader>
      {saved.length ? <ul className="divide-y divide-border">{saved.map((value) => <li key={value.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 text-sm [overflow-wrap:anywhere]">{value.name}</span><Button variant="outline" className="min-h-11" onClick={() => { update({ saved: allSaved.filter((v) => v.id !== value.id), activeViewId: settings.activeViewId === value.id ? null : settings.activeViewId }); }}>Remove view</Button></li>)}</ul> : <p className="text-sm text-muted-foreground">No saved views yet. Use “{newViewLabel}” to keep a useful arrangement.</p>}
    </DialogContent></Dialog>
  </div>;
}
