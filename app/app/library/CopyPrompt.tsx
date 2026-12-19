"use client";

import { useRef, useState } from "react";
import { Check, Copy, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { joinPlain, promptScope } from "./promptScope";

/**
 * A verbatim prompt with a labelled Copy prompt button (icon + word), an
 * optional plain-language scope summary above it, and readable body text
 * that can be made larger. The whole prompt is always shown. If the
 * clipboard is unavailable, the prompt is selected so it can be copied by hand.
 */
export function CopyPrompt({ text, name = "prompt", tools }: { text: string; name?: string; tools?: readonly string[] }) {
  const body = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState("");
  const [large, setLarge] = useState(false);
  const scope = tools ? promptScope(tools, text) : null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied");
    } catch {
      const selection = window.getSelection();
      if (body.current && selection) {
        const range = document.createRange();
        range.selectNodeContents(body.current);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setStatus("Copy the selected prompt.");
    }
  }

  return (
    <div className="mt-2">
      {scope ? (
        <dl className="grid gap-x-3 gap-y-1 text-sm leading-6 sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="font-semibold text-ink">Reads</dt>
          <dd className="text-pencil">{scope.reads.length ? joinPlain(scope.reads) : "Only what you paste into the chat"}</dd>
          <dt className="font-semibold text-ink">Saves</dt>
          <dd className="text-pencil">{scope.saves.length ? `${joinPlain(scope.saves)}, to your private vault` : "Nothing. It only answers in the chat"}</dd>
          <dt className="font-semibold text-ink">You review</dt>
          <dd className="text-pencil">
            Nothing runs until you paste and send it.
            {scope.saves.length ? " Possible matches, conflicts and living people wait for your decision in the Queue." : ""}
            {scope.steps > 1 ? ` ${scope.steps} steps.` : ""}
          </dd>
        </dl>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="min-h-11" aria-label={name === "prompt" ? "Copy prompt" : `Copy prompt for ${name.replace(/^(?:prompt|skill): /, "")}`} onClick={copy}>
          {status === "Copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {status === "Copied" ? "Copied" : "Copy prompt"}
        </Button>
        <Button type="button" variant="ghost" className="min-h-11" aria-pressed={large} onClick={() => setLarge(!large)}>
          <Type aria-hidden="true" />
          Larger text
        </Button>
        <span role="status" aria-live="polite" className={status === "Copied" ? "sr-only" : "text-sm text-pencil"}>{status}</span>
      </div>
      <pre ref={body} className={`mt-2 whitespace-pre-wrap break-words border-l-2 border-pencil-stroke bg-surface-2 py-3 pr-4 pl-4 font-sans text-ink ${large ? "text-lg leading-8" : "text-[0.9375rem] leading-7"}`}>{text}</pre>
    </div>
  );
}
