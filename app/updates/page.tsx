import type { Metadata } from "next";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { ReleaseLog } from "@/components/updates/ReleaseLog";
import { releaseNotes } from "@/lib/releaseNotes";
import { createPageMetadata } from "@/lib/seo";

export const metadata: Metadata = createPageMetadata({
  title: "What's New",
  description: "Created, fixed, and upgraded changes in Assist With Family History.",
  path: "/updates",
});

export default function UpdatesPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-[4.5rem]">
        <section className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
          <h1 className="mb-5 font-display text-4xl font-semibold text-foreground sm:text-5xl">What&apos;s New</h1>
          <ReleaseLog entries={releaseNotes} />
        </section>
      </main>
    </MarketingPage>
  );
}
