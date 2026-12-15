import { HeritagePrompts } from "@/components/marketing/HeritagePrompts";
import { CopyConnectionText } from "@/components/ai/CopyConnectionText";
import { MarketingPage } from "@/components/layout/MarketingPage";
import { DisclosureIcon } from "@/components/marketing/drawn/DisclosureIcon";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { AI_SETTINGS_URL } from "@/lib/mcp/accessCopy";
import {
  FAMILY_HISTORY_CONTROL_TOOLS,
  FAMILY_HISTORY_DISCOVERY_TOOLS,
  FAMILY_HISTORY_SCOPE_INFO,
  FAMILY_HISTORY_TOOLS,
  NEVER_EXPOSED,
  NEVER_PERMITTED,
} from "@/lib/mcp/catalog";
import {
  AI_FIRST_PROMPT,
  AI_SETUP_PATH,
  AI_SIGN_IN_SUMMARY,
  CLAUDE_PLUGINS_HELP,
  CLAUDE_REMOTE_HELP,
  MCP_CONNECTION_URL,
} from "@/lib/mcp/setupCopy";
import { SITE_BRIEF } from "@/lib/mcp/siteBrief";
import { createPageMetadata } from "@/lib/seo";

export const metadata = createPageMetadata({
  title: "Connect your AI",
  description: "Connect Claude or another compatible AI to your private family history workspace using remote MCP and OAuth.",
  path: AI_SETUP_PATH,
});

export default function AiSetupPage() {
  return (
    <MarketingPage>
      <main id="main-content" tabIndex={-1} className="pt-[4.5rem]">
        <section className="border-b border-border-subtle">
          <div className="mx-auto grid max-w-5xl items-center gap-6 px-5 py-8 sm:px-8 sm:py-12 lg:grid-cols-[1.15fr_0.85fr]">
            <div>
              <h1 className="max-w-4xl font-display text-4xl font-semibold leading-[1.02] text-foreground sm:text-5xl lg:text-6xl">
                Connect your AI to your family history.
              </h1>
              <p className="mt-4 max-w-xl text-lg leading-7 text-muted-foreground">
                Give the AI you choose a place to pick up your research, find the evidence,
                and save what you decide to keep.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <SafeLink href="#setup" className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 font-semibold text-primary-foreground">
                  See setup steps
                </SafeLink>
                <SafeLink href="/ai.txt" className="inline-flex min-h-11 items-center rounded-full border border-border-strong px-5 font-medium text-foreground">
                  Open the tool guide
                </SafeLink>
              </div>
            </div>
            <aside className="min-w-0 max-w-full rounded-lg border border-border bg-card p-4 text-foreground sm:p-6" aria-label="Connection address">
              <CopyConnectionText label="Paste this address into your AI" value={MCP_CONNECTION_URL} />
            </aside>
          </div>
        </section>

        <div className="mx-auto min-w-0 max-w-5xl space-y-10 px-5 py-8 [overflow-wrap:anywhere] sm:px-8 sm:py-12">
          <section id="setup" className="scroll-mt-24 space-y-4" aria-labelledby="setup-title">
            <h2 id="setup-title" className="font-display text-3xl font-semibold sm:text-4xl">Set up a connection</h2>
            <div className="border-t border-border pt-5">
              <h3 className="font-display text-2xl font-semibold">Claude</h3>
              <ol className="mt-4 list-decimal space-y-3 pl-6 text-muted-foreground">
                <li>
                  Open <SafeAnchor className="inline-flex min-h-11 items-center text-primary underline" href="https://claude.ai/plugins">Plugins</SafeAnchor> in
                  the sidebar and look for connectors. If your sidebar still says Customize, use Customize → Connectors.
                </li>
                <li>Choose Add custom connector or the custom Web option. Paste the address above, including <code>/mcp</code>.</li>
                <li>Choose OAuth. If asked how the client should register, choose automatic registration (DCR).</li>
                <li>Add the connector, sign in to Family History, and enable the connector in your chat.</li>
              </ol>
              <details className="fh-disclosure mt-4 border-t border-border">
                <summary className="min-h-11 cursor-pointer py-3 font-semibold"><DisclosureIcon kind="more" />If something looks different</summary>
              <p className="text-sm text-muted-foreground">
                A managed Claude workspace may require an owner to add the connector. These steps follow the provider’s setup documentation.
                A full Family History lifecycle in Claude has not been verified.
              </p>
              <p className="mt-2 flex flex-wrap gap-x-4 text-sm">
                <SafeAnchor href={CLAUDE_PLUGINS_HELP} className="inline-flex min-h-11 items-center text-primary underline">Plugins rollout</SafeAnchor>
                <SafeAnchor href={CLAUDE_REMOTE_HELP} className="inline-flex min-h-11 items-center text-primary underline">Custom connector instructions</SafeAnchor>
              </p>
              </details>
            </div>
            <details className="fh-disclosure border-y border-border">
              <summary className="min-h-11 cursor-pointer py-3 font-semibold"><DisclosureIcon kind="more" />Other AI apps</summary>
              <p className="pb-4 text-muted-foreground">
                Look for custom remote MCP over Streamable HTTP with OAuth. Use the address above and sign in
                when prompted. Menu names and connector availability vary by app.
              </p>
            </details>
            <div className="border-l-2 border-evidence pl-4">
              <h3 className="font-display text-xl font-semibold">Try a first prompt</h3>
              <p className="mt-2 min-w-0 max-w-full text-muted-foreground [overflow-wrap:anywhere]">“{AI_FIRST_PROMPT}”</p>
            </div>
          </section>

          <section aria-labelledby="permissions-title" className="space-y-4">
            <h2 id="permissions-title" className="font-display text-3xl font-semibold">What the connection can do</h2>
            <p className="text-muted-foreground">{AI_SIGN_IN_SUMMARY}</p>
            <SafeAnchor href={AI_SETTINGS_URL} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
              Manage AI connections
            </SafeAnchor>
            <details className="fh-disclosure border-y border-border">
              <summary className="min-h-11 cursor-pointer py-3 font-semibold">
                <DisclosureIcon kind="settings" />
                Access details · {FAMILY_HISTORY_SCOPE_INFO.length} permissions · {FAMILY_HISTORY_TOOLS.length + FAMILY_HISTORY_CONTROL_TOOLS.length + FAMILY_HISTORY_DISCOVERY_TOOLS.length} tools
              </summary>
              <dl className="min-w-0 max-w-full space-y-4 pb-4 text-sm [overflow-wrap:anywhere]">
                {FAMILY_HISTORY_SCOPE_INFO.map(scope => (
                  <div key={scope.scope} className="border-t border-border pt-3">
                    <dt className="font-semibold">{scope.label}</dt>
                    <dd className="mt-1 text-muted-foreground">{scope.grants} {scope.limit}</dd>
                  </div>
                ))}
              </dl>
              <h3 className="font-semibold">Connection limits</h3>
              <ul className="mt-2 min-w-0 max-w-full list-disc space-y-1 pb-4 pl-5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {[...NEVER_EXPOSED, ...NEVER_PERMITTED].map(entry => <li key={entry}>{entry}</li>)}
              </ul>
              <SafeLink href="/ai.txt" className="inline-flex min-h-11 items-center text-sm text-primary underline">Read the complete tool index</SafeLink>
            </details>
            <details className="fh-disclosure border-b border-border">
              <summary className="min-h-11 cursor-pointer py-3 font-semibold"><DisclosureIcon kind="more" />AI reading this page? Start here</summary>
              <p id="site-brief" className="min-w-0 max-w-full pb-4 text-sm text-muted-foreground [overflow-wrap:anywhere]">{SITE_BRIEF}</p>
            </details>
          </section>
          <HeritagePrompts/>
        </div>
      </main>
    </MarketingPage>
  );
}
