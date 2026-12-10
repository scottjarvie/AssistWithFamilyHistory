"use client";

import { useActionState, useState } from "react";
import { SectionGlyph } from "@/components/design";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { INSTRUCTION_LIMITS, type VaultInstructionFields } from "@/lib/vault/instructions";
import { saveInstructions } from "./actions";

const fieldLabel = "grid content-start gap-1.5 text-sm font-semibold text-ink";
const fieldHelp = "font-normal leading-6 text-pencil";

export function InstructionsEditor({ saved }: { saved: (VaultInstructionFields & { updatedAt: number }) | null }) {
  const [state, action, pending] = useActionState(saveInstructions, { updatedAt: saved?.updatedAt ?? null });
  const [homePersonFsId, setHomePersonFsId] = useState(saved?.homePersonFsId ?? "");
  const [instructions, setInstructions] = useState(saved?.instructionsMarkdown ?? "");
  const [citationStyle, setCitationStyle] = useState(saved?.citationStyle ?? "");
  const [priorities, setPriorities] = useState(saved?.priorityLines.join("\n") ?? "");
  const [voice, setVoice] = useState(saved?.storyVoice ?? "");

  return (
    <section id="instructions" aria-labelledby="instructions-heading" className="grid scroll-mt-20 gap-4 border-t border-border-subtle pt-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8">
      <div className="min-w-0">
        <h2 id="instructions-heading" className="flex items-center gap-2 font-display text-2xl font-semibold text-ink">
          <SectionGlyph kind="notes" className="size-4 shrink-0 text-primary" />
          Personal AI instructions
        </h2>
        <p className="mt-1 text-sm leading-6 text-pencil">Your connected AIs see these when they open the workspace brief.</p>
      </div>
      <form action={action} className="min-w-0 space-y-4">
        <fieldset disabled={pending} className="grid min-w-0 gap-4 md:grid-cols-2">
          <legend className="sr-only">Personal AI instructions</legend>
          <label className={`${fieldLabel} md:col-span-2`}>
            Starting FamilySearch PID (Home person)
            <Input name="homePersonFsId" maxLength={INSTRUCTION_LIMITS.homePersonFsId} placeholder="e.g. KWCJ-RN4"
              value={homePersonFsId} onChange={event => setHomePersonFsId(event.target.value)} className="font-normal" />
            <span className={fieldHelp}>Optional. Connected AIs read this in the workspace brief so they know where to start harvesting your tree.</span>
          </label>
          <label className={`${fieldLabel} md:col-span-2`}>
            Research instructions
            <Textarea name="instructionsMarkdown" rows={5} maxLength={INSTRUCTION_LIMITS.instructionsMarkdown}
              value={instructions} onChange={event => setInstructions(event.target.value)} className="font-normal" />
          </label>
          <label className={fieldLabel}>
            Citation style
            <Input name="citationStyle" maxLength={INSTRUCTION_LIMITS.citationStyle}
              value={citationStyle} onChange={event => setCitationStyle(event.target.value)} className="font-normal" />
          </label>
          <label className={fieldLabel}>
            Story voice
            <Input name="storyVoice" maxLength={INSTRUCTION_LIMITS.storyVoice}
              value={voice} onChange={event => setVoice(event.target.value)} className="font-normal" />
          </label>
          <label className={`${fieldLabel} md:col-span-2`}>
            Priority family lines
            <Textarea name="priorityLines" rows={3} maxLength={INSTRUCTION_LIMITS.priorityLines * (INSTRUCTION_LIMITS.priorityLine + 1)}
              value={priorities} onChange={event => setPriorities(event.target.value)} className="font-normal" />
            <span className={fieldHelp}>One family line or research priority per line.</span>
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending} className="min-h-11 pointer-fine:min-h-9">{pending ? "Saving…" : "Save instructions"}</Button>
          {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p>
            : <p role="status" className="text-sm text-evidence">{state.message}</p>}
        </div>
      </form>
    </section>
  );
}
