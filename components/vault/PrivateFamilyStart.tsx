"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Link2, LockKeyhole, PencilLine, Sparkles } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type LivingState = "" | "living" | "deceased";
type Relationship = "parent" | "child" | "partner";
type Stage = "details" | "review" | "saved";

type PersonDraft = {
  given: string;
  surname: string;
  living: LivingState;
};

type SavedStart = {
  personPath: string;
  startingPersonId: string;
  relatedPersonId: string;
  relationshipId: string;
};

const emptyPerson: PersonDraft = { given: "", surname: "", living: "" };

function displayName(person: PersonDraft) {
  return [person.given.trim(), person.surname.trim()].filter(Boolean).join(" ");
}

function relationshipSentence(first: string, second: string, relationship: Relationship) {
  if (relationship === "parent") return `${second} is ${first}'s parent.`;
  if (relationship === "child") return `${second} is ${first}'s child.`;
  return `${second} is ${first}'s spouse or partner.`;
}

function PersonFields({
  heading,
  person,
  onChange,
}: {
  heading: string;
  person: PersonDraft;
  onChange: (next: PersonDraft) => void;
}) {
  const fieldPrefix = heading === "First person" ? "first" : "related";
  return (
    <fieldset className="border border-[#d8c7a7] dark:border-border bg-[#fffaf2] dark:bg-card p-5 shadow-[0_12px_30px_rgba(70,55,35,0.06)] sm:p-6">
      <legend className="px-2 font-[family-name:var(--font-cormorant-garamond)] text-2xl font-semibold text-stone-900 dark:text-foreground">
        {heading}
      </legend>
      <div className="mt-2 grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${fieldPrefix}-given`}>Given name</Label>
          <Input
            id={`${fieldPrefix}-given`}
            value={person.given}
            onChange={(event) => onChange({ ...person, given: event.target.value })}
            autoComplete="off"
            maxLength={100}
            className="min-h-11 bg-white dark:bg-background"
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${fieldPrefix}-surname`}>Family or last name <span className="text-stone-600 dark:text-muted-foreground">(optional)</span></Label>
          <Input
            id={`${fieldPrefix}-surname`}
            value={person.surname}
            onChange={(event) => onChange({ ...person, surname: event.target.value })}
            autoComplete="off"
            maxLength={100}
            className="min-h-11 bg-white dark:bg-background"
          />
        </div>
      </div>
      <fieldset className="mt-5">
        <legend className="text-sm font-medium text-stone-900 dark:text-foreground">Are they living?</legend>
        <p className="mt-1 text-sm leading-6 text-stone-600 dark:text-muted-foreground">Choose explicitly. Family History never guesses from age or dates.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(["living", "deceased"] as const).map((value) => (
            <label
              key={value}
              className={`flex min-h-12 cursor-pointer items-center gap-3 border px-4 py-3 text-sm font-medium transition ${
                person.living === value
                  ? "border-[#234d5e] dark:border-primary bg-[#e7f0ed] dark:bg-[#22352d] text-[#173c49] dark:text-foreground"
                  : "border-stone-200 dark:border-border bg-white dark:bg-background text-stone-700 dark:text-foreground hover:border-[#c57d39]"
              }`}
            >
              <input
                type="radio"
                name={`${fieldPrefix}-living`}
                value={value}
                checked={person.living === value}
                onChange={() => onChange({ ...person, living: value })}
                required
              />
              {value === "living" ? "Yes, living" : "No, deceased"}
            </label>
          ))}
        </div>
      </fieldset>
    </fieldset>
  );
}

/** The page introduction shared by the real route and its dev-only fixture. */
export function PrivateFirstStartIntro() {
  return (
    <>
      <SafeLink href="/app" className="mb-6 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-stone-600 dark:text-muted-foreground hover:text-stone-900 dark:hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back to workspace</SafeLink>
      <header className="mb-8 max-w-4xl">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#9f5a2d] dark:text-[#e2aa7c]">Private first start</p>
        <h1 className="mt-3 font-[family-name:var(--font-cormorant-garamond)] text-5xl font-semibold leading-[0.95] text-stone-900 dark:text-foreground sm:text-6xl">Begin with two people who belong together.</h1>
        <p className="mt-5 max-w-3xl text-base leading-8 text-stone-600 dark:text-muted-foreground sm:text-lg">One person and one known relationship are enough to make the workspace useful. You stay in control of what counts as evidence, what stays private, and whether your AI receives a handoff.</p>
      </header>
    </>
  );
}

type HandoffStatus = "not_requested" | "sending" | "waiting" | "refused" | "unconfirmed";

const SAVE_FAILED = "Nothing was saved. Please try again.";
const SAVE_UNCONFIRMED =
  "We could not confirm the save. Try again: the same request is reused, so it cannot create a second copy.";
const REVIEW_FRESH = "Nothing has been written yet. Correct anything now, or cancel without leaving a record.";
const REVIEW_UNCONFIRMED =
  "An earlier save could not be confirmed, so it may already be in your workspace. Saving again reuses that request and cannot create a second copy.";
const REVIEW_UNCONFIRMED_CHANGED =
  "An earlier save could not be confirmed, so it may already be in your workspace. You changed the details, so saving now sends a new request, not the earlier one. Check People first to confirm whether the earlier save arrived.";
// Retrying never resends the family records, and reuses the original Queue
// key, so it cannot add a second handoff. Never send people to re-create it.
const HANDOFF_REFUSED =
  "Your family records are saved. Your optional AI handoff was not added to Your Queue. You can retry just the handoff.";
const HANDOFF_UNCONFIRMED =
  "Your family records are saved. We could not confirm whether your optional AI handoff reached Your Queue. Retrying reuses the same request, so it cannot add a second handoff.";

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await response.json();
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isRecordId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Only a well-formed Queue success proves the handoff exists. */
function isQueueItemSaved(value: Record<string, unknown> | null) {
  const item = value?.item as Record<string, unknown> | null | undefined;
  return Boolean(value && value.success === true && item && typeof item === "object" && isRecordId(item._id));
}

function isSavedStart(value: Record<string, unknown> | null): value is Record<string, unknown> & SavedStart {
  return Boolean(
    value &&
      value.success === true &&
      isRecordId(value.startingPersonId) &&
      isRecordId(value.relatedPersonId) &&
      isRecordId(value.relationshipId) &&
      value.personPath === `/app/people/${encodeURIComponent(value.startingPersonId)}`,
  );
}

export function PrivateFamilyStart() {
  const [stage, setStage] = useState<Stage>("details");
  const [startingPerson, setStartingPerson] = useState<PersonDraft>(emptyPerson);
  const [relatedPerson, setRelatedPerson] = useState<PersonDraft>(emptyPerson);
  const [relationship, setRelationship] = useState<Relationship>("parent");
  const [createHandoff, setCreateHandoff] = useState(false);
  const [directive, setDirective] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoffStatus, setHandoffStatus] = useState<HandoffStatus>("not_requested");
  const [saved, setSaved] = useState<SavedStart | null>(null);
  // One operation per reviewed draft. A retry after an unconfirmed or failed
  // save reuses it, so the server replays the first write instead of making a
  // second pair of people. Correcting the details starts a new operation.
  const [operationId, setOperationId] = useState<string | null>(null);
  // Every operation whose outcome is unknown. Only a confirmed, well-formed
  // success clears this; a later definite refusal does not, because a refusal
  // that never reached the server says nothing about an earlier attempt.
  const [unconfirmedOperations, setUnconfirmedOperations] = useState<string[]>([]);
  // The same rule for the one optional handoff key of this saved start.
  const handoffUnconfirmed = useRef(false);
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const handoffStatusRef = useRef<HTMLParagraphElement>(null);
  // Focus moves run after React commits the new screen. A frame callback can
  // fire before an update scheduled after an await has rendered, and would
  // focus the outgoing heading instead.
  const focusStageHeading = useRef(false);
  const focusHandoffStatus = useRef(false);

  useEffect(() => {
    if (!focusStageHeading.current) return;
    focusStageHeading.current = false;
    stageHeading.current?.focus();
  }, [stage]);

  useEffect(() => {
    if (!focusHandoffStatus.current || handoffStatus === "sending") return;
    focusHandoffStatus.current = false;
    handoffStatusRef.current?.focus();
  }, [handoffStatus]);

  const firstName = displayName(startingPerson) || "the first person";
  const secondName = displayName(relatedPerson) || "the related person";
  const detailsComplete =
    Boolean(startingPerson.given.trim()) &&
    Boolean(relatedPerson.given.trim()) &&
    Boolean(startingPerson.living) &&
    Boolean(relatedPerson.living) &&
    (!createHandoff || Boolean(directive.trim()));

  function moveTo(next: Stage) {
    if (next === "details") setOperationId(null);
    focusStageHeading.current = true;
    setStage(next);
    setError(null);
  }

  function currentOperationId() {
    if (operationId) return operationId;
    const created = crypto.randomUUID();
    setOperationId(created);
    return created;
  }

  function markUnconfirmed(id: string) {
    setUnconfirmedOperations((ids) => (ids.includes(id) ? ids : [...ids, id]));
  }

  /** Sends only the optional Queue handoff for records that are already saved. */
  async function sendHandoff(start: SavedStart, operationId: string): Promise<boolean> {
    setHandoffStatus("sending");
    try {
      const queueResponse = await fetch("/api/queue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          directive: directive.trim(),
          requestedOutcome: `Leave a sourced finding in the private workspace for ${firstName} and ${secondName}.`,
          context: [
            { kind: "person", refId: start.startingPersonId },
            { kind: "person", refId: start.relatedPersonId },
            { kind: "relationship", refId: start.relationshipId },
          ],
          idempotencyKey: `${operationId}:first-handoff`,
        }),
      });
      const result = await readJson(queueResponse);
      if (queueResponse.ok && isQueueItemSaved(result)) {
        handoffUnconfirmed.current = false;
        setHandoffStatus("waiting");
        return true;
      }
      // A definite refusal of this try cannot clear an earlier unknown one.
      if (!queueResponse.ok && result?.outcome === "not_saved" && !handoffUnconfirmed.current) {
        setHandoffStatus("refused");
        return false;
      }
      handoffUnconfirmed.current = true;
      setHandoffStatus("unconfirmed");
      return false;
    } catch {
      // The request may have reached the Queue before the connection dropped.
      handoffUnconfirmed.current = true;
      setHandoffStatus("unconfirmed");
      return false;
    }
  }

  async function retryHandoff() {
    if (!saved || !operationId || handoffStatus === "sending") return;
    focusHandoffStatus.current = true;
    await sendHandoff(saved, operationId);
  }

  async function saveStart() {
    if (!detailsComplete || isSaving) return;
    setIsSaving(true);
    setError(null);
    const attemptId = currentOperationId();
    let start: SavedStart;
    try {
      let response: Response;
      try {
        response = await fetch("/api/first-start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            operationId: attemptId,
            startingPerson: {
              given: startingPerson.given,
              surname: startingPerson.surname || undefined,
              living: startingPerson.living === "living",
            },
            relatedPerson: {
              given: relatedPerson.given,
              surname: relatedPerson.surname || undefined,
              living: relatedPerson.living === "living",
            },
            relationship,
          }),
        });
      } catch {
        // The request may or may not have reached the server.
        markUnconfirmed(attemptId);
        setError(SAVE_UNCONFIRMED);
        return;
      }
      const result = await readJson(response);
      if (!response.ok || !isSavedStart(result)) {
        // Only the route's explicit not_saved refusal proves this try wrote
        // nothing. Anything else, including a success without the saved ids
        // or a bare gateway error, is unknown: keep the operation for retry.
        if (!response.ok && result?.outcome === "not_saved") {
          const error = typeof result.error === "string" && result.error ? result.error : null;
          if (unconfirmedOperations.length === 0) {
            const details = typeof result.details === "string" ? result.details : "";
            setError(error ? [error, details].filter(Boolean).join(" ") : SAVE_FAILED);
          } else {
            // Never "nothing was saved": an earlier try may have landed.
            setError(
              `This try did not go through${error ? `: ${error}` : "."} ${
                unconfirmedOperations.includes(attemptId)
                  ? "The earlier save still could not be confirmed. Saving again reuses that request."
                  : "An earlier save still could not be confirmed. Check People before trying again."
              }`,
            );
          }
        } else {
          markUnconfirmed(attemptId);
          setError(SAVE_UNCONFIRMED);
        }
        return;
      }
      start = {
        personPath: result.personPath,
        startingPersonId: result.startingPersonId,
        relatedPersonId: result.relatedPersonId,
        relationshipId: result.relationshipId,
      };
    } finally {
      setIsSaving(false);
    }

    // The family records are saved from here on. Nothing below can undo or
    // hide that: the optional handoff succeeds or fails on its own.
    setSaved(start);
    setUnconfirmedOperations([]);
    setHandoffStatus(createHandoff ? "sending" : "not_requested");
    moveTo("saved");
    if (createHandoff) await sendHandoff(start, attemptId);
  }

  // "same": the pending operation is the only uncertain one, so saving again
  // replays it. "changed": the details (and operation) changed since then.
  const reviewUncertainty =
    unconfirmedOperations.length === 0
      ? "none"
      : unconfirmedOperations.length === 1 && unconfirmedOperations[0] === operationId
        ? "same"
        : "changed";

  if (stage === "saved" && saved) {
    return (
      <section className="border border-[#b8cbbf] dark:border-border bg-[#f7fbf8] dark:bg-card p-6 shadow-[0_24px_60px_rgba(35,77,94,0.12)] sm:p-8">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#234d5e] text-[#f7f3e8] dark:bg-primary dark:text-primary-foreground">
          <Check className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 ref={stageHeading} tabIndex={-1} className="mt-5 font-[family-name:var(--font-cormorant-garamond)] text-4xl font-semibold text-stone-900 dark:text-foreground outline-none">
          Your first family connection is saved.
        </h2>
        <p className="mt-3 max-w-2xl leading-7 text-stone-600 dark:text-muted-foreground">
          {relationshipSentence(firstName, secondName, relationship)} Both people now live in your normal private workspace. This is a starting statement, not sourced evidence yet.
        </p>
        {handoffStatus === "sending" ? (
          <p role="status" className="mt-4 border-l-2 border-[#c57d39] pl-4 text-sm leading-6 text-stone-700 dark:text-foreground">
            Your family records are saved. Adding your chosen handoff to Your Queue…
          </p>
        ) : null}
        {handoffStatus === "waiting" ? (
          <p ref={handoffStatusRef} tabIndex={-1} role="status" className="mt-4 border-l-2 border-[#c57d39] pl-4 text-sm leading-6 text-stone-700 dark:text-foreground outline-none">
            Your chosen handoff is waiting in Your Queue. Nothing runs until your AI picks it up.
          </p>
        ) : null}
        {handoffStatus === "refused" || handoffStatus === "unconfirmed" ? (
          <div className="mt-4 border border-amber-300 dark:border-[#e2aa7c]/50 bg-amber-50 dark:bg-[#33281f] p-4 text-sm leading-6 text-amber-900 dark:text-foreground">
            <p ref={handoffStatusRef} tabIndex={-1} role="alert" className="outline-none">{handoffStatus === "refused" ? HANDOFF_REFUSED : HANDOFF_UNCONFIRMED}</p>
            <Button type="button" variant="outline" onClick={retryHandoff} className="mt-3 min-h-11 bg-white dark:bg-background">
              Retry the AI handoff only
            </Button>
          </div>
        ) : null}
        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <Button asChild className="min-h-11 bg-[#234d5e] text-[#f7f3e8] dark:bg-primary dark:text-primary-foreground hover:bg-[#173c49] dark:hover:bg-primary/90">
            <SafeLink href={saved.personPath}>Open {firstName}&apos;s workspace <ArrowRight className="ml-2 h-4 w-4" /></SafeLink>
          </Button>
          {createHandoff ? (
            <Button asChild variant="outline" className="min-h-11 bg-white dark:bg-background">
              <SafeLink href="/app/queue">Open Your Queue</SafeLink>
            </Button>
          ) : (
            <Button asChild variant="outline" className="min-h-11 bg-white dark:bg-background">
              <SafeLink href="/ai">Connect your AI later</SafeLink>
            </Button>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_330px]">
      <section>
        <div className="mb-6 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.18em] text-stone-600 dark:text-muted-foreground" aria-label={`Step ${stage === "details" ? 1 : 2} of 2`}>
          <span className={stage === "details" ? "text-[#234d5e] dark:text-primary" : "text-stone-600 dark:text-muted-foreground"}>1 · People</span>
          <span aria-hidden="true">—</span>
          <span className={stage === "review" ? "text-[#234d5e] dark:text-primary" : "text-stone-600 dark:text-muted-foreground"}>2 · Review</span>
        </div>

        {stage === "details" ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (detailsComplete) moveTo("review");
            }}
            className="space-y-6"
          >
            <div>
              <h2 ref={stageHeading} tabIndex={-1} className="font-[family-name:var(--font-cormorant-garamond)] text-4xl font-semibold text-stone-900 dark:text-foreground outline-none">
                Who belongs in this first connection?
              </h2>
              <p className="mt-2 max-w-2xl leading-7 text-stone-600 dark:text-muted-foreground">Names and living status are enough. Dates, places, sources, and details can come later.</p>
            </div>

            <PersonFields heading="First person" person={startingPerson} onChange={setStartingPerson} />

            <fieldset className="border-y border-[#d8c7a7] dark:border-border py-6">
              <legend className="px-2 font-[family-name:var(--font-cormorant-garamond)] text-2xl font-semibold text-stone-900 dark:text-foreground">Their known relationship</legend>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {([
                  ["parent", "Their parent"],
                  ["child", "Their child"],
                  ["partner", "Spouse or partner"],
                ] as const).map(([value, label]) => (
                  <label key={value} className={`flex min-h-12 cursor-pointer items-center gap-3 border px-4 py-3 text-sm font-medium ${relationship === value ? "border-[#234d5e] dark:border-primary bg-[#e7f0ed] dark:bg-[#22352d] text-[#173c49] dark:text-foreground" : "border-stone-200 dark:border-border bg-white dark:bg-background text-stone-700 dark:text-foreground hover:border-[#c57d39]"}`}>
                    <input type="radio" name="relationship" value={value} checked={relationship === value} onChange={() => setRelationship(value)} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>

            <PersonFields heading="Related person" person={relatedPerson} onChange={setRelatedPerson} />

            <fieldset className="border border-[#d8c7a7] dark:border-border bg-[#f3ede0] dark:bg-secondary p-5 sm:p-6">
              <legend className="px-2 font-[family-name:var(--font-cormorant-garamond)] text-2xl font-semibold text-stone-900 dark:text-foreground">Would you like to leave this for your AI?</legend>
              <label className="mt-2 flex min-h-12 cursor-pointer items-start gap-3 text-sm leading-6 text-stone-700 dark:text-foreground">
                <input type="checkbox" className="mt-1" checked={createHandoff} onChange={(event) => setCreateHandoff(event.target.checked)} />
                <span><strong className="text-stone-900 dark:text-foreground">Create an optional Queue handoff.</strong> Leave this off to save only the family records. Your AI receives nothing unless you choose this.</span>
              </label>
              {createHandoff ? (
                <div className="mt-4 space-y-2">
                  <Label htmlFor="handoff-directive">What should your AI help with?</Label>
                  <Textarea id="handoff-directive" value={directive} onChange={(event) => setDirective(event.target.value)} maxLength={4000} rows={4} required placeholder="Find and compare sources that could support this relationship. Save a sourced finding, and keep uncertainty visible." className="bg-white dark:bg-background" />
                  <p className="text-xs leading-5 text-stone-600 dark:text-muted-foreground">This creates a private Queue directive attached to the two people and their relationship. It does not start work by itself.</p>
                </div>
              ) : null}
            </fieldset>

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Button asChild variant="ghost" className="min-h-11">
                <SafeLink href="/app">Cancel</SafeLink>
              </Button>
              <Button type="submit" disabled={!detailsComplete} className="min-h-11 bg-[#234d5e] text-[#f7f3e8] dark:bg-primary dark:text-primary-foreground hover:bg-[#173c49] dark:hover:bg-primary/90">
                Review this connection <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </div>
          </form>
        ) : (
          <section className="border border-[#d8c7a7] dark:border-border bg-[#fffaf2] dark:bg-card p-6 shadow-[0_24px_60px_rgba(70,55,35,0.1)] sm:p-8">
            <h2 ref={stageHeading} tabIndex={-1} className="font-[family-name:var(--font-cormorant-garamond)] text-4xl font-semibold text-stone-900 dark:text-foreground outline-none">Review before saving</h2>
            <p className="mt-2 leading-7 text-stone-600 dark:text-muted-foreground">{reviewUncertainty === "none" ? REVIEW_FRESH : reviewUncertainty === "same" ? REVIEW_UNCONFIRMED : REVIEW_UNCONFIRMED_CHANGED}</p>
            {reviewUncertainty === "changed" ? (
              <SafeLink href="/app/people" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-[#234d5e] dark:text-primary underline underline-offset-4">
                Check People for the earlier save
              </SafeLink>
            ) : null}

            <div className="relative mt-8 grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
              <div className="border border-stone-200 dark:border-border bg-white dark:bg-background p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-600 dark:text-muted-foreground">First person</p>
                <p className="mt-2 font-[family-name:var(--font-cormorant-garamond)] text-3xl font-semibold text-stone-900 dark:text-foreground">{displayName(startingPerson)}</p>
                <p className="mt-1 text-sm text-stone-600 dark:text-muted-foreground">{startingPerson.living === "living" ? "Living" : "Deceased"}</p>
              </div>
              <div className="flex h-11 items-center justify-center rounded-full bg-[#234d5e] text-[#f7f3e8] dark:bg-primary dark:text-primary-foreground px-4 text-xs font-semibold uppercase tracking-[0.12em]">
                <Link2 className="mr-2 h-4 w-4" /> {relationship}
              </div>
              <div className="border border-stone-200 dark:border-border bg-white dark:bg-background p-5">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-stone-600 dark:text-muted-foreground">Related person</p>
                <p className="mt-2 font-[family-name:var(--font-cormorant-garamond)] text-3xl font-semibold text-stone-900 dark:text-foreground">{displayName(relatedPerson)}</p>
                <p className="mt-1 text-sm text-stone-600 dark:text-muted-foreground">{relatedPerson.living === "living" ? "Living" : "Deceased"}</p>
              </div>
            </div>
            <p className="mt-4 text-center text-sm font-medium text-stone-700 dark:text-foreground">{relationshipSentence(firstName, secondName, relationship)}</p>

            <div className="mt-7 grid gap-3 border-y border-[#d8c7a7] dark:border-border py-5 text-sm leading-6 text-stone-700 dark:text-foreground sm:grid-cols-2">
              <p className="flex gap-3"><LockKeyhole className="mt-0.5 h-5 w-5 shrink-0 text-[#234d5e] dark:text-primary" /><span><strong>Private by default.</strong> This does not share or publish either person.</span></p>
              <p className="flex gap-3"><PencilLine className="mt-0.5 h-5 w-5 shrink-0 text-[#9f5a2d] dark:text-[#e2aa7c]" /><span><strong>A starting statement.</strong> It remains visibly unsourced until evidence is attached.</span></p>
              <p className="flex gap-3 sm:col-span-2"><Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#c57d39]" /><span><strong>{createHandoff ? "Chosen handoff." : "No AI handoff."}</strong> {createHandoff ? "Your directive will wait in Your Queue after these records save." : "No family details will be sent to an AI. You can choose that later."}</span></p>
            </div>

            {error ? <p role="alert" className="mt-5 border border-rose-300 dark:border-[#d86c56]/60 bg-rose-50 dark:bg-[#3a201c] p-4 text-sm leading-6 text-rose-900 dark:text-foreground">{error}</p> : null}

            <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button asChild variant="ghost" className="min-h-11"><SafeLink href="/app">Cancel</SafeLink></Button>
                <Button type="button" variant="outline" disabled={isSaving} onClick={() => moveTo("details")} className="min-h-11 bg-white dark:bg-background">
                  <ArrowLeft className="mr-2 h-4 w-4" /> Correct details
                </Button>
              </div>
              <Button type="button" disabled={isSaving} onClick={saveStart} className="min-h-11 bg-[#234d5e] text-[#f7f3e8] dark:bg-primary dark:text-primary-foreground hover:bg-[#173c49] dark:hover:bg-primary/90">
                {isSaving ? "Saving privately…" : "Save this private connection"}
              </Button>
            </div>
          </section>
        )}
      </section>

      <aside className="h-fit border-t-4 border-[#c57d39] bg-[#1f2f35] p-6 text-stone-100 xl:sticky xl:top-24">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d9cdb5]">The boundary</p>
        <h2 className="mt-3 font-[family-name:var(--font-cormorant-garamond)] text-3xl font-semibold">Known is not yet proven.</h2>
        <div className="mt-5 space-y-4 text-sm leading-6 text-stone-300">
          <p>You are recording what you currently understand about two people and their connection.</p>
          <p>A source, document, or memory can support it later. Until then, the workspace keeps the relationship marked as an unsourced starting statement.</p>
          <p>Living-person details deserve extra care. They stay private and are never inferred, shared, published, or handed to an AI by this form.</p>
        </div>
      </aside>
    </div>
  );
}
