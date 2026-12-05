import { MarketingPage } from "@/components/layout/MarketingPage";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { STORY_PUBLICATION_SUMMARY } from "@/lib/mcp/setupCopy";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL, SUPPORT_EMAIL_HREF } from "@/lib/site/support";

export const metadata = createPageMetadata({
  title: "Privacy",
  description: "How Assist With Family History handles account information, private research, AI connections, and published stories.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl space-y-6 px-4 pt-28 pb-16 sm:px-6">
        <h1 className="text-5xl font-bold sm:text-6xl">Privacy</h1>
        <p className="text-lg text-muted-foreground">Your family history workspace is private by default.</p>

        <h2 className="text-2xl font-semibold">What the service stores</h2>
        <p>
          Clerk handles sign-in. Convex stores workspace records such as people, sources, notes, stories,
          and AI connection settings. Uploaded media may be stored in Backblaze B2. Vercel processes requests
          to serve the site. FamilySearch records enter your workspace through imports you choose to make.
        </p>

        <h2 className="text-2xl font-semibold">What connected AI can access</h2>
        <p>
          When you connect an AI app, you grant it permission through OAuth. Access follows the connection’s
          permissions and the workspace’s privacy rules. Review or revoke a connection in AI settings.
          Your AI provider may keep data it already received under its own privacy policy. If you use the optional
          built-in AI processing, the material you submit is sent to OpenRouter and the selected model provider.
        </p>

        <h2 className="text-2xl font-semibold">What can be published</h2>
        <p>
          {STORY_PUBLICATION_SUMMARY} Publishing is subject to
          review and privacy checks for living people and sensitive material. A public story does
          not grant access to the rest of the tree. You can unpublish a story from the workspace.
        </p>

        <h2 className="text-2xl font-semibold">Your records and account</h2>
        <p>
          Export your workspace records from Your data in Settings. The export excludes original media
          files. See <SafeLink className="inline-flex min-h-6 items-center underline" href="/delete-account">Deleting your account</SafeLink> for current deletion options.
        </p>

        <h2 className="text-2xl font-semibold">Privacy questions</h2>
        <p>
          Email <SafeAnchor className="inline-flex min-h-6 items-center underline" href={SUPPORT_EMAIL_HREF}>{SUPPORT_EMAIL}</SafeAnchor>.
          We receive the information you choose to send and use it to respond.
        </p>
      </main>
    </MarketingPage>
  );
}
