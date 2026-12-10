"use client";

import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ArrowDownWideNarrow, ArrowUpDown, ArrowUpNarrowWide, ChevronDown, Layers, LayoutGrid, List, SlidersHorizontal, Table2 } from "lucide-react";
import { CollectionFilters, type CollectionToolbarSlots } from "./CollectionFilters";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { CollectionRecords } from "./CollectionRecords";
import { resolveCollectionColumns } from "@/lib/collections/columnPreferences";
import { canonicalFilters, applyCollectionFilters } from "@/lib/collections/viewFilters";
import type { CollectionColumn, CollectionGroup, BuiltInCollectionView } from "./types";
export type { CollectionColumn, CollectionGroup } from "./types";
import { useCollectionPreferences, type CollectionView } from "./useCollectionPreferences";

const viewOptions = [{ value: "table", label: "Table", Icon: Table2 }, { value: "list", label: "List", Icon: List }, { value: "grid", label: "Grid", Icon: LayoutGrid }] as const;

// Allocate only from the submit handler, never while rendering.
function createViewId() {return globalThis.crypto?.randomUUID?.() || `view-${Date.now()}-${Math.random().toString(36).slice(2)}`;}

/** Full presentation over bounded, minimal server-projected DTOs.
 * Never pass raw Convex documents here: the entire rows prop is serialized to the browser.
 * Sorting/grouping/selection cover loaded rows, never imply whole-vault operations.
 */
export function CollectionWorkspace<Row>({ rows, columns, groups = [], rowKey, rowTitle, rowHref, renderIdentity, renderDetail, renderActions, imageSlot, primaryColumn, searchControls, preferenceKey, query = "", status = "", loadMoreHref, onLoadMore, noun = "records", identityLabel = "Record", naturalOrderLabel = "Recently touched", defaultGroup = "", defaultView = "auto", columnVersion = 1, naturalLabels, filters, builtInViews = [], onApplyFilters, onRenderedOrderChange, newViewLabel = "+ New view", compactPanel = false, viewScope, emptyState }: {
  newViewLabel?: string; compactPanel?: boolean; viewScope?: {key:string;value:string}; rows: Row[]; columns: CollectionColumn<Row>[]; groups?: CollectionGroup<Row>[];
  rowKey: (row: Row) => string; rowTitle: (row: Row) => string; rowHref: (row: Row) => string | null;
  renderIdentity: (row: Row) => ReactNode; renderDetail?: (row: Row, visibleColumnKeys: string[]) => ReactNode; renderActions?: (row: Row) => ReactNode; imageSlot?: (row: Row) => ReactNode; primaryColumn?: string; searchControls: ReactNode;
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
  const setActiveView = (activeViewId: string | null) => update({ activeViewId });
  const id = useId();
  const view: CollectionView = settings.view || defaultView;
  // "auto" shows a List on phones and a Table from the sm breakpoint; mirror that in the switch.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => { const media = window.matchMedia("(max-width: 639px)"); const sync = () => setNarrow(media.matches); sync(); media.addEventListener("change", sync); return () => media.removeEventListener("change", sync); }, []);
  const shownView = view === "auto" ? (narrow ? "list" : "table") : view;
  const compact = settings.compact ?? compactPanel;
  const availableColumns = columns.filter((c) => !c.sortOnly);
  const visibleKeys = resolveCollectionColumns(availableColumns, settings.columns, settings.columnVersion);
  const visibleColumns = availableColumns.filter((column) => visibleKeys.includes(column.key));
  const group = groups.find((option) => option.key === (settings.group ?? defaultGroup));
  const sort = columns.find((column) => column.key === settings.sort && column.sortValue);
  const allSaved = Array.isArray(settings.saved) ? settings.saved.filter((v) => v && typeof v.id === "string" && typeof v.name === "string") : [];
  const saved = allSaved.filter(value => !viewScope || value.filters?.[viewScope.key] === viewScope.value);
  const activeView = saved.some(value => value.id === settings.activeViewId) ? settings.activeViewId! : null;
  const active = saved.find((v) => v.id === activeView);
  const current = { view, compact, columns: visibleKeys, group: group?.key || "", sort: sort?.key || "", descending: Boolean(settings.descending), query, status, filters: canonicalFilters(filters || {q:query,status}) };
  const edited = Boolean(active && JSON.stringify(current) !== JSON.stringify({ view: active.view, compact: active.compact, columns: resolveCollectionColumns(availableColumns, active.columns, active.columnVersion), group: active.group, sort: active.sort, descending: active.descending, query: active.query, status: active.status, filters: canonicalFilters(Object.fromEntries(Object.keys(current.filters).map(key => [key,canonicalFilters(active.filters || {q:active.query,status:active.status})[key] || ""]))) }));
  const update = (patch: Partial<typeof settings>) => { if (!saveSettings({ ...settings, columns: visibleKeys, columnVersion, ...patch })) setMessage("Browser storage is unavailable. This view could not be remembered."); };
  const applyView = (value: typeof saved[number]) => {
    update({ view: value.view, compact: value.compact, columns: resolveCollectionColumns(availableColumns,value.columns,value.columnVersion), group: value.group, sort: value.sort, descending: value.descending, activeViewId: value.id });
    const savedFilters: Record<string, string> = value.filters || {q:value.query,status:value.status};
    const controlled = canonicalFilters(Object.fromEntries(Object.keys(current.filters).map(key => [key,savedFilters[key] || ""])));
    if (JSON.stringify(controlled) !== JSON.stringify(current.filters)) {if(onApplyFilters)onApplyFilters(controlled);else window.location.assign(applyCollectionFilters(window.location.href,current.filters,controlled));}
  };
  const visibleRows = rows.filter((row) => !onlySelected || selected.includes(rowKey(row)));
  if (sort?.sortValue) visibleRows.sort((a, b) => {
    const left = sort.sortValue!(a), right = sort.sortValue!(b);
    const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true });
    return (settings.descending ? -order : order) || rowKey(a).localeCompare(rowKey(b));
  });
  if (!sort && settings.descending) visibleRows.reverse();
  const naturalText = naturalLabels || (naturalOrderLabel === "Recently touched" ? {forward:"Newest first",reverse:"Oldest first"} : {forward:"Original order",reverse:"Reverse original order"});
  const directionLabel = sort ? (settings.descending ? "Descending" : "Ascending") : settings.descending ? naturalText.reverse : naturalText.forward;
  const DirectionIcon = settings.descending ? ArrowDownWideNarrow : ArrowUpNarrowWide;
  const grouped = new Map<string, Row[]>();
  for (const row of visibleRows) { const name = group ? group.value(row) : ""; grouped.set(name, [...(grouped.get(name) || []), row]); }
  const orderedGroups=[...grouped].sort(([a],[b])=>group?.order?.(a,b)||0);
  // The caller receives only loaded IDs, in the exact visible group/sort/selection order.
  // Equality guarding belongs to its state setter; no dependency on transient row objects.
  useEffect(()=>{onRenderedOrderChange?.(orderedGroups.flatMap(([,groupRows])=>groupRows.map(rowKey)));});
  const allSelected = rows.length > 0 && rows.every((row) => selected.includes(rowKey(row)));
  const toggle = (row: Row) => setSelected((previous) => previous.includes(rowKey(row)) ? previous.filter((key) => key !== rowKey(row)) : [...previous, rowKey(row)]);
  const select = (row: Row) => <label className="flex min-h-11 w-11 items-center justify-center"><input type="checkbox" checked={selected.includes(rowKey(row))} onChange={() => toggle(row)} aria-label={`Select ${rowTitle(row)}`} className="h-4 w-4 accent-primary" /></label>;
  const control = "min-h-11 min-w-0 max-w-full rounded-md border border-border bg-card px-3 text-sm text-foreground";
  const chipBase = "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:pointer-fine:min-h-9";
  const chip = `${chipBase} px-3`;
  const selectChip = "relative inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card pl-3 text-sm text-muted-foreground transition-colors focus-within:ring-2 focus-within:ring-ring hover:text-foreground md:pointer-fine:min-h-9";
  const chipSelect = "collection-inline-control h-11 max-w-[11rem] cursor-pointer appearance-none truncate bg-transparent pr-8 [field-sizing:content] text-foreground outline-none md:pointer-fine:h-9";
  const viewSwitch = <div className="collection-segment inline-flex h-11 shrink-0 overflow-hidden rounded-lg border border-border bg-card md:pointer-fine:h-9" role="group" aria-label="View">{viewOptions.map(({value:option,label,Icon}) => <button type="button" key={option} aria-pressed={shownView === option} aria-label={label} title={label} onClick={() => update({ view: option })} className={`collection-inline-control inline-flex h-full min-w-11 items-center justify-center gap-1.5 px-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&+button]:border-l [&+button]:border-border md:pointer-fine:min-w-9 ${shownView === option ? "bg-secondary font-medium text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}><Icon aria-hidden="true" className="size-4" /><span aria-hidden="true" className="hidden xl:inline">{label}</span></button>)}</div>;
  const arrange = <span role="group" aria-label="Arrange loaded records" className="flex shrink-0 items-center gap-2">
    <label className={selectChip} title="Group records"><Layers aria-hidden="true" className="size-3.5 shrink-0" />{group && <span className="sr-only sm:not-sr-only">Group</span>}<select aria-label="Group records" className={chipSelect} value={group?.key || ""} onChange={(e) => update({ group: e.target.value })}><option value="">No grouping</option>{groups.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select><ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 size-3.5" /></label>
    <span className="inline-flex shrink-0 items-center"><label className={`${selectChip} rounded-r-none`} title="Sort loaded records"><ArrowUpDown aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only 2xl:not-sr-only">Sort</span><select aria-label="Sort loaded records" className={chipSelect} value={sort?.key || ""} onChange={(e) => update({ sort: e.target.value })}><option value="">{naturalOrderLabel}</option>{columns.filter((c) => c.sortValue).map((column) => <option key={column.key} value={column.key}>{column.label}</option>)}</select><ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 size-3.5" /></label>
    <button type="button" className={`${chipBase} -ml-px w-11 justify-center rounded-l-none md:pointer-fine:w-9`} aria-label="Reverse sort direction" title={directionLabel} aria-pressed={Boolean(settings.descending)} onClick={() => update({ descending: !settings.descending })}><DirectionIcon aria-hidden="true" className="size-4 shrink-0" /></button></span>
  </span>;
  const options = <details onKeyDown={(e) => { if(e.key === "Escape") { e.currentTarget.removeAttribute("open"); e.currentTarget.querySelector("summary")?.focus(); } }} name={`${id}-menu`} className={compactPanel?"w-full":"relative shrink-0"}><summary title="Options" className={compactPanel?`${control} flex cursor-pointer list-none items-center gap-2`:`${chip} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><SlidersHorizontal aria-hidden="true" className="size-4" /><span className={compactPanel?"":"sr-only 2xl:not-sr-only"}>Options</span>{compactPanel&&<ChevronDown aria-hidden="true" className="size-4" />}</summary><div className={compactPanel?"mt-2 w-full min-w-0 rounded-lg border border-border bg-card p-4":"fixed inset-x-4 bottom-4 z-30 max-h-[70dvh] overflow-y-auto rounded-lg border border-border bg-popover p-4 shadow-lg sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-64"}>
        <Button className={compactPanel?"ml-auto flex min-h-11":"sticky top-0 z-10 ml-auto flex min-h-11 bg-popover"} variant="ghost" onClick={(e) => { const details=e.currentTarget.closest("details"); details?.removeAttribute("open"); details?.querySelector("summary")?.focus(); }}>Close options</Button>
        <fieldset className={compactPanel?"":"hidden"}><legend className="mb-1 text-sm font-semibold">View</legend>{viewOptions.map(({value:option,label,Icon}) => <label key={option} className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name={`${id}-view`} checked={shownView === option} onChange={() => update({ view: option })} /><Icon aria-hidden="true" className="size-4 text-muted-foreground" />{label}</label>)}</fieldset>
        {compactPanel && <>
          <label className="mt-2 block text-sm">Group <select aria-label="Group records" className={`${control} mt-1 w-full`} value={group?.key || ""} onChange={e=>update({group:e.target.value})}><option value="">No grouping</option>{groups.map(option=><option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
          <label className="mt-3 block text-sm">Sort <select aria-label="Sort loaded records" className={`${control} mt-1 w-full`} value={sort?.key || ""} onChange={e=>update({sort:e.target.value})}><option value="">{naturalOrderLabel}</option>{columns.filter(c=>c.sortValue).map(column=><option key={column.key} value={column.key}>{column.label}</option>)}</select></label>
          <Button variant="outline" className="mt-2 min-h-11" aria-label="Reverse sort direction" aria-pressed={Boolean(settings.descending)} onClick={()=>update({descending:!settings.descending})}><DirectionIcon aria-hidden="true" />{directionLabel}</Button>
          <label className="mt-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={allSelected} onChange={()=>setSelected(allSelected?[]:rows.map(rowKey))}/>Select all loaded</label>
        </>}
        <Button className={compactPanel?"min-h-11":"min-h-11 sm:hidden"} variant="ghost" onClick={event => {modalOrigin.current=event.currentTarget;setManageOpen(true);}}>Manage views</Button>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={compact} onChange={() => update({ compact: !compact })} />Compact density</label>
        <fieldset><legend className="mt-2 text-sm font-semibold">Columns · identity always visible</legend>{availableColumns.map((column) => <label key={column.key} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={visibleKeys.includes(column.key)} onChange={() => update({ columns: visibleKeys.includes(column.key) ? visibleKeys.filter((key) => key !== column.key) : [...visibleKeys, column.key] })} />{column.label}</label>)}</fieldset>
        <Button className="mt-2 min-h-11" variant="outline" onClick={() => update({ columns: availableColumns.map((c) => c.key), compact: false })}>Show all columns</Button>
      </div></details>;
  // A standard CollectionFilters search shares its rows with these controls, so phones get two rows.
  const integrated = !compactPanel && isValidElement(searchControls) && searchControls.type === CollectionFilters;
  return <div className="collection-workspace min-w-0">
    {(!compactPanel || saved.length > 0) && <div aria-label="Saved views" className="mb-3 flex flex-wrap items-center gap-2 border-b border-border pb-2">
      {!compactPanel && (!builtInViews.length || (activeView && edited)) && <Button variant={activeView ? "ghost" : "secondary"} className="min-h-11" onClick={() => { setActiveView(null); setOnlySelected(false); }}>{builtInViews.length ? "Unsaved arrangement" : `All loaded ${noun}`}</Button>}
      {builtInViews.map(value => <SafeLink key={value.href} href={value.href} onClick={event => { setActiveView(null); setOnlySelected(false); if(value.onSelect&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){event.preventDefault();value.onSelect();} }} aria-current={value.active ? "page" : undefined} className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-sm ${value.active ? "bg-secondary font-semibold" : "text-primary"}`}>{value.label}{value.count !== undefined && <span className="font-mono">{value.count}</span>}</SafeLink>)}
      {saved.map((value) => <Button key={value.id} variant={activeView === value.id ? "secondary" : "ghost"} className="h-auto min-h-11 min-w-0 max-w-full shrink justify-start whitespace-normal rounded-xl py-2 text-left leading-snug" onClick={() => applyView(value)}><span className="min-w-0 max-w-full whitespace-normal break-words text-left leading-snug">{value.name}</span>{activeView === value.id && edited && <span className="shrink-0 whitespace-nowrap">· edited</span>}</Button>)}
      {!compactPanel && <Button variant="ghost" className="min-h-11 text-primary" onClick={event => { modalOrigin.current=event.currentTarget; setNewName(""); setSaveOpen(true); }}>{newViewLabel}</Button>}
      {!compactPanel && <Button variant="ghost" className="hidden min-h-11 sm:inline-flex" onClick={event => {modalOrigin.current=event.currentTarget;setManageOpen(true);}}>Manage views</Button>}
      {edited && <><Button variant="outline" className="min-h-11" onClick={() => active && applyView(active)}>Discard changes</Button><Button variant="outline" className="min-h-11" onClick={event => { modalOrigin.current=event.currentTarget; setNewName(""); setSaveOpen(true); }}>Save as a view</Button></>}
    </div>}
    {integrated ? cloneElement(searchControls as ReactElement<{toolbar?: CollectionToolbarSlots}>, { toolbar: { view: viewSwitch, arrange, options } })
    : <div className="collection-toolbar"><div className="min-w-0 flex-1">{searchControls}</div>
    <div className="mb-3 flex flex-wrap items-center gap-2" aria-label="Collection presentation">
      {!compactPanel && <>{viewSwitch}{arrange}</>}
      {compactPanel && <Button variant="outline" className="min-h-11" onClick={event=>{modalOrigin.current=event.currentTarget;setNewName("");setSaveOpen(true);}}>{newViewLabel}</Button>}
      {options}
    </div>
    </div>}
    <div className={rows.length===0||(compactPanel&&selected.length===0)?"hidden":"mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"}>
      <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" ref={(node) => { if(node) node.indeterminate = !allSelected && rows.some((row) => selected.includes(rowKey(row))); }} checked={allSelected} onChange={() => setSelected(allSelected ? [] : rows.map(rowKey))} />Select all loaded</label>
      {selected.length > 0 && <><span role="status">{selected.length} selected</span><Button variant="outline" className="min-h-11" aria-pressed={onlySelected} onClick={() => setOnlySelected(!onlySelected)}>{onlySelected ? "Show all loaded" : "Show selected"}</Button><Button variant="ghost" className="min-h-11" onClick={() => { setSelected([]); setOnlySelected(false); }}>Clear selection</Button></>}
      <span className="text-xs">Loaded records only</span>
    </div>
    {message && <p role="status" className="mb-3 text-sm text-annotation [overflow-wrap:anywhere]">{message}</p>}
    {rows.length === 0 ? emptyState : visibleRows.length === 0 ? <p className="rounded-lg border border-dashed border-border bg-card p-6 text-sm">No selected {noun} in this page. <Button variant="link" onClick={() => setOnlySelected(false)}>Show all loaded</Button></p> : <CollectionRecords grouped={orderedGroups} columns={visibleColumns} view={view} compact={compact} rowKey={rowKey} rowHref={rowHref} renderIdentity={renderIdentity} renderDetail={renderDetail} renderActions={renderActions} imageSlot={imageSlot} primaryColumn={primaryColumn} select={select} identityLabel={identityLabel} sortKey={sort?.key} descending={Boolean(settings.descending)} onSort={(key) => update({sort:key,descending:sort?.key === key ? !settings.descending : false})} />}
    <p className={compactPanel?"sr-only":"mt-4 text-sm text-muted-foreground"}>Group, sort and selection apply to loaded {noun}{(loadMoreHref || onLoadMore) ? "; load more to include the next page." : "."}</p>
    <p className={compactPanel?"mt-2 text-xs text-muted-foreground":"mt-2 text-sm text-muted-foreground"} aria-live="polite">{visibleRows.length} of {rows.length} loaded {noun} shown{onlySelected ? ` · ${rows.length - visibleRows.length} hidden by selection` : ""}{(loadMoreHref || onLoadMore) ? " · more records may be available" : ""}.</p>
    {onLoadMore && <div className="mt-4"><Button variant="outline" className="min-h-11" onClick={onLoadMore}>Load more {noun}</Button></div>}
    {loadMoreHref && <div className="mt-4"><Button asChild variant="outline" className="min-h-11"><SafeLink href={loadMoreHref}>Load more {noun}</SafeLink></Button></div>}
    <Dialog open={saveOpen} onOpenChange={setSaveOpen}><DialogContent onCloseAutoFocus={event=>{event.preventDefault();modalOrigin.current?.focus();}}><DialogHeader><DialogTitle>Save a view</DialogTitle><DialogDescription>Remember these filters and presentation in this browser, for this account. Saved search text stays here after sign-out until you remove the view. No record objects are copied.</DialogDescription></DialogHeader>
      <form onSubmit={(e) => { e.preventDefault(); if (!newName.trim()) return; const value = { ...current, columnVersion, id: createViewId(), name: newName.trim() }; const persisted = saveSettings({ ...settings, activeViewId: value.id, saved: [...allSaved, value] }); setSaveOpen(false); setMessage(persisted ? `Saved view “${value.name}” in this browser.` : "View available for this session only. Browser storage is unavailable; it will not survive reload."); }} className="space-y-4">
        <label htmlFor={`${id}-name`} className="block text-sm font-medium">View name</label><Input id={`${id}-name`} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} required autoFocus /><Button type="submit" className="min-h-11">Save view</Button>
      </form>
    </DialogContent></Dialog>
    <Dialog open={manageOpen} onOpenChange={setManageOpen}><DialogContent onCloseAutoFocus={event=>{event.preventDefault();modalOrigin.current?.focus();}}><DialogHeader><DialogTitle>Manage views</DialogTitle><DialogDescription>These named views belong to this account in this browser. Removing a view keeps every record.</DialogDescription></DialogHeader>
      {saved.length ? <ul className="divide-y divide-border">{saved.map((value) => <li key={value.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 text-sm [overflow-wrap:anywhere]">{value.name}</span><Button variant="outline" className="min-h-11" onClick={() => { update({ saved: allSaved.filter((v) => v.id !== value.id), activeViewId: settings.activeViewId === value.id ? null : settings.activeViewId }); }}>Remove view</Button></li>)}</ul> : <p className="text-sm text-muted-foreground">No saved views yet. Use “{newViewLabel}” to keep a useful arrangement.</p>}
    </DialogContent></Dialog>
  </div>;
}
