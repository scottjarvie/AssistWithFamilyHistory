"use client";

import { useId, useState } from "react";
import { SafeLink } from "@/components/layout/SafeLink";
import { TooltipButton } from "@/components/ui/TooltipButton";
import { activityRows, periodLabel, type ActivitySort } from "@/lib/activity/history";
import { activityKindLabel } from "@/lib/activity/presentation";
import { grains, periodStart, type Grain } from "@/lib/activity/periods";
import type { ResearchLogRow } from "@/lib/vault/collectionRows";
import { ActivityLedger } from "./ActivityLedger";
import { ActivitySearch, activityField } from "./ActivitySearch";

export function HeritageActivity({ entries, now, more }: {
  entries: ResearchLogRow[];
  now: number;
  more: boolean;
}) {
  const id = useId();
  const [grain, setGrain] = useState<Grain>("Week");
  const [author, setAuthor] = useState("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ActivitySort>("Newest");
  const [kind, setKind] = useState("");
  const [expanded, setExpanded] = useState<string | null>("");
  const [period, setPeriod] = useState<number | null>(null);
  const [open, setOpen] = useState(true);
  const filtered = activityRows(entries, { author, query, sort });
  const kinds = ["", ...new Set(entries.map(entry => entry.kind))];
  const starts = Array.from({ length: 8 }, (_, i) => periodStart(now, grain, i - 7));
  const chartRows = filtered.filter(entry => entry.updatedAt >= starts[0] && entry.updatedAt <= now);
  const history = filtered.filter(entry =>
    (!kind || kind === entry.kind) &&
    (period === null || (entry.updatedAt <= now && periodStart(entry.updatedAt, grain) === period)),
  );

  return (
    <section aria-label="Heritage activity" className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-3xl">Heritage <em>activity</em></h2>
        <label className="flex items-center gap-2 whitespace-nowrap text-sm">
          View by
          <select className={activityField} value={author} onChange={event => setAuthor(event.target.value)}>
            <option value="all">Everyone</option>
            <option value="you">You</option>
            <option value="ai">Your AI</option>
          </select>
        </label>
      </header>
      <p className="my-3 text-sm text-muted-foreground">
        {entries.length} research log entries loaded{more ? " · partial history" : ""}. Select a bar to see its history.
        The striped bar marks the current period. Charts and month groups use UTC.
      </p>
      <div role="group" aria-label="Period" className="mb-3 grid grid-cols-4 rounded-lg border border-border p-1 sm:inline-flex">
        {grains.map(g => (
          <button key={g} type="button" aria-pressed={grain === g}
            className="min-h-11 rounded-md text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground sm:px-4"
            onClick={() => {
              if (grain !== g) setPeriod(null);
              setGrain(g);
            }}>
            {g}
          </button>
        ))}
      </div>
      {kinds.map((lane, index) => {
        const rows = lane ? chartRows.filter(entry => lane === entry.kind) : chartRows;
        const title = lane ? activityKindLabel(lane) : "All activity";
        const controls = id + "-chart-" + index;
        return (
          <div key={lane} className="border-t border-border">
            <button type="button" aria-expanded={expanded === lane} aria-controls={controls}
              className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold"
              onClick={() => setExpanded(expanded === lane ? null : lane)}>
              {title}
              <span className="tabular-nums text-primary">
                {rows.length} <span aria-hidden>{expanded === lane ? "−" : "+"}</span>
              </span>
            </button>
            <div id={controls} hidden={expanded !== lane}>
              {expanded === lane && (
                <PeriodBars starts={starts} rows={rows} grain={grain} title={title}
                  selected={kind === lane ? period : null}
                  onSelect={start => {
                    setKind(lane);
                    setPeriod(start);
                    setOpen(true);
                  }} />
              )}
            </div>
          </div>
        );
      })}
      <div className="border-t border-border">
        <div className="flex flex-wrap items-center justify-between gap-2 py-2">
          <button type="button" aria-expanded={open} aria-controls={id + "-history"}
            className="min-h-11 text-sm font-medium text-primary" onClick={() => setOpen(!open)}>
            History <span aria-live="polite">· {history.length} of {entries.length} loaded</span> {open ? "−" : "+"}
          </button>
          {period !== null && (
            <button type="button" className="min-h-11 rounded-md bg-secondary px-3 text-sm" onClick={() => setPeriod(null)}>
              {periodLabel(period, grain)} UTC · <span className="underline">Clear period</span>
            </button>
          )}
        </div>
        <div id={id + "-history"} hidden={!open}>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1.5fr]">
            <ActivitySearch query={query} setQuery={setQuery} sort={sort} setSort={setSort} />
            <label className="min-w-0 text-sm">
              History kind
              <select className={activityField} value={kind} onChange={event => {
                setKind(event.target.value);
                setExpanded(event.target.value);
              }}>
                {kinds.map(k => <option key={k} value={k}>{k ? activityKindLabel(k) : "All kinds"}</option>)}
              </select>
            </label>
          </div>
          {history.length ? <ActivityLedger entries={history} historySort={sort} /> : (
            <p className="text-sm text-muted-foreground">
              {entries.length ? "No loaded entries match these filters." : "No research log activity yet."}
            </p>
          )}
          <SafeLink className="mt-2 inline-flex min-h-11 items-center text-sm text-primary underline"
            href="/app/research#research-log-title">
            Open research log
          </SafeLink>
        </div>
      </div>
    </section>
  );
}

function PeriodBars({ starts, rows, grain, title, selected, onSelect }: {
  starts: number[];
  rows: ResearchLogRow[];
  grain: Grain;
  title: string;
  selected: number | null;
  onSelect: (start: number) => void;
}) {
  const counts = starts.map(start => rows.filter(row => periodStart(row.updatedAt, grain) === start).length);
  const peak = Math.max(1, ...counts);
  const axis = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    year: grain === "Year" ? "numeric" : undefined,
    month: grain === "Year" ? undefined : "short",
    day: grain === "Day" || grain === "Week" ? "numeric" : undefined,
  });
  return (
    <ol className="mb-4 grid grid-cols-4 gap-2 sm:grid-cols-8 sm:gap-3">
      {starts.map((start, i) => {
        const current = i === starts.length - 1;
        const count = counts[i];
        const tip = `${title} · ${periodLabel(start, grain)} UTC · ${count} ${count === 1 ? "entry" : "entries"}${current ? " · in progress" : ""}`;
        return (
          <li key={start} className="min-w-0">
            <TooltipButton label={tip} tip={tip} pressed={selected === start} onClick={() => onSelect(start)}
              className="flex h-full min-h-40 min-w-11 w-full flex-col justify-end rounded-md px-1 py-1.5 text-center text-xs tabular-nums hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-secondary aria-pressed:ring-2 aria-pressed:ring-primary">
              <span>{count}</span>
              <span className="my-1 block w-full rounded-t-sm bg-primary" style={{
                height: count ? (96 * count) / peak : 2,
                backgroundImage: current ? "repeating-linear-gradient(135deg, transparent 0 4px, var(--card) 4px 6px)" : undefined,
              }} />
              <span className="min-h-8 whitespace-pre-line text-[11px] text-muted-foreground sm:whitespace-normal sm:text-xs">
                {axis.format(start).replace(" ", "\n")}
              </span>
            </TooltipButton>
          </li>
        );
      })}
    </ol>
  );
}
