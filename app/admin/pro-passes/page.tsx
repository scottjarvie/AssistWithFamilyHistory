import { FriendProPasses } from "@/components/v2/admin/FriendProPasses";
import { AdminPageHeader } from "@/components/admin/commandCenter/AdminCommandCenter";

export const dynamic = "force-dynamic";

/**
 * The existing friend and tester Pro pass card, framed by the admin shell.
 * Unchanged behaviour: it talks to /api/usage-limits/pro-passes, which checks
 * the admin again, and Convex checks its control-plane admin list on every read
 * and change. The original page at /app/api/admin/pro-passes still works.
 */
export default function AdminProPassesPage() {
  return (
    <>
      <AdminPageHeader title="Pro Passes" description="Complimentary Pro for friends and testers. No billing: when a pass ends the person keeps everything they made." />
      <div className="rounded-xl bg-background p-4 text-foreground sm:p-6">
        <FriendProPasses />
      </div>
    </>
  );
}
