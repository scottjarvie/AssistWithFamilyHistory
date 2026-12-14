import type { Metadata } from "next";
import { SafeLink } from "@/components/layout/SafeLink";
import { Button } from "@/components/ui/button";
import { getVisibleExperiments, isExperimentLaunchAvailable, type ExperimentPrivacyRisk } from "@/lib/experiments/registry";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "Experimental Tools",
  description: "Review beta and experimental genealogy tools without mixing prototypes into the main workflow.",
  path: "/app/experiments",
});

const privacyLabels: Record<ExperimentPrivacyRisk, string> = {
  low: "Low privacy risk",
  medium: "Privacy review",
  high: "High privacy risk",
};

/** One plain row for each experiment. Its privacy notes and what it needs open in place. */
export default function ExperimentalToolsPage() {
  return (
    <div className="max-w-3xl p-4 sm:p-8">
      <h1 className="font-display text-4xl font-semibold leading-tight text-foreground sm:text-5xl">Experiments</h1>
      <p className="mt-1 text-sm text-muted-foreground">Experimental tools lab. These can change or go away.</p>
      <ul className="mt-4 divide-y divide-border border-y border-border">
        {getVisibleExperiments().map((experiment) => (
          <li key={experiment.id} className="py-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="min-w-0 font-display text-lg font-semibold text-foreground">{experiment.title}</h2>
              {isExperimentLaunchAvailable(experiment) && experiment.launch.href
                ? <Button asChild variant="outline" className="min-h-11 shrink-0"><SafeLink href={experiment.launch.href} aria-label={`Open ${experiment.title}`}>Open</SafeLink></Button>
                : <span className="shrink-0 text-sm text-muted-foreground">Not open yet</span>}
            </div>
            <p className="text-sm leading-6 text-muted-foreground">{experiment.summary}</p>
            <details>
              <summary className="disclosure inline-flex min-h-11 cursor-pointer items-center text-sm text-primary">{privacyLabels[experiment.privacyRisk]} · what it needs</summary>
              <div className="space-y-2 pb-2 text-sm leading-6 text-foreground">
                <p>{experiment.purpose}</p>
                <p><strong className="font-medium">Stage:</strong> {experiment.visibility}, {experiment.maturity}</p>
                <p><strong className="font-medium">Needs:</strong> {experiment.requiredData.join("; ")}</p>
                <ul className="list-disc pl-5">{experiment.privacyNotes.map((note) => <li key={note}>{note}</li>)}</ul>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
