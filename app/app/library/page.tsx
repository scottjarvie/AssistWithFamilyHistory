import type { Metadata } from "next";
import { SafeAnchor, SafeLink as Link } from "@/components/layout/SafeLink";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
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
import { InstructionsEditor } from "./InstructionsEditor";
import { ARCHIVE_DIRECTORY } from "@/lib/library/archiveDirectory";
import { GENEALOGY_SKILLS } from "@/lib/library/skills";
import { availableLibraryPrompts } from "@/lib/library/prompts";

export const metadata: Metadata = createPageMetadata({
  title: "Library",
  description: "Your research, the prompts that work well with your AI, and the background resources you have gathered.",
  path: "/app/library",
});

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

export default async function LibraryPage() {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("Library", "The Library reads your research findings and resources.");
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

  return (
    <div className="light-island mx-auto max-w-5xl space-y-10 p-4 sm:p-8">
      <header className="space-y-2">
        <p className="text-sm font-medium text-stone-600">Library</p>
        <h1 className="text-3xl font-semibold text-stone-900">Your Library</h1>
        <p className="max-w-2xl text-stone-600">
          Keep your AI instructions alongside research, playbooks, skills, and archives.
        </p>
        <Link href="/app/archive" className="inline-flex min-h-11 items-center text-primary underline">Open Archive and restore records</Link>
        <nav aria-label="Shelves" className="flex flex-wrap gap-2 pt-2 text-sm">
          {[["#instructions", "AI instructions"], ["#prompts", "Playbooks"], ["#skills", "Skills"], ["#archives", "Archive directory"], ["#research", "Research"], ["#resources", "Resources"]].map(([href, label]) => (
            <SafeAnchor key={href} href={href} className="inline-flex min-h-[44px] items-center rounded-full border border-stone-300 bg-white px-4 hover:border-stone-500">
              {label}
            </SafeAnchor>
          ))}
        </nav>
      </header>

      <InstructionsEditor saved={shelves.instructions} />

      <section id="research" aria-labelledby="research-heading" className="space-y-3">
        <h2 id="research-heading" className="text-xl font-semibold text-stone-900">Research</h2>
        {shelves.researchMore && (
          <p className="text-sm text-stone-600">This shelf may show only part of your research.</p>
        )}
        {shelves.research.length === 0 ? (
          <p className="text-stone-600">
            No research yet. Findings and tasks you or your AI save appear here. Start from a person on{" "}
            <Link className="underline" href="/app/research">Research</Link>.
          </p>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
            {shelves.research.map((row) => (
              <li key={`${row.kind}-${row.id}`} className="flex flex-wrap items-baseline justify-between gap-2 p-4 text-sm">
                <span className="min-w-0 flex-1 text-stone-900">{row.title}</span>
                <span className="text-stone-600">
                  {row.kind === "task" ? "Task" : "Finding"} · {STATUS_LABELS[row.status] ?? row.status}
                  {row.byAi ? " · by your AI" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="prompts" aria-labelledby="prompts-heading" className="space-y-3">
        <h2 id="prompts-heading" className="text-xl font-semibold text-stone-900">AI playbooks</h2>
        <p className="text-stone-600">Copy one into your AI. Each one works with the tools on <Link className="underline" href="/ai">Your AI</Link>.</p>
        <ul className="space-y-3">
          {availableLibraryPrompts().map((prompt) => (
            <li key={prompt.id} className="rounded-lg border border-stone-200 bg-white p-4">
              <details>
                <summary className="min-h-[44px] cursor-pointer font-medium text-stone-900">
                  {prompt.title}
                  <span className="block text-sm font-normal text-stone-600">{prompt.useWhen}</span>
                </summary>
                <CopyPrompt text={prompt.text} />
              </details>
            </li>
          ))}
        </ul>
      </section>

      <section id="skills" aria-labelledby="skills-heading" className="space-y-3">
        <h2 id="skills-heading" className="text-xl font-semibold text-stone-900">Genealogical research skills</h2>
        <ul className="grid gap-3 md:grid-cols-2">
          {GENEALOGY_SKILLS.map(skill => (
            <li key={skill.id} className="rounded-lg border border-stone-200 bg-white p-4">
              <details>
                <summary className="min-h-11 cursor-pointer font-medium text-stone-900">
                  {skill.title}
                  <span className="block text-sm font-normal text-stone-600">{skill.useWhen}</span>
                </summary>
                <CopyPrompt text={skill.text} />
                {skill.id === "gps-auditor" && (
                  <SafeAnchor className="mt-3 inline-block text-sm underline" href="https://bcgcertification.org/ethics-standards">BCG ethics and standards</SafeAnchor>
                )}
              </details>
            </li>
          ))}
        </ul>
      </section>

      <section id="archives" aria-labelledby="archives-heading" className="space-y-3">
        <h2 id="archives-heading" className="text-xl font-semibold text-stone-900">Archive directory</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {ARCHIVE_DIRECTORY.map(group => (
            <div key={group.region} className="rounded-lg border border-stone-200 bg-white p-4">
              <h3 className="font-semibold text-stone-900">{group.region}</h3>
              <ul className="mt-2 divide-y divide-stone-200 text-sm">
                {group.entries.map(entry => (
                  <li key={entry.href} className="space-y-1 py-3">
                    <SafeAnchor href={entry.href} className="font-medium text-primary underline">{entry.name}</SafeAnchor>
                    <p className="font-medium text-stone-600">
                      {entry.era} · {entry.needsLogin ? "Login required" : "No login"}
                      {entry.needsBrowserJS ? " · Browser JS" : " · Plain HTTP"}
                      {entry.freeImages ? " · Free images" : ""}
                    </p>
                    <p className="text-stone-700">{entry.focus}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section id="resources" aria-labelledby="resources-heading" className="space-y-3">
        <h2 id="resources-heading" className="text-xl font-semibold text-stone-900">Resources</h2>
        {shelves.resourcesMore && (
          <p className="text-sm text-stone-600">This shelf may show only part of your resources.</p>
        )}
        {shelves.resources.length === 0 ? (
          <p className="text-stone-600">
            No resources yet. Place-and-era research packs and topics (a parish, a migration, a trade)
            appear here once you or your AI save them. See <Link className="underline" href="/app/places">Places</Link>.
          </p>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
            {shelves.resources.map((row) => (
              <li key={`${row.kind}-${row.id}`} className="flex flex-wrap items-baseline justify-between gap-2 p-4 text-sm">
                <span className="min-w-0 flex-1 text-stone-900">{row.title}</span>
                <span className="text-stone-600">
                  {row.kind === "topic" ? "Topic" : "Research pack"} · {row.detail}
                  {row.sources ? ` · ${row.sources} source${row.sources === 1 ? "" : "s"}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
