"use client";

import { useEffect, useState, use } from "react";
import { useSearchParams } from "next/navigation";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { toast } from "sonner";
import { ArrowLeft, Copy, Download, Check, FileText, AlertTriangle } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface PageProps {
  params: Promise<{ personId: string }>;
}

export default function ContextualizedPage({ params }: PageProps) {
  const { personId } = use(params);
  const searchParams = useSearchParams();
  const runId = searchParams.get("run");

  const [loading, setLoading] = useState(true);
  const [markdown, setMarkdown] = useState("");
  const [personName, setPersonName] = useState("");
  const [activeRunId, setActiveRunId] = useState<string | null>(runId);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        setError(null);
        setErrorStatus(null);
        const query = runId ? `?run=${encodeURIComponent(runId)}` : "";
        const response = await fetch(`/api/people/${personId}/contextualized${query}`);
        const payload = await response.json().catch(() => null);

        if (!response.ok) {
          setError(payload?.error || "Failed to load contextualized dossier");
          return;
        }

        if (!payload?.success) {
          setError(payload?.error || "Contextualized dossier not found");
          setErrorStatus(payload?.status || null);
          setPersonName(payload?.personName || personId);
          setActiveRunId(payload?.runId || runId);
          return;
        }

        setMarkdown(payload.markdown || "");
        setPersonName(payload.personName || personId);
        setActiveRunId(payload.runId || runId);
      } catch (fetchError) {
        setError(fetchError instanceof Error ? fetchError.message : "Failed to load dossier");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [personId, runId]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    const fileName = `${(personName || personId).replace(/\s+/g, "-")}-contextualized.md`;
    const blob = new Blob([markdown], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    toast.success("Downloaded contextualized dossier");
  };

  if (loading) {
    return <div className="p-8 text-center text-muted-foreground">Loading contextualized dossier...</div>;
  }

  if (error) {
    return (
      <div className="p-4 sm:p-8">
        <Card className="border-annotation/30 bg-annotation-surface">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-annotation">
              <AlertTriangle className="w-5 h-5" />
              Dossier Not Available
            </CardTitle>
            <CardDescription className="text-annotation">{error}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {errorStatus === "vault_only" ? (
              <>
                <Button asChild>
                  <Link href={`/api/people/${personId}/context-pack?format=markdown`}>
                    Download Context Pack
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href={`/app/people/${personId}/story-writer`}>Open Story Writer</Link>
                </Button>
              </>
            ) : (
              <Button asChild>
                <Link href={`/app/people/${personId}/ai${runId ? `?run=${runId}` : ""}`}>
                  Generate in AI Analysis
                </Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href={`/app/people/${personId}`}>Back to person workspace</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-8">
      <Link
        href={`/app/people/${personId}`}
        className="mb-2 inline-flex min-h-11 items-center gap-1 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to {personName}
      </Link>

      <div className="mb-6 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground">
            <FileText className="w-6 h-6 text-annotation" />
            Contextualized Dossier
          </h1>
          <p className="mt-1 text-muted-foreground">
            Run: <span className="font-mono">{activeRunId}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={handleCopy}>
            {copied ? <Check className="w-4 h-4 mr-2" /> : <Copy className="w-4 h-4 mr-2" />}
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button onClick={handleDownload}>
            <Download className="w-4 h-4 mr-2" />
            Download .md
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-6">
          <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-foreground">
            {markdown}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
