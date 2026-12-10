// assist-pro-pass-admin-panel v1.2.0 sha256:48ea5f6588999a12bb1a952200ef66729793f5dd9645d3eb019897be6a37ad6b
// Synced from assistwithlife shared/usage-limits/ProPassAdminPanel.tsx. Do not edit here; change it upstream and re-sync.
"use client";
/**
 * Assist family "Give Pro to a friend" admin card. Design: docs/upload-limits-design.md §13.
 * Canonical copy lives in assistwithlife; scripts/sync-pro-pass-admin.mjs copies it beside
 * pro-passes.ts and pro-pass-admin.ts. Never edit a copy.
 *
 * Drop it on the site's existing admin page and hand it the rows from `listProPasses` and the four
 * admin mutations (see shared/usage-limits/README.md). Each callback receives exactly that
 * mutation's arguments, including an `operationId` (so a retry applies once) and, for row actions,
 * the `expectedRevision` the admin confirmed on. Tailwind classes with `dark:` variants, plus
 * stable `pro-pass-*` class hooks for sites that style with their own tokens. No network calls of
 * its own: every change goes through the callbacks.
 */
import { useEffect, useId, useMemo, useReducer, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { DEFAULT_PRO_PASS_DAYS, MAX_PRO_PASS_DAYS, MAX_PRO_PASS_NOTE_LENGTH, PRO_PASS_DURATION_PRESETS } from "./pro-passes";
import {
  PRO_PASS_ACTION_LABELS,
  PRO_PASS_DATA_PROMISE,
  PRO_PASS_EMAIL_HINT,
  PRO_PASS_FILTER_LABELS,
  PRO_PASS_FILTERS,
  PRO_PASS_GIFT_NOTE,
  PRO_PASS_STATUS_LABELS,
  canRunProPassAction,
  countProPassRows,
  describeProPassDaysLeft,
  describeProPassLength,
  filterProPassRows,
  formatProPassDate,
  initialProPassForm,
  isLiveProPassStatus,
  newProPassOperationId,
  proPassActionNeedsConfirm,
  proPassConfirmCopy,
  proPassRecipient,
  proPassSearchProblem,
  proPassChipCount,
  proPassConfirmFocus,
  proPassEmptyMessage,
  PRO_PASS_LOADING_MORE,
  proPassDialogKeyCancels,
  proPassErrorMessage,
  proPassFormDays,
  proPassFormReducer,
  proPassGrantButtonLabel,
  proPassGrantSuccessMessage,
  proPassRowEligibilities,
  proPassRowEligibility,
  isProPassConsolidated,
  validateProPassForm,
  type ProPassAdminRow,
  type ProPassCounts,
  type ProPassFilter,
  type ProPassGrantArgs,
  type ProPassPendingConfirm,
  type ProPassRowAction,
  type ProPassRowEligibility,
} from "./pro-pass-admin";

export const PRO_PASS_ADMIN_PANEL_VERSION = "1.2.0";

/** What every row action sends: the pass, its idempotency key and the revision it was confirmed on. */
export type ProPassRowRequest = { passId: string; operationId: string; expectedRevision: string };

export type ProPassAdminPanelProps = {
  /** Rows from the site's `listProPasses` query (`results` of usePaginatedQuery); undefined while loading. */
  passes: readonly ProPassAdminRow[] | undefined;
  /** Calls `grantFriendProPass` with these exact arguments. May return `{ action }` for the success line. */
  onGrant: (args: ProPassGrantArgs) => Promise<unknown>;
  /** Calls `extendFriendProPass` (`extraDays` is 365 for the +1 year button). */
  onExtend: (args: ProPassRowRequest & { extraDays: number }) => Promise<unknown>;
  /** Calls `revokeFriendProPass`. Runs only after the admin confirms. */
  onRevoke: (args: ProPassRowRequest) => Promise<unknown>;
  /** Calls `regrantFriendProPass` (`durationDays` is 365). Runs only after the admin confirms. */
  onRegrant: (args: ProPassRowRequest & { durationDays: number }) => Promise<unknown>;
  /** More pages exist on the server (`status === "CanLoadMore"`); shows "Show more passes". */
  hasMore?: boolean;
  /**
   * The next page is loading (`status === "LoadingMore"`). An empty filtered list then says
   * "Loading more passes…" instead of "No passes match", and the Show more button waits.
   */
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /**
   * Server-side filtering. Give `onFilterChange` and `onSearchChange` (and feed them to the list
   * query) and the card shows `passes` exactly as the server returned them, with `counts` from
   * `countProPasses` on the chips. Without them it filters and counts the given rows itself.
   */
  filter?: ProPassFilter;
  onFilterChange?: (filter: ProPassFilter) => void;
  search?: string;
  onSearchChange?: (search: string) => void;
  /** `countProPasses` result. With server filtering, chips show "–" until it arrives. */
  counts?: ProPassCounts;
  title?: string;
  className?: string;
  /** Opening filter when the card filters by itself; "all" by default. */
  initialFilter?: ProPassFilter;
};

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

const card = "rounded-xl border border-zinc-200 bg-white p-4 text-zinc-900 sm:p-6 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100";
const field = "block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-400/40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500";
const label = "mb-1 block text-sm font-medium";
const hint = "mt-1 text-sm text-zinc-600 dark:text-zinc-400";
const errorText = "mt-1 text-sm text-red-700 dark:text-red-400";
const button = "inline-flex min-h-10 items-center justify-center rounded-lg px-3 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:cursor-not-allowed disabled:opacity-60";
const primary = cx(button, "bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300");
const secondary = cx(button, "border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800");
const danger = cx(button, "border border-red-300 bg-white text-red-800 hover:bg-red-50 dark:border-red-900 dark:bg-zinc-900 dark:text-red-300 dark:hover:bg-red-950");

const PILL: Record<ProPassAdminRow["status"], string> = {
  active: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  expiring_soon: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  expired: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  revoked: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
};

export function ProPassStatusPill({ status }: { status: ProPassAdminRow["status"] }) {
  return (
    <span className={cx("pro-pass-status inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", PILL[status])} data-status={status}>
      {PRO_PASS_STATUS_LABELS[status]}
    </span>
  );
}

export type ProPassRowViewProps = {
  row: ProPassAdminRow;
  /** Which action, if any, is waiting for its confirm click on this row. */
  confirming?: "revoke" | "regrant" | null;
  busy?: boolean;
  error?: string | null;
  /**
   * The row's actions and note judged against the whole list (`proPassRowEligibilities`), so an
   * ended row whose person has another live pass offers no "Give Pro again". Judged from the row
   * alone when omitted.
   */
  eligibility?: ProPassRowEligibility;
  onAction: (action: ProPassRowAction) => void;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * One pass: a stacked card under 1024px, a table-like grid row from `lg` up. Opening a confirm
 * moves focus to its first button; closing it (Cancel, Escape or done) returns focus to the exact
 * button that opened it, or to the row itself when that button is gone.
 */
export function ProPassRowView({ row, confirming = null, busy = false, error = null, eligibility, onAction, onConfirm, onCancel }: ProPassRowViewProps) {
  const recipient = proPassRecipient(row);
  const offers = eligibility ?? proPassRowEligibility(row);
  const who = recipient.name;
  // Never keep a confirmation dialog open for an action the row no longer offers (e.g. a live sibling appeared).
  const activeConfirming = confirming && offers.actions.includes(confirming) ? confirming : null;
  const copy = activeConfirming ? proPassConfirmCopy(activeConfirming, row) : null;
  const rowRef = useRef<HTMLLIElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef<"revoke" | "regrant" | null>(null);
  useEffect(() => {
    const target = proPassConfirmFocus(wasConfirming.current, activeConfirming);
    wasConfirming.current = activeConfirming;
    if (target === "confirm") confirmRef.current?.focus();
    else if (target) {
      const trigger = actionsRef.current?.querySelector<HTMLButtonElement>(`button[data-action="${target.trigger}"]:not([disabled])`);
      (trigger ?? rowRef.current)?.focus();
    }
  }, [activeConfirming]);
  const onDialogKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (proPassDialogKeyCancels(event.key, busy)) {
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <li ref={rowRef} tabIndex={-1} className="pro-pass-row border-t border-zinc-200 py-3 outline-none first:border-t-0 dark:border-zinc-800" data-pass-id={row.id} data-status={row.status}>
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,2fr)_7.5rem_8.5rem_minmax(0,1.5fr)_11rem] lg:items-center lg:gap-4">
        <div className="min-w-0">
          <p className="font-medium [overflow-wrap:anywhere]" title={who}>{who}</p>
          {recipient.detail ? <p className="text-xs text-zinc-600 [overflow-wrap:anywhere] dark:text-zinc-400">{recipient.detail}</p> : null}
          {row.email && !row.userId && isLiveProPassStatus(row.status) ? <p className="text-xs text-zinc-600 dark:text-zinc-400">Waiting for sign-in with this email</p> : null}
          {offers.note ? (
            <p className={cx("pro-pass-action-note text-xs text-zinc-600 dark:text-zinc-400", isProPassConsolidated(row) ? "pro-pass-consolidated" : "pro-pass-already-live")}>{offers.note}</p>
          ) : null}
        </div>
        <div><ProPassStatusPill status={row.status} /></div>
        <div className="text-sm">
          <span className="pro-pass-days">{describeProPassDaysLeft(row)}</span>
          <span className="block text-xs text-zinc-600 dark:text-zinc-400">
            {row.status === "revoked" && row.revokedAt !== null
              ? `Revoked ${formatProPassDate(row.revokedAt)}`
              : `${row.status === "expired" ? "Ended" : "Ends"} ${formatProPassDate(row.expiresAt)}`}
          </span>
        </div>
        <p className="pro-pass-note min-w-0 text-sm text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-300">{row.note ?? <span className="text-zinc-400 dark:text-zinc-500">No note</span>}</p>
        <div ref={actionsRef} className="pro-pass-actions flex flex-wrap gap-2 lg:justify-end">
          {copy ? null : offers.actions.map((action) => (
            <button
              key={action}
              type="button"
              className={action === "revoke" ? danger : secondary}
              disabled={busy}
              data-action={action}
              aria-label={`${PRO_PASS_ACTION_LABELS[action]} for ${who}`}
              onClick={() => onAction(action)}
            >
              {PRO_PASS_ACTION_LABELS[action]}
            </button>
          ))}
        </div>
      </div>
      {copy ? (
        <div className="pro-pass-confirm mt-3 flex flex-col gap-2 rounded-lg border border-zinc-300 bg-zinc-50 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-700 dark:bg-zinc-900" role="alertdialog" aria-label={copy.question} onKeyDown={onDialogKey}>
          <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{copy.question}</p>
          <div className="flex flex-wrap gap-2 sm:shrink-0">
            <button ref={confirmRef} type="button" className={activeConfirming === "revoke" ? danger : primary} disabled={busy} data-confirm={activeConfirming} onClick={onConfirm}>{copy.confirm}</button>
            <button type="button" className={secondary} disabled={busy} onClick={onCancel}>Cancel</button>
          </div>
        </div>
      ) : null}
      {error ? <p className={errorText} role="alert">{error}</p> : null}
    </li>
  );
}

export function ProPassAdminPanel({
  passes, onGrant, onExtend, onRevoke, onRegrant, hasMore = false, loadingMore = false, onLoadMore,
  filter: filterProp, onFilterChange, search: searchProp, onSearchChange, counts: countsProp,
  title = "Give Pro to a friend", className, initialFilter = "all",
}: ProPassAdminPanelProps) {
  const ids = useId();
  const [form, dispatch] = useReducer(proPassFormReducer, undefined, initialProPassForm);
  const serverFiltered = Boolean(onFilterChange || onSearchChange);
  const [ownFilter, setOwnFilter] = useState<ProPassFilter>(initialFilter);
  const [ownSearch, setOwnSearch] = useState("");
  const filter = serverFiltered ? filterProp ?? "all" : ownFilter;
  const search = serverFiltered ? searchProp ?? "" : ownSearch;
  const setFilter = (next: ProPassFilter) => (onFilterChange ? onFilterChange(next) : setOwnFilter(next));
  // A search too long to run stays in the box, unsent, with a message in place of the list.
  const [overlong, setOverlong] = useState<string | null>(null);
  const searchText = overlong ?? search;
  const searchProblem = proPassSearchProblem(searchText);
  const setSearch = (next: string) => {
    if (proPassSearchProblem(next)) { setOverlong(next); return; }
    setOverlong(null);
    if (onSearchChange) onSearchChange(next); else setOwnSearch(next);
  };
  const [confirm, setConfirm] = useState<ProPassPendingConfirm>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ passId: string; message: string } | null>(null);
  // A failed row action keeps its operation id, so retrying the same click applies at most once.
  const pendingOps = useRef(new Map<string, string>());
  const opFor = (row: ProPassAdminRow, action: ProPassRowAction) => {
    const key = `${row.id}|${action}|${row.revision}`;
    const existing = pendingOps.current.get(key);
    if (existing) return { key, operationId: existing };
    const operationId = newProPassOperationId();
    pendingOps.current.set(key, operationId);
    return { key, operationId };
  };

  const rows = useMemo(() => passes ?? [], [passes]);
  // Judged against every loaded row, so "Give Pro again" never shows beside the person's live pass.
  const eligibilities = useMemo(() => proPassRowEligibilities(rows), [rows]);
  // Drop an open confirmation as soon as its row disappears or its action becomes ineligible.
  const activeConfirm = useMemo(() => {
    if (!confirm) return null;
    const row = rows.find((r) => r.id === confirm.passId);
    const eligibility = row ? eligibilities.get(row.id) : undefined;
    return row && eligibility?.actions.includes(confirm.action) ? confirm : null;
  }, [confirm, rows, eligibilities]);
  if (confirm && !activeConfirm) setConfirm(null);
  // Server-filtered rows are only the loaded pages, so their own count would mislead: wait for the server's.
  const counts = useMemo<ProPassCounts | undefined>(
    () => (serverFiltered ? countsProp : countsProp ?? { counts: countProPassRows(rows), exact: true }),
    [serverFiltered, countsProp, rows],
  );
  const visible = useMemo(() => (serverFiltered ? rows : filterProPassRows(rows, filter, search)), [serverFiltered, rows, filter, search]);
  const days = proPassFormDays(form);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.submitting) return;
    const checked = validateProPassForm(form);
    if (!checked.ok) {
      dispatch({ type: "submit_invalid", errors: checked.errors });
      return;
    }
    // Same draft, same id: a retry after a lost response can never add the time twice.
    const operationId = form.operationId ?? newProPassOperationId();
    dispatch({ type: "submit_start", operationId });
    try {
      const result = await onGrant({ ...checked.request, operationId });
      const action = result && typeof result === "object" ? (result as { action?: unknown }).action : undefined;
      dispatch({
        type: "submit_success",
        message: proPassGrantSuccessMessage(checked.request, action === "extend" || action === "regrant" ? action : "create"),
      });
    } catch (error) {
      dispatch({ type: "submit_failure", message: proPassErrorMessage(error) });
    }
  }

  /**
   * Run a row action against the revision it was confirmed on (the row as shown for +1 year). A
   * row whose status or revision changed since the confirm opened is not acted on here, and the
   * server refuses a stale revision too.
   */
  async function run(row: ProPassAdminRow, action: ProPassRowAction, confirmed?: { revision: string; operationId: string }) {
    if (busyId || !canRunProPassAction(row, action, rows) || (confirmed && confirmed.revision !== row.revision)) {
      setConfirm(null);
      if (confirmed && confirmed.revision !== row.revision) {
        setRowError({ passId: row.id, message: "This pass changed since you opened it. Check it and try again." });
      }
      return;
    }
    const op = confirmed ? { key: null, operationId: confirmed.operationId } : opFor(row, action);
    const request = { passId: row.id, operationId: op.operationId, expectedRevision: confirmed?.revision ?? row.revision };
    setBusyId(row.id);
    setRowError(null);
    try {
      if (action === "extend") await onExtend({ ...request, extraDays: DEFAULT_PRO_PASS_DAYS });
      else if (action === "revoke") await onRevoke(request);
      else await onRegrant({ ...request, durationDays: DEFAULT_PRO_PASS_DAYS });
      if (op.key) pendingOps.current.delete(op.key);
      setConfirm(null);
    } catch (error) {
      setRowError({ passId: row.id, message: proPassErrorMessage(error) });
    } finally {
      setBusyId(null);
    }
  }

  const fieldId = (name: string) => `${ids}-${name}`;
  const durationOptions: { value: number | "custom"; text: string }[] = [
    ...PRO_PASS_DURATION_PRESETS.map((d) => ({ value: d, text: describeProPassLength(d) })),
    { value: "custom", text: "Custom" },
  ];

  return (
    <section className={cx("pro-pass-admin min-w-0 space-y-6", className)} aria-labelledby={fieldId("title")}>
      <div className={card}>
        <h2 id={fieldId("title")} className="text-lg font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{PRO_PASS_GIFT_NOTE}</p>

        <form className="pro-pass-form mt-4" onSubmit={submit} noValidate aria-busy={form.submitting}>
          {/* Locked while a grant is in flight, so nothing typed meanwhile is lost. */}
          <fieldset className="m-0 min-w-0 space-y-4 border-0 p-0" disabled={form.submitting}>
          <div>
            <label className={label} htmlFor={fieldId("email")}>Friend&apos;s email</label>
            <input
              id={fieldId("email")} name="email" type="email" inputMode="email" autoComplete="off" spellCheck={false}
              className={field} placeholder="friend@example.com" value={form.email}
              aria-invalid={Boolean(form.errors.email || form.errors.identity)}
              aria-describedby={fieldId("email-hint")}
              onChange={(e) => dispatch({ type: "set_email", value: e.target.value })}
            />
            <p id={fieldId("email-hint")} className={hint}>{PRO_PASS_EMAIL_HINT}</p>
            {form.errors.email ? <p className={errorText}>{form.errors.email}</p> : null}
            {form.errors.identity ? <p className={errorText}>{form.errors.identity}</p> : null}
          </div>

          <details className="pro-pass-account text-sm">
            <summary className="cursor-pointer text-zinc-700 dark:text-zinc-300">They already have an account? Add their account id</summary>
            <div className="mt-2">
              <label className={label} htmlFor={fieldId("user")}>Account id (optional)</label>
              <input
                id={fieldId("user")} name="userId" type="text" autoComplete="off" spellCheck={false}
                className={field} placeholder="user_…" value={form.userId}
                aria-invalid={Boolean(form.errors.userId)}
                onChange={(e) => dispatch({ type: "set_user_id", value: e.target.value })}
              />
              {form.errors.userId ? <p className={errorText}>{form.errors.userId}</p> : null}
            </div>
          </details>

          <div>
            <label className={label} htmlFor={fieldId("note")}>Note (optional)</label>
            <input
              id={fieldId("note")} name="note" type="text" maxLength={MAX_PRO_PASS_NOTE_LENGTH} autoComplete="off"
              className={field} placeholder="Beta tester, friend…" value={form.note}
              aria-invalid={Boolean(form.errors.note)}
              onChange={(e) => dispatch({ type: "set_note", value: e.target.value })}
            />
            {form.errors.note ? <p className={errorText}>{form.errors.note}</p> : null}
          </div>

          <fieldset>
            <legend className={label}>How long</legend>
            <div className="flex flex-wrap gap-2">
              {durationOptions.map((option) => {
                const checked = form.duration === option.value;
                return (
                  <label
                    key={String(option.value)}
                    className={cx(
                      "pro-pass-length inline-flex min-h-10 cursor-pointer items-center rounded-full border px-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-400",
                      checked
                        ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                        : "border-zinc-300 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100",
                    )}
                  >
                    <input
                      type="radio" name={fieldId("length")} className="sr-only" value={String(option.value)} checked={checked}
                      onChange={() => dispatch({ type: "pick_duration", value: option.value })}
                    />
                    {option.text}
                  </label>
                );
              })}
            </div>
            {form.duration === "custom" ? (
              <div className="mt-2 max-w-48">
                <label className="sr-only" htmlFor={fieldId("days")}>Number of days</label>
                <input
                  id={fieldId("days")} name="customDays" type="number" inputMode="numeric" min={1} max={MAX_PRO_PASS_DAYS} step={1}
                  className={field} placeholder="Days" value={form.customDays}
                  aria-invalid={Boolean(form.errors.duration)}
                  onChange={(e) => dispatch({ type: "set_custom_days", value: e.target.value })}
                />
              </div>
            ) : null}
            {form.errors.duration ? <p className={errorText}>{form.errors.duration}</p> : null}
          </fieldset>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <button type="submit" className={cx(primary, "pro-pass-grant w-full sm:w-auto sm:shrink-0")} disabled={form.submitting}>
              {form.submitting ? "Giving Pro…" : proPassGrantButtonLabel(days)}
            </button>
            <p className="pro-pass-status-line min-w-0 text-sm [overflow-wrap:anywhere]" role="status" aria-live="polite">
              {form.success ? <span className="text-emerald-800 dark:text-emerald-300">{form.success}</span> : null}
            </p>
          </div>
          {form.serverError ? <p className={errorText} role="alert">{form.serverError}</p> : null}
          </fieldset>
        </form>
      </div>

      <div className={card}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h3 className="text-base font-semibold">Passes</h3>
          <div className="w-full sm:w-64">
            <label className="sr-only" htmlFor={fieldId("search")}>Search passes</label>
            <input
              id={fieldId("search")} type="search" className={field} placeholder="Search email, account or note"
              value={searchText} onChange={(e) => setSearch(e.target.value)}
              aria-invalid={searchProblem ? true : undefined} aria-describedby={searchProblem ? fieldId("search-problem") : undefined}
            />
          </div>
        </div>
        <div className="pro-pass-filters mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter passes">
          {PRO_PASS_FILTERS.map((f) => (
            <button
              key={f} type="button" aria-pressed={filter === f} data-filter={f}
              className={cx(
                "inline-flex min-h-9 items-center rounded-full border px-3 text-sm",
                filter === f
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                  : "border-zinc-300 text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-900",
              )}
              onClick={() => setFilter(f)}
            >
              {PRO_PASS_FILTER_LABELS[f]} <span className="ml-1 tabular-nums opacity-70">{proPassChipCount(counts, f)}</span>
            </button>
          ))}
        </div>

        <div className="mt-4 hidden grid-cols-[minmax(0,2fr)_7.5rem_8.5rem_minmax(0,1.5fr)_11rem] gap-4 border-b border-zinc-200 pb-2 text-xs font-medium text-zinc-600 lg:grid dark:border-zinc-800 dark:text-zinc-400" aria-hidden="true">
          <span>Email or account</span><span>Status</span><span>Days left</span><span>Note</span><span className="text-right">Actions</span>
        </div>
        {searchProblem ? (
          <p id={fieldId("search-problem")} className="pro-pass-search-problem mt-4 text-sm text-red-700 dark:text-red-400" role="alert">{searchProblem}</p>
        ) : passes === undefined ? (
          <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">Loading passes…</p>
        ) : visible.length === 0 ? (
          <p className="pro-pass-empty mt-4 text-sm text-zinc-600 dark:text-zinc-400" role="status" aria-live="polite" data-loading-more={loadingMore || undefined}>
            {proPassEmptyMessage({ loadedRows: rows.length, hasMore: hasMore && Boolean(onLoadMore), filter, search, serverFiltered, loadingMore })}
          </p>
        ) : (
          <ul className="pro-pass-list mt-1">
            {visible.map((row) => {
              const rowEligibility = eligibilities.get(row.id);
              const rowConfirming = activeConfirm?.passId === row.id ? activeConfirm.action : null;
              return (
              <ProPassRowView
                key={row.id}
                row={row}
                confirming={rowConfirming}
                busy={busyId === row.id}
                error={rowError?.passId === row.id ? rowError.message : null}
                eligibility={rowEligibility}
                onAction={(action) => {
                  setRowError(null);
                  if (proPassActionNeedsConfirm(action)) {
                    setConfirm({ action: action as "revoke" | "regrant", passId: row.id, revision: row.revision, operationId: opFor(row, action).operationId });
                  } else void run(row, action);
                }}
                onConfirm={() => {
                  if (activeConfirm?.passId === row.id) void run(row, activeConfirm.action, activeConfirm);
                }}
                onCancel={() => setConfirm(null)}
              />
              );
            })}
          </ul>
        )}
        {searchProblem ? null : loadingMore && visible.length > 0 ? (
          <p className="pro-pass-loading-more mt-3 text-sm text-zinc-600 dark:text-zinc-400" role="status" aria-live="polite">{PRO_PASS_LOADING_MORE}</p>
        ) : hasMore && onLoadMore ? (
          <button type="button" className={cx(secondary, "mt-3")} onClick={onLoadMore}>Show more passes</button>
        ) : null}
        <p className="pro-pass-promise mt-4 border-t border-zinc-200 pt-3 text-sm text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">{PRO_PASS_DATA_PROMISE}</p>
      </div>
    </section>
  );
}

export default ProPassAdminPanel;
