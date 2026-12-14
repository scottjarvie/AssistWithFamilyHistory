import { FamilyHistoryFeedbackForm } from "@/components/layout/FamilyHistoryFeedback";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { createPageMetadata } from "@/lib/seo";

export const metadata = createPageMetadata({
  title: "Feedback",
  description: "Share a bug, feature idea, or question about Assist With Family History.",
  path: "/feedback",
});

export default function FeedbackPage() {
  return (
    <MarketingPage showFeedback={false}>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-6 px-4 pt-28 pb-16 sm:px-6">
        <h1 className="text-5xl font-bold sm:text-6xl">Feedback</h1>
        <p className="text-lg text-muted-foreground">
          Tell the Assist With Life team what works well, what broke, or what would make Family History more useful.
          Leave out passwords and private details about living people.
        </p>
        <FamilyHistoryFeedbackForm source="feedback" />
      </main>
    </MarketingPage>
  );
}
