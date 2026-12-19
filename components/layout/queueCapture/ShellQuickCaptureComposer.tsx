"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowUp, Camera, Mic, Paperclip } from "lucide-react";
import type { Queue2VoiceRecording } from "@/components/queue2Kit/QuickCaptureSheet";
import { buildQueueWatchPrompt, QUEUE2_WATCH_MINUTES } from "@/components/queue2Kit/contract";
import { QueueWatchDialog, type WatchDialogRequest } from "./QueueWatchDialog";
import { voiceRecordingSupported } from "./voiceSupport";
import { quickCaptureRequest } from "@/lib/queue/quickCapture";
import { captureDrop, captureUrl, retainCapture } from "@/lib/queue/captureControls";
import { MEDIA_UPLOAD_ACCEPT_ATTRIBUTE } from "@/lib/media/uploadContract";
import { LedgerDrawing } from "@/components/design/LedgerDrawing";
import { useVaultOwnerId } from "../VaultOwnerContext";
import { RecordPicker, type RecordRef } from "./RecordPicker";
import { SafeLink as Link } from "../SafeLink";

const noSubscription = () => () => undefined;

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
    root
      ?.closest("dialog[open]")
      ?.querySelector<HTMLElement>("textarea, button:not(:disabled)")
      ?.focus({ preventScroll: true });
  };
  requestAnimationFrame(attempt);
}

export function HomeCapture() {
  const owner = useVaultOwnerId();
  return owner ? (
    <div className="mt-5">
      <Capture owner={owner} />
      <p className="capture-hint">
        Notes and files go to <Link href="/app/queue">Your Queue</Link> for your AI.
      </p>
    </div>
  ) : null;
}

export function ShellQuickCaptureComposer({
  variant,
  onShown,
}: {
  variant: "desktop" | "phone";
  onShown(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const owner = useVaultOwnerId();
  const pathname = usePathname();
  const previous = useRef(pathname);
  function show() {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }
  useEffect(() => {
    onShown();
    show();
    // Opening the lazy shell happens once, after the initiating click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const modal = dialog.current;
    if (modal?.open && !modal.querySelector("[data-recording=true]")) {
      modal.querySelector("audio")?.pause();
      modal.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((d) => d.close());
      modal.close();
    }
  }, [pathname]);
  function close() {
    const modal = dialog.current;
    if (!modal || modal.querySelector("[data-recording=true]")) return;
    modal.querySelector("audio")?.pause();
    modal.close();
  }
  return (
    <div className={`fh-quick-capture fh-quick-capture--${variant}`}>
      <button type="button" className="queue2-trigger" onClick={show}>
        Add to Queue
      </button>
      <dialog
        ref={dialog}
        aria-label="Quick capture"
        className="queue2-dialog"
        onCancel={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            close();
          }
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className="queue2-panel">
          <header className="queue2-row queue2-heading">
            <h2>Quick capture</h2>
            <button type="button" onClick={close}>
              Close
            </button>
          </header>
          <p className="capture-hint">
            Saves to <Link href="/app/queue">Your Queue</Link> as a request for your AI. Photos and files stay private in your vault.
          </p>
          {owner && <Capture owner={owner} close={close} />}
        </div>
      </dialog>
    </div>
  );
}

function Capture({ owner, close }: { owner: string; close?: () => void }) {
  const router = useRouter(),
    pathname = usePathname();
  const form = useRef<HTMLFormElement>(null),
    picker = useRef<HTMLInputElement>(null),
    audio = useRef<HTMLAudioElement>(null);
  const dragDepth = useRef(0),
    operation = useRef<string | null>(null),
    recording = useRef<Queue2VoiceRecording | null>(null);
  const [expanded, expand] = useState(false),
    [dragging, drag] = useState(false),
    [full, depth] = useState(false);
  const [context, attach] = useState<RecordRef>(),
    [picking, pick] = useState(false);
  const [text, write] = useState(""),
    [outcome, setOutcome] = useState(""),
    [notice, say] = useState("");
  const [file, setFile] = useState<File>(),
    [voice, setVoice] = useState<Blob>();
  const [busy, setBusy] = useState(false),
    [phase, setPhase] = useState<"starting" | "recording" | "stopping">();
  const root = useRef<HTMLDivElement>(null);
  const [watch, setWatchRequest] = useState<WatchDialogRequest>(),
    [prompt, setPrompt] = useState("");
  useEffect(() => {
    if (!watch) return;
    const dismiss = () => {
      if (!inner?.open) setWatchRequest(undefined);
    };
    const inner = root.current?.querySelector("dialog");
    inner?.addEventListener("close", dismiss);
    return () => inner?.removeEventListener("close", dismiss);
  }, [watch]);
  const supported = useSyncExternalStore(noSubscription, voiceRecordingSupported, () => false);
  const locked = busy || !!phase;
  const open = expanded || !!(file || voice || picking || context || full || text || locked || dragging);
  useEffect(() => {
    if (!expanded) return;
    function outside(e: Event) {
      if (e.target instanceof Node && !retainCapture(!!form.current?.contains(e.target), !!phase, busy))
        expand(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [expanded, phase, busy]);
  useEffect(
    () => () => {
      recording.current?.discard();
    },
    [],
  );
  useEffect(() => {
    if (!voice || !audio.current) return;
    const url = URL.createObjectURL(voice);
    audio.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [voice]);
  function changed() {
    operation.current = null;
    say("");
  }
  function choose(files: FileList | null) {
    if (locked || !files?.length) return;
    if (files.length > 1) {
      say("Choose one file at a time.");
      return;
    }
    changed();
    setFile(files[0]);
    expand(true);
  }
  function drop(e: DragEvent) {
    dragDepth.current = 0;
    drag(false);
    const kind = e.dataTransfer.files.length ? "file" : captureDrop(e.dataTransfer.types);
    if (kind === "native") return;
    e.preventDefault();
    if (locked) return;
    if (kind === "file") return choose(e.dataTransfer.files);
    const url = captureUrl(e.dataTransfer.getData("text/uri-list"));
    const next = [text, url].filter(Boolean).join("\n");
    if (!url || next.length > 4000) {
      say("Drop a web link that fits the 4,000 character limit.");
      return;
    }
    changed();
    write(next);
    expand(true);
  }
  async function record() {
    if (locked) return;
    audio.current?.pause();
    setPhase("starting");
    say("");
    try {
      const { recordQuickCaptureVoice } = await import("./quickCaptureVoice");
      if (!form.current) return;
      const session = await recordQuickCaptureVoice(voice);
      if (!form.current) {
        session.discard();
        return;
      }
      recording.current = session;
      setPhase("recording");
    } catch {
      say("Microphone unavailable. You can still type or attach audio.");
      setPhase(undefined);
    }
  }
  async function stop() {
    const session = recording.current;
    if (!session) return;
    setPhase("stopping");
    try {
      setVoice(await session.stop());
      changed();
    } catch {
      say("Recording failed. Please try again.");
    } finally {
      session.discard();
      recording.current = null;
      setPhase(undefined);
    }
  }
  const valid = !!(text.trim() || file || voice);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locked) return;
    if (!valid) {
      say("Type a note, or attach a photo or file, before saving.");
      form.current?.querySelector("textarea")?.focus();
      return;
    }
    setBusy(true);
    say("Saving…");
    const key = (operation.current ??= crypto.randomUUID());
    try {
      const refs: { kind: string; refId: string }[] = context
        ? [{ kind: context.kind, refId: context.refId }]
        : [];
      // The upload client downloads only when a capture carries a file or voice note.
      const client = file || voice ? await import("@/lib/media/browserUploadClient") : null;
      for (const clip of [file, voice]) {
        if (!clip || !client) continue;
        const isVoice = clip === voice;
        const upload = await client.uploadVaultMediaFile({
          file:
            clip instanceof File ? clip : new File([clip], "voice-note.webm", { type: clip.type || "audio/webm" }),
          operationId: `quick-capture-${key}-${isVoice ? "voice" : "file"}`,
          ...(isVoice ? { audioKind: "voicenote", title: "Quick capture voice note" } : {}),
          ...(context?.kind === "person" ? { personIds: [context.refId] } : {}),
        });
        if (!upload.ok) {
          say(upload.message);
          return;
        }
        refs.push({ kind: "media", refId: upload.mediaId });
      }
      const request = quickCaptureRequest(text.trim() || (file && !voice ? "Review the attached file." : ""), key);
      const response = await fetch("/api/queue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...request,
          context: refs,
          requestedOutcome: full && outcome.trim() ? outcome.trim() : undefined,
        }),
      });
      if (!response.ok || !(await response.json()).success) throw new Error();
      changed();
      write("");
      setVoice(undefined);
      setFile(undefined);
      attach(undefined);
      pick(false);
      depth(false);
      setOutcome("");
      expand(false);
      say("Saved to your Queue.");
      if (pathname.startsWith("/app/queue")) router.refresh();
    } catch {
      say("Could not save to the Queue. Your draft is here. Uploaded files may already be in your vault.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div ref={root} className="capture-wrap">
      <form
        ref={form}
        className="capture"
        aria-label="Save to Queue"
        onSubmit={submit}
        data-recording={!!phase}
        data-dragging={dragging}
        // Pressing Save must not grow the sheet under the pointer, or the click lands elsewhere.
        onFocus={(e) => { if (!(e.target as HTMLElement).closest(".send")) expand(true); }}
        onClick={(e) => { if (!(e.target as HTMLElement).closest(".send")) expand(true); }}
        onDragEnter={(e) => {
          if (captureDrop(e.dataTransfer.types) !== "native") {
            e.preventDefault();
            dragDepth.current++;
            drag(!locked);
          }
        }}
        onDragOver={(e) => {
          if (captureDrop(e.dataTransfer.types) !== "native") {
            e.preventDefault();
            dragDepth.current = Math.max(1, dragDepth.current);
            drag(!locked);
          }
        }}
        onDragLeave={() => {
          if (--dragDepth.current <= 0) {
            dragDepth.current = 0;
            drag(false);
          }
        }}
        onDrop={drop}
      >
        <input
          type="file"
          hidden
          ref={picker}
          accept={MEDIA_UPLOAD_ACCEPT_ATTRIBUTE + ",image/heif,.heic,.heif"}
          onChange={(e) => {
            choose(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="flex items-center gap-1">
          <textarea
            aria-label="What would you like your AI to do?"
            placeholder="Add a note or a file…"
            rows={open ? 3 : 1}
            maxLength={4000}
            value={text}
            disabled={busy}
            onChange={(e) => {
              changed();
              write(e.target.value);
            }}
          />
          <button
            type="button"
            aria-label="Attach a photo or file"
            disabled={locked}
            onClick={() => picker.current?.click()}
          >
            <Camera />
          </button>
          <button className="send" aria-label="Save to Queue" type="submit" disabled={locked} aria-disabled={!valid || undefined}>
            <ArrowUp />
          </button>
        </div>
        <div className="capture-drawer" data-open={open} inert={!open}>
          <div className="min-h-0 overflow-hidden">
            <div className="flex flex-wrap items-center gap-1 border-t border-border pt-2">
              {phase === "recording" ? (
                <button type="button" onClick={stop}>
                  Stop recording
                </button>
              ) : (
                <button type="button" disabled={!supported || locked} onClick={record}>
                  <Mic />
                  {phase ? "Please wait…" : voice ? "Resume recording" : "Voice"}
                </button>
              )}
              <button type="button" disabled={locked} onClick={() => picker.current?.click()}>
                <Paperclip />
                Photos, PDFs & audio
              </button>
              <button type="button" aria-expanded={picking} disabled={locked} onClick={() => pick(!picking)}>
                + Context
              </button>
              <button
                type="button"
                disabled={busy}
                aria-pressed={!full}
                onClick={() => {
                  changed();
                  depth(false);
                }}
              >
                Quick
              </button>
              <button
                type="button"
                disabled={busy}
                aria-pressed={full}
                onClick={() => {
                  changed();
                  depth(true);
                }}
              >
                Full
              </button>
              <LedgerDrawing className="ml-auto w-14" />
            </div>
            {full && (
              <textarea
                aria-label="Requested outcome"
                placeholder="What should the result include?"
                rows={2}
                maxLength={1000}
                disabled={busy}
                value={outcome}
                onChange={(e) => {
                  changed();
                  setOutcome(e.target.value);
                }}
              />
            )}
            {picking && !busy && (
              <RecordPicker
                owner={owner}
                choose={(r) => {
                  changed();
                  attach(r);
                  pick(false);
                }}
              />
            )}
            {context && (
              <button
                disabled={locked}
                type="button"
                onClick={() => {
                  changed();
                  attach(undefined);
                }}
              >
                {context.kind} · {context.label} ×
              </button>
            )}
            {file && (
              <button
                disabled={locked}
                type="button"
                onClick={() => {
                  changed();
                  setFile(undefined);
                }}
              >
                {file.name} ×
              </button>
            )}
            {voice && (
              <>
                <audio controls ref={audio} className="max-w-full" />
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    changed();
                    setVoice(undefined);
                  }}
                >
                  Discard recording
                </button>
              </>
            )}
            {(voice || file) && (
              <p className="text-xs text-muted-foreground">
                Files stay private. Review AI access separately in Memories.
              </p>
            )}
            {phase && (
              <p role="status">{phase === "recording" ? "Recording · stop before closing" : "Preparing audio…"}</p>
            )}
          </div>
        </div>
        <p role="status" className="text-sm empty:hidden">
          {notice}
        </p>
      </form>
      {close && (
        <section className="mt-4">
          <h3 id="queue-watch-title">Watch my queue</h3>
          <p id="queue-watch-hint" className="capture-hint">
            One connected AI checks your Queue every 15 to 60 seconds and tells you in its chat when something changes. It stops by itself when the time is up, or when you choose Stop watch here.
          </p>
          <div className="queue2-row" role="group" aria-labelledby="queue-watch-title" aria-describedby="queue-watch-hint">
            {QUEUE2_WATCH_MINUTES.map((minutes) => (
              <button
                type="button"
                key={minutes}
                disabled={locked}
                onClick={() => {
                  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                  setPrompt("");
                  setWatchRequest({
                    minutes,
                    finish: (started) => {
                      setWatchRequest(undefined);
                      if (started) setPrompt(buildQueueWatchPrompt("Assist With Family History", minutes));
                      restoreFocusAfterWatch(opener, root.current);
                    },
                    leave: () => {
                      setWatchRequest(undefined);
                      root.current?.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach(dialog => dialog.close());
                      close();
                    },
                  });
                }}
              >
                Watch {minutes} min
              </button>
            ))}
          </div>
          {prompt && (
            <>
              <textarea aria-label="Watch prompt" readOnly value={prompt} />
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(prompt);
                    say("Prompt copied.");
                  } catch {
                    say("Select the prompt to copy it.");
                  }
                }}
              >
                Copy prompt
              </button>
            </>
          )}
        </section>
      )}
      {watch && <QueueWatchDialog request={watch} />}
    </div>
  );
}
