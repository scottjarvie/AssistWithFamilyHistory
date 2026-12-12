"use client";

import { MediaGallery } from "./MediaShelf";
import { playable, type HeritageItem } from "@/lib/media/viewerControls";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type ContextItem = {
  _id: string;
  title: string;
  itemType: string;
  evidenceRole: string;
  content: string;
  sourceLabel?: string;
  privacyLevel: string;
  reviewStatus: string;
  aiUseAllowed: boolean;
};

export function ContextItemsPanel({
  personIdentifier,
  contextItems,
  readonlyPreview=false, media=[], person,
}: {
  personIdentifier: string;
  contextItems: ContextItem[];
  readonlyPreview?:boolean; media?:HeritageItem[]; person?:string;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [itemType, setItemType] = useState("research_snippet");
  const [evidenceRole, setEvidenceRole] = useState("lead_or_hint");
  const [privacyLevel, setPrivacyLevel] = useState("private");
  const [reviewStatus, setReviewStatus] = useState("unreviewed");
  const [aiUseAllowed, setAiUseAllowed] = useState(false);

  async function saveContextItem() {
    if(readonlyPreview)return;
    setSaving(true);
    try {
      const response = await fetch("/api/context-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personIdentifier,
          title,
          content,
          sourceLabel,
          sourceUrl,
          itemType,
          evidenceRole,
          privacyLevel,
          reviewStatus,
          aiUseAllowed,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(payload?.error || "Could not save context item");
        return;
      }
      setTitle("");
      setContent("");
      setSourceLabel("");
      setSourceUrl("");
      setPrivacyLevel("private");
      setReviewStatus("unreviewed");
      setAiUseAllowed(false);
      toast.success("Context item saved");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      {media.some(playable) && <details><summary className="cursor-pointer py-3 text-primary">This person’s evidence files</summary><MediaGallery items={media} person={person}/></details>}
      <Card className="border-border">
        <CardHeader>
          <CardTitle role="heading" aria-level={2}>Loose Context Intake</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Context title" />
            <Input value={sourceLabel} onChange={(event) => setSourceLabel(event.target.value)} placeholder="Source label or archive note" />
            <Input value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="Source URL, optional" className="md:col-span-2" />
          </div>

          <Textarea
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Paste a note, clue, document reference, cemetery detail, building note, or research snippet."
            className="min-h-36"
          />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <SelectField label="Type" value={itemType} options={["note", "document_ref", "research_snippet", "memory_note", "place_context", "building_context", "generated_summary", "other"]} onChange={setItemType} />
            <SelectField label="Role" value={evidenceRole} options={["raw_material", "researcher_conclusion", "generated_summary", "lead_or_hint", "background_context"]} onChange={setEvidenceRole} />
            <SelectField label="Privacy" value={privacyLevel} options={["private", "family_review", "publish_candidate", "public_source"]} onChange={setPrivacyLevel} />
            <SelectField label="Review" value={reviewStatus} options={["unreviewed", "reviewed", "disputed", "redacted", "rejected"]} onChange={setReviewStatus} />
            <label className="flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground md:pointer-fine:min-h-0">
              <input checked={aiUseAllowed} onChange={(event) => setAiUseAllowed(event.target.checked)} type="checkbox" />
              AI use
            </label>
          </div>

          <Button onClick={saveContextItem} disabled={readonlyPreview || saving || !title.trim() || !content.trim()} className="bg-primary hover:bg-primary/90">
            <Save className="h-4 w-4" />
            Save context
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {contextItems.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No loose context items yet.
            </CardContent>
          </Card>
        ) : (
          contextItems.map((item) => (
            <Card key={item._id} className="border-border">
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <CardTitle role="heading" aria-level={2} className="text-base">{item.title}</CardTitle>
                  <Badge variant={item.reviewStatus === "reviewed" ? "default" : "secondary"}>
                    {item.reviewStatus.replace(/_/g, " ")}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {item.itemType.replace(/_/g, " ")} · {item.evidenceRole.replace(/_/g, " ")} · {item.privacyLevel.replace(/_/g, " ")}
                </p>
              </CardHeader>
              <CardContent>
                <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{item.content}</p>
                {item.sourceLabel ? <p className="mt-3 text-xs text-muted-foreground">Source: {item.sourceLabel}</p> : null}
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="space-y-1 text-xs font-medium text-muted-foreground">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 md:pointer-fine:h-10 w-full rounded-md border border-edge bg-card px-3 text-base md:pointer-fine:text-sm font-normal normal-case tracking-normal text-foreground"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option.replace(/_/g, " ")}
          </option>
        ))}
      </select>
    </label>
  );
}
