"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { QuickCaptureSheet, type Queue2CaptureDraft } from "@/components/queue2Kit/QuickCaptureSheet";
import type { QueueWatchMinutes } from "@/components/queue2Kit/contract";
import { QueueWatchDialog, type WatchDialogRequest } from "./QueueWatchDialog";
import { recordQuickCaptureVoice, voiceRecordingSupported } from "./quickCaptureVoice";
import "./shell-quick-capture.css";

const noSubscription = () => () => undefined;

const VOICE_ONLY_DIRECTIVE = "Listen to the attached voice note and do what it asks.";

async function uploadVoiceNote(voice: Blob, operationKey: string): Promise<string> {
  const file = voice instanceof File ? voice : new File([voice], "voice-note.webm", { type: voice.type || "audio/webm" });
  const form = new FormData();
  form.set("file", file);
  form.set("audioKind", "voicenote");
  form.set("title", "Quick capture voice note");
  const response = await fetch("/api/media/upload", {
    method: "POST", headers: { "idempotency-key": `quick-capture-${operationKey}` }, body: form,
  });
  const body = await response.json().catch(() => null) as { mediaId?: unknown } | null;
  if (!response.ok || typeof body?.mediaId !== "string") throw new Error("The voice note could not be saved.");
  return body.mediaId;
}

/**
 * One-tap Add to Queue for the signed-in shell. Saves exactly what the
 * person wrote (or said) as an ordinary directive in their own Queue, with a
 * voice note attached as private media; the Queue page stays the place to
 * review and manage work.
 */
export function ShellQuickCapture({ variant }: { variant: "desktop" | "phone" }) {
  const router = useRouter();
  const pathname = usePathname();
  const [watchRequest, setWatchRequest] = useState<WatchDialogRequest | null>(null);
  // The server never offers a microphone; the browser decides after hydration.
  const voice = useSyncExternalStore(noSubscription, voiceRecordingSupported, () => false);

  const save = useCallback(async (draft: Queue2CaptureDraft, operationKey: string): Promise<"server"> => {
    const text = draft.text.trim();
    const mediaId = draft.voice ? await uploadVoiceNote(draft.voice, operationKey) : undefined;
    const response = await fetch("/api/queue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        directive: (text || VOICE_ONLY_DIRECTIVE).slice(0, 4_000),
        idempotencyKey: `quick-capture-${operationKey}`,
        ...(mediaId ? { context: [{ kind: "media", refId: mediaId }] } : {}),
      }),
    });
    if (!response.ok) throw new Error("Could not save to the Queue.");
    if (pathname?.startsWith("/app/queue")) router.refresh();
    return "server";
  }, [pathname, router]);

  const openWatch = useCallback((minutes?: QueueWatchMinutes) => new Promise<void>((resolve, reject) => {
    setWatchRequest({
      minutes,
      finish: started => {
        setWatchRequest(null);
        if (started || !minutes) resolve();
        else reject(new Error("Watch setup closed."));
      },
    });
  }), []);

  return (
    <div className={`fh-quick-capture fh-quick-capture--${variant}`}>
      <QuickCaptureSheet
        siteName="Assist With Family History"
        onSave={save}
        onRecordVoice={voice ? recordQuickCaptureVoice : undefined}
        onWatch={openWatch}
      />
      {watchRequest && <QueueWatchDialog request={watchRequest} />}
    </div>
  );
}
