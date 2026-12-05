import type { Metadata } from "next";
import { BookOpen, CheckCircle2, Clock3, FlaskConical } from "lucide-react";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { createPageMetadata } from "@/lib/seo";

const statusGroups = [
  {
    title: "Current",
    icon: CheckCircle2,
    tone: "text-evidence",
    items: [
      "FamilySearch capture intake and vault merge workflow",
      "People, places, events, sources, memories, documents, and research log views",
      "Research readiness checks for biography, timeline, relationships, key records, memories, and place context",
      "Context-pack driven Story Writer for draft narratives and research-gap notes",
      "Story Studio for reviewing saved drafts and explicitly publishing story pages",
    ],
  },
  {
    title: "Coming soon",
    icon: Clock3,
    tone: "text-annotation",
    items: [
      "A stronger person overview that starts with story readiness but keeps dense operating data close",
      "Published story pages that show narrative first, then evidence, places, events, and memories",
      "Clearer research queue labels for what blocks drafting versus publishing",
      "More useful beta homepage, features, and roadmap language for testers",
    ],
  },
  {
    title: "Later",
    icon: FlaskConical,
    tone: "text-muted-foreground",
    items: [
      "Photo and document analysis for old family media",
      "Timeline and locality context tools that connect people to towns, churches, eras, and news",
      "Better public story URLs and richer sharing controls",
      "AI side tools for transcription, source comparison, research planning, and book assembly",
    ],
  },
];

export const metadata: Metadata = createPageMetadata({
  title: "Features",
  description:
    "See what is working now, being worked on, and being explored in Assist With Family History.",
  path: "/features",
});

export default function FeaturesPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-[4.5rem]">
        <section className="border-b border-border bg-muted px-4 py-12 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <h1 className="max-w-4xl font-[family-name:var(--font-cormorant-garamond)] text-5xl font-semibold leading-[0.95] text-foreground sm:text-6xl">
              Tools for turning research into ancestor stories.
            </h1>
            <p className="mt-5 max-w-3xl text-lg leading-8 text-muted-foreground">
              This is a durable research-to-story workspace in soft launch. It is a working beta for collecting the evidence, context, relationships, places, and memories needed to speak for ancestors with care.
            </p>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-5 px-4 py-10 sm:px-6 lg:grid-cols-3 lg:px-8">
          {statusGroups.map((group) => (
            <div key={group.title} className="border border-border bg-card px-5 py-6 shadow-sm">
              <div className="flex items-center gap-3">
                <group.icon className={`h-5 w-5 ${group.tone}`} />
                <h2 className="text-xl font-semibold text-foreground">{group.title}</h2>
              </div>
              <ul className="mt-5 space-y-4">
                {group.items.map((item) => (
                  <li key={item} className="border-l-2 border-[#c57d39] pl-3 text-sm leading-6 text-muted-foreground">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section className="border-y border-border bg-card px-4 py-10 sm:px-6 lg:px-8">
          <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[0.85fr_1.15fr]">
            <div className="flex items-start gap-3">
              <BookOpen className="mt-1 h-6 w-6 text-annotation" />
              <div>
                <h2 className="text-2xl font-semibold text-foreground">The product arc</h2>
                <p className="mt-3 text-sm leading-7 text-muted-foreground">
                  Collect operating data, understand context, identify research gaps, write drafts, review the grounding, then publish intentionally.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2 sm:gap-3">
              {["Intake", "Vault", "Research", "Stories"].map((step) => (
                <div key={step} className="border border-border px-1 py-3 text-center text-sm font-medium text-foreground sm:px-4 sm:py-4">
                  {step}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </MarketingPage>
  );
}
