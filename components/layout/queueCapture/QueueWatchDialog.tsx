"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import type { QueueWatchMinutes } from "@/components/queue2Kit/contract";
import { readQueueWatchOptions, startQueueWatch, stopQueueWatch, type QueueWatchOptions } from "@/lib/queue/watchClient";
import { watchOptionsAfterStop } from "@/lib/queue/quickCapture";
import { safeFormatTimestamp, safeIsoString } from "@/lib/timestamps";

const watchTimeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function formatQueueWatchExpiry(expiresAtMs: number): { iso: string; label: string } | null {
  const iso = safeIsoString(expiresAtMs);
  if (!iso) return null;
  return { iso, label: safeFormatTimestamp(expiresAtMs, watchTimeFormat, iso) };
}

export type WatchDialogRequest = {
  /** Absent when the person only wants to see or stop the current watch. */
  minutes?: QueueWatchMinutes;
  /** Closes the dialog; the opener puts focus back once its control is enabled again. */
  finish(started: boolean): void;
  /** The person followed a link out of the dialog: close it and the sheet behind it. */
  leave(): void;
};

const REFUSALS: Record<string, string> = {
  no_connection: "No connected AI can read your whole Queue yet.",
  choose_connection: "Choose which connection may watch your Queue.",
  connection_unavailable: "That connection can no longer watch your Queue. Choose another.",
  not_ready: "Part of your Queue is ready. Press Start watch again to continue.",
  stale: "Your watch changed in another tab. Close this and try again.",
};

function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab") return;
  const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), a[href]"))
    .filter(element => element.getClientRects().length > 0);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (stops.includes(document.activeElement as HTMLElement) && document.activeElement !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

/**
 * Binds a 15- or 30-minute Queue watch to exactly one AI connection. One
 * eligible connection is used automatically; several need an explicit choice;
 * none is refused with a pointer to AI settings.
 */
export function QueueWatchDialog({ request }: { request: WatchDialogRequest }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState<QueueWatchOptions>();
  const [grantId, setGrantId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const opKey = useRef<string | null>(null);
  const { minutes, finish } = request;
  const leave = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.button) request.leave();
  };

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    if (!modal.open) modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    readQueueWatchOptions().then(data => {
      if (cancelled) return;
      setOptions(data);
      if (data.connections.length === 1) setGrantId(data.connections[0].grantId);
      else if (data.active && data.connections.some(connection => connection.grantId === data.active?.grantId)) setGrantId(data.active.grantId);
    }).catch(() => { if (!cancelled) setMessage("Could not read your connections. Close and try again."); });
    return () => { cancelled = true; };
  }, []);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!options || !minutes || busy) return;
    const several = options.connections.length > 1;
    if (several && !grantId) {
      setMessage(REFUSALS.choose_connection);
      return;
    }
    setBusy(true);
    setMessage("Preparing your Queue…");
    try {
      opKey.current ??= crypto.randomUUID();
      const result = await startQueueWatch({
        minutes, opKey: opKey.current, expectedGeneration: options.generation,
        ...(several ? { grantId } : {}),
        ...(options.active ? { renewHandle: options.active.handle } : {}),
      });
      if (result.ok) {
        finish(true);
        return;
      }
      if (result.reason !== "not_ready") opKey.current = null;
      setMessage(REFUSALS[result.reason] ?? "Could not start the watch. Try again.");
    } catch {
      setMessage("Could not start the watch. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    if (!options?.active || busy) return;
    setBusy(true);
    try {
      const stopped = await stopQueueWatch(options.active.handle);
      if (!stopped) {
        setMessage("Could not stop the watch. Try again.");
        return;
      }
      opKey.current = null;
      setOptions(watchOptionsAfterStop(options, true));
      setMessage("Queue watch stopped.");
    } catch {
      setMessage("Could not stop the watch. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const connections = options?.connections ?? [];
  const activeLabel = options?.active ? connections.find(connection => connection.grantId === options.active?.grantId)?.label : undefined;
  const activeExpiry = options?.active ? formatQueueWatchExpiry(options.active.expiresAtMs) : null;

  return (
    <dialog ref={dialog} className="queue2-dialog" aria-labelledby={id} onKeyDown={trapTab} onCancel={event => {
      event.preventDefault();
      if (!busy) finish(false);
    }}>
      <div className="queue2-panel">
        <header className="queue2-row queue2-heading">
          <h2 id={id}>{minutes ? `Watch for ${minutes} minutes` : "Queue watch"}</h2>
          <button type="button" onClick={() => finish(false)} disabled={busy}>Close</button>
        </header>
        {options?.active ? (
          <div className="queue2-row">
            <p>
              {activeLabel ? `${activeLabel} is watching` : "A watch is running"}
              {activeExpiry ? (
                <>
                  {" "}until{" "}
                  <time dateTime={activeExpiry.iso}>
                    {activeExpiry.label}
                  </time>
                </>
              ) : null}.
            </p>
            <button type="button" onClick={() => void stop()} disabled={busy}>Stop watch</button>
          </div>
        ) : options && !minutes ? <p>No Queue watch is running.</p> : null}
        {minutes && options && (connections.length === 0 ? (
          <p>
            {REFUSALS.no_connection} <Link href="/app/settings/ai" onClick={leave}>Connect an AI</Link> with access to your whole Queue, then try again.
          </p>
        ) : (
          <form className="queue2-form" onSubmit={start}>
            {connections.length === 1 ? (
              <p>Only <strong>{connections[0].label}</strong> will be able to read this watch.</p>
            ) : (
              <fieldset className="queue2-form" disabled={busy}>
                <legend>Which connection may watch your Queue?</legend>
                {connections.map(connection => (
                  <label key={connection.grantId} className="queue2-choice">
                    <input type="radio" name={`${id}-connection`} value={connection.grantId}
                      checked={grantId === connection.grantId}
                      onChange={() => { opKey.current = null; setGrantId(connection.grantId); }} />
                    <span>{connection.label}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <button className="queue2-primary" type="submit" disabled={busy || (connections.length > 1 && !grantId)}>
              {options.active ? "Replace watch" : "Start watch"}
            </button>
          </form>
        ))}
        <p className="queue2-notice" role="status">{message || (!options ? "Reading connections…" : "")}</p>
      </div>
    </dialog>
  );
}
