"use client";

import { useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { IconTip } from "@/components/design";

/** An address to paste somewhere else: one line, with a copy button inside the field. */
export function CopyConnectionText({ label, value }: { label: string; value: string }) {
  const id = useId();
  const text = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<boolean>();

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard access can be refused. Leave the address selected for a manual copy.
      text.current?.focus();
      text.current?.select();
      setCopied(document.execCommand("copy"));
    }
  }

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-sm font-semibold">{label}</label>
      <div className="mt-2 flex min-w-0 items-center rounded-md border border-border bg-background focus-within:ring-2 focus-within:ring-ring">
        <input ref={text} id={id} value={value} readOnly onFocus={event => event.currentTarget.select()}
          className="min-h-11 min-w-0 flex-1 bg-transparent pl-3 font-mono text-[clamp(.7rem,3.1vw,.875rem)] text-foreground outline-none" />
        <IconTip label="Copy address">
          <button type="button" onClick={copy} aria-label="Copy address" className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-muted">
            {copied ? <Check className="size-4 text-evidence" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          </button>
        </IconTip>
      </div>
      <p role="status" className="mt-1 text-sm text-muted-foreground empty:hidden">{copied === undefined ? "" : copied ? "Copied" : "Copy the selected address."}</p>
    </div>
  );
}
