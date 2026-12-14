"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Check, Upload, UserPlus } from "lucide-react";
import { addPersonAction, connectPersonAction, type AddPersonResult, type ConnectPersonResult } from "@/app/app/people/new/actions";
import { loadPeoplePage } from "@/app/app/people/actions";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { draftProblem, fullName, type AddPersonDraft, type Relation } from "@/lib/vault/addPerson";

type Relative = { id: string; name: string };
const EMPTY: AddPersonDraft = { given: "", surname: "", living: "unknown", birth: "", death: "" };
const LIVING = [["living", "Yes"], ["deceased", "No"], ["unknown", "Not sure"]] as const;
const RELATION_OPTIONS = [["child", "child of"], ["parent", "parent of"], ["partner", "spouse or partner of"]] as const;
const SHOWN = 8;

/** Find one person in the tree by name. Shows a short list and says when there are more. */
function RelativePicker({ owner, labelledBy, choose }: { owner: string; labelledBy: string; choose(person: Relative): void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; people: Relative[]; more: boolean } | { query: string; failed: true }>();
  const wanted = query.trim();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const timer = setTimeout(() => {
      loadPeoplePage({ expectedOwner: owner, cursor: null, search: wanted }).then(
        result => {
          if (live) setFound({
            query: wanted,
            people: result.page.slice(0, SHOWN).map(person => ({ id: person._id, name: person.displayName })),
            more: result.page.length > SHOWN || !result.isDone,
          });
        },
        () => { if (live) setFound({ query: wanted, failed: true }); },
      );
    }, 220);
    return () => { live = false; clearTimeout(timer); };
  }, [wanted, owner]);
  const current = found?.query === wanted ? found : undefined;

  return (
    <div>
      <Input type="search" aria-labelledby={labelledBy} placeholder="Type a name in your tree" value={query} autoComplete="off"
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
        className="min-h-11 bg-card" />
      <div aria-live="polite">
        {!wanted ? null : !current ? <p className="py-2 text-sm text-muted-foreground">Searching…</p>
          : "failed" in current ? <p className="py-2 text-sm text-destructive">We couldn&apos;t search just now. You can save without this and connect them later.</p>
          : !current.people.length ? <p className="py-2 text-sm text-muted-foreground">No one by that name yet.</p>
          : <>
            <ul className="mt-1 divide-y divide-border rounded-md border border-border bg-card">
              {current.people.map(person => (
                <li key={person.id}>
                  <button type="button" onClick={() => choose(person)} className="min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-muted [overflow-wrap:anywhere]">{person.name}</button>
                </li>
              ))}
            </ul>
            {current.more ? <p className="pt-2 text-xs text-muted-foreground">More people match. Keep typing to narrow the list.</p> : null}
          </>}
      </div>
    </div>
  );
}

/** Add one person to a tree that already has people in it. Only a name is needed. */
export function AddPersonForm({ vaultOwnerId }: { vaultOwnerId: string }) {
  const id = useId();
  const [draft, setDraft] = useState<AddPersonDraft>(EMPTY);
  const [relation, setRelation] = useState<Relation>("child");
  const [relative, setRelative] = useState<Relative | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AddPersonResult>();
  const [connection, setConnection] = useState<ConnectPersonResult>();
  const heading = useRef<HTMLHeadingElement>(null);
  const given = useRef<HTMLInputElement>(null);
  const saved = result?.status === "saved" ? result : null;

  useEffect(() => { if (saved) heading.current?.focus(); }, [saved]);

  const change = (next: Partial<AddPersonDraft>) => {
    setDraft(current => ({ ...current, ...next }));
    setResult(undefined);
  };

  async function connect(personId: string, person: Relative) {
    try {
      setConnection(await connectPersonAction(personId, relation, person.id, vaultOwnerId));
    } catch {
      setConnection({ status: "unknown", message: "We couldn't confirm the family connection." });
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const problem = draftProblem({ ...draft, given: draft.given.trim(), surname: draft.surname.trim(), birth: draft.birth.trim(), death: draft.death.trim() });
    if (problem) { setResult({ status: "not_saved", message: problem }); return; }
    setBusy(true);
    setConnection(undefined);
    try {
      const next = await addPersonAction(draft, vaultOwnerId);
      if (next.status === "saved" && next.created && relative) await connect(next.personId, relative);
      setResult(next);
    } catch {
      setResult({ status: "unknown", message: "We couldn't confirm the save. Look in People before trying again." });
    } finally {
      setBusy(false);
    }
  }

  async function retryConnection() {
    if (!saved || !relative || busy) return;
    setBusy(true);
    await connect(saved.personId, relative);
    setBusy(false);
  }

  function startAgain() {
    setDraft(EMPTY);
    setRelative(null);
    setResult(undefined);
    setConnection(undefined);
    requestAnimationFrame(() => given.current?.focus());
  }

  if (saved) {
    return (
      <section className="rounded-lg border border-evidence/40 bg-evidence-surface p-5">
        <h2 ref={heading} tabIndex={-1} className="flex items-center gap-2 font-display text-2xl font-semibold outline-none [overflow-wrap:anywhere]">
          <Check className="size-5 shrink-0 text-evidence" aria-hidden="true" />
          {saved.created ? `${saved.name} is in your tree` : `${saved.name} was already saved`}
        </h2>
        {!saved.created ? <p className="mt-2 text-sm">These details were added to the record you already had. Open it to check they belong together.</p> : null}
        {connection?.status === "saved" && relative ? (
          <p className="mt-2 text-sm">Connected as {RELATION_OPTIONS.find(([value]) => value === relation)?.[1]} {relative.name}.</p>
        ) : null}
        {connection && connection.status !== "saved" ? (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-x-3 text-sm">
            <span>{connection.message}</span>
            <Button type="button" variant="outline" className="min-h-11 bg-card" disabled={busy} onClick={retryConnection}>Try the connection again</Button>
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild className="min-h-11"><SafeLink href={saved.href}>Open {saved.name}</SafeLink></Button>
          <Button type="button" variant="outline" className="min-h-11 bg-card" onClick={startAgain}>Add another person</Button>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={save} className="space-y-5" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-given`}>First and middle names</Label>
          <Input ref={given} id={`${id}-given`} value={draft.given} maxLength={100} autoComplete="off" className="min-h-11 bg-card" onChange={event => change({ given: event.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-surname`}>Last name</Label>
          <Input id={`${id}-surname`} value={draft.surname} maxLength={100} autoComplete="off" className="min-h-11 bg-card" onChange={event => change({ surname: event.target.value })} />
        </div>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Are they living?</legend>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {LIVING.map(([value, label]) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-4 text-sm has-checked:border-primary has-checked:bg-evidence-surface has-focus-visible:ring-2 has-focus-visible:ring-ring">
              <input type="radio" name={`${id}-living`} value={value} checked={draft.living === value} onChange={() => change(value === "living" ? { living: value, death: "" } : { living: value })} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-birth`}>Born</Label>
          <Input id={`${id}-birth`} value={draft.birth} maxLength={80} autoComplete="off" placeholder="1884, or about 1884" className="min-h-11 bg-card" onChange={event => change({ birth: event.target.value })} />
        </div>
        {draft.living !== "living" ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-death`}>Died</Label>
            <Input id={`${id}-death`} value={draft.death} maxLength={80} autoComplete="off" placeholder="3 May 1951" className="min-h-11 bg-card"
              onChange={event => change({ death: event.target.value, ...(event.target.value.trim() && draft.living === "unknown" ? { living: "deceased" as const } : {}) })} />
          </div>
        ) : null}
      </div>

      <fieldset>
        <legend id={`${id}-family`} className="text-sm font-medium">Connect to family <span className="font-normal text-muted-foreground">(optional)</span></legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-start">
          <select aria-label="How they are related" value={relation} onChange={event => setRelation(event.target.value as Relation)}
            className="min-h-11 rounded-md border border-input bg-card px-3 text-base md:text-sm">
            {RELATION_OPTIONS.map(([value, label]) => <option key={value} value={value}>They are the {label}</option>)}
          </select>
          {relative ? (
            <div className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-border bg-card pl-3 text-sm">
              <span className="min-w-0 [overflow-wrap:anywhere]">{relative.name}</span>
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => setRelative(null)}>Change</Button>
            </div>
          ) : <RelativePicker owner={vaultOwnerId} labelledBy={`${id}-family`} choose={setRelative} />}
        </div>
      </fieldset>

      {result?.status === "exists" ? (
        <div role="alert" className="rounded-md border border-annotation/30 bg-annotation-surface p-4 text-sm">
          <p className="font-medium">{fullName(draft)} may already be in your tree. Nothing was changed.</p>
          <ul className="mt-1">
            {result.people.map(person => (
              <li key={person.href}><SafeLink href={person.href} className="inline-flex min-h-11 items-center underline underline-offset-4">Open {person.name}{person.birthYear ? `, born ${person.birthYear}` : ""}</SafeLink></li>
            ))}
          </ul>
          <p>{result.people.every(person => person.birthYear) ? "Someone else? Add a middle name or a different birth year to tell them apart." : "Someone else? Add a middle name to tell them apart."}</p>
        </div>
      ) : null}
      {result?.status === "not_saved" || result?.status === "unknown" ? (
        <p role="alert" className="rounded-md border border-destructive/50 bg-destructive-surface p-3 text-sm text-destructive">
          {result.message}{result.status === "unknown" ? <> <SafeLink href="/app/people" className="underline underline-offset-4">Open People</SafeLink></> : null}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Button type="submit" className="min-h-11" disabled={busy}><UserPlus aria-hidden="true" />{busy ? "Saving…" : "Add person"}</Button>
        <Button asChild variant="ghost" className="min-h-11"><SafeLink href="/app/people">Cancel</SafeLink></Button>
        <SafeLink href="/app/imports" className="inline-flex min-h-11 items-center gap-2 px-2 text-sm text-primary underline-offset-4 hover:underline sm:ml-auto"><Upload className="size-4" aria-hidden="true" />Import several people instead</SafeLink>
      </div>
    </form>
  );
}
