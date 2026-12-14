import { HeritageActivity } from "@/components/activity/HeritageActivity";
import { projectResearchLog } from "@/lib/vault/collectionRows";
import { ManageOriginalsPanel } from "@/components/vault/ManageOriginalsPanel";
import { VaultStorageCleanupCard } from "@/components/vault/VaultStorageCleanupCard";
import { PersonStorageTable } from "@/components/vault/PersonStorageTable";
import { listOwnerStorageMedia, loadPersonStorage, manageOwnerMedia, previewVaultCleanup, runVaultCleanupStep } from "./personStorageActions";
import {QueueOverview} from "@/components/queue/QueueOverview";
import type { Metadata } from "next";
import { SafeLink as Link } from "@/components/layout/SafeLink";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { VaultStateCard } from "@/components/vault/VaultStateCard";
import { createPageMetadata } from "@/lib/seo";
import {
  getAuthedConvexClient,
  getConvexRuntimeIssue,
  getConvexUnavailableState,
  isConvexConfigured,
} from "@/lib/convex/server";
import { formatBytes } from "@/convex/lib/usageLimits/core";
import { ADMIN_UNBOUNDED_BYTES } from "@/convex/lib/usageLimits/proGates";
import { api } from "@/convex/_generated/api";
import { getVaultAccessContext } from "@/lib/vault/server";

export const metadata: Metadata = createPageMetadata({
  title: "Your stats",
  description: "How much of your family history is in your private workspace, and what your AI has been doing.",
  path: "/app/me",
});

/** One person's numbers: rendered per request and cached by nobody. */
export const dynamic = "force-dynamic";

function formatCount(count: number|null, more: boolean) {
  if(count===null)return "Unavailable";
  return `${count.toLocaleString("en-US")}${more ? "+" : ""}`;
}

export default async function YourStatsPage() {
  if (!isConvexConfigured()) {
    const issue = getConvexUnavailableState("your stats");
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  let stats;
  let personStorage;
  let media;
  let log;
  try {
    const [client, { vaultOwnerId }] = await Promise.all([getAuthedConvexClient(), getVaultAccessContext()]);
    [stats, personStorage, media, log] = await Promise.all([
      client.action(api.yourData.getYourStats, { vaultOwnerId }),
      client.action(api.yourData.getPersonStorageStats, { vaultOwnerId }).catch(() => null),
      client.action(api.yourData.listOwnerStorageMedia, { vaultOwnerId }).catch(() => null),
      client.action(api.vaultReads.getResearchLogPage, {vaultOwnerId, cursor:null}).catch(()=>null),
    ]);
  } catch (error) {
    const issue = getConvexRuntimeIssue(error);
    return (
      <div className="p-6 sm:p-8">
        <VaultStateCard title={issue.title} description={issue.description} />
      </div>
    );
  }

  const tiles = [
    { label: "People", value: formatCount(stats.people.count, stats.people.more), href: "/app/people", note: `${formatCount(stats.people.living, stats.people.more)} marked living` },
    { label: "Relationships", value: formatCount(stats.relationships.count, stats.relationships.more), href: "/app/people", note: "Couples and parent-child links" },
    { label: "Sources", value: formatCount(stats.sources.count, stats.sources.more), href: "/app/source-docs", note: `${formatCount(stats.citations.count, stats.citations.more)} citations` },
    { label: "Stories", value: formatCount(stats.stories.count, stats.stories.more), href: "/app/stories", note: `${formatCount(stats.stories.byStatus.published ?? 0, stats.stories.more)} published` },
    { label: "Queue records", value: formatCount(stats.queue.count, stats.queue.more), href: "/app/queue", note: `${formatCount(stats.queue.needsInput, stats.queue.more)} need your input` },
  ];

  const { storage } = stats;
  const estimate = storage?.estimatedMonthlyB2Usd ?? null;
  const average = storage?.averageBytesPerPerson ?? null;
  const cap = !storage ? "Unavailable" : storage.capBytes === ADMIN_UNBOUNDED_BYTES ? "No limit" : formatBytes(storage.capBytes);
  const monthlyCost = estimate === null ? "Counting…" : estimate > 0 && estimate < 0.001
    ? "Under $0.001" : `$${estimate.toFixed(3)}`;
  const footprint = [
    { label: "Media records", value: storage?.mediaCount?.toLocaleString("en-US") ?? "Counting…" },
    { label: "Stored files", value: storage?.storedBytes == null ? "Counting…" : formatBytes(storage.storedBytes) },
    { label: "Storage cap", value: cap },
    { label: "Estimated cost a month", value: monthlyCost },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-4 sm:p-8">
      <header>
        <h1 className="text-4xl font-semibold leading-tight text-foreground sm:text-5xl">Your family history, <em>counted</em></h1>
      </header>

      {log ? <HeritageActivity entries={log.page.map(projectResearchLog)} more={!log.isDone} now={new Date().getTime()}/> : <p>Research activity unavailable.</p>}
      <section aria-labelledby="records-heading" className="space-y-3">
        <h2 id="records-heading" className="text-lg font-semibold text-foreground">Your records</h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tiles.map((tile) => (
            <li key={tile.label}>
              <Link
                href={tile.href}
                className="block min-h-[44px] rounded-lg border border-border bg-card p-4 hover:border-border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className="block text-sm text-muted-foreground">{tile.label}</span>
                <span className="block text-2xl font-semibold text-foreground">{tile.value}</span>
                <span className="block text-xs text-muted-foreground">{tile.note}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="ai-heading" className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle id="ai-heading">Your AI</CardTitle>
            <CardDescription>What connected AIs have done for you.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-foreground">
            <p>
              <strong>{formatCount(stats.ai.activeConnections, stats.ai.connectionsCapped)}</strong> active connection{stats.ai.activeConnections === 1 ? "" : "s"}.{" "}
              <Link className="underline" href="/app/settings/ai">Manage connections</Link>
            </p>
            <p>
              <strong>{formatCount(stats.ai.savesLast30Days, stats.ai.savesCapped)}</strong> saves in the last 30 days.
            </p>
            <p>
              <strong>{formatCount(stats.people.byYourAi, stats.people.more)}</strong> people were added by your AI.{" "}
              {formatCount(stats.people.fromImports, stats.people.more)} people came through an import.
            </p>
          </CardContent>
        </Card>
        <QueueOverview queue={stats.queue}/>
      </section>

      <details className="border-y border-border">
        <summary className="disclosure flex min-h-11 cursor-pointer items-center py-2 text-lg font-semibold text-foreground">Storage<span className="figure ml-2 text-sm font-normal text-muted-foreground">{storage?.storedBytes == null ? "Counting…" : formatBytes(storage.storedBytes)}</span></summary>
        <div className="space-y-6 py-4">
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle>Vault footprint</CardTitle>
          <CardDescription>Originals and saved viewing copies. The monthly cost uses $0.006 per GB.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {footprint.map(item => (
              <div key={item.label} className="space-y-1">
                <dt className="text-sm text-muted-foreground">{item.label}</dt>
                <dd className="text-lg font-semibold tabular-nums text-foreground">{item.value}</dd>
              </div>
            ))}
          </dl>
          <section className="space-y-1 border-t border-border pt-4" aria-labelledby="benchmark-heading">
            <h2 id="benchmark-heading" className="font-semibold text-foreground">1,000-ancestor benchmark</h2>
            {average === null ? (
              <p className="text-sm text-muted-foreground">The projection appears once people and stored bytes are counted.</p>
            ) : (
              <p className="text-sm text-foreground">
                <strong>{formatBytes(Math.round(average * 1_000))}</strong> at your current average of {formatBytes(Math.round(average))} per person.
                {storage?.averageUsesCappedCount ? " This projection uses the displayed minimum people count." : ""}
              </p>
            )}
          </section>
        </CardContent>
      </Card>

      <PersonStorageTable key={JSON.stringify(personStorage?.summary)} initial={personStorage} load={loadPersonStorage} />
      <ManageOriginalsPanel initial={media} load={listOwnerStorageMedia} updateFile={manageOwnerMedia} />
      <VaultStorageCleanupCard preview={previewVaultCleanup} runStep={runVaultCleanupStep} />
        </div>
      </details>

      <p className="text-sm text-muted-foreground">
        Want a copy of everything? <Link className="underline" href="/app/settings/data">Your data</Link> has the export.
      </p>
    </div>
  );
}
