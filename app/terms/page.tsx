import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";

export const metadata = createPageMetadata({
  title: "Terms",
  description: "Terms for using Assist With Family History to keep research, connect an AI, and publish stories.",
  path: "/terms",
});

export default function TermsPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-6 px-4 pt-28 pb-16 sm:px-6">
        <h1 className="text-5xl font-bold sm:text-6xl">Terms</h1>
        <p className="text-lg text-muted-foreground">
          Assist With Family History is a workspace for keeping evidence, research, and stories together.
        </p>

        <h2 className="text-2xl font-semibold">Your account and records</h2>
        <p>
          Keep your sign-in secure. You retain any rights you have in the material you add. Only upload or publish
          material you have permission to use, and respect the privacy of living people and the terms of
          the archives and services you draw from.
        </p>

        <h2 className="text-2xl font-semibold">Research, AI, and publication</h2>
        <p>
          Treat AI suggestions and imported claims as research leads. Check the evidence before you rely
          on a claim or publish a story. You choose which AI to connect and what access to grant. See
          our <SafeLink className="inline-flex min-h-6 items-center underline" href="/privacy">Privacy policy</SafeLink> for
          how workspace data is handled.
        </p>

        <h2 className="text-2xl font-semibold">Availability and questions</h2>
        <p>
          The service is in development and features may change. You can export your workspace records
          from Settings. For questions, email <SafeAnchor className="inline-flex min-h-6 items-center underline" href={SUPPORT_EMAIL_HREF}>{SUPPORT_EMAIL}</SafeAnchor>.
        </p>
      </main>
    </MarketingPage>
  );
}
