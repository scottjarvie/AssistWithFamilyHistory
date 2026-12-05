import type { Metadata } from "next";
import { ArrowRight, CheckCircle2, Clock3, FlaskConical } from "lucide-react";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeLink } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";

const roadmap = [
  {
    phase: "Current",
    icon: CheckCircle2,
    copy: "Use the private workspace to keep evidence together and share stories when they are ready.",
    items: [
      "Import a reviewed capture and browse the people, places, and records in your workspace.",
      "Give your AI context for research and writing through a connection you manage.",
      "Track research gaps and ask your AI to work on a specific question in the Queue.",
      "Review drafts in Story Studio, publish by link, and choose separately whether to allow search indexing.",
    ],
  },
  {
    phase: "Coming soon",
    icon: Clock3,
    copy: "Upcoming work makes it easier to bring a tree in and find the evidence you already saved.",
    items: [
      "Review a whole-tree import before it creates records or links.",
      "Browse sources, stories, and memories from the Library.",
      "Build timelines from dated events and their sources.",
    ],
  },
  {
    phase: "Later",
    icon: FlaskConical,
    copy: "Longer-term directions for working with historical material and sharing it with family.",
    items: [
      "Photo, handwriting, and document transcription workflows",
      "Locality, church, era, migration, newspaper, and historical context builders",
      "Review stories with other family members",
      "Book, exhibit, and family-sharing surfaces built from the same evidence graph",
    ],
  },
];

export const metadata: Metadata = createPageMetadata({
  title: "Roadmap",
  description:
    "A transparent beta roadmap for Assist With Family History: what is current, coming soon, and later.",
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
            <SafeLink href="/sign-in" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-annotation">
              Sign in to your workspace
              <ArrowRight className="h-4 w-4" />
            </SafeLink>
          </div>
        </section>
      </main>
    </MarketingPage>
  );
}
