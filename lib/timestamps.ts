/** Maximum absolute millisecond value representable by ECMAScript Date (±8.64e15). */
export const MAX_VALID_DATE_MS = 8_640_000_000_000_000;

/** Returns true when `value` is a finite number within the valid ECMAScript Date range. */
export function isValidTimestampMs(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_VALID_DATE_MS;
}

/** Converts a timestamp in ms to a valid Date, or null when non-finite or out of range. */
export function safeDate(value: unknown): Date | null {
  return isValidTimestampMs(value) ? new Date(value) : null;
}

/** Converts a timestamp in ms to an ISO-8601 string, or null when non-finite or out of range. */
export function safeIsoString(value: unknown): string | null {
  const date = safeDate(value);
  return date ? date.toISOString() : null;
}

/** Converts a timestamp in ms to a YYYY-MM-DD UTC date string, or null when invalid or out of range. */
export function safeIsoDate(value: unknown): string | null {
  const iso = safeIsoString(value);
  return iso ? iso.slice(0, 10) : null;
}

/** Formats a timestamp in ms with an Intl.DateTimeFormat, returning `fallback` when invalid or out of range. */
export function safeFormatTimestamp(
  value: unknown,
  formatter: Intl.DateTimeFormat,
  fallback = "Not recorded",
): string {
  const date = safeDate(value);
  return date ? formatter.format(date) : fallback;
}
