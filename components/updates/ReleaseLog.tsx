"use client";

import { useState } from "react";
import { ArrowUpCircle, CheckCircle2, ChevronDown, PlusCircle, Wrench } from "lucide-react";
import {
  releaseItemsForCategory,
  type ReleaseCategory,
  type ReleaseEntry,
} from "@/lib/releaseNotes";

const sections: Array<{ key: ReleaseCategory; label: string; icon: typeof PlusCircle; accent: string }> = [
  { key: "created", label: "Created", icon: PlusCircle, accent: "border-evidence text-evidence" },
  { key: "fixed", label: "Fixed", icon: Wrench, accent: "border-annotation text-annotation" },
  { key: "upgraded", label: "Upgraded", icon: ArrowUpCircle, accent: "border-primary text-primary" },
];

function formatReleaseDateTime(entry: ReleaseEntry, open: boolean) {
  return new Intl.DateTimeFormat("en-US", {
    month: "long", day: "numeric", year: "numeric",
    timeZone: entry.timezone,
    hour: open ? "numeric" : undefined,
    minute: open ? "2-digit" : undefined,
    timeZoneName: open ? "short" : undefined,
  }).format(new Date(entry.releasedAt));
}

export function ReleaseLog({ entries }: { entries: ReleaseEntry[] }) {
  const [learn, setLearn] = useState(false);
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  function changeDepth(next: boolean) {
    setLearn(next);
    setOpenRows({});
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Release note reading depth">
        <button type="button" aria-pressed={!learn} onClick={() => changeDepth(false)} className={`min-h-11 rounded-full border px-5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${!learn ? "border-primary bg-primary text-primary-foreground" : "border-edge bg-card text-foreground"}`}>Quick read</button>
        <button type="button" aria-pressed={learn} onClick={() => changeDepth(true)} className={`min-h-11 rounded-full border px-5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${learn ? "border-primary bg-primary text-primary-foreground" : "border-edge bg-card text-foreground"}`}>Learn the changes</button>
      </div>

      <div className="divide-y divide-border border-y border-border">
        {entries.map((entry) => {
          const open = openRows[entry.version] ?? learn;
          return (
            <article key={`${entry.version}-${entry.releasedAt}`} id={`v${entry.version}`} className="scroll-mt-24">
              <header className="relative flex items-center gap-3 py-2 hover:bg-muted/40">
                <div className="min-w-0 flex-1">
                  <h2 className="font-sans text-base font-semibold leading-snug text-foreground">{entry.title}</h2>
                  <p className="figure text-xs text-muted-foreground"><time dateTime={entry.releasedAt}>{formatReleaseDateTime(entry, open)}</time> · v{entry.version}</p>
                </div>
                {/* The button's hit area covers the whole row. */}
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`changes-${entry.version}`}
                  aria-label={`${open ? "Show less" : "Read more"} about version ${entry.version}`}
                  onClick={() => setOpenRows(current => ({ ...current, [entry.version]: !open }))}
                  className="inline-flex size-11 shrink-0 items-center justify-center text-muted-foreground after:absolute after:inset-0 after:content-['']"
                >
                  <ChevronDown aria-hidden="true" className={open ? "size-4 rotate-180" : "size-4"} />
                </button>
              </header>

              <div id={`changes-${entry.version}`} hidden={!open} className="pb-5">
                <p className="pb-4 text-sm leading-6 text-muted-foreground">{entry.summary}</p>
                <div className="grid gap-5 md:grid-cols-3">
                  {sections.map((section) => {
                    const Icon = section.icon;
                    const items = releaseItemsForCategory(entry, section.key);
                    const stateKey = `${entry.version}:${section.key}`;
                    const showAll = Boolean(expanded[stateKey]);
                    return (
                      <section key={section.key} className="min-w-0">
                        <div className={`flex items-center gap-2 border-l-2 pl-3 ${section.accent}`}>
                          <Icon className="h-4 w-4" aria-hidden="true" />
                          <h3 className="text-sm font-semibold">{section.label}</h3>
                        </div>
                        <ul className="mt-4 space-y-4">
                          {items.map((item, index) => (
                            <li key={item.id} className={`${!showAll && index >= 3 ? "hidden" : ""} flex gap-3 text-sm leading-6 text-foreground`}>
                              <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-evidence" aria-hidden="true" />
                              <div>
                                <p>{item.short}</p>
                                {learn ? <div className="mt-2 space-y-2 border-l border-border pl-3 text-muted-foreground"><p>{item.long.what}</p><p>{item.long.why}</p>{item.long.where ? <p><strong>Where:</strong> {item.long.where}</p> : null}</div> : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                        {items.length > 3 ? <button type="button" aria-expanded={showAll} onClick={() => setExpanded((current) => ({ ...current, [stateKey]: !showAll }))} className="mt-5 min-h-11 rounded-full border border-edge px-4 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">{showAll ? "Show only top 3" : `Show all ${items.length}`}</button> : null}
                      </section>
                    );
                  })}
                </div>

                {entry.whatToCheck?.length ? <details className="group mt-4 border-t border-border"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden"><h3 className="text-sm font-semibold text-annotation">What to check <span className="font-normal normal-case tracking-normal text-muted-foreground">({entry.whatToCheck.length})</span></h3><ChevronDown className="h-4 w-4 shrink-0 text-annotation transition-transform group-open:rotate-180" aria-hidden="true" /></summary><ul className="list-disc space-y-2 pb-5 pl-5 text-sm leading-6 text-muted-foreground">{entry.whatToCheck.map((item) => <li key={item}>{item}</li>)}</ul></details> : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
