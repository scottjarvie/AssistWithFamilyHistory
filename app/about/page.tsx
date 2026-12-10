import { MarketingPage } from "@/components/layout/MarketingPage";
import { Heart, Shield, Lightbulb, Users } from "lucide-react";
import type { Metadata } from "next";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "About",
  description:
    "Learn why Assist With Family History keeps evidence, uncertainty, relationships, research, and stories connected under your control.",
  path: "/about",
});

const steps = [
  {
    title: "Extract",
    description: "Begin with a person and known relationship, or preserve the source, memory, place, event, or question that brought you here.",
  },
  {
    title: "Document",
    description: "Keep original material, citations, extracts, confidence, conflicts, and capture provenance connected to every relevant person and event.",
  },
  {
    title: "Contextualize",
    description: "Compare evidence and context without silently turning a proposal into a fact. Unresolved gaps become durable research work rather than lost chat history.",
  },
  {
    title: "Tell",
    description: "Build a private, source-aware story, follow details back to their evidence, and keep publication as a separate human-reviewed decision.",
  },
];

const principles = [
  {
    icon: Heart,
    title: "Evidence and story stay connected",
    description: "A meaningful story can remain readable while a curious person follows important details back to sources, context, uncertainty, and later corrections.",
  },
  {
    icon: Shield,
    title: "Your family history, your authority",
    description: "The private workspace is owner-scoped. Reading, changing, sharing, exporting, and publishing are separate operations rather than one blanket permission.",
  },
  {
    icon: Lightbulb,
    title: "Your AI remains your choice",
    description: "Your chosen AI can reason, compare, research, and draft. Family History keeps the durable records and enforces its own data and tool boundary.",
  },
  {
    icon: Users,
    title: "Uncertainty belongs in the record",
    description: "Candidate identities, conflicting evidence, family lore, inference, and historical context remain visible instead of being flattened into one official answer.",
  },
];

export default function AboutPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-24 pb-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <header className="border-b border-border-subtle pb-10">
            <h1 className="font-display text-4xl font-semibold leading-[1.04] text-foreground sm:text-5xl">
              About Assist With Family History
            </h1>
            <p className="mt-4 text-xl text-muted-foreground">
              A different approach to family history tools
            </p>
          </header>

          <section className="py-10" aria-labelledby="about-mission">
            <h2 id="about-mission" className="font-display text-3xl font-semibold text-foreground">Our mission</h2>
            <div className="mt-4 max-w-3xl space-y-4 text-lg leading-8 text-muted-foreground">
              <p>
                Traditional genealogy software focuses on building trees—collecting names,
                dates, and connecting relationships. That&apos;s important work, but it&apos;s only
                the beginning.
              </p>
              <p>
                <strong className="text-foreground">Assist With Family History</strong> preserves the trail behind the tree. It
                connects people and relationships with events, places, sources, questions,
                interpretations, and stories so useful work can survive the current conversation.
              </p>
              <p>
                Your chosen AI can help gather, compare, and draft under your direction. The
                workspace keeps what came from a source distinct from what was inferred, disputed,
                remembered, or added as wider historical context—and lets you correct the result.
              </p>
            </div>
          </section>

          <section className="border-t border-border py-10" aria-labelledby="about-principles">
            <h2 id="about-principles" className="font-display text-3xl font-semibold text-foreground">Our principles</h2>
            <div className="mt-6 grid grid-cols-1 gap-x-10 md:grid-cols-2">
              {principles.map((principle) => (
                <div key={principle.title} className="flex gap-3 border-t border-border-subtle py-5">
                  <principle.icon className="mt-1 h-5 w-5 flex-shrink-0 text-evidence" aria-hidden="true" />
                  <div>
                    <h3 className="font-display text-xl font-semibold text-foreground">
                      {principle.title}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {principle.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="border-t border-border py-10" aria-labelledby="about-how">
            <h2 id="about-how" className="font-display text-3xl font-semibold text-foreground">How it works</h2>
            <ol className="mt-6">
              {steps.map((step, index) => (
                <li key={step.title} className="flex gap-4 border-t border-border-subtle py-5">
                  <span className="w-8 flex-shrink-0 font-display text-2xl font-semibold leading-none text-evidence" data-figure="">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="font-display text-xl font-semibold text-foreground">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {step.description}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="border-t border-border pt-10">
            <p className="font-display text-2xl font-semibold text-foreground">
              Assist your AI to assist you with your family history.
            </p>
          </section>
        </div>
      </main>
    </MarketingPage>
  );
}
