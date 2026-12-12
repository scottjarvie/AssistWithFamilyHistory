import type { Metadata } from "next";
import { Archive, BookOpen, ListTodo } from "lucide-react";
import { SafeLink } from "@/components/layout/SafeLink";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { createPageMetadata } from "@/lib/seo";

const features = [
  {
    title: "Keep the evidence",
    icon: Archive,
    description: "Bring in a FamilySearch capture you reviewed, add your own scans, and keep sources and citations with the people they support.",
    href: "/extension",
    link: "See the capture extension",
  },
  {
    title: "Follow the research",
    icon: ListTodo,
    description: "Find people and places, see which facts have gaps or conflicts, and keep questions and AI handoffs in the Queue.",
    href: "/ai",
    link: "Connect your AI",
  },
  {
    title: "Write and share stories",
    icon: BookOpen,
    description: "Draft a story in private. Review it in Story Studio, then publish it by link or unpublish it when you need to make a change.",
    href: "/privacy",
    link: "Read the privacy policy",
  },
];

export const metadata: Metadata = createPageMetadata({
  title: "Features",
  description:
    "Keep sources, follow research questions, and turn evidence into ancestor stories with Assist With Family History.",
  path: "/features",
});

export default function FeaturesPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-[4.5rem]">
        <section className="px-4 pb-6 pt-12 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <h1 className="max-w-4xl font-display text-4xl font-semibold leading-[1.04] text-foreground sm:text-5xl lg:text-6xl">
              Tools for turning research into ancestor stories.
            </h1>
            <p className="mt-5 max-w-3xl text-lg leading-8 text-muted-foreground">
              Keep the sources, questions, and family records behind a story together in one private workspace.
            </p>
          </div>
        </section>

        <section aria-label="Workspace features" className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="grid gap-x-10 lg:grid-cols-3">
            {features.map(feature => (
              <article key={feature.title} className="border-t border-border py-6">
                <feature.icon className="h-6 w-6 text-evidence" aria-hidden="true" />
                <h2 className="mt-3 font-display text-2xl font-semibold text-foreground">{feature.title}</h2>
                <p className="mt-2 leading-7 text-muted-foreground">{feature.description}</p>
                <SafeLink prefetch={false} href={feature.href} className="mt-2 inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
                  {feature.link}
                </SafeLink>
              </article>
            ))}
          </div>
          <SafeLink href="/roadmap" className="mt-4 inline-flex min-h-11 items-center text-primary underline underline-offset-4">
            See what’s next on the roadmap
          </SafeLink>
        </section>
      </main>
    </MarketingPage>
  );
}
