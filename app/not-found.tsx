import { NotFoundAccountLink } from "@/components/layout/NotFoundAccountLink";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeLink } from "@/components/layout/SafeLink";

export default function NotFound() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="mx-auto min-h-[60vh] max-w-3xl space-y-6 px-4 pt-28 pb-16 sm:px-6">
        <h1 className="text-5xl font-bold sm:text-6xl">Page not found</h1>
        <p className="text-lg text-muted-foreground">The page may have moved, or the address may be incorrect.</p>
        <div className="flex flex-wrap gap-3">
          <NotFoundAccountLink />
          <SafeLink href="/" className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 font-semibold text-primary-foreground">
            Back to home
          </SafeLink>
          <SafeLink href="/ai" className="inline-flex min-h-11 items-center rounded-full border px-5">Connect your AI</SafeLink>
          <SafeLink href="/support" className="inline-flex min-h-11 items-center rounded-full border px-5">Support</SafeLink>
        </div>
      </main>
    </MarketingPage>
  );
}
