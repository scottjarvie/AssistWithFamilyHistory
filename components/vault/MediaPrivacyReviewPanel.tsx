"use client";

import { ConfidenceBadge } from "./ConfidenceBadge";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ShieldCheck, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { mediaCardPreview } from "@/lib/media/cardPreview";
import {
  MEDIA_UPLOAD_ACCEPT_ATTRIBUTE, mediaUploadError,
} from "@/lib/media/uploadContract";

import { HeritageMediaViewer } from "./HeritageMediaViewer";
import { playable, type HeritageItem } from "@/lib/media/viewerControls";

type MediaItem = HeritageItem & {
  familySearchUrl?: string;
  privacyLevel?: "private" | "family_review" | "publish_candidate" | "public_source";
  reviewStatus?: "unreviewed" | "reviewed" | "redacted" | "rejected" | "ai_accepted";
  confidenceScore?: number;
  confidenceBasis?: string;
  rightsStatus?: "unknown" | "owned" | "permitted" | "public_domain" | "restricted";
  aiUseAllowed?: boolean;
  privacyReviewNote?: string;

};

function MediaPreview({ src, title }: { src: string; title: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <div className="overflow-hidden rounded-md border border-border bg-muted">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={title} loading="lazy" onError={() => setFailed(true)} className="h-44 w-full object-cover" />
    </div>
  );
}

/**
 * Upload one file into the vault, optionally onto an existing media row.
 *
 * Returns the server's message on failure so the caller can show the person the
 * real reason rather than a generic one.
 */
async function uploadMediaFile(args: {
  file: File;
  personId?: string;
  mediaId?: string;
  title?: string;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  // The upload client (hashing, chunking, audio checks) downloads only when someone uploads.
  const client = await import("@/lib/media/browserUploadClient").catch(() => null);
  if (!client) return { ok: false, message: "The upload could not be started. Try again." };
  const result = await client.uploadVaultMediaFile({
    file: args.file,
    title: args.title,
    personIds: args.personId ? [args.personId] : undefined,
    mediaId: args.mediaId,
  });
  return result.ok ? { ok: true } : { ok: false, message: result.message };
}

export function MediaPrivacyReviewPanel({
  media,
  personId, person,
}: {
  person?: string;
  media: MediaItem[];
  personId?: string;
}) {
  const router = useRouter();
  const [savingId, setSavingId] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(
      media.map((item) => [
        item._id,
        {
          privacyLevel: item.privacyLevel ?? "private",
          reviewStatus: item.reviewStatus === "ai_accepted" ? "unreviewed" : item.reviewStatus ?? "unreviewed",
          rightsStatus: item.rightsStatus ?? "unknown",
          aiUseAllowed: item.aiUseAllowed === true,
          privacyReviewNote: item.privacyReviewNote ?? "",
          metadataDecision: item.metadataProposal?.decision ?? "pending",
        },
      ])
    )
  );

  function updateDraft(mediaId: string, patch: Partial<(typeof drafts)[string]>) {
    setDrafts((current) => ({
      ...current,
      [mediaId]: {
        ...current[mediaId],
        ...patch,
      },
    }));
  }

  async function saveReview(item: MediaItem) {
    const draft = drafts[item._id];
    setSavingId(item._id);
    try {
      const response = await fetch("/api/media/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaId: item._id,
          ...draft,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(mediaUploadError(payload) || "Could not save media review");
        return;
      }
      toast.success("Media review saved");
      router.refresh();
    } finally {
      setSavingId(null);
    }
  }

  async function attachFile(item: MediaItem, file: File) {
    setUploadingId(item._id);
    try {
      const result = await uploadMediaFile({
        file,
        personId,
        mediaId: item._id,
        title: item.title,
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success("File stored. Review it to let an AI read it.");
      router.refresh();
    } finally {
      setUploadingId(null);
    }
  }

  return (
    <div className="@container space-y-4">
      <MediaUploadCard personId={personId} onUploaded={() => router.refresh()} />

      {media.length === 0 ? null : (
        <div className="grid gap-4 @[42rem]:grid-cols-2 @[72rem]:grid-cols-3">
          {media.map((item) => {
            const draft = drafts[item._id];
            const publicEligible =
              draft.reviewStatus === "reviewed" &&
              (draft.privacyLevel === "publish_candidate" || draft.privacyLevel === "public_source") &&
              draft.rightsStatus !== "unknown" &&
              draft.rightsStatus !== "restricted";
            // A stored file is bytes this vault holds. Everything else is a
            // reference that only this browser can follow — worth saying out
            // loud, because it is exactly the difference between an AI being
            // able to read the record and only being able to cite its title.
            const { held, src: previewSrc } = mediaCardPreview(item);

            return (
              <Card key={item._id} className="border-border">
                <CardHeader>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <CardTitle role="heading" aria-level={2} className="text-lg">{item.title}</CardTitle>
                      <p className="mt-1 text-sm text-muted-foreground">{item.type}</p>
                      <ConfidenceBadge {...item}/>
                    </div>
                    <Badge variant={publicEligible ? "default" : "secondary"}>
                      {publicEligible ? "story eligible" : item.reviewStatus === "ai_accepted" ? "Accepted by AI" : "review gated"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {playable(item) ? <HeritageMediaViewer item={item} siblings={media} person={person}/> : previewSrc ? <MediaPreview key={previewSrc} src={previewSrc} title={item.title} /> : null}

                  <div className="rounded-md border border-border bg-muted p-3 text-sm text-muted-foreground">
                    {held ? (
                      <p>
                        <span className="font-medium text-foreground">This file is stored here.</span>{" "}
                        Once you mark it reviewed with usable rights and allow AI use, a connected
                        AI can read the record itself, not just its title.
                      </p>
                    ) : (
                      <p>
                        <span className="font-medium text-foreground">Only a reference is stored.</span>{" "}
                        This item points at a file elsewhere, so a connected AI cannot read it. Upload
                        the file to let one see the record.
                      </p>
                    )}
                    <label className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 md:pointer-fine:min-h-0 rounded-md border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted">
                      <Upload className="h-4 w-4" />
                      {uploadingId === item._id
                        ? "Uploading…"
                        : held
                          ? "Replace file"
                          : "Upload the file"}
                      <input
                        type="file"
                        className="sr-only"
                        accept={MEDIA_UPLOAD_ACCEPT_ATTRIBUTE}
                        disabled={uploadingId === item._id}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) void attachFile(item, file);
                        }}
                      />
                    </label>
                  </div>

                  {item.description ? <p className="text-sm text-muted-foreground">{item.description}</p> : null}

                  {item.metadataProposal ? (
                    <div className="space-y-2 rounded-md border border-annotation/30 bg-annotation-surface p-3 text-sm text-foreground">
                      <p className="font-medium text-foreground">Proposed metadata evidence</p>
                      {item.metadataProposal.temporal.cameraCaptureTime ? (
                        <p>Camera capture time: {item.metadataProposal.temporal.cameraCaptureTime}</p>
                      ) : null}
                      {item.metadataProposal.temporal.scanTime ? <p>Scan time: {item.metadataProposal.temporal.scanTime}</p> : null}
                      {item.metadataProposal.temporal.fileModifiedTime ? <p>File-modified time: {item.metadataProposal.temporal.fileModifiedTime}</p> : null}
                      <p>Vault upload time: {item.metadataProposal.temporal.uploadTime}</p>
                      {item.metadataProposal.temporal.inferredHistoricalEventDate ? (
                        <p>Inferred historical event date: {item.metadataProposal.temporal.inferredHistoricalEventDate}</p>
                      ) : null}
                      {item.metadataProposal.location ? (
                        <p>
                          Embedded GPS: {item.metadataProposal.location.latitude.toFixed(5)}, {item.metadataProposal.location.longitude.toFixed(5)}.
                          Default association: this person&apos;s media. Disclosure remains withheld.
                        </p>
                      ) : null}
                      <FieldSelect
                        label="Metadata proposal"
                        value={draft.metadataDecision}
                        options={["pending", "accepted", "declined"]}
                        onChange={(value) => updateDraft(item._id, { metadataDecision: value as typeof draft.metadataDecision })}
                      />
                      <p className="text-xs text-muted-foreground">
                        Accepting this proposal does not publish a coordinate or turn a camera/scan time into a historical event date.
                      </p>
                    </div>
                  ) : null}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <FieldSelect
                      label="Privacy"
                      value={draft.privacyLevel}
                      options={["private", "family_review", "publish_candidate", "public_source"]}
                      onChange={(value) => updateDraft(item._id, { privacyLevel: value as typeof draft.privacyLevel })}
                    />
                    <FieldSelect
                      label="Review"
                      value={draft.reviewStatus}
                      options={["unreviewed", "reviewed", "redacted", "rejected"]}
                      onChange={(value) => updateDraft(item._id, { reviewStatus: value as typeof draft.reviewStatus })}
                    />
                    <FieldSelect
                      label="Rights"
                      value={draft.rightsStatus}
                      options={["unknown", "owned", "permitted", "public_domain", "restricted"]}
                      onChange={(value) => updateDraft(item._id, { rightsStatus: value as typeof draft.rightsStatus })}
                    />
                    <label className="flex min-h-11 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground md:pointer-fine:min-h-0">
                      <input
                        type="checkbox"
                        checked={draft.aiUseAllowed}
                        onChange={(event) => updateDraft(item._id, { aiUseAllowed: event.target.checked })}
                      />
                      AI use allowed
                    </label>
                  </div>

                  <Textarea
                    value={draft.privacyReviewNote}
                    onChange={(event) => updateDraft(item._id, { privacyReviewNote: event.target.value })}
                    placeholder="Review note, rights source, consent detail, or publication restriction"
                    className="min-h-24"
                  />

                  <Button onClick={() => void saveReview(item)} disabled={savingId === item._id} className="w-full bg-primary hover:bg-primary/90">
                    <ShieldCheck className="h-4 w-4" />
                    Save Review
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Add a file the vault does not have yet — a scan, a photograph, a record PDF,
 * a recorded interview. This is the front door for evidence that never came
 * from an import.
 */
function MediaUploadCard({
  personId,
  onUploaded,
}: {
  personId?: string;
  onUploaded: () => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [pickError, setPickError] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFiles(files: File[]) {
    setUploading(true);
    setPickError(undefined);
    try {
      const check = await fetch("/api/media/upload/check-pick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count: files.length }),
      }).catch(() => null);
      const verdict = await check?.json().catch(() => null);
      if (!check?.ok || verdict?.approved !== true) {
        setPickError(typeof verdict?.error === "string"
          ? verdict.error
          : "Your plan could not be verified. Try selecting the files again.");
        return;
      }

      let stored = 0;
      for (const file of files) {
        const result = await uploadMediaFile({ file, personId });
        if (result.ok) stored += 1;
        else toast.error(`${file.name}: ${result.message}`);
      }
      if (stored > 0) {
        toast.success(
          stored === 1
            ? "File stored. Review it to let an AI read it."
            : `${stored} files stored. Review them to let an AI read them.`,
        );
        onUploaded();
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <Card className="border-dashed border-border bg-muted">
      <CardContent className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-foreground">Add a scan, photo, or recording</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Files you upload are stored privately here. Nothing is shared with an AI until you
            review the item and allow AI use.
          </p>
          <p role="alert" className={pickError ? "mt-2 text-sm text-foreground" : "sr-only"}>
            {pickError}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          aria-disabled={uploading}
          onClick={() => {
            if (!uploading) inputRef.current?.click();
          }}
          className="shrink-0 aria-disabled:opacity-50"
        >
          <Upload className="h-4 w-4" />
          {uploading ? "Uploading…" : "Upload files"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          disabled={uploading}
          accept={MEDIA_UPLOAD_ACCEPT_ATTRIBUTE}
          onChange={(event) => {
            const input = event.currentTarget;
            const files = Array.from(input.files ?? []);
            input.value = "";
            if (files.length > 0) void handleFiles(files);
          }}
        />
      </CardContent>
    </Card>
  );
}

function FieldSelect({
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
