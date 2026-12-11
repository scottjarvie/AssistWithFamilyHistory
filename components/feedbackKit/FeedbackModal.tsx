// assist-feedback-kit-ui v1.0.0 sha256:4cc146415a74917589652e80e5d7702dc93dd91a6d85b548eac5a46a384cf689
// Synced from assistwithlife shared/feedback-kit/FeedbackModal.tsx. Do not edit here; change it upstream and re-sync.
"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { FEEDBACK_KINDS, FEEDBACK_MAX_MESSAGE, type FeedbackKind, type FeedbackProduct } from "./contract";
import "./feedback-kit.css";

export const FEEDBACK_UI_VERSION = "1.0.0";

export interface FeedbackFormProps {
  sourceProductId: FeedbackProduct;
  sourceRouteKey?: string;
  endpoint?: string;
  initialKind?: FeedbackKind;
  supportEmail?: string;
  supportHref?: string;
}

export function FeedbackForm({
  sourceProductId, sourceRouteKey, endpoint = "/api/feedback",
  initialKind = "general", supportEmail = "support@assistwithlife.com", supportHref = `mailto:${supportEmail}`,
}: FeedbackFormProps) {
  const id = useId();
  const submissionId = useRef<string | null>(null);
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    submissionId.current ??= crypto.randomUUID();
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          ...Object.fromEntries(form), sourceProductId, sourceRouteKey,
          submissionId: submissionId.current, submissionChannel: "web",
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json();
      if (!response.ok || typeof result.ticketNumber !== "string") {
        setError(typeof result.message === "string" ? result.message : "Feedback could not be sent. Please try again.");
        return;
      }
      setReference(result.ticketNumber);
    } catch {
      setError("Feedback could not be sent. Please try again.");
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <div className="feedback-kit">
      {reference ? (
        <div className="feedback-receipt" role="status">
          <strong>Feedback sent</strong>
          <p>Keep this reference for follow-up <b>{reference}</b>.</p>
          <button type="button" className="feedback-link" onClick={() => { submissionId.current = null; setReference(""); }}>
            Send another message
          </button>
        </div>
      ) : (
        <form className="feedback-form" method="post" action={endpoint} onSubmit={send} onChange={() => { if (!busy.current) submissionId.current = null; }}>
          <fieldset disabled={sending}>
            <legend>What is your message about?</legend>
            <div className="feedback-options">
              {Object.entries(FEEDBACK_KINDS).map(([kind, label]) => (
                <label key={kind}>
                  <input type="radio" name="kind" value={kind} defaultChecked={kind === initialKind} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <label htmlFor={`${id}-message`}>Message</label>
            <textarea id={`${id}-message`} name="message" rows={6} maxLength={FEEDBACK_MAX_MESSAGE} required />
            <label htmlFor={`${id}-email`}>Reply email <span className="feedback-muted">(optional)</span></label>
            <input id={`${id}-email`} name="replyEmail" type="email" autoComplete="email" maxLength={254} />
            <div hidden>
              <label>Website <input name="website" type="text" tabIndex={-1} autoComplete="off" /></label>
            </div>
            <button className="feedback-send" type="submit">{sending ? "Sending…" : "Send"}</button>
          </fieldset>
          {error && <p className="feedback-error" role="alert">{error}</p>}
        </form>
      )}
      <p className="feedback-fallback">Prefer email? <a href={supportHref}>{supportEmail}</a></p>
    </div>
  );
}

export function FeedbackModal(props: FeedbackFormProps & { triggerClassName?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <>
      <button type="button" className={`feedback-link ${props.triggerClassName ?? ""}`} onClick={() => dialog.current?.showModal()}>Feedback</button>
      <dialog ref={dialog} className="feedback-dialog" aria-labelledby={id}>
        <div className="feedback-dialog-heading">
          <h2 id={id}>Feedback</h2>
          <button type="button" className="feedback-link" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <FeedbackForm {...props} />
      </dialog>
    </>
  );
}

export function FeedbackFooterLink({ href = "/feedback", className = "" }: { href?: string; className?: string }) {
  return <a className={`feedback-link ${className}`} href={href}>Feedback</a>;
}

export function FeedbackUserMenuButton(props: FeedbackFormProps & { triggerClassName?: string }) {
  return <FeedbackModal {...props} />;
}
