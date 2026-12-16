"use client";

import { useEffect, useState } from "react";
import { Compass } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import { defaultFocusPersonId, resolveInitialPerson } from "@/lib/atlas/graph";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import { replaceHistoryUrl } from "@/lib/router-history";
import { AtlasEmptyState, FocusPersonPicker, PersonDossier } from "./AtlasParts";
import { atlasHref } from "./atlasViews";
import { TimelineView } from "./TimelineView";

function writeTimelineUrl(personId: string, includeProposed: boolean) {
  const params = new URLSearchParams(window.location.search);
  params.set("person", personId);
  if (includeProposed) params.set("proposed", "1");
  else params.delete("proposed");
  replaceHistoryUrl(`${window.location.pathname}?${params.toString()}`);
}

/** The standalone Story Studio timeline: one comparative view plus a way into the full Atlas. */
export function TimelineWorkspace({
  snapshot,
  initialPersonId,
  initialIncludeProposed = false,
}: {
  snapshot: AtlasSnapshot;
  initialPersonId: string | null;
  initialIncludeProposed?: boolean;
}) {
  const propKey = `${initialPersonId ?? ""}|${initialIncludeProposed ? "1" : "0"}|${snapshot.generatedAt}`;
  const defaultFocus = resolveInitialPerson(snapshot, initialPersonId, initialIncludeProposed);
  const [nav, setNav] = useState(() => ({
    propKey,
    focusId: defaultFocus,
    selectedId: defaultFocus,
    includeProposed: initialIncludeProposed,
    explicitPerson: Boolean(initialPersonId),
  }));
  const current =
    nav.propKey === propKey
      ? nav
      : {
          propKey,
          focusId: defaultFocus,
          selectedId: defaultFocus,
          includeProposed: initialIncludeProposed,
          explicitPerson: Boolean(initialPersonId),
        };
  const { focusId, selectedId, includeProposed } = current;

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      const nextProposed = params.get("proposed") === "1";
      const requested = params.get("person");
      const resolved = resolveInitialPerson(snapshot, requested, nextProposed);
      setNav({
        propKey,
        focusId: resolved,
        selectedId: resolved,
        includeProposed: nextProposed,
        explicitPerson: Boolean(requested),
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [snapshot, propKey]);

  const setSelectedId = (nextSelectedId: string | null) => {
    setNav({ ...current, propKey, selectedId: nextSelectedId });
  };
  const focus = (personId: string) => {
    setNav({ ...current, propKey, focusId: personId, selectedId: personId, explicitPerson: true });
    writeTimelineUrl(personId, current.includeProposed);
  };
  const toggleProposed = (nextProposed: boolean) => {
    const nextFocus = current.explicitPerson
      ? current.focusId
      : defaultFocusPersonId(snapshot, nextProposed) ?? current.focusId;
    setNav({
      ...current,
      propKey,
      includeProposed: nextProposed,
      focusId: nextFocus,
      selectedId: current.explicitPerson ? current.selectedId : nextFocus,
    });
    if (nextFocus) writeTimelineUrl(nextFocus, nextProposed);
  };

  if (!snapshot.people.length || !focusId) return <AtlasEmptyState title="Timeline" />;

  const proposedRelationships = snapshot.relationships.filter((row) => row.reviewStatus === "proposed").length;
  const acceptedRelationships = snapshot.relationships.filter(
    (row) => row.reviewStatus === "accepted" || row.reviewStatus === "ai_accepted",
  ).length;
  const fullAtlasHref = atlasHref("timeline", focusId, { includeProposed });
  const count = (value: number) => value.toLocaleString("en-US");

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 px-4 pb-6 pt-3 sm:px-6 sm:pt-5 lg:px-8">
      <header className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 print:hidden lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-x-4">
        <div
          data-timeline-chrome-row="title"
          className="flex min-h-11 items-center justify-between gap-2 md:min-h-9 lg:col-span-2"
        >
          <h1 className="font-display text-2xl font-semibold leading-tight text-foreground sm:text-3xl">Timeline</h1>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden items-center rounded-full border border-border-subtle px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground md:inline-flex">
              {count(snapshot.people.length)} {snapshot.people.length === 1 ? "person" : "people"}
            </span>
            {proposedRelationships > 0 && (
              <button
                type="button"
                aria-pressed={includeProposed}
                aria-label={
                  includeProposed
                    ? `Showing proposed links (${count(proposedRelationships)})`
                    : `Include proposed links (${count(proposedRelationships)})`
                }
                onClick={() => toggleProposed(!includeProposed)}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary md:min-h-8 pointer-coarse:min-h-11 ${
                  includeProposed
                    ? "border-dashed border-annotation bg-annotation-surface text-annotation"
                    : "border-border-subtle bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {includeProposed && <span aria-hidden="true">✎</span>}
                <span>Proposed</span>
                <span className="font-mono text-[11px] tabular-nums">{count(proposedRelationships)}</span>
              </button>
            )}
            <SafeLink
              href={fullAtlasHref}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-subtle bg-card px-3 text-xs font-medium text-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary md:min-h-9 md:text-sm pointer-coarse:min-h-11"
            >
              <Compass className="size-4 shrink-0" aria-hidden="true" />
              <span>Visual Atlas</span>
            </SafeLink>
          </div>
        </div>

        <div data-timeline-chrome-row="focus" className="flex min-w-0">
          <FocusPersonPicker
            snapshot={snapshot}
            focusId={focusId}
            onFocus={focus}
            className="w-full sm:w-auto sm:max-w-md lg:w-80"
          />
        </div>
      </header>

      {proposedRelationships > 0 && !includeProposed && acceptedRelationships === 0 && (
        <div
          role="status"
          data-timeline-chrome-row="harvest"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-dashed border-annotation/60 px-3 py-1.5 text-xs text-foreground print:hidden"
        >
          <p className="min-w-0">
            <span className="font-mono tabular-nums">{count(proposedRelationships)}</span> proposed{" "}
            {proposedRelationships === 1 ? "relationship" : "relationships"} pending review (0 accepted yet).
          </p>
          <button
            type="button"
            onClick={() => toggleProposed(true)}
            className="inline-flex min-h-9 shrink-0 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-primary pointer-coarse:min-h-11"
          >
            Show proposed family
          </button>
        </div>
      )}

      {snapshot.capped && (
        <p
          role="status"
          className="rounded-md border-l-2 border-accent bg-annotation-surface px-3 py-1.5 text-xs text-foreground print:hidden"
        >
          Partial vault read: some people or events may be missing here. Every record stays complete in People.
        </p>
      )}

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          <TimelineView
            snapshot={snapshot}
            focusId={focusId}
            selectedId={selectedId}
            includeProposed={includeProposed}
            onSelect={setSelectedId}
            onFocus={focus}
          />
        </div>
        <div className="xl:sticky xl:top-4 xl:self-start print:hidden">
          <PersonDossier
            snapshot={snapshot}
            personId={selectedId}
            focusId={focusId}
            onSelect={setSelectedId}
            onFocus={focus}
          />
        </div>
      </div>
    </div>
  );
}
