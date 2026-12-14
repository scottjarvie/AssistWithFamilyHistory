import { HeritagePrompts } from "@/components/marketing/HeritagePrompts";
import { MarketingPage } from "@/components/layout/MarketingPage";
import "@/components/marketing/drawn/home.css";
import type { Metadata } from "next";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Ideas and Usage",
  description: "What you and your own AI can do with a private family history workspace, with prompts to try.",
  path: "/ideas-and-usage",
});

/** Prompts to try, from quick to deep, and nothing after them (Taste Law 42). */
export default function IdeasAndUsagePage() {
  return (
    <MarketingPage folio>
      <main id="main-content" tabIndex={-1} className="fh-ideas-page pt-24 pb-16">
        <div className="mx-auto max-w-4xl space-y-8 px-4 sm:px-6 lg:px-8">
          <header className="space-y-3">
            <h1 className="text-4xl font-bold text-foreground">What could your AI do with <em>a memory of your family?</em></h1>
            <p className="text-lg text-muted-foreground">
              Copy one and put your own names in. New here? <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/ai">Connect your AI</Link> first.
            </p>
          </header>
          <HeritagePrompts filterable />
        </div>
      </main>
    </MarketingPage>
  );
}
