"use client";

import { useState, type FormEvent } from "react";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { GEDCOM_MAX_BYTES } from "@/lib/import/gedcomLimits";
import type { GedcomImportResult } from "@/lib/import/gedcom";

export function GedcomImportCard() {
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
    <Card className="mb-8 border-border bg-card">
      <CardHeader>
        <CardTitle>Import GEDCOM (.ged)</CardTitle>
        <CardDescription>Bring in people, relationships, events, and sources from a GEDCOM 5.5.1 or 7.0 file. New records are private and marked harvested, and imported links start as proposed for review.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form onSubmit={submit} aria-busy={busy} className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 gap-1 text-sm font-medium text-foreground">
            GEDCOM file
            <input type="file" name="gedcom" accept=".ged" required disabled={busy}
              className="min-h-11 max-w-full rounded-md border border-edge p-2 file:mr-2 file:font-medium"
              aria-describedby="gedcom-file-help" />
            <span id="gedcom-file-help" className="font-normal text-muted-foreground">Up to 3 MiB. Reusing the same file avoids duplicates.</span>
          </label>
          <Button type="submit" disabled={busy}>{busy ? "Importing…" : "Import GEDCOM"}</Button>
        </form>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && (
          <div role="status" className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">
            <p>Added {result.added.person} people, {result.added.relationship} relationships, {result.added.event} events, and {result.added.source} sources.</p>
            {result.existing > 0 && <p>{result.existing} records or links were already in the vault.</p>}
            {result.skipped > 0 && <p>{result.skipped} records or links could not be imported.</p>}
            {result.ignoredReferences > 0 && <p>{result.ignoredReferences} references could not be resolved within the file.</p>}
            {result.shortenedFields > 0 && <p>{result.shortenedFields} long fields or name lists were shortened to fit the vault.</p>}
            <p className="mt-2">
              <SafeLink href="/app/atlas?proposed=1" className="font-medium text-primary underline underline-offset-4">
                Explore imported tree in Visual Atlas (showing proposed links) →
              </SafeLink>
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
