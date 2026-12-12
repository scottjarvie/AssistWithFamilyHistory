"use client";

import { useCallback, useId, useRef, useState } from "react";
import { confidenceBand, effectiveConfidence, type LegacyConfidence } from "@/lib/vault/confidence";
import { IconTip } from "@/components/design/IconTip";
import { FloatingPanel } from "@/components/design/FloatingPanel";
import { useDismiss } from "@/components/design/useDismiss";

export function ConfidenceBadge(input: {
  confidence?: LegacyConfidence;
  confidenceScore?: number;
  confidenceBasis?: string;
}) {
  const score = effectiveConfidence(input);
  if (score === undefined) return null;
  return <ConfidenceMark score={score} basis={input.confidenceBasis} />;
}

function ConfidenceMark({ score, basis }: { score: number; basis?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId(),
    root = useRef<HTMLSpanElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root, trigger, panel);
  const label = `${confidenceBand(score)} confidence, ${score}/10`;
  return (
    <span ref={root} className="inline-flex align-middle">
      <IconTip label={label}>
        <button
          type="button"
          ref={trigger}
          className="inline-flex size-7 items-center justify-center rounded-full text-primary hover:bg-muted pointer-coarse:size-11"
          aria-label={label}
          aria-controls={id}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="10" cy="10" r="8" opacity=".25" />
            <circle
              cx="10"
              cy="10"
              r="8"
              pathLength="10"
              strokeDasharray={`${score} 10`}
              transform="rotate(-90 10 10)"
            />
            <circle cx="10" cy="10" r="1.5" />
          </svg>
        </button>
      </IconTip>
      <FloatingPanel
        id={id}
        open={open}
        role="dialog"
        ariaLabel="Confidence"
        triggerRef={trigger}
        panelRef={panel}
        className="w-64"
      >
        <strong className="block capitalize">{label}</strong>
        {basis}
      </FloatingPanel>
    </span>
  );
}
