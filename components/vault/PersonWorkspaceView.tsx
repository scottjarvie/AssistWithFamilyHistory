import { ConfidenceBadge } from "./ConfidenceBadge";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { SafeLink, SafeAnchor } from "@/components/layout/SafeLink";
import {RecordComplete as CheckCircle2,RecordWarning as CircleAlert,RecordMinus as CircleMinus,RecordFiles as Files} from "@/components/design/RecordGlyph";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LifeTimeline, type TimelineEvent } from "@/components/viz/LifeTimeline";
import type { api } from "@/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { DeferredDocumentsViewer, DocumentsViewer } from "@/components/DocumentsViewer";
import { ResearchChecksPanel } from "@/components/vault/ResearchChecksPanel";
import { MediaPrivacyReviewPanel } from "@/components/vault/MediaPrivacyReviewPanel";
import { ContextItemsPanel } from "@/components/vault/ContextItemsPanel";
import { PersonHeader, describeRelatives, type RelationshipRow, type Relative, type VitalSourceFact } from "@/components/vault/PersonHeader";
import { RelationshipJunctionRow } from "@/components/design";
import { PromoteRelationshipsBanner, type PromoteRelationshipActions } from "@/components/vault/PromoteRelationshipsBanner";
import { DeferredPersonStoryCards, PersonStoryCards, PersonStoryExcerpt } from "@/components/vault/PersonStoryCards";
import { storyOpening } from "@/lib/stories/excerpt";

import { FindList } from "@/components/records/FindList";
import { projectSourceRows } from "@/lib/vault/sourceSummary";
import { groupClaims } from "@/lib/vault/claimGroups";
import { eventSourceCounts, migrationPath, placeRoleGroups, type LifeEvent, type LifeFact, type LifePlace } from "@/lib/vault/lifePlaces";
type ClaimRow = { _id: string; sourceId?: string; importKey?: string; factType: string; label: string; value: string; date?: string; place?: string; confidence: "high" | "medium" | "low"; confidenceScore?: number; confidenceBasis?: string; status: string; conflictReason?: string };
import { PersonSourcesList } from "@/components/vault/PersonSourcesList";
import { RecordSections, type RecordSection } from "@/components/records/RecordSections";
import { EvidenceStream, type EvidenceStreamEntry } from "@/components/records/EvidenceStream";
import { WorkspaceSection, statusLabel } from "@/components/records/WorkspaceSection";
import { ChevronRight } from "lucide-react";
import type { DocumentRecord } from "@/components/DocumentsViewer";
export type PersonWorkspace = NonNullable<FunctionReturnType<typeof api.vaultReads.getPersonWorkspace>>;
type PersonOverview = NonNullable<FunctionReturnType<typeof api.vaultReads.getPersonOverview>>;

function latestUpdate(rows: readonly ({updatedAt?:number|string;createdAt?:number;_creationTime?:number;lastReviewedAt?:number}|null)[]) {
  const dates=rows.map(row=>{const value=row?.updatedAt ?? row?.lastReviewedAt ?? row?.createdAt ?? row?._creationTime; return typeof value === "string" ? Date.parse(value) : value || 0;}).filter(Number.isFinite);
  return dates.reduce((latest,date)=>Math.max(latest,date),0) || undefined;
}

/** Server-rendered dossier and preserved evidence/review sections. */
export function PersonWorkspaceView({workspace,personId,documents=[],documentsError=null,documentsOwner,readonlyPreview=false,relationshipActions}:{workspace:PersonWorkspace|PersonOverview;personId:string;documents?:DocumentRecord[];documentsError?:string|null;documentsOwner?:string;readonlyPreview?:boolean;
  /** Server actions for the 1-click "Accept sourced family links" bar. Omit to hide it (e.g. previews). */
  relationshipActions?:PromoteRelationshipActions}) {
  const routeId = workspace.person.routeId || personId;
  const atlasPersonId = String(workspace.person._id);
  const candidates = workspace.person.living === false && !workspace.person.livingStatusUnknown
    ? workspace.person.duplicateCandidatePids ?? []
    : [];
  const spellingVariantPeople = workspace.spellingVariantPeople ?? [];
  const validRels = workspace.relationships.filter((row): row is NonNullable<typeof row> => row !== null);
  const relatives: Relative[] = describeRelatives(atlasPersonId, validRels satisfies readonly RelationshipRow[]);
  const pendingRelatives = relatives.filter(relative => relative.role.needsReview).length;
  const parentRels = validRels.filter(
    (row) => row.type === "ParentChild" && String(row.person2) === atlasPersonId,
  );
  const hasProposedOnlyParents =
    parentRels.some((row) => row.reviewStatus === "proposed") &&
    !parentRels.some((row) => row.reviewStatus === "accepted" || row.reviewStatus === "ai_accepted");
  const hasProposedOnlyAny =
    validRels.some((row) => row.reviewStatus === "proposed") &&
    !validRels.some((row) => row.reviewStatus === "accepted" || row.reviewStatus === "ai_accepted");
  const includeProposedAtlas = hasProposedOnlyParents || hasProposedOnlyAny;
  const documentTab = "documentTab" in workspace ? workspace.documentTab : { count: documents.length, updatedAt: latestUpdate(documents) };
  const previewStories = "stories" in workspace ? workspace.stories : [];
  const storyTab = "storyTab" in workspace ? workspace.storyTab : { ids: previewStories.map(story => story._id), updatedAt: latestUpdate(previewStories) };
  const hasStoredRuns = workspace.importRuns.length > 0;
  const storyCheckLabels: Record<string, string> = {
    biography: "Biography or draft",
    timeline: "Timeline coverage",
    relationships: "Relationships",
    birth_record: "Birth evidence",
    death_record: "Death evidence",
    memories: "Memories",
    place_context: "Place context",
  };
  const storyReadinessChecks = workspace.researchChecks
    .filter((check) => Object.keys(storyCheckLabels).includes(check.checkKey))
    .map((check) => ({
      key: check.checkKey,
      label: storyCheckLabels[check.checkKey] || check.checkKey.replace(/_/g, " "),
      status: check.status,
      summary: check.summary,
    }));
  const latestStoryId = storyTab.ids[0];
  // A story's opening loads on the Overview only for people confirmed deceased; others keep it behind the Stories tab.
  const storyExcerptAllowed = workspace.person.living === false && !workspace.person.livingStatusUnknown;
  const sourceFacts = workspace.sourceFacts ?? [];
  const contextItems = workspace.contextItems ?? [];
  const media = workspace.media ?? [];
  const personName = [workspace.person.name.given, workspace.person.name.surname].filter(Boolean).join(" ");
  const countedChecks = workspace.researchChecks.filter(check => check.applicability !== "not_applicable" && check.status !== "not_applicable");
  const coverageBasis = { complete: countedChecks.filter(check => check.status === "complete").length, total: countedChecks.length };
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

  const stream: EvidenceStreamEntry[] = [
    ...workspace.importRuns.map(run => ({id:`import-${run._id}`,kind:"imports",date:run.importedAt,dateLabel:"Imported",content:<><p className="text-sm font-semibold">{run.pageTypes.join(" + ")} <Badge variant="secondary" className={run.mergeStatus === "partial" ? "bg-annotation-surface text-annotation" : ""}>{run.mergeStatus}</Badge></p>{run.warnings.length > 0 && <p className="mt-2 text-sm text-annotation">{run.warnings.length} warning(s) still need review.</p>}</>})),
    ...workspace.researchLog.map(entry => ({id:`log-${entry._id}`,kind:entry.activityType,date:entry.updatedAt,dateLabel:"Updated",authorKind:entry.creationProvenance?.actorKind||null,method:entry.creationProvenance?.method||null,modelHint:entry.model||null,content:<><p className="text-sm font-medium">{entry.summary}</p>{entry.details ? entry.details.length > 220 ? <details className="group mt-1"><summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-primary [&::-webkit-details-marker]:hidden">Full note<ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" /></summary><p className="whitespace-pre-wrap text-sm text-muted-foreground">{entry.details}</p></details> : <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{entry.details}</p> : null}</>})),
  ];
  const hasRecords = workspace.sources.length > 0 || media.length > 0;
  const importNotice = !hasStoredRuns ? <div className="border-t border-border pt-3"><h3 className="text-lg">{hasRecords ? "No FamilySearch capture runs yet" : "No imports yet"}</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">{hasRecords ? <>Imports here means FamilySearch capture runs. The {[workspace.sources.length ? plural(workspace.sources.length, "source", "sources") : "", media.length ? plural(media.length, "memory", "memories") : ""].filter(Boolean).join(" and ")} already on this record came another way, such as a family-tree file, an upload or your AI. Import a capture to add FamilySearch pages, or add a journal, letter or photo.</> : "Add a journal, letter, old photo, or other record for this person. You can also import a FamilySearch capture."}</p><SafeLink href="/app/imports" className="mt-1 inline-flex min-h-11 items-center text-sm text-primary underline">Open Imports</SafeLink></div> : null;
  const priorityRow = (action: string) => <li key={action} className="py-2 text-sm leading-6 text-foreground">{action}</li>;
  const priorities = <WorkspaceSection title="What to do next" tone={workspace.operations.nextActions.length ? "attention" : undefined}>
              {workspace.operations.nextActions.length === 0 ? (
                <div className="text-sm leading-6 text-muted-foreground">
                  <p>Every research check is complete or not needed.</p>
                  {pendingRelatives > 0 || workspace.researchTasks.length > 0 ? <p>This list covers research checks only. Still open elsewhere:</p> : null}
                  {pendingRelatives > 0 ? <SafeAnchor href="#record-section-relationships" className="inline-flex min-h-11 items-center text-annotation underline underline-offset-2">{plural(pendingRelatives, "family link", "family links")} to review</SafeAnchor> : null}
                  {pendingRelatives > 0 && workspace.researchTasks.length > 0 ? <span aria-hidden="true" className="mx-2">·</span> : null}
                  {workspace.researchTasks.length > 0 ? <SafeAnchor href="#record-section-research" className="inline-flex min-h-11 items-center text-primary underline underline-offset-2">{plural(workspace.researchTasks.length, "research task", "research tasks")}</SafeAnchor> : null}
                </div>
              ) : (
                <>
                  <ol className="divide-y divide-border border-y border-border">{workspace.operations.nextActions.slice(0, 3).map(priorityRow)}</ol>
                  {workspace.operations.nextActions.length > 3 ? (
                    <details className="group">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm text-primary [&::-webkit-details-marker]:hidden">
                        {workspace.operations.nextActions.length - 3} more
                        <ChevronRight aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                      </summary>
                      <ol start={4} className="divide-y divide-border border-y border-border">{workspace.operations.nextActions.slice(3).map(priorityRow)}</ol>
                    </details>
                  ) : null}
                  {pendingRelatives > 0 ? <p className="mt-2 text-sm text-muted-foreground">From research checks. Family links are reviewed separately: <SafeAnchor href="#record-section-relationships" className="inline-flex min-h-11 items-center text-annotation underline underline-offset-2">{plural(pendingRelatives, "link", "links")} to review</SafeAnchor></p> : null}
                </>
              )}
  </WorkspaceSection>;
  const storyReadiness = (
          <WorkspaceSection title="Story readiness">
                <p className="mb-3 max-w-2xl text-sm leading-6 text-muted-foreground">Inferred from the records attached to this person until you review the matching research checks. These are not saved stories, and attached evidence does not settle a date.</p>
                <ul className="divide-y divide-border border-y border-border">{storyReadinessChecks.map(check=><li key={check.key} className="py-3"><div className="flex items-center gap-2">{check.status==="complete"?<CheckCircle2 className="h-4 w-4 shrink-0 text-evidence"/>:check.status==="not_applicable"?<CircleMinus className="h-4 w-4 shrink-0 text-muted-foreground"/>:<CircleAlert className="h-4 w-4 shrink-0 text-annotation"/>}<p className="text-sm font-medium">{check.label}</p><span className={`ml-auto text-right text-xs ${check.status==="complete"?"text-evidence":check.status==="not_applicable"?"text-muted-foreground":"text-annotation"}`}>{statusLabel(check.status)}</span></div>{check.summary&&<p className="mt-1 pl-6 text-sm leading-6 text-muted-foreground">{check.summary}</p>}{check.key==="place_context"&&(check.status==="missing"||check.status==="needs_review")?<SafeAnchor href="#record-section-places" className="ml-6 inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2">Find place context</SafeAnchor>:null}</li>)}</ul>
                <div className="mt-4 flex flex-wrap gap-3">
                  <Button asChild className="min-h-11">
                    <SafeLink href={`/app/people/${routeId}/story-writer`}>Draft in story writer</SafeLink>
                  </Button>
                  <Button asChild variant="outline" className="min-h-11">
                    <SafeLink href="/app/stories">All stories (Story Studio)</SafeLink>
                  </Button>
                  {latestStoryId ? (
                    <Button asChild variant="outline" className="min-h-11">
                      <SafeLink href={`/app/stories/${latestStoryId}`}>Review latest saved story</SafeLink>
                    </Button>
                  ) : null}
                </div>
          </WorkspaceSection>
  );
  const contextResearch = (
          <WorkspaceSection className="mt-10" id="record-context" title="Contextual research">
                <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-2 text-sm">
                  <div className="flex items-baseline gap-2"><dd className="figure text-2xl font-semibold text-foreground">{workspace.contextCoverage.count}</dd><dt className="text-muted-foreground">{workspace.contextCoverage.count === 1 ? "context report" : "context reports"}</dt></div>
                  <div className="flex items-baseline gap-2"><dd className="figure text-2xl font-semibold text-foreground">{workspace.contextCoverage.placeCountWithContext}/{workspace.contextCoverage.relatedPlaceCount}</dd><dt className="text-muted-foreground">places covered</dt></div>
                  {workspace.contextCoverage.count > 0 ? (
                    <div className="flex items-baseline gap-2 text-xs text-muted-foreground"><dt className="sr-only">Review</dt><dd className="figure">{workspace.contextCoverage.aiEligibleCount} reviewed for AI · {workspace.contextCoverage.publishableCount} publish-ready</dd></div>
                  ) : null}
                </dl>
                  {workspace.contextCoverage.entries.length === 0 ? (
                    <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                      No reports about this person’s places and times yet. Add them from a place’s page.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border border-y border-border">{workspace.contextCoverage.entries.map((entry) => {
                      const reviewStatus = entry.reviewStatus ?? "unreviewed";
                      const privacyLevel = entry.privacyLevel ?? "private";
                      const aiAllowed = entry.aiUseAllowed === true;
                      const reviewTone =
                        reviewStatus === "reviewed" || reviewStatus === "redacted"
                          ? "border-evidence/30 bg-evidence-surface text-evidence"
                          : reviewStatus === "disputed" || reviewStatus === "rejected"
                            ? "border-destructive/50 bg-destructive-surface text-destructive"
                            : "border-annotation/30 bg-annotation-surface text-annotation";
                      const privacyTone =
                        privacyLevel === "public_source" || privacyLevel === "publish_candidate"
                          ? "border-evidence/30 bg-evidence-surface text-evidence"
                          : privacyLevel === "private"
                            ? "border-border bg-muted text-foreground"
                            : "border-border bg-muted text-foreground";
                      return (
                        <li key={String(entry._id)} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
                          <div className="min-w-0">
                            <p className="font-medium text-foreground">{entry.title}</p>
                            <p className="figure mt-1 text-sm text-muted-foreground">
                              {statusLabel(entry.topic)} · {entry.timePeriod.startYear}–{entry.timePeriod.endYear}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant="outline" className={reviewTone}>{statusLabel(reviewStatus)}</Badge>
                            <Badge variant="outline" className={privacyTone}>{statusLabel(privacyLevel)}</Badge>
                            <Badge variant="outline" className={aiAllowed ? "border-evidence/30 bg-evidence-surface text-evidence" : "border-border bg-muted text-muted-foreground"}>
                              AI {aiAllowed ? "allowed" : "blocked"}
                            </Badge>
                          </div>
                        </li>
                      );
                    })}</ul>
                  )}
          </WorkspaceSection>
  );
  const lifeEvents = workspace.timeline as LifeEvent[];
  const lifePath = migrationPath(lifeEvents);
  const placeGroups = placeRoleGroups(lifeEvents, workspace.places as LifePlace[]);
  const placeTotal = new Set(placeGroups.flatMap(group => group.places.map(place => place.key))).size;
  const placeRow = (place: (typeof placeGroups)[number]["places"][number], role?: string) => place.placeId ? <SafeLink href={`/app/places/${place.placeId}`} className="group flex min-h-11 items-center gap-3 py-2">
      <span className="min-w-0 flex-1 font-medium text-foreground group-hover:underline">{place.label}</span>
      {role ? <span className="shrink-0 text-xs text-muted-foreground">{role}</span> : null}
      {place.years.length ? <span className="figure shrink-0 text-xs text-muted-foreground">{place.years.join(", ")}</span> : null}
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </SafeLink> : <div className="flex min-h-11 items-center gap-3 py-2">
      <span className="min-w-0 flex-1 text-foreground">{place.label}</span>
      {role ? <span className="shrink-0 text-xs text-muted-foreground">{role}</span> : null}
      {place.years.length ? <span className="figure shrink-0 text-xs text-muted-foreground">{place.years.join(", ")}</span> : null}
      <span title="Written on the record but not linked to a place record yet" className="shrink-0 rounded-full border border-dashed border-pencil px-2 py-0.5 text-[11px] text-muted-foreground">Not linked</span>
    </div>;
  const firstConflict = sourceFacts.findIndex(fact => fact.status === "conflict");
  const sections:RecordSection[] = [{id:"sources",label:"Sources",count:workspace.sources.length,hint:"Records you import or upload for this person",updatedAt:latestUpdate(workspace.sources.map(row=>row.source)),content:<div className="min-w-0">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
            {workspace.sources.length > 0 && (
              <VisualizationLaunchBar
                context="source"
                personId={atlasPersonId}
                sourceId={String(workspace.sources[0].source._id)}
                includeProposed={includeProposedAtlas}
              />
            )}
            {(workspace.sources as Array<{
              source: { _id: string; title: string; type: string; url?: string };
              citations: Array<{ page?: string; extractedText?: string; editedText?: string }>;
            }>).length === 0 ? (
              <EmptyWorkspaceState
                title="No sources attached yet"
                description="Import a FamilySearch capture package to populate source evidence, citations, and outbound record links."
                actionHref="/app/imports"
                actionLabel="Import a capture package"
              />
            ) : (
              <PersonSourcesList rows={projectSourceRows(workspace.sources as unknown as Parameters<typeof projectSourceRows>[0], sourceFacts as unknown as Parameters<typeof projectSourceRows>[1], workspace.person)} atlasPersonId={atlasPersonId} includeProposed={includeProposedAtlas} />
            )}
          </div>
        </div>},
{id:"claims",label:"Claims",count:sourceFacts.length,hint:workspace.sources.length?"Facts read from these sources, once reviewed":"Facts read from indexed records",detail:firstConflict>=0?`${sourceFacts.filter(fact=>fact.status==="conflict").length} in conflict`:undefined,updatedAt:latestUpdate(sourceFacts),content:<div className="">
          <WorkspaceSection title="Claims from sources">
            <p className="mb-3 max-w-2xl text-sm leading-6 text-muted-foreground">Indexed facts from this person&apos;s attached sources, grouped by life event. Matching claims from different sources fold into one line. Conflicts counts claims marked as disagreeing with another source; open research questions live under Research. The context pack counts cited statements more broadly, so its number can differ.</p>
            {sourceFacts.length === 0 ? (
              <EmptyWorkspaceState
                title="No source-backed claims yet"
                description={workspace.sources.length ? `${plural(workspace.sources.length, "source is", "sources are")} attached, but their indexed fields have not been turned into claims yet. Ask your AI to review the sources, or open one in Evidence X-Ray.` : "Importing a source with indexed fields (a census, a birth or death record) adds claims here for review."}
                actionHref="/app/imports"
                actionLabel="Import a capture package"
              />
            ) : (
              <div className="space-y-6">
                {groupClaims(sourceFacts as unknown as ClaimRow[]).map((group, groupIndex, groups) => (
                  <section key={group.id} aria-labelledby={`claims-${group.id}`} className="scroll-mt-20">
                    {group.types.map(type => <span key={type} id={`record-source-facts-${type}`} className="block scroll-mt-20" aria-hidden="true"/>)}
                    {group.id === groups.find(item => item.id === "family" || item.id === "other")?.id ? [...new Set(groups.filter(item => item.id === "family" || item.id === "other").flatMap(item => item.claims.map(claim => claim.factType)))].map(type => <span key={type} id={`record-source-facts-${type}`} className="block scroll-mt-20" aria-hidden="true"/>) : null}
                    {groupIndex === (groups.some(item => item.explicitConflict) ? groups.findIndex(item => item.explicitConflict) : groups.findIndex(item => item.conflict)) ? <span id="record-claims-conflicts" className="block scroll-mt-20" aria-hidden="true"/> : null}
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border pb-1.5">
                      <h3 id={`claims-${group.id}`} className="font-sans text-base font-semibold text-foreground">{group.label}</h3>
                      <p className="figure flex items-center gap-2 text-xs text-muted-foreground">{plural(group.claims.length, "claim", "claims")} · {plural(group.sourceCount, "source", "sources")}{group.conflict ? <span className="inline-flex items-center gap-1 rounded-full bg-annotation-surface px-2 py-0.5 font-medium text-annotation"><CircleAlert aria-hidden="true" className="size-3.5"/>Sources disagree</span> : null}</p>
                    </div>
                    <ul className="divide-y divide-border-subtle">
                      {group.assertions.map(assertion => (
                        <li key={assertion.key} className="py-1">
                          <details className="group/claim">
                            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm text-foreground"><span className="font-medium">{assertion.label}</span>{assertion.date || assertion.place ? <span className="text-muted-foreground"> · </span> : null}{[assertion.date, assertion.place].filter(Boolean).join(" · ")}</span>
                                {assertion.value && (assertion.date || assertion.place ? assertion.value !== personName : true) ? <span className="block text-sm text-muted-foreground">{assertion.value}</span> : null}
                              </span>
                              <span className={`figure inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${assertion.conflict ? "bg-annotation-surface text-annotation" : !assertion.rejected && assertion.sourceCount > 1 ? "bg-evidence-surface text-evidence" : "border border-border text-muted-foreground"}`}>{assertion.conflict ? "In conflict" : assertion.rejected ? "Rejected" : assertion.sourceCount > 1 ? `${assertion.sourceCount} sources agree` : "1 source"}</span>
                              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open/claim:rotate-90 motion-reduce:transition-none" />
                            </summary>
                            <ul className="mt-1 space-y-2 border-l border-border pl-3">
                              {assertion.claims.map(fact => (
                                <li key={fact._id} className="text-sm">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <ConfidenceBadge confidence={fact.confidence} confidenceScore={fact.confidenceScore} confidenceBasis={fact.confidenceBasis}/>
                                    <Badge variant={fact.status === "conflict" ? "destructive" : "secondary"}>{fact.status === "ai_accepted" ? "Accepted by AI" : fact.importKey?.startsWith("mcp:") && fact.status !== "accepted" ? `AI proposal · ${fact.status.replace(/_/g, " ")}` : statusLabel(fact.status)}</Badge>
                                    <span className="text-xs text-muted-foreground">{statusLabel(fact.factType)}</span>
                                  </div>
                                  <p className="mt-1 text-xs text-muted-foreground">As recorded: <span className="text-foreground">{[`${fact.label}: ${fact.value}`, fact.date, fact.place].filter(Boolean).join(" · ")}</span></p>
                                  {fact.conflictReason ? <p className="mt-1 text-xs text-annotation">{fact.conflictReason}</p> : null}
                                </li>
                              ))}
                            </ul>
                          </details>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </WorkspaceSection>
        </div>},
{id:"timeline",label:"Timeline",count:workspace.timeline.length,hint:"Dated events from sources and memories",updatedAt:latestUpdate(workspace.timeline),content:<div className="">
          <WorkspaceSection title="Timeline">
              {(workspace.timeline as TimelineEvent[]).length === 0 ? (
                <EmptyWorkspaceState
                  title="No timeline events yet"
                  description="Imported sources usually create timeline moments automatically. If this stays empty, review the sources and place mentions for missing event clues."
                />
              ) : (
                <><p className="mb-4 max-w-2xl text-sm leading-6 text-muted-foreground">Undated events show a dash and a grey dot instead of a year, and they do not count toward gaps. When 15 years or more pass between two dated events, the timeline marks a research gap there.</p><LifeTimeline events={workspace.timeline as TimelineEvent[]} birth={workspace.person.birth?.date} sourceCounts={eventSourceCounts(workspace.timeline as LifeEvent[], sourceFacts as unknown as LifeFact[])} /></>
              )}
          </WorkspaceSection>
        </div>},
{id:"relationships",label:"Relationships",hint:"Parents, spouses and children named in records",count:workspace.relationships.length + spellingVariantPeople.length,detail:`${workspace.provisionalRelatives.length} provisional ${workspace.provisionalRelatives.length===1?"relative":"relatives"} kept separately`,updatedAt:latestUpdate(workspace.relationships),content:<div className="">
          <WorkspaceSection title="Family">
            {relationshipActions && !readonlyPreview ? <div className="mb-4"><PromoteRelationshipsBanner personId={routeId} pendingCount={pendingRelatives} actions={relationshipActions}/></div> : null}
            {validRels.length === 0 ? (
              <EmptyWorkspaceState
                title="No relationships discovered yet"
                description="Related people are inferred from indexed fields in imported sources. Marriage, census, and church records usually populate this area first."
              />
            ) : (
              <FindList noun="relative" rows={relatives.map((relative) => ({ key: relative.id, text: `${relative.name} ${relative.fsId ?? ""}`, content: (
                <RelationshipJunctionRow
                  name={relative.name}
                  href={relative.href}
                  fsId={relative.fsId}
                  roleLabel={relative.role.label}
                  needsReview={relative.role.needsReview}
                  reviewStatus={relative.reviewStatus}
                  rejected={relative.rejected}
                  evidenceFacts={relative.evidenceFacts}
                />
              ) }))} />
            )}
          </WorkspaceSection>
          {spellingVariantPeople.length > 0 ? (
            <WorkspaceSection className="mt-8" title="Linked spelling variants">
              <ul className="divide-y divide-border">
                {spellingVariantPeople.map(person => (
                  <li key={person.id}>
                    <SafeLink href={`/app/people/${encodeURIComponent(person.routeId)}`} className="inline-flex min-h-11 items-center text-sm text-primary hover:underline">{person.name}</SafeLink>
                  </li>
                ))}
              </ul>
            </WorkspaceSection>
          ) : null}
          {workspace.provisionalRelatives.length > 0 ? (
            <WorkspaceSection className="mt-8" title="Names still to confirm">
              <FindList noun="name" rows={workspace.provisionalRelatives.map((relative: { _id: string; displayName: string; relationshipHint?: string; evidenceCount: number }) => ({ key: relative._id, text: `${relative.displayName} ${relative.relationshipHint ?? ""}`, content: (
                <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 py-2">
                  <p className="min-w-0 font-medium text-foreground">{relative.displayName}</p>
                  <p className="text-xs text-muted-foreground">
                    {relative.relationshipHint || "Relationship not labeled"} · <span className="figure">{relative.evidenceCount}</span> {relative.evidenceCount === 1 ? "record" : "records"}
                  </p>
                </div>
              ) }))} />
            </WorkspaceSection>
          ) : null}
        </div>},
{id:"places",label:"Places",count:placeTotal,detail:placeTotal?`${workspace.places.length} linked to place records`:undefined,hint:"Birth, marriage and burial places linked to a place record",updatedAt:latestUpdate(workspace.places),content:<div className="">
            {lifePath.length > 1 ? <div className="mb-5">
              <h3 className="font-sans text-sm font-semibold text-foreground">Life path</h3>
              <ol aria-label="Places in life order" className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm">
                {lifePath.map((stop, index) => <li key={`${stop.place}-${stop.year}`} className="inline-flex items-center gap-1.5">
                  {index > 0 ? <span aria-hidden="true" className="text-muted-foreground">→</span> : null}
                  <span className="inline-flex items-baseline gap-1.5 rounded-full border border-border bg-card px-2.5 py-1"><span className="text-foreground">{stop.place}</span><span className="figure text-xs text-muted-foreground">{stop.year}</span></span>
                </li>)}
              </ol>
            </div> : null}
            {placeGroups.length === 0 ? (
              <EmptyWorkspaceState
                title="No linked places yet"
                description="This tab lists place records linked to this person. Birthplaces and other places shown in the sidebar are text from the record until a source or memory mention links them to a place record. Open Places to find or review a place, then link it from a source."
                actionHref="/app/places"
                actionLabel="Open Places"
              />
            ) : (
              <div className="space-y-5">
                {/* Past eight places, one "Find a place" list (FindList's threshold) with each row's role; otherwise grouped by role. */}
                {placeGroups.reduce((total, group) => total + group.places.length, 0) > 8 ? <FindList noun="place" rows={placeGroups.flatMap(group => group.places.map(place => ({ key: `${group.id}-${place.key}`, text: `${place.label} ${place.names.join(" ")} ${group.label} ${place.years.join(" ")}`, content: placeRow(place, group.label) })))} /> : placeGroups.map(group => <section key={group.id} aria-labelledby={`places-${group.id}`}>
                  <h3 id={`places-${group.id}`} className="border-b border-border pb-1.5 font-sans text-sm font-semibold text-foreground">{group.label}</h3>
                  <ul className="divide-y divide-border-subtle">
                    {group.places.map(place => <li key={place.key}>{placeRow(place)}</li>)}
                  </ul>
                </section>)}
                {!(workspace.places as unknown[]).length ? <p className="text-sm text-muted-foreground">None of these places is linked to a place record yet. <SafeLink href="/app/places" className="text-primary underline underline-offset-2">Open Places</SafeLink> to find one and link it.</p> : null}
              </div>
            )}
        </div>},
{id:"memories",label:"Memories",count:media.length,hint:"Photos, letters, journals and recordings",updatedAt:latestUpdate(media),content:<div className="space-y-4">
          {/* The panel always renders, because its upload control is how a
              person puts a scan into the vault at all — including the first
              one, when there is nothing here to import against yet. */}
          <fieldset className="min-w-0" disabled={readonlyPreview}>{readonlyPreview && <p className="mb-2 text-xs text-annotation">Synthetic preview: upload and review mutations are disabled.</p>}<MediaPrivacyReviewPanel person={personName} media={media} personId={String(workspace.person._id)} /></fieldset>
          {media.length === 0 ? (
            <EmptyWorkspaceState
              title="No memories imported yet"
              description="Upload a scan, photo, or recording above, or import a FamilySearch memories capture to enrich this person for later story writing."
              actionHref="/app/imports"
              actionLabel="Import memories"
            />
          ) : null}
        </div>},
{id:"documents",label:"Documents",hint:"Certificates, Bible pages or scans you upload",count:documentsError?null:documentTab.count,updatedAt:documentTab.updatedAt,content:<div className="">
          <WorkspaceSection title={<span className="flex items-center gap-2"><Files className="h-5 w-5 text-muted-foreground" />Documents</span>}>
            <div className="space-y-4">
              <p className="max-w-2xl text-sm leading-6 text-muted-foreground">The Documents count is generated documents for this person (a Person Sheet or Complete Source Transcription). Memory files can also appear here; the Memories tab counts those.</p>
              {!hasStoredRuns ? <p className="max-w-2xl text-xs leading-5 text-muted-foreground">The raw evidence document needs a stored FamilySearch capture run. Without one it offers the context pack and story writer instead.</p> : null}
              <div className="flex flex-wrap gap-3">
                <Button asChild variant="outline" className="min-h-11">
                  <SafeLink href={`/app/people/${personId}/raw`}>Raw evidence document</SafeLink>
                </Button>
                <Button asChild variant="outline" className="min-h-11">
                  <SafeLink href={`/app/people/${personId}/contextualized`}>Contextualized dossier</SafeLink>
                </Button>
              </div>
              {documentsOwner && documentTab.count > 0
                ? <DeferredDocumentsViewer media={media} person={personName} key={`${documentsOwner}:${routeId}`} personId={routeId} owner={documentsOwner} />
                : <DocumentsViewer media={media} person={personName} documents={documents} error={documentsError} />}
            </div>
          </WorkspaceSection>
        </div>},
{id:"stories",label:"Stories",count:storyTab.ids.length,hint:"Drafts from the story writer",updatedAt:storyTab.updatedAt,content:<div className="">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
            <WorkspaceSection title="Story writer" action={<Button asChild className="min-h-11"><SafeLink href={`/app/people/${routeId}/story-writer`}>Open story writer</SafeLink></Button>}>
              <span className="sr-only">Stories for this person</span>
            </WorkspaceSection>
            {storyTab.ids.length === 0 ? (
              <p className="text-sm leading-6 text-muted-foreground">
                No saved story outputs yet. Start from the story writer or export a context pack to another AI tool.
              </p>
            ) : documentsOwner ? (
              <DeferredPersonStoryCards key={`${storyTab.updatedAt}:${storyTab.ids.join(",")}`} personId={workspace.person._id} storyIds={storyTab.ids} owner={documentsOwner} />
            ) : <PersonStoryCards stories={previewStories.map(({ _id, title, type, status, content, publicSlug }) => ({ _id, title, type, status, content, publicSlug }))} />}
            {storyReadiness}
          </div>
        </div>},
{id:"research",label:"Research",hint:"Open questions and follow-up tasks",count:workspace.researchTasks.length + contextItems.length,detail:`${workspace.researchTasks.length} ${workspace.researchTasks.length===1?"task":"tasks"} · ${contextItems.length} ${contextItems.length===1?"context item":"context items"} · ${workspace.researchChecks.filter(check=>check.status==="missing"||check.status==="needs_review").length} checks need attention`,updatedAt:latestUpdate([...workspace.researchTasks,...contextItems]),content:<div className="">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <WorkspaceSection title="Research tasks">
                {workspace.researchTasks.length === 0 ? (
                  <EmptyWorkspaceState
                    title="No research tasks yet"
                    description="Imports and AI analysis will start creating follow-up tasks here as the vault spots unresolved questions and story opportunities."
                  />
                ) : (
                  <ul className="divide-y divide-border border-y border-border">{workspace.researchTasks.map((task) => (
                    <li key={String(task._id)} className="py-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="font-medium text-foreground">{task.title}</p>
                        <Badge variant="secondary">{statusLabel(task.priority)}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">{task.description || task.type}</p>
                    </li>
                  ))}</ul>
                )}
            </WorkspaceSection>

            <div className="self-start border-t border-border pt-3"><h2 className="text-2xl">Research log</h2><SafeAnchor href="#record-stream-research" className="mt-1 inline-flex min-h-11 items-center text-sm text-primary underline">Open research log and import stream</SafeAnchor></div>
          </div>

          <WorkspaceSection className="mt-10" title="Research checks">
              <fieldset className="min-w-0" disabled={readonlyPreview}>{readonlyPreview && <p className="mb-2 text-xs text-annotation">Synthetic preview: research mutations are disabled.</p>}<ResearchChecksPanel
                personIdentifier={workspace.person.routeId}
                checks={workspace.researchChecks}
              /></fieldset>
          </WorkspaceSection>

          {contextResearch}

          <div className="mt-10">
            <div>{readonlyPreview && <p className="mb-2 text-xs text-annotation">Synthetic preview: drafts can be typed; context mutations are disabled.</p>}<ContextItemsPanel media={media} person={personName} personIdentifier={routeId} contextItems={contextItems} readonlyPreview={readonlyPreview}/></div>
          </div>
        </div>}];
  return <div className="min-w-0 p-4 [overflow-wrap:anywhere] sm:p-8"><RecordSections aliases={[{fragment:"record-context",section:"research"},{fragment:"record-source-facts",section:"claims",prefix:true},{fragment:"record-claims",section:"claims",prefix:true},{fragment:"record-story",section:"stories",prefix:true}]} aside={<PersonHeader coverageBasis={coverageBasis} showHistory={!readonlyPreview} includeProposedAtlas={includeProposedAtlas} person={workspace.person} stats={workspace.stats} operations={workspace.operations} researchTaskCount={workspace.researchTasks.length} sourceFacts={sourceFacts satisfies readonly VitalSourceFact[]} sources={workspace.sources} relatives={relatives} routeId={routeId}/>} sections={sections} overview={<div className="space-y-10">
    {candidates.length > 0 ? (
      <WorkspaceSection title="Duplicate candidates">
        <ul aria-label="Candidate FamilySearch IDs" className="flex flex-wrap gap-2">
          {candidates.map(({ fsId, note }) => <li key={fsId}><Badge variant="outline" className="font-mono" title={note}>{fsId}</Badge></li>)}
        </ul>
      </WorkspaceSection>
    ) : null}
    {storyExcerptAllowed && (storyTab.ids.length || previewStories.length) ? <PersonStoryExcerpt key={`${storyTab.updatedAt}:${latestStoryId}`} personId={workspace.person._id} storyId={latestStoryId} owner={documentsOwner} preview={documentsOwner || !previewStories[0] ? undefined : storyOpening(previewStories[0])} /> : null}
    {priorities}{importNotice}<EvidenceStream entries={stream} preview={3} description={null}/>
          <details className="group border-y border-border">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              More tools
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            </summary>
            <ul className="pb-2">
              {[
                ...(hasStoredRuns ? [
                  { href: `/app/people/${routeId}/raw`, label: "Generate raw evidence" },
                  { href: `/app/people/${routeId}/contextualized`, label: "Open dossier" },
                  { href: `/app/people/${routeId}/ai`, label: "Run AI analysis" },
                ] : []),
                { href: `/app/people/${routeId}/story-writer`, label: "Open story writer" },
                { href: `/api/people/${routeId}/context-pack?format=markdown`, label: "Download context pack (Markdown)" },
              ].map((action) => <li key={action.label}><SafeAnchor href={action.href} className="flex min-h-11 items-center text-sm text-primary hover:underline">{action.label}</SafeAnchor></li>)}
            </ul>
            {!hasStoredRuns ? <p className="pb-3 text-sm text-muted-foreground">Raw evidence, the dossier and AI analysis open up after a FamilySearch import.</p> : null}
          </details>
        </div>}/></div>;
}

function EmptyWorkspaceState({
  title,
  description,
  actionHref,
  actionLabel,
}: {
  title: string;
  description: string;
  actionHref?: string;
  actionLabel?: string;
}) {
  return (
    <div className="border-t border-border pt-3">
        <p className="font-medium text-foreground">{title}</p>
        <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">{description}</p>
        {actionHref && actionLabel ? (
          <Button asChild variant="outline" className="mt-4 min-h-11">
            <SafeLink href={actionHref}>{actionLabel}</SafeLink>
          </Button>
        ) : null}
    </div>
  );
}
