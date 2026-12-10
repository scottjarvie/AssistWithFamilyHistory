"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, Copy, Loader2, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { TrustMark } from "@/components/design/ProvenanceMark";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getAiPrivacyDisclosure } from "@/lib/ai/privacy";
import {
  STORY_WRITER_MODES,
  STORY_WRITER_SYSTEM_PROMPT,
  buildStoryWriterPrompt,
  getStoryTitle,
  type StoryWriterMode,
} from "@/lib/ai/storyWriter";
import { ContextPackResponseSchema, type ContextPackResponse } from "@/lib/context/contextPackResponse";

type LocalSettings = {
  openRouterApiKey?: string;
  selectedModel?: string;
};

const SETTINGS_KEY = "telltheirstories-settings";
const MODE_ORDER: StoryWriterMode[] = ["short_story", "narrative_draft", "research_gap_notes"];

export function StoryWriterStudio({ personId }: { personId: string }) {
  const [contextPack, setContextPack] = useState<ContextPackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<StoryWriterMode>("short_story");
  const [draft, setDraft] = useState("");
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lastModelUsed, setLastModelUsed] = useState<string>("manual");
  const [savedStoryId, setSavedStoryId] = useState<string | null>(null);

  useEffect(() => {
    async function loadContextPack() {
      try {
        setError(null);
        const response = await fetch(`/api/people/${personId}/context-pack`);
        const payload = await response.json();

        if (!response.ok || !payload?.success) {
          throw new Error(payload?.error || "Failed to load context pack");
        }

        // GEN-94: validate the response against the shared contract so any
        // server/client drift throws here instead of silently producing an
        // undefined privacy gate downstream.
        setContextPack(ContextPackResponseSchema.parse(payload));
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Failed to load context pack");
      } finally {
        setLoading(false);
      }
    }

    loadContextPack();
  }, [personId]);

  function getSettings(): LocalSettings {
    if (typeof window === "undefined") return {};

    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return {};

    try {
      return JSON.parse(raw) as LocalSettings;
    } catch {
      return {};
    }
  }

  async function handleCopyPrompt() {
    if (!contextPack) return;

    const prompt = buildStoryWriterPrompt(mode, contextPack.structured.person.displayName);
    const fullPrompt = `${STORY_WRITER_SYSTEM_PROMPT}\n\n${prompt}\n\nCONTEXT PACK:\n${contextPack.markdown}`;

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(fullPrompt);
      toast.success("Story Writer prompt copied");
    } catch {
      toast.error("Clipboard unavailable. Select and copy the generated prompt manually from a supported browser.");
    }
  }

  async function handleGenerate() {
    if (!contextPack) return;

    const settings = getSettings();
    if (!settings.openRouterApiKey) {
      toast.error("Add an OpenRouter API key in Settings or use Copy Prompt for manual generation.");
      return;
    }
    if (contextPack.structured.person.living) {
      toast.error("Story Writer will not send living-person context to OpenRouter.");
      return;
    }
    if ((contextPack.structured.storyClaimReadiness?.mediaNeedingPrivacyReview?.length ?? 0) > 0) {
      toast.error("Review media privacy and AI-use permissions before sending this context to OpenRouter.");
      return;
    }

    setGenerating(true);
    try {
      const prompt = buildStoryWriterPrompt(mode, contextPack.structured.person.displayName);
      const response = await fetch("/api/process", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt,
          data: contextPack.markdown,
          apiKey: settings.openRouterApiKey,
          model: settings.selectedModel,
          systemPrompt: STORY_WRITER_SYSTEM_PROMPT,
          privacyAcknowledged: true,
          redactionMode: "original_reviewed",
        }),
      });
      const payload = await response.json();

      if (!response.ok || !payload?.content) {
        throw new Error(payload?.error || "Failed to generate story draft");
      }

      setDraft(payload.content);
      setSavedStoryId(null);
      setLastModelUsed(settings.selectedModel || "manual");
      toast.success(`Generated ${STORY_WRITER_MODES[mode].outputLabel}`);
    } catch (generationError) {
      toast.error(generationError instanceof Error ? generationError.message : "Story generation failed");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSave() {
    if (!contextPack || !draft.trim()) {
      toast.error("Generate or paste a draft before saving.");
      return;
    }

    setSaving(true);
    try {
      const promptUsed = buildStoryWriterPrompt(mode, contextPack.structured.person.displayName);
      const response = await fetch(`/api/people/${personId}/stories`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          mode,
          title: getStoryTitle(contextPack.structured.person.displayName, mode),
          content: draft,
          promptUsed,
          modelUsed: lastModelUsed,
          generatedBy: lastModelUsed === "manual" ? "human" : "ai",
          contextPackIds: contextPack.structured.historicalContext?.map((entry) => entry._id) ?? [],
        }),
      });
      const payload = await response.json();

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || "Failed to save story draft");
      }

      setSavedStoryId(payload.storyId);
      toast.success("Story draft saved to Story Studio");
    } catch (saveError) {
      toast.error(saveError instanceof Error ? saveError.message : "Failed to save story draft");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[320px] items-center justify-center" role="status" aria-live="polite">
        <Loader2 className="h-6 w-6 animate-spin text-annotation" aria-hidden="true" />
        <span className="sr-only">Loading Story Writer…</span>
      </div>
    );
  }

  if (error || !contextPack) {
    return (
      <section className="border-l-2 border-destructive bg-destructive-surface/50 px-5 py-4" role="alert">
        <h2 className="text-xl font-semibold text-foreground">Story Writer unavailable</h2>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
          {error || "Could not load the person context pack."}
        </p>
      </section>
    );
  }

  const personName = contextPack.structured.person.displayName;
  const researchPackCount = contextPack.structured.historicalContext?.length ?? 0;
  const researchPackLabels =
    contextPack.structured.historicalContext
      ?.map((entry) => entry.title)
      .slice(0, 3)
      .join("; ") || "None";
  const privacyWarnings = [
    contextPack.structured.person.living
      ? "This person is marked living. Use manual review; in-app AI generation is blocked."
      : null,
    (contextPack.structured.storyClaimReadiness?.unresolvedProvisionalRelatives ?? 0) > 0
      ? "Unresolved provisional relatives are present. Keep relationship claims tentative."
      : null,
    (contextPack.structured.storyClaimReadiness?.unresolvedImportWarnings?.length ?? 0) > 0
      ? "Import warnings are present. Review them before treating the context pack as clean."
      : null,
    (contextPack.structured.storyClaimReadiness?.mediaNeedingPrivacyReview?.length ?? 0) > 0
      ? "Media or memory items still need privacy, rights, or AI-use review. In-app AI generation is blocked."
      : null,
  ].filter((warning): warning is string => Boolean(warning));

  return (
    <div className="space-y-8">
      <header className="border-b border-border-subtle pb-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <Link
              href={`/app/people/${personId}`}
              className="mb-2 inline-flex min-h-11 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              ← Back to Person Workspace
            </Link>
            <h1 className="text-4xl font-bold leading-tight tracking-tight text-foreground sm:text-5xl">
              Story writer
            </h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground sm:text-base">
              Turn {personName}&apos;s context pack into a short story, a longer narrative draft, or
              research-gap notes without leaving the vault.
            </p>
          </div>

          <dl className="grid shrink-0 grid-cols-2 divide-border-subtle border-y border-border-subtle py-3 sm:grid-cols-4 sm:divide-x">
            {[
              ["Sources", contextPack.structured.stats.sources],
              ["Memories", contextPack.structured.stats.memories],
              ["Places", contextPack.structured.stats.places],
              ["Packs", researchPackCount],
            ].map(([label, value]) => (
              <div key={String(label)} className="px-4 py-1 text-center">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="figure mt-1 text-2xl font-semibold text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      <section
        aria-label="AI privacy review"
        className="border-l-2 border-annotation bg-annotation-surface/60 px-4 py-3.5"
      >
        <div className="flex items-center gap-2 text-annotation">
          <TrustMark
            status={privacyWarnings.length > 0 ? "conflict" : "unsourced"}
            label={privacyWarnings.length > 0 ? "Privacy warnings active" : "AI privacy review"}
          />
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-foreground">AI privacy review</h2>
        </div>
        <p className="mt-1.5 text-sm leading-6 text-annotation">
          {getAiPrivacyDisclosure("original_reviewed")}
        </p>
        {privacyWarnings.length > 0 ? (
          <ul className="mt-3 divide-y divide-annotation/20 border-t border-annotation/20 text-sm text-annotation">
            {privacyWarnings.map((warning) => (
              <li key={warning} className="py-2 leading-6">
                {warning}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="border-t border-border-subtle pt-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h2 className="text-xl font-semibold text-foreground">Research packs</h2>
          <p className="text-sm text-muted-foreground">
            {researchPackCount > 0
              ? researchPackLabels
              : "No reviewed AI-allowed locality or historical context packs are available for this person."}
          </p>
        </div>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
          Research packs provide background setting only. Person-specific claims still need
          source-backed facts or citations before publication.
        </p>
      </section>

      <div className="grid gap-8 border-t border-border-subtle pt-6 xl:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]">
        <section className="min-w-0 space-y-4">
          <div>
            <h2 className="text-2xl font-semibold text-foreground">Choose output</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Each mode uses the same context pack but aims at a different deliverable.
            </p>
          </div>

          <div className="divide-y divide-border-subtle border-y border-border-subtle">
            {MODE_ORDER.map((option) => {
              const selected = mode === option;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setMode(option)}
                  className={`block min-h-11 w-full border-l-2 px-4 py-3.5 text-left transition-colors ${
                    selected
                      ? "border-l-primary bg-surface-2"
                      : "border-l-transparent bg-transparent hover:bg-surface-1"
                  }`}
                >
                  <p className="font-semibold text-foreground">{STORY_WRITER_MODES[option].title}</p>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    {STORY_WRITER_MODES[option].description}
                  </p>
                </button>
              );
            })}
          </div>

          <p className="border-l-2 border-dashed border-border-strong pl-4 text-sm leading-6 text-muted-foreground">
            If you don&apos;t want to use in-app generation, copy the prompt, run it in your
            preferred AI tool, then paste the result here and save it back into the vault.
          </p>
        </section>

        <section className="min-w-0 space-y-4 xl:border-l xl:border-border-subtle xl:pl-8">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Sparkles className="h-5 w-5 text-annotation" aria-hidden="true" />
              <h2 className="text-2xl font-semibold text-foreground">
                {STORY_WRITER_MODES[mode].title}
              </h2>
            </div>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              The current draft stays editable, so you can refine an AI output or paste a manual
              result before saving.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 border-y border-border-subtle py-3">
            <Button onClick={handleGenerate} disabled={generating} className="min-h-11">
              {generating ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Generate In App
            </Button>
            <Button onClick={handleCopyPrompt} variant="outline" className="min-h-11">
              <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
              Copy Prompt
            </Button>
            <Button
              onClick={handleSave}
              variant="outline"
              disabled={saving || !draft.trim()}
              className="min-h-11"
            >
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Save Draft
            </Button>
            {savedStoryId ? (
              <Button
                asChild
                className="min-h-11 bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <Link href={`/app/stories/${savedStoryId}`}>
                  Review Saved Story
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            ) : null}
          </div>

          <Textarea
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setSavedStoryId(null);
            }}
            className="min-h-[460px] rounded-md border-border bg-card text-sm leading-7 text-foreground"
            placeholder="Generate a draft in-app or paste a manual result here."
          />
        </section>
      </div>
    </div>
  );
}
