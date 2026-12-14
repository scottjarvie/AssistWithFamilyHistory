"use client";

import { useState } from "react";
import { ArrowUpCircle, CheckCircle2, ChevronDown, PlusCircle, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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

      <div className="space-y-6">
        {entries.map((entry) => {
          const open = openRows[entry.version] ?? learn;
          return (
            <article key={`${entry.version}-${entry.releasedAt}`} id={`v${entry.version}`} className="border border-border bg-card shadow-sm scroll-mt-24">
              <header className="px-5 pt-5 sm:px-7">
                <div className="flex flex-wrap items-center gap-3">
                  <Badge className="border-border bg-annotation-surface text-annotation">v{entry.version}</Badge>
                  <Badge className="border-border bg-evidence-surface text-evidence">{entry.status}</Badge>
                  <time dateTime={entry.releasedAt} className="text-sm font-medium text-muted-foreground">{formatReleaseDateTime(entry, open)}</time>
                </div>
                <h2 className="mt-4 text-2xl font-semibold text-foreground">{entry.title}</h2>
                <p className="mt-3 max-w-3xl text-sm leading-7 text-muted-foreground">{entry.summary}</p>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`changes-${entry.version}`}
                  aria-label={`${open ? "Show less" : "Read more"} about version ${entry.version}`}
                  onClick={() => setOpenRows(current => ({ ...current, [entry.version]: !open }))}
                  className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary"
                >
                  {open ? "Show less" : "Read more"}
                  <ChevronDown aria-hidden="true" className={open ? "size-4 rotate-180" : "size-4"} />
                </button>
              </header>

              <div id={`changes-${entry.version}`} hidden={!open}>
                <div className="grid border-t border-border md:grid-cols-3">
                  {sections.map((section) => {
                    const Icon = section.icon;
                    const items = releaseItemsForCategory(entry, section.key);
                    const stateKey = `${entry.version}:${section.key}`;
                    const showAll = Boolean(expanded[stateKey]);
                    return (
                      <section key={section.key} className="border-t border-border px-5 py-5 first:border-t-0 md:border-l md:border-t-0 md:first:border-l-0 sm:px-7">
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

                {entry.whatToCheck?.length ? <details className="group border-t border-border bg-muted px-5 sm:px-7"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden"><h3 className="text-sm font-semibold text-annotation">What to check <span className="font-normal normal-case tracking-normal text-muted-foreground">({entry.whatToCheck.length})</span></h3><ChevronDown className="h-4 w-4 shrink-0 text-annotation transition-transform group-open:rotate-180" aria-hidden="true" /></summary><ul className="list-disc space-y-2 pb-5 pl-5 text-sm leading-6 text-muted-foreground">{entry.whatToCheck.map((item) => <li key={item}>{item}</li>)}</ul></details> : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
