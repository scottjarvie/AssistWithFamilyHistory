import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeAnchor } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";

export const metadata = createPageMetadata({
  title: "Support",
  description: "Email Assist With Life for help with Assist With Family History.",
  path: "/support",
});

export default function SupportPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-6 px-4 pt-28 pb-16 sm:px-6">
        <h1 className="text-5xl font-bold sm:text-6xl">Support</h1>
        <p className="text-lg text-muted-foreground">
          Email us for help with your workspace, feedback, or privacy questions.
        </p>
        <SafeAnchor
          className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 font-semibold text-primary-foreground"
          href={SUPPORT_EMAIL_HREF}
        >
          {SUPPORT_EMAIL}
        </SafeAnchor>
        <h2 className="text-2xl font-semibold">What to include</h2>
        <p className="text-muted-foreground">
          Tell us which page you were on, what happened, and what you expected. Leave out passwords,
          recovery codes, and private details about living people.
        </p>
      </main>
    </MarketingPage>
  );
}
