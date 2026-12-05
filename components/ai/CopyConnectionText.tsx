"use client";

import { useRef, useState } from "react";

export function CopyConnectionText({ label, value }: { label: string; value: string }) {
  const text = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus(`${label} copied.`);
    } catch {
      text.current?.focus();
      text.current?.select();
      setStatus("Copy the selected text.");
    }
  }

  return (
    <div className="space-y-2">
      <label className="block text-sm font-semibold">
        {label}
        <textarea
          ref={text}
          rows={2}
          value={value}
          readOnly
          className="mt-2 block min-h-11 w-full min-w-0 resize-none field-sizing-content rounded-md border bg-background px-3 py-2.5 font-mono text-sm break-all text-foreground"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={copy}
          className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
        >
          Copy address
        </button>
        <span role="status" className="text-sm text-muted-foreground">{status}</span>
      </div>
    </div>
  );
}
