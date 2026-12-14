import { FolioIcon } from "@/components/icons/FolioIcon";
import { HeritageLadder } from "./HeritageLadder";

/**
 * Things to ask a connected AI, climbing from a quick lookup to a deep piece of
 * work (Taste Law 30). Each prompt explains itself: no captions, no scenario essays.
 * The names are fictional; people substitute their own.
 */
export const HERITAGE_PROMPTS = [
  { id: "census-household", title: "Census clues", level: 1, icon: "family-history-census",
    prompt: "Trace Nell through each census in my vault. Who joined or left her household?" },
  { id: "where-born", title: "Birthplace", level: 1, icon: "family-history-ancestor-place",
    prompt: "Where was Thomas Aldridge born, and which saved record says so?" },
  { id: "birth-years", title: "Rival dates", level: 2, icon: "family-history-source-conflict",
    prompt: "Ellen Ward has two birth years saved. Quote each source, keep inference apart, and leave the question open." },
  { id: "possible-match", title: "Same person?", level: 2, icon: "family-history-record-match",
    prompt: "Are the two Ellen Ward records one person? List evidence for and against, then plan my next three searches." },
  { id: "the-move", title: "The move west", level: 3, icon: "family-history-family-tree",
    prompt: "Nell married in Ohio but her first son was born in Iowa. Compare her siblings’ records to narrow down the move." },
  { id: "two-voices", title: "Two voices", level: 3, icon: "family-history-person-record",
    prompt: "Weave Nell’s letters and Grandma’s interview into a chapter. Cite each scene and flag where their memories differ." },
] as const;

const ladder = HERITAGE_PROMPTS.map(({ icon, ...item }) => ({
  ...item, art: <FolioIcon id={icon} size={24} />,
}));

export function HeritagePrompts({ headingLevel = 2, filterable = false }: { headingLevel?: 2 | 3; filterable?: boolean }) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <section aria-labelledby="heritage-prompts" className="heritage-prompts">
      <Heading id="heritage-prompts" className="mb-3 font-display text-3xl font-semibold">
        Bring your own AI — <em>you stay in charge</em>
      </Heading>
      <HeritageLadder prompts={ladder} filterable={filterable} />
    </section>
  );
}
