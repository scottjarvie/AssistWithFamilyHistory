import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { publicStoryPath } from "@/lib/stories/slug";
import { storyExcerpt, storyPlainText, storyStats } from "@/lib/stories/excerpt";

import type {PlaceRow as Place} from "@/convex/placePages";
type Story = FunctionReturnType<typeof api.vaultReads.getStoriesIndex>["page"][number];
type Candidate = FunctionReturnType<typeof api.vaultReads.getStoryReadinessPage>["page"][number];
import type { TaskWithPerson, LogWithPerson } from "@/convex/researchPages";

// Never spread a backend document into a client collection row.
export function projectPlaceRow(p: Place) {
  return { id: String(p._id), name: p.fullName, kind: p.type, events: p.stats.events, citations: p.stats.citations, media: p.stats.media };
}
export type PlaceCollectionRow = ReturnType<typeof projectPlaceRow>;

export function projectStoryRow(s: Story) {
  const { words, citations } = storyStats(s.content), plain = storyPlainText(s.content);
  // Only a published story, which has passed publish review, sends its opening with the list.
  // A draft's text loads only when the owner asks to read it.
  const excerpt = s.status === "published" ? storyExcerpt(s.content, 320) : "";
  return {
    id: String(s._id), title: s.title, kind: s.type, status: s.status, workflow: s.storyWorkflow,
    /** A published story's opening as plain text, cut at a sentence; empty for drafts. */
    excerpt, longer: plain.length > excerpt.length, words, citations,
    person: s.person?.displayName || "Unlinked story",
    /** The person's dossier, or null for a story not linked to anyone. */
    personHref: s.person ? `/app/people/${encodeURIComponent(s.person.routeId || String(s.person._id))}` : null,
    sources: s.evidenceCount, places: s.placeCount,
    context: s.contextReportCount, ready: s.readiness?.completionPercent ?? 0, warnings: s.publishWarnings.length,
    publicHref: s.status === "published" ? publicStoryPath(s.publicSlug ?? String(s._id)) : null,
  };
}
export type StoryCollectionRow = ReturnType<typeof projectStoryRow>;

export function projectWritingCandidate(p: Candidate) {
  return { id: String(p._id), routeId: p.routeId, name: p.displayName, lifespan: p.lifespan.replace(/ to /g,"–"), workflow: p.storyWorkflow, sources: p.sourceCount, context: p.contextReportCount, ready: p.completionPercent };
}
export type WritingCandidateRow = ReturnType<typeof projectWritingCandidate>;

function personLabel(p: { name: { given: string; surname?: string }; fsId?: string; _id: unknown } | null) {
  return p ? { name: [p.name.given,p.name.surname].filter(Boolean).join(" "), href: `/app/people/${p.fsId || String(p._id)}` } : null;
}
export function projectResearchTask(t: TaskWithPerson) {
  return { id: String(t._id), title: t.title, description: t.description || t.type, kind: t.type, priority: t.priority, status: t.status, suggested: t.aiSuggested, updatedAt: t.updatedAt, person: personLabel(t.person) };
}
export type ResearchTaskRow = ReturnType<typeof projectResearchTask>;
export function projectResearchLog(e: LogWithPerson) {
  const p = e.creationProvenance;
  return { id: String(e._id), summary: e.summary, kind: e.activityType, updatedAt: e.updatedAt, person: personLabel(e.person), authorKind: p?.actorKind || null, method: p?.method || null, modelHint: e.model || null };
}
export type ResearchLogRow = ReturnType<typeof projectResearchLog>;
