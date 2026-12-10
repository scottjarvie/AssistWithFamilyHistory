"use client";

import { useState, type FormEvent } from "react";
import { PROVENANCE_ORIGINS } from "@/components/design";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { GEDCOM_MAX_BYTES } from "@/lib/import/gedcomLimits";
import type { GedcomImportResult } from "@/lib/import/gedcom";

/**
 * GEDCOM intake lane. Parsing, validation and the import itself stay on
 * `/api/import/gedcom`; this lane only checks the file name and size limit,
 * posts the bytes, and reports the counts the server returns.
 */
export function GedcomImportCard({ step }: { step?: number } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<GedcomImportResult | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setResult(null);
    const file = new FormData(event.currentTarget).get("gedcom");
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".ged") || file.size === 0 || file.size > GEDCOM_MAX_BYTES) {
      setError("Choose a .ged file up to 3 MiB.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/import/gedcom", { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } });
      const data = await response.json();
      if (response.ok) setResult(data);
      else setError(data.error ?? "The GEDCOM could not be read.");
    } catch {
      setError("The import was interrupted. You can retry with the same file.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="gedcom-heading" className="min-w-0">
      <h3 id="gedcom-heading" className="flex items-baseline gap-2 font-display text-xl font-semibold text-ink">
        {typeof step === "number" ? <span className="figure text-base text-pencil" aria-hidden="true">{step}</span> : null}
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 self-center text-primary">
          <path d={PROVENANCE_ORIGINS.gedcom.path} />
        </svg>
        <span className="min-w-0">Import GEDCOM (.ged)</span>
      </h3>
      <p className="mt-2 text-sm leading-6 text-pencil">Bring in people, relationships, events, and sources from a GEDCOM 5.5.1 or 7.0 file. New records are private and marked harvested, and imported links start as proposed for review.</p>
      <form onSubmit={submit} aria-busy={busy} className="mt-4 flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 flex-1 basis-56 gap-1.5 text-sm font-semibold text-ink">
          GEDCOM file
          <input type="file" name="gedcom" accept=".ged" required disabled={busy}
            className="min-h-11 w-full max-w-full rounded-md border border-border bg-surface-1 p-1.5 text-sm font-normal text-ink file:mr-3 file:min-h-8 file:rounded file:border-0 file:bg-surface-2 file:px-3 file:font-medium file:text-ink disabled:opacity-60"
            aria-describedby="gedcom-file-help" />
          <span id="gedcom-file-help" className="font-normal text-pencil">Up to 3 MiB. Reusing the same file avoids duplicates.</span>
        </label>
        <Button type="submit" disabled={busy} className="min-h-11 pointer-fine:min-h-9">{busy ? "Importing…" : "Import GEDCOM"}</Button>
      </form>
      {error && <p role="alert" className="mt-3 border-l-2 border-destructive pl-3 text-sm text-destructive">{error}</p>}
      {result && (
        <div role="status" className="mt-4 space-y-1 border-l-2 border-evidence pl-3 text-sm text-ink">
          <p className="figure">Added {result.added.person} people, {result.added.relationship} relationships, {result.added.event} events, and {result.added.source} sources.</p>
          {result.existing > 0 && <p className="figure text-pencil">{result.existing} records or links were already in the vault.</p>}
          {result.skipped > 0 && <p className="figure text-annotation">{result.skipped} records or links could not be imported.</p>}
          {result.ignoredReferences > 0 && <p className="figure text-pencil">{result.ignoredReferences} references could not be resolved within the file.</p>}
          {result.shortenedFields > 0 && <p className="figure text-pencil">{result.shortenedFields} long fields or name lists were shortened to fit the vault.</p>}
          <p className="pt-1">
            <SafeLink href="/app/atlas?proposed=1" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 pointer-fine:min-h-8">
              Explore imported tree in Visual Atlas (showing proposed links) →
            </SafeLink>
          </p>
        </div>
      )}
    </section>
  );
}
