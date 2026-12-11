import type { Metadata } from "next";
import { ArrowRight, CheckCircle2, FlaskConical } from "lucide-react";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeLink } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";

const roadmap = [
  {
    phase: "Live today",
    icon: CheckCircle2,
    copy: "Everything here works in the private workspace now.",
    items: [
      "Bring a tree in: upload a GEDCOM 5.5.1 or 7.0 file on Imports, import a reviewed capture, or have your connected AI add FamilySearch people and relationships in resumable batches. New records stay private and imported links start as proposed for review.",
      "Explore the tree in the Visual Atlas: Pedigree, Fan Chart, Descendancy, Family Group Sheet, Timeline, and Migration Map, plus Explorer Lab views for evidence, associates, open conflicts, and places over time.",
      "Compare lives side by side on the Timeline, with dated events, historical eras, and gaps where sources run thin.",
      "Keep research findings, AI instructions, prompts, Library skills (including reading reviewed scans and saving verbatim transcriptions), an archive directory, and place-and-era resources together in the Library.",
      "Give your AI context for research and writing through a connection you manage, and ask it to work on a specific question in the Queue.",
      "Review drafts in Story Studio, publish by link (stories default to noindex), and let your connected AI change search indexing when you want a story discoverable.",
    ],
  },
  {
    phase: "Long-term directions",
    icon: FlaskConical,
    copy: "What we are exploring next. None of this is built yet, and it will only appear in the workspace once it works.",
    items: [
      "Dedicated in-browser scan transcription and side-by-side annotation tools",
      "Claims tied to the exact page and region of a scan",
      "Separate workspaces for different trees",
      "Reviewing stories and shared ancestors with other family members",
      "Audio episodes, illustrated books, and exhibits built from the same evidence",
      "A full portable export in an open preservation format, original files included",
    ],
  },
];

export const metadata: Metadata = createPageMetadata({
  title: "Roadmap",
  description:
    "A transparent beta roadmap for Assist With Family History: what is live today and the long-term directions we are exploring.",
  path: "/roadmap",
});

export default function RoadmapPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-[4.5rem]">
        <section className="border-b border-border bg-[#1f2f35] px-4 py-12 text-white sm:px-6 lg:px-8">
          <div className="mx-auto max-w-5xl">
            <h1 className="max-w-4xl font-[family-name:var(--font-cormorant-garamond)] text-5xl font-semibold leading-[0.95] sm:text-6xl">
              Build toward stories, without pretending everything is finished.
            </h1>
            <p className="mt-5 max-w-3xl text-lg leading-8 text-[#d9cdb5]">
              The goal is a research workspace that gathers enough data, context, and evidence to tell richer stories about ancestors, places, communities, and eras.
            </p>
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="space-y-5">
            {roadmap.map((phase) => (
              <section key={phase.phase} className="grid gap-5 border border-border bg-card px-5 py-6 shadow-sm md:grid-cols-[240px_1fr]">
                <div>
                  <phase.icon className="h-6 w-6 text-annotation" />
                  <h2 className="mt-3 text-2xl font-semibold text-foreground">{phase.phase}</h2>
                  <p className="mt-3 text-sm leading-6 text-muted-foreground">{phase.copy}</p>
                </div>
                <div className="space-y-3">
                  {phase.items.map((item) => (
                    <p key={item} className="border-l-2 border-[#c58a5a] pl-4 text-sm leading-6 text-foreground">
                      {item}
                    </p>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </section>

        <section className="border-t border-border bg-card px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-5xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-2xl font-semibold text-foreground">Near-term priority</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Make the private app excellent at research readiness and make public stories clear, grounded, and beautiful.
              </p>
            </div>
            <SafeLink href="/sign-in" prefetch={false} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-annotation">
              Sign in to your workspace
              <ArrowRight className="h-4 w-4" />
            </SafeLink>
          </div>
        </section>
      </main>
    </MarketingPage>
  );
}
