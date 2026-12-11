import type { Metadata } from "next";
import {
  ArrowRight,
  CheckCircle2,
  Chrome,
  Clock,
  Download,
  FileJson,
  MousePointer,
  Shield,
  Upload,
} from "lucide-react";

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

const captureFeatures = [
  {
    title: "User-initiated capture",
    description:
      "Open one person’s sources or memories page, confirm consent, and start the capture yourself.",
    icon: MousePointer,
  },
  {
    title: "Visible source detail",
    description:
      "The extension expands indexed information so the capture package can preserve useful fields and source context.",
    icon: CheckCircle2,
  },
  {
    title: "Portable capture package",
    description:
      "Download structured JSON with source text, memories, indexed facts, related people, places, and diagnostics.",
    icon: FileJson,
  },
  {
    title: "Respectful pacing",
    description:
      "Built-in delays keep capture deliberate and user-mediated. It is not an unattended crawler or bulk scraper.",
    icon: Shield,
  },
];

const captureSteps = [
  {
    title: "Open one person page",
    description:
      "Go to a FamilySearch person’s sources or memories page while signed in through your own browser session.",
    icon: Chrome,
  },
  {
    title: "Confirm and capture",
    description:
      "Open the extension, acknowledge the consent prompt, and start the capture while the page remains visible.",
    icon: MousePointer,
  },
  {
    title: "Keep the package",
    description:
      "Download the JSON file or copy it to your clipboard. You decide whether and when it leaves your device.",
    icon: Download,
  },
  {
    title: "Review the import",
    description:
      "Open Imports, preview the package, inspect identity matches and warnings, and only then merge accepted material into your vault.",
    icon: Upload,
  },
];

export default function ExtensionPage() {
  return (
    <MarketingPage>

      <main id="main-content" tabIndex={-1} className="overflow-hidden pt-[4.5rem]">
        <section className="border-b border-border-subtle px-4 py-14 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <h1 className="max-w-4xl font-display text-4xl font-semibold leading-[1.02] text-foreground sm:text-5xl md:text-6xl">
              Bring the evidence in before you tell the story.
            </h1>
            <p className="mt-6 max-w-3xl text-lg leading-8 text-muted-foreground md:text-xl">
              Capture FamilySearch sources and memories into a portable package,
              then review the import before it becomes part of your private
              research vault.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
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
              Current manual release · Chrome, Edge, and Brave · Review our{" "}
              <Link href="/privacy" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
                Privacy Policy
              </Link>
            </p>
          </div>
        </section>

        <section
          aria-labelledby="research-spine-heading"
          className="border-b border-border-subtle px-4 py-14 sm:px-6 lg:px-8"
        >
          <div className="mx-auto max-w-6xl">
            <div className="mb-8 max-w-3xl">
              <h2
                id="research-spine-heading"
                className="font-display text-3xl font-semibold text-foreground md:text-4xl"
              >
                Capture is the beginning, not the finished story.
              </h2>
              <p className="mt-4 text-base leading-7 text-muted-foreground md:text-lg">
                Assist With Family History preserves the path from source material
                to reviewed writing. Each stage keeps the evidence and its
                uncertainty visible.
              </p>
            </div>
            <ResearchSpine activeStage="capture" />
          </div>
        </section>

        <section className="px-4 py-14 sm:px-6 lg:px-8" aria-labelledby="extension-does-heading">
          <div className="mx-auto max-w-6xl">
            <h2 id="extension-does-heading" className="max-w-3xl font-display text-3xl font-semibold md:text-4xl">
              A deliberate handoff from browser to vault.
            </h2>

            <div className="mt-8 grid gap-x-10 md:grid-cols-2">
              {captureFeatures.map((feature) => (
                <article key={feature.title} className="flex gap-4 border-t border-border py-6">
                  <feature.icon aria-hidden="true" className="mt-1 h-5 w-5 shrink-0 text-evidence" />
                  <div>
                    <h3 className="font-display text-2xl font-semibold text-foreground">{feature.title}</h3>
                    <p className="mt-2 leading-7 text-muted-foreground">{feature.description}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-border-subtle px-4 py-14 sm:px-6 lg:px-8" aria-labelledby="capture-workflow-heading">
          <div className="mx-auto max-w-6xl">
            <h2 id="capture-workflow-heading" className="font-display text-3xl font-semibold md:text-4xl">
              Four visible, reviewable steps.
            </h2>

            <ol className="mt-8">
              {captureSteps.map((step, index) => (
                <li key={step.title} className="flex gap-4 border-t border-border py-5 sm:gap-6">
                  <span className="w-8 shrink-0 font-display text-2xl font-semibold leading-none text-evidence" data-figure="">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display text-xl font-semibold">{step.title}</h3>
                    <p className="mt-1.5 leading-7 text-muted-foreground">
                      {step.description}
                    </p>
                  </div>
                  <step.icon
                    aria-hidden="true"
                    className="mt-1 hidden h-5 w-5 shrink-0 text-muted-foreground sm:block"
                  />
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="installation" className="scroll-mt-24 border-t border-border-subtle px-4 py-14 sm:px-6 lg:px-8" aria-labelledby="installation-heading">
          <div className="mx-auto max-w-6xl">
            <h2 id="installation-heading" className="font-display text-3xl font-semibold md:text-4xl">
              Install the unpacked extension.
            </h2>
            <p className="mt-4 max-w-2xl leading-7 text-muted-foreground">
              The current release is installed manually in Chrome, Edge, or
              Brave. Keep the extracted folder after installation.
            </p>

            <ol className="mt-8">
              <InstallationStep number="1" title="Download and extract">
                <p>
                  Download the ZIP file and extract it to a folder you will
                  keep, such as your Documents folder.
                </p>
                <Button asChild variant="outline" className="mt-4 h-11 rounded-full border-border-strong">
                  <a
                    href="/extension-download/assist-with-family-history-extension.zip"
                    download
                  >
                    <Download aria-hidden="true" className="mr-2 h-4 w-4" />
                    Download ZIP
                  </a>
                </Button>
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

        <section className="border-t border-border-subtle px-4 py-14 sm:px-6 lg:px-8">
          <h2 className="sr-only">How capture stays deliberate</h2>
          <div className="mx-auto grid max-w-6xl gap-x-10 md:grid-cols-3">
            <DetailSection icon={Clock} title="Measured pacing">
              <li>Delays between visible capture actions</li>
              <li>A hard cap on source expansions</li>
              <li>One person page per standard capture</li>
            </DetailSection>
            <DetailSection icon={FileJson} title="Evidence preserved">
              <li>Source titles, citation text, and record links</li>
              <li>Indexed fields, related people, and places</li>
              <li>Memories, capture metadata, and diagnostics</li>
            </DetailSection>
            <DetailSection icon={Shield} title="Private by default">
              <li>Capture starts only after your visible consent</li>
              <li>You control the exported package</li>
              <li>Import review does not publish a family story</li>
            </DetailSection>
          </div>
        </section>

        <section className="border-t border-border px-4 py-14 sm:px-6 md:py-20 lg:px-8" aria-labelledby="extension-ready-heading">
          <div className="mx-auto max-w-6xl">
            <h2 id="extension-ready-heading" className="max-w-3xl font-display text-3xl font-semibold md:text-5xl">
              Capture one person. Review one package.
            </h2>
            <p className="mt-5 max-w-2xl text-lg leading-8 text-muted-foreground">
              Keep the first step small and inspectable. Nothing is merged into
              the vault until you open the import review and confirm it.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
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
                <Link href="/app/imports" prefetch={false}>
                  Open Imports workspace
                  <ArrowRight aria-hidden="true" className="ml-2 h-5 w-5" />
                </Link>
              </Button>
            </div>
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
    <li className="flex gap-4 border-t border-border py-6 sm:gap-6">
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

function DetailSection({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Clock;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-t border-border py-6">
      <Icon aria-hidden="true" className="h-6 w-6 text-evidence" />
      <h3 className="mt-3 font-display text-2xl font-semibold text-foreground">{title}</h3>
      <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
        {children}
      </ul>
    </div>
  );
}
