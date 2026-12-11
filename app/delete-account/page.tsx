import type { Metadata } from "next";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeAnchor, SafeLink as Link } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";

export const metadata: Metadata = createPageMetadata({
  title: "Account deletion status and data export",
  description: "Export your workspace records from Assist With Family History and check account deletion availability. Self-service deletion is not available yet.",
  path: "/delete-account",
});

/**
 * The public explanation of deletion (Core §7; app stores ask for one).
 * Honest about today: export is self-service, deletion is not self-service until
 * the in-app deletion (tracker AWF-0074) ships.
 */
export default function DeleteAccountPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-24 pb-16">
        <article className="mx-auto max-w-3xl space-y-6 px-4 text-muted-foreground sm:px-6 lg:px-8">
          <h1 className="text-4xl font-bold text-foreground">Deleting your account</h1>
          <p className="text-lg">
            Your family history is yours. You can export your workspace records at any time, and
            review what account deletion will remove when it is available.
          </p>

          <h2 className="text-2xl font-semibold text-foreground">Today</h2>
          <ol className="list-decimal space-y-2 pl-6">
            <li>
              Sign in and open <strong>Your data</strong> (<Link className="underline" href="/app/settings/data" prefetch={false}>/app/settings/data</Link>).
            </li>
            <li>
              Download your export. It holds workspace records, with who made them and when.
              Photos and scans are listed as records. Their original files are not inside it.
            </li>
            <li>
              For account deletion questions, email{" "}
              <SafeAnchor className="inline-flex min-h-6 items-center underline" href={SUPPORT_EMAIL_HREF}>
                {SUPPORT_EMAIL}
              </SafeAnchor>. Self-service account deletion is still in development.
            </li>
          </ol>

          <h2 className="text-2xl font-semibold text-foreground">What deletion will remove</h2>
          <p>
            Every person, relationship, fact, source, citation, note, story and Queue item in your
            workspace, with their history; every photo, scan and document you or your AI uploaded,
            including every stored copy of each; and your AI connections.
          </p>

          <h2 className="text-2xl font-semibold text-foreground">What is kept elsewhere</h2>
          <p>
            Clerk handles sign-in. Your AI app keeps its own copy of your conversations with it, which this
            site cannot reach. Anything you saw on FamilySearch stays on FamilySearch.
          </p>
        </article>
      </main>
    </MarketingPage>
  );
}
