import { CollectionFilters } from "@/components/collections/CollectionFilters";
import { MediaShelf } from "@/components/vault/MediaShelf";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { SafeAnchor, SafeLink as Link } from "@/components/layout/SafeLink";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { ProvenanceIcon, HelpToggle, type SectionGlyphKind } from "@/components/design";
import { createPageMetadata } from "@/lib/seo";
import {
  getAuthedConvexClient,
  getConvexRuntimeIssue,
  getConvexUnavailableState,
  isConvexConfigured,
} from "@/lib/convex/server";
import { api } from "@/convex/_generated/api";
import { getVaultAccessContext } from "@/lib/vault/server";
import { CopyPrompt } from "./CopyPrompt";
import { ShelfPanel, ShelfTab } from "./ShelfTabs";
import { SectionHeader } from "@/components/design/SectionHeader";
import { InstructionsEditor } from "./InstructionsEditor";
import { ARCHIVE_DIRECTORY as directory } from "@/lib/library/archiveDirectory";
import { GENEALOGY_SKILLS as allSkills } from "@/lib/library/skills";
import { availableLibraryPrompts } from "@/lib/library/prompts";

export const metadata: Metadata = createPageMetadata({
  title: "Library",
  description: "Your research, the prompts that work well with your AI, and the background resources you have gathered.",
  path: "/app/library",
});

export const dynamic = "force-dynamic";

const textLink = "text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary";
const summaryRow = "flex min-h-11 cursor-pointer list-none items-start gap-3 py-3 text-ink transition-colors duration-150 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden";

const STATUS_LABELS: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

export default async function LibraryPage({searchParams}:{searchParams:Promise<{q?:string}>}) {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("your Library");
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  let shelves;
  try {
    const [client, { vaultOwnerId }] = await Promise.all([getAuthedConvexClient(), getVaultAccessContext()]);
    shelves = await client.action(api.yourData.getLibraryShelves, { vaultOwnerId });
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q : "";
  const needle=q.trim().toLowerCase();
  const matches=(text:string)=>text.toLowerCase().includes(needle);
  const prompts=availableLibraryPrompts().filter(p=>matches(p.title+" "+p.useWhen+" "+p.text));
  const GENEALOGY_SKILLS=allSkills.filter(p=>matches(p.title+" "+p.useWhen+" "+p.text));
  const ARCHIVE_DIRECTORY=directory.map(group=>({...group,entries:group.entries.filter(entry=>matches([group.region,entry.name,entry.era,entry.focus].join(" ")))})).filter(group=>group.entries.length);
  /** Every archive in the directory, summed across regions, so the shelf badge matches the links shown. */
  const ARCHIVE_ENTRY_COUNT = ARCHIVE_DIRECTORY.reduce((total, group) => total + group.entries.length, 0);
  shelves={...shelves,research:shelves.research.filter(row=>matches(row.title)),resources:shelves.resources.filter(row=>matches(row.title+" "+row.detail))};
  const shelfTabs: { href: string; label: string; count?: number }[] = [
    { href: "#instructions", label: "AI instructions" },
    { href: "#research", label: "Research", count: shelves.research.length },
    { href: "#prompts", label: "Playbooks", count: prompts.length },
    { href: "#skills", label: "Skills", count: GENEALOGY_SKILLS.length },
    { href: "#archives", label: "Archive directory", count: ARCHIVE_ENTRY_COUNT },
    { href: "#resources", label: "Resources", count: shelves.resources.length },
  ];
  const shelfIds = shelfTabs.map(tab => tab.href.slice(1));
  // A search opens the first shelf that has a match.
  const firstShelf = (needle && shelfTabs.find(tab => tab.count)?.href.slice(1)) || "research";
  const panel = { shelves: shelfIds, fallback: firstShelf };

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6 lg:p-8">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4">
        <h1 className="font-display text-4xl font-semibold leading-tight text-ink sm:text-5xl">Library</h1>
        <Link href="/app/archive" className={`inline-flex min-h-11 items-center text-sm ${textLink}`}>Archived records</Link>
      </header>

      <div className="max-w-xl">
        <CollectionFilters path="/app/library" noun="library shelves" query={q} queryLabel="Search library shelves" placeholder="Search your Library"/>
        <p className="mt-1 text-xs text-pencil">Searches the shelves below. Vault photos, PDFs and recordings have their own search further down.</p>
      </div>
      <nav aria-label="Shelves" className="mt-4 flex min-w-0 gap-1 overflow-x-auto border-b border-border-subtle [scrollbar-width:none]">
        {shelfTabs.map(tab => (
          <ShelfTab key={tab.href} href={tab.href} shelves={shelfIds} fallback={firstShelf} className="-mb-px inline-flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
            {tab.label}
            {typeof tab.count === "number" ? <span className="figure text-xs text-pencil">{tab.count}</span> : null}
          </ShelfTab>
        ))}
      </nav>

      <div className="mt-2">
        <ShelfPanel id="instructions" {...panel}><InstructionsEditor saved={shelves.instructions} /></ShelfPanel>

        <ShelfPanel id="research" {...panel}><Shelf id="research" glyph="research" title="Research"
          note={shelves.researchMore ? "This shelf may show only part of your research." : undefined}>
          {!shelves.research.length && needle ? <p>No matching research on this shelf.</p> : shelves.research.length === 0 ? (
            <p className="text-pencil">
              No research yet. Findings and tasks you or your AI save appear here. Start from a person on{" "}
              <Link className={textLink} href="/app/research">Research</Link>.
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle border-y border-border-subtle">
              {shelves.research.map((row) => (
                <li key={`${row.kind}-${row.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                  {/* Tasks open the Research page filtered to this title; findings open the research log there. */}
                  <Link className={`min-w-0 flex-1 ${textLink}`} href={row.kind === "task" ? `/app/research?q=${encodeURIComponent(row.title)}` : "/app/research"}>{row.title}</Link>
                  <span className="text-pencil">
                    {row.kind === "task" ? "Task" : "Finding"} · {STATUS_LABELS[row.status] ?? row.status}
                    {row.byAi ? <ProvenanceIcon origin="ai" detail="Added to your research by your AI."/> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Shelf></ShelfPanel>

        <ShelfPanel id="prompts" {...panel}><Shelf id="prompts" glyph="draft" title="AI playbooks"
          help={<HelpToggle label="How playbooks work" title="Playbooks">
            <p>Open a playbook, copy it, and paste it into your AI chat. Nothing runs until you send it.</p>
          </HelpToggle>}>
          <p className="text-pencil">Copy one into <Link className={textLink} href="/ai">your AI</Link>.</p>
          <ul className="mt-3 divide-y divide-border-subtle border-y border-border-subtle">
            {prompts.map((prompt) => (
              <li key={prompt.id}>
                <details className="group">
                  <summary className={summaryRow}>
                    <ChevronDown aria-hidden="true" className="mt-1 size-4 shrink-0 -rotate-90 text-pencil transition-transform group-open:rotate-0" />
                    <span className="min-w-0">
                      <span className="block font-semibold">{prompt.title}</span>
                      <span className="block text-sm font-normal text-pencil">{prompt.useWhen}</span>
                    </span>
                  </summary>
                  <div className="pb-4 pl-7"><CopyPrompt text={prompt.text} name={`prompt: ${prompt.title}`} /></div>
                </details>
              </li>
            ))}
          </ul>
        </Shelf></ShelfPanel>

        <ShelfPanel id="skills" {...panel}><Shelf id="skills" glyph="review" title="Genealogical research skills">
          <ul className="grid gap-x-8 border-t border-border-subtle md:grid-cols-2">
            {GENEALOGY_SKILLS.map(skill => (
              <li key={skill.id} className="min-w-0 border-b border-border-subtle">
                <details className="group">
                  <summary className={summaryRow}>
                    <ChevronDown aria-hidden="true" className="mt-1 size-4 shrink-0 -rotate-90 text-pencil transition-transform group-open:rotate-0" />
                    <span className="min-w-0">
                      <span className="block font-semibold">{skill.title}</span>
                      <span className="block text-sm font-normal text-pencil">{skill.useWhen}</span>
                    </span>
                  </summary>
                  <div className="pb-4 pl-7">
                    <CopyPrompt text={skill.text} name={`skill: ${skill.title}`} />
                    {skill.id === "gps-auditor" && (
                      <SafeAnchor className={`mt-3 inline-flex min-h-11 items-center text-sm ${textLink}`} href="https://bcgcertification.org/ethics-standards">BCG ethics and standards</SafeAnchor>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Shelf></ShelfPanel>

        <ShelfPanel id="archives" {...panel}><Shelf id="archives" glyph="sources" title="Archive directory"
          help={<HelpToggle label="How to read the archive directory" title="Reading an entry">
            <p>Sign-in: the archive asks you to make or use an account.</p>
            <p>Free images: record images can be viewed at no cost.</p>
            <p>Open a row to see its years and what it is good for.</p>
          </HelpToggle>}>
          <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
            {ARCHIVE_DIRECTORY.map(group => (
              <div key={group.region} className="min-w-0">
                <h3 className="border-b border-border pb-1 font-display text-lg font-semibold text-ink">{group.region}</h3>
                <ul className="divide-y divide-border-subtle text-sm">
                  {group.entries.map(entry => (
                    <li key={entry.href} className="relative pr-12">
                      <div className="flex flex-wrap items-center gap-x-3">
                        <SafeAnchor href={entry.href} className={`inline-flex min-h-11 items-center font-semibold ${textLink}`}>{entry.name}</SafeAnchor>
                        <span className="text-xs text-pencil">{entry.freeImages ? "Free images" : "Index or paid images"}{entry.needsLogin ? " · Sign-in" : ""}</span>
                      </div>
                      <details className="group">
                        <summary aria-label={`About ${entry.name}`} className="absolute right-0 top-0 flex size-11 cursor-pointer list-none items-center justify-center text-pencil hover:text-primary focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                          <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                        </summary>
                        <p className="text-xs text-pencil">{entry.era} · {entry.needsBrowserJS ? "Opens in a full browser" : "Opens as a simple page"}</p>
                        <p className="pb-3 pt-1 leading-6 text-ink">{entry.focus}</p>
                      </details>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Shelf></ShelfPanel>

        <ShelfPanel id="resources" {...panel}><Shelf id="resources" glyph="places" title="Resources"
          note={shelves.resourcesMore ? "This shelf may show only part of your resources." : undefined}>
          {!shelves.resources.length && needle ? <p>No matching resources on this shelf.</p> : shelves.resources.length === 0 ? (
            <p className="text-pencil">
              No resources yet. Place-and-era research packs and topics (a parish, a migration, a trade)
              appear here once you or your AI save them. See <Link className={textLink} href="/app/places">Places</Link>.
            </p>
          ) : (
            <ul className="divide-y divide-border-subtle border-y border-border-subtle">
              {shelves.resources.map((row) => (
                <li key={`${row.kind}-${row.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                  <span className="min-w-0 flex-1 text-ink">{row.title}</span>
                  <span className="text-pencil">
                    {row.kind === "topic" ? "Topic" : "Research pack"} · {row.detail}
                    {row.sources ? <> · <span className="figure">{row.sources}</span> source{row.sources === 1 ? "" : "s"}</> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Shelf></ShelfPanel>
      </div>
      <MediaShelf />
    </div>
  );
}

/** One library shelf on an archival hairline: glyph-led display heading, optional help and partial-shelf note. */
function Shelf({ id, glyph, title, note, help, children }: { id: string; glyph: SectionGlyphKind; title: string; note?: string; help?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-20 pt-4">
      <SectionHeader id={`${id}-heading`} title={title} glyph={glyph} trailing={help} sub={note} />
      {children}
    </section>
  );
}
