"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { QuickCaptureSheet, type Queue2CaptureDraft, type Queue2VoiceRecording } from "@/components/queue2Kit/QuickCaptureSheet";
import type { QueueWatchMinutes } from "@/components/queue2Kit/contract";
import { QueueWatchDialog, type WatchDialogRequest } from "./QueueWatchDialog";
import { voiceRecordingSupported } from "./voiceSupport";
import { quickCaptureRequest } from "@/lib/queue/quickCapture";

const noSubscription = () => () => undefined;

/** The recorder (and the audio limits it needs) loads only when recording starts. */
function recordVoice(previous?: Blob): Promise<Queue2VoiceRecording> {
  return import("./quickCaptureVoice").then(module => module.recordQuickCaptureVoice(previous));
}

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

function focusable(element: HTMLElement | null): element is HTMLElement {
  return !!element?.isConnected && !(element as HTMLButtonElement).disabled && element.getClientRects().length > 0;
}

/**
 * Return focus to the control that opened the watch dialog once the sheet has
 * re-enabled it, or into the open sheet if that control is gone.
 */
function restoreFocusAfterWatch(opener: HTMLElement | null, root: HTMLElement | null) {
  let frames = 0;
  const attempt = () => {
    if (focusable(opener)) {
      opener.focus({ preventScroll: true });
      return;
    }
    if (++frames < 20) {
      requestAnimationFrame(attempt);
      return;
    }
    root?.querySelector<HTMLElement>("dialog[open] textarea, dialog[open] button:not(:disabled)")?.focus({ preventScroll: true });
  };
  requestAnimationFrame(attempt);
}

/**
 * One-tap Add to Queue for the signed-in shell. Saves exactly what the
 * person wrote (or said) as an ordinary directive in their own Queue, left
 * for their chosen AI, with a voice note attached as private media; the Queue
 * page stays the place to review and manage work.
 */
export function ShellQuickCaptureComposer({ variant, onShown }: { variant: "desktop" | "phone"; onShown(): void }) {
  const router = useRouter();
  const pathname = usePathname();
  const root = useRef<HTMLDivElement>(null);
  const [watchRequest, setWatchRequest] = useState<WatchDialogRequest | null>(null);
  // The server never offers a microphone; the browser decides after hydration.
  const voice = useSyncExternalStore(noSubscription, voiceRecordingSupported, () => false);

  // Loaded on the person's first tap: take over from the light trigger before
  // paint, then open in place once mounting has settled, so the sheet's own
  // mount and unmount bookkeeping (scroll lock, focus return) starts clean.
  useLayoutEffect(() => {
    onShown();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>(".queue2-trigger")?.click());
    return () => cancelAnimationFrame(frame);
  }, []);

  const save = useCallback(async (draft: Queue2CaptureDraft, operationKey: string): Promise<"server"> => {
    const mediaId = draft.voice ? await uploadVoiceNote(draft.voice, operationKey) : undefined;
    const response = await fetch("/api/queue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(quickCaptureRequest(draft.text, operationKey, mediaId)),
    });
    if (!response.ok) throw new Error("Could not save to the Queue.");
    if (pathname?.startsWith("/app/queue")) router.refresh();
    return "server";
  }, [pathname, router]);

  const openWatch = useCallback((minutes?: QueueWatchMinutes) => {
    // Captured now, while the sheet's watch button still holds focus; it is
    // disabled until this promise settles.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return new Promise<void>((resolve, reject) => {
      setWatchRequest({
        minutes,
        finish: started => {
          setWatchRequest(null);
          if (started || !minutes) resolve();
          else reject(new Error("Watch setup closed."));
          restoreFocusAfterWatch(opener, root.current);
        },
        leave: () => {
          // Following a link out (to AI settings) closes the watch and the sheet.
          setWatchRequest(null);
          reject(new Error("Left to connect an AI."));
          root.current?.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach(dialog => dialog.close());
        },
      });
    });
  }, []);

  return (
    <div ref={root} className={`fh-quick-capture fh-quick-capture--${variant}`}>
      <QuickCaptureSheet
        siteName="Assist With Family History"
        onSave={save}
        onRecordVoice={voice ? recordVoice : undefined}
        onWatch={openWatch}
      />
      {watchRequest && <QueueWatchDialog request={watchRequest} />}
    </div>
  );
}
