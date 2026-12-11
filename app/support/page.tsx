import { FamilyHistoryFeedbackForm } from "@/components/layout/FamilyHistoryFeedback";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { createPageMetadata } from "@/lib/seo";

export const metadata = createPageMetadata({
  title: "Support",
  description: "Contact Assist With Life for help with Assist With Family History.",
  path: "/support",
});

export default function SupportPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-6 px-4 pt-28 pb-16 sm:px-6">
        <h1 className="text-5xl font-bold sm:text-6xl">Support</h1>
        <p className="text-lg text-muted-foreground">
          Ask the Assist With Life team for help with your workspace or a privacy question.
        </p>
        <h2 className="text-2xl font-semibold">What to include</h2>
        <p className="text-muted-foreground">
          Tell us which page you were on, what happened, and what you expected. Leave out passwords,
          recovery codes, and private details about living people.
        </p>
        <FamilyHistoryFeedbackForm source="support" />
      </main>
    </MarketingPage>
  );
}
