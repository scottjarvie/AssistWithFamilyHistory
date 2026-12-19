"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { PlaceSection, PlaceWorkspace, SectionPage, WorkspacePages } from "@/convex/placePages";
import { linkPlaceMedia, loadPlaceMentions, loadPlaceSection, unlinkPlaceMedia } from "@/app/app/places/actions";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { UtcDate } from "@/components/design/UtcDate";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { RecordSections, type RecordSection } from "@/components/records/RecordSections";
import { deceasedDateUnknownLabel } from "@/lib/vault/lifespan";
import { WorkspaceSection, statusLabel } from "@/components/records/WorkspaceSection";
import { activityAuthorLabel } from "@/lib/activity/presentation";
import { ContextReportForm } from "./ContextReportForm";
import { PlaceLocatorMap } from "./PlaceLocatorMap";

export type { PlaceWorkspace };

const FINISHED: Record<PlaceSection, string> = {
  people: "everyone linked to this place is listed above.",
  events: "every event at this place is listed above.",
  sources: "every linked source is listed above.",
  context: "every saved context entry is listed above.",
  research: "all research activity for this place is listed above.",
  media: "every accepted media link is listed above.",
};

function FirstPlaceSectionPage({
  section,
  load,
}: {
  section: PlaceSection;
  load: (section: PlaceSection) => Promise<void>;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef<{ attempt: number; promise: Promise<void> } | null>(null);

  useEffect(() => {
    let active = true;
    if (inFlight.current?.attempt !== attempt) {
      inFlight.current = { attempt, promise: load(section) };
    }
    void inFlight.current.promise.catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [attempt, load, section]);

  return failed ? (
    <button
      type="button"
      className="mt-4 inline-flex min-h-11 items-center rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted"
      onClick={() => {
        setFailed(false);
        setAttempt((previous) => previous + 1);
      }}
    >
      {`Load more ${section}`}
    </button>
  ) : (
    <p role="status" className="py-2 text-sm text-muted-foreground">
      Loading…
    </p>
  );
}

function formatPersonLifespan(person: {
  birthYear?: number; deathYear?: number; deathDate?: string; living?: boolean; livingStatusUnknown?: boolean;
}): string {
  const death = person.deathYear ?? person.deathDate;
  if (person.living === false && !person.livingStatusUnknown && !death) return deceasedDateUnknownLabel(person.birthYear);
  if (person.birthYear === undefined && !death) return "Dates unknown";
  return `${person.birthYear ?? "?"}–${death || "?"}`;
}

export function PlaceWorkspaceView({
  workspace,
  vaultOwnerId = "",
  readonlyPreview = false,
}: {
  workspace: PlaceWorkspace;
  vaultOwnerId?: string;
  readonlyPreview?: boolean;
}) {
  const router = useRouter();
  const { header } = workspace;
  const { place } = header;

  const [pages, setPages] = useState(workspace.pages);
  const [busy, setBusy] = useState<PlaceSection | null>(null);
  const [error, setError] = useState("");
  const [mentions, setMentions] = useState<Awaited<ReturnType<typeof loadPlaceMentions>> | null>(null);
  const [mentionBusy, setMentionBusy] = useState(false);
  // The context-report disclosure stays mounted (an unsaved draft survives);
  // the aside link only unfolds it, now or as soon as the Research panel mounts.
  const reportDetails = useRef<HTMLDetailsElement | null>(null);
  const reportRequested = useRef(false);
  const attachReport = useCallback((el: HTMLDetailsElement | null) => {
    reportDetails.current = el;
    if (el && reportRequested.current) {
      el.open = true;
      reportRequested.current = false;
    }
  }, []);
  const requestReport = () => {
    if (reportDetails.current) reportDetails.current.open = true;
    else reportRequested.current = true;
  };
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const loadFirst = useCallback(
    async (section: PlaceSection) => {
      const first = await loadPlaceSection({
        expectedOwner: vaultOwnerId,
        placeId: String(place._id),
        section,
        cursor: null,
      });
      if (alive.current) {
        setPages((current) => ({ ...current, [section]: first }));
      }
    },
    [place._id, vaultOwnerId],
  );

  const sectionContent = (section: PlaceSection, content: ReactNode) =>
    pages[section] || readonlyPreview ? content : <FirstPlaceSectionPage section={section} load={loadFirst} />;

  const more = async (section: PlaceSection) => {
    const first = pages[section];
    if (busy || readonlyPreview || !first) return;
    setBusy(section);
    setError("");
    try {
      let current: SectionPage = first;
      const target = current.page.length + 50;
      while (!current.isDone && current.page.length < target) {
        const next = await loadPlaceSection({
          expectedOwner: vaultOwnerId,
          placeId: String(place._id),
          section,
          cursor: current.continueCursor,
        });
        current = {
          ...next,
          page: [...new Map([...current.page, ...next.page].map((row) => [row.id, row])).values()],
        };
        if (!alive.current) return;
        setPages((old) => ({ ...old, [section]: current }) as Partial<WorkspacePages>);
      }
    } catch {
      if (alive.current) {
        setError("Could not continue this section. Reload this place and try again.");
      }
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  // When the last batch arrives the button goes away; say so, so an empty
  // final batch never reads as "keep going" with nothing to press.
  const loadMoreButton = (section: PlaceSection) =>
    pages[section]?.isDone ? (
      pages[section].page.length ? (
        <p role="status" className="mt-4 text-xs text-muted-foreground">
          Finished checking: {FINISHED[section]}
        </p>
      ) : null
    ) : pages[section]?.isDone === false ? (
      <button
        type="button"
        className="mt-4 inline-flex min-h-11 items-center rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
        disabled={!!busy || readonlyPreview}
        onClick={() => more(section)}
      >
        {busy === section ? "Loading…" : `Load more ${section}`}
      </button>
    ) : null;

  const showMentions = async () => {
    setMentionBusy(true);
    try {
      const rows = await loadPlaceMentions({
        expectedOwner: vaultOwnerId,
        placeId: String(place._id),
      });
      if (alive.current) setMentions(rows);
    } catch {
      if (alive.current) setError("Could not load possible media mentions.");
    } finally {
      if (alive.current) setMentionBusy(false);
    }
  };

  const link = async (id: string) => {
    setMentionBusy(true);
    try {
      await linkPlaceMedia({
        expectedOwner: vaultOwnerId,
        placeId: String(place._id),
        mediaId: id,
      });
      if (alive.current) {
        setMentions((old) => old?.map((m) => (m.id === id ? { ...m, linked: true } : m)) ?? null);
        setError("");
        router.refresh();
      }
    } catch {
      if (alive.current) setError("Could not link this media.");
    } finally {
      if (alive.current) setMentionBusy(false);
    }
  };

  // A partial unlink leaves the accepted media card/count unchanged. Keep its
  // continuation notice mounted; refresh only after the last accepted link goes.
  const unlink = async (id: string) => {
    setMentionBusy(true);
    try {
      const result = await unlinkPlaceMedia({
        expectedOwner: vaultOwnerId,
        placeId: String(place._id),
        mediaId: id,
      });
      if (alive.current) {
        setError(
          result.linked
            ? "Some accepted connections remain. Unlink again to continue removing them."
            : "",
        );
        if (!result.linked) router.refresh();
      }
    } catch {
      if (alive.current) setError("Could not remove this media link. Reload and try again.");
    } finally {
      if (alive.current) setMentionBusy(false);
    }
  };

  const peopleRows = pages.people?.page ?? [];
  const eventRows = pages.events?.page ?? [];
  const sourceRows = pages.sources?.page ?? [];
  const contextRows = pages.context?.page ?? [];
  const researchRows = pages.research?.page ?? [];
  const mediaRows = pages.media?.page ?? [];

  const people = (
    <WorkspaceSection
      title="Linked people"
      description={`${peopleRows.length} loaded so far, not a place-wide total. Births and deaths here come first, then people named in events here.`}
    >
      {peopleRows.length > 0 ? (
        <ul className="divide-y divide-border-subtle border-t border-border-subtle">
          {peopleRows.map((p) => (
            <li key={p.id}>
              <SafeLink
                className="flex min-h-12 items-center justify-between gap-4 py-2.5 text-sm text-primary transition-colors hover:text-foreground"
                href={`/app/people/${p.routeId}`}
              >
                <span className="font-medium [overflow-wrap:anywhere]">{p.name}</span>
                <span className="figure shrink-0 text-xs text-muted-foreground">
                  {formatPersonLifespan(p)}
                </span>
              </SafeLink>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          {pages.people?.isDone
            ? "No person in your vault has a birth, death or event linked to this place yet. People may still have lived here; link their events to see them."
            : "No people in this batch yet. Load more to keep checking event participants."}
        </p>
      )}
      {loadMoreButton("people")}
    </WorkspaceSection>
  );

  const events = (
    <WorkspaceSection
      title="Events at this place"
      description={`${header.totals.events} events in this place · ${eventRows.length} loaded`}
    >
      {eventRows.length > 0 ? (
        <ol className="divide-y divide-border-subtle border-t border-border-subtle">
          {eventRows.map((e) => (
            <li key={e.id} className="py-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium text-foreground">{statusLabel(e.type)}</p>
                <p className="figure text-xs text-muted-foreground">
                  {e.date?.original || e.date?.year || "Undated"}
                </p>
              </div>
              {e.description ? (
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                  {e.description}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No events loaded for this place yet.
        </p>
      )}
      {loadMoreButton("events")}
    </WorkspaceSection>
  );

  const sources = (
    <WorkspaceSection
      title="Linked sources"
      description={`${sourceRows.length} source cards loaded, not a place-wide source total. ${header.totals.citations} citation links support this whole place. A source may appear for more than one citation link.`}
    >
      {sourceRows.length > 0 ? (
        <ul className="divide-y divide-border-subtle border-t border-border-subtle">
          {sourceRows.map((s) => (
            <li key={s.id} className="py-3.5">
              <p className="font-medium text-foreground">{s.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{statusLabel(s.type)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No linked sources loaded yet.
        </p>
      )}
      {loadMoreButton("sources")}
    </WorkspaceSection>
  );

  const context = (
    <WorkspaceSection
      title="Historical context"
      description={`${header.totals.context} saved context entries · ${contextRows.length} loaded`}
    >
      {contextRows.length > 0 ? (
        <div className="divide-y divide-border-subtle border-t border-border-subtle">
          {contextRows.map((c) => (
            <article key={c.id} className="py-4">
              <h3 className="text-lg font-semibold text-foreground">{c.title}</h3>
              <p className="figure mt-1 text-xs text-muted-foreground">
                {statusLabel(c.topic)} · {c.timePeriod.startYear}–{c.timePeriod.endYear} ·{" "}
                {c.sourcesCount} {c.sourcesCount === 1 ? "source" : "sources"}
              </p>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-foreground">
                {c.content}
              </p>
            </article>
          ))}
        </div>
      ) : (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No saved historical context entries yet.
        </p>
      )}
      {loadMoreButton("context")}
    </WorkspaceSection>
  );

  const research = (
    <div className="space-y-8">
      <WorkspaceSection
        title="Place research activity"
        description={`${header.totals.research} entries in this place · ${researchRows.length} loaded`}
      >
        {researchRows.length > 0 ? (
          <div className="divide-y divide-border-subtle border-t border-border-subtle">
            {researchRows.map((r) => (
              <article key={r.id} className="py-3.5">
                <p className="font-medium text-foreground">{r.summary}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Updated <UtcDate value={r.updatedAt} /> · {statusLabel(r.activityType)} ·{" "}
                  {activityAuthorLabel(r.creationProvenance?.actorKind ?? null)}
                </p>
                {r.model ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Self-reported model hint: {r.model}. This is not verified provenance.
                  </p>
                ) : null}
                {r.details ? (
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                    {r.details}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
        ) : (
          <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
            No place research activity recorded yet.
          </p>
        )}
        {loadMoreButton("research")}
      </WorkspaceSection>
      {/* On demand: the long form stays folded until asked for. The aside's
          "Add context report" link unfolds this same element, keeping any draft. */}
      <details
        id="place-context-report"
        className="group border-t border-border-subtle pt-4"
        ref={attachReport}
      >
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
          <span>
            <span className="block text-xl font-semibold text-foreground">Add context report</span>
            <span className="mt-0.5 block text-sm text-muted-foreground">
              Write up local history for this place, with sources, claims and story cautions.
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center rounded-md border border-border bg-card px-3 py-2 text-sm font-medium text-foreground">
            <span className="group-open:hidden">Open form</span>
            <span className="hidden group-open:inline">Hide form</span>
          </span>
        </summary>
        <div className="pt-4">
          <ContextReportForm
            placeId={String(place._id)}
            placeName={place.fullName || place.name}
            startYear={header.firstYear ?? undefined}
            endYear={header.lastYear ?? undefined}
            readonlyPreview={readonlyPreview}
          />
        </div>
      </details>
    </div>
  );

  const media = (
    <WorkspaceSection
      title={header.indexed ? "Accepted place-linked media" : "Possible media mentions"}
      description={
        header.indexed
          ? `${header.totals.media} media records with accepted explicit Connections · ${mediaRows.length} loaded. Text mentions are separate suggestions and never included in this total. Unlink rejects accepted connections between this media and place; the media itself is kept.`
          : "Legacy title/description mentions, not confirmed place links."
      }
    >
      {mediaRows.length > 0 ? (
        <ul className="divide-y divide-border-subtle border-t border-border-subtle">
          {mediaRows.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium text-foreground">{m.title}</p>
                <p className="text-xs text-muted-foreground">{statusLabel(m.type)}</p>
              </div>
              {header.indexed ? (
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center px-3 text-sm font-medium text-primary underline-offset-4 hover:underline disabled:opacity-50"
                  disabled={mentionBusy || readonlyPreview}
                  onClick={() => unlink(m.id)}
                >
                  Unlink from this place
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No place-linked media in this loaded batch.
        </p>
      )}
      {loadMoreButton("media")}

      {header.indexed ? (
        <div className="mt-6 border-t border-border-subtle pt-5">
          <h3 className="text-lg font-semibold text-foreground">Possible mentions</h3>
          <p className="my-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Up to 12 word/prefix text-index matches for this place name in media titles and
            descriptions. These are suggestions, not confirmed links or a complete mention count.
          </p>
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
            onClick={showMentions}
            disabled={mentionBusy || readonlyPreview}
          >
            {mentionBusy ? "Loading…" : "Find possible mentions"}
          </button>
          {mentions ? (
            <ul className="mt-4 divide-y divide-border-subtle border-t border-border-subtle">
              {mentions.map((m) => (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                >
                  <span className="text-foreground">{m.title}</span>
                  {m.linked ? (
                    <span className="text-xs text-muted-foreground">Already linked</span>
                  ) : (
                    <button
                      type="button"
                      disabled={mentionBusy || readonlyPreview}
                      onClick={() => link(m.id)}
                      className="inline-flex min-h-11 items-center px-3 text-sm font-medium text-primary underline-offset-4 hover:underline disabled:opacity-50"
                    >
                      Link to this place
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {mentions?.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              No possible mentions in these indexed matches.
            </p>
          ) : null}
        </div>
      ) : null}
    </WorkspaceSection>
  );

  const sections: RecordSection[] = [
    {
      id: "people",
      label: "People",
      count: pages.people?.page.length,
      countLabel: "loaded",
      detail: "Loaded people only; Load more continues the place's direct and event links",
      content: sectionContent("people", people),
    },
    {
      id: "timeline",
      label: "Events",
      count: header.totals.events,
      content: sectionContent("events", events),
    },
    {
      id: "sources",
      label: "Sources",
      count: pages.sources?.page.length,
      countLabel: "loaded",
      detail: "Loaded source cards, not a whole-place total",
      content: sectionContent("sources", sources),
    },
    {
      id: "context",
      label: "Context",
      count: header.totals.context,
      content: sectionContent("context", context),
    },
    {
      id: "research",
      label: "Research",
      count: header.totals.research,
      content: sectionContent("research", research),
    },
    {
      id: "memories",
      label: "Media",
      count: header.totals.media,
      content: sectionContent("media", media),
    },
  ];

  const yearSpanLabel =
    header.firstYear === null
      ? "No dated events"
      : header.firstYear === header.lastYear
        ? String(header.firstYear)
        : `${header.firstYear}–${header.lastYear}`;

  const aside = (
    <div className="min-w-0">
      <SafeLink
        href="/app/places"
        className="mb-2 inline-flex min-h-11 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        ← Back to Places
      </SafeLink>

      <section className="border-t border-border-subtle pt-4">
        <h1 className="break-words text-3xl font-bold leading-tight tracking-tight text-foreground">
          {place.fullName || place.name}
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{statusLabel(place.type)}</p>

        <dl className="mt-4 divide-y divide-border-subtle border-y border-border-subtle text-sm">
          <div className="py-2.5">
            <dt className="text-xs text-muted-foreground">Years in all linked events</dt>
            <dd className="figure mt-0.5 font-medium text-foreground">{yearSpanLabel}</dd>
          </div>
          <div className="py-2.5">
            <dt className="text-xs text-muted-foreground">Events / citation links / media</dt>
            <dd className="figure mt-0.5 font-medium text-foreground">
              {header.totals.events} / {header.totals.citations} / {header.totals.media}
            </dd>
          </div>
        </dl>

        <VisualizationLaunchBar
          context="place"
          variant="compact"
          placeId={String(place._id)}
          placeName={place.fullName || place.name}
        />

        <div className="mt-3 border-t border-border-subtle pt-2">
          <SafeAnchor
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
            href="#record-section-research"
            // RecordSections swallows record-link clicks in the capture phase,
            // so ask for the form on press (pointer or Enter) instead.
            onPointerDown={requestReport}
            onKeyDown={(event) => {
              if (event.key === "Enter") requestReport();
            }}
          >
            Add context report
          </SafeAnchor>
        </div>
      </section>
    </div>
  );

  const overview = (
    <div className="space-y-8">
      <PlaceLocatorMap
        place={{
          _id: String(place._id),
          name: place.name,
          fullName: place.fullName,
          type: place.type,
          latitude: place.latitude,
          longitude: place.longitude,
        }}
      />

      <WorkspaceSection
        className="border-t border-border-subtle pt-6"
        title="Place research workspace"
        description="Events, citation links, media, context and research totals cover this whole place. People and Sources badges count only loaded rows, with Load more in each section."
      >
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-y border-border-subtle py-4 sm:grid-cols-5">
          {[
            ["Events", header.totals.events],
            ["Citations", header.totals.citations],
            ["Media", header.totals.media],
            ["Context", header.totals.context],
            ["Research", header.totals.research],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="figure mt-1 text-xl font-semibold text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          Use the counted sections to explore evidence and local history. Possible media mentions
          are kept separate from accepted links.
        </p>
        {error ? (
          <p role="status" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </WorkspaceSection>
    </div>
  );

  return (
    <div className="p-4 sm:p-8">
      {error ? (
        <p role="alert" className="mb-4 border-l-2 border-destructive bg-destructive-surface/50 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <RecordSections aside={aside} overview={overview} sections={sections} />
    </div>
  );
}
