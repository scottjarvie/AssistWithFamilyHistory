"use client";

import { ConfidenceBadge } from "./ConfidenceBadge";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Bot, ChevronDown, Copyright, FileClock, Globe, Lock, Send, ShieldAlert, ShieldCheck, Upload, Users, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { mediaCardPreview } from "@/lib/media/cardPreview";
import { memoryCardDetails, readableTimestamp } from "@/lib/media/memoryCardDetails";
import {
  MEDIA_UPLOAD_ACCEPT_ATTRIBUTE, mediaUploadError,
} from "@/lib/media/uploadContract";

import { HeritageMediaViewer, markLoaded } from "./HeritageMediaViewer";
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
      <img ref={markLoaded} src={src} alt={title} loading="lazy" onLoad={(e) => markLoaded(e.currentTarget)} onError={() => setFailed(true)} className="media-preview-img h-44 w-full object-cover" />
    </div>
  );
}

const LABELS: Record<string, string> = {
  private: "Private", family_review: "Family review", publish_candidate: "Publish candidate", public_source: "Public source",
  unreviewed: "Unreviewed", reviewed: "Reviewed", redacted: "Redacted", rejected: "Rejected",
  unknown: "Unknown", owned: "Owned", permitted: "Permitted", public_domain: "Public domain", restricted: "Restricted",
  pending: "Pending", accepted: "Accepted", declined: "Declined", ai_accepted: "Accepted by AI",
};
const label = (value: string) => LABELS[value] ?? value.replace(/_/g, " ");
const PRIVACY_ICONS: Record<string, LucideIcon> = { private: Lock, family_review: Users, publish_candidate: Send, public_source: Globe };
const KIND_ACTION = { image: "Open photo", pdf: "Open PDF", audio: "Play recording" } as const;

/** One labelled status in the closed review summary: icon + what it is + its value. */
function StatusChip({ icon: Icon, name, value, attention }: { icon: LucideIcon; name: string; value: string; attention?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${attention ? "border-annotation/50 text-annotation" : "border-border text-muted-foreground"}`}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span>{name}<span className="sr-only">:</span></span>
      <span className="font-medium text-foreground">{value}</span>
    </span>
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
            const saved = {
              privacyLevel: item.privacyLevel ?? "private",
              reviewStatus: item.reviewStatus ?? "unreviewed",
              rightsStatus: item.rightsStatus ?? "unknown",
              aiUseAllowed: item.aiUseAllowed === true,
              metadataDecision: item.metadataProposal?.decision ?? "pending",
            };
            const unsaved =
              draft.privacyLevel !== saved.privacyLevel ||
              draft.reviewStatus !== (saved.reviewStatus === "ai_accepted" ? "unreviewed" : saved.reviewStatus) ||
              draft.rightsStatus !== saved.rightsStatus ||
              draft.aiUseAllowed !== saved.aiUseAllowed ||
              draft.metadataDecision !== saved.metadataDecision ||
              draft.privacyReviewNote !== (item.privacyReviewNote ?? "");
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
                  {playable(item) ? <HeritageMediaViewer item={item} siblings={media} person={person} label={KIND_ACTION[playable(item)!.kind as keyof typeof KIND_ACTION] ?? "Open file"} /> : previewSrc ? <MediaPreview key={previewSrc} src={previewSrc} title={item.title} /> : null}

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

                  <MemoryDetails description={item.description} />

                  <details className="group rounded-md border border-border">
                    <summary className="block min-h-11 cursor-pointer list-none p-3 [&::-webkit-details-marker]:hidden">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">Review, privacy &amp; rights</span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
                          <span className="group-open:hidden">Edit</span>
                          <span className="hidden group-open:inline">Close</span>
                          <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                        </span>
                      </span>
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        {/* Chips show what is saved, never an unsaved edit: access only changes on Save. */}
                        <StatusChip icon={saved.reviewStatus === "reviewed" ? ShieldCheck : ShieldAlert} name="Review" value={label(saved.reviewStatus)} attention={saved.reviewStatus === "unreviewed"} />
                        <StatusChip icon={PRIVACY_ICONS[saved.privacyLevel] ?? Lock} name="Privacy" value={label(saved.privacyLevel)} />
                        <StatusChip icon={Copyright} name="Rights" value={label(saved.rightsStatus)} attention={saved.rightsStatus === "unknown"} />
                        <StatusChip icon={Bot} name="AI use" value={saved.aiUseAllowed ? "Allowed" : "Off"} />
                        {item.metadataProposal ? <StatusChip icon={FileClock} name="File dates" value={label(saved.metadataDecision)} attention={saved.metadataDecision === "pending"} /> : null}
                        {unsaved ? <span className="inline-flex items-center rounded-full border border-annotation/50 bg-annotation-surface px-2 py-0.5 text-xs font-medium text-annotation">Unsaved changes</span> : null}
                      </span>
                    </summary>
                    <div className="space-y-4 border-t border-border p-3">
                      <p className="text-xs leading-5 text-muted-foreground">
                        Stories can use this once it is <b className="text-foreground">Reviewed</b>, marked <b className="text-foreground">Publish candidate</b> or <b className="text-foreground">Public source</b>, and its rights are known and not restricted.
                        A connected AI can read it once it is Reviewed, has usable rights and <b className="text-foreground">AI use</b> is allowed.
                      </p>

                      {item.metadataProposal ? (
                        <div className="space-y-2 rounded-md border border-annotation/30 bg-annotation-surface p-3 text-sm text-foreground">
                          <p className="font-medium text-foreground">Dates and location read from the file</p>
                          <p className="text-xs leading-5 text-muted-foreground">
                            These come from the file itself (camera, scanner or upload), not from the record it shows. Accept to keep them as evidence on this item, or decline to set them aside.
                          </p>
                          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                            {item.metadataProposal.temporal.cameraCaptureTime ? <TimeRow name="Camera capture time" iso={item.metadataProposal.temporal.cameraCaptureTime} /> : null}
                            {item.metadataProposal.temporal.scanTime ? <TimeRow name="Scan time" iso={item.metadataProposal.temporal.scanTime} /> : null}
                            {item.metadataProposal.temporal.fileModifiedTime ? <TimeRow name="File-modified time" iso={item.metadataProposal.temporal.fileModifiedTime} /> : null}
                            <TimeRow name="Vault upload time" iso={item.metadataProposal.temporal.uploadTime} />
                            {item.metadataProposal.temporal.inferredHistoricalEventDate ? (
                              <><dt className="text-muted-foreground">Inferred historical event date</dt><dd>{item.metadataProposal.temporal.inferredHistoricalEventDate}</dd></>
                            ) : null}
                          </dl>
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
                          label="Review"
                          value={draft.reviewStatus}
                          options={["unreviewed", "reviewed", "redacted", "rejected"]}
                          onChange={(value) => updateDraft(item._id, { reviewStatus: value as typeof draft.reviewStatus })}
                        />
                        <FieldSelect
                          label="Privacy"
                          value={draft.privacyLevel}
                          options={["private", "family_review", "publish_candidate", "public_source"]}
                          onChange={(value) => updateDraft(item._id, { privacyLevel: value as typeof draft.privacyLevel })}
                        />
                        <FieldSelect
                          label="Rights"
                          value={draft.rightsStatus}
                          options={["unknown", "owned", "permitted", "public_domain", "restricted"]}
                          onChange={(value) => updateDraft(item._id, { rightsStatus: value as typeof draft.rightsStatus })}
                        />
                        <label className="flex min-h-11 items-center gap-2 self-end rounded-md border border-border px-3 py-2 text-sm text-foreground md:pointer-fine:min-h-0">
                          <input
                            type="checkbox"
                            checked={draft.aiUseAllowed}
                            onChange={(event) => updateDraft(item._id, { aiUseAllowed: event.target.checked })}
                          />
                          AI use allowed
                        </label>
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">
                        <b className="text-foreground">Rights</b> say who may reuse the file: <i>Owned</i> (you or your family hold it), <i>Permitted</i> (the holder said yes), <i>Public domain</i> (free of copyright), <i>Restricted</i> (do not publish) or <i>Unknown</i> (not checked yet).
                      </p>

                      <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                        Review note
                        <Textarea
                          value={draft.privacyReviewNote}
                          onChange={(event) => updateDraft(item._id, { privacyReviewNote: event.target.value })}
                          placeholder="Review note, rights source, consent detail, or publication restriction"
                          className="min-h-20 font-normal"
                        />
                      </label>

                      <Button onClick={() => void saveReview(item)} disabled={savingId === item._id} className="w-full bg-primary hover:bg-primary/90">
                        <ShieldCheck className="h-4 w-4" />
                        Save Review
                      </Button>
                    </div>
                  </details>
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

function TimeRow({ name, iso }: { name: string; iso: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd><time dateTime={iso} title={iso}>{readableTimestamp(iso)}</time></dd>
    </>
  );
}

/** Contributor, date, place and description in view; link, filename and checksum on demand. */
function MemoryDetails({ description }: { description?: string }) {
  const details = memoryCardDetails(description);
  if (!details.facts.length && !details.text && !details.technical.length) return null;
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      {details.facts.length ? (
        <dl className="flex flex-wrap gap-x-4 gap-y-1">
          {details.facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 gap-1">
              <dt>{fact.label}</dt>
              <dd className="min-w-0 font-medium text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {details.text ? <p>{details.text}</p> : null}
      {details.technical.length ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-primary">Technical details (link, file name, checksum)</summary>
          <dl className="mt-1 space-y-1.5 text-xs">
            {details.technical.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd className="break-all font-mono text-foreground">{row.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}

function FieldSelect({
  label: name,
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
    <label className="block space-y-1 text-xs font-medium text-muted-foreground">
      {name}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 md:pointer-fine:h-9 w-full rounded-md border border-edge bg-card px-2.5 text-base md:pointer-fine:text-sm font-normal normal-case tracking-normal text-foreground"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {label(option)}
          </option>
        ))}
      </select>
    </label>
  );
}
