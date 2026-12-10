"use client";

import { useMemo, useSyncExternalStore } from "react";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { SectionGlyph } from "@/components/design/SectionGlyph";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import {
  findOnThisDayAnniversaries,
  formatAnniversaryDate,
  formatOffset,
  type CalendarDay,
  type OnThisDayResult,
} from "@/lib/vault/onThisDay";

const personHref = (id: string) => `/app/people/${encodeURIComponent(id)}`;

function getLocalDayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

function getServerDayKey(): string | null {
  return null;
}

function subscribeLocalDay(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const scheduleMidnight = () => {
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const delay = Math.max(1_000, nextMidnight.getTime() - now.getTime());
    timer = setTimeout(() => {
      onStoreChange();
      scheduleMidnight();
    }, delay);
  };
  scheduleMidnight();
  return () => {
    if (timer !== null) clearTimeout(timer);
  };
}

function parseDayKey(key: string): CalendarDay {
  const [year, month, day] = key.split("-").map(Number);
  return { year, month, day };
}

/**
 * An editorial ledger of real vault anniversaries. Only confirmed deceased
 * people reach this list (see lib/vault/onThisDay.ts). When rendered from a
 * live snapshot without an explicit reference date, "today" is evaluated in the
 * viewer's local browser calendar rather than UTC.
 */
export function OnThisDayCard({
  result,
  snapshot,
  referenceDate,
  available = true,
}: {
  result?: OnThisDayResult;
  snapshot?: AtlasSnapshot | null;
  referenceDate?: Date | CalendarDay;
  available?: boolean;
}) {
  const localDayKey = useSyncExternalStore(subscribeLocalDay, getLocalDayKey, getServerDayKey);

  const resolved = useMemo<OnThisDayResult | null>(() => {
    if (result) return result;
    if (!available || !snapshot) return { mode: "none", items: [] };
    if (referenceDate) return findOnThisDayAnniversaries(snapshot, referenceDate);
    if (!localDayKey) return null;
    return findOnThisDayAnniversaries(snapshot, parseDayKey(localDayKey));
  }, [result, available, snapshot, referenceDate, localDayKey]);

  const heading = resolved?.mode === "week" ? "Coming up this week" : "On this day";
  return (
    <section aria-labelledby="on-this-day-title" className="border-t border-border pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="on-this-day-title" className="flex items-center gap-2 font-display text-2xl font-semibold leading-tight text-foreground">
          <SectionGlyph kind="history" className="h-4 w-4 text-muted-foreground" />
          {heading}
        </h2>
        <p className="text-xs text-muted-foreground">From exact dates of ancestors recorded as deceased</p>
      </div>
      {resolved === null ? (
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Checking recorded anniversaries for your local date…
        </p>
      ) : resolved.items.length ? (
        <ol className="mt-2 divide-y divide-border">
          {resolved.items.map((item) => (
            <li key={item.key} className="grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-4 gap-y-0.5 py-3 sm:grid-cols-[4.25rem_minmax(0,1fr)_auto]">
              <p className="row-span-2 font-display text-3xl leading-none tabular-nums text-foreground sm:row-span-1">{item.year}</p>
              <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                <p className="flex flex-wrap items-center gap-x-1 text-sm text-foreground">
                  <span className="font-semibold">{item.kind}</span>
                  <span className="text-muted-foreground">·</span>
                  {item.people.map((person, index) => (
                    <span key={person.id} className="inline-flex items-center gap-1">
                      {index > 0 ? <span className="text-muted-foreground">&amp;</span> : null}
                      <Link
                        href={personHref(person.id)}
                        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline pointer-fine:min-h-0"
                      >
                        {person.name}
                      </Link>
                    </span>
                  ))}
                </p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                  {formatAnniversaryDate(item)}
                  {item.place ? <> · {item.place}</> : null}
                </p>
              </div>
              <p className="col-start-2 font-mono text-xs tabular-nums text-muted-foreground sm:col-start-3 sm:self-center sm:text-right">
                {item.yearsAgo} {item.yearsAgo === 1 ? "year" : "years"} ago
                {resolved.mode === "week" ? <> · {formatOffset(item.offsetDays)}</> : null}
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {available
            ? "No recorded anniversaries fall this week. Exact birth, marriage, death and burial dates of deceased ancestors appear here when they come round."
            : "Anniversaries appear here once your family records can be read."}
        </p>
      )}
    </section>
  );
}
