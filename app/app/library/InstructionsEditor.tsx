"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { INSTRUCTION_LIMITS, type VaultInstructionFields } from "@/lib/vault/instructions";
import { saveInstructions } from "./actions";

export function InstructionsEditor({ saved }: { saved: (VaultInstructionFields & { updatedAt: number }) | null }) {
  const [state, action, pending] = useActionState(saveInstructions, { updatedAt: saved?.updatedAt ?? null });
  const [homePersonFsId, setHomePersonFsId] = useState(saved?.homePersonFsId ?? "");
  const [instructions, setInstructions] = useState(saved?.instructionsMarkdown ?? "");
  const [citationStyle, setCitationStyle] = useState(saved?.citationStyle ?? "");
  const [priorities, setPriorities] = useState(saved?.priorityLines.join("\n") ?? "");
  const [voice, setVoice] = useState(saved?.storyVoice ?? "");

  return (
    <Card id="instructions" className="scroll-mt-20 border-border bg-card">
      <CardHeader>
        <CardTitle>Personal AI instructions</CardTitle>
        <CardDescription>Your connected AIs see these when they open the workspace brief.</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-4">
          <fieldset disabled={pending} className="grid gap-4 md:grid-cols-2">
            <label className="grid content-start gap-1 text-sm font-medium md:col-span-2">
              Starting FamilySearch PID (Home person)
              <Input name="homePersonFsId" maxLength={INSTRUCTION_LIMITS.homePersonFsId} placeholder="e.g. KWCJ-RN4"
                value={homePersonFsId} onChange={event => setHomePersonFsId(event.target.value)} />
              <span className="font-normal text-muted-foreground">Optional. Connected AIs read this in the workspace brief so they know where to start harvesting your tree.</span>
            </label>
            <label className="grid gap-1 text-sm font-medium md:col-span-2">
              Research instructions
              <Textarea name="instructionsMarkdown" rows={5} maxLength={INSTRUCTION_LIMITS.instructionsMarkdown}
                value={instructions} onChange={event => setInstructions(event.target.value)} />
            </label>
            <label className="grid content-start gap-1 text-sm font-medium">
              Citation style
              <Input name="citationStyle" maxLength={INSTRUCTION_LIMITS.citationStyle}
                value={citationStyle} onChange={event => setCitationStyle(event.target.value)} />
            </label>
            <label className="grid content-start gap-1 text-sm font-medium">
              Story voice
              <Input name="storyVoice" maxLength={INSTRUCTION_LIMITS.storyVoice}
                value={voice} onChange={event => setVoice(event.target.value)} />
            </label>
            <label className="grid gap-1 text-sm font-medium md:col-span-2">
              Priority family lines
              <Textarea name="priorityLines" rows={3} maxLength={INSTRUCTION_LIMITS.priorityLines * (INSTRUCTION_LIMITS.priorityLine + 1)}
                value={priorities} onChange={event => setPriorities(event.target.value)} />
              <span className="font-normal text-muted-foreground">One family line or research priority per line.</span>
            </label>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save instructions"}</Button>
            {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p>
              : <p role="status" className="text-sm text-foreground">{state.message}</p>}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
