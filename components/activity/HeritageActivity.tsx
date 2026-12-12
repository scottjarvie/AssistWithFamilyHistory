"use client";

import { useState } from "react";
import { SafeLink } from "@/components/layout/SafeLink";
import { activityKindLabel, activityIsAi } from "@/lib/activity/presentation";
import { grains, periodStart, type Grain } from "@/lib/activity/periods";
import type { ResearchLogRow } from "@/lib/vault/collectionRows";

export function HeritageActivity({
  entries,
  now,
  more,
}: {
  entries: ResearchLogRow[];
  now: number;
  more: boolean;
}) {
  const [grain, setGrain] = useState<Grain>("Week");
  const [author, setAuthor] = useState("Everyone");
  const [expanded, setExpanded] = useState<string | null>("all");
  const filtered = entries.filter(
    (e) => author === "Everyone" || (author === "You" ? e.authorKind === "user" : activityIsAi(e.authorKind)),
  );
  const starts = Array.from({ length: 8 }, (_, i) => periodStart(now, grain, i - 7));
  const kinds = ["all", ...new Set(filtered.map((entry) => entry.kind))];
  const label = (date: number) =>
    new Date(date).toLocaleDateString("en-US", {
      timeZone: "UTC",
      year: grain === "Year" ? "numeric" : undefined,
      month: grain === "Year" ? undefined : "short",
      day: grain === "Day" || grain === "Week" ? "numeric" : undefined,
    });
  return (
    <section aria-label="Heritage activity" className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-3xl">
          Heritage <em>activity</em>
        </h2>
        <label className="text-sm">
          View by{" "}
          <select
            className="min-h-11 rounded-md border border-edge bg-card px-2"
            value={author}
            onChange={(e) => {
              setAuthor(e.target.value);
              setExpanded("all");
            }}
          >
            {["Everyone", "You", "Your AI"].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </header>
      <p className="my-2 text-sm text-muted-foreground">
        {entries.length} research log entries loaded{more ? " · partial history" : ""}. Counts cover the eight
        periods shown in UTC. The striped bar is still in progress.
      </p>
      <div role="group" aria-label="Period" className="mb-3 inline-flex rounded-lg border border-border p-1">
        {grains.map((g) => (
          <button
            key={g}
            aria-pressed={grain === g}
            className="min-h-11 rounded-md px-2 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground sm:px-4"
            onClick={() => setGrain(g)}
          >
            {g}
          </button>
        ))}
      </div>
      {kinds.map((kind) => {
        const rows = filtered.filter(
          (e) => (kind === "all" || kind === e.kind) && e.updatedAt >= starts[0] && e.updatedAt <= now,
        );
        const counts = starts.map((start) => rows.filter((e) => periodStart(e.updatedAt, grain) === start).length);
        const peak = Math.max(1, ...counts);
        return (
          <div key={kind} className="border-t border-border">
            <button
              className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold"
              aria-expanded={expanded === kind}
              onClick={() => setExpanded(expanded === kind ? null : kind)}
            >
              {kind === "all" ? "All activity" : activityKindLabel(kind)}
              <span className="tabular-nums text-primary">
                {rows.length} {expanded === kind ? "−" : "+"}
              </span>
            </button>
            {expanded === kind && (
              <ol className="mb-4 grid grid-cols-8 gap-1 sm:gap-3">
                {starts.map((start, i) => (
                  <li key={start} className="flex min-w-0 flex-col justify-end text-center text-xs tabular-nums">
                    <span className="sr-only">
                      {new Date(start).toISOString().slice(0, 10)}
                      {i === 7 ? " in progress" : ""}
                    </span>
                    <span>{counts[i]}</span>
                    <span
                      className="my-1 block rounded-t-sm bg-primary"
                      style={{
                        height: counts[i] ? (96 * counts[i]) / peak : 2,
                        backgroundImage:
                          i === 7
                            ? "repeating-linear-gradient(135deg, transparent 0 4px, var(--card) 4px 6px)"
                            : undefined,
                      }}
                    />
                    <span aria-hidden className="min-h-8 text-muted-foreground">
                      {label(start)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}
      <details className="border-t border-border text-sm">
        <summary className="cursor-pointer py-3 font-medium text-primary">
          History · {filtered.length} loaded
        </summary>
        <ol className="divide-y divide-border">
          {filtered.map((e) => (
            <li key={e.id} className="py-2 [overflow-wrap:anywhere]">
              {new Date(e.updatedAt).toISOString().slice(0, 10)} · {e.summary}
            </li>
          ))}
        </ol>
        <SafeLink
          className="inline-flex min-h-11 items-center text-primary underline"
          href="/app/research#research-log-title"
        >
          Open research log
        </SafeLink>
      </details>
    </section>
  );
}
