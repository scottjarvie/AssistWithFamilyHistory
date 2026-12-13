"use client";

import { useRef, useState } from "react";
import { IconActionButton } from "@/components/tasteKit/TasteKit";

/**
 * A verbatim prompt with a corner copy icon (Taste Laws 18 and 30). If the
 * clipboard is unavailable, the prompt is selected so it can be copied by hand.
 */
export function CopyPrompt({ text, name = "prompt" }: { text: string; name?: string }) {
  const body = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState("");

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
    <div className="relative mt-3">
      <pre ref={body} className="whitespace-pre-wrap break-words border-l-2 border-pencil-stroke bg-surface-2 py-3 pr-14 pl-4 font-mono text-[0.8125rem] leading-6 text-ink">{text}</pre>
      {/* The kit button is position: relative (unlayered), so the wrapper does the placing. */}
      <div className="absolute top-1 right-1">
        <IconActionButton
          icon={status === "Copied" ? "check" : "copy"}
          label={`Copy ${name}`}
          tip={status || "Copy"}
          onClick={copy}
        />
      </div>
      <span role="status" aria-live="polite" className="sr-only">{status}</span>
    </div>
  );
}
