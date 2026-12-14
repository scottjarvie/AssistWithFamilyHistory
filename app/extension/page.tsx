import type { Metadata } from "next";
import { ArrowRight, Download } from "lucide-react";

import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { ResearchSpine } from "@/components/marketing/ResearchSpine";
import { Button } from "@/components/ui/button";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Extension",
  description:
    "Install the FamilySearch capture extension and import capture packages into the Assist With Family History research vault.",
  path: "/extension",
});

export default function ExtensionPage() {
  return (
    <MarketingPage>

      <main id="main-content" tabIndex={-1} className="overflow-hidden pt-[4.5rem]">
        <section className="border-b border-border-subtle px-4 py-10 sm:px-6 md:py-14 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <h1 className="max-w-4xl font-display text-4xl font-semibold leading-[1.02] text-foreground sm:text-5xl md:text-6xl">
              Bring the evidence in before you tell the story.
            </h1>
            <p className="mt-4 max-w-3xl text-lg leading-7 text-muted-foreground">
              Capture FamilySearch sources and memories into a portable package,
              then review the import before it becomes part of your private
              research vault.
            </p>

            <p className="mt-5 text-sm font-medium text-annotation md:hidden">Open this page on your computer to install it.</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Button asChild size="lg" className="h-12 rounded-full px-7">
                <a
                  href="/extension-download/assist-with-family-history-extension.zip"
                  download
                >
                  <Download aria-hidden="true" className="mr-2 h-5 w-5" />
                  Download extension
                </a>
              </Button>
              <Button asChild size="lg" variant="outline" className="h-12 rounded-full border-border-strong bg-transparent px-7">
                <a href="#installation">View installation guide</a>
              </Button>
            </div>

            <p className="mt-5 text-sm text-muted-foreground">
              Chrome, Edge and Brave ·{" "}
              <Link href="/privacy" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
                Privacy Policy
              </Link>
            </p>
          </div>
        </section>

        <section id="installation" className="scroll-mt-24 border-t border-border-subtle px-4 py-10 sm:px-6 lg:px-8" aria-labelledby="installation-heading">
          <div className="mx-auto max-w-6xl">
            <h2 id="installation-heading" className="font-display text-3xl font-semibold md:text-4xl">
              Install it
            </h2>
            <p className="mt-2 max-w-2xl leading-7 text-muted-foreground">
              Works in Chrome, Edge and Brave on a computer.
            </p>

            <ol className="mt-5">
              <InstallationStep number="1" title="Download and extract">
                <p>
                  Download the ZIP file and extract it to a folder you will
                  keep, such as your Documents folder.
                </p>
              </InstallationStep>

              <InstallationStep number="2" title="Open browser extensions">
                <p>Open the extensions management page in your browser.</p>
                <code className="mt-3 block overflow-x-auto rounded-md border border-border bg-muted px-4 py-3 font-mono text-sm text-foreground">
                  chrome://extensions/
                </code>
              </InstallationStep>

              <InstallationStep number="3" title="Enable Developer mode">
                <p>
                  Turn on <strong className="text-foreground">Developer mode</strong> in the extensions
                  page. This reveals the control for loading an unpacked
                  extension.
                </p>
              </InstallationStep>

              <InstallationStep number="4" title="Load the extracted folder">
                <p>
                  Choose <strong className="text-foreground">Load unpacked</strong> and select the folder
                  you extracted. The current extension appears as Discover
                  Their Stories – FamilySearch Capture with an orange “T”
                  toolbar icon.
                </p>
              </InstallationStep>
            </ol>
          </div>
        </section>

        <section className="border-t border-border-subtle px-4 py-10 sm:px-6 lg:px-8" aria-labelledby="capture-safeguards-heading">
          <div className="mx-auto max-w-6xl">
            <h2 id="capture-safeguards-heading" className="font-display text-3xl font-semibold md:text-4xl">How capture stays deliberate</h2>
            <dl className="mt-5 divide-y divide-border border-y border-border">
              <Safeguard title="What it captures">Source titles, citations, record links, indexed facts, related people, places and memories.</Safeguard>
              <Safeguard title="User-initiated">You open one person&apos;s page, agree, and start it. It never crawls or runs on its own.</Safeguard>
              <Safeguard title="Private by default">You keep the file and choose when to import it. Importing does not publish a family story.</Safeguard>
            </dl>
            <Button asChild variant="outline" className="mt-6 h-11 rounded-full border-border-strong">
              <Link href="/app/imports" prefetch={false}>
                Open Imports
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
          </div>
        </section>

        <section aria-label="Where capture fits" className="hidden border-t border-border-subtle px-4 py-10 sm:px-6 md:block lg:px-8">
          <div className="mx-auto max-w-6xl">
            <ResearchSpine activeStage="capture" />
          </div>
        </section>
      </main>
    </MarketingPage>
  );
}

function InstallationStep({
  number,
  title,
  children,
}: {
  number: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-4 border-t border-border py-4 sm:gap-6">
      <span className="w-8 shrink-0 font-display text-2xl font-semibold leading-none text-evidence" data-figure="">
        {number}
      </span>
      <div className="min-w-0 flex-1 text-muted-foreground">
        <h3 className="font-display text-xl font-semibold text-foreground">{title}</h3>
        <div className="mt-2 leading-7">{children}</div>
      </div>
    </li>
  );
}

function Safeguard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="py-3 sm:grid sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-6">
      <dt className="font-semibold text-foreground">{title}</dt>
      <dd className="leading-7 text-muted-foreground">{children}</dd>
    </div>
  );
}
