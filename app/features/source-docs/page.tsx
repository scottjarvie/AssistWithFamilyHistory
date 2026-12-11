/**
 * Source Docs Feature Page
 * 
 * Purpose: Deep dive on the vault's source documentation workflow
 * 
 * Key Elements:
 * - Feature overview
 * - How it works
 * - Output examples
 * - CTA to try the tool
 * 
 * Dependencies:
 * - @/components/layout/MarketingNav
 * - @/components/layout/Footer
 * - @/components/ui/button
 * 
 * Last Updated: Initial setup
 */

import { MarketingPage } from "@/components/layout/MarketingPage";
import { Button } from "@/components/ui/button";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { ArrowRight, FileText, Brain, Download, CheckCircle } from "lucide-react";
import type { Metadata } from "next";
import { createPageMetadata } from "@/lib/seo";

const steps = [
  {
    step: 1,
    title: "Install the extension",
    description: "Add our Chrome extension to your browser. It activates when you visit FamilySearch person pages.",
  },
  {
    step: 2,
    title: "Capture FamilySearch data",
    description: "Use the extension to capture sources or memories for a person, including indexed information, citations, relationships, and place mentions.",
  },
  {
    step: 3,
    title: "Import to the app",
    description: "Import the capture package into the Research Vault so people, places, documents, and research history update together.",
  },
  {
    step: 4,
    title: "Generate the raw document",
    description: "The app creates a clean, deterministic evidence document with all source information organized and anchored.",
  },
  {
    step: 5,
    title: "AI contextualization",
    description: "Use AI to analyze sources, find patterns, identify conflicts, group duplicates, and create a research-ready dossier.",
  },
];

const outputs = [
  {
    icon: FileText,
    title: "Raw evidence document",
    description: "A complete, lossless capture of all source data. Deterministic (no AI), organized with source anchors (S1, S2, etc.), and perfect for archival purposes.",
  },
  {
    icon: Brain,
    title: "Contextualized dossier",
    description: "AI-generated analysis that synthesizes sources, identifies verified facts with confidence levels, finds conflicts, builds timelines, and suggests research directions.",
  },
];

export const metadata: Metadata = createPageMetadata({
  title: "Source Documentation In The Research Vault",
  description:
    "Learn how the Research Vault captures FamilySearch records and turns them into raw evidence documents, dossiers, and AI-ready context packs.",
  path: "/features/source-docs",
});

export default function SourceDocsFeaturePage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-24 pb-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Header */}
          <div className="text-center mb-16">
            <div className="w-16 h-16 bg-annotation-surface rounded-2xl flex items-center justify-center mx-auto mb-6">
              <FileText className="w-8 h-8 text-annotation" />
            </div>
            <h1 className="text-4xl sm:text-5xl font-bold text-foreground mb-6">
              Source documentation in the Research Vault
            </h1>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              Capture FamilySearch evidence, merge it into a canonical research graph, and generate raw documents, dossiers, and context packs from one person workspace.
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              <Link href="/features" className="text-annotation hover:underline">
                Browse all features
              </Link>
              {" · "}
              <Link href="/extension" className="text-annotation hover:underline">
                Install the browser extension
              </Link>
            </p>
          </div>

          {/* Key Benefits */}
          <section className="mb-16">
            <h2 className="sr-only">Key Benefits</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-6">
              <div className="flex items-start gap-3 md:block md:p-6 md:text-center">
                <CheckCircle className="h-6 w-6 shrink-0 text-green-600 md:mx-auto md:mb-3 md:h-8 md:w-8" />
                <div>
                  <h3 className="font-semibold text-foreground mb-1 md:mb-2">Capture everything</h3>
                  <p className="text-muted-foreground text-sm">
                    All indexed information, citations, tags, and attachments in one place.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 md:block md:p-6 md:text-center">
                <CheckCircle className="h-6 w-6 shrink-0 text-green-600 md:mx-auto md:mb-3 md:h-8 md:w-8" />
                <div>
                  <h3 className="font-semibold text-foreground mb-1 md:mb-2">Find patterns</h3>
                  <p className="text-muted-foreground text-sm">
                    AI identifies duplicates, conflicts, and connections across sources.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 md:block md:p-6 md:text-center">
                <CheckCircle className="h-6 w-6 shrink-0 text-green-600 md:mx-auto md:mb-3 md:h-8 md:w-8" />
                <div>
                  <h3 className="font-semibold text-foreground mb-1 md:mb-2">Export everything</h3>
                  <p className="text-muted-foreground text-sm">
                    All outputs in Markdown. Use them anywhere, share with anyone.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* How It Works */}
          <section className="mb-16">
            <h2 className="text-2xl font-bold text-foreground mb-8 text-center">
              How it works
            </h2>
            <div className="space-y-6">
              {steps.map((step) => (
                <div key={step.step} className="flex gap-4">
                  <span className="flex-shrink-0 w-8 h-8 bg-amber-700 text-white rounded-full flex items-center justify-center font-bold text-sm">
                    {step.step}
                  </span>
                  <div>
                    <h3 className="font-semibold text-foreground">{step.title}</h3>
                    <p className="text-muted-foreground">{step.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Outputs */}
          <section className="mb-16">
            <h2 className="text-2xl font-bold text-foreground mb-8 text-center">
              What you get
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {outputs.map((output) => (
                <div key={output.title} className="bg-muted rounded-2xl p-6">
                  <output.icon className="w-8 h-8 text-annotation mb-4" />
                  <h3 className="font-semibold text-foreground mb-2">
                    {output.title}
                  </h3>
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {output.description}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* AI Options */}
          <section className="mb-16">
            <h2 className="text-2xl font-bold text-foreground mb-6 text-center">
              Flexible AI processing
            </h2>
            <div className="bg-annotation-surface rounded-2xl p-8">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div>
                  <h3 className="font-semibold text-foreground mb-2 flex items-center gap-2">
                    <Download className="w-5 h-5 text-annotation" />
                    In-app processing
                  </h3>
                  <p className="text-muted-foreground text-sm">
                    Connect your OpenRouter API key and process directly in the app,
                    choosing from the models your own key gives you access to.
                  </p>
                </div>
                <div>
                  <h3 className="font-semibold text-foreground mb-2 flex items-center gap-2">
                    <Download className="w-5 h-5 text-annotation" />
                    Export and import workflow
                  </h3>
                  <p className="text-muted-foreground text-sm">
                    Export prompts and data, use any AI tool you prefer, then import 
                    the results. Perfect for complex research or premium models.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* CTA */}
          <div className="text-center">
            <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button
                asChild
                className="h-12 w-full rounded-full bg-[#234d5e] px-7 text-[#f7f3e8] hover:bg-[#1f4554] sm:w-auto"
              >
                <Link href="/app/imports" prefetch={false} className="flex items-center gap-2">
                  Open the imports workspace
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                className="h-12 w-full rounded-full border-[#9f5a2d66] bg-card px-7 text-annotation hover:bg-card sm:w-auto"
              >
                <Link href="/extension">Install the extension</Link>
              </Button>
            </div>
          </div>
        </div>
      </main>
    </MarketingPage>
  );
}
