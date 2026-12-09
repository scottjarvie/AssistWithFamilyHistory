"use client";

import { useCallback, useState } from "react";
import { Compass } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import type { AtlasSnapshot } from "@/lib/atlas/types";
import { AtlasEmptyState, FocusPersonPicker, PersonDossier } from "./AtlasParts";
import { atlasHref } from "./atlasViews";
import { TimelineView } from "./TimelineView";
import { resolveInitialPerson } from "./VisualAtlas";

/** The standalone Story Studio timeline: one comparative view plus a way into the full Atlas. */
export function TimelineWorkspace({ snapshot, initialPersonId }: { snapshot: AtlasSnapshot; initialPersonId: string | null }) {
  const [focusId, setFocusId] = useState<string | null>(() => resolveInitialPerson(snapshot, initialPersonId));
  const [selectedId, setSelectedId] = useState<string | null>(focusId);
  const focus = useCallback((personId: string) => {
    setFocusId(personId);
    setSelectedId(personId);
    const params = new URLSearchParams(window.location.search);
    params.set("person", personId);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${params.toString()}`);
  }, []);
  if (!snapshot.people.length || !focusId) return <AtlasEmptyState title="Timeline" />;
  return (
    <div className="grid gap-4 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-muted-foreground">Story Studio · read-only</p>
          <h1 className="font-display text-4xl font-semibold leading-tight text-foreground sm:text-5xl">Timeline</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Compare lives side by side, see the eras they lived through, and find the long stretches no source covers yet.</p>
        </div>
        <SafeLink href={atlasHref("timeline", focusId)} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-primary hover:bg-muted">
          <Compass className="size-4" aria-hidden="true" /> Open the full Visual Atlas
        </SafeLink>
      </header>
      <FocusPersonPicker snapshot={snapshot} focusId={focusId} onFocus={focus} />
      {snapshot.capped && (
        <p role="status" className="rounded-lg border border-accent/50 bg-annotation-surface px-4 py-3 text-sm text-foreground">
          This vault is larger than one read covers, so some people or events may be missing here. Every record stays complete in People.
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <TimelineView snapshot={snapshot} focusId={focusId} selectedId={selectedId} onSelect={setSelectedId} onFocus={focus} />
        </div>
        <div className="xl:sticky xl:top-4 xl:self-start">
          <PersonDossier snapshot={snapshot} personId={selectedId} focusId={focusId} onSelect={setSelectedId} onFocus={focus} />
        </div>
      </div>
    </div>
  );
}
