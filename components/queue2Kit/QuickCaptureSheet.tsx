// assist-queue2-kit-ui v1.0.0 sha256:9f89d4795692d714f320bfa082da0c9547de964a980a3e5c6fe081f6437842af
// Synced from assistwithlife shared/queue2-kit/QuickCaptureSheet.tsx. Do not edit here; change it upstream and re-sync.
"use client";

import {
  useEffect, useId, useRef, useState, type ComponentType, type FormEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type SyntheticEvent,
} from "react";
import { buildQueueWatchPrompt, QUEUE2_WATCH_MINUTES, type QueueWatchMinutes } from "./contract";
import "./queue2-kit.css";

export const QUEUE2_UI_VERSION = "1.0.0";

export interface Queue2RecordContext {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
}

export interface Queue2CaptureDraft {
  readonly text: string;
  readonly context?: Queue2RecordContext;
  readonly voice?: Blob;
}

export interface Queue2VoiceRecording {
  /** Return a playable clip (including any previous audio supplied at resume) and release the microphone. */
  stop(): Promise<Blob>;
  /** Cancel capture and release the microphone. */
  discard(): void;
}

interface RecordPicker {
  select(context?: Queue2RecordContext): void;
  close(): void;
  /** Mount custom menu portals within this element so they stay inside the native modal. */
  portalContainer: HTMLDialogElement;
}

export interface QuickCaptureSheetProps {
  siteName: string;
  triggerLabel?: string;
  initialDraft?: Queue2CaptureDraft;
  /** The site must validate record access again when saving. */
  onSave(draft: Queue2CaptureDraft, operationKey: string): Promise<"device" | "server">;
  /** Invoked only on Record or Resume. Reject for unsupported or denied microphone access. */
  onRecordVoice?(previous?: Blob): Promise<Queue2VoiceRecording>;
  /** Provide the action only for sites that support Walkthrough v2. */
  onRecordWalkthrough?(): void;
  recordPicker?: ComponentType<RecordPicker>;
  /** Prepare the site's watch lane before displaying a handoff prompt. */
  onWatch?(minutes: QueueWatchMinutes): Promise<void>;
}

function validatedContext(context?: Queue2RecordContext): Queue2RecordContext | undefined {
  if (!context || !/^[A-Za-z0-9_-]{1,160}$/.test(context.id) ||
      !/^[A-Za-z][A-Za-z0-9_ -]{0,49}$/.test(context.kind) ||
      !context.label.trim() || context.label.length > 160 || /[\u0000-\u001f\u007f]/u.test(context.label)) {
    return undefined;
  }
  return { id: context.id, kind: context.kind, label: context.label.trim() };
}

let scrollLocks = 0;
let previousOverflow = "";

function lockPageScroll() {
  const style = document.documentElement.style;
  if (scrollLocks === 0) {
    previousOverflow = style.overflow;
    style.overflow = "hidden";
  }
  scrollLocks += 1;
  return () => {
    scrollLocks -= 1;
    if (scrollLocks === 0) style.overflow = previousOverflow;
  };
}

const focusableSelector = [
  "button", "a[href]", "input", "textarea", "select", "summary", "[tabindex]", '[contenteditable="true"]',
].join(",");

function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget;
  if (event.defaultPrevented || event.key !== "Tab" ||
      (event.target instanceof Element && event.target.closest("dialog") !== dialog)) return;
  const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)).filter((element) =>
    element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[inert], [hidden]") &&
    element.closest("dialog") === dialog && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === "visible",
  );
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const focused = document.activeElement;
  if (focused === (event.shiftKey ? first : last) || !focusable.some((element) => element === focused)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

function useQueueDialog(lockScroll: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const unlockScroll = useRef<(() => void) | null>(null);
  const backdropPointerDown = useRef(false);

  useEffect(() => () => { unlockScroll.current?.(); }, []);

  function show(initialFocus?: HTMLElement | null, opener?: HTMLElement) {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    trigger.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    dialog.showModal();
    if (lockScroll) unlockScroll.current = lockPageScroll();
    initialFocus?.focus();
    return dialog;
  }

  function finishClose() {
    if (ref.current?.open) return;
    unlockScroll.current?.();
    unlockScroll.current = null;
    trigger.current?.focus({ preventScroll: true });
    trigger.current = null;
    backdropPointerDown.current = false;
  }

  function close() {
    ref.current?.close();
    finishClose();
  }

  function onPointerDown(event: PointerEvent<HTMLDialogElement>) {
    backdropPointerDown.current = event.target === event.currentTarget;
  }

  function clickedBackdrop(event: MouseEvent<HTMLDialogElement>) {
    const clicked = event.target === event.currentTarget && backdropPointerDown.current;
    backdropPointerDown.current = false;
    return clicked;
  }

  return { ref, show, close, finishClose, onPointerDown, clickedBackdrop };
}

function cancelDialog(event: SyntheticEvent<HTMLDialogElement>, requestClose: () => void) {
  if (event.target !== event.currentTarget || event.defaultPrevented) return;
  event.preventDefault();
  requestClose();
}

export function QuickCaptureSheet({
  siteName, triggerLabel = "Add to Queue", initialDraft, onSave, onRecordVoice, onRecordWalkthrough,
  recordPicker: RecordPickerContent, onWatch,
}: QuickCaptureSheetProps) {
  const id = useId();
  const {
    ref: sheetRef, show: showSheet, close: closeSheetDialog, finishClose: finishSheetClose,
    onPointerDown: sheetPointerDown, clickedBackdrop: clickedSheetBackdrop,
  } = useQueueDialog(true);
  const {
    ref: pickerRef, show: showPicker, close: closePickerDialog, finishClose: finishPickerClose,
    onPointerDown: pickerPointerDown, clickedBackdrop: clickedPickerBackdrop,
  } = useQueueDialog(false);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const recording = useRef<Queue2VoiceRecording | null>(null);
  const voiceRequest = useRef(0);
  const saving = useRef(false);
  const operationKey = useRef<string | null>(null);
  const [draft, setDraft] = useState<Queue2CaptureDraft>(() => ({
    text: initialDraft?.text ?? "", context: validatedContext(initialDraft?.context), voice: initialDraft?.voice,
  }));
  const [saveState, setSaveState] = useState<"saving" | "device" | "server" | "error" | null>(null);
  const [pickerContainer, setPickerContainer] = useState<HTMLDialogElement>();
  const [contextError, setContextError] = useState(false);
  const [voiceState, setVoiceState] = useState<"starting" | "recording" | "stopping" | null>(null);
  const [voiceError, setVoiceError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchPrompt, setWatchPrompt] = useState("");
  const [watchNotice, setWatchNotice] = useState("");

  useEffect(() => () => {
    voiceRequest.current += 1;
    recording.current?.discard();
    recording.current = null;
  }, []);

  useEffect(() => {
    const player = audio.current;
    if (!draft.voice || !player) return;
    const url = URL.createObjectURL(draft.voice);
    player.src = url;
    return () => {
      player.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [draft.voice]);

  function updateDraft(patch: Partial<Queue2CaptureDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    operationKey.current = null;
    setSaveState(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || voiceState || (!draft.text.trim() && !draft.voice)) return;
    saving.current = true;
    setSaveState("saving");
    try {
      operationKey.current ??= crypto.randomUUID();
      const result = await onSave(draft, operationKey.current);
      if (result === "server") {
        setDraft({ text: "" });
        setPlaying(false);
        operationKey.current = null;
      }
      setSaveState(result);
    } catch {
      setSaveState("error");
    } finally {
      saving.current = false;
    }
  }

  async function startVoice() {
    if (!onRecordVoice || voiceState || saving.current) return;
    const request = ++voiceRequest.current;
    audio.current?.pause();
    setVoiceError("");
    setVoiceState("starting");
    try {
      const session = await onRecordVoice(draft.voice);
      if (voiceRequest.current !== request) {
        session.discard();
        return;
      }
      recording.current = session;
      setVoiceState("recording");
    } catch {
      if (voiceRequest.current !== request) return;
      setVoiceState(null);
      setVoiceError("Microphone unavailable. You can still type your request.");
    }
  }

  async function stopVoice() {
    const session = recording.current;
    if (!session || voiceState === "stopping") return;
    const request = voiceRequest.current;
    setVoiceState("stopping");
    try {
      const voice = await session.stop();
      if (request === voiceRequest.current) updateDraft({ voice });
    } catch {
      if (request === voiceRequest.current) setVoiceError("The recording could not be saved. You can try again.");
    } finally {
      if (request === voiceRequest.current) {
        session.discard();
        recording.current = null;
        setVoiceState(null);
      }
    }
  }

  function closeSheet() {
    if (voiceState === "stopping") return;
    if (recording.current) {
      void stopVoice().finally(closeSheetDialog);
      return;
    }
    audio.current?.pause();
    voiceRequest.current += 1;
    setVoiceState(null);
    closeSheetDialog();
  }

  function openPicker(event: MouseEvent<HTMLButtonElement>) {
    setContextError(false);
    setPickerContainer(showPicker(null, event.currentTarget));
  }

  function closePicker() {
    closePickerDialog();
    setPickerContainer(undefined);
  }

  function selectContext(candidate?: Queue2RecordContext) {
    const context = validatedContext(candidate);
    if (candidate && !context) {
      setContextError(true);
      return;
    }
    updateDraft({ context });
    closePicker();
  }

  async function togglePlayback() {
    if (!audio.current) return;
    if (playing) {
      audio.current.pause();
      return;
    }
    try {
      await audio.current.play();
    } catch {
      setVoiceError("The recording could not be played.");
    }
  }

  async function watchQueue(minutes: QueueWatchMinutes) {
    if (!onWatch || watchBusy) return;
    setWatchBusy(true);
    setWatchNotice("");
    setWatchPrompt("");
    try {
      const prompt = buildQueueWatchPrompt(siteName, minutes);
      await onWatch(minutes);
      setWatchPrompt(prompt);
    } catch {
      setWatchNotice("Could not prepare the Queue watch. Try again.");
    } finally {
      setWatchBusy(false);
    }
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(watchPrompt);
      setWatchNotice("Prompt copied.");
    } catch {
      setWatchNotice("Select the prompt to copy it.");
    }
  }

  const savingDraft = saveState === "saving";
  const saveNotice = {
    saving: "Saving…", device: "Saved on this device. Retry to send it to your Queue.",
    server: "Saved to your Queue.", error: "Could not save. Your draft is still here.",
  };

  return (
    <>
      <button type="button" className="queue2-trigger" onClick={(event) => showSheet(textInput.current, event.currentTarget)}>
        {triggerLabel}
      </button>
      <dialog ref={sheetRef} className="queue2-dialog" aria-labelledby={`${id}-title`}
        onKeyDown={trapTab} onCancel={(event) => cancelDialog(event, closeSheet)} onClose={finishSheetClose}
        onPointerDown={sheetPointerDown} onClick={(event) => { if (clickedSheetBackdrop(event)) closeSheet(); }}>
        <div className="queue2-panel">
          <header className="queue2-row queue2-heading">
            <h2 id={`${id}-title`}>Quick capture</h2>
            <button type="button" onClick={closeSheet}>Close</button>
          </header>
          <form className="queue2-form" onSubmit={save}>
            <label htmlFor={`${id}-text`}>What would you like your AI to do?</label>
            <textarea id={`${id}-text`} ref={textInput} rows={4} value={draft.text}
              readOnly={savingDraft} onChange={(event) => updateDraft({ text: event.target.value })} />
            {(draft.context || RecordPickerContent) && (
              <div className="queue2-row">
                {draft.context && <span className="queue2-context">{draft.context.kind} · {draft.context.label}</span>}
                {RecordPickerContent && (
                  <button type="button" onClick={openPicker} disabled={savingDraft}>
                    {draft.context ? "Change" : "Add context"}
                  </button>
                )}
              </div>
            )}
            {(onRecordVoice || draft.voice || onRecordWalkthrough) && (
              <div className="queue2-row">
                {onRecordVoice && (voiceState === "recording" ? (
                  <button type="button" onClick={stopVoice}>Stop recording</button>
                ) : (
                  <button type="button" onClick={startVoice} disabled={savingDraft || voiceState !== null}>
                    {voiceState === "starting" ? "Opening microphone…" : voiceState === "stopping" ? "Saving recording…" :
                      draft.voice ? "Resume recording" : "Record voice"}
                  </button>
                ))}
                {draft.voice && (
                  <>
                    <audio ref={audio} hidden
                      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
                    <button type="button" onClick={togglePlayback} disabled={voiceState !== null}>
                      {playing ? "Pause audio" : "Play recording"}
                    </button>
                    <button type="button" disabled={savingDraft || voiceState !== null}
                      onClick={() => { setPlaying(false); updateDraft({ voice: undefined }); }}>
                      Discard recording
                    </button>
                  </>
                )}
                {onRecordWalkthrough && (
                  <button type="button" disabled={voiceState !== null || savingDraft}
                    onClick={() => { closeSheetDialog(); onRecordWalkthrough(); }}>
                    Record a walkthrough
                  </button>
                )}
              </div>
            )}
            {voiceError && <p role="alert">{voiceError}</p>}
            <button className="queue2-primary" type="submit"
              disabled={savingDraft || voiceState !== null || (!draft.text.trim() && !draft.voice)}>
              {saveState === "device" || saveState === "error" ? "Retry save" : "Save to Queue"}
            </button>
            <p className="queue2-notice" role="status">{saveState && saveNotice[saveState]}</p>
          </form>
          {onWatch && (
            <section className="queue2-watch" aria-labelledby={`${id}-watch`}>
              <h3 id={`${id}-watch`}>Watch my queue</h3>
              <div className="queue2-row">
                {QUEUE2_WATCH_MINUTES.map((minutes) => (
                  <button key={minutes} type="button" disabled={watchBusy} onClick={() => watchQueue(minutes)}>
                    {minutes} min
                  </button>
                ))}
              </div>
              {watchPrompt && (
                <>
                  <label htmlFor={`${id}-prompt`}>Prompt for your AI</label>
                  <textarea id={`${id}-prompt`} value={watchPrompt} readOnly rows={4} />
                  <button type="button" onClick={copyPrompt}>Copy prompt</button>
                </>
              )}
              <p className="queue2-notice" role="status">{watchNotice}</p>
            </section>
          )}
        </div>
      </dialog>
      <dialog ref={pickerRef} className="queue2-dialog" aria-labelledby={`${id}-context`}
        onKeyDown={trapTab} onCancel={(event) => cancelDialog(event, closePicker)} onClose={finishPickerClose}
        onPointerDown={pickerPointerDown} onClick={(event) => { if (clickedPickerBackdrop(event)) closePicker(); }}>
        <div className="queue2-panel">
          <header className="queue2-row queue2-heading">
            <h2 id={`${id}-context`}>Record context</h2>
            <button type="button" onClick={closePicker}>Close</button>
          </header>
          {pickerContainer && RecordPickerContent && (
            <RecordPickerContent select={selectContext} close={closePicker} portalContainer={pickerContainer} />
          )}
          {contextError && <p role="alert">Choose a valid record.</p>}
        </div>
      </dialog>
    </>
  );
}
