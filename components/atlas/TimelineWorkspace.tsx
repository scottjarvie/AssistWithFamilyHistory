"use client";

import { useEffect, useState } from "react";
import { Compass } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import { defaultFocusPersonId } from "@/lib/atlas/graph";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import { AtlasEmptyState, FocusPersonPicker, PersonDossier } from "./AtlasParts";
import { atlasHref } from "./atlasViews";
import { TimelineView } from "./TimelineView";
import { resolveInitialPerson } from "./VisualAtlas";

function writeTimelineUrl(personId: string, includeProposed: boolean) {
  const params = new URLSearchParams(window.location.search);
  params.set("person", personId);
  if (includeProposed) params.set("proposed", "1");
  else params.delete("proposed");
  window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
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
      setNav({ propKey, focusId: resolved, selectedId: resolved, includeProposed: nextProposed, explicitPerson: Boolean(requested) });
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
  const acceptedRelationships = snapshot.relationships.filter((row) => row.reviewStatus === "accepted" || row.reviewStatus === "ai_accepted").length;
  const fullAtlasHref = includeProposed ? `${atlasHref("timeline", focusId)}&proposed=1` : atlasHref("timeline", focusId);
  return (
    <div className="grid gap-4 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-muted-foreground">Story Studio · read-only</p>
          <h1 className="font-display text-4xl font-semibold leading-tight text-foreground sm:text-5xl">Timeline</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Compare lives side by side, see the eras they lived through, and find the long stretches no accepted source covers yet.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {proposedRelationships > 0 && (
            <button
              type="button"
              aria-pressed={includeProposed}
              onClick={() => toggleProposed(!includeProposed)}
              className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary ${
                includeProposed
                  ? "border-annotation bg-annotation-surface text-foreground"
                  : "border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {includeProposed ? "Showing proposed links" : "Include proposed links"}
              <span className="font-mono text-xs text-muted-foreground">{proposedRelationships.toLocaleString("en-US")}</span>
            </button>
          )}
          <SafeLink href={fullAtlasHref} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-primary hover:bg-muted">
            <Compass className="size-4" aria-hidden="true" /> Open the full Visual Atlas
          </SafeLink>
        </div>
      </header>
      {proposedRelationships > 0 && !includeProposed && acceptedRelationships === 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-accent/60 bg-annotation-surface px-4 py-3 text-sm text-foreground">
          <p className="min-w-0 flex-1">
            This vault has <span className="font-mono">{proposedRelationships.toLocaleString("en-US")}</span> imported or harvested{" "}
            {proposedRelationships === 1 ? "relationship" : "relationships"} pending review (0 accepted yet).
          </p>
          <button
            type="button"
            onClick={() => toggleProposed(true)}
            className="inline-flex min-h-11 shrink-0 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-primary"
          >
            Show proposed family
          </button>
        </div>
      )}
      <FocusPersonPicker snapshot={snapshot} focusId={focusId} onFocus={focus} />
      {snapshot.capped && (
        <p role="status" className="rounded-lg border border-accent/50 bg-annotation-surface px-4 py-3 text-sm text-foreground">
          This vault is larger than one read covers, so some people or events may be missing here. Every record stays complete in People.
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <TimelineView snapshot={snapshot} focusId={focusId} selectedId={selectedId} includeProposed={includeProposed} onSelect={setSelectedId} onFocus={focus} />
        </div>
        <div className="xl:sticky xl:top-4 xl:self-start">
          <PersonDossier snapshot={snapshot} personId={selectedId} focusId={focusId} onSelect={setSelectedId} onFocus={focus} />
        </div>
      </div>
    </div>
  );
}
