"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function StoryReviewAssignmentForm({
  storyId,
  assignedReviewer,
  secondReviewRequired,
  secondReviewer,
  secondReviewedAt,
  reviewContentHash,
}: {
  storyId: string;
  assignedReviewer?: string;
  secondReviewRequired?: boolean;
  secondReviewer?: string;
  secondReviewedAt?: number;
  reviewContentHash?: string;
}) {
  const router = useRouter();
  const [reviewer, setReviewer] = useState(assignedReviewer ?? "");
  const [requiresSecondReview, setRequiresSecondReview] = useState(secondReviewRequired ?? false);
  const [secondReviewerName, setSecondReviewerName] = useState(secondReviewer ?? "");
  const [secondReviewApproved, setSecondReviewApproved] = useState(Boolean(secondReviewedAt));
  const [note, setNote] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  async function saveAssignment() {
    const assignedReviewer = reviewer.trim();
    if (!assignedReviewer) {
      toast.error("Reviewer name is required");
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch(`/api/stories/${storyId}/review`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assignedReviewer,
          secondReviewRequired: requiresSecondReview,
          secondReviewer: requiresSecondReview ? secondReviewerName.trim() || undefined : undefined,
          secondReviewApproved: requiresSecondReview ? secondReviewApproved : false,
          reviewContentHash,
          note: note.trim() || undefined,
        }),
      });
      const payload = await response.json();

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.details || payload?.error || "Unable to assign reviewer");
      }

      toast.success("Reviewer assignment saved");
      setNote("");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to assign reviewer");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium text-foreground" htmlFor="story-reviewer">
        Reviewer
      </label>
      <input
        id="story-reviewer"
        value={reviewer}
        onChange={(event) => setReviewer(event.target.value)}
        placeholder="Assign reviewer"
        className="h-11 w-full border border-border bg-card px-3 text-base text-foreground outline-none focus:border-ring md:pointer-fine:h-9 md:pointer-fine:text-sm"
      />
      <textarea
        value={note}
        onChange={(event) => setNote(event.target.value)}
        aria-label="Assignment note"
        placeholder="Optional assignment note"
        className="min-h-20 w-full resize-y border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-ring"
      />
      <label className="flex items-start gap-2 border border-border bg-muted px-3 py-3 text-sm text-foreground">
        <input
          type="checkbox"
          checked={requiresSecondReview}
          onChange={(event) => setRequiresSecondReview(event.target.checked)}
          className="mt-1"
        />
        <span>
          Require second approval for high-risk publish
          <span className="block text-xs leading-5 text-muted-foreground">
            Use this for living/private-risk, weak-evidence, or sensitive family graph stories.
          </span>
        </span>
      </label>
      {requiresSecondReview ? (
        <div className="space-y-3 border border-annotation/30 bg-annotation-surface/60 px-3 py-3">
          <label className="block text-sm font-medium text-foreground" htmlFor="second-reviewer">
            Second reviewer
          </label>
          <input
            id="second-reviewer"
            value={secondReviewerName}
            onChange={(event) => setSecondReviewerName(event.target.value)}
            placeholder="Assign second reviewer"
            className="h-11 w-full border border-border bg-card px-3 text-base text-foreground outline-none focus:border-ring md:pointer-fine:h-9 md:pointer-fine:text-sm"
          />
          <label className="flex min-h-11 items-center gap-2 text-sm text-foreground md:pointer-fine:min-h-0">
            <input
              type="checkbox"
              checked={secondReviewApproved}
              onChange={(event) => setSecondReviewApproved(event.target.checked)}
            />
            Second approval completed
          </label>
        </div>
      ) : null}
      <Button onClick={saveAssignment} disabled={isSaving} className="min-h-11 w-full">
        {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
        Save reviewer
      </Button>
    </div>
  );
}
