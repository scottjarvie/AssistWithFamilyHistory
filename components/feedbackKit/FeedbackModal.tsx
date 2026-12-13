// assist-feedback-kit-ui v2.1.1 sha256:9a5d004e80fa447d2f331c6c6fd56192aeaa0ee64266b3a9f808ae644fe05a1b
// Synced from assistwithlife shared/feedback-kit/FeedbackModal.tsx. Do not edit here; change it upstream and re-sync.
"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  FEEDBACK_ATTACHMENT_MAX_COUNT, FEEDBACK_ATTACHMENT_MIME_TYPES, type FeedbackAttachmentRef,
  FEEDBACK_BUG_TOPICS, FEEDBACK_CHOICES, FEEDBACK_MAX_MESSAGE, withFeedbackTopic,
  type FeedbackAttachmentUploader, type FeedbackBugTopic, type FeedbackKind, type FeedbackProduct,
} from "./contract";
import "./feedback-kit.css";

export const FEEDBACK_UI_VERSION = "2.1.1";

export const FEEDBACK_TITLE = "Give us feedback";
export const FEEDBACK_SUBLINE = "We make the site better with your feedback";

const HELPERS: Partial<Record<FeedbackKind, string>> = {
  idea: "We're rapidly expanding features with help from our users' ideas.",
  bug: "We'll fix this quickly if you can explain the issue.",
};

export interface FeedbackFormProps {
  sourceProductId: FeedbackProduct;
  sourceRouteKey?: string;
  endpoint?: string;
  initialKind?: FeedbackKind;
  supportEmail?: string;
  supportHref?: string;
  /** An example in the message box, in a person's own voice. */
  placeholder?: string;
  /** Supplying an uploader enables the optional picker. */
  onUploadAttachment?: FeedbackAttachmentUploader;
}

function FeedbackGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg className="feedback-glyph" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d="M5 5h14v11H9l-4 4V5zm4 4h6m-6 3h4" />
    </svg>
  );
}

export function FeedbackForm({
  sourceProductId, sourceRouteKey, endpoint = "/api/feedback",
  initialKind = "idea", supportEmail = "support@assistwithlife.com", supportHref = `mailto:${supportEmail}`,
  placeholder, onUploadAttachment,
}: FeedbackFormProps) {
  const id = useId();
  const submissionId = useRef<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const uploaded = useRef(new Map<File, FeedbackAttachmentRef>());
  useEffect(() => () => abort.current?.abort(), []);
  const busy = useRef(false);
  const [kind, setKind] = useState<FeedbackKind>(initialKind);
  const [topic, setTopic] = useState<FeedbackBugTopic | null>(null);
  const [sending, setSending] = useState(false);
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const helper = HELPERS[kind];

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError("");
    const form = Object.fromEntries(new FormData(event.currentTarget));
    submissionId.current ??= crypto.randomUUID();
    const attachments: FeedbackAttachmentRef[] = [];
    const files = Array.from(picker.current?.files ?? []);
    try {
      if (onUploadAttachment && files.length && !form.website) {
        if (files.length > FEEDBACK_ATTACHMENT_MAX_COUNT) {
          setError("Choose up to five images.");
          return;
        }
        abort.current = new AbortController();
        const signal = AbortSignal.any([abort.current.signal, AbortSignal.timeout(120_000)]);
        for (const file of files) {
          const ref = uploaded.current.get(file) ?? await onUploadAttachment(file, { signal });
          uploaded.current.set(file, ref);
          attachments.push(ref);
        }
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          ...form, ...(attachments.length ? { attachments } : {}), message: withFeedbackTopic(String(form.message ?? ""), kind === "bug" ? topic : null),
          sourceProductId, sourceRouteKey,
          submissionId: submissionId.current, submissionChannel: "web",
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json();
      if (!response.ok || typeof result.ticketNumber !== "string") {
        // A refused reference must be replaced, even if the picker hasn't changed.
        if (attachments.length && (response.status === 400 || response.status === 403)) uploaded.current.clear();
        setError(typeof result.message === "string" ? result.message : "Feedback could not be sent. Please try again.");
        return;
      }
      uploaded.current.clear();
      setReference(result.ticketNumber);
    } catch {
      setError(files.length && attachments.length < files.length ? "Image upload failed. Check the files and try again." : "Feedback could not be sent. Please try again.");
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
          <button type="button" className="feedback-link" onClick={() => { submissionId.current = null; setTopic(null); setReference(""); }}>
            Send another message
          </button>
        </div>
      ) : (
        <form className="feedback-form" method="post" action={endpoint} onSubmit={send} onChange={() => { if (!busy.current) submissionId.current = null; }}>
          <fieldset disabled={sending} aria-label={FEEDBACK_TITLE}>
            <div className="feedback-options" role="radiogroup" aria-label="Kind of feedback">
              {FEEDBACK_CHOICES.map((choice) => (
                <label key={choice.kind}>
                  <input type="radio" name="kind" value={choice.kind} checked={kind === choice.kind} onChange={() => setKind(choice.kind)} />
                  <span>{choice.label}</span>
                </label>
              ))}
            </div>
            {helper ? <p id={`${id}-helper`} className="feedback-helper">{helper}</p> : null}
            {kind === "bug" ? (
              <div className="feedback-topics" role="group" aria-label="What went wrong (optional)">
                {FEEDBACK_BUG_TOPICS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className="feedback-topic"
                    aria-pressed={topic === option}
                    onClick={() => { submissionId.current = null; setTopic(topic === option ? null : option); }}
                  >
                    {option}
                  </button>
                ))}
              </div>
            ) : null}
            <label htmlFor={`${id}-message`}>Message</label>
            <textarea id={`${id}-message`} name="message" rows={5} maxLength={FEEDBACK_MAX_MESSAGE} placeholder={placeholder} aria-describedby={helper ? `${id}-helper` : undefined} required />
            <label htmlFor={`${id}-email`}>Reply email <span className="feedback-muted">(optional)</span></label>
            <input id={`${id}-email`} name="replyEmail" type="email" autoComplete="email" maxLength={254} />
            {onUploadAttachment && <>
              <label htmlFor={`${id}-images`}>Images (optional, up to 5, 10 MB each)</label>
              <input id={`${id}-images`} type="file" multiple ref={picker}
                accept={FEEDBACK_ATTACHMENT_MIME_TYPES.join(",")} onChange={() => uploaded.current.clear()} />
            </>}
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

export interface FeedbackModalProps extends FeedbackFormProps {
  triggerClassName?: string;
  /** The words on the opening button. */
  triggerLabel?: string;
  /** Replaces the whole button content: text with a decorative icon, for example. */
  trigger?: ReactNode;
  /** The dialog's heading. */
  title?: string;
}

export function FeedbackModal({ triggerClassName = "", triggerLabel = "Feedback", trigger = triggerLabel, title = FEEDBACK_TITLE, ...form }: FeedbackModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <>
      <button type="button" className={`feedback-link ${triggerClassName}`} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>{trigger}</button>
      <dialog ref={dialog} className="feedback-dialog" aria-labelledby={id}>
        <div className="feedback-dialog-heading">
          <h2 id={id}>{title}</h2>
          <button type="button" className="feedback-close" aria-label="Close" title="Close" onClick={() => dialog.current?.close()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <FeedbackForm {...form} />
      </dialog>
    </>
  );
}

/** A plain footer or rail link. It says "Give us feedback" unless `label` says otherwise. */
export function FeedbackFooterLink({ href = "/feedback", className = "", label = FEEDBACK_TITLE }: { href?: string; className?: string; label?: string }) {
  return <a className={`feedback-link ${className}`} href={href}>{label}</a>;
}

/**
 * The footer's visual "Give us feedback" block (Taste Law 34). It replaces the old
 * "Questions or account help: support@…" sentence; the address stays as a quiet second line.
 */
export function FeedbackFooterBlock({
  href = "/feedback", supportEmail = "support@assistwithlife.com", supportHref = `mailto:${supportEmail}`, className = "",
}: { href?: string; supportEmail?: string; supportHref?: string; className?: string }) {
  return (
    <div className={`feedback-block ${className}`}>
      <a className="feedback-block-main" href={href}>
        <FeedbackGlyph size={24} />
        <span>
          <strong>{FEEDBACK_TITLE}</strong>{" "}
          <span className="feedback-block-sub">{FEEDBACK_SUBLINE}</span>
        </span>
      </a>
      <a className="feedback-block-email" href={supportHref}>{supportEmail}</a>
    </div>
  );
}

/** The profile menu row. It says "Give us feedback" unless `triggerLabel` says otherwise. Pass `subline={false}` where the menu is too narrow for a second line. */
export function FeedbackUserMenuButton({ subline = true, triggerLabel = FEEDBACK_TITLE, ...props }: FeedbackModalProps & { subline?: boolean }) {
  return (
    <FeedbackModal
      trigger={
        <span className="feedback-menu-item">
          <FeedbackGlyph size={18} />
          <span>
            {triggerLabel}
            {subline ? <>{" "}<span className="feedback-menu-sub">{FEEDBACK_SUBLINE}</span></> : null}
          </span>
        </span>
      }
      {...props}
    />
  );
}
