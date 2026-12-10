"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export function CopyPrompt({ text }: { text: string }) {
  const body = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Prompt copied.");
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
    <>
      <pre ref={body} className="mt-3 whitespace-pre-wrap break-words rounded bg-muted p-3 text-sm text-foreground">{text}</pre>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={copy}>Copy prompt</Button>
        <span role="status" className="text-sm text-muted-foreground">{status}</span>
      </div>
    </>
  );
}
