"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ProvenanceIcon } from "@/components/design";
import { ArchiveIllustration } from "@/components/design/ArchiveIllustration";
import { SafeLink } from "@/components/layout/SafeLink";
import type { CollectionColumn, CollectionRowProvenance } from "./types";
import type { CollectionView } from "./useCollectionPreferences";

const touchHeight = "min-h-11";

/** Clicks on these never open or close a Peek: they do their own job. */
const OWN_ACTION = "a,button,input,label,select,textarea,summary,details,[role=menu],[role=menuitem],[role=dialog],[contenteditable=true],[data-no-peek]";

/** Only a click on the row's own surface toggles its Peek; links, controls and portaled panels keep theirs. */
export function peekToggleAllowed(event: Pick<MouseEvent, "target" | "currentTarget" | "defaultPrevented">) {
  if (event.defaultPrevented) return false;
  const target = event.target as Element | null;
  const surface = event.currentTarget as Element | null;
  // Portaled content bubbles through React but is not inside the row's DOM.
  if (!target || !surface || typeof target.closest !== "function" || !surface.contains(target)) return false;
  const own = target.closest(OWN_ACTION);
  return !own || !surface.contains(own);
}

const TEXT_ENTRY = "textarea,select,[contenteditable=true],[contenteditable=''],input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset])";

/** Escape closes an open Peek unless a nearer dialog, menu or open disclosure is handling it. */
export function peekClosesOnEscape(event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "target">) {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  const target = event.target as Element | null;
  // Escape while typing belongs to the field: never close Peek or blur an unsent reply.
  if (target?.closest?.(TEXT_ENTRY)) return false;
  return !target?.closest?.("[role=dialog],[role=menu],[role=listbox],details[open]");
}

function RecordLink({ href, children, className = "" }: { href: string | null; children: ReactNode; className?: string }) {
  return href ? (
    <SafeLink href={href} className={`block ${touchHeight} text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-primary hover:underline focus-visible:rounded-sm ${className}`}>
      {children}
    </SafeLink>
  ) : <div className={`[overflow-wrap:anywhere] ${className}`}>{children}</div>;
}

/** Same chosen fields in three recognisable presentations. Auto uses List on phones. */
export function CollectionRecords<Row>({ grouped, columns, view, rowKey, rowTitle, rowHref, renderIdentity, renderDetail, renderActions, actionsInPeek = false, fullIdentity = false, rowProvenance, imageSlot, select, identityLabel, primaryColumn, sortKey, descending, onSort }: {
  grouped: [string, Row[]][];
  columns: CollectionColumn<Row>[];
  view: CollectionView;
  rowKey: (row: Row) => string;
  rowTitle: (row: Row) => string;
  rowHref: (row: Row) => string | null;
  renderIdentity: (row: Row) => ReactNode;
  renderDetail?: (row: Row, visibleColumnKeys: string[]) => ReactNode;
  /** Receives the chosen columns, so previews can follow Options → Columns. */
  renderActions?: (row: Row, visibleColumnKeys: string[]) => ReactNode;
  /** Only an explicit opt-in (the Queue) puts row actions inside Peek; every other Peek stays read-only. */
  actionsInPeek?: boolean;
  /** Identities holding their own controls (the Queue) show in full instead of a clamped title. */
  fullIdentity?: boolean;
  rowProvenance?: (row: Row) => CollectionRowProvenance | null | undefined;
  imageSlot?: (row: Row) => ReactNode;
  select: (row: Row) => ReactNode;
  identityLabel: string;
  primaryColumn?: string;
  sortKey?: string;
  descending: boolean;
  onSort: (key: string) => void;
}) {
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const chevrons = useRef(new Map<string, HTMLButtonElement>());
  const closePeek = useCallback((key: string) => {
    setPeekKey(current => current === key ? null : current);
    chevrons.current.get(key)?.focus();
  }, []);
  // Escape closes the open Peek wherever focus is, unless something nearer already handled it.
  useEffect(() => {
    if (!peekKey) return;
    const onKey = (event: KeyboardEvent) => {
      if (!peekClosesOnEscape(event)) return;
      event.preventDefault();
      closePeek(peekKey);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [peekKey, closePeek]);
  const picture = (row: Row, grid = false) => (
    <div className={`${grid ? "size-16" : "size-8"} text-primary`}>
      {imageSlot?.(row) || <ArchiveIllustration className="h-full w-full" />}
    </div>
  );
  const labelFor = (column: CollectionColumn<Row>, row: Row) => (
    typeof column.compactLabel === "function" ? column.compactLabel(row) : column.compactLabel ?? column.label
  );
  const facts = (row: Row, fields: CollectionColumn<Row>[], className = "text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]") => {
    const presented = fields.map(column => ({
      column,
      content: column.compactRender ? column.compactRender(row) : column.render(row),
    })).filter(({ content }) => content !== null && content !== undefined && content !== "");
    if (!presented.length) return null;
    return <div className={className}>
      {presented.map(({ column, content }, index) => {
        const mode = (typeof column.fact === "function" ? column.fact(row) : column.fact) || (column.numeric ? "suffix" : "bare");
        const label = labelFor(column, row);
        return <Fragment key={column.key}>
          {index > 0 && <span aria-hidden="true"> · </span>}
          <span title={column.label} className="collection-row-fact">
            {mode === "prefix" && `${label} `}<span className="figure text-foreground">{content}</span>{mode === "suffix" && ` ${label}`}
          </span>
        </Fragment>;
      })}
    </div>;
  };
  const peekId = (key: string) => `collection-peek-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  const togglePeek = (key: string) => setPeekKey(current => current === key ? null : key);
  const chevron = (row: Row, key: string, open: boolean, className = "") => (
    <button type="button" ref={node => { if (node) chevrons.current.set(key, node); else chevrons.current.delete(key); }}
      aria-expanded={open} aria-controls={peekId(key)} aria-label={`Peek — ${rowTitle(row)}`}
      onClick={() => togglePeek(key)}
      className={`collection-row-chevron inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary focus-visible:outline-2 focus-visible:outline-primary ${className}`}>
      <ChevronDown aria-hidden="true" className={`size-4 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
    </button>
  );
  /** Read-only context: every chosen field in full, details, actions and the way to the full page. */
  const peek = (row: Row, key: string, open: boolean, fields: CollectionColumn<Row>[], grid = false) => {
    const href = rowHref(row);
    const provenance = rowProvenance?.(row);
    const shownFields = fields.map(column => ({ column, content: column.render(row) }))
      .filter(({ content }) => content !== null && content !== undefined && content !== "");
    return <div id={peekId(key)} role="region" aria-label={`Peek — ${rowTitle(row)}`} hidden={!open} data-peek className="collection-peek">
      {/* List titles clamp, so the full name stays readable here. Grid cards and full identities
          show the whole name just above, so it is only announced. */}
      <p className={grid || fullIdentity ? "collection-peek-title sr-only" : "collection-peek-title"}>{rowTitle(row)}</p>
      {shownFields.length > 0 && <dl className={`collection-peek-fields ${grid ? "!mt-0 !grid-cols-1 !gap-y-2" : "!mt-0"}`}>
        {shownFields.map(({ column, content }) => <div key={column.key} className={grid ? "grid min-w-0 grid-cols-[minmax(5.5rem,38%)_minmax(0,1fr)] items-baseline gap-x-3 border-b border-border-subtle pb-2 last:border-b-0 [&_dt]:!text-[13px]" : "min-w-0"}>
          <dt>{column.label}</dt>
          <dd className={column.numeric ? "figure" : ""}>{content}</dd>
        </div>)}
      </dl>}
      {renderDetail?.(row, visibleColumnKeys)}
      {provenance && <p className="collection-peek-provenance">
        <ProvenanceIcon origin="ai" timestamp={provenance.timestamp} detail={provenance.detail} />
        <span>{provenance.label}</span>
      </p>}
      {actionsInPeek && renderActions?.(row, visibleColumnKeys)}
      {href && <SafeLink href={href} className="collection-peek-open">Open full page<span aria-hidden="true"> →</span></SafeLink>}
    </div>;
  };
  const weight = (column: CollectionColumn<Row>) => column.width || (column.numeric ? 88 : 128);
  const totalWeight = 320 + columns.reduce((total, column) => total + weight(column), 0);
  const share = (value: number) => `${(value * 95) / totalWeight}%`;
  const visibleColumnKeys = columns.map(column => column.key);
  const primary = columns.find(column => column.key === primaryColumn);
  const listFields = columns.filter(column => column !== primary);

  return <div className="min-w-0 space-y-4">
    {(view === "auto" || view === "table") && <div
      className={`${view === "auto" ? "hidden sm:block" : ""} min-w-0 max-w-full overflow-x-auto rounded-lg border border-border bg-card`}
      role="region" tabIndex={0} aria-label="Record comparison table"
    >
      <table className="collection-table w-full table-fixed text-left text-sm">
        <caption className="sr-only">Loaded records and their selected fields</caption>
        <colgroup className="hidden sm:table-column-group">
          <col className="w-[3.25rem]" /><col style={{ width: share(320) }} />
          {columns.map(column => <col key={column.key} style={{ width: share(weight(column)) }} />)}
        </colgroup>
        <thead className="bg-muted/60">
          <tr>
            <th scope="col"><span className="sr-only">Select</span></th>
            <th scope="col">{identityLabel}</th>
            {columns.map(column => <th key={column.key} title={column.label} scope="col" className={column.numeric ? "text-right" : ""}
              aria-sort={sortKey === column.key ? descending ? "descending" : "ascending" : undefined}>
              {column.sortValue ? <button type="button" className={`${touchHeight} w-full text-inherit [text-align:inherit]`}
                onClick={() => onSort(column.key)} aria-label={column.headerLabel && column.headerLabel !== column.label ? `${column.headerLabel} — ${column.label}` : column.label}>
                {column.headerLabel || column.label}{sortKey === column.key && <span aria-hidden="true">{descending ? " ↓" : " ↑"}</span>}
              </button> : column.headerLabel || column.label}
            </th>)}
          </tr>
        </thead>
        {grouped.map(([name, rows]) => <tbody key={name}>
          {name && <tr className="border-t border-border bg-secondary/50">
            <th scope="rowgroup" colSpan={columns.length + 2}>
              <h2 className="font-sans text-sm font-semibold">{name}<span className="figure ml-2 text-xs font-normal text-muted-foreground">{rows.length} shown</span></h2>
            </th>
          </tr>}
          {rows.map(row => <tr data-row={rowKey(row)} key={rowKey(row)} className="border-t border-border align-top transition-colors hover:bg-muted/40">
            <td className="!px-0">{select(row)}</td>
            <th scope="row" className="min-w-0 font-normal [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-start gap-2 lg:flex-nowrap">
                <div className="hidden shrink-0 rounded bg-muted p-1 xl:block">{picture(row)}</div>
                <div className="min-w-0 flex-1">
                  <RecordLink href={rowHref(row)}>{renderIdentity(row)}</RecordLink>
                  {renderDetail?.(row, visibleColumnKeys)}
                  {renderActions?.(row, visibleColumnKeys)}
                </div>
              </div>
            </th>
            {columns.map(column => <td key={column.key} data-label={column.label} className={`${column.numeric ? "figure text-right" : ""} [overflow-wrap:anywhere]`}>
              <span className="text-muted-foreground sm:hidden">{column.label}</span>
              <div>{column.render(row)}</div>
            </td>)}
          </tr>)}
        </tbody>)}
      </table>
    </div>}
    {view !== "table" && grouped.map(([name, rows]) => <section key={name} aria-label={name || "Loaded records"} className={view === "auto" ? "sm:hidden" : ""}>
      {name && <h2 className="mb-2 flex items-center gap-2 font-sans text-sm font-semibold">{name}<span className="figure text-xs font-normal text-muted-foreground">{rows.length} shown</span></h2>}
      {view !== "grid" ? <ul className="collection-rows divide-y divide-border border-y border-border">
        {rows.map(row => {
          const key = rowKey(row);
          const open = peekKey === key;
          return <li data-row={key} key={key} data-peek-open={open || undefined} className="collection-row min-w-0">
            <div className="collection-row-line" onClick={event => { if (peekToggleAllowed(event)) togglePeek(key); }}>
              <div className="collection-row-icon" aria-hidden="true">{picture(row)}</div>
              <div className="collection-row-text">
                <div className="collection-row-title-line">
                  <RecordLink href={rowHref(row)} className={fullIdentity ? "collection-row-identity" : "collection-row-title ![-webkit-line-clamp:2] ![line-clamp:2]"}>{renderIdentity(row)}</RecordLink>
                  {primary && <span className="collection-row-primary figure" title={primary.label}>
                    {primary.compactRender ? primary.compactRender(row) : primary.render(row)}
                    {labelFor(primary, row) && <span className="collection-row-primary-label"> {labelFor(primary, row)}</span>}
                  </span>}
                </div>
                {facts(row, listFields.slice(0, 2), "collection-row-meta")}
              </div>
              <div className="collection-row-trail">
                {select(row)}
                {chevron(row, key, open)}
              </div>
            </div>
            {!actionsInPeek && renderActions && <div className="collection-row-actions">{renderActions(row, visibleColumnKeys)}</div>}
            {peek(row, key, open, columns)}
          </li>;
        })}
      </ul> : <ul className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map(row => {
          const key = rowKey(row);
          const open = peekKey === key;
          return <li data-row={key} key={key} data-peek-open={open || undefined} className="relative min-w-0 rounded-lg border border-border bg-card p-3">
            <div className="absolute top-3 left-3">{select(row)}</div>
            <div className="absolute top-3 right-3">{chevron(row, key, open)}</div>
            <RecordLink href={rowHref(row)}>
              <div className="mb-2 flex h-16 items-center justify-center rounded bg-muted">{picture(row, true)}</div>
              {renderIdentity(row)}
            </RecordLink>
            {facts(row, columns.slice(0, 2))}
            {!actionsInPeek && renderActions?.(row, visibleColumnKeys)}
            {peek(row, key, open, columns, true)}
          </li>;
        })}
      </ul>}
    </section>)}
  </div>;
}
