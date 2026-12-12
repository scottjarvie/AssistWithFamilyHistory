import { LedgerDrawing } from "@/components/design/LedgerDrawing";
import { PromptCopy } from "./PromptCopy";

const prompts = [
  [
    "01",
    "Everyday",
    "Trace Nell through each census in my vault. Who joined or left her household?",
    "A household timeline with a citation for each change.",
  ],
  [
    "02",
    "Connecting dots",
    "Nell married in Ohio but her first son was born in Iowa. Compare her siblings’ records to narrow down the move.",
    "A date range, conflicting clues and the next record to seek.",
  ],
  [
    "03",
    "Superpower",
    "Weave Nell’s letters and Grandma’s interview transcript into a chapter. Cite each scene and flag where their memories differ.",
    "A private draft that preserves both voices and their disagreements.",
  ],
];

export function HeritagePrompts() {
  return (
    <section aria-labelledby="heritage-prompts" className="heritage-prompts">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h2 id="heritage-prompts">
            Bring your own AI — <em>you stay in charge</em>
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Try these with a connected AI. Substitute your own names and records you’ve approved for use.
          </p>
        </div>
        <LedgerDrawing className="w-20 shrink-0 sm:w-32" />
      </div>
      <ol className="grid gap-3 md:grid-cols-3">
        {prompts.map(([n, title, text, outcome]) => (
          <li key={n} className="flex min-w-0 flex-col items-start rounded-lg border border-border bg-card p-5">
            <span className="text-sm font-semibold text-annotation">
              <span className="mr-2 font-mono">{n}</span>
              {title}
            </span>
            <blockquote className="my-4 font-display text-xl leading-snug">“{text}”</blockquote>
            <p className="mb-5 grow text-sm text-muted-foreground">{outcome}</p>
            <PromptCopy text={text} />
          </li>
        ))}
      </ol>
    </section>
  );
}
