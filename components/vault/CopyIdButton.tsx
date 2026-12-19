"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Copies an identifier (e.g. a FamilySearch ID) and says so, or says it could not, for two seconds. */
export function CopyIdButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copied = state === "copied";
  const show = (next: "copied" | "failed") => { setState(next); setTimeout(() => setState("idle"), 2000); };
  return <button type="button" aria-label={copied ? `${label} copied` : `Copy ${label}`} title={copied ? "Copied" : state === "failed" ? `Could not copy. ${label}: ${value}` : `Copy ${label}`}
    onClick={() => { const write = navigator.clipboard?.writeText(value); if (!write) { show("failed"); return; } write.then(() => show("copied"), () => show("failed")); }}
    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground">
    {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
    <span role="status" className="sr-only">{copied ? "Copied" : state === "failed" ? `Could not copy. ${label} is ${value}` : ""}</span>
  </button>;
}
