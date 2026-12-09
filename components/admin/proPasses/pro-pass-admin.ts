// assist-usage-limits-pro-pass-admin v1.1.0 sha256:0c884120c7509f7aeef02b1b98058ab613048b68e005dd261c2f030cd72986a4
// Synced from assistwithlife shared/usage-limits/pro-pass-admin.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family "Give Pro to a friend" admin card — the framework-free part.
 * Design: docs/upload-limits-design.md §13. Canonical copy lives in assistwithlife.
 * scripts/sync-usage-limits.mjs copies it into convex/lib/usageLimits/proPassAdmin.ts and
 * scripts/sync-pro-pass-admin.mjs copies it beside ProPassAdminPanel.tsx. Never edit a copy.
 *
 * Form state, validation, button and status wording, the table's row model, filters and which
 * actions each row offers. No React, no Convex, no payments: it only builds on pro-passes.ts.
 */
import {
  DAY_MS,
  DEFAULT_PRO_PASS_DAYS,
  MAX_PRO_PASS_DAYS,
  MAX_PRO_PASS_NOTE_LENGTH,
  PRO_PASS_DURATION_PRESETS,
  normalizeProPassEmail,
  normalizeProPassUserId,
  proPassStatus,
  type ProPassRecord,
  type ProPassStatus,
} from "./pro-passes";

export const PRO_PASS_ADMIN_VERSION = "1.1.0";

// ---- Copy -----------------------------------------------------------------------

/** The promise shown on the card. */
export const PRO_PASS_DATA_PROMISE =
  "When a pass ends, the person keeps everything they made and can still read, export, edit and delete it. Nothing is locked or removed.";
/** The card's one-line intro: a complimentary pass, nothing to buy. */
export const PRO_PASS_GIFT_NOTE = "Complimentary Pro for friends and testers, given by you.";
export const PRO_PASS_EMAIL_HINT = "Works before they sign up. Pro turns on when they sign in with this verified email.";

export const PRO_PASS_STATUS_LABELS: Readonly<Record<ProPassStatus, string>> = Object.freeze({
  active: "Active",
  expiring_soon: "Expiring soon",
  expired: "Expired",
  revoked: "Revoked",
});

/** "1 year", "2 years", "90 days", "1 day". Whole years only when the days divide by 365. */
export function describeProPassLength(days: number): string {
  if (days >= DEFAULT_PRO_PASS_DAYS && days % DEFAULT_PRO_PASS_DAYS === 0) {
    const years = days / DEFAULT_PRO_PASS_DAYS;
    return `${years} year${years === 1 ? "" : "s"}`;
  }
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** The grant button follows the picked length: "Give 1 year of Pro". */
export function proPassGrantButtonLabel(days: number | null): string {
  return days === null ? "Give Pro" : `Give ${describeProPassLength(days)} of Pro`;
}

// ---- Grant form -----------------------------------------------------------------

export type ProPassDurationChoice = number | "custom";

export type ProPassFormState = {
  email: string;
  /** Optional account id (Clerk subject) when the friend already has an account. */
  userId: string;
  note: string;
  duration: ProPassDurationChoice;
  /** The custom days field, as typed. Read only when `duration` is "custom". */
  customDays: string;
  submitting: boolean;
  /** Field errors from the last submit attempt, in plain English. */
  errors: ProPassFormErrors;
  /** A refusal from the server ("That email already has a pass on another account…"). */
  serverError: string | null;
  /** The last success line ("Gave 1 year of Pro to sam@example.com."). */
  success: string | null;
  /**
   * The idempotency key for this draft. Set on the first submit and kept after a failure, so a
   * retry of the same draft can never add time twice; cleared when the draft changes or succeeds.
   */
  operationId: string | null;
};

export type ProPassFormErrors = Partial<Record<"identity" | "email" | "userId" | "duration" | "note", string>>;

export type ProPassFormAction =
  | { type: "set_email"; value: string }
  | { type: "set_user_id"; value: string }
  | { type: "set_note"; value: string }
  | { type: "pick_duration"; value: ProPassDurationChoice }
  | { type: "set_custom_days"; value: string }
  | { type: "submit_start"; operationId: string }
  | { type: "submit_invalid"; errors: ProPassFormErrors }
  | { type: "submit_success"; message: string }
  | { type: "submit_failure"; message: string };

export function initialProPassForm(): ProPassFormState {
  return {
    email: "",
    userId: "",
    note: "",
    duration: DEFAULT_PRO_PASS_DAYS,
    customDays: "",
    submitting: false,
    errors: {},
    serverError: null,
    success: null,
    operationId: null,
  };
}

/**
 * Typing clears the stale messages for that field and starts a new draft (a new operation id);
 * a success resets the form but keeps the length. While a grant is in flight every edit is ignored,
 * so nothing typed meanwhile is lost to the reset or sent under the wrong operation id.
 */
export function proPassFormReducer(state: ProPassFormState, action: ProPassFormAction): ProPassFormState {
  const edited = (patch: Partial<ProPassFormState>, clear: (keyof ProPassFormErrors)[]): ProPassFormState => {
    if (state.submitting) return state;
    const errors = { ...state.errors };
    for (const key of clear) delete errors[key];
    return { ...state, ...patch, errors, serverError: null, success: null, operationId: null };
  };
  switch (action.type) {
    case "set_email":
      return edited({ email: action.value }, ["email", "identity"]);
    case "set_user_id":
      return edited({ userId: action.value }, ["userId", "identity"]);
    case "set_note":
      return edited({ note: action.value }, ["note"]);
    case "pick_duration":
      return edited({ duration: action.value }, ["duration"]);
    case "set_custom_days":
      return edited({ customDays: action.value, duration: "custom" }, ["duration"]);
    case "submit_start":
      if (state.submitting) return state;
      return {
        ...state, submitting: true, errors: {}, serverError: null, success: null,
        operationId: state.operationId ?? (isProPassOperationId(action.operationId) ? action.operationId : null),
      };
    case "submit_invalid":
      return { ...state, submitting: false, errors: action.errors };
    case "submit_success":
      return { ...initialProPassForm(), duration: state.duration, customDays: state.customDays, success: action.message };
    case "submit_failure":
      return { ...state, submitting: false, serverError: action.message };
    default:
      return state;
  }
}

/** The days the form would give, or null while the custom field is not a whole number from 1 to 3650. */
export function proPassFormDays(state: Pick<ProPassFormState, "duration" | "customDays">): number | null {
  if (state.duration !== "custom") return PRO_PASS_DURATION_PRESETS.includes(state.duration) ? state.duration : null;
  const text = state.customDays.trim();
  if (!/^\d{1,4}$/.test(text)) return null;
  const days = Number(text);
  return days >= 1 && days <= MAX_PRO_PASS_DAYS ? days : null;
}

/** What the form validates to. `userEmailVerified` is never sent from the browser. */
export type ProPassGrantRequest = {
  email: string | null;
  userId: string | null;
  durationDays: number;
  note: string | null;
};

/** Exactly the `grantFriendProPass` arguments: the request plus its idempotency key. */
export type ProPassGrantArgs = ProPassGrantRequest & { operationId: string };

// ---- Idempotency and revisions -------------------------------------------------

const OPERATION_ID = /^[a-z0-9][a-z0-9:._-]{7,127}$/;

/** An operation id: lowercase, 8 to 128 characters of a-z, 0-9 and `:._-`, starting alphanumeric. */
export const isProPassOperationId = (value: unknown): value is string => typeof value === "string" && OPERATION_ID.test(value);

/** A fresh operation id for one admin action ("pp-" plus a random UUID, or a time-and-random fallback). */
export function newProPassOperationId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === "function") return `pp-${c.randomUUID().toLowerCase()}`;
  return `pp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * A fingerprint of every field an admin action changes. A confirm carries the revision it was
 * opened on; the server refuses (`stale`) when the pass has changed since, so a confirm opened on
 * a revoked pass can never act on the pass someone re-granted meanwhile.
 */
export function proPassRevision(pass: Pick<ProPassRecord, "grantedAt" | "expiresAt" | "durationDays" | "revokedAt" | "userId"> & {
  lastExtendedAt?: number | null;
}): string {
  return [pass.grantedAt, pass.expiresAt, pass.durationDays, pass.revokedAt ?? "-", pass.lastExtendedAt ?? "-", pass.userId ?? "-"]
    .map(String).join("|");
}

export type ProPassFormValidation =
  | { ok: true; request: ProPassGrantRequest }
  | { ok: false; errors: ProPassFormErrors };

/** Validates with the same rules the server uses, so a typo fails at the form, not on save. */
export function validateProPassForm(state: ProPassFormState): ProPassFormValidation {
  const errors: ProPassFormErrors = {};
  const rawEmail = state.email.trim();
  const rawUser = state.userId.trim();
  const email = rawEmail ? normalizeProPassEmail(rawEmail) : null;
  const userId = rawUser ? normalizeProPassUserId(rawUser) : null;
  if (rawEmail && !email) errors.email = "That email address does not look right";
  if (rawUser && !userId) errors.userId = "That account id is not valid";
  if (!rawEmail && !rawUser) errors.identity = "Type the friend's email (or their account id)";
  const durationDays = proPassFormDays(state);
  if (durationDays === null) errors.duration = `Pick a length, or type a whole number of days from 1 to ${MAX_PRO_PASS_DAYS}`;
  const note = state.note.trim();
  if (note.length > MAX_PRO_PASS_NOTE_LENGTH) errors.note = `Keep the note to ${MAX_PRO_PASS_NOTE_LENGTH} characters or fewer`;
  if (Object.keys(errors).length || durationDays === null) return { ok: false, errors };
  return { ok: true, request: { email, userId, durationDays, note: note || null } };
}

export function proPassGrantSuccessMessage(request: ProPassGrantRequest, action?: "create" | "extend" | "regrant"): string {
  const who = request.email ?? request.userId ?? "them";
  const length = describeProPassLength(request.durationDays);
  if (action === "extend") return `Added ${length} of Pro to ${who}'s pass.`;
  if (action === "regrant") return `Gave ${who} Pro again for ${length}.`;
  return `Gave ${length} of Pro to ${who}.`;
}

// ---- Table rows -----------------------------------------------------------------

/** One table row: the stored pass plus its status at `now`. Safe to send to the admin's browser. */
export type ProPassAdminRow = {
  id: string;
  email: string | null;
  userId: string | null;
  note: string | null;
  grantedAt: number;
  expiresAt: number;
  durationDays: number;
  grantedBy: string;
  revokedAt: number | null;
  revokedReason: string | null;
  status: ProPassStatus;
  daysRemaining: number;
  /** proPassRevision at read time: send it back as `expectedRevision`. */
  revision: string;
};

export function toProPassAdminRow(pass: ProPassRecord & { id: string }, now: number): ProPassAdminRow {
  const info = proPassStatus(pass, now);
  return {
    id: pass.id,
    email: pass.email ?? null,
    userId: pass.userId ?? null,
    note: pass.note ?? null,
    grantedAt: pass.grantedAt,
    expiresAt: pass.expiresAt,
    durationDays: pass.durationDays,
    grantedBy: pass.grantedBy,
    revokedAt: pass.revokedAt ?? null,
    revokedReason: pass.revokedReason ?? null,
    status: info.status,
    daysRemaining: info.daysRemaining,
    revision: proPassRevision(pass),
  };
}

/** "All" shows everything; "live" is active plus expiring soon. */
export type ProPassFilter = "all" | "live" | ProPassStatus;
export const PRO_PASS_FILTERS: readonly ProPassFilter[] = Object.freeze(["all", "live", "active", "expiring_soon", "expired", "revoked"]);
export const PRO_PASS_FILTER_LABELS: Readonly<Record<ProPassFilter, string>> = Object.freeze({
  all: "All",
  live: "Live",
  ...PRO_PASS_STATUS_LABELS,
});

export const isLiveProPassStatus = (status: ProPassStatus) => status === "active" || status === "expiring_soon";

export function matchesProPassFilter(row: Pick<ProPassAdminRow, "status">, filter: ProPassFilter): boolean {
  if (filter === "all") return true;
  if (filter === "live") return isLiveProPassStatus(row.status);
  return row.status === filter;
}

/** Case-insensitive search over email, account id and note. */
export function matchesProPassSearch(row: Pick<ProPassAdminRow, "email" | "userId" | "note">, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return [row.email, row.userId, row.note].some((field) => typeof field === "string" && field.toLowerCase().includes(needle));
}

/** Newest grant first, then the id, so the order is stable between renders. */
export function sortProPassRows<T extends Pick<ProPassAdminRow, "grantedAt" | "id">>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.grantedAt - a.grantedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function filterProPassRows<T extends ProPassAdminRow>(rows: readonly T[], filter: ProPassFilter, search = ""): T[] {
  return sortProPassRows(rows.filter((row) => matchesProPassFilter(row, filter) && matchesProPassSearch(row, search)));
}

export function countProPassRows(rows: readonly Pick<ProPassAdminRow, "status">[]): Record<ProPassFilter, number> {
  const counts: Record<ProPassFilter, number> = { all: 0, live: 0, active: 0, expiring_soon: 0, expired: 0, revoked: 0 };
  for (const row of rows) {
    counts.all += 1;
    counts[row.status] += 1;
    if (isLiveProPassStatus(row.status)) counts.live += 1;
  }
  return counts;
}

/** "212 days left", "1 day left", "Ended", "Revoked". */
export function describeProPassDaysLeft(row: Pick<ProPassAdminRow, "status" | "daysRemaining">): string {
  if (row.status === "revoked") return "Revoked";
  if (row.status === "expired") return "Ended";
  return `${row.daysRemaining} day${row.daysRemaining === 1 ? "" : "s"} left`;
}

/** A date in UTC as "8 Dec 2027", the same on the server and in every browser. */
export function formatProPassDate(ms: number): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}` : "—";
}

// ---- Row actions ----------------------------------------------------------------

/**
 * A live pass can be extended or revoked. An ended or revoked pass can only be given again, the
 * one deliberate way back. Nothing un-revokes a pass without its own confirmed click.
 */
export type ProPassRowAction = "extend" | "revoke" | "regrant";

export function proPassRowActions(row: Pick<ProPassAdminRow, "status">): ProPassRowAction[] {
  return isLiveProPassStatus(row.status) ? ["extend", "revoke"] : ["regrant"];
}

/** Revoke and "Give Pro again" both ask once to confirm; +1 year is one click (it only adds time). */
export const proPassActionNeedsConfirm = (action: ProPassRowAction) => action !== "extend";

export const PRO_PASS_ACTION_LABELS: Readonly<Record<ProPassRowAction, string>> = Object.freeze({
  extend: "+1 year",
  revoke: "Revoke",
  regrant: "Give Pro again",
});

/** A confirm waiting for its click: the row, the action, and the revision it was opened on. */
export type ProPassPendingConfirm = { action: "revoke" | "regrant"; passId: string; revision: string; operationId: string } | null;

/** The confirm question for one row, naming the person and saying their data stays. */
export function proPassConfirmCopy(action: "revoke" | "regrant", row: Pick<ProPassAdminRow, "email" | "userId">): {
  question: string;
  confirm: string;
} {
  const who = row.email ?? row.userId ?? "this person";
  return action === "revoke"
    ? { question: `End Pro for ${who} now? They keep all their data.`, confirm: "Yes, revoke" }
    : { question: `Give ${who} Pro again for 1 year from today?`, confirm: "Yes, give Pro again" };
}

/**
 * Whether a confirmed action may run on a row as it is now. A row whose status changed after the
 * confirm opened (revoked in another tab, say) is refused, so a stale button never acts.
 */
export function canRunProPassAction(row: Pick<ProPassAdminRow, "status">, action: ProPassRowAction): boolean {
  return proPassRowActions(row).includes(action);
}

/**
 * Where focus goes when a row's confirm opens or closes: into the dialog's confirm button when it
 * opens; when it closes, back to the exact button that opened it (`{ trigger: "revoke" }` means the
 * row's Revoke button). The row itself is the fallback only when that button is gone.
 */
export function proPassConfirmFocus(
  wasOpen: "revoke" | "regrant" | null, isOpen: "revoke" | "regrant" | null,
): "confirm" | { trigger: "revoke" | "regrant" } | null {
  if (isOpen && isOpen !== wasOpen) return "confirm";
  if (!isOpen && wasOpen) return { trigger: wasOpen };
  return null;
}

/** Per-status counts for the filter chips, and whether they cover every pass. */
export type ProPassCounts = { counts: Record<ProPassFilter, number>; exact: boolean };

/** A chip's number: "–" while server counts load, "4000+" when the count stopped at its cap. */
export function proPassChipCount(counts: ProPassCounts | undefined, filter: ProPassFilter): string {
  if (!counts) return "–";
  return `${counts.counts[filter]}${counts.exact ? "" : "+"}`;
}

/**
 * The line shown when no row is visible. With more pages on the server, an empty page only means
 * "none in what has loaded", never "none at all".
 */
export function proPassEmptyMessage(input: {
  loadedRows: number; hasMore: boolean; filter: ProPassFilter; search: string; serverFiltered: boolean; loadingMore?: boolean;
}): string {
  // The next page is on its way: say so, instead of flashing "No passes match" until it lands.
  if (input.loadingMore) return PRO_PASS_LOADING_MORE;
  if (input.hasMore) return "No matches in the passes loaded so far. Show more to keep looking.";
  const narrowed = input.filter !== "all" || input.search.trim() !== "";
  if (input.serverFiltered ? narrowed : input.loadedRows > 0) return "No passes match.";
  return "No passes yet. Give one above.";
}

export const PRO_PASS_LOADING_MORE = "Loading more passes…";

/** Escape closes the confirm, except while its action is running. */
export const proPassDialogKeyCancels = (key: string, busy: boolean) => key === "Escape" && !busy;

/** Read a plain-English message from a thrown Convex or ProPass error, never a stack trace. */
export function proPassErrorMessage(error: unknown, fallback = "That did not work. Try again."): string {
  if (error && typeof error === "object") {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === "object" && typeof (data as { message?: unknown }).message === "string") {
      return (data as { message: string }).message;
    }
    if ((error as { name?: unknown }).name === "ProPassError" && typeof (error as { message?: unknown }).message === "string") {
      return (error as { message: string }).message;
    }
  }
  return fallback;
}

/** Days between two instants, rounded up, for "ends in" copy outside the table. */
export const proPassDaysUntil = (end: number, now: number) => Math.max(0, Math.ceil((end - now) / DAY_MS));
