"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { ChevronDown, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  LOCALITY_ERA_TEMPLATE_VERSION,
  localityEraBriefCategories,
  type ResearchPackCategory,
} from "@/lib/context/researchPacks";

const CONTEXT_TOPICS = [
  "daily_life",
  "economy",
  "religion",
  "politics",
  "migration",
  "health",
  "technology",
  "culture",
  "war",
  "disaster",
  "other",
];

// Per-claim editor row. sourceRefs is a list of source strings (a subset of
// the form-level sources) — stored as strings so they survive if the user
// edits or reorders the form-level sources list mid-session.
type ClaimRow = {
  text: string;
  sourceRefs: string[];
  confidence: "high" | "medium" | "low";
};

function emptyClaimsByCategory(): Record<ResearchPackCategory, ClaimRow[]> {
  return Object.fromEntries(
    localityEraBriefCategories.map((entry) => [entry.category, [] as ClaimRow[]])
  ) as Record<ResearchPackCategory, ClaimRow[]>;
}

function emptyStringsByCategory(): Record<ResearchPackCategory, string> {
  return Object.fromEntries(
    localityEraBriefCategories.map((entry) => [entry.category, ""])
  ) as Record<ResearchPackCategory, string>;
}

function preventRepeatedEnter(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}

export function ContextReportForm({
  placeId,
  placeName,
  startYear,
  endYear,
  readonlyPreview = false,
}: {
  placeId?: string;
  placeName?: string;
  startYear?: number;
  endYear?: number;
  readonlyPreview?: boolean;
}) {
  const router = useRouter();
  const claimControlsId = useId();
  const [title, setTitle] = useState(placeName ? `${placeName} context report` : "");
  const [topic, setTopic] = useState("daily_life");
  const [fromYear, setFromYear] = useState(String(startYear || 1850));
  const [toYear, setToYear] = useState(String(endYear || 1950));
  const [content, setContent] = useState("");
  const [sources, setSources] = useState("");
  // Safe defaults: a context report is unreviewed and private until the
  // author explicitly promotes it. This matches the upsert mutation's own
  // defaults and prevents a stub Save from instantly becoming AI-eligible.
  const [privacyLevel, setPrivacyLevel] = useState("private");
  const [reviewStatus, setReviewStatus] = useState("unreviewed");
  const [aiUseAllowed, setAiUseAllowed] = useState(false);
  const [categorySummaries, setCategorySummaries] = useState<Record<ResearchPackCategory, string>>(
    emptyStringsByCategory()
  );
  const [categorySynthesisNotes, setCategorySynthesisNotes] = useState<Record<ResearchPackCategory, string>>(
    emptyStringsByCategory()
  );
  // Per-claim rows. Each claim carries its own subset of the form-level
  // sources so different claims in the same category can cite different
  // refs (the schema supports this; v1 collapsed all claims to the same
  // form-level list).
  const [categoryClaims, setCategoryClaims] = useState<Record<ResearchPackCategory, ClaimRow[]>>(
    emptyClaimsByCategory()
  );
  const [saving, setSaving] = useState(false);

  const parsedSources = useMemo(
    () =>
      sources
        .split("\n")
        .map((source) => source.trim())
        .filter(Boolean),
    [sources]
  );

  function addClaim(category: ResearchPackCategory) {
    setCategoryClaims((current) => ({
      ...current,
      // New claims default to inheriting all current form-level sources so
      // the fast path stays "type a claim, hit Save." The author can toggle
      // chips off to scope a claim to a subset.
      [category]: [...current[category], { text: "", sourceRefs: [...parsedSources], confidence: "medium" }],
    }));
  }

  function removeClaim(category: ResearchPackCategory, index: number) {
    setCategoryClaims((current) => ({
      ...current,
      [category]: current[category].filter((_, i) => i !== index),
    }));
  }

  function updateClaim(category: ResearchPackCategory, index: number, partial: Partial<ClaimRow>) {
    setCategoryClaims((current) => ({
      ...current,
      [category]: current[category].map((row, i) => (i === index ? { ...row, ...partial } : row)),
    }));
  }

  function toggleSourceRef(category: ResearchPackCategory, index: number, source: string) {
    setCategoryClaims((current) => ({
      ...current,
      [category]: current[category].map((row, i) => {
        if (i !== index) return row;
        const has = row.sourceRefs.includes(source);
        return {
          ...row,
          sourceRefs: has ? row.sourceRefs.filter((ref) => ref !== source) : [...row.sourceRefs, source],
        };
      }),
    }));
  }

  async function handleSave() {
    if (readonlyPreview) return;
    setSaving(true);
    try {
      const categoryBlocks = localityEraBriefCategories
        .map((entry) => {
          const claims = (categoryClaims[entry.category] || [])
            .map((row) => ({
              text: row.text.trim(),
              sourceRefs: row.sourceRefs.map((ref) => ref.trim()).filter(Boolean),
              confidence: row.confidence,
            }))
            .filter((row) => row.text.length > 0);
          return {
            category: entry.category,
            summary: categorySummaries[entry.category]?.trim() || "",
            sourcedClaims: claims,
            synthesisNotes: categorySynthesisNotes[entry.category]?.trim() || undefined,
          };
        })
        .filter((entry) => entry.summary || entry.synthesisNotes || entry.sourcedClaims.length > 0);
      const response = await fetch("/api/context-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          placeId,
          title,
          topic,
          startYear: fromYear,
          endYear: toYear,
          content,
          sources,
          packType: "locality_era_brief",
          templateVersion: LOCALITY_ERA_TEMPLATE_VERSION,
          privacyLevel,
          reviewStatus,
          aiUseAllowed,
          categoryBlocks,
        }),
      });
      const payload = await response.json();

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || "Unable to save context report");
      }

      toast.success("Context report saved");
      setContent("");
      setSources("");
      setCategorySummaries(emptyStringsByCategory());
      setCategorySynthesisNotes(emptyStringsByCategory());
      setCategoryClaims(emptyClaimsByCategory());
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save context report");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="@container space-y-4">
      <div className="grid gap-3 @[36rem]:grid-cols-[1fr_180px]">
        <div className="space-y-2">
          <Label htmlFor="context-title">Report title</Label>
          <Input id="context-title" value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="context-topic">Topic</Label>
          <select
            id="context-topic"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            className="h-11 md:pointer-fine:h-9 w-full rounded-md border border-edge bg-card px-3 text-base md:pointer-fine:text-sm text-foreground"
          >
            {CONTEXT_TOPICS.map((option) => (
              <option key={option} value={option}>
                {option.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="context-start">Start year</Label>
          <Input id="context-start" inputMode="numeric" value={fromYear} onChange={(event) => setFromYear(event.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="context-end">End year</Label>
          <Input id="context-end" inputMode="numeric" value={toYear} onChange={(event) => setToYear(event.target.value)} />
        </div>
      </div>

      <div className="grid gap-3 @[36rem]:grid-cols-[1fr_1fr_auto]">
        <div className="space-y-2">
          <Label htmlFor="context-privacy">Privacy</Label>
          <select
            id="context-privacy"
            value={privacyLevel}
            onChange={(event) => setPrivacyLevel(event.target.value)}
            className="h-11 md:pointer-fine:h-9 w-full rounded-md border border-edge bg-card px-3 text-base md:pointer-fine:text-sm text-foreground"
          >
            <option value="private">private</option>
            <option value="family_review">family review</option>
            <option value="publish_candidate">publish candidate</option>
            <option value="public_source">public source</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="context-review">Review</Label>
          <select
            id="context-review"
            value={reviewStatus}
            onChange={(event) => setReviewStatus(event.target.value)}
            className="h-11 md:pointer-fine:h-9 w-full rounded-md border border-edge bg-card px-3 text-base md:pointer-fine:text-sm text-foreground"
          >
            <option value="unreviewed">unreviewed</option>
            <option value="reviewed">reviewed</option>
            <option value="disputed">disputed</option>
            <option value="redacted">redacted</option>
            <option value="rejected">rejected</option>
          </select>
        </div>
        <label className="flex h-11 md:pointer-fine:h-9 items-center gap-2 self-end rounded-md border border-border px-3 text-sm text-foreground">
          <input
            type="checkbox"
            checked={aiUseAllowed}
            onChange={(event) => setAiUseAllowed(event.target.checked)}
            className="h-4 w-4 accent-primary"
          />
          AI use allowed
        </label>
      </div>

      <div className="space-y-2">
        <Label htmlFor="context-content">Research report</Label>
        <Textarea
          id="context-content"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          className="min-h-52 text-sm leading-6"
          placeholder="Paste or write the researched context about this place, era, church, building, economy, migration pattern, or local history."
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="context-sources">Sources, one per line</Label>
        <p id="context-sources-help" className="text-xs text-muted-foreground">Each line becomes a source you can tap to back a claim below.</p>
        <Textarea
          id="context-sources"
          aria-describedby="context-sources-help"
          value={sources}
          onChange={(event) => setSources(event.target.value)}
          className="min-h-24 text-sm leading-6"
          placeholder="URLs, books, archive references, reports, or notes used for this context."
        />
      </div>

      <div className="space-y-3 rounded-xl border border-border bg-muted p-4">
        <div>
          <p className="text-sm font-medium text-foreground">Locality Era Brief</p>
          <p className="mt-1 text-xs text-muted-foreground">{LOCALITY_ERA_TEMPLATE_VERSION}</p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            For each topic: a research summary on the left; on the right, optional wording or a caution Story Writer should follow; then claims, each backed by the sources above. Leave any topic blank.
          </p>
        </div>
        <div className="grid gap-3">
          {localityEraBriefCategories.map((entry, index) => {
            const claims = categoryClaims[entry.category];
            const addClaimId = `${claimControlsId}-add-claim-${entry.category}`;
            const started = Boolean(categorySummaries[entry.category].trim() || categorySynthesisNotes[entry.category].trim());
            return (
              // One topic open at a time by default; the rest fold away until needed.
              <details key={entry.category} open={index === 0 || undefined} className="group/topic border-t border-border pt-3 first:border-t-0 first:pt-0">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">{entry.label}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
                    {claims.length ? `${claims.length} ${claims.length === 1 ? "claim" : "claims"}` : started ? "Started" : "Empty"}
                    <ChevronDown aria-hidden className="size-4 transition-transform group-open/topic:rotate-180 motion-reduce:transition-none" />
                  </span>
                </summary>
                <div className="mt-3 space-y-3">
                <div className="grid gap-2 @[36rem]:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor={`context-pack-${entry.category}`}><span className="sr-only">{entry.label}: </span>Research summary</Label>
                    <Textarea
                      id={`context-pack-${entry.category}`}
                      value={categorySummaries[entry.category]}
                      onChange={(event) =>
                        setCategorySummaries((current) => ({
                          ...current,
                          [entry.category]: event.target.value,
                        }))
                      }
                      className="min-h-24 bg-card text-sm leading-6"
                      placeholder={entry.prompt}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`context-pack-${entry.category}-synthesis`}>Wording for Story Writer (optional)</Label>
                    <Textarea
                      id={`context-pack-${entry.category}-synthesis`}
                      value={categorySynthesisNotes[entry.category]}
                      onChange={(event) =>
                        setCategorySynthesisNotes((current) => ({
                          ...current,
                          [entry.category]: event.target.value,
                        }))
                      }
                      className="min-h-24 bg-card text-sm leading-6"
                      placeholder="Optional synthesis wording or caution for Story Writer."
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>Sourced claims</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      id={addClaimId}
                      onClick={() => addClaim(entry.category)}
                      onKeyDown={preventRepeatedEnter}
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" />
                      Add claim
                    </Button>
                  </div>
                  {claims.length === 0 ? (
                    <p className="rounded-md border border-dashed border-border bg-card px-3 py-3 text-xs leading-5 text-muted-foreground">
                      No claims yet. Add a claim for one specific statement, then tap the sources that support it.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {claims.map((claim, index) => (
                        <div
                          key={index}
                          className="space-y-2 rounded-md border border-border bg-card p-3"
                        >
                          <div className="flex gap-2">
                            <Textarea
                              value={claim.text}
                              onChange={(event) => updateClaim(entry.category, index, { text: event.target.value })}
                              className="min-h-16 flex-1 text-sm leading-6"
                              placeholder="The town economy was shaped by quarrying through the 1880s."
                            />
                            <div className="flex flex-col gap-2">
                              <select
                                value={claim.confidence}
                                onChange={(event) =>
                                  updateClaim(entry.category, index, {
                                    confidence: event.target.value as "high" | "medium" | "low",
                                  })
                                }
                                className="h-11 md:pointer-fine:h-9 rounded-md border border-edge bg-card px-2 text-base md:pointer-fine:text-xs text-foreground"
                                aria-label="Confidence"
                              >
                                <option value="high">high</option>
                                <option value="medium">medium</option>
                                <option value="low">low</option>
                              </select>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={(event) => {
                                  const button = event.currentTarget;
                                  const document = button.ownerDocument;
                                  // The last row's button will unmount. Earlier rows keep their indexed button.
                                  if (index === claims.length - 1 && document.activeElement === button) {
                                    document.getElementById(addClaimId)?.focus();
                                  }
                                  removeClaim(entry.category, index);
                                }}
                                onKeyDown={preventRepeatedEnter}
                                aria-label="Remove claim"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                          {parsedSources.length === 0 ? (
                            <p className="text-xs text-muted-foreground">
                              Add sources in “Sources, one per line” above, then tap the ones that support this claim.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {parsedSources.map((source) => {
                                const selected = claim.sourceRefs.includes(source);
                                return (
                                  <button
                                    key={source}
                                    type="button"
                                    onClick={() => toggleSourceRef(entry.category, index, source)}
                                    className={
                                      "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] pointer-coarse:min-h-11 " +
                                      (selected
                                        ? "border-annotation/40 bg-annotation-surface text-annotation"
                                        : "border-edge bg-card text-muted-foreground hover:bg-muted")
                                    }
                                  >
                                    {source.length > 36 ? source.slice(0, 33) + "…" : source}
                                  </button>
                                );
                              })}
                              {claim.sourceRefs
                                .filter((ref) => !parsedSources.includes(ref))
                                .map((orphan) => (
                                  <button
                                    key={`orphan-${orphan}`}
                                    type="button"
                                    onClick={() => toggleSourceRef(entry.category, index, orphan)}
                                    className="inline-flex items-center rounded-full border border-edge bg-muted px-2 py-0.5 text-[11px] text-muted-foreground line-through pointer-coarse:min-h-11"
                                    title="This source was removed from the form-level list. Click to drop it from this claim."
                                  >
                                    {orphan.length > 36 ? orphan.slice(0, 33) + "…" : orphan}
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                </div>
              </details>
            );
          })}
        </div>
      </div>

      <Button onClick={handleSave} disabled={readonlyPreview || saving || !title.trim() || !content.trim()} className="min-h-11">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save context report
      </Button>
    </div>
  );
}
