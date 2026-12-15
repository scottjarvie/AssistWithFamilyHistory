"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Check, Copy } from "lucide-react";

type CopyState = "idle" | "copied" | "blocked";

/** Visible words and accessible name move together: the name always starts with what is shown. */
export function copyButtonCopy(state: CopyState, noun: string) {
  const visible = state === "copied" ? "Copied" : "Copy";
  return { visible, label: `${visible} — ${noun}` };
}

/**
 * An address to paste somewhere else. The address always sits on one unbroken
 * line, sized to its own box (container query units) so nothing clips or scrolls
 * from 320px up. Copy sits beside it when there is room and below it when not.
 */
export function CopyConnectionText({ label, value, noun = "connection address" }: { label: string; value: string; noun?: string }) {
  const id = useId();
  const text = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<CopyState>("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 4000);
    return () => clearTimeout(timer);
  }, [state]);

  const selectText = () => {
    text.current?.focus();
    text.current?.select();
  };

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      // Clipboard access can be refused. Leave the address selected for a manual copy.
      selectText();
      setState(document.execCommand?.("copy") ? "copied" : "blocked");
    }
  }

  const button = copyButtonCopy(state, noun);
  const fit = { "--fit-chars": value.length + 1 } as CSSProperties;

  return (
    <div className="min-w-0 max-w-full">
      <label htmlFor={id} className="block text-sm font-semibold">{label}</label>
      <div className="mt-2 flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <div className="fit-line rounded-md border border-border bg-background focus-within:ring-2 focus-within:ring-ring" style={fit}>
          <input ref={text} id={id} value={value} readOnly spellCheck={false} onFocus={event => event.currentTarget.select()}
            data-fit-line className="fit-line-text min-h-11 bg-transparent text-foreground outline-none" />
        </div>
        <button type="button" onClick={copy} aria-label={button.label}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
          {state === "copied" ? <Check className="size-4 text-evidence" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          {button.visible}
        </button>
      </div>
      <div role="status" className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground empty:hidden">
        {state === "copied" ? "Copied" : state === "blocked" ? <>
          <span className="min-w-0 [overflow-wrap:anywhere]">Copying is blocked here. Select the address and copy it yourself.</span>
          <button type="button" onClick={selectText} className="inline-flex min-h-11 shrink-0 items-center rounded-md px-2 font-medium text-primary underline underline-offset-4">Select text</button>
        </> : null}
      </div>
    </div>
  );
}
