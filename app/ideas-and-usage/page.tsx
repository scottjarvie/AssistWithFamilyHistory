import { HeritagePrompts } from "@/components/marketing/HeritagePrompts";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { EvidenceExamples } from "@/components/marketing/drawn/EvidenceExamples";
import "@/components/marketing/drawn/home.css";
import type { Metadata } from "next";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";
import { IDEAS, IDEAS_INTRO } from "@/lib/site/ideas";

export const metadata: Metadata = createPageMetadata({
  title: "Ideas and Usage",
  description: "What you and your own AI can do with a private family history workspace, with prompts to try.",
  path: "/ideas-and-usage",
});

/**
 * Ideas and Usage (Core §6): situations, what your AI already does, what
 * Family History adds, and a prompt to try. Examples, not claims about any
 * particular AI app.
 */
export default function IdeasAndUsagePage() {
  return (
    <MarketingPage folio>
      <main id="main-content" tabIndex={-1} className="fh-ideas-page pt-24 pb-16">
        <div className="mx-auto max-w-4xl space-y-8 px-4 sm:px-6 lg:px-8">
          <header className="space-y-3">
            <h1 className="text-4xl font-bold text-foreground">What could your AI do with <em>a memory of your family?</em></h1>
            <p className="text-lg text-muted-foreground">{IDEAS_INTRO}</p>
          </header>
          <HeritagePrompts/>
          <EvidenceExamples showAll={false} />
          <h2 className="text-3xl">More ways to use your workspace</h2>
          <ol className="space-y-4">
            {IDEAS.map((idea) => (
              <li id={idea.id} key={idea.id} className="rounded-lg border border-border bg-card p-5">
                <h2 className="text-xl font-semibold text-foreground">{idea.situation}</h2>
                <dl className="mt-3 grid gap-3 text-sm text-muted-foreground md:grid-cols-2">
                  <div>
                    <dt className="font-medium text-foreground">What your AI already does</dt>
                    <dd>{idea.ai}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-foreground">What Family History adds</dt>
                    <dd>{idea.site}</dd>
                  </div>
                  <div className="md:col-span-2">
                    <dt className="font-medium text-foreground">A prompt to try</dt>
                    <dd><q>{idea.prompt}</q></dd>
                  </div>
                  <div className="md:col-span-2"><dt className="font-medium">Available context</dt><dd>{idea.context}</dd></div>
                  <div className="md:col-span-2"><dt className="font-medium">Next level</dt><dd>{idea.next}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ol>
          <p className="text-sm text-muted-foreground">
            These are examples of the help that becomes possible, not a description of any particular AI
            app. How to connect yours is on <Link className="underline" href="/ai">Your AI</Link>.
          </p>
        </div>
      </main>
    </MarketingPage>
  );
}
