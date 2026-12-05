import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeAnchor } from "@/components/layout/SafeLink";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";

export const metadata = createPageMetadata({
  title: "Contact",
  description: "Contact Assist With Family History about support, feedback or privacy.",
  path: "/contact",
});

export default function ContactPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-6 px-4 pt-28 pb-16 sm:px-6">
        <h1 className="text-5xl font-bold sm:text-6xl">Contact</h1>
        <p className="text-lg text-muted-foreground">
          For support, feature suggestions, or privacy questions, email Assist With Life. Include
          “Family History” in the subject so we know which workspace you mean.
        </p>
        <SafeAnchor
          className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 font-semibold text-primary-foreground"
          href={SUPPORT_EMAIL_HREF}
        >
          {SUPPORT_EMAIL}
        </SafeAnchor>
      </main>
    </MarketingPage>
  );
}
