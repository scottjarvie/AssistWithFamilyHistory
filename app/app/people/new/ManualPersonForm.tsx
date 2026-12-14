"use client";

import { useRef, useState, type FormEvent } from "react";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type SaveResult = { personId: string } | { error: string };

export function ManualPersonForm({ saveAction }: { saveAction: (form: FormData) => Promise<SaveResult> }) {
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<SaveResult | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setResult(null);
    try {
      const saved = await saveAction(new FormData(event.currentTarget));
      setResult(saved);
      if ("error" in saved) submitting.current = false;
    } catch {
      setResult({ error: "We couldn’t confirm the save. Check People before trying again to avoid a duplicate." });
      submitting.current = false;
    } finally {
      setSaving(false);
    }
  }

  if (result && "personId" in result) {
    return (
      <div className="mt-6 space-y-4">
        <p role="status" className="text-ink">Person added to your private workspace.</p>
        <Button asChild className="min-h-11">
          <SafeLink href={`/app/people/${encodeURIComponent(result.personId)}`}>Open person</SafeLink>
        </Button>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={submit} className="mt-6 space-y-6">
      <fieldset disabled={saving} className="space-y-5 border-y border-border-subtle py-6">
        <legend className="sr-only">Person details</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="given">Given name</Label>
            <Input id="given" name="given" autoComplete="off" maxLength={100} className="min-h-11 bg-card" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="surname">Family or last name</Label>
            <Input id="surname" name="surname" autoComplete="off" maxLength={100} className="min-h-11 bg-card" />
          </div>
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-ink">Are they living?</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {([["living", "Living"], ["deceased", "Deceased"], ["unknown", "Not sure"]] as const).map(([value, label]) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 border border-border bg-card px-4 text-sm font-medium has-checked:border-primary has-checked:bg-evidence-surface">
                <input type="radio" name="status" value={value} defaultChecked={value === "unknown"} />
                {label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-sm text-pencil">“Not sure” keeps their status unknown and gives them the same privacy protections as a living person.</p>
        </fieldset>
      </fieldset>
      {result && <p role="alert" className="text-sm text-destructive">{result.error}</p>}
      <Button type="submit" disabled={saving} className="min-h-11">{saving ? "Adding…" : "Add person"}</Button>
    </form>
  );
}
