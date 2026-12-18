import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { SectionGlyph } from "@/components/design";
import { SettingsRouteNav } from "@/components/settings/SettingsRouteNav";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";

export const metadata: Metadata = createPageMetadata({
  title: "Your data",
  description: "Download everything in your private Family History workspace, and how deleting works.",
  path: "/app/settings/data",
});

export const dynamic = "force-dynamic";

const textLink = "text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary";

/**
 * Your data (Core §7): export now; deletion stated honestly. Self-service
 * deletion is not built yet (tracker AWF-0074), so this page says so instead
 * of showing a button that would leave files behind.
 */
export default function YourDataPage() {
  return (
    <div className="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-8">
      <SettingsRouteNav active="data" />
      <header className="max-w-3xl">
        <h1 className="font-display text-4xl font-semibold leading-tight text-ink sm:text-5xl">Your data</h1>
        <p className="mt-2 text-pencil">Everything in your workspace is yours. Take a copy whenever you like.</p>
      </header>

      <div className="mt-6 max-w-4xl">
        <DataSection id="download" glyph="documents" title="Download everything"
          description="One JSON file with every person, relationship, fact, source, citation, story, Queue item and AI connection in your workspace, with who made each one and when.">
          <a
            href="/api/vault/export"
            download
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Download my export
          </a>
          <div role="note" data-export-excludes-originals className="rounded-md border-l-4 border-annotation bg-annotation/10 px-3 py-2">
            <p><span className="font-semibold">Not included: your original photo and scan files.</span> Photos and scans are listed in the file as records. Their original files are not inside it.</p>
            <p className="mt-1">To keep your own copy of an original, open it in the <Link className={textLink} href="/app/library">Library</Link> and use its <span className="font-medium">Download</span> button. Originals stay stored in your workspace.</p>
          </div>
          <p className="text-pencil">A large tree can take a minute to prepare. Keep this tab open until the download finishes.</p>
        </DataSection>

        <DataSection id="delete" glyph="history" title="Deleting your account" description="Not available from this page yet.">
          <p>
            Deleting has to remove every record and every stored copy of every file, so it is being built
            carefully. Until it is here, download your export first.
          </p>
          <p>
            How deletion will work, and what it removes, is on <Link className={textLink} href="/delete-account">Deleting your account</Link>.
          </p>
          <p>
            Questions about deleting your account? Email <a className={textLink} href={SUPPORT_EMAIL_HREF}>{SUPPORT_EMAIL}</a>.
          </p>
        </DataSection>

        <DataSection id="connections" glyph="relationships" title="Your AI connections" description="See, narrow or remove what each connected AI may do.">
          <Link className={`inline-flex min-h-11 items-center ${textLink}`} href="/app/settings/ai">Open AI connections</Link>
        </DataSection>
      </div>
    </div>
  );
}

function DataSection({ id, glyph, title, description, children }: { id: string; glyph: "documents" | "history" | "relationships"; title: string; description: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="grid scroll-mt-24 gap-3 border-t border-border-subtle py-6 md:grid-cols-[15rem_minmax(0,1fr)] md:gap-8">
      <div className="min-w-0">
        <h2 id={`${id}-heading`} className="flex items-center gap-2 font-display text-xl font-semibold text-ink">
          <SectionGlyph kind={glyph} className="size-4 shrink-0 text-primary" />
          {title}
        </h2>
        <p className="mt-1 text-sm leading-6 text-pencil">{description}</p>
      </div>
      <div className="min-w-0 space-y-3 text-sm leading-6 text-ink">{children}</div>
    </section>
  );
}
