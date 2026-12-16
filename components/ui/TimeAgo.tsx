"use client";

import { useCallback, useSyncExternalStore } from "react";
import { TooltipButton } from "./TooltipButton";

const MAX_VALID_TIMESTAMP_MS = 8_640_000_000_000_000;
const day = 86_400_000;
const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const exact = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "long", day: "numeric",
  hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
});

export function isValidTimestampMs(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_VALID_TIMESTAMP_MS;
}

export function relativeTime(value: number, now: number) {
  if (!isValidTimestampMs(value)) return "Not recorded";
  const age = now - value;
  if (age < 5_000) return "just now";
  if (age < 60_000) return Math.floor(age / 1_000) + "s ago";
  if (age < 3_600_000) return Math.floor(age / 60_000) + "m ago";
  if (age < day) return Math.floor(age / 3_600_000) + "h ago";
  if (age < 30 * day) return Math.floor(age / day) + "d ago";
  return short.format(value);
}

// Wake only at label boundaries. Old or invalid records never need a timer.
export function subscribeTimeAgo(value: number, notify: () => void) {
  if (!isValidTimestampMs(value)) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule() {
    const age = Date.now() - value;
    if (!Number.isFinite(age) || age >= 30 * day) return;
    const unit = age < 60_000 ? 1_000 : age < 3_600_000 ? 60_000 : age < day ? 3_600_000 : day;
    timer = setTimeout(() => {
      notify();
      schedule();
    }, unit - (age % unit));
  }
  schedule();
  return () => {
    if (timer !== undefined) clearTimeout(timer);
  };
}

export function TimeAgo({ value }: { value: number }) {
  const valid = isValidTimestampMs(value);
  const date = valid ? new Date(value) : null;
  // The server and hydration render agree even across time zones and day changes.
  const label = useSyncExternalStore(
    useCallback(notify => subscribeTimeAgo(value, notify), [value]),
    () => valid ? relativeTime(value, Date.now()) : null,
    () => null,
  );
  if (!valid || !date) return <span>Not recorded</span>;
  const iso = date.toISOString();
  return (
    <TooltipButton data-relative-time="" tip={label === null ? iso : exact.format(value)}
      className="inline-flex min-h-11 min-w-11 items-center rounded-sm text-left underline decoration-dotted underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
      <time dateTime={iso}>{label ?? iso.slice(0, 10)}</time>
    </TooltipButton>
  );
}
