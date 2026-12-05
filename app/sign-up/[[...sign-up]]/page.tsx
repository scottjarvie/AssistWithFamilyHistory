import { ClerkEntry } from "@/components/layout/ClerkEntry";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeLink } from "@/components/layout/SafeLink";
import { isClerkEnabled } from "@/lib/clerk/config";
import { createPageMetadata } from "@/lib/seo";

export const metadata = {
  ...createPageMetadata({
    title: "Create an account",
    description: "Create a private Assist With Family History workspace for evidence, discoveries, and stories.",
    path: "/sign-up",
  }),
  robots: { index: false, follow: false },
};

export default function SignUpPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="grid min-h-[70vh] justify-items-center gap-5 px-4 pt-28 pb-16 text-center">
        {isClerkEnabled() ? (
          <ClerkEntry mode="sign-up" />
        ) : (
          <>
            <h1 className="text-4xl font-bold sm:text-5xl">Create an account</h1>
            <p className="text-muted-foreground">Account registration is unavailable in this environment.</p>
            <nav aria-label="Account policies" className="flex flex-wrap justify-center gap-4 text-sm">
              <SafeLink href="/privacy" className="inline-flex min-h-8 items-center underline">Privacy</SafeLink>
              <SafeLink href="/terms" className="inline-flex min-h-8 items-center underline">Terms</SafeLink>
            </nav>
          </>
        )}
      </main>
    </MarketingPage>
  );
}
