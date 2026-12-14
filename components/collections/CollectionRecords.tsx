"use client";

import { Fragment, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ArchiveIllustration } from "@/components/design/ArchiveIllustration";
import { SafeLink } from "@/components/layout/SafeLink";
import type { CollectionColumn } from "./types";
import type { CollectionView } from "./useCollectionPreferences";

const touchHeight = "min-h-11";

function RecordLink({ href, children }: { href: string | null; children: ReactNode }) {
  return href ? (
    <SafeLink href={href} className={`block ${touchHeight} text-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-primary hover:underline focus-visible:rounded-sm`}>
      {children}
    </SafeLink>
  ) : <div className="[overflow-wrap:anywhere]">{children}</div>;
}

/** Same chosen fields in three recognisable presentations. Auto uses List on phones. */
export function CollectionRecords<Row>({ grouped, columns, view, rowKey, rowTitle, rowHref, renderIdentity, renderDetail, renderActions, imageSlot, select, identityLabel, primaryColumn, sortKey, descending, onSort }: {
  grouped: [string, Row[]][];
  columns: CollectionColumn<Row>[];
  view: CollectionView;
  rowKey: (row: Row) => string;
  rowTitle: (row: Row) => string;
  rowHref: (row: Row) => string | null;
  renderIdentity: (row: Row) => ReactNode;
  renderDetail?: (row: Row, visibleColumnKeys: string[]) => ReactNode;
  renderActions?: (row: Row) => ReactNode;
  imageSlot?: (row: Row) => ReactNode;
  select: (row: Row) => ReactNode;
  identityLabel: string;
  primaryColumn?: string;
  sortKey?: string;
  descending: boolean;
  onSort: (key: string) => void;
}) {
  const picture = (row: Row, grid = false) => (
    <div className={`${grid ? "size-16" : "size-8"} text-primary`}>
      {imageSlot?.(row) || <ArchiveIllustration className="h-full w-full" />}
    </div>
  );
  const labelFor = (column: CollectionColumn<Row>, row: Row) => (
    typeof column.compactLabel === "function" ? column.compactLabel(row) : column.compactLabel ?? column.label
  );
  const facts = (row: Row, fields: CollectionColumn<Row>[]) => {
    const presented = fields.map(column => ({
      column,
      content: column.compactRender ? column.compactRender(row) : column.render(row),
    })).filter(({ content }) => content !== null && content !== undefined);
    if (!presented.length) return null;
    return <div className="text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">
      {presented.map(({ column, content }, index) => {
        const mode = (typeof column.fact === "function" ? column.fact(row) : column.fact) || (column.numeric ? "suffix" : "bare");
        const label = labelFor(column, row);
        return <Fragment key={column.key}>
          {index > 0 && <span aria-hidden="true"> · </span>}
          <span title={column.label}>
            {mode === "prefix" && `${label} `}<span className="figure text-foreground">{content}</span>{mode === "suffix" && ` ${label}`}
          </span>
        </Fragment>;
      })}
    </div>;
  };
  const quickLook = (row:Row, fields:CollectionColumn<Row>[]) => {
    const detail=renderDetail?.(row,visibleColumnKeys);
    return <>
    {facts(row,fields.slice(0,2))}
    {(fields.length>2 || detail) && <details className="group/look pointer-events-none">
      <summary aria-label={`Quick look at ${rowTitle(row)}`} className="pointer-events-auto absolute right-0 top-0.5 z-10 flex size-11 cursor-pointer list-none items-center justify-center rounded-md text-muted-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open/look:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="pointer-events-auto pb-1 pt-1">{facts(row,fields.slice(2))}{detail}</div>
    </details>}
    {renderActions?.(row)}
    </>;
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
                onClick={() => onSort(column.key)} aria-label={column.headerLabel && column.headerLabel !== column.label ? `${column.headerLabel} (${column.label})` : column.label}>
                {column.headerLabel || column.label}{sortKey === column.key && <span aria-hidden="true">{descending ? " ↓" : " ↑"}</span>}
              </button> : column.headerLabel || column.label}
            </th>)}
          </tr>
        </thead>
        {grouped.map(([name, rows]) => <tbody key={name}>
          {name && <tr className="border-t border-border bg-secondary/50">
            <th scope="rowgroup" colSpan={columns.length + 2}>
              <h2 className="font-sans text-sm font-semibold">{name}<span className="figure ml-2 text-xs font-normal text-muted-foreground">{rows.length}</span></h2>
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
                  {renderActions?.(row)}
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
      {name && <h2 className="mb-2 flex items-center gap-2 font-sans text-sm font-semibold">{name}<span className="figure text-xs font-normal text-muted-foreground">{rows.length}</span></h2>}
      {view !== "grid" ? <ul className="divide-y divide-border border-y border-border">
        {rows.map(row => <li data-row={rowKey(row)} key={rowKey(row)} className="relative flex items-start gap-1 px-1 py-1.5">
          {select(row)}
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2 pr-10">
              <div className="min-w-0 flex-1">
                <RecordLink href={rowHref(row)}>
                  <div className="flex items-start gap-2">
                    <div className="shrink-0 rounded bg-muted p-1">{picture(row)}</div>
                    <div className="min-w-0 flex-1">{renderIdentity(row)}</div>
                  </div>
                </RecordLink>
              </div>
              {primary && <p className="figure max-w-1/3 text-right text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                {primary.render(row)}<span className="block text-xs font-normal text-muted-foreground">{labelFor(primary, row)}</span>
              </p>}
            </div>
            {quickLook(row,listFields)}
          </div>
        </li>)}
      </ul> : <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map(row => <li data-row={rowKey(row)} key={rowKey(row)} className="relative min-w-0 rounded-lg border border-border bg-card p-3">
          <div className="absolute top-3 left-3">{select(row)}</div>
          <RecordLink href={rowHref(row)}>
            <div className="mb-2 flex h-16 items-center justify-center rounded bg-muted">{picture(row, true)}</div>
            {renderIdentity(row)}
          </RecordLink>
          {quickLook(row,columns)}
        </li>)}
      </ul>}
    </section>)}
  </div>;
}
