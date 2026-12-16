"use client";

import { MediaGallery } from "./vault/MediaShelf";
import { playable, type HeritageItem } from "@/lib/media/viewerControls";
import { useEffect, useState } from "react";
import { loadPersonDocuments } from "@/app/app/people/actions";
import { UtcDate } from "@/components/design/UtcDate";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FileText, Download, Copy, Check, AlertTriangle } from "lucide-react";

export interface DocumentRecord {
  _id: string;
  type: "PS" | "CST";
  title: string;
  contentMarkdown: string;
  updatedAt: string | number;
}

interface MediaProps { media?:HeritageItem[]; person?:string }
interface DocumentsViewerProps extends MediaProps {
  documents: DocumentRecord[];
  /**
   * Optional message when the documents store is unavailable (e.g. Convex not
   * configured). When set, an "unavailable" state renders instead of the list.
   */
  error?: string | null;
}

/** Mounted by the visited panel only when Documents is first opened. */
export function DeferredDocumentsViewer({ personId, owner, ...props }: MediaProps & { personId: string; owner: string }) {
  const [result, setResult] = useState<{ documents: DocumentRecord[]; error?: string }>();
  useEffect(() => {
    let current = true;
    void loadPersonDocuments(personId, owner).then(
      documents => { if (current) setResult({ documents }); },
      () => { if (current) setResult({ documents: [], error: "Failed to load documents" }); },
    );
    return () => { current = false; };
  }, [personId, owner]);

  if (!result) return <p role="status" className="text-sm text-muted-foreground">Loading documents…</p>;
  return <DocumentsViewer {...props} documents={result.documents} error={result.error} />;
}

export function DocumentsViewer({media=[],person,...props}:DocumentsViewerProps) {
  return <>{media.some(playable) && <MediaGallery items={media} person={person}/>}<DerivedDocuments {...props}/></>;
}

function DerivedDocuments({ documents, error = null }: DocumentsViewerProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDownload = (text: string, filename: string) => {
    const blob = new Blob([text], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (error) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <AlertTriangle className="w-12 h-12 text-orange-300 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">Documents Unavailable</h3>
          <p className="text-muted-foreground">{error}</p>
        </CardContent>
      </Card>
    );
  }

  if (documents.length === 0) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg font-medium text-foreground mb-2">No Documents Yet</h3>
          <p className="text-muted-foreground">
            Generate a Person Sheet (PS) or Complete Source Transcription (CST) to see them here.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Tabs defaultValue={documents[0]._id} className="w-full">
      <TabsList className="w-full justify-start">
        {documents.map((doc) => (
          <TabsTrigger key={doc._id} value={doc._id}>
            {doc.type === "PS" ? "Person Sheet" : "CST"}
          </TabsTrigger>
        ))}
      </TabsList>

      {documents.map((doc) => (
        <TabsContent key={doc._id} value={doc._id}>
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between space-y-0 pb-4">
              <div>
                <CardTitle role="heading" aria-level={2}>{doc.title}</CardTitle>
                <CardDescription>
                  Updated <UtcDate value={new Date(doc.updatedAt).getTime()}/>
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopy(doc.contentMarkdown, doc._id)}
                >
                  {copiedId === doc._id ? (
                    <Check className="w-4 h-4 mr-2" />
                  ) : (
                    <Copy className="w-4 h-4 mr-2" />
                  )}
                  {copiedId === doc._id ? "Copied" : "Copy Markdown"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleDownload(doc.contentMarkdown, `${doc.title}.md`)}
                >
                  <Download className="w-4 h-4 mr-2" />
                  Download
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {doc.type === "CST" && doc.contentMarkdown.trim().length > 0 ? (
                <div
                  data-document-facsimile=""
                  className="fh-facsimile rounded-lg p-6 text-base leading-7 whitespace-pre-wrap overflow-x-auto"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2 text-xs">
                    <span className="fh-facsimile-meta font-semibold uppercase tracking-wide">
                      Complete Source Transcription · Facsimile
                    </span>
                    <span className="fh-facsimile-meta">{doc.type}</span>
                  </div>
                  <div className="fh-facsimile-body">{doc.contentMarkdown}</div>
                </div>
              ) : (
                <div className="rounded-lg border border-border bg-card p-6 text-base leading-7 whitespace-pre-wrap overflow-x-auto text-foreground">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2 text-xs text-muted-foreground">
                    <span className="font-mono font-semibold uppercase tracking-wide">
                      {doc.type === "PS" ? "Generated Person Sheet" : "Document"}
                    </span>
                    <span className="font-mono">{doc.type}</span>
                  </div>
                  <div>{doc.contentMarkdown || "No transcription content captured."}</div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      ))}
    </Tabs>
  );
}
