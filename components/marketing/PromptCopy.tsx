"use client";

import { useEffect, useRef, useState } from "react";

export function PromptCopy({ text }: { text: string }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [status, setStatus] = useState("");
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(text);
      setStatus("Copied");
    } catch {
      setStatus("Select text");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(""), 4500);
  }
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        className="min-h-11 rounded-full border border-border-strong px-4 text-sm font-semibold text-primary hover:bg-muted"
        onClick={copy}
      >
        <span role="status">{status || "Copy"}</span>
      </button>
      {status === "Select text" && (
        <span className="ml-2 self-center text-xs text-muted-foreground">Copy the quote manually.</span>
      )}
    </span>
  );
}
