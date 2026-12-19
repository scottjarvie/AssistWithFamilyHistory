/**
 * LifeTimeline — a chronological rail of a person's sourced life events.
 *
 * Upgrades the flat event list into a vertical timeline that surfaces RESEARCH
 * GAPS: long stretches between dated events with no evidence, which is where an
 * operator (or an agent) should dig next. Pure presentational (no hooks/state),
 * so it renders inside the server-rendered person workspace with zero client JS.
 *
 * Read-only and owner-scoped by virtue of where it's rendered. It is NOT a
 * public surface — public/story-attached timelines must run through the
 * three-gate predicates before they can ship.
 */
import { cn } from "@/lib/utils";
import { ageAt, eventSortKey } from "@/lib/vault/lifePlaces";

export interface TimelineEvent {
  _id: string;
  type: string;
  customType?: string;
  date?: { original?: string; year?: number; month?: number; approximate?: boolean };
  place?: { fullName?: string; name?: string; original?: string };
  description?: string;
}

/** Years between dated events beyond which we flag a research gap. */
const GAP_YEARS = 15;

type Row =
  | { kind: "event"; event: TimelineEvent }
  | { kind: "gap"; fromYear: number; toYear: number };

function eventYear(event: TimelineEvent): number | null {
  if (typeof event.date?.year === "number") return event.date.year;
  const match = event.date?.original?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return match ? Number(match[1]) : null;
}

function placeLabel(event: TimelineEvent): string | null {
  return event.place?.fullName || event.place?.name || event.place?.original || null;
}

function buildRows(events: TimelineEvent[]): Row[] {
  const rows: Row[] = [];
  let previousYear: number | null = null;
  // Order by year (stored, else from the date text), then month and day when written, so text-only
  // dates sit in life order and gaps are measured between neighbours. Undated events stay first.
  const ordered = events.map((event, index) => ({ event, index, key: eventSortKey(event.date) }))
    .sort((a, b) => (a.key === b.key ? 0 : a.key - b.key) || a.index - b.index)
    .map(row => row.event);
  for (const event of ordered) {
    const year = eventYear(event);
    if (previousYear !== null && year !== null && year - previousYear >= GAP_YEARS) {
      rows.push({ kind: "gap", fromYear: previousYear, toYear: year });
    }
    rows.push({ kind: "event", event });
    if (year !== null) previousYear = year;
  }
  return rows;
}

/**
 * `birth` adds an age badge to each later event: "Age 28" when both dates are
 * written in full, "About 28" when only years are known. `sourceCounts` (by event
 * id) adds how many sources carry a matching claim.
 */
export function LifeTimeline({ events, birth, sourceCounts = {} }: { events: TimelineEvent[]; birth?: { year?: number; original?: string }; sourceCounts?: Record<string, number> }) {
  if (events.length === 0) return null;
  const rows = buildRows(events);

  return (
    <ol className="relative ml-1 border-l border-border pl-6">
      {rows.map((row, index) => {
        if (row.kind === "gap") {
          return (
            <li key={`gap-${index}`} className="mb-6">
              <span className="absolute -left-[5px] mt-1 h-2.5 w-2.5 rounded-full border border-dashed border-annotation bg-annotation-surface" />
              <div className="rounded-xl border border-dashed border-annotation/40 bg-annotation-surface/60 px-4 py-3 text-sm text-annotation">
                ~{row.toYear - row.fromYear} years with no sourced event ({row.fromYear}–{row.toYear}) — a research gap to investigate.
              </div>
            </li>
          );
        }

        const { event } = row;
        const year = eventYear(event);
        const place = placeLabel(event);
        const label = (event.customType || event.type).replace(/_/g, " ");
        const age = /^(birth|baptism|christening)$/.test(event.type) ? undefined : ageAt(birth, { year: year ?? undefined, original: event.date?.original, approximate: event.date?.approximate });
        const sources = sourceCounts[String(event._id)] ?? 0;

        return (
          <li key={String(event._id)} className="mb-6">
            <span
              className={cn(
                "absolute -left-[6px] mt-1.5 h-3 w-3 rounded-full border-2 border-card",
                year !== null ? "bg-annotation" : "bg-muted-foreground",
              )}
            />
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-[family-name:var(--font-cormorant-garamond)] text-2xl font-semibold text-foreground">
                {year ?? "—"}
              </span>
              <p className="font-medium capitalize text-foreground">{label}</p>
              {age && (age.exact || age.age > 0) ? <span title={age.exact ? undefined : "Worked out from the years, so it may be a year out"} className="figure inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">{age.exact ? "Age" : "About"} {age.age}</span> : null}
              {sources ? <span title="Sources with a claim of the same kind, year and town. Events are not linked to sources directly yet." className="figure inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{sources} matching {sources === 1 ? "source" : "sources"}</span> : null}
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {event.date?.original || "Undated"}
              {place ? ` · ${place}` : ""}
            </p>
            {event.description ? (
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{event.description}</p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
