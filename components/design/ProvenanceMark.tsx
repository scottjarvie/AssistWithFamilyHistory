"use client";

import { useCallback, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isValidTimestampMs, safeFormatTimestamp, safeIsoString } from "@/lib/timestamps";
import { cn } from "@/lib/utils";
import { IconTip } from "./IconTip";
import { FloatingPanel } from "./FloatingPanel";
import { useDismiss } from "./useDismiss";

/**
 * Ink & Pencil trust grammar.
 *   sourced    crisp ink dot: a source supports it
 *   unsourced  dashed pencil stroke: written down, not yet sourced
 *   conflict   red pencil ≠: sources disagree
 *   hearsay    quotation marks: family memory or lore
 * Each mark differs in shape as well as colour, and always has a label.
 */
export type TrustStatus = "sourced" | "unsourced" | "conflict" | "hearsay";

export const TRUST_STATUS_LABELS: Record<TrustStatus, string> = {
  sourced: "Sourced",
  unsourced: "Not sourced yet",
  conflict: "Competing claims",
  hearsay: "Family memory / hearsay",
};

/** The one-line trust summary shown at the top of a Source Loupe. */
export function trustSummary(status: TrustStatus, sourceCount = 0): string {
  if (status === "sourced") {
    if (sourceCount <= 0) return TRUST_STATUS_LABELS.sourced;
    return `Verified by ${sourceCount} source${sourceCount === 1 ? "" : "s"}`;
  }
  return TRUST_STATUS_LABELS[status];
}

const MARK_PATHS: Record<TrustStatus, ReactNode> = {
  sourced: <circle cx="8" cy="8" r="3" fill="currentColor" />,
  unsourced: <path d="M2.5 8h11" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" strokeLinecap="round" />,
  conflict: <path d="M3.5 6h9 M3.5 10h9 M10.5 3l-5 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />,
  hearsay: <path d="M4.5 4.5c-1.3.6-2 1.7-2 3.2V10h3V7.5h-1.4c.1-.8.5-1.4 1.1-1.7z M10.5 4.5c-1.3.6-2 1.7-2 3.2V10h3V7.5h-1.4c.1-.8.5-1.4 1.1-1.7z" fill="currentColor" />,
};

const MARK_TONE: Record<TrustStatus, string> = {
  sourced: "text-ink",
  unsourced: "text-pencil",
  conflict: "text-red-pencil",
  hearsay: "text-hearsay",
};

/** Bare decorative glyph for a trust status (no label). Use inside labelled controls and legends. */
export function TrustGlyph({ status, className }: { status: TrustStatus; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true" data-trust={status} className={cn("inline-block shrink-0", MARK_TONE[status], className)}>
      {MARK_PATHS[status]}
    </svg>
  );
}

export type TrustMarkProps = {
  status: TrustStatus;
  /** Overrides the default label, e.g. "Birth date not sourced yet". */
  label?: string;
  /** Show the hover tip (default true). */
  tip?: boolean;
  className?: string;
};

/** A labelled trust mark: an image with an accessible name, plus a hover tip. */
export function TrustMark({ status, label, tip = true, className }: TrustMarkProps) {
  const name = label ?? TRUST_STATUS_LABELS[status];
  const mark = (
    <span role="img" aria-label={name} data-trust-mark={status} className={cn("inline-flex size-4 items-center justify-center", className)}>
      <TrustGlyph status={status} />
    </span>
  );
  return tip ? <IconTip label={name}>{mark}</IconTip> : mark;
}

export type ProvenanceOrigin = "familysearch" | "gedcom" | "manual" | "ai" | "capture" | "import";

export const MICRO_JACK_16_PATH =
  "M5 0h6a3 3 0 0 1 3 3v1h.7A1.3 1.3 0 0 1 16 5.3v1.4A1.3 1.3 0 0 1 14.7 8H14v1a3 3 0 0 1-3 3H9v3a1 1 0 0 1-2 0v-3H5a3 3 0 0 1-3-3V8h-.7A1.3 1.3 0 0 1 0 6.7V5.3A1.3 1.3 0 0 1 1.3 4H2V3a3 3 0 0 1 3-3ZM5 3.5v2a1 1 0 0 0 2 0v-2a1 1 0 0 0-2 0ZM9 4v1a1 1 0 0 0 2 0V4a1 1 0 0 0-2 0ZM5.1 8h5.8q.6 0 .5.6Q10.9 11 8 11T4.6 8.6Q4.5 8 5.1 8Z";

export const PROVENANCE_ORIGINS: Record<ProvenanceOrigin, { label: string; explanation: string; path: string }> = {
  familysearch: {
    label: "From FamilySearch",
    explanation: "Brought in from the FamilySearch tree. FamilySearch is where the claim came from, not proof of it.",
    path: "M8 14V8 M8 10L4 6.5 M8 8l3.5-3.5 M4 6.5a2 2 0 1 1 0-.01 M11.5 4.5a2 2 0 1 1 0-.01 M5 14h6",
  },
  gedcom: {
    label: "From a GEDCOM file",
    explanation: "Imported from a family-tree file. The file's own sources travel with it when it had any.",
    path: "M4 2h6l3 3v9H4z M10 2v3h3 M6 8h5 M6 10.5h5 M6 13h3",
  },
  manual: {
    label: "Entered by hand",
    explanation: "Typed in by you or someone you share the vault with.",
    path: "M3 13l1-3.5 7-7 2.5 2.5-7 7z M9.5 4l2.5 2.5",
  },
  ai: {
    label: "AI-assisted",
    explanation: "Added through an AI connection. It stays pencilled in until a person reviews it.",
    path: MICRO_JACK_16_PATH,
  },
  capture: {
    label: "Captured from a web page",
    explanation: "Saved from a page you opened with the browser capture tool.",
    path: "M2 4h12v9H2z M2 6.5h12 M4 5.2h.01 M5.5 9h5 M5.5 11h3",
  },
  import: {
    label: "Imported",
    explanation: "Brought in from another file or service.",
    path: "M8 2v8 M5 7l3 3 3-3 M3 11v2h10v-2",
  },
};

const MINUTE_MS = 60_000;
const RELATIVE_CUTOFF_MINUTES = 30 * 1440;

const provenanceDateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const currentMinute = () => Math.floor(Date.now() / MINUTE_MS);
const serverMinute = () => 0;

export function subscribeProvenanceTime(value: number, update: () => void) {
  if (!isValidTimestampMs(value)) return () => {};
  const stopMinute = Math.floor(value / MINUTE_MS) + RELATIVE_CUTOFF_MINUTES;
  if (currentMinute() >= stopMinute) {
    return () => {};
  }
  let timer: ReturnType<typeof setInterval> | null = setInterval(() => {
    if (currentMinute() >= stopMinute && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    update();
  }, MINUTE_MS);
  return () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function ProvenanceTime({ value }: { value: number }) {
  const valid = isValidTimestampMs(value);
  const subscribe = useCallback(
    (update: () => void) => (valid ? subscribeProvenanceTime(value, update) : () => {}),
    [valid, value],
  );
  const now = useSyncExternalStore(subscribe, currentMinute, serverMinute);
  const iso = safeIsoString(value);
  if (!valid || !iso) return null;
  const minutes = now - Math.floor(value / MINUTE_MS);
  const label = minutes < 0 || minutes >= RELATIVE_CUTOFF_MINUTES
    ? safeFormatTimestamp(value, provenanceDateFormat, iso.slice(0, 10))
    : minutes < 1 ? "now"
    : minutes < 60 ? `${minutes}m ago`
    : minutes < 1440 ? `${Math.floor(minutes / 60)}h ago`
    : `${Math.floor(minutes / 1440)}d ago`;
  return <time className="self-center whitespace-nowrap text-xs tabular-nums text-muted-foreground" dateTime={iso} title={iso}>{label}</time>;
}

export type ProvenanceIconProps = {
  timestamp?: number;
  origin: ProvenanceOrigin;
  /** Extra specifics, e.g. "smith-tree.ged · 12 Mar 2025" or "Reviewed". */
  detail?: ReactNode;
  className?: string;
};

/** Quiet origin icon that explains "How this got here" in a small popover. */
export function ProvenanceIcon({ origin, detail, timestamp, className }: ProvenanceIconProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root, trigger, panel);
  const info = PROVENANCE_ORIGINS[origin];

  return (
    <span ref={root} className={cn("relative inline-flex items-center gap-1", className)}>
      <IconTip label={info.label} suppressed={open}>
        <button
          ref={trigger}
          type="button"
          aria-label={`How this got here: ${info.label}`}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(value => !value)}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {origin === "ai" ? (
            <svg
              viewBox="0 0 16 16"
              width={16}
              height={16}
              fill="currentColor"
              fillRule="evenodd"
              aria-hidden="true"
              data-micro-jack=""
              className="size-4 shrink-0"
              style={{ width: 16, height: 16 }}
            >
              <path d={MICRO_JACK_16_PATH} />
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-3.5 shrink-0">
              <path d={info.path} />
            </svg>
          )}
        </button>
      </IconTip>
      {timestamp != null && <ProvenanceTime value={timestamp} />}
      <FloatingPanel
        id={panelId}
        open={open}
        role="dialog"
        ariaLabel="How this got here"
        triggerRef={trigger}
        panelRef={panel}
        align="start"
        className="w-[min(18rem,calc(100vw-1rem))]"
      >
        <span className="block text-xs font-medium text-muted-foreground">How this got here</span>
        <span className="mt-0.5 block font-semibold text-foreground">{info.label}</span>
        <span className="mt-1 block text-muted-foreground">{info.explanation}</span>
        {detail ? <span className="mt-2 block border-t border-border-subtle pt-2 text-foreground">{detail}</span> : null}
      </FloatingPanel>
    </span>
  );
}
