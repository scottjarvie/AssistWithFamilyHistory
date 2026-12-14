"use client";

import { useEffect, useRef, useState } from "react";
import { IconActionButton, PromptLevelPips, type LadderPrompt } from "@/components/tasteKit/TasteKit";

type Prompt = LadderPrompt & { id: string; title: string };
const depths = ["All", "Quick", "Explore", "Deep"];

export function HeritageLadder({ prompts, filterable }: { prompts: Prompt[]; filterable: boolean }) {
  const [depth, setDepth] = useState(0);
  const [result, setResult] = useState<{ id: string; ok: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(item: Prompt, text: HTMLElement) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(item.prompt);
      ok = true;
    } catch {
      // Leave just the prompt selected for manual copying if clipboard access is denied.
      window.getSelection()?.selectAllChildren(text);
      try {
        ok = document.execCommand("copy");
      } catch {
        // The selection is still available.
      }
      if (ok) window.getSelection()?.removeAllRanges();
    }
    setResult({ id: item.id, ok });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setResult(null), 2000);
  }

  const message = result ? (result.ok ? "Copied" : "Copy the selected text") : "";
  return (
    <>
      {filterable ? (
        <div role="group" aria-label="Filter prompts by depth" className="my-3 flex flex-wrap gap-1">
          {depths.map((label, index) => (
            <button key={label} type="button" aria-pressed={depth === index} onClick={() => setDepth(index)}
              className="min-h-11 min-w-11 rounded-full border border-border px-3 text-sm font-semibold aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {label}
            </button>
          ))}
        </div>
      ) : (
        <p className="awk-ladder-key">
          <PromptLevelPips level={1} decorative /> Quick <span aria-hidden="true">→</span>
          <span className="sr-only">to</span> Deep <PromptLevelPips level={3} decorative />
        </p>
      )}
      <ol aria-label="Prompts to try with your connected AI" className="divide-y divide-border border-y border-border">
        {prompts.filter(item => !depth || item.level === depth).map(item => (
          <li key={item.id} data-level={item.level} className="grid grid-cols-[auto_minmax(0,1fr)_44px] items-start gap-2 py-3 sm:gap-4">
            {item.art}
            <div>
              <strong className="flex flex-wrap items-center gap-x-2">
                {item.title} <PromptLevelPips level={item.level} />
              </strong>
              <p id={item.id} className="mt-1 font-display text-base leading-snug sm:text-lg">{item.prompt}</p>
            </div>
            <IconActionButton
              icon={result?.id === item.id && result.ok ? "check" : "copy"}
              label={`Copy prompt: ${item.title}`}
              tip={result?.id === item.id ? message : "Copy prompt"}
              className="heritage-copy"
              onClick={() => copy(item, document.getElementById(item.id)!)}
            />
          </li>
        ))}
      </ol>
      <span role="status" className="sr-only">{message}</span>
    </>
  );
}
