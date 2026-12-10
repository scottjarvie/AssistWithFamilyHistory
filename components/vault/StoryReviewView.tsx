import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import type { ComponentProps } from "react";
import { TrustMark, type TrustStatus } from "@/components/design/ProvenanceMark";
import { RecordComplete as CheckCircle2, RecordWarning as CircleAlert } from "@/components/design/RecordGlyph";
import { SectionGlyph } from "@/components/design/SectionGlyph";
import { UtcDate } from "@/components/design/UtcDate";
import { SafeAnchor, SafeLink as Link } from "@/components/layout/SafeLink";
import { Prose } from "@/components/prose/Prose";
import { RecordSections, type RecordSection } from "@/components/records/RecordSections";
import { WorkspaceSection } from "@/components/records/WorkspaceSection";
import { Badge } from "@/components/ui/badge";
import { StoryEditorForm } from "@/components/vault/StoryEditorForm";
import { StoryReviewAssignmentForm } from "@/components/vault/StoryReviewAssignmentForm";
import { StoryReviewHistoryPanel } from "@/components/vault/StoryReviewHistoryPanel";
import { StoryStatusActions } from "@/components/vault/StoryStatusActions";
import {
  assessStoryPublishReadiness,
  getSecondReviewPublishError,
} from "@/lib/stories/publishSafety";
import { publicStoryPath } from "@/lib/stories/slug";

export type StoryReviewBundle = NonNullable<FunctionReturnType<typeof api.vaultReads.getStoryReview>>;

type GlyphProps = ComponentProps<"svg">;
const UserCheck = (p: GlyphProps) => <SectionGlyph kind="people" {...p} />;
const UserRound = (p: GlyphProps) => <SectionGlyph kind="relationships" {...p} />;
const MapPinned = (p: GlyphProps) => <SectionGlyph kind="places" {...p} />;
const Milestone = (p: GlyphProps) => <SectionGlyph kind="timeline" {...p} />;
const FileText = (p: GlyphProps) => <SectionGlyph kind="memories" {...p} />;

const statusTone = {
  draft: "bg-surface-2 text-foreground hover:bg-surface-2",
  review: "bg-annotation-surface text-annotation hover:bg-annotation-surface",
  published: "bg-evidence-surface text-evidence hover:bg-evidence-surface",
};

const publishGateTone = {
  blocker: "border-l-destructive",
  warning: "border-l-annotation",
  passed: "border-l-evidence",
};

const publishGateTrust: Record<"blocker" | "warning" | "passed", { status: TrustStatus; label: string }> = {
  blocker: { status: "conflict", label: "Publish blocker" },
  warning: { status: "unsourced", label: "Needs review" },
  passed: { status: "sourced", label: "Gate passed" },
};

function formatEventDate(event: { date?: { original?: string; year?: number } }) {
  return event.date?.original || event.date?.year?.toString() || "Undated";
}

function formatPackLabel(value?: string) {
  return value ? value.replace(/_/g, " ") : "untyped context";
}

function safeCount(value: number | undefined | null): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Server-rendered story record. Editorial and publication controls retain their original contracts. */
export function StoryReviewView({
  bundle,
  readonlyPreview = false,
}: {
  bundle: StoryReviewBundle;
  readonlyPreview?: boolean;
}) {
  const {
    story,
    person,
    readiness,
    evidence,
    events,
    places,
    media,
    researchChecks,
    contextCoverage,
    publishWarnings,
    historicalContext,
    relationships,
    provisionalRelatives,
    reviewHistory = [],
  } = bundle;

  const historyRows = reviewHistory.map((event) => ({
    _id: String(event._id),
    eventType: event.eventType,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    actorRole: event.actorRole,
    actorName: event.actorName,
    assignedTo: event.assignedTo,
    reviewerName: event.reviewerName,
    humanReviewNote: event.humanReviewNote,
    readinessSnapshot: event.readinessSnapshot,
    blockerCount: event.blockerCount,
    warningCount: event.warningCount,
    readinessScore: event.readinessScore,
    createdAt: event.createdAt,
  }));

  const publishReadiness = assessStoryPublishReadiness({
    story,
    person,
    readiness,
    researchChecks,
    contextCoverage,
    evidence,
    events,
    places,
    relationships,
    provisionalRelatives,
    publishWarnings,
  });

  const blockers = researchChecks.filter(
    (check) => check.status !== "complete" && check.status !== "not_applicable",
  );
  const linkedRelationships = relationships.filter((relationship) => relationship !== null);
  const attachedContextPackIds = new Set((story.contextPackIds ?? []).map((id) => String(id)));
  const attachedContextPacks = historicalContext.filter((entry) =>
    attachedContextPackIds.has(String(entry._id)),
  );
  // Provenance and "available now" are different signals. A draft saved
  // before contextPackIds tracking landed has 0 recorded packs even when
  // the person currently has typed packs available — those are not provenance.
  const hasRecordedProvenance = attachedContextPackIds.size > 0;
  const availableContextPacks = historicalContext.filter((entry) => entry.packType);
  const recordedCitations = new Set(story.citationIds.map(String));
  const recordedSets = evidence.filter((entry) =>
    entry.citations.some((citation) => recordedCitations.has(String(citation._id))),
  );
  const otherSets = evidence.length - recordedSets.length;
  const gateOrder = { blocker: 0, warning: 1, passed: 2 };
  const orderedGates = publishReadiness.checks.toSorted(
    (a, b) => gateOrder[a.severity] - gateOrder[b.severity],
  );
  const unmatchedWarnings = publishWarnings.filter(
    (warning) => !publishReadiness.checks.some((gate) => gate.key === warning.key),
  );
  const attentionCount = publishReadiness.blockers.length + publishReadiness.warnings.length;
  const passedCount = publishReadiness.checks.filter((gate) => gate.severity === "passed").length;
  const phrase = (count: number, one: string, many = one + "s") =>
    `${count} ${count === 1 ? one : many}`;
  const returned = (count: number, cap: number, label: string, many?: string) =>
    `${phrase(count, label, many)}${count >= cap ? ` (first ${cap} returned)` : ""}`;
  const humanLabel = (value: string) =>
    value.toLowerCase().replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());

  const workflowSteps = [
    { key: "draft", label: "Draft" },
    { key: "review", label: "Review" },
    { key: "published", label: "Published" },
  ] as const;

  const overallTrustStatus: TrustStatus = publishReadiness.canPublish
    ? "sourced"
    : publishReadiness.blockers.length > 0
      ? "conflict"
      : "unsourced";
  const overallTrustLabel = publishReadiness.canPublish
    ? "Publish gates clear"
    : publishReadiness.blockers.length > 0
      ? `${phrase(publishReadiness.blockers.length, "publish blocker")}`
      : `${phrase(publishReadiness.warnings.length, "publish warning")}`;

  const secondReviewError = getSecondReviewPublishError(story, bundle.reviewContentHash);
  const currentSecondReviewedAt = secondReviewError ? undefined : story.secondReviewedAt;

  const publishGateSection = (
    <WorkspaceSection
      title="Publish gate"
      description={publishReadiness.summary}
      tone={publishReadiness.canPublish ? undefined : "attention"}
    >
      <dl className="grid grid-cols-3 divide-x divide-border-subtle border-y border-border-subtle py-3 text-center text-sm">
        <div className="px-2">
          <dt className="text-xs text-muted-foreground">Score</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-foreground">
            {safeCount(publishReadiness.score)}%
          </dd>
        </div>
        <div className="px-2">
          <dt className="text-xs text-muted-foreground">Blockers</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-destructive">
            {publishReadiness.blockers.length}
          </dd>
        </div>
        <div className="px-2">
          <dt className="text-xs text-muted-foreground">Warnings</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-annotation">
            {publishReadiness.warnings.length}
          </dd>
        </div>
      </dl>

      <ul className="mt-4 divide-y divide-border-subtle border-b border-border-subtle">
        {orderedGates.map((gate) => {
          const trust = publishGateTrust[gate.severity];
          return (
            <li
              key={gate.key}
              className={`border-l-2 py-3.5 pl-4 ${publishGateTone[gate.severity]}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <TrustMark status={trust.status} label={trust.label} />
                  <p className="text-sm font-medium text-foreground">{gate.label}</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {humanLabel(gate.severity)}
                </span>
              </div>
              <p className="mt-1.5 pl-6 text-sm leading-6 text-muted-foreground">{gate.detail}</p>
              {publishWarnings
                .filter((warning) => warning.key === gate.key)
                .map((warning) => (
                  <div
                    key={`${warning.key}-${warning.status}`}
                    className="mt-2 pl-6 text-xs text-annotation"
                  >
                    <p>Warning status: {humanLabel(warning.status)}</p>
                    {warning.detail !== gate.detail ? (
                      <p className="mt-1 leading-5 text-muted-foreground">{warning.detail}</p>
                    ) : null}
                  </div>
                ))}
            </li>
          );
        })}
      </ul>
    </WorkspaceSection>
  );

  const provenanceSummarySection = (
    <WorkspaceSection
      title="Story provenance"
      description="The support packet a writer, reviewer, or publisher should inspect."
    >
      <dl className="grid grid-cols-2 divide-y divide-border-subtle border-y border-border-subtle py-3 text-sm sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-3 py-2 text-center">
          <dt className="text-xs text-muted-foreground">Sources</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-foreground">
            {safeCount(publishReadiness.provenance.evidenceGroups)}
          </dd>
        </div>
        <div className="px-3 py-2 text-center">
          <dt className="text-xs text-muted-foreground">Citations</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-foreground">
            {safeCount(publishReadiness.provenance.citations)}
          </dd>
        </div>
        <div className="px-3 py-2 text-center">
          <dt className="text-xs text-muted-foreground">Events</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-foreground">
            {safeCount(publishReadiness.provenance.events)}
          </dd>
        </div>
        <div className="px-3 py-2 text-center">
          <dt className="text-xs text-muted-foreground">
            {hasRecordedProvenance ? "Packs attached" : "Packs recorded"}
          </dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-foreground">
            {attachedContextPacks.length}
          </dd>
        </div>
      </dl>

      {publishReadiness.recommendedNextActions.length > 0 ? (
        <ul className="mt-4 divide-y divide-border-subtle border-b border-border-subtle">
          {publishReadiness.recommendedNextActions.map((action) => (
            <li key={action} className="py-2.5 text-sm leading-6 text-foreground">
              {action}
            </li>
          ))}
        </ul>
      ) : null}
    </WorkspaceSection>
  );

  const researchPackProvenanceSection = (
    <WorkspaceSection
      title="Research Pack Provenance"
      description={
        hasRecordedProvenance
          ? "Research packs the writer attached when this draft was saved."
          : "No research packs were recorded for this draft. Currently available packs are listed for reference only."
      }
    >
      {hasRecordedProvenance ? (
        <ul className="divide-y divide-border-subtle border-y border-border-subtle">
          {attachedContextPacks.map((entry) => (
            <li key={String(entry._id)} className="py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{formatPackLabel(entry.packType)}</Badge>
                {entry.templateVersion ? <Badge variant="outline">{entry.templateVersion}</Badge> : null}
                <Badge className="bg-annotation-surface text-annotation hover:bg-annotation-surface">
                  attached
                </Badge>
              </div>
              <p className="mt-2 text-sm font-medium text-foreground">{entry.title}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {entry.reviewStatus ?? "unreviewed"} · {entry.privacyLevel ?? "private"} · AI{" "}
                {entry.aiUseAllowed ? "allowed" : "blocked"}
              </p>
            </li>
          ))}
        </ul>
      ) : availableContextPacks.length === 0 ? (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No research packs were recorded for this draft, and none are currently available for this
          person.
        </p>
      ) : (
        <div className="space-y-3 border-t border-border-subtle pt-4">
          <p className="text-sm text-muted-foreground">
            No research packs were recorded for this draft (saved before pack provenance was tracked).
          </p>
          <p className="text-xs font-medium text-muted-foreground">
            Currently available for this person
          </p>
          <ul className="divide-y divide-border-subtle border-y border-dashed border-border-subtle">
            {availableContextPacks.map((entry) => (
              <li key={String(entry._id)} className="py-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{formatPackLabel(entry.packType)}</Badge>
                  {entry.templateVersion ? (
                    <Badge variant="outline">{entry.templateVersion}</Badge>
                  ) : null}
                  <Badge variant="outline">available, not attached</Badge>
                </div>
                <p className="mt-2 text-sm font-medium text-foreground">{entry.title}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {entry.reviewStatus ?? "unreviewed"} · {entry.privacyLevel ?? "private"} · AI{" "}
                  {entry.aiUseAllowed ? "allowed" : "blocked"}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-4 border-l-2 border-annotation bg-annotation-surface/60 px-3.5 py-2.5 text-xs leading-5 text-annotation">
        Research packs are background context. Person-specific claims still need source facts or citations.
      </p>
    </WorkspaceSection>
  );

  const reviewOwnerSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title={
        <span className="inline-flex items-center gap-2">
          <UserCheck className="h-5 w-5 text-annotation" />
          Review owner
        </span>
      }
      description="Assign the person responsible for clearing gates before trusted publish."
    >
      <fieldset disabled={readonlyPreview} className="min-w-0">
        <StoryReviewAssignmentForm
          storyId={String(story._id)}
          assignedReviewer={story.assignedReviewer}
          secondReviewRequired={story.secondReviewRequired}
          secondReviewer={story.secondReviewer}
          key={bundle.reviewContentHash}
          reviewContentHash={bundle.reviewContentHash}
          secondReviewedAt={currentSecondReviewedAt}
        />
      </fieldset>
      {story.secondReviewRequired ? (
        <div className="mt-4 border-l-2 border-annotation bg-annotation-surface/70 px-3.5 py-3 text-sm text-annotation">
          <p className="font-medium">Second approval is required before publishing.</p>
          <p className="mt-1 text-xs leading-5">
            {currentSecondReviewedAt
              ? "Second approval has been marked complete."
              : secondReviewError ??
                "Publishing remains blocked until second approval is marked complete."}
          </p>
        </div>
      ) : null}
    </WorkspaceSection>
  );

  const publishWarningsSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      tone="attention"
      title="Publish warnings"
      description="These gaps remain visible alongside the Publish Gate. Publishing still requires every blocking gate to clear."
    >
      {unmatchedWarnings.length === 0 ? (
        <p className="border-l-2 border-evidence bg-evidence-surface/60 px-3.5 py-2.5 text-sm text-evidence">
          No major publish warnings are currently detected.
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle border-y border-border-subtle">
          {unmatchedWarnings.map((warning) => (
            <li key={`${warning.key}-${warning.status}`} className="py-3.5">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium text-foreground">{warning.label}</p>
                <span className="shrink-0 text-xs text-annotation">
                  {humanLabel(warning.status)}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{warning.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </WorkspaceSection>
  );

  const readinessSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title="Story readiness"
      description="Current vault checks used as blockers before publishing."
    >
      <div className="flex items-end justify-between border-y border-border-subtle py-4">
        <div>
          <p className="figure text-3xl font-bold text-foreground">
            {readiness ? `${safeCount(readiness.completionPercent)}%` : "Unavailable"}
          </p>
          <p className="text-sm text-muted-foreground">research coverage</p>
        </div>
        {(readiness?.requiredMissingCount ?? 0) === 0 ? (
          <CheckCircle2 className="h-7 w-7 text-evidence" />
        ) : (
          <CircleAlert className="h-7 w-7 text-annotation" />
        )}
      </div>
      <div className="mt-4">
        {blockers.length === 0 ? (
          <p className="border-l-2 border-evidence bg-evidence-surface/60 px-3.5 py-2.5 text-sm text-evidence">
            {readiness
              ? "Required checks are satisfied. Use human review before publishing."
              : "Research coverage is unavailable without a linked person. The Publish Gate still applies."}
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle border-b border-border-subtle">
            {blockers.map((check) => (
              <li
                key={String("_id" in check ? check._id : check.checkKey)}
                className="py-3"
              >
                <p className="text-sm font-medium text-foreground">
                  {check.summary || check.checkKey.replace(/_/g, " ")}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {humanLabel(check.status)} · {humanLabel(check.applicability)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </WorkspaceSection>
  );

  const contextCoverageSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title="Context coverage"
      description="Place, era, church, building, news, and locality research tied to this story."
    >
      <dl className="grid grid-cols-2 divide-x divide-border-subtle border-y border-border-subtle py-3 text-center text-sm">
        <div className="px-3">
          <dt className="text-xs text-muted-foreground">Reports</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-foreground">
            {safeCount(contextCoverage?.count)}
          </dd>
        </div>
        <div className="px-3">
          <dt className="text-xs text-muted-foreground">Places</dt>
          <dd className="figure mt-0.5 text-lg font-semibold text-foreground">
            {safeCount(contextCoverage?.placeCountWithContext)}/
            {safeCount(contextCoverage?.relatedPlaceCount)}
          </dd>
        </div>
      </dl>
      {contextCoverage?.missingPlaces?.length ? (
        <p className="mt-4 border-l-2 border-annotation bg-annotation-surface/60 px-3.5 py-2.5 text-sm text-annotation">
          Missing context: {contextCoverage.missingPlaces.map((place) => place.name).join(", ")}
        </p>
      ) : null}
    </WorkspaceSection>
  );

  const groundingEvidenceSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title="Grounding evidence"
      description={`${evidence.length} grouped source sets linked to this person.`}
    >
      {evidence.length === 0 ? (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No source coverage is linked yet.
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle border-y border-border-subtle">
          {evidence.map((entry) => {
            const hasRecorded = entry.citations.some((citation) =>
              recordedCitations.has(String(citation._id)),
            );
            return (
              <li key={String(entry.source._id)} className="py-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrustMark
                      status={hasRecorded ? "sourced" : "unsourced"}
                      label={hasRecorded ? "Recorded citation for this draft" : "Person source"}
                    />
                    <p className="text-sm font-medium text-foreground">{entry.source.title}</p>
                  </div>
                  <Badge variant="outline">
                    {hasRecorded
                      ? "Recorded citation for this draft"
                      : entry.citations.length >= 3
                        ? "No recorded citation among the first 3 returned"
                        : "Other person source"}
                  </Badge>
                </div>
                <p className="figure mt-1 pl-6 text-xs text-muted-foreground">
                  {phrase(entry.citations.length, "citation")}
                  {entry.citations.length >= 3 ? " · first 3 returned" : ""}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </WorkspaceSection>
  );

  const relationshipsSection = (
    <WorkspaceSection
      title={
        <span className="inline-flex items-center gap-2">
          <UserRound className="h-5 w-5 text-annotation" />
          Relationships
        </span>
      }
    >
      {linkedRelationships.length === 0 ? (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No relationships linked yet.
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle border-y border-border-subtle">
          {linkedRelationships.map((relationship) => (
            <li key={String(relationship._id)} className="py-2.5 text-sm text-foreground">
              {relationship.relatedName}
            </li>
          ))}
        </ul>
      )}
    </WorkspaceSection>
  );

  const lifeEventsSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title={
        <span className="inline-flex items-center gap-2">
          <Milestone className="h-5 w-5 text-annotation" />
          Life events
        </span>
      }
    >
      {events.length === 0 ? (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No events linked yet.
        </p>
      ) : (
        <ol className="divide-y divide-border-subtle border-y border-border-subtle">
          {events.map((event) => (
            <li
              key={String(event._id)}
              className="flex items-baseline justify-between gap-3 border-l-2 border-annotation/40 py-2.5 pl-3"
            >
              <p className="text-sm font-medium capitalize text-foreground">
                {event.type.replace(/_/g, " ")}
              </p>
              <p className="figure shrink-0 text-xs text-muted-foreground">
                {formatEventDate(event)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </WorkspaceSection>
  );

  const placesSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title={
        <span className="inline-flex items-center gap-2">
          <MapPinned className="h-5 w-5 text-annotation" />
          Places
        </span>
      }
    >
      {places.length === 0 ? (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No places linked yet.
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle border-y border-border-subtle">
          {places.map((place) => (
            <li key={String(place._id)} className="py-2.5 text-sm text-foreground">
              {place.fullName || place.name}
            </li>
          ))}
        </ul>
      )}
    </WorkspaceSection>
  );

  const memoriesSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title={
        <span className="inline-flex items-center gap-2">
          <FileText className="h-5 w-5 text-annotation" />
          Memories
        </span>
      }
    >
      {media.length === 0 ? (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No memories linked yet.
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle border-y border-border-subtle">
          {media.map((item) => (
            <li key={String(item._id)} className="py-2.5 text-sm text-foreground">
              {item.title}
            </li>
          ))}
        </ul>
      )}
    </WorkspaceSection>
  );

  const historicalContextSection = (
    <WorkspaceSection
      className="border-t border-border-subtle pt-6"
      title="Historical and local context"
      description="Research reports that help turn dates and places into a grounded narrative."
    >
      {historicalContext.length === 0 ? (
        <p className="border-t border-border-subtle pt-4 text-sm text-muted-foreground">
          No contextual research reports are linked yet.
        </p>
      ) : (
        <div className="divide-y divide-border-subtle border-y border-border-subtle">
          {historicalContext.map((entry) => (
            <article key={String(entry._id)} className="py-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{formatPackLabel(entry.packType)}</Badge>
                {entry.templateVersion ? (
                  <Badge variant="outline">{entry.templateVersion}</Badge>
                ) : null}
                {attachedContextPackIds.has(String(entry._id)) ? (
                  <Badge className="bg-annotation-surface text-annotation hover:bg-annotation-surface">
                    attached
                  </Badge>
                ) : null}
              </div>
              <h3 className="mt-2.5 text-lg font-semibold text-foreground">{entry.title}</h3>
              <p className="figure mt-1 text-sm text-muted-foreground">
                {entry.topic.replace(/_/g, " ")} · {entry.timePeriod.startYear}–
                {entry.timePeriod.endYear}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {entry.reviewStatus ?? "unreviewed"} · {entry.privacyLevel ?? "private"} · AI{" "}
                {entry.aiUseAllowed ? "allowed" : "blocked"}
              </p>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                {entry.content}
              </p>
              {entry.categoryBlocks?.length ? (
                <div className="mt-4 space-y-4 border-t border-border-subtle pt-4">
                  {entry.categoryBlocks.map((block) => (
                    <div key={block.category} className="space-y-2">
                      <p className="text-xs font-semibold capitalize text-muted-foreground">
                        {block.category.replace(/_/g, " ")}
                      </p>
                      {block.summary ? (
                        <p className="text-sm leading-6 text-foreground">{block.summary}</p>
                      ) : null}
                      {block.sourcedClaims.length > 0 ? (
                        <div className="space-y-2.5 pt-1">
                          {block.sourcedClaims.map((claim) => (
                            <div
                              key={`${block.category}-${claim.text}`}
                              className="border-l-2 border-annotation/40 pl-3"
                            >
                              <p className="text-sm leading-6 text-foreground">{claim.text}</p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {claim.confidence} confidence
                                {claim.sourceRefs.length > 0
                                  ? ` · ${claim.sourceRefs.join("; ")}`
                                  : ""}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {block.synthesisNotes ? (
                        <p className="border-l-2 border-border-strong pl-3 text-sm italic leading-6 text-muted-foreground">
                          Synthesis: {block.synthesisNotes}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </WorkspaceSection>
  );

  const reviewHistorySection = (
    <WorkspaceSection
      title="Review history"
      description="Publish previews, reviewer assignments, and status changes recorded for this story."
    >
      <div className="border-t border-border-subtle pt-4">
        <StoryReviewHistoryPanel events={historyRows} />
      </div>
    </WorkspaceSection>
  );

  const sections: RecordSection[] = [
    {
      id: "draft",
      label: "Edit",
      updatedAt: story.updatedAt,
      content: (
        <WorkspaceSection
          title="Editable Markdown draft"
          description="Title, type, tags and full Markdown. The preview reflects your current edits."
        >
          <div className="border-t border-border-subtle pt-4">
            <StoryEditorForm
              story={{
                _id: String(story._id),
                title: story.title,
                content: story.content,
                type: story.type,
                tags: story.tags,
              }}
              readonlyPreview={readonlyPreview}
            />
          </div>
        </WorkspaceSection>
      ),
    },
    {
      id: "review",
      label: "Review",
      count: attentionCount,
      detail: `${phrase(publishReadiness.blockers.length, "blocker")} · ${phrase(publishReadiness.warnings.length, "warning")} · ${passedCount} passed`,
      content: (
        <div className="space-y-8">
          {publishGateSection}
          {reviewOwnerSection}
          {unmatchedWarnings.length > 0 ? publishWarningsSection : null}
          {readinessSection}
        </div>
      ),
    },
    {
      id: "sources",
      label: "Evidence",
      count: evidence.length,
      detail: `${returned(evidence.length, 8, "source set")}; current person evidence, not per-paragraph citations`,
      content: (
        <div className="space-y-8">
          {provenanceSummarySection}
          {groundingEvidenceSection}
        </div>
      ),
    },
    {
      id: "context",
      label: "Context",
      count: historicalContext.length,
      detail: `${returned(historicalContext.length, 8, "report")}; attached provenance distinguished`,
      content: (
        <div className="space-y-8">
          {researchPackProvenanceSection}
          {contextCoverageSection}
          {historicalContextSection}
        </div>
      ),
    },
    {
      id: "life",
      label: "Life",
      count: linkedRelationships.length + events.length + places.length + media.length,
      detail: `${phrase(linkedRelationships.length, "relationship")} · ${returned(events.length, 8, "event")} · ${returned(places.length, 8, "place")} · ${returned(media.length, 6, "memory", "memories")}`,
      content: (
        <div className="space-y-8">
          {relationshipsSection}
          {lifeEventsSection}
          {placesSection}
          {memoriesSection}
        </div>
      ),
    },
    {
      id: "history",
      label: "History",
      count: reviewHistory.length,
      detail: reviewHistory.length >= 12 ? "First 12 returned" : undefined,
      updatedAt:
        reviewHistory.reduce((last, event) => Math.max(last, event.createdAt || 0), 0) ||
        undefined,
      content: reviewHistorySection,
    },
  ];

  const aside = (
    <div className="min-w-0">
      <Link
        href="/app/stories"
        className="mb-2 inline-flex min-h-11 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        ← Story Studio
      </Link>

      <section className="border-t border-border-subtle pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className={statusTone[story.status]}>{humanLabel(story.status)}</Badge>
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <TrustMark status={overallTrustStatus} label={overallTrustLabel} />
            <span>{overallTrustLabel}</span>
          </span>
        </div>

        <h1 className="mt-3 break-words text-3xl font-bold leading-tight tracking-tight text-foreground">
          {story.title}
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {person
            ? `${person.displayName}${person.lifespan ? `, ${person.lifespan}` : ""}`
            : "Unlinked story"}{" "}
          · {story.type.replace(/_/g, " ")}
        </p>

        <dl className="mt-4 divide-y divide-border-subtle border-y border-border-subtle text-xs">
          <div className="py-2.5">
            <dt className="text-muted-foreground">Who wrote this</dt>
            <dd className="mt-0.5 text-sm text-foreground">
              {story.generatedBy === "human"
                ? "Person-written"
                : story.generatedBy === "ai_edited"
                  ? "AI-edited · which AI not recorded"
                  : "AI-generated · which AI not recorded"}
            </dd>
          </div>
          {story.modelUsed ? (
            <div className="py-2.5">
              <dt className="text-muted-foreground">Recorded model · not verified</dt>
              <dd className="mt-0.5 break-words text-foreground">{story.modelUsed}</dd>
            </div>
          ) : null}
          <div className="py-2.5">
            <dt className="text-muted-foreground">Updated</dt>
            <dd className="mt-0.5 text-foreground">
              <UtcDate value={story.updatedAt} withTime />
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="text-muted-foreground">Version</dt>
            <dd className="mt-0.5 text-foreground">
              Current saved story; no version number recorded
            </dd>
          </div>
          <div className="py-1">
            <dt className="sr-only">Sources and context</dt>
            <dd>
              <SafeAnchor
                href="#record-section-sources"
                className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Inspect grounding and provenance
              </SafeAnchor>
            </dd>
          </div>
        </dl>

        <fieldset disabled={readonlyPreview} className="mt-4 min-w-0">
          <legend className="sr-only">Story status actions</legend>
          <StoryStatusActions
            compact
            storyId={String(story._id)}
            publicIdentifier={story.publicSlug}
            status={story.status}
            publishReadiness={{
              canPublish: publishReadiness.canPublish,
              summary: publishReadiness.summary,
            }}
          />
        </fieldset>

        <div className="mt-4 border-t border-border-subtle pt-3">
          <h2 className="font-sans text-xs font-semibold text-muted-foreground">Connections</h2>
          <div className="mt-1 flex flex-col">
            {person ? (
              <Link
                href={`/app/people/${person.routeId}`}
                className="flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Open source person
              </Link>
            ) : null}
            {story.status === "published" ? (
              <Link
                href={publicStoryPath(story.publicSlug ?? String(story._id))}
                target="_blank"
                className="flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Public page ↗
              </Link>
            ) : null}
            <SafeAnchor
              href="#record-section-draft"
              className="flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              Edit draft
            </SafeAnchor>
          </div>
        </div>
      </section>
    </div>
  );

  const draftSources = (
    <section
      aria-label="Recorded draft sources"
      className="text-sm xl:border-l xl:border-border-subtle xl:pl-5"
    >
      <h2 className="font-sans text-sm font-semibold text-foreground">Recorded for this draft</h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Whole draft, not per paragraph
      </p>
      <dl className="mt-3 divide-y divide-border-subtle border-y border-border-subtle">
        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Recorded citations</dt>
          <dd className="figure font-medium text-foreground">{story.citationIds.length}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Recorded source facts</dt>
          <dd className="figure font-medium text-foreground">
            {story.sourceFactIds?.length ?? 0}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2 py-2">
          <dt className="text-muted-foreground">Recorded packs</dt>
          <dd className="figure font-medium text-foreground">{attachedContextPackIds.size}</dd>
        </div>
      </dl>
      {attachedContextPacks.length > 0 ? (
        <ul className="mt-3 divide-y divide-border-subtle border-b border-border-subtle">
          {attachedContextPacks.map((entry) => (
            <li key={String(entry._id)}>
              <SafeAnchor
                href="#record-section-context"
                className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
              >
                {entry.title}
              </SafeAnchor>
            </li>
          ))}
        </ul>
      ) : null}
      {attachedContextPackIds.size > attachedContextPacks.length ? (
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          {attachedContextPackIds.size - attachedContextPacks.length} recorded pack(s) are not in
          the returned context list.
        </p>
      ) : null}
      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        <SafeAnchor
          href="#record-section-sources"
          className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
        >
          Source sets without a matching returned draft citation · {otherSets}
        </SafeAnchor>
        {evidence.length >= 8 ? (
          <span className="block">Only the first 8 source sets are returned.</span>
        ) : null}
      </p>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Recorded IDs establish draft provenance; they do not resolve paragraph support or an
        unresolved claim.
      </p>
    </section>
  );

  const readinessBannerTone = publishReadiness.canPublish
    ? "border-evidence bg-evidence-surface/60"
    : publishReadiness.blockers.length > 0
      ? "border-destructive bg-destructive-surface/50"
      : "border-annotation bg-annotation-surface/60";

  const overview = (
    <div className="space-y-8">
      <section className={`border-l-2 px-4 py-3.5 ${readinessBannerTone}`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <TrustMark status={overallTrustStatus} label={overallTrustLabel} />
              <h2 className="text-xl font-semibold text-foreground">
                {publishReadiness.canPublish
                  ? "Ready for trusted publisher review"
                  : "Review before sharing"}
              </h2>
            </div>
            <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
              {publishReadiness.summary}
            </p>
            <SafeAnchor
              href="#record-section-review"
              className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              Inspect all publish gates and assignments
            </SafeAnchor>
          </div>
          <dl className="flex shrink-0 items-center gap-4 text-xs sm:pt-1">
            <div>
              <dt className="text-muted-foreground">Score</dt>
              <dd className="figure font-semibold text-foreground">
                {safeCount(publishReadiness.score)}%
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Blockers</dt>
              <dd className="figure font-semibold text-destructive">
                {publishReadiness.blockers.length}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Warnings</dt>
              <dd className="figure font-semibold text-annotation">
                {publishReadiness.warnings.length}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <div className="grid min-w-0 items-start gap-6 border-t border-border-subtle pt-6 xl:grid-cols-[minmax(0,1fr)_13rem] 2xl:grid-cols-[minmax(0,1fr)_15rem]">
        <article className="min-w-0" aria-label="Saved story reading view">
          <p className="mb-5 text-xs text-muted-foreground">
            Saved narrative · private workspace
          </p>
          <Prose markdown={story.content} variant="story" className="mx-auto max-w-[68ch]" />
          <footer className="mt-8 border-t border-border-subtle pt-4 text-sm leading-6 text-muted-foreground">
            This reading view shows the last saved draft. Inspect source sets and attached research
            packs before treating a narrative claim as established.
            <SafeAnchor
              href="#record-section-sources"
              className="ml-1 inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
            >
              Open grounding evidence
            </SafeAnchor>
          </footer>
        </article>

        <aside className="hidden min-w-0 xl:block">{draftSources}</aside>

        <details className="border-y border-border-subtle py-1 xl:hidden">
          <summary className="disclosure flex min-h-11 cursor-pointer items-center justify-between text-sm font-semibold text-foreground">
            <span>Draft sources · {phrase(story.citationIds.length, "citation")}</span>
          </summary>
          <div className="pb-4 pt-2">{draftSources}</div>
        </details>
      </div>

      <section className="border-t border-border-subtle pt-6">
        <h2 className="text-2xl font-semibold text-foreground">Story workflow</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-3 sm:gap-6">
          {workflowSteps.map((step, index) => {
            const isCurrent = story.status === step.key;
            return (
              <li
                key={step.key}
                className={`border-t pt-3 text-sm ${
                  isCurrent ? "border-t-2 border-primary" : "border-border-subtle"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="figure text-xs font-medium text-annotation">0{index + 1}</span>
                  <p className="font-semibold text-foreground">{step.label}</p>
                  {isCurrent ? <Badge variant="secondary">Current</Badge> : null}
                </div>
                <p className="mt-1.5 leading-6 text-muted-foreground">
                  {step.key === "draft"
                    ? "Writer prepares a grounded draft."
                    : step.key === "review"
                      ? "Reviewer clears evidence, privacy, and family-graph risks."
                      : "Trusted publisher confirms the public status change."}
                </p>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="border-t border-border-subtle pt-6">
        <h2 className="text-2xl font-semibold text-foreground">Review activity</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Dated assignments, previews, edits and status changes, newest first.
        </p>
        <div className="mt-4">
          <StoryReviewHistoryPanel events={historyRows} initialLimit={6} />
        </div>
      </section>
    </div>
  );

  return (
    <div className="p-4 sm:p-8">
      <RecordSections aside={aside} overview={overview} sections={sections} />
      {readonlyPreview ? (
        <p className="mt-4 text-xs text-annotation">
          Synthetic preview: saving, assignment and status mutations are disabled.
        </p>
      ) : null}
    </div>
  );
}
