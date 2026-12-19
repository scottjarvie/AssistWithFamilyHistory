"use client";
import { useState } from "react";
import { formatBytes } from "@/convex/lib/usageLimits/core";

type Table = Record<string, number>;

/** "free 1 GB · pro 50 GB": a byte table in units a person reads at a glance. */
function readable(table: Table | undefined): string {
  const entries = Object.entries(table ?? {});
  return entries.length ? entries.map(([name, value]) => `${name} ${typeof value === "number" ? formatBytes(value) : String(value)}`).join(" · ") : "None set";
}

/** What a typed JSON table will save, in human units, or why it can't be read yet. */
export function policyPreview(text: string): string | null {
  if (!text.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "Not a table yet: use {\"name\": bytes}.";
    const entries = Object.entries(parsed as Record<string, unknown>);
    const bad = entries.filter(([, value]) => value !== null && !(typeof value === "number" && Number.isFinite(value) && value >= 0)).map(([name]) => name);
    if (bad.length) return `Use a number of bytes or null for: ${bad.join(", ")}.`;
    return `Will save: ${entries.map(([name, value]) => `${name} ${value === null ? "removed" : formatBytes(value as number)}`).join(" · ") || "nothing"}`;
  } catch {
    return "Not valid JSON yet.";
  }
}

/** Policy tables accept future plan names without a code change. Values are bytes. */
export function UsagePolicyEditor({ counterId, current }: { counterId?: string; current?: { planStoredBytes?: Table; maxFileBytes?: Table } }) {
  const [plans, setPlans] = useState(""), [caps, setCaps] = useState(""), [reason, setReason] = useState(""), [message, setMessage] = useState("");
  const plansPreview = policyPreview(plans), capsPreview = policyPreview(caps);
  return (
    <form className="space-y-4 p-6" onSubmit={async (e) => {
      e.preventDefault();
      try {
        const limits = { ...(plans ? { planStoredBytes: JSON.parse(plans) } : {}), ...(caps ? { maxFileBytes: JSON.parse(caps) } : {}) };
        const r = await fetch("/api/usage-limits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ counterId, limits, reason }) });
        setMessage(r.ok ? "Saved." : "Could not save policy.");
      } catch {
        setMessage("Enter a JSON table of names and byte counts.");
      }
    }}>
      <h3>Plan allowances and file caps {counterId ? "for this account" : "for the site"}</h3>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-muted-foreground">Stored allowance by plan</dt><dd className="font-semibold">{readable(current?.planStoredBytes)}</dd></div>
        <div><dt className="text-muted-foreground">Largest file by kind</dt><dd className="font-semibold">{readable(current?.maxFileBytes)}</dd></div>
      </dl>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm">Exact values (JSON, bytes)</summary>
        <p>Current plan table</p><pre>{JSON.stringify(current?.planStoredBytes ?? {}, null, 2)}</pre>
        <p>Current file caps</p><pre>{JSON.stringify(current?.maxFileBytes ?? {}, null, 2)}</pre>
      </details>
      <p>Enter changed keys only. Blank leaves values unchanged; null removes a key.</p>
      <label className="block">Plan table (JSON, bytes)
        <textarea className="block min-h-11 w-full border p-2 text-base" value={plans} onChange={(e) => setPlans(e.target.value)} placeholder={'{"free": …, "pro": …}'} />
      </label>
      {plansPreview ? <p className="text-sm text-muted-foreground" aria-live="polite">{plansPreview}</p> : null}
      <label className="block">File caps (JSON, bytes; web, image, original)
        <textarea className="block min-h-11 w-full border p-2 text-base" value={caps} onChange={(e) => setCaps(e.target.value)} />
      </label>
      {capsPreview ? <p className="text-sm text-muted-foreground" aria-live="polite">{capsPreview}</p> : null}
      <label className="block">Reason<input required className="block min-h-11 border p-2 text-base" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button className="min-h-11 border px-4" disabled={!reason.trim()}>Save policy tables</button><p role="status">{message}</p>
    </form>
  );
}
