import { Suspense } from "react";
import { StatsTabs } from "@/app/app/me/StatsTabs";
import { ActivityLedger } from "@/components/activity/ActivityLedger";
import { HeritageActivity } from "@/components/activity/HeritageActivity";
import { QueueOverview } from "@/components/queue/QueueOverview";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { TimeAgo } from "@/components/ui/TimeAgo";
import { ManageOriginalsPanel } from "@/components/vault/ManageOriginalsPanel";
import { PersonStorageTable } from "@/components/vault/PersonStorageTable";
import { VaultStorageCleanupCard } from "@/components/vault/VaultStorageCleanupCard";

const now = Date.UTC(2025, 0, 1, 12);
const rows = [
  { id: "1", summary: "Census transcription", kind: "tier2_sources", authorKind: "user", updatedAt: now },
  { id: "2", summary: "Archive notes", kind: "tier2_notes", authorKind: "chosen_ai", updatedAt: Date.UTC(2024, 11, 30),
    person: { name: "SyntheticAncestor".repeat(6), href: "/app/people/synthetic" } },
  { id: "3", summary: "Port register", kind: "tier2_sources", authorKind: "first_party_ai", updatedAt: Date.UTC(2024, 11, 29, 23, 59) },
  { id: "4", summary: "Bulk arrival", kind: "tier1_bulk_import", authorKind: "system", updatedAt: Date.UTC(2023, 0, 1) },
];

export default async function StatsFixture({ searchParams }) {
  const { theme, research } = await searchParams;
  return (
    <main className={theme === "dark" ? "dark" : undefined}>
      <div className="mx-auto max-w-5xl bg-background p-4 text-foreground sm:p-8">
        {research ? <ActivityLedger entries={rows} /> : (
          <Suspense>
            <StatsTabs
              overview={<>
                <QueueOverview queue={{ count: 2, suggestions: 1, needsInput: 0, byState: { working: 1 } }} />
                <Dialog>
                  <DialogTrigger>Show update</DialogTrigger>
                  <DialogContent>
                    <DialogTitle>Example update</DialogTitle>
                    <DialogDescription>Saved research activity</DialogDescription>
                    <TimeAgo value={now} />
                  </DialogContent>
                </Dialog>
              </>}
              activity={<HeritageActivity entries={rows} more now={now} />}
              storage={<>
                <PersonStorageTable initial={null} />
                <ManageOriginalsPanel initial={{ rows: [], totalWithOriginals: 0 }} />
                <VaultStorageCleanupCard />
              </>}
            />
          </Suspense>
        )}
      </div>
    </main>
  );
}
