"use client";

import { MediaShelf } from "@/components/vault/MediaShelf";
import { GedcomImportCard } from "./GedcomImportCard";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import { useEffect, useState, type ReactNode } from "react";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardList, FileUp, FolderSync, Images, PencilLine, ScrollText, Sparkles } from "lucide-react";
import { HelpToggle, PROVENANCE_ORIGINS, type ProvenanceOrigin } from "@/components/design";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  CaptureImportPreviewResponseSchema,
  classifyCaptureImportMergeResponse,
  getCaptureImportErrorMessage,
  type CaptureImportPreviewResponse,
} from "@/features/capture/importContract";
import {
  getAcceptedCaptureImportMergeRecovery,
  getCaptureImportReviewState,
  type CaptureImportTone,
} from "@/features/capture/importModel";

type RecentImport = import("@/convex/dashboard").DashboardSummary["recentImports"][number];

type BackendStatus = {
  tone: "ready" | "degraded";
  state: "ready" | "missing" | "stale" | "error";
  title: string;
  description: string;
};

const VAULT_CONTENTS = [
  {
    icon: ScrollText,
    title: "Evidence sources",
    text: "Source lists, expanded source details, citations, indexed facts, and record links.",
  },
  {
    icon: Images,
    title: "Memories",
    text: "Photos, scans, and uploaded memories linked back to people and places.",
  },
  {
    icon: FolderSync,
    title: "Merge history",
    text: "Each import run records warnings, merge status, page types, and any saved artifact paths.",
  },
];

const laneLink = "inline-flex min-h-11 items-center gap-2 text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary";

/** One intake path on the archival strip: step figure, origin glyph, display title, then its controls. */
function IntakeLane({ step, origin, id, title, description, children }: { step: number; origin: ProvenanceOrigin; id: string; title: string; description: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="min-w-0 border-t border-border-subtle py-5 first:border-t-0 lg:border-t-0 lg:px-6 lg:py-6 lg:first:pl-0 lg:last:pr-0">
      <IntakeHeading step={step} origin={origin} id={`${id}-heading`} title={title} />
      <p className="mt-2 text-sm leading-6 text-pencil">{description}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function IntakeHeading({ step, origin, id, title }: { step: number; origin: ProvenanceOrigin; id: string; title: string }) {
  return (
    <h3 id={id} className="flex items-baseline gap-2 font-display text-xl font-semibold text-ink">
      <span className="figure text-base text-pencil" aria-hidden="true">{step}</span>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 self-center text-primary">
        <path d={PROVENANCE_ORIGINS[origin].path} />
      </svg>
      <span className="min-w-0">{title}</span>
    </h3>
  );
}

export default function ImportsPage() {
  const [recentImports, setRecentImports] = useState<RecentImport[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importJson, setImportJson] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [backendStatus, setBackendStatus] = useState<BackendStatus | null>(null);
  const [lastImportWarnings, setLastImportWarnings] = useState<string[]>([]);
  const [previewResult, setPreviewResult] = useState<CaptureImportPreviewResponse | null>(null);
  const [previewPayload, setPreviewPayload] = useState<unknown | null>(null);

  async function loadRecentImports() {
    try {
      const response = await fetch("/api/convex/stats");
      const payload = await response.json();
      if (response.ok && payload?.success) {
        setRecentImports(payload.recentImports || []);
        setBackendStatus({
          tone: payload.backendState === "ready" ? "ready" : "degraded",
          state: payload.backendState || "ready",
          title: payload.backendTitle || "Ready to import",
          description:
            payload.backendDescription ||
            "What you import appears in People, Places and Research.",
        });
      } else {
        setRecentImports([]);
        setBackendStatus({
          tone: "degraded",
          state: payload?.backendState || "error",
          title: "We can’t reach your workspace right now",
          description:
            payload?.details || "Please try again in a few minutes. Wait until this clears before importing.",
        });
      }
    } catch {
      setRecentImports([]);
      setBackendStatus({
        tone: "degraded",
        state: "error",
        title: "We can’t reach your workspace right now",
        description:
          "Check your connection and try again in a few minutes. Wait until this clears before importing.",
      });
    }
  }

  useEffect(() => {
    loadRecentImports();
  }, []);

  // Keep the inline problem in view: on a phone it sits below the paste box.
  useEffect(() => {
    if (importError) document.getElementById("capture-import-error")?.scrollIntoView({ block: "nearest" });
  }, [importError]);

  function parseImportJson() {
    if (!importJson.trim()) {
      // Shown beside the paste box, where the person is looking, rather than as a corner toast.
      setImportError("Paste a FamilySearch capture package into the box above first, then choose Review package.");
      return null;
    }

    try {
      return JSON.parse(importJson);
    } catch {
      setImportError("Invalid JSON format");
      toast.error("Invalid JSON format");
      return null;
    }
  }

  async function handlePreview() {
    const parsed = parseImportJson();
    if (!parsed) return;

    setImporting(true);
    setImportError(null);
    setPreviewResult(null);
    setPreviewPayload(null);

    try {
      const response = await fetch("/api/import?preview=true", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(parsed),
      });
      const payload = await response.json();

      if (!response.ok) {
        const message = getCaptureImportErrorMessage(payload, "Import preview failed");
        setImportError(message);
        toast.error(message);
        return;
      }

      const parsedResponse = CaptureImportPreviewResponseSchema.safeParse(payload);
      if (!parsedResponse.success) {
        const message = "Import preview returned an unexpected response";
        setImportError(message);
        toast.error(message);
        return;
      }

      setPreviewResult(parsedResponse.data);
      setPreviewPayload(parsed);
      if (parsedResponse.data.canImport) {
        toast.success("Capture package is ready for review");
      } else {
        toast.warning("Capture package has blocking validation errors");
      }
    } catch {
      const message = "Import preview failed";
      setImportError(message);
      toast.error(message);
    } finally {
      setImporting(false);
    }
  }

  async function copyReviewReport() {
    if (!previewResult?.review) return;

    await navigator.clipboard.writeText(JSON.stringify(previewResult.review, null, 2));
    toast.success("Copied validation report");
  }

  async function handleImport() {
    if (!previewResult?.canImport || !previewPayload) {
      toast.error("Review the capture package before merging it into the vault.");
      return;
    }

    setImporting(true);
    setImportError(null);

    try {
      const response = await fetch("/api/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(previewPayload),
      });
      const outcome = await classifyCaptureImportMergeResponse(response);

      if (outcome.status === "rejected") {
        const message = getCaptureImportErrorMessage(outcome.payload, "Import failed");
        setImportError(message);
        toast.error(message);
        return;
      }

      if (outcome.status === "accepted_unverifiable") {
        const recovery = getAcceptedCaptureImportMergeRecovery();
        const message =
          "The server accepted the import, but its response could not be verified. Check Recent imports before trying again.";
        setPreviewPayload(recovery.previewPayload);
        setPreviewResult(recovery.previewResult);
        if (recovery.refreshRecentImports) await loadRecentImports();
        setImportError(message);
        toast.warning(message);
        return;
      }

      const result = outcome.data;
      setLastImportWarnings(result.warnings);
      setBackendStatus({
        tone: result.backendState === "ready" ? "ready" : "degraded",
        state: result.backendState,
        title: result.backendTitle,
        description: result.backendDescription,
      });
      toast.success(`Imported ${result.sourceCount} sources and ${result.memoryCount} memories`);
      if (result.warnings.length > 0) {
        toast.warning(`Imported with ${result.warnings.length} warning${result.warnings.length === 1 ? "" : "s"}`);
      }
      setDialogOpen(false);
      setImportJson("");
      setPreviewPayload(null);
      setPreviewResult(null);
      loadRecentImports();
    } catch {
      const message = "Import failed";
      setImportError(message);
      toast.error(message);
    } finally {
      setImporting(false);
    }
  }

  const previewDiagnostics = previewResult ? getCaptureImportReviewState(previewResult) : null;

  return (
    <div className="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-8">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl">
          <h1 className="font-display text-4xl font-semibold leading-tight text-ink sm:text-5xl">Imports</h1>
          <p className="mt-2 text-pencil">
            Bring in people, sources and memories from FamilySearch, a GEDCOM file or your own notes.
          </p>
          <p className="mt-2 text-sm text-pencil">
            Browser capture stays user-mediated. Nothing is imported automatically: you review every import before it is saved.
          </p>
        </div>
        <HelpToggle label="What belongs in the vault" title="What belongs in the vault"
          legend={VAULT_CONTENTS.map((item) => ({ mark: <item.icon className="size-4 text-annotation" />, label: `${item.title}: ${item.text}` }))}>
          <p>Each import should deepen the same research graph, not create a new silo.</p>
        </HelpToggle>
      </header>

      <MediaShelf/>
      {backendStatus && backendStatus.tone !== "ready" ? (
        <section aria-label="Import status" role="status" className="mt-6 border-l-2 border-annotation py-1 pl-4">
          <h2 className="text-sm font-semibold text-annotation">{backendStatus.title}</h2>
          <p className="mt-0.5 max-w-4xl text-sm leading-6 text-pencil">{backendStatus.description}</p>
        </section>
      ) : null}

      <section aria-labelledby="intake-heading" className="mt-8">
        <h2 id="intake-heading" className="font-display text-2xl font-semibold text-ink">Three ways in</h2>
        <div className="mt-3 grid border-y border-border-subtle lg:grid-cols-3 lg:divide-x lg:divide-border-subtle">
          <IntakeLane step={1} origin="familysearch" id="intake-capture" title="FamilySearch extension capture"
            description="The reviewed browser flow. Capture a FamilySearch person or source page with the extension, then paste the package here to check it before anything merges.">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setDialogOpen(true)} className="min-h-11">
                <FileUp className="h-4 w-4" />
                Import capture package
              </Button>
              <Button asChild variant="outline" className="min-h-11">
                <Link href="/extension">Get the extension</Link>
              </Button>
            </div>
          </IntakeLane>
          <div className="min-w-0 border-t border-border-subtle py-5 lg:border-t-0 lg:px-6 lg:py-6">
            <GedcomImportCard step={2} />
          </div>
          <IntakeLane step={3} origin="manual" id="intake-manual" title="Start by hand or hand off to your AI"
            description="Add a person yourself, or let your connected AI save what it finds. AI changes that need your judgement (living people, conflicts or unverified claims) stay pencilled in until you review them. Clear, source-backed facts about deceased ancestors can be recorded straight away, with full provenance and Undo.">
            <ul className="space-y-1 text-sm">
              <li>
                <Link href="/app/people/new?mode=single" className={laneLink}>
                  <PencilLine className="size-4 shrink-0" aria-hidden="true" />Add a person by hand
                </Link>
              </li>
              <li>
                <Link href="/ai" className={laneLink}>
                  <Sparkles className="size-4 shrink-0" aria-hidden="true" />Connect your AI for capture
                </Link>
              </li>
              <li>
                <Link href="/app/library#prompts" className={laneLink}>
                  <ScrollText className="size-4 shrink-0" aria-hidden="true" />Copy an AI playbook
                </Link>
              </li>
            </ul>
          </IntakeLane>
        </div>
      </section>

      <section aria-labelledby="recent-imports-heading" className="mt-10">
        <h2 id="recent-imports-heading" className="font-display text-2xl font-semibold text-ink">Recent imports</h2>
        {recentImports.length === 0 ? (
          <p className="mt-3 border-y border-dashed border-border py-8 text-center text-sm text-pencil">
            No capture packages imported yet.
          </p>
        ) : (
          <ol className="mt-3 divide-y divide-border-subtle border-y border-border-subtle">
            {recentImports.map((run) => {
              const diagnostics = getRecentImportDiagnostics(run);
              const DiagnosticsIcon = diagnostics.tone === "ready" ? CheckCircle2 : AlertTriangle;

              return (
                <li key={run._id} className="grid min-w-0 gap-3 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:gap-8">
                  <div className="min-w-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          href={`/app/people/${run.personRouteId || run.personFsId}`}
                          className="inline-flex min-h-11 items-center font-semibold text-ink underline-offset-4 hover:text-primary hover:underline"
                        >
                          {run.personName}
                        </Link>
                        <p className="text-sm text-pencil">{run.pageTypes.join(" + ")}</p>
                      </div>
                      <Badge variant={run.mergeStatus === "partial" ? "destructive" : "secondary"}>
                        {run.mergeStatus}
                      </Badge>
                    </div>
                    <p className="figure mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-pencil">
                      <span><span className="font-semibold text-ink">{run.counts.sources}</span> sources</span>
                      <span><span className="font-semibold text-ink">{run.counts.memories}</span> memories</span>
                      <span><span className="font-semibold text-ink">{run.counts.warnings}</span> warnings</span>
                      <span>{new Date(run.importedAt).toLocaleDateString()}</span>
                    </p>
                  </div>
                  <div className="min-w-0 space-y-3">
                    <div className={`flex flex-col gap-3 border-l-2 py-1 pl-3 text-sm sm:flex-row sm:items-start sm:justify-between ${diagnosticsRuleClasses(diagnostics.tone)}`}>
                      <div className="flex min-w-0 gap-2">
                        <DiagnosticsIcon className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="min-w-0">
                          <p className="font-semibold">{diagnostics.title}</p>
                          <p className="mt-1 leading-6 text-pencil">{diagnostics.description}</p>
                        </div>
                      </div>
                      <Button asChild size="sm" variant="outline" className="min-h-11 shrink-0">
                        <Link href={diagnostics.href}>{diagnostics.linkLabel}</Link>
                      </Button>
                    </div>
                    {run.warnings.length > 0 ? (
                      <div className="space-y-1 border-l-2 border-annotation/50 pl-3 text-sm text-annotation">
                        {run.warnings.slice(0, 2).map((warning) => (
                          <p key={warning}>{warning}</p>
                        ))}
                        {run.warnings.length > 2 ? (
                          <p className="figure text-annotation">+ {run.warnings.length - 2} more warning(s)</p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {lastImportWarnings.length > 0 ? (
        <section aria-labelledby="latest-warnings-heading" className="mt-10 border-l-2 border-annotation pl-4">
          <h2 id="latest-warnings-heading" className="font-display text-xl font-semibold text-annotation">Latest import warnings</h2>
          <p className="mt-1 text-sm text-pencil">
            These items were imported, but they still need a researcher review.
          </p>
          <div className="mt-3 flex flex-col gap-3 border-y border-border-subtle py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3">
              <ClipboardList className="mt-0.5 h-5 w-5 shrink-0 text-annotation" />
              <div>
                <p className="font-semibold text-ink">Next action: review the generated work queue</p>
                <p className="mt-1 text-sm text-pencil">
                  Import warnings create review work. Check operations before using this import for story drafting.
                </p>
              </div>
            </div>
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link href="/app/operations?sortBy=newestImport">Open operations</Link>
            </Button>
          </div>
          <ul className="divide-y divide-border-subtle text-sm text-annotation">
            {lastImportWarnings.map((warning) => (
              <li key={warning} className="py-2">{warning}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <VisualizationLaunchBar
        context="research"
        heading="Visual Evidence & Atlas"
        description="Inspect imported sources, open conflicts, and geographic event patterns in one tap."
        className="mt-10"
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[min(88vh,760px)] max-w-3xl grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0">
          <DialogHeader>
            <div className="px-6 pt-6">
              <DialogTitle className="font-display text-2xl font-semibold">Import a FamilySearch capture</DialogTitle>
              <DialogDescription className="mt-2 pr-8">
                Paste the text the FamilySearch extension copied for you. Review checks it first; nothing is saved until you choose Merge into vault.
              </DialogDescription>
            </div>
          </DialogHeader>
          <div className="min-h-0 space-y-4 overflow-y-auto px-6 pb-4">
            <ol aria-label="How to capture" className="list-decimal space-y-1 pl-5 text-sm text-pencil marker:text-ink">
              <li>Open the person&apos;s Sources page on FamilySearch.</li>
              <li>In the extension, choose <span className="font-medium text-ink">Capture Page Data</span>, then <span className="font-medium text-ink">Copy to Clipboard</span>.</li>
              <li>Paste it below and choose <span className="font-medium text-ink">Review package</span>.</li>
            </ol>
            <details className="text-sm text-pencil">
              <summary className="min-h-11 cursor-pointer py-2 font-medium text-primary">What gets saved when you merge?</summary>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li><span className="font-medium text-ink">An untouched copy of the capture</span> (the raw artifact), kept as proof of exactly what the page showed.</li>
                <li><span className="font-medium text-ink">The facts read from it</span> (structured data): the person, sources, citations and memories, added to your vault for review.</li>
              </ul>
              <p className="mt-2">Accepts the current v2 package and older single-source captures.</p>
            </details>
            <Textarea
              aria-label="Capture package"
              aria-describedby={importError ? "capture-import-error" : undefined}
              value={importJson}
              onChange={(event) => {
                setImportJson(event.target.value);
                setImportError(null);
                setPreviewResult(null);
                setPreviewPayload(null);
              }}
              placeholder='{"schemaVersion":"2.0", ...}'
              className="max-h-[42vh] min-h-[140px] resize-y sm:min-h-[220px] overflow-y-auto font-mono text-sm"
            />
            {importError ? (
              <div id="capture-import-error" role="alert" className="rounded-xl border border-destructive/50 bg-destructive-surface px-4 py-3 text-sm text-destructive">
                {importError}
              </div>
            ) : null}
            {previewResult && previewDiagnostics ? (
              <div className={`rounded-xl border px-4 py-3 text-sm ${diagnosticsClasses(previewDiagnostics.tone)}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {previewResult.personName || "Unknown person"} · {previewResult.personId || "No FamilySearch ID"}
                    </p>
                    <p className="mt-1">
                      {previewResult.pageType} capture · {previewResult.sourceCount} sources ·{" "}
                      {previewResult.memoryCount} memories
                    </p>
                  </div>
                  <Badge variant={previewDiagnostics.tone === "blocked" ? "destructive" : "secondary"}>
                    {previewDiagnostics.title}
                  </Badge>
                </div>
                <div className="mt-3 flex gap-2">
                  {previewDiagnostics.tone === "ready" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <p>{previewDiagnostics.description}</p>
                </div>
                {previewResult.review?.summary ? (
                  <p className="mt-3 font-medium">{previewResult.review.summary}</p>
                ) : null}
                {previewResult.validation.errors.length > 0 ? (
                  <div className="mt-3 space-y-1">
                    <p className="font-medium">Blocking errors</p>
                    {previewResult.validation.errors.map((error) => (
                      <p key={error}>{error}</p>
                    ))}
                  </div>
                ) : null}
                {previewResult.validation.warnings.length > 0 ? (
                  <div className="mt-3 space-y-1">
                    <p className="font-medium">Review warnings</p>
                    {previewResult.validation.warnings.map((warning) => (
                      <p key={warning}>{warning}</p>
                    ))}
                  </div>
                ) : null}
                {previewResult.review ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={copyReviewReport}
                    className="mt-3 min-h-11 bg-card/70"
                  >
                    Copy validation report
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-3 border-t border-border-subtle bg-card px-6 py-4">
            <Button onClick={handlePreview} disabled={importing} className="min-h-11">
              {importing ? "Checking..." : "Review package"}
            </Button>
            <Button
              onClick={handleImport}
              disabled={importing || !previewDiagnostics?.canMerge}
              variant="outline"
              className="min-h-11"
            >
              {importing ? "Merging..." : "Merge into vault"}
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <Link href="/app/people">
                Go to People Explorer
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function getRecentImportDiagnostics(run: RecentImport) {
  const warningCount = run.counts.warnings || run.warnings.length;
  if (run.mergeStatus === "partial" || warningCount > 0) {
    return {
      tone: "warning" as CaptureImportTone,
      title: "Review needed",
      description:
        "Warnings were preserved for research review. Check the person workspace and operations queue before treating this import as clean.",
      href: `/app/operations?q=${encodeURIComponent(run.personName || run.personFsId)}`,
      linkLabel: "Review in Operations",
    };
  }

  return {
    tone: "ready" as CaptureImportTone,
    title: "Merged cleanly",
    description: "No warnings were reported for this import. Continue from the person workspace.",
    href: `/app/people/${run.personRouteId || run.personFsId}`,
    linkLabel: "Open Workspace",
  };
}

function diagnosticsRuleClasses(tone: CaptureImportTone) {
  if (tone === "ready") return "border-evidence text-evidence";
  if (tone === "warning") return "border-annotation text-annotation";
  return "border-destructive text-destructive";
}

function diagnosticsClasses(tone: CaptureImportTone) {
  if (tone === "ready") return "border-evidence/30 bg-evidence-surface text-evidence";
  if (tone === "warning") return "border-annotation/30 bg-annotation-surface text-annotation";
  return "border-destructive/50 bg-destructive-surface text-destructive";
}
